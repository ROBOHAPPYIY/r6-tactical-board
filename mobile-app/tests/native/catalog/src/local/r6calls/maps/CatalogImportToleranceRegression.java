package local.r6calls.maps;

import android.content.Context;
import java.io.File;
import java.net.URL;
import java.net.URLConnection;
import java.net.URLStreamHandler;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Base64;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import static local.r6calls.maps.CatalogNativeRegression.*;

/** Exercise the real check/install/status sequence against isolated mutations of the captured roster. */
public final class CatalogImportToleranceRegression {
    private static final String[] FIELDS = {"subAbilities", "primaryEquipments", "secondaryEquipments"};

    private static JSONArray roster() {
        JSONArray result = new JSONArray();
        JSONArray teams = source.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items");
        for (int i = 0; i < teams.length(); i++) {
            JSONArray members = teams.getJSONObject(i).getJSONArray("operators");
            for (int n = 0; n < members.length(); n++) {
                JSONObject op = members.getJSONObject(n);
                if (!"Unknown".equals(op.getString("nickName"))) result.put(op);
            }
        }
        return result;
    }

    private static JSONObject member(String name) {
        JSONArray members = roster();
        for (int n = 0; n < members.length(); n++) {
            JSONObject op = members.getJSONObject(n);
            if (name.equals(op.getString("nickName"))) return op;
        }
        throw new AssertionError(name);
    }

    private static JSONArray teamRoster(String side) {
        JSONArray teams = source.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items");
        for (int i = 0; i < teams.length(); i++) {
            JSONObject team = teams.getJSONObject(i);
            if (side.equals(team.getString("sideId"))) return team.getJSONArray("operators");
        }
        throw new AssertionError(side);
    }

    private static void duplicateRoster(File root, File sourceFile, File scratch, JSONArray cases) throws Exception {
        source = json(sourceFile);
        Context context = new Context(new File(scratch, "duplicate-roster"), new File(root, "mobile-app/web"));
        CatalogUpdateService service = new CatalogUpdateService(context);
        JSONObject clean = checked(service);
        String original = clean.getString("revision");
        require(install(service, original).getBoolean("ok"), "Could not seed a complete directory");
        JSONObject clone = CatalogCore.copy(member("Doc")).put("unusedSiteField", true);
        teamRoster("defenders").put(clone);
        require(checked(service).getString("revision").equals(original), "Equivalent duplicate changed catalog");
        cases.put("an equivalent duplicate plus unrelated website metadata preserves the catalog revision");

        for (String side : new String[]{"defenders", "attackers"}) {
            source = json(sourceFile);
            JSONObject conflict = CatalogCore.copy(member("Doc"));
            if (side.equals("defenders")) conflict.put("ability", "E-HEAL Monitor");
            teamRoster(side).put(conflict);
            JSONObject result = req(service, "/api/catalog/check");
            require(!result.optBoolean("ok") && result.optString("error").contains("Doc"), result.toString());
            kept(new CatalogUpdateService(context), original);
            cases.put("contradictory " + side + " duplicate keeps the installed catalog across a cold start");
        }
        source = json(sourceFile);
        member("Doc").put("ability", "E-HEAL Monitor");
        JSONObject result = install(service, check(service));
        require(result.getBoolean("ok"), result.toString());
        CatalogUpdateService cold = new CatalogUpdateService(context);
        JSONObject installed = req(cold, "/api/catalog/status").getJSONObject("catalog");
        Map<String, JSONObject> items = CatalogCore.index(installed.getJSONArray("items"));
        require(items.get("ability-doc-stim-pistol").getBoolean("retired")
            && !items.get("ability-doc-e-heal-monitor").optBoolean("retired"), "Explicit rework did not preserve old placement compatibility");
        cases.put("a corrected roster installs the new main skill and keeps the previous one for historical placemarks");
    }

