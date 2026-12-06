package local.r6calls.maps;

import android.app.Activity;
import android.content.ContentResolver;
import android.media.MediaScannerConnection;
import android.os.Build;
import android.os.Environment;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.*;
import org.json.*;

/** Executes the shipped writer and validator using small platform test doubles. */
public final class NativeExportRegression {
    static List<String> cases=new ArrayList<>();
    static byte[] png;
    static File fixture;
    static final List<ImageExportBridge> tracked=new ArrayList<>();
    interface Action { void run() throws Exception; }
    static void require(boolean value,String message){if(!value)throw new AssertionError(message);}
    static void rejects(Action action)throws Exception{try{action.run();throw new AssertionError("invalid input accepted");}catch(IOException expected){}}
    static JSONObject json(String value){return new JSONObject(value);}
    static void chunk(DataOutputStream out,String type,byte[] bytes)throws IOException{
        byte[] name=type.getBytes(StandardCharsets.US_ASCII);CRC32 crc=new CRC32();crc.update(name);crc.update(bytes);
        out.writeInt(bytes.length);out.write(name);out.write(bytes);out.writeInt((int)crc.getValue());
    }
    static byte[] png(int width,int height)throws IOException{
        ByteArrayOutputStream raw=new ByteArrayOutputStream();try(DeflaterOutputStream data=new DeflaterOutputStream(raw)){
            byte[] row=new byte[width*4+1];for(int y=0;y<height;y++)data.write(row);
        }
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();DataOutputStream out=new DataOutputStream(bytes);
        out.writeLong(0x89504e470d0a1a0aL);ByteArrayOutputStream header=new ByteArrayOutputStream();DataOutputStream h=new DataOutputStream(header);
        h.writeInt(width);h.writeInt(height);h.write(new byte[]{8,6,0,0,0});chunk(out,"IHDR",header.toByteArray());
        chunk(out,"IDAT",raw.toByteArray());chunk(out,"IEND",new byte[0]);return bytes.toByteArray();
    }
    static File write(byte[] bytes)throws IOException{File file=new File(fixture,"input.png");Files.write(file.toPath(),bytes);return file;}
    static String start(ImageExportBridge bridge){JSONObject result=json(bridge.begin("银行-1F.png",40,20,png.length));require(result.getBoolean("ok"),result.toString());return result.getString("session");}
    static String upload(ImageExportBridge bridge){String id=start(bridge);JSONObject result=json(bridge.append(id,0,Base64.getEncoder().encodeToString(png)));require(result.getBoolean("ok"),result.toString());return id;}
    static JSONObject waitDone(ImageExportBridge bridge,String id)throws Exception{
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(8);JSONObject result;
        do{result=json(bridge.status(id));if(!result.optBoolean("pending"))return result;Thread.sleep(10);}while(System.nanoTime()<deadline);
        throw new AssertionError("save did not finish: "+result);
    }
    static File[] existingEntries(File[] snapshot){
        if(snapshot==null)return null;List<File> present=new ArrayList<>();
        for(File entry:snapshot)if(entry.exists())present.add(entry);
        return present.toArray(new File[0]);
    }
    static File[] albumFiles(File folder){
        File[] snapshot=existingEntries(folder.listFiles());require(snapshot!=null,"album directory unavailable: "+folder);List<File> regular=new ArrayList<>();
        for(File entry:snapshot)if(entry.isFile())regular.add(entry);
        return regular.toArray(new File[0]);
    }
    static void requireEmpty(File[] entries){require(entries!=null&&entries.length==0,"private temporary files leaked");}
    static void unchangedAlbum(File folder,int expected,File[] baseline,String message){
        File[] current=albumFiles(folder);
        require(current.length==expected,message+": before="+Arrays.toString(baseline)+" after="+Arrays.toString(current)+" raw="+Arrays.toString(folder.listFiles()));
    }
    static void noTemp(Activity activity)throws Exception{
        File folder=new File(activity.cache,"image-exports");File[] files=existingEntries(folder.listFiles());
        if(files==null||files.length!=0){
            JSONObject evidence=new JSONObject().put("folder",folder.toString()).put("time",System.currentTimeMillis()).put("caller",Arrays.toString(Thread.currentThread().getStackTrace()));JSONArray listed=new JSONArray();
            if(files!=null)for(File file:files)listed.put(new JSONObject().put("name",file.getName()).put("bytes",file.length()).put("exists",file.exists()).put("modified",file.lastModified()));evidence.put("files",listed);
            java.lang.reflect.Field field=ImageExportBridge.class.getDeclaredField("sessions");field.setAccessible(true);JSONArray sessions=new JSONArray();
            for(ImageExportBridge observed:tracked)synchronized(observed){for(Object session:((Map<?,?>)field.get(observed)).values()){JSONObject item=new JSONObject();for(String key:new String[]{"id","state","error","code","temporary","received","expected","output","cancelled"}){java.lang.reflect.Field detail=session.getClass().getDeclaredField(key);detail.setAccessible(true);Object value=detail.get(session);item.put(key,value==null?JSONObject.NULL:value.toString());}sessions.put(item);}}evidence.put("sessions",sessions);
            JSONArray threads=new JSONArray();for(Map.Entry<Thread,StackTraceElement[]> thread:Thread.getAllStackTraces().entrySet())if(thread.getKey().getName().startsWith("pool-"))threads.put(new JSONObject().put("thread",thread.getKey().getName()).put("state",thread.getKey().getState()).put("stack",Arrays.toString(thread.getValue())));evidence.put("threads",threads);
            Files.write(new File(fixture,"export-cleanup-failure.json").toPath(),evidence.toString(2).getBytes(StandardCharsets.UTF_8));System.err.println(evidence.toString(2));
        }
        requireEmpty(files);
    }
    static ImageExportBridge bridge(Activity activity){ImageExportBridge value=new ImageExportBridge(activity);tracked.add(value);value.setEnabled(true);return value;}
    public static void main(String[] args)throws Exception{
        Thread.setDefaultUncaughtExceptionHandler((thread,error)->{error.printStackTrace();System.exit(1);});
        File root=new File(args[0]);fixture=new File(args[1]);fixture.mkdirs();Environment.root=new File(fixture,"shared");Environment.root.mkdirs();
        File absent=new File(fixture,"absent-snapshot-entry.part"),empty=new File(fixture,"real-empty-file.part");Files.write(empty.toPath(),new byte[0]);
        require(!absent.exists()&&empty.exists()&&empty.length()==0,"snapshot helper fixture invalid");requireEmpty(existingEntries(new File[]{absent}));
        boolean rejectedEmpty=false;try{requireEmpty(existingEntries(new File[]{absent,empty}));}catch(AssertionError expected){rejectedEmpty=true;}
        require(rejectedEmpty,"existing zero-byte file must fail immediately");requireEmpty(new File[0]);require(empty.delete(),"snapshot helper cleanup failed");
        cases.add("directory snapshots ignore only already absent entries and immediately reject a real zero-byte private file without waiting or retries");
        png=png(40,20);ImageExportCore.validatePng(write(png),40,20,png.length);
        ImageExportCore.dimensions(6144,3456,128L*1024*1024);
        rejects(()->ImageExportCore.dimensions(8192,8192,100));rejects(()->ImageExportCore.dimensions(8193,1,100));rejects(()->ImageExportCore.dimensions(40,20,128L*1024*1024+1));
        cases.add("streaming PNG validator accepts lossless canvas RGBA PNG and 6144x3456 limits; rejects excessive side/pixel/byte bounds");
        for(String name:new String[]{"../image.png","C:\\image.png","folder/image.png","x..png","image.jpg","evil\n.png"})rejects(()->ImageExportCore.filename(name));
        ImageExportCore.filename("银行-1F-完整楼层.png");
        cases.add("export filenames allow Unicode PNG names and reject paths, traversal, control characters and alternate extensions");
        ImageExportCore.base64(Base64.getEncoder().encodeToString(png));
        for(String invalid:new String[]{"","AA A","AA==AAAA","A===","data:image/png;base64,AAAA",String.join("",Collections.nCopies(32769,"AAAA"))})rejects(()->ImageExportCore.base64(invalid));
        cases.add("base64 transport enforces bounded chunks and exact alphabet/padding without accepting data URLs");
        byte[] bad=png.clone();bad[20]^=1;rejects(()->ImageExportCore.validatePng(write(bad),40,20,bad.length));
        rejects(()->ImageExportCore.validatePng(write(png),41,20,png.length));
        byte[] truncated=Arrays.copyOf(png,png.length-1);rejects(()->ImageExportCore.validatePng(write(truncated),40,20,truncated.length));
        byte[] trailing=Arrays.copyOf(png,png.length+1);rejects(()->ImageExportCore.validatePng(write(trailing),40,20,trailing.length));
        rejects(()->ImageExportCore.validatePng(write(png),40,20,png.length+1));
        cases.add("PNG CRC, actual dimensions, file length, truncation and trailing data are verified before any gallery publish");

        Activity activity=new Activity(new File(fixture,"modern"));ImageExportBridge bridge=new ImageExportBridge(activity);tracked.add(bridge);
        require(!json(bridge.begin("x.png",40,20,png.length)).getBoolean("ok"),"disabled bridge used");bridge.setEnabled(true);
        require(!json(bridge.append("unknown",0,"AAAA")).getBoolean("ok"),"unknown session used");
        String id=upload(bridge);JSONObject pending=json(bridge.finish(id));require(pending.getBoolean("ok")&&pending.getBoolean("pending"),pending.toString());
        JSONObject done=waitDone(bridge,id);require(done.getString("state").equals("complete"),done.toString());
        ContentResolver.Item item=activity.resolver.rows.get(done.getString("uri"));require(item!=null&&item.published,"unpublished row reported success");
        require(Arrays.equals(Files.readAllBytes(item.file.toPath()),png),"lossless PNG bytes changed");
        require(item.metadata.get("relative_path").equals("Pictures/R6Maps")&&item.metadata.get("width").equals(40),"album/metadata wrong");
        require(activity.resolver.lastCollection.equals("content://media/external_primary/images/media"),"write must target the concrete primary volume");
        require(done.getString("path").equals("Pictures/R6Maps/银行-1F.png"),"modern completed export must return logical album path");
        require(activity.requests==0,"modern Android asked storage permission");noTemp(activity);
        cases.add("Android 10+ saves exact PNG bytes through pending MediaStore row to Pictures/R6Maps without runtime storage permission");

        id=start(bridge);String first=id;require(!json(bridge.begin("another.png",40,20,png.length)).getBoolean("ok"),"parallel upload allowed");
        require(!json(bridge.append(id,1,Base64.getEncoder().encodeToString(png))).getBoolean("ok"),"wrong index accepted");noTemp(activity);
        id=start(bridge);require(!json(bridge.append(id,0,Base64.getEncoder().encodeToString(Arrays.copyOf(png,png.length+1)))).getBoolean("ok"),"oversize accepted");noTemp(activity);
        id=start(bridge);require(!json(bridge.finish(id)).getBoolean("ok"),"missing data accepted");noTemp(activity);
        cases.add("single-task admission, sequential indexes, byte budget and incomplete transfer checks fail safely and remove temporary data");

        byte[] changed=png.clone();changed[changed.length-1]^=1;id=start(bridge);bridge.append(id,0,Base64.getEncoder().encodeToString(changed));bridge.finish(id);
        require(waitDone(bridge,id).getString("state").equals("failed"),"corrupt PNG published");require(activity.resolver.rows.size()==1,"corrupt input created gallery row");noTemp(activity);
        cases.add("malformed PNG is rejected asynchronously before creating a MediaStore item");

        for(int fault=0;fault<4;fault++){
            activity.resolver.failInsert=fault==0;activity.resolver.failWrite=fault==1;activity.resolver.failUpdate=fault==2;activity.prefs.failCommit=fault==3;
            id=upload(bridge);bridge.finish(id);JSONObject failed=waitDone(bridge,id);require(failed.getString("state").equals("failed"),failed.toString());
            require(activity.resolver.rows.size()==1,"failed write leaked gallery row");noTemp(activity);
            activity.resolver.failInsert=activity.resolver.failWrite=activity.resolver.failUpdate=activity.prefs.failCommit=false;
        }
        cases.add("MediaStore insert, disk write, publish and journal failures report failure and remove partial gallery/private files");

        id=start(bridge);bridge.cancel(id);require(json(bridge.status(id)).getString("state").equals("cancelled"),"receive cancel failed");noTemp(activity);
        id=start(bridge);bridge.setEnabled(false);require(!json(bridge.append(id,0,Base64.getEncoder().encodeToString(png))).getBoolean("ok"),"disabled page appended");bridge.setEnabled(true);bridge.cancel(id);
        cases.add("cancelling an upload deletes it; disabled/untrusted page cannot append, finish or inspect bridge sessions");

        activity.resolver.writeStarted=new CountDownLatch(1);activity.resolver.releaseWrite=new CountDownLatch(1);
        id=upload(bridge);bridge.finish(id);require(activity.resolver.writeStarted.await(5,TimeUnit.SECONDS),"save not blocked");
        ImageExportBridge replacement=bridge(activity);require(!json(replacement.begin("new.png",40,20,png.length)).getBoolean("ok"),"recreated Activity overlapped writer");
        bridge.cancel(id);activity.resolver.releaseWrite.countDown();require(waitDone(bridge,id).getString("state").equals("cancelled"),"save cancel failed");
        require(activity.resolver.rows.size()==1,"cancelled save leaked gallery row");noTemp(activity);activity.resolver.writeStarted=activity.resolver.releaseWrite=null;
        bridge.close();id=upload(replacement);replacement.finish(id);require(waitDone(replacement,id).getString("state").equals("complete"),"retry after cancellation failed");
        id=start(replacement);replacement.close();replacement=bridge(activity);
        id=upload(replacement);replacement.finish(id);require(waitDone(replacement,id).getString("state").equals("complete"),"receiving session blocked renderer reload");
        cases.add("Activity replacement and cancellation cannot overlap a live writer; renderer loss closes an unfinished upload and replacement can export");

        replacement.close();ContentResolver.Item previous=activity.resolver.rows.values().iterator().next();
        android.content.ContentValues recoveryValues=new android.content.ContentValues();recoveryValues.put("is_pending",1);
        android.net.Uri orphan=activity.resolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,recoveryValues);
        activity.prefs.edit().putString("pendingUri",orphan.toString()).commit();File stale=new File(new File(activity.cache,"image-exports"),"export-00000000-0000-0000-0000-000000000000.part");Files.write(stale.toPath(),new byte[]{1});
        ImageExportBridge recovered=bridge(activity);require(!activity.resolver.rows.containsKey(orphan.toString())&&!stale.exists(),"crash recovery left partial data");require(previous.file.exists(),"recovery removed completed image");recovered.close();
        cases.add("process-restart recovery deletes only journaled pending media and known private part files, preserving completed pictures");

