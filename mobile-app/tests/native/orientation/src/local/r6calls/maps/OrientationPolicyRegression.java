package local.r6calls.maps;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Arrays;
import java.util.HashSet;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Document;
import org.w3c.dom.Element;

/** Actual pure Java policy; no Activity, sensor, WebView or frame-rate claim. */
public final class OrientationPolicyRegression {
    private static final List<String> cases = new ArrayList<>();

    private static void check(String name, boolean result) {
        if (!result) throw new AssertionError(name);
        cases.add("{\"name\":\"" + name + "\",\"pass\":true}");
    }

    /** Drop comments without mistaking a URL or brace in a string for Java syntax. */
    private static String uncomment(String source) {
        StringBuilder result = new StringBuilder();
        int state = 0;
        for (int i = 0; i < source.length(); i++) {
            char current = source.charAt(i), next = i + 1 < source.length() ? source.charAt(i + 1) : 0;
            if (state == 1) {
                if (current == '\n') { state = 0; result.append(current); } else result.append(' ');
            } else if (state == 2) {
                if (current == '*' && next == '/') { result.append("  "); i++; state = 0; }
                else result.append(current == '\n' ? current : ' ');
            } else if (state == 3 || state == 4) {
                result.append(current);
                if (current == '\\' && i + 1 < source.length()) result.append(source.charAt(++i));
                else if (current == (state == 3 ? '"' : '\'')) state = 0;
            } else if (current == '/' && (next == '/' || next == '*')) {
                state = next == '/' ? 1 : 2; result.append("  "); i++;
            } else {
                result.append(current);
                if (current == '"') state = 3;
                else if (current == '\'') state = 4;
            }
        }
        return result.toString();
    }

    private static String body(String uncommented, String declaration) {
        int declarationAt = uncommented.indexOf(declaration);
        if (declarationAt < 0) throw new AssertionError("Missing native declaration: " + declaration);
        int start = uncommented.indexOf('{', declarationAt), depth = 1, quote = 0;
        for (int i = start + 1; i < uncommented.length(); i++) {
            char current = uncommented.charAt(i);
            if (quote != 0) {
                if (current == '\\') i++;
                else if (current == quote) quote = 0;
            } else if (current == '"' || current == '\'') quote = current;
            else if (current == '{') depth++;
            else if (current == '}' && --depth == 0) return uncommented.substring(start + 1, i).replaceAll("\\s+", "");
        }
        throw new AssertionError("Unclosed native declaration: " + declaration);
    }

    private static boolean lacks(String value, String... calls) {
        for (String call : calls) if (value.contains(call)) return false;
        return true;
    }

