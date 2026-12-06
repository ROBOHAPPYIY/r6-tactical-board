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
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;
import static local.r6calls.maps.CatalogNativeRegression.install;
import static local.r6calls.maps.CatalogNativeRegression.json;
import static local.r6calls.maps.CatalogNativeRegression.req;
import static local.r6calls.maps.CatalogNativeRegression.require;

/** Exercises ordinary combined checks, install, and offline status through the production endpoints. */
public final class CatalogQuickDocRegression {
    private static final String CHECK = "/api/catalog/check?callouts=1";
    private static final String DOC = "/img/strats/avatars/Doc.png";
    private static final String HAMMER = "/img/strats/abilities/Breaching%20Hammer.png";
    private static final String HAMMER_ID = "ability-sledge-breaching-hammer";
    private static final String INDEX = "/img/strats/avatars/";
    private static final List<String> requests = new ArrayList<>();
    private static final JSONArray cases = new JSONArray();
    private static byte[] oldDoc, newDoc, other, index, language, roster;
    private static boolean changed, indexAvailable, imagesAvailable = true, offline;
    private static Context context;
    private static boolean hammerChanged;
    private static String onlyImagePath;

    private static final class Reply extends HttpURLConnection {
        final String path;
        final byte[] body;
        Reply(URL url) throws IOException {
            super(url);
            path = url.getPath();
            requests.add(path);
            if (offline) throw new IOException("Offline cold start");
            if (path.equals("/data/dataStrat.json")) body = roster;
            else if (path.equals("/language/zh.json")) body = language;
            else if (path.equals(INDEX)) body = index;
            else if (path.equals(HAMMER) && hammerChanged) body = newDoc;
            else if (path.equals(DOC)) body = changed ? newDoc : oldDoc;
            else if (path.startsWith("/img/strats/") && path.endsWith(".png")) body = other;
            else throw new IOException("Unexpected source " + path);
        }
        public int getResponseCode() {
            if (INDEX.equals(path) && !indexAvailable || path.endsWith(".png")
                    && (!imagesAvailable || onlyImagePath != null && !onlyImagePath.equals(path))) return 404;
            if (path.endsWith(".png") && getHeaderField("ETag").equals(getRequestProperty("If-None-Match"))) return 304;
            return 200;
        }
        public String getHeaderField(String name) {
            return "ETag".equalsIgnoreCase(name) && path.endsWith(".png") ? (DOC.equals(path) && changed || HAMMER.equals(path) && hammerChanged ? "\"updated\"" : "\"original\"") : null;
        }
        public InputStream getInputStream() {return new ByteArrayInputStream(body);}
        public long getContentLengthLong() {return body.length;}
        public void disconnect() {}
        public boolean usingProxy() {return false;}
        public void connect() {}
    }

    private static JSONObject ordinary(CatalogUpdateService service) throws Exception {
        requests.clear();
        JSONObject check = req(service, CHECK);
        require(check.optBoolean("ok") && !check.has("iconError") && check.has("callouts"), check.optString("iconError"));
        List<String> png = imageRequests();
        require(png.size() <= 4 && new HashSet<>(png).size() == png.size(), "Over budget or duplicate " + png);
        require(requests.size() <= 7, "Unbounded ordinary request count " + requests);
        return check;
    }

    private static List<String> imageRequests() {
        List<String> result = new ArrayList<>();
        for (String path : requests) if (path.endsWith(".png")) result.add(path);
        return result;
    }

    private static String avatar(JSONObject catalog, String group, String id) throws Exception {
        String uri = CatalogCore.index(catalog.getJSONArray(group)).get(id).getString("icon");
        return CatalogCore.hash(Base64.getDecoder().decode(uri.substring(uri.indexOf(',') + 1)));
    }

    private static void assertAvatar(CatalogUpdateService service, byte[] bytes) throws Exception {
        JSONObject catalog = req(service, "/api/catalog/status").getJSONObject("catalog");
        String hash = CatalogCore.hash(bytes);
        require(hash.equals(avatar(catalog, "operators", "op-doc")) && hash.equals(avatar(catalog, "items", "operator-doc")),
                "Operator library and placed annotation must resolve the same avatar");
        require(CatalogCore.index(catalog.getJSONArray("items")).get("ability-doc-stim-pistol").optBoolean("retired"),
                "Old placed skill lost its historical renderer");
    }

