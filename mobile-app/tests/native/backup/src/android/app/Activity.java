package android.app;
import android.content.Context;import android.content.Intent;import java.io.File;
public class Activity extends Context {
 public static final int RESULT_OK=-1, RESULT_CANCELED=0;public Intent lastIntent;public int lastRequest;public boolean failChoose;
 public int uriPermission=0,lastPermissionMode;
 public int checkUriPermission(android.net.Uri uri,int pid,int uid,int mode){lastPermissionMode=mode;return uriPermission;}
 public android.content.pm.PackageManager manager = new android.content.pm.PackageManager();
 public android.content.pm.PackageManager getPackageManager(){return manager;}
 public Activity(File root){super(root);}public void runOnUiThread(Runnable action){action.run();}
 public void startActivityForResult(Intent intent,int code){if(failChoose)throw new IllegalStateException();lastIntent=intent;lastRequest=code;}
}