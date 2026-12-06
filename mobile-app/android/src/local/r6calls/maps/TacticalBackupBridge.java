package local.r6calls.maps;

import android.app.Activity;
import android.database.Cursor;
import android.provider.OpenableColumns;
import android.content.Intent;
import android.content.ContentValues;
import android.content.ContentUris;
import android.content.ContentResolver;
import android.content.Context;
import android.provider.MediaStore;
import android.net.Uri;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Process;
import android.widget.Toast;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/** Explicit, user-picked JSON backup files. No directory or broad storage access. */
public final class TacticalBackupBridge {
    private static final int LEGACY_SAVE_REQUEST = 5617, LEGACY_OPEN_REQUEST = 5618;
    private static final int FIRST_PICKER_REQUEST = 5619, LAST_PICKER_REQUEST = 8191;
    private static final int MAX_BYTES = 32 * 1024 * 1024, CHUNK = 64 * 1024;
    // An external provider can remain blocked after interruption. Allow one
    // retry to proceed independently, with a process-wide limit and no queue.
    private static final ExecutorService importReaders = new ThreadPoolExecutor(0, 2, 15, TimeUnit.SECONDS,
        new SynchronousQueue<>(), runnable -> {
            Thread reader = new Thread(runnable, "r6-backup-reader");
            reader.setDaemon(true);
            return reader;
        });
    // Reserve capacity before a chooser can create a destination. A cancelled
    // provider keeps its slot until it finishes writing or cleaning a partial file.
    private static final int MAX_SAVE_SESSIONS = 2;
    private static final Semaphore saveSlots = new Semaphore(MAX_SAVE_SESSIONS);
    private static final Set<String> activeSaveDocuments = ConcurrentHashMap.newKeySet();
    private static final ThreadPoolExecutor exportWriters = new ThreadPoolExecutor(MAX_SAVE_SESSIONS,
        MAX_SAVE_SESSIONS, 15, TimeUnit.SECONDS, new ArrayBlockingQueue<>(MAX_SAVE_SESSIONS), runnable -> {
            Thread writer = new Thread(runnable, "r6-backup-writer");
            writer.setDaemon(true);
            return writer;
        });
    static { exportWriters.allowCoreThreadTimeOut(true); }

    private static final String BACKUP_TEMP_PREFIX = "r6-tactics-", BACKUP_TEMP_SUFFIX = ".tmp";
    private static final Pattern BACKUP_TEMP_NAME = Pattern.compile("r6-tactics-[0-9]+\\.tmp");
    private static final Set<File> preparedCaches = new HashSet<>();

    private static int nextPickerRequest = FIRST_PICKER_REQUEST;
    interface ShareTarget { void open(File file, String name) throws Exception; }
    private static Future<?> downloadRecovery;
    private final Future<?> initialDownloadRecovery;
    private final Activity activity;
    private final ShareTarget shareTarget;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Map<String, Session> sessions = new HashMap<>();
    private final Map<Integer, String> pickerRequests = new HashMap<>();
    private boolean closed, enabled;
    private Uri incomingPlan;

    private static final class Session {
        final String id = UUID.randomUUID().toString();
        String state, error = "";
        final boolean opening;
        int expected, received, index;
        File file;
        Uri externalPlan;
        OutputStream stream;
        Future<?> reader;
        boolean saveReserved, writePending, choosingDownloadsAgain, choosingFolder;
        String suggestedFilename, savedFilename;
        Thread writer;
        byte[] data;
        Session(boolean opening) { this.opening = opening; state = opening ? "choosing" : "receiving"; }
    }

