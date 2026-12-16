#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]

mod api;
mod backup;
#[cfg(windows)]
mod desktop;
mod limit;
mod preview;
mod profile;
mod store;
mod update;
mod voice;

use axum::{
    Router,
    body::Body,
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use rusqlite::Connection;
use serde_json::json;
use std::{
    collections::HashMap,
    net::SocketAddr,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::sync::{Notify, Semaphore, broadcast};

type Result<T> = std::result::Result<T, Error>;

#[derive(Debug)]
struct Error(StatusCode, &'static str);

impl Error {
    fn bad(message: &'static str) -> Self {
        Self(StatusCode::BAD_REQUEST, message)
    }
    fn unauthorized() -> Self {
        Self(StatusCode::UNAUTHORIZED, "Sign in to continue.")
    }
    fn forbidden(message: &'static str) -> Self {
        Self(StatusCode::FORBIDDEN, message)
    }
    fn not_found(message: &'static str) -> Self {
        Self(StatusCode::NOT_FOUND, message)
    }
    fn conflict(message: &'static str) -> Self {
        Self(StatusCode::CONFLICT, message)
    }
    fn internal() -> Self {
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Cyrus could not complete that request.",
        )
    }
}

impl From<rusqlite::Error> for Error {
    fn from(error: rusqlite::Error) -> Self {
        eprintln!("Database operation failed: {error}");
        Self::internal()
    }
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, axum::Json(json!({ "error": self.1 }))).into_response()
    }
}

#[derive(Clone, Copy)]
enum Signal {
    Room(i64),
    Space(i64),
    User(i64),
    Typing(i64),
}

/// Who is typing, keyed by (room, user): when they last typed and their display name.
type Typing = HashMap<(i64, i64), (std::time::Instant, String)>;

#[derive(Clone)]
struct App {
    db: Arc<Mutex<Connection>>,
    changes: broadcast::Sender<Signal>,
    origin: Arc<str>,
    authority: Arc<str>,
    passwords: Arc<Semaphore>,
    uploads: Arc<Semaphore>,
    updater: Arc<update::Updater>,
    voice: Arc<voice::Hub>,
    shutdown: Arc<Notify>,
    ready: Arc<AtomicBool>,
    typing: Arc<Mutex<Typing>>,
    seen: Arc<Mutex<HashMap<i64, std::time::Instant>>>,
    limits: Arc<limit::Limiter>,
    /// Trust X-Forwarded-For: set when Cyrus listens on loopback behind an HTTPS reverse proxy.
    proxied: bool,
    /// When set, creating an account needs this code (CYRUS_JOIN_CODE), so only invited people can join.
    join_code: Option<Arc<str>>,
}

impl App {
    async fn db<T: Send + 'static>(
        &self,
        query: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let db = self.db.clone();
        tokio::task::spawn_blocking(move || {
            let mut connection = db.lock().map_err(|_| Error::internal())?;
            query(&mut connection)
        })
        .await
        .map_err(|_| Error::internal())?
    }

    fn signal(&self, signal: Signal) {
        let _ = self.changes.send(signal);
    }
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

async fn browser_boundary(
    State(app): State<App>,
    request: Request,
    next: Next,
) -> Result<Response> {
    let headers = request.headers();
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok());
    let authority = request
        .uri()
        .authority()
        .map(|value| value.as_str())
        .or(host);
    if !authority.is_some_and(|value| value.eq_ignore_ascii_case(&app.authority)) {
        return Err(Error::forbidden("Open Cyrus using its configured address."));
    }
    if let Some(origin) = headers.get(header::ORIGIN) {
        if origin.to_str().ok() != Some(app.origin.as_ref()) {
            return Err(Error::forbidden("This request came from another site."));
        }
    }
    if matches!(
        *request.method(),
        Method::POST | Method::PATCH | Method::PUT
    ) {
        let media_type = headers
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split(';').next());
        let upload = request.method() == Method::POST
            && request.uri().path().starts_with("/api/rooms/")
            && request.uri().path().ends_with("/messages/file")
            && media_type == Some("multipart/form-data")
            && headers.contains_key(header::ORIGIN);
        if media_type != Some("application/json") && !upload {
            return Err(Error::bad("Unsupported request content type."));
        }
    }
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    if !headers.contains_key(header::CACHE_CONTROL) {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    ));
    Ok(response)
}

