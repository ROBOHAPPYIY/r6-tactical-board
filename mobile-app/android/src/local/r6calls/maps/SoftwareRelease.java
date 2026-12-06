package local.r6calls.maps;

import android.content.Context;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import org.json.JSONObject;
import org.json.JSONArray;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Checks the public stable release on the WebView request worker. */
final class SoftwareRelease {
    static final String PAGES = "https://github.com/ROBOHAPPYIY/r6-tactical-board/releases/";
    private static final String API = "https://api.github.com/repos/ROBOHAPPYIY/r6-tactical-board/releases/latest";
    private static final String NUMBER = "(?:0|[1-9][0-9]{0,8})";
    private static final String TAG = "v" + NUMBER + "\\." + NUMBER + "\\." + NUMBER;

    static boolean releasePage(String url) {
        return url.equals(PAGES + "latest") || (url.startsWith(PAGES + "tag/")
            && url.substring((PAGES + "tag/").length()).matches(TAG));
    }

    // The APK asset label travels with the binary when a stable tag is reused.
    static JSONObject describe(String installed, int code, JSONObject release) throws Exception {
        String tag = release.getString("tag_name");
        if (release.getBoolean("draft") || release.getBoolean("prerelease") || !tag.matches(TAG))
            throw new IllegalArgumentException("Invalid stable tag");
        String name = "R6-Tactical-" + tag.substring(1) + ".apk";
        JSONArray assets = release.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.getJSONObject(i);
            if (!name.equals(asset.optString("name")) || !"uploaded".equals(asset.optString("state"))
                    || asset.optLong("size") <= 0) continue;
            JSONObject result = new JSONObject().put("installed", installed).put("installedCode", code).put("tag", tag);
            Matcher label = Pattern.compile("Android APK \\(build ([1-9][0-9]{0,9})\\)").matcher(asset.optString("label"));
            if (label.matches()) result.put("latestCode", Integer.parseInt(label.group(1)));
            return result;
        }
        throw new IllegalArgumentException("Missing release APK");
    }

    private static WebResourceResponse reply(int code, String json) {
        return new WebResourceResponse("application/json", "UTF-8", code, code == 200 ? "OK" : "Release Check Failed",
            Collections.singletonMap("Cache-Control", "no-store"),
            new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)));
    }

    static WebResourceResponse check(Context context) {
        HttpURLConnection connection = null;
        try {
            android.content.pm.PackageInfo installed = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            connection = (HttpURLConnection) new URL(API).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setRequestProperty("Accept", "application/vnd.github+json");
            connection.setRequestProperty("User-Agent", "R6-Tactical-Board/" + installed.versionName);
            int status = connection.getResponseCode();
            if (status != 200) return reply(status >= 400 && status <= 599 ? status : 502, "{}");
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            try (InputStream stream = connection.getInputStream()) {
                UpdateCore.copyBounded(stream, data, 512 * 1024, System.currentTimeMillis() + 10000);
            }
            JSONObject release = new JSONObject(data.toString("UTF-8"));
            try {
                return reply(200, describe(installed.versionName, installed.versionCode, release).toString());
            } catch (IllegalArgumentException invalid) {
                return reply(422, "{}");
            }
        } catch (Exception unavailable) {
            return reply(503, "{}");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}

