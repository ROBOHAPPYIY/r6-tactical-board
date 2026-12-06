package local.r6calls.maps;

/** Stable preference values shared with the global settings UI. */
final class OrientationPreference {
    static final String AUTO = "auto";
    static final String LANDSCAPE = "landscape";
    static final String PORTRAIT = "portrait";

    static boolean valid(String value) {
        return AUTO.equals(value) || LANDSCAPE.equals(value) || PORTRAIT.equals(value);
    }

    static String saved(String value) { return valid(value) ? value : AUTO; }
}
