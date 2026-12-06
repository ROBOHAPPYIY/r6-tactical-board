package android.net;
import java.net.*;
public class Uri {
  private final URI value;
  private Uri(String value) { this.value=URI.create(value); }
  public static Uri parse(String value) { return new Uri(value); }
  public String getPath() { return value.getPath(); }
  public String getQueryParameter(String name) {
    String raw=value.getRawQuery(); if(raw==null)return null;
    try { for(String pair:raw.split("&")) { String[] parts=pair.split("=",2); if(URLDecoder.decode(parts[0],"UTF-8").equals(name)) return parts.length==2?URLDecoder.decode(parts[1],"UTF-8"):""; } }
    catch(Exception error) { throw new IllegalArgumentException(error); } return null;
  }
}
