package org.example.yinglijian;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;
import android.view.MotionEvent;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import java.util.Arrays;

public final class MainActivity extends Activity {
    private static final long LAUNCH_TIMEOUT_MS = 12_000;
    private static final int PICK_MEDIA = 1;
    private static final String[] IMAGES = {"image/jpeg", "image/png", "image/webp"};
    private static final String MP4 = "video/mp4";
    private WebView web;
    private FrameLayout content;
    private AlertDialog launchError;
    private final Runnable launchTimeout = () -> finishLaunch(false);
    private final PosterSaver posters = new PosterSaver(this);
    private UpdateController updates;
    private SiteClient client;
    private ValueCallback<Uri[]> pending;
    private boolean video;
    private boolean multiple;

    @Override
    protected void onCreate(Bundle state) {
        setTheme(R.style.AppTheme);
        super.onCreate(state);
        updates = new UpdateController(this, state);
        content = new FrameLayout(this);
        // Keep the WebView attached and visible while it draws beneath the launch artwork.
        content.setForeground(getDrawable(R.drawable.launch_screen));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            content.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                // The WebView already fits the safe area. Do not apply the IME twice.
                return WindowInsets.CONSUMED;
            });
        } else if (Build.VERSION.SDK_INT == 26) {
            getWindow().setNavigationBarColor(Color.BLACK);
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        }

        WebView.setWebContentsDebuggingEnabled(BuildConfig.QA);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.launch_background));
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setGeolocationEnabled(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        // Keep the APK version separate from the capability marker understood by newer web builds.
        settings.setUserAgentString(settings.getUserAgentString() + " DNCommunityAndroid/"
                + BuildConfig.VERSION_NAME + " DNOnline/1");
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        client = new SiteClient(getAssets(), getCacheDir(), posters, updates, this::beginLaunch, this::finishLaunch);
        web.setWebViewClient(client);
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (!client.allowsNativeActions(view)) {
                    callback.onReceiveValue(null);
                    return true;
                }
                return chooseMedia(callback, params);
            }
        });
        content.addView(web);
        setContentView(content);
        // The origin is unchanged from the bundled APK so its WebView storage remains available.
        web.loadUrl(BuildConfig.ORIGIN + "/");
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (content != null && content.getForeground() != null) return true;
        return super.dispatchTouchEvent(event);
    }

    private void beginLaunch() {
        if (isDestroyed() || isFinishing()) return;
        content.removeCallbacks(launchTimeout);
        if (launchError != null) launchError.dismiss();
        launchError = null;
        content.setForeground(getDrawable(R.drawable.launch_screen));
        content.postDelayed(launchTimeout, LAUNCH_TIMEOUT_MS);
    }

    private void finishLaunch(boolean ready) {
        if (isDestroyed() || isFinishing() || content.getForeground() == null) return;
        content.removeCallbacks(launchTimeout);
        if (ready) {
            content.setForeground(null);
            if (launchError != null) launchError.dismiss();
            launchError = null;
        } else if (launchError == null) {
            // A late frame can still recover automatically after the watchdog fires.
            launchError = new AlertDialog.Builder(this)
                    .setMessage(R.string.launch_error)
                    .setPositiveButton(R.string.launch_retry, (dialog, which) -> {
                        beginLaunch();
                        web.reload();
                    })
                    .setNegativeButton(R.string.launch_exit, (dialog, which) -> finish())
                    .setOnCancelListener(dialog -> finish())
                    .show();
        }
    }

    private boolean chooseMedia(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        int mode = params.getMode();
        boolean multi = mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
        if (pending != null || (!multi && mode != WebChromeClient.FileChooserParams.MODE_OPEN)) {
            callback.onReceiveValue(null);
            return true;
        }
        boolean imageInput = false;
        boolean videoInput = false;
        for (String type : params.getAcceptTypes()) {
            if (type.startsWith("image/")) imageInput = true;
            if (MP4.equals(type) || ".mp4".equals(type)) videoInput = true;
        }
        if (imageInput == videoInput) {
            callback.onReceiveValue(null);
            return true;
        }
        pending = callback;
        video = videoInput;
        multiple = multi && !video;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(video ? MP4 : "image/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        if (!video) intent.putExtra(Intent.EXTRA_MIME_TYPES, IMAGES);
        try {
            startActivityForResult(intent, PICK_MEDIA);
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            finishSelection(null);
            Toast.makeText(this, R.string.picker_unavailable, Toast.LENGTH_SHORT).show();
        }
        return true;
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PosterSaver.CREATE_POSTER) {
            posters.result(result, data);
            return;
        }
        if (request != PICK_MEDIA || pending == null) return;
        Uri[] selected = null;
        if (result == RESULT_OK && data != null) {
            try {
                selected = readSelection(data);
            } catch (RuntimeException denied) {
                // A document provider may have revoked access or returned malformed data.
            }
            if (selected == null) Toast.makeText(this, R.string.picker_invalid, Toast.LENGTH_SHORT).show();
        }
        finishSelection(selected);
    }

    private Uri[] readSelection(Intent data) {
        ClipData clip = data.getClipData();
        int count = clip == null ? 1 : clip.getItemCount();
        if (count < 1 || count > (multiple ? 3 : 1)) return null;
        Uri[] result = new Uri[count];
        for (int i = 0; i < count; i++) {
            Uri uri = clip == null ? data.getData() : clip.getItemAt(i).getUri();
            if (uri == null || !"content".equals(uri.getScheme())
                    || checkUriPermission(uri, Process.myPid(), Process.myUid(),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) return null;
            String type = getContentResolver().getType(uri);
            if (video ? !MP4.equals(type) : !Arrays.asList(IMAGES).contains(type)) return null;
            result[i] = uri;
        }
        return result;
    }

    private void finishSelection(Uri[] result) {
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        if (callback != null) callback.onReceiveValue(result);
    }

    private void navigateBack() {
        if (content.getForeground() != null) {
            finish();
            return;
        }
        // Give the foreground modal or login step first refusal. This sends a
        // fixed event only and exposes no Java methods to the web content.
        web.evaluateJavascript("window.dispatchEvent(new Event('dn-before-back',{cancelable:true}))", allow -> {
            if (isFinishing() || isDestroyed() || "false".equals(allow)) return;
            if (web.canGoBack()) web.goBack();
            else finish();
        });
    }

    @Override
    public void onBackPressed() {
        navigateBack();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        updates.save(state);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onPause() {
        content.removeCallbacks(launchTimeout);
        updates.pause();
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        if (content.getForeground() != null && launchError == null) {
            content.removeCallbacks(launchTimeout);
            content.postDelayed(launchTimeout, LAUNCH_TIMEOUT_MS);
        }
        updates.resume();
    }

    @Override
    protected void onDestroy() {
        content.removeCallbacks(launchTimeout);
        if (launchError != null) launchError.dismiss();
        client.close();
        updates.close();
        finishSelection(null);
        content.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
