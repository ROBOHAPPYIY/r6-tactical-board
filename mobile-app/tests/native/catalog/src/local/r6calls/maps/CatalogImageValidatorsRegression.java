package local.r6calls.maps;

import android.content.Context;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import java.net.URLStreamHandler;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import static local.r6calls.maps.CatalogNativeRegression.json;
import static local.r6calls.maps.CatalogNativeRegression.req;
import static local.r6calls.maps.CatalogNativeRegression.require;

/** Exercises cold validator reads and repair through the player's catalog check/install endpoints. */
public final class CatalogImageValidatorsRegression {
    private static final String AVATAR = "/img/strats/avatars/Cobalt.png";
    private static final String MOVED = "/img/strats/avatars/Alternate.png";
    private static final String DATE = "Mon, 30 Nov 2026 12:00:00 GMT";
    private static final List<String> cases = new ArrayList<>();
    private static final List<Reply> traffic = new ArrayList<>();
    private static byte[] original, replacement, source, language;
    private static boolean changed, redirect, noHeaders, unsolicited, avatarUnavailable;
    private static File files;
    private static Context context;

    private static final class Reply extends HttpURLConnection {
        final String path;
        final boolean avatar;
        final byte[] data;
        final String etag;
        boolean conditioned, opened;
        int status;

        Reply(URL url) throws IOException {
            super(url);
            path = url.getPath();
            avatar = path.equals(AVATAR) || path.equals(MOVED);
            if (path.endsWith(".png")) {
                data = avatar && changed ? replacement : original;
                traffic.add(this);
            } else if (path.equals("/data/dataStrat.json")) data = source;
            else if (path.equals("/language/zh.json")) data = language;
            else throw new IOException("Unexpected test URL " + url);
            etag = avatar && changed ? "\"new\"" : "\"old\"";
        }

        public int getResponseCode() {
            String match = getRequestProperty("If-None-Match");
            String modified = getRequestProperty("If-Modified-Since");
            conditioned = match != null || modified != null;
            if (avatar && avatarUnavailable) status = 404;
            else if (redirect && path.equals(AVATAR)) status = 302;
            else if (unsolicited && avatar) status = 304;
            else if (path.endsWith(".png") && !(avatar && noHeaders) && etag.equals(match)) {
                require(DATE.equals(modified), "Missing saved Last-Modified");
                status = 304;
            } else status = 200;
            return status;
        }

        public String getHeaderField(String name) {
            if (status == 302 && name.equalsIgnoreCase("Location")) return MOVED;
            if (!path.endsWith(".png") || avatar && noHeaders) return null;
            if (name.equalsIgnoreCase("ETag")) return etag;
            return name.equalsIgnoreCase("Last-Modified") ? DATE : null;
        }

        public InputStream getInputStream() {
            require(status == 200, "Read body of HTTP " + status);
            opened = true;
            return new ByteArrayInputStream(data);
        }
        public long getContentLengthLong() { return data.length; }
        public void connect() {}
        public void disconnect() {}
        public boolean usingProxy() { return false; }
    }

    private static JSONObject deep(CatalogUpdateService service) throws Exception {
        traffic.clear();
        return req(service, "/api/catalog/check?deep=1");
    }

    private static JSONObject successfulCheck(CatalogUpdateService service, boolean update) throws Exception {
        JSONObject result = deep(service);
        require(result.optBoolean("ok") && result.getBoolean("update") == update, result.toString());
        return result;
    }

    private static void install(CatalogUpdateService service, JSONObject check) throws Exception {
        int count = traffic.size();
        JSONObject result = CatalogNativeRegression.install(service, check.getString("revision"));
        require(result.optBoolean("ok") && traffic.size() == count, "Install refetched or failed: " + result.optString("error"));
    }

    private static Reply only(String path) {
        Reply result = null;
        for (Reply reply : traffic) if (reply.path.equals(path)) {
            require(result == null, "Duplicate request " + path);
            result = reply;
        }
        require(result != null, "Missing request " + path);
        return result;
    }

