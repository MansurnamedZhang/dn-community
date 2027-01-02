package org.example.yinglijian;

import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.os.Bundle;
import android.text.format.Formatter;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.Toast;

import java.io.File;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/** Owns one foreground update flow. Only the network and verification work runs off the UI thread. */
final class UpdateController {
    private static final int GREEN = 0xff176946;
    private static final long CHECK_INTERVAL = TimeUnit.HOURS.toMillis(6);
    private static final long REMIND_INTERVAL = TimeUnit.HOURS.toMillis(24);
    private final MainActivity activity;
    private final SharedPreferences prefs;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private boolean resumed;
    private boolean closed;
    private boolean manual;
    private int generation;
    private int foregroundSession;
    private Future<?> task;
    private Runnable deferred;
    private AlertDialog dialog;
    private String awaitingPermission;
    private int awaitingVersion;

    UpdateController(MainActivity activity, Bundle state) {
        this.activity = activity;
        prefs = activity.getSharedPreferences("updates", MainActivity.MODE_PRIVATE);
        if (state != null) {
            awaitingPermission = state.getString("dn.apk.digest");
            awaitingVersion = state.getInt("dn.apk.version");
        }
    }

    void save(Bundle state) {
        if (awaitingPermission == null) return;
        state.putString("dn.apk.digest", awaitingPermission);
        state.putInt("dn.apk.version", awaitingVersion);
    }

    void resume() {
        if (closed || resumed) return;
        resumed = true;
        if (!foreground()) return;
        if (awaitingPermission != null && task == null && deferred == null) {
            // Android can recreate this activity while the system settings screen is in front.
            String digest = awaitingPermission;
            int version = awaitingVersion;
            try {
                if (!ApkInstaller.allowed(activity)) {
                    awaitingPermission = null;
                    requestPermission(digest, version, true);
                    return;
                }
            } catch (RuntimeException unavailable) {
                awaitingPermission = null;
                retry("无法读取营里见的安装权限，请稍后重试。");
                return;
            }
            verifyAndInstall(digest, version);
        } else if (deferred != null) {
            Runnable action = deferred;
            deferred = null;
            action.run();
        } else if (!BuildConfig.QA && task == null && dialog == null
                && !recent("checked", CHECK_INTERVAL) && !recent("failed", TimeUnit.MINUTES.toMillis(1))) {
            check(false);
        }
    }

    void pause() {
        resumed = false;
        foregroundSession++;
    }

    void close() {
        closed = true;
        awaitingPermission = null;
        cancel();
        worker.shutdownNow();
    }

    private boolean foreground() {
        return resumed && !closed && !activity.isFinishing() && !activity.isDestroyed();
    }

    private boolean recent(String key, long interval) {
        long age = System.currentTimeMillis() - prefs.getLong(key, 0);
        return age >= 0 && age < interval;
    }

    void checkNow() {
        if (foreground() && dialog == null && awaitingPermission == null) check(true);
    }

    private void markChecked() {
        prefs.edit().putLong("checked", System.currentTimeMillis()).remove("failed").apply();
    }

    private void check(boolean requested) {
        if (!foreground()) return;
        manual = requested;
        if (manual) showProgress("正在检查应用更新");
        if (task != null) return; // A manual request can join an automatic check.
        submit(() -> {
            UpdateSource.Release release;
            try {
                release = UpdateSource.check(activity);
            } catch (UpdateSource.NoManifestException absent) {
                return () -> {
                    markChecked();
                    if (manual) Toast.makeText(activity, "当前站点暂未提供在线更新", Toast.LENGTH_SHORT).show();
                };
            }
            boolean cached = release != null && UpdateSource.hasCache(activity, release);
            return () -> {
                markChecked();
                if (release == null) {
                    if (manual) Toast.makeText(activity, "营里见应用已是最新版本 " + BuildConfig.VERSION_NAME,
                            Toast.LENGTH_SHORT).show();
                } else if (manual || release.versionCode != prefs.getInt("laterVersion", -1)
                        || !recent("laterTime", REMIND_INTERVAL)) {
                    offer(release, cached);
                }
            };
        }, () -> {
            prefs.edit().putLong("failed", System.currentTimeMillis()).apply();
            if (manual) retry("暂时无法检查更新，请检查网络连接后重试。");
        });
    }

    private void offer(UpdateSource.Release release, boolean cached) {
        String notes = release.notes == null ? "" : release.notes.trim();
        String message = "当前版本 " + BuildConfig.VERSION_NAME + "  ·  安装包 "
                + Formatter.formatFileSize(activity, release.size)
                + (notes.isEmpty() ? "" : "\n\n" + notes)
                + "\n\n网页内容更新无需重装应用。"
                + (cached ? "\n将校验已有安装包，缺失或损坏时才重新下载。" : "")
                + "\n请在系统安装界面确认更新。";
        Runnable later = () -> prefs.edit().putInt("laterVersion", release.versionCode)
                .putLong("laterTime", System.currentTimeMillis()).apply();
        show(new AlertDialog.Builder(activity)
                .setTitle("营里见应用更新 " + release.versionName)
                .setMessage(message)
                .setNegativeButton("稍后", (d, which) -> later.run())
                .setOnCancelListener(d -> later.run())
                .setPositiveButton(cached ? "继续安装" : "下载并安装", (d, which) -> download(release, cached)));
    }

