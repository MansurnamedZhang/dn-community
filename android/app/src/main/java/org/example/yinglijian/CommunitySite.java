package org.example.yinglijian;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/** The native app only loads our public document. Login and API traffic stay in WebView. */
final class CommunitySite {
    private static final String CDN = BuildConfig.IMAGES + "/dn-v1/";
    private static final int MAX_DOCUMENT = 256 * 1024;
    private static final int MAX_SCRIPT = 4 * 1024 * 1024;
    private static final Pattern MEDIA = Pattern.compile("/dn-v1/[a-f0-9]{48}\\.bin");
    private static final Pattern BUILD = Pattern.compile(
            "<meta\\s+name=\"dn-build\"\\s+content=\"[a-f0-9]{16}\"");
    private static final Pattern FILE = Pattern.compile(
            "/(?:assets|static|room/static)/(?:[a-zA-Z0-9_@-][a-zA-Z0-9_@.-]*/)*"
                    + "[a-zA-Z0-9_@-][a-zA-Z0-9_@.-]*\\.(?:js|mjs|css|woff2?|ttf|otf|png|webp|jpe?g|gif|avif|svg|ico)");
    private final String origin;
    private final boolean local;

    CommunitySite(String origin, boolean local) {
        boolean valid = local
                ? origin.matches("http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}")
                    && URI.create(origin).getPort() <= 65535
                : BuildConfig.ORIGIN.equals(origin) && origin.startsWith("https://");
        if (!valid) throw new IllegalArgumentException("Invalid community site");
        this.origin = origin;
        this.local = local;
    }

    // The slash is part of the match. A different host, port or user-info cannot follow the origin.
    private String path(String url) {
        if (url == null || !url.startsWith(origin + "/")) return "";
        int end = url.indexOf('#');
        int query = url.indexOf('?');
        if (end == -1) end = url.length();
        if (query >= 0) end = Math.min(end, query);
        return url.substring(origin.length(), end);
    }

    boolean entry(String url) {
        String path = path(url);
        return "/".equals(path) || "/index.html".equals(path);
    }

    boolean resource(String url, String method) {
        boolean get = "GET".equals(method);
        if (get && (url.startsWith("data:") || url.startsWith("blob:"))) return true;
        if (!local && get && url.startsWith(CDN)) return true;
        String path = path(url);
        if (path.startsWith("/api/")) return true;
        if (!get || path.length() > 512) return false;
        return "/version.json".equals(path) || "/manifest.webmanifest".equals(path) || MEDIA.matcher(path).matches()
                || "/apple-touch-icon.png".equals(path) || FILE.matcher(path).matches();
    }

    boolean script(String url) {
        String file = path(url);
        return file.startsWith("/assets/") && (file.endsWith(".js") || file.endsWith(".mjs"))
                && file.length() <= 512 && FILE.matcher(file).matches();
    }

    String contentPolicy() {
        String socket = (local ? "ws://" : "wss://") + URI.create(origin).getRawAuthority();
        return "default-src 'none'; script-src " + origin + "/assets/; style-src 'self' 'unsafe-inline';"
                + " img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:;"
                + " manifest-src 'self'; connect-src 'self' blob: " + socket + (local ? "" : " " + CDN)
                + "; worker-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
    }

    byte[] document() throws IOException {
        byte[] bytes = read("/", false);
        String html = new String(bytes, StandardCharsets.UTF_8);
        // Reject captive portals, CDN interstitials and truncated HTML.
        if (!BUILD.matcher(html).find() || !html.contains("id=\"app\"")
                || !html.contains("src=\"/assets/") || !html.contains("</html>"))
            throw new IOException("Unknown document");
        return bytes;
    }

    byte[] loadScript(String url) throws IOException {
        if (!script(url)) throw new IOException("Invalid script path");
        return read(path(url), true);
    }

    // WebView intercepts only the first URL in a redirect chain. Load the document and scripts
    // without forwarding URL parameters, session headers or accepting redirected content.
    private byte[] read(String file, boolean script) throws IOException {
        int limit = script ? MAX_SCRIPT : MAX_DOCUMENT;
        HttpURLConnection request = (HttpURLConnection) new URL(origin + file).openConnection();
        request.setInstanceFollowRedirects(false);
        request.setUseCaches(script);
        request.setConnectTimeout(4000);
        request.setReadTimeout(5000);
        if (!script) {
            request.setRequestProperty("Accept", "text/html");
            request.setRequestProperty("Cache-Control", "no-cache");
        }
        try {
            if (request.getResponseCode() != 200) throw new IOException("Unavailable site");
            String type = request.getContentType();
            String mime = type == null ? "" : type.split(";", 2)[0].trim();
            boolean allowed = script ? "application/javascript".equalsIgnoreCase(mime)
                    || "text/javascript".equalsIgnoreCase(mime) : "text/html".equalsIgnoreCase(mime);
            if (!allowed || request.getContentLengthLong() > limit) throw new IOException("Invalid response");
            try (InputStream input = request.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int n;
                while ((n = input.read(buffer)) != -1) {
                    if (out.size() + n > limit) throw new IOException("Response too large");
                    out.write(buffer, 0, n);
                }
                if (out.size() == 0) throw new IOException("Empty response");
                return out.toByteArray();
            }
        } finally {
            request.disconnect();
        }
    }
}
