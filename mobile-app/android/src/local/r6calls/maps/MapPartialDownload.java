package local.r6calls.maps;

import android.util.AtomicFile;
import java.io.*;
import java.net.URL;
import java.net.SocketTimeoutException;
import java.security.DigestInputStream;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.UUID;

/** One optional private cache entry for a map whose bounded network retries ran out. */
final class MapPartialDownload {
    private static final int FORMAT = 0x52365031;
    private final AtomicFile record;
    private boolean matched;
    private UpdateHttp.MapResume restoredState;
    private String restoredTransaction;
    private long restoredSize, restoredFileSize;

    MapPartialDownload(File cacheDir) {
        record = new AtomicFile(new File(cacheDir, "r6-map-partial"));
    }
    static final class Saved extends IOException {
        Saved(IOException cause, long size) {
            super((cause instanceof SocketTimeoutException || cause instanceof UpdateCore.TransferTimeout.Expired ? "地图源连接超时" : "地图下载中断")
                    + "，已保留 " + sizeText(size) + "。再次下载同一版本时可续传", cause);
        }
        private static String sizeText(long size) {
            if (size < 1024) return size + " B";
            if (size < 1048576) return String.format(Locale.ROOT, "%.1f KB", size / 1024d);
            return String.format(Locale.ROOT, "%.1f MB", size / 1048576d);
        }
    }
    private static MessageDigest digest() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }
    private static void copyExactly(InputStream in, OutputStream out, long count) throws IOException {
        byte[] buffer = new byte[32768];
        while (count > 0) {
            UpdateTask.checkpoint();
            int n = in.read(buffer, 0, (int)Math.min(count, buffer.length));
            if (n < 0) throw new EOFException();
            out.write(buffer, 0, n);
            count -= n;
        }
    }
    private static final class InvalidCache extends IOException {
        InvalidCache() { super("地图续传缓存校验失败"); }
    }
    UpdateHttp.MapResume restore(URL initial, File target) throws IOException {
        FileInputStream saved;
        try { saved = record.openRead(); }
        catch (FileNotFoundException absent) { return null; }
        try (FileInputStream raw = saved) {
            MessageDigest hash = digest();
            DigestInputStream payload = new DigestInputStream(new BufferedInputStream(raw), hash);
            DataInputStream in = new DataInputStream(payload);
            if (in.readInt() != FORMAT) throw new InvalidCache();
            String transaction = in.readUTF();
            String stored = in.readUTF(), requested = initial.toExternalForm();
            if (!requested.equals(stored)) {
                int query = requested.indexOf('?');
                matched = query >= 0 && stored.startsWith(requested.substring(0, query + 1));
                return null;
            }
            matched = true;
            UpdateHttp.MapResume state;
            try { state = UpdateHttp.MapResume.readFrom(in); }
            catch (IOException malformedHeader) { throw new InvalidCache(); }
            long size = in.readLong();
            long fileSize = raw.getChannel().size();
            if (state.retryAt(size) == null || fileSize > UpdateCore.MAX_SVG_BYTES + 8192) throw new InvalidCache();
            try (OutputStream out = new FileOutputStream(target)) { copyExactly(in, out, size); }
            payload.on(false);
            byte[] expected = new byte[32];
            in.readFully(expected);
            if (in.read() != -1 || !MessageDigest.isEqual(expected, hash.digest())) throw new InvalidCache();
            restoredTransaction = transaction;
            restoredSize = size;
            restoredFileSize = fileSize;
            restoredState = state;
            return state;
        } catch (IOException error) {
            // The temporary copy can contain unverified data. Cancellation and storage I/O
            // failures must propagate without invalidating the previously committed cache.
            if (target.isFile() && !target.delete()) throw error;
            if (!(error instanceof InvalidCache || error instanceof EOFException || error instanceof UTFDataFormatException)) throw error;
            discard();
            return null;
        }
    }
    long save(URL initial, File target, UpdateHttp.MapResume state) {
        long size = target.length();
        if (state.retryAt(size) == null) return 0;
        boolean sameVersion = state == restoredState && state.replacements() == 0 && size >= restoredSize;
        if (sameVersion && size == restoredSize && confirms(restoredTransaction, restoredFileSize)) return restoredSize;
        if (write(initial, target, state, size)) return size;
        // The atomic write can roll back even after receiving additional bytes.
        return sameVersion && confirms(restoredTransaction, restoredFileSize) ? restoredSize : 0;
    }
    private boolean confirms(String transaction, long length) {
        try (FileInputStream file = record.openRead()) {
            DataInputStream header = new DataInputStream(file);
            return file.getChannel().size() == length && header.readInt() == FORMAT && transaction.equals(header.readUTF());
        } catch (IOException unavailable) { return false; }
    }
    private boolean write(URL initial, File target, UpdateHttp.MapResume state, long size) {
        String transaction = UUID.randomUUID().toString();
        FileOutputStream raw = null;
        try (InputStream input = new FileInputStream(target)) {
            raw = record.startWrite();
            MessageDigest hash = digest();
            DigestOutputStream payload = new DigestOutputStream(new BufferedOutputStream(raw), hash);
            DataOutputStream out = new DataOutputStream(payload);
            out.writeInt(FORMAT);
            out.writeUTF(transaction);
            out.writeUTF(initial.toExternalForm());
            state.writeTo(out);
            out.writeLong(size);
            copyExactly(input, out, size);
            payload.on(false);
            out.write(hash.digest());
            out.flush();
            UpdateTask.checkpoint();
            record.finishWrite(raw);
            raw = null;
            if (!confirms(transaction, out.size())) return false;
            matched = true;
            return true;
        } catch (IOException unavailable) {
            if (raw != null) record.failWrite(raw);
            return false;
        }
    }
    void discardMatched() { if (matched) discard(); }
    private void discard() {
        record.delete();
        matched = false;
    }
}
