package org.example.yinglijian;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.security.PublicKey;
import java.security.cert.CertificateFactory;
import java.util.HashSet;
import java.util.Set;

final class ApkInstaller {
    private static final int SIGNATURE_FLAGS = Build.VERSION.SDK_INT >= 28
            ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;

    private ApkInstaller() {}

    static boolean allowed(Activity activity) {
        return activity.getPackageManager().canRequestPackageInstalls();
    }

    static void openSettings(Activity activity) {
        activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.fromParts("package", activity.getPackageName(), null)));
    }

    static void install(Activity activity, File file) {
        if (!allowed(activity)) throw new SecurityException("Install permission required");
        Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(UpdateFileProvider.uriFor(activity, file), UpdateFileProvider.APK_TYPE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        // Grant access to the chosen system installer only, even if another app handles APKs.
        int flags = PackageManager.MATCH_DEFAULT_ONLY | PackageManager.MATCH_SYSTEM_ONLY;
        RuntimeException failure = new ActivityNotFoundException("System package installer unavailable");
        for (ResolveInfo handler : activity.getPackageManager().queryIntentActivities(intent, flags)) {
            if (!handler.activityInfo.exported) continue;
            intent.setClassName(handler.activityInfo.packageName, handler.activityInfo.name);
            try {
                activity.startActivity(intent);
                return;
            } catch (ActivityNotFoundException | SecurityException unavailable) {
                // An OEM can register a privileged handler alongside the public installer.
                failure = unavailable;
            }
        }
        throw failure;
    }

    static PublicKey installedPublicKey(Context context) throws Exception {
        PackageInfo current = context.getPackageManager().getPackageInfo(context.getPackageName(), SIGNATURE_FLAGS);
        Set<Signature> installed = signers(current);
        if (installed.size() != 1) throw new SecurityException("A single installed signer is required");
        byte[] certificate = installed.iterator().next().toByteArray();
        return CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(certificate)).getPublicKey();
    }

    static void verify(Context context, File file, int expectedVersion) throws Exception {
        PackageManager pm = context.getPackageManager();
        PackageInfo current = pm.getPackageInfo(context.getPackageName(), SIGNATURE_FLAGS);
        PackageInfo update = pm.getPackageArchiveInfo(file.getAbsolutePath(), SIGNATURE_FLAGS);
        if (update == null || !context.getPackageName().equals(update.packageName)
                || update.applicationInfo == null || update.applicationInfo.minSdkVersion > Build.VERSION.SDK_INT) {
            throw new SecurityException("Invalid or incompatible update");
        }
        long version = versionCode(update);
        if (version != expectedVersion || version <= versionCode(current)) {
            throw new SecurityException("Unexpected update version");
        }
        if (!signers(current).equals(signers(update))) {
            throw new SecurityException("Update signer mismatch");
        }
    }

    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    private static Set<Signature> signers(PackageInfo info) {
        Signature[] signatures;
        if (Build.VERSION.SDK_INT >= 28) {
            // Only the current signers count. A shared signing history is insufficient.
            signatures = info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
        } else {
            signatures = info.signatures;
        }
        if (signatures == null || signatures.length == 0) {
            throw new SecurityException("Missing APK signers");
        }
        Set<Signature> result = new HashSet<>();
        for (Signature signature : signatures) {
            if (signature == null || signature.toByteArray().length == 0) {
                throw new SecurityException("Invalid APK signer");
            }
            result.add(signature);
        }
        return result;
    }
}
