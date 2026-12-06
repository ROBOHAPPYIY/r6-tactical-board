package local.r6calls.maps;
import android.app.Activity;import android.content.Intent;import android.content.ContentResolver;import android.content.ContentValues;import android.net.Uri;
import java.io.*;import java.nio.charset.StandardCharsets;import java.nio.file.Files;import java.util.*;import java.util.concurrent.CountDownLatch;import java.util.concurrent.TimeUnit;import org.json.*;
public final class BackupNativeRegression {
 static List<String> cases=new ArrayList<>();static void require(boolean value,String text){if(!value)throw new AssertionError(text);}
 static JSONObject result(String value)throws Exception{return new JSONObject(value);}static String encode(byte[] value){return Base64.getEncoder().encodeToString(value);}
 static JSONObject await(TacticalBackupBridge bridge,String id,String state)throws Exception{long deadline=System.currentTimeMillis()+5000;for(;;){JSONObject r=result(bridge.status(id));if(r.optString("state").equals(state))return r;if(r.optString("state").equals("failed"))throw new IOException(r.toString());if(System.currentTimeMillis()>deadline)throw new IOException("timeout "+r);Thread.sleep(5);}}
 static Intent picked(Uri uri){Intent value=new Intent("result");value.data=uri;return value;}
 static Uri document(Activity activity,byte[] bytes)throws Exception{Uri uri=activity.resolver.insert(Uri.parse("content://documents"),new ContentValues());ContentResolver.Item item=activity.resolver.rows.get(uri.toString());Files.write(item.file.toPath(),bytes);return uri;}
 static int temps(Activity activity){File[] entries=activity.cache.listFiles((dir,name)->name.startsWith("r6-tactics-"));return entries==null?0:entries.length;}
 static String startPicker(TacticalBackupBridge bridge,Activity activity,String name,byte[] bytes)throws Exception{
  activity.lastIntent=null;
  String id=result(bridge.beginSave(name,bytes.length)).getString("session");
  require(result(bridge.append(id,0,encode(bytes))).getBoolean("ok"),"save buffer rejected");
  require(result(bridge.commit(id,name)).getBoolean("ok"),"file chooser commit rejected");
  await(bridge,id,"choosing");
  long deadline=System.currentTimeMillis()+5000;
  while(activity.lastIntent==null&&System.currentTimeMillis()<deadline)Thread.sleep(5);
  require(activity.lastIntent!=null,"file chooser did not start");
  return id;
 }
 static void pickerIsolation(File scratch,boolean replace)throws Exception{
  Activity activity=new Activity(new File(scratch,replace?"picker-replacement":"picker-cancel"));
  TacticalBackupBridge bridge=new TacticalBackupBridge(activity);
  bridge.setEnabled(true);
  byte[] first="{\"format\":\"r6calls-tactics\",\"version\":1,\"maps\":[{\"id\":\"bank\"}]}".getBytes(StandardCharsets.UTF_8);
  byte[] next="{\"format\":\"r6calls-tactics\",\"version\":1,\"maps\":[{\"id\":\"villa\"}]}".getBytes(StandardCharsets.UTF_8);
  try {
   String earlier=startPicker(bridge,activity,"OLD-map.r6tactics.json",first);
   int oldCode=activity.lastRequest;
   if(replace){
    int[] outstanding=bridge.outstandingPickerRequests();
    require(outstanding.length==1&&outstanding[0]==oldCode,"old picker request was not reserved");
    bridge.close();
    bridge=new TacticalBackupBridge(activity,outstanding);
    bridge.setEnabled(true);
   }else require("cancelled".equals(result(bridge.cancel(earlier)).getString("state")),"cancel failed");
   String later=startPicker(bridge,activity,"NEW-map.r6tactics.json",next);
   int newCode=activity.lastRequest;
   require(oldCode!=newCode,"new picker reused the outstanding code");
   Uri oldUri=document(activity,new byte[0]),newUri=document(activity,new byte[0]);
   require(bridge.onActivityResult(oldCode,Activity.RESULT_OK,picked(oldUri)),"late result not consumed");
   require("choosing".equals(result(bridge.status(later)).getString("state")),"stale result advanced the new session");
   require(bridge.onActivityResult(newCode,Activity.RESULT_OK,picked(newUri)),"new result not consumed");
   await(bridge,later,"saved");
   require(Files.size(activity.resolver.rows.get(oldUri.toString()).file.toPath())==0,"stale destination was written");
   require(Arrays.equals(Files.readAllBytes(activity.resolver.rows.get(newUri.toString()).file.toPath()),next),"new destination did not receive the matching backup");
   require(bridge.outstandingPickerRequests().length==0,"picker reservation not released");
  }finally{bridge.close();}
 }
 static void downloadsGrant(File scratch, byte[] bytes) throws Exception {
  Activity activity = new Activity(new File(scratch,"downloads-grant"));
  TacticalBackupBridge bridge = new TacticalBackupBridge(activity);
  bridge.setEnabled(true);
  Uri denied = Uri.parse("content://com.android.providers.downloads.documents/document/17");
  String filename = "Named.r6tactics.json";
  try {
   for (boolean opening : new boolean[]{false,true}) {
    String session = opening ? result(bridge.beginOpen()).getString("session") : startPicker(bridge,activity,filename,bytes);
    activity.uriPermission = -1;
    int original = activity.lastRequest;
    bridge.onActivityResult(original,Activity.RESULT_OK,picked(denied));
    String initial = activity.lastIntent.extras.get(android.provider.DocumentsContract.EXTRA_INITIAL_URI);
    require(activity.lastRequest!=original && initial.endsWith("/primary%3ADownload"),"missing user-directed second picker");
    require(activity.lastPermissionMode==(opening?Intent.FLAG_GRANT_READ_URI_PERMISSION:Intent.FLAG_GRANT_WRITE_URI_PERMISSION),"wrong grant checked");
    require(opening || filename.equals(activity.lastIntent.extras.get(Intent.EXTRA_TITLE)),"retry lost filename");
    bridge.onActivityResult(original,Activity.RESULT_CANCELED,null);
    Uri storage = document(activity,opening?bytes:new byte[0]);
    Uri granted = Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADownload%2FNamed");
    activity.resolver.rows.put(granted.toString(),activity.resolver.rows.get(storage.toString()));
    activity.resolver.pickedDisplayName = "Named.r6tactics (1).json";
    bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(granted));
    if (opening) {
     await(bridge,session,"ready");
     require(Arrays.equals(Base64.getDecoder().decode(result(bridge.read(session,0,65536)).getString("data")),bytes),"retry read changed bytes");
     bridge.cancel(session);
    } else {
     require(activity.resolver.pickedDisplayName.equals(await(bridge,session,"saved").getString("filename")),"receipt lost actual name");
     require(Arrays.equals(Files.readAllBytes(activity.resolver.rows.get(granted.toString()).file.toPath()),bytes),"retry save changed bytes");
    }
   }
   String cancel=startPicker(bridge,activity,filename,bytes);
   bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(denied));
   bridge.onActivityResult(activity.lastRequest,Activity.RESULT_CANCELED,null);
   require("cancelled".equals(result(bridge.status(cancel)).getString("state")) && temps(activity)==0,"cancel leaked temp");
   String twice=result(bridge.beginOpen()).getString("session");
   bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(denied));
   bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(denied));
   require("failed".equals(result(bridge.status(twice)).getString("state")) && bridge.outstandingPickerRequests().length==0,"picker loop");
   String valid=result(bridge.beginOpen()).getString("session");
   Uri stored=document(activity,bytes);
   activity.resolver.rows.put(denied.toString(),activity.resolver.rows.get(stored.toString()));
   activity.uriPermission=0;
   int request=activity.lastRequest;
   bridge.onActivityResult(request,Activity.RESULT_OK,picked(denied));
   await(bridge,valid,"ready");
   require(request==activity.lastRequest,"redirected an authorized download");
  } finally { bridge.close(); }
 }
 static String download(TacticalBackupBridge bridge,String name,byte[] bytes)throws Exception{
  String id=result(bridge.beginSave(name,bytes.length)).getString("session");
  bridge.append(id,0,encode(bytes));
  require(result(bridge.commitDownload(id,name)).getBoolean("ok"),"commit download failed");
  return id;
 }
 static void freshDownloads(File scratch,byte[] bytes)throws Exception {
  Activity activity=new Activity(new File(scratch,"owned-downloads"));
  TacticalBackupBridge bridge=new TacticalBackupBridge(activity);
  bridge.setEnabled(true);
  ContentResolver resolver=activity.resolver;
  String name="Test.r6tactics.json";
  try {
   String older=download(bridge,name,bytes);
   await(bridge,older,"saved");
   require(resolver.rows.size()==1 && resolver.lastCollection.endsWith("/downloads"),"not exactly one downloaded file");
   ContentResolver.Item existing=resolver.rows.values().iterator().next();
   require(existing.published && activity.lastIntent==null,"download was not published directly");
   resolver.writeStarted=new CountDownLatch(1); resolver.releaseWrite=new CountDownLatch(1);
   String interrupted=download(bridge,name,bytes);
   require(resolver.writeStarted.await(5,TimeUnit.SECONDS),"second download did not reach the writer");
   require(resolver.rows.values().stream().filter(row->row.published).count()==1,"unfinished download visible");
   bridge.cancel(interrupted); resolver.releaseWrite.countDown();
   long until=System.currentTimeMillis()+5000;
   while(resolver.rows.size()!=1 && System.currentTimeMillis()<until)Thread.sleep(5);
   require(resolver.rows.containsValue(existing) && resolver.rows.size()==1,"wrong download removed");
   resolver.failUpdate=true;
   String failed=download(bridge,name,bytes);
   until=System.currentTimeMillis()+5000;
   while((!result(bridge.status(failed)).optString("state").equals("failed") || resolver.rows.size()!=1) && System.currentTimeMillis()<until)Thread.sleep(5);
   require(result(bridge.status(failed)).optString("state").equals("failed") && resolver.rows.size()==1,"failed publication visible");
   resolver.failUpdate=false;
   resolver.pickedDisplayName=name;
   resolver.publishedDisplayName="Test.r6tactics (1).json";
   require(resolver.publishedDisplayName.equals(await(bridge,download(bridge,name,bytes),"saved").getString("filename")),"receipt reported the pending display name");
   require(resolver.rows.size()==2 && resolver.rows.values().stream().allMatch(row->row.published),"retry not independent");
   require(Arrays.equals(bytes,Files.readAllBytes(existing.file.toPath())),"existing backup bytes changed");
  } finally {bridge.close();}
 }
 static void folderBeforeCreate(File scratch,byte[] bytes)throws Exception {
  Activity activity=new Activity(new File(scratch,"folder-picker"));
  TacticalBackupBridge bridge=new TacticalBackupBridge(activity);
  bridge.setEnabled(true);
  String name="User.r6tactics.json";
  Uri folder=Uri.parse("content://com.android.externalstorage.documents/tree/primary%3ADocuments");
  try {
   Uri prior=document(activity,bytes);
   String regular=startPicker(bridge,activity,name,bytes);
   bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(prior));
   long until=System.currentTimeMillis()+5000;
   while(!result(bridge.status(regular)).optString("state").equals("failed") && System.currentTimeMillis()<until)Thread.sleep(5);
   require(result(bridge.status(regular)).optString("state").equals("failed"),"nonempty SAF target accepted");
   activity.manager.pickerUid=1000;
   String first=startPicker(bridge,activity,name,bytes);
   require(Intent.ACTION_OPEN_DOCUMENT_TREE.equals(activity.lastIntent.action),"unsafe create-document picker opened");
   bridge.onActivityResult(activity.lastRequest,Activity.RESULT_CANCELED,null);
   require(result(bridge.status(first)).optString("state").equals("cancelled"),"folder cancel failed");
   String denied=startPicker(bridge,activity,name,bytes); activity.uriPermission=-1;
   bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(folder));
   require(result(bridge.status(denied)).optString("state").equals("failed") && activity.resolver.rows.size()==1,"unauthorized folder created a file");
   String retry=startPicker(bridge,activity,name,bytes); activity.uriPermission=0;
   bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(folder));
   await(bridge,retry,"saved");
   require(activity.resolver.rows.size()==2 && Arrays.equals(bytes,Files.readAllBytes(activity.resolver.rows.get(prior.toString()).file.toPath())),"folder retry altered prior file");
  }finally{bridge.close();}
 }
 static void lateOpenResult(File scratch, byte[] bytes, int oldResult) throws Exception {
  Activity activity = new Activity(new File(scratch, "picker-open-" + oldResult));
  TacticalBackupBridge bridge = new TacticalBackupBridge(activity);
  bridge.setEnabled(true);
  try {
   Uri oldInput = document(activity, bytes);
   String first = result(bridge.beginOpen()).getString("session");
   int oldCode = activity.lastRequest;
   require("cancelled".equals(result(bridge.cancel(first)).getString("state")), "open cancellation failed");
   String current = result(bridge.beginOpen()).getString("session");
   int currentCode = activity.lastRequest;
   require(bridge.onActivityResult(oldCode, oldResult, picked(oldInput)), "old open result not consumed");
   require("choosing".equals(result(bridge.status(current)).getString("state")), "old open result changed new import state");
   byte[] newBytes = "{\"format\":\"r6calls-tactics\",\"version\":1,\"maps\":[{\"id\":\"villa\"}]}".getBytes(StandardCharsets.UTF_8);
   require(bridge.onActivityResult(currentCode, Activity.RESULT_OK, picked(document(activity, newBytes))), "new open result not consumed");
   await(bridge, current, "ready");
   byte[] loaded = Base64.getDecoder().decode(result(bridge.read(current, 0, 65536)).getString("data"));
   require(Arrays.equals(loaded, newBytes), "new import loaded the wrong document");
   require(Arrays.equals(Files.readAllBytes(activity.resolver.rows.get(oldInput.toString()).file.toPath()), bytes), "old input was altered or deleted");
  } finally {
   bridge.close();
  }
 }
 static void chooserCounterContinuesAcrossActivity(File scratch) throws Exception {
  Activity oldActivity = new Activity(new File(scratch, "old-activity"));
  TacticalBackupBridge oldBridge = new TacticalBackupBridge(oldActivity);
  oldBridge.setEnabled(true);
  int oldCode;
  try {
   require(result(oldBridge.beginOpen()).getBoolean("ok"), "old chooser could not open");
   oldCode = oldActivity.lastRequest;
   require(oldBridge.onActivityResult(oldCode, Activity.RESULT_CANCELED, null), "old chooser did not cancel");
   require(oldBridge.outstandingPickerRequests().length == 0, "old code was not released");
  } finally {
   oldBridge.close();
  }
  Activity newActivity = new Activity(new File(scratch, "new-activity"));
  TacticalBackupBridge newBridge = new TacticalBackupBridge(newActivity);
  newBridge.setEnabled(true);
  try {
   String current = result(newBridge.beginOpen()).getString("session");
   require(newActivity.lastRequest == oldCode + 1, "replacement restarted the process picker sequence");
   require(newBridge.onActivityResult(oldCode, Activity.RESULT_CANCELED, null), "old callback was not consumed");
   require("choosing".equals(result(newBridge.status(current)).getString("state")), "old callback cancelled replacement chooser");
   require(newBridge.onActivityResult(newActivity.lastRequest, Activity.RESULT_CANCELED, null), "new chooser did not cancel");
  } finally {
   newBridge.close();
  }
 }

 static void cancelledProviderDoesNotDelayNextImport(File scratch,byte[] bytes)throws Exception{
  Activity activity=new Activity(new File(scratch,"stalled-provider"));
  TacticalBackupBridge bridge=new TacticalBackupBridge(activity);
  bridge.setEnabled(true);
  try{
   Uri blocked=document(activity,bytes);
   byte[] other="{\"format\":\"r6calls-tactics\",\"version\":1,\"maps\":[{\"id\":\"villa\"}]}".getBytes(StandardCharsets.UTF_8);
   Uri available=document(activity,other);
   activity.resolver.blockedReadUri=blocked.toString();
   activity.resolver.readStarted=new CountDownLatch(1);
   activity.resolver.releaseRead=new CountDownLatch(1);
   activity.resolver.streamClosed=new CountDownLatch(1);
   String first=result(bridge.beginOpen()).getString("session");
   bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(blocked));
   require(activity.resolver.readStarted.await(2,TimeUnit.SECONDS),"first provider did not begin reading");
   require("cancelled".equals(result(bridge.cancel(first)).getString("state")),"first read did not cancel in the bridge");
   String next=result(bridge.beginOpen()).getString("session");
   bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(available));
   long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(1);
   String state;
   do {
    state=result(bridge.status(next)).getString("state");
    if("ready".equals(state))break;
    Thread.sleep(5);
   } while(System.nanoTime()<deadline);
   System.out.println("replacement state while cancelled provider is stalled: "+state);
   require("ready".equals(state),"cancelled provider still blocks a new import");
   byte[] loaded=Base64.getDecoder().decode(result(bridge.read(next,0,65536)).getString("data"));
   require(Arrays.equals(loaded,other),"replacement imported wrong bytes");
   activity.resolver.releaseRead.countDown();
   require(activity.resolver.streamClosed.await(2,TimeUnit.SECONDS),"old stream was not closed");
   require("ready".equals(result(bridge.status(next)).getString("state")),"late old read changed the new import");
   require(Arrays.equals(Files.readAllBytes(activity.resolver.rows.get(blocked.toString()).file.toPath()),bytes),"old source was changed");
  }finally{
   if(activity.resolver.releaseRead!=null)activity.resolver.releaseRead.countDown();
   bridge.close();
  }
 }


 static void blockedReaderLimitSurvivesBridgeReplacement(File scratch,byte[] bytes)throws Exception{
  Activity activity=new Activity(new File(scratch,"two-stalled-providers"));
  TacticalBackupBridge oldBridge=new TacticalBackupBridge(activity);
  Activity replacement=new Activity(new File(scratch,"after-stalled-providers"));
  TacticalBackupBridge bridge=new TacticalBackupBridge(replacement);
  activity.resolver.readStarted=new CountDownLatch(2);
  activity.resolver.releaseRead=new CountDownLatch(1);
  activity.resolver.streamClosed=new CountDownLatch(2);
  oldBridge.setEnabled(true);
  bridge.setEnabled(true);
  try {
   for(int i=0;i<2;i++){
    Uri slow=document(activity,bytes);
    activity.resolver.blockedReadUri=slow.toString();
    String id=result(oldBridge.beginOpen()).getString("session");
    require(oldBridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(slow)),"slow source result not consumed");
    long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);
    while(activity.resolver.readStarted.getCount()>1-i&&System.nanoTime()<deadline)Thread.sleep(5);
    require(activity.resolver.readStarted.getCount()==1-i,"expected blocked reader did not start");
    require("cancelled".equals(result(oldBridge.cancel(id)).getString("state")),"blocked provider could not be cancelled");
   }
   oldBridge.close();
   Uri available=document(replacement,bytes);
   String queued=result(bridge.beginOpen()).getString("session");
   require(bridge.onActivityResult(replacement.lastRequest,Activity.RESULT_OK,picked(available)),"third source result not consumed");
   JSONObject denied=result(bridge.status(queued));
   require("failed".equals(denied.getString("state")) && denied.getString("error").contains("仍在读取"),"new bridge exceeded the process-wide provider limit");
   activity.resolver.releaseRead.countDown();
   require(activity.resolver.streamClosed.await(2,TimeUnit.SECONDS),"old reader did not close its stream");
   String retry;
   long retryDeadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);
   for(;;){
    retry=result(bridge.beginOpen()).getString("session");
    require(bridge.onActivityResult(replacement.lastRequest,Activity.RESULT_OK,picked(available)),"retry source result not consumed");
    if(!"failed".equals(result(bridge.status(retry)).getString("state")))break;
    require(System.nanoTime()<retryDeadline,"released worker did not become available");
    Thread.sleep(10);
   }
   await(bridge,retry,"ready");
   require(Arrays.equals(Base64.getDecoder().decode(result(bridge.read(retry,0,65536)).getString("data")),bytes),"released reader did not load the new file");
   System.out.println("process-wide native read limit rejected a third request and allowed retry");
  } finally {
   activity.resolver.releaseRead.countDown();
   oldBridge.close();
   bridge.close();
  }
 }

 static void cancelledWriterDoesNotDelayNextSave(File root, byte[] bytes) throws Exception {
  Activity activity = new Activity(new File(root, "stalled-writer"));
  TacticalBackupBridge bridge = new TacticalBackupBridge(activity);
  bridge.setEnabled(true);
  Uri blocked = document(activity, new byte[0]);
  Uri available = document(activity, new byte[0]);
  activity.resolver.blockedWriteUri = blocked.toString();
  activity.resolver.writeStarted = new CountDownLatch(1);
  activity.resolver.writeInterrupted = new CountDownLatch(1);
  activity.resolver.releaseWrite = new CountDownLatch(1);
  activity.resolver.ignoreWriteInterrupt = true;
  String name = "r6-next.r6tactics.json";
  try {
   String old = startPicker(bridge, activity, "r6-old.r6tactics.json", bytes);
   require(bridge.onActivityResult(activity.lastRequest, Activity.RESULT_OK, picked(blocked)), "old save result not consumed");
   require(activity.resolver.writeStarted.await(2, TimeUnit.SECONDS), "old destination never entered write");
   require("cancelled".equals(result(bridge.cancel(old)).getString("state")), "old save did not cancel");
   require(activity.resolver.writeInterrupted.await(2, TimeUnit.SECONDS), "old writer did not receive interrupt");
   String conflicting = startPicker(bridge, activity, name, bytes);
   require(bridge.onActivityResult(activity.lastRequest, Activity.RESULT_OK, picked(Uri.parse(blocked.toString()))), "same URI result not consumed");
   JSONObject denial = result(bridge.status(conflicting));
   require("failed".equals(denial.getString("state")) && denial.getString("error").contains("另选"), "same destination was reused");
   require(activity.resolver.rows.containsKey(blocked.toString()), "rejected duplicate deleted the old destination");
   String next = startPicker(bridge, activity, name, bytes);
   require(bridge.onActivityResult(activity.lastRequest, Activity.RESULT_OK, picked(available)), "new destination result not consumed");
   await(bridge, next, "saved");
   require(activity.resolver.releaseWrite.getCount() == 1, "old destination stopped blocking before replacement");
   require(Arrays.equals(Files.readAllBytes(activity.resolver.rows.get(available.toString()).file.toPath()), bytes), "replacement save did not write exact bytes");
   activity.resolver.releaseWrite.countDown();
   long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
   while (activity.resolver.rows.containsKey(blocked.toString()) && System.nanoTime() < deadline) Thread.sleep(5);
   require(!activity.resolver.rows.containsKey(blocked.toString()), "cancelled write left a partial destination");
   require(Arrays.equals(Files.readAllBytes(activity.resolver.rows.get(available.toString()).file.toPath()), bytes), "late cleanup changed the replacement");
   require(temps(activity) == 0, "save left a private temp file");
  } finally {
   activity.resolver.releaseWrite.countDown();
   bridge.close();
  }
 }

 static void cancelledWriterLimitSurvivesActivityReplacement(File root, byte[] bytes) throws Exception {
  Activity old = new Activity(new File(root, "two-stalled-writers"));
  Activity replacement = new Activity(new File(root, "after-stalled-writers"));
  TacticalBackupBridge bridge = new TacticalBackupBridge(old);
  TacticalBackupBridge next = new TacticalBackupBridge(replacement);
  bridge.setEnabled(true);
  next.setEnabled(true);
  old.resolver.writeStarted = new CountDownLatch(2);
  old.resolver.writeInterrupted = new CountDownLatch(2);
  old.resolver.releaseWrite = new CountDownLatch(1);
  old.resolver.ignoreWriteInterrupt = true;
  String name = "r6-next.r6tactics.json";
  try {
   for (int i = 0; i < 2; i++) {
    String id = startPicker(bridge, old, name, bytes);
    require(bridge.onActivityResult(old.lastRequest, Activity.RESULT_OK, picked(document(old, new byte[0]))), "stalled destination result not consumed");
    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
    while (old.resolver.writeStarted.getCount() > 1 - i && System.nanoTime() < deadline) Thread.sleep(5);
    require(old.resolver.writeStarted.getCount() == 1 - i, "stalled write did not start");
    require("cancelled".equals(result(bridge.cancel(id)).getString("state")), "stalled writer could not be cancelled");
   }
   require(old.resolver.writeInterrupted.await(2, TimeUnit.SECONDS), "both writers did not receive cancellation");
   bridge.close();
   JSONObject denied = result(next.beginSave(name, bytes.length));
   require(!denied.getBoolean("ok") && denied.getString("error").contains("仍有备份文件"), "write limit lost after Activity replacement");
   require(replacement.lastIntent == null && temps(replacement) == 0, "limit opened a picker or left a temporary file");
   String opened = result(next.beginOpen()).getString("session");
   require(next.onActivityResult(replacement.lastRequest, Activity.RESULT_OK, picked(document(replacement, bytes))), "open result not consumed");
   await(next, opened, "ready");
   next.cancel(opened);

   old.resolver.releaseWrite.countDown();
   long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
   replacement.lastIntent = null;
   String retry;
   for (;;) {
    JSONObject trial = result(next.beginSave(name, bytes.length));
    if (trial.getBoolean("ok")) {
     retry = trial.getString("session");
     break;
    }
    require(System.nanoTime() < deadline, "write slot did not release");
    Thread.sleep(5);
   }
   require(result(next.append(retry, 0, encode(bytes))).getBoolean("ok"), "retry bytes were not accepted");
   require(result(next.commit(retry, name)).getBoolean("ok"), "retry did not commit");
   await(next, retry, "choosing");
   while (replacement.lastIntent == null && System.nanoTime() < deadline) Thread.sleep(5);
   require(replacement.lastIntent != null, "retry chooser did not open");
   // The first two URI keys in the stub belong to the old writer fixture.
   document(replacement, new byte[0]);
   Uri output = document(replacement, new byte[0]);
   require(next.onActivityResult(replacement.lastRequest, Activity.RESULT_OK, picked(output)), "retry output result not consumed");
   await(next, retry, "saved");
   require(Arrays.equals(Files.readAllBytes(replacement.resolver.rows.get(output.toString()).file.toPath()), bytes), "retry saved different bytes");
  } finally {
   old.resolver.releaseWrite.countDown();
   bridge.close();
   next.close();
  }
 }

 static void orphanedBackupTempsAreRemovedBeforeFirstSave(File root, byte[] bytes) throws Exception {
  Activity activity = new Activity(new File(root, "backup-private-cache"));
  Activity reloaded = new Activity(new File(root, "backup-private-cache"));
  TacticalBackupBridge first = new TacticalBackupBridge(activity);
  TacticalBackupBridge second = new TacticalBackupBridge(reloaded);
  first.setEnabled(true);
  second.setEnabled(true);
  File orphan = new File(activity.cache, "r6-tactics-987654321.tmp");
  File unrelated = new File(activity.cache, "r6-tactics-unrelated.tmp");
  File folder = new File(activity.cache, "r6-tactics-100.tmp");
  File child = new File(folder, "other.json");
  Files.write(orphan.toPath(), bytes);
  Files.write(unrelated.toPath(), bytes);
  require(folder.mkdir(), "fixture cache folder could not be created");
  Files.write(child.toPath(), bytes);
  String file = "r6-cache.r6tactics.json";
  try {
   String firstId = result(first.beginSave(file, bytes.length)).getString("session");
   require(!orphan.exists(), "first save did not clear the abandoned backup");
   String[] names = activity.cache.list((dir, name) -> name.matches("r6-tactics-[0-9]+\\.tmp") && new File(dir, name).isFile());
   require(names != null && names.length == 1, "first save has no unique temp file");
   File live = new File(activity.cache, names[0]);
   String secondId = result(second.beginSave(file, bytes.length)).getString("session");
   require(live.isFile(), "second bridge removed an active backup");
   require(result(first.append(firstId, 0, encode(bytes))).getBoolean("ok"), "first save lost its live data");
   second.cancel(secondId);
   first.cancel(firstId);
   require(!live.exists(), "normal cancellation left a temp file");
   require(Arrays.equals(Files.readAllBytes(unrelated.toPath()), bytes), "unrelated cache file changed");
   require(Arrays.equals(Files.readAllBytes(child.toPath()), bytes), "matching directory was touched");
  } finally {
   first.close();
   second.close();
  }
 }

 public static void main(String[]args)throws Exception{
  File root=new File(args[0]),scratch=new File(args[1]);BackupRecoveryRegression.run(scratch);
  cases.add("cold start removes only abandoned Downloads, rechecks publication and filename, and protects existing backups");
  cases.add("a delayed cold-start sweep gates the first new Downloads insert and Activity replacement cannot repeat it");
  Activity activity=new Activity(scratch);TacticalBackupBridge bridge=new TacticalBackupBridge(activity);
  require(!result(bridge.beginOpen()).getBoolean("ok"),"untrusted page could pick files");bridge.setEnabled(true);
  byte[] bytes="{\"format\":\"r6calls-tactics\",\"version\":1,\"maps\":[{}]}".getBytes(StandardCharsets.UTF_8);String name="R6-test.r6tactics.json";
  cancelledProviderDoesNotDelayNextImport(scratch,bytes);
  cases.add("a cancelled provider that ignores interruption does not block the next import or reuse its data");
  blockedReaderLimitSurvivesBridgeReplacement(scratch,bytes);
  cases.add("two abandoned providers are bounded across bridge replacement and the next import can retry after a reader releases");
  cancelledWriterDoesNotDelayNextSave(scratch, bytes);
  cases.add("a cancelled stalled writer allows a new destination, rejects the same URI, and only cleans its own file");
  cancelledWriterLimitSurvivesActivityReplacement(scratch, bytes);
  cases.add("two stalled writers are bounded across Activity replacement, allow imports, and release their slots for retries");
  orphanedBackupTempsAreRemovedBeforeFirstSave(scratch, bytes);
  cases.add("first save removes only abandoned generated backup temps and activity replacement preserves active files");
  require(!result(bridge.beginSave("../outside.json",bytes.length)).getBoolean("ok"),"traversal accepted");require(!result(bridge.beginSave(name,33554433)).getBoolean("ok"),"oversized accepted");require(temps(activity)==0,"invalid begin left files");cases.add("bounded backup filenames and maximum size reject invalid requests before creating temporary files");
  String id=result(bridge.beginSave(name,bytes.length)).getString("session");require(!result(bridge.append(id,1,encode(bytes))).getBoolean("ok"),"out of order accepted");require(result(bridge.append(id,0,encode(bytes))).getBoolean("ok"),"valid chunk rejected");require(result(bridge.commit(id,name)).getBoolean("ok"),"commit rejected");await(bridge,id,"choosing");long deadline=System.currentTimeMillis()+5000;while(activity.lastIntent==null&&System.currentTimeMillis()<deadline)Thread.sleep(5);
  require(activity.lastIntent.action.equals(Intent.ACTION_CREATE_DOCUMENT)&&activity.lastIntent.type.equals("application/json"),"not explicit SAF create");Uri output=document(activity,new byte[0]);bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(output));await(bridge,id,"saved");require(Arrays.equals(Files.readAllBytes(activity.resolver.rows.get(output.toString()).file.toPath()),bytes),"saved bytes differ");require(temps(activity)==0,"saved temp remains");cases.add("ordered chunks are validated then saved only to the user-picked SAF document with exact bytes and temp cleanup");
  require(result(bridge.cancel(id)).getString("state").equals("saved")&&result(bridge.status(id)).getString("state").equals("saved"),"cancel changed a completed save");
  require(Arrays.equals(Files.readAllBytes(activity.resolver.rows.get(output.toString()).file.toPath()),bytes),"late cancel changed saved document");
  cases.add("closing after native save completion preserves the confirmed terminal state and exact SAF bytes");
  id=result(bridge.beginSave(name,bytes.length)).getString("session");bridge.append(id,0,encode(bytes));bridge.commit(id,name);await(bridge,id,"choosing");bridge.onActivityResult(activity.lastRequest,0,null);require(result(bridge.status(id)).getString("state").equals("cancelled")&&temps(activity)==0,"picker cancel leak");cases.add("cancelling the document picker releases the pending session and private temporary file");
  Uri input=document(activity,bytes);id=result(bridge.beginOpen()).getString("session");require(activity.lastIntent.action.equals(Intent.ACTION_OPEN_DOCUMENT),"not SAF open");bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(input));await(bridge,id,"ready");JSONObject chunk=result(bridge.read(id,0,65536));require(Arrays.equals(Base64.getDecoder().decode(chunk.getString("data")),bytes),"read mismatch");require(!result(bridge.read(id,-1,10)).getBoolean("ok")&&!result(bridge.read(id,0,65537)).getBoolean("ok"),"invalid range accepted");bridge.cancel(id);require(!result(bridge.read(id,0,10)).getBoolean("ok"),"cancelled read retained data");cases.add("SAF imports use bounded chunks, reject invalid read ranges and release buffered data on cancel");
  byte[] namedPlan="{\"format\":\"r6calls-tactics\",\"version\":2,\"maps\":[{\"id\":\"bank\"},{\"id\":\"bank\",\"planId\":\"5f9b412efec4be5c48da1f312098c7c8\"}]}".getBytes(StandardCharsets.UTF_8);
  Uri namedInput=document(activity,namedPlan);
  id=result(bridge.beginOpen()).getString("session");
  bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(namedInput));
  await(bridge,id,"ready");
  JSONObject readPlan=result(bridge.read(id,0,65536));
  require(Arrays.equals(Base64.getDecoder().decode(readPlan.getString("data")),namedPlan),"v2 plan backup changed in transit");
  bridge.cancel(id);
  cases.add("SAF accepts v2 plan backups and returns every byte, preserving repeated map IDs for distinct plans");
  String shareName = "R6-Plan-bank-20261204205000.r6plan.json";
  byte[] shared = "{\"format\":\"r6calls-plan\",\"version\":1,\"name\":\"Bank attack\",\"site\":\"2F\",\"map\":{\"id\":\"bank\"}}".getBytes(StandardCharsets.UTF_8);
  activity.lastIntent = null;
  id = result(bridge.beginSave(shareName,shared.length)).getString("session");
  require(result(bridge.append(id,0,encode(shared))).getBoolean("ok"),"plan append");
  require(result(bridge.commit(id,shareName)).getBoolean("ok"),"plan commit");
  await(bridge,id,"choosing");
  deadline = System.currentTimeMillis() + 5000;
  while (activity.lastIntent == null && System.currentTimeMillis() < deadline) Thread.sleep(5);
  require(activity.lastIntent != null && Intent.ACTION_CREATE_DOCUMENT.equals(activity.lastIntent.action),"no plan save picker");
  Uri shareOutput = document(activity,new byte[0]);
  bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(shareOutput));
  await(bridge,id,"saved");
  require(Arrays.equals(Files.readAllBytes(activity.resolver.rows.get(shareOutput.toString()).file.toPath()),shared),"standalone plan write changed bytes");
  id = result(bridge.beginOpen()).getString("session");
  bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(shareOutput));
  await(bridge,id,"ready");
  require(Arrays.equals(Base64.getDecoder().decode(result(bridge.read(id,0,65536)).getString("data")),shared),"standalone plan read changed bytes");
  bridge.cancel(id);
  cases.add("a standalone plan uses its own filename and round-trips without changing bytes through the bounded SAF bridge");
  Activity sharingActivity = new Activity(new File(scratch,"system-share"));
  java.util.concurrent.atomic.AtomicReference<byte[]> staged = new java.util.concurrent.atomic.AtomicReference<>();
  TacticalBackupBridge sharing = new TacticalBackupBridge(sharingActivity,null,(file,title) -> {
   require(title.equals(shareName),"unexpected shared file name");
   staged.set(Files.readAllBytes(file.toPath()));
  });
  sharing.setEnabled(true);
  String shareId = result(sharing.beginSave(shareName,shared.length)).getString("session");
  sharing.append(shareId,0,encode(shared));
  require(result(sharing.commitShare(shareId,shareName)).getBoolean("ok"),"share commit");
  await(sharing,shareId,"shared");
  require(Arrays.equals(staged.get(),shared),"shared bytes changed");
  require(temps(sharingActivity)==0 && sharingActivity.lastIntent==null,"share opened a save picker or leaked its upload");
  require(result(sharing.cancel(shareId)).optString("state").equals("shared"),"late dismissal replaced share state");
  String backupId = result(sharing.beginSave(shareName,bytes.length)).getString("session");
  sharing.append(backupId,0,encode(bytes));sharing.commitShare(backupId,shareName);
  deadline=System.currentTimeMillis()+5000;
  while(!result(sharing.status(backupId)).optString("state").equals("failed")&&System.currentTimeMillis()<deadline)Thread.sleep(5);
  require(result(sharing.status(backupId)).optString("state").equals("failed"),"full backup could be shared as one plan");
  sharing.close();
  cases.add("system share accepts only a standalone plan, stages exact bytes and preserves the share terminal receipt without starting SAF");

  Uri external = document(activity,shared);
  bridge.queueExternalPlan(Uri.parse("file:///ignored.r6plan.json"));
  require(!bridge.hasExternalPlan(),"a file URI must not be read");
  bridge.queueExternalPlan(external);
  require(bridge.hasExternalPlan() && bridge.pendingExternalPlan()==external,"valid incoming URI not queued");
  id = result(bridge.beginExternalPlan()).getString("session");
  await(bridge,id,"ready");
  require(!bridge.hasExternalPlan() && bridge.pendingExternalPlan()==external,"in-flight URI not available for recreation");
  require(Arrays.equals(Base64.getDecoder().decode(result(bridge.read(id,0,65536)).getString("data")),shared),"external bytes changed");
  bridge.cancel(id);
  require(bridge.pendingExternalPlan()==null && !result(bridge.beginExternalPlan()).getBoolean("ok"),"cancelled file reopened");
  bridge.queueExternalPlan(input);
  id=result(bridge.beginExternalPlan()).getString("session");
  deadline=System.currentTimeMillis()+5000;
  while(!result(bridge.status(id)).optString("state").equals("failed")&&System.currentTimeMillis()<deadline)Thread.sleep(5);
  require(result(bridge.status(id)).optString("state").equals("failed"),"external full backup accepted as shared plan");
  require(bridge.pendingExternalPlan()==null,"invalid incoming file left queued");
  cases.add("external content opens through bounded reads once, rejects other formats and consumes a cancellation without reopening");

  for(byte[] malformed:new byte[][]{"{incomplete".getBytes(StandardCharsets.UTF_8),new byte[]{(byte)0xc3,0x28},"{\"format\":\"r6calls-tactics\",\"version\":99,\"maps\":[{}]}".getBytes(StandardCharsets.UTF_8)}){
   Uri bad=document(activity,malformed);id=result(bridge.beginOpen()).getString("session");bridge.onActivityResult(activity.lastRequest,Activity.RESULT_OK,picked(bad));deadline=System.currentTimeMillis()+5000;while(!result(bridge.status(id)).optString("state").equals("failed")&&System.currentTimeMillis()<deadline)Thread.sleep(5);require(result(bridge.status(id)).getString("state").equals("failed"),"invalid document accepted");require(Arrays.equals(Files.readAllBytes(activity.resolver.rows.get(bad.toString()).file.toPath()),malformed),"input document mutated");
  }cases.add("malformed JSON, invalid UTF-8 and unknown file versions fail without altering the chosen input document");
  activity.failChoose=true;id=result(bridge.beginOpen()).getString("session");require(result(bridge.status(id)).getString("state").equals("failed"),"chooser failure hidden");activity.failChoose=false;cases.add("a document-provider launch failure is visible and does not block the next file operation");
  id=result(bridge.beginSave(name,bytes.length)).getString("session");bridge.setEnabled(false);require(temps(activity)==0&&!result(bridge.beginOpen()).getBoolean("ok"),"trust revocation retained session");bridge.setEnabled(true);id=result(bridge.beginSave(name,bytes.length)).getString("session");bridge.close();require(temps(activity)==0&&!result(bridge.beginOpen()).getBoolean("ok"),"close did not release");cases.add("only the enabled trusted page can use backup files; navigation revocation and host close release sessions and reject stale calls");
  freshDownloads(scratch,bytes);
  cases.add("same-name Downloads stay private until published; cancellation and failed publication remove only the new row, retry retains original bytes");
  folderBeforeCreate(scratch,bytes);
  cases.add("system UID folder picker creates nothing on denial or cancellation, retries create a new child, and a regular picker cannot truncate a pre-existing backup");
  downloadsGrant(scratch,bytes);
  cases.add("Downloads without a grant reopens the system picker once for save and open, preserving bytes, suggested filename, cancellation and request isolation; authorized Downloads open directly.");
  pickerIsolation(scratch,false);
  cases.add("a late system picker callback after cancellation does not advance a newer session or write its bytes to the old destination");
  pickerIsolation(scratch,true);
  cases.add("bridge replacement carries old picker reservations and preserves both destination isolation and normal new saves");
  lateOpenResult(scratch, bytes, Activity.RESULT_OK);
  lateOpenResult(scratch, bytes, Activity.RESULT_CANCELED);
  cases.add("stale successful and cancelled open callbacks cannot cancel or supply data to a new import and leave the old source document intact");
  chooserCounterContinuesAcrossActivity(scratch);
  cases.add("replacement Activities share the process request sequence after the previous chooser reservation is released");
  JSONObject report=new JSONObject().put("pass",true).put("cases",new JSONArray(cases)).put("scope","Production TacticalBackupBridge in JVM with deterministic Activity/SAF/content-provider doubles; actual byte/file I/O and error cleanup. No Android picker/provider/device validation.");Files.write(new File(root,"work/mobile-v17-backup-native-regression.json").toPath(),report.toString(2).getBytes(StandardCharsets.UTF_8));System.out.println(report.toString(2));
 }
}