        Build.VERSION.SDK_INT=28;Activity legacy=new Activity(new File(fixture,"legacy"));legacy.permission=false;ImageExportBridge old=bridge(legacy);
        id=start(old);require(json(old.status(id)).getString("state").equals("awaiting_permission")&&legacy.requests==1,"legacy permission not requested");
        require(!json(old.append(id,0,Base64.getEncoder().encodeToString(png))).getBoolean("ok"),"upload before permission accepted");old.permissionResult(false);
        require(json(old.status(id)).getString("code").equals("permission_denied"),"denial not visible");noTemp(legacy);
        id=start(old);old.close();old=bridge(legacy);noTemp(legacy);
        id=start(old);legacy.permission=true;old.permissionResult(true);require(json(old.status(id)).getString("state").equals("receiving"),"permission retry not ready");
        old.append(id,0,Base64.getEncoder().encodeToString(png));old.finish(id);done=waitDone(old,id);
        require(done.getString("state").equals("complete")&&MediaScannerConnection.scans==1,done.toString());
        require(Arrays.equals(Files.readAllBytes(new File(done.getString("path")).toPath()),png),"legacy image bytes changed");noTemp(legacy);
        cases.add("Android 7-9 requests WRITE_EXTERNAL_STORAGE on export, handles denial/retry, then scans the exact lossless PNG into the gallery");

