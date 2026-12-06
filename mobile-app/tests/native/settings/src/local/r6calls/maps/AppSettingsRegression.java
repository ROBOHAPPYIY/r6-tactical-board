package local.r6calls.maps;

import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.webkit.JavascriptInterface;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

public final class AppSettingsRegression {
    private static final List<String> cases = new ArrayList<>();
    private static void check(String name, boolean value) { if (!value) throw new AssertionError(name); cases.add("{\"name\":\"" + name + "\",\"pass\":true}"); }
    private static boolean ok(String result) { return result.contains("\"ok\":true"); }
    private static int last(Activity activity) { return activity.requested.get(activity.requested.size() - 1); }
    private static void joined(Thread thread) throws Exception { thread.join(2000); if (thread.isAlive()) throw new AssertionError("worker did not finish"); }
    private static Thread request(AppSettingsBridge bridge, String mode, AtomicReference<String> result) { Thread worker = new Thread(() -> result.set(bridge.setOrientationMode(mode))); worker.start(); return worker; }
    public static void main(String[] args) throws Exception {
        check("the stable preference enum accepts only auto landscape and portrait", OrientationPreference.valid("auto") && OrientationPreference.valid("landscape") && OrientationPreference.valid("portrait") && !OrientationPreference.valid(null) && !OrientationPreference.valid("AUTO") && !OrientationPreference.valid(" portrait"));
        check("unknown saved values recover to auto without reinterpreting them", "auto".equals(OrientationPreference.saved(null)) && "auto".equals(OrientationPreference.saved("garbage")) && "portrait".equals(OrientationPreference.saved("portrait")));
        Activity activity = new Activity(); AppSettingsBridge bridge = new AppSettingsBridge(activity);
        check("an unset preference is auto and may be read before page trust is enabled", "auto".equals(bridge.getOrientationMode()) && activity.preferences.values.isEmpty());
        check("a disabled bridge cannot mutate preference or Android orientation", !ok(bridge.setOrientationMode("portrait")) && activity.requested.isEmpty() && activity.preferences.values.isEmpty());
        check("initial restoration applies fullSensor for the default auto mode", bridge.restoreOrientation() && last(activity) == ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR);
        bridge.setEnabled(true);
        check("portrait selection requests sensorPortrait on the UI dispatcher and persists the enum", ok(bridge.setOrientationMode("portrait")) && last(activity) == ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT && activity.dispatchedRequests == 1 && "portrait".equals(bridge.getOrientationMode()));
        check("landscape selection requests sensorLandscape and persists the enum", ok(bridge.setOrientationMode("landscape")) && last(activity) == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE && "landscape".equals(bridge.getOrientationMode()));
        check("auto restores the full sensor behavior rather than locking current orientation", ok(bridge.setOrientationMode("auto")) && last(activity) == ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR && "auto".equals(bridge.getOrientationMode()));
        int beforeInvalid = activity.requested.size();
        for (String invalid : new String[]{null,"", "PORTRAIT", "portrait ", "7", "portrait\"}"}) check("invalid input " + cases.size() + " is rejected without a native request", !ok(bridge.setOrientationMode(invalid)) && activity.requested.size() == beforeInvalid && "auto".equals(bridge.getOrientationMode()));
        bridge.setOrientationMode("portrait"); Activity reopened = new Activity(activity.preferences); AppSettingsBridge restored = new AppSettingsBridge(reopened);
        check("a new activity restores the saved mode before web content exists", "portrait".equals(restored.getOrientationMode()) && restored.restoreOrientation() && last(reopened) == ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
        reopened.preferences.failNextRead = true;
        check("an unreadable or wrong-typed preference falls back without a JavaScript exception or deletion", "auto".equals(restored.getOrientationMode()) && "portrait".equals(reopened.preferences.values.get(AppSettingsBridge.ORIENTATION)));
        reopened.preferences.values.put(AppSettingsBridge.ORIENTATION,"bad-saved-mode"); int savedCount = reopened.preferences.values.size();
        check("corrupt saved enum falls back to auto without deleting unrelated stored values", restored.restoreOrientation() && last(reopened) == ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR && savedCount == reopened.preferences.values.size());
        reopened.preferences.values.put(AppSettingsBridge.ORIENTATION,"portrait"); reopened.rejectOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
        check("startup orientation refusal falls back to sensor mode without preventing the map from opening", !restored.restoreOrientation() && last(reopened) == ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR && "portrait".equals(restored.getOrientationMode()));
        activity.preferences.values.put(AppSettingsBridge.ORIENTATION,"auto"); activity.rejectOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
        check("a rejected native request returns failure and retains the old preference and mode", !ok(bridge.setOrientationMode("portrait")) && "auto".equals(bridge.getOrientationMode()) && last(activity) == ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR);
        activity.rejectOrientation = null; activity.preferences.failNextWrite = true;
        check("preference write exceptions roll back the requested orientation and report failure", !ok(bridge.setOrientationMode("portrait")) && "auto".equals(bridge.getOrientationMode()) && last(activity) == ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR);
        Activity timed = new Activity(); timed.autoRun = false; AppSettingsBridge timeout = new AppSettingsBridge(timed, 20); timeout.setEnabled(true);
        check("a queued UI request has a bounded wait and a visible failure", !ok(timeout.setOrientationMode("portrait")) && "auto".equals(timeout.getOrientationMode())); timed.drain();
        check("a timed-out request cannot apply later when the UI queue resumes", timed.requested.isEmpty() && timed.preferences.values.isEmpty());
        timed.autoRun = true;
        check("a timeout does not leave the bridge busy or block a successful retry", ok(timeout.setOrientationMode("landscape")) && "landscape".equals(timeout.getOrientationMode()));
        Activity navigate = new Activity(); navigate.autoRun=false; AppSettingsBridge gate = new AppSettingsBridge(navigate); gate.setEnabled(true); AtomicReference<String> result=new AtomicReference<>(); Thread waiting=request(gate,"portrait",result); navigate.awaitQueued(); gate.setEnabled(false); joined(waiting); navigate.drain();
        check("navigation disables and wakes a queued request without applying it", !ok(result.get()) && navigate.requested.isEmpty() && "auto".equals(gate.getOrientationMode()));
        gate.setEnabled(true); navigate.autoRun=true;
        check("a newly trusted page can change mode after a cancelled old-page request", ok(gate.setOrientationMode("landscape")) && last(navigate)==ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        Activity closing=new Activity(); closing.autoRun=false; AppSettingsBridge closed=new AppSettingsBridge(closing);closed.setEnabled(true);result.set(null);waiting=request(closed,"portrait",result);closing.awaitQueued();closed.close();joined(waiting);closing.drain();closed.setEnabled(true);
        check("destroy closes outstanding and future mutations even after a later enable attempt", !ok(result.get()) && !ok(closed.setOrientationMode("portrait")) && closing.requested.isEmpty());
        Activity interruptedActivity=new Activity();interruptedActivity.autoRun=false;AppSettingsBridge interrupted=new AppSettingsBridge(interruptedActivity);interrupted.setEnabled(true);AtomicBoolean flag=new AtomicBoolean();AtomicReference<String> interruptedResult=new AtomicReference<>();waiting=new Thread(()->{interruptedResult.set(interrupted.setOrientationMode("portrait"));flag.set(Thread.currentThread().isInterrupted());});waiting.start();interruptedActivity.awaitQueued();waiting.interrupt();joined(waiting);interruptedActivity.drain();
        check("interruption cancels pending mutation and preserves the caller interrupt flag", !ok(interruptedResult.get()) && flag.get() && interruptedActivity.requested.isEmpty());
        Activity dispatch=new Activity();dispatch.rejectDispatch=true;AppSettingsBridge dispatchBridge=new AppSettingsBridge(dispatch);dispatchBridge.setEnabled(true);
        check("dispatcher refusal returns failure instead of crashing JavaScript or leaving pending work", !ok(dispatchBridge.setOrientationMode("portrait")) && dispatch.requested.isEmpty());dispatch.rejectDispatch=false;
        check("dispatcher failure permits a later valid retry",ok(dispatchBridge.setOrientationMode("portrait")));
        Activity layerActivity = new Activity();
        AppSettingsBridge layerBridge = new AppSettingsBridge(layerActivity);
        String choice = "{\"objectives\":true,\"item-hst\":true}";
        check("an untrusted page cannot submit layer preferences", !layerBridge.saveMapLayers("bank", choice));
        layerBridge.setEnabled(true);
        check("only bounded choices with valid map ids can be committed", !layerBridge.saveMapLayers("../bank", choice) && !layerBridge.saveMapLayers("bank", new String(new char[4097])));
        check("a recreated bridge restores the committed choice for the same map only", layerBridge.saveMapLayers("bank", choice) && choice.equals(new AppSettingsBridge(layerActivity).getMapLayers("bank")) && layerBridge.getMapLayers("villa").isEmpty());
        layerActivity.preferences.failNextWrite = true;
        check("a failed layer write reports failure", !layerBridge.saveMapLayers("bank", "{}"));
        int exposed=0;for(Method method:AppSettingsBridge.class.getDeclaredMethods())if(method.isAnnotationPresent(JavascriptInterface.class)){exposed++;check("only an intended small method is exposed through JavaScript",method.getName().equals("getOrientationMode")||method.getName().equals("setOrientationMode")||method.getName().equals("getMapLayers")||method.getName().equals("saveMapLayers"));}check("only the four bounded settings methods are exposed",exposed==4);
        String main=new String(Files.readAllBytes(Paths.get(args[1],"android/src/local/r6calls/maps/MainActivity.java")),StandardCharsets.UTF_8);
        check("the activity restores settings before creating its WebView",main.indexOf("appSettings.restoreOrientation();")<main.indexOf("createWebView();")&&main.contains("new AppSettingsBridge(this)"));
        check("the settings bridge is registered only with the fixed bundled WebView",main.contains("web.addJavascriptInterface(appSettings, \"NativeAppSettings\")"));
        check("page load and errors disable settings and trusted completion enables them",main.contains("appSettings.setEnabled(!mainFrameFailed && entry(Uri.parse(url)))")&&main.contains("if (appSettings != null) appSettings.setEnabled(false)"));
        check("renderer replacement and activity destruction release settings work",main.split("appSettings.close\\(\\);",-1).length==3&&main.contains("appSettings = new AppSettingsBridge(MainActivity.this)"));
        String source=new String(Files.readAllBytes(Paths.get(args[1],"android/src/local/r6calls/maps/AppSettingsBridge.java")),StandardCharsets.UTF_8);
        check("settings mutation does not reload maps destroy a WebView or end an editing session",!source.contains("loadUrl(")&&!source.contains("notifyAppLeave(")&&!source.contains("import android.webkit.WebView")&&!source.contains("new WebView(")&&!source.contains("endSession("));
        String json="{\"pass\":true,\"cases\":["+String.join(",",cases)+"],\"scope\":\"Production preference policy and JavaScript bridge executed with explicit Activity/SharedPreferences/UI dispatcher doubles, plus source lifecycle contracts. No physical orientation, Android preference disk flush, WebView or device lifecycle claim.\"}";
        Files.write(Paths.get(args[0]),json.getBytes(StandardCharsets.UTF_8));System.out.println("PASS global-settings-native: "+cases.size());
    }
}
