package local.r6calls.maps;

import android.content.Context;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Reader;
import java.io.InputStream;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Copy the signed APK's wrapped SVG as data. The JavaScript wrapper is never executed. */
final class BundledMapSnapshot {
    static JSONObject describe(Context context, JSONObject baseline) throws Exception {
        JSONObject result = new JSONObject(baseline.toString());
        String digest = result.optString("svgSha256");
        long bytes = result.optLong("svgBytes", -1);
        if (!digest.matches("[a-f0-9]{64}") || bytes <= 0 || bytes > UpdateCore.MAX_SVG_BYTES)
            throw new IOException("内置底图缺少有效的快照摘要");
        String id = result.getString("id"), expectedWrapper = result.optString("svgAssetSha256");
        if (!UpdateCore.validId(id) || !expectedWrapper.matches("[a-f0-9]{64}")) throw new IOException("内置底图缺少封装摘要");
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        try (InputStream input = context.getAssets().open("img/maps/" + id + ".js")) {
            byte[] buffer = new byte[32768];
            long total = 0;
            for (int n; (n = input.read(buffer)) != -1; ) {
                if ((total += n) > 6 * bytes + 1024) throw new IOException("内置底图封装过大");
                hash.update(buffer, 0, n);
                UpdateTask.checkpoint();
            }
        }
        byte[] digestBytes = hash.digest();
        for (int i = 0; i < digestBytes.length; i++) {
            if ((digestBytes[i] & 255) != Integer.parseInt(expectedWrapper.substring(i * 2, i * 2 + 2), 16))
                throw new IOException("内置底图与随包目录的摘要不一致");
        }
        result.put("floorIds", result.getJSONArray("svgFloorIds"));
        result.put("bytes", bytes).put("sha256", digest).put("origin", "bundled").put("storage", "apk");
        result.remove("svgBytes"); result.remove("svgSha256"); result.remove("svgFloorIds"); result.remove("svgAssetSha256");
        return result;
    }
    private static void expect(Reader input, String value) throws IOException {
        for (int i = 0; i < value.length(); i++) if (input.read() != value.charAt(i)) throw new IOException("内置底图封装格式不兼容");
    }
    private static int escaped(Reader input) throws IOException {
        int c = input.read();
        switch (c) {
            case '"': case '/': case '\\': return c;
            case 'b': return '\b';
            case 'f': return '\f';
            case 'n': return '\n';
            case 'r': return '\r';
            case 't': return '\t';
            case 'u':
                int code = 0;
                for (int i = 0; i < 4; i++) {
                    int digit = Character.digit(input.read(), 16);
                    if (digit < 0) throw new IOException("内置底图的字符转义无效");
                    code = (code << 4) | digit;
                }
                return code;
            default: throw new IOException("内置底图的字符转义无效");
        }
    }
    static void extract(Context context, JSONObject descriptor, File target) throws Exception {
        String id = descriptor.getString("id");
        if (!UpdateCore.validId(id)) throw new IOException("内置底图编号无效");
        long limit = descriptor.getLong("bytes");
        try (BufferedReader input = new BufferedReader(new InputStreamReader(context.getAssets().open("img/maps/" + id + ".js"), StandardCharsets.UTF_8), 32768);
             FileOutputStream stream = new FileOutputStream(target);
             BufferedWriter output = new BufferedWriter(new OutputStreamWriter(stream, StandardCharsets.UTF_8), 32768)) {
            expect(input, "window.__R6_OFFLINE__ = window.__R6_OFFLINE__ || {}; window.__R6_OFFLINE__.maps = window.__R6_OFFLINE__.maps || {}; window.__R6_OFFLINE__.maps[\"" + id + "\"] = \"");
            long characters = 0;
            for (int c; (c = input.read()) != '"'; ) {
                if (c < 32 || ++characters > limit) throw new IOException("内置底图的内容不完整");
                output.write(c == '\\' ? escaped(input) : c);
                if ((characters & 16383) == 0) UpdateTask.checkpoint();
            }
            expect(input, ";");
            for (int c; (c = input.read()) != -1; ) if (!Character.isWhitespace(c)) throw new IOException("内置底图包含多余内容");
            output.flush(); stream.getFD().sync();
        }
        if (target.length() != limit || !descriptor.getString("sha256").equals(UpdateCore.hash(target))) throw new IOException("内置底图快照校验失败");
        UpdateCore.validateSvg(target);
    }
}
