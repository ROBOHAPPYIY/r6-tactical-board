package local.r6calls.maps;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Point;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Display;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Bundled map UI with a fixed-source, native HTTPS map-update API. */
public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String ENTRY = "https://" + HOST + "/assets/index.html";
    private FrameLayout root;
    private LinearLayout errorPanel;
    private TextView errorText;
    private WebView web;
    private boolean mainFrameFailed;
    private boolean handlingBack;
    private boolean leftApplication;
    private int backSequence;
    private Object backCallback;
    private MapUpdateService mapUpdates;
    private CatalogUpdateService catalogUpdates;
    private ImageExportBridge imageExport;
    private TacticalBackupBridge tacticalBackup;
    private AppSettingsBridge appSettings;
    private final OrientationPolicy orientationPolicy = new OrientationPolicy();
    private boolean pageReady;
    private boolean forceOrientation;
    private final Runnable publishOrientation = () -> publishDeviceOrientation();
    private DisplayManager displayManager;
    private final DisplayManager.DisplayListener displayListener = new DisplayManager.DisplayListener() {
        @Override public void onDisplayAdded(int displayId) { }
        @Override public void onDisplayRemoved(int displayId) { }
        @Override public void onDisplayChanged(int displayId) { scheduleDeviceOrientation(false); }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        appSettings = new AppSettingsBridge(this);
        appSettings.restoreOrientation();
        mapUpdates = new MapUpdateService(this);
        catalogUpdates = new CatalogUpdateService(this);
        imageExport = new ImageExportBridge(this);
        tacticalBackup = createTacticalBackup(state == null ? null : state.getIntArray("backupPickerRequests"));
        if (state == null) receivePlanIntent(getIntent());
        else tacticalBackup.queueExternalPlan(state.getParcelable("externalPlan"));
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Preserve the platform's rotation animation; the same WebView survives
        // portrait/landscape configuration changes declared in the manifest.
        WindowManager.LayoutParams rotationParams = getWindow().getAttributes();
        rotationParams.rotationAnimation = WindowManager.LayoutParams.ROTATION_ANIMATION_ROTATE;
        getWindow().setAttributes(rotationParams);
        // Keep controls outside display cutouts in either device orientation.
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams params = getWindow().getAttributes();
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_NEVER;
            getWindow().setAttributes(params);
        }
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(10, 16, 24));
        if (Build.VERSION.SDK_INT >= 30) root.setOnApplyWindowInsetsListener(Api30::applySafeInsets);
        else if (Build.VERSION.SDK_INT >= 28) root.setOnApplyWindowInsetsListener(Api28::applyCutoutInsets);
        setContentView(root);
        displayManager = (DisplayManager)getSystemService(DISPLAY_SERVICE);
        if (displayManager != null) displayManager.registerDisplayListener(displayListener, null);
        createErrorPanel();
        createWebView();
        loadEntry();
        if (Build.VERSION.SDK_INT >= 33) {
            backCallback = Api33.register(this, this::requestBack);
        }
        immersive();
    }

    private TacticalBackupBridge createTacticalBackup(int[] pickerRequests) {
        return new TacticalBackupBridge(this, pickerRequests, (file, name) -> PlanShareProvider.share(this, file, name));
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        receivePlanIntent(intent);
    }

    @SuppressWarnings("deprecation") private void receivePlanIntent(Intent intent) {
        if (intent == null) return;
        try {
            Uri uri;
            if (Intent.ACTION_VIEW.equals(intent.getAction())) uri = intent.getData();
            else if (Intent.ACTION_SEND.equals(intent.getAction())) {
                Object stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                ClipData clip = intent.getClipData();
                uri = stream instanceof Uri ? (Uri) stream : stream == null && clip != null && clip.getItemCount() == 1
                    ? clip.getItemAt(0).getUri() : null;
            } else return;
            tacticalBackup.queueExternalPlan(uri);
            notifyIncomingPlan();
        } catch (RuntimeException ignored) { /* Ignore malformed external intent extras. */ }
    }

    private void notifyIncomingPlan() {
        if (!pageReady || web == null || !tacticalBackup.hasExternalPlan()) return;
        web.evaluateJavascript("if(window.mobileApp)window.mobileApp.receiveExternalPlan()", null);
    }

    @SuppressWarnings("deprecation") private void createWebView() {
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(10, 16, 24));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setHorizontalScrollBarEnabled(false);
        web.setVerticalScrollBarEnabled(false);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setTextZoom(100);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        WebView.setWebContentsDebuggingEnabled(false);
        web.addJavascriptInterface(imageExport, "NativeImageExport");
        web.addJavascriptInterface(tacticalBackup, "NativeTacticalBackup");
        web.addJavascriptInterface(appSettings, "NativeAppSettings");
        web.setWebViewClient(Build.VERSION.SDK_INT >= 26 ? new OfflineClient26() : new OfflineClient());
        root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
    }

    private void loadEntry() {
        pageReady = false;
        appSettings.setEnabled(false);
        mainFrameFailed = false;
        errorPanel.setVisibility(View.GONE);
        if (web == null) createWebView();
        web.loadUrl(ENTRY);
    }

    private void createErrorPanel() {
        errorPanel = new LinearLayout(this);
        errorPanel.setOrientation(LinearLayout.VERTICAL);
        errorPanel.setGravity(Gravity.CENTER);
        errorPanel.setPadding(dp(28), dp(20), dp(28), dp(20));
        errorPanel.setBackgroundColor(Color.rgb(10, 16, 24));
        errorText = new TextView(this);
        errorText.setTextColor(Color.rgb(232, 237, 241));
        errorText.setTextSize(17);
        errorText.setGravity(Gravity.CENTER);
        Button retry = new Button(this);
        retry.setText("重新加载地图");
        retry.setOnClickListener(view -> loadEntry());
        errorPanel.addView(errorText);
        errorPanel.addView(retry);
        errorPanel.setVisibility(View.GONE);
        root.addView(errorPanel, new FrameLayout.LayoutParams(-1, -1));
    }

    private int dp(int value) { return (int)(value * getResources().getDisplayMetrics().density + 0.5f); }
    private void showError(String text) {
        mainFrameFailed = true;
        pageReady = false;
        if (imageExport != null) imageExport.setEnabled(false);
        if (tacticalBackup != null) tacticalBackup.setEnabled(false);
        if (appSettings != null) appSettings.setEnabled(false);
        errorText.setText(text);
        errorPanel.setVisibility(View.VISIBLE);
        errorPanel.bringToFront();
    }

    private static boolean local(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost())
            && (uri.getPort() == -1 || uri.getPort() == 443)
            && uri.getUserInfo() == null;
    }

    private static boolean entry(Uri uri) {
        return local(uri) && "/assets/index.html".equals(uri.getPath()) && uri.getQuery() == null;
    }

    private static WebResourceResponse message(int code, String status, String text) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "UTF-8", code, status, headers,
            new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)));
    }

    private static String mime(String filename) {
        String lower = filename.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private class OfflineClient extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            // The bridge is exposed to all frames by Android. Only our one
            // bundled HTML document may be a main frame; CSP blocks child
            // frames/objects, including attacker-controlled SVG documents.
            if (request.isForMainFrame() && !entry(uri)) return message(403, "Forbidden", "Bundled map page only");
            // Map artwork is embedded in SVGs as data:image/...; let WebView
            // decode those local subresources instead of treating them as URLs.
            String address = uri.toString();
            if (!request.isForMainFrame() && (address.startsWith("data:image/")
                    || address.startsWith("blob:https://" + HOST + "/"))) return null;
            if (!local(uri) || !"GET".equals(request.getMethod())) return message(403, "Forbidden", "Offline content only");
            String requestPath = uri.getPath();
            if (requestPath != null && (requestPath.startsWith("/api/maps/") || requestPath.startsWith("/api/catalog/") || requestPath.equals("/api/software/latest"))) {
                // Only the bundled application may use the update endpoints.
                // Android can omit these headers for same-origin subresources.
                for (Map.Entry<String, String> header : request.getRequestHeaders().entrySet()) {
                    if (("Origin".equalsIgnoreCase(header.getKey()) || "Referer".equalsIgnoreCase(header.getKey()))
                            && header.getValue() != null && !header.getValue().isEmpty()
                            && !local(Uri.parse(header.getValue()))) return message(403, "Forbidden", "Local app requests only");
                }
                if (requestPath.equals("/api/software/latest")) return SoftwareRelease.check(MainActivity.this);
                return requestPath.startsWith("/api/catalog/") ? catalogUpdates.handle(uri, request.isForMainFrame()) : mapUpdates.handle(uri, request.isForMainFrame());
            }
            if (requestPath == null || !requestPath.startsWith("/assets/")) return message(404, "Not Found", "Asset not found");
            String relative = requestPath.substring("/assets/".length());
            if (relative.isEmpty() || relative.indexOf('\\') >= 0 || relative.indexOf('\u0000') >= 0) return message(400, "Bad Request", "Invalid asset path");
            for (String segment : relative.split("/")) {
                if (segment.equals(".") || segment.equals("..")) return message(400, "Bad Request", "Invalid asset path");
            }
            try {
                InputStream stream = getAssets().open(relative);
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-cache");
                headers.put("X-Content-Type-Options", "nosniff");
                if (relative.equals("index.html")) {
                    headers.put("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'none'; child-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
                }
                return new WebResourceResponse(mime(relative), "UTF-8", 200, "OK", headers, stream);
            } catch (IOException error) { return message(404, "Not Found", "Bundled asset missing"); }
        }
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (request.isForMainFrame() && request.hasGesture() && entry(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))
                    && SoftwareRelease.releasePage(request.getUrl().toString())) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()).addCategory(Intent.CATEGORY_BROWSABLE)); }
                catch (android.content.ActivityNotFoundException unavailable) {
                    android.widget.Toast.makeText(MainActivity.this, "请安装可打开 GitHub 的浏览器", android.widget.Toast.LENGTH_LONG).show();
                }
                return true;
            }
            return request.isForMainFrame() ? !entry(request.getUrl()) : true;
        }
        @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            mainFrameFailed = false;
            pageReady = false;
            imageExport.setEnabled(false);
            tacticalBackup.setEnabled(false);
            appSettings.setEnabled(false);
            if (!entry(Uri.parse(url))) { view.stopLoading(); showError("仅允许打开内置地图页面。"); }
        }
        @Override public void onPageFinished(WebView view, String url) {
            imageExport.setEnabled(!mainFrameFailed && entry(Uri.parse(url)));
            tacticalBackup.setEnabled(!mainFrameFailed && entry(Uri.parse(url)));
            appSettings.setEnabled(!mainFrameFailed && entry(Uri.parse(url)));
            if (!mainFrameFailed) errorPanel.setVisibility(View.GONE);
            pageReady = !mainFrameFailed && entry(Uri.parse(url));
            notifyIncomingPlan();
            scheduleDeviceOrientation(true);
            immersive();
            notifyKeyboard();
        }
        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showError("地图页面未能打开。\n请点击重新加载；如果仍然失败，请重新安装完整 APK。");
        }
    }

    private final class OfflineClient26 extends OfflineClient {
        @Override public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
            // The old JS producer no longer exists. Release an unfinished
            // upload; a saving worker cleans its own pending row before the
            // process-wide lock admits work from the replacement bridge.
            imageExport.close();
            imageExport = new ImageExportBridge(MainActivity.this);
            int[] outstandingPickers = tacticalBackup.outstandingPickerRequests();
            Uri incoming = tacticalBackup.pendingExternalPlan();
            tacticalBackup.close();
            tacticalBackup = createTacticalBackup(outstandingPickers);
            tacticalBackup.queueExternalPlan(incoming);
            appSettings.close();
            appSettings = new AppSettingsBridge(MainActivity.this);
            root.removeView(view);
            view.destroy();
            web = null;
            showError("地图页面已被系统释放。\n点击重新加载即可继续，已保存的设置不受影响。");
            return true;
        }
    }

    /** Keep Android 13 callback types out of the activity fields on older OSes. */
    private static final class Api33 {
        static Object register(Activity activity, Runnable action) {
            OnBackInvokedCallback callback = action::run;
            activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
            return callback;
        }
        static void unregister(Activity activity, Object callback) {
            activity.getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback((OnBackInvokedCallback)callback);
        }
    }

    /** Android 15 can enforce edge-to-edge; keep touch controls out of cutouts. */
    private static final class Api28 {
        @SuppressWarnings("deprecation") static WindowInsets applyCutoutInsets(View view, WindowInsets insets) {
            android.view.DisplayCutout cutout = insets.getDisplayCutout();
            if (cutout == null) view.setPadding(0, 0, 0, 0);
            else view.setPadding(cutout.getSafeInsetLeft(), cutout.getSafeInsetTop(), cutout.getSafeInsetRight(), cutout.getSafeInsetBottom());
            return insets.consumeDisplayCutout();
        }
    }

    /** Native padding owns handled insets; WebView must not apply them again. */
    private static final class Api30 {
        static Point displaySize(Activity activity) {
            Rect bounds = activity.getWindowManager().getMaximumWindowMetrics().getBounds();
            return new Point(bounds.width(), bounds.height());
        }
        static WindowInsets applySafeInsets(View view, WindowInsets insets) {
            int types = WindowInsets.Type.displayCutout() | WindowInsets.Type.systemBars()
                | WindowInsets.Type.ime();
            android.graphics.Insets safe = insets.getInsets(types);
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return new WindowInsets.Builder(insets).setInsets(types, android.graphics.Insets.NONE)
                .setDisplayCutout(null).build();
        }
    }

    private void scheduleDeviceOrientation(boolean force) {
        if (root == null) return;
        forceOrientation |= force;
        root.removeCallbacks(publishOrientation);
        // Coalesce configuration/focus callbacks after Android has settled its
        // sensor decision. Keyboard and window-size changes do not supply angles.
        root.postDelayed(publishOrientation, 64);
    }

    @SuppressWarnings("deprecation") private void publishDeviceOrientation() {
        if (!pageReady || web == null || mainFrameFailed) return;
        Display display = getWindowManager().getDefaultDisplay();
        Point size = new Point();
        if (Build.VERSION.SDK_INT >= 30) size = Api30.displaySize(this);
        else if (display != null) display.getRealSize(size);
        // Maximum display bounds are independent of the soft keyboard and of
        // ordinary split-window resizing. Configuration is only a last resort.
        OrientationPolicy.Snapshot snapshot = orientationPolicy.update(size.x, size.y,
            getResources().getConfiguration().orientation, display == null ? -1 : display.getRotation(),
            forceOrientation);
        forceOrientation = false;
        if (snapshot != null) web.evaluateJavascript(snapshot.javascript(), null);
    }

    @Override public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        notifyKeyboard();
        // Do not reload, recreate the engine, flush undo or close an editor here.
        // The Web layout controller reflows the existing application in place.
        if (root != null) root.requestApplyInsets();
        immersive();
        scheduleDeviceOrientation(false);
    }

    private void requestBack() {
        if (handlingBack) return;
        if (web == null || mainFrameFailed) { finish(); return; }
        handlingBack = true;
        final int sequence = ++backSequence;
        // A busy or crashed renderer must not trap the system Back gesture.
        root.postDelayed(() -> {
            if (handlingBack && backSequence == sequence) { handlingBack = false; finish(); }
        }, 2000);
        web.evaluateJavascript("(function(){try{return !!(window.mobileApp && window.mobileApp.handleBack && window.mobileApp.handleBack());}catch(e){return false;}})()", value -> {
            if (!handlingBack || backSequence != sequence) return;
            handlingBack = false;
            if (!"true".equals(value)) finish();
        });
    }

    @Override @SuppressWarnings("deprecation") public void onBackPressed() { requestBack(); }
    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) { immersive(); scheduleDeviceOrientation(false); }
    }
    // Key delivery is recorded only; device-specific keys never select tools.
    @Override public boolean dispatchKeyEvent(android.view.KeyEvent event) {
        if (event != null && event.getAction() == android.view.KeyEvent.ACTION_DOWN) notifyPenKey(event.getKeyCode());
        return super.dispatchKeyEvent(event);
    }
    // A physical keyboard (magnetic cover, Bluetooth, USB) changes the Android
    // configuration. WebView has no reliable JS API for this, so the host
    // reports it. The page reveals hints after an actual shortcut press.
    @SuppressWarnings("deprecation") private void notifyKeyboard() {
        final WebView target = web;
        if (target == null || !pageReady) return;
        boolean available;
        try {
            Configuration configuration = getResources().getConfiguration();
            available = configuration.keyboard != Configuration.KEYBOARD_NOKEYS
                || configuration.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO;
        } catch (RuntimeException error) { available = false; }
        final boolean shown = available;
        target.post(() -> {
            if (web != target || !pageReady) return;
            try { target.evaluateJavascript("(function(){try{if(window.mobileApp&&typeof window.mobileApp.keyboardState==='function')window.mobileApp.keyboardState(" + shown + ");}catch(e){}})()", null); }
            catch (RuntimeException ignored) { }
        });
    }
    private void notifyPenKey(int code) {
        final WebView target = web;
        if (target == null || !pageReady) return;
        target.post(() -> {
            if (web != target || !pageReady) return;
            try { target.evaluateJavascript("(function(){try{if(window.mobileApp&&typeof window.mobileApp.penNativeKey==='function')window.mobileApp.penNativeKey(" + code + ");}catch(e){}})()", null); }
            catch (RuntimeException ignored) { }
        });
    }
    @SuppressWarnings("deprecation") private void immersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController control = getWindow().getInsetsController();
            if (control != null) {
                control.hide(WindowInsets.Type.systemBars());
                control.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (tacticalBackup != null) {
            state.putIntArray("backupPickerRequests", tacticalBackup.outstandingPickerRequests());
            state.putParcelable("externalPlan", tacticalBackup.pendingExternalPlan());
        }
    }
    @Override protected void onActivityResult(int requestCode, int resultCode, android.content.Intent data) {
        if (tacticalBackup != null && tacticalBackup.onActivityResult(requestCode, resultCode, data)) return;
        super.onActivityResult(requestCode, resultCode, data);
    }
    private void notifyAppLeave() {
        if (web == null) return;
        try {
            web.evaluateJavascript("(function(){try{if(window.mobileApp&&typeof window.mobileApp.onAppLeave==='function')window.mobileApp.onAppLeave();}catch(e){}})()", null);
        } catch (RuntimeException ignored) { /* A released renderer cannot block leaving the Activity. */ }
    }
    @Override protected void onPause() {
        leftApplication = true;
        // onPause does not consistently change document.visibilityState in a
        // WebView. Notify the bundled UI before pausing its renderer.
        notifyAppLeave();
        if (web != null) web.onPause();
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        // Replay the save/flush notification if the earlier JS was suspended.
        // The UI preserves completed drawings and cancels only unfinished input.
        if (leftApplication) { notifyAppLeave(); leftApplication = false; }
        notifyIncomingPlan();
        notifyKeyboard();
        immersive();
        scheduleDeviceOrientation(false);
    }
    @Override protected void onDestroy() {
        handlingBack = false;
        backSequence++;
        pageReady = false;
        if (root != null) root.removeCallbacks(publishOrientation);
        if (displayManager != null) displayManager.unregisterDisplayListener(displayListener);
        if (Build.VERSION.SDK_INT >= 33 && backCallback != null) Api33.unregister(this, backCallback);
        imageExport.close();
        tacticalBackup.close();
        appSettings.close();
        if (web != null) { root.removeView(web); web.destroy(); web = null; }
        super.onDestroy();
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == ImageExportBridge.PERMISSION_REQUEST) {
            imageExport.permissionResult(grantResults.length > 0 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED);
        }
    }
}
