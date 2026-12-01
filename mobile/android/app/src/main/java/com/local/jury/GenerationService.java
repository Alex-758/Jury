package com.local.jury;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.core.content.ContextCompat;

public final class GenerationService extends Service {
    private static final int NOTIFICATION_ID = 156;
    private static volatile GenerationService instance;
    private PowerManager.WakeLock wakeLock;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable watchdog = () -> { JuryPlugin.stopFromNotification(); HttpTransport.cancelAll(); stopSelf(); };

    static void begin(Context context) {
        if (instance == null) ContextCompat.startForegroundService(context, new Intent(context, GenerationService.class));
        else instance.touch();
    }

    static void heartbeat() { GenerationService service = instance; if (service != null) service.touch(); }
    static boolean running() { return instance != null; }
    static void end(Context context) {
        if (instance != null && !HttpTransport.busy()) context.stopService(new Intent(context, GenerationService.class));
    }

    private void touch() {
        handler.removeCallbacks(watchdog);
        handler.postDelayed(watchdog, 5 * 60 * 1000L);
    }

    @Override public void onCreate() {
        super.onCreate(); instance = this;
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("generation", "回答生成", NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent stopIntent = new Intent(this, GenerationService.class).setAction("stop");
        PendingIntent stop = PendingIntent.getService(this, 1, stopIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new Notification.Builder(this, "generation").setSmallIcon(R.drawable.ic_stat_jury)
            .setContentTitle("Jury 正在生成回答").setContentText("可以切换应用或锁屏，点此返回查看")
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null, "停止生成", stop).build()).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(NOTIFICATION_ID, notification);
        PowerManager managerPower = getSystemService(PowerManager.class);
        wakeLock = managerPower.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Jury:Generation");
        wakeLock.acquire(2 * 60 * 60 * 1000L);
        touch();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && "stop".equals(intent.getAction())) {
            JuryPlugin.stopFromNotification(); HttpTransport.cancelAll(); stopSelf();
        } else touch();
        return START_NOT_STICKY;
    }

    @Override public void onTimeout(int startId, int fgsType) {
        JuryPlugin.stopFromNotification(); HttpTransport.cancelAll(); stopSelf();
    }

    @Override public void onDestroy() {
        instance = null;
        handler.removeCallbacksAndMessages(null);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
