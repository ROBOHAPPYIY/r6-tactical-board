package android.graphics;
/** Decoder unavailable in JVM tests; exercises safe-original fallback only. */
public class BitmapFactory {
  public static class Options { public boolean inJustDecodeBounds; public int outWidth=-1,outHeight=-1; }
  public static Bitmap decodeByteArray(byte[] bytes,int offset,int size,Options options) { return null; }
  public static Bitmap decodeByteArray(byte[] bytes,int offset,int size) { return null; }
}
