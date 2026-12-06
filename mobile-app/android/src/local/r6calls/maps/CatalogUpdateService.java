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
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/** Fixed-source, data-only catalog updates; no remote code or HTML enters the WebView. */
final class CatalogUpdateService {
    private final Context context;
    private final File directory;
    private final AtomicFile pointer;
    private static final Object LOCK = new Object();
    private static final ReentrantLock INSTALL = new ReentrantLock();
    // Data-only fallback for a legacy bundled SVG whose stable ID was retired
    // by a later APK. Keep the record visible without trusting old SVG markup.
    private static final String LEGACY_ICON = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAADIElEQVR4nNWX308TQRDHK7yof5Ki/gO+GCnsIRF8YBc0goTutgjm8AfyU0g0loQYBDG2EEHElEAgoEhFJEETNfGBaCiFFgjRCCiUpGP2kOs1vbvulSbGSSbZh539fvZmZzq12f4Xs9vtmXnYeRIRegdhOo0wW0GERRTna0ynJcKac4vpCb43fcLl5Uck7HRJhK5KhIGI/4VjPPZA4oiwHAmzoKhwgmMWQIRlp6J9SCK0RiIsmrJ4zKOIsHpZljOElGVZzpAw7TE68FyJC1raHsFL/yx8XQjCyto6LC6FYfb9J+jqeQ644roRiFcIAhFaZyRedfsuBEMrYGaRyC70Do5AfolL523QW0nEWY6ReHXdPdiJREDU3s191IOISsWOsyavnQX0xPOKnbAcXlMP39r6Bf2+MZAb3VBWVQ+um63Q3v0U5r8txkF4B4b1HmbwNJaP6t2+0uj2ta3t6qEbm1twpboBjEAHhyfUvb+3d6CwtDoxFYSx+Nvb7Zlmdd7VM6geOjLhN331HCIQDKn7m92dOvtoOK5ZSUX0lNmh7g6veiBfJys939ikur+794VBj3BmxQAwa0l2q/sdHsX5OhnA+OsZFeDB4z4DANoUAyDsbRoajuI1TW6I7O6qALx09fdSvwZAvM+beVtnb1ypfv4yb/LFaFgLsHMQ4fyLlTD6ajquBNe//1BK1DAOs+20APAbvpn9ECceWApBqZm4DsBqqgD8lWttamYOCi9XCcRqUoD2hgnL4hfKrsHPjU1V3Dc6KRyLMJvSVkFzKgDaDrkUWlV+KYXjMW1QAfgYlQrAQ8+ACjA8PmUpNreIHYtrxXyMsgpgtUNq858wGyDCmFUAqx0yln9akfBrWFAgH5YIXUglFVYcEbpoOKwiwrKtzIHnL10Fz7MheNI/pKwFYqKIOM7oiu8bIqxWFIAL7xtfC9z+hk1oKCXMaxmgz5cs7x7hydgmOJbzz84huLhJCqyN5VrjA6TRnChYbgtJc57MlOrAlPLatSAcziXMwWNt6TJZ+cPizOKTDB8m9oD4r6jifO1HhDXmEcfxlD73v7I/9YYAxwAJtUgAAAAASUVORK5CYII=";
    private JSONObject bundled, baseline, candidate, candidateChanges;
    private String candidateRevision;
    private String candidateBaseRevision;
    private static final Map<File, CatalogCheckOrder> checkOrders = new ConcurrentHashMap<>();
    private final CatalogCheckOrder checkOrder;
    private long candidateAt, candidateSequence;
    private boolean candidateNeedsImageRepair;
    private String initializationError;
    private Map<String, String> candidateImages = new HashMap<>();
    private Set<String> candidateRetainedEquipment = Collections.emptySet();
    private final FutureTask<Void> initialization;
    private final UpdateTask.Manager tasks = new UpdateTask.Manager();

    private static final class CatalogCheckOrder {
        long nextSequence, appliedSequence, languageSequence;

        void requireCurrent(long sequence) throws CatalogCheckSuperseded {
            if (sequence < appliedSequence || sequence < languageSequence) throw new CatalogCheckSuperseded();
        }
    }

