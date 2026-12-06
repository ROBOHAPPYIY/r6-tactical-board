package android.webkit;
import java.io.InputStream;
import java.util.Map;
public class WebResourceResponse {
  public final int statusCode; public final InputStream data;
  public WebResourceResponse(String mime,String encoding,int code,String reason,Map<String,String> headers,InputStream data) {statusCode=code;this.data=data;}
}
