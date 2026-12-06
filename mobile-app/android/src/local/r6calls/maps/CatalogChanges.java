package local.r6calls.maps;

import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/** What the selected candidate will change in the active library. History stays available to saved plans. */
final class CatalogChanges {
    static boolean hasEntries(JSONObject changes) {
        if (changes == null) return false;
        boolean found = false;
        for (String key : new String[]{"operatorsAdded", "operatorsRetired", "skillsChanged", "avatarsChanged", "equipmentAdded", "equipmentRetired", "otherImagesChanged", "namesChanged"}) {
            JSONArray rows = changes.optJSONArray(key);
            if (rows == null || rows.length() > 2304) return false;
            if (rows.length() > 0) found = true;
        }
        return found;
    }

    private final JSONArray operatorsAdded = new JSONArray(), operatorsRetired = new JSONArray();
    private final JSONArray skillsChanged = new JSONArray(), avatarsChanged = new JSONArray();
    private final JSONArray equipmentAdded = new JSONArray(), equipmentRetired = new JSONArray();
    private final JSONArray otherImagesChanged = new JSONArray(), namesChanged = new JSONArray();

    static JSONObject describe(JSONObject before, JSONObject next, CatalogQuickImages checked, boolean update) throws Exception {
        CatalogChanges changes = new CatalogChanges();
        if (update) changes.compare(before, next, checked);
        return new JSONObject().put("operatorsAdded", changes.operatorsAdded).put("operatorsRetired", changes.operatorsRetired)
                .put("skillsChanged", changes.skillsChanged).put("avatarsChanged", changes.avatarsChanged)
                .put("equipmentAdded", changes.equipmentAdded).put("equipmentRetired", changes.equipmentRetired)
                .put("otherImagesChanged", changes.otherImagesChanged).put("namesChanged", changes.namesChanged);
    }

    private static JSONObject reference(JSONObject item) throws Exception {
        JSONObject ref = new JSONObject().put("id", item.getString("id")).put("name", item.getString("name"))
                .put("nameZh", item.getString("nameZh")).put("side", item.getString("side"));
        if ("ability".equals(item.optString("kind"))) ref.put("subAbility", item.optBoolean("subAbility"));
        return ref;
    }

    private void compareExisting(JSONObject old, JSONObject next, CatalogQuickImages checked, JSONArray changedImages) throws Exception {
        if (!old.getString("name").equals(next.getString("name")) || !old.getString("nameZh").equals(next.getString("nameZh"))) {
            namesChanged.put(new JSONObject().put("before", reference(old)).put("after", reference(next)));
        }
        String hash = next.optString("iconSha256"), prior = old.optString("iconSha256");
        String path = next.getString("iconPath");
        if (!path.equals(old.getString("iconPath"))) {
            if (hash.isEmpty() || prior.isEmpty()) changedImages.put(reference(next).put("sourceChanged", true));
            else if (!hash.equals(prior)) changedImages.put(reference(next));
            return;
        }
        // First-time pinning of an unchanged PNG and repair of an already pinned PNG are not upstream replacements.
        if (!hash.isEmpty() && !hash.equals(prior) && hash.equals(checked.pendingHash(path))) changedImages.put(reference(next));
    }

    private void compare(JSONObject before, JSONObject next, CatalogQuickImages checked) throws Exception {
        Map<String, JSONObject> priorItems = CatalogCore.index(before.getJSONArray("items"));
        Map<String, JSONArray> gained = new HashMap<>(), lost = new HashMap<>();
        JSONArray items = next.getJSONArray("items");
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i), old = priorItems.remove(item.getString("id"));
            String kind = item.getString("kind");
            if ("operator".equals(kind)) continue; // The operator card and placeable avatar represent one change.
            if ("ability".equals(kind)) {
                if (old == null || old.optBoolean("subAbility") != item.optBoolean("subAbility")) {
                    addSkill(gained, item);
                    if (old != null) addSkill(lost, old);
                }
            } else if (old == null) equipmentAdded.put(reference(item));
            if (old != null) compareExisting(old, item, checked, otherImagesChanged);
        }
        // Follow the installed order for removals; keep the source order for additions and replacements.
        JSONArray oldItems = before.getJSONArray("items");
        for (int i = 0; i < oldItems.length(); i++) {
            JSONObject item = oldItems.getJSONObject(i);
            if (!priorItems.containsKey(item.getString("id"))) continue;
            String kind = item.getString("kind");
            if ("ability".equals(kind)) addSkill(lost, item);
            else if (!"operator".equals(kind)) equipmentRetired.put(reference(item));
        }
        JSONArray oldOperators = before.getJSONArray("operators"), operators = next.getJSONArray("operators");
        Map<String, JSONObject> priorOps = CatalogCore.index(oldOperators);
        for (int i = 0; i < operators.length(); i++) {
            JSONObject op = operators.getJSONObject(i);
            String id = op.getString("id");
            JSONObject old = priorOps.remove(id);
            if (old == null) {
                operatorsAdded.put(reference(op).put("abilities", gained.getOrDefault(id, new JSONArray())));
            } else {
                if (gained.containsKey(id) || lost.containsKey(id)) {
                    skillsChanged.put(new JSONObject().put("operator", reference(op))
                            .put("added", gained.getOrDefault(id, new JSONArray())).put("removed", lost.getOrDefault(id, new JSONArray())));
                }
                compareExisting(old, op, checked, avatarsChanged);
            }
        }
        for (int i = 0; i < oldOperators.length(); i++) {
            JSONObject old = oldOperators.getJSONObject(i);
            if (priorOps.containsKey(old.getString("id"))) operatorsRetired.put(reference(old));
        }
    }

    private static void addSkill(Map<String, JSONArray> skills, JSONObject item) throws Exception {
        skills.computeIfAbsent(item.getString("operatorId"), unused -> new JSONArray()).put(reference(item));
    }
}