    public TacticalBackupBridge(Activity activity) { this(activity, null); }
    TacticalBackupBridge(Activity activity, int[] outstandingRequests) { this(activity, outstandingRequests, null); }
    TacticalBackupBridge(Activity activity, int[] outstandingRequests, ShareTarget shareTarget) {
        this.activity = activity;
        initialDownloadRecovery = Build.VERSION.SDK_INT >= 29 ? startDownloadRecovery(activity.getApplicationContext()) : null;
        this.shareTarget = shareTarget;
        if (outstandingRequests != null) for (int request : outstandingRequests) {
            if (request >= FIRST_PICKER_REQUEST && request <= LAST_PICKER_REQUEST) pickerRequests.put(request, null);
        }
    }
    synchronized int[] outstandingPickerRequests() {
        int[] result = new int[pickerRequests.size()];
        int index = 0;
        for (int request : pickerRequests.keySet()) result[index++] = request;
        return result;
    }
    private static synchronized int advancePickerRequest() {
        int request = nextPickerRequest;
        nextPickerRequest = request == LAST_PICKER_REQUEST ? FIRST_PICKER_REQUEST : request + 1;
        return request;
    }
    private int reservePicker(String session) {
        for (int count = FIRST_PICKER_REQUEST; count <= LAST_PICKER_REQUEST; count++) {
            int request = advancePickerRequest();
            if (!pickerRequests.containsKey(request)) {
                pickerRequests.put(request, session);
                return request;
            }
        }
        throw new IllegalStateException("请先关闭未完成的文件选择器");
    }
    synchronized void setEnabled(boolean value) {
        enabled = value && !closed;
        if (!enabled) for (Session session : sessions.values()) cancelSession(session);
    }

    private String json(Session session) {
        try { return new JSONObject().put("ok", true).put("session", session.id).put("state", session.state)
                .put("filename", session.savedFilename).put("bytes", session.data == null ? session.received : session.data.length).put("error", session.error).toString(); }
        catch (Exception error) { return "{\"ok\":false,\"error\":\"备份状态不可用\"}"; }
    }
    private String failure(String message) {
        try { return new JSONObject().put("ok", false).put("error", message).toString(); }
        catch (Exception error) { return "{\"ok\":false,\"error\":\"备份操作失败\"}"; }
    }
    private Session session(String id) {
        Session session = sessions.get(id);
        if (closed || !enabled || session == null) throw new IllegalStateException("备份任务已结束，请重新操作");
        return session;
    }
    private void requireIdle() {
        if (closed || !enabled) throw new IllegalStateException("仅内置地图页面可使用战术文件");
        for (Session session : sessions.values()) if (!(completedWrite(session) || "failed".equals(session.state) || "cancelled".equals(session.state) || "ready".equals(session.state)))
            throw new IllegalStateException("请先完成或取消当前备份任务");
        for (Session session : sessions.values()) release(session);
        sessions.clear();
    }
    private static boolean completedWrite(Session session) {
        return "saved".equals(session.state) || "shared".equals(session.state);
    }
    private static File createBackupTemp(File cacheDir) throws IOException {
        File cache = cacheDir.getCanonicalFile();
        synchronized (preparedCaches) {
            // Only the first save in a process can sweep files without touching another session.
            if (preparedCaches.add(cache)) {
                File[] abandoned = cache.listFiles((directory, name) -> BACKUP_TEMP_NAME.matcher(name).matches());
                if (abandoned != null) {
                    for (File file : abandoned) if (file.isFile()) file.delete();
                }
            }
        }
        return File.createTempFile(BACKUP_TEMP_PREFIX, BACKUP_TEMP_SUFFIX, cache);
    }

