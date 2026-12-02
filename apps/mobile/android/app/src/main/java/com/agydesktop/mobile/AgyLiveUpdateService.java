package com.agydesktop.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Foreground service & Android 16 Live Updates (OPPO ColorOS 16 Fluid Cloud) host.
 *
 * Keeps the Capacitor WebView + native SSE stream alive in the background while an AI
 * session is actively running or awaiting approval, and renders a promoted ProgressStyle
 * notification on Android 16+ (falling back to a standard ongoing progress notification
 * on Android 15 and below).
 */
public class AgyLiveUpdateService extends Service {
    private static final String TAG = "AgyLiveUpdateService";

    public static final String LIVE_CHANNEL_ID = "agy_live_updates";
    public static final int LIVE_NOTIFICATION_ID = 39401;

    public static final String ACTION_UPDATE = "com.agydesktop.mobile.action.LIVE_UPDATE";
    public static final String ACTION_DISMISS = "com.agydesktop.mobile.action.LIVE_DISMISS";

    public static final String EXTRA_PHASE = "phase";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_SUBTITLE = "subtitle";
    public static final String EXTRA_SHORT_TEXT = "shortText";
    public static final String EXTRA_SESSION_ID = "sessionId";
    public static final String EXTRA_TAB = "tab";
    public static final String EXTRA_PROGRESS = "progress";
    public static final String EXTRA_INDETERMINATE = "indeterminate";
    public static final String EXTRA_KEEP_ALIVE = "keepAlive";
    public static final String EXTRA_STARTED_AT = "startedAt";
    public static final String EXTRA_AUTO_DISMISS_MS = "autoDismissMs";

    private static final int COLOR_ACTIVE = Color.parseColor("#2563EB");
    private static final int COLOR_APPROVAL = Color.parseColor("#D97706");
    private static final int COLOR_COMPLETED = Color.parseColor("#059669");
    private static final int COLOR_ERROR = Color.parseColor("#DC2626");
    private static final int COLOR_TRACK_MUTED = Color.parseColor("#CBD5E1");

    private static final AtomicBoolean serviceRunning = new AtomicBoolean(false);
    private static final AtomicBoolean notificationActive = new AtomicBoolean(false);
    private static final Handler sharedHandler = new Handler(Looper.getMainLooper());
    private static Runnable pendingAutoDismissRunnable = null;

    public static boolean isServiceRunning() {
        return serviceRunning.get();
    }

    public static boolean isNotificationActive() {
        return notificationActive.get();
    }