    private static void staticContracts(Path appRoot) throws Exception {
        String nativeSource = uncomment(new String(Files.readAllBytes(appRoot.resolve("android/src/local/r6calls/maps/MainActivity.java")), StandardCharsets.UTF_8));
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        Document manifest = factory.newDocumentBuilder().parse(appRoot.resolve("android/AndroidManifest.xml").toFile());
        Element activity = (Element)manifest.getElementsByTagName("activity").item(0);
        String android = "http://schemas.android.com/apk/res/android";
        check("CONTRACT sensor mode enables all portrait and landscape rotations", "fullSensor".equals(activity.getAttributeNS(android, "screenOrientation")));
        HashSet<String> config = new HashSet<>(Arrays.asList(activity.getAttributeNS(android, "configChanges").split("\\|")));
        check("CONTRACT orientation and window reconfiguration preserve Activity", config.containsAll(Arrays.asList("orientation", "screenSize", "smallestScreenSize", "screenLayout", "keyboardHidden")));
        check("CONTRACT legacy keyboard resizing remains enabled", "adjustResize".equals(activity.getAttributeNS(android, "windowSoftInputMode")));
        String configuration = body(nativeSource, "void onConfigurationChanged(");
        check("CONTRACT rotation does not reload WebView or leave drawing and icon sessions", lacks(configuration, "loadEntry(", "loadUrl(", "createWebView(", "destroy(", "notifyAppLeave(", "onPause(", "endDrawingSession(", "endAnnotationSession(", "clear("));
        check("CONTRACT rotation refreshes safe area before scheduling current orientation", configuration.contains("super.onConfigurationChanged(configuration);") && configuration.contains("root.requestApplyInsets();") && configuration.contains("scheduleDeviceOrientation(false);"));
        String pause = body(nativeSource, "void onPause(");
        check("CONTRACT genuine background leave retains existing flush and WebView lifecycle", pause.contains("notifyAppLeave();") && pause.contains("web.onPause();") && lacks(pause, "web.destroy(", "loadEntry(", "clear("));
        String create = body(nativeSource, "void onCreate(");
        check("CONTRACT API30 inset owner is gated ahead of API28 cutout fallback", create.contains("if(Build.VERSION.SDK_INT>=30)root.setOnApplyWindowInsetsListener(Api30::applySafeInsets);elseif(Build.VERSION.SDK_INT>=28)root.setOnApplyWindowInsetsListener(Api28::applyCutoutInsets);"));
        String safeInsets = body(nativeSource, "WindowInsets applySafeInsets(");
        check("CONTRACT native safe area covers cutout bars and keyboard together", safeInsets.contains("WindowInsets.Type.displayCutout()|WindowInsets.Type.systemBars()|WindowInsets.Type.ime()") && safeInsets.contains("getInsets(types)") && safeInsets.contains("setPadding(safe.left,safe.top,safe.right,safe.bottom)"));
        check("CONTRACT zero handled insets while forwarding hide notifications to WebView", safeInsets.contains("newWindowInsets.Builder(insets).setInsets(types,android.graphics.Insets.NONE)") && safeInsets.contains(".setDisplayCutout(null).build()") && lacks(safeInsets, "returninsets;", "WindowInsets.CONSUMED", "consumeSystemWindowInsets("));
        String cutout = body(nativeSource, "WindowInsets applyCutoutInsets(");
        check("CONTRACT API28 and API29 do not add duplicate native IME padding", cutout.contains("getDisplayCutout()") && cutout.contains("consumeDisplayCutout()") && lacks(cutout, "Type.ime()", "getSystemWindowInsetBottom()", "newWindowInsets.Builder(") && cutout.contains("view.setPadding(0,0,0,0)"));
        String immersive = body(nativeSource, "void immersive(");
        check("CONTRACT API30 and enforced API35 edge to edge use explicit native inset ownership", immersive.contains("if(Build.VERSION.SDK_INT>=30)") && immersive.contains("getWindow().setDecorFitsSystemWindows(false);") && immersive.contains("control.hide(WindowInsets.Type.systemBars());"));
        String publisher = body(nativeSource, "void publishDeviceOrientation(");
        check("CONTRACT only a ready trusted page receives orientation injection", publisher.startsWith("if(!pageReady||web==null||mainFrameFailed)return;") && publisher.contains("if(snapshot!=null)web.evaluateJavascript(snapshot.javascript(),null);"));
        check("CONTRACT physical display measurements cannot come from keyboard resized WebView", publisher.contains("Api30.displaySize(this)") && publisher.contains("display.getRealSize(size)") && lacks(publisher, "web.getWidth(", "web.getHeight(", "root.getWidth(", "root.getHeight("));
        String maximumDisplay = body(nativeSource, "Point displaySize(");
        check("CONTRACT maximum display metrics separate ordinary split resize from posture", maximumDisplay.contains("getMaximumWindowMetrics().getBounds()") && lacks(maximumDisplay, "getCurrentWindowMetrics()"));
        String started = body(nativeSource, "void onPageStarted(");
        String finished = body(nativeSource, "void onPageFinished(");
        check("CONTRACT load suppresses events until trusted main page completion", started.contains("pageReady=false;") && finished.contains("pageReady=!mainFrameFailed&&entry(Uri.parse(url));") && finished.indexOf("pageReady=") < finished.indexOf("scheduleDeviceOrientation(true);"));
        String scheduler = body(nativeSource, "void scheduleDeviceOrientation(");
        check("CONTRACT rapid configuration callbacks are coalesced before JS publication", scheduler.contains("forceOrientation|=force;") && scheduler.indexOf("root.removeCallbacks(publishOrientation);") < scheduler.indexOf("root.postDelayed(publishOrientation,64);"));
        String destroyed = body(nativeSource, "void onDestroy(");
        check("CONTRACT native listener and pending publication release on destruction", create.contains("registerDisplayListener(displayListener,null)") && nativeSource.contains("onDisplayChanged(int displayId)") && destroyed.contains("unregisterDisplayListener(displayListener)") && destroyed.contains("root.removeCallbacks(publishOrientation);") && destroyed.contains("pageReady=false;"));
        check("CONTRACT no raw gyro sampling or forced orientation competes with Android sensor policy", lacks(nativeSource, "SensorManager", "TYPE_GYROSCOPE", "setRequestedOrientation("));
    }