    private static void release(Session session) {
        if (session.stream != null) { try { session.stream.close(); } catch (Exception ignored) {} session.stream = null; }
        if (session.file != null) { session.file.delete(); session.file = null; }
        session.data = null;
        if (session.saveReserved && !session.writePending) {
            session.saveReserved = false;
            saveSlots.release();
        }
    }
    private static void cancelSession(Session session) {
        session.state = "cancelled";
        if (session.reader != null) {
            session.reader.cancel(true);
            session.reader = null;
        }
        if (session.writer != null) session.writer.interrupt();
        release(session);
    }
    private synchronized void fail(Session session, String message) {
        if (!"cancelled".equals(session.state)) { session.state = "failed"; session.error = message; }
        release(session);
    }
    private synchronized boolean active(Session session) {
        return !closed && enabled && sessions.get(session.id) == session && !"cancelled".equals(session.state);
    }
    private static final Pattern FILE_NAME = Pattern.compile("[a-zA-Z0-9_-]{1,90}\\.r6(?:tactics|plan)\\.json");
    private static boolean validate(byte[] bytes) throws Exception {
        if (bytes.length == 0 || bytes.length > MAX_BYTES) throw new IllegalArgumentException("备份文件为空或超过32MB");
        String text = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
        JSONObject document = new JSONObject(text);
        String format = document.optString("format");
        int version = document.optInt("version", -1);
        if ("r6calls-plan".equals(format) && version == 1 && document.optJSONObject("map") != null
                && !document.has("maps") && document.opt("name") instanceof String && document.opt("site") instanceof String) return true;
        JSONArray maps = document.optJSONArray("maps");
        if (!"r6calls-tactics".equals(format) || (version != 1 && version != 2)
                || maps == null || maps.length() == 0 || maps.length() > (version == 1 ? 128 : 1024))
            throw new IllegalArgumentException("不是支持的R6战术备份文件");
        return false;
    }
    private boolean systemUidPicker(Intent intent) {
        android.content.pm.ResolveInfo picker = activity.getPackageManager().resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
        if (picker == null || picker.activityInfo == null || picker.activityInfo.applicationInfo == null) return false;
        try {
            return picker.activityInfo.applicationInfo.uid == activity.getPackageManager().getApplicationInfo("android", 0).uid;
        } catch (PackageManager.NameNotFoundException unavailable) { return false; }
    }

    private void choose(Session session, String filename) {
        activity.runOnUiThread(() -> {
            synchronized (TacticalBackupBridge.this) {
                if (!active(session)) return;
                int request = -1;
                try {
                    Intent intent = new Intent(session.opening ? Intent.ACTION_OPEN_DOCUMENT : Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("application/json");
                    if (!session.opening) {
                        session.suggestedFilename = filename;
                        // System-UID pickers can create a Downloads entry before a grant is refused.
                        // A directory selection creates nothing. Create one child only after consent.
                        session.choosingFolder = filename.endsWith(".r6tactics.json") && systemUidPicker(intent);
                        if (session.choosingFolder) intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                        else intent.putExtra(Intent.EXTRA_TITLE, filename);
                    }
                    if (Build.VERSION.SDK_INT >= 26 && (session.choosingDownloadsAgain || !session.opening)) {
                        String folder = session.choosingDownloadsAgain || !supportsDownloadSave() ? "primary:Download" : "primary:Documents";
                        Uri directory = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", folder);
                        intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, directory);
                    }
                    if (session.choosingDownloadsAgain) {
                        String hint = session.opening ? "系统未授权“下载”快捷入口，请在 Download 文件夹重选备份。"
                                : "系统未授权“下载”快捷入口，请在 Download 文件夹再次确认保存。保存后请认准回执中的文件名。";
                        Toast.makeText(activity, hint, Toast.LENGTH_LONG).show();
                    }
                    request = reservePicker(session.id);
                    activity.startActivityForResult(intent, request);
                } catch (Exception error) {
                    if (request != -1) pickerRequests.remove(request);
                    fail(session, "手机无法打开文件选择器，请稍后重试");
                }
            }
        });
    }