    private static CatalogUpdateService installedProfile(File root, File profile) throws Exception {
        context = new Context(profile, new File(root, "mobile-app/web"));
        CatalogUpdateService service = new CatalogUpdateService(context);
        changed = false;
        JSONObject deep = req(service, "/api/catalog/check?deep=1");
        JSONObject result = install(service, deep.getString("revision"));
        require(result.getBoolean("ok"), result.optString("error"));
        assertAvatar(service, oldDoc);
        changed = true;
        return new CatalogUpdateService(context);
    }

    private static int[] vectorChanges(File root, File profile) throws Exception {
        context = new Context(profile, new File(root, "mobile-app/web"));
        CatalogUpdateService service = new CatalogUpdateService(context);
        imagesAvailable = false;
        JSONObject metadata = ordinary(service);
        imagesAvailable = true;
        JSONObject seeded = install(service, metadata.getString("revision"));
        require(seeded.optBoolean("ok"), seeded.optString("error"));
        String icon = CatalogCore.index(seeded.getJSONObject("catalog").getJSONArray("items")).get(HAMMER_ID).getString("icon");
        require(icon.startsWith("data:image/svg+xml;base64,"), "Missing v120 vector fixture");
        onlyImagePath = HAMMER;
        int first = 0, changedAt = 0;
        JSONObject offer;
        do {
            offer = ordinary(new CatalogUpdateService(context));
            require(!offer.getBoolean("update"), "First observation of remote PNG must not supersede an unrelated local SVG");
            first++;
        } while (!imageRequests().contains(HAMMER) && first < 65);
        require(imageRequests().contains(HAMMER), "Ordinary rotation omitted local SVG skill");
        hammerChanged = true;
        do {
            service = new CatalogUpdateService(context);
            offer = ordinary(service);
            changedAt++;
        } while (!offer.getBoolean("update") && changedAt < 65);
        require(offer.getBoolean("update") && imageRequests().contains(HAMMER), "Second PNG revision behind local SVG missed");
        JSONObject saved = install(service, offer.getString("revision"));
        require(saved.getBoolean("ok"), saved.optString("error"));
        requests.clear();
        offline = true;
        JSONObject catalog = req(new CatalogUpdateService(context), "/api/catalog/status").getJSONObject("catalog");
        require(requests.isEmpty() && avatar(catalog, "items", HAMMER_ID).equals(CatalogCore.hash(newDoc)), "Updated skill PNG lost offline");
        offline = false;
        onlyImagePath = null;
        cases.put("Without an index, an installed v120 SVG skill learns its remote PNG reference without a false update; a later pixel change at the same skill URL is discovered, installed and resolved offline.");
        return new int[]{first, changedAt};
    }