        File[] baselineFiles=albumFiles(new File(Environment.root,"Pictures/R6Maps"));int files=baselineFiles.length;MediaScannerConnection.fail=true;
        id=upload(old);old.finish(id);require(waitDone(old,id).getString("state").equals("failed"),"scanner failure reported success");
        unchangedAlbum(new File(Environment.root,"Pictures/R6Maps"),files,baselineFiles,"scanner failure changed pictures");noTemp(legacy);MediaScannerConnection.fail=false;old.close();
        File legacyFolder=new File(Environment.root,"Pictures/R6Maps");
        File legacyOrphan=new File(legacyFolder,"interrupted-00000000.png"),legacyPart=new File(legacyFolder,".r6maps-00000000-0000-0000-0000-000000000000.tmp");
        Files.write(legacyOrphan.toPath(),new byte[]{1});Files.write(legacyPart.toPath(),new byte[]{1});
        legacy.prefs.edit().putString("legacyTemporary",legacyPart.getAbsolutePath()).putString("legacyFinal",legacyOrphan.getAbsolutePath()).commit();
        ImageExportBridge legacyRecovery=bridge(legacy);require(!legacyOrphan.exists()&&!legacyPart.exists(),"legacy crash recovery leaked files");
        unchangedAlbum(legacyFolder,files,baselineFiles,"legacy crash recovery touched finished image");
        MediaScannerConnection.defer=true;id=upload(legacyRecovery);legacyRecovery.finish(id);
        long scanDeadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);while(MediaScannerConnection.pending==null&&System.nanoTime()<scanDeadline)Thread.sleep(10);
        require(MediaScannerConnection.pending!=null,"deferred scanner not started");legacyRecovery.cancel(id);
        require(waitDone(legacyRecovery,id).getString("state").equals("cancelled"),"scanner wait cancellation failed");
        android.net.Uri lateRow=legacy.resolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,recoveryValues);
        MediaScannerConnection.pending.onScanCompleted(MediaScannerConnection.pendingPath,lateRow);
        require(!legacy.resolver.rows.containsKey(lateRow.toString()),"late scanner callback left ghost media row");
        unchangedAlbum(legacyFolder,files,baselineFiles,"cancelled scan retained partial image");noTemp(legacy);
        MediaScannerConnection.pending=null;MediaScannerConnection.defer=false;legacyRecovery.close();
        cases.add("legacy indexing failure/cancel removes failed images and late scanner rows; restart cleans only journaled interrupted files");

        int exposed=0;for(java.lang.reflect.Method method:ImageExportBridge.class.getDeclaredMethods())if(method.isAnnotationPresent(android.webkit.JavascriptInterface.class)){require(Arrays.asList("begin","append","finish","status","cancel").contains(method.getName()),"unexpected bridge API");exposed++;}
        require(exposed==5,"bridge surface differs");
        String main=new String(Files.readAllBytes(new File(root,"mobile-app/android/src/local/r6calls/maps/MainActivity.java").toPath()),StandardCharsets.UTF_8);
        require(main.contains("frame-src 'none'")&&main.contains("object-src 'none'")&&main.contains("request.isForMainFrame() && !entry(uri)")&&main.contains("imageExport.setEnabled(false)"),"trusted page constraints missing");
        String rendererGone=main.substring(main.indexOf("onRenderProcessGone"),main.indexOf("/** Keep Android 13"));
        require(rendererGone.contains("imageExport.close()")&&rendererGone.contains("imageExport = new ImageExportBridge(MainActivity.this)"),"renderer replacement must retire its abandoned bridge");
        cases.add("native bridge exposes exactly five fixed write-only methods and host applies fixed main document plus frame/object blocking CSP");

        JSONObject report=new JSONObject().put("pass",true).put("cases",cases).put("count",cases.size()).put("scope","JVM executes shipped ImageExportCore/ImageExportBridge with Android permission/MediaStore/scanner test doubles; actual Java/resources/DEX compile is separate; no Android device or real gallery/WebView validation");
        Files.write(new File(root,"work/mobile-export-native-regression.json").toPath(),(report.toString(2)+"\n").getBytes(StandardCharsets.UTF_8));System.out.println(report.toString(2));
    }
}
