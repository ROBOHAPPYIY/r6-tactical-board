package local.r6calls.maps;
import java.io.*;import java.lang.reflect.*;import java.net.*;import java.nio.charset.StandardCharsets;import java.nio.file.Files;import java.util.*;import java.util.zip.GZIPOutputStream;import org.json.*;

/** Exercises the shipped service wrappers and shared transport with faultable HTTP. */
public final class UpdateHttpRegression {
 static final List<String> cases=new ArrayList<>();static final List<Connection> opened=new ArrayList<>();static final List<Reply> replies=new ArrayList<>();
 static final class Reply {int status=200;byte[] body="payload".getBytes(StandardCharsets.UTF_8);long length=-2;String location,encoding,etag,modified,ranges,range;boolean failCode,failBody,failClose,timeoutAtEnd,timeoutHeaders,timeoutOpening;}
 static final class Connection extends HttpURLConnection {
  final Reply reply;boolean disconnected,bodyOpened;
  Connection(URL url,Reply reply){super(url);this.reply=reply;}
  public void connect(){}public void disconnect(){disconnected=true;}public boolean usingProxy(){return false;}
  public int getResponseCode()throws IOException{if(reply.timeoutHeaders)throw new SocketTimeoutException("header timeout");if(reply.failCode)throw new IOException("response failure");return reply.status;}
  public String getHeaderField(String field){return field.equalsIgnoreCase("Location")?reply.location:field.equalsIgnoreCase("Content-Encoding")?reply.encoding:field.equalsIgnoreCase("ETag")?reply.etag:field.equalsIgnoreCase("Last-Modified")?reply.modified:field.equalsIgnoreCase("Accept-Ranges")?reply.ranges:field.equalsIgnoreCase("Content-Range")?reply.range:null;}
  public long getContentLengthLong(){return reply.length==-2?reply.body.length:reply.length;}
  public InputStream getInputStream()throws IOException{
   bodyOpened=true;if(reply.timeoutOpening)throw new SocketTimeoutException("body open timeout");if(reply.failBody)throw new IOException("body failure");
   return new FilterInputStream(new ByteArrayInputStream(reply.body)){
    private int check(int count)throws IOException{if(count==-1&&reply.timeoutAtEnd)throw new SocketTimeoutException("Read timed out");return count;}
    public int read()throws IOException{return check(in.read());}
    public int read(byte[] bytes,int offset,int length)throws IOException{return check(in.read(bytes,offset,length));}
    public void close()throws IOException{if(reply.failClose)throw new IOException("close failure");super.close();}
   };
  }
 }
 static void require(boolean condition,String message){if(!condition)throw new AssertionError(message);}
 static Reply reset(){opened.clear();replies.clear();Reply r=new Reply();replies.add(r);return r;}
 static InputStream remote(boolean map)throws Exception{
  Class<?> service = map ? MapUpdateService.class : CatalogUpdateService.class;
  Field policy = service.getDeclaredField("HTTP");
  policy.setAccessible(true);
  URL url = new URL("https://www.r6calls.com/data/" + (map ? "dataMap.json" : "dataStrat.json"));
  return UpdateHttp.open(url, (UpdateHttp.Policy)policy.get(null));
 }
 static Reply interruptedMap() {
  Reply initial=reset(); initial.body="abcd".getBytes(StandardCharsets.UTF_8); initial.length=10;
  initial.ranges="bytes"; initial.modified="Mon, 30 Nov 2026 23:53:50 GMT";
  return initial;
 }
 static void mapResume(File target)throws Exception {
  URL source=new URL("https://www.r6calls.com/img/maps/bank.svg?revision=11");
  Reply first=interruptedMap(), remaining=new Reply(); remaining.status=206;
  remaining.range="bytes 4-9/10"; remaining.modified=first.modified; remaining.body="efghij".getBytes(StandardCharsets.UTF_8);
  replies.add(remaining);
  UpdateTask.Manager jobs=new UpdateTask.Manager();
  require(jobs.run("continued","downloading",()->MapUpdateService.downloadMap(source,target))==10,"resume output size");
  JSONObject continued=jobs.status("continued").getJSONObject("task");
  require(continued.getInt("resumeCount")==1 && continued.getLong("resumeFromBytes")==4 && continued.getLong("transferredBytes")==10,"confirmed resume status");
  require("abcdefghij".equals(new String(Files.readAllBytes(target.toPath()),StandardCharsets.UTF_8)),"resume corrupted file");
  require(opened.size()==2 && "gzip".equals(opened.get(0).getRequestProperty("Accept-Encoding")),"normal map transfer lost compression negotiation");
  Connection resumed=opened.get(1);
  require("bytes=4-".equals(resumed.getRequestProperty("Range")) && first.modified.equals(resumed.getRequestProperty("If-Range")) && "identity".equals(resumed.getRequestProperty("Accept-Encoding")),"missing resume headers");
  allDisconnected();cases.add("An interrupted identity SVG download retries only remaining bytes with the same source validator.");
  first=interruptedMap();
  Reply replaced=new Reply();replaced.body="0123456789".getBytes(StandardCharsets.UTF_8);replies.add(replaced);
  require(jobs.run("replacement","downloading",()->MapUpdateService.downloadMap(source,target))==10,"full replacement size");
  JSONObject replacement=jobs.status("replacement").getJSONObject("task");
  require(replacement.getInt("resumeCount")==0 && replacement.getLong("resumeFromBytes")==0 && replacement.getLong("bytes")==10 && replacement.getLong("transferredBytes")==14,"replacement must reset file progress while preserving received bytes");
  require("0123456789".equals(new String(Files.readAllBytes(target.toPath()),StandardCharsets.UTF_8)),"full replacement was appended");
  allDisconnected();cases.add("A full 200 from the resume request replaces the partial file instead of mixing versions.");
  first=interruptedMap();remaining=new Reply();remaining.status=206;
  remaining.range="bytes 5-9/10";remaining.modified=first.modified;remaining.body="fghij".getBytes(StandardCharsets.UTF_8);replies.add(remaining);
  try { jobs.run("bad-range","downloading",()->MapUpdateService.downloadMap(source,target));throw new AssertionError("wrong resume range accepted"); }
  catch(IOException expected){require(expected.getMessage().contains("续传校验失败"),"wrong resume error");}
  require("abcd".equals(new String(Files.readAllBytes(target.toPath()),StandardCharsets.UTF_8))&&!opened.get(1).bodyOpened,"invalid partial response was written");
  require(jobs.status("bad-range").getJSONObject("task").getInt("resumeCount")==0,"invalid range reported as resumed");
  allDisconnected();cases.add("An incorrectly ranged response cannot modify the verified prefix.");
  first=interruptedMap();remaining=new Reply();remaining.status=206;
  remaining.range="bytes 4-9/10";remaining.modified="Tue, 01 Dec 2026 00:00:00 GMT";
  remaining.body="efghij".getBytes(StandardCharsets.UTF_8);replies.add(remaining);
  try { MapUpdateService.downloadMap(source,target);throw new AssertionError("changed resume validator accepted"); }
  catch(IOException expected){require(expected.getMessage().contains("续传校验失败"),"wrong source validator error");}
  require("abcd".equals(new String(Files.readAllBytes(target.toPath()),StandardCharsets.UTF_8))&&!opened.get(1).bodyOpened,"different source representation was appended");
  allDisconnected();cases.add("A 206 carrying another source validator is rejected even if its range is correct.");
  first=interruptedMap();first.ranges=null;
  try { MapUpdateService.downloadMap(source,target);throw new AssertionError("short download accepted"); }
  catch(IOException expected){require(opened.size()==1,"server without advertised ranges was retried");}
  allDisconnected();cases.add("A source without advertised byte ranges fails normally without a resume request.");
  first=interruptedMap();first.ranges=null;first.timeoutAtEnd=true;
  try { MapUpdateService.downloadMap(source,target);throw new AssertionError("body timeout accepted"); }
  catch(SocketTimeoutException expected){require(opened.size()==1,"unsupported timeout was retried");}
  allDisconnected();
  first=interruptedMap();remaining=new Reply();remaining.status=206;
  remaining.range="bytes 4-9/10";remaining.modified=first.modified;
  remaining.body="efg".getBytes(StandardCharsets.UTF_8);remaining.length=6;remaining.timeoutAtEnd=true;replies.add(remaining);
  Reply tail=new Reply();tail.status=206;tail.range="bytes 7-9/10";tail.modified=first.modified;tail.body="hij".getBytes(StandardCharsets.UTF_8);
  replies.add(tail);
  List<Long> delays=new ArrayList<>();
  require(jobs.run("double-drop","downloading",()->MapUpdateService.downloadMap(source,target,new UpdateCore.TransferTimeout(180000),delays::add))==10,"both drops recovered");
  require("abcdefghij".equals(new String(Files.readAllBytes(target.toPath()),StandardCharsets.UTF_8)),"two resumptions altered the map");
  require(delays.equals(Arrays.asList(500L,500L)) && "bytes=7-".equals(opened.get(2).getRequestProperty("Range")),"second resume offset or backoff");
  JSONObject doubleDrop=jobs.status("double-drop").getJSONObject("task");
  require(doubleDrop.getInt("resumeCount")==2 && doubleDrop.getLong("resumeFromBytes")==7,"second resume status");
  allDisconnected();cases.add("Two successive drops resume at both verified offsets and publish byte-identical content.");

  first=interruptedMap();
  Reply headerTimeout=new Reply();headerTimeout.timeoutHeaders=true;replies.add(headerTimeout);
  tail=new Reply();tail.status=206;tail.range="bytes 4-9/10";tail.modified=first.modified;tail.body="efghij".getBytes(StandardCharsets.UTF_8);replies.add(tail);
  delays.clear();
  require(MapUpdateService.downloadMap(source,target,new UpdateCore.TransferTimeout(180000),delays::add)==10,"header timeout interrupted a recoverable download");
  require(delays.equals(Arrays.asList(500L,1000L)) && "bytes=4-".equals(opened.get(2).getRequestProperty("Range")),"header timeout advanced range or skipped backoff");
  allDisconnected();cases.add("A timeout before a range response arrives retries the same conditional offset.");

  first=interruptedMap();
  Reply newVersion=new Reply();newVersion.ranges="bytes";newVersion.etag="\"new-version\"";newVersion.length=10;newVersion.timeoutOpening=true;replies.add(newVersion);
  Reply entire=new Reply();entire.etag=newVersion.etag;entire.body="0123456789".getBytes(StandardCharsets.UTF_8);replies.add(entire);
  require(MapUpdateService.downloadMap(source,target,new UpdateCore.TransferTimeout(180000),delays::add)==10,"replacement failed");
  require(first.modified.equals(opened.get(2).getRequestProperty("If-Range")),"old prefix paired with a newer validator");
  require("0123456789".equals(new String(Files.readAllBytes(target.toPath()),StandardCharsets.UTF_8)),"replacement mixed two representations");
  allDisconnected();cases.add("If opening a changed 200 body times out, the old prefix keeps its original validator. A later full response replaces all old bytes.");

  first=interruptedMap();
  for(int attempt=0;attempt<MapUpdateService.MAX_STALLED_RESUMES;attempt++){
   Reply stalled=new Reply();stalled.status=206;stalled.range="bytes 4-9/10";stalled.modified=first.modified;
   stalled.body=new byte[0];stalled.length=6;stalled.timeoutAtEnd=true;replies.add(stalled);
  }
  delays.clear();
  try { MapUpdateService.downloadMap(source,target,new UpdateCore.TransferTimeout(180000),delays::add);throw new AssertionError("stalled resume body timeout accepted"); }
  catch(SocketTimeoutException expected){require(opened.size()==1+MapUpdateService.MAX_STALLED_RESUMES && delays.equals(Arrays.asList(500L,1000L,2000L)),"stalled retry count or delays");}
  allDisconnected();cases.add("Repeated body timeouts with no progress stop after bounded backoff and retain SocketTimeoutException for the existing Chinese HTTP 504 response.");
 }
 static byte[] read(InputStream in)throws IOException{ByteArrayOutputStream out=new ByteArrayOutputStream();int first=in.read();if(first>=0)out.write(first);byte[] buffer=new byte[13];int n;while((n=in.read(buffer))!=-1)out.write(buffer,0,n);return out.toByteArray();}
 static void failure(boolean map,String message)throws Exception{try(InputStream in=remote(map)){read(in);throw new AssertionError("request succeeded: "+message);}catch(IOException expected){require(expected.getMessage().equals(message),"error changed: "+expected.getMessage()+" wanted "+message);}}
 static void allDisconnected(){for(Connection c:opened)require(c.disconnected,"connection leaked: "+c.getURL());}
 static void metadata(File dir)throws Exception{
  URL url=new URL("https://www.r6calls.com/language/zh.json");
  UpdateHttp.Policy policy=new UpdateHttp.Policy(CatalogCore::allowedUrl,"资源","application/json","test",false,-1,"长度错误","重定向次数过多");
  UpdateCore.TransferTimeout deadline=new UpdateCore.TransferTimeout(30000);
  Reply response=reset();response.etag="\"one\"";response.modified="Mon, 30 Nov 2026 23:54:51 GMT";
  response.body="{\"value\":1}".getBytes(StandardCharsets.UTF_8);
  require(UpdateMetadata.fetch(dir,url,policy,deadline).getInt("value")==1,"first GET");
  String modified=response.modified;
  response=reset();response.status=304;
  UpdateMetadata.Document cached=UpdateMetadata.fetchDocument(dir,url,policy,deadline);
  require(cached.json.getInt("value")==1 && modified.equals(cached.lastModified),"304 lost cached JSON or its matching Last-Modified");
  Connection c=opened.get(0);
  require("\"one\"".equals(c.getRequestProperty("If-None-Match"))&&modified.equals(c.getRequestProperty("If-Modified-Since"))&&!c.bodyOpened,"304 read bytes or lost validators");
  allDisconnected();cases.add("repeated JSON checks send saved ETag and Last-Modified and parse the cached body on a zero-body 304");
  response=reset();response.etag="\"two\"";response.body="{\"value\":2}".getBytes(StandardCharsets.UTF_8);
  require(UpdateMetadata.fetch(dir,url,policy,deadline).getInt("value")==2,"200 ignored changed metadata");
  response=reset();response.status=503;
  try{UpdateMetadata.fetch(dir,url,policy,deadline);throw new AssertionError("offline returned stale success");}catch(IOException expected){require(expected.getMessage().contains("503"),"wrong error");}
  response=reset();response.status=304;require(UpdateMetadata.fetch(dir,url,policy,deadline).getInt("value")==2,"cached update lost after 503");
  require("\"two\"".equals(opened.get(0).getRequestProperty("If-None-Match")),"stale ETag");
  cases.add("changed metadata replaces the validator/body pair; a network error is reported and the last verified pair survives");
  File file=new File(dir,"r6-update-metadata/zh.json");byte[] damaged=Files.readAllBytes(file.toPath());damaged[damaged.length-1]^=1;Files.write(file.toPath(),damaged);
  response=reset();response.body="{\"value\":3}".getBytes(StandardCharsets.UTF_8);require(UpdateMetadata.fetch(dir,url,policy,deadline).getInt("value")==3,"corrupt cache recovery");
  require(opened.get(0).getRequestProperty("If-None-Match")==null,"used damaged cache");
  response=reset();response.status=304;try{UpdateMetadata.fetch(dir,url,policy,deadline);throw new AssertionError("unsolicited 304");}catch(IOException expected){require(expected.getMessage().contains("304"),"unsolicited 304 error");}
  allDisconnected();cases.add("a damaged representation triggers an unconditional GET and an unsolicited 304 is rejected");
  URL png=new URL("https://www.r6calls.com/img/strats/abilities/Test.png");response=reset();response.encoding="gzip";
  try(InputStream in=UpdateHttp.open(png,policy)){throw new AssertionError("compressed PNG accepted");}catch(IOException expected){require(expected.getMessage().contains("编码"),"PNG encoding error");}
  require("identity".equals(opened.get(0).getRequestProperty("Accept-Encoding"))&&!opened.get(0).bodyOpened,"PNG negotiation");allDisconnected();
  cases.add("already-compressed PNG assets continue to request identity and reject unsupported transport encodings");
 }
 public static void main(String[] args)throws Exception {
  URL.setURLStreamHandlerFactory(protocol->protocol.equals("https")?new URLStreamHandler(){protected URLConnection openConnection(URL url)throws IOException{if(opened.size()>=replies.size())throw new IOException("unexpected extra request "+url);Connection c=new Connection(url,replies.get(opened.size()));opened.add(c);return c;}}:null);
  for(boolean map:new boolean[]{true,false}){reset();try(InputStream in=remote(map)){require(new String(read(in),StandardCharsets.UTF_8).equals("payload"),"identity body changed");Connection c=opened.get(0);require(c.getConnectTimeout()==12000&&c.getReadTimeout()==20000&&!c.getUseCaches()&&!c.getInstanceFollowRedirects(),"transport settings changed");require(c.getRequestProperty("Accept-Encoding").equals("gzip"),"encoding header changed");require(c.getRequestProperty("Accept").equals(map?"application/json,image/svg+xml;q=0.9,*/*;q=0.1":"application/json,image/png"),"Accept changed");require(c.getRequestProperty("User-Agent").equals(map?"R6-Offline-Maps-Android/1.2.0":"R6-Offline-Maps-Android/Catalog1"),"UA changed");}allDisconnected();}cases.add("both real service wrappers preserve 12s/20s timeouts, cache and redirect flags, gzip negotiation for text, distinct Accept/UA and single/buffered reads");
  Reply r=reset();byte[] plaintext=new byte[4096];Arrays.fill(plaintext,(byte)'x');ByteArrayOutputStream gzip=new ByteArrayOutputStream();try(GZIPOutputStream out=new GZIPOutputStream(gzip)){out.write(plaintext);}r.body=gzip.toByteArray();r.encoding="gzip";try(InputStream in=remote(true)){require(Arrays.equals(read(in),plaintext),"gzip map decode failed");}allDisconnected();cases.add("map gzip decoding validates compressed wire length rather than decompressed content length");
  r=reset();r.encoding="gzip";r.body=gzip.toByteArray();try(InputStream in=remote(false)){require(Arrays.equals(read(in),plaintext),"catalog gzip JSON decode failed");}allDisconnected();cases.add("catalog metadata supports gzip and validates wire length before decoding");
  r=reset();r.encoding="br";try(InputStream in=remote(true)){require(new String(read(in),StandardCharsets.UTF_8).equals("payload"),"legacy map non-gzip passthrough changed");}allDisconnected();cases.add("map legacy non-gzip content handling remains unchanged");
  for(boolean map:new boolean[]{true,false}){reset();for(int n=0;n<3;n++){Reply redirect=n==0?replies.get(0):new Reply();redirect.status=302;redirect.location=map?"/data/dataMap.json":"/language/zh.json";if(n>0)replies.add(redirect);}replies.add(new Reply());try(InputStream in=remote(map)){read(in);}require(opened.size()==4,"fourth attempt should succeed");allDisconnected();}cases.add("relative same-source redirects may succeed on the fourth and final request attempt");
  for(boolean map:new boolean[]{true,false}){r=reset();r.status=302;r.location="https://example.com/icon.png";failure(map,map?"地图来源地址不受支持":"资源来源地址不受支持");require(opened.size()==1,"foreign redirect was opened");allDisconnected();}cases.add("each redirect rechecks its service source policy before opening a foreign target");
  r=reset();r.status=302;r.location="/img/maps/bank.svg";failure(false,"资源来源地址不受支持");require(opened.size()==1,"catalog accepted a map-only same-host path");allDisconnected();cases.add("catalog keeps its stricter path policy across same-host redirects");
  for(boolean map:new boolean[]{true,false}){reset();for(int n=0;n<4;n++){Reply redirect=n==0?replies.get(0):new Reply();redirect.status=302;redirect.location=map?"/data/dataMap.json":"/language/zh.json";if(n>0)replies.add(redirect);}failure(map,map?"地图源重定向次数过多":"资源重定向次数过多");require(opened.size()==4,"request attempts exceeded four");allDisconnected();}cases.add("both service policies stop after four attempts and retain their original redirect-limit messages");
  r=reset();r.length=UpdateCore.MAX_SVG_BYTES+1;failure(true,"地图源文件过大");require(!opened.get(0).bodyOpened,"oversized map body opened");allDisconnected();cases.add("map 128 MiB HTTP content-length gate rejects oversized transfers before body access");
  for(boolean map:new boolean[]{true,false}){r=reset();r.length=99;failure(map,map?"下载文件不完整，原地图已保留":"资源下载长度不完整");allDisconnected();}cases.add("EOF verifies known content lengths and preserves each service truncation error");
  for(boolean map:new boolean[]{true,false}){r=reset();r.length=-1;try(InputStream in=remote(map)){require(read(in).length==7,"unknown-length body lost");}allDisconnected();}cases.add("missing HTTP content length continues to permit bounded caller-side streaming");
  for(boolean map:new boolean[]{true,false}){r=reset();r.status=404;failure(map,map?"地图源返回 HTTP 404":"资源源返回 HTTP 404");allDisconnected();r=reset();r.failCode=true;failure(map,"response failure");allDisconnected();}cases.add("HTTP rejection and response-code IO failure always disconnect and retain the original errors");
  for(boolean map:new boolean[]{true,false}){r=reset();r.status=302;failure(map,map?"地图源重定向缺少地址":"资源源重定向缺少地址");allDisconnected();}cases.add("missing redirect Location disconnects before returning the unchanged service message");
  for(boolean map:new boolean[]{true,false}){r=reset();r.failBody=true;failure(map,"body failure");allDisconnected();}cases.add("opening a failed body disconnects before propagating the IO failure");
  r=reset();r.encoding="gzip";try(InputStream in=remote(true)){throw new AssertionError("invalid gzip header accepted");}catch(IOException expected){}allDisconnected();cases.add("invalid gzip construction cannot leak a map connection");
  for(boolean map:new boolean[]{true,false}){r=reset();r.failClose=true;try(InputStream in=remote(map)){read(in);}catch(IOException expected){require(expected.getMessage().equals("close failure"),"close error changed");}allDisconnected();}cases.add("body-close failure still disconnects in finally for both policies");
  metadata(new File(args[1],"http-metadata"));
  mapResume(new File(args[1],"resume-data.tmp"));
  JSONObject report=new JSONObject().put("pass",true).put("cases",new JSONArray(cases)).put("scope","Shipped MapUpdateService/CatalogUpdateService private policy wrappers and shared UpdateHttp via reflection, fake HTTP transport, real gzip codec; no network or Android device");Files.write(new File(args[0],"work/mobile-v15-native-update-http-regression.json").toPath(),report.toString(2).getBytes(StandardCharsets.UTF_8));System.out.println(report.toString(2));
 }
}
