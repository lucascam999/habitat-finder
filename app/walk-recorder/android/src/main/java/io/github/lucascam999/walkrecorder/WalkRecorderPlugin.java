package io.github.lucascam999.walkrecorder;

import android.Manifest;
import android.content.Intent;
import android.location.LocationManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.io.IOException;
import org.json.JSONException;

/** The page's side of the walk recorder (src/native.js). The recording itself is WalkRecorderService. */
@CapacitorPlugin(
    name = "WalkRecorder",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
    }
)
public class WalkRecorderPlugin extends Plugin {

    private static final int PAGE = 2000;

    @Override
    protected void handleOnResume() {
        WalkRecorderService.onFix = () -> notifyListeners("fix", new JSObject());
    }

    /** Off screen the page is left asleep. It reads the file when it is back. */
    @Override
    protected void handleOnPause() {
        WalkRecorderService.onFix = null;
    }

    @Override
    protected void handleOnDestroy() {
        WalkRecorderService.onFix = null;
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED) askNotifications(call);
        else requestPermissionForAlias("location", call, "locationAnswer");
    }

    @PermissionCallback
    private void locationAnswer(PluginCall call) {
        // Only "approximate" allowed counts as no: it is a circle kilometres wide.
        if (getPermissionState("location") == PermissionState.GRANTED) askNotifications(call);
        else call.reject("Location is not allowed", "DENIED");
    }

    /** Android shows the recording notice only if allowed. It records either way. */
    private void askNotifications(PluginCall call) {
        PermissionState state = getPermissionState("notifications");
        boolean ask = Build.VERSION.SDK_INT >= 33 && (state == PermissionState.PROMPT || state == PermissionState.PROMPT_WITH_RATIONALE);
        if (ask) requestPermissionForAlias("notifications", call, "notificationAnswer");
        else begin(call);
    }

    @PermissionCallback
    private void notificationAnswer(PluginCall call) {
        begin(call);
    }

    private void begin(PluginCall call) {
        Intent intent = new Intent(getContext(), WalkRecorderService.class)
            .putExtra("title", call.getString("title", ""))
            .putExtra("text", call.getString("text", ""));
        try {
            ContextCompat.startForegroundService(getContext(), intent);
            JSObject out = new JSObject();
            out.put("off", !getContext().getSystemService(LocationManager.class).isProviderEnabled(LocationManager.GPS_PROVIDER));
            call.resolve(out);
        } catch (RuntimeException e) {
            call.reject("Could not start recording", e);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), WalkRecorderService.class));
        synchronized (WalkRecorderService.LOCK) {
            WalkRecorderService.finished = true;
            WalkRecorderService.file(getContext()).delete();
        }
        call.resolve();
    }

    /** Every fix after `since` (ms), oldest first, a page at a time. */
    @PluginMethod
    public void read(PluginCall call) {
        double since = call.getData().optDouble("since", 0);
        JSArray fixes = new JSArray();
        boolean more = false;
        synchronized (WalkRecorderService.LOCK) {
            File file = WalkRecorderService.file(getContext());
            if (file.exists()) {
                try (BufferedReader in = new BufferedReader(new FileReader(file))) {
                    String line;
                    while ((line = in.readLine()) != null) {
                        JSArray row = row(line, since);
                        if (row == null) continue;
                        if (fixes.length() == PAGE) {
                            more = true;
                            break;
                        }
                        fixes.put(row);
                    }
                } catch (IOException e) {
                    call.reject("Could not read the recording", e);
                    return;
                }
            }
        }
        JSObject out = new JSObject();
        out.put("fixes", fixes);
        out.put("more", more);
        call.resolve(out);
    }

    /** One line as numbers, or null when it is old or was cut off half written. */
    private static JSArray row(String line, double since) {
        String[] parts = line.split(",");
        if (parts.length != 6) return null;
        try {
            if (Double.parseDouble(parts[0]) <= since) return null;
            JSArray row = new JSArray();
            for (String p : parts) row.put(Double.parseDouble(p));
            return row;
        } catch (NumberFormatException | JSONException e) {
            return null;
        }
    }
}