    public static void main(String[] args) throws Exception {
        File root = new File(args[0]), work = new File(root, "work"), fixtures = new File(work, "quick-doctor");
        oldDoc = Files.readAllBytes(new File(fixtures, "v120-avatar.png").toPath());
        newDoc = Files.readAllBytes(new File(fixtures, "upstream-avatar.png").toPath());
        index = Files.readAllBytes(new File(fixtures, "avatars-index.html").toPath());
        roster = Files.readAllBytes(new File(fixtures, "upstream-roster.json").toPath());
        language = Files.readAllBytes(new File(work, "mobile-v15-live-zh.json").toPath());
        other = ResourceV17Regression.image(0xff335599);
        URL.setURLStreamHandlerFactory(protocol -> !"https".equals(protocol) ? null : new URLStreamHandler() {
            protected URLConnection openConnection(URL url) throws IOException { return new Reply(url); }
        });

        CatalogUpdateService service = installedProfile(root, new File(args[1], "hinted"));
        indexAvailable = true;
        JSONObject offer = ordinary(service);
        String revision = offer.getString("revision");
        JSONArray firstPaths = new JSONArray(imageRequests());
        require(requests.contains(INDEX) && imageRequests().contains(DOC) && offer.getBoolean("update")
                && offer.getJSONObject("summary").getInt("imagesUpdated") == 1, "Directory hint missed the single replaced Doc PNG");
        JSONObject onlyPortrait = offer.getJSONObject("summary").getJSONObject("changes");
        JSONArray portraits = onlyPortrait.getJSONArray("avatarsChanged");
        require(portraits.length() == 1 && "op-doc".equals(portraits.getJSONObject(0).getString("id"))
                && "defense".equals(portraits.getJSONObject(0).getString("side"))
                && !portraits.getJSONObject(0).optBoolean("sourceChanged"), "Doc portrait missing or duplicated");
        for (String field : onlyPortrait.keySet()) {
            if (!field.equals("avatarsChanged")) require(onlyPortrait.getJSONArray(field).length() == 0, "Portrait leaked into " + field);
        }
        cases.put("The ordinary pre-download offer for Doc names just his verified avatar, with no skill or duplicate renderer change.");
        assertAvatar(service, oldDoc);
        cases.put("With the captured upstream roster and directory, the first ordinary check finds Doc's changed avatar, once, within four PNG requests. Installed catalog stays untouched.");

        imagesAvailable = false;
        CatalogUpdateService cold = new CatalogUpdateService(context);
        JSONObject repeated = ordinary(cold);
        require(repeated.getBoolean("update") && revision.equals(repeated.getString("revision")), "Another check discarded the pending image revision");
        require(CatalogCore.index(repeated.getJSONObject("summary").getJSONObject("changes").getJSONArray("avatarsChanged")).containsKey("op-doc"), "Cold candidate lost the avatar detail");
        require(repeated.getJSONObject("summary").optInt("imagesDeferred") > 0, "Unavailable image probes were not reported");
        cases.put("After restart, a transient PNG outage keeps the checked image revision and still returns independent dictionary data.");
        imagesAvailable = true;
        JSONObject applied = install(cold, revision);
        require(applied.optBoolean("ok"), applied.optString("error"));
        requests.clear();
        offline = true;
        assertAvatar(new CatalogUpdateService(context), newDoc);
        require(requests.isEmpty(), "Offline read accessed network");
        offline = false;
        require(!ordinary(new CatalogUpdateService(context)).getBoolean("update"), "Unchanged installed avatar offered again");
        cases.put("A cold offline status resolves the new bytes for both the operator and placed-icon IDs, with retired skill support and no network access.");

        indexAvailable = false;
        // Keep Doc and a few peers in each team. The native service still normalizes their actual skills and equipment.
        JSONObject subset = new JSONObject(new String(roster, StandardCharsets.UTF_8));
        JSONArray teams = subset.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items");
        for (int t = 0; t < teams.length(); t++) {
            JSONArray rows = teams.getJSONObject(t).getJSONArray("operators"), retained = new JSONArray();
            for (int n = 0; n < rows.length(); n++) {
                JSONObject op = rows.getJSONObject(n);
                if (retained.length() < 4 || "Doc".equals(op.getString("nickName"))) retained.put(op);
            }
            teams.getJSONObject(t).put("operators", retained);
        }
        roster = subset.toString().getBytes(StandardCharsets.UTF_8);
        service = installedProfile(root, new File(args[1], "rotated"));
        Set<String> scanned = new HashSet<>();
        int rounds = 0, peak = 0;
        do {
            offer = ordinary(new CatalogUpdateService(context));
            scanned.addAll(imageRequests());
            peak = Math.max(peak, imageRequests().size());
            rounds++;
        } while (!offer.getBoolean("update") && rounds < 65);
        require(offer.getBoolean("update") && scanned.contains(DOC), "No eventual detection without directory " + scanned);
        cases.put("With the directory unavailable and a fresh service on each check, the persisted rotation detects the same-path change within bounded requests.");

        int[] vectorRounds = vectorChanges(root, new File(args[1], "legacy-vector"));
        JSONObject report = new JSONObject().put("initialVectorReferenceRound", vectorRounds[0]).put("changedVectorDetectedRound", vectorRounds[1]).put("pass", true).put("cases", cases).put("firstHintedPngPaths", firstPaths).put("avatarOnlyPreview", onlyPortrait)
                .put("oldSha256", CatalogCore.hash(oldDoc)).put("updatedSha256", CatalogCore.hash(newDoc))
                .put("offlineIndexRounds", rounds).put("maxRotationPngPerRound", peak).put("rotationPathsSeen", scanned.size())
                .put("scope", "Native JVM endpoints, actual old/new Doc PNG, captured R6Calls roster and avatar listing; synthetic unrelated PNGs and HTTP, Android storage doubles.");
        Files.write(new File(work, "mobile-quick-doctor-native-regression.json").toPath(), report.toString(2).getBytes(StandardCharsets.UTF_8));
        System.out.println(report.toString(2));
    }
}

