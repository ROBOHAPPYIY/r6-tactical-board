package local.r6calls.maps;

import android.util.AtomicFile;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URLDecoder;
import java.net.SocketTimeoutException;
import java.net.ConnectException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/** A bounded check of installed raster images, with optional hints from the avatar directory. */
final class CatalogQuickImages {
    private static final int LIMIT = 4;
    private static final String AVATAR_INDEX = "/img/strats/avatars/";
    private static final String PNG = "data:image/png;base64,";
    private static final UpdateHttp.Policy DIRECTORY = new UpdateHttp.Policy(
            url -> UpdateCore.allowedUrl(url) && AVATAR_INDEX.equals(url.getFile()) && url.getRef() == null, "头像目录",
            "text/html", "R6-Offline-Maps-Android/Catalog1", true, 256 * 1024,
            "头像目录下载不完整", "头像目录重定向过多", 2500, 3500);
    private static final Pattern INDEX_ROW = Pattern.compile(
            "(?i)<a\\s+href=\"([^\"<>/?#]{1,1024}\\.png)\">[^<\\r\\n]{0,1024}</a>[ \\t]+"
            + "(\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2})[ \\t]+(\\d+(?:\\.\\d+)?[KMGT]?)\\b");
    private final AtomicFile file;
    private final JSONObject previous;
    private final String base;
    private String cursor;
    private final JSONObject stamps = new JSONObject(), pending = new JSONObject(), svgBases = new JSONObject();
    private final Map<String, String> index = new HashMap<>();
    private final TreeMap<String, String> localIcons = new TreeMap<>();
    private final Set<String> priority = new TreeSet<>();
    private final Set<String> rotating = new HashSet<>();
    final Map<String, String> bodies = new HashMap<>();
    int checked, deferred, reused;

    CatalogQuickImages(File filesDir, String base, JSONObject before, JSONObject next,
                      JSONObject rendered, Set<String> retained) throws Exception {
        file = new AtomicFile(new File(filesDir, "r6-image-check-v1"));
        previous = CatalogImageValidators.read(file);
        this.base = base;
        cursor = previous.optString("cursor");
        JSONObject oldStamps = previous.optJSONObject("stamps");
        JSONObject oldSvgBases = previous.optJSONObject("svgBases");
        JSONObject oldPending = base.equals(previous.optString("base")) ? previous.optJSONObject("pending") : null;
        Map<String, JSONObject> operators = CatalogCore.index(next.getJSONArray("operators"));
        for (String group : new String[]{"operators", "items"}) {
            Map<String, JSONObject> old = CatalogCore.index(before.getJSONArray(group));
            Map<String, JSONObject> local = CatalogCore.index(rendered.getJSONArray(group));
            JSONArray entries = next.getJSONArray(group);
            for (int n = 0; n < entries.length(); n++) {
                JSONObject entry = entries.getJSONObject(n);
                String id = entry.getString("id"), path = entry.getString("iconPath");
                JSONObject prior = old.remove(id);
                if ("items".equals(group) && retained.contains(id)) continue;
                if ("ability".equals(entry.optString("kind")) && prior == null) prioritizeOwner(entry, operators);
                if (prior == null || !path.equals(prior.optString("iconPath"))) continue;
                JSONObject record = local.get(id);
                if (record == null) continue;
                String icon = record.optString("icon");
                if (icon.startsWith(PNG)) localIcons.put(path, icon);
                else if (icon.startsWith("data:image/svg+xml;base64,")) {
                    localIcons.putIfAbsent(path, "");
                    String reference = oldSvgBases == null ? "" : oldSvgBases.optString(path);
                    if (reference.isEmpty()) reference = prior.optString("iconSha256");
                    if (reference.matches("[a-f0-9]{64}")) svgBases.put(path, reference);
                } else continue;
                if ("operators".equals(group) && (!entry.optString("nameZh").equals(prior.optString("nameZh"))
                        || !entry.optString("side").equals(prior.optString("side")))) priority.add(path);
                if (oldStamps != null && oldStamps.has(path)) stamps.put(path, oldStamps.optString(path));
                if (oldPending != null) {
                    String hash = oldPending.optString(path);
                    if (hash.matches("[a-f0-9]{64}")) pending.put(path, hash);
                }
            }
            for (JSONObject gone : old.values()) {
                if ("ability".equals(gone.optString("kind"))) prioritizeOwner(gone, operators);
            }
        }
        priority.retainAll(localIcons.keySet());
    }

    private void prioritizeOwner(JSONObject skill, Map<String, JSONObject> operators) throws Exception {
        JSONObject owner = operators.get(skill.optString("operatorId"));
        if (owner != null) priority.add(owner.getString("iconPath"));
    }

