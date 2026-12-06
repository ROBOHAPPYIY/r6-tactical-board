package local.r6calls.maps;

import java.io.IOException;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.zip.CRC32;
import org.json.JSONArray;
import org.json.JSONObject;

/** Data-only adapter for the existing R6 Calls icon groups and placement templates. */
final class CatalogCore {
    static final int MAX_DOCUMENT = 32 * 1024 * 1024, MAX_ICON = 1024 * 1024;
    private static final Set<String> GROUPS = new HashSet<>(Arrays.asList("avatars", "abilities", "subAbilities", "equipments", "interactions", "environment"));
    static String text(Object value) throws IOException {
        if (!(value instanceof String)) throw new IOException("资源名称缺失");
        String text = (String)value;
        if (text.isEmpty() || text.length() > 240 || text.matches("(?s).*[\\x00-\\x1f\\x7f].*")) throw new IOException("资源名称长度或字符无效");
        return text;
    }
    static boolean validId(String id) { return id != null && id.matches("[a-z0-9][a-z0-9_-]{0,99}"); }
    static String slug(String name) throws IOException {
        String slug = Normalizer.normalize(text(name), Normalizer.Form.NFD).replaceAll("[\\u0300-\\u036f]", "").replace("ø", "o").toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-|-$", "");
        if (!validId(slug)) throw new IOException("新资源编号不兼容，请更新 APK");
        return slug;
    }
    static String iconPath(String group, String name) throws IOException {
        text(name);
        if (!GROUPS.contains(group)) throw new IOException("不支持的图标分组");
        String clean = name.startsWith(".") ? name.substring(1) : name;
        if (clean.isEmpty() || clean.indexOf('/') >= 0 || clean.indexOf('\\') >= 0 || clean.equals(".") || clean.equals("..")) throw new IOException("图标文件名无效");
        try { return "/img/strats/" + group + "/" + URLEncoder.encode(clean, "UTF-8").replace("+", "%20") + ".png"; }
        catch (java.io.UnsupportedEncodingException impossible) { throw new IOException(impossible); }
    }
    static boolean allowedUrl(URL url) {
        if (!UpdateCore.allowedUrl(url) || url.getQuery() != null || url.getRef() != null) return false;
        if (url.getPath().equals("/data/dataStrat.json") || url.getPath().equals("/language/zh.json")) return true;
        String[] parts = url.getPath().split("/", -1);
        if (parts.length != 5 || !parts[1].equals("img") || !parts[2].equals("strats") || !GROUPS.contains(parts[3]) || !parts[4].endsWith(".png")) return false;
        try {
            String name = java.net.URLDecoder.decode(parts[4].substring(0, parts[4].length() - 4), "UTF-8");
            return iconPath(parts[3], name).equals(url.getPath());
        } catch (Exception invalid) { return false; }
    }
    static JSONObject copy(JSONObject source) throws Exception { return new JSONObject(source.toString()); }
    static Map<String, JSONObject> index(JSONArray list) throws Exception {
        Map<String, JSONObject> result = new HashMap<>();
        for (int n = 0; n < list.length(); n++) {
            JSONObject item = list.getJSONObject(n); String id = item.getString("id");
            if (!validId(id) || result.put(id, item) != null) throw new IOException("资源编号重复或无效");
        }
        return result;
    }
    static final class ImportWarnings {
        final Set<String> ignoredIconLabels = new HashSet<>();
        final Set<String> retainedEquipment = new HashSet<>();
        int missingLoadoutFields;
    }
    private static boolean sourceWhitespace(char ch) {
        // JavaScript trim() also treats a byte order mark as whitespace.
        return ch == '\uFEFF' || Character.isWhitespace(ch) || Character.isSpaceChar(ch);
    }

