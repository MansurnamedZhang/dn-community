package org.example.yinglijian;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/** The hash router always runs the APK's index, even on reload or a failed asset read. */
final class SiteClient extends WebViewClient {
    private static final Uri SITE = Uri.parse(BuildConfig.ORIGIN);
    private static final String CDN = BuildConfig.IMAGES + "/dn-v1/";
    private static final String SOCKET = ("https".equals(SITE.getScheme()) ? "wss://" : "ws://")
            + SITE.getEncodedAuthority();
    private static final String CSP = "default-src 'none'; script-src " + BuildConfig.ORIGIN
            + "/assets/; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;"
            + " media-src 'self' blob:; font-src 'self' data:; manifest-src 'self';"
            + " connect-src 'self' blob: " + SOCKET + (BuildConfig.QA ? "" : " " + CDN)
            + "; worker-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
    // Validate the encoded path. No %-escapes, dot segments, hidden files or backslashes.
    private static final Pattern ASSET = Pattern.compile("(/[A-Za-z0-9_-][A-Za-z0-9_@.-]*)+");
    private final AssetManager assets;
    private final PosterSaver posters;
    private final UpdateController updates;
    private Consumer<Boolean> launch;
    private boolean frameRequested;
    private WebMessagePort updatePort;

    SiteClient(AssetManager assets, PosterSaver posters, UpdateController updates, Consumer<Boolean> launch) {
        boolean validOrigin = BuildConfig.QA
                ? BuildConfig.ORIGIN.matches("http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}") && SITE.getPort() <= 65535
                : "https".equals(SITE.getScheme()) && SITE.getHost() != null && SITE.getPort() == -1
                  && SITE.getUserInfo() == null && SITE.getEncodedPath().isEmpty()
                  && SITE.getQuery() == null && SITE.getFragment() == null;
        if (!validOrigin) throw new IllegalStateException("Invalid site for this build");
        this.assets = assets;
        this.posters = posters;
        this.updates = updates;
        this.launch = launch;
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap favicon) {
        disconnectUpdatePort();
        posters.close();
    }

    @Override
    public void onPageCommitVisible(WebView view, String url) {
        Uri page = Uri.parse(url);
        if (onSite(page) && entry(page)) awaitFirstFrame(view);
    }

    private void awaitFirstFrame(WebView view) {
        if (launch == null || frameRequested) return;
        frameRequested = true;
        // A commit alone may still draw just the WebView background.
        view.postVisualStateCallback(0, new WebView.VisualStateCallback() {
            @Override public void onComplete(long requestId) {
                completeLaunch(true);
            }
        });
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (request.isForMainFrame()) completeLaunch(false);
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
        if (request.isForMainFrame()) completeLaunch(false);
    }

    private void completeLaunch(boolean ready) {
        if (launch == null) return;
        Consumer<Boolean> callback = launch;
        launch = null;
        callback.accept(ready);
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        Uri page = Uri.parse(url);
        if (!onSite(page) || !entry(page)) return;
        awaitFirstFrame(view);
        posters.connect(view, SITE);
        if (updatePort != null) return;
        WebMessagePort[] pair = view.createWebMessageChannel();
        WebMessagePort connected = pair[0];
        updatePort = connected;
        connected.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort sender, WebMessage message) {
                // No URL, file name, or install command is ever supplied by a web page.
                if (connected == updatePort && "check".equals(message.getData())) updates.checkNow();
            }
        });
        view.postWebMessage(new WebMessage("dn-update-port", new WebMessagePort[]{pair[1]}), SITE);
    }

    void disconnectUpdatePort() {
        if (updatePort != null) updatePort.close();
        updatePort = null;
    }

    private static boolean onSite(Uri url) {
        return SITE.getScheme().equals(url.getScheme())
                && SITE.getEncodedAuthority().equals(url.getEncodedAuthority());
    }

    private static boolean entry(Uri url) {
        String path = url.getEncodedPath();
        return "/".equals(path) || "/index.html".equals(path);
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (!request.isForMainFrame()) return true;
        Uri url = request.getUrl();
        if (onSite(url) && entry(url) && "GET".equals(request.getMethod())) return false;
        // Only the explicit meeting-point action may leave the app, never a redirect.
        if (!BuildConfig.QA && request.hasGesture() && !request.isRedirect()
                && "https".equals(url.getScheme()) && "uri.amap.com".equals(url.getEncodedAuthority())
                && "/marker".equals(url.getEncodedPath())) {
            try {
                view.getContext().startActivity(new Intent(Intent.ACTION_VIEW, url)
                        .addCategory(Intent.CATEGORY_BROWSABLE));
            } catch (ActivityNotFoundException | SecurityException unavailable) {
                Toast.makeText(view.getContext(), R.string.map_unavailable, Toast.LENGTH_SHORT).show();
            }
        }
        return true;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        boolean get = "GET".equals(request.getMethod());
        if (request.isForMainFrame()) {
            // shouldOverrideUrlLoading is not called on all navigations (e.g. POST).
            return get && onSite(url) && entry(url) ? local("/index.html", "text/html") : blocked();
        }
        if (get && ("data".equals(url.getScheme()) || "blob".equals(url.getScheme()))) return null;
        if (!onSite(url)) {
            return !BuildConfig.QA && get && url.toString().startsWith(CDN) ? null : blocked();
        }
        String path = url.getEncodedPath();
        if (path == null) return blocked();
        if (path.startsWith("/api/") || path.startsWith("/dn-v1/")) return null;
        if (!get || path.length() > 512 || !ASSET.matcher(path).matches() || "/sw.js".equals(path)) {
            return blocked();
        }
        String mime = mimeType(path);
        return mime == null ? blocked() : local(path, mime);
    }

    private WebResourceResponse local(String path, String mime) {
        try {
            InputStream stream = assets.open("site" + path, AssetManager.ACCESS_STREAMING);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            if ("text/html".equals(mime)) {
                headers.put("Content-Security-Policy", CSP);
                headers.put("Referrer-Policy", "no-referrer");
                headers.put("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
            }
            String charset = mime.startsWith("text/") ? "UTF-8" : null;
            return new WebResourceResponse(mime, charset, 200, "OK", headers, stream);
        } catch (IOException unavailable) {
            // Never mix in the website's index, version file or JavaScript chunks.
            return blocked();
        }
    }

    private static WebResourceResponse blocked() {
        byte[] message = "无法加载此资源，请检查安装包。".getBytes(StandardCharsets.UTF_8);
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null,
                new ByteArrayInputStream(message));
    }

    private static String mimeType(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1)) {
            case "js":
            case "mjs": return "text/javascript";
            case "css": return "text/css";
            case "json": return "application/json";
            case "webmanifest": return "application/manifest+json";
            case "woff": return "font/woff";
            case "woff2": return "font/woff2";
            case "ttf": return "font/ttf";
            case "otf": return "font/otf";
            case "jpg":
            case "jpeg": return "image/jpeg";
            case "png": return "image/png";
            case "gif": return "image/gif";
            case "svg": return "image/svg+xml";
            case "ico": return "image/x-icon";
            case "webp": return "image/webp";
            case "avif": return "image/avif";
            default: return null;
        }
    }
}
