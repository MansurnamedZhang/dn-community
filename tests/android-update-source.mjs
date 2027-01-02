// Run with JAVA_HOME pointing to JDK 21. Only the Android/JSON boundaries and HTTP transport are fakes.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

try {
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
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.file.Files;
import java.security.*;
import java.util.*;
import static java.nio.charset.StandardCharsets.UTF_8;

final class BuildConfig {
    static final String ORIGIN = "https://test.invalid";
    static final String IMAGES = "https://images.invalid";
    static final int VERSION_CODE = 10;
}

final class ApkInstaller {
    static PublicKey installedPublicKey(Context context) { return UpdateTest.keys.getPublic(); }
    static boolean verified;
    static void verify(Context context, File file, int version) {
        assert version == 11 && file.isFile() && file.getName().endsWith(".apk");
        verified = true;
    }
}

public class UpdateTest {
    static final Context context = new Context();
    static final byte[] apk = new byte[40000]; // span two transfer buffers
    static KeyPair keys;
    static String hash;
    static byte[] response = apk;
    static int manifestStatus = 200;
    static int status = 200;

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
        long[] progress = {0};
        File file = UpdateSource.download(context, selected, (done, total) -> {
            assert done > progress[0] && done <= total && total == apk.length;
            progress[0] = done;
        });
        assert progress[0] == apk.length && ApkInstaller.verified;
        assert file.getName().equals(hash + ".apk") && Arrays.equals(Files.readAllBytes(file.toPath()), apk);
        ApkInstaller.verified = false;
        assert UpdateSource.verifiedCache(context, hash, 11).equals(file) && ApkInstaller.verified;
        rejects(SecurityException.class, () -> UpdateSource.verifiedCache(context, hash, 10));
        rejects(SecurityException.class, () -> UpdateSource.verifiedCache(context, "../" + hash, 11));
        Files.write(file.toPath(), new byte[]{1,2,3});
        rejects(SecurityException.class, () -> UpdateSource.verifiedCache(context, hash, 11));
        Files.delete(file.toPath());
        rejects(IOException.class, () -> UpdateSource.verifiedCache(context, hash, 11));
        System.out.println("PASS UpdateSource: RSA, release validation, version checks, offline download and cleanup");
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
    'Context.java',
    'JSONObject.java',
    'UpdateTest.java',
  )
  run('java', '-ea', '-cp', '.', 'org.example.yinglijian.UpdateTest')
} finally {
  rmSync(work, { recursive: true, force: true })
}
