package android.content;
import java.util.*;
public class SharedPreferences {
 final Map<String,String> values=new HashMap<>();
 public boolean failCommit;
 public synchronized String getString(String key,String fallback){return values.containsKey(key)?values.get(key):fallback;}
 public Editor edit(){return new Editor();}
 public class Editor {
  final Map<String,String> pending=new HashMap<>();
  public Editor putString(String key,String value){pending.put(key,value);return this;}
  public Editor remove(String key){pending.put(key,null);return this;}
  public boolean commit(){synchronized(SharedPreferences.this){if(failCommit)return false;for(Map.Entry<String,String> value:pending.entrySet()){if(value.getValue()==null)values.remove(value.getKey());else values.put(value.getKey(),value.getValue());}return true;}}
 }
}