    @JavascriptInterface public synchronized String beginSave(String filename, int bytes) {
        Session pending = null;
        try {
            requireIdle();
            if (bytes <= 0 || bytes > MAX_BYTES) return failure("备份文件为空或超过32MB");
            if (filename == null || !FILE_NAME.matcher(filename).matches()) return failure("备份文件名无效");
            Session session = new Session(false); pending = session; session.expected = bytes;
            if (!saveSlots.tryAcquire()) return failure("仍有备份文件在处理，请稍后重试");
            session.saveReserved = true;
            session.file = createBackupTemp(activity.getCacheDir());
            session.stream = new FileOutputStream(session.file);
            sessions.put(session.id, session); return json(session);
        } catch (Exception error) { if (pending != null) release(pending); return failure("无法准备备份，请检查可用存储"); }
    }
    @JavascriptInterface public synchronized String append(String id, int index, String encoded) {
        try {
            Session session = session(id);
            if (!"receiving".equals(session.state) || session.index != index || encoded == null || encoded.length() > 90000)
                return failure("备份数据块顺序或大小无效");
            byte[] chunk = Base64.decode(encoded, Base64.NO_WRAP);
            if (chunk.length == 0 || chunk.length > CHUNK || session.received + chunk.length > session.expected) return failure("备份数据块超过容量");
            session.stream.write(chunk); session.received += chunk.length; session.index++;
            return json(session);
        } catch (Exception error) { Session session = sessions.get(id); if (session != null) fail(session, "备份写入失败，原资料未修改"); return failure("备份写入失败"); }
    }
    @JavascriptInterface public synchronized String commit(String id, String filename) {
        return commitFile(id, filename, false);
    }
    @JavascriptInterface public synchronized String commitShare(String id, String filename) {
        if (shareTarget == null || filename == null || !filename.endsWith(".r6plan.json")) return failure("只能分享单独的战术方案");
        return commitFile(id, filename, true);
    }
    @JavascriptInterface public boolean supportsDownloadSave() { return Build.VERSION.SDK_INT >= 29; }
    @JavascriptInterface public synchronized String commitDownload(String id, String filename) {
        if (!supportsDownloadSave()) return failure("请使用系统文件选择器保存备份");
        return commitFile(id, filename, false, true);
    }
    private String commitFile(String id, String filename, boolean sharing) {
        return commitFile(id, filename, sharing, false);
    }
    private String commitFile(String id, String filename, boolean sharing, boolean download) {
        try {
            Session session = session(id);
            if (!"receiving".equals(session.state) || session.received != session.expected) return failure("备份数据尚未完整传输");
            if (filename == null || !FILE_NAME.matcher(filename).matches()) return failure("备份文件名无效");
            session.stream.close(); session.stream = null;
            session.state = "validating";
            worker.execute(() -> {
                try {
                    File file;
                    synchronized (TacticalBackupBridge.this) {
                        if (!active(session)) return;
                        file = session.file;
                    }
                    byte[] data;
                    try (InputStream input = new FileInputStream(file)) { data = readBounded(session, input); }
                    boolean plan = validate(data);
                    if (download) {
                        synchronized (TacticalBackupBridge.this) {
                            if (!active(session)) return;
                            startNewDocument(session, filename, null);
                        }
                    } else if (sharing) {
                        if (!plan) throw new IllegalArgumentException("只能分享单独的战术方案");
                        openShare(session, filename);
                    } else {
                        synchronized (TacticalBackupBridge.this) { if (!active(session)) return; session.state = "choosing"; }
                        choose(session, filename);
                    }
                } catch (OutOfMemoryError error) { fail(session, "手机内存不足，请减少备份地图数量后重试"); }
                catch (Exception error) { fail(session, "备份文件校验失败，原资料未修改"); }
            });
            return json(session);
        } catch (Exception error) { return failure("无法保存备份，请重新操作"); }
    }
    private void openShare(Session session, String filename) {
        activity.runOnUiThread(() -> {
            synchronized (TacticalBackupBridge.this) {
                if (!active(session)) return;
                try {
                    shareTarget.open(session.file, filename);
                    session.state = "shared";
                    release(session);
                } catch (Exception error) { fail(session, "系统分享面板无法打开，请重试"); }
            }
        });
    }
    synchronized void queueExternalPlan(Uri uri) {
        if (!closed && uri != null && "content".equals(uri.getScheme())) incomingPlan = uri;
    }
    // A new renderer may retry a read it did not finish. A cancelled or failed
    // session has already consumed the incoming request.
    synchronized Uri pendingExternalPlan() {
        if (incomingPlan != null) return incomingPlan;
        for (Session session : sessions.values()) {
            if ("reading".equals(session.state) || "ready".equals(session.state)) return session.externalPlan;
        }
        return null;
    }
    @JavascriptInterface public synchronized boolean hasExternalPlan() {
        return enabled && !closed && incomingPlan != null;
    }
    @JavascriptInterface public synchronized String beginExternalPlan() {
        try {
            if (incomingPlan == null) return failure("没有待打开的方案文件");
            requireIdle();
            Uri uri = incomingPlan;
            incomingPlan = null;
            Session session = new Session(true);
            session.externalPlan = uri;
            sessions.put(session.id, session);
            startRead(session, uri);
            return json(session);
        } catch (Exception error) { return failure("请先完成或取消当前文件操作"); }
    }
    @JavascriptInterface public synchronized String beginOpen() {
        try { requireIdle(); Session session = new Session(true); sessions.put(session.id, session); choose(session, null); return json(session); }
        catch (Exception error) { return failure("请先完成或取消当前备份任务"); }
    }
    @JavascriptInterface public synchronized String status(String id) {
        try { return json(session(id)); } catch (Exception error) { return failure(error.getMessage()); }
    }
    @JavascriptInterface public synchronized String read(String id, int offset, int maximum) {
        try {
            Session session = session(id);
            if (!"ready".equals(session.state) || session.data == null || offset < 0 || offset > session.data.length || maximum < 1 || maximum > CHUNK)
                return failure("备份读取范围无效");
            int count = Math.min(maximum, session.data.length - offset);
            return new JSONObject(json(session)).put("offset", offset).put("data", Base64.encodeToString(session.data, offset, count, Base64.NO_WRAP)).toString();
        } catch (Exception error) { return failure("备份读取失败，请重新选择文件"); }
    }
    @JavascriptInterface public synchronized String cancel(String id) {
        Session session = sessions.get(id);
        if (session == null) return failure("备份任务已结束");
        if (completedWrite(session) || "failed".equals(session.state)) return json(session);
        cancelSession(session); return json(session);
    }
    private byte[] readBounded(Session session, InputStream input) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream(); byte[] buffer = new byte[CHUNK]; int count;
        while (active(session) && (count = input.read(buffer)) != -1) {
            if (output.size() + count > MAX_BYTES) throw new IllegalArgumentException("备份文件超过32MB");
            output.write(buffer, 0, count);
        }
        if (!active(session)) throw new InterruptedIOException();
        return output.toByteArray();
    }

    private void readSelectedDocument(Session session, Uri uri) {
        try {
            if (!active(session)) return;
            byte[] data;
            try (InputStream input = activity.getContentResolver().openInputStream(uri)) {
                if (input == null) throw new IllegalStateException();
                data = readBounded(session, input);
            }
            if (!active(session)) return;
            boolean plan = validate(data);
            if (session.externalPlan != null && !plan) throw new IllegalArgumentException("不是单独的战术方案");
            synchronized (this) {
                if (!active(session)) return;
                session.data = data;
                session.state = "ready";
            }
        } catch (OutOfMemoryError error) {
            fail(session, "手机内存不足，请减少备份地图数量后重试");
        } catch (Exception error) {
            fail(session, session.externalPlan == null ? "文件操作未完成，请重试；应用内原资料仍保留"
                : "无法打开收到的方案，请确认文件可访问且为 .r6plan.json");
        }
    }
    private void startRead(Session session, Uri uri) {
        session.state = "reading";
        try { session.reader = importReaders.submit(() -> readSelectedDocument(session, uri)); }
        catch (RejectedExecutionException error) { fail(session, "文件来源仍在读取，请稍后重试"); }
    }
    public synchronized boolean onActivityResult(int requestCode, int resultCode, Intent intent) {
        if (requestCode == LEGACY_SAVE_REQUEST || requestCode == LEGACY_OPEN_REQUEST) return true;
        if (requestCode < FIRST_PICKER_REQUEST || requestCode > LAST_PICKER_REQUEST) return false;
        String id = pickerRequests.remove(requestCode);
        Session session = id == null ? null : sessions.get(id);
        if (session == null || !active(session) || !"choosing".equals(session.state)) return true;
        Uri uri = intent == null ? null : intent.getData();
        if (resultCode != Activity.RESULT_OK || uri == null) { cancelSession(session); return true; }
        // Some system pickers return a Downloads document without granting access.
        // Keep the pending bytes; only a fresh user selection may authorize a file.
        int access = session.opening ? Intent.FLAG_GRANT_READ_URI_PERMISSION : Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        if (!session.choosingFolder && "com.android.providers.downloads.documents".equals(uri.getHost())
                && activity.checkUriPermission(uri, Process.myPid(), Process.myUid(), access) != PackageManager.PERMISSION_GRANTED) {
            if (session.choosingDownloadsAgain) {
                fail(session, "系统仍未授权所选文件，请从内部存储的 Download 或 Documents 文件夹重试");
            } else {
                session.choosingDownloadsAgain = true;
                choose(session, session.suggestedFilename);
            }
            return true;
        }
        if (session.choosingFolder) {
            if (!DocumentsContract.isTreeUri(uri) || activity.checkUriPermission(uri, Process.myPid(), Process.myUid(),
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) {
                fail(session, "未获文件夹写入授权，请重新选择保存位置");
                return true;
            }
            startNewDocument(session, session.suggestedFilename, uri);
        } else if (session.opening) {
            startRead(session, uri);
        } else {
            if (!activeSaveDocuments.add(uri.toString())) {
                fail(session, "此备份文件仍在处理，请另选保存位置或稍后重试");
                return true;
            }
            session.state = "writing";
            session.writePending = true;
            try { exportWriters.execute(() -> writeSelectedDocument(session, uri)); }
            catch (RejectedExecutionException error) {
                clearWriteReservation(session, uri);
                fail(session, "仍有备份文件在处理，请稍后重试");
            }
        }
        return true;
    }

    private static void clearWriteReservation(Session session, Uri uri) {
        session.writer = null;
        session.writePending = false;
        activeSaveDocuments.remove(uri.toString());
    }

    private void startNewDocument(Session session, String filename, Uri folder) {
        session.state = "writing";
        session.writePending = true;
        try { exportWriters.execute(() -> writeNewDocument(session, filename, folder)); }
        catch (RejectedExecutionException full) {
            session.writePending = false;
            fail(session, "仍有备份文件在处理，请稍后重试");
        }
    }

    // A replacement Activity shares this barrier. All new Downloads inserts follow the cold-start sweep.
    private static synchronized Future<?> startDownloadRecovery(Context context) {
        if (downloadRecovery == null) downloadRecovery = exportWriters.submit(() -> recoverPendingDownloads(context));
        return downloadRecovery;
    }

    @SuppressWarnings("deprecation") // setIncludePending also supports Android 10.
    private static void recoverPendingDownloads(Context context) {
        ContentResolver resolver = context.getContentResolver();
        Uri downloads = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        String selection = "is_pending = 1 AND owner_package_name = ? AND relative_path = ? AND mime_type = ?";
        String[] args = { context.getPackageName(), "Download/", "application/json" };
        Pattern namePattern = Pattern.compile("R6-Tactics-[0-9]{14}\\.r6tactics(?: \\([1-9][0-9]*\\))?\\.json");
        try (Cursor rows = resolver.query(MediaStore.setIncludePending(downloads),
                new String[]{MediaStore.Downloads._ID, OpenableColumns.DISPLAY_NAME}, selection, args, null)) {
            while (rows != null && rows.moveToNext()) {
                String name = rows.getString(1);
                if (name == null || !namePattern.matcher(name).matches()) continue;
                Uri item = ContentUris.withAppendedId(downloads, rows.getLong(0));
                try {
                    resolver.delete(item, selection + " AND _display_name = ?", new String[]{args[0], args[1], args[2], name});
                } catch (RuntimeException unavailable) { /* Retry this row on the next cold start. */ }
            }
        } catch (RuntimeException unavailable) { /* A provider error must not prevent a new backup. */ }
    }

    private Uri createDownload(String filename) {
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
        values.put(MediaStore.Downloads.MIME_TYPE, "application/json");
        values.put(MediaStore.Downloads.RELATIVE_PATH, "Download/");
        values.put(MediaStore.Downloads.IS_PENDING, 1);
        return activity.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
    }

    // Only the URI returned by createDocument or insert belongs to this attempt.
    private void writeNewDocument(Session session, String filename, Uri folder) {
        Uri pending = null;
        try {
            File source;
            synchronized (this) {
                if (!active(session)) return;
                session.writer = Thread.currentThread();
                source = session.file;
            }
            if (folder == null) {
                initialDownloadRecovery.get();
                if (!active(session)) return;
                pending = createDownload(filename);
            } else {
                Uri parent = DocumentsContract.buildDocumentUriUsingTree(folder, DocumentsContract.getTreeDocumentId(folder));
                pending = DocumentsContract.createDocument(activity.getContentResolver(), parent, "application/json", filename);
            }
            if (pending == null) throw new IOException("无法创建备份文件");
            copyBackup(session, source, pending);
            String actualName = folder == null ? null : pickedLocalFilename(pending);
            ContentValues complete = new ContentValues();
            if (folder == null) complete.put(MediaStore.Downloads.IS_PENDING, 0);
            synchronized (this) {
                if (!active(session)) throw new InterruptedIOException();
                if (folder == null && activity.getContentResolver().update(pending, complete, null, null) != 1) throw new IOException("无法发布下载文件");
                Uri published = pending;
                pending = null;
                // MediaStore resolves filename collisions when publishing, after the pending write.
                session.savedFilename = folder == null ? pickedLocalFilename(published) : actualName;
                session.state = "saved";
            }
        } catch (Exception | OutOfMemoryError error) {
            fail(session, "保存备份失败，请检查保存位置及可用空间后重试");
        } finally {
            if (pending != null) {
                Thread.interrupted();
                try {
                    if (folder == null) activity.getContentResolver().delete(pending, null, null);
                    else DocumentsContract.deleteDocument(activity.getContentResolver(), pending);
                } catch (Exception ignored) {}
            }
            synchronized (this) {
                session.writer = null;
                session.writePending = false;
                release(session);
            }
        }
    }

    private String pickedLocalFilename(Uri uri) {
        String host = uri.getHost();
        if (!"media".equals(host) && !"com.android.externalstorage.documents".equals(host) && !"com.android.providers.downloads.documents".equals(host)) return null;
        try (Cursor row = activity.getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            return row != null && row.moveToFirst() ? row.getString(0) : null;
        } catch (RuntimeException unavailable) {
            return null;
        }
    }

    private void copyBackup(Session session, File file, Uri uri) throws IOException {
        try (InputStream input = new FileInputStream(file);
                OutputStream output = activity.getContentResolver().openOutputStream(uri, "wt")) {
            if (output == null) throw new IllegalStateException();
            byte[] buffer = new byte[CHUNK];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (!active(session)) throw new InterruptedIOException();
                output.write(buffer, 0, count);
            }
            output.flush();
        }
    }

    private void writeSelectedDocument(Session session, Uri uri) {
        try {
            File file;
            synchronized (this) {
                if (!active(session)) return;
                session.writer = Thread.currentThread();
                file = session.file;
            }
            String filename = pickedLocalFilename(uri);
            if (!active(session)) return;
            // A system picker can return an existing document after an overwrite prompt.
            // Do not truncate it or pass it to failure cleanup.
            try (InputStream existing = activity.getContentResolver().openInputStream(uri)) {
                if (existing == null || existing.read() != -1) throw new IOException();
            } catch (Exception unreadableOrOccupied) {
                fail(session, "请另选新文件名，已有备份将保留");
                return;
            }
            if (!active(session)) return;
            copyBackup(session, file, uri);
            synchronized (this) {
                if (!active(session)) throw new InterruptedIOException();
                clearWriteReservation(session, uri);
                session.savedFilename = filename;
                session.state = "saved";
                release(session);
            }
        } catch (OutOfMemoryError error) {
            failWrite(session, uri, "手机内存不足，请减少备份地图数量后重试");
        } catch (Exception error) {
            failWrite(session, uri, "文件操作未完成，请重试；应用内原资料仍保留");
        } finally {
            synchronized (this) {
                // A queued callback can find its session cancelled before starting.
                if (session.writePending) {
                    clearWriteReservation(session, uri);
                    release(session);
                }
            }
        }
    }

    private void failWrite(Session session, Uri uri, String message) {
        synchronized (this) { session.writer = null; }
        Thread.interrupted();
        try { DocumentsContract.deleteDocument(activity.getContentResolver(), uri); } catch (Exception ignored) {}
        synchronized (this) {
            clearWriteReservation(session, uri);
            fail(session, message);
        }
    }

    public synchronized void close() {
        closed = true; pickerRequests.clear();
        for (Session session : sessions.values()) cancelSession(session);
        sessions.clear(); worker.shutdownNow();
    }
}
