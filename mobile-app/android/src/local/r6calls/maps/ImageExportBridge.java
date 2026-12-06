package local.r6calls.maps;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;
import org.json.JSONObject;

/** Fixed, write-only PNG export endpoint for the bundled top-level map UI. */
public final class ImageExportBridge {
    static final int PERMISSION_REQUEST = 4621;
    private static final Object PROCESS = new Object();
    private static String processSession;
    private final Activity activity;
    private final Context context;
    private final File directory;
    private final SharedPreferences journal;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Map<String, Session> sessions = new LinkedHashMap<>();
    private boolean enabled, destroyed;

    private static final class Session {
        final String id = UUID.randomUUID().toString(), name;
        final int width, height;
        final long expected;
        final File temporary;
        String state = "receiving", error, code, uri, path;
        volatile boolean cancelled;
        long received;
        int nextIndex;
        FileOutputStream output;
        Session(String name, int width, int height, long expected, File directory) throws IOException {
            this.name = name; this.width = width; this.height = height; this.expected = expected;
            temporary = new File(directory, "export-" + id + ".part");
            output = new FileOutputStream(temporary);
        }
        boolean active() { return state.equals("receiving") || state.equals("awaiting_permission") || state.equals("saving"); }
    }

    ImageExportBridge(Activity activity) {
        this.activity = activity; context = activity.getApplicationContext();
        directory = new File(context.getCacheDir(), "image-exports");
        directory.mkdirs();
        journal = context.getSharedPreferences("image-export-journal", Context.MODE_PRIVATE);
        // A killed process can leave a pending MediaStore row. Delete only the
        // URI recorded by this writer, never scan or modify a user's album.
        synchronized (PROCESS) {
            // Activity replacement must not remove an older writer's live file.
            if (processSession == null) {
                String old = journal.getString("pendingUri", null);
                if (old != null && old.startsWith("content://media/")) {
                    try { context.getContentResolver().delete(Uri.parse(old), null, null); journal.edit().remove("pendingUri").commit(); }
                    catch (RuntimeException ignored) { /* Keep journal and retry at next application start. */ }
                }
                try { recoverLegacy(); } catch (IOException | RuntimeException ignored) { /* Retry once permission is available. */ }
                File[] stale = directory.listFiles();
                if (stale != null) for (File file : stale) {
                    if (file.getName().matches("export-[0-9a-f-]{36}\\.part")) file.delete();
                }
            }
        }
    }

    synchronized void setEnabled(boolean value) { enabled = value && !destroyed; }

    @JavascriptInterface public synchronized String begin(String filename, int width, int height, long estimatedBytes) {
        if (!enabled || destroyed) return failure("untrusted_page", "仅内置地图页面可以导出图片");
        for (Session old : sessions.values()) if (old.active()) return failure("busy", "已有图片正在导出，请稍候");
        try {
            ImageExportCore.filename(filename); ImageExportCore.dimensions(width, height, estimatedBytes);
            final Session session;
            synchronized (PROCESS) {
                if (processSession != null) return failure("busy", "已有图片正在导出或清理，请稍候");
                String oldPending = journal.getString("pendingUri", null);
                if (oldPending != null) {
                    try { context.getContentResolver().delete(Uri.parse(oldPending), null, null); if (!journal.edit().remove("pendingUri").commit()) throw new IOException("无法清理导出记录"); }
                    catch (IOException | RuntimeException error) { return failure("cleanup_failed", "上次未完成图片清理失败，请稍后重试"); }
                }
                if (Build.VERSION.SDK_INT >= 29 || activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) recoverLegacy();
                if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("无法创建图片缓存，请检查手机剩余空间");
                session = new Session(filename, width, height, estimatedBytes, directory);
                processSession = session.id;
            }
            sessions.put(session.id, session);
            while (sessions.size() > 6) sessions.remove(sessions.keySet().iterator().next());
            if (Build.VERSION.SDK_INT <= 28 && activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                session.state = "awaiting_permission";
                activity.runOnUiThread(() -> {
                    synchronized (ImageExportBridge.this) {
                        if (destroyed || !session.active()) return;
                        try { activity.requestPermissions(new String[] {Manifest.permission.WRITE_EXTERNAL_STORAGE}, PERMISSION_REQUEST); }
                        catch (RuntimeException error) { fail(session, "permission_denied", "无法请求相册写入权限，请重试"); }
                    }
                });
            }
            return result(session);
        } catch (IOException | RuntimeException error) { return failure("invalid_export", safe(error)); }
    }

