package local.r6calls.maps;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.AtomicFile;
import android.util.Base64;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Fixed-source update API. Called on WebView's interception worker threads. */
final class MapUpdateService {
    private final Context context;
    private final File directory;
    private final AtomicFile catalog;
    private static final int CATALOG_LIMIT = 2 * 1024 * 1024;
    private static final String[] DEFINITIONS = {"floorDefinitions", "detailLayerIds"};
    private static final java.util.regex.Pattern LAYER_ID = java.util.regex.Pattern.compile("[a-z][a-z0-9_-]{0,31}");
    private static final Object catalogLock = new Object();
    private static final ReentrantLock installLock = new ReentrantLock();
    // Activity replacement can leave a previous WebView request running against the same files.
    private static final Map<File, MapCheckOrder> checkOrders = new ConcurrentHashMap<>();
    private final MapCheckOrder checkOrder;
    private final Map<String, MapCandidate> candidates = new HashMap<>();
    private long candidateSequence;
    private JSONObject packagedCovers = new JSONObject();
    private final Map<String, Long> baseline = new HashMap<>();
    private final Map<String, JSONObject> bundled = new HashMap<>();
    private final Map<String, JSONObject> verifiedApk = new HashMap<>();
    private final UpdateTask.Manager tasks = new UpdateTask.Manager();

    private static final class MapCheckOrder {
        long nextSequence, appliedSequence;
    }

    private static final class MapCatalogRejected extends IOException {
        MapCatalogRejected(String message) { super(message); }
    }
    private static final class MapCatalogSuperseded extends IOException {
        MapCatalogSuperseded() { super("已有较新的地图检查结果，请使用最新结果"); }
    }
    MapUpdateService(Context context) {
        this.context = context.getApplicationContext();
        directory = new File(this.context.getFilesDir(), "map-updates").getAbsoluteFile();
        checkOrder = checkOrders.computeIfAbsent(directory, ignored -> new MapCheckOrder());
        catalog = new AtomicFile(new File(directory, "catalog.json"));
        try (InputStream input = context.getAssets().open("update-baseline.json")) {
            JSONObject assets = new JSONObject(readSmall(input, 2 * 1024 * 1024));
            if (assets.optJSONObject("thumbnailStamps") != null) packagedCovers = assets.getJSONObject("thumbnailStamps");
            JSONArray maps = assets.getJSONArray("maps");
            for (int index = 0; index < maps.length(); index++) {
                JSONObject raw = maps.getJSONObject(index), item = meta(raw);
                String id = item.getString("id");
                baseline.put(id, item.getLong("revision")); bundled.put(id, raw);
            }
        } catch (Exception error) { /* A missing baseline is checked before any write, while bundled viewing still works. */ }
    }
    WebResourceResponse handle(Uri uri, boolean mainFrame) {
        if (mainFrame) return error(403, "地图更新接口不能作为页面打开");
        try {
            String path = uri.getPath();
            if ("/api/maps/task".equals(path)) return json(200, tasks.status(uri.getQueryParameter("task")));
            if ("/api/maps/cancel".equals(path)) return json(200, tasks.cancel(uri.getQueryParameter("task")));
            if ("/api/maps/status".equals(path)) return json(200, status());
            if ("/api/maps/cover".equals(path)) {
                String hash = uri.getQueryParameter("hash");
                if (hash == null || !hash.matches("[0-9a-f]{64}")) return error(400,"封面编号无效");
                synchronized (catalogLock) {
                    File cover = MapLibraryUpdate.file(directory,hash);
                    if (!cover.isFile()) return error(404,"封面尚未下载");
                    return response("image/webp",200,"OK",new FileInputStream(cover));
                }
            }
            if ("/api/maps/versions".equals(path) || "/api/maps/select".equals(path) || "/api/maps/version-file".equals(path))
                return versionRequest(path, uri);
            if ("/api/maps/check".equals(path)) return json(200, tasks.run(uri.getQueryParameter("task"), "checking", () -> check("1".equals(uri.getQueryParameter("scenes")), "1".equals(uri.getQueryParameter("library")))));
            if ("/api/maps/install".equals(path)) {
                String id = uri.getQueryParameter("id"), revisionText = uri.getQueryParameter("revision");
                if (!UpdateCore.validId(id) || revisionText == null || !revisionText.matches("[0-9]{1,10}")) return error(400, "地图更新参数无效");
                return json(200, tasks.run(uri.getQueryParameter("task"), "downloading", () -> install(id, Long.parseLong(revisionText), uri.getQueryParameter("stamp"))));
            }
            if (path != null && path.startsWith("/api/maps/cached/") && path.endsWith(".svg")) {
                String id = path.substring("/api/maps/cached/".length(), path.length() - 4);
                if (!UpdateCore.validId(id)) return error(400, "地图编号无效");
                JSONObject stored;
                synchronized (catalogLock) { stored = readCatalog().getJSONObject("maps").optJSONObject(id); }
                File file = checkedFile(id, stored);
                if (file == null) return error(404, "本地更新地图不可用，将使用内置地图");
                synchronized (catalogLock) {
                    JSONObject current = readCatalog().getJSONObject("maps").optJSONObject(id);
                    if (current == null || !current.optString("file").equals(stored.optString("file"))) return error(409, "地图版本已变化，请重新载入");
                    String wanted = uri.getQueryParameter("revision");
                    if (wanted != null && !String.valueOf(stored.getLong("revision")).equals(wanted)) return error(409, "地图版本已变化，请重新载入");
                    return response("image/svg+xml", 200, "OK", new FileInputStream(file));
                }
            }
            return error(404, "未知的地图更新接口");
        } catch (MapPartialDownload.Saved saved) { return error(saved.getCause() instanceof java.net.SocketTimeoutException ? 504 : 503, saved.getMessage()); }
        catch (java.net.SocketTimeoutException error) { return error(504, "连接地图源超时，已有地图可继续离线使用"); }
        catch (MapCatalogRejected error) { return error(422, UpdateCore.safeMessage(error)); }
        catch (MapCatalogSuperseded error) { return error(409, UpdateCore.safeMessage(error)); }
        catch (Exception error) { return error(503, "地图更新未完成：" + UpdateCore.safeMessage(error)); }
        catch (OutOfMemoryError error) { return error(503, "手机可用内存不足，本次更新未应用，原地图已保留"); }
    }
    private static JSONObject meta(JSONObject input) throws JSONException, IOException {
        String id = input.optString("id", ""), name = input.optString("name", "");
        if (!UpdateCore.validId(id) || name.isEmpty() || name.length() > 160) throw new IOException("地图目录的名称或编号无效");
        Object rawRevision = input.opt("revision"), rawMin = input.opt("minFloorNumber"), rawMax = input.opt("maxFloorNumber"), rawScale = input.opt("scaleFactor");
        if (!(rawRevision instanceof Number) || !(rawMin instanceof Number) || !(rawMax instanceof Number) || !(rawScale instanceof Number)) throw new IOException("地图目录缺少有效的版本或楼层");
        double revision = ((Number)rawRevision).doubleValue(), minimum = ((Number)rawMin).doubleValue(), maximum = ((Number)rawMax).doubleValue(), scale = ((Number)rawScale).doubleValue();
        if (!finite(revision) || revision < 0 || revision > 1000000000 || revision != Math.floor(revision) || minimum != Math.floor(minimum) || maximum != Math.floor(maximum) || minimum < -10 || maximum > 30 || minimum > maximum || maximum - minimum > 30 || !finite(scale) || scale <= 0 || scale > 20) throw new IOException("地图目录的版本或楼层范围无效");
        JSONObject result = new JSONObject();
        result.put("id", id); result.put("name", name); result.put("revision", (long)revision); result.put("minFloorNumber", (int)minimum); result.put("maxFloorNumber", (int)maximum); result.put("scaleFactor", scale);
        return result;
    }
    private static boolean hasCatalogName(JSONObject row) {
        return row.opt("name") instanceof String && !row.optString("name").trim().isEmpty();
    }

