package android.app;
import android.content.Context;
import java.io.File;
public class Activity extends Context {
 public boolean permission=true;public int requests;
 public Activity(File root){super(root);}
 public int checkSelfPermission(String name){return permission?0:-1;}
 public void requestPermissions(String[] names,int code){requests++;}
 public void runOnUiThread(Runnable action){action.run();}
}