    private void download(UpdateSource.Release release, boolean cached) {
        if (!foreground()) return;
        int session = foregroundSession;
        ProgressBar progress = showProgress(cached ? "正在校验已下载的安装包" : "正在准备下载");
        AlertDialog current = dialog;
        submit(() -> {
            int[] last = {-1};
            File file = UpdateSource.download(activity, release, (bytes, total) -> {
                if (total <= 0) return;
                int percent = (int) Math.min(100, bytes * 100L / total);
                if (percent == last[0]) return;
                last[0] = percent;
                activity.runOnUiThread(() -> {
                    if (dialog != current || closed) return;
                    progress.setIndeterminate(false);
                    progress.setProgress(percent);
                    current.setTitle(percent == 100 ? "正在校验安装包" : "正在下载更新 " + percent + "%");
                });
            });
            return () -> install(file, release.sha256, release.versionCode, session);
        }, () -> retry("无法获取或校验当前版本的安装包。请检查网络和可用空间，再检查应用更新。"));
    }

    private void verifyAndInstall(String digest, int version) {
        int session = foregroundSession;
        showProgress("正在核对版本并校验安装包");
        submit(() -> {
            File file = UpdateSource.verifiedCache(activity, digest, version);
            return () -> install(file, digest, version, session);
        }, () -> {
            awaitingPermission = null;
            retry("无法确认安装包仍是最新版本，请联网后重新检查更新。");
        });
    }

    private void install(File file, String digest, int version, int session) {
        if (!foreground()) return;
        // A result can be deferred or still queued on the UI thread across a pause.
        // Only a fresh foreground check may proceed, without starting another download.
        if (session != foregroundSession) {
            verifyAndInstall(digest, version);
            return;
        }
        awaitingPermission = null;
        try {
            if (ApkInstaller.allowed(activity)) {
                ApkInstaller.install(activity, file);
                return;
            }
            requestPermission(digest, version, false);
        } catch (Exception unavailable) {
            retry("无法启动系统安装程序，请重新检查更新。");
        }
    }

    private void requestPermission(String digest, int version, boolean returned) {
        show(new AlertDialog.Builder(activity)
                .setTitle(returned ? "尚未允许营里见安装应用" : "允许营里见安装应用")
                .setMessage("在系统设置中为「营里见」开启「允许来自此来源的应用」，无需修改浏览器权限。"
                        + "\n\n返回后请在系统安装界面确认。也可以取消，稍后再检查应用更新。")
                .setNegativeButton("取消", null)
                .setPositiveButton("去设置", (d, which) -> {
                    if (!foreground()) return;
                    try {
                        awaitingPermission = digest;
                        awaitingVersion = version;
                        ApkInstaller.openSettings(activity);
                    } catch (Exception unavailable) {
                        awaitingPermission = null;
                        retry("无法打开设置。请在系统的「安装未知应用」中允许营里见安装应用后重试。");
                    }
                }));
    }

    private void retry(String message) {
        show(new AlertDialog.Builder(activity)
                .setTitle("更新未完成").setMessage(message)
                .setNegativeButton("取消", null)
                .setPositiveButton("重试", (d, which) -> check(true)));
    }

    private ProgressBar showProgress(String title) {
        ProgressBar bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        bar.setIndeterminate(true);
        bar.setIndeterminateTintList(ColorStateList.valueOf(GREEN));
        bar.setProgressTintList(ColorStateList.valueOf(GREEN));
        int padding = Math.round(24 * activity.getResources().getDisplayMetrics().density);
        bar.setPadding(padding, padding, padding, 0);
        show(new AlertDialog.Builder(activity).setTitle(title).setView(bar)
                .setOnCancelListener(d -> {
                    if (dialog == d) cancel();
                })
                .setNegativeButton("取消", null));
        // Invalidate the transfer in the click itself, before a queued completion can run.
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setOnClickListener(view -> cancel());
        return bar;
    }

    private void show(AlertDialog.Builder builder) {
        dismiss();
        AlertDialog current = builder.create();
        dialog = current;
        current.setOnDismissListener(d -> {
            if (dialog == current) dialog = null;
        });
        current.show();
        Button positive = current.getButton(AlertDialog.BUTTON_POSITIVE);
        if (positive != null) positive.setTextColor(GREEN);
        current.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(GREEN);
    }

    private void dismiss() {
        if (dialog != null) dialog.dismiss();
        dialog = null;
    }

    private void cancel() {
        awaitingPermission = null;
        generation++;
        if (task != null) task.cancel(true);
        task = null;
        deferred = null;
        dismiss();
    }

    // A cancelled transfer may finish after interruption. Never run its UI callbacks.
    private void submit(Callable<Runnable> operation, Runnable failure) {
        int id = ++generation;
        task = worker.submit(() -> {
            Runnable result;
            try {
                result = operation.call();
            } catch (Exception error) {
                result = failure;
            }
            Runnable action = result;
            activity.runOnUiThread(() -> {
                if (closed || generation != id) return;
                task = null;
                Runnable complete = () -> {
                    // Back/outside taps dismiss synchronously, but onCancel is posted.
                    if (dialog != null && !dialog.isShowing()) return;
                    dismiss();
                    action.run();
                };
                if (foreground()) complete.run();
                else deferred = complete;
            });
        });
    }
}
