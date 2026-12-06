package android.util;
import java.io.*;
/** Test double: real Android AtomicFile is compiled separately, not run here. */
public class AtomicFile {
  public static boolean failNextFinish;
  public static boolean failNextPartialStart;
  private final File base, pending;
  public AtomicFile(File base) { this.base=base; pending=new File(base+".new"); }
  public FileInputStream openRead() throws IOException { return new FileInputStream(base); }
  public void delete() { base.delete(); pending.delete(); }
  public FileOutputStream startWrite() throws IOException {
    if (failNextPartialStart && "r6-map-partial".equals(base.getName())) {
      failNextPartialStart=false;
      throw new IOException("No space for a second partial map");
    }
    base.getParentFile().mkdirs(); return new FileOutputStream(pending);
  }
  public void finishWrite(FileOutputStream stream) throws IOException {
    stream.getFD().sync(); stream.close();
    if(failNextFinish) { failNextFinish=false; pending.delete(); return; }
    java.nio.file.Files.move(pending.toPath(),base.toPath(),java.nio.file.StandardCopyOption.REPLACE_EXISTING);
  }
  public void failWrite(FileOutputStream stream) { try {stream.close();}catch(IOException ignored){} pending.delete(); }
}
