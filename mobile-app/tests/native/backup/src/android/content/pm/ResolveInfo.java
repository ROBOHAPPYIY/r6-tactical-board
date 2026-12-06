package android.content.pm;
public class ResolveInfo {
 public ActivityInfo activityInfo=new ActivityInfo();
 public static class ActivityInfo { public ApplicationInfo applicationInfo=new ApplicationInfo(); }
 public static class ApplicationInfo { public int uid; }
}