    private static void blankMainAbilities(File root, File sourceFile, File scratch, JSONArray cases) throws Exception {
        source = json(sourceFile);
        Context context = new Context(new File(scratch, "blank-main-abilities"), new File(root, "mobile-app/web"));
        CatalogUpdateService service = new CatalogUpdateService(context);
        require(install(service, checked(service).getString("revision")).getBoolean("ok"), "could not seed active main skills");
        member("Montagne").put("ability", "");
        member("Smoke").put("ability", "\u00a0\u3000");
        member("Doc").put("ability", "E-HEAL Monitor");
        future("Blank Main Agent");
        member("Blank Main Agent").put("ability", "\uFEFF ");
        JSONObject next = checked(service);
        require(next.getJSONObject("summary").getInt("missingLoadoutFields") == 3, next.toString());
        String revision = next.getString("revision");
        JSONObject installed = install(service, revision).getJSONObject("catalog");
        Map<String,JSONObject> items = CatalogCore.index(installed.getJSONArray("items"));
        require(!items.get("ability-montagne-le-roc-shield").optBoolean("retired"), "empty main skill removed Montagne's active skill");
        require(!items.get("ability-smoke-remote-gas-grenade").optBoolean("retired"), "blank main skill removed Smoke's active skill");
        require(!items.get("ability-doc-e-heal-monitor").optBoolean("retired") && items.get("ability-doc-stim-pistol").getBoolean("retired"),
            "blank row interfered with the explicit Doc rework");
        require(CatalogCore.index(installed.getJSONArray("operators")).containsKey("op-blank-main-agent")
            && !items.containsKey("ability-blank-main-agent-blank-main-agent-skill"), "blank new skill was inferred");
        JSONArray operators = roster();
        for (int i = 0; i < operators.length(); i++) operators.getJSONObject(i).put("ability", " ");
        JSONObject denied = req(service, "/api/catalog/check");
        require(!denied.optBoolean("ok") && denied.optString("error").contains("ability"), denied.toString());
        kept(new CatalogUpdateService(context), revision);
        cases.put("blank main ability rows preserve known active skills, allow an explicit rework, and reject an entirely blank ability column");
    }

    private static void englishIconPlaceholders(File root, File sourceFile, File scratch, JSONArray cases) throws Exception {
        source = json(sourceFile);
        zh = json(new File(root, "work/mobile-v15-live-zh.json"));
        JSONObject labels = zh.getJSONObject("stratItems");
        labels.put("Doc", "医生原译名").put("Le Roc Shield", "主盾原译名");
        Context context = new Context(new File(scratch, "icon-English-placeholder"), new File(root, "mobile-app/web"));
        CatalogUpdateService service = new CatalogUpdateService(context);
        require(install(service, checked(service).getString("revision")).getBoolean("ok"), "could not seed Chinese labels");
        labels.put("Doc", " dOC ").put("Le Roc Shield", "LE  ROC SHIELD").put("Ash", "艾什正式新译名");
        JSONObject patch = checked(service);
        require(patch.getJSONObject("summary").getInt("ignoredIconLabels") == 2, patch.toString());
        require(install(service, patch.getString("revision")).getBoolean("ok"), "healthy labels could not install");
        CatalogUpdateService cold = new CatalogUpdateService(context);
        JSONObject active = req(cold, "/api/catalog/status").getJSONObject("catalog");
        Map<String,JSONObject> operators = CatalogCore.index(active.getJSONArray("operators"));
        Map<String,JSONObject> icons = CatalogCore.index(active.getJSONArray("items"));
        require("医生原译名".equals(operators.get("op-doc").getString("nameZh"))
            && "医生原译名".equals(icons.get("operator-doc").getString("nameZh"))
            && "主盾原译名".equals(icons.get("ability-montagne-le-roc-shield").getString("nameZh"))
            && "艾什正式新译名".equals(operators.get("op-ash").getString("nameZh")), "English placeholders replaced saved Chinese labels");
        labels.put("Doc", "Doc Operator");
        JSONObject aliasPatch = checked(cold);
        JSONObject alias = install(cold, aliasPatch.getString("revision")).getJSONObject("catalog");
        require("Doc Operator".equals(CatalogCore.index(alias.getJSONArray("operators")).get("op-doc").getString("nameZh")),
            "non-placeholder label did not update");
        cases.put("English icon placeholders preserve cached Chinese through a restart while valid labels, including a distinct English alias, update");
    }

    private static final String PRIMARY_GEAR = "equipment-attack-retained-primary-gear";
    private static final String SECONDARY_GEAR = "equipment-attack-retained-secondary-gear";
    private static final String OLD_GEAR = "equipment-attack-historical-gear";
    private static final String DEFENSE_GEAR = "equipment-defense-retained-primary-gear";
    private static final String DEFENSE_ONLY_GEAR = "equipment-defense-retired-defense-fixture";
    private static String unavailableEquipmentPath;
    private static String replacementEquipmentPath;
    private static byte[] replacementEquipment;

    private static boolean selectable(Map<String, JSONObject> items, String id) {
        JSONObject item = items.get(id);
        return item != null && !item.optBoolean("retired");
    }

