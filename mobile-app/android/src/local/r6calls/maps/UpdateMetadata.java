package local.r6calls.maps;

import android.util.AtomicFile;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import org.json.JSONObject;

/** Keeps a validated HTTP representation for each of the three fixed metadata documents. */
final class UpdateMetadata {
    private static final int LIMIT = 2 * 1024 * 1024;
    private final UpdateHttp.Validators validators = new UpdateHttp.Validators();
    private byte[] body;

    static final class Document {
        final JSONObject json;
        final String lastModified;
        Document(UpdateMetadata cached) throws Exception {
            json = new JSONObject(new String(cached.body, StandardCharsets.UTF_8));
            lastModified = cached.validators.modified;
        }
    }

    static JSONObject fetch(File cacheDir, URL url, UpdateHttp.Policy policy, UpdateCore.TransferTimeout timeout) throws Exception {
        return fetchDocument(cacheDir, url, policy, timeout).json;
    }

    static Document fetchDocument(File cacheDir, URL url, UpdateHttp.Policy policy, UpdateCore.TransferTimeout timeout) throws Exception {
        File file = new File(new File(cacheDir, "r6-update-metadata"), url.getPath().substring(url.getPath().lastIndexOf('/') + 1));
        AtomicFile cache = new AtomicFile(file);
        UpdateMetadata saved = read(cache, url);
        boolean revalidating = saved.body != null;
        try (InputStream input = UpdateHttp.open(url, policy, saved.validators)) {
            if (input == null) return new Document(saved);
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            UpdateCore.copyBounded(input, output, LIMIT, timeout);
            saved.body = output.toByteArray();
        }
        Document result = new Document(saved);
        if (revalidating || !saved.validators.modified.isEmpty() || !saved.validators.etag.isEmpty()) {
            if (file.getParentFile().isDirectory() || file.getParentFile().mkdirs()) write(cache, url, saved);
        }
        return result;
    }

    private byte[] digest(URL source) {
        try {
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            for (String field : new String[]{source.toExternalForm(), validators.url, validators.etag, validators.modified}) {
                sha.update(field.getBytes(StandardCharsets.UTF_8)); sha.update((byte)0);
            }
            return sha.digest(body);
        } catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }
    private static synchronized UpdateMetadata read(AtomicFile cache, URL source) {
        try (DataInputStream in = new DataInputStream(cache.openRead())) {
            UpdateMetadata saved = new UpdateMetadata();
            saved.validators.url = in.readUTF(); saved.validators.etag = in.readUTF(); saved.validators.modified = in.readUTF();
            if (saved.validators.etag.isEmpty() && saved.validators.modified.isEmpty()) return new UpdateMetadata();
            int length = in.readInt();
            if (length <= 0 || length > LIMIT) throw new IOException("缓存长度无效");
            byte[] expected = new byte[32]; in.readFully(expected);
            saved.body = new byte[length]; in.readFully(saved.body);
            if (in.read() == -1 && MessageDigest.isEqual(expected, saved.digest(source))) return saved;
        } catch (IOException absentOrInvalid) { /* Re-fetch a missing or incomplete cache entry. */ }
        return new UpdateMetadata();
    }
    private static synchronized void write(AtomicFile cache, URL source, UpdateMetadata value) {
        FileOutputStream stream = null;
        try {
            stream = cache.startWrite();
            DataOutputStream out = new DataOutputStream(stream);
            out.writeUTF(value.validators.url); out.writeUTF(value.validators.etag); out.writeUTF(value.validators.modified);
            out.writeInt(value.body.length); out.write(value.digest(source)); out.write(value.body); out.flush();
            cache.finishWrite(stream);
        } catch (IOException unavailable) {
            if (stream != null) cache.failWrite(stream);
            // Cache storage is optional; the complete network body can still be used.
        }
    }
}