fn asset(body: &'static str, content_type: &'static str) -> Response {
    Response::builder()
        .header(header::CONTENT_TYPE, content_type)
        .body(Body::from(body))
        .expect("static asset response")
}

fn font() -> Response {
    Response::builder()
        .header(header::CONTENT_TYPE, "font/woff2")
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .body(Body::from(&include_bytes!("../web/fonts/vazirmatn.woff2")[..]))
        .expect("font response")
}

fn router(app: App) -> Router {
    Router::new()
        .route("/fonts/vazirmatn.woff2", get(|| async { font() }))
        .route(
            "/",
            get(|| async {
                asset(
                    include_str!("../web/index.html"),
                    "text/html; charset=utf-8",
                )
            }),
        )
        .route(
            "/app.css",
            get(|| async { asset(include_str!("../web/app.css"), "text/css; charset=utf-8") }),
        )
        .route(
            "/app.js",
            get(|| async {
                asset(
                    include_str!("../web/app.js"),
                    "text/javascript; charset=utf-8",
                )
            }),
        )
        .route(
            "/outbox.js",
            get(|| async {
                asset(
                    include_str!("../web/outbox.js"),
                    "text/javascript; charset=utf-8",
                )
            }),
        )
        .route(
            "/chat.js",
            get(|| async {
                asset(
                    include_str!("../web/chat.js"),
                    "text/javascript; charset=utf-8",
                )
            }),
        )
        .route(
            "/e2e.js",
            get(|| async {
                asset(
                    include_str!("../web/e2e.js"),
                    "text/javascript; charset=utf-8",
                )
            }),
        )
        .route(
            "/contacts.js",
            get(|| async {
                asset(
                    include_str!("../web/contacts.js"),
                    "text/javascript; charset=utf-8",
                )
            }),
        )
        .route(
            "/colors.js",
            get(|| async {
                asset(
                    include_str!("../web/colors.js"),
                    "text/javascript; charset=utf-8",
                )
            }),
        )
        .route(
            "/presence.js",
            get(|| async {
                asset(
                    include_str!("../web/presence.js"),
                    "text/javascript; charset=utf-8",
                )
            }),
        )
        .route(
            "/voice.js",
            get(|| async {
                asset(
                    include_str!("../web/voice.js"),
                    "text/javascript; charset=utf-8",
                )
            }),
        )
        .route(
            "/experience.js",
            get(|| async {
                asset(
                    include_str!("../web/experience.js"),
                    "text/javascript; charset=utf-8",
                )
            }),
        )
        .route(
            "/cyrus.svg",
            get(|| async { asset(include_str!("../web/cyrus.svg"), "image/svg+xml") }),
        )
        .route("/health", get(health))
        .nest("/api", api::routes())
        .layer(DefaultBodyLimit::max(32 * 1024))
        .layer(middleware::from_fn_with_state(
            app.clone(),
            browser_boundary,
        ))
        .with_state(app)
}

async fn health(State(app): State<App>) -> impl IntoResponse {
    let (status, state) = if app.ready.load(Ordering::Acquire) {
        (StatusCode::OK, "ok")
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, "starting")
    };
    (
        status,
        axum::Json(json!({"status":state,"version":env!("CARGO_PKG_VERSION"),"join_code":app.join_code.is_some()})),
    )
}

struct Settings {
    bind: SocketAddr,
    origin: Option<String>,
    data: PathBuf,
    open: bool,
}

