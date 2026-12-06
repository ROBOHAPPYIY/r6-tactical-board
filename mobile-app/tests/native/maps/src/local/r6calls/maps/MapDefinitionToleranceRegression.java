package local.r6calls.maps;

import android.content.Context;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONArray;
import org.json.JSONObject;
import static local.r6calls.maps.NativeUpdateRegression.*;

final class MapDefinitionToleranceRegression {
    static JSONObject floor(int number, Object name) throws Exception {
        return new JSONObject().put("number", number).put("name",name);
    }
    static JSONObject layer(String id) throws Exception { return new JSONObject().put("id",id); }
    static void run(File root, File scratch) throws Exception {
        File work = new File(scratch, "partial-definitions");
        MapUpdateService service=new MapUpdateService(new Context(new File(work,"app"),new File(root,"mobile-app/web")));
        JSONObject map=new JSONObject().put("id","practiceannex").put("name","Practice Annex")
            .put("revision",1).put("minFloorNumber",1).put("maxFloorNumber",2).put("scaleFactor",1);
        JSONObject source=new JSONObject().put("maps",new JSONArray().put(map));
        remoteSvg=SVG.getBytes(StandardCharsets.UTF_8);
        source.put("floors",new JSONArray().put(floor(1,"维修夹层")).put(floor(2,"二层")))
            .put("mapLayers",new JSONArray().put(layer("fh")));
        JSONObject valid=offer(service,source);
        require(request(service,"/api/maps/install?id=practiceannex&revision=1").getBoolean("ok"),"fixture install failed");

        source.put("floors",new JSONArray().put(floor(1,"架空通道")).put(floor(2,JSONObject.NULL)))
            .put("mapLayers",new JSONArray().put(layer("fh")).put(layer("future-hatch")).put(layer("invalid layer")));
        JSONObject partial=offer(service,source);
        require(partial.getJSONArray("floorDefinitions").getJSONObject(0).getString("name").equals("架空通道"),
            "valid new floor name was ignored");
        require(partial.getJSONArray("floorDefinitions").getJSONObject(1).getString("name").equals("二层"),
            "invalid floor row erased the last known name");
        require(partial.getJSONArray("detailLayerIds").toString().equals("[\"fh\",\"future-hatch\"]"),"valid layer missing");
        MapUpdateService reopened=new MapUpdateService(new Context(new File(work,"app"),new File(root,"mobile-app/web")));
        require(published(reopened).getJSONArray("detailLayerIds").toString().equals("[\"fh\",\"future-hatch\"]"),
            "merged layers did not survive cold startup");
        require(published(reopened).getJSONArray("floorDefinitions").getJSONObject(0).getString("name").equals("架空通道"),
            "valid floor name did not survive cold startup");
        JSONObject stats=request(reopened,"/api/maps/check").getJSONObject("ignoredDefinitionRows");
        require(stats.getInt("floors")==1 && stats.getInt("layers")==1,stats.toString());
        cases.add("mixed definition rows preserve the last floor names and import valid floor and layer data across a cold reopen");
        map.put("revision",2);
        source.put("floors",new JSONArray().put(floor(1,"相互冲突")).put(floor(1,"重复编号")).put(floor(2,"上层通道")))
            .put("mapLayers",new JSONArray().put(layer("future-hatch")).put(layer("future-hatch")).put(layer("new-hatch")));
        JSONObject newer=offer(reopened,source);
        JSONArray newerFloors = newer.getJSONArray("floorDefinitions");
        require(newerFloors.getJSONObject(0).getString("name").equals("架空通道"),
            "conflicting floor labels replaced the installed definition");
        require(newer.getJSONArray("detailLayerIds").toString().equals("[\"fh\",\"future-hatch\",\"new-hatch\"]"),
            "partial table did not retain prior layers across a new SVG revision");
        require(request(reopened,"/api/maps/install?id=practiceannex&revision=2").getBoolean("ok"),"new revision did not install");
        require(published(reopened).getJSONArray("floorDefinitions").getJSONObject(1).getString("name").equals("上层通道"),
            "valid definitions in a newer revision were not retained");
        source.put("floors",new JSONArray().put(floor(1,"已定稿")))
            .put("mapLayers",new JSONArray().put(layer("new-hatch")));
        JSONObject complete=offer(reopened,source);
        require(complete.getJSONArray("floorDefinitions").length()==1
            && complete.getJSONArray("detailLayerIds").toString().equals("[\"new-hatch\"]"),
            "complete replacement did not drop obsolete definitions");
        cases.add("duplicate definitions are isolated across map revisions and a complete table can retire obsolete definitions");
        map.put("revision",3);
        source.put("floors",new JSONArray().put(floor(1,"第三版一层")).put(floor(2,JSONObject.NULL)))
            .put("mapLayers",new JSONArray().put(layer("third-hatch")).put(layer("invalid layer")));
        offer(reopened,source);
        readStarted=new CountDownLatch(1);
        releaseRead=new CountDownLatch(1);
        AtomicReference<JSONObject> installResult=new AtomicReference<>();
        AtomicReference<Throwable> installError=new AtomicReference<>();
        Thread download=new Thread(()->{
            try { installResult.set(request(reopened,"/api/maps/install?id=practiceannex&revision=3")); }
            catch(Throwable error) { installError.set(error); }
        });
        download.start();
        try {
            require(readStarted.await(5,TimeUnit.SECONDS),"r3 map did not start transfer");
            readStarted=null;
            cases.add("mixed definition rows preserve the last floor names and import valid floor and layer data across a cold reopen");
        map.put("revision",2);
            source.put("floors",new JSONArray().put(floor(1,"已定稿")).put(floor(2,"另一检查补齐楼层")))
                .put("mapLayers",new JSONArray().put(layer("new-hatch")).put(layer("mid-hatch")));
            require(offer(reopened,source).getJSONArray("floorDefinitions").length()==2,"r2 refresh did not commit");
        } finally {
            releaseRead.countDown();
            download.join(10000);
            readStarted = releaseRead = null;
        }
        require(!download.isAlive() && installError.get()==null && installResult.get().getBoolean("ok"),"r3 install did not commit");
        JSONObject combined=published(reopened);
        require(combined.getJSONArray("floorDefinitions").getJSONObject(1).getString("name").equals("另一检查补齐楼层")
                && combined.getJSONArray("detailLayerIds").toString().equals("[\"new-hatch\",\"mid-hatch\",\"third-hatch\"]"),
            "commit failed to use the freshest definitions when merging partial r3 metadata");
        cases.add("installation merges partial definitions with definitions refreshed while the map was downloading");
    }
}