    public static void ensureLiveChannel(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }
        NotificationChannel existing = manager.getNotificationChannel(LIVE_CHANNEL_ID);
        if (existing != null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
                LIVE_CHANNEL_ID,
                "AI 实况通知（流体云）",
                NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("在状态栏流体云、锁屏和通知栏实时显示 AI 任务进度与审批状态");
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setShowBadge(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }

    public static boolean canPostPromotedNotifications(Context context) {
        if (context == null || Build.VERSION.SDK_INT < 36) {
            return false;
        }
        try {
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            return manager != null && manager.canPostPromotedNotifications();
        } catch (Throwable err) {
            Log.w(TAG, "canPostPromotedNotifications check failed", err);
            return false;
        }
    }

    public static void dispatchUpdate(Context context, LivePayload payload) {
        if (context == null || payload == null) {
            return;
        }
        ensureLiveChannel(context);
        cancelScheduledAutoDismiss();

        if (!payload.keepAlive) {
            // Terminal or passive state: detach foreground service (if active) and post
            // a dismissible completion/error card so we do not hold a foreground service idle.
            Notification notification = buildNotification(context, payload);
            postNotificationDirect(context, notification);
            notificationActive.set(true);
            if (serviceRunning.get()) {
                Intent stopIntent = new Intent(context, AgyLiveUpdateService.class);
                stopIntent.setAction(ACTION_UPDATE);
                putPayloadExtras(stopIntent, payload);
                try {
                    context.startService(stopIntent);
                } catch (Exception err) {
                    Log.w(TAG, "Failed to signal foreground service to detach", err);
                    try {
                        context.stopService(new Intent(context, AgyLiveUpdateService.class));
                    } catch (Exception ignored) {
                        // ignore
                    }
                    serviceRunning.set(false);
                }
            }
            if (payload.autoDismissMs > 0L) {
                scheduleAutoDismiss(context.getApplicationContext(), payload.autoDismissMs);
            }
            return;
        }

        Intent intent = new Intent(context, AgyLiveUpdateService.class);
        intent.setAction(ACTION_UPDATE);
        putPayloadExtras(intent, payload);

        try {
            if (serviceRunning.get()) {
                context.startService(intent);
            } else {
                ContextCompat.startForegroundService(context, intent);
            }
        } catch (Exception err) {
            // Android 12+ may restrict starting a new FGS from background if not already active.
            // Degrade gracefully to posting the promoted/progress notification directly.
            Log.w(TAG, "Foreground service start restricted; posting notification directly", err);
            Notification fallback = buildNotification(context, payload);
            postNotificationDirect(context, fallback);
            notificationActive.set(true);
        }
    }

    public static void dispatchDismiss(Context context) {
        if (context == null) {
            return;
        }
        cancelScheduledAutoDismiss();
        notificationActive.set(false);
        try {
            NotificationManagerCompat.from(context).cancel(LIVE_NOTIFICATION_ID);
        } catch (Exception err) {
            Log.w(TAG, "Failed to cancel live notification", err);
        }
        if (serviceRunning.get()) {
            try {
                Intent intent = new Intent(context, AgyLiveUpdateService.class);
                intent.setAction(ACTION_DISMISS);
                context.startService(intent);
            } catch (Exception err) {
                Log.w(TAG, "Failed to dispatch dismiss to service", err);
                try {
                    context.stopService(new Intent(context, AgyLiveUpdateService.class));
                } catch (Exception ignored) {
                    // ignore
                }
                serviceRunning.set(false);
            }
        }
    }

    private static void scheduleAutoDismiss(Context appContext, long delayMs) {
        cancelScheduledAutoDismiss();
        long clamped = Math.max(5_000L, Math.min(delayMs, 30 * 60_000L));
        Runnable task = () -> {
            pendingAutoDismissRunnable = null;
            if (!serviceRunning.get()) {
                notificationActive.set(false);
                try {
                    NotificationManagerCompat.from(appContext).cancel(LIVE_NOTIFICATION_ID);
                } catch (Exception ignored) {
                    // ignore
                }
            }
        };
        pendingAutoDismissRunnable = task;
        sharedHandler.postDelayed(task, clamped);
    }

    private static void cancelScheduledAutoDismiss() {
        Runnable existing = pendingAutoDismissRunnable;
        pendingAutoDismissRunnable = null;
        if (existing != null) {
            sharedHandler.removeCallbacks(existing);
        }
    }

    private static void postNotificationDirect(Context context, Notification notification) {
        try {
            NotificationManagerCompat.from(context).notify(LIVE_NOTIFICATION_ID, notification);
        } catch (SecurityException secErr) {
            Log.w(TAG, "POST_NOTIFICATIONS rejected while posting live update", secErr);
        } catch (Exception err) {
            Log.w(TAG, "Failed to post live update notification", err);
        }
    }

    private static void putPayloadExtras(Intent intent, LivePayload payload) {
        intent.putExtra(EXTRA_PHASE, payload.phase);
        intent.putExtra(EXTRA_TITLE, payload.title);
        intent.putExtra(EXTRA_SUBTITLE, payload.subtitle);
        intent.putExtra(EXTRA_SHORT_TEXT, payload.shortText);
        intent.putExtra(EXTRA_SESSION_ID, payload.sessionId);
        intent.putExtra(EXTRA_TAB, payload.tab);
        intent.putExtra(EXTRA_PROGRESS, payload.progress);
        intent.putExtra(EXTRA_INDETERMINATE, payload.indeterminate);
        intent.putExtra(EXTRA_KEEP_ALIVE, payload.keepAlive);
        intent.putExtra(EXTRA_STARTED_AT, payload.startedAtMs);
        intent.putExtra(EXTRA_AUTO_DISMISS_MS, payload.autoDismissMs);
    }

    private static LivePayload extractPayload(Intent intent) {
        if (intent == null) {
            return LivePayload.defaultRunning();
        }
        LivePayload p = new LivePayload();
        p.phase = nonEmptyOr(intent.getStringExtra(EXTRA_PHASE), "running");
        p.title = nonEmptyOr(intent.getStringExtra(EXTRA_TITLE), "AGY Remote");
        p.subtitle = nonEmptyOr(intent.getStringExtra(EXTRA_SUBTITLE), "AI 任务运行中");
        p.shortText = nonEmptyOr(intent.getStringExtra(EXTRA_SHORT_TEXT), defaultShortTextForPhase(p.phase));
        p.sessionId = intent.getStringExtra(EXTRA_SESSION_ID);
        p.tab = nonEmptyOr(intent.getStringExtra(EXTRA_TAB), "chat");
        p.progress = Math.max(0, Math.min(100, intent.getIntExtra(EXTRA_PROGRESS, 35)));
        p.indeterminate = intent.getBooleanExtra(EXTRA_INDETERMINATE, false);
        p.keepAlive = intent.getBooleanExtra(EXTRA_KEEP_ALIVE, true);
        p.startedAtMs = intent.getLongExtra(EXTRA_STARTED_AT, 0L);
        p.autoDismissMs = intent.getLongExtra(EXTRA_AUTO_DISMISS_MS, 0L);
        return p;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureLiveChannel(this);
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        ensureLiveChannel(this);
        String action = intent != null ? intent.getAction() : ACTION_UPDATE;

        if (ACTION_DISMISS.equals(action)) {
            cancelScheduledAutoDismiss();
            notificationActive.set(false);
            serviceRunning.set(false);
            stopForegroundCompat(true);
            try {
                NotificationManagerCompat.from(this).cancel(LIVE_NOTIFICATION_ID);
            } catch (Exception ignored) {
                // ignore
            }
            stopSelf();
            return START_NOT_STICKY;
        }

        LivePayload payload = extractPayload(intent);
        Notification notification = buildNotification(this, payload);

        if (!payload.keepAlive) {
            // Detach foreground mode while keeping the final completion/error notification visible.
            serviceRunning.set(false);
            notificationActive.set(true);
            stopForegroundCompat(false);
            postNotificationDirect(this, notification);
            if (payload.autoDismissMs > 0L) {
                scheduleAutoDismiss(getApplicationContext(), payload.autoDismissMs);
            }
            stopSelf();
            return START_NOT_STICKY;
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                        LIVE_NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                );
            } else {
                startForeground(LIVE_NOTIFICATION_ID, notification);
            }
            serviceRunning.set(true);
            notificationActive.set(true);
        } catch (Exception err) {
            Log.w(TAG, "startForeground failed; posting notification without FGS", err);
            serviceRunning.set(false);
            postNotificationDirect(this, notification);
            notificationActive.set(true);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        // Android 15+ dataSync FGS timeout guard: stop gracefully without throwing RemoteServiceException.
        Log.i(TAG, "dataSync foreground service reached OS timeout; detaching gracefully");
        serviceRunning.set(false);
        stopForegroundCompat(false);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        serviceRunning.set(false);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void stopForegroundCompat(boolean removeNotification) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(removeNotification ? STOP_FOREGROUND_REMOVE : STOP_FOREGROUND_DETACH);
            } else {
                //noinspection deprecation
                stopForeground(removeNotification);
            }
        } catch (Exception err) {
            Log.w(TAG, "stopForeground failed", err);
        }
    }

    public static Notification buildNotification(Context context, LivePayload payload) {
        ensureLiveChannel(context);

        boolean isOngoing = payload.keepAlive;
        int accentColor = resolvePhaseColor(payload.phase);
        PendingIntent contentIntent = buildOpenAppPendingIntent(context, payload.tab, payload.sessionId);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, LIVE_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_agy)
                .setContentTitle(payload.title)
                .setContentText(payload.subtitle)
                .setSubText(resolveSubText(payload.phase))
                .setColor(accentColor)
                .setOngoing(isOngoing)
                .setAutoCancel(!isOngoing)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setContentIntent(contentIntent);

        if (payload.startedAtMs > 0L) {
            builder.setWhen(payload.startedAtMs).setShowWhen(true);
            if (isOngoing) {
                builder.setUsesChronometer(true);
            }
        }

        // Action button to quickly dismiss the live capsule/notification
        PendingIntent dismissIntent = buildDismissPendingIntent(context);
        builder.addAction(0, isOngoing ? "收起" : "关闭", dismissIntent);

        if (Build.VERSION.SDK_INT >= 36) {
            applyAndroid16LiveUpdateStyle(builder, payload, accentColor, isOngoing);
        } else {
            applyLegacyProgressStyle(builder, payload, isOngoing);
        }

        return builder.build();
    }

    private static void applyAndroid16LiveUpdateStyle(
            NotificationCompat.Builder builder,
            LivePayload payload,
            int accentColor,
            boolean isOngoing
    ) {
        int clampedProgress = Math.max(0, Math.min(100, payload.progress));
        NotificationCompat.ProgressStyle style = new NotificationCompat.ProgressStyle();

        // Three-stage progress bar (Think 25 -> Execute 55 -> Finish 20 = 100)
        List<NotificationCompat.ProgressStyle.Segment> segments = Arrays.asList(
                new NotificationCompat.ProgressStyle.Segment(25)
                        .setColor(clampedProgress >= 1 ? accentColor : COLOR_TRACK_MUTED),
                new NotificationCompat.ProgressStyle.Segment(55)
                        .setColor(clampedProgress >= 25 ? accentColor : COLOR_TRACK_MUTED),
                new NotificationCompat.ProgressStyle.Segment(20)
                        .setColor(clampedProgress >= 80 ? accentColor : COLOR_TRACK_MUTED)
        );
        style.setProgressSegments(segments);
        style.setProgressPoints(Collections.singletonList(
                new NotificationCompat.ProgressStyle.Point(25).setColor(accentColor)
        ));

        if (payload.indeterminate && isOngoing) {
            style.setProgressIndeterminate(true);
        } else {
            style.setProgress(clampedProgress);
        }

        builder.setStyle(style);
        builder.setRequestPromotedOngoing(isOngoing);

        String chipText = truncateChipText(payload.shortText);
        if (!chipText.isEmpty()) {
            builder.setShortCriticalText(chipText);
        }
    }

    private static void applyLegacyProgressStyle(
            NotificationCompat.Builder builder,
            LivePayload payload,
            boolean isOngoing
    ) {
        builder.setStyle(new NotificationCompat.BigTextStyle().bigText(payload.subtitle));
        if (isOngoing) {
            int clampedProgress = Math.max(0, Math.min(100, payload.progress));
            builder.setProgress(100, clampedProgress, payload.indeterminate);
        } else {
            builder.setProgress(0, 0, false);
        }
    }

    private static PendingIntent buildOpenAppPendingIntent(
            Context context,
            String tab,
            @Nullable String sessionId
    ) {
        Uri.Builder uriBuilder = new Uri.Builder()
                .scheme("agy")
                .authority("open")
                .appendQueryParameter("tab", nonEmptyOr(tab, "chat"));
        if (sessionId != null && !sessionId.trim().isEmpty()) {
            uriBuilder.appendQueryParameter("sessionId", sessionId.trim());
        }
        Intent openIntent = new Intent(Intent.ACTION_VIEW, uriBuilder.build(), context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, 39402, openIntent, flags);
    }

    private static PendingIntent buildDismissPendingIntent(Context context) {
        Intent dismissIntent = new Intent(context, AgyLiveUpdateService.class);
        dismissIntent.setAction(ACTION_DISMISS);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getService(context, 39403, dismissIntent, flags);
    }

    private static int resolvePhaseColor(String phase) {
        if ("approval".equals(phase)) {
            return COLOR_APPROVAL;
        }
        if ("completed".equals(phase)) {
            return COLOR_COMPLETED;
        }
        if ("error".equals(phase)) {
            return COLOR_ERROR;
        }
        return COLOR_ACTIVE;
    }

    private static String resolveSubText(String phase) {
        if ("approval".equals(phase)) {
            return "等待审批";
        }
        if ("thinking".equals(phase)) {
            return "深度思考";
        }
        if ("completed".equals(phase)) {
            return "本轮完成";
        }
        if ("error".equals(phase)) {
            return "执行异常";
        }
        return "AI 实况";
    }

    private static String defaultShortTextForPhase(String phase) {
        if ("approval".equals(phase)) {
            return "待审批";
        }
        if ("thinking".equals(phase)) {
            return "思考中";
        }
        if ("completed".equals(phase)) {
            return "已完成";
        }
        if ("error".equals(phase)) {
            return "已出错";
        }
        return "执行中";
    }

    private static String truncateChipText(@Nullable String raw) {
        if (raw == null) {
            return "";
        }
        String trimmed = raw.trim();
        if (trimmed.length() <= 7) {
            return trimmed;
        }
        return trimmed.substring(0, 7);
    }

    private static String nonEmptyOr(@Nullable String value, String fallback) {
        if (value == null) {
            return fallback;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? fallback : trimmed;
    }

    public static final class LivePayload {
        public String phase = "running";
        public String title = "AGY Remote";
        public String subtitle = "AI 任务运行中";
        public String shortText = "执行中";
        @Nullable
        public String sessionId = null;
        public String tab = "chat";
        public int progress = 35;
        public boolean indeterminate = false;
        public boolean keepAlive = true;
        public long startedAtMs = 0L;
        public long autoDismissMs = 0L;

        public static LivePayload defaultRunning() {
            return new LivePayload();
        }
    }
}