    @JavascriptInterface public synchronized String append(String id, int index, String encoded) {
        Session session = sessions.get(id);
        if (!enabled || destroyed) return failure("untrusted_page", "地图页面已关闭");
        if (session == null) return failure("unknown_session", "导出任务不存在，请重新导出");
        if (!session.state.equals("receiving")) return failure("not_receiving", "当前导出任务不接收数据");
        try {
            if (index != session.nextIndex) throw new IOException("图片分块顺序不正确，请重新导出");
            ImageExportCore.base64(encoded);
            byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
            if (bytes.length == 0 || session.received + bytes.length > session.expected) throw new IOException("图片数据超出预计大小");
            session.output.write(bytes); session.received += bytes.length; session.nextIndex++;
            return result(session);
        } catch (IOException | RuntimeException error) { fail(session, "transfer_failed", safe(error)); return result(session); }
    }

    @JavascriptInterface public synchronized String finish(String id) {
        Session session = sessions.get(id);
        if (!enabled || destroyed) return failure("untrusted_page", "地图页面已关闭");
        if (session == null) return failure("unknown_session", "导出任务不存在，请重新导出");
        if (!session.state.equals("receiving")) return result(session);
        try {
            if (session.received != session.expected) throw new IOException("图片传输不完整，请重新导出");
            session.output.getFD().sync(); session.output.close(); session.output = null;
            session.state = "saving";
            executor.execute(() -> save(session));
        } catch (IOException | RuntimeException error) { fail(session, "transfer_failed", safe(error)); }
        return result(session);
    }

    @JavascriptInterface public synchronized String status(String id) {
        if (!enabled || destroyed) return failure("untrusted_page", "地图页面已关闭");
        Session session = sessions.get(id);
        return session == null ? failure("unknown_session", "导出任务不存在") : result(session);
    }

    @JavascriptInterface public synchronized String cancel(String id) {
        if (!enabled || destroyed) return failure("untrusted_page", "地图页面已关闭");
        Session session = sessions.get(id);
        if (session == null) return failure("unknown_session", "导出任务不存在");
        if (session.active()) {
            session.cancelled = true;
            // The worker owns media cleanup once saving starts. Keep it active
            // until cleanup ends so the next job cannot race the shared journal.
            if (!session.state.equals("saving")) { session.state = "cancelled"; cleanTemporary(session); releaseProcess(session); }
        }
        return result(session);
    }

    synchronized void permissionResult(boolean granted) {
        for (Session session : sessions.values()) if (session.state.equals("awaiting_permission")) {
            if (granted) {
                try { recoverLegacy(); session.state = "receiving"; }
                catch (IOException | RuntimeException error) { fail(session, "cleanup_failed", "无法清理上次未完成的导出，请稍后重试"); }
            }
            else fail(session, "permission_denied", "未获得相册写入权限；可重新点击导出并允许权限");
        }
    }

    synchronized void close() {
        destroyed = true; enabled = false;
        for (Session session : sessions.values()) if (session.active()) {
            session.cancelled = true;
            if (!session.state.equals("saving")) { session.state = "cancelled"; cleanTemporary(session); releaseProcess(session); }
        }
        executor.shutdown(); // Let an in-flight writer remove its own pending row.
    }

