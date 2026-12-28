package io.github.lucascam999.herpfinder;

import android.os.Bundle;
import android.webkit.CookieManager;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Saved state means Android dropped the app to free memory, not that the
        // person closed it: tell the page, so it opens where they were (src/reopen.js).
        String site = CapConfig.loadDefault(this).getServerUrl();
        if (savedInstanceState != null && site != null) {
            CookieManager.getInstance().setCookie(site, "hf-back=1; Max-Age=120; path=/");
        }
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
