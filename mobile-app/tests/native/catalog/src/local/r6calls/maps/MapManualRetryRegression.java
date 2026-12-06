package local.r6calls.maps;

import android.content.Context;
import android.net.Uri;
import android.util.AtomicFile;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLConnection;
import java.net.URLStreamHandler;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;

/** Check the player's normal install, cold-start retry and cached-map endpoints. */
public final class MapManualRetryRegression {
    private enum Mode { HEALTHY, DROP, CANCEL, STALL }
    private enum Scenario { SAME, REPLACED, DAMAGED, REVISION, CANCEL, OTHER_MAP, UNWRITABLE, CANCEL_RETRY,
        CANCEL_RESTORE, NO_PROGRESS, SAVE_ROLLBACK, START_ROLLBACK, REPLACED_PREFIX, TEMP_CHANGED }
    private static final int PREFIX = 78;
    private static final String HOST = "https://appassets.androidplatform.net";
    private static final String ORIGINAL = "first-map";
    private static MapUpdateService service;
    private static String mapId, marker, tag;
    private static int revision, requests;
    private static Mode mode;
    private static byte[] svg;
    private static JSONArray trace;

    private static void offer(String id, String representation, int version, Mode behavior) {
        mapId = id;
        marker = representation;
        tag = "\"" + representation + "\"";
        revision = version;
        mode = behavior;
        requests = 0;
        trace = new JSONArray();
        // Put the version both before and after the point where the network stops.
        String text = "<svg xmlns=\"http://www.w3.org/2000/svg\" id=\"" + marker + "\" viewBox=\"0 0 100 100\">"
                + "<g id=\"Floor 0\"><text x=\"12\" y=\"15\">" + marker + "</text></g>"
                + "<g id=\"Floor 1\"><rect width=\"10\" height=\"10\"/></g></svg>";
        svg = text.getBytes(StandardCharsets.UTF_8);
    }

    private static final class Connection extends HttpURLConnection {
        private final boolean catalog;
        private static String indexHtml;
        private byte[] body;
        private boolean partial;
        private int offset;

        Connection(URL url) {
            super(url);
            catalog = url.getPath().endsWith("dataMap.json");
        }
        @Override public boolean usingProxy() { return false; }
        @Override public void connect() {}
        @Override public void disconnect() {}

        @Override public int getResponseCode() throws IOException {
            if ("/img/maps/".equals(url.getPath())) {
                body = indexHtml.getBytes(StandardCharsets.UTF_8);
                return 200;
            }
            if (catalog) {
                JSONObject entry = new JSONObject().put("id", mapId).put("name", mapId).put("revision", revision)
                        .put("minFloorNumber", 0).put("maxFloorNumber", 1).put("scaleFactor", 1);
                body = new JSONObject().put("maps", new JSONArray().put(entry)).toString().getBytes(StandardCharsets.UTF_8);
                return 200;
            }
            String range = getRequestProperty("Range");
            String condition = getRequestProperty("If-Range");
            JSONObject request = new JSONObject().put("range", range == null ? "" : range).put("ifRange", condition == null ? "" : condition);
            trace.put(request);
            requests++;
            if (mode == Mode.STALL || (requests > 1 && mode != Mode.HEALTHY)) throw new SocketTimeoutException("range response timed out");
            partial = range != null && tag.equals(condition);
            if (partial) offset = Integer.parseInt(range.substring(6, range.length() - 1));
            body = Arrays.copyOfRange(svg, offset, svg.length);
            int status = partial ? HTTP_PARTIAL : HTTP_OK;
            request.put("status", status);
            return status;
        }
        @Override public long getContentLengthLong() { return body.length; }
        @Override public String getHeaderField(String name) {
            if (catalog) return null;
            if ("ETag".equalsIgnoreCase(name)) return tag;
            if ("Accept-Ranges".equalsIgnoreCase(name)) return "bytes";
            if (partial && "Content-Range".equalsIgnoreCase(name)) return "bytes " + offset + "-" + (svg.length - 1) + "/" + svg.length;
            return null;
        }
        @Override public InputStream getInputStream() {
            if (catalog || mode == Mode.HEALTHY) return new ByteArrayInputStream(body);
            return new FilterInputStream(new ByteArrayInputStream(body, 0, Math.min(body.length, PREFIX))) {
                @Override public int read(byte[] buffer, int offset, int length) throws IOException {
                    int n = in.read(buffer, offset, length);
                    if (n >= 0) return n;
                    if (mode == Mode.CANCEL) service.handle(Uri.parse(HOST + "/api/maps/cancel?task=manual"), false);
                    throw new SocketTimeoutException("body stopped");
                }
            };
        }
    }

