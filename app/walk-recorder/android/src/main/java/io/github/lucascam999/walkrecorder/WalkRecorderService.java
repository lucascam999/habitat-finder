package io.github.lucascam999.walkrecorder;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.util.Locale;

/**
 * Records a walk's GPS to a file, on its own. It keeps going with the screen
 * locked, with the app swiped away, and starts again if Android stops it to
 * save memory. Uses the phone's own location service, so it needs no signal.
 * One line a fix: time in ms, lat, lng, accuracy, speed, heading (-1 when unknown).
 */
public class WalkRecorderService extends Service implements LocationListener {

    static final Object LOCK = new Object();
    /** Set while the app's page is alive, to say there is something new to read. */
    static volatile Runnable onFix = null;
    /** The walk is finished: a last fix still on its way must not start the file again. */
    static boolean finished = false;

    private static final String TAG = "WalkRecorder";
    private static final String CHANNEL = "walk";
    private static final int NOTICE = 4101;
    private static final long EVERY_MS = 3000;
    // Forgotten overnight: do not flatten the battery.
    private static final long LONGEST_MS = 14L * 3600 * 1000;

    private PowerManager.WakeLock awake;
    private boolean recording = false;
    private long startedAt;

    static File file(Context context) {
        return new File(context.getNoBackupFilesDir(), "walk-fixes.csv");
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // A null intent is Android starting it again after stopping it: same walk, same words.
        SharedPreferences kept = getSharedPreferences("walk-recorder", MODE_PRIVATE);
        if (intent != null) {
            kept.edit().putString("title", intent.getStringExtra("title")).putString("text", intent.getStringExtra("text")).apply();
        }
        try {
            int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
            ServiceCompat.startForeground(this, NOTICE, notice(kept.getString("title", ""), kept.getString("text", "")), type);
            listen();
        } catch (RuntimeException e) {
            // Location was switched off for the app meanwhile, or Android does not allow it from the background.
            Log.w(TAG, "Could not record", e);
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    @SuppressLint("MissingPermission") // asked for in WalkRecorderPlugin; refused is caught above
    private void listen() {
        synchronized (LOCK) {
            finished = false;
        }
        if (recording) return;
        LocationManager manager = getSystemService(LocationManager.class);
        manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, EVERY_MS, 0, this, Looper.getMainLooper());
        recording = true;
        startedAt = System.currentTimeMillis();
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "herpfinder:walk");
        awake.acquire(LONGEST_MS);
    }

    @Override
    public void onLocationChanged(Location at) {
        String line = String.format(Locale.ROOT, "%d,%.6f,%.6f,%.1f,%.2f,%.1f\n", at.getTime(), at.getLatitude(), at.getLongitude(),
            at.hasAccuracy() ? at.getAccuracy() : 9999f, at.hasSpeed() ? at.getSpeed() : -1f, at.hasBearing() ? at.getBearing() : -1f);
        synchronized (LOCK) {
            if (finished) return;
            try (FileWriter out = new FileWriter(file(this), true)) {
                out.write(line);
            } catch (IOException e) {
                Log.w(TAG, "Could not save a fix", e);
            }
        }
        Runnable tell = onFix;
        if (tell != null) tell.run();
        if (System.currentTimeMillis() - startedAt > LONGEST_MS) stopSelf();
    }

    // Phones before Android 11 crash without these.
    @Override
    public void onProviderEnabled(String provider) {}

    @Override
    public void onProviderDisabled(String provider) {}

    @Override
    @SuppressWarnings("deprecation")
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public void onDestroy() {
        if (recording) getSystemService(LocationManager.class).removeUpdates(this);
        recording = false;
        if (awake != null && awake.isHeld()) awake.release();
        super.onDestroy();
    }

    private Notification notice(String title, String text) {
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Recording a walk", NotificationManager.IMPORTANCE_LOW);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        return new NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_walk)
            .setOngoing(true)
            .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }
}
