package android.content.pm;
public class PackageManager { public static final int PERMISSION_GRANTED=0,MATCH_DEFAULT_ONLY=65536;
 public int pickerUid=10031;
 public ResolveInfo resolveActivity(android.content.Intent i,int flags){ResolveInfo r=new ResolveInfo();r.activityInfo.applicationInfo.uid=pickerUid;return r;}
 public ResolveInfo.ApplicationInfo getApplicationInfo(String pkg,int flags)throws NameNotFoundException{
  ResolveInfo.ApplicationInfo info=new ResolveInfo.ApplicationInfo();info.uid=1000;return info;
 }
 public static class NameNotFoundException extends Exception{} }
