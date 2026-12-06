package android.media;
import android.content.Context;
import android.net.Uri;
public class MediaScannerConnection {
 public interface OnScanCompletedListener { void onScanCompleted(String path,Uri uri); }
 public static int scans;public static boolean fail,defer;public static volatile OnScanCompletedListener pending;public static String pendingPath;
 public static void scanFile(Context context,String[] paths,String[] types,OnScanCompletedListener listener){scans++;if(defer){pendingPath=paths[0];pending=listener;}else listener.onScanCompleted(paths[0],fail?null:Uri.parse("content://media/legacy/"+scans));}
}
