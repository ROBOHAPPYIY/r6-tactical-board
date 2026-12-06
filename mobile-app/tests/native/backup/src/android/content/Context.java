package android.content;
import java.io.File;
public class Context {
 public static final int MODE_PRIVATE=0;
 public final File cache; public final ContentResolver resolver;public final SharedPreferences prefs=new SharedPreferences();
 public Context(File root){cache=new File(root,"cache");cache.mkdirs();resolver=new ContentResolver(new File(root,"media"));}
 public String getPackageName(){return "local.r6calls.maps";}
 public Context getApplicationContext(){return this;}
 public File getCacheDir(){return cache;}
 public ContentResolver getContentResolver(){return resolver;}
 public SharedPreferences getSharedPreferences(String name,int mode){return prefs;}
}
