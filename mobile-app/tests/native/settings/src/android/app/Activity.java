package android.app;

import android.content.SharedPreferences;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Deliberately small dispatcher/preference double, not Android lifecycle. */
public class Activity {
    public static final int MODE_PRIVATE = 0;
    public static final class MemoryPreferences implements SharedPreferences {
        public final Map<String, String> values = new HashMap<>();
        public boolean failNextWrite, failNextRead;
        public synchronized String getString(String key, String fallback) { if (failNextRead) { failNextRead = false; throw new ClassCastException("wrong preference type"); } return values.containsKey(key) ? values.get(key) : fallback; }
        public Editor edit() {
            return new Editor() {
                private String key, value;
                public Editor putString(String key, String value) { this.key = key; this.value = value; return this; }
                public boolean commit() { apply(); return true; }
                public void apply() {
                    synchronized (MemoryPreferences.this) {
                        if (failNextWrite) { failNextWrite = false; throw new IllegalStateException("disk injected"); }
                        values.put(key, value);
                    }
                }
            };
        }
    }
    public final MemoryPreferences preferences;
    public final List<Integer> requested = new ArrayList<>();
    public final Queue<Runnable> queue = new ArrayDeque<>();
    public final CountDownLatch queued = new CountDownLatch(1);
    public boolean autoRun = true, rejectDispatch;
    public Integer rejectOrientation;
    public boolean onDispatcher;
    public int dispatchedRequests;
    public Activity() { this(new MemoryPreferences()); }
    public Activity(MemoryPreferences preferences) { this.preferences = preferences; }
    public SharedPreferences getSharedPreferences(String name, int mode) {
        if (!"r6calls.global.settings".equals(name) || mode != MODE_PRIVATE) throw new AssertionError("unexpected preference store");
        return preferences;
    }
    public void setRequestedOrientation(int orientation) {
        if (rejectOrientation != null && rejectOrientation == orientation) throw new IllegalStateException("orientation rejected");
        requested.add(orientation); if (onDispatcher) dispatchedRequests++;
    }
    public void runOnUiThread(Runnable action) {
        if (rejectDispatch) throw new IllegalStateException("dispatcher closed");
        if (autoRun) execute(action);
        else synchronized (queue) { queue.add(action); queued.countDown(); }
    }
    private void execute(Runnable action) { onDispatcher = true; try { action.run(); } finally { onDispatcher = false; } }
    public void awaitQueued() throws Exception { if (!queued.await(1, TimeUnit.SECONDS)) throw new AssertionError("request not queued"); }
    public void drain() { while (true) { Runnable next; synchronized (queue) { next = queue.poll(); } if (next == null) return; execute(next); } }
}
