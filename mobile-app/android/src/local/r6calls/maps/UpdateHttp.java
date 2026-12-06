package local.r6calls.maps;

import java.io.FilterInputStream;
import java.io.EOFException;
import java.io.DataInput;
import java.io.DataOutput;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.net.URL;
import java.util.zip.GZIPInputStream;

/** Shared transport only. Callers retain their source and response policies. */
final class UpdateHttp {
    interface Source { boolean allowed(URL url); }
    static final class Policy {
        final Source source;
        final String label, accept, userAgent, incomplete, redirectLimit;
        final boolean gzip;
        final long maximumWireBytes;
        final int connectMillis, readMillis;
        Policy(Source source, String label, String accept, String userAgent, boolean gzip,
                long maximumWireBytes, String incomplete, String redirectLimit) {
            this(source, label, accept, userAgent, gzip, maximumWireBytes, incomplete, redirectLimit, 12000, 20000);
        }
        Policy(Source source, String label, String accept, String userAgent, boolean gzip,
                long maximumWireBytes, String incomplete, String redirectLimit, int connectMillis, int readMillis) {
            this.source = source; this.label = label; this.accept = accept; this.userAgent = userAgent;
            this.gzip = gzip; this.maximumWireBytes = maximumWireBytes;
            this.incomplete = incomplete; this.redirectLimit = redirectLimit;
            this.connectMillis = connectMillis; this.readMillis = readMillis;
        }
    }
    static final class Validators {
        String url = "", etag = "", modified = "";
        boolean applies(URL request) {
            return url.equals(request.toExternalForm()) && (!etag.isEmpty() || !modified.isEmpty());
        }
        private static String header(String value) {
            return value != null && value.length() <= 512 && value.matches("[ -~]+") ? value : "";
        }
        void capture(URL request, HttpURLConnection connection) {
            url = request.toExternalForm();
            etag = header(connection.getHeaderField("ETag"));
            modified = header(connection.getHeaderField("Last-Modified"));
        }
    }
    static final class MapResume {
        private URL source;
        private String validator, validatorField;
        private long total, offset;
        private boolean append;
        private int replacements;
        private static boolean validValidator(String field, String value) {
            if (value.isEmpty() || !value.equals(Validators.header(value))) return false;
            if ("ETag".equals(field)) return value.matches("\"[^\"]*\"");
            return "Last-Modified".equals(field) && value.matches("[A-Za-z]{3}, [0-9]{2} [A-Za-z]{3} [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT");
        }

        private void remember(URL url, HttpURLConnection connection, long expected, boolean identity) {
            if (offset > 0) replacements++;
            offset = 0;
            source = null;
            append = false;
            if (replacements > 1 || !identity || expected <= 0 || !"bytes".equalsIgnoreCase(connection.getHeaderField("Accept-Ranges"))) return;
            String etag = Validators.header(connection.getHeaderField("ETag"));
            String modified = Validators.header(connection.getHeaderField("Last-Modified"));
            if (validValidator("ETag", etag)) {
                validator = etag; validatorField = "ETag";
            } else if (validValidator("Last-Modified", modified)) {
                validator = modified; validatorField = "Last-Modified";
            } else return;
            source = url;
            total = expected;
        }

        URL retryAt(long received) {
            if (source == null || received <= 0 || received >= total) return null;
            offset = received;
            return source;
        }

        boolean append() { return append; }
        long retryOffset() { return offset; }
        int replacements() { return replacements; }
        void writeTo(DataOutput out) throws IOException {
            out.writeUTF(source.toExternalForm());
            out.writeUTF(validatorField);
            out.writeUTF(validator);
            out.writeLong(total);
        }
        static MapResume readFrom(DataInput in) throws IOException {
            MapResume state = new MapResume();
            state.source = new URL(in.readUTF());
            state.validatorField = in.readUTF();
            state.validator = in.readUTF();
            state.total = in.readLong();
            if (!UpdateCore.allowedUrl(state.source) || !validValidator(state.validatorField, state.validator)
                    || state.total <= 0 || state.total > UpdateCore.MAX_SVG_BYTES) throw new IOException("地图续传信息无效");
            return state;
        }

        private boolean requests(URL url) { return offset > 0 && source != null && source.toExternalForm().equals(url.toExternalForm()); }
        private void validate(HttpURLConnection connection, long expected, boolean identity) throws IOException {
            String range = "bytes " + offset + "-" + (total - 1) + "/" + total;
            if (!identity || expected != total - offset || !range.equals(connection.getHeaderField("Content-Range"))
                    || !validator.equals(connection.getHeaderField(validatorField))) throw new IOException("地图续传校验失败，原地图已保留");
            append = true;
        }
    }

    static final class MapTransferFailure extends IOException {
        MapTransferFailure(IOException cause) { super(cause.getMessage(), cause); }
        IOException original() { return (IOException) getCause(); }
    }