    private static void environmentUpdates(File root, File sourceFile, File scratch, JSONArray cases) throws Exception {
        source = json(sourceFile);
        Context ctx = new Context(new File(scratch, "environment"), new File(root, "mobile-app/web"));
        CatalogUpdateService service = new CatalogUpdateService(ctx);
        require(install(service, checked(service).getString("revision")).getBoolean("ok"), "baseline");
        JSONObject doc = member("Doc"), smoke = member("Smoke");
        JSONArray original = new JSONArray(doc.getJSONArray("environment").toString());
        String name = "Observation Door", id = "environment-defense-observation-door";
        doc.getJSONArray("environment").put(name); smoke.getJSONArray("environment").put(name);
        member("Ash").getJSONArray("environment").put(name);
        JSONObject offer = checked(service);
        Map<String, JSONObject> added = CatalogCore.index(offer.getJSONObject("summary").getJSONObject("changes").getJSONArray("equipmentAdded"));
        require(added.containsKey(id) && added.containsKey("environment-attack-observation-door") && added.size()==2, "missing scene offer");
        JSONObject installed = install(service, offer.getString("revision"));
        require(installed.optBoolean("ok"), installed.optString("error"));
        service = new CatalogUpdateService(ctx);
        Map<String, JSONObject> items = CatalogCore.index(req(service, "/api/catalog/status").getJSONObject("catalog").getJSONArray("items"));
        require(items.get(id).getString("icon").startsWith("data:image/png;base64,") && !items.get(id).has("structure"), "point marker unavailable");
        require("reinforce".equals(items.get("structure-reinforce").getString("structure")), "legacy line template");
        cases.put("A new environment PNG for both sides appears once per side, installs and cold reopens beside the legacy two-point structures.");
        smoke.put("environment", original);
        require(!checked(service).getBoolean("update"), "other operator still lists scene");
        doc.remove("environment");
        require(!checked(service).getBoolean("update"), "missing field retired scene");
        doc.put("environment", original);
        JSONObject gone = checked(service);
        require(CatalogCore.index(gone.getJSONObject("summary").getJSONObject("changes").getJSONArray("equipmentRetired")).containsKey(id), "missing retirement");
        require(install(service, gone.getString("revision")).getBoolean("ok"), "retire");
        items = CatalogCore.index(req(new CatalogUpdateService(ctx), "/api/catalog/status").getJSONObject("catalog").getJSONArray("items"));
        require(items.get(id).optBoolean("retired") && !items.get("environment-attack-observation-door").optBoolean("retired"), "side isolation");
        cases.put("Missing environment lists preserve the last known marker; complete removal retires only that side and preserves its saved-plan renderer.");
    }

