package org.example.yinglijian;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.HttpResponseCache;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;

final class SiteClient extends WebViewClient {
    private static final Uri SITE = Uri.parse(BuildConfig.ORIGIN);
    private final CommunitySite site = new CommunitySite(BuildConfig.ORIGIN, BuildConfig.QA);
    private final AssetManager assets;
    private final File scriptCache;
    private final PosterSaver posters;
    private final UpdateController updates;
    private final Runnable beginLaunch;
    private final Consumer<Boolean> finishLaunch;

    // The request interception thread never touches the Activity or any message port.
    private long navigation;
    private boolean frameRequested;
    private boolean failed;
    private boolean closed;
    private WebMessagePort updatePort;

    SiteClient(AssetManager assets, File cacheDir, PosterSaver posters, UpdateController updates,
               Runnable beginLaunch, Consumer<Boolean> finishLaunch) {
        this.assets = assets;
        this.scriptCache = new File(cacheDir, "web-scripts");
        this.posters = posters;
        this.updates = updates;
        this.beginLaunch = beginLaunch;
        this.finishLaunch = finishLaunch;
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap favicon) {
        if (closed) return;
        navigation++;
        disconnect();
        failed = false;
        frameRequested = false;
        beginLaunch.run();
    }

    @Override
    public void onPageCommitVisible(WebView view, String url) {
        awaitFirstFrame(view, url);
    }

    private void awaitFirstFrame(WebView view, String url) {
        if (!closed && !failed && site.entry(url) && !frameRequested) {
            frameRequested = true;
            // A visual callback from the previous document must not reveal a blank new page.
            view.postVisualStateCallback(navigation, new WebView.VisualStateCallback() {
                @Override public void onComplete(long id) {
                    if (id == navigation && !failed && !closed) finishLaunch.accept(true);
                }
            });
        }
    }

    private void failLaunch() {
        if (closed || failed) return;
        failed = true;
        disconnect();
        finishLaunch.accept(false);
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (request.isForMainFrame()) failLaunch();
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
        if (request.isForMainFrame()) failLaunch();
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        if (closed || failed || !site.entry(url) || !site.entry(view.getUrl())) return;
        awaitFirstFrame(view, url);
        if (updatePort != null) return;
        // Offline and browser error documents have no native capabilities. Wait for the app's
        // synchronous surface setup rather than sending the ports before its listeners exist.
        long id = navigation;
        view.evaluateJavascript("(function(){"
                + "if(!document.querySelector('meta[name=dn-build]'))return false;"
                + "if(document.documentElement.classList.contains('dn-apk'))return true;"
                + "var screen=document.getElementById('dn-launch');"
                + "if(screen){screen.classList.add('dn-stalled');"
                + "var link=screen.querySelector('a');if(link)link.textContent='页面加载失败，点此重试';}"
                + "return false})()", ready -> {
            if (id == navigation && !closed && !failed && updatePort == null
                    && "true".equals(ready) && site.entry(view.getUrl())) connect(view);
        });
    }

    boolean allowsNativeActions(WebView view) {
        return !closed && !failed && updatePort != null && site.entry(view.getUrl());
    }

    private void connect(WebView view) {
        posters.connect(view, SITE);
        WebMessagePort[] pair = view.createWebMessageChannel();
        WebMessagePort connected = pair[0];
        updatePort = connected;
        connected.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort sender, WebMessage message) {
                // The website may ask to check. It cannot choose an APK, URL or install action.
                if (connected == updatePort && "check".equals(message.getData())) updates.checkNow();
            }
        });
        view.postWebMessage(new WebMessage("dn-update-port", new WebMessagePort[]{pair[1]}), SITE);
    }

    private void disconnect() {
        if (updatePort != null) updatePort.close();
        updatePort = null;
        posters.close();
    }

    void close() {
        closed = true;
        disconnect();
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (!request.isForMainFrame()) return true;
        Uri url = request.getUrl();
        if (!request.isRedirect() && site.entry(url.toString()) && "GET".equals(request.getMethod())) return false;
        // Only an explicit meeting-point tap in the running community can leave the app.
        if (!BuildConfig.QA && allowsNativeActions(view) && request.hasGesture() && !request.isRedirect()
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
        String url = request.getUrl().toString();
        if (!request.isForMainFrame()) {
            if (!site.resource(url, request.getMethod())) return blocked();
            if (!site.script(url)) return null;
            try {
                return new WebResourceResponse("text/javascript", "UTF-8",
                        new ByteArrayInputStream(site.loadScript(url)));
            } catch (IOException unavailable) {
                return blocked();
            }
        }
        if (!"GET".equals(request.getMethod()) || request.isRedirect() || !site.entry(url)) return blocked();

        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Referrer-Policy", "no-referrer");
        headers.put("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
        // Only hash-named web scripts opt in. The entry and native updater bypass this cache.
        if (HttpResponseCache.getInstalled() == null) {
            try {
                HttpResponseCache.install(scriptCache, 12L * 1024 * 1024);
            } catch (IOException unavailable) {
                // A cache miss or a full cache volume must not prevent loading the website.
            }
        }
        InputStream body;
        try {
            body = new ByteArrayInputStream(site.document());
            headers.put("Content-Security-Policy", site.contentPolicy());
        } catch (IOException unavailable) {
            // Always local, self-contained and separately CSP-restricted. Never return the
            // network error body or synthesize any API data under the community origin.
            try {
                body = assets.open("offline.html");
            } catch (IOException missing) {
                return blocked();
            }
        }
        return new WebResourceResponse("text/html", "UTF-8", 200, "OK", headers, body);
    }

    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null,
                new ByteArrayInputStream(new byte[0]));
    }
}