impl Settings {
    fn read() -> std::result::Result<Option<Self>, Box<dyn std::error::Error>> {
        let data = default_data_dir();
        let mut settings = Self {
            bind: "127.0.0.1:8787".parse()?,
            origin: None,
            data,
            open: true,
        };
        let mut args = std::env::args().skip(1);
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--bind" => {
                    settings.bind = args
                        .next()
                        .ok_or("--bind needs an address and port")?
                        .parse()?
                }
                "--origin" => {
                    settings.origin = Some(
                        args.next()
                            .ok_or("--origin needs an HTTP or HTTPS origin")?,
                    )
                }
                "--data-dir" => {
                    settings.data = args.next().ok_or("--data-dir needs a path")?.into()
                }
                "--no-open" => settings.open = false,
                "--help" | "-h" => {
                    println!(
                        "Cyrus {}\n\nUsage: cyrus [--bind IP:PORT] [--origin URL] [--data-dir PATH] [--no-open]",
                        env!("CARGO_PKG_VERSION")
                    );
                    return Ok(None);
                }
                _ => return Err(format!("Unknown option {arg}. Run cyrus --help.").into()),
            }
        }
        if !settings.bind.ip().is_loopback() && settings.origin.is_none() {
            return Err("Set --origin to the HTTPS address of your reverse proxy when binding a network interface.".into());
        }
        Ok(Some(settings))
    }
}

fn default_data_dir() -> PathBuf {
    if let Some(path) = std::env::var_os("LOCALAPPDATA") {
        return PathBuf::from(path).join("Cyrus");
    }
    // A ./data folder from earlier versions keeps working; new installs use the user's data folder.
    if cfg!(target_os = "linux") && !PathBuf::from("data/cyrus.sqlite3").exists() {
        if let Some(path) = std::env::var_os("XDG_DATA_HOME").filter(|path| !path.is_empty()) {
            return PathBuf::from(path).join("cyrus");
        }
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home).join(".local/share/cyrus");
        }
    }
    PathBuf::from("data")
}

/// Opens Cyrus in its own Chromium-family app window and stops the service when that window closes.
/// Returns false when no such browser is installed.
#[cfg(target_os = "linux")]
fn open_app_window(url: &str, data: &std::path::Path, shutdown: Arc<Notify>) -> bool {
    const BROWSERS: [&str; 6] = [
        "google-chrome-stable",
        "google-chrome",
        "chromium",
        "chromium-browser",
        "microsoft-edge",
        "brave-browser",
    ];
    // A separate profile keeps this window its own process, so it can be waited on.
    for browser in BROWSERS {
        let child = std::process::Command::new(browser)
            .arg(format!("--app={url}"))
            .arg(format!("--user-data-dir={}", data.join("browser").display()))
            .args(["--class=Cyrus", "--no-first-run", "--no-default-browser-check"])
            .spawn();
        if let Ok(mut child) = child {
            std::thread::spawn(move || {
                let started = std::time::Instant::now();
                let status = child.wait();
                // A browser that fails at once (no display, say) leaves the service running.
                if status.is_ok_and(|code| code.success()) || started.elapsed().as_secs() >= 3 {
                    shutdown.notify_one();
                } else {
                    eprintln!("The browser window could not open. Cyrus keeps running at the address above.");
                }
            });
            return true;
        }
    }
    false
}

#[cfg(not(windows))]
fn open_browser(url: &str) {
    let application = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    if let Err(error) = std::process::Command::new(application).arg(url).spawn() {
        eprintln!("Open {url} in your browser. The browser launcher reported {error}.");
    }
}

fn main() {
    #[cfg(windows)]
    let headless = std::env::args_os()
        .skip(1)
        .any(|arg| matches!(arg.to_str(), Some("--no-open" | "--help" | "-h")));
    #[cfg(windows)]
    if headless {
        desktop::attach_console();
    }
    if let Err(error) = run() {
        let message = format!("Cyrus could not start: {error}");
        eprintln!("{message}");
        #[cfg(windows)]
        if !headless {
            desktop::show_error(&message);
        }
        std::process::exit(1);
    }
}

