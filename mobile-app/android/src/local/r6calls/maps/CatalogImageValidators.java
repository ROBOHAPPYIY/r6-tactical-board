package local.r6calls.maps;

import android.util.AtomicFile;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Optional HTTP hints only. PNG bytes stay in their existing committed generation. */
final class CatalogImageValidators {
    static final int MAX_BYTES = 1024 * 1024;
    static final int MAX_PATHS = 256 + 2048;
    private final AtomicFile file;
    private final JSONObject previous;
    private final JSONObject next = new JSONObject();

    CatalogImageValidators(File cacheDir) {
        file = new AtomicFile(new File(cacheDir, "r6-icon-validators-v1"));
        previous = read(file);
    }
    static synchronized JSONObject read(AtomicFile file) {
        try (InputStream input = file.openRead()) {
            byte[] signature = new byte[64];
            new java.io.DataInputStream(input).readFully(signature);
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            UpdateCore.copyBounded(input, bytes, MAX_BYTES - 64, System.currentTimeMillis() + 10000);
            byte[] body = bytes.toByteArray();
            if (CatalogCore.hash(body).equals(new String(signature, StandardCharsets.US_ASCII))) {
                JSONObject entries = new JSONObject(new String(body, StandardCharsets.UTF_8));
                if (entries.length() <= MAX_PATHS) return entries;
            }
        } catch (Exception ignored) { /* Missing, evicted, or damaged hints fall back to GET. */ }
        return new JSONObject();
    }
    UpdateHttp.Validators lookup(String path, String digest) {
        UpdateHttp.Validators validators = new UpdateHttp.Validators();
        JSONObject row = previous.optJSONObject(path);
        if (row == null || !digest.equals(row.optString("sha256"))) return validators;
        try {
            URL finalUrl = new URL(row.getString("url"));
            if (!CatalogCore.allowedUrl(finalUrl) || !finalUrl.getPath().endsWith(".png")) return validators;
            String etag = row.optString("etag"), modified = row.optString("modified");
            if (!safeHeader(etag) || !safeHeader(modified)) return validators;
            validators.url = finalUrl.toExternalForm(); validators.etag = etag; validators.modified = modified;
        } catch (Exception ignored) { /* Never send headers taken from an invalid entry. */ }
        return validators;
    }
    private static boolean safeHeader(String value) {
        return value.length() <= 512 && value.matches("[ -~]*");
    }
    void retain(String path) throws Exception {
        JSONObject row = previous.optJSONObject(path);
        if (row != null) next.put(path, row);
    }
    void remember(String path, String digest, UpdateHttp.Validators validators) throws Exception {
        next.remove(path);
        if (validators.etag.isEmpty() && validators.modified.isEmpty() || next.length() >= MAX_PATHS) return;
        next.put(path, new JSONObject().put("sha256", digest).put("url", validators.url)
                .put("etag", validators.etag).put("modified", validators.modified));
    }
    void save() {
        save(file, previous, next);
    }
    static void save(AtomicFile file, JSONObject previous, JSONObject next) {
        try {
            String payload = next.toString();
            if (payload.equals(previous.toString())) return;
            byte[] body = payload.getBytes(StandardCharsets.UTF_8);
            if (body.length > MAX_BYTES - 64) return;
            write(file, CatalogCore.hash(body).getBytes(StandardCharsets.US_ASCII), body);
        } catch (Exception ignored) { /* A write failure only affects the next transfer. */ }
    }
    private static synchronized void write(AtomicFile file, byte[] signature, byte[] body) throws Exception {
        FileOutputStream output = null;
        try {
            output = file.startWrite();
            output.write(signature); output.write(body);
            file.finishWrite(output); output = null;
        } finally { if (output != null) file.failWrite(output); }
    }
}

