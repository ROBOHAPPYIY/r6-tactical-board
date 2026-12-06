package local.r6calls.maps;

import android.content.Context;
import android.net.Uri;
import android.util.AtomicFile;
import android.webkit.WebResourceResponse;
import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;
import static local.r6calls.maps.NativeUpdateRegression.*;

final class MapHistoryRegression {
    static JSONObject list(MapUpdateService service, String id) throws Exception {
        return request(service, "/api/maps/versions?id=" + id);
    }
    static String token(JSONObject version) throws Exception {
        return "&revision=" + version.getLong("revision") + "&sha256=" + version.getString("sha256");
    }
    static String change(String id, JSONObject to, JSONObject from) throws Exception {
        return "/api/maps/select?id=" + id + token(to) + "&fromRevision=" + from.getLong("revision") + "&fromSha256=" + from.getString("sha256");
    }
    static WebResourceResponse route(MapUpdateService service, String path) {
        return service.handle(Uri.parse("https://appassets.androidplatform.net" + path), false);
    }
    static int code(MapUpdateService service, String path) throws Exception {
        WebResourceResponse response = route(service, path);
        response.data.close();
        return response.statusCode;
    }
    static void prepare(MapUpdateService service, String id, int revision) throws Exception {
        JSONObject row = new JSONObject().put("id", id).put("name", id).put("revision", revision)
            .put("minFloorNumber", 1).put("maxFloorNumber", 2).put("scaleFactor", 1);
        remoteMetadata = new JSONObject().put("maps", new JSONArray().put(row)).toString();
        remoteSvg = SVG.replace("M0 0h10", "M0 0h" + revision).getBytes(StandardCharsets.UTF_8);
        require(request(service, "/api/maps/check").getBoolean("ok"), "candidate not offered");
    }
    static void install(MapUpdateService service, String id, int revision) throws Exception {
        prepare(service, id, revision);
        JSONObject result = request(service, "/api/maps/install?id=" + id + "&revision=" + revision);
        require(result.getBoolean("ok"), result.toString());
    }
    static boolean same(JSONObject a, JSONObject b) throws Exception {
        return token(a).equals(token(b));
    }
    static void exactSvg(MapUpdateService service, JSONObject version, File scratch) throws Exception {
        WebResourceResponse response = route(service, "/api/maps/version-file?id=" + version.getString("id") + token(version));
        require(response.statusCode == 200, "SVG unavailable " + version);
        File extracted = new File(scratch, "history-response.svg");
        try (InputStream input = response.data) { Files.write(extracted.toPath(), readAll(input)); }
        require(UpdateCore.hash(extracted).equals(version.getString("sha256")), "response digest mismatch");
        require(extracted.length() == version.getLong("bytes"), "response size mismatch");
        UpdateCore.validateSvg(extracted);
    }
    static int generations(File files) {
        File[] entries = new File(files, "map-updates").listFiles((dir, name) -> name.endsWith(".svg"));
        return entries == null ? 0 : entries.length;
    }
    static void simulateApk(File assets, int revision, String content) throws Exception {
        File dir = new File(assets, "img/maps");
        Files.createDirectories(dir.toPath());
        File raw = fixture(assets, "expected.svg", content);
        File wrapped = fixture(dir, "bank.js", "window.__R6_OFFLINE__ = window.__R6_OFFLINE__ || {}; window.__R6_OFFLINE__.maps = window.__R6_OFFLINE__.maps || {}; window.__R6_OFFLINE__.maps[\"bank\"] = " + JSONObject.quote(content) + ";");
        JSONObject entry = new JSONObject().put("id", "bank").put("name", "Bank").put("revision", revision)
            .put("minFloorNumber", 1).put("maxFloorNumber", 2).put("scaleFactor", 1)
            .put("svgBytes", raw.length()).put("svgSha256", UpdateCore.hash(raw)).put("svgAssetSha256", UpdateCore.hash(wrapped))
            .put("svgFloorIds", new JSONArray(Arrays.asList(1, 2))).put("viewBox", new JSONArray(Arrays.asList(20, 30, 800, 400)));
        fixture(assets, "update-baseline.json", new JSONObject().put("maps", new JSONArray().put(entry)).toString());
    }
    static void run(File root, File scratch) throws Exception {
        File web = new File(root, "mobile-app/web"), files = new File(scratch, "history");
        Context ctx = new Context(files, web);
        MapUpdateService service = new MapUpdateService(ctx);
        int start = remoteCalls;
        JSONObject firstStatus = request(service, "/api/maps/status");
        require(firstStatus.getBoolean("mapVersionSupport") && firstStatus.getJSONArray("versionMapIds").length() == 0, "clean install announced private generations");
        JSONObject bundled = list(service, "bank"), a = bundled.getJSONObject("latest");
        require(bundled.isNull("previous") && a.getString("storage").equals("apk") && a.getInt("revision") == 11, bundled.toString());
        require(code(service, "/api/maps/version-file?id=bank" + token(a)) == 409, "APK sent through private file path");
        require(code(service, "/api/maps/versions?id=missing") == 404 && remoteCalls == start, "offline lookup contacted network");
        require(code(service, "/api/maps/versions?id=..%2Fbank") == 400 && code(service, "/api/maps/version-file?id=bank&revision=11&sha256=bad") == 400, "unsafe exact lookup accepted");
        cases.add("offline capability and exact-ID/revision/digest checks distinguish new, APK-only and unavailable maps");
        install(service, "bank", 12);
        JSONObject first = list(service, "bank"), b = first.getJSONObject("latest");
        require(same(first.getJSONObject("previous"), a) && "private".equals(first.getJSONObject("previous").getString("storage"))
            && "bundled".equals(first.getJSONObject("previous").getString("origin")) && same(first.getJSONObject("selected"), b), first.toString());
        exactSvg(service, first.getJSONObject("previous"), scratch);
        exactSvg(service, b, scratch);
        JSONObject oldEntry = stored(files);
        File firstPrivate = new File(files, "map-updates/" + oldEntry.getString("file"));
        require(generations(files) == 2 && !first.toString().contains(firstPrivate.getName()), "space or privacy exposure");
        cases.add("first install snapshots the signed bank SVG; predecessor and latest exact-SHA responses match actual bytes and contain no private filenames");
        int offline = remoteCalls;
        JSONObject selected = request(service, change("bank", a, b));
        require("previous".equals(selected.getString("selectedSlot")) && same(list(new MapUpdateService(ctx), "bank").getJSONObject("selected"), a), "selection not durable");
        require(code(service, change("bank", b, b)) == 409 && code(service, change("bank", a, a)) == 200, "failed CAS or idempotence");
        require(remoteCalls == offline && published(service).getInt("revision") == 12, "legacy status followed pin or dialed network");
        cases.add("render-before-select and compare-and-set retain the chosen predecessor across cold start without changing the installed update or accessing the network");
        prepare(service, "bank", 13);
        AtomicFile.failNextFinish = true;
        require(!request(service, "/api/maps/install?id=bank&revision=13").getBoolean("ok"), "failed install marked successful");
        require(same(list(new MapUpdateService(ctx), "bank").getJSONObject("latest"), b) && generations(files) == 2, "rollback deleted old generation");
        AtomicFile.failNextFinish = true;
        require(!request(service, change("bank", b, a)).getBoolean("ok") && same(list(service, "bank").getJSONObject("selected"), a), "failed select changed active map");
        cases.add("silent catalog-write failure preserves both prior files and the durable selection for install and select");
        readStarted = new CountDownLatch(1); releaseRead = new CountDownLatch(1);
        final JSONObject[] result = new JSONObject[1];
        Thread installer = new Thread(() -> {
            try { result[0] = request(service, "/api/maps/install?id=bank&revision=13"); }
            catch (Exception error) { throw new RuntimeException(error); }
        });
        installer.start();
        try {
            require(readStarted.await(5, TimeUnit.SECONDS), "update did not start");
            MapUpdateService other = new MapUpdateService(ctx);
            require(code(other, change("bank", b, a)) == 409, "select overwritten by concurrent install");
            require(same(list(other, "bank").getJSONObject("selected"), a), "pending install hid pin");
            exactSvg(other, a, scratch);
        } finally {
            releaseRead.countDown(); installer.join(10000); readStarted = releaseRead = null;
        }
        require(!installer.isAlive() && result[0].getBoolean("ok"), "concurrent update did not publish");
        JSONObject after = list(service, "bank"), c = after.getJSONObject("latest");
        require(same(after.getJSONObject("selected"), a) && same(after.getJSONObject("previous"), a) && !firstPrivate.exists()
            && generations(files) == 2 && code(service, "/api/maps/version-file?id=bank" + token(b)) == 409, "pinned geometry recycled");
        cases.add("concurrent selection is rejected during install while exact legacy geometry remains readable; the pinned predecessor survives and only the unselected generation is pruned");
        File newerApk = new File(scratch, "new-apk");
        simulateApk(newerApk, 14, SVG);
        Context updatedContext = new Context(files, newerApk);
        MapUpdateService over = new MapUpdateService(updatedContext);
        JSONObject afterUpgrade = list(over, "bank"), apk14 = afterUpgrade.getJSONObject("latest");
        require(same(afterUpgrade.getJSONObject("selected"), a) && same(afterUpgrade.getJSONObject("previous"), a) && "apk".equals(apk14.getString("storage")), afterUpgrade.toString());
        JSONObject bumpedStatus = request(over, "/api/maps/status");
        require(bumpedStatus.getJSONArray("installed").length() == 0 && bumpedStatus.getJSONArray("versionMapIds").getString(0).equals("bank"), "APK bump concealed private-history index from WebView");
        exactSvg(over, a, scratch);
        require(request(over, change("bank", apk14, a)).getBoolean("ok") && same(list(new MapUpdateService(updatedContext), "bank").getJSONObject("previous"), a), "switch away from pin removed previous");
        simulateApk(newerApk, 14, SVG.replace("M0 0h10", "M42 0h10"));
        MapUpdateService rebuilt = new MapUpdateService(updatedContext);
        JSONObject new14 = list(rebuilt, "bank").getJSONObject("latest");
        require(!same(new14, apk14) && code(rebuilt, change("bank", a, apk14)) == 409 && code(rebuilt, change("bank", a, new14)) == 200, "same revision impersonated previous APK");
        exactSvg(rebuilt, a, scratch);
        fixture(new File(newerApk, "img/maps"), "bank.js", "changed without a regenerated baseline");
        JSONObject mismatchedAssets = list(new MapUpdateService(updatedContext), "bank");
        require(!same(mismatchedAssets.getJSONObject("latest"), new14) && same(mismatchedAssets.getJSONObject("selected"), a), "inconsistent APK claimed the saved digest or hid valid local history");
        cases.add("APK upgrades keep the archived private predecessor, bind same-revision repackaging to a different digest and reject a wrapper inconsistent with the signed manifest");
        require(request(service, change("bank", c, a)).getBoolean("ok"), "could not resume normal rotation");
        install(service, "bank", 15);
        JSONObject rotation = list(service, "bank"), d = rotation.getJSONObject("latest");
        require(same(rotation.getJSONObject("previous"), c) && same(rotation.getJSONObject("selected"), d) && generations(files) == 2, "ordinary rotation did not retain previous current");
        require(code(service, "/api/maps/version-file?id=bank" + token(a)) == 409, "retired bytes still served");
        exactSvg(service, c, scratch);
        cases.add("after choosing latest, the next install rotates to the immediate predecessor with a strict two-generation per-map limit");
        File pointer = new File(files, "map-updates/catalog.json");
        byte[] validPointer = Files.readAllBytes(pointer.toPath());
        Files.write(pointer.toPath(), new byte[]{'{'});
        request(service, "/api/maps/status");
        prepare(service, "bank", 16);
        require(!request(service, "/api/maps/install?id=bank&revision=16").getBoolean("ok") && generations(files) == 2, "unreadable catalog treated as empty for deletion or mutation");
        Files.write(pointer.toPath(), validPointer);
        require(same(list(service, "bank").getJSONObject("latest"), d), "valid catalog could not be restored");
        JSONObject previousEntry = stored(files).getJSONObject("previous");
        Files.write(new File(files, "map-updates/" + previousEntry.getString("file")).toPath(), new byte[]{0});
        require(list(service, "bank").isNull("previous") && code(service, change("bank", c, d)) == 409, "corrupt history selectable");
        exactSvg(service, d, scratch);
        cases.add("malformed catalogs cannot destroy stored generations; tampered predecessor bytes disappear from the version list and cannot be selected");
        File newFiles = new File(scratch, "new-map-history");
        MapUpdateService newMap = new MapUpdateService(new Context(newFiles, web));
        install(newMap, "new_map", 1);
        JSONObject single = list(newMap, "new_map"), one = single.getJSONObject("latest");
        require(single.isNull("previous") && generations(newFiles) == 1, "new map fabricated a predecessor");
        install(newMap, "new_map", 2);
        require(same(list(newMap, "new_map").getJSONObject("previous"), one) && generations(newFiles) == 2, "next revision lost old downloaded map");
        exactSvg(newMap, one, scratch);
        cases.add("a map absent from the APK starts with one private generation and gains a real selectable predecessor only after the second successful install");
        File legacyFiles = new File(scratch, "legacy-map");
        Context legacyContext = new Context(legacyFiles, web);
        MapUpdateService legacy = new MapUpdateService(legacyContext);
        install(legacy, "bank", 13);
        File legacyPointer = new File(legacyFiles, "map-updates/catalog.json");
        JSONObject legacyCatalog = new JSONObject(new String(Files.readAllBytes(legacyPointer.toPath()), StandardCharsets.UTF_8));
        JSONObject legacyEntry = legacyCatalog.getJSONObject("maps").getJSONObject("bank");
        String retired = legacyEntry.getJSONObject("previous").getString("file");
        legacyEntry.remove("previous");
        Files.write(legacyPointer.toPath(), legacyCatalog.toString().getBytes(StandardCharsets.UTF_8));
        Files.delete(new File(legacyFiles, "map-updates/" + retired).toPath());
        JSONObject legacyPair = list(legacy, "bank"), legacyB = legacyPair.getJSONObject("latest");
        require(same(legacyPair.getJSONObject("previous"), a) && "apk".equals(legacyPair.getJSONObject("previous").getString("storage")), "v45 current-only catalog did not expose the available APK baseline");
        AtomicFile.failNextFinish = true;
        require(!request(legacy, change("bank", a, legacyB)).getBoolean("ok") && generations(legacyFiles) == 1, "failed legacy snapshot changed current files");
        JSONObject legacyPin = request(legacy, change("bank", a, legacyB));
        require(legacyPin.getJSONObject("selected").getString("storage").equals("private"), "legacy fallback not archived on explicit selection");
        exactSvg(new MapUpdateService(legacyContext), a, scratch);
        require(generations(legacyFiles) == 2, "legacy pin storage bound exceeded");
        cases.add("an existing v45 single-generation download exposes the actual older APK without inventing deleted remote revisions; explicit selection archives it atomically");
        prepare(legacy, "bank", 17);
        AtomicFile.failNextReadAfterCommit = true;
        require(!request(legacy, "/api/maps/install?id=bank&revision=17").getBoolean("ok"), "uncertain install claimed success");
        JSONObject committed = list(new MapUpdateService(legacyContext), "bank");
        require(committed.getJSONObject("latest").getInt("revision") == 17 && same(committed.getJSONObject("previous"), a)
            && same(committed.getJSONObject("selected"), a) && generations(legacyFiles) == 2, "readback failure removed committed files");
        exactSvg(legacy, committed.getJSONObject("latest"), scratch);
        AtomicFile.failNextReadAfterCommit = true;
        require(!request(legacy, change("bank", committed.getJSONObject("latest"), a)).getBoolean("ok")
            && same(list(new MapUpdateService(legacyContext), "bank").getJSONObject("selected"), committed.getJSONObject("latest")), "uncertain selection could not be reconciled by rereading");
        cases.add("a committed AtomicFile followed by a failed readback preserves the referenced generations and exposes the actual selected version on retry");
        JSONObject assets = new JSONObject(new String(Files.readAllBytes(new File(web, "update-baseline.json").toPath()), StandardCharsets.UTF_8));
        JSONArray checked = new JSONArray();
        for (int i = 0; i < assets.getJSONArray("maps").length(); i++) {
            JSONObject actual = BundledMapSnapshot.describe(ctx, assets.getJSONArray("maps").getJSONObject(i));
            File decoded = new File(scratch, "bundle-test.svg");
            BundledMapSnapshot.extract(ctx, actual, decoded);
            UpdateCore.SvgInfo info = UpdateCore.validateSvg(decoded);
            require(info.floors.toString().replace(" ", "").equals(actual.getJSONArray("floorIds").toString()), "bundled floor mismatch: " + actual);
            for (int n = 0; n < 4; n++) require(info.viewBox[n] == actual.getJSONArray("viewBox").getDouble(n), "bundled viewBox mismatch: " + actual);
            checked.put(new JSONObject().put("id", actual.getString("id")).put("bytes", decoded.length()).put("sha256", actual.getString("sha256")));
        }
        require(checked.length() == assets.getJSONArray("maps").length() && checked.length() >= 29, "bundled audit incomplete");
        cases.add("every bundled SVG passes wrapper verification, exact decoded byte/digest and Android floor/viewBox validation");
        JSONObject evidence = new JSONObject().put("freshStatus", firstStatus).put("statusAfterApkUpgrade", bumpedStatus).put("originalApk", bundled).put("firstInstall", first).put("pinned", selected)
            .put("nextInstallWhilePinned", after).put("apkUpgradeWhilePinned", afterUpgrade).put("switchedToLatestThenInstalled", rotation)
            .put("newMap", single).put("legacyV45", legacyPair).put("legacyV45Pinned", legacyPin).put("validatedBundled", checked);
        Files.write(new File(root, "work/native-history-wire.json").toPath(), evidence.toString(2).getBytes(StandardCharsets.UTF_8));
    }
}

