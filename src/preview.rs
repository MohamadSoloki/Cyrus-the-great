use reqwest::{Url, redirect::Policy};
use serde::Serialize;
use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr},
    time::Duration,
};

const MAX_BYTES: usize = 512 * 1024;
const MAX_REDIRECTS: usize = 3;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Preview {
    pub title: Option<String>,
    pub description: Option<String>,
    pub site: String,
}

/// Addresses a link preview may contact: anything that is not local, private or reserved.
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_unspecified()
                || v4.is_documentation()
                || v4.is_multicast()
                || a == 0
                || (a == 100 && (64..128).contains(&b)))
        }
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_public(IpAddr::V4(v4)),
            None => {
                let seg = v6.segments();
                let first = seg[0];
                let v4 = |hi: u16, lo: u16| IpAddr::V4(Ipv4Addr::new((hi >> 8) as u8, hi as u8, (lo >> 8) as u8, lo as u8));
                // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) carry an IPv4 address that must be public too.
                if seg[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                    return is_public(v4(seg[6], seg[7]));
                }
                if first == 0x2002 {
                    return is_public(v4(seg[1], seg[2]));
                }
                !(v6.is_loopback()
                    || v6.is_unspecified()
                    || v6.is_multicast()
                    || first & 0xfe00 == 0xfc00
                    || first & 0xffc0 == 0xfe80)
            }
        },
    }
}

fn decode(text: &str) -> String {
    let mut out = text
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&nbsp;", " ");
    out = out.split_whitespace().collect::<Vec<_>>().join(" ");
    out
}

fn attribute(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(found) = lower[from..].find(name) {
        let at = from + found;
        from = at + name.len();
        let before = lower[..at].chars().last();
        if !before.is_some_and(char::is_whitespace) {
            continue;
        }
        let rest = tag[at + name.len()..].trim_start();
        let rest = rest.strip_prefix('=')?.trim_start();
        return match rest.chars().next().filter(|c| *c == '"' || *c == '\'') {
            Some(quote) => rest[1..].find(quote).map(|end| rest[1..1 + end].to_owned()),
            None => Some(rest.split(|c: char| c.is_whitespace() || c == '>').next()?.to_owned()),
        };
    }
    None
}

fn clip(text: String, max: usize) -> Option<String> {
    let text = decode(&text);
    (!text.is_empty()).then(|| text.chars().take(max).collect())
}

/// Pull the title, description and site name out of the start of an HTML page.
pub fn parse(html: &str, host: &str) -> Preview {
    let lower = html.to_ascii_lowercase();
    let mut meta = std::collections::HashMap::new();
    let mut from = 0;
    while let Some(found) = lower[from..].find("<meta") {
        let start = from + found;
        let end = lower[start..].find('>').map_or(lower.len(), |e| start + e);
        let tag = &html[start..end];
        if let (Some(key), Some(value)) = (
            attribute(tag, "property").or_else(|| attribute(tag, "name")),
            attribute(tag, "content"),
        ) {
            meta.entry(key.to_ascii_lowercase()).or_insert(value);
        }
        from = end.max(start + 5);
    }
    let page_title = lower.find("<title").and_then(|start| {
        let open = lower[start..].find('>')? + start + 1;
        let close = lower[open..].find("</title")? + open;
        Some(html[open..close].to_owned())
    });
    Preview {
        title: meta.remove("og:title").or(page_title).and_then(|t| clip(t, 120)),
        description: meta
            .remove("og:description")
            .or_else(|| meta.remove("description"))
            .and_then(|d| clip(d, 220)),
        site: meta
            .remove("og:site_name")
            .and_then(|s| clip(s, 60))
            .unwrap_or_else(|| host.trim_start_matches("www.").to_owned()),
    }
}

