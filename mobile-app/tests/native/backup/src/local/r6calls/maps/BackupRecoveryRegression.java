package local.r6calls.maps;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import static local.r6calls.maps.BackupNativeRegression.*;

final class BackupRecoveryRegression {
    private static final String COLLECTION = "content://media/external_primary/downloads";
    private static final String NAME = "R6-Tactics-20261206010203.r6tactics.json";

    private static final class RecoveryResolver extends ContentResolver {
        final CountDownLatch scan = new CountDownLatch(1), resume = new CountDownLatch(1);
        final CountDownLatch inserted = new CountDownLatch(1);
        int sweeps, removed, guarded;

        RecoveryResolver(File root) { super(root); }

        private void checkFilter(String selection, String[] args) {
            require(selection.contains("is_pending = 1") && selection.contains("owner_package_name = ?")
                    && selection.contains("relative_path = ?") && selection.contains("mime_type = ?"), "unsafe sweep filter");
            require(Arrays.equals(Arrays.copyOf(args, 3), new String[]{"local.r6calls.maps", "Download/", "application/json"}),
                    "unexpected scope");
        }

        @Override public Cursor query(Uri uri, String[] columns, String selection, String[] args, String order) {
            if (!uri.toString().startsWith(COLLECTION)) return super.query(uri, columns, selection, args, order);
            require(uri.toString().contains("includePending=1"), "pending rows not included");
            checkFilter(selection, args);
            sweeps++;
            scan.countDown();
            try { require(resume.await(5, TimeUnit.SECONDS), "startup scan stayed blocked"); }
            catch (InterruptedException e) { throw new AssertionError(e); }
            return new Cursor() {
                // Orphan, same-shaped row published since the query, and unrelated pending export.
                final String[] names = {NAME, NAME, "manual-export.json"};
                int index = -1;
                public boolean moveToFirst() { index = 0; return true; }
                public boolean moveToNext() { return ++index < names.length; }
                public long getLong(int column) { return index + 11; }
                public String getString(int column) { return names[index]; }
                public void close() {}
            };
        }

        @Override public int delete(Uri uri, String selection, String[] args) {
            checkFilter(selection, args);
            require(selection.contains("_display_name = ?") && args.length == 4 && NAME.equals(args[3]), "delete not conditional");
            if (uri.toString().equals(COLLECTION + "/11")) { removed++; return 1; }
            require(uri.toString().equals(COLLECTION + "/12"), "unrelated document selected for removal");
            guarded++;
            return 0; // Provider rechecks IS_PENDING at deletion.
        }

        @Override public Uri insert(Uri uri, ContentValues values) {
            inserted.countDown();
            return super.insert(uri, values);
        }
    }

    static void run(File scratch) throws Exception {
        RecoveryResolver storage = new RecoveryResolver(new File(scratch, "recovery-storage"));
        Activity activity = new Activity(new File(scratch, "recovery-activity")) {
            @Override public ContentResolver getContentResolver() { return storage; }
        };
        TacticalBackupBridge first = new TacticalBackupBridge(activity);
        TacticalBackupBridge second = new TacticalBackupBridge(activity);
        try {
            first.setEnabled(true);
            require(storage.scan.await(5, TimeUnit.SECONDS), "startup never checked previous downloads");
            byte[] data = "{\"format\":\"r6calls-tactics\",\"version\":1,\"maps\":[{}]}".getBytes(StandardCharsets.UTF_8);
            String id = download(first, NAME, data);
            await(first, id, "writing");
            require(!storage.inserted.await(100, TimeUnit.MILLISECONDS), "new file created while stale rows were enumerated");
            storage.resume.countDown();
            await(first, id, "saved");
            require(storage.sweeps == 1 && storage.removed == 1 && storage.guarded == 1, "recovery scope or process barrier changed");
        } finally {
            storage.resume.countDown();
            second.close();
            first.close();
        }
    }
}
