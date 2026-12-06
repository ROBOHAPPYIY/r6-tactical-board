package android.provider;
import android.net.Uri;
public class MediaStore { public static final String VOLUME_EXTERNAL_PRIMARY="external_primary"; public static Uri setIncludePending(Uri uri){return Uri.parse(uri+"?includePending=1");} public static class Downloads extends Images.Media { public static final String _ID="_id"; public static Uri getContentUri(String volume){return Uri.parse("content://media/"+volume+"/downloads");} public static final Uri EXTERNAL_CONTENT_URI=Uri.parse("content://media/external/downloads"); } public static class Images { public static class Media {
 public static Uri getContentUri(String volume){return Uri.parse("content://media/"+volume+"/images/media");}
 public static final Uri EXTERNAL_CONTENT_URI=Uri.parse("content://media/external/images/media");
 public static final String DISPLAY_NAME="display_name",MIME_TYPE="mime_type",RELATIVE_PATH="relative_path",IS_PENDING="is_pending",WIDTH="width",HEIGHT="height";
} } }
