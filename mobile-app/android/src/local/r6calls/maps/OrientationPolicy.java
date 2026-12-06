package local.r6calls.maps;

/**
 * Small, Android-independent contract for the device-orientation notification.
 * Measurements are the full display region, never the IME-resized WebView.
 * Sensor angle hysteresis is supplied by Android's fullSensor orientation mode.
 */
final class OrientationPolicy {
    static final int PORTRAIT = 1;
    static final int LANDSCAPE = 2;
    private Snapshot previous;
    private long sequence;

    Snapshot update(int displayWidth, int displayHeight, int fallbackOrientation,
            int surfaceRotation, boolean force) {
        String orientation;
        if (displayWidth > 0 && displayHeight > 0 && displayWidth != displayHeight) {
            orientation = displayWidth < displayHeight ? "portrait" : "landscape";
        } else if (previous != null) {
            // A transient square/unknown display measurement must not oscillate.
            orientation = previous.orientation;
        } else if (fallbackOrientation == PORTRAIT || fallbackOrientation == LANDSCAPE) {
            orientation = fallbackOrientation == PORTRAIT ? "portrait" : "landscape";
        } else return null;
        int rotation = surfaceRotation >= 0 && surfaceRotation <= 3 ? surfaceRotation * 90
            : previous == null ? 0 : previous.rotation;
        if (!force && previous != null && previous.orientation.equals(orientation)
                && previous.rotation == rotation) return null;
        previous = new Snapshot(orientation, rotation, ++sequence);
        return previous;
    }

    static final class Snapshot {
        final String orientation;
        final int rotation;
        final long sequence;

        Snapshot(String orientation, int rotation, long sequence) {
            this.orientation = orientation;
            this.rotation = rotation;
            this.sequence = sequence;
        }

        String javascript() {
            // All interpolated values are controlled enums or numbers.
            return "(function(){var d={orientation:'" + orientation + "',rotation:"
                + rotation + ",sequence:" + sequence + "};"
                + "window.__R6_DEVICE_ORIENTATION__=d;"
                + "window.dispatchEvent(new CustomEvent('r6-device-orientation',{detail:d}));})()";
        }
    }
}
