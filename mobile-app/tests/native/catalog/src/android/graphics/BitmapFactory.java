package android.graphics;
public class BitmapFactory {
 public static class Options { public boolean inJustDecodeBounds; public int outWidth=-1,outHeight=-1; }
 public static Bitmap decodeByteArray(byte[] b,int off,int len,Options options){try{java.awt.image.BufferedImage i=javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(b,off,len));if(i==null)return null;if(options!=null){options.outWidth=i.getWidth();options.outHeight=i.getHeight();if(options.inJustDecodeBounds)return null;}return new Bitmap();}catch(Exception e){return null;}}
 public static Bitmap decodeByteArray(byte[] b,int off,int len){return decodeByteArray(b,off,len,null);}
}
