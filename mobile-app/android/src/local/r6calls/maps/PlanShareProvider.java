package local.r6calls.maps;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/** Read-only, per-file grants for validated plan files in the private share cache. */
public final class PlanShareProvider extends ContentProvider {
    private static final String MIME = "application/json";
    private static final String SUFFIX = ".planfiles";
    private static final long FILE_LIFETIME = TimeUnit.HOURS.toMillis(24);
    private static final int MAX_SHARED_FILES = 8;
    private static final Pattern TOKEN = Pattern.compile("[0-9a-f]{32}");
    private static final Pattern NAME = Pattern.compile("[a-zA-Z0-9_-]{1,90}\\.r6plan\\.json");

    private static File directory(Context context) { return new File(context.getCacheDir(), "shared-plans"); }

    private static void discard(File directory) {
        File[] children = directory.listFiles((parent, name) -> NAME.matcher(name).matches());
        if (children != null) for (File child : children) child.delete();
        directory.delete();
    }

    private static synchronized Uri stage(Context context, File source, String name) throws IOException {
        if (source == null || !NAME.matcher(name).matches()) throw new IOException("Invalid shared file");
        File root = directory(context).getCanonicalFile();
        if (!root.isDirectory() && !root.mkdirs()) throw new IOException("Share cache unavailable");
        File[] entries = root.listFiles((parent, token) -> TOKEN.matcher(token).matches());
        if (entries == null) throw new IOException("Share cache unavailable");
        Arrays.sort(entries, Comparator.comparingLong(File::lastModified));
        for (int i = 0; i < entries.length; i++) {
            File entry = entries[i];
            if (i <= entries.length - MAX_SHARED_FILES || System.currentTimeMillis() - entry.lastModified() >= FILE_LIFETIME) discard(entry);
        }
        String token = UUID.randomUUID().toString().replace("-", "");
        File targetDir = new File(root, token);
        if (!targetDir.mkdir()) throw new IOException("Share cache unavailable");
        File target = new File(targetDir, name);
        if (!source.renameTo(target)) {
            discard(targetDir);
            throw new IOException("Unable to stage shared file");
        }
        return new Uri.Builder().scheme("content").authority(context.getPackageName() + SUFFIX)
            .appendPath(token).appendPath(name).build();
    }

    static void share(Activity activity, File source, String name) throws IOException {
        Uri uri = stage(activity, source, name);
        Intent send = new Intent(Intent.ACTION_SEND).setType(MIME)
            .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri(name, uri));
        try {
            activity.startActivity(Intent.createChooser(send, "分享战术方案"));
        } catch (RuntimeException error) {
            discard(new File(directory(activity), uri.getPathSegments().get(0)));
            throw error;
        }
    }

    private File resolve(Uri uri) throws FileNotFoundException {
        Context context = getContext();
        List<String> parts = uri.getPathSegments();
        if (context == null || !"content".equals(uri.getScheme()) || !(context.getPackageName() + SUFFIX).equals(uri.getAuthority())
                || parts.size() != 2 || !TOKEN.matcher(parts.get(0)).matches() || !NAME.matcher(parts.get(1)).matches())
            throw new FileNotFoundException("Unknown plan file");
        try {
            File root = directory(context).getCanonicalFile();
            File container = new File(root, parts.get(0));
            File file = new File(container, parts.get(1));
            if (!file.equals(file.getCanonicalFile()) || !file.isFile()
                    || System.currentTimeMillis() - container.lastModified() >= FILE_LIFETIME)
                throw new FileNotFoundException("Plan file unavailable");
            return file;
        } catch (IOException error) { throw new FileNotFoundException("Plan file unavailable"); }
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) {
        try { resolve(uri); return MIME; } catch (FileNotFoundException error) { return null; }
    }
    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Plan files are read-only");
        return ParcelFileDescriptor.open(resolve(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File file;
        try { file = resolve(uri); } catch (FileNotFoundException error) { return null; }
        String[] columns = projection == null ? new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
        Object[] values = new Object[columns.length];
        for (int i = 0; i < columns.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) values[i] = file.getName();
            else if (OpenableColumns.SIZE.equals(columns[i])) values[i] = file.length();
        }
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        cursor.addRow(values);
        return cursor;
    }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] selectionArgs) { throw new UnsupportedOperationException(); }
}