    private static void equipmentOmissions(File root, File sourceFile, File scratch, JSONArray cases) throws Exception {
        source = json(sourceFile);
        zh = json(new File(root, "work/mobile-v15-live-zh.json"));
        future("Gear Keeper Fixture");
        JSONObject keeper = member("Gear Keeper Fixture");
        keeper.put("primaryEquipments", new JSONArray().put("Retained Primary Gear").put("Historical Gear"));
        keeper.put("secondaryEquipments", new JSONArray().put("Retained Secondary Gear"));
        JSONObject defender = member("Smoke");
        JSONArray defenseGear = defender.getJSONArray("primaryEquipments");
        JSONArray sharedDefenseGear = new JSONArray(defenseGear.toString()).put("Retained Primary Gear");
        defender.put("primaryEquipments", new JSONArray(sharedDefenseGear.toString()).put("Retired Defense Fixture"));
        Context context = new Context(new File(scratch, "equipment-omissions"), new File(root, "mobile-app/web"));
        CatalogUpdateService service = new CatalogUpdateService(context);
        require(install(service, checked(service).getString("revision")).getBoolean("ok"), "could not seed equipment");
        keeper.put("primaryEquipments", new JSONArray().put("Retained Primary Gear"));
        String seed = checked(service).getString("revision");
        require(install(service, seed).getBoolean("ok"), "could not retire historical equipment");

        keeper.remove("primaryEquipments");
        keeper.put("secondaryEquipments", JSONObject.NULL);
        JSONObject omissionsOnly = checked(service);
        require(!omissionsOnly.getBoolean("update") && seed.equals(omissionsOnly.getString("revision")),
                "missing equipment fields alone changed the installed catalog: " + omissionsOnly);
        require(omissionsOnly.getJSONObject("summary").getInt("missingLoadoutFields") == 2,
                "missing equipment fields were not reported");

        defender.put("primaryEquipments", sharedDefenseGear);
        future("Healthy Gear Fixture");
        unavailableEquipmentPath = CatalogCore.iconPath("equipments", "Retained Secondary Gear");
        replacementEquipmentPath = CatalogCore.iconPath("equipments", "Retained Primary Gear");
        replacementEquipment = ResourceV17Regression.image(0xffdd6622);
        JSONObject patch;
        try {
            patch = req(service, "/api/catalog/check?deep=1");
        } finally {
            unavailableEquipmentPath = null;
            replacementEquipmentPath = null;
        }
        require(patch.getBoolean("ok") && patch.getBoolean("update"), "unlisted picture blocked the healthy update: " + patch);
        require(install(service, patch.getString("revision")).getBoolean("ok"), "partial equipment update could not install");
        CatalogUpdateService cold = new CatalogUpdateService(context);
        Map<String, JSONObject> items = CatalogCore.index(req(cold, "/api/catalog/status").getJSONObject("catalog").getJSONArray("items"));
        require(selectable(items, PRIMARY_GEAR) && selectable(items, SECONDARY_GEAR), "omission retired active gear");
        require(!selectable(items, OLD_GEAR) && items.containsKey(OLD_GEAR), "omission reactivated historical gear");
        require(!selectable(items, DEFENSE_ONLY_GEAR) && items.containsKey(DEFENSE_ONLY_GEAR), "one faction protected another faction's gear");
        require(items.get(PRIMARY_GEAR).getString("icon").equals("data:image/png;base64," + Base64.getEncoder().encodeToString(png))
                && items.get(DEFENSE_GEAR).getString("icon").equals("data:image/png;base64," + Base64.getEncoder().encodeToString(replacementEquipment)),
                "retained and current images at one path were mixed");
        require(selectable(items, "equipment-attack-healthy-gear-fixture-gear"), "healthy equipment was not imported");

        // The complete roster and a translation change arrive before the next deep check.
        keeper.put("primaryEquipments", new JSONArray().put("Retained Primary Gear"));
        keeper.put("secondaryEquipments", new JSONArray().put("Retained Secondary Gear"));
        zh.getJSONObject("stratItems").put("Ash", "共享装备恢复阶段译名");
        JSONObject complete = checked(cold);
        require(complete.getBoolean("update"), "valid translation did not offer an update");
        int requestsBeforeInstall = calls;
        JSONObject quickInstall = install(cold, complete.getString("revision"));
        require(quickInstall.getBoolean("ok") && requestsBeforeInstall == calls,
                "metadata-only install should continue to reuse both local images");
        cold = new CatalogUpdateService(context);
        JSONObject quickStatus = req(cold, "/api/catalog/status").getJSONObject("catalog");
        items = CatalogCore.index(quickStatus.getJSONArray("items"));
        String oldPng = "data:image/png;base64," + Base64.getEncoder().encodeToString(png);
        String latestPng = "data:image/png;base64," + Base64.getEncoder().encodeToString(replacementEquipment);
        boolean attackMatched = items.get(PRIMARY_GEAR).getString("icon").equals(oldPng);
        boolean defenseMatched = items.get(DEFENSE_GEAR).getString("icon").equals(latestPng);
        require(attackMatched && defenseMatched, "quick install mixed retained image bytes: attackMatched="
                + attackMatched + ", defenseMatched=" + defenseMatched);
        require("共享装备恢复阶段译名".equals(CatalogCore.index(quickStatus.getJSONArray("operators")).get("op-ash").getString("nameZh")),
                "valid translation lost while preserving shared gear");

        replacementEquipmentPath = CatalogCore.iconPath("equipments", "Retained Primary Gear");
        try {
            JSONObject deep = req(cold, "/api/catalog/check?deep=1");
            require(deep.getBoolean("ok") && deep.getBoolean("update"), "source sync did not reconcile the old image");
            JSONObject synced = install(cold, deep.getString("revision")).getJSONObject("catalog");
            items = CatalogCore.index(synced.getJSONArray("items"));
            require(items.get(PRIMARY_GEAR).getString("icon").equals(latestPng)
                    && items.get(DEFENSE_GEAR).getString("icon").equals(latestPng), "deep check did not converge on the verified source image");
        } finally {
            replacementEquipmentPath = null;
        }
        cases.put("ordinary install after a partial equipment recovery keeps separate local bytes without requests; deep check reconciles the shared path");

        keeper.put("primaryEquipments", new JSONArray());
        keeper.put("secondaryEquipments", new JSONArray());
        JSONObject cleared = install(cold, checked(cold).getString("revision"));
        items = CatalogCore.index(cleared.getJSONObject("catalog").getJSONArray("items"));
        require(items.get(PRIMARY_GEAR).getBoolean("retired") && items.get(SECONDARY_GEAR).getBoolean("retired"),
                "explicitly cleared equipment should be historical");
        cases.put("missing and null equipment fields retain same-side active icons, preserve the revision on omission alone, and allow healthy updates and explicit retirement");
    }

    private static JSONObject checked(CatalogUpdateService service) throws Exception {
        JSONObject response = req(service, "/api/catalog/check");
        require(response.optBoolean("ok"), response.toString());
        return response;
    }

    private static void warnings(JSONObject response, int labels, int loadouts) {
        JSONObject counts = response.getJSONObject("summary");
        require(counts.getInt("ignoredIconLabels") == labels && counts.getInt("missingLoadoutFields") == loadouts, counts.toString());
    }

    private static JSONObject camera(JSONObject response) throws Exception {
        return CatalogCore.index(response.getJSONObject("catalog").getJSONArray("items")).get("equipment-defense-camera");
    }

