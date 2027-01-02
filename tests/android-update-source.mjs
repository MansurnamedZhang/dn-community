// Run with JAVA_HOME pointing to JDK 21. Only the Android/JSON boundaries and HTTP transport are fakes.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const javaHome = process.env.JAVA_HOME
if (!javaHome) throw new Error('Set JAVA_HOME to JDK 21')
const source = fileURLToPath(
  new URL('../android/app/src/main/java/org/example/yinglijian/UpdateSource.java', import.meta.url),
)
const work = mkdtempSync(join(tmpdir(), 'dn-update-test-'))
function run(tool, ...args) {
  const exe = process.platform === 'win32' ? tool + '.exe' : tool
  execFileSync(join(javaHome, 'bin', exe), args, { cwd: work, stdio: 'inherit', timeout: 30000 })
}

// Minimal Android surfaces for exercising the real controller and its background executor.
const androidStubs = {
  'R.java': `package android;
    public class R { public static class attr { public static int progressBarStyleHorizontal; } }`,
  'SharedPreferences.java': `package android.content;
    public class SharedPreferences {
        public long getLong(String key, long fallback) { return fallback; }
        public int getInt(String key, int fallback) { return fallback; }
        public SharedPreferences edit() { return this; }
        public SharedPreferences putLong(String key, long value) { return this; }
        public SharedPreferences putInt(String key, int value) { return this; }
        public SharedPreferences remove(String key) { return this; }
        public void apply() {}
    }`,
  'ColorStateList.java': `package android.content.res;
    public class ColorStateList { public static ColorStateList valueOf(int color) { return null; } }`,
  'Bundle.java': `package android.os;
    public class Bundle extends java.util.HashMap<String, Object> {
        public void putString(String k, String v) { put(k, v); }
        public void putInt(String k, int v) { put(k, v); }
        public String getString(String k) { return (String) get(k); }
        public int getInt(String k) { return (int) getOrDefault(k, 0); }
    }`,
  'Formatter.java': `package android.text.format;
    public class Formatter { public static String formatFileSize(Object c, long n) { return "" + n; } }`,
  'Button.java': `package android.widget;
    public class Button {
        private java.util.function.Consumer<Button> click;
        public void setOnClickListener(java.util.function.Consumer<Button> action) { click = action; }
        public void setTextColor(int color) {}
        public void performClick() { click.accept(this); }
    }`,
  'ProgressBar.java': `package android.widget;
    public class ProgressBar {
        public ProgressBar(Object context, Object attrs, int style) {}
        public void setIndeterminate(boolean value) {}
        public void setIndeterminateTintList(Object colors) {}
        public void setProgressTintList(Object colors) {}
        public void setPadding(int a, int b, int c, int d) {}
        public void setProgress(int percent) {}
    }`,
  'Toast.java': `package android.widget;
    public class Toast {
        public static int LENGTH_SHORT;
        public static String shown;
        private final String text;
        private Toast(String text) { this.text = text; }
        public static Toast makeText(Object c, String text, int duration) { return new Toast(text); }
        public void show() { shown = text; }
    }`,
  'AlertDialog.java': `package android.app;
    import android.widget.Button;
    import java.util.function.*;
    public class AlertDialog {
        public static final int BUTTON_POSITIVE = -1, BUTTON_NEGATIVE = -2;
        public static AlertDialog visible;
        final Button positive = new Button(), negative = new Button();
        Consumer<AlertDialog> onDismiss;
        public void setOnDismissListener(Consumer<AlertDialog> listener) { onDismiss = listener; }
        public void show() { visible = this; }
        public boolean isShowing() { return visible == this; }
        public void dismiss() { if (isShowing()) { visible = null; onDismiss.accept(this); } }
        public void setTitle(String title) {}
        public Button getButton(int which) { return which == BUTTON_POSITIVE ? positive : negative; }
        public static class Builder {
            final AlertDialog dialog = new AlertDialog();
            public Builder(Object c) {}
            public Builder setTitle(String title) { return this; }
            public Builder setMessage(String text) { return this; }
            public Builder setView(Object view) { return this; }
            public Builder setOnCancelListener(Consumer<AlertDialog> cancel) { return this; }
            public Builder setNegativeButton(String label, BiConsumer<AlertDialog, Integer> click) {
                dialog.negative.setOnClickListener(b -> { if (click != null) click.accept(dialog, -2); dialog.dismiss(); });
                return this;
            }
            public Builder setPositiveButton(String label, BiConsumer<AlertDialog, Integer> click) {
                dialog.positive.setOnClickListener(b -> { click.accept(dialog, -1); dialog.dismiss(); });
                return this;
            }
            public AlertDialog create() { return dialog; }
        }
    }`,
}

