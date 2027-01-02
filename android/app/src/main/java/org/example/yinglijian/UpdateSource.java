package org.example.yinglijian;

import android.content.Context;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.util.Base64;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/** A trusted origin announces releases. No WebView content chooses a URL or an APK. */
final class UpdateSource {
    private static final int MAX_MANIFEST = 16384;
    private static final long MAX_APK = 96L * 1024 * 1024;
    private static final String CDN = BuildConfig.IMAGES + "/dn-v1/android/preview/";

    private UpdateSource() {}

    /** A site can run without publishing an update manifest. */
    static final class NoManifestException extends Exception {}

    interface Progress {
        void update(long received, long total);
    }

    static final class Release {
        final int versionCode;
        final long size;
        final String versionName, notes, sha256, url;

        Release(JSONObject doc, String appId, PublicKey key) throws Exception {
            versionCode = doc.getInt("versionCode");
            versionName = doc.getString("versionName");
            notes = doc.getString("notes");
            size = doc.getLong("size");
            sha256 = doc.getString("sha256");
            url = doc.getString("downloadUrl");
            if (!appId.equals(doc.getString("packageName")) || versionCode < 1 ||
                    !versionName.matches("[0-9]{1,5}(\\.[0-9]{1,5}){2}-preview\\.[1-9][0-9]{0,5}") ||
                    size <= 0 || size > MAX_APK || !sha256.matches("[0-9a-f]{64}") ||
                    notes.length() > 600 || notes.indexOf('\r') >= 0) {
                throw new SecurityException("Invalid release");
            }
            String prefix = CDN + sha256 + "/DN-Yinglijian-" + versionName + ".apk?";
            if (!url.startsWith(prefix) || !url.substring(prefix.length()).matches("sign=[0-9a-f]{32}&t=[0-9]{10}"))
                throw new SecurityException("Invalid download source");
            String payload = appId + "\n" + versionCode + "\n" + versionName + "\n" + size + "\n" + sha256 + "\n" + notes;
            Signature verifier = Signature.getInstance("SHA256withRSA");
            verifier.initVerify(key);
            verifier.update(payload.getBytes(StandardCharsets.UTF_8));
            if (!verifier.verify(Base64.getDecoder().decode(doc.getString("signature"))))
                throw new SecurityException("Untrusted release");
        }
    }

    private static void checkCancelled() throws InterruptedIOException {
        if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException("Cancelled");
    }

    private static HttpURLConnection connect(String url) throws Exception {
        checkCancelled();
        HttpURLConnection request = (HttpURLConnection) new URL(url).openConnection();
        request.setInstanceFollowRedirects(false);
        request.setUseCaches(false);
        request.setConnectTimeout(10000);
        request.setReadTimeout(15000);
        request.setRequestProperty("Accept-Encoding", "identity");
        return request;
    }

    private static Release fetch(Context context) throws Exception {
        HttpURLConnection request = connect(BuildConfig.ORIGIN + "/api/android/preview");
        try {
            int status = request.getResponseCode();
            if (status == HttpURLConnection.HTTP_NOT_FOUND) throw new NoManifestException();
            if (status != HttpURLConnection.HTTP_OK || request.getContentType() == null ||
                    !request.getContentType().toLowerCase(Locale.ROOT).startsWith("application/json") ||
                    request.getContentLengthLong() > MAX_MANIFEST)
                throw new IOException("Release unavailable");
            try (InputStream input = request.getInputStream()) {
                ByteArrayOutputStream result = new ByteArrayOutputStream();
                byte[] buffer = new byte[2048];
                int n;
                while ((n = input.read(buffer)) != -1) {
                    checkCancelled();
                    if (result.size() + n > MAX_MANIFEST) throw new IOException("Release too large");
                    result.write(buffer, 0, n);
                }
                JSONObject doc = new JSONObject(new String(result.toByteArray(), StandardCharsets.UTF_8));
                return new Release(doc, context.getPackageName(), ApkInstaller.installedPublicKey(context));
            }
        } finally {
            request.disconnect();
        }
    }

