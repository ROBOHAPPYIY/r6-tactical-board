package android.util;
import java.io.*;
/** Test double: real Android AtomicFile is compiled separately, not run here. */
public class AtomicFile {
  public static boolean failNextFinish, failNextReadAfterCommit;
  private boolean failReadback;
  private final File base, pending;
  public AtomicFile(File base) { this.base=base; pending=new File(base+".new"); }
  public FileInputStream openRead() throws IOException { if (failReadback) { failReadback = false; throw new IOException("simulated readback failure after commit"); } return new FileInputStream(base); }
  public void delete() { base.delete(); pending.delete(); }
  public FileOutputStream startWrite() throws IOException { base.getParentFile().mkdirs(); return new FileOutputStream(pending); }
  public void finishWrite(FileOutputStream stream) throws IOException {
    stream.getFD().sync(); stream.close();
    if(failNextFinish) { failNextFinish=false; pending.delete(); return; }
    java.nio.file.Files.move(pending.toPath(),base.toPath(),java.nio.file.StandardCopyOption.REPLACE_EXISTING);
    if (failNextReadAfterCommit) { failNextReadAfterCommit = false; failReadback = true; }
  }
  public void failWrite(FileOutputStream stream) { try {stream.close();}catch(IOException ignored){} pending.delete(); }
}
