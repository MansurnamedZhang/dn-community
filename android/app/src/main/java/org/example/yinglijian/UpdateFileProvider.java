package org.example.yinglijian;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.regex.Pattern;

/** Each temporary read grant names one completed update in private cache storage. */
public final class UpdateFileProvider extends ContentProvider {
    static final String APK_TYPE = "application/vnd.android.package-archive";
    private static final Pattern APK_NAME = Pattern.compile("[a-f0-9]{64}\\.apk");

    private static Uri baseUri(Context context) {
        return Uri.parse("content://" + context.getPackageName() + ".updates");
    }

    static Uri uriFor(Context context, File file) {
        Uri uri = Uri.withAppendedPath(baseUri(context), file.getName());
        File apk = resolve(context, uri);
        if (!apk.equals(file) || !apk.isFile()) throw new IllegalArgumentException("Invalid APK file");
        return uri;
    }

    private static String nameOf(Context context, Uri uri) {
        String name = uri.getLastPathSegment();
        if (name == null || !APK_NAME.matcher(name).matches()
                || !Uri.withAppendedPath(baseUri(context), name).equals(uri)) {
            throw new IllegalArgumentException("Invalid APK URI");
        }
        return name;
    }

    private static File resolve(Context context, Uri uri) {
        String name = nameOf(context, uri);
        File cache = context.getCacheDir();
        File file = new File(new File(cache, "updates"), name);
        try {
            // Reject symlinks in both the updates directory and the APK itself.
            File expected = new File(new File(cache.getCanonicalFile(), "updates"), name);
            if (!expected.equals(file.getCanonicalFile())) throw new SecurityException("Invalid APK path");
        } catch (IOException error) {
            throw new SecurityException("Cannot resolve APK path", error);
        }
        return file;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        nameOf(getContext(), uri);
        return APK_TYPE;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        File file = resolve(getContext(), uri);
        String[] columns = projection != null ? projection
                : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        if (!file.isFile()) return cursor;
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String column : columns) {
            if (OpenableColumns.DISPLAY_NAME.equals(column)) row.add(file.getName());
            else if (OpenableColumns.SIZE.equals(column)) row.add(file.length());
            else row.add(null);
        }
        return cursor;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new SecurityException("Read only");
        File file = resolve(getContext(), uri);
        if (!file.isFile()) throw new FileNotFoundException("Update unavailable");
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String selection, String[] args) {
        throw new UnsupportedOperationException();
    }
}
