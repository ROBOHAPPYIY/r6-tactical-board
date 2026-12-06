package android.content;
import java.io.File;
import android.content.res.AssetManager;
public class Context {
  private final File files; private final AssetManager assets;
  public Context(File files, File assets) { this.files=files; this.assets=new AssetManager(assets); }
  public Context getApplicationContext() { return this; }
  public File getFilesDir() { return files; }
  public File getCacheDir() { return new File(files, "test-cache"); }
  public AssetManager getAssets() { return assets; }
}