    static InputStream openMap(URL initial, Policy policy, MapResume resume) throws IOException {
        return open(initial, policy, null, resume);
    }
    private static IOException openFailure(IOException error, boolean ranged) {
        return ranged && (error instanceof SocketTimeoutException || error instanceof SocketException || error instanceof EOFException || error instanceof UnknownHostException)
                ? new MapTransferFailure(error) : error;
    }
    static InputStream open(URL initial, Policy policy) throws IOException {
        return open(initial, policy, null);
    }
    // A null body means the server confirmed the supplied local representation.
    static InputStream open(URL initial, Policy policy, Validators validators) throws IOException {
        return open(initial, policy, validators, null);
    }
    private static InputStream open(URL initial, Policy policy, Validators validators, MapResume resume) throws IOException {
        URL current = initial;
        for (int attempt = 0; attempt < 4; attempt++) {
            UpdateTask.checkpoint();
            if (!policy.source.allowed(current)) throw new IOException(policy.label + "来源地址不受支持");
            final HttpURLConnection connection = (HttpURLConnection)current.openConnection();
            connection.setInstanceFollowRedirects(false); connection.setConnectTimeout(policy.connectMillis); connection.setReadTimeout(policy.readMillis); connection.setUseCaches(false);
            boolean ranged = resume != null && resume.requests(current);
            boolean gzip = !ranged && (policy.gzip || current.getPath().endsWith(".json"));
            connection.setRequestProperty("Accept-Encoding", gzip ? "gzip" : "identity"); connection.setRequestProperty("Accept", policy.accept); connection.setRequestProperty("User-Agent", policy.userAgent);
            if (ranged) {
                connection.setRequestProperty("Range", "bytes=" + resume.offset + "-");
                connection.setRequestProperty("If-Range", resume.validator);
            }
            boolean conditioned = validators != null && validators.applies(current);
            if (conditioned) {
                if (!validators.etag.isEmpty()) connection.setRequestProperty("If-None-Match", validators.etag);
                if (!validators.modified.isEmpty()) connection.setRequestProperty("If-Modified-Since", validators.modified);
            }
            boolean streaming = false;
            try {
              if (ranged) UpdateTask.connect(connection, resume.total, resume.offset);
              else UpdateTask.connect(connection, -1);
              final int code;
              try { code = connection.getResponseCode(); }
              catch (IOException error) { throw openFailure(error, ranged); }
              if (code == HttpURLConnection.HTTP_NOT_MODIFIED) {
                if (!conditioned) throw new IOException(policy.label + "源返回了无对应缓存的 304");
                return null;
              }
              if (code >= 300 && code < 400) {
                String location = connection.getHeaderField("Location");
                if (location == null) throw new IOException(policy.label + "源重定向缺少地址");
                current = new URL(current, location); continue;
              }
              boolean partial = ranged && code == HttpURLConnection.HTTP_PARTIAL;
              if (code != 200 && !partial) throw new IOException(policy.label + "源返回 HTTP " + code);
              String encoding = connection.getHeaderField("Content-Encoding");
              boolean identity = encoding == null || "identity".equalsIgnoreCase(encoding);
              boolean compressed = gzip && "gzip".equalsIgnoreCase(encoding);
              if ((!policy.gzip || ranged) && !identity && !compressed) throw new IOException(policy.label + "传输编码不受支持");
              final long expected = connection.getContentLengthLong();
              if (policy.maximumWireBytes >= 0 && expected > policy.maximumWireBytes) throw new IOException(policy.label + "源文件过大");
              if (partial) {
                resume.validate(connection, expected, identity);
                UpdateTask.connect(connection, resume.total, resume.offset);
              } else {
                UpdateTask.connect(connection, expected);
              }
              final InputStream body;
              try { body = connection.getInputStream(); }
              catch (IOException error) { throw openFailure(error, ranged); }
              // A replacement response whose body never opened has written no bytes.
              // Its validator must never be paired with the old file on the next Range request.
              if (!partial && resume != null) resume.remember(current, connection, expected, identity);
              InputStream network = new FilterInputStream(body) {
                    long received;
                    private IOException readFailure(IOException error) { return resume == null ? error : new MapTransferFailure(error); }
                    private int count(int amount) throws IOException {
                        UpdateTask.received(amount);
                        if (amount == -1) { if (expected >= 0 && received != expected) throw readFailure(new IOException(policy.incomplete)); }
                        else {
                            received += amount;
                            if (policy.maximumWireBytes >= 0 && received > policy.maximumWireBytes) throw new IOException(policy.label + "源文件过大");
                        }
                        return amount;
                    }
                    @Override public int read() throws IOException {
                        UpdateTask.checkpoint();
                        final int value;
                        try { value = in.read(); } catch (IOException error) { throw readFailure(error); }
                        count(value < 0 ? -1 : 1);
                        return value;
                    }
                    @Override public int read(byte[] bytes, int offset, int size) throws IOException {
                        UpdateTask.checkpoint();
                        final int amount;
                        try { amount = in.read(bytes, offset, size); } catch (IOException error) { throw readFailure(error); }
                        return count(amount);
                    }
                };
              if (compressed) network = new GZIPInputStream(network);
              if (validators != null) validators.capture(current, connection);
              streaming = true;
              return new FilterInputStream(network) {
                @Override public void close() throws IOException { try { super.close(); } finally { connection.disconnect(); UpdateTask.disconnect(connection); } }
              };
            } finally {
                if (!streaming) { connection.disconnect(); UpdateTask.disconnect(connection); }
            }
        }
        throw new IOException(policy.redirectLimit);
    }
    private UpdateHttp() { }
}
