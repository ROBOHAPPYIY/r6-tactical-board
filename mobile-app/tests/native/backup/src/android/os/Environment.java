package android.os;
import java.io.File;
public class Environment {
 public static final String DIRECTORY_PICTURES="Pictures",MEDIA_MOUNTED="mounted";
 public static File root;
 public static String getExternalStorageState(){return MEDIA_MOUNTED;}
 public static File getExternalStoragePublicDirectory(String name){return new File(root,name);}
}