    private static void cameraUpdates(File root, File scratch, JSONArray rows) throws Exception {
        File captured = new File(root, "work/catalog-upgrade-cache");
        File target = new File(scratch, "camera-upgrade/catalog-updates");
        Files.createDirectories(target.toPath());
        String generation = json(new File(captured, "active.json")).getJSONObject("active").getString("file");
        for (String file : new String[]{"active.json", generation})
            Files.copy(new File(captured, file).toPath(), new File(target, file).toPath());
        Context context = new Context(target.getParentFile(), new File(root, "mobile-app/web"));
        CatalogUpdateService service = new CatalogUpdateService(context);
        File pointer = new File(target, "active.json"), data = new File(target, generation);
        JSONObject oldManifest = json(pointer);
        String pointerHash = UpdateCore.hash(pointer), dataHash = UpdateCore.hash(data);
        JSONObject legacy = json(data), oldCamera = camera(legacy);
        require("固定摄像头".equals(oldCamera.getString("nameZh")), "legacy camera fixture missing");
        int beforeOpen = calls;
        JSONObject previous = req(service, "/api/catalog/status");
        JSONObject expected = CatalogCore.copy(oldCamera).put("name", "Watch Camera").put("nameZh", "监控摄像头");
        require(CatalogCore.canonical(expected).equals(CatalogCore.canonical(camera(previous))) &&
                previous.getString("revision").equals(oldManifest.getJSONObject("active").getString("revision")) &&
                calls == beforeOpen && pointerHash.equals(UpdateCore.hash(pointer)) && dataHash.equals(UpdateCore.hash(data)),
                "offline display migration modified the old checkpoint or requested the network");
        rows.put("upgrading an actual pre-v45 installed generation corrects its synthetic camera name offline while preserving its checkpoint and every stored byte");
        JSONObject labels = zh.getJSONObject("stratItems");
        Object upstream = labels.get("Watch Camera");
        require("监控摄像头".equals(upstream), "unexpected captured interaction translation");
        labels.put("Watch Camera", "　");
        JSONObject malformed = checked(service);
        warnings(malformed, 1, 0);
        labels.put("Watch Camera", upstream);
        JSONObject update = checked(service), counts = update.getJSONObject("summary");
        require(malformed.getString("revision").equals(update.getString("revision")), "malformed interaction label displaced valid offline translation");
        require(update.getBoolean("update") && counts.getInt("itemsUpdated") == 1, counts.toString());
        for (String key : new String[]{"itemsAdded", "itemsRemoved", "operatorsAdded", "operatorsRemoved", "operatorsUpdated"})
            require(counts.getInt(key) == 0, counts.toString());
        int beforeInstall = calls;
        JSONObject installed = camera(install(service, update.getString("revision")));
        require(CatalogCore.canonical(expected).equals(CatalogCore.canonical(installed)) && calls == beforeInstall, "camera rename changed other properties or fetched an image");
        service = new CatalogUpdateService(context);
        JSONObject reopened = camera(req(service, "/api/catalog/status"));
        require(CatalogCore.canonical(reopened).equals(CatalogCore.canonical(installed)) && calls == beforeInstall, "offline camera name or icon changed after restart");
        rows.put("the real legacy camera cache gains only the Watch Camera translation, reuses its exact image and stable ID, and cold reopens without network");
        require(!checked(service).getBoolean("update"), "unchanged camera translation repeated an update");
        labels.remove("Watch Camera");
        require(!checked(service).getBoolean("update"), "missing key displaced the last installed camera label");
        labels.put("Watch Camera", "季中监控镜头");
        JSONObject future = checked(service);
        require(future.getJSONObject("summary").getInt("itemsUpdated") == 1 &&
                "季中监控镜头".equals(camera(install(service, future.getString("revision"))).getString("nameZh")), "later source correction required another APK");
        rows.put("blank and missing interaction labels preserve the last valid translation, while a new source correction triggers one ordinary resource update");
        labels.put("Watch Camera", "固定摄像头");
        install(service, checked(service).getString("revision")).getJSONObject("catalog");
        JSONObject reverted = camera(req(new CatalogUpdateService(context), "/api/catalog/status"));
        require("Watch Camera".equals(reverted.getString("name")) && "固定摄像头".equals(reverted.getString("nameZh")),
                "a deliberate later source translation was incorrectly migrated as historical");
        labels.put("Watch Camera", upstream);
        rows.put("an explicit future upstream return to the historical Chinese wording remains authoritative after cold restart");

        // Write an independently valid old-format cache with a different, previously downloaded Chinese label.
        String customLabel = "历史有效译名";
        camera(legacy).put("nameZh", customLabel);
        JSONObject descriptors = legacy.getJSONObject("descriptors");
        CatalogCore.index(descriptors.getJSONArray("items")).get("equipment-defense-camera").put("nameZh", customLabel);
        File customDir = new File(scratch, "camera-custom/catalog-updates");
        Files.createDirectories(customDir.toPath());
        File customData = new File(customDir, generation);
        Files.write(customData.toPath(), legacy.toString().getBytes(StandardCharsets.UTF_8));
        oldManifest.getJSONObject("active").put("bytes", customData.length()).put("sha256", UpdateCore.hash(customData))
                .put("revision", CatalogCore.revision(descriptors));
        Files.write(new File(customDir, "active.json").toPath(), oldManifest.toString().getBytes(StandardCharsets.UTF_8));
        Context customContext = new Context(customDir.getParentFile(), new File(root, "mobile-app/web"));
        require(customLabel.equals(camera(req(new CatalogUpdateService(customContext), "/api/catalog/status")).getString("nameZh")),
                "an alternate old-generation translation was lost on offline upgrade");
        rows.put("other valid Chinese translations in old-format downloaded catalogs survive an offline APK upgrade");
    }