/// Fetch a page the way a browser would not be tricked into: public addresses only, pinned after one
/// lookup, default ports only, every redirect checked again, short timeout and size limit.
/// `allow_private` exists only for tests that talk to a local server.
pub async fn fetch(url: &str, allow_private: bool) -> Option<Preview> {
    let mut url = Url::parse(url).ok()?;
    for _ in 0..=MAX_REDIRECTS {
        if !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some() {
            return None;
        }
        let host = url.host_str()?.to_owned();
        let port = url.port_or_known_default()?;
        if !allow_private && !matches!(port, 80 | 443) {
            return None;
        }
        let address: SocketAddr = tokio::net::lookup_host((host.as_str(), port))
            .await
            .ok()?
            .find(|address| allow_private || is_public(address.ip()))?;
        let client = reqwest::Client::builder()
            .redirect(Policy::none())
            .resolve(&host, address)
            .timeout(Duration::from_secs(4))
            .user_agent("Mozilla/5.0 (compatible; CyrusLinkPreview/1.0)")
            .build()
            .ok()?;
        let mut response = client.get(url.clone()).header("Accept", "text/html").send().await.ok()?;
        if response.status().is_redirection() {
            let next = response.headers().get("location")?.to_str().ok()?;
            url = url.join(next).ok()?;
            continue;
        }
        let is_html = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .is_some_and(|kind| kind.to_ascii_lowercase().contains("html"));
        if !response.status().is_success() || !is_html {
            return None;
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            body.extend_from_slice(&chunk);
            if body.len() >= MAX_BYTES {
                break;
            }
        }
        let preview = parse(&String::from_utf8_lossy(&body), &host);
        return (preview.title.is_some() || preview.description.is_some()).then_some(preview);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_addresses_pass() {
        for blocked in ["127.0.0.1", "10.1.2.3", "192.168.0.9", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "224.0.0.1", "64:ff9b::a00:1", "2002:c0a8:101::1"] {
            assert!(!is_public(blocked.parse().unwrap()), "{blocked}");
        }
        for open in ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1"] {
            assert!(is_public(open.parse().unwrap()), "{open}");
        }
    }

    #[test]
    fn reads_titles_and_descriptions() {
        let html = r#"<html><head><TITLE> Plain &amp; simple </TITLE>
            <meta property="og:title" content="Open Graph title">
            <meta name='description' content='  Short   text &quot;here&quot; '>
            <meta property="og:site_name" content="Example"></head></html>"#;
        let preview = parse(html, "www.example.org");
        assert_eq!(preview.title.as_deref(), Some("Open Graph title"));
        assert_eq!(preview.description.as_deref(), Some("Short text \"here\""));
        assert_eq!(preview.site, "Example");
        let plain = parse("<title>Only title</title>", "www.example.org");
        assert_eq!((plain.title.as_deref(), plain.site.as_str()), (Some("Only title"), "example.org"));
        assert_eq!(parse("<p>nothing</p>", "a.b").title, None);
    }

    #[tokio::test]
    async fn fetches_html_follows_one_redirect_and_refuses_the_rest() {
        use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buffer = [0u8; 2048];
                let read = socket.read(&mut buffer).await.unwrap();
                let request = String::from_utf8_lossy(&buffer[..read]).to_string();
                let reply = if request.starts_with("GET /go ") {
                    "HTTP/1.1 302 Found\r\nLocation: /page\r\nContent-Length: 0\r\n\r\n".to_owned()
                } else if request.starts_with("GET /page ") {
                    let body = "<title>Hello</title><meta name=description content=World>";
                    format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\n\r\n{body}", body.len())
                } else {
                    "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 1\r\n\r\nx".to_owned()
                };
                let _ = socket.write_all(reply.as_bytes()).await;
            }
        });
        let base = format!("http://127.0.0.1:{port}");
        let preview = fetch(&format!("{base}/go"), true).await.unwrap();
        assert_eq!((preview.title.as_deref(), preview.description.as_deref()), (Some("Hello"), Some("World")));
        assert!(fetch(&format!("{base}/image"), true).await.is_none(), "not html");
        assert!(fetch(&format!("{base}/go"), false).await.is_none(), "loopback is refused");
        assert!(fetch("ftp://example.org/", false).await.is_none());
        assert!(fetch("http://user:pw@example.org/", false).await.is_none());
    }
}
