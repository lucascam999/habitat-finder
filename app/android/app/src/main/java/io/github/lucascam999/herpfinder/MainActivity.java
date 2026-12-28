package io.github.lucascam999.herpfinder;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.core.content.IntentCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Android hands the last file over again when it brings the app back by itself.
        boolean old = savedInstanceState != null || (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        setIntent(old ? new Intent(Intent.ACTION_MAIN) : opened(getIntent()));
        // Saved state means Android dropped the app to free memory, not that the
        // person closed it, so the page opens where they were.
        KeptPlugin.dropped = savedInstanceState != null;
        registerPlugin(KeptPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(opened(intent));
    }

    /** A shared file as one that was opened: the App plugin tells the page only about those. */
    private static Intent opened(Intent intent) {
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return intent;
        Uri file = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
        if (file == null) return intent;
        return new Intent(intent).setAction(Intent.ACTION_VIEW).setDataAndType(file, intent.getType());
    }
}