fn run() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    #[cfg(windows)]
    if let Some(result) = runtime.block_on(update::apply_if_requested()) {
        return result.map_err(|error| error.1.into());
    }
    let Some(settings) = Settings::read()? else {
        return Ok(());
    };
    let show_desktop = settings.open && settings.bind.ip().is_loopback();
    #[cfg(windows)]
    if show_desktop && desktop::focus_existing() {
        return Ok(());
    }
    let (listener, app) = runtime.block_on(prepare(&settings, cfg!(windows) && show_desktop))?;
    #[cfg(windows)]
    if show_desktop {
        return desktop::run(&runtime, listener, app, settings.data.join("WebView2"));
    }
    #[cfg(not(windows))]
    if show_desktop {
        #[cfg(target_os = "linux")]
        let windowed = open_app_window(&app.origin, &settings.data, app.shutdown.clone());
        #[cfg(not(target_os = "linux"))]
        let windowed = false;
        if !windowed {
            open_browser(&app.origin);
        }
    }
    println!(
        "Cyrus {} is running at {}\nData: {}",
        env!("CARGO_PKG_VERSION"),
        app.origin,
        settings.data.display()
    );
    runtime.block_on(serve(listener, app, || {}))?;
    Ok(())
}

async fn prepare(
    settings: &Settings,
    wait_for_window: bool,
) -> std::result::Result<(tokio::net::TcpListener, App), Box<dyn std::error::Error>> {
    let listener = tokio::net::TcpListener::bind(settings.bind).await
        .map_err(|error| format!("Could not use {}. If Cyrus is already running, return to its existing window or close it first. {error}", settings.bind))?;
    let update_enabled =
        settings.origin.is_none() && settings.bind.ip().is_loopback() && settings.bind.port() != 0;
    let origin = settings
        .origin
        .clone()
        .unwrap_or(format!("http://{}", listener.local_addr()?));
    let uri: axum::http::Uri = origin.parse()?;
    if !matches!(uri.scheme_str(), Some("http" | "https"))
        || !uri.path_and_query().is_none_or(|part| part.as_str() == "/")
        || origin.ends_with('/')
    {
        return Err(
            "--origin must be an HTTP or HTTPS origin with no path or trailing slash.".into(),
        );
    }
    let authority: Arc<str> = uri
        .authority()
        .ok_or("Missing origin hostname.")?
        .as_str()
        .into();
    if authority.contains('@') {
        return Err("The origin must contain only a hostname and optional port.".into());
    }
    if !settings.bind.ip().is_loopback() && uri.scheme_str() != Some("https") {
        return Err("A non-loopback listener requires an HTTPS public origin.".into());
    }
    std::fs::create_dir_all(&settings.data)?;
    let db_path = settings.data.join("cyrus.sqlite3");
    let db = Connection::open(&db_path)?;
    store::migrate(&db)?;
    #[cfg(windows)]
    update::clean_previous_staging();
    let join_code = match std::env::var("CYRUS_JOIN_CODE") {
        Ok(code) if code.trim().chars().count() >= 8 => Some(Arc::<str>::from(code.trim())),
        Ok(_) => return Err("CYRUS_JOIN_CODE must have at least 8 characters.".into()),
        Err(_) => None,
    };
    let app = App {
        db: Arc::new(Mutex::new(db)),
        changes: broadcast::channel(256).0,
        origin: origin.as_str().into(),
        authority,
        passwords: Arc::new(Semaphore::new(4)),
        uploads: Arc::new(Semaphore::new(4)),
        updater: Arc::new(update::Updater::new(update_enabled, origin.clone())),
        voice: Arc::new(voice::Hub::from_env()?),
        shutdown: Arc::new(Notify::new()),
        ready: Arc::new(AtomicBool::new(!wait_for_window)),
        typing: Arc::default(),
        seen: Arc::default(),
        limits: Arc::default(),
        proxied: settings.bind.ip().is_loopback() && uri.scheme_str() == Some("https"),
        join_code,
    };
    backup::spawn(app.db.clone(), settings.data.join("backups"));
    let sender = app.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(15)).await;
            if let Ok(posted) = sender.db(|db| store::send_due(db, now())).await {
                for (room, user) in posted {
                    sender.signal(Signal::Room(room));
                    api::wake(&sender, room, user).await;
                }
            }
        }
    });
    Ok((listener, app))
}

async fn serve(
    listener: tokio::net::TcpListener,
    app: App,
    on_stop: impl FnOnce() + Send + 'static,
) -> std::io::Result<()> {
    let shutdown = app.shutdown.clone();
    axum::serve(listener, router(app).into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(async move {
            shutdown.notified().await;
            on_stop();
        })
        .await
}