    private static boolean usableLabel(Object value) {
        if (!(value instanceof String)) return false;
        String text = (String)value;
        if (text.length() > 240) return false;
        boolean visible = false;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (Character.isISOControl(ch)) return false;
            if (!sourceWhitespace(ch)) visible = true;
        }
        return visible;
    }
    private static boolean isBlankMainAbility(Object value) {
        if (!(value instanceof String)) return false;
        String text = (String)value;
        if (text.length() > 240) return false;
        for (int i = 0; i < text.length(); i++) if (!sourceWhitespace(text.charAt(i))) return false;
        return true;
    }

    private static boolean hasChineseLabel(String text) {
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (ch >= '\u3400' && ch <= '\u9fff') return true;
        }
        return false;
    }

    private static String comparableLabel(String value) {
        String text = Normalizer.normalize(value, Normalizer.Form.NFC);
        StringBuilder name = new StringBuilder(text.length());
        boolean separator = false;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (sourceWhitespace(ch)) {
                separator = name.length() != 0;
            } else {
                if (separator) name.append(' ');
                name.append(ch);
                separator = false;
            }
        }
        return name.toString().toLowerCase(Locale.ROOT);
    }

    private static final class Labels {
        final JSONObject source;
        final ImportWarnings warnings;
        Labels(JSONObject source, ImportWarnings warnings) { this.source = source; this.warnings = warnings; }
        String resolve(String name, JSONObject previous) {
            Object translated = source.opt(name), old = previous == null ? null : previous.opt("nameZh");
            String fallback = usableLabel(old) ? (String)old : name;
            if (usableLabel(translated)) {
                String candidate = (String)translated;
                if (!hasChineseLabel(fallback) || hasChineseLabel(candidate)
                        || !comparableLabel(name).equals(comparableLabel(candidate))) return candidate;
            }
            if (source.has(name)) warnings.ignoredIconLabels.add(name);
            return fallback;
        }
    }
    private static JSONArray loadout(JSONObject operator, String field, Set<String> present, ImportWarnings warnings) throws Exception {
        if (operator.isNull(field)) {
            warnings.missingLoadoutFields++;
            return new JSONArray();
        }
        JSONArray values = operator.getJSONArray(field);
        if (values.length() > 64) throw new IOException("干员技能或装备数量异常");
        present.add(field);
        return values;
    }
    private static void add(JSONArray list, Map<String, JSONObject> added, JSONObject item) throws Exception {
        String id = item.getString("id");
        if (!validId(id)) throw new IOException("新资源编号过长，请更新 APK");
        JSONObject previous = added.get(id);
        if (previous != null) {
            if (!previous.getString("name").equals(item.getString("name")) || !previous.optString("kind").equals(item.optString("kind"))) throw new IOException("资源名称生成了重复编号，请更新 APK");
            return;
        }
        list.put(item); added.put(id, item);
    }
    private static JSONObject item(String id, String name, String kind, String side, String path, Labels labels, Map<String, JSONObject> previous) throws Exception {
        return new JSONObject().put("id", id).put("name", text(name)).put("nameZh", labels.resolve(name, previous.get(id))).put("kind", kind).put("side", side).put("iconPath", path);
    }
    private static final String[] UPSTREAM_LOADOUT_FIELDS = {"ability", "subAbilities", "primaryEquipments", "secondaryEquipments"};

    private static boolean sameLoadout(JSONObject a, JSONObject b) throws Exception {
        for (String field : UPSTREAM_LOADOUT_FIELDS) {
            if (a.isNull(field) && b.isNull(field)) continue;
            if (!canonical(a.opt(field)).equals(canonical(b.opt(field)))) return false;
        }
        return a.isNull("environment") && b.isNull("environment")
                || canonical(a.opt("environment")).equals(canonical(b.opt("environment")));
    }

    static JSONObject normalize(JSONObject source, JSONObject translation, JSONObject previous) throws Exception {
        return normalize(source, translation, previous, previous, new ImportWarnings());
    }
    static JSONObject normalize(JSONObject source, JSONObject translation, JSONObject previous, JSONObject previousActive, ImportWarnings warnings) throws Exception {
        JSONArray teams = source.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items");
        if (teams.length() != 2) throw new IOException("官网资源分组已变化，请更新 APK");
        Labels labels = new Labels(translation.getJSONObject("stratItems"), warnings);
        Set<String> presentLoadoutFields = new HashSet<>();
        Set<String> incompleteEquipmentSides = new HashSet<>();
        Map<String, Set<String>> environment = new java.util.TreeMap<>();
        Set<String> incompleteEnvironment = new HashSet<>();
        Map<String, JSONObject> sourceOperators = new HashMap<>();
        Map<String, JSONObject> oldOps = index(previous.getJSONArray("operators")), oldItems = index(previous.getJSONArray("items"));
        Map<String, JSONObject> oldMainAbilities = new HashMap<>();
        Map<String, List<JSONObject>> oldSecondaryAbilities = new HashMap<>();
        JSONArray priorItems = previousActive.getJSONArray("items");
        for (int i = 0; i < priorItems.length(); i++) {
            JSONObject prior = priorItems.getJSONObject(i);
            if (!"ability".equals(prior.optString("kind")) || prior.optBoolean("retired")) continue;
            String operatorId = prior.getString("operatorId");
            if (prior.optBoolean("subAbility")) {
                oldSecondaryAbilities.computeIfAbsent(operatorId, ignored -> new ArrayList<>()).add(prior);
            } else {
                oldMainAbilities.putIfAbsent(operatorId, prior);
            }
        }
        JSONArray operators = new JSONArray(), items = new JSONArray(); Map<String, JSONObject> addedOps = new HashMap<>(), addedItems = new HashMap<>(); Set<String> sides = new HashSet<>();
        for (int t = 0; t < teams.length(); t++) {
            JSONObject team = teams.getJSONObject(t); String sourceSide = team.getString("sideId");
            String side = sourceSide.equals("attackers") ? "attack" : sourceSide.equals("defenders") ? "defense" : "";
            if (side.isEmpty() || !sides.add(side)) throw new IOException("官网干员阵营不兼容，请更新 APK");
            JSONArray ops = team.getJSONArray("operators");
            if (ops.length() > 256) throw new IOException("干员数量超出允许范围");
            int operatorsBeforeTeam = operators.length();
            for (int n = 0; n < ops.length(); n++) {
                JSONObject op = ops.getJSONObject(n); String name = text(op.opt("nickName")); if (name.equals("Unknown")) continue;
                String tail = slug(name), id = "op-" + tail, avatar = iconPath("avatars", name);
                JSONObject priorRow = sourceOperators.putIfAbsent(id, op);
                if (priorRow != null) {
                    JSONObject priorOperator = addedOps.get(id);
                    if (!name.equals(priorOperator.getString("name")) || !side.equals(priorOperator.getString("side"))
                            || !sameLoadout(priorRow, op)) {
                        throw new IOException("官网干员 " + name + " 有冲突的重复条目，已保留本地目录");
                    }
                    continue;
                }
                String operatorName = labels.resolve(name, oldOps.get(id));
                add(operators, addedOps, new JSONObject().put("id", id).put("name", name).put("nameZh", operatorName).put("side", side).put("iconPath", avatar));
                add(items, addedItems, item("operator-" + tail, name, "operator", side, avatar, labels, oldItems).put("operatorId", id).put("nameZh", operatorName));
                Object ability = op.opt("ability");
                boolean blankAbility = isBlankMainAbility(ability);
                if (op.isNull("ability") || blankAbility) {
                    JSONObject prior = oldMainAbilities.get(id);
                    boolean retainActive = prior != null && side.equals(prior.optString("side"));
                    ability = retainActive ? prior.getString("name") : null;
                    if (blankAbility || retainActive) warnings.missingLoadoutFields++;
                } else {
                    presentLoadoutFields.add("ability");
                }
                if (ability != null && ability != JSONObject.NULL) addAbility(items, addedItems, oldItems, labels, id, tail, side, text(ability), false);
                JSONArray sub = loadout(op, "subAbilities", presentLoadoutFields, warnings);
                for (int a = 0; a < sub.length(); a++) addAbility(items, addedItems, oldItems, labels, id, tail, side, text(sub.get(a)), true);
                // Keep the last active secondary abilities until the source provides a list.
                if (op.isNull("subAbilities")) {
                    List<JSONObject> previousSub = oldSecondaryAbilities.get(id);
                    if (previousSub != null) for (JSONObject prior : previousSub) {
                        if (side.equals(prior.optString("side"))) addAbility(items, addedItems, oldItems, labels, id, tail, side, prior.getString("name"), true);
                    }
                }
                Set<String> objects = environment.computeIfAbsent(side, ignored -> new TreeSet<>());
                JSONArray scenery = op.optJSONArray("environment");
                if (scenery == null) {
                    incompleteEnvironment.add(side);
                } else {
                    if (scenery.length() > 64) throw new IOException("场景物件数量异常");
                    for (int i = 0; i < scenery.length(); i++) objects.add(text(scenery.get(i)));
                }
                for (String field : new String[]{"primaryEquipments", "secondaryEquipments"}) {
                    JSONArray gear = loadout(op, field, presentLoadoutFields, warnings);
                    if (op.isNull(field)) incompleteEquipmentSides.add(side);
                    for (int g = 0; g < gear.length(); g++) {
                        String equipment = text(gear.get(g));
                        add(items, addedItems, item("equipment-" + side + "-" + slug(equipment), equipment, "equipment", side, iconPath("equipments", equipment), labels, oldItems));
                    }
                }
            }
            if (operators.length() == operatorsBeforeTeam) {
                String teamName = side.equals("attack") ? "进攻方" : "防守方";
                throw new IOException("官网干员目录的" + teamName + "没有可用干员，已保留本地目录");
            }
        }
        for (String field : UPSTREAM_LOADOUT_FIELDS) {
            if (!presentLoadoutFields.contains(field)) throw new IOException("官网干员目录缺少整列 " + field + "，已保留本地目录");
        }
        add(items, addedItems, item("equipment-attack-drone", "Drone", "equipment", "attack", iconPath("interactions", "Drone"), labels, oldItems));
        add(items, addedItems, item("equipment-defense-camera", "Watch Camera", "equipment", "defense", iconPath("interactions", "Watch Camera"), labels, oldItems));
        // Preserve the bundled order and the two-endpoint semantics of the two known structures.
        Set<String> defenders = environment.get("defense");
        for (String name : new String[]{"Reinforce", "Barricade"}) {
            if (defenders.remove(name)) {
                String template = slug(name);
                add(items, addedItems, item("structure-" + template, name, "structure", "defense",
                        iconPath("environment", name), labels, oldItems).put("structure", template));
            }
        }
        for (Map.Entry<String, Set<String>> group : environment.entrySet()) {
            String side = group.getKey();
            for (String name : group.getValue()) {
                String id = "environment-" + side + "-" + slug(name);
                JSONObject old = oldItems.get(id);
                if (old != null && !name.equals(old.optString("name"))) throw new IOException("场景物件编号冲突");
                add(items, addedItems, item(id, name, "equipment", side, iconPath("environment", name), labels, oldItems));
            }
        }
        // Equipment IDs are shared by faction, so an incomplete faction cannot confirm these removals.
        if (!incompleteEquipmentSides.isEmpty() || !incompleteEnvironment.isEmpty()) {
            for (int n = 0; n < priorItems.length(); n++) {
                JSONObject prior = priorItems.getJSONObject(n);
                String id = prior.getString("id");
                boolean scene = prior.optString("iconPath").startsWith("/img/strats/environment/");
                Set<String> incomplete = scene ? incompleteEnvironment : incompleteEquipmentSides;
                if ((!scene && !"equipment".equals(prior.optString("kind"))) || prior.optBoolean("retired")
                        || !incomplete.contains(prior.optString("side")) || addedItems.containsKey(id)) continue;
                items.put(copy(prior));
                warnings.retainedEquipment.add(id);
            }
        }
        if (operators.length() == 0 || operators.length() > 256 || items.length() > 2048) throw new IOException("官网资源数量异常");
        return new JSONObject().put("version", 1).put("operators", operators).put("items", items);
    }
    private static void addAbility(JSONArray items, Map<String, JSONObject> added, Map<String, JSONObject> previous, Labels labels, String opId, String tail, String side, String ability, boolean sub) throws Exception {
        add(items, added, item("ability-" + tail + "-" + slug(ability), ability, "ability", side, iconPath(sub ? "subAbilities" : "abilities", ability), labels, previous).put("operatorId", opId).put("subAbility", sub));
    }
    static String canonical(Object value) throws Exception {
        if (value instanceof JSONObject) {
            JSONObject object = (JSONObject)value; TreeSet<String> keys = new TreeSet<>(); Iterator<String> iterator = object.keys(); while (iterator.hasNext()) keys.add(iterator.next());
            StringBuilder result = new StringBuilder("{"); for (String key : keys) { if (result.length() > 1) result.append(','); result.append(canonicalString(key)).append(':').append(canonical(object.get(key))); } return result.append('}').toString();
        }
        if (value instanceof JSONArray) {
            JSONArray array = (JSONArray)value; StringBuilder result = new StringBuilder("["); for (int n = 0; n < array.length(); n++) { if (n != 0) result.append(','); result.append(canonical(array.get(n))); } return result.append(']').toString();
        }
        if (value instanceof String) return canonicalString((String)value);
        return String.valueOf(value);
    }
    // Match JSON.stringify used by the bundled baseline generator. Android's
    // JSONObject.quote also escapes '/', unlike JSON-java, so it cannot define
    // a digest shared between build tools and Android devices.
    private static String canonicalString(String value) {
        StringBuilder result = new StringBuilder("\"");
        final String hex = "0123456789abcdef";
        for (int n = 0; n < value.length(); n++) {
            char ch = value.charAt(n);
            switch (ch) {
                case '"': result.append("\\\""); break;
                case '\\': result.append("\\\\"); break;
                case '\b': result.append("\\b"); break;
                case '\f': result.append("\\f"); break;
                case '\n': result.append("\\n"); break;
                case '\r': result.append("\\r"); break;
                case '\t': result.append("\\t"); break;
                default:
                    boolean unpaired = Character.isHighSurrogate(ch)
                        ? n + 1 >= value.length() || !Character.isLowSurrogate(value.charAt(n + 1))
                        : Character.isLowSurrogate(ch) && (n == 0 || !Character.isHighSurrogate(value.charAt(n - 1)));
                    if (ch < 0x20 || unpaired) {
                        result.append("\\u").append(hex.charAt(ch >>> 12)).append(hex.charAt((ch >>> 8) & 15))
                            .append(hex.charAt((ch >>> 4) & 15)).append(hex.charAt(ch & 15));
                    } else result.append(ch);
            }
        }
        return result.append('"').toString();
    }
    static String hash(byte[] value) throws Exception {
        StringBuilder hex = new StringBuilder(); for (byte b : MessageDigest.getInstance("SHA-256").digest(value)) hex.append(String.format(Locale.ROOT, "%02x", b & 255)); return hex.toString();
    }
    static String revision(JSONObject value) throws Exception { return hash(canonical(value).getBytes(StandardCharsets.UTF_8)); }
    static JSONObject summary(JSONObject old, JSONObject next) throws Exception {
        JSONObject result = new JSONObject();
        for (String group : new String[]{"operators", "items"}) {
            Map<String, JSONObject> previous = index(old.getJSONArray(group)); JSONArray list = next.getJSONArray(group); int added = 0, changed = 0;
            for (int n = 0; n < list.length(); n++) {
                JSONObject item = list.getJSONObject(n), prior = previous.get(item.getString("id"));
                if (prior == null) added++; else { compatible(prior, item); if (!canonical(prior).equals(canonical(item))) changed++; }
            }
            result.put(group + "Added", added).put(group + "Updated", changed)
                .put(group + "Removed", previous.size() + added - list.length());
        }
        return result;
    }
    static void compatible(JSONObject old, JSONObject next) throws Exception {
        for (String field : new String[]{"kind", "structure", "operatorId", "side"}) if (!old.optString(field).equals(next.optString(field))) throw new IOException("资源操作类型已改变，请更新 APK 后再更新资源");
    }
    static JSONObject merge(JSONObject previous, JSONObject next) throws Exception {
        JSONObject result = new JSONObject().put("version", 1).put("source", "R6 Calls fixed-source data update");
        for (String group : new String[]{"operators", "items"}) {
            JSONArray merged = new JSONArray(); Map<String, JSONObject> newer = index(next.getJSONArray(group)); Set<String> seen = new HashSet<>(); JSONArray old = previous.getJSONArray(group);
            for (int n = 0; n < old.length(); n++) { JSONObject item = old.getJSONObject(n); String id = item.getString("id"); JSONObject replacement = newer.get(id); if (replacement != null) compatible(item, replacement); merged.put(replacement == null ? copy(item) : copy(replacement)); seen.add(id); }
            JSONArray fresh = next.getJSONArray(group); for (int n = 0; n < fresh.length(); n++) { JSONObject item = fresh.getJSONObject(n); if (!seen.contains(item.getString("id"))) merged.put(copy(item)); }
            if (merged.length() > (group.equals("operators") ? 256 : 2048)) throw new IOException("本地保留资源数量超出允许范围");
            result.put(group, merged);
        }
        return result;
    }
    private static long unsigned(byte[] b, int at) { return ((b[at] & 255L) << 24) | ((b[at + 1] & 255L) << 16) | ((b[at + 2] & 255L) << 8) | (b[at + 3] & 255L); }
    static void png(byte[] bytes) throws IOException {
        byte[] signature = {(byte)137,80,78,71,13,10,26,10};
        if (bytes.length < 57 || bytes.length > MAX_ICON || !Arrays.equals(signature, Arrays.copyOf(bytes,8))) throw new IOException("下载图标不是有效 PNG");
        boolean header = false, data = false, end = false; int at = 8;
        while (at + 12 <= bytes.length) {
            long size = unsigned(bytes, at); if (size > bytes.length - at - 12) throw new IOException("PNG 图标内容不完整");
            int length = (int)size; String kind = new String(bytes, at + 4, 4, StandardCharsets.US_ASCII); CRC32 crc = new CRC32(); crc.update(bytes, at + 4, length + 4);
            if (crc.getValue() != unsigned(bytes, at + 8 + length)) throw new IOException("PNG 图标校验失败");
            if (!header) {
                if (!kind.equals("IHDR") || length != 13) throw new IOException("PNG 图标缺少尺寸信息");
                long width = unsigned(bytes, at + 8), height = unsigned(bytes, at + 12);
                if (width == 0 || height == 0 || width > 2048 || height > 2048 || width * height > 4 * 1024 * 1024) throw new IOException("PNG 图标尺寸超出允许范围");
                header = true;
            } else if (kind.equals("IHDR")) throw new IOException("PNG 图标重复文件头");
            if (kind.equals("IDAT")) data = true;
            at += length + 12;
            if (kind.equals("IEND")) { if (length != 0 || at != bytes.length) throw new IOException("PNG 图标结束信息无效"); end = true; break; }
        }
        if (!header || !data || !end) throw new IOException("PNG 图标内容不完整");
    }
}
