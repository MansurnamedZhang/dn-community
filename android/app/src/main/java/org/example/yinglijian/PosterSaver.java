package org.example.yinglijian;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Process;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;

import java.io.IOException;
import java.io.OutputStream;

/** A single-purpose channel. The document picker alone supplies the destination. */
final class PosterSaver {
    static final int CREATE_POSTER = 2;
    private static final int MAX_BYTES = 8 * 1024 * 1024;
    private static final String PNG = "data:image/png;base64,";
    private final Activity activity;
    private WebMessagePort port;
    private boolean busy;
    private Bitmap pending;

    PosterSaver(Activity activity) {
        this.activity = activity;
    }

    void connect(WebView web, Uri origin) {
        if (port != null || activity.isFinishing() || activity.isDestroyed()) return;
        WebMessagePort[] channel = web.createWebMessageChannel();
        port = channel[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override
            public void onMessage(WebMessagePort sender, WebMessage message) {
                if (sender != port || busy) return;
                busy = true;
                String data = message.getData();
                if (data == null || !data.startsWith(PNG)
                        || data.length() > PNG.length() + ((MAX_BYTES + 2) / 3) * 4) {
                    finish("failed");
                    return;
                }
                new Thread(() -> {
                    Bitmap image = decode(data);
                    activity.runOnUiThread(() -> choose(sender, image));
                }).start();
            }
        });
        web.postWebMessage(new WebMessage("dn-poster-port", new WebMessagePort[]{channel[1]}), origin);
    }

    private static Bitmap decode(String data) {
        try {
            byte[] bytes = Base64.decode(data.substring(PNG.length()), Base64.NO_WRAP);
            if (bytes.length > MAX_BYTES) return null;
            BitmapFactory.Options info = new BitmapFactory.Options();
            info.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, info);
            if (!"image/png".equals(info.outMimeType) || info.outWidth != 1080 || info.outHeight != 1440) {
                return null;
            }
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    private void choose(WebMessagePort sender, Bitmap image) {
        if (sender != port) {
            if (image != null) image.recycle();
            return;
        }
        pending = image;
        if (image == null) {
            finish("failed");
            return;
        }
        try {
            activity.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("image/png")
                    .putExtra(Intent.EXTRA_TITLE, "DN营里见.png"), CREATE_POSTER);
        } catch (RuntimeException unavailable) {
            finish("failed");
        }
    }

    void result(int result, Intent data) {
        if (pending == null) return;
        Uri uri = data == null ? null : data.getData();
        if (result == Activity.RESULT_CANCELED) {
            finish("cancelled");
        } else if (result != Activity.RESULT_OK || uri == null || !"content".equals(uri.getScheme())
                || activity.checkUriPermission(uri, Process.myPid(), Process.myUid(),
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) {
            finish("failed");
        } else {
            Bitmap image = pending;
            pending = null;
            WebMessagePort sender = port;
            new Thread(() -> {
                String status = "failed";
                try (OutputStream out = activity.getContentResolver().openOutputStream(uri, "wt")) {
                    // Re-encode pixels only. Never write arbitrary bytes from the WebView.
                    if (out != null && image.compress(Bitmap.CompressFormat.PNG, 100, out)) status = "saved";
                } catch (IOException | RuntimeException error) {
                    status = "failed";
                } finally {
                    image.recycle();
                }
                String reply = status;
                activity.runOnUiThread(() -> {
                    if (sender == port) finish(reply);
                });
            }).start();
        }
    }

    private void finish(String status) {
        if (pending != null) pending.recycle();
        pending = null;
        busy = false;
        if (port != null) port.postMessage(new WebMessage(status));
    }

    void close() {
        if (port != null) port.close();
        port = null;
        finish("cancelled");
    }
}