    public static void main(String[] args) throws Exception {
        File root = new File(args[0]);
        File sourceFile = new File(root, "work/mobile-v15-live-strat.json");
        source = json(sourceFile);
        zh = json(new File(root, "work/mobile-v15-live-zh.json"));
        JSONObject fixture = json(new File(root, "work/mobile-v15-live-installed-catalog.json"));
        String url = fixture.getJSONObject("catalog").getJSONArray("items").getJSONObject(0).getString("icon");
        png = Base64.getDecoder().decode(url.substring("data:image/png;base64,".length()));
        URL.setURLStreamHandlerFactory(protocol -> !"https".equals(protocol) ? null : new URLStreamHandler() {
            protected URLConnection openConnection(URL requested) {
                return new Connection(requested) {
                    {
                        if (requested.getPath().equals(replacementEquipmentPath)) body = replacementEquipment;
                    }
                    @Override public int getResponseCode() {
                        return requested.getPath().equals(unavailableEquipmentPath) ? 404 : super.getResponseCode();
                    }
                };
            }
        });
        Context ctx = new Context(new File(args[1], "import-tolerance"), new File(root, "mobile-app/web"));
        CatalogUpdateService service = new CatalogUpdateService(ctx);
        JSONArray rows = new JSONArray();
        cameraUpdates(root, new File(args[1]), rows);
        warnings(checked(service), 0, 0);
        rows.put("clean captured roster and language catalog report zero import omissions");

        future("Future Echo");
        JSONObject labels = zh.getJSONObject("stratItems");
        labels.put("Future Echo", "新干员译名").put("Future Echo Skill", "新技能译名");
        install(service, checked(service).getString("revision")).getJSONObject("catalog");
        service = new CatalogUpdateService(ctx);
        future("Empty Label Agent");
        labels.put("Future Echo", JSONObject.NULL).put("Future Echo Skill", "　 ");
        labels.put("Empty Label Agent", "").put("Empty Label Agent Skill", 7);
        labels.put("Empty Label Agent Sub", new String(new char[241]).replace('\0', 'A'));
        labels.put("Empty Label Agent Gear", "bad\nname");
        member("Doc").put("ability", "E-HEAL Monitor");
        member("Montagne").put("subAbilities", JSONObject.NULL);
        member("Montagne").remove("ability");
        member("Smoke").put("ability", JSONObject.NULL);
        member("Doc").remove("subAbilities");
        member("Doc").put("secondaryEquipments", JSONObject.NULL);
        member("Empty Label Agent").remove("primaryEquipments");
        member("Empty Label Agent").put("secondaryEquipments", new JSONArray().put("Empty Label Agent Gear"));
        JSONObject changed = checked(service);
        warnings(changed, 6, 6);
        String revision = changed.getString("revision");
        JSONObject catalog = install(service, revision).getJSONObject("catalog");
        Map<String,JSONObject> ops = CatalogCore.index(catalog.getJSONArray("operators"));
        Map<String,JSONObject> items = CatalogCore.index(catalog.getJSONArray("items"));
        require("新干员译名".equals(ops.get("op-future-echo").getString("nameZh")) &&
                "新干员译名".equals(items.get("operator-future-echo").getString("nameZh")) &&
                "新技能译名".equals(items.get("ability-future-echo-future-echo-skill").getString("nameZh")), "lost last installed labels");
        rows.put("JSON null and whitespace labels retain last installed operator, avatar and skill translations after process recreation");
        require("Empty Label Agent".equals(ops.get("op-empty-label-agent").getString("nameZh")) &&
                "Empty Label Agent Skill".equals(items.get("ability-empty-label-agent-empty-label-agent-skill").getString("nameZh")) &&
                "Empty Label Agent Sub".equals(items.get("ability-empty-label-agent-empty-label-agent-sub").getString("nameZh")) &&
                "Empty Label Agent Gear".equals(items.get("equipment-attack-empty-label-agent-gear").getString("nameZh")), "invalid labels entered new assets");
        rows.put("empty, wrong-type and oversized new labels use the original names; repeated use of an invalid key is counted once");
        require(items.get("ability-doc-stim-pistol").getBoolean("retired") &&
                !items.get("ability-doc-e-heal-monitor").optBoolean("retired"), "Doc rework was lost");
        rows.put("partial loadouts import alongside a Doc rework, keeping the previous main skill historical and the replacement active");
        require(!items.get("ability-montagne-le-roc-shield").optBoolean("retired")
            && !items.get("ability-smoke-remote-gas-grenade").optBoolean("retired"),
            "missing key or JSON null hid an already active main skill");
        rows.put("a missing Montagne main skill and explicit null Smoke main skill keep their last active icons while an explicit main skill replaces Doc's old icon");
        require(!items.get("ability-montagne-undeployed-shield").optBoolean("retired")
            && !items.get("ability-montagne-deployed-shield").optBoolean("retired"), "missing Montagne secondary skills were hidden");
        member("Montagne").put("subAbilities", new JSONArray());
        JSONObject explicitRemoval = checked(service);
        require(explicitRemoval.getBoolean("update") && explicitRemoval.getJSONObject("summary").getInt("itemsRemoved") == 2,
            "an explicit empty secondary ability list failed to retire Montagne's previous skill");
        member("Montagne").put("subAbilities", JSONObject.NULL);
        rows.put("a missing secondary ability list keeps both Montagne skills during a Doc rework; an explicit empty list retires both");
        JSONObject unchanged = checked(service);
        warnings(unchanged, 6, 6);
        require(!unchanged.getBoolean("update"), "warning fields changed resource revision");
        rows.put("identical sparse data is idempotent and warning counts never enter the revision digest");
        for (String blank : new String[]{"\u00A0","\u3000","\uFEFF"}) {
            labels.put("Future Echo", blank);
            unchanged = checked(service);
            warnings(unchanged, 6, 6);
            require(!unchanged.getBoolean("update"), "blank label replaced the installed translation");
        }
        rows.put("isolated NBSP, full-width whitespace and BOM cannot replace a previously downloaded translation");

        for (String field : FIELDS) {
            source = json(sourceFile);
            JSONArray members = roster();
            for (int i = 0; i < members.length(); i++) {
                if (i % 2 == 0) members.getJSONObject(i).remove(field);
                else members.getJSONObject(i).put(field, JSONObject.NULL);
            }
            JSONObject rejected = req(service, "/api/catalog/check");
            require(!rejected.optBoolean("ok") && rejected.getString("error").contains(field), rejected.toString());
            kept(new CatalogUpdateService(ctx), revision);
            rows.put("whole-roster missing or null " + field + " rejects only the candidate and preserves the installed generation");
            for (int i = 0; i < members.length(); i++) members.getJSONObject(i).put(field, new JSONArray());
            JSONObject explicit = checked(service);
            require(explicit.getJSONObject("summary").getInt("missingLoadoutFields") == 0, explicit.toString());
            rows.put("whole-roster explicit empty " + field + " is accepted as provided");
        }
        source = json(sourceFile);
        member("Doc").put("subAbilities", "new schema");
        require(!req(service, "/api/catalog/check").optBoolean("ok"), "wrong array type accepted");
        kept(service, revision);
        rows.put("an unexpected non-null array type remains a schema error and preserves the last committed catalog");
        JSONArray oversized = new JSONArray();
        for (int n = 0; n < 65; n++) oversized.put("Repeated ability");
        member("Doc").put("subAbilities", oversized);
        require(req(service, "/api/catalog/check").getString("error").contains("数量异常"), "65 subabilities were accepted");
        JSONArray team = source.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items").getJSONObject(0).getJSONArray("operators");
        while (team.length() < 257) team.put(team.getJSONObject(0));
        require(req(service, "/api/catalog/check").getString("error").contains("干员数量超出"), "257 operators were accepted");
        kept(service, revision);
        rows.put("roster and loadout size limits reject malformed catalogs while the previous generation stays available");
        source = json(sourceFile);
        member("Doc").put("ability", "E-HEAL Monitor");
        member("Montagne").put("subAbilities", new JSONArray());
        JSONObject removal = checked(service);
        String removedRevision = removal.getString("revision");
        JSONObject installedRemoval = install(service, removedRevision).getJSONObject("catalog");
        Map<String,JSONObject> historical = CatalogCore.index(installedRemoval.getJSONArray("items"));
        require(historical.get("ability-montagne-deployed-shield").getBoolean("retired")
            && historical.get("ability-montagne-undeployed-shield").getBoolean("retired"), "explicitly removed skills were not historical");
        service = new CatalogUpdateService(ctx);
        member("Montagne").remove("subAbilities");
        JSONObject absentAfterRemoval = checked(service);
        require(!absentAfterRemoval.getBoolean("update") && removedRevision.equals(absentAfterRemoval.getString("revision")),
            "missing data unexpectedly revived an already retired skill");
        kept(service, removedRevision);
        rows.put("explicit secondary ability removal keeps both old icons historical, and later omission cannot revive either after cold reopen");
        future("No Main Agent");
        member("No Main Agent").remove("ability");
        member("Doc").put("ability", JSONObject.NULL);
        JSONObject noMain = checked(service);
        JSONObject active = install(service, noMain.getString("revision")).getJSONObject("catalog");
        Map<String,JSONObject> roster = CatalogCore.index(active.getJSONArray("operators"));
        Map<String,JSONObject> known = CatalogCore.index(active.getJSONArray("items"));
        require(roster.containsKey("op-no-main-agent") && !known.containsKey("ability-no-main-agent-no-main-agent-skill"),
            "new operator without a main skill gained an inferred one");
        require(known.get("ability-doc-stim-pistol").getBoolean("retired") && !known.get("ability-doc-e-heal-monitor").optBoolean("retired"),
            "missing main skill restored a retired Doc icon");
        rows.put("new operator without a main skill stays valid, and a known reworked operator keeps only their active main skill when the source later omits it");
        String previousRevision = noMain.getString("revision");
        source = json(sourceFile);
        JSONArray operators = roster();
        for (int i = 0; i < operators.length(); i++) {
            JSONObject operator = operators.getJSONObject(i);
            Object prior = operator.remove("ability");
            if (prior != null && prior != JSONObject.NULL) operator.put("mainAbility", prior);
        }
        JSONObject renamed = req(service, "/api/catalog/check");
        require(!renamed.optBoolean("ok") && renamed.getString("error").contains("ability"), renamed.toString());
        kept(new CatalogUpdateService(ctx), previousRevision);
        rows.put("a renamed main ability column rejects a candidate and retains the last installed catalog across cold reopen");
        for (int i = 0; i < operators.length(); i += 2) operators.getJSONObject(i).put("ability", JSONObject.NULL);
        JSONObject allNull = req(service, "/api/catalog/check");
        require(!allNull.optBoolean("ok") && allNull.getString("error").contains("ability"), allNull.toString());
        kept(service, previousRevision);
        rows.put("a roster with only absent or null main ability values rejects the candidate, while isolated omissions remain supported");
        for (String sourceSide : new String[]{"attackers", "defenders"}) {
            String label = sourceSide.equals("attackers") ? "进攻方" : "防守方";
            String knownId = sourceSide.equals("attackers") ? "op-ash" : "op-doc";
            for (boolean placeholderOnly : new boolean[]{false, true}) {
                source = json(sourceFile);
                JSONArray teams = source.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items");
                JSONArray broken = new JSONArray();
                if (placeholderOnly) broken.put(new JSONObject().put("nickName", "Unknown"));
                for (int i = 0; i < teams.length(); i++) {
                    JSONObject group = teams.getJSONObject(i);
                    if (sourceSide.equals(group.getString("sideId"))) group.put("operators", broken);
                }
                JSONObject rejected = req(service, "/api/catalog/check");
                require(!rejected.optBoolean("ok") && rejected.getString("error").contains(label), rejected.toString());
                CatalogUpdateService cold = new CatalogUpdateService(ctx);
                kept(cold, previousRevision);
                JSONObject after = req(cold, "/api/catalog/status").getJSONObject("catalog");
                JSONObject retained = CatalogCore.index(after.getJSONArray("operators")).get(knownId);
                require(retained != null && !retained.optBoolean("retired"), "Playable operator lost after rejected update");
                source = json(sourceFile);
                checked(cold);
                rows.put(sourceSide + (placeholderOnly ? " placeholder-only" : " empty")
                    + " roster rejects the candidate, keeps playable operators across a cold reopen and allows a clean retry");
            }
        }
        duplicateRoster(root, sourceFile, new File(args[1]), rows);
        blankMainAbilities(root, sourceFile, new File(args[1]), rows);
        englishIconPlaceholders(root, sourceFile, new File(args[1]), rows);
        environmentUpdates(root, sourceFile, new File(args[1]), rows);
        equipmentOmissions(root, sourceFile, new File(args[1]), rows);
        JSONObject report = new JSONObject().put("pass", true).put("cases", rows)
            .put("scope", "Real catalog service, JVM Android/HTTPS doubles, captured source documents, check/install/cold reopen");
        Files.write(new File(root, "work/mobile-catalog-import-tolerance.json").toPath(),report.toString(2).getBytes(StandardCharsets.UTF_8));
        System.out.println(report);
    }
}
