package local.r6calls.maps;
import android.content.Context;import android.net.Uri;import android.util.AtomicFile;import android.webkit.WebResourceResponse;import java.io.*;import java.net.*;import java.nio.charset.StandardCharsets;import java.nio.file.Files;import java.util.*;import java.util.concurrent.*;import org.json.*;
public final class CatalogNativeRegression {
 static JSONObject source,zh;static byte[] png;static int calls;static boolean failRead,badPng,foreign;static long lengthDelta;static CountDownLatch started,release;static final List<String> cases=new ArrayList<>();
 // This historical fixture supplies PNGs at installation and deep check. Ordinary metadata tests exercise optional image failure.
 static final ThreadLocal<Boolean> metadataFixture = new ThreadLocal<>();
 static class Connection extends HttpURLConnection{byte[] body;Connection(URL u){super(u);calls++;body=u.getPath().equals("/data/dataStrat.json")?source.toString().getBytes(StandardCharsets.UTF_8):u.getPath().equals("/language/zh.json")?zh.toString().getBytes(StandardCharsets.UTF_8):badPng?new byte[]{1,2,3}:png;}public void connect(){}public void disconnect(){}public boolean usingProxy(){return false;}public int getResponseCode(){if(foreign)return 302;return url.getPath().endsWith("/") || (Boolean.TRUE.equals(metadataFixture.get()) && url.getPath().endsWith(".png")) ? 404 : 200;}public String getHeaderField(String n){return n.equalsIgnoreCase("Location")&&foreign?"https://example.com/icon.png":null;}public long getContentLengthLong(){return body.length+lengthDelta;}public InputStream getInputStream()throws IOException{if(failRead)throw new IOException("test network interruption");if(started!=null&&((Thread.currentThread().getName().equals("older-deep-fixture")&&url.getPath().endsWith(".png"))||
   (Thread.currentThread().getName().equals("older-combined-fixture")&&url.getPath().equals("/data/dataStrat.json")))){started.countDown();try{if(!release.await(8,TimeUnit.SECONDS))throw new IOException("latch timeout");}catch(InterruptedException e){throw new IOException(e);}}return new ByteArrayInputStream(body);}}
 static void require(boolean b,String s){if(!b)throw new AssertionError(s);}static JSONObject json(File f)throws Exception{return new JSONObject(new String(Files.readAllBytes(f.toPath()),StandardCharsets.UTF_8));}
 static JSONObject req(CatalogUpdateService s,String path)throws Exception{WebResourceResponse r;
  metadataFixture.set(path.startsWith("/api/catalog/check") && !path.contains("deep=1"));
  try {r=s.handle(Uri.parse("https://appassets.androidplatform.net"+path),false);} finally {metadataFixture.remove();}
  try(InputStream in=r.data;ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1)out.write(b,0,n);return new JSONObject(new String(out.toByteArray(),StandardCharsets.UTF_8));}}
 static String check(CatalogUpdateService s)throws Exception{JSONObject r=req(s,"/api/catalog/check");require(r.optBoolean("ok"),r.toString());return r.getString("revision");}
 static JSONObject install(CatalogUpdateService s,String revision)throws Exception{return req(s,"/api/catalog/install?revision="+revision);}static void kept(CatalogUpdateService s,String revision)throws Exception{JSONObject r=req(s,"/api/catalog/status");require(r.getString("revision").equals(revision),"old committed generation lost: "+r);}
 static void future(String name)throws Exception{JSONObject op=new JSONObject(source.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items").getJSONObject(0).getJSONArray("operators").getJSONObject(1).toString());op.put("nickName",name).put("ability",name+" Skill").put("subAbilities",new JSONArray().put(name+" Sub")).put("primaryEquipments",new JSONArray().put(name+" Gear")).put("secondaryEquipments",new JSONArray());source.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items").getJSONObject(0).getJSONArray("operators").put(op);}
 static final JSONObject changeExamples = new JSONObject();
 static JSONObject addedOperatorPreview(CatalogUpdateService service) throws Exception {
  JSONObject checked = req(service, "/api/catalog/check");
  JSONObject changes = checked.getJSONObject("summary").getJSONObject("changes");
  JSONObject op = CatalogCore.index(changes.getJSONArray("operatorsAdded")).get("op-future-agent");
  require(op != null && "attack".equals(op.getString("side")), "Missing new attacker");
  Map<String,JSONObject> skills = CatalogCore.index(op.getJSONArray("abilities"));
  require(skills.size() == 2 && !skills.get("ability-future-agent-future-agent-skill").getBoolean("subAbility")
      && skills.get("ability-future-agent-future-agent-sub").getBoolean("subAbility"), "Initial skills or slot missing");
  require(changes.getJSONArray("skillsChanged").length() == 0 && changes.getJSONArray("avatarsChanged").length() == 0, "New operator counted as reworked");
  require(CatalogCore.index(changes.getJSONArray("equipmentAdded")).containsKey("equipment-attack-future-agent-gear"), "Missing new gear");
  require(req(service, "/api/catalog/status").isNull("catalog"), "Preview modified installed catalog");
  changeExamples.put("newOperator", op);
  cases.add("Before installation the new attacker and both initial skill slots are listed once, alongside new attack gear.");
  return checked;
 }
 static void retiredGearPreview(CatalogUpdateService service) throws Exception {
  JSONArray ops = source.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items").getJSONObject(0).getJSONArray("operators");
  JSONObject op = ops.getJSONObject(ops.length() - 1);
  JSONArray saved = op.getJSONArray("primaryEquipments");
  op.put("primaryEquipments", new JSONArray());
  try {
   JSONObject changes = req(service, "/api/catalog/check").getJSONObject("summary").getJSONObject("changes");
   JSONObject gear = CatalogCore.index(changes.getJSONArray("equipmentRetired")).get("equipment-attack-future-agent-gear");
   require(gear != null && "attack".equals(gear.getString("side")) && "Future Agent Gear".equals(gear.getString("name")), "Retired gear identity");
   require(changes.getJSONArray("equipmentRetired").length() == 1, "Repeated or historical gear listed");
   changeExamples.put("retiredEquipment", gear);
   cases.add("Removing the last owner lists the retired equipment by stable ID, name and side.");
  } finally { op.put("primaryEquipments", saved); }
 }
 static void pathChangePreview(File root) throws Exception {
  JSONObject before = json(new File(root, "mobile-app/web/catalog-baseline.json")).getJSONObject("descriptors");
  JSONObject after = new JSONObject(before.toString());
  JSONObject old = CatalogCore.index(before.getJSONArray("operators")).get("op-doc");
  JSONObject next = CatalogCore.index(after.getJSONArray("operators")).get("op-doc");
  old.remove("iconSha256"); next.remove("iconSha256");
  next.put("iconPath", next.getString("iconPath").replace("Doc.png", "DOC.png"));
  JSONArray avatars = CatalogChanges.describe(before, after, null, true).getJSONArray("avatarsChanged");
  require(avatars.length() == 1 && avatars.getJSONObject(0).getBoolean("sourceChanged"), "Unverified path change missing or mislabeled");
  String same = CatalogCore.hash(new byte[]{1});
  old.put("iconSha256", same); next.put("iconSha256", same);
  require(CatalogChanges.describe(before, after, null, true).getJSONArray("avatarsChanged").length() == 0, "Equal bytes reported as a replacement");
  next.put("iconSha256", CatalogCore.hash(new byte[]{2}));
  avatars = CatalogChanges.describe(before, after, null, true).getJSONArray("avatarsChanged");
  require(avatars.length() == 1 && !avatars.getJSONObject(0).optBoolean("sourceChanged"), "Verified change mislabeled");
  cases.add("A changed avatar URL is distinguished from confirmed changed bytes without fetching a PNG.");
 }
 static void concurrentIconChecks(File root, File scratch, boolean recreated) throws Exception {
  Context context = new Context(new File(scratch, recreated ? "recreated-icon-checks" : "concurrent-icon-checks"),
      new File(root, "mobile-app/web"));
  CatalogUpdateService service = new CatalogUpdateService(context);
  source = json(new File(root, "work/mobile-v15-live-strat.json"));
  future("Earlier Deep Fixture");
  CountDownLatch downloading = new CountDownLatch(1), finish = new CountDownLatch(1);
  started = downloading;
  release = finish;
  ExecutorService worker = Executors.newSingleThreadExecutor(action -> new Thread(action,"older-deep-fixture"));
  try {
   Future<WebResourceResponse> older = worker.submit(() -> service.handle(
       Uri.parse("https://appassets.androidplatform.net/api/catalog/check?deep=1"), false));
   require(downloading.await(8, TimeUnit.SECONDS), "older deep check did not reach image downloads");
   future("Newest Fixture");
   CatalogUpdateService latestService = recreated ? new CatalogUpdateService(context) : service;
   JSONObject newer = req(latestService, "/api/catalog/check?task=newer-icons");
   require(newer.getBoolean("ok"), newer.toString());
   finish.countDown();
   WebResourceResponse earlier = older.get(16, TimeUnit.SECONDS);
   require(earlier.statusCode == 409, "older deep check was not recognized as superseded");
   earlier.data.close();
   JSONObject applied = install(latestService, newer.getString("revision"));
   require(applied.getBoolean("ok"), applied.toString());
   require(CatalogCore.index(applied.getJSONObject("catalog").getJSONArray("operators")).containsKey("op-newest-fixture"),
       "newest resource candidate did not install");
  } finally {
   finish.countDown();
   worker.shutdownNow();
   started = null;
   release = null;
  }
 }
 static void combinedLanguageChecks(File root, File scratch) throws Exception {
  Context context = new Context(new File(scratch, "combined-icon-checks"),new File(root,"mobile-app/web"));
  CatalogUpdateService service = new CatalogUpdateService(context);
  JSONObject roster = json(new File(root,"work/mobile-v15-live-strat.json"));
  JSONObject language = json(new File(root,"work/mobile-v15-live-zh.json"));
  source = new JSONObject(roster.toString());
  zh = new JSONObject(language.toString());
  zh.getJSONObject("maps").put("Bank","Earlier Bank");
  future("Earlier Language Agent");
  CountDownLatch reading = new CountDownLatch(1), finish = new CountDownLatch(1);
  started = reading;
  release = finish;
  ExecutorService worker = Executors.newSingleThreadExecutor(action -> new Thread(action,"older-combined-fixture"));
  try {
   Future<WebResourceResponse> older = worker.submit(() -> service.handle(
       Uri.parse("https://appassets.androidplatform.net/api/catalog/check?callouts=1"), false));
   require(reading.await(8,TimeUnit.SECONDS),"older combined check did not finish reading its language");
   source = new JSONObject(roster.toString());
   zh = new JSONObject(language.toString());
   zh.getJSONObject("maps").put("Bank","Latest Bank");
   future("Latest Language Agent");
   JSONObject latest = req(new CatalogUpdateService(context),"/api/catalog/check?callouts=1&task=new-combined");
   require(latest.getBoolean("ok") && latest.has("callouts") && "Latest Bank".equals(latest.getJSONObject("mapNames").getString("Bank")),
       "newer combined language unavailable");
   finish.countDown();
   WebResourceResponse failed = older.get(12,TimeUnit.SECONDS);
   try (InputStream data = failed.data; ByteArrayOutputStream body = new ByteArrayOutputStream()) {
    byte[] bytes = new byte[8192];
    int count;
    while ((count = data.read(bytes)) != -1) body.write(bytes,0,count);
    JSONObject response = new JSONObject(new String(body.toByteArray(),StandardCharsets.UTF_8));
    require(failed.statusCode==409 && !response.has("callouts") && !response.has("mapNames") && !response.has("calloutError"),
        "older combined check returned stale language");
   }
  } finally {
   finish.countDown();
   worker.shutdownNow();
   started = null;
   release = null;
   zh = language;
  }
 }
 static void retirement(File root, File scratch)throws Exception{
  File files=new File(scratch,"doc-rework");
  Context ctx=new Context(files,new File(root,"mobile-app/web"));
  CatalogUpdateService service=new CatalogUpdateService(ctx);
  source=json(new File(root,"work/mobile-v15-live-strat.json"));
  JSONArray teams=source.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items");
  JSONObject doc=null;
  for(int i=0;i<teams.length();i++){
   JSONArray ops=teams.getJSONObject(i).getJSONArray("operators");
   for(int n=0;n<ops.length();n++)if("Doc".equals(ops.getJSONObject(n).getString("nickName")))doc=ops.getJSONObject(n);
  }
  require(doc!=null&&"Stim Pistol".equals(doc.getString("ability")),"old Doc fixture");
  doc.put("ability","E-HEAL Monitor");
  JSONObject checked=req(service,"/api/catalog/check");
  require(checked.getJSONObject("summary").getInt("itemsRemoved")>=1,"removal missing in summary");
  String version=checked.getString("revision"),oldId="ability-doc-stim-pistol",newId="ability-doc-e-heal-monitor";
  JSONObject changes = checked.getJSONObject("summary").getJSONObject("changes");
  JSONArray owners = changes.getJSONArray("skillsChanged");
  require(owners.length() == 1 && "op-doc".equals(owners.getJSONObject(0).getJSONObject("operator").getString("id")), "Incorrect rework owner");
  JSONObject rework = owners.getJSONObject(0);
  JSONArray added = rework.getJSONArray("added"), removed = rework.getJSONArray("removed");
  require(added.length() == 1 && removed.length() == 1 && added.getJSONObject(0).getString("id").equals(newId)
      && removed.getJSONObject(0).getString("id").equals(oldId) && !added.getJSONObject(0).getBoolean("subAbility")
      && !removed.getJSONObject(0).getBoolean("subAbility"), "Doc main skill replacement or slot missing");
  require(changes.getJSONArray("avatarsChanged").length() == 0 && req(service, "/api/catalog/status").isNull("catalog"), "Rework confused with image change/installation");
  changeExamples.put("doctorRework", rework);
  cases.add("Before installation the old and new Doc main skills are attributed to Doc without a spurious portrait change.");
  JSONObject result = install(service,version), docReceipt = result.getJSONObject("lastInstalledChange");
  require(docReceipt.getString("revision").equals(version) && docReceipt.getLong("installedAt") > 0
      && CatalogCore.canonical(changes).equals(CatalogCore.canonical(docReceipt.getJSONObject("changes"))), "Doc history differs from selected preview");
  int historyRequests = calls;
  String receiptText = CatalogCore.canonical(docReceipt);
  require(receiptText.equals(CatalogCore.canonical(req(new CatalogUpdateService(ctx), "/api/catalog/status").getJSONObject("lastInstalledChange")))
      && historyRequests == calls, "Doc history missing offline");
  require(receiptText.equals(CatalogCore.canonical(install(service, version).getJSONObject("lastInstalledChange"))), "Idempotent retry changed receipt");
  cases.add("Doc's installed rework keeps its exact checked changes, revision and timestamp through an install retry and offline cold start.");
  Map<String,JSONObject> items=CatalogCore.index(result.getJSONObject("catalog").getJSONArray("items"));
  require(items.get(oldId).getBoolean("retired")&&!items.get(newId).optBoolean("retired"),"reworked Doc skills both active");
  cases.add("a rework retires the old skill, publishes the new one and counts removals while retaining the old rendering ID");

  // v19 generations have a merged rendering catalog but no availability flags.
  File dir=new File(files,"catalog-updates"),ptr=new File(dir,"active.json");JSONObject manifest=json(ptr),entry=manifest.getJSONObject("active");
  File disk=new File(dir,entry.getString("file"));JSONObject generation=json(disk);
  // Simulate an unreadable optional receipt without damaging the verified catalogue.
  File history = new File(dir, disk.getName() + ".history");
  Files.write(history.toPath(), "partial".getBytes(StandardCharsets.UTF_8));
  JSONObject damagedHistory = req(new CatalogUpdateService(ctx), "/api/catalog/status");
  require(damagedHistory.isNull("lastInstalledChange") && damagedHistory.getString("revision").equals(version)
      && CatalogCore.index(damagedHistory.getJSONObject("catalog").getJSONArray("items")).containsKey(oldId), "Receipt damage hid old tactical icons");
  cases.add("Corrupt optional history leaves the installed generation and old plan icons readable.");
  entry.remove("changeSha256");
  JSONArray legacy=generation.getJSONObject("catalog").getJSONArray("items");
  for(int n=0;n<legacy.length();n++)legacy.getJSONObject(n).remove("retired");
  byte[] content=generation.toString().getBytes(StandardCharsets.UTF_8);Files.write(disk.toPath(),content);
  entry.put("bytes",content.length).put("sha256",CatalogCore.hash(content));Files.write(ptr.toPath(),manifest.toString().getBytes(StandardCharsets.UTF_8));
  int before=calls;service=new CatalogUpdateService(ctx);JSONObject status=req(service,"/api/catalog/status");
  items=CatalogCore.index(status.getJSONObject("catalog").getJSONArray("items"));
  require(calls==before&&version.equals(status.getString("revision"))&&status.isNull("lastInstalledChange")&&items.get(oldId).getBoolean("retired")&&!items.get(newId).optBoolean("retired"),"offline v19 cache upgrade");
  cases.add("opening an unflagged v19 generation reconstructs current and historical Doc skills offline using its saved source snapshot");
  zh.getJSONObject("stratItems").put("E-HEAL Monitor","Updated display label");
  version=check(service);before=calls;items=CatalogCore.index(install(service,version).getJSONObject("catalog").getJSONArray("items"));
  require(calls==before&&"Updated display label".equals(items.get(newId).getString("nameZh")),"label-only update downloaded an image");
  cases.add("a translation-only change reuses the same checked icon path and fingerprint with no PNG downloads");
  doc.put("ability","Stim Pistol");items=CatalogCore.index(install(service,check(service)).getJSONObject("catalog").getJSONArray("items"));
  require(!items.get(oldId).optBoolean("retired")&&items.get(newId).getBoolean("retired"),"returned skill still hidden");
  cases.add("a returning skill becomes selectable again under its original ID and the superseded skill becomes historical");
 }
 public static void main(String[] args)throws Exception{File root=new File(args[0]),scratch=new File(args[1]),files=new File(scratch,"device");files.mkdirs();source=json(new File(root,"work/mobile-v15-live-strat.json"));zh=json(new File(root,"work/mobile-v15-live-zh.json"));JSONObject live=json(new File(root,"work/mobile-v15-live-installed-catalog.json"));String encoded=live.getJSONObject("catalog").getJSONArray("items").getJSONObject(0).getString("icon");png=Base64.getDecoder().decode(encoded.substring(22));CatalogCore.png(png);URL.setURLStreamHandlerFactory(p->p.equals("https")?new URLStreamHandler(){protected URLConnection openConnection(URL u){return new Connection(u);}}:null);
 Context ctx=new Context(files,new File(root,"mobile-app/web"));CatalogUpdateService s=new CatalogUpdateService(ctx);require(req(s,"/api/catalog/status").isNull("catalog")&&calls==0,"startup contacted network");cases.add("local startup is offline and an absent cache keeps bundled data available");
 require(!install(s,new String(new char[64]).replace('\0','a')).optBoolean("ok"),"unchecked install allowed");cases.add("install requires a checked candidate revision");
 JSONObject checked=req(s,"/api/catalog/check");require(checked.optBoolean("ok")&&calls>=2&&calls<=7&&req(s,"/api/catalog/status").isNull("catalog"),checked.toString());cases.add("check parses actual captured official JSON and still imports both data documents and leaves the installed catalog untouched when optional images are unavailable");
 future("Future Agent");String revision=addedOperatorPreview(s).getString("revision");JSONObject installed=install(s,revision);require(installed.optBoolean("ok"),installed.toString());JSONObject catalog=installed.getJSONObject("catalog");Map<String,JSONObject> ops=CatalogCore.index(catalog.getJSONArray("operators")),items=CatalogCore.index(catalog.getJSONArray("items"));require(ops.containsKey("op-future-agent")&&items.containsKey("ability-future-agent-future-agent-skill")&&items.containsKey("ability-future-agent-future-agent-sub")&&items.containsKey("equipment-attack-future-agent-gear"),"future relationships missing");cases.add("new operator avatar, main skill, subskill and shared gear are converted into existing templates with stable IDs");
 JSONObject firstReceipt = installed.getJSONObject("lastInstalledChange");
 require(firstReceipt.getString("revision").equals(revision) && CatalogCore.index(firstReceipt.getJSONObject("changes").getJSONArray("operatorsAdded")).containsKey("op-future-agent"), "Missing installed newcomer");
 String firstHistory = CatalogCore.canonical(firstReceipt);
 retiredGearPreview(s);
 require(firstHistory.equals(CatalogCore.canonical(req(s, "/api/catalog/status").getJSONObject("lastInstalledChange"))), "Check alone changed installed history");
 cases.add("The installed newcomer and its original skills stay in history while a later retirement is only pending.");
 int before=calls;s=new CatalogUpdateService(ctx);kept(s,revision);require(calls==before,"restart online");cases.add("complete cached resources survive service recreation with zero network requests");
 future("Broken Agent");String badRevision=check(s);badPng=true;require(!install(s,badRevision).optBoolean("ok"),"bad PNG installed");badPng=false;kept(s,revision);cases.add("invalid image data aborts the update and preserves the entire old catalog");
 badRevision=check(s);AtomicFile.failNextFinish=true;require(!install(s,badRevision).optBoolean("ok"),"silent commit failure accepted");kept(s,revision);cases.add("AtomicFile silent finish failure is detected by readback without replacing the last committed catalog");
 badRevision=check(s);lengthDelta=2;require(!install(s,badRevision).optBoolean("ok"),"short read accepted");lengthDelta=0;kept(s,revision);cases.add("incomplete HTTP content length is rejected before catalog publication");
 req(s, "/api/catalog/cancel?task=cancel-receipt");
 require(!req(s, "/api/catalog/install?task=cancel-receipt&revision="+badRevision).optBoolean("ok"), "Cancelled installation published");
 require(firstHistory.equals(CatalogCore.canonical(req(new CatalogUpdateService(ctx), "/api/catalog/status").getJSONObject("lastInstalledChange"))), "Failed or cancelled installation changed history");
 cases.add("Invalid PNGs, short responses, silent pointer-commit failure and a cancelled installation retain the previous history after restart.");
 String nextRevision=check(s);require(install(s,nextRevision).optBoolean("ok"),"second generation install failed");File pointer=new File(files,"catalog-updates/active.json");JSONObject manifest=json(pointer);File active=new File(files,"catalog-updates/"+manifest.getJSONObject("active").getString("file"));Files.write(active.toPath(),"corrupt".getBytes(StandardCharsets.UTF_8));kept(new CatalogUpdateService(ctx),revision);cases.add("a corrupt newest generation falls back to the previous verified complete generation");
 failRead=true;require(!req(s,"/api/catalog/check").optBoolean("ok"),"network failure hidden");failRead=false;kept(s,revision);cases.add("offline rechecking reports failure while preserving all cached icons");
 require(firstHistory.equals(CatalogCore.canonical(req(s, "/api/catalog/status").getJSONObject("lastInstalledChange"))), "Fallback generation paired with newer history");
 cases.add("A corrupt newest catalogue falls back to the matching older receipt and icons together.");
 foreign=true;require(!req(s,"/api/catalog/check").optBoolean("ok"),"foreign redirect accepted");foreign=false;cases.add("fixed-source validation blocks redirects to unrelated websites");
 for(String url:Arrays.asList("http://www.r6calls.com/data/dataStrat.json","https://example.com/img/strats/avatars/X.png","https://www.r6calls.com/img/strats/avatars/../x.png","https://www.r6calls.com/other.json"))require(!CatalogCore.allowedUrl(new URL(url)),"URL accepted "+url);require(CatalogCore.iconPath("avatars","Nøkk").contains("N%C3%B8kk"),"unicode filename corrupted");cases.add("resource groups, URL encoding and path restrictions retain official Unicode names and reject traversal");
 JSONObject old=new JSONObject().put("id","x").put("kind","equipment").put("side","attack");try{CatalogCore.compatible(old,new JSONObject(old.toString()).put("kind","structure"));throw new AssertionError("kind changed");}catch(IOException expected){}try{CatalogCore.compatible(old,new JSONObject(old.toString()).put("side","defense"));throw new AssertionError("side changed");}catch(IOException expected){}cases.add("existing IDs cannot silently change their placement type or side");
 byte[] corrupt=png.clone();corrupt[corrupt.length-8]^=1;try{CatalogCore.png(corrupt);throw new AssertionError("CRC accepted");}catch(IOException expected){}try{CatalogCore.png(Arrays.copyOf(png,png.length-3));throw new AssertionError("truncated PNG accepted");}catch(IOException expected){}cases.add("PNG chunk CRC and complete ending validation reject damaged image bytes");
 JSONObject duplicate=new JSONObject(source.toString());JSONArray a=duplicate.getJSONObject("stratItems").getJSONObject("teams").getJSONArray("items").getJSONObject(0).getJSONArray("operators");JSONObject nameConflict=new JSONObject(a.getJSONObject(1).toString());nameConflict.put("nickName","Fúture Agent");a.put(nameConflict);try{CatalogCore.normalize(duplicate,zh,json(new File(root,"mobile-app/web/catalog-baseline.json")).getJSONObject("descriptors"));throw new AssertionError("slug collision accepted");}catch(IOException expected){}cases.add("colliding future resource IDs fail instead of replacing a different saved operator");
 CatalogUpdateService first=new CatalogUpdateService(ctx),second=new CatalogUpdateService(ctx);String olderCandidate=check(first);future("Later Agent");String laterRevision=check(second);require(install(second,laterRevision).optBoolean("ok"),"newer instance install failed");require(!install(first,olderCandidate).optBoolean("ok"),"old checked instance reverted new resources");kept(first,laterRevision);cases.add("an older Activity candidate cannot roll back resources installed by a newer service instance");
 concurrentIconChecks(root,scratch,false);
 cases.add("an older successful deep image check cannot replace a newer candidate from a catalog check");
 concurrentIconChecks(root,scratch,true);
 cases.add("an older Activity cannot use the same resource directory to replace a newer resource offer");
 combinedLanguageChecks(root,scratch);
 cases.add("a superseded combined check returns 409 without translations, callouts or an invalid dictionary signal");
 retirement(root,scratch);
 pathChangePreview(root);
 JSONObject report=new JSONObject().put("pass",true).put("cases",new JSONArray(cases)).put("changeExamples",changeExamples).put("scope","Production CatalogCore and CatalogUpdateService on JVM with Android/HTTP fault doubles, real captured official source JSON and PNG, ImageIO decoding; no real Android storage/WebView.");Files.write(new File(root,"work/mobile-v15-catalog-native-regression.json").toPath(),report.toString(2).getBytes(StandardCharsets.UTF_8));System.out.println(report.toString(2));}
}