    static Release check(Context context) throws Exception {
        Release release = fetch(context);
        return release.versionCode > BuildConfig.VERSION_CODE ? release : null;
    }

    static void transfer(InputStream input, OutputStream output, Release release, Progress progress) throws Exception {
        verifyBytes(input, output, release.size, release.sha256, progress);
    }

    static File verifiedCache(Context context, String hash, int version) throws Exception {
        if (!hash.matches("[a-f0-9]{64}") || version <= BuildConfig.VERSION_CODE)
            throw new SecurityException("Invalid cached release");
        File file = new File(new File(context.getCacheDir(), "updates"), hash + ".apk");
        long size = file.length();
        File expected = new File(new File(context.getCacheDir().getCanonicalFile(), "updates"), hash + ".apk");
        if (!file.isFile() || size < 1 || size > MAX_APK || !file.getCanonicalFile().equals(expected))
            throw new IOException("Invalid cached file");
        try (FileInputStream in = new FileInputStream(file)) {
            verifyBytes(in, null, size, hash, null);
        }
        ApkInstaller.verify(context, file, version);
        return file;
    }

    private static void verifyBytes(InputStream input, OutputStream output, long size, String hash,
                                    Progress progress) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] bytes = new byte[32768];
        long total = 0;
        long start = System.nanoTime();
        int count;
        while ((count = input.read(bytes)) != -1) {
            checkCancelled();
            total += count;
            if (total > size || System.nanoTime() - start > TimeUnit.MINUTES.toNanos(15))
                throw new IOException("Unexpected transfer");
            if (output != null) output.write(bytes, 0, count);
            digest.update(bytes, 0, count);
            if (progress != null) progress.update(total, size);
        }
        if (total != size) throw new IOException("Incomplete download");
        StringBuilder sum = new StringBuilder(64);
        for (byte b : digest.digest()) sum.append(String.format(Locale.ROOT, "%02x", b & 255));
        if (!hash.contentEquals(sum)) throw new SecurityException("Invalid download");
    }

    static File download(Context context, Release selected, Progress progress) throws Exception {
        // Refresh the 10-minute CDN ticket, and stop if the operator changed the release.
        Release release = check(context);
        if (release == null || selected.versionCode != release.versionCode || !selected.sha256.equals(release.sha256))
            throw new IOException("Release changed");
        File directory = new File(context.getCacheDir(), "updates");
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("No cache");
        File[] files = directory.listFiles();
        if (files != null) for (File old : files) {
            if (old.isFile() && (old.getName().matches("[0-9a-f]{64}\\.apk|part-[0-9]+\\.apk"))
                    && old.lastModified() < System.currentTimeMillis() - TimeUnit.DAYS.toMillis(1))
                old.delete();
        }
        if (directory.getUsableSpace() < release.size + 1024 * 1024) throw new IOException("Not enough space");
        File temp = File.createTempFile("part-", ".apk", directory);
        File target = new File(directory, release.sha256 + ".apk");
        try {
            HttpURLConnection request = connect(release.url);
            try {
                if (request.getResponseCode() != 200) throw new IOException("Download unavailable");
                long length = request.getContentLengthLong();
                if (length != -1 && length != release.size) throw new IOException("Unexpected file length");
                try (InputStream input = request.getInputStream(); FileOutputStream output = new FileOutputStream(temp)) {
                    transfer(input, output, release, progress);
                    output.getFD().sync();
                }
            } finally {
                request.disconnect();
            }
            checkCancelled();
            ApkInstaller.verify(context, temp, release.versionCode);
            checkCancelled();
            if (!temp.renameTo(target)) throw new IOException("Cannot save app");
            return target;
        } finally {
            if (temp.exists()) temp.delete();
        }
    }
}