    private static boolean sameCatalogMap(JSONObject first, JSONObject second) {
        if (!hasCatalogName(first) || !hasCatalogName(second)) return false;
        try {
            JSONObject a = meta(first), b = meta(second);
            return a.getString("name").equals(b.getString("name")) && a.getLong("revision") == b.getLong("revision")
                    && a.getInt("minFloorNumber") == b.getInt("minFloorNumber") && a.getInt("maxFloorNumber") == b.getInt("maxFloorNumber")
                    && a.getDouble("scaleFactor") == b.getDouble("scaleFactor");
        } catch (IOException | JSONException invalid) {
            return false;
        }
    }

    private static boolean finite(double value) { return !Double.isNaN(value) && !Double.isInfinite(value); }
    private static String readSmall(InputStream input, int maximum) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        UpdateCore.copyBounded(input, bytes, maximum, System.currentTimeMillis() + 30000);
        return new String(bytes.toByteArray(), StandardCharsets.UTF_8);
    }
    private static JSONObject emptyCatalog() throws JSONException {
        return new JSONObject().put("maps", new JSONObject());
    }
    private JSONObject strictCatalog() throws Exception {
        try (InputStream input = catalog.openRead()) {
            JSONObject content = new JSONObject(readSmall(input, CATALOG_LIMIT));
            content.getJSONObject("maps");
            return content;
        } catch (java.io.FileNotFoundException missing) {
            if (new File(directory, "catalog.json").exists() || new File(directory, "catalog.json.bak").exists()) throw missing;
            return emptyCatalog();
        }
    }
    private JSONObject readCatalog() throws JSONException {
        try { return strictCatalog(); }
        catch (Exception unreadable) { return emptyCatalog(); }
    }
    private void writeCatalog(JSONObject content) throws Exception {
        String serialized = content.toString();
        byte[] bytes = serialized.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > CATALOG_LIMIT) throw new IOException("地图目录过大，原目录已保留");
        FileOutputStream output = null;
        try {
            output = catalog.startWrite();
            output.write(bytes);
            catalog.finishWrite(output); output = null;
        } finally {
            if (output != null) catalog.failWrite(output);
        }
        // Android may report finishWrite failures only in its log. Verify the
        // pointer, including metadata-only updates to an unchanged SVG.
        try (InputStream input = catalog.openRead()) {
            if (!serialized.equals(readSmall(input, CATALOG_LIMIT))) throw new IOException("地图目录写入未完成，原地图已保留");
        }
    }
    private File checkedFile(String id, JSONObject entry) {
        return checkedFile(id, entry, true);
    }
    private File checkedFile(String id, JSONObject entry, boolean currentOnly) {
        if (entry == null) return null;
        try {
            if (!id.equals(meta(entry).getString("id"))) return null;
            if (currentOnly && entry.getLong("revision") < (baseline.containsKey(id) ? baseline.get(id) : 0)) return null;
            String filename = entry.getString("file"), digest = entry.getString("sha256");
            if (!filename.matches(java.util.regex.Pattern.quote(id) + "-r[0-9]+-[a-f0-9-]{36}\\.svg") || !digest.matches("[a-f0-9]{64}")) return null;
            File file = new File(directory, filename);
            if (!file.isFile() || !directory.getCanonicalFile().equals(file.getCanonicalFile().getParentFile())
                    || file.length() > UpdateCore.MAX_SVG_BYTES || file.length() != entry.getLong("bytes") || !digest.equals(UpdateCore.hash(file))) return null;
            return file;
        } catch (Exception error) { return null; }
    }
    private JSONObject status() throws JSONException {
        cleanupOrphans();
        JSONArray installed = new JSONArray(), versionMapIds = new JSONArray();
        JSONObject maps;
        synchronized (catalogLock) { maps = readCatalog().getJSONObject("maps"); }
        Iterator<String> ids = maps.keys();
        while (ids.hasNext()) {
            String id = ids.next(); JSONObject entry = maps.optJSONObject(id);
            if (!UpdateCore.validId(id) || entry == null) continue;
            versionMapIds.put(id);
            if (checkedFile(id, entry) != null) synchronized (catalogLock) {
                JSONObject current = readCatalog().getJSONObject("maps").optJSONObject(id);
                if (current != null && current.optString("file").equals(entry.optString("file"))) installed.put(publicMeta(current));
            }
        }
        JSONObject result = new JSONObject(); result.put("ok", true); result.put("installed", installed); result.put("taskSupport", true); result.put("mapVersionSupport", true); result.put("sceneIndexSupport", true); result.put("mapLibrarySupport", true);
        synchronized (catalogLock) { result.put("library", readCatalog().optJSONObject("library")); } result.put("versionMapIds", versionMapIds); return result;
    }
    private void cleanupOrphans() {
        // A recreated Activity may coexist with an earlier service download.
        // Never wait on the UI thread and never remove a live generation.
        if (!installLock.tryLock()) return;
        try {
            synchronized (catalogLock) {
                Set<String> referenced = new HashSet<>();
                JSONObject maps = strictCatalog().getJSONObject("maps");
                Iterator<String> ids = maps.keys();
                while (ids.hasNext()) {
                    JSONObject entry = maps.optJSONObject(ids.next());
                    if (entry == null) continue;
                    referenced.add(entry.optString("file", ""));
                    JSONObject prior = entry.optJSONObject("previous");
                    if (prior != null) referenced.add(prior.optString("file", ""));
                }
                File[] files = directory.listFiles();
                if (files == null) return;
                File canonicalDirectory = directory.getCanonicalFile();
                for (File file : files) {
                    String name = file.getName();
                    boolean temporary = name.matches("(?:download|normalized|converted)-[a-f0-9-]{36}\\.tmp");
                    boolean generation = name.matches("[a-z0-9][a-z0-9_-]{0,63}-r[0-9]+-[a-f0-9-]{36}\\.svg");
                    if ((temporary || generation && !referenced.contains(name)) && file.isFile()
                            && canonicalDirectory.equals(file.getCanonicalFile().getParentFile())) file.delete();
                }
            }
        } catch (Exception ignored) { /* Cleanup cannot prevent offline viewing. */ }
        finally { installLock.unlock(); }
    }
    // This one small directory listing covers all floors and all embedded objects of every SVG.
    private static final String SCENE_INDEX = "/img/maps/";
    private static UpdateHttp.Policy indexPolicy(String path) { return new UpdateHttp.Policy(
            u -> UpdateCore.allowedUrl(u) && path.equals(u.getFile()) && u.getRef() == null,
            "地图文件目录", "text/html", "R6-Offline-Maps-Android", true, 256 * 1024,
            "地图文件目录不完整", "目录跳转过多", 2500, 3500); }
    private static java.util.regex.Pattern indexRows(String extension) { return java.util.regex.Pattern.compile(
            "<a href=\"([a-z0-9][a-z0-9_-]{0,63})\\."+extension+"\">[^<\\r\\n]{1,96}</a>[ \\t]+"
            + "(\\d{4}-\\d{2}-\\d{2}) (\\d{2}):(\\d{2})[ \\t]+(\\d+(?:\\.\\d+)?[KMGT]?)\\b");
    }
    private static Map<String, String> sourceIndex(String path,String extension) throws Exception {
        Map<String, String> stamps = new HashMap<>();
        try (InputStream input = UpdateHttp.open(new URL("https://www.r6calls.com" + path), indexPolicy(path))) {
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            UpdateCore.copyBounded(input, body, 256 * 1024, System.currentTimeMillis() + 6000);
            java.util.regex.Matcher row = indexRows(extension).matcher(new String(body.toByteArray(), StandardCharsets.UTF_8));
            while (row.find()) {
                stamps.put(row.group(1), row.group(2) + "_" + row.group(3) + row.group(4) + "_" + row.group(5));
            }
        } catch (IOException unavailable) {
            UpdateTask.checkpoint();
        }
        return stamps;
    }

    private JSONObject check(boolean scenes, boolean withLibrary) throws Exception {
        UpdateTask.stage("checking", "地图目录");
        long sequence;
        synchronized (checkOrder) { sequence = ++checkOrder.nextSequence; }
        JSONObject document = UpdateMetadata.fetch(context.getCacheDir(), new URL("https://www.r6calls.com/data/dataMap.json"),
                HTTP, new UpdateCore.TransferTimeout(120000));
        JSONArray source = document.optJSONArray("maps");
        if (source == null || source.length() == 0 || source.length() > 128)
            throw rejectCatalog(sequence, "在线地图目录为空或数量异常");
        IncomingDefinitions floors = incomingDefinitions(document.optJSONArray("floors"), true);
        IncomingDefinitions layers = incomingDefinitions(document.optJSONArray("mapLayers"), false);
        Map<String, JSONObject> firstRows = new HashMap<>();
        Set<String> conflictingIds = new HashSet<>();
        for (int index = 0; index < source.length(); index++) {
            JSONObject row = source.optJSONObject(index);
            String id = row != null && row.opt("id") instanceof String ? row.optString("id") : "";
            if (!UpdateCore.validId(id)) continue;
            JSONObject first = firstRows.putIfAbsent(id, row);
            if (first != null && !sameCatalogMap(first, row)) conflictingIds.add(id);
        }
        Map<String, String> stamps = scenes ? sourceIndex(SCENE_INDEX,"svg") : java.util.Collections.emptyMap();
        JSONArray maps = new JSONArray(); Map<String, JSONObject> checked = new HashMap<>();
        int invalidRows = 0, duplicateRows = 0;
        for (int index = 0; index < source.length(); index++) {
            JSONObject row = source.optJSONObject(index);
            String id = row != null && row.opt("id") instanceof String ? row.optString("id") : "";
            if (conflictingIds.contains(id) || checked.containsKey(id)) {
                duplicateRows++;
                continue;
            }
            if (!UpdateCore.validId(id) || !hasCatalogName(row)) {
                invalidRows++;
                continue;
            }
            JSONObject item;
            try {
                item = meta(row);
            } catch (IOException | JSONException invalid) {
                invalidRows++;
                continue;
            }
            if (floors.values != null) item.put("floorDefinitions", floors.values);
            if (layers.values != null) item.put("detailLayerIds", layers.values);
            if (stamps.containsKey(id)) item.put("sceneStamp", stamps.get(id));
            checked.put(id, item); maps.put(item);
        }
        if (checked.isEmpty()) throw rejectCatalog(sequence, "在线地图目录没有有效地图，已有资料已保留");
        JSONObject priorLibrary;
        synchronized (catalogLock) { priorLibrary = readCatalog().optJSONObject("library"); }
        MapLibraryUpdate extra = withLibrary ? new MapLibraryUpdate(directory,priorLibrary) : null;
        if (extra != null) extra.prepare(checked.keySet(), packagedCovers, sourceIndex(MapLibraryUpdate.THUMBS,"webp"));
        JSONObject response = new JSONObject().put("ok",true).put("maps",maps);
        synchronized (catalogLock) {
            UpdateTask.publish(() -> {
                synchronized (checkOrder) {
                    if (sequence <= checkOrder.appliedSequence) throw new MapCatalogSuperseded();
                    refreshInstalledDefinitions(checked, floors.ignored > 0, layers.ignored > 0);
                    if (extra != null) {
                        try {
                            extra.saveImages();
                            if (priorLibrary == null || !extra.library.toString().equals(priorLibrary.toString())) {
                                JSONObject content = strictCatalog();
                                content.put("library",extra.library); writeCatalog(content);
                            }
                            response.put("library",extra.library);
                            extra.pruneImages();
                        } catch (IOException unavailable) { response.put("library",priorLibrary); extra.pending++; }
                        response.put("pendingLibraryAssets",extra.pending);
                    }
                    candidates.clear();
                    for (Map.Entry<String, JSONObject> row : checked.entrySet()) {
                        candidates.put(row.getKey(), new MapCandidate(row.getValue(), floors, layers));
                    }
                    checkOrder.appliedSequence = candidateSequence = sequence;
                }
                return null;
            });
        }
        JSONObject ignoredReasons = new JSONObject().put("invalidFields", invalidRows).put("duplicateIds", duplicateRows);
        return response.put("ignoredMapRows", invalidRows + duplicateRows)
                .put("ignoredMapReasons", ignoredReasons)
                .put("ignoredDefinitionRows", new JSONObject().put("floors", floors.ignored).put("layers", layers.ignored))
                .put("checkedAt", System.currentTimeMillis());
    }
    private MapCatalogRejected rejectCatalog(long sequence, String message) throws Exception {
        UpdateTask.publish(() -> {
            synchronized (checkOrder) {
                if (sequence > checkOrder.appliedSequence) {
                    candidates.clear();
                    checkOrder.appliedSequence = sequence;
                }
            }
            return null;
        });
        return new MapCatalogRejected(message);
    }
    private static final class MapCandidate {
        final JSONObject metadata;
        final JSONArray partialFloors, partialLayers;
        MapCandidate(JSONObject metadata, IncomingDefinitions floors, IncomingDefinitions layers) {
            this.metadata = metadata;
            partialFloors = floors.ignored > 0 ? floors.values : null;
            partialLayers = layers.ignored > 0 ? layers.values : null;
        }
    }
    private static final class IncomingDefinitions {
        final JSONArray values;
        final int ignored;
        IncomingDefinitions(JSONArray values, int ignored) {
            this.values = values;
            this.ignored = ignored;
        }
    }
    private static String sourceDefinitionKey(JSONObject row, boolean floors) {
        if (row == null) return "";
        if (!floors) {
            Object id = row.opt("id");
            return id instanceof String && LAYER_ID.matcher((String)id).matches() ? (String)id : "";
        }
        Object raw = row.opt("number");
        if (!(raw instanceof Number)) return "";
        double number = ((Number)raw).doubleValue();
        return finite(number) && number >= -10 && number <= 30 && number == Math.floor(number)
                ? Integer.toString((int)number) : "";
    }
    private static IncomingDefinitions incomingDefinitions(JSONArray source, boolean floors) throws JSONException {
        if (source == null || source.length() == 0) return new IncomingDefinitions(null, 0);
        if (source.length() > (floors ? 41 : 64)) return new IncomingDefinitions(null, source.length());
        Set<String> seen = new HashSet<>(), repeated = new HashSet<>();
        for (int i = 0; i < source.length(); i++) {
            String key = sourceDefinitionKey(source.optJSONObject(i), floors);
            if (!key.isEmpty() && !seen.add(key)) repeated.add(key);
        }
        JSONArray result = new JSONArray();
        for (int i = 0; i < source.length(); i++) {
            JSONObject row = source.optJSONObject(i);
            String key = sourceDefinitionKey(row, floors);
            if (key.isEmpty() || repeated.contains(key)) continue;
            JSONArray singleton = new JSONArray().put(row);
            JSONArray validated = floors ? floorDefinitions(singleton) : detailLayerIds(singleton, true);
            if (validated != null) result.put(validated.get(0));
        }
        return new IncomingDefinitions(result.length() == 0 ? null : result, source.length() - result.length());
    }
    private static JSONArray mergePartialDefinitions(JSONArray prior, JSONArray fresh, boolean floors) throws JSONException {
        if (prior == null) return fresh;
        Map<String, Object> merged = new LinkedHashMap<>();
        for (JSONArray rows : new JSONArray[]{prior, fresh}) {
            for (int i = 0; i < rows.length(); i++) {
                Object value = rows.get(i);
                String key = floors ? Integer.toString(((JSONObject)value).getInt("number")) : (String)value;
                merged.put(key, value);
            }
        }
        return merged.size() <= (floors ? 41 : 64) ? new JSONArray(merged.values()) : prior;
    }
    private static JSONArray floorDefinitions(JSONArray source) throws JSONException {
        if (source == null || source.length() == 0 || source.length() > 41) return null;
        JSONArray result = new JSONArray(); Set<Integer> seen = new HashSet<>();
        for (int i = 0; i < source.length(); i++) {
            JSONObject row = source.optJSONObject(i);
            if (row == null || !(row.opt("number") instanceof Number) || !(row.opt("name") instanceof String)) return null;
            double number = ((Number)row.opt("number")).doubleValue();
            if (!finite(number) || number < -10 || number > 30 || number != Math.floor(number) || !seen.add((int)number)) return null;
            String name = row.getString("name");
            if (name.length() > 64) return null;
            boolean visible = false;
            for (int n = 0; n < name.length(); n++) {
                char ch = name.charAt(n);
                if (Character.isISOControl(ch)) return null;
                if (!Character.isWhitespace(ch) && !Character.isSpaceChar(ch) && ch != '\ufeff') visible = true;
            }
            if (!visible) return null;
            result.put(new JSONObject().put("number", (int)number).put("name", name.trim()));
        }
        return result;
    }
    private static JSONArray detailLayerIds(JSONArray source, boolean sourceObjects) {
        if (source == null || source.length() == 0 || source.length() > 64) return null;
        JSONArray result = new JSONArray(); Set<String> seen = new HashSet<>();
        for (int i = 0; i < source.length(); i++) {
            Object value = source.opt(i);
            if (sourceObjects) value = value instanceof JSONObject ? ((JSONObject)value).opt("id") : null;
            if (!(value instanceof String)) return null;
            String id = (String)value;
            if (!LAYER_ID.matcher(id).matches() || !seen.add(id)) return null;
            result.put(id);
        }
        return result;
    }
    private static JSONArray storedDefinition(JSONObject entry, String key) throws JSONException {
        JSONArray value = entry.optJSONArray(key);
        return key.equals("floorDefinitions") ? floorDefinitions(value) : detailLayerIds(value, false);
    }
    private void refreshInstalledDefinitions(Map<String, JSONObject> checked, boolean partialFloors, boolean partialLayers) throws Exception {
        JSONObject content = readCatalog(), installed = content.getJSONObject("maps");
        boolean changed = false;
        for (Map.Entry<String, JSONObject> map : checked.entrySet()) {
            JSONObject saved = installed.optJSONObject(map.getKey()), offered = map.getValue();
            if (saved == null || !map.getKey().equals(saved.optString("id"))) continue;
            boolean sameRevision = saved.optLong("revision", -1) == offered.getLong("revision");
            for (String key : DEFINITIONS) {
                JSONArray next = offered.optJSONArray(key), old = saved.optJSONArray(key);
                boolean floors = key.equals("floorDefinitions");
                if (next != null && (floors ? partialFloors : partialLayers)) {
                    next = mergePartialDefinitions(storedDefinition(saved, key), next, floors);
                    offered.put(key, next);
                }
                if (!sameRevision) continue;
                if (next == null) {
                    JSONArray prior = storedDefinition(saved, key);
                    if (prior != null) offered.put(key, prior);
                } else if (old == null || !old.toString().equals(next.toString())) {
                    saved.put(key, next); changed = true;
                }
            }
        }
        if (changed) writeCatalog(content);
    }
    private static JSONObject shallowVersion(JSONObject entry) throws JSONException {
        JSONObject copy = new JSONObject(entry.toString());
        copy.remove("previous"); copy.remove("selectedVersion"); copy.remove("retainedVersion");
        return copy;
    }
    private static JSONObject publicMeta(JSONObject entry) throws JSONException {
        JSONObject copy = shallowVersion(entry); copy.remove("file");
        for (String key : DEFINITIONS) copy.put(key, storedDefinition(entry, key));
        return copy;
    }
    private static boolean matches(JSONObject entry, String revision, String digest) {
        return entry != null && String.valueOf(entry.optLong("revision", -1)).equals(revision) && entry.optString("sha256").equals(digest);
    }
    private static boolean sameVersion(JSONObject a, JSONObject b) {
        return a != null && b != null && matches(a, String.valueOf(b.optLong("revision", -1)), b.optString("sha256"));
    }
    private static final class Versions {
        final String id;
        final JSONObject latest, previous, selected;
        Versions(String id, JSONObject latest, JSONObject previous, boolean usePrevious) {
            this.id = id; this.latest = latest; this.previous = sameVersion(latest, previous) ? null : previous;
            selected = usePrevious && this.previous != null ? this.previous : latest;
        }
        JSONObject find(String revision, String digest) {
            return matches(latest, revision, digest) ? latest : matches(previous, revision, digest) ? previous : null;
        }
        JSONObject json() throws JSONException {
            return new JSONObject().put("ok", true).put("id", id).put("latest", publicMeta(latest))
                .put("previous", previous == null ? JSONObject.NULL : publicMeta(previous))
                .put("selected", publicMeta(selected)).put("selectedSlot", selected == latest ? "latest" : "previous");
        }
    }
    private JSONObject privateVersion(String id, JSONObject entry) throws JSONException {
        if (checkedFile(id, entry, false) == null) return null;
        return shallowVersion(entry).put("storage", "private")
            .put("origin", "bundled".equals(entry.optString("origin")) ? "bundled" : "downloaded");
    }
    private Versions versions(String id, JSONObject entry) throws Exception {
        JSONObject stored = privateVersion(id, entry);
        JSONObject history = entry == null ? null : privateVersion(id, entry.optJSONObject("previous"));
        JSONObject pinned = entry == null ? null : entry.optJSONObject("selectedVersion");
        JSONObject apk;
        synchronized (verifiedApk) {
            apk = verifiedApk.get(id);
            if (apk == null && bundled.containsKey(id)) {
                try {
                    apk = BundledMapSnapshot.describe(context, bundled.get(id));
                    verifiedApk.put(id, apk);
                } catch (Exception invalidApk) {
                    UpdateTask.checkpoint();
                    if (stored == null && history == null) throw invalidApk;
                }
            }
        }
        if (stored != null && (apk == null || stored.getLong("revision") >= apk.getLong("revision"))) {
            // A legacy one-generation catalog never tracked which downloads it discarded.
            // The signed APK itself is still an available alternative when its bytes differ.
            if (history == null && !entry.has("previous")) history = apk;
            return new Versions(id, stored, history, sameVersion(pinned, history));
        }
        // An APK upgrade may supersede the former current generation. An explicit historical
        // choice still takes precedence over that displaced generation.
        if (stored != null) {
            JSONObject previous = sameVersion(pinned, history) || sameVersion(entry.optJSONObject("retainedVersion"), history)
                ? history : stored;
            return new Versions(id, apk, previous, sameVersion(pinned, previous));
        }
        if (history != null && (apk == null || history.getLong("revision") >= apk.getLong("revision")))
            return new Versions(id, history, null, false);
        return new Versions(id, apk, history, sameVersion(pinned, history));
    }
    private static boolean validToken(String revision, String digest) {
        return revision != null && revision.matches("0|[1-9][0-9]{0,9}") && Long.parseLong(revision) <= 1000000000
            && digest != null && digest.matches("[a-f0-9]{64}");
    }
    private WebResourceResponse versionRequest(String path, Uri uri) throws Exception {
        String id = uri.getQueryParameter("id");
        if (!UpdateCore.validId(id)) return error(400, "地图编号无效");
        boolean select = path.equals("/api/maps/select"), list = path.equals("/api/maps/versions");
        String revision = uri.getQueryParameter("revision"), digest = uri.getQueryParameter("sha256");
        String fromRevision = uri.getQueryParameter("fromRevision"), fromDigest = uri.getQueryParameter("fromSha256");
        if ((!list && !validToken(revision, digest)) || (select && !validToken(fromRevision, fromDigest))) return error(400, "地图版本或摘要无效");
        if (select && !installLock.tryLock()) return error(409, "地图更新中，请重新选择");
        try {
            synchronized (catalogLock) {
                JSONObject content = select ? strictCatalog() : readCatalog(), entry = content.getJSONObject("maps").optJSONObject(id);
                Versions available = versions(id, entry);
                if (available.latest == null) return error(404, "没有可用的本地底图");
                if (list) return json(200, available.json());
                JSONObject target = available.find(revision, digest);
                if (target == null) return error(409, "此底图版本已不可用，请重新载入");
                if (!select) {
                    if (!"private".equals(target.getString("storage"))) return error(409, "请从 APK 内置资源读取此底图");
                    return response("image/svg+xml", 200, "OK", new FileInputStream(new File(directory, target.getString("file"))));
                }
                if (!matches(available.selected, fromRevision, fromDigest)) return error(409, "所选底图已变化，请重新载入");
                if (target != available.selected) {
                    boolean usePrevious = target == available.previous;
                    File snapshot = null;
                    boolean writeStarted = false;
                    try {
                        JSONObject previous = available.previous;
                        if (usePrevious && "apk".equals(target.optString("storage"))) {
                            previous = shallowVersion(target);
                            snapshot = snapshotFile(id, target);
                            BundledMapSnapshot.extract(context, target, snapshot);
                            previous.put("storage", "private").put("file", snapshot.getName());
                            entry.put("previous", previous);
                        }
                        if (usePrevious) entry.put("selectedVersion", new JSONObject().put("revision", target.getLong("revision")).put("sha256", digest));
                        else entry.remove("selectedVersion");
                        if ("apk".equals(available.latest.optString("storage")) && previous != null)
                            entry.put("retainedVersion", new JSONObject().put("revision", previous.getLong("revision")).put("sha256", previous.getString("sha256")));
                        writeStarted = true;
                        writeCatalog(content);
                        available = new Versions(id, available.latest, previous, usePrevious);
                    } finally {
                        if (snapshot != null) {
                            if (writeStarted) cleanupOrphans();
                            else snapshot.delete();
                        }
                    }
                }
                return json(200, available.json());
            }
        } finally { if (select) installLock.unlock(); }
    }
    private File snapshotFile(String id, JSONObject version) throws JSONException {
        return new File(directory, id + "-r" + version.getLong("revision") + "-" + UUID.randomUUID() + ".svg");
    }
    private JSONObject install(String id, long revision, String requestedStamp) throws Exception {
        if (!installLock.tryLock()) throw new IOException("已有地图正在下载，请稍后重试");
        try {
            MapCandidate candidate;
            synchronized (checkOrder) {
                candidate = candidateSequence == checkOrder.appliedSequence ? candidates.get(id) : null;
            }
            JSONObject selected = candidate == null ? null : new JSONObject(candidate.metadata.toString());
            if (selected == null || selected.getLong("revision") != revision) throw new IOException("请先检查更新，再安装目录中的地图版本");
            if (requestedStamp != null && (requestedStamp.isEmpty() || !requestedStamp.equals(selected.optString("sceneStamp")))) throw new IOException("地图文件已变化，请重新检查");
            if (baseline.isEmpty()) throw new IOException("内置地图版本目录缺失，请重新安装完整 APK");
            if (revision < (baseline.containsKey(id) ? baseline.get(id) : 0)) throw new IOException("拒绝将地图降级到旧版本");
            synchronized (catalogLock) {
                JSONObject existing = strictCatalog().getJSONObject("maps").optJSONObject(id);
                if (checkedFile(id, existing) != null) {
                    if (existing.getLong("revision") > revision) throw new IOException("已安装更高版本地图，拒绝降级");
                    if (existing.getLong("revision") == revision && (requestedStamp == null || requestedStamp.equals(existing.optString("sceneStamp")))) { JSONObject result = new JSONObject(); result.put("ok", true); result.put("map", publicMeta(existing)); return result; }
                }
            }
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("无法创建地图缓存目录");
            String generation = UUID.randomUUID().toString();
            File downloaded = new File(directory, "download-" + generation + ".tmp"), normalized = new File(directory, "normalized-" + generation + ".tmp"), converted = new File(directory, "converted-" + generation + ".tmp");
            File published = new File(directory, id + "-r" + revision + "-" + generation + ".svg");
            boolean[] pointerWriteStarted = {false};
            File extracted = null;
            try {
                long sourceBytes;
                UpdateTask.stage("downloading", selected.getString("name"));
                URL url = new URL("https://www.r6calls.com/img/maps/" + id + ".svg?revision=" + revision);
                sourceBytes = downloadMap(url, downloaded, new UpdateCore.TransferTimeout(180000), UpdateTask::pause, new MapPartialDownload(context.getCacheDir()));
                UpdateTask.stage("validating", selected.getString("name"));
                UpdateCore.SvgInfo info = UpdateCore.validateSvg(downloaded);
                UpdateTask.stage("converting", selected.getString("name"));
                UpdateCore.canonicalizeSvg(downloaded, normalized);
                UpdateTask.checkpoint();
                UpdateCore.optimizeImages(normalized, converted, MapUpdateService::compressImage);
                UpdateTask.stage("validating", selected.getString("name"));
                UpdateCore.validateSvg(converted);
                if (!converted.renameTo(published)) throw new IOException("地图临时文件无法发布，原地图已保留");
                JSONObject entry = new JSONObject(selected.toString());
                JSONArray floors = new JSONArray(); for (int floor : info.floors) floors.put(floor);
                JSONArray box = new JSONArray(); for (double coordinate : info.viewBox) box.put(coordinate);
                entry.put("floorIds", floors); entry.put("viewBox", box); entry.put("sha256", UpdateCore.hash(published)); entry.put("bytes", published.length()); entry.put("sourceBytes", sourceBytes); entry.put("updatedAt", System.currentTimeMillis()); entry.put("file", published.getName());
                // Selection and installs share installLock. Capture the active geometry before
                // publishing the new pointer, preserving a pinned historical geometry on repeated updates.
                JSONObject oldEntry;
                synchronized (catalogLock) { oldEntry = strictCatalog().getJSONObject("maps").optJSONObject(id); }
                Versions prior = versions(id, oldEntry);
                JSONObject keep = prior.selected;
                if (keep != null && !sameVersion(entry, keep)) {
                    keep = shallowVersion(keep);
                    if ("apk".equals(keep.optString("storage"))) {
                        extracted = snapshotFile(id, keep);
                        BundledMapSnapshot.extract(context, keep, extracted);
                        keep.put("file", extracted.getName()).put("storage", "private");
                    }
                    entry.put("previous", keep);
                    if (oldEntry != null && sameVersion(keep, oldEntry.optJSONObject("selectedVersion")))
                        entry.put("selectedVersion", oldEntry.getJSONObject("selectedVersion"));
                } else if (prior.previous != null && !sameVersion(entry, prior.previous)) {
                    entry.put("previous", prior.previous);
                }
                UpdateTask.publish(() -> { synchronized (catalogLock) {
                    JSONObject content = strictCatalog(), maps = content.getJSONObject("maps"), old = maps.optJSONObject(id);
                    if (requestedStamp != null) synchronized (checkOrder) {
                        if (candidateSequence != checkOrder.appliedSequence || candidates.get(id) != candidate)
                            throw new MapCatalogSuperseded();
                    }
                    if (requestedStamp != null && sameVersion(old, entry) && checkedFile(id, old) != null) {
                        // Only the source file stamp changed. Preserve both the selected and historical map.
                        published.delete();
                        old.put("sceneStamp", entry.opt("sceneStamp"));
                        writeCatalog(content);
                        return null;
                    }
                    if (old != null && id.equals(old.optString("id"))) {
                        for (String key : DEFINITIONS) {
                            boolean floorTable = key.equals("floorDefinitions");
                            JSONArray partial = floorTable ? candidate.partialFloors : candidate.partialLayers;
                            if (partial != null) {
                                entry.put(key, mergePartialDefinitions(storedDefinition(old, key), partial, floorTable));
                            } else if (!entry.has(key)) {
                                entry.put(key, storedDefinition(old, key));
                            }
                        }
                    }
                    maps.put(id, entry);
                    pointerWriteStarted[0] = true;
                    writeCatalog(content);
                } return null; });
                JSONObject result = new JSONObject(); result.put("ok", true);
                synchronized (catalogLock) { result.put("map", publicMeta(strictCatalog().getJSONObject("maps").getJSONObject(id))); }
                return result;
            } finally {
                downloaded.delete(); normalized.delete(); converted.delete();
                if (pointerWriteStarted[0]) cleanupOrphans();
                else { published.delete(); if (extracted != null) extracted.delete(); }
            }
        } finally { installLock.unlock(); }
    }
    @SuppressWarnings("deprecation") private static String compressImage(String data) {
        Bitmap bitmap = null;
        try {
            int comma = data.indexOf(','); byte[] original = Base64.decode(data.substring(comma + 1), Base64.DEFAULT);
            BitmapFactory.Options bounds = new BitmapFactory.Options(); bounds.inJustDecodeBounds = true; BitmapFactory.decodeByteArray(original, 0, original.length, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0 || (long)bounds.outWidth * bounds.outHeight > 8L * 1024 * 1024) return null;
            bitmap = BitmapFactory.decodeByteArray(original, 0, original.length);
            if (bitmap == null) return null;
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            if (!bitmap.compress(Bitmap.CompressFormat.WEBP, 90, output) || output.size() >= original.length) return null;
            return "data:image/webp;base64," + Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
        } catch (RuntimeException | OutOfMemoryError error) { return null; }
        finally { if (bitmap != null) bitmap.recycle(); }
    }
    private static final UpdateHttp.Policy HTTP = new UpdateHttp.Policy(UpdateCore::allowedUrl, "地图",
            "application/json,image/svg+xml;q=0.9,*/*;q=0.1", "R6-Offline-Maps-Android/1.2.0",
            true, UpdateCore.MAX_SVG_BYTES, "下载文件不完整，原地图已保留", "地图源重定向次数过多");
    static final int MAX_MAP_RESUMES = 8, MAX_STALLED_RESUMES = 3;
    interface Pause { void waitMillis(long millis) throws IOException; }
    static long downloadMap(URL initial, File file) throws IOException {
        return downloadMap(initial, file, new UpdateCore.TransferTimeout(180000), UpdateTask::pause);
    }
    static long downloadMap(URL initial, File file, UpdateCore.TransferTimeout timeout, Pause pause) throws IOException {
        return downloadMap(initial, file, timeout, pause, null);
    }
    static long downloadMap(URL initial, File file, UpdateCore.TransferTimeout timeout, Pause pause, MapPartialDownload cache) throws IOException {
        UpdateHttp.MapResume resume = cache == null ? null : cache.restore(initial, file);
        URL current = null;
        if (resume != null) {
            long size = file.length();
            if (size == resume.retryOffset()) current = resume.retryAt(size);
            if (current == null && file.exists() && !file.delete()) throw new IOException("无法重置地图下载临时文件");
        }
        if (current == null) {
            current = initial;
            resume = new UpdateHttp.MapResume();
        }
        boolean retained = false;
        try {
            IOException failure;
            try { return receiveWithRetries(current, file, timeout, pause, resume); }
            catch (UpdateHttp.MapTransferFailure ended) { failure = ended.original(); }
            catch (UpdateCore.TransferTimeout.Expired expired) { failure = expired; }
            UpdateTask.checkpoint();
            long savedBytes = cache == null ? 0 : cache.save(initial, file, resume);
            UpdateTask.checkpoint();
            if (savedBytes > 0) {
                retained = true;
                throw new MapPartialDownload.Saved(failure, savedBytes);
            }
            throw failure;
        } finally {
            if (cache != null && !retained) cache.discardMatched();
        }
    }
    private static long receiveWithRetries(URL current, File file, UpdateCore.TransferTimeout timeout, Pause pause,
                                          UpdateHttp.MapResume resume) throws IOException {
        int stalled = 0;
        for (int attempt = 0;; attempt++) {
            long before = resume.retryOffset();
            int replacements = resume.replacements();
            try {
                return receiveMap(current, file, timeout, resume);
            } catch (UpdateHttp.MapTransferFailure failure) {
                UpdateTask.checkpoint();
                long after = file.length();
                current = resume.retryAt(after);
                boolean progressed = replacements == resume.replacements() && after > before;
                stalled = progressed ? 0 : stalled + 1;
                if (current == null || attempt >= MAX_MAP_RESUMES || stalled >= MAX_STALLED_RESUMES) throw failure;
                timeout.check(0);
                pause.waitMillis(progressed ? 500L : 1000L << (stalled - 1));
                UpdateTask.checkpoint();
                timeout.check(0);
            }
        }
    }
    private static long receiveMap(URL url, File file, UpdateCore.TransferTimeout timeout, UpdateHttp.MapResume resume) throws IOException {
        try (InputStream input = UpdateHttp.openMap(url, HTTP, resume);
             FileOutputStream output = new FileOutputStream(file, resume.append())) {
            long prefix = resume.append() ? file.length() : 0;
            UpdateTask.mapBodyOpened(prefix);
            long received = UpdateCore.copyBounded(input, output, UpdateCore.MAX_SVG_BYTES - prefix, timeout);
            output.getFD().sync();
            return prefix + received;
        }
    }
    private static WebResourceResponse response(String mime, int code, String reason, InputStream stream) {
        Map<String, String> headers = new HashMap<>(); headers.put("Cache-Control", "no-store"); headers.put("X-Content-Type-Options", "nosniff");
        return new WebResourceResponse(mime, "UTF-8", code, reason, headers, stream);
    }
    private static WebResourceResponse json(int code, JSONObject body) { return response("application/json", code, code == 200 ? "OK" : "Update Error", new ByteArrayInputStream(body.toString().getBytes(StandardCharsets.UTF_8))); }
    private static WebResourceResponse error(int code, String text) {
        JSONObject body = new JSONObject(); try { body.put("ok", false); body.put("error", text); } catch (JSONException impossible) { throw new IllegalStateException(impossible); }
        return json(code, body);
    }
}
