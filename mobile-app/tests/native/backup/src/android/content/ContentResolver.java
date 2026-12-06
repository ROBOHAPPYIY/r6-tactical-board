package android.content;
import android.net.Uri;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
public class ContentResolver {
 public static final class Item { public File file; public boolean published; public ContentValues metadata; }
 public final Map<String,Item> rows=new ConcurrentHashMap<>();
 public boolean failInsert,failWrite,failUpdate,failDelete;
 public CountDownLatch writeStarted,releaseWrite,writeInterrupted;
 public String blockedWriteUri;
 public boolean ignoreWriteInterrupt;
 public File root; int next; public String lastCollection;
 public ContentResolver(File root){this.root=root;root.mkdirs();}
 public Uri insert(Uri collection,ContentValues values){lastCollection=collection.toString();if(failInsert)return null;String uri="content://media/images/"+(++next);Item item=new Item();item.file=new File(root,"row-"+next+".png");item.metadata=new ContentValues();item.metadata.putAll(values);rows.put(uri,item);return Uri.parse(uri);}
 public OutputStream openOutputStream(Uri uri,String mode)throws IOException{
  Item item=rows.get(uri.toString());if(item==null)throw new IOException("missing row");final FileOutputStream out=new FileOutputStream(item.file);
  return new FilterOutputStream(out){public void write(byte[] bytes,int offset,int count)throws IOException{
   if (writeStarted != null && (blockedWriteUri == null || blockedWriteUri.equals(uri.toString()))) {
    writeStarted.countDown();
    for (;;) {
     try {
      if (!releaseWrite.await(5, TimeUnit.SECONDS)) throw new IOException("wait timeout");
      break;
     } catch (InterruptedException error) {
      if (writeInterrupted != null) writeInterrupted.countDown();
      if (!ignoreWriteInterrupt) throw new IOException(error);
     }
    }
   }
   if(failWrite)throw new IOException("disk full");out.write(bytes,offset,count);
  }};
 }
 public String pickedDisplayName, publishedDisplayName;
 public android.database.Cursor query(Uri uri,String[] columns,String selection,String[] args,String order){
  return new android.database.Cursor(){
   public boolean moveToFirst(){return pickedDisplayName!=null || publishedDisplayName!=null;}
   public String getString(int column){Item row=rows.get(uri.toString());return row!=null && row.published && publishedDisplayName!=null ? publishedDisplayName : pickedDisplayName;}
   public void close(){}
  };
 }
 public String blockedReadUri;
 public CountDownLatch readStarted,releaseRead,streamClosed;
 public InputStream openInputStream(Uri uri)throws IOException{
  Item item=rows.get(uri.toString());if(item==null)throw new IOException("missing");
  InputStream file=new FileInputStream(item.file);
  if(!uri.toString().equals(blockedReadUri))return file;
  return new FilterInputStream(file){
   public int read(byte[] bytes,int offset,int count)throws IOException{
    readStarted.countDown();
    for(;;){
     try {if(!releaseRead.await(5,TimeUnit.SECONDS))throw new IOException("provider wait timeout");break;}
     catch(InterruptedException ignored){}
    }
    return super.read(bytes,offset,count);
   }
   public void close()throws IOException{try{super.close();}finally{streamClosed.countDown();}}
  };
 }
 public int update(Uri uri,ContentValues values,String selection,String[] args){if(failUpdate)return 0;Item item=rows.get(uri.toString());if(item==null)return 0;item.metadata.putAll(values);item.published=Integer.valueOf(0).equals(values.get("is_pending"));return 1;}
 public int delete(Uri uri,String selection,String[] args){if(failDelete)throw new SecurityException("delete denied");Item item=rows.remove(uri.toString());if(item==null)return 0;item.file.delete();return 1;}
}