    private void readIndex(UpdateCore.ReadTimeout timeout) throws Exception {
        try (InputStream input = UpdateHttp.open(new URL("https://www.r6calls.com" + AVATAR_INDEX), DIRECTORY)) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            UpdateCore.copyBounded(input, buffer, 256 * 1024, timeout);
            Matcher rows = INDEX_ROW.matcher(new String(buffer.toByteArray(), StandardCharsets.UTF_8));
            while (rows.find()) {
                try {
                    String name = URLDecoder.decode(rows.group(1), "UTF-8");
                    String path = CatalogCore.iconPath("avatars", name.substring(0, name.length() - 4));
                    if (localIcons.containsKey(path)) index.put(path, rows.group(2) + "|" + rows.group(3));
                } catch (IllegalArgumentException | IOException ignored) { /* Unknown export name. */ }
            }
        } catch (IOException ignored) {
            UpdateTask.checkpoint(); // The index is optional, cancellation is not.
        }
    }

    private Set<String> select(UpdateCore.ReadTimeout timeout) throws Exception {
        Set<String> selected = new LinkedHashSet<>();
        if (localIcons.isEmpty()) return selected;
        readIndex(timeout);
        List<String> indexed = new ArrayList<>(index.keySet());
        Collections.sort(indexed, (a, b) -> {
            int order = index.get(b).substring(0, 16).compareTo(index.get(a).substring(0, 16));
            return order != 0 ? order : a.compareTo(b);
        });
        boolean firstIndex = stamps.length() == 0;
        String newest = indexed.isEmpty() ? "" : index.get(indexed.get(0)).substring(0, 16);
        boolean mixedDates = !indexed.isEmpty() && !index.get(indexed.get(indexed.size() - 1)).startsWith(newest);

        for (String path : priority) {
            if (selected.size() == LIMIT - 2) break;
            if (!pending.has(path)) selected.add(path);
        }
        for (String path : indexed) {
            String stamp = index.get(path);
            // On first contact only the newer cohort is a useful signal; rotation covers ties.
            if (firstIndex && (!mixedDates || !stamp.startsWith(newest))) stamps.put(path, stamp);
            if (!stamp.equals(stamps.optString(path)) && selected.size() < LIMIT - 1) selected.add(path);
        }
        // Reserve rotation slots. Advance the durable cursor only when the request is attempted.
        String next = localIcons.higherKey(cursor);
        for (int i = 0; selected.size() < LIMIT && i < localIcons.size(); i++) {
            if (next == null) next = localIcons.firstKey();
            if (selected.add(next)) rotating.add(next);
            next = localIcons.higherKey(next);
        }
        // Give a rotating path a turn before a second optional priority transfer can time out.
        Set<String> ordered = new LinkedHashSet<>();
        Iterator<String> first = selected.iterator();
        if (first.hasNext()) ordered.add(first.next());
        for (String path : selected) if (rotating.contains(path)) { ordered.add(path); break; }
        ordered.addAll(selected);
        return ordered;
    }

    void probe(UpdateCore.TransferTimeout transfer, CatalogImageValidators hints) throws Exception {
        for (String path : localIcons.keySet()) hints.retain(path);
        long start = System.nanoTime();
        UpdateCore.ReadTimeout timeout = received -> {
            if (System.nanoTime() - start > 8_000_000_000L) throw new SocketTimeoutException("本轮图片抽查已到时限");
            transfer.check(received);
        };
        for (String path : select(timeout)) {
            UpdateTask.checkpoint();
            if (System.nanoTime() - start > 8_000_000_000L) break;
            String local = localIcons.get(path);
            byte[] bytes = CatalogUpdateService.localPng(local);
            String localHash = bytes == null ? "" : CatalogCore.hash(bytes);
            UpdateHttp.Validators validators = localHash.isEmpty() ? new UpdateHttp.Validators() : hints.lookup(path, localHash);
            if (rotating.contains(path)) cursor = path;
            checked++;
            try {
                byte[] data = CatalogUpdateService.image(path, timeout, validators, CatalogUpdateService.QUICK_PNG);
                String digest;
                if (data == null) {
                    timeout.check(1);
                    digest = localHash;
                    reused++;
                } else {
                    digest = CatalogCore.hash(data);
                    if (recordDigest(path, digest, localHash)) {
                        bodies.put(path, PNG + android.util.Base64.encodeToString(data, android.util.Base64.NO_WRAP));
                    }
                }
                if (data == null) pending.remove(path);
                hints.remember(path, digest, validators);
                if (index.containsKey(path)) stamps.put(path, index.get(path));
            } catch (IOException error) {
                UpdateTask.checkpoint();
                deferred++;
                if (error instanceof SocketTimeoutException && rotating.contains(path) || error instanceof ConnectException
                        || error instanceof UnknownHostException) break;
            }
        }
    }

    private boolean recordDigest(String path, String digest, String localHash) throws Exception {
        String reference = localHash;
        if (reference.isEmpty()) {
            // A bundled vector and the official PNG have no comparable bytes. Remember the first
            // observation and compare future responses to that baseline until a raster is installed.
            reference = svgBases.optString(path);
            if (reference.isEmpty()) {
                reference = digest;
                svgBases.put(path, digest);
            }
        }
        if (digest.equals(reference)) { pending.remove(path); return false; }
        pending.put(path, digest);
        return true;
    }
    void rememberDeep(String path, String digest) throws Exception {
        String local = localIcons.get(path);
        if (local == null) return;
        byte[] bytes = CatalogUpdateService.localPng(local);
        recordDigest(path, digest, bytes == null ? "" : CatalogCore.hash(bytes));
    }
    String pendingHash(String path) { return pending.optString(path); }
    int changes() { return pending.length(); }

    void save() throws Exception {
        JSONObject next = new JSONObject().put("base", base).put("cursor", cursor)
                .put("stamps", stamps).put("pending", pending).put("svgBases", svgBases);
        CatalogImageValidators.save(file, previous, next);
    }
}

