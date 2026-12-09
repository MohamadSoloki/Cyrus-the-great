package app.cyrus.chat;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

final class ServerAddress {
    private ServerAddress() {}

    static String fromInput(String input) {
        String value = input.trim();
        URI uri = parse(value.contains("://") ? value : "https://" + value);
        String origin = httpsOrigin(uri);
        if (origin == null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            return null;
        }
        String path = uri.getRawPath();
        return path.isEmpty() || "/".equals(path) ? origin : null;
    }

    static boolean matches(String origin, String url) {
        return origin != null && origin.equals(httpsOrigin(parse(url)));
    }

    static boolean isBrowserLink(String url) {
        URI uri = parse(url);
        return uri != null && uri.getHost() != null && uri.getRawUserInfo() == null
            && ("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()));
    }

    private static URI parse(String value) {
        try {
            return new URI(value);
        } catch (URISyntaxException exception) {
            return null;
        }
    }

    private static String httpsOrigin(URI uri) {
        if (uri == null || !"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null
            || uri.getRawUserInfo() != null || uri.getPort() == 0 || uri.getPort() > 65535) {
            return null;
        }
        int port = uri.getPort();
        return "https://" + uri.getHost().toLowerCase(Locale.ROOT)
            + (port == -1 || port == 443 ? "" : ":" + port);
    }
}