    private void save(Session session) {
        Uri media = null;
        File legacy = null, legacyTemporary = null;
        String failedMessage = null;
        final Uri[] scanUri = new Uri[1];
        final boolean[] scanAbandoned = {false};
        try {
            checkCancelled(session);
            ImageExportCore.validatePng(session.temporary, session.width, session.height, session.expected);
            checkCancelled(session);
            if (Build.VERSION.SDK_INT >= 29) {
                ContentResolver resolver = context.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, session.name);
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/R6Maps");
                values.put(MediaStore.Images.Media.IS_PENDING, 1);
                values.put(MediaStore.Images.Media.WIDTH, session.width); values.put(MediaStore.Images.Media.HEIGHT, session.height);
                media = resolver.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values);
                if (media == null) throw new IOException("无法创建相册图片，请检查剩余空间");
                if (!journal.edit().putString("pendingUri", media.toString()).commit()) throw new IOException("无法保存导出记录");
                try (OutputStream output = resolver.openOutputStream(media, "w")) {
                    if (output == null) throw new IOException("无法写入相册");
                    copy(session, output);
                }
                checkCancelled(session);
                values.clear(); values.put(MediaStore.Images.Media.IS_PENDING, 0);
                synchronized (this) {
                    checkCancelled(session);
                    if (resolver.update(media, values, null, null) != 1) throw new IOException("相册图片提交失败");
                    if (!journal.edit().remove("pendingUri").commit()) throw new IOException("无法提交图片导出记录");
                    session.uri = media.toString();
                    // A scoped-storage image has a content URI, not a public
                    // filesystem path. Return the logical album location for UI.
                    session.path = "Pictures/R6Maps/" + session.name;
                    cleanTemporary(session); complete(session); media = null;
                }
            } else {
                if (!Environment.MEDIA_MOUNTED.equals(Environment.getExternalStorageState())) throw new IOException("手机图片存储当前不可用");
                File album = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "R6Maps");
                if (!album.isDirectory() && !album.mkdirs()) throw new IOException("无法创建 R6Maps 相册");
                String unique = session.name.substring(0, session.name.length() - 4) + "-" + session.id.substring(0, 8) + ".png";
                legacy = new File(album, unique); legacyTemporary = new File(album, ".r6maps-" + session.id + ".tmp");
                // Filename validation and fixed album ensure no caller-selected paths.
                if (!legacy.getCanonicalFile().getParentFile().equals(album.getCanonicalFile())) throw new IOException("图片路径无效");
                if (!journal.edit().putString("legacyTemporary", legacyTemporary.getAbsolutePath()).putString("legacyFinal", legacy.getAbsolutePath()).commit())
                    throw new IOException("无法保存图片导出记录");
                try (FileOutputStream output = new FileOutputStream(legacyTemporary)) { copy(session, output); output.getFD().sync(); }
                checkCancelled(session);
                if (!legacyTemporary.renameTo(legacy)) throw new IOException("相册图片提交失败");
                legacyTemporary = null;
                final CountDownLatch scanned = new CountDownLatch(1);
                MediaScannerConnection.scanFile(context, new String[] {legacy.getAbsolutePath()}, new String[] {"image/png"},
                    (path, uri) -> {
                        synchronized (ImageExportBridge.this) {
                            scanUri[0] = uri;
                            // A scanner can finish after cancel/timeout cleanup.
                            // Remove that late row instead of leaving a ghost.
                            if (uri != null && (scanAbandoned[0] || session.cancelled)) {
                                try { context.getContentResolver().delete(uri, null, null); } catch (RuntimeException ignored) {}
                                scanUri[0] = null;
                            }
                            scanned.countDown();
                        }
                    });
                long scanDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
                while (!scanned.await(250, TimeUnit.MILLISECONDS)) {
                    checkCancelled(session);
                    if (System.nanoTime() >= scanDeadline) throw new IOException("相册索引未完成，请重试导出");
                }
                if (scanUri[0] == null) throw new IOException("相册索引未完成，请重试导出");
                media = scanUri[0];
                synchronized (this) {
                    checkCancelled(session); session.uri = media.toString(); session.path = legacy.getAbsolutePath();
                    if (!journal.edit().remove("legacyTemporary").remove("legacyFinal").commit()) throw new IOException("无法提交图片导出记录");
                    cleanTemporary(session); complete(session); media = null; legacy = null;
                }
            }
        } catch (Exception error) {
            failedMessage = safe(error);
        } finally {
            synchronized (this) {
                scanAbandoned[0] = true;
                if (!session.state.equals("complete") && media == null && scanUri[0] != null) media = scanUri[0];
                if (media != null) try { context.getContentResolver().delete(media, null, null); journal.edit().remove("pendingUri").commit(); } catch (RuntimeException ignored) { /* Journal retained for retry on next start. */ }
                if (legacy != null) legacy.delete();
                if (legacyTemporary != null) legacyTemporary.delete();
                if ((legacy != null || legacyTemporary != null) && (legacy == null || !legacy.exists()) && (legacyTemporary == null || !legacyTemporary.exists()))
                    journal.edit().remove("legacyTemporary").remove("legacyFinal").commit();
                cleanTemporary(session);
                if (session.cancelled && !session.state.equals("complete")) { session.state = "cancelled"; releaseProcess(session); }
                else if (failedMessage != null) fail(session, "save_failed", failedMessage);
            }
        }
    }

    private void copy(Session session, OutputStream output) throws IOException {
        try (InputStream input = new FileInputStream(session.temporary)) {
            byte[] bytes = new byte[65536]; int count;
            while ((count = input.read(bytes)) != -1) { checkCancelled(session); output.write(bytes, 0, count); }
            output.flush();
        }
    }
    @SuppressWarnings("deprecation") private void recoverLegacy() throws IOException {
        File album = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "R6Maps").getCanonicalFile();
        for (String key : new String[] {"legacyTemporary", "legacyFinal"}) {
            String path = journal.getString(key, null);
            if (path == null) continue;
            File file = new File(path).getCanonicalFile();
            String name = file.getName();
            if (!album.equals(file.getParentFile()) || !(name.matches("\\.r6maps-[0-9a-f-]{36}\\.tmp") || name.endsWith(".png")))
                throw new IOException("旧图片导出记录无效");
            if (file.exists() && !file.delete()) throw new IOException("旧图片导出清理失败");
            if (!journal.edit().remove(key).commit()) throw new IOException("旧图片导出记录清理失败");
        }
    }
    private void checkCancelled(Session session) throws IOException { if (session.cancelled) throw new IOException("导出已取消"); }
    private synchronized void complete(Session session) { session.state = "complete"; releaseProcess(session); }
    private synchronized void fail(Session session, String code, String message) {
        session.state = "failed"; session.code = code; session.error = message; cleanTemporary(session); releaseProcess(session);
    }
    private static void releaseProcess(Session session) { synchronized (PROCESS) { if (session.id.equals(processSession)) processSession = null; } }
    private void cleanTemporary(Session session) {
        if (session.output != null) { try { session.output.close(); } catch (IOException ignored) {} session.output = null; }
        session.temporary.delete();
    }
    private static String safe(Throwable error) {
        if (error instanceof SecurityException) return "没有相册写入权限，请重新导出并允许权限";
        String message = error.getMessage();
        return message == null || message.length() > 200 ? "图片保存失败，请检查剩余空间后重试" : message;
    }
    private static String result(Session session) {
        try {
            JSONObject result = new JSONObject().put("ok", !session.state.equals("failed") && !session.state.equals("cancelled"))
                .put("session", session.id).put("state", session.state).put("pending", session.active() && !session.state.equals("receiving"))
                .put("bytes", session.received).put("nextIndex", session.nextIndex).put("width", session.width).put("height", session.height)
                .put("directory", "Pictures/R6Maps");
            if (session.uri != null) result.put("uri", session.uri);
            if (session.path != null) result.put("path", session.path);
            if (session.error != null) result.put("error", session.error);
            if (session.code != null) result.put("code", session.code);
            return result.toString();
        } catch (JSONException error) { return "{\"ok\":false,\"error\":\"导出状态不可用\"}"; }
    }
    private static String failure(String code, String message) {
        try { return new JSONObject().put("ok", false).put("code", code).put("error", message).toString(); }
        catch (JSONException error) { return "{\"ok\":false}"; }
    }
}