try {
  for (const [file, code] of Object.entries(androidStubs)) writeFileSync(join(work, file), code)
  writeFileSync(
    join(work, 'Context.java'),
    `
package android.content;
public class Context {
    public String getPackageName() { return "org.example.yinglijian"; }
    public java.io.File getCacheDir() { return new java.io.File("cache"); }
}
`,
  )
  writeFileSync(
    join(work, 'JSONObject.java'),
    `
package org.json;
public class JSONObject extends java.util.HashMap<String, Object> {
    public static JSONObject fixture;
    public JSONObject() {}
    public JSONObject(String token) {
        if (!"fixture".equals(token)) throw new AssertionError("Unexpected manifest");
        putAll(fixture);
    }
    public String getString(String key) { return (String) get(key); }
    public long getLong(String key) { return ((Number) get(key)).longValue(); }
    public int getInt(String key) { return ((Number) get(key)).intValue(); }
}
`,
  )
  writeFileSync(
    join(work, 'UpdateTest.java'),
    String.raw`
package org.example.yinglijian;

import android.content.Context;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.file.Files;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import static java.nio.charset.StandardCharsets.UTF_8;

final class BuildConfig {
    static final String ORIGIN = "https://test.invalid";
    static final String IMAGES = "https://images.invalid";
    static final int VERSION_CODE = 10;
    static final String VERSION_NAME = "1.2.3-preview.10";
    static final boolean QA = true;
}

final class MainActivity extends Context {
    static final int MODE_PRIVATE = 0;
    final float density = 1;
    MainActivity getResources() { return this; }
    MainActivity getDisplayMetrics() { return this; }
    SharedPreferences getSharedPreferences(String name, int mode) { return new SharedPreferences(); }
    boolean isFinishing() { return false; }
    boolean isDestroyed() { return false; }
    final Queue<Runnable> callbacks = new ConcurrentLinkedQueue<>();
    void runOnUiThread(Runnable callback) { callbacks.add(callback); }
    void drain() {
        // A new worker launched by a callback belongs to the next UI turn.
        for (int count = callbacks.size(); count > 0; count--) callbacks.remove().run();
    }

    // Keep worker completion separate from UI delivery. No timing assumptions or sleeps.
    void awaitWorker(UpdateController controller) throws Exception {
        java.lang.reflect.Field task = UpdateController.class.getDeclaredField("task");
        task.setAccessible(true);
        Future<?> pending = (Future<?>) task.get(controller);
        assert pending != null : "Expected background work";
        pending.get(5, TimeUnit.SECONDS);
    }
}

final class ApkInstaller {
    static int installs, settings;
    static boolean permission = true;
    static boolean allowed(MainActivity activity) { return permission; }
    static void openSettings(MainActivity activity) { settings++; }
    static void install(MainActivity activity, File file) { assert file.isFile(); installs++; }
    static PublicKey installedPublicKey(Context context) { return UpdateTest.keys.getPublic(); }
    static boolean verified, rejectApk, cancelDuringVerify;
    static void verify(Context context, File file, int version) {
        assert version == 11 && file.isFile() && file.getName().endsWith(".apk");
        if (rejectApk) throw new SecurityException("Rejected by Android");
        if (cancelDuringVerify) Thread.currentThread().interrupt();
        verified = true;
    }
}

public class UpdateTest {
    static final Context context = new Context();
    static final byte[] apk = new byte[40000]; // span two transfer buffers
    static KeyPair keys;
    static String hash;
    static byte[] response = apk;
    static int status = 200, manifestStatus = 200, manifests, downloads;

    interface Action { void run() throws Exception; }
    static void rejects(Class<? extends Exception> type, Action action) throws Exception {
        try {
            action.run();
        } catch (Exception e) {
            if (type.isInstance(e)) return;
            throw e;
        }
        throw new AssertionError("Expected " + type.getName());
    }

    // Sign even malformed fields so signature failure cannot mask a missing validation rule.
    static JSONObject signed(int version, String name, String digest, long size) throws Exception {
        JSONObject doc = new JSONObject();
        doc.put("packageName", context.getPackageName());
        doc.put("versionCode", version);
        doc.put("versionName", name);
        doc.put("sha256", digest);
        doc.put("size", size);
        doc.put("notes", "更新说明\n第二行");
        doc.put("downloadUrl", BuildConfig.IMAGES + "/dn-v1/android/preview/" + digest
                + "/DN-Yinglijian-" + name + ".apk?sign=0123456789abcdef0123456789abcdef&t=1800000000");
        Signature signature = Signature.getInstance("SHA256withRSA");
        signature.initSign(keys.getPrivate());
        signature.update(String.join("\n", context.getPackageName(), String.valueOf(version), name,
                String.valueOf(size), digest, doc.getString("notes")).getBytes(UTF_8));
        doc.put("signature", Base64.getEncoder().encodeToString(signature.sign()));
        return doc;
    }

    static void invalid(JSONObject doc) throws Exception {
        rejects(SecurityException.class, () -> new UpdateSource.Release(doc, context.getPackageName(), keys.getPublic()));
    }

    static void offline() {
        URL.setURLStreamHandlerFactory(protocol -> new URLStreamHandler() {
            protected URLConnection openConnection(URL url) {
                boolean manifest = url.toString().equals(BuildConfig.ORIGIN + "/api/android/preview");
                if (!manifest && !url.toString().equals(JSONObject.fixture.getString("downloadUrl")))
                    throw new AssertionError("Unexpected URL");
                if (manifest) manifests++;
                else downloads++;
                return new HttpURLConnection(url) {
                    public void connect() {}
                    public void disconnect() {}
                    public boolean usingProxy() { return false; }
                    public String getContentType() { return "application/json"; }
                    public int getResponseCode() {
                        assert !getInstanceFollowRedirects() && !getUseCaches();
                        return manifest ? manifestStatus : status;
                    }
                    public long getContentLengthLong() { return -1; }
                    public InputStream getInputStream() {
                        return new ByteArrayInputStream(manifest ? "fixture".getBytes(UTF_8) : response);
                    }
                };
            }
        });
    }

    static void noManifestCheck() throws Exception {
        MainActivity activity = new MainActivity();
        UpdateController controller = new UpdateController(activity, null);
        int transfers = downloads;
        try {
            controller.resume();
            controller.checkNow();
            activity.awaitWorker(controller);
            activity.drain();
            assert "当前站点暂未提供在线更新".equals(android.widget.Toast.shown);
            assert AlertDialog.visible == null && downloads == transfers && ApkInstaller.installs == 0;
        } finally {
            controller.close();
        }
        System.out.println("PASS UpdateController: missing manifest on manual check");
    }

    static void foregroundChecks(JSONObject doc, File file) throws Exception {
        for (String scenario : Arrays.asList("download", "queued", "withdrawn", "removed", "cancel", "pausedAgain")) {
            JSONObject.fixture = doc;
            if (scenario.equals("download")) Files.delete(file.toPath());
            else Files.write(file.toPath(), apk);
            MainActivity activity = new MainActivity();
            UpdateController controller = new UpdateController(activity, null);
            try {
                controller.resume();
                controller.checkNow();
                activity.awaitWorker(controller);
                activity.drain();
                AlertDialog.visible.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                controller.pause();
                activity.awaitWorker(controller);
                if (!scenario.equals("queued")) activity.drain();
                assert ApkInstaller.installs == 0 && file.isFile();

                if (scenario.equals("withdrawn")) JSONObject.fixture = signed(10, doc.getString("versionName"), hash, apk.length);
                if (scenario.equals("removed")) Files.delete(file.toPath());
                int checks = manifests, transfers = downloads;
                ApkInstaller.verified = false;
                controller.resume();
                if (scenario.equals("queued")) activity.drain();
                assert ApkInstaller.installs == 0 : scenario;
                activity.awaitWorker(controller);
                if (scenario.equals("cancel")) {
                    AlertDialog.visible.getButton(AlertDialog.BUTTON_NEGATIVE).performClick();
                }
                if (scenario.equals("pausedAgain")) {
                    controller.pause();
                    activity.drain();
                    assert ApkInstaller.installs == 0 && manifests == checks + 1;
                    controller.resume();
                    activity.awaitWorker(controller);
                }
                activity.drain();
                boolean invalid = scenario.equals("withdrawn") || scenario.equals("removed");
                assert ApkInstaller.verified == !invalid : scenario;
                assert ApkInstaller.installs == (invalid || scenario.equals("cancel") ? 0 : 1) : scenario;
                assert manifests == checks + (scenario.equals("pausedAgain") ? 2 : 1) : scenario;
                assert downloads == transfers : "Unexpected resumed download";
            } finally {
                controller.close();
                ApkInstaller.installs = 0;
            }
        }
        System.out.println("PASS UpdateController: foreground recheck, queued results, withdrawal, eviction and cancellation");
    }

    static void permissionChecks() throws Exception {
        int transfers = downloads;
        MainActivity activity = new MainActivity();
        UpdateController controller = new UpdateController(activity, null);
        ApkInstaller.permission = false;
        try {
            controller.resume();
            controller.checkNow();
            activity.awaitWorker(controller);
            activity.drain();
            AlertDialog.visible.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
            activity.awaitWorker(controller);
            activity.drain();
            assert ApkInstaller.settings == 0 && ApkInstaller.installs == 0;
            int checks = manifests;
            AlertDialog.visible.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
            controller.pause();
            controller.resume();
            assert manifests == checks && ApkInstaller.settings == 1 && ApkInstaller.installs == 0;
            AlertDialog.visible.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
            controller.pause();
            android.os.Bundle state = new android.os.Bundle();
            controller.save(state);
            controller.close();
            ApkInstaller.permission = true;
            controller = new UpdateController(activity, state);
            controller.resume();
            activity.awaitWorker(controller);
            activity.drain();
            assert manifests == checks + 1 && downloads == transfers;
            assert ApkInstaller.settings == 2 && ApkInstaller.installs == 1;
            controller.pause();
            controller.resume();
            assert ApkInstaller.installs == 1 && AlertDialog.visible == null;
        } finally {
            controller.close();
        }
        System.out.println("PASS UpdateController: denied permission, explicit settings retry and recreation");
    }

    public static void main(String[] args) throws Exception {
        offline();
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        keys = generator.generateKeyPair();
        new Random(42).nextBytes(apk);
        StringBuilder sum = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(apk)) sum.append(String.format("%02x", b));
        hash = sum.toString();
        String name = "1.2.3-preview.11";
        JSONObject doc = signed(11, name, hash, apk.length);
        JSONObject.fixture = doc;
        manifestStatus = 404;
        rejects(UpdateSource.NoManifestException.class, () -> UpdateSource.check(context));
        noManifestCheck();
        manifestStatus = 503;
        rejects(IOException.class, () -> UpdateSource.check(context));
        manifestStatus = 200;
        UpdateSource.Release selected = UpdateSource.check(context);
        assert selected.versionCode == 11 && selected.sha256.equals(hash);
        rejects(SecurityException.class, () -> new UpdateSource.Release(doc, "wrong.package", keys.getPublic()));
        rejects(SecurityException.class, () -> new UpdateSource.Release(doc, context.getPackageName(), generator.generateKeyPair().getPublic()));
        for (String key : Arrays.asList("notes", "versionCode", "size")) {
            JSONObject changed = new JSONObject();
            changed.putAll(doc);
            changed.put(key, key.equals("notes") ? "changed" : 12);
            invalid(changed);
        }
        String url = doc.getString("downloadUrl");
        for (String bad : Arrays.asList(url.replace("https:", "http:"), url.replace(BuildConfig.IMAGES, BuildConfig.ORIGIN),
                url.replace("images.invalid/", "images.invalid.evil.invalid/"),
                url.replace(hash, "wrong"), url.replace(name, "other"), url + "&next=1", url.replace("sign=", "sign=z"))) {
            doc.put("downloadUrl", bad);
            invalid(doc);
        }
        doc.put("downloadUrl", url);
        invalid(signed(0, name, hash, apk.length));
        invalid(signed(11, "1.2.3", hash, apk.length));
        invalid(signed(11, name, hash.substring(1), apk.length));
        invalid(signed(11, name, hash.toUpperCase(Locale.ROOT), apk.length));
        invalid(signed(11, name, hash, 0));
        invalid(signed(11, name, hash, 96L * 1024 * 1024 + 1));
        for (int version : new int[]{9, 10}) {
            JSONObject.fixture = signed(version, name, hash, apk.length);
            assert UpdateSource.check(context) == null;
        }

        Action download = () -> UpdateSource.download(context, selected, (done, total) -> {});
        JSONObject.fixture = signed(12, name, hash, apk.length);
        rejects(IOException.class, download);
        JSONObject.fixture = doc;
        status = 302;
        rejects(IOException.class, download);
        status = 404;
        rejects(IOException.class, download);
        status = 200;
        response = Arrays.copyOf(apk, apk.length - 1);
        rejects(IOException.class, download);
        response = Arrays.copyOf(apk, apk.length + 1);
        rejects(IOException.class, download);
        response = apk.clone();
        response[0] ^= 1;
        rejects(SecurityException.class, download);
        assert !ApkInstaller.verified;
        assert new File(context.getCacheDir(), "updates").list().length == 0;
        response = apk;
        assert !UpdateSource.hasCache(context, selected);
        long[] progress = {0};
        File file = UpdateSource.download(context, selected, (done, total) -> {
            assert done > progress[0] && done <= total && total == apk.length;
            progress[0] = done;
        });
        assert progress[0] == apk.length && ApkInstaller.verified;
        assert file.getName().equals(hash + ".apk") && Arrays.equals(Files.readAllBytes(file.toPath()), apk);
        assert UpdateSource.hasCache(context, selected);

        // Retrying after cancelling the system installer still needs a fresh manifest, but no APK request.
        int requests = downloads;
        int checks = manifests;
        assert file.setLastModified(System.currentTimeMillis() - 2L * 86400000);
        status = 503;
        ApkInstaller.verified = false;
        assert UpdateSource.download(context, selected, (done, total) -> {
            throw new AssertionError("Unexpected transfer");
        }).equals(file);
        assert ApkInstaller.verified && manifests == checks + 1 && downloads == requests;
        ApkInstaller.verified = false;
        assert UpdateSource.verifiedCache(context, hash, 11).equals(file) && ApkInstaller.verified;
        assert manifests == checks + 2 && downloads == requests;
        rejects(SecurityException.class, () -> UpdateSource.verifiedCache(context, hash, 10));
        rejects(SecurityException.class, () -> UpdateSource.verifiedCache(context, "../" + hash, 11));

        Action resume = () -> UpdateSource.verifiedCache(context, hash, 11);
        ApkInstaller.verified = false;
        manifestStatus = 404;
        rejects(UpdateSource.NoManifestException.class, download);
        rejects(UpdateSource.NoManifestException.class, resume);
        manifestStatus = 503;
        rejects(IOException.class, download);
        rejects(IOException.class, resume);
        manifestStatus = 200;
        JSONObject.fixture = signed(11, name, hash, apk.length);
        JSONObject.fixture.put("notes", "tampered");
        rejects(SecurityException.class, download);
        rejects(SecurityException.class, resume);
        String other = (hash.startsWith("1") ? "0" : "1") + hash.substring(1);
        for (JSONObject replacement : Arrays.asList(signed(10, name, hash, apk.length),
                signed(12, name, hash, apk.length), signed(11, name, other, apk.length),
                signed(11, name, hash, apk.length + 1))) {
            JSONObject.fixture = replacement;
            rejects(IOException.class, download);
            rejects(IOException.class, resume);
        }
        assert !ApkInstaller.verified && downloads == requests && file.isFile();
        JSONObject.fixture = doc;
        ApkInstaller.rejectApk = true;
        rejects(SecurityException.class, download);
        rejects(SecurityException.class, resume);
        ApkInstaller.rejectApk = false;
        ApkInstaller.cancelDuringVerify = true;
        rejects(InterruptedIOException.class, download);
        assert Thread.interrupted();
        ApkInstaller.cancelDuringVerify = false;
        assert downloads == requests && file.isFile();

        // Damaged bytes cannot be installed from settings. Only an explicit retry can fetch a replacement.
        status = 200;
        byte[] damaged = apk.clone();
        damaged[0] ^= 1;
        Files.write(file.toPath(), damaged);
        ApkInstaller.verified = false;
        rejects(SecurityException.class, resume);
        assert !ApkInstaller.verified && downloads == requests;
        download.run();
        assert downloads == requests + 1 && ApkInstaller.verified && Arrays.equals(Files.readAllBytes(file.toPath()), apk);

        requests = downloads;
        Files.write(file.toPath(), new byte[]{1,2,3});
        assert !UpdateSource.hasCache(context, selected);
        rejects(IOException.class, resume);
        assert downloads == requests;
        rejects(InterruptedIOException.class, () -> UpdateSource.download(context, selected,
                (done, total) -> Thread.currentThread().interrupt()));
        assert Thread.interrupted();
        assert downloads == requests + 1 && file.getParentFile().list().length == 0;
        rejects(IOException.class, resume);
        assert downloads == requests + 1;
        download.run();
        assert downloads == requests + 2 && Arrays.equals(Files.readAllBytes(file.toPath()), apk);
        System.out.println("PASS UpdateSource: signed release refresh, validated reuse, cancellation, repair and cleanup");
        foregroundChecks(doc, file);
        permissionChecks();
    }
}
`,
  )
  run(
    'javac',
    '--release',
    '8',
    '-Xlint:-options',
    '-encoding',
    'UTF-8',
    '-d',
    '.',
    source,
    join(dirname(source), 'UpdateController.java'),
    ...Object.keys(androidStubs),
    'Context.java',
    'JSONObject.java',
    'UpdateTest.java',
  )
  run('java', '-ea', '-cp', '.', 'org.example.yinglijian.UpdateTest')
} finally {
  rmSync(work, { recursive: true, force: true })
}