    private static final class CatalogRejected extends IOException {
        CatalogRejected(Exception cause) { super(UpdateCore.safeMessage(cause), cause); }
    }
    CatalogUpdateService(Context context) {
        this.context = context.getApplicationContext();
        directory = new File(this.context.getFilesDir(), "catalog-updates").getAbsoluteFile();
        checkOrder = checkOrders.computeIfAbsent(directory, ignored -> new CatalogCheckOrder());
        pointer = new AtomicFile(new File(directory, "active.json"));
        initialization = new FutureTask<>(() -> { initializeBundled(); return null; });
        Thread worker = new Thread(initialization, "r6-catalog-initialize"); worker.setDaemon(true); worker.start();
    }
    private void initializeBundled() {
        try {
            String script;
            try (InputStream input = context.getAssets().open("annotation-catalog.js")) { script = new String(bytes(input, CatalogCore.MAX_DOCUMENT, System.currentTimeMillis() + 30000), StandardCharsets.UTF_8); }
            String prefix = "window.MobileAnnotationCatalog="; int at = script.indexOf(prefix);
            if (at < 0 || !script.trim().endsWith(";")) throw new IOException("内置图标目录格式无效");
            bundled = new JSONObject(script.substring(at + prefix.length(), script.lastIndexOf(';')).trim());
            try (InputStream input = context.getAssets().open("catalog-baseline.json")) { baseline = new JSONObject(new String(bytes(input, 2 * 1024 * 1024, System.currentTimeMillis() + 30000), StandardCharsets.UTF_8)); }
            if (!baseline.getString("revision").equals(CatalogCore.revision(baseline.getJSONObject("descriptors")))) throw new IOException("内置资源基线校验失败");
            validateCatalog(bundled); CatalogCore.summary(baseline.getJSONObject("descriptors"), baseline.getJSONObject("descriptors"));
        } catch (Exception error) { initializationError = UpdateCore.safeMessage(error); }
    }
    private static final class CatalogCheckSuperseded extends IOException {
        CatalogCheckSuperseded() { super("已有较新的资料检查结果，请使用最新结果"); }
    }
    WebResourceResponse handle(Uri uri, boolean mainFrame) {
        if (mainFrame) return error(403, "资源更新接口不能作为页面打开");
        try {
            String path = uri.getPath();
            if ("/api/catalog/task".equals(path)) return response(200, tasks.status(uri.getQueryParameter("task")));
            if ("/api/catalog/cancel".equals(path)) return response(200, tasks.cancel(uri.getQueryParameter("task")));
            initialization.get(45, TimeUnit.SECONDS);
            if (initializationError != null) throw new IOException("内置资源更新目录不可用：" + initializationError);
            if ("/api/catalog/status".equals(path)) return response(200, status());
            if ("/api/catalog/check".equals(path)) return response(200, tasks.run(uri.getQueryParameter("task"), "checking",
                () -> check("1".equals(uri.getQueryParameter("deep")), "1".equals(uri.getQueryParameter("callouts")))));
            if ("/api/catalog/install".equals(path)) {
                String revision = uri.getQueryParameter("revision"); if (revision == null || !revision.matches("[a-f0-9]{64}")) return error(400, "资源版本参数无效");
                return response(200, tasks.run(uri.getQueryParameter("task"), "downloading", () -> install(revision)));
            }
            return error(404, "未知的资源更新接口");
        } catch (java.net.SocketTimeoutException error) { return error(504, "资源源连接超时，已有图标可继续离线使用"); }
        catch (CatalogRejected error) { return error(422, "资源更新未完成：" + UpdateCore.safeMessage(error)); }
        catch (CatalogCheckSuperseded error) { return error(409, UpdateCore.safeMessage(error)); }
        catch (Exception error) { return error(503, "资源更新未完成：" + UpdateCore.safeMessage(error)); }
        catch (OutOfMemoryError error) { return error(503, "手机内存不足，本次资源更新未应用，原目录已保留"); }
    }
    private static byte[] bytes(InputStream input, int maximum, long deadline) throws IOException {
        return bytes(input, maximum, UpdateCore.fixedDeadline(deadline));
    }
    private static byte[] bytes(InputStream input, int maximum, UpdateCore.ReadTimeout timeout) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream(); UpdateCore.copyBounded(input, output, maximum, timeout); return output.toByteArray();
    }
    private JSONObject readPointer() {
        try (InputStream input = pointer.openRead()) { return new JSONObject(new String(bytes(input, 65536, System.currentTimeMillis() + 30000), StandardCharsets.UTF_8)); }
        catch (Exception absent) { return new JSONObject(); }
    }
    private JSONObject generation(JSONObject entry) {
        if (entry == null) return null;
        try {
            String file = entry.getString("file"), digest = entry.getString("sha256"), revision = entry.getString("revision");
            if (!file.matches("catalog-[a-f0-9-]{36}\\.json") || !digest.matches("[a-f0-9]{64}") || !revision.matches("[a-f0-9]{64}")) return null;
            File data = new File(directory, file);
            if (!data.isFile() || data.length() > CatalogCore.MAX_DOCUMENT || data.length() != entry.getLong("bytes") || !digest.equals(UpdateCore.hash(data))) return null;
            JSONObject document;
            try (InputStream input = new FileInputStream(data)) { document = new JSONObject(new String(bytes(input, CatalogCore.MAX_DOCUMENT, System.currentTimeMillis() + 30000), StandardCharsets.UTF_8)); }
            if (!revision.equals(CatalogCore.revision(document.getJSONObject("descriptors")))) return null;
            // A generation's digest authenticates the private stored bytes.
            // Rebase only its rendering catalog on this APK; its remote source
            // descriptors/revision remain the last checked checkpoint.
            document.put("catalog", rebaseCatalog(document.getJSONObject("catalog"), document.getJSONObject("descriptors")));
            validateCatalog(document.getJSONObject("catalog"));
            return document.put("entry", CatalogCore.copy(entry));
        } catch (Exception invalid) { return null; }
    }
    // Stored generations (including v19) contain a full rendering catalog and
    // a separate snapshot of exactly what the source listed at install time.
    private static void markRetired(JSONObject catalog, JSONObject descriptors) throws Exception {
        for (String group : new String[]{"operators", "items"}) {
            Map<String, JSONObject> active = CatalogCore.index(descriptors.getJSONArray(group));
            JSONArray entries = catalog.getJSONArray(group);
            for (int n = 0; n < entries.length(); n++) {
                JSONObject entry = entries.getJSONObject(n);
                if (active.containsKey(entry.getString("id"))) entry.remove("retired");
                else entry.put("retired", true);
            }
        }
    }
    private static boolean legacyCameraLabel(JSONObject entry) {
        return entry != null && "equipment-defense-camera".equals(entry.optString("id"))
            && "Default Camera".equals(entry.optString("name")) && "固定摄像头".equals(entry.optString("nameZh"));
    }
    private JSONObject rebaseCatalog(JSONObject stored, JSONObject descriptors) throws Exception {
        JSONObject adjusted = stored;
        // Apply the checkpoint to its own generation before merging any new
        // bundled IDs that were unknown when that generation was written.
        markRetired(adjusted, descriptors);
        for (String group : new String[]{"operators", "items"}) {
            Map<String, JSONObject> current = CatalogCore.index(bundled.getJSONArray(group));
            JSONArray list = adjusted.getJSONArray(group);
            for (int n = 0; n < list.length(); n++) {
                JSONObject item = list.getJSONObject(n); String icon = item.optString("icon");
                String id = item.getString("id");
                if (legacyCameraLabel(item) && legacyCameraLabel(CatalogCore.index(descriptors.getJSONArray("items")).get(id))) {
                    // Old clients synthesized both names. Correct only that pair for offline display.
                    JSONObject camera = current.get(id);
                    if (camera != null && "Watch Camera".equals(camera.optString("name")))
                        item.put("name", camera.getString("name")).put("nameZh", camera.getString("nameZh"));
                }
                if (icon.startsWith("data:image/svg+xml;base64,")) {
                    JSONObject replacement = current.get(id);
                    if (replacement != null) {
                        CatalogCore.compatible(replacement, item);
                        item.put("icon", replacement.getString("icon"));
                    } else item.put("icon", LEGACY_ICON);
                }
            }
        }
        // Current bundled additions and downloaded PNG additions coexist. The
        // merge also rejects same-ID changes to an incompatible placement type.
        return CatalogCore.merge(bundled, adjusted);
    }
    private JSONObject installed() {
        JSONObject manifest = readPointer(), selected = generation(manifest.optJSONObject("active"));
        return selected != null ? selected : generation(manifest.optJSONObject("previous"));
    }
    // Only verified generation entries reach this reader. An absent or damaged optional
    // receipt must never make the installed icons unreadable.
    private JSONObject lastInstalledChange(JSONObject entry) {
        if (entry == null || !entry.has("changeSha256")) return null;
        String digest = entry.optString("changeSha256");
        if (!digest.matches("[a-f0-9]{64}")) return null;
        File file = new File(directory, entry.optString("file") + ".history");
        if (!file.isFile() || file.length() > CatalogCore.MAX_DOCUMENT) return null;
        try (InputStream input = new FileInputStream(file)) {
            byte[] data = bytes(input, CatalogCore.MAX_DOCUMENT, System.currentTimeMillis() + 30000);
            if (!digest.equals(CatalogCore.hash(data))) return null;
            JSONObject receipt = new JSONObject(new String(data, StandardCharsets.UTF_8));
            if (receipt.optLong("installedAt") <= 0 || !receipt.optString("revision").matches("[a-f0-9]{64}")
                    || !CatalogChanges.hasEntries(receipt.optJSONObject("changes"))) return null;
            return receipt;
        } catch (Exception damaged) { return null; }
    }
    private JSONObject status() throws Exception {
        synchronized (LOCK) {
            JSONObject current = installed();
            JSONObject entry = current == null ? null : current.getJSONObject("entry");
            JSONObject receipt = lastInstalledChange(entry);
            return new JSONObject().put("ok", true).put("taskSupport", true).put("deepCheckSupport", true).put("calloutSupport", true).put("catalog", current == null ? JSONObject.NULL : current.getJSONObject("catalog")).put("revision", entry == null ? JSONObject.NULL : entry.getString("revision"))
                    .put("lastInstalledChange", receipt == null ? JSONObject.NULL : receipt);
        }
    }
    private static JSONObject callouts(JSONObject language) throws Exception {
        JSONObject tables = new JSONObject();
        int count = 0, accepted = 0, skipped = 0, skippedMaps = 0;
        JSONArray missingGroups = new JSONArray();
        boolean hasOversizedMap = false;
        java.util.TreeMap<String, JSONArray> missing = new java.util.TreeMap<>();
        java.util.TreeMap<String, JSONArray> missingMaps = new java.util.TreeMap<>();
        for (String group : new String[]{"calls", "spawns"}) {
            JSONObject cleanMaps = new JSONObject();
            JSONObject maps = language.optJSONObject(group);
            if (maps == null) {
                JSONArray invalid = language.optJSONArray(group);
                if (invalid != null && invalid.length() > 256) throw new IOException("地图报点词表过大");
                missingGroups.put(group);
                tables.put(group, cleanMaps);
                continue;
            }
            if (maps.length() > 256) throw new IOException("地图报点词表过大");
            for (java.util.Iterator<String> ids = maps.keys(); ids.hasNext();) {
                String id = ids.next();
                Object raw = maps.get(id);
                JSONObject entries = raw instanceof JSONObject ? (JSONObject)raw : null;
                int size = entries == null ? 0 : entries.length();
                if (raw instanceof JSONArray) size = ((JSONArray)raw).length();
                count += size;
                if (count > 20000) throw new IOException("地图报点词表过大");
                boolean validMap = UpdateCore.validId(id), oversized = size > 2048;
                if (validMap && entries != null && !oversized) {
                    JSONObject clean = new JSONObject();
                    java.util.ArrayList<JSONArray> missingLabels = new java.util.ArrayList<>();
                    int mapSkipped = 0;
                    for (java.util.Iterator<String> names = entries.keys(); names.hasNext();) {
                        String name = names.next();
                        Object value = entries.get(name);
                        boolean validName = validLabel(name);
                        if (validName && value instanceof String && validLabel((String)value)) {
                            clean.put(name, value);
                        } else {
                            mapSkipped++;
                            if (validName) missingLabels.add(new JSONArray().put(group).put(id).put(name));
                        }
                    }
                    // A nonempty source dictionary that yields no text is damaged. An explicit empty dictionary is valid.
                    if (size == 0 || clean.length() > 0) {
                        cleanMaps.put(id, clean);
                        accepted += clean.length();
                        skipped += mapSkipped;
                        for (JSONArray row : missingLabels) missing.put(CatalogCore.canonical(row), row);
                        continue;
                    }
                }
                skippedMaps++;
                hasOversizedMap |= oversized;
                if (validMap) {
                    JSONArray row = new JSONArray().put(group).put(id);
                    missingMaps.put(CatalogCore.canonical(row), row);
                }
            }
            tables.put(group, cleanMaps);
        }
        if (accepted == 0) throw new IOException(hasOversizedMap ? "地图报点词表过大" : "地图报点词表缺少有效译名");
        if (!missing.isEmpty()) tables.put("missingTranslations", new JSONArray(missing.values()));
        if (!missingMaps.isEmpty()) tables.put("missingMaps", new JSONArray(missingMaps.values()));
        if (missingGroups.length() > 0) tables.put("missingGroups", missingGroups);
        tables.put("revision", CatalogCore.revision(tables));
        if (skipped > 0) tables.put("ignoredLabels", skipped);
        if (skippedMaps > 0) tables.put("ignoredMaps", skippedMaps);
        return tables;
    }
    private static JSONObject withMapNames(JSONObject result, JSONObject language) throws Exception {
        JSONObject names = language.optJSONObject("maps");
        if (names == null || names.length() > 256) return result;
        JSONObject clean = new JSONObject();
        for (java.util.Iterator<String> keys = names.keys(); keys.hasNext();) {
            String name = keys.next();
            Object translated = names.opt(name);
            if (validLabel(name) && translated instanceof String && validLabel((String)translated)) clean.put(name, translated);
        }
        return result.put("mapNames", clean);
    }
    private static boolean validLabel(String text) {
        if (text.length() > 160) return false;
        boolean hasText = false;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (Character.isISOControl(ch)) return false;
            if (!Character.isWhitespace(ch) && !Character.isSpaceChar(ch) && ch != '\ufeff') hasText = true;
        }
        return hasText;
    }
    private JSONObject check(boolean deep, boolean withCallouts) throws Exception {
        UpdateTask.stage("checking", "干员与道具目录");
        long sequence;
        synchronized (checkOrder) { sequence = ++checkOrder.nextSequence; }
        UpdateCore.TransferTimeout timeout = new UpdateCore.TransferTimeout(deep ? 210000 : 120000);
        if (deep || !withCallouts) {
            JSONObject source = remoteJson("/data/dataStrat.json", timeout);
            JSONObject zh = remoteJson("/language/zh.json", timeout);
            return finishCheck(checkIcons(deep, timeout, source, zh, sequence), zh, sequence);
        }
        UpdateMetadata.Document language = UpdateMetadata.fetchDocument(context.getCacheDir(), new URL("https://www.r6calls.com/language/zh.json"), HTTP, timeout);
        JSONObject zh = language.json;
        JSONObject pack = null, result;
        String calloutError = null;
        try {
            pack = callouts(zh);
            if (!language.lastModified.isEmpty()) pack.put("lastModified", language.lastModified);
        }
        catch (Exception error) { calloutError = UpdateCore.safeMessage(error); }
        try { result = checkIcons(false, timeout, remoteJson("/data/dataStrat.json", timeout), zh, sequence); }
        catch (CatalogCheckSuperseded error) { throw error; }
        catch (Exception error) {
            UpdateTask.checkpoint();
            result = new JSONObject().put("ok", true).put("iconError", UpdateCore.safeMessage(error));
            if (error instanceof CatalogRejected) result.put("iconRejected", true);
        }
        if (pack == null) result.put("calloutError", calloutError);
        else result.put("callouts", pack);
        return finishCheck(result, zh, sequence);
    }
    private JSONObject finishCheck(JSONObject result, JSONObject language, long sequence) throws Exception {
        withMapNames(result, language);
        synchronized (checkOrder) {
            return UpdateTask.publish(() -> {
                checkOrder.requireCurrent(sequence);
                if (result.has("callouts") || result.has("mapNames")) checkOrder.languageSequence = sequence;
                return result;
            });
        }
    }
    private JSONObject checkIcons(boolean deep, UpdateCore.TransferTimeout timeout, JSONObject source, JSONObject zh, long sequence) throws Exception {
        JSONObject before, previousLabels, rendered; String existingRevision;
        synchronized (LOCK) {
            JSONObject current = installed(); before = current == null ? baseline.getJSONObject("descriptors") : current.getJSONObject("descriptors");
            rendered = current == null ? bundled : current.getJSONObject("catalog");
            previousLabels = current == null ? before : rendered;
            existingRevision = current == null ? baseline.getString("revision") : current.getJSONObject("entry").getString("revision");
        }
        CatalogCore.ImportWarnings warnings = new CatalogCore.ImportWarnings();
        JSONObject next;
        try { next = CatalogCore.normalize(source, zh, previousLabels, before, warnings); }
        catch (IOException | org.json.JSONException invalid) {
            synchronized (checkOrder) {
                UpdateTask.publish(() -> {
                    checkOrder.requireCurrent(sequence);
                    checkOrder.appliedSequence = sequence;
                    candidate = candidateChanges = null;
                    candidateRevision = candidateBaseRevision = null;
                    candidateAt = 0;
                    candidateImages.clear();
                    candidateRetainedEquipment = Collections.emptySet();
                    candidateNeedsImageRepair = false;
                    return null;
                });
            }
            throw new CatalogRejected(invalid);
        }
        CatalogQuickImages quick = new CatalogQuickImages(context.getFilesDir(), existingRevision,
                before, next, rendered, warnings.retainedEquipment);
        CatalogImageValidators hints = new CatalogImageValidators(context.getCacheDir());
        if (!deep) quick.probe(timeout, hints);
        Map<String, String> images = quick.bodies, fingerprints = new HashMap<>();
        long imageBytes = 0; int imagesUpdated = 0, imagesReused = 0;
        boolean needsImageRepair = false;
        for (String group : new String[]{"operators", "items"}) {
            Map<String, JSONObject> previous = CatalogCore.index(before.getJSONArray(group));
            Map<String, JSONObject> local = deep ? CatalogCore.index(rendered.getJSONArray(group)) : null;
            JSONArray list = next.getJSONArray(group);
            for (int n = 0; n < list.length(); n++) {
                UpdateTask.checkpoint();
                JSONObject item = list.getJSONObject(n), old = previous.get(item.getString("id"));
                String path = item.getString("iconPath"), priorHash = old != null && path.equals(old.optString("iconPath")) ? old.optString("iconSha256") : "";
                // Carried-over entries have not been offered by this source snapshot.
                if ("items".equals(group) && warnings.retainedEquipment.contains(item.getString("id"))) continue;
                if (deep) {
                    String digest = fingerprints.get(path);
                    JSONObject record = local.get(item.getString("id"));
                    String localIcon = record == null ? "" : record.optString("icon");
                    if (digest == null) {
                        UpdateTask.stage("downloading", item.getString("nameZh"));
                        String icon = localIcon;
                        int localBytes = verifiedLocalPngSize(icon, priorHash);
                        if (localBytes == 0 && !priorHash.isEmpty()) needsImageRepair = true;
                        UpdateHttp.Validators validators = localBytes > 0 ? hints.lookup(path, priorHash) : new UpdateHttp.Validators();
                        byte[] data = image(path, timeout, validators);
                        if (data == null) {
                            if (localBytes == 0) throw new IOException("图标源返回了无对应本地图片的 304");
                            timeout.check(1); // A completed conditional request is network progress.
                            digest = priorHash; imageBytes += localBytes; imagesReused++;
                        } else {
                            digest = CatalogCore.hash(data); imageBytes += data.length;
                            icon = "data:image/png;base64," + Base64.encodeToString(data, Base64.NO_WRAP);
                            if (!digest.equals(priorHash)) imagesUpdated++;
                        }
                        if (imageBytes > CatalogCore.MAX_DOCUMENT / 2) throw new IOException("深度检查图片总量过大，原目录已保留");
                        hints.remember(path, digest, validators);
                        quick.rememberDeep(path, digest);
                        fingerprints.put(path, digest); images.put(path, icon);
                    } else if (digest.equals(priorHash) && !localIcon.equals(images.get(path))
                            && verifiedLocalPngSize(localIcon, digest) == 0) {
                        needsImageRepair = true;
                    }
                    item.put("iconSha256", digest);
                } else {
                    String changed = quick.pendingHash(path);
                    if (!changed.isEmpty()) item.put("iconSha256", changed);
                    else if (priorHash.matches("[a-f0-9]{64}")) item.put("iconSha256", priorHash);
                }
            }
        }
        JSONObject summary = CatalogCore.summary(before, next);
        // Appending carried-over equipment alone may change array order, not the installed content.
        boolean sameContent = !warnings.retainedEquipment.isEmpty()
                && summary.getInt("itemsAdded") == 0 && summary.getInt("itemsUpdated") == 0
                && summary.getInt("itemsRemoved") == 0
                && CatalogCore.canonical(before.getJSONArray("operators")).equals(CatalogCore.canonical(next.getJSONArray("operators")));
        JSONObject checked = sameContent ? before : next;
        String revision = CatalogCore.revision(checked);
        summary.put("ignoredIconLabels", warnings.ignoredIconLabels.size());
        summary.put("missingLoadoutFields", warnings.missingLoadoutFields);
        if (deep) summary.put("imagesUpdated", imagesUpdated).put("imagesReused", imagesReused);
        else summary.put("imagesChecked", quick.checked).put("imagesUpdated", quick.changes())
                .put("imagesDeferred", quick.deferred).put("imagesReused", quick.reused);
        boolean update = !revision.equals(existingRevision) || needsImageRepair;
        JSONObject changes = CatalogChanges.describe(before, checked, quick, update);
        summary.put("changes", changes);
        if (!update) images.clear();
        boolean repair = needsImageRepair;
        synchronized (checkOrder) {
            UpdateTask.publish(() -> {
                checkOrder.requireCurrent(sequence);
                hints.save();
                quick.save();
                candidate = checked;
                candidateChanges = changes;
                candidateImages = images;
                candidateRetainedEquipment = warnings.retainedEquipment;
                candidateRevision = revision;
                candidateBaseRevision = existingRevision;
                candidateAt = System.currentTimeMillis();
                candidateNeedsImageRepair = repair;
                checkOrder.appliedSequence = candidateSequence = sequence;
                return null;
            });
        }
        return new JSONObject().put("ok", true).put("revision", revision).put("update", update).put("summary", summary).put("checkedAt", System.currentTimeMillis()).put("scope", deep ? "deep-images" : "catalog-metadata");
    }
    private static final class InstalledImage {
        final String uri, sha256;
        InstalledImage(String uri, String sha256) {
            this.uri = uri;
            this.sha256 = sha256;
        }
    }

    private JSONObject install(String revision) throws Exception {
        if (!INSTALL.tryLock()) throw new IOException("已有资源正在下载，请稍后重试");
        try {
            JSONObject selected, changes; String selectedBaseRevision; boolean repair;
            Map<String, String> checkedImages; Set<String> retainedEquipment;
            synchronized (checkOrder) {
                if (candidate == null || candidateSequence != checkOrder.appliedSequence || !revision.equals(candidateRevision)
                        || System.currentTimeMillis() - candidateAt > 30L * 60 * 1000)
                    throw new IOException("请先检查更新，再安装已检查的资源版本");
                selected = CatalogCore.copy(candidate); selectedBaseRevision = candidateBaseRevision;
                changes = candidateChanges;
                checkedImages = new HashMap<>(candidateImages); retainedEquipment = candidateRetainedEquipment;
                repair = candidateNeedsImageRepair;
            }
            if (!revision.equals(CatalogCore.revision(selected))) throw new IOException("资源候选版本校验失败");
            JSONObject previous, oldDescriptor, oldEntry;
            synchronized (LOCK) {
                JSONObject current = installed();
                if (!repair && current != null && revision.equals(current.getJSONObject("entry").getString("revision"))) {
                    return installedResponse(revision, current.getJSONObject("catalog"), lastInstalledChange(current.getJSONObject("entry")));
                }
                String activeRevision = current == null ? baseline.getString("revision") : current.getJSONObject("entry").getString("revision");
                if (!activeRevision.equals(selectedBaseRevision)) throw new IOException("本地资源版本已变化，请重新检查更新");
                previous = current == null ? bundled : current.getJSONObject("catalog"); oldDescriptor = current == null ? baseline.getJSONObject("descriptors") : current.getJSONObject("descriptors"); oldEntry = current == null ? null : current.getJSONObject("entry");
            }
            CatalogCore.summary(oldDescriptor, selected);
            UpdateCore.TransferTimeout timeout = new UpdateCore.TransferTimeout(180000);
            Map<String, InstalledImage> images = new HashMap<>();
            JSONObject prepared = new JSONObject().put("version", 1);
            for (String group : new String[]{"operators", "items"}) {
                Map<String, JSONObject> old = CatalogCore.index(previous.getJSONArray(group)), oldMeta = CatalogCore.index(oldDescriptor.getJSONArray(group));
                JSONArray source = selected.getJSONArray(group), list = new JSONArray();
                for (int n = 0; n < source.length(); n++) {
                    UpdateTask.checkpoint();
                    timeout.check(0);
                    JSONObject descriptor = source.getJSONObject(n), item = CatalogCore.copy(descriptor);
                    String id = item.getString("id"), path = item.getString("iconPath");
                    boolean retained = "items".equals(group) && retainedEquipment.contains(id);
                    JSONObject prior = old.get(id);
                    String icon = checkedImages.get(path);
                    if (retained) {
                        if (prior == null) throw new IOException("未提供的装备缺少本地图标，请重新检查更新");
                        icon = prior.getString("icon");
                    } else if (icon == null) {
                        String expectedHash = descriptor.optString("iconSha256");
                        JSONObject priorMeta = oldMeta.get(id);
                        String priorIcon = prior != null && priorMeta != null && path.equals(priorMeta.optString("iconPath"))
                                && expectedHash.equals(priorMeta.optString("iconSha256")) ? prior.getString("icon") : null;
                        InstalledImage cached = images.get(path);
                        // An existing unpinned entry keeps its own image if this path has several installed revisions.
                        if (expectedHash.isEmpty() && priorIcon != null) {
                            icon = priorIcon;
                            images.putIfAbsent(path, new InstalledImage(icon, ""));
                        } else if (cached != null && (expectedHash.isEmpty() || expectedHash.equals(cached.sha256))) {
                            icon = cached.uri;
                        } else if (priorIcon != null && verifiedLocalPngSize(priorIcon, expectedHash) > 0) {
                            icon = priorIcon;
                            images.put(path, new InstalledImage(icon, expectedHash));
                        } else {
                            UpdateTask.stage("downloading", descriptor.getString("nameZh"));
                            byte[] data = image(path, timeout, null);
                            String actualHash = CatalogCore.hash(data);
                            if (!expectedHash.isEmpty() && !expectedHash.equals(actualHash)) throw new IOException("图标图片已改变，请重新深度检查");
                            icon = "data:image/png;base64," + Base64.encodeToString(data, Base64.NO_WRAP);
                            images.put(path, new InstalledImage(icon, actualHash));
                        }
                    }
                    item.remove("iconPath"); item.remove("iconSha256"); item.put("icon", icon); list.put(item);
                }
                prepared.put(group, list);
            }
            UpdateTask.stage("validating", "干员与道具图标");
            JSONObject merged = CatalogCore.merge(previous, prepared);
            markRetired(merged, selected); validateCatalog(merged);
            // Keep the remote descriptor revision separate from retained legacy entries.
            JSONObject content = new JSONObject().put("catalog", merged).put("descriptors", selected);
            byte[] encoded = content.toString().getBytes(StandardCharsets.UTF_8); if (encoded.length > CatalogCore.MAX_DOCUMENT) throw new IOException("资源目录过大，原目录已保留");
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("资源缓存目录无法创建");
            File file = new File(directory, "catalog-" + UUID.randomUUID() + ".json"); boolean committed = false;
            File history = new File(directory, file.getName() + ".history");
            try {
                try (FileOutputStream output = new FileOutputStream(file)) { output.write(encoded); output.getFD().sync(); }
                JSONObject entry = new JSONObject().put("file", file.getName()).put("bytes", encoded.length).put("sha256", CatalogCore.hash(encoded)).put("revision", revision);
                if (generation(entry) == null) throw new IOException("资源文件写入校验失败，原目录已保留");
                JSONObject receipt = CatalogChanges.hasEntries(changes)
                        ? new JSONObject().put("revision", revision).put("installedAt", System.currentTimeMillis()).put("changes", changes)
                        : lastInstalledChange(oldEntry);
                if (receipt != null) {
                    byte[] detail = receipt.toString().getBytes(StandardCharsets.UTF_8);
                    if (detail.length > CatalogCore.MAX_DOCUMENT) throw new IOException("图标更新明细过大，原目录已保留");
                    try (FileOutputStream output = new FileOutputStream(history)) { output.write(detail); output.getFD().sync(); }
                    String digest = CatalogCore.hash(detail);
                    if (!digest.equals(UpdateCore.hash(history))) throw new IOException("图标更新明细写入校验失败，原目录已保留");
                    entry.put("changeSha256", digest);
                }
                UpdateTask.publish(() -> { synchronized (LOCK) {
                    JSONObject manifest = new JSONObject().put("active", entry); if (oldEntry != null) manifest.put("previous", oldEntry);
                    FileOutputStream output = null;
                    try {
                        output = pointer.startWrite(); output.write(manifest.toString().getBytes(StandardCharsets.UTF_8)); pointer.finishWrite(output); output = null;
                        JSONObject actual = readPointer().optJSONObject("active");
                        if (actual == null || !file.getName().equals(actual.optString("file")) || generation(actual) == null) throw new IOException("资源目录提交未完成，原目录已保留");
                    } catch (Exception error) { if (output != null) pointer.failWrite(output); throw error; }
                    prune(manifest);
                } return null; });
                committed = true;
                synchronized (checkOrder) { if (revision.equals(candidateRevision)) { candidateImages.clear(); candidateNeedsImageRepair = false; } }
                return installedResponse(revision, merged, receipt);
            } finally { if (!committed) { file.delete(); history.delete(); } }
        } finally { INSTALL.unlock(); }
    }
    private static JSONObject installedResponse(String revision, JSONObject catalog, JSONObject receipt) throws Exception {
        return new JSONObject().put("ok", true).put("revision", revision).put("catalog", catalog)
                .put("lastInstalledChange", receipt == null ? JSONObject.NULL : receipt);
    }
    static byte[] localPng(String icon) {
        String prefix = "data:image/png;base64,";
        if (!icon.startsWith(prefix) || icon.length() > CatalogCore.MAX_ICON * 4 / 3 + 64) return null;
        try {
            byte[] bytes = Base64.decode(icon.substring(prefix.length()), Base64.DEFAULT);
            CatalogCore.png(bytes);
            return bytes;
        } catch (IllegalArgumentException | IOException invalid) { return null; }
    }
    private static int verifiedLocalPngSize(String icon, String digest) throws Exception {
        if (digest.length() != 64) return 0;
        byte[] bytes = localPng(icon);
        return bytes != null && digest.equals(CatalogCore.hash(bytes)) ? bytes.length : 0;
    }
    private static byte[] image(String path, UpdateCore.TransferTimeout timeout, UpdateHttp.Validators validators) throws Exception {
        return image(path, timeout, validators, HTTP);
    }
    static byte[] image(String path, UpdateCore.ReadTimeout timeout, UpdateHttp.Validators validators, UpdateHttp.Policy policy) throws Exception {
        byte[] data;
        try (InputStream input = UpdateHttp.open(new URL("https://www.r6calls.com" + path), policy, validators)) {
            if (input == null) return null;
            data = bytes(input, CatalogCore.MAX_ICON, timeout);
        }
        CatalogCore.png(data); Bitmap bitmap = BitmapFactory.decodeByteArray(data, 0, data.length);
        if (bitmap == null) throw new IOException("PNG 图标无法解码，原目录已保留");
        bitmap.recycle(); UpdateTask.checkpoint(); return data;
    }
    private void prune(JSONObject manifest) {
        Set<String> live = new HashSet<>();
        for (String key : new String[]{"active", "previous"}) {
            JSONObject entry = manifest.optJSONObject(key);
            if (entry != null) {
                String name = entry.optString("file");
                live.add(name);
                if (entry.has("changeSha256")) live.add(name + ".history");
            }
        }
        File[] files = directory.listFiles(); if (files == null) return;
        for (File file : files) if (file.isFile() && file.getName().matches("catalog-[a-f0-9-]{36}\\.json(?:\\.history)?") && !live.contains(file.getName())) file.delete();
    }
    private void validateCatalog(JSONObject document) throws Exception {
        if (document.getInt("version") != 1) throw new IOException("资源目录版本不兼容");
        JSONArray operators = document.getJSONArray("operators"), items = document.getJSONArray("items");
        if (operators.length() == 0 || operators.length() > 256 || items.length() == 0 || items.length() > 2048) throw new IOException("资源目录数量无效");
        Map<String, JSONObject> ops = CatalogCore.index(operators); CatalogCore.index(items);
        Map<String, JSONObject> builtOps = bundled == null ? new HashMap<>() : CatalogCore.index(bundled.getJSONArray("operators")), builtItems = bundled == null ? new HashMap<>() : CatalogCore.index(bundled.getJSONArray("items"));
        for (String group : new String[]{"operators", "items"}) {
            JSONArray entries = document.getJSONArray(group); Map<String, JSONObject> trusted = group.equals("operators") ? builtOps : builtItems;
            for (int n = 0; n < entries.length(); n++) {
                JSONObject item = entries.getJSONObject(n); CatalogCore.text(item.opt("name")); CatalogCore.text(item.opt("nameZh"));
                if (!item.optString("side").equals("attack") && !item.optString("side").equals("defense")) throw new IOException("图标阵营无效");
                if (group.equals("items")) {
                    String kind = item.getString("kind");
                    if (!kind.equals("operator") && !kind.equals("ability") && !kind.equals("equipment") && !kind.equals("structure")) throw new IOException("图标操作类型不兼容，请更新 APK");
                    if ((kind.equals("operator") || kind.equals("ability")) && !ops.containsKey(item.optString("operatorId"))) throw new IOException("技能缺少对应干员");
                    if (kind.equals("structure") && !item.optString("structure").equals("reinforce") && !item.optString("structure").equals("barricade")) throw new IOException("结构图标类型不兼容");
                }
                String icon = item.getString("icon"); JSONObject original = trusted.get(item.getString("id"));
                if (original != null && icon.equals(original.getString("icon"))) continue;
                if (!icon.startsWith("data:image/png;base64,") || icon.length() > CatalogCore.MAX_ICON * 4 / 3 + 64) throw new IOException("更新图标不是内置 PNG 数据");
                CatalogCore.png(Base64.decode(icon.substring(22), Base64.NO_WRAP));
            }
        }
    }
    private JSONObject remoteJson(String path, UpdateCore.TransferTimeout timeout) throws Exception {
        return UpdateMetadata.fetch(context.getCacheDir(), new URL("https://www.r6calls.com" + path), HTTP, timeout);
    }
    private static final UpdateHttp.Policy HTTP = new UpdateHttp.Policy(CatalogCore::allowedUrl, "资源",
            "application/json,image/png", "R6-Offline-Maps-Android/Catalog1",
            false, -1, "资源下载长度不完整", "资源重定向次数过多");
    static final UpdateHttp.Policy QUICK_PNG = new UpdateHttp.Policy(CatalogCore::allowedUrl, "图标",
            "image/png", "R6-Offline-Maps-Android/Catalog1", false, CatalogCore.MAX_ICON,
            "图标下载长度不完整", "图标重定向次数过多", 2500, 3500);

    private static WebResourceResponse error(int status, String message) {
        try { return response(status, new JSONObject().put("ok", false).put("error", message)); }
        catch (Exception impossible) { throw new IllegalStateException(impossible); }
    }
    private static WebResourceResponse response(int status, JSONObject value) {
        Map<String, String> headers = new HashMap<>(); headers.put("Cache-Control", "no-store"); headers.put("X-Content-Type-Options", "nosniff");
        return new WebResourceResponse("application/json", "UTF-8", status, status == 200 ? "OK" : "Error", headers, new ByteArrayInputStream(value.toString().getBytes(StandardCharsets.UTF_8)));
    }
}
