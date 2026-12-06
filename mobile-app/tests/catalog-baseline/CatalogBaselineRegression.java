package local.r6calls.maps;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import org.json.JSONArray;
import org.json.JSONObject;

/** Runs the shipped canonicalizer, not a Java reimplementation of the test. */
public final class CatalogBaselineRegression {
    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
    private static String read(String file) throws Exception {
        return new String(Files.readAllBytes(Paths.get(file)), StandardCharsets.UTF_8);
    }
    public static void main(String[] args) throws Exception {
        String flavor = args[3], quote = JSONObject.quote("/");
        require(flavor.equals("Android") ? quote.equals("\"\\/\"") : quote.equals("\"/\""),
            "Wrong JSON runtime for " + flavor + ": " + quote);
        JSONArray cases = new JSONArray();
        JSONObject baseline = new JSONObject(read(args[0]));
        JSONObject descriptors = baseline.getJSONObject("descriptors");
        String expected = baseline.getString("revision");
        require(expected.equals(CatalogCore.revision(descriptors)), "Bundled baseline revision differs on " + flavor);
        cases.put("exact shipped baseline SHA256 validates on " + flavor);
        JSONArray fixtures = new JSONArray(read(args[1]));
        for (int n = 0; n < fixtures.length(); n++) {
            JSONObject item = fixtures.getJSONObject(n);
            String name = item.getString("name"), actual = CatalogCore.canonical(item.get("value"));
            require(actual.equals(item.getString("canonical")), name + ": canonical bytes differ on " + flavor);
            require(CatalogCore.hash(actual.getBytes(StandardCharsets.UTF_8)).equals(item.getString("sha256")), name + ": hash differs");
            cases.put(name);
        }
        require(expected.equals(CatalogCore.revision(new JSONObject(descriptors.toString()))), "Runtime JSON serialization changed checkpoint");
        cases.put("runtime JSON roundtrip preserves existing descriptor checkpoint");
        JSONObject tampered = new JSONObject(descriptors.toString());
        tampered.getJSONArray("operators").getJSONObject(0).put("nameZh", "changed by test");
        require(!expected.equals(CatalogCore.revision(tampered)), "Modified baseline bypassed SHA256 validation");
        cases.put("a changed descriptor still fails the original baseline digest");
        JSONObject report = new JSONObject().put("pass", true).put("cases", cases).put("runtime", flavor)
            .put("platformQuoteSlash", quote).put("baselineRevision", expected)
            .put("scope", "Shipped CatalogCore and UpdateCore on JVM; Android flavor uses the AOSP platform JSON sources, not an Android device.");
        Files.write(Paths.get(args[2]), report.toString(2).getBytes(StandardCharsets.UTF_8));
        System.out.println(report.toString(2));
    }
}
