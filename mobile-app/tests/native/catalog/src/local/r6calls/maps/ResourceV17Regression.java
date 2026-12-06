package local.r6calls.maps;
import android.content.Context;
import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceResponse;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Real production task/deep-check code, with deterministic HTTPS and Android doubles. */
public final class ResourceV17Regression {
 static JSONObject source,zh; static byte[] png; static int images,documents; static boolean imageSourceAvailable; static volatile boolean blockImage;
 static CountDownLatch started=new CountDownLatch(1),disconnected=new CountDownLatch(1);
 static List<String> cases=new ArrayList<>();
 static class Connection extends HttpURLConnection {
  byte[] body; Connection(URL url){super(url);boolean image=url.getPath().endsWith(".png");if(image)images++;else if(!url.getPath().endsWith("/"))documents++;body=image?png:url.getPath().equals("/data/dataStrat.json")?source.toString().getBytes(StandardCharsets.UTF_8):zh.toString().getBytes(StandardCharsets.UTF_8);}
  public void connect(){} public boolean usingProxy(){return false;} public void disconnect(){disconnected.countDown();}
  public int getResponseCode(){return url.getPath().endsWith("/") || (!imageSourceAvailable && url.getPath().endsWith(".png")) ? 404 : 200;} public long getContentLengthLong(){return body.length;}
  public String getHeaderField(String name) {
   return "Last-Modified".equalsIgnoreCase(name) && "/language/zh.json".equals(url.getPath()) ? "Mon, 30 Nov 2026 23:54:51 GMT" : null;
  }
  public InputStream getInputStream() throws IOException {
   if(blockImage&&url.getPath().endsWith(".png")){
    started.countDown();try{if(!disconnected.await(5,TimeUnit.SECONDS))throw new IOException("test cancellation timed out");}catch(InterruptedException error){throw new IOException(error);}
   }
   return new ByteArrayInputStream(body);
  }
 }
 static void require(boolean value,String message){if(!value)throw new AssertionError(message);}
 static JSONObject json(File file)throws Exception{return new JSONObject(new String(Files.readAllBytes(file.toPath()),StandardCharsets.UTF_8));}
 static JSONObject request(CatalogUpdateService service,String path)throws Exception{WebResourceResponse response=service.handle(Uri.parse("https://appassets.androidplatform.net"+path),false);try(InputStream input=response.data;ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] buffer=new byte[8192];int count;while((count=input.read(buffer))!=-1)out.write(buffer,0,count);return new JSONObject(new String(out.toByteArray(),StandardCharsets.UTF_8));}}
 static byte[] image(int color)throws Exception{BufferedImage image=new BufferedImage(32,32,BufferedImage.TYPE_INT_ARGB);for(int y=0;y<32;y++)for(int x=0;x<32;x++)image.setRGB(x,y,color);ByteArrayOutputStream out=new ByteArrayOutputStream();ImageIO.write(image,"png",out);return out.toByteArray();}
 public static void main(String[]args)throws Exception{
  File root=new File(args[0]),scratch=new File(args[1]),files=new File(scratch,"v17-device");files.mkdirs();
  source=json(new File(root,"work/mobile-v15-live-strat.json"));zh=json(new File(root,"work/mobile-v15-live-zh.json"));png=image(0xffee3344);
  URL.setURLStreamHandlerFactory(protocol->protocol.equals("https")?new URLStreamHandler(){protected URLConnection openConnection(URL url){return new Connection(url);}}:null);
  CatalogUpdateService service=new CatalogUpdateService(new Context(files,new File(root,"mobile-app/web")));
  JSONObject status=request(service,"/api/catalog/status");require(status.getBoolean("taskSupport")&&status.getBoolean("deepCheckSupport"),"capabilities missing");require(documents==0&&images==0,"startup network");cases.add("offline startup advertises explicit task/deep-check capabilities without network access");
  JSONObject fast=request(service,"/api/catalog/check?task=fast-1");require(fast.getBoolean("ok")&&documents==2&&images<=4,"fast check exceeded image budget");cases.add("normal catalog checks keep optional bitmap requests bounded and still return metadata when PNGs are unavailable");
  int beforeWords = documents, beforeWordImages = images;
  zh.put("calls", new JSONObject().put("bank", new JSONObject().put("Balcony Stairs", "阳台楼梯")));
  zh.put("spawns", new JSONObject().put("bank", new JSONObject()));
  JSONObject words = request(service, "/api/catalog/check?callouts=1");
  require("Mon, 30 Nov 2026 23:54:51 GMT".equals(words.getJSONObject("callouts").getString("lastModified")), "dictionary date must come from its own HTTP response");
  require(documents == beforeWords + 2 && images - beforeWordImages <= 4 && words.getJSONObject("callouts").getJSONObject("calls").getJSONObject("bank").getString("Balcony Stairs").equals("阳台楼梯"), "shared metadata transport");
  zh.getJSONObject("calls").getJSONObject("bank").put("Balcony Stairs", "露台楼梯");
  JSONObject revised = request(service, "/api/catalog/check?callouts=1");
  require(!words.getJSONObject("callouts").getString("revision").equals(revised.getJSONObject("callouts").getString("revision")) && words.getString("revision").equals(revised.getString("revision")), "independent vocabulary revision");
  mixedVocabulary(service);
  mixedMapVocabulary(service);
  zh.put("calls", new JSONArray());
  JSONObject invalidWords = request(service, "/api/catalog/check?callouts=1");
  require(invalidWords.has("calloutError") && invalidWords.getString("revision").equals(words.getString("revision")), "malformed map dictionary disturbed icons");
  cases.add("Map callouts reuse the language download, version independently and isolate malformed dictionary data from icons.");
  missingVocabularyGroup(service);
  imageSourceAvailable=true;
  JSONObject deep=request(service,"/api/catalog/check?deep=1&task=deep-1");require(deep.getBoolean("ok")&&deep.getJSONObject("summary").getInt("imagesUpdated")>0&&images>0,"deep baseline missing");String revision=deep.getString("revision");int count=images;
  require(request(service,"/api/catalog/install?revision="+revision+"&task=install-1").getBoolean("ok"),"deep install failed");require(images==count,"validated candidate images downloaded twice");cases.add("first deep check fingerprints real PNG bytes and installs its verified candidate images without refetching");
  require(!request(service,"/api/catalog/check?task=fast-2").getBoolean("update"),"fast check lost image checkpoint");require(!request(service,"/api/catalog/check?deep=1&task=deep-2").getBoolean("update"),"unchanged deep check repeats update");cases.add("quick and unchanged deep checks retain the installed fingerprint checkpoint without repeated updates");
  png=image(0xff33aadd);int beforeFastChange=images;require(request(service,"/api/catalog/check?task=fast-3").getBoolean("update") && images-beforeFastChange<=4,"quick image delta or request budget");
  JSONObject changed=request(service,"/api/catalog/check?deep=1&task=deep-3");require(changed.getBoolean("update")&&!revision.equals(changed.getString("revision")),"same path changed PNG missed");require(changed.getJSONObject("summary").getInt("imagesUpdated")>0,"image changes not counted");revision=changed.getString("revision");require(request(service,"/api/catalog/install?revision="+revision+"&task=install-2").getBoolean("ok"),"changed images not installed");cases.add("same-path image byte changes are discovered and installed while stable resource IDs and metadata remain unchanged");
  CatalogUpdateService restarted=new CatalogUpdateService(new Context(files,new File(root,"mobile-app/web")));require(request(restarted,"/api/catalog/status").getString("revision").equals(revision),"restart checkpoint failed");require(!request(restarted,"/api/catalog/check").getBoolean("update"),"restart fast-check downgrade");cases.add("deep-image checkpoint survives service recreation and legacy quick-check API use");
  blockImage=true;started=new CountDownLatch(1);disconnected=new CountDownLatch(1);ExecutorService worker=Executors.newSingleThreadExecutor();
  final CatalogUpdateService cancelling=restarted;Future<JSONObject> pending=worker.submit(()->request(cancelling,"/api/catalog/check?deep=1&task=cancel-deep"));require(started.await(5,TimeUnit.SECONDS),"download not started");
  JSONObject progress=request(restarted,"/api/catalog/task?task=cancel-deep").getJSONObject("task");require(progress.getString("state").equals("running")&&progress.getString("phase").equals("downloading"),"progress missing");
  request(restarted,"/api/catalog/cancel?task=cancel-deep");require(!pending.get(5,TimeUnit.SECONDS).getBoolean("ok"),"cancelled deep check succeeded");blockImage=false;
  require(request(restarted,"/api/catalog/status").getString("revision").equals(revision),"cancel changed committed catalog");require(request(restarted,"/api/catalog/task?task=cancel-deep").getJSONObject("task").getString("state").equals("cancelled"),"cancel task terminal missing");worker.shutdownNow();cases.add("task cancellation disconnects a blocked native HTTPS download, reports terminal state and preserves the committed generation");
  request(restarted,"/api/catalog/cancel?task=cancel-before-start");require(!request(restarted,"/api/catalog/check?task=cancel-before-start").getBoolean("ok"),"cancel overtaking request failed");cases.add("cancellation that overtakes WebView start cannot later publish an abandoned task");
  UpdateTask.Manager tasks=new UpdateTask.Manager();final boolean[] published={false};CountDownLatch waiting=new CountDownLatch(1),release=new CountDownLatch(1);worker=Executors.newSingleThreadExecutor();
  Future<?> fence=worker.submit(()->{try{tasks.run("fenced","checking",()->{waiting.countDown();release.await();return UpdateTask.publish(()->{published[0]=true;return true;});});throw new AssertionError("cancel fence accepted");}catch(IOException expected){}catch(Exception error){throw new RuntimeException(error);}});
  require(waiting.await(5,TimeUnit.SECONDS),"fence not ready");tasks.cancel("fenced");release.countDown();fence.get(5,TimeUnit.SECONDS);require(!published[0],"cancel published");worker.shutdownNow();cases.add("publication fence rejects cancellation before commit rather than merely stopping progress polling");
  tasks.run("committed","installing",()->UpdateTask.publish(()->true));tasks.cancel("committed");require(tasks.status("committed").getJSONObject("task").getString("state").equals("completed"),"cancel undid committed result");cases.add("cancelling an already completed publication does not undo successfully installed data");
  try{tasks.run("memory-fault","checking",()->{throw new OutOfMemoryError("injected");});throw new AssertionError("fault hidden");}catch(OutOfMemoryError expected){}
  require(tasks.status("memory-fault").getJSONObject("task").getString("state").equals("failed"),"fault left running task");tasks.run("after-memory-fault","checking",()->true);cases.add("a memory fault terminates its task and permits a later retry instead of leaving the service permanently busy");
  CountDownLatch assetEntered=new CountDownLatch(1),assetRelease=new CountDownLatch(1);final File assetRoot=new File(root,"mobile-app/web");
  AssetManager delayed=new AssetManager(assetRoot){public InputStream open(String name)throws IOException{if(name.equals("annotation-catalog.js")){assetEntered.countDown();try{if(!assetRelease.await(5,TimeUnit.SECONDS))throw new IOException("asset wait timeout");}catch(InterruptedException error){throw new IOException(error);}}return super.open(name);}};
  Context slow=new Context(new File(scratch,"slow"),assetRoot){public AssetManager getAssets(){return delayed;}};
  worker=Executors.newSingleThreadExecutor();Future<CatalogUpdateService> construction=worker.submit(()->new CatalogUpdateService(slow));CatalogUpdateService asynchronous=construction.get(2,TimeUnit.SECONDS);require(assetEntered.await(2,TimeUnit.SECONDS),"background init did not start");assetRelease.countDown();require(request(asynchronous,"/api/catalog/status").getBoolean("ok"),"background initialization failed");worker.shutdownNow();cases.add("catalog construction returns while asset reading is deliberately blocked, and requests share the completed background initialization");
  rejectedIconCandidates(new CatalogUpdateService(new Context(new File(scratch,"rejected-icons"),assetRoot)));
  JSONObject report=new JSONObject().put("pass",true).put("cases",new JSONArray(cases)).put("scope","Production native services/tasks on JVM with captured official JSON, generated valid PNGs, deterministic HTTPS/Android doubles and latch-controlled cancellation. No current website transfer, phone or WebView.");Files.write(new File(root,"work/mobile-v17-resource-native-regression.json").toPath(),report.toString(2).getBytes(StandardCharsets.UTF_8));System.out.println(report.toString(2));
 }
 static void missingVocabularyGroup(CatalogUpdateService service) throws Exception {
  JSONObject original=zh;
  try {
   for(String group:new String[]{"calls","spawns"}) {
    String healthy=group.equals("calls")?"spawns":"calls";
    zh=CatalogCore.copy(original).put(healthy,new JSONObject().put("bank",new JSONObject().put("Entry","入口")));
    if(group.equals("calls")) zh.remove(group); else zh.put(group,new JSONArray().put("invalid"));
    JSONObject response=request(service,"/api/catalog/check?callouts=1"), pack=response.getJSONObject("callouts");
    require(response.has("revision")&&response.has("mapNames")&&pack.getJSONObject(group).length()==0
        && pack.getJSONArray("missingGroups").length()==1&&group.equals(pack.getJSONArray("missingGroups").getString(0))
        && "入口".equals(pack.getJSONObject(healthy).getJSONObject("bank").getString("Entry")),
        "missing vocabulary group rejected healthy or independent content");
   }
   zh.remove("calls");
   require(request(service,"/api/catalog/check?callouts=1").has("calloutError"),"both damaged groups accepted");
  }finally{zh=original;}
  cases.add("An omitted or malformed vocabulary group does not block independent words, and the absence of all usable groups fails closed.");
 }
 static void rejectedIconCandidates(CatalogUpdateService service) throws Exception {
  zh.put("calls",new JSONObject().put("bank",new JSONObject().put("Vault","金库"))).put("spawns",new JSONObject());
  zh.getJSONObject("stratItems").put("Watch Camera","主摄像头改名样本");
  JSONObject original=source;
  for(String endpoint:new String[]{"/api/catalog/check?callouts=1&task=rejected-roster","/api/catalog/check?deep=1&task=rejected-deep"}){
   JSONObject checked=request(service,"/api/catalog/check");
   String revision=checked.getString("revision");
   require(checked.getBoolean("update"),"missing pending icon candidate");
   source=CatalogCore.copy(original);
   source.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items").getJSONObject(0).put("operators",new JSONArray());
   if(endpoint.contains("callouts")){
    JSONObject rejected=request(service,endpoint);
    require(rejected.optBoolean("iconRejected")&&rejected.has("iconError")&&rejected.has("callouts"),"combined rejection disturbed callouts");
   }else{
    WebResourceResponse rejected=service.handle(Uri.parse("https://appassets.androidplatform.net"+endpoint),false);
    try(InputStream ignored=rejected.data){require(rejected.statusCode==422,"deep check did not identify a rejected roster");}
   }
   source=original;
   require(!request(service,"/api/catalog/install?revision="+revision).getBoolean("ok"),"rejected roster left a usable native candidate");
   require(request(service,"/api/catalog/status").isNull("catalog"),"rejected roster changed the installed resources");
  }
  JSONObject checked=request(service,"/api/catalog/check");
  String revision=checked.getString("revision");
  request(service,"/api/catalog/cancel?task=cancel-recheck");
  require(!request(service,"/api/catalog/check?task=cancel-recheck").getBoolean("ok"),"cancelled recheck succeeded");
  require(request(service,"/api/catalog/install?revision="+revision).getBoolean("ok"),"cancelling a valid recheck discarded the verified candidate");
  cases.add("Explicit roster rejection revokes old native candidates in quick and deep checks. Cancellation retains a valid candidate and a healthy retry succeeds.");
 }
 static void mixedMapVocabulary(CatalogUpdateService service) throws Exception {
  JSONObject good = new JSONObject().put("Balcony Stairs", "阳台楼梯");
  JSONObject badId = new JSONObject().put("Invalid Room", "错误编号的词条");
  zh.put("calls", new JSONObject().put("bank", good).put("oregon", JSONObject.NULL).put("Invalid Map", badId));
  zh.put("spawns", new JSONObject().put("oregon", new JSONObject().put("Street", "新出生点")));
  JSONObject response = request(service, "/api/catalog/check?callouts=1"), pack = response.getJSONObject("callouts");
  JSONArray maps = pack.getJSONArray("missingMaps");
  require(maps.length() == 1 && maps.getJSONArray(0).toString().equals("[\"calls\",\"oregon\"]") && pack.getInt("ignoredMaps") == 2,
      "a malformed table was not reported for local recovery, or an invalid identifier was reused");
  require(pack.getJSONObject("calls").length() == 1
      && "阳台楼梯".equals(pack.getJSONObject("calls").getJSONObject("bank").getString("Balcony Stairs"))
      && "新出生点".equals(pack.getJSONObject("spawns").getJSONObject("oregon").getString("Street"))
      && response.has("revision") && response.has("mapNames"), "valid map translations and independent updates were not returned");
  cases.add("A malformed map dictionary and invalid map ID do not block valid calls, spawns, map names or resource checks.");

  zh.put("calls", new JSONObject().put("Invalid Map", badId).put("oregon", false).put("bank", good));
  JSONObject reordered = request(service, "/api/catalog/check?callouts=1").getJSONObject("callouts");
  require(pack.getString("revision").equals(reordered.getString("revision")), "ordering or invalid type changes reset the partial dictionary revision");
  cases.add("The same map fallback and retained entries produce a stable callout revision regardless of row order.");

  zh.put("calls", new JSONObject().put("bank", good).put("oregon", new JSONObject().put("Blue", false).put("Other", " "))
      .put("clubhouse", new JSONObject()));
  JSONObject allRowsBad = request(service, "/api/catalog/check?callouts=1").getJSONObject("callouts");
  require(allRowsBad.getInt("ignoredMaps") == 1 && !allRowsBad.has("ignoredLabels")
      && allRowsBad.getJSONArray("missingMaps").getJSONArray(0).getString(1).equals("oregon")
      && !allRowsBad.has("missingTranslations") && !allRowsBad.getJSONObject("calls").has("oregon")
      && allRowsBad.getJSONObject("calls").getJSONObject("clubhouse").length() == 0,
      "a nonempty damaged dictionary was treated as an intentional withdrawal");
  cases.add("A map with no usable rows keeps its old dictionary while an explicitly empty table is accepted.");

  zh.put("calls", new JSONObject().put("oregon", new JSONArray().put("damaged"))).put("spawns", new JSONObject());
  response = request(service, "/api/catalog/check?callouts=1");
  require(response.has("calloutError") && !response.has("callouts") && response.has("revision"), "no-valid-map source offered a replacement");

  JSONArray oversized = new JSONArray();
  for (int i = 0; i < 2049; i++) oversized.put("invalid");
  zh.put("calls", new JSONObject().put("bank", good).put("oregon", oversized));
  JSONObject limited = request(service, "/api/catalog/check?callouts=1").getJSONObject("callouts");
  require(limited.getJSONObject("calls").length() == 1 && limited.getJSONObject("calls").has("bank")
      && limited.getInt("ignoredMaps") == 1 && limited.getJSONArray("missingMaps").getJSONArray(0).getString(1).equals("oregon"),
      "an oversized map was not isolated from the healthy map");
  JSONObject tooLarge = new JSONObject().put("bank", good);
  for (int i = 0; i < 10; i++) tooLarge.put("invalid" + i, oversized);
  zh.put("calls", tooLarge);
  response = request(service, "/api/catalog/check?callouts=1");
  require(response.getString("calloutError").contains("过大"), "malformed maps bypassed the combined row limit");
  cases.add("An all-invalid dictionary is withheld, and oversized maps are isolated while remaining subject to the combined input limit.");
 }

 static void mixedVocabulary(CatalogUpdateService service) throws Exception {
  JSONObject rooms = new JSONObject().put("Valid", "资料室").put("Old", "").put("Long", new String(new char[161]).replace('\0', 'a'));
  JSONObject spawns = new JSONObject().put("Wrong", false).put("Blank", "\u00a0\u3000\ufeff");
  zh.put("calls", new JSONObject().put("bank", rooms));
  zh.put("spawns", new JSONObject().put("bank", spawns));
  zh.put("maps", new JSONObject().put("Future Atlas", "未来地图").put("Unknown", ""));
  int previous = documents;
  JSONObject result = request(service, "/api/catalog/check?callouts=1"), pack = result.getJSONObject("callouts");
  require(pack.getInt("ignoredLabels") == 2 && pack.getInt("ignoredMaps") == 1 && pack.getJSONArray("missingTranslations").length() == 2
      && pack.getJSONArray("missingMaps").getJSONArray(0).toString().equals("[\"spawns\",\"bank\"]"),
      "individual or whole-table faults were not isolated");
  require(pack.getJSONObject("calls").getJSONObject("bank").length() == 1 && "资料室".equals(pack.getJSONObject("calls").getJSONObject("bank").getString("Valid")), "valid words lost");
  require(result.getJSONObject("mapNames").length() == 1 && result.getJSONObject("mapNames").getString("Future Atlas").equals("未来地图") && documents == previous + 2, "map translations did not share the language request");
  cases.add("Mixed blank, oversized, wrong-type and Unicode-whitespace translations preserve valid words, count faulty rows separately from the damaged table, and share one language response for map names.");
  zh.getJSONObject("calls").put("bank", new JSONObject().put("Long", rooms.get("Long")).put("Old", "").put("Valid", "资料室"));
  require(request(service, "/api/catalog/check?callouts=1").getJSONObject("callouts").getString("revision").equals(pack.getString("revision")), "fault order changed revision");
  cases.add("Reordering source fields including multiple damaged names retains the same dictionary revision.");
  zh.getJSONObject("calls").getJSONObject("bank").remove("Valid");
  result = request(service, "/api/catalog/check?callouts=1");
  require(result.has("calloutError") && !result.has("callouts") && result.has("mapNames") && result.has("revision"), "unusable dictionary erased good data");
  cases.add("An entirely invalid vocabulary leaves previous translations available while independent map names and icons are returned.");
  JSONObject tooMany = new JSONObject();
  for (int i = 0; i <= 2048; i++) tooMany.put("Room "+i, "");
  zh.getJSONObject("calls").put("bank", tooMany);
  require(request(service, "/api/catalog/check?callouts=1").getString("calloutError").contains("过大"), "input limits must count rejected rows");
  cases.add("Per-map input limits apply before filtering damaged records.");
 }
}
