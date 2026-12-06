package local.r6calls.maps;

import android.app.Activity;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.webkit.JavascriptInterface;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Only the bundled trusted page may change this small application preference. */
public final class AppSettingsBridge {
    static final String STORE = "r6calls.global.settings", ORIENTATION = "orientationMode";
    private final Activity activity;
    private final SharedPreferences preferences;
    private final long waitMillis;
    private boolean enabled, closed;
    private long generation;
    private Request pending;

    private static final class Request {
        final String mode;
        final long generation;
        final CountDownLatch done = new CountDownLatch(1);
        boolean cancelled;
        String result;
        Request(String mode, long generation) { this.mode = mode; this.generation = generation; }
    }

    public AppSettingsBridge(Activity activity) { this(activity, 2500); }
    AppSettingsBridge(Activity activity, long waitMillis) {
        this.activity = activity;
        this.preferences = activity.getSharedPreferences(STORE, Activity.MODE_PRIVATE);
        this.waitMillis = waitMillis;
    }

    private static int requested(String mode) {
        if (OrientationPreference.LANDSCAPE.equals(mode)) return ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        if (OrientationPreference.PORTRAIT.equals(mode)) return ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
        return ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR;
    }

    /** Called on Activity creation, before creating the WebView or loading maps. */
    boolean restoreOrientation() {
        try { activity.setRequestedOrientation(requested(getOrientationMode())); return true; }
        catch (RuntimeException refused) {
            // A vendor window mode can reject orientation requests. Keep the
            // user's saved choice and allow the offline map to start anyway.
            try { activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR); }
            catch (RuntimeException ignored) { }
            return false;
        }
    }

    synchronized void setEnabled(boolean value) {
        enabled = value && !closed;
        if (!enabled) { generation++; cancelPending("仅内置地图页面可更改设置"); }
    }

    synchronized void close() {
        closed = true; enabled = false; generation++;
        cancelPending("设置页面已关闭，请重新操作");
    }

    private void cancelPending(String message) {
        if (pending == null) return;
        Request request = pending; pending = null; request.cancelled = true;
        request.result = response(false, getOrientationMode(), message);
        request.done.countDown();
    }

    // Response strings contain only validated enums and fixed messages.
    private static String response(boolean ok, String mode, String message) {
        return "{\"ok\":" + ok + ",\"orientationMode\":\"" + mode
            + "\",\"message\":\"" + message + "\"}";
    }

    // Android WebView can acknowledge localStorage before its disk write completes.
    // Keep only explicit layer choices here; camera moves never use this bridge.
    private static boolean validMapId(String id) {
        return id != null && id.matches("[a-z0-9][a-z0-9_-]{0,63}");
    }

    @JavascriptInterface public synchronized String getMapLayers(String id) {
        if (closed || !validMapId(id)) return "";
        try { return preferences.getString("mapLayers." + id, ""); }
        catch (RuntimeException invalid) { return ""; }
    }

    @JavascriptInterface public synchronized boolean saveMapLayers(String id, String layers) {
        if (closed || !enabled || !validMapId(id) || layers == null || layers.length() > 4096) return false;
        try { return preferences.edit().putString("mapLayers." + id, layers).commit(); }
        catch (RuntimeException unavailable) { return false; }
    }

    @JavascriptInterface public String getOrientationMode() {
        try { return OrientationPreference.saved(preferences.getString(ORIENTATION, OrientationPreference.AUTO)); }
        catch (RuntimeException invalidPreference) { return OrientationPreference.AUTO; }
    }

    @JavascriptInterface public String setOrientationMode(String mode) {
        final Request request;
        synchronized (this) {
            if (closed || !enabled) return response(false, getOrientationMode(), "仅内置地图页面可更改设置");
            if (!OrientationPreference.valid(mode)) return response(false, getOrientationMode(), "屏幕方向设置无效");
            if (pending != null) return response(false, getOrientationMode(), "正在切换方向，请稍后再试");
            request = new Request(mode, generation); pending = request;
        }
        try { activity.runOnUiThread(() -> apply(request)); }
        catch (RuntimeException refused) {
            synchronized (this) { if (pending == request) cancelPending("暂时无法切换方向，请重试"); }
        }
        try {
            if (!request.done.await(waitMillis, TimeUnit.MILLISECONDS)) {
                synchronized (this) { if (pending == request) cancelPending("方向切换未完成，请重试"); }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            synchronized (this) { if (pending == request) cancelPending("方向切换已取消，请重试"); }
        }
        synchronized (this) {
            return request.result == null ? response(false, getOrientationMode(), "方向切换未完成，请重试") : request.result;
        }
    }

    private synchronized void apply(Request request) {
        if (pending != request || request.cancelled || closed || !enabled || generation != request.generation) return;
        String previous = getOrientationMode();
        try {
            activity.setRequestedOrientation(requested(request.mode));
            // Apply updates the in-memory preference immediately and lets the
            // platform flush this tiny setting off the UI thread.
            preferences.edit().putString(ORIENTATION, request.mode).apply();
            request.result = response(true, request.mode, "");
        } catch (RuntimeException refused) {
            try { activity.setRequestedOrientation(requested(previous)); } catch (RuntimeException ignored) { }
            try { preferences.edit().putString(ORIENTATION, previous).apply(); } catch (RuntimeException ignored) { }
            request.result = response(false, previous, "系统暂未接受方向设置，请重试");
        } finally {
            pending = null;
            request.done.countDown();
        }
    }
}
