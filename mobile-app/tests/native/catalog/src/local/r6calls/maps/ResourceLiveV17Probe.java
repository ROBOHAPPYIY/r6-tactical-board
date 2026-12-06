package local.r6calls.maps;
import android.content.Context;import android.net.Uri;import android.webkit.WebResourceResponse;import java.io.*;import java.nio.charset.StandardCharsets;import java.nio.file.Files;import org.json.*;
public final class ResourceLiveV17Probe {
 static JSONObject read(WebResourceResponse response)throws Exception{try(InputStream input=response.data;ByteArrayOutputStream output=new ByteArrayOutputStream()){byte[] buffer=new byte[8192];int count;while((count=input.read(buffer))!=-1)output.write(buffer,0,count);JSONObject value=new JSONObject(new String(output.toByteArray(),StandardCharsets.UTF_8));if(!value.optBoolean("ok"))throw new IOException(value.toString());return value;}}
 public static void main(String[]args)throws Exception{
  File root=new File(args[0]),scratch=new File(args[1]);Context context=new Context(scratch,new File(root,"mobile-app/web"));MapUpdateService maps=new MapUpdateService(context);CatalogUpdateService icons=new CatalogUpdateService(context);
  JSONObject mapCheck=read(maps.handle(Uri.parse("https://appassets.androidplatform.net/api/maps/check?task=live-maps"),false));System.out.println("Real map catalog checked: "+mapCheck.getJSONArray("maps").length());
  JSONObject quick=read(icons.handle(Uri.parse("https://appassets.androidplatform.net/api/catalog/check?task=live-quick"),false));System.out.println("Real icon metadata checked");
  JSONObject deep=read(icons.handle(Uri.parse("https://appassets.androidplatform.net/api/catalog/check?deep=1&task=live-deep"),false));System.out.println("Real deep image check complete: "+deep.getJSONObject("summary").optInt("imagesUpdated"));
  JSONObject installed=read(icons.handle(Uri.parse("https://appassets.androidplatform.net/api/catalog/install?revision="+deep.getString("revision")+"&task=live-install"),false));
  JSONObject restarted=read(new CatalogUpdateService(context).handle(Uri.parse("https://appassets.androidplatform.net/api/catalog/status"),false));
  JSONObject quickAfter=read(icons.handle(Uri.parse("https://appassets.androidplatform.net/api/catalog/check?task=live-after"),false));
  if(!restarted.getString("revision").equals(deep.getString("revision"))||quickAfter.getBoolean("update"))throw new IOException("Checkpoint restart/quick-check mismatch");
  JSONObject report=new JSONObject().put("pass",true).put("checkedAt",deep.getLong("checkedAt")).put("mapCount",mapCheck.getJSONArray("maps").length()).put("summary",deep.getJSONObject("summary")).put("operators",installed.getJSONObject("catalog").getJSONArray("operators").length()).put("items",installed.getJSONObject("catalog").getJSONArray("items").length()).put("revision",deep.getString("revision")).put("restart",true).put("fastAfterDeepUpdate",quickAfter.getBoolean("update")).put("scope","Current real Java HTTPS fixed official sources, metadata and PNG content download, production candidate install and restart. Android Context/Bitmap/storage are JVM doubles; no phone or WebView.");
  Files.write(new File(root,"work/mobile-v17-live-resources.json").toPath(),report.toString(2).getBytes(StandardCharsets.UTF_8));System.out.println(report.toString(2));
 }
}
