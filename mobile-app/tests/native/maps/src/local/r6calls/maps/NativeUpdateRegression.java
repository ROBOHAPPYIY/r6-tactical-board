package local.r6calls.maps;

import android.content.Context;
import android.net.Uri;
import android.util.AtomicFile;
import android.webkit.WebResourceResponse;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

public final class NativeUpdateRegression {
  static final List<String> cases=new ArrayList<>();
  static byte[] remoteSvg; static String remoteMetadata; static boolean failRead, redirectForeign; static long lengthDelta; static int remoteCalls;
  static CountDownLatch readStarted, releaseRead;
  static final String SVG="<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"20 30 800 400\"><defs><path id=\"a\" d=\"M0 0h10\"/></defs><g id=\"Floor 1\"><rect width=\"100\" height=\"100\"/></g><g id=\"Floor 2\"/></svg>";
  static final class FakeConnection extends HttpURLConnection {
    byte[] value;
    private final CountDownLatch started = readStarted, released = releaseRead;
    FakeConnection(URL url) {super(url);value=url.getPath().endsWith(".json")?remoteMetadata.getBytes(StandardCharsets.UTF_8):remoteSvg;remoteCalls++;}
    public void connect(){} public void disconnect(){} public boolean usingProxy(){return false;}
    public int getResponseCode(){return redirectForeign?302:200;}
    public String getHeaderField(String name){return name.equalsIgnoreCase("Location")&&redirectForeign?"https://example.com/map.svg":null;}
    public long getContentLengthLong(){return value.length+lengthDelta;}
    public InputStream getInputStream() throws IOException {
      if(failRead)throw new IOException("simulated network disconnect");
      final ByteArrayInputStream bytes=new ByteArrayInputStream(value);
      return new FilterInputStream(bytes){ boolean first=true; public int read(byte[] b,int off,int len)throws IOException {
        if(first&&started!=null){first=false;started.countDown();try{if(!released.await(5,TimeUnit.SECONDS))throw new IOException("test wait timeout");}catch(InterruptedException e){throw new IOException(e);}}
        return in.read(b,off,len);
      }};
    }
  }
  static void require(boolean value,String message){if(!value)throw new AssertionError(message);}
  static JSONObject request(MapUpdateService service,String path)throws Exception{
    WebResourceResponse response=service.handle(Uri.parse("https://appassets.androidplatform.net"+path),false);
    try(InputStream input=response.data){return new JSONObject(new String(readAll(input),StandardCharsets.UTF_8));}
  }
  static byte[] readAll(InputStream input)throws IOException{ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buf=new byte[8192];int n;while((n=input.read(buf))!=-1)out.write(buf,0,n);return out.toByteArray();}
  static JSONObject check(MapUpdateService service,int revision)throws Exception{
    JSONObject document=new JSONObject(remoteMetadata);document.getJSONArray("maps").getJSONObject(0).put("revision",revision);remoteMetadata=document.toString();
    JSONObject response=request(service,"/api/maps/check");require(response.getBoolean("ok"),response.toString());return response;
  }
  static File fixture(File dir,String name,String value)throws IOException{File file=new File(dir,name);Files.write(file.toPath(),value.getBytes(StandardCharsets.UTF_8));return file;}
  static void rejects(File dir,String value)throws Exception{try{UpdateCore.validateSvg(fixture(dir,"invalid.svg",value));throw new AssertionError("unsafe SVG accepted");}catch(IOException expected){}}
  static JSONObject stored(File files)throws Exception{return new JSONObject(new String(Files.readAllBytes(new File(files,"map-updates/catalog.json").toPath()),StandardCharsets.UTF_8)).getJSONObject("maps").getJSONObject("bank");}
  static void previous(MapUpdateService service,File files,String filename)throws Exception{JSONObject status=request(service,"/api/maps/status");require(status.getJSONArray("installed").getJSONObject(0).getInt("revision")==12,"old version lost");require(new File(files,"map-updates/"+filename).isFile(),"old file lost");}
  static JSONObject offer(MapUpdateService service, JSONObject source) throws Exception {
    remoteMetadata = source.toString();
    JSONObject response = request(service, "/api/maps/check");
    require(response.getBoolean("ok"), response.toString());
    return response.getJSONArray("maps").getJSONObject(0);
  }
  static JSONObject published(MapUpdateService service) throws Exception {
    return request(service, "/api/maps/status").getJSONArray("installed").getJSONObject(0);
  }
  static void mapCatalogTolerance(File root, File scratch) throws Exception {
    File files = new File(scratch, "catalog-tolerance");
    Context context = new Context(files, new File(root, "mobile-app/web"));
    MapUpdateService service = new MapUpdateService(context);
    MapHistoryRegression.install(service, "bank", 12);
    MapHistoryRegression.install(service, "bank", 13);
    JSONObject bankVersions = MapHistoryRegression.list(service, "bank");
    require(bankVersions.getJSONObject("latest").getInt("revision") == 13
        && bankVersions.getJSONObject("previous").getInt("revision") == 12, bankVersions.toString());

    JSONObject upstream = new JSONObject(remoteMetadata);
    JSONObject bank = upstream.getJSONArray("maps").getJSONObject(0);
    JSONObject valid = new JSONObject(bank.toString()).put("id", "practiceannex").put("name", "Practice Annex");
    JSONObject repeated = new JSONObject(bank.toString()).put("id", "ambiguous");
    JSONObject malformedCopy = new JSONObject(repeated.toString()).put("name", JSONObject.NULL);
    bank.put("revision", 14).remove("maxFloorNumber");
    upstream.put("maps", new JSONArray().put(valid).put(bank).put(repeated).put(malformedCopy).put(JSONObject.NULL));
    remoteMetadata = upstream.toString();
    JSONObject response = request(service, "/api/maps/check");
    require(response.getBoolean("ok") && response.getInt("ignoredMapRows") == 4, response.toString());
    JSONObject reasons = response.getJSONObject("ignoredMapReasons");
    require(reasons.getInt("invalidFields") == 2 && reasons.getInt("duplicateIds") == 2, reasons.toString());
    JSONArray offers = response.getJSONArray("maps");
    require(offers.length() == 1 && "practiceannex".equals(offers.getJSONObject(0).getString("id")), offers.toString());
    require(!request(service, "/api/maps/install?id=bank&revision=14").getBoolean("ok"), "malformed row was installable");
    require(!request(service, "/api/maps/install?id=ambiguous&revision=13").getBoolean("ok"), "ambiguous row was installable");
    require(request(service, "/api/maps/install?id=practiceannex&revision=13").getBoolean("ok"), "healthy row was not installable");
    cases.add("mixed catalog offers the healthy map, reports field errors and both sides of a duplicate, and does not install rejected rows");

    JSONObject equivalent = new JSONObject(valid.toString()).put("unusedSourceField", "ignored");
    JSONObject equivalentSource = new JSONObject(upstream.toString()).put("maps", new JSONArray().put(valid).put(equivalent));
    remoteMetadata = equivalentSource.toString();
    JSONObject combined = request(service, "/api/maps/check");
    JSONArray unique = combined.getJSONArray("maps");
    require(unique.length() == 1 && "practiceannex".equals(unique.getJSONObject(0).getString("id")), combined.toString());
    require(combined.getInt("ignoredMapRows") == 1 && combined.getJSONObject("ignoredMapReasons").getInt("duplicateIds") == 1,
        combined.toString());
    require(request(service, "/api/maps/install?id=practiceannex&revision=13").getBoolean("ok"), "equal copies hid the checked version");
    JSONObject conflicting = new JSONObject(equivalent.toString()).put("scaleFactor", valid.getDouble("scaleFactor") + .01);
    equivalentSource.put("maps", new JSONArray().put(valid).put(equivalent).put(conflicting).put(repeated));
    remoteMetadata = equivalentSource.toString();
    JSONObject result = request(service, "/api/maps/check");
    require(result.getJSONArray("maps").length() == 1 && "ambiguous".equals(result.getJSONArray("maps").getJSONObject(0).getString("id")),
        result.toString());
    require(result.getJSONObject("ignoredMapReasons").getInt("duplicateIds") == 3, result.toString());
    require(!request(service, "/api/maps/install?id=practiceannex&revision=13").getBoolean("ok"), "differing map metadata reused an old candidate");
    cases.add("equivalent map catalog rows produce one installable candidate, while any conflicting sibling quarantines the entire id");

    JSONObject bankCandidate = new JSONObject(bank.toString()).put("maxFloorNumber", 2);
    JSONObject accepted = new JSONObject(upstream.toString()).put("maps", new JSONArray().put(bankCandidate));
    for (Object invalidSource : Arrays.asList(new JSONArray().put(bank).put(JSONObject.NULL), new JSONObject().put("bank", bank))) {
      require(offer(service, accepted).getInt("revision") == 14, "missing checked version for rejection test");
      remoteMetadata = upstream.put("maps", invalidSource).toString();
      WebResourceResponse rejected = service.handle(Uri.parse("https://appassets.androidplatform.net/api/maps/check"), false);
      try (InputStream data = rejected.data) {
        require(rejected.statusCode == 422 && !new JSONObject(new String(readAll(data), StandardCharsets.UTF_8)).getBoolean("ok"),
            "invalid catalog was not rejected");
      }
      require(!request(service, "/api/maps/install?id=bank&revision=14").getBoolean("ok"), "rejected catalog left an old version installable");
    }
    MapUpdateService reopened = new MapUpdateService(context);
    JSONObject keptVersions = MapHistoryRegression.list(reopened, "bank");
    require(keptVersions.similar(bankVersions), "cold start lost an installed version: " + keptVersions);
    require(MapHistoryRegression.list(reopened, "practiceannex").getJSONObject("latest").getInt("revision") == 13,
        "cold start lost installed online-only map");
    MapHistoryRegression.exactSvg(reopened, keptVersions.getJSONObject("previous"), scratch);
    cases.add("an all-invalid or structurally changed catalog revokes the old candidate, and cold start retains a new map and exact older Bank SVG");
  }
  static void mapDefinitions(File root, File scratch) throws Exception {
    File files = new File(scratch, "definitions");
    Context context = new Context(files, new File(root, "mobile-app/web"));
    MapUpdateService service = new MapUpdateService(context);
    JSONObject upstream = new JSONObject(new String(Files.readAllBytes(new File(root, "work/mobile-update-remote-dataMap.json").toPath()), StandardCharsets.UTF_8));
    JSONObject bank = upstream.getJSONArray("maps").getJSONObject(0);
    require("bank".equals(bank.getString("id")), "unexpected fixture");
    bank.put("revision", 12);
    upstream.put("maps", new JSONArray().put(bank));
    JSONArray floors = upstream.getJSONArray("floors"), layers = upstream.getJSONArray("mapLayers");
    upstream.remove("floors"); upstream.remove("mapLayers");
    JSONObject legacy = offer(service, upstream);
    require(!legacy.has("floorDefinitions") && !legacy.has("detailLayerIds"), "missing metadata produced defaults");
    request(service, "/api/maps/install?id=bank&revision=12").getJSONObject("map");
    JSONObject before = stored(files);
    require(!published(new MapUpdateService(context)).has("floorDefinitions"), "legacy record was not readable");
    cases.add("maps without optional global definition tables still install and reopen offline");

    upstream.put("floors", floors).put("mapLayers", layers);
    int previousRequests = remoteCalls;
    JSONObject offered = offer(service, upstream);
    JSONObject restored = published(new MapUpdateService(context));
    require(offered.getJSONArray("detailLayerIds").length() == layers.length() &&
            restored.getJSONArray("floorDefinitions").length() == floors.length(), "official table was truncated");
    for (int n = 0; n < floors.length(); n++) {
      JSONObject original = floors.getJSONObject(n), floor = restored.getJSONArray("floorDefinitions").getJSONObject(n);
      require(floor.length() == 2 && floor.getInt("number") == original.getInt("number") &&
              floor.getString("name").equals(original.getString("name")), "extra fields or floor label drift");
    }
    for (int n = 0; n < layers.length(); n++)
      require(restored.getJSONArray("detailLayerIds").getString(n).equals(layers.getJSONObject(n).getString("id")), "unexpected layer ID");
    request(service, "/api/maps/install?id=bank&revision=12").getJSONObject("map");
    require(remoteCalls == previousRequests + 1 && before.getString("file").equals(stored(files).getString("file")) &&
            before.getLong("updatedAt") == stored(files).getLong("updatedAt") && before.getString("sha256").equals(restored.getString("sha256")), "old SVG was replaced");
    cases.add("one metadata request backfills an old same-revision map, preserving the SVG generation, timestamp and digest across cold reopen");

    JSONArray nextFloors = new JSONArray().put(new JSONObject().put("number", -2).put("name", "Deep Basement").put("css", "do-not-import"));
    JSONArray nextLayers = new JSONArray().put(new JSONObject().put("id", "new-layer-2").put("css", "do-not-import"));
    upstream.put("floors", nextFloors).put("mapLayers", nextLayers);
    AtomicFile.failNextFinish = true;
    remoteMetadata = upstream.toString();
    require(!request(service, "/api/maps/check").getBoolean("ok"), "false success after silent disk rollback");
    require(restored.getJSONArray("floorDefinitions").toString().equals(published(new MapUpdateService(context)).getJSONArray("floorDefinitions").toString()), "write failure changed active definitions");
    offered = offer(service, upstream);
    require(offered.getJSONArray("detailLayerIds").getString(0).equals("new-layer-2"), "new declared layer lost");
    AtomicFile.failNextFinish = true;
    offer(service, upstream);
    require(AtomicFile.failNextFinish, "unchanged definitions rewrote the disk catalog"); AtomicFile.failNextFinish = false;
    cases.add("same-revision metadata changes detect silent storage rollback, retry cleanly and skip rewriting an identical catalog");

    JSONArray tooManyFloors = new JSONArray(), tooManyLayers = new JSONArray();
    for (int i = 0; i < 65; i++) {
      tooManyFloors.put(new JSONObject().put("number", i).put("name", "Floor"));
      tooManyLayers.put(new JSONObject().put("id", "layer" + i));
    }
    for (Object[] invalid : new Object[][] {
      {tooManyFloors, tooManyLayers}, {new JSONArray(), new JSONArray()}, {"bad", JSONObject.NULL},
      {new JSONArray().put(new JSONObject().put("number", 2.5).put("name", "Half")), new JSONArray().put(new JSONObject().put("id", "../wall"))},
      {new JSONArray().put(new JSONObject().put("number", 2).put("name", "\ufeff")), new JSONArray().put(new JSONObject().put("id", ""))},
      {new JSONArray().put(new JSONObject().put("number", 31).put("name", "Floor")), new JSONArray().put(new JSONObject().put("id", new String(new char[33]).replace('\0','x')))},
      {new JSONArray().put(new JSONObject().put("number", 2).put("name", new String(new char[65]).replace('\0','n'))), new JSONArray().put(1)},
      {new JSONArray().put(nextFloors.getJSONObject(0)).put(nextFloors.getJSONObject(0)), new JSONArray().put(nextLayers.getJSONObject(0)).put(nextLayers.getJSONObject(0))}
    }) {
      upstream.put("floors", invalid[0]).put("mapLayers", invalid[1]);
      offered = offer(service, upstream);
      require("Deep Basement".equals(offered.getJSONArray("floorDefinitions").getJSONObject(0).getString("name")) &&
              "new-layer-2".equals(offered.getJSONArray("detailLayerIds").getString(0)), "malformed table replaced good values");
    }
    cases.add("over-limit, empty, mistyped, unsafe, blank or duplicate optional definitions preserve both cached tables without failing the map check");

    JSONObject otherMap = new JSONObject(bank.toString()).put("id", "another");
    upstream.put("maps", new JSONArray().put(otherMap)).put("mapLayers", layers);
    offered = offer(service, upstream);
    require("another".equals(offered.getString("id")) && !offered.has("floorDefinitions"), "other map inherited cached floor definitions");
    require(published(new MapUpdateService(context)).getJSONArray("detailLayerIds").getString(0).equals("new-layer-2"), "a different map at the same revision changed bank");
    cases.add("a different map at the same revision neither inherits nor replaces the installed map's definitions");

    bank.put("revision", 13);
    upstream.put("maps", new JSONArray().put(bank));
    upstream.put("mapLayers", layers);
    offered = offer(service, upstream);
    require(!offered.has("floorDefinitions") && offered.has("detailLayerIds"), "bad floor table hid independently good layers");
    require(published(new MapUpdateService(context)).getJSONArray("detailLayerIds").getString(0).equals("new-layer-2"), "different revision changed old map");
    JSONObject installed = request(service, "/api/maps/install?id=bank&revision=13").getJSONObject("map");
    require(installed.getJSONArray("detailLayerIds").length() == layers.length() &&
            "Deep Basement".equals(installed.getJSONArray("floorDefinitions").getJSONObject(0).getString("name")), "new revision lost previous good definitions");
    require(published(new MapUpdateService(context)).getJSONArray("floorIds").toString().equals("[1,2]"), "global table overrode SVG floor IDs");
    cases.add("a new revision keeps previous valid floor definitions when only the layer table is usable, and always retains the actual SVG floor IDs");
  }
  static void concurrentMapChecks(File root, File scratch, boolean rejectNewer, boolean recreateActivity) throws Exception {
    File files = new File(scratch, recreateActivity ? "newer-check-recreated-activity"
        : rejectNewer ? "newer-check-rejected" : "newer-check-accepted");
    MapUpdateService service = new MapUpdateService(new Context(files, new File(root, "mobile-app/web")));
    MapHistoryRegression.prepare(service, "bank", 13);
    CountDownLatch reading = new CountDownLatch(1), resume = new CountDownLatch(1);
    readStarted = reading;
    releaseRead = resume;
    ExecutorService worker = Executors.newSingleThreadExecutor();
    try {
      Future<WebResourceResponse> old = worker.submit(() -> service.handle(
          Uri.parse("https://appassets.androidplatform.net/api/maps/check"), false));
      require(reading.await(5, TimeUnit.SECONDS), "older check did not reach the response");
      readStarted = null;
      releaseRead = null;
      MapUpdateService latestService = recreateActivity
          ? new MapUpdateService(new Context(files, new File(root, "mobile-app/web"))) : service;
      if (rejectNewer) {
        remoteMetadata = "{\"maps\":[]}";
        WebResourceResponse rejected = latestService.handle(Uri.parse("https://appassets.androidplatform.net/api/maps/check?task=newer"), false);
        require(rejected.statusCode == 422, "newer invalid catalog was not rejected");
        rejected.data.close();
      } else {
        MapHistoryRegression.prepare(latestService, "bank", 14);
      }
      resume.countDown();
      WebResourceResponse earlier = old.get(5, TimeUnit.SECONDS);
      require(earlier.statusCode == 409, "older success was not recognized as superseded");
      earlier.data.close();
      require(!request(service, "/api/maps/install?id=bank&revision=13").getBoolean("ok"), "older candidate was published");
      if (!rejectNewer) {
        require(request(latestService, "/api/maps/install?id=bank&revision=14").getBoolean("ok"), "newest candidate was overwritten");
        require(published(latestService).getInt("revision") == 14, "newest candidate did not install");
      }
    } finally {
      readStarted = null;
      releaseRead = null;
      resume.countDown();
      worker.shutdownNow();
    }
  }
  public static void main(String[] args)throws Exception {
    File root=new File(args[0]),scratch=new File(args[1]);scratch.mkdirs();
    remoteMetadata=new String(Files.readAllBytes(new File(root,"work/mobile-update-remote-dataMap.json").toPath()),StandardCharsets.UTF_8);remoteSvg=SVG.getBytes(StandardCharsets.UTF_8);
    URL.setURLStreamHandlerFactory(protocol->protocol.equals("https")?new URLStreamHandler(){protected URLConnection openConnection(URL url){return new FakeConnection(url);}}:null);
    require(UpdateCore.allowedUrl(new URL("https://www.r6calls.com/img/maps/bank.svg")),"source denied");
    for(String url:Arrays.asList("http://www.r6calls.com/map.svg","https://example.com/map.svg","https://user@www.r6calls.com/map.svg","https://www.r6calls.com:444/map.svg")) require(!UpdateCore.allowedUrl(new URL(url)),"foreign source accepted");
    require(!UpdateCore.validId("../bank")&&!UpdateCore.validId("BANK"),"unsafe ID accepted");cases.add("fixed HTTPS source, default port and map ID restrictions reject foreign URLs and traversal");

    try{UpdateCore.copyBounded(new ByteArrayInputStream(new byte[20]),new ByteArrayOutputStream(),10,System.currentTimeMillis()+10000);throw new AssertionError();}catch(IOException expected){}
    try{UpdateCore.copyBounded(new ByteArrayInputStream(new byte[20]),new ByteArrayOutputStream(),100,System.currentTimeMillis()-1);throw new AssertionError();}catch(IOException expected){}
    cases.add("streaming copy enforces byte limits and deadlines");

    long[] clockNanos = {0};
    UpdateCore.TransferTimeout slowTransfer = new UpdateCore.TransferTimeout(180000, () -> clockNanos[0]);
    byte[] body = {1, 2, 3, 4, 5, 6};
    InputStream paced = new ByteArrayInputStream(body) {
      @Override public int read(byte[] target, int offset, int length) {
        int count = super.read(target, offset, Math.min(1, length));
        if (count > 0) clockNanos[0] += TimeUnit.SECONDS.toNanos(60);
        return count;
      }
    };
    ByteArrayOutputStream collected = new ByteArrayOutputStream();
    require(UpdateCore.copyBounded(paced, collected, body.length, slowTransfer) == body.length, "slow transfer length");
    require(Arrays.equals(collected.toByteArray(), body), "slow transfer payload");
    cases.add("a map body with advancing bytes for six simulated minutes survives the previous three-minute native deadline");
    clockNanos[0] += TimeUnit.SECONDS.toNanos(179);
    slowTransfer.check(0);
    clockNanos[0] += TimeUnit.SECONDS.toNanos(1);
    try {
      UpdateCore.copyBounded(new ByteArrayInputStream(new byte[]{7}), collected, 1, slowTransfer);
      throw new AssertionError("stalled transfer resumed after expiry");
    } catch (IOException expected) { require(expected.getMessage().contains("超时"), "wrong idle timeout"); }
    require(Arrays.equals(collected.toByteArray(), body), "late bytes reached destination");
    cases.add("empty progress and a range retry cannot restart the idle budget, and bytes arriving after expiry are not published");

    File liveBank=new File(root,"work/mobile-update-live-bank.svg");
    UpdateCore.SvgInfo bank=UpdateCore.validateSvg(liveBank);
    require(bank.floors.equals(Arrays.asList(0,1,2,3)),"live Bank floor mismatch");require(bank.viewBox[2]>0,"live Bank viewBox");
    File liveNormalized=new File(scratch,"live-bank-normalized.svg");UpdateCore.canonicalizeSvg(liveBank,liveNormalized);UpdateCore.SvgInfo normalizedBank=UpdateCore.validateSvg(liveNormalized);
    require(normalizedBank.floors.equals(bank.floors)&&Arrays.equals(normalizedBank.viewBox,bank.viewBox),"live canonical SVG coordinates changed");
    cases.add("real 25.5 MB website Bank SVG passes streaming validation, canonical conversion and matching floor/viewBox extraction");

    String prolog="\uFEFF<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!-- before <svg> -->\n";
    File decorated=fixture(scratch,"decorated.svg",prolog+SVG.replace("<defs>","<text><![CDATA[literal </svg> text]]></text><defs>")+"\n<!-- after </svg> -->\n"),canonical=new File(scratch,"canonical.svg");
    UpdateCore.validateSvg(decorated);UpdateCore.canonicalizeSvg(decorated,canonical);String normalized=new String(Files.readAllBytes(canonical.toPath()),StandardCharsets.UTF_8);
    require(normalized.startsWith("<svg")&&normalized.endsWith("</svg>"),"native output incompatible with frontend root checks");require(normalized.contains("literal &lt;/svg&gt; text")||normalized.contains("literal &lt;/svg> text"),"CDATA close-root text corrupted");UpdateCore.validateSvg(canonical);
    cases.add("SAX conversion removes BOM, XML declaration and outer comments while preserving CDATA containing a literal closing SVG tag");

    for(String bad:Arrays.asList(SVG.replace("<svg ","<!DOCTYPE svg [<!ENTITY x SYSTEM 'file:///no'>]><svg "),SVG.replace("<rect ","<rect onclick=\"x()\" "),SVG.replace("<defs>","<script>x()</script><defs>"),SVG.replace("<defs>","<foreignObject/><defs>"),SVG.replace("<defs>","<image href=\"https://example.com/x.png\"/><defs>"),SVG.replace("<defs>","<style>@import 'https://example.com/x.css';</style><defs>"),SVG.substring(0,SVG.length()-7))) rejects(scratch,bad);
    cases.add("malformed XML, DTD/entities, active content, handlers and external image/style resources are rejected");

    String image="data:image/png;base64,AAAA",expected="data:image/webp;base64,BBBB";
    File input=fixture(scratch,"images.svg",SVG.replace("<defs>","<image href=\""+image+"\"/><defs>")),output=new File(scratch,"optimized.svg");
    UpdateCore.optimizeImages(input,output,data->expected);require(new String(Files.readAllBytes(output.toPath()),StandardCharsets.UTF_8).contains(expected),"image conversion substitution missing");UpdateCore.validateSvg(output);
    UpdateCore.optimizeImages(input,output,data->null);require(Arrays.equals(Files.readAllBytes(input.toPath()),Files.readAllBytes(output.toPath())),"safe-original fallback changed SVG");
    cases.add("streaming embedded-image replacement preserves SVG and safely retains originals when a decoder cannot convert");

    File files=new File(scratch,"app-files");files.mkdirs();Context context=new Context(files,new File(root,"mobile-app/web"));MapUpdateService service=new MapUpdateService(context);
    require(request(service,"/api/maps/status").getJSONArray("installed").length()==0,"startup cache not empty");require(remoteCalls==0,"status contacted internet");
    require(!request(service,"/api/maps/install?id=bank&revision=12").getBoolean("ok"),"install without check accepted");
    require(service.handle(Uri.parse("https://appassets.androidplatform.net/api/maps/check"),true).statusCode==403,"API allowed mainframe");
    require(!request(service,"/api/maps/install?id=..%2Fbank&revision=12").getBoolean("ok"),"unsafe query accepted");
    cases.add("local status stays offline, API cannot open as a page, and unchecked/invalid installs are refused");

    check(service,12);JSONObject installed=request(service,"/api/maps/install?id=bank&revision=12");require(installed.getBoolean("ok"),installed.toString());
    require(installed.getJSONObject("map").getJSONArray("floorIds").length()==2,"floor metadata lost");String priorFile=stored(files).getString("file"),priorHash=stored(files).getString("sha256");
    require(request(new MapUpdateService(context),"/api/maps/status").getJSONArray("installed").getJSONObject(0).getInt("revision")==12,"restart cache lost");
    int before=remoteCalls;require(request(service,"/api/maps/install?id=bank&revision=12").getBoolean("ok"),"idempotent install failed");require(before==remoteCalls,"repeat install redownloaded");
    cases.add("successful install publishes SVG and matching hash metadata atomically, restores after service restart and reuses identical versions");

    check(service,13);remoteSvg=SVG.substring(0,SVG.length()-7).getBytes(StandardCharsets.UTF_8);require(!request(service,"/api/maps/install?id=bank&revision=13").getBoolean("ok"),"malformed install applied");previous(service,files,priorFile);
    remoteSvg=SVG.getBytes(StandardCharsets.UTF_8);failRead=true;require(!request(service,"/api/maps/install?id=bank&revision=13").getBoolean("ok"),"network failure applied");failRead=false;previous(service,files,priorFile);
    lengthDelta=20;require(!request(service,"/api/maps/install?id=bank&revision=13").getBoolean("ok"),"truncated HTTP body accepted");lengthDelta=0;previous(service,files,priorFile);
    require(priorHash.equals(UpdateCore.hash(new File(files,"map-updates/"+priorFile))),"old SVG changed");
    cases.add("malformed downloads, network interruption and HTTP length mismatch retain the previous readable generation");

    AtomicFile.failNextFinish=true;require(!request(service,"/api/maps/install?id=bank&revision=13").getBoolean("ok"),"silent catalog commit failure reported success");previous(service,files,priorFile);
    cases.add("readback detects a simulated silent AtomicFile commit failure before deleting the old generation");

    File directory=new File(files,"map-updates"),orphan=new File(directory,"bank-r99-"+UUID.randomUUID()+".svg"),temporary=new File(directory,"download-"+UUID.randomUUID()+".tmp"),unrelated=new File(directory,"personal-note.txt");
    Files.write(orphan.toPath(),new byte[]{1});Files.write(temporary.toPath(),new byte[]{1});Files.write(unrelated.toPath(),new byte[]{1});request(new MapUpdateService(context),"/api/maps/status");
    require(!orphan.exists()&&!temporary.exists()&&unrelated.exists()&&new File(directory,priorFile).exists(),"orphan cleanup touched live/unrelated files");
    cases.add("idle recovery removes only known orphan/temp filenames and retains referenced generations and unrelated files");

    readStarted=new CountDownLatch(1);releaseRead=new CountDownLatch(1);final JSONObject[] concurrent=new JSONObject[1];
    Thread worker=new Thread(()->{try{concurrent[0]=request(service,"/api/maps/install?id=bank&revision=13");}catch(Exception error){throw new RuntimeException(error);}});worker.start();require(readStarted.await(5,TimeUnit.SECONDS),"download did not block");
    MapUpdateService second=new MapUpdateService(context);require(request(second,"/api/maps/status").getJSONArray("installed").length()==1,"active download hid old cache");
    require(!request(second,"/api/maps/install?id=bank&revision=13").getBoolean("ok"),"parallel service install accepted");
    releaseRead.countDown();worker.join(10000);require(!worker.isAlive()&&concurrent[0].getBoolean("ok"),"active download damaged");readStarted=releaseRead=null;
    require(new File(directory,priorFile).isFile() && stored(files).getJSONObject("previous").getString("file").equals(priorFile),"committed predecessor missing");
    cases.add("a recreated service can read old data while one process-wide install proceeds; cleanup and a second install cannot disturb it");

    JSONObject current=stored(files);Files.write(new File(directory,current.getString("file")).toPath(),"tampered".getBytes(StandardCharsets.UTF_8));
    require(request(service,"/api/maps/status").getJSONArray("installed").length()==0,"corrupt cache counted installed");
    require(request(service,"/api/maps/install?id=bank&revision=13").getBoolean("ok"),"corrupt cache could not be repaired");
    WebResourceResponse cached=service.handle(Uri.parse("https://appassets.androidplatform.net/api/maps/cached/bank.svg?revision=13"),false);require(cached.statusCode==200,"cached SVG missing");try(InputStream stream=cached.data){String content=new String(readAll(stream),StandardCharsets.UTF_8);require(content.startsWith("<svg")&&content.endsWith("</svg>"),"cached SVG mismatch");}
    require(service.handle(Uri.parse("https://appassets.androidplatform.net/api/maps/cached/bank.svg?revision=12"),false).statusCode==409,"stale revision read accepted");
    cases.add("hash-corrupt caches are excluded from status, can be repaired, and cannot satisfy a request for a different revision");

    check(service,10);require(!request(service,"/api/maps/install?id=bank&revision=10").getBoolean("ok"),"baseline downgrade accepted");
    redirectForeign=true;require(!request(service,"/api/maps/check").getBoolean("ok"),"foreign redirect followed");redirectForeign=false;
    cases.add("native install refuses baseline downgrades and fixed-source network requests reject foreign redirects");

    mapDefinitions(root, scratch);
    MapHistoryRegression.run(root, scratch);
    mapCatalogTolerance(root, scratch);
    concurrentMapChecks(root, scratch, false, false);
    cases.add("an older successful catalog response cannot overwrite a newer candidate");
    concurrentMapChecks(root, scratch, true, false);
    cases.add("an older successful catalog response cannot restore candidates after a newer catalog rejection");
    concurrentMapChecks(root, scratch, false, true);
    cases.add("replacement Activity services share the order of check results against the same private map directory");
    MapDefinitionToleranceRegression.run(root, scratch);
    JSONObject report=new JSONObject().put("pass",true).put("scope","JVM runs shipped UpdateCore and MapUpdateService with Android/HTTP test doubles; live Bank SVG validation only, no Android Bitmap codec, actual WebView or device test").put("cases",new JSONArray(cases));
    Files.write(new File(root,"work/mobile-update-native-regression.json").toPath(),(report.toString(2)+"\n").getBytes(StandardCharsets.UTF_8));System.out.println(report.toString(2));
  }
}
