package local.r6calls.maps;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.AtomicFile;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.json.*;

/** Optional map-library resources. File names in the catalog refer to immutable, local cover bytes. */
final class MapLibraryUpdate {
    static final String THUMBS = "/img/thumbnails/";
    private static final int MAX_COVER = 1024 * 1024;
    final JSONObject library;
    private final File coversDir;
    private final Map<String,byte[]> downloads = new HashMap<>();
    int pending;

    MapLibraryUpdate(File directory, JSONObject previous) throws JSONException {
        coversDir = directory;
        library = previous == null ? new JSONObject() : new JSONObject(previous.toString());
        if (!library.has("covers")) library.put("covers", new JSONObject());
    }

    private static UpdateHttp.Policy policy(String path, String mime, int limit) {
        return new UpdateHttp.Policy(u -> UpdateCore.allowedUrl(u) && path.equals(u.getFile()) && u.getRef() == null,
                "地图图库", mime, "R6-Offline-Maps-Android", true, limit, "图库文件不完整", "图库跳转过多", 2500, 3500);
    }
    private static byte[] fetch(String path, String mime, int limit) throws IOException {
        try (InputStream in = UpdateHttp.open(new URL("https://www.r6calls.com" + path), policy(path, mime, limit))) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            UpdateCore.copyBounded(in, out, limit, System.currentTimeMillis() + 6000);
            return out.toByteArray();
        }
    }
    static JSONObject pools(JSONObject source) throws JSONException {
        JSONArray rows = source.getJSONArray("pools");
        if (rows.length() > 64) throw new JSONException("图池数量异常");
        JSONObject result = new JSONObject();
        for (int i=0;i<rows.length();i++) {
            JSONObject row=rows.getJSONObject(i); String key=row.optString("id");
            if (!key.equals("ranked") && !key.equals("unranked")) continue;
            JSONArray ids=row.getJSONArray("mapIds");
            if (result.has(key) || ids.length()==0 || ids.length()>128) throw new JSONException("图池名单不完整");
            Set<String> unique=new HashSet<>();
            for (int n=0;n<ids.length();n++)
                if (!(ids.get(n) instanceof String) || !UpdateCore.validId(ids.getString(n)) || !unique.add(ids.getString(n))) throw new JSONException("图池地图编号异常");
            result.put(key,ids);
        }
        if (result.length()!=2) throw new JSONException("图池缺少排位或标准名单");
        return result;
    }
    void prepare(Set<String> ids, JSONObject packaged, Map<String,String> stamps) throws Exception {
        try { library.put("pools",pools(new JSONObject(new String(fetch("/data/dataHome.json","application/json",256*1024),StandardCharsets.UTF_8)))); }
        catch (IOException | JSONException unavailable) { pending++; UpdateTask.checkpoint(); }
        JSONObject covers=library.getJSONObject("covers");
        List<String> order=new ArrayList<>(ids);
        Collections.sort(order,(a,b)->Boolean.compare(packaged.has(a),packaged.has(b)));
        long deadline=System.currentTimeMillis()+10000;
        int total=0;
        for (String id : order) {
            String stamp=stamps.get(id);
            JSONObject old=covers.optJSONObject(id);
            if (stamp!=null && stamp.equals(packaged.optString(id))) { covers.remove(id); continue; }
            if (stamp==null && (packaged.has(id) || old!=null)) continue;
            if (stamp==null) stamp="unlisted";
            if (old!=null && stamp.equals(old.optString("stamp"))) {
                String digest=old.optString("hash");
                if (digest.matches("[0-9a-f]{64}")) {
                    File cached=file(coversDir,digest);
                    if (cached.isFile() && digest.equals(UpdateCore.hash(cached))) continue;
                }
            }
            if (System.currentTimeMillis()>deadline || total>=3*MAX_COVER) { pending++; continue; }
            try {
                byte[] bytes=fetch(THUMBS+id+".webp","image/webp",MAX_COVER);
                validateCover(bytes);
                String hash=digest(bytes);
                downloads.put(hash,bytes); total+=bytes.length;
                covers.put(id,new JSONObject().put("hash",hash).put("stamp",stamp));
            } catch (IOException unavailable) { pending++; UpdateTask.checkpoint(); }
        }
    }
    private static void validateCover(byte[] bytes) throws IOException {
        if (bytes.length<20 || !new String(bytes,0,4,StandardCharsets.US_ASCII).equals("RIFF")
                || !new String(bytes,8,4,StandardCharsets.US_ASCII).equals("WEBP")) throw new IOException("封面格式无效");
        BitmapFactory.Options bounds=new BitmapFactory.Options(); bounds.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(bytes,0,bytes.length,bounds);
        if (bounds.outWidth<=0 || bounds.outHeight<=0 || (long)bounds.outWidth*bounds.outHeight>4194304L) throw new IOException("封面尺寸无效");
        Bitmap image=BitmapFactory.decodeByteArray(bytes,0,bytes.length);
        if (image==null) throw new IOException("封面损坏");
        image.recycle();
    }
    private static String digest(byte[] bytes) throws Exception {
        StringBuilder hex=new StringBuilder(64);
        for(byte b:MessageDigest.getInstance("SHA-256").digest(bytes)) hex.append(String.format(Locale.ROOT,"%02x",b & 255));
        return hex.toString();
    }
    static File file(File directory,String hash) throws IOException {
        if (!hash.matches("[0-9a-f]{64}")) throw new IOException("无效封面编号");
        return new File(directory,"cover-"+hash+".webp");
    }
    void saveImages() throws IOException {
        for (Map.Entry<String,byte[]> row:downloads.entrySet()) {
            File dest=file(coversDir,row.getKey());
            if (dest.isFile() && row.getKey().equals(UpdateCore.hash(dest))) continue;
            AtomicFile atomic=new AtomicFile(dest); FileOutputStream stream=atomic.startWrite();
            try { stream.write(row.getValue()); atomic.finishWrite(stream); }
            catch (IOException error) { atomic.failWrite(stream); throw error; }
        }
    }
    void pruneImages() {
        JSONObject covers=library.optJSONObject("covers"); Set<String> active=new HashSet<>();
        for(Iterator<String> it=covers.keys();it.hasNext();) {
            JSONObject row=covers.optJSONObject(it.next()); if(row!=null) active.add("cover-"+row.optString("hash")+".webp");
        }
        File[] files=coversDir.listFiles();
        if(files!=null) for(File f:files) if(f.getName().matches("cover-[0-9a-f]{64}\\.webp") && !active.contains(f.getName())) f.delete();
    }
}
