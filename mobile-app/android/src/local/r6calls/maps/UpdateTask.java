package local.r6calls.maps;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Per-service task status with transport cancellation and a publication fence. */
final class UpdateTask {
    interface Action<T> { T run() throws Exception; }
    private static final ThreadLocal<UpdateTask> CURRENT = new ThreadLocal<>();
    final String id;
    private String state = "running", phase, name = "", error = "";
    private long bytes, total = -1, transferredBytes, resumeFromBytes;
    private int resumeCount;
    private boolean cancelled, committed;
    private HttpURLConnection connection;

    private UpdateTask(String id, String phase) { this.id = id; this.phase = phase; }
    static final class Manager {
        private final Map<String, UpdateTask> tasks = new LinkedHashMap<>();
        private UpdateTask active;
        private void trim() {
            while (tasks.size() > 16) {
                String remove = null;
                for (Map.Entry<String, UpdateTask> entry : tasks.entrySet()) if (entry.getValue() != active || !active.running()) { remove = entry.getKey(); break; }
                if (remove == null) break;
                tasks.remove(remove);
            }
        }
        <T> T run(String id, String phase, Action<T> action) throws Exception {
            if (id == null || id.isEmpty()) return action.run(); // Legacy API retains its concurrency contract.
            if (!id.matches("[a-zA-Z0-9_-]{1,80}")) throw new IOException("更新任务编号无效");
            final UpdateTask operation;
            synchronized (this) {
                if (active != null && active.running()) throw new IOException("已有更新任务正在处理");
                if (tasks.get(id) != null) throw new IOException("更新任务编号已使用，请重新操作");
                operation = new UpdateTask(id, phase); active = operation; tasks.put(id, operation);
                trim();
            }
            CURRENT.set(operation);
            try {
                T value = action.run();
                synchronized (operation) { if (!operation.committed) operation.check(); operation.state = "completed"; }
                return value;
            } catch (OutOfMemoryError failure) {
                synchronized (operation) { operation.state = "failed"; operation.error = "手机内存不足，旧资料已保留"; }
                throw failure;
            } catch (Exception failure) {
                synchronized (operation) {
                    operation.state = operation.cancelled ? "cancelled" : "failed";
                    operation.error = operation.cancelled ? "已取消更新，旧资料已保留" : UpdateCore.safeMessage(failure);
                }
                throw failure;
            } finally { CURRENT.remove(); }
        }
        JSONObject status(String id) throws Exception {
            UpdateTask task;
            synchronized (this) { task = id == null ? active : tasks.get(id); }
            return new JSONObject().put("ok", true).put("task", task == null
                ? new JSONObject().put("id", id == null ? "" : id).put("state", "idle").put("phase", "idle").put("bytes", 0).put("totalBytes", JSONObject.NULL)
                : task.snapshot());
        }
        JSONObject cancel(String id) throws Exception {
            if (id == null || !id.matches("[a-zA-Z0-9_-]{1,80}")) throw new IOException("更新任务编号无效");
            UpdateTask task;
            synchronized (this) {
                task = tasks.get(id);
                // Cancellation may overtake WebView interception of the start request.
                if (task == null) { task = new UpdateTask(id, "idle"); task.cancelled = true; task.state = "cancelled"; tasks.put(id, task); }
                trim();
            }
            task.cancel(); return status(id);
        }
    }
    private synchronized boolean running() { return state.equals("running"); }
    private synchronized JSONObject snapshot() throws Exception {
        return new JSONObject().put("id", id).put("state", state).put("phase", phase).put("name", name)
            .put("bytes", bytes).put("totalBytes", total < 0 ? JSONObject.NULL : total)
            .put("transferredBytes", transferredBytes).put("resumeCount", resumeCount).put("resumeFromBytes", resumeFromBytes).put("error", error);
    }
    private void cancel() {
        HttpURLConnection close;
        synchronized (this) {
            if (!state.equals("running") || committed) return;
            cancelled = true; state = "cancelled"; error = "已取消更新，旧资料已保留"; close = connection;
            notifyAll();
        }
        if (close != null) close.disconnect();
    }
    private synchronized void check() throws IOException { if (cancelled) throw new IOException("已取消更新，旧资料已保留"); }
    static void checkpoint() throws IOException { UpdateTask task = CURRENT.get(); if (task != null) task.check(); }
    static void pause(long millis) throws IOException {
        UpdateTask task = CURRENT.get();
        try {
            if (task == null) { Thread.sleep(millis); return; }
            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(millis);
            synchronized (task) {
                for (;;) {
                    task.check();
                    long remaining = deadline - System.nanoTime();
                    if (remaining <= 0) return;
                    TimeUnit.NANOSECONDS.timedWait(task, remaining);
                }
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new IOException("更新已中断，旧资料已保留", error);
        }
    }
    static void stage(String phase, String name) throws IOException {
        UpdateTask task = CURRENT.get(); if (task == null) return;
        synchronized (task) { task.check(); task.phase = phase; task.name = name == null ? "" : name; }
    }
    static void connect(HttpURLConnection connection, long expected) throws IOException {
        connect(connection, expected, 0);
    }
    static void connect(HttpURLConnection connection, long expected, long received) throws IOException {
        UpdateTask task = CURRENT.get(); if (task == null) return;
        synchronized (task) { task.check(); task.connection = connection; task.bytes = received; task.total = expected; task.resumeFromBytes = 0; task.phase = "downloading"; }
    }
    static void mapBodyOpened(long prefix) throws IOException {
        UpdateTask task = CURRENT.get(); if (task == null) return;
        synchronized (task) {
            task.check();
            task.resumeFromBytes = prefix;
            if (prefix > 0) task.resumeCount++;
        }
    }
    static void disconnect(HttpURLConnection connection) {
        UpdateTask task = CURRENT.get(); if (task != null) synchronized (task) { if (task.connection == connection) task.connection = null; }
    }
    static void received(int count) throws IOException {
        UpdateTask task = CURRENT.get(); if (task != null) synchronized (task) {
            task.check();
            if (count > 0) { task.bytes += count; task.transferredBytes += count; }
        }
    }
    static <T> T publish(Action<T> action) throws Exception {
        UpdateTask task = CURRENT.get(); if (task == null) return action.run();
        synchronized (task) {
            task.check(); task.phase = "installing";
            T result = action.run(); task.committed = true; return result;
        }
    }
    private UpdateTask() { throw new AssertionError(); }
}