    private static byte[] read(InputStream stream) throws IOException {
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int length;
            while ((length = in.read(buffer)) != -1) out.write(buffer, 0, length);
            return out.toByteArray();
        }
    }
    private static JSONObject endpoint(String path) throws Exception {
        WebResourceResponse response = service.handle(Uri.parse(HOST + path), false);
        return new JSONObject(new String(read(response.data), StandardCharsets.UTF_8)).put("httpStatus", response.statusCode);
    }
    private static JSONObject install() throws Exception {
        require(endpoint("/api/maps/check").getBoolean("ok"), "map check");
        return endpoint("/api/maps/install?id=" + mapId + "&revision=" + revision + "&task=manual");
    }
    private static void require(boolean ok, Object details) {
        if (!ok) throw new AssertionError(details);
    }

    private static JSONObject exercise(File scratch, File assets, Scenario scenario) throws Exception {
        Context context = new Context(new File(scratch, scenario.name()), assets);
        File saved = new File(context.getCacheDir(), "r6-map-partial");
        service = new MapUpdateService(context);
        offer("bank", ORIGINAL, 13, scenario == Scenario.CANCEL ? Mode.CANCEL : Mode.DROP);
        if (scenario == Scenario.UNWRITABLE) AtomicFile.failNextFinish = true;
        JSONObject failure = install();
        JSONArray firstRequests = trace;
        require(!failure.getBoolean("ok"), failure);
        require(endpoint("/api/maps/status").getJSONArray("installed").length() == 0, "partial map published");
        boolean cacheExpected = scenario != Scenario.CANCEL && scenario != Scenario.UNWRITABLE;
        require(saved.isFile() == cacheExpected, "unexpected cache following " + scenario);
        String message = failure.getString("error");
        if (cacheExpected) {
            require(failure.getInt("httpStatus") == 504 && message.contains("已保留 78 B") && message.contains("可续传"), failure);
        } else {
            require(!message.contains("可续传"), failure);
        }

        if (scenario == Scenario.DAMAGED) {
            try (RandomAccessFile bytes = new RandomAccessFile(saved, "rw")) {
                bytes.seek(bytes.length() - 1);
                int last = bytes.readUnsignedByte();
                bytes.seek(bytes.length() - 1);
                bytes.write(last ^ 0xff);
            }
            File staging = new File(context.getCacheDir(), "damaged-restore.tmp");
            require(new MapPartialDownload(context.getCacheDir()).restore(mapUrl(), staging) == null, "corruption accepted");
            require(!staging.exists() && !saved.exists(), "corrupt copied bytes remained after restore");
        } else if (scenario == Scenario.CANCEL_RESTORE) {
            byte[] prior = Files.readAllBytes(saved.toPath());
            File staging = new File(context.getCacheDir(), "cancelled-restore.tmp");
            UpdateTask.Manager manager = new UpdateTask.Manager();
            boolean[] restoreReturned = {false};
            try {
                manager.run("restore", "downloading", () -> {
                    manager.cancel("restore");
                    new MapPartialDownload(context.getCacheDir()).restore(mapUrl(), staging);
                    restoreReturned[0] = true;
                    return null;
                });
                throw new AssertionError("cancelled restore completed");
            } catch (IOException cancelled) { require(cancelled.getMessage().contains("取消"), cancelled); }
            require(!restoreReturned[0] && !staging.exists() && saved.isFile()
                    && Arrays.equals(prior, Files.readAllBytes(saved.toPath())), "cancel swallowed or previously saved data lost");
        } else if (scenario == Scenario.NO_PROGRESS || scenario == Scenario.SAVE_ROLLBACK
                || scenario == Scenario.START_ROLLBACK || scenario == Scenario.REPLACED_PREFIX) {
            byte[] prior = Files.readAllBytes(saved.toPath());
            service = new MapUpdateService(context);
            boolean replacement = scenario == Scenario.REPLACED_PREFIX;
            offer("bank", replacement ? "other-map" : ORIGINAL, 13, scenario == Scenario.NO_PROGRESS ? Mode.STALL : Mode.DROP);
            AtomicFile.failNextFinish = scenario == Scenario.NO_PROGRESS || scenario == Scenario.SAVE_ROLLBACK;
            AtomicFile.failNextPartialStart = scenario == Scenario.START_ROLLBACK;
            try {
                JSONObject second = install();
                require(saved.isFile(), "previously committed prefix was deleted after " + scenario);
                require(!second.getBoolean("ok") && second.getString("error").contains("已保留 78 B"), second);
                boolean unchanged = Arrays.equals(prior, Files.readAllBytes(saved.toPath()));
                require(unchanged != replacement, "same-size replacement confused with the previous representation");
                require(!AtomicFile.failNextPartialStart && AtomicFile.failNextFinish == (scenario == Scenario.NO_PROGRESS),
                        "unexpected atomic write on unchanged bytes");
            } finally { AtomicFile.failNextFinish = false; AtomicFile.failNextPartialStart = false; }
        } else if (scenario == Scenario.TEMP_CHANGED) {
            // Report a disappeared staging file between a valid cache restore and the first request.
            File staging = new File(context.getCacheDir(), "missing-stage.tmp") {
                @Override public long length() { return 0; }
            };
            offer("bank", ORIGINAL, 13, Mode.HEALTHY);
            long count = MapUpdateService.downloadMap(mapUrl(), staging, new UpdateCore.TransferTimeout(180000),
                    millis -> {}, new MapPartialDownload(context.getCacheDir()));
            require(count == svg.length && trace.length() == 1 && trace.getJSONObject(0).getString("range").isEmpty()
                    && Arrays.equals(svg, Files.readAllBytes(staging.toPath())), "invalid offset did not restart the complete file");
        } else if (scenario == Scenario.OTHER_MAP) {
            service = new MapUpdateService(context);
            offer("border", "border-map", 45, Mode.HEALTHY);
            require(install().getBoolean("ok"), "unrelated map install");
            require(trace.getJSONObject(0).getString("range").isEmpty() && saved.isFile(), "unrelated cache reused or deleted");
        } else if (scenario == Scenario.CANCEL_RETRY) {
            service = new MapUpdateService(context);
            offer("bank", ORIGINAL, 13, Mode.CANCEL);
            JSONObject stopped = install();
            require(!stopped.getBoolean("ok") && stopped.getString("error").contains("取消"), stopped);
            require(trace.getJSONObject(0).getInt("status") == 206 && !saved.exists(), "cancelled range remained eligible");
        }

        service = new MapUpdateService(context);
        offer("bank", scenario == Scenario.REPLACED || scenario == Scenario.REPLACED_PREFIX ? "other-map" : ORIGINAL,
                scenario == Scenario.REVISION ? 14 : 13, Mode.HEALTHY);
        JSONObject result = install();
        require(result.getBoolean("ok"), result);
        JSONObject request = trace.getJSONObject(0);
        boolean rangeExpected = scenario == Scenario.SAME || scenario == Scenario.REPLACED || scenario == Scenario.OTHER_MAP
                || scenario == Scenario.CANCEL_RESTORE || scenario == Scenario.NO_PROGRESS
                || scenario == Scenario.SAVE_ROLLBACK || scenario == Scenario.START_ROLLBACK || scenario == Scenario.REPLACED_PREFIX;
        require((rangeExpected ? "bytes=78-" : "").equals(request.getString("range")), request);
        String expectedTag = scenario == Scenario.REPLACED_PREFIX ? "\"other-map\"" : "\"first-map\"";
        require((rangeExpected ? expectedTag : "").equals(request.getString("ifRange")), request);
        require(request.getInt("status") == (rangeExpected && scenario != Scenario.REPLACED ? 206 : 200), request);
        String uri = HOST + "/api/maps/cached/bank.svg?revision=" + revision;
        String map = new String(read(service.handle(Uri.parse(uri), false).data), StandardCharsets.UTF_8);
        require(map.contains(marker) && result.getJSONObject("map").getInt("sourceBytes") == svg.length, "wrong installed map");
        if (scenario == Scenario.REPLACED || scenario == Scenario.REPLACED_PREFIX) require(!map.contains(ORIGINAL), "old bytes in changed representation");
        JSONArray installed = endpoint("/api/maps/status").getJSONArray("installed");
        boolean found = false;
        for (int i = 0; i < installed.length(); i++) {
            JSONObject entry = installed.getJSONObject(i);
            if (mapId.equals(entry.getString("id")) && entry.getInt("revision") == revision) found = true;
        }
        require(found && !saved.exists(), "published map or optional cache cleanup missing");
        return new JSONObject().put("scenario", scenario.name()).put("firstResponse", failure)
                .put("interruptedRequests", firstRequests).put("manualRetryRequests", trace);
    }

    private static JSONObject sameRevisionScene(File scratch, File assets) throws Exception {
        Context ctx = new Context(new File(scratch, "scene-replacement"), assets);
        service = new MapUpdateService(ctx);
        offer("bank", "old-hatch", 13, Mode.HEALTHY);
        Connection.indexHtml = "<a href=\"bank.svg\">bank.svg</a>   2026-12-01 00:53   23M";
        String check = "/api/maps/check?scenes=1", install = "/api/maps/install?id=bank&revision=13";
        String stamp = endpoint(check).getJSONArray("maps").getJSONObject(0).getString("sceneStamp");
        JSONObject before = endpoint(install).getJSONObject("map");
        require(stamp.equals(before.getString("sceneStamp")), "missing installed source stamp");
        service = new MapUpdateService(ctx);
        offer("bank", "new-ceiling-hatch", 13, Mode.HEALTHY);
        svg = new String(svg, StandardCharsets.UTF_8).replace("<rect width=", "<g id=\"1-ch\"><rect x=\"42\" y=\"37\" width=")
                .replace("/></g></svg>", "/></g></g></svg>").getBytes(StandardCharsets.UTF_8);
        Connection.indexHtml = Connection.indexHtml.replace("00:53","00:54");
        String next = endpoint(check).getJSONArray("maps").getJSONObject(0).getString("sceneStamp");
        require(!stamp.equals(next) && !endpoint(install + "&stamp=" + stamp).getBoolean("ok"), "stale source offer");
        JSONObject after = endpoint(install + "&stamp=" + next).getJSONObject("map");
        require(after.getInt("revision")==13 && !before.getString("sha256").equals(after.getString("sha256")), "hotfix ignored");
        JSONObject versions = endpoint("/api/maps/versions?id=bank");
        require(before.getString("sha256").equals(versions.getJSONObject("previous").getString("sha256")), "lost old floor plan");
        Connection.indexHtml = Connection.indexHtml.replace("00:54","00:55");
        String touched = endpoint(check).getJSONArray("maps").getJSONObject(0).getString("sceneStamp");
        require(endpoint(install + "&stamp=" + touched).getJSONObject("map").getString("sha256").equals(after.getString("sha256")), "unchanged bytes changed map");
        require(endpoint("/api/maps/versions?id=bank").getJSONObject("previous").getString("sha256").equals(before.getString("sha256")), "touch discarded a version");
        service = new MapUpdateService(ctx);
        String cached = new String(read(service.handle(Uri.parse(HOST + "/api/maps/cached/bank.svg?revision=13"),false).data), StandardCharsets.UTF_8);
        require(cached.contains("1-ch") && cached.contains("42") && cached.contains("new-ceiling-hatch"), "same-revision hatch geometry lost after reopening");
        return new JSONObject().put("scenario","same-revision scene hotfix").put("original",stamp).put("changed",next)
                .put("retainedOriginalSha256",before.getString("sha256")).put("updatedSha256",after.getString("sha256"));
    }

    private static URL mapUrl() throws Exception {
        return new URL("https://www.r6calls.com/img/maps/" + mapId + ".svg?revision=" + revision);
    }

    public static void main(String[] args) throws Exception {
        URL.setURLStreamHandlerFactory(protocol -> "https".equals(protocol) ? new URLStreamHandler() {
            @Override protected URLConnection openConnection(URL url) { return new Connection(url); }
        } : null);
        File root = new File(args[0]), scratch = new File(args[1]), assets = new File(root, "mobile-app/web");
        JSONArray cases = new JSONArray();
        for (Scenario scenario : Scenario.values()) {
            if (args.length < 3 || args[2].isEmpty() || args[2].equals(scenario.name())) cases.put(exercise(scratch, assets, scenario));
        }
        if (args.length < 3 || args[2].isEmpty() || "SCENE".equals(args[2])) cases.put(sameRevisionScene(scratch, assets));
        require(cases.length() > 0, "unknown scenario");
        JSONObject result = new JSONObject().put("pass", true).put("cases", cases)
                .put("scope", "Player-facing map check, install and cache endpoints in a fresh service instance, using local HTTP and Android test doubles.");
        Files.write(new File(root, "work/mobile-manual-map-retry-regression.json").toPath(), result.toString(2).getBytes(StandardCharsets.UTF_8));
        System.out.println(result);
    }
}