    private static long bodies() { return traffic.stream().filter(reply -> reply.opened).count(); }

    private static String dataUri(byte[] data) {
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(data);
    }

    private static JSONObject row(JSONObject catalog, String group, String id) throws Exception {
        return CatalogCore.index(catalog.getJSONArray(group)).get(id);
    }

    // Keep the generation envelope valid and change only one renderer's PNG, as in an imported old directory.
    private static void replaceLocal(String group, String id) throws Exception {
        File dir = new File(files, "catalog-updates"), pointer = new File(dir, "active.json");
        JSONObject manifest = json(pointer), entry = manifest.getJSONObject("active");
        File file = new File(dir, entry.getString("file"));
        JSONObject document = json(file);
        row(document.getJSONObject("catalog"), group, id).put("icon", dataUri(original));
        byte[] bytes = document.toString().getBytes(StandardCharsets.UTF_8);
        Files.write(file.toPath(), bytes);
        entry.put("bytes", bytes.length).put("sha256", CatalogCore.hash(bytes));
        Files.write(pointer.toPath(), manifest.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static void repair(String group, String id, boolean reusable) throws Exception {
        replaceLocal(group, id);
        CatalogUpdateService service = new CatalogUpdateService(context);
        JSONObject checked = successfulCheck(service, true);
        Reply avatar = only(AVATAR);
        require(avatar.conditioned == reusable && avatar.opened != reusable, "Wrong repair transfer for " + id);
        require(checked.getJSONObject("summary").getInt("imagesUpdated") == 0, "Local repair counted as changed upstream");
        require(checked.getJSONObject("summary").getJSONObject("changes").getJSONArray("avatarsChanged").length() == 0,
                "Local repair appeared as an upstream avatar replacement");
        install(service, checked);
        JSONObject catalog = req(new CatalogUpdateService(context), "/api/catalog/status").getJSONObject("catalog");
        require(dataUri(replacement).equals(row(catalog, group, id).getString("icon")), "Unrepaired " + id);
    }

    public static void main(String[] args) throws Exception {
        File root = new File(args[0]);
        files = new File(args[1], "icon-validators");
        context = new Context(files, new File(root, "mobile-app/web"));
        JSONObject op = new JSONObject().put("nickName", "Cobalt").put("ability", "Spectrum").put("subAbilities", new JSONArray())
                .put("primaryEquipments", new JSONArray()).put("secondaryEquipments", new JSONArray());
        JSONObject defender = new JSONObject().put("nickName", "Slate").put("subAbilities", new JSONArray())
                .put("environment", new JSONArray().put("Reinforce").put("Barricade"))
                .put("primaryEquipments", new JSONArray()).put("secondaryEquipments", new JSONArray());
        JSONArray teams = new JSONArray().put(new JSONObject().put("sideId", "attackers").put("operators", new JSONArray().put(op)))
                .put(new JSONObject().put("sideId", "defenders").put("operators", new JSONArray().put(defender)));
        source = new JSONObject().put("stratItems", new JSONObject().put("teams", new JSONObject().put("items", teams)))
                .toString().getBytes(StandardCharsets.UTF_8);
        language = new JSONObject().put("stratItems", new JSONObject()).toString().getBytes(StandardCharsets.UTF_8);
        original = ResourceV17Regression.image(0xff3355aa);
        replacement = ResourceV17Regression.image(0xffdd6622);
        URL.setURLStreamHandlerFactory(protocol -> !"https".equals(protocol) ? null : new URLStreamHandler() {
            protected URLConnection openConnection(URL url) throws IOException { return new Reply(url); }
        });

        CatalogUpdateService service = new CatalogUpdateService(context);
        JSONObject initial = successfulCheck(service, true);
        int paths = traffic.size();
        require(paths == 7 && bodies() == paths && !only(AVATAR).conditioned, "Initial unique active PNG paths");
        require(initial.getJSONObject("summary").getJSONObject("changes").getJSONArray("avatarsChanged").length() == 0,
                "First deep check listed a new operator as an avatar replacement");
        install(service, initial);
        cases.add("Two renderer IDs share one avatar GET and installation reuses the seven verified PNG bodies.");

        service = new CatalogUpdateService(context);
        JSONObject repeat = successfulCheck(service, false);
        require(traffic.size() == paths && bodies() == 0 && repeat.getJSONObject("summary").getInt("imagesReused") == paths,
                "Cold validators did not yield seven bodyless 304s");
        cases.add("Cold recreation without PNG changes reuses all seven bodies through conditional GET.");

        changed = true;
        JSONObject one = successfulCheck(service, true);
        require(!initial.getString("revision").equals(one.getString("revision")) && bodies() == 1 && only(AVATAR).opened
                && one.getJSONObject("summary").getInt("imagesUpdated") == 1, "Single PNG replacement missed");
        JSONArray portraits = one.getJSONObject("summary").getJSONObject("changes").getJSONArray("avatarsChanged");
        require(portraits.length() == 1 && "op-cobalt".equals(portraits.getJSONObject(0).getString("id")), "Deep change omitted or doubled the portrait");
        cases.add("Deep checks distinguish new operators, a real portrait replacement and local PNG repair.");
        require(only(AVATAR).conditioned, "Initial refresh did not revalidate the old image");
        cases.add("A changed PNG at the same path downloads once and changes the candidate revision.");
        CatalogNativeRegression.kept(service, initial.getString("revision"));
        service = new CatalogUpdateService(context);
        JSONObject rediscovered = successfulCheck(service, true);
        require(one.getString("revision").equals(rediscovered.getString("revision")) && bodies() == 1
                && !only(AVATAR).conditioned && only(AVATAR).opened, "Uninstalled candidate headers paired with an old PNG");
        install(service, rediscovered);
        cases.add("Restarting before installing the changed candidate refetches just that body unconditionally and then installs it without another GET.");

        JSONObject installedAvatar = req(service, "/api/catalog/status").getJSONObject("lastInstalledChange");
        require("op-cobalt".equals(installedAvatar.getJSONObject("changes").getJSONArray("avatarsChanged").getJSONObject(0).getString("id")),
                "Avatar-only history missing");
        repair("operators", "op-cobalt", false);
        cases.add("A valid local PNG with the wrong SHA cannot authorize a conditional request and is repaired.");
        repair("items", "operator-cobalt", true);
        JSONObject historyAfterRepairs = req(new CatalogUpdateService(context), "/api/catalog/status").getJSONObject("lastInstalledChange");
        require(CatalogCore.canonical(installedAvatar).equals(CatalogCore.canonical(historyAfterRepairs)), "Repair replaced meaningful history");
        cases.add("Local repairs publish working images while preserving the last actual avatar replacement and its original timestamp.");
        cases.add("An incorrect second renderer sharing a verified path is repaired with a single 304 and no extra body.");

        File hints = new File(context.getCacheDir(), "r6-icon-validators-v1");
        byte[] damaged = Files.readAllBytes(hints.toPath());
        damaged[0] ^= 1;
        Files.write(hints.toPath(), damaged);
        service = new CatalogUpdateService(context);
        unsolicited = true;
        require(!deep(service).optBoolean("ok") && !only(AVATAR).conditioned, "Unsolicited 304 accepted after hint corruption");
        CatalogNativeRegression.kept(service, one.getString("revision"));
        unsolicited = false;
        successfulCheck(service, false);
        require(traffic.size() == paths && bodies() == paths && traffic.stream().noneMatch(reply -> reply.conditioned), "Damaged hints reused");
        cases.add("Broken cache checksum causes unconditional GET; an unsolicited 304 leaves the installed catalog intact.");

        redirect = true;
        successfulCheck(service, false);
        require(!only(MOVED).conditioned && only(MOVED).opened && bodies() == 1, "Old validator forwarded to new final URL");
        successfulCheck(new CatalogUpdateService(context), false);
        require(!only(AVATAR).conditioned && only(MOVED).conditioned && bodies() == 0, "Redirected URL validator binding");
        cases.add("A changed redirect destination receives no old headers; a later cold check conditions only the exact final URL.");

        noHeaders = true;
        successfulCheck(service, false);
        require(only(MOVED).opened, "No-header 200 body missing");
        successfulCheck(new CatalogUpdateService(context), false);
        require(!only(MOVED).conditioned && only(MOVED).opened && bodies() == 1, "Stale headers survived an unvalidated 200");
        cases.add("A 200 without either validator removes the old hints; only that image keeps requiring a body.");

        JSONObject added = new JSONObject(op.toString()).put("nickName", "Quartz");
        JSONObject expanded = new JSONObject(new String(source, StandardCharsets.UTF_8));
        expanded.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items")
                .getJSONObject(0).getJSONArray("operators").put(added);
        source = expanded.toString().getBytes(StandardCharsets.UTF_8);
        successfulCheck(service, true);
        service = new CatalogUpdateService(context);
        JSONObject quick = req(service, "/api/catalog/check");
        require(quick.getBoolean("update"), quick.toString());
        traffic.clear();
        JSONObject fetched = CatalogNativeRegression.install(service, quick.getString("revision"));
        Reply quartz = only("/img/strats/avatars/Quartz.png");
        require(fetched.optBoolean("ok") && bodies() == 1 && !quartz.conditioned && quartz.opened,
                "Install reused a validator without a matching local body");
        cases.add("Quick install after an uninstalled deep check fetches a new operator's absent body once without conditional headers.");

        // Simulate an existing v87 generation whose image body no longer matches its descriptor.
        replaceLocal("operators", "op-cobalt");
        language = new JSONObject().put("stratItems", new JSONObject().put("Cobalt", "校验后更新译名"))
                .toString().getBytes(StandardCharsets.UTF_8);
        // Exercise the install-time repair fallback when the optional ordinary avatar probe was unavailable.
        avatarUnavailable = true;
        JSONObject repairCandidate = req(service, "/api/catalog/check");
        avatarUnavailable = false;
        require(repairCandidate.getBoolean("update"), "translation change should offer a metadata update");
        changed = false;
        traffic.clear();
        JSONObject denied = CatalogNativeRegression.install(service, repairCandidate.getString("revision"));
        require(!denied.optBoolean("ok") && denied.optString("error").contains("重新深度检查")
                && only(MOVED).opened && !only(MOVED).conditioned, "metadata install accepted mismatched local and remote PNGs: " + denied.optString("error"));
        CatalogNativeRegression.kept(service, fetched.getString("revision"));

        changed = true;
        traffic.clear();
        JSONObject recovered = CatalogNativeRegression.install(service, repairCandidate.getString("revision"));
        require(recovered.optBoolean("ok") && bodies() == 1 && only(MOVED).opened && !only(MOVED).conditioned,
                "metadata install did not recover the exact image");
        JSONObject restored = req(new CatalogUpdateService(context), "/api/catalog/status").getJSONObject("catalog");
        JSONObject cobalt = row(restored, "operators", "op-cobalt");
        require(dataUri(replacement).equals(cobalt.getString("icon")) && "校验后更新译名".equals(cobalt.getString("nameZh")),
                "cold status lost the repaired image or new label");
        cases.add("A metadata install verifies installed PNG bytes, retains the prior revision on a remote mismatch, and repairs the image when the source matches again.");

        JSONObject report = new JSONObject().put("pass", true).put("cases", new JSONArray(cases))
                .put("scope", "Production catalog native check/install/status on JVM with Android doubles, seven synthetic PNG paths and a deterministic HTTPS double.");
        Files.write(new File(root, "work/mobile-icon-validators-native-regression.json").toPath(), report.toString(2).getBytes(StandardCharsets.UTF_8));
        System.out.println(report.toString(2));
    }
}