    public static void main(String[] args) throws Exception {
        OrientationPolicy policy = new OrientationPolicy();
        check("unknown initial measurement emits no guessed orientation", policy.update(0, 0, 0, -1, false) == null);
        OrientationPolicy.Snapshot portrait = policy.update(1080, 2400, 2, 0, false);
        check("physical portrait wins over resized window configuration", "portrait".equals(portrait.orientation));
        check("initial sequence and rotation", portrait.sequence == 1 && portrait.rotation == 0);
        check("same display suppresses redundant callbacks", policy.update(1080, 2400, 1, 0, false) == null);
        check("IME or split-window configuration does not rotate layout", policy.update(1080, 2400, 2, 0, false) == null);
        check("square transient preserves previous orientation", policy.update(1000, 1000, 2, 0, false) == null);
        check("invalid rotation preserves previous rotation", policy.update(1080, 2400, 1, 99, false) == null);
        OrientationPolicy.Snapshot landscape = policy.update(2400, 1080, 1, 1, false);
        check("landscape sensor result maps to ninety degrees", "landscape".equals(landscape.orientation) && landscape.rotation == 90);
        check("sequence increments only on actual emission", landscape.sequence == 2);
        OrientationPolicy.Snapshot reverse = policy.update(2400, 1080, 2, 3, false);
        check("reverse landscape emits without orientation-class change", reverse.rotation == 270 && reverse.sequence == 3);
        OrientationPolicy.Snapshot forced = policy.update(2400, 1080, 2, 3, true);
        check("new page can receive an unchanged current state", forced != null && forced.sequence == 4);
        check("event and initial global share the same public contract", forced.javascript().contains("window.__R6_DEVICE_ORIENTATION__=d;")
            && forced.javascript().contains("new CustomEvent('r6-device-orientation',{detail:d})")
            && forced.javascript().contains("orientation:'landscape',rotation:270,sequence:4"));
        OrientationPolicy fallback = new OrientationPolicy();
        check("configuration fallback works when display is unavailable", "portrait".equals(fallback.update(0, 0, 1, 0, false).orientation));
        OrientationPolicy landscapeFallback = new OrientationPolicy();
        check("natural landscape devices supported by display dimensions", "landscape".equals(landscapeFallback.update(2560, 1600, 1, 0, false).orientation));
        check("negative measurements never invent a new direction", landscapeFallback.update(-10, 0, 1, 0, false) == null);
        OrientationPolicy.Snapshot upsideDown = landscapeFallback.update(1600, 2560, 1, 2, false);
        check("upside down rotation maps to one hundred eighty degrees", upsideDown.rotation == 180 && "portrait".equals(upsideDown.orientation));
        staticContracts(Paths.get(args[1]));
        String json = "{\"pass\":true,\"scope\":\"16 executed pure JVM production OrientationPolicy cases plus 18 MainActivity/Manifest static source contracts; no physical sensor, keyboard, Android lifecycle or animation timing verification\",\"cases\":["
            + String.join(",", cases) + "]}";
        Files.write(Paths.get(args[0]), json.getBytes(StandardCharsets.UTF_8));
        System.out.println("PASS orientation policy: " + cases.size());
    }
}
