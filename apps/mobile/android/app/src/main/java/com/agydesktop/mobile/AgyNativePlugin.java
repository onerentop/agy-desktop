package com.agydesktop.mobile;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(
        name = "AgyNative",
        permissions = {
                @Permission(
                        alias = "microphone",
                        strings = { Manifest.permission.RECORD_AUDIO }
                ),
                @Permission(
                        alias = "notifications",
                        strings = { Manifest.permission.POST_NOTIFICATIONS }
                )
        }
)
public class AgyNativePlugin extends Plugin {
    private static final String TAG = "AgyNativePlugin";
    private static final String APPROVAL_CHANNEL_ID = "agy_approvals";
    private static final int DEFAULT_FETCH_TIMEOUT_MS = 15_000;
    private static final int SSE_CONNECT_TIMEOUT_MS = 15_000;
    private static final int SSE_READ_TIMEOUT_MS = 70_000;
    private static final int VOICE_SAMPLE_RATE = 16_000;
    private static final int MAX_VOICE_CAPTURE_MS = 35_000;

    private final ExecutorService httpExecutor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, SseSession> sseSessions = new ConcurrentHashMap<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Object audioLock = new Object();
    private final AtomicBoolean audioCapturing = new AtomicBoolean(false);
    private volatile AudioRecord activeAudioRecord;
    private volatile Thread audioCaptureThread;
    private volatile ByteArrayOutputStream audioPcmBuffer;
    private volatile long audioCaptureStartMs = 0L;

    private volatile SpeechRecognizer speechRecognizer;
    private volatile String latestSpeechText = "";

    private volatile TextToSpeech textToSpeech;
    private final AtomicBoolean ttsReady = new AtomicBoolean(false);
    private volatile String activeTtsUtteranceId;
    private volatile String pendingTtsText;
    private volatile String pendingTtsLanguage;
    private volatile float pendingTtsRate = 1.05f;
    private final AtomicBoolean notificationPermissionRequested = new AtomicBoolean(false);

    private static final class SseSession {
        final String id;
        final AtomicBoolean closed = new AtomicBoolean(false);
        volatile HttpURLConnection connection;
        volatile Thread workerThread;

        SseSession(String id) {
            this.id = id;
        }

        void close() {
            if (!closed.compareAndSet(false, true)) {
                return;
            }
            HttpURLConnection conn = this.connection;
            this.connection = null;
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                    // ignore
                }
            }
            Thread t = this.workerThread;
            if (t != null) {
                t.interrupt();
            }
        }
    }

    @Override
    public void load() {
        super.load();
        ensureNotificationChannel();
        AgyLiveUpdateService.ensureLiveChannel(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        AgyLiveUpdateService.dispatchDismiss(getContext());
        stopAudioCaptureInternal(true);
        destroySpeechRecognizerOnMain();
        ttsReady.set(false);
        pendingTtsText = null;
        TextToSpeech tts = this.textToSpeech;
        this.textToSpeech = null;
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {
                // ignore
            }
        }
        for (SseSession session : sseSessions.values()) {
            session.close();
        }
        sseSessions.clear();
        httpExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void nativeFetch(PluginCall call) {
        String rawUrl = call.getString("url");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("Missing required parameter: url");
            return;
        }
        final String urlStr = rawUrl.trim();
        final String method = normalizeMethod(call.getString("method", "GET"));
        final JSObject headersObj = call.getObject("headers");
        final String body = call.getString("body");
        Integer timeoutVal = call.getInt("timeoutMs", DEFAULT_FETCH_TIMEOUT_MS);
        final int timeoutMs =
                (timeoutVal != null && timeoutVal > 0) ? timeoutVal : DEFAULT_FETCH_TIMEOUT_MS;

        httpExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL parsedUrl = new URL(urlStr);
                String protocol = parsedUrl.getProtocol().toLowerCase(Locale.ROOT);
                if (!"http".equals(protocol) && !"https".equals(protocol)) {
                    call.reject("Unsupported URL scheme: " + protocol);
                    return;
                }

                conn = (HttpURLConnection) parsedUrl.openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(timeoutMs);
                conn.setReadTimeout(timeoutMs);
                conn.setUseCaches(false);
                conn.setInstanceFollowRedirects(true);

                boolean hasExplicitHost = applyHeaders(conn, headersObj);
                applyEmulatorHostRewriteIfNeeded(conn, parsedUrl, hasExplicitHost);

                boolean expectsBody =
                        "POST".equals(method) || "PATCH".equals(method) || "PUT".equals(method);
                if (body != null) {
                    byte[] payload = body.getBytes(StandardCharsets.UTF_8);
                    conn.setDoOutput(true);
                    conn.setFixedLengthStreamingMode(payload.length);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(payload);
                        os.flush();
                    }
                } else if (expectsBody) {
                    conn.setDoOutput(true);
                    conn.setFixedLengthStreamingMode(0);
                }

                int status = conn.getResponseCode();
                InputStream stream = null;
                try {
                    stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    if (stream == null && status >= 400) {
                        stream = conn.getInputStream();
                    }
                } catch (IOException ignored) {
                    stream = conn.getErrorStream();
                }

                String responseBody = stream != null ? readStreamToUtf8(stream) : "";
                JSObject responseHeaders = extractResponseHeaders(conn);

                JSObject result = new JSObject();
                result.put("status", status);
                result.put("headers", responseHeaders);
                result.put("body", responseBody);
                call.resolve(result);
            } catch (Exception err) {
                String msg = err.getMessage();
                call.reject(msg != null && !msg.trim().isEmpty() ? msg : err.getClass().getSimpleName());
            } finally {
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                        // ignore
                    }
                }
            }
        });
    }

    @PluginMethod
    public void startSse(PluginCall call) {
        String rawId = call.getString("id");
        String rawUrl = call.getString("url");
        if (rawId == null || rawId.trim().isEmpty()) {
            call.reject("Missing required parameter: id");
            return;
        }
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("Missing required parameter: url");
            return;
        }

        final String id = rawId.trim();
        final String urlStr = rawUrl.trim();
        final JSObject headersObj = call.getObject("headers");

        SseSession previous = sseSessions.remove(id);
        if (previous != null) {
            previous.close();
        }

        final SseSession session = new SseSession(id);
        sseSessions.put(id, session);

        Thread worker = new Thread(() -> runSseLoop(session, urlStr, headersObj), "agy-sse-" + id);
        worker.setDaemon(true);
        session.workerThread = worker;
        worker.start();

        call.resolve();
    }

    @PluginMethod
    public void stopSse(PluginCall call) {
        String rawId = call.getString("id");
        if (rawId != null && !rawId.trim().isEmpty()) {
            SseSession removed = sseSessions.remove(rawId.trim());
            if (removed != null) {
                removed.close();
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void notifyApproval(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.resolve();
            return;
        }

        ensureNotificationChannel();
        performVibration("warning");

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            int granted = ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.POST_NOTIFICATIONS
            );
            if (granted != PackageManager.PERMISSION_GRANTED) {
                if (notificationPermissionRequested.compareAndSet(false, true)) {
                    requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
                    return;
                }
                Log.d(TAG, "POST_NOTIFICATIONS not granted; degrading notifyApproval gracefully");
                call.resolve();
                return;
            }
        }

        postApprovalNotification(call);
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            postApprovalNotification(call);
        } else {
            Log.d(TAG, "POST_NOTIFICATIONS denied by user; degrading notifyApproval gracefully");
            call.resolve();
        }
    }

    private void postApprovalNotification(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.resolve();
            return;
        }
        String title = call.getString("title", "AGY 待审批");
        String body = call.getString("body", "桌面端有新的审批请求等待处理");
        String sessionId = call.getString("sessionId");
        Integer count = call.getInt("count", 1);

        try {
            Intent launchIntent = new Intent(context, MainActivity.class);
            launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            if (sessionId != null && !sessionId.isEmpty()) {
                launchIntent.putExtra("sessionId", sessionId);
            }

            int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pendingIntent =
                    PendingIntent.getActivity(context, 0, launchIntent, pendingFlags);

            NotificationCompat.Builder builder = new NotificationCompat.Builder(
                    context,
                    APPROVAL_CHANNEL_ID
            )
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle(title != null ? title : "AGY 待审批")
                    .setContentText(body != null ? body : "桌面端有新的审批请求等待处理")
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                    .setAutoCancel(true)
                    .setContentIntent(pendingIntent);

            if (count != null && count > 0) {
                builder.setNumber(count);
            }

            int notificationId =
                    (sessionId != null && !sessionId.isEmpty())
                            ? ("agy-approval-" + sessionId).hashCode()
                            : 39393;
            NotificationManagerCompat.from(context).notify(notificationId, builder.build());
        } catch (SecurityException secErr) {
            Log.w(TAG, "Notification permission rejected at runtime", secErr);
        } catch (Exception err) {
            Log.w(TAG, "Failed to post approval notification", err);
        }

        call.resolve();
    }

    // ==================== Android 16 Live Updates (OPPO ColorOS 16 Fluid Cloud) ====================

    @PluginMethod
    public void updateLiveActivity(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("reason", "context_unavailable");
            call.resolve(res);
            return;
        }

        AgyLiveUpdateService.ensureLiveChannel(context);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            int granted = ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.POST_NOTIFICATIONS
            );
            if (granted != PackageManager.PERMISSION_GRANTED) {
                boolean requestPerm = Boolean.TRUE.equals(call.getBoolean("requestPermission", false));
                if (requestPerm && notificationPermissionRequested.compareAndSet(false, true)) {
                    requestPermissionForAlias("notifications", call, "liveActivityPermissionCallback");
                    return;
                }
                JSObject res = new JSObject();
                res.put("ok", false);
                res.put("reason", "notification_permission_denied");
                res.put("promotedSupported", Build.VERSION.SDK_INT >= 36);
                res.put("canPostPromoted", AgyLiveUpdateService.canPostPromotedNotifications(context));
                call.resolve(res);
                return;
            }
        }

        dispatchLiveActivityCall(call, context);
    }

    @PermissionCallback
    private void liveActivityPermissionCallback(PluginCall call) {
        Context context = getContext();
        if (context != null && getPermissionState("notifications") == PermissionState.GRANTED) {
            dispatchLiveActivityCall(call, context);
        } else {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("reason", "notification_permission_denied");
            call.resolve(res);
        }
    }

    private void dispatchLiveActivityCall(PluginCall call, Context context) {
        AgyLiveUpdateService.LivePayload payload = new AgyLiveUpdateService.LivePayload();
        payload.phase = call.getString("phase", "running");
        payload.title = call.getString("title", "AGY Remote");
        payload.subtitle = call.getString("subtitle", "AI 任务运行中");
        payload.shortText = call.getString("shortText", "");
        payload.sessionId = call.getString("sessionId");
        payload.tab = call.getString("tab", "chat");

        Integer progressVal = call.getInt("progress", 35);
        payload.progress = progressVal != null ? Math.max(0, Math.min(100, progressVal)) : 35;
        payload.indeterminate = Boolean.TRUE.equals(call.getBoolean("indeterminate", false));
        payload.keepAlive = Boolean.TRUE.equals(call.getBoolean("keepAlive", true));

        Long startedAtVal = call.getLong("startedAt");
        payload.startedAtMs = startedAtVal != null && startedAtVal > 0L ? startedAtVal : 0L;

        Long autoDismissVal = call.getLong("autoDismissMs");
        payload.autoDismissMs = autoDismissVal != null && autoDismissVal > 0L ? autoDismissVal : 0L;

        AgyLiveUpdateService.dispatchUpdate(context, payload);

        JSObject res = new JSObject();
        res.put("ok", true);
        res.put("apiLevel", Build.VERSION.SDK_INT);
        res.put("promotedSupported", Build.VERSION.SDK_INT >= 36);
        res.put("canPostPromoted", AgyLiveUpdateService.canPostPromotedNotifications(context));
        res.put("foregroundActive", AgyLiveUpdateService.isServiceRunning());
        call.resolve(res);
    }

    @PluginMethod
    public void dismissLiveActivity(PluginCall call) {
        Context context = getContext();
        if (context != null) {
            AgyLiveUpdateService.dispatchDismiss(context);
        }
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void getLiveActivityStatus(PluginCall call) {
        Context context = getContext();
        JSObject res = new JSObject();
        int apiLevel = Build.VERSION.SDK_INT;
        boolean notificationsAllowed = true;
        if (context != null) {
            if (apiLevel >= Build.VERSION_CODES.TIRAMISU) {
                notificationsAllowed =
                        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                                == PackageManager.PERMISSION_GRANTED;
            }
            notificationsAllowed =
                    notificationsAllowed && NotificationManagerCompat.from(context).areNotificationsEnabled();
        }
        boolean promotedSupported = apiLevel >= 36;
        boolean canPostPromoted =
                promotedSupported && context != null && AgyLiveUpdateService.canPostPromotedNotifications(context);

        res.put("supported", true);
        res.put("apiLevel", apiLevel);
        res.put("promotedSupported", promotedSupported);
        res.put("canPostNotifications", notificationsAllowed);
        res.put("canPostPromoted", canPostPromoted);
        res.put("active", AgyLiveUpdateService.isNotificationActive());
        res.put("foregroundActive", AgyLiveUpdateService.isServiceRunning());
        res.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
        res.put("model", Build.MODEL != null ? Build.MODEL : "");
        call.resolve(res);
    }

    @PluginMethod
    public void openLiveActivitySettings(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            JSObject res = new JSObject();
            res.put("opened", false);
            call.resolve(res);
            return;
        }
        final String pkg = context.getPackageName();
        mainHandler.post(() -> {
            boolean opened = false;
            if (Build.VERSION.SDK_INT >= 36) {
                try {
                    Intent promotedIntent = new Intent("android.settings.MANAGE_APP_PROMOTED_NOTIFICATIONS");
                    promotedIntent.putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
                    promotedIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(promotedIntent);
                    opened = true;
                } catch (Exception err) {
                    Log.d(TAG, "Promoted notifications settings intent unavailable, falling back", err);
                }
            }
            if (!opened) {
                try {
                    Intent notifIntent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                    notifIntent.putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
                    notifIntent.putExtra("app_package", pkg);
                    notifIntent.putExtra("app_uid", context.getApplicationInfo().uid);
                    notifIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(notifIntent);
                    opened = true;
                } catch (Exception err) {
                    Log.w(TAG, "ACTION_APP_NOTIFICATION_SETTINGS failed, trying app details", err);
                }
            }
            if (!opened) {
                try {
                    Intent detailsIntent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    detailsIntent.setData(Uri.fromParts("package", pkg, null));
                    detailsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(detailsIntent);
                    opened = true;
                } catch (Exception err) {
                    Log.w(TAG, "Failed to open Android notification settings", err);
                }
            }
            JSObject res = new JSObject();
            res.put("opened", opened);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void writeClipboard(PluginCall call) {
        final String text = call.getString("text", "");
        mainHandler.post(() -> {
            JSObject result = new JSObject();
            Context context = getContext();
            if (context == null) {
                result.put("ok", false);
                call.resolve(result);
                return;
            }
            try {
                ClipboardManager clipboard =
                        (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard == null) {
                    result.put("ok", false);
                    call.resolve(result);
                    return;
                }
                clipboard.setPrimaryClip(
                        ClipData.newPlainText("AGY Remote", text != null ? text : "")
                );
                result.put("ok", true);
                call.resolve(result);
            } catch (Exception err) {
                Log.w(TAG, "writeClipboard failed", err);
                result.put("ok", false);
                call.resolve(result);
            }
        });
    }

    @PluginMethod
    public void haptic(PluginCall call) {
        String style = call.getString("style", "light");
        performVibration(style != null ? style : "light");
        call.resolve();
    }

    @PluginMethod
    public void scanQrCode(PluginCall call) {
        // No bundled camera scanner activity; return structured fallback so UI guides paste/code entry.
        JSObject result = new JSObject();
        result.put("cancelled", true);
        result.put("reason", "camera_unavailable");
        call.resolve(result);
    }

    private void runSseLoop(SseSession session, String urlStr, JSObject headersObj) {
        HttpURLConnection conn = null;
        try {
            URL parsedUrl = new URL(urlStr);
            String protocol = parsedUrl.getProtocol().toLowerCase(Locale.ROOT);
            if (!"http".equals(protocol) && !"https".equals(protocol)) {
                emitSseError(session, "Unsupported SSE URL scheme: " + protocol, null);
                return;
            }

            conn = (HttpURLConnection) parsedUrl.openConnection();
            session.connection = conn;
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(SSE_CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(SSE_READ_TIMEOUT_MS);
            conn.setUseCaches(false);
            conn.setDoInput(true);
            conn.setRequestProperty("Accept", "text/event-stream");
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setRequestProperty("Connection", "keep-alive");

            boolean hasExplicitHost = applyHeaders(conn, headersObj);
            applyEmulatorHostRewriteIfNeeded(conn, parsedUrl, hasExplicitHost);

            if (session.closed.get()) {
                return;
            }

            int status = conn.getResponseCode();
            if (session.closed.get()) {
                return;
            }

            if (status < 200 || status >= 300) {
                String errText = "";
                try {
                    InputStream errStream = conn.getErrorStream();
                    if (errStream != null) {
                        errText = readStreamToUtf8(errStream);
                    }
                } catch (Exception ignored) {
                    // ignore
                }
                String msg = errText.trim().isEmpty()
                        ? ("SSE HTTP error " + status)
                        : errText.trim();
                emitSseError(session, msg, status);
                return;
            }

            JSObject openPayload = new JSObject();
            openPayload.put("id", session.id);
            notifyListeners("sseOpen", openPayload);

            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
            )) {
                String currentEvent = null;
                StringBuilder dataBuilder = new StringBuilder();
                String line;

                while (!session.closed.get() && (line = reader.readLine()) != null) {
                    if (line.isEmpty()) {
                        if (dataBuilder.length() > 0 || currentEvent != null) {
                            JSObject eventPayload = new JSObject();
                            eventPayload.put("id", session.id);
                            eventPayload.put(
                                    "event",
                                    (currentEvent != null && !currentEvent.isEmpty())
                                            ? currentEvent
                                            : "message"
                            );
                            eventPayload.put("data", dataBuilder.toString());
                            if (!session.closed.get()) {
                                notifyListeners("sseEvent", eventPayload);
                            }
                            currentEvent = null;
                            dataBuilder.setLength(0);
                        }
                        continue;
                    }

                    if (line.startsWith(":")) {
                        // Forward SSE comment keep-alive frames (e.g. ": ping", ": relay-connected")
                        // so JS SseManager resets its liveness watchdog.
                        if (!session.closed.get()) {
                            JSObject heartbeatPayload = new JSObject();
                            heartbeatPayload.put("id", session.id);
                            heartbeatPayload.put("event", "heartbeat");
                            heartbeatPayload.put("data", line.substring(1).trim());
                            notifyListeners("sseEvent", heartbeatPayload);
                        }
                        continue;
                    }

                    int colonIdx = line.indexOf(':');
                    String field = colonIdx >= 0 ? line.substring(0, colonIdx) : line;
                    String value = colonIdx >= 0 ? line.substring(colonIdx + 1) : "";
                    if (value.startsWith(" ")) {
                        value = value.substring(1);
                    }

                    if ("event".equals(field)) {
                        currentEvent = value;
                    } else if ("data".equals(field)) {
                        if (dataBuilder.length() > 0) {
                            dataBuilder.append('\n');
                        }
                        dataBuilder.append(value);
                    }
                }
            }

            if (!session.closed.get()) {
                emitSseError(session, "SSE stream closed by host", null);
            }
        } catch (Exception err) {
            if (!session.closed.get()) {
                String msg = err.getMessage();
                emitSseError(
                        session,
                        msg != null && !msg.trim().isEmpty() ? msg : err.getClass().getSimpleName(),
                        null
                );
            }
        } finally {
            sseSessions.remove(session.id, session);
            session.close();
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                    // ignore
                }
            }
        }
    }

    private void emitSseError(SseSession session, String message, Integer status) {
        if (session.closed.get()) {
            return;
        }
        JSObject payload = new JSObject();
        payload.put("id", session.id);
        payload.put("message", message != null ? message : "Native SSE error");
        if (status != null) {
            payload.put("status", status);
        }
        notifyListeners("sseError", payload);
    }

    private static String normalizeMethod(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return "GET";
        }
        return raw.trim().toUpperCase(Locale.ROOT);
    }

    private static boolean applyHeaders(HttpURLConnection conn, JSObject headersObj) {
        boolean hasExplicitHost = false;
        if (headersObj == null) {
            return false;
        }
        Iterator<String> keys = headersObj.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (key == null || key.trim().isEmpty()) {
                continue;
            }
            String value = headersObj.getString(key);
            if (value == null) {
                continue;
            }
            String trimmedKey = key.trim();
            if ("host".equalsIgnoreCase(trimmedKey)) {
                hasExplicitHost = true;
            }
            conn.setRequestProperty(trimmedKey, value);
        }
        return hasExplicitHost;
    }

    /**
     * Android emulators (including MuMu) route host loopback via 10.0.2.2, which is not listed in
     * the desktop host's network interfaces. Rewriting the Host header to 127.0.0.1:<port> allows
     * lanWebUiServer's DNS-rebinding Host allowlist to accept local emulator requests cleanly.
     */
    private static void applyEmulatorHostRewriteIfNeeded(
            HttpURLConnection conn,
            URL parsedUrl,
            boolean hasExplicitHost
    ) {
        if (hasExplicitHost) {
            return;
        }
        String host = parsedUrl.getHost();
        if ("10.0.2.2".equals(host)) {
            int port = parsedUrl.getPort();
            String rewrittenHost = port > 0 ? ("127.0.0.1:" + port) : "127.0.0.1";
            conn.setRequestProperty("Host", rewrittenHost);
        }
    }

    private static JSObject extractResponseHeaders(HttpURLConnection conn) {
        JSObject headers = new JSObject();
        Map<String, List<String>> rawHeaders = conn.getHeaderFields();
        if (rawHeaders == null) {
            return headers;
        }
        for (Map.Entry<String, List<String>> entry : rawHeaders.entrySet()) {
            String key = entry.getKey();
            if (key == null || key.trim().isEmpty()) {
                continue;
            }
            List<String> values = entry.getValue();
            if (values == null || values.isEmpty()) {
                continue;
            }
            StringBuilder joined = new StringBuilder();
            for (int i = 0; i < values.size(); i++) {
                if (i > 0) {
                    joined.append(", ");
                }
                joined.append(values.get(i));
            }
            headers.put(key.toLowerCase(Locale.ROOT), joined.toString());
        }
        return headers;
    }

    private static String readStreamToUtf8(InputStream stream) throws IOException {
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int len;
            while ((len = in.read(buffer)) != -1) {
                out.write(buffer, 0, len);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        Context context = getContext();
        if (context == null) {
            return;
        }
        try {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager == null) {
                return;
            }
            NotificationChannel existing = manager.getNotificationChannel(APPROVAL_CHANNEL_ID);
            if (existing != null) {
                return;
            }
            NotificationChannel channel = new NotificationChannel(
                    APPROVAL_CHANNEL_ID,
                    "AGY 远程审批提醒",
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("桌面端权限、计划或提问待审批时的即时本地通知");
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
        } catch (Exception err) {
            Log.w(TAG, "Failed to initialize notification channel", err);
        }
    }

    private void performVibration(String style) {
        Context context = getContext();
        if (context == null) {
            return;
        }
        try {
            Vibrator vibrator = resolveVibrator(context);
            if (vibrator == null || !vibrator.hasVibrator()) {
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                VibrationEffect effect;
                switch (style) {
                    case "medium":
                        effect = VibrationEffect.createOneShot(24, VibrationEffect.DEFAULT_AMPLITUDE);
                        break;
                    case "heavy":
                        effect = VibrationEffect.createOneShot(40, VibrationEffect.DEFAULT_AMPLITUDE);
                        break;
                    case "success":
                        effect = VibrationEffect.createWaveform(new long[]{0, 14, 30, 18}, -1);
                        break;
                    case "warning":
                        effect = VibrationEffect.createWaveform(new long[]{0, 22, 40, 22}, -1);
                        break;
                    case "error":
                        effect = VibrationEffect.createWaveform(new long[]{0, 35, 35, 35}, -1);
                        break;
                    case "light":
                    default:
                        effect = VibrationEffect.createOneShot(12, VibrationEffect.DEFAULT_AMPLITUDE);
                        break;
                }
                vibrator.vibrate(effect);
            } else {
                long durationMs = "heavy".equals(style) ? 40 : ("medium".equals(style) ? 24 : 14);
                //noinspection deprecation
                vibrator.vibrate(durationMs);
            }
        } catch (Exception ignored) {
            // Silently ignore on emulators or devices without vibrator support
        }
    }

    private static Vibrator resolveVibrator(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager manager =
                    (VibratorManager) context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            return manager != null ? manager.getDefaultVibrator() : null;
        }
        //noinspection deprecation
        return (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
    }

    // ==================== Voice Audio Capture (16kHz Mono PCM-16 WAV) ====================

    @PluginMethod
    public void startAudioCapture(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "audioCapturePermissionCallback");
            return;
        }
        beginAudioCapture(call);
    }

    @PermissionCallback
    private void audioCapturePermissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            beginAudioCapture(call);
        } else {
            call.reject("未授予麦克风录音权限，请在系统设置中允许 AGY Remote 使用麦克风");
        }
    }

    private void beginAudioCapture(PluginCall call) {
        Integer requestedMax = call.getInt("maxDurationMs", MAX_VOICE_CAPTURE_MS);
        final int maxDurationMs = Math.max(
                1_000,
                Math.min(requestedMax != null ? requestedMax : MAX_VOICE_CAPTURE_MS, MAX_VOICE_CAPTURE_MS)
        );
        stopAudioCaptureInternal(true);

        int minBuf = AudioRecord.getMinBufferSize(
                VOICE_SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
        );
        if (minBuf <= 0) {
            call.reject("当前设备不支持 16kHz PCM 麦克风采集");
            return;
        }
        final int bufferSize = Math.max(minBuf * 2, 4096);

        AudioRecord recorder = null;
        try {
            recorder = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    VOICE_SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufferSize
            );
            if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                recorder.release();
                recorder = new AudioRecord(
                        MediaRecorder.AudioSource.MIC,
                        VOICE_SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufferSize
                );
            }
            if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                recorder.release();
                call.reject("无法初始化麦克风录音器");
                return;
            }
            recorder.startRecording();
        } catch (SecurityException secErr) {
            if (recorder != null) {
                try {
                    recorder.release();
                } catch (Exception ignored) {
                    // ignore
                }
            }
            call.reject("未授予麦克风录音权限", secErr);
            return;
        } catch (Exception err) {
            if (recorder != null) {
                try {
                    recorder.release();
                } catch (Exception ignored) {
                    // ignore
                }
            }
            call.reject("启动麦克风录音失败: " + err.getMessage(), err);
            return;
        }

        final AudioRecord activeRec = recorder;
        final ByteArrayOutputStream pcmOut = new ByteArrayOutputStream();
        synchronized (audioLock) {
            this.activeAudioRecord = activeRec;
            this.audioPcmBuffer = pcmOut;
            this.audioCaptureStartMs = System.currentTimeMillis();
            this.audioCapturing.set(true);
        }

        Thread worker = new Thread(() -> {
            byte[] buf = new byte[2048];
            long lastEmitMs = 0L;
            while (audioCapturing.get()) {
                int read = activeRec.read(buf, 0, buf.length);
                if (read > 0) {
                    synchronized (audioLock) {
                        if (audioPcmBuffer == pcmOut) {
                            pcmOut.write(buf, 0, read);
                        }
                    }
                    long now = System.currentTimeMillis();
                    long elapsed = Math.max(0L, now - audioCaptureStartMs);
                    if (elapsed >= maxDurationMs) {
                        audioCapturing.set(false);
                        try {
                            if (activeRec.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                                activeRec.stop();
                            }
                        } catch (Exception ignored) {
                            // ignore
                        }
                        double rms = computePcm16Rms(buf, read);
                        double level = Math.min(1.0, Math.pow(rms * 5.5, 0.72));
                        JSObject finalPayload = new JSObject();
                        finalPayload.put("level", level);
                        finalPayload.put("durationMs", maxDurationMs);
                        notifyListeners("voiceLevel", finalPayload);
                        break;
                    }
                    if (now - lastEmitMs >= 80L) {
                        lastEmitMs = now;
                        double rms = computePcm16Rms(buf, read);
                        double level = Math.min(1.0, Math.pow(rms * 5.5, 0.72));
                        JSObject payload = new JSObject();
                        payload.put("level", level);
                        payload.put("durationMs", elapsed);
                        notifyListeners("voiceLevel", payload);
                    }
                } else if (read < 0) {
                    break;
                }
            }
        }, "agy-voice-capture");
        synchronized (audioLock) {
            this.audioCaptureThread = worker;
        }
        worker.start();
        call.resolve();
    }

    @PluginMethod
    public void stopAudioCapture(PluginCall call) {
        boolean cancel = Boolean.TRUE.equals(call.getBoolean("cancel", false));
        JSObject result = stopAudioCaptureInternal(cancel);
        call.resolve(result);
    }

    private JSObject stopAudioCaptureInternal(boolean cancel) {
        audioCapturing.set(false);
        AudioRecord rec;
        Thread worker;
        ByteArrayOutputStream pcmOut;
        long startedAt;
        synchronized (audioLock) {
            rec = this.activeAudioRecord;
            worker = this.audioCaptureThread;
            pcmOut = this.audioPcmBuffer;
            startedAt = this.audioCaptureStartMs;
            this.activeAudioRecord = null;
            this.audioCaptureThread = null;
            this.audioPcmBuffer = null;
            this.audioCaptureStartMs = 0L;
        }
        // Order matters: stop() unblocks activeRec.read(), then join() worker, then release()
        if (rec != null) {
            try {
                if (rec.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                    rec.stop();
                }
            } catch (Exception ignored) {
                // ignore
            }
        }
        if (worker != null && worker != Thread.currentThread()) {
            try {
                worker.join(600);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
        if (rec != null) {
            try {
                rec.release();
            } catch (Exception ignored) {
                // ignore
            }
        }

        long durationMs = startedAt > 0 ? Math.max(0L, System.currentTimeMillis() - startedAt) : 0L;
        JSObject out = new JSObject();
        out.put("durationMs", durationMs);
        if (cancel || pcmOut == null || pcmOut.size() == 0) {
            out.put("cancelled", true);
            return out;
        }

        byte[] rawPcm = pcmOut.toByteArray();
        byte[] wavBytes = wrapPcm16AsWav(rawPcm, VOICE_SAMPLE_RATE);
        out.put("audioBase64", Base64.encodeToString(wavBytes, Base64.NO_WRAP));
        out.put("mimeType", "audio/wav");
        out.put("cancelled", false);
        return out;
    }

    private static double computePcm16Rms(byte[] buf, int length) {
        int samples = length / 2;
        if (samples <= 0) {
            return 0.0;
        }
        double sumSq = 0.0;
        for (int i = 0; i + 1 < length; i += 2) {
            short sample = (short) ((buf[i] & 0xff) | (buf[i + 1] << 8));
            double norm = sample / 32768.0;
            sumSq += norm * norm;
        }
        return Math.sqrt(sumSq / samples);
    }

    private static byte[] wrapPcm16AsWav(byte[] pcmData, int sampleRate) {
        int dataSize = pcmData.length;
        int byteRate = sampleRate * 2;
        ByteBuffer header = ByteBuffer.allocate(44 + dataSize).order(ByteOrder.LITTLE_ENDIAN);
        header.put(new byte[]{'R', 'I', 'F', 'F'});
        header.putInt(36 + dataSize);
        header.put(new byte[]{'W', 'A', 'V', 'E'});
        header.put(new byte[]{'f', 'm', 't', ' '});
        header.putInt(16);
        header.putShort((short) 1); // PCM
        header.putShort((short) 1); // Mono
        header.putInt(sampleRate);
        header.putInt(byteRate);
        header.putShort((short) 2); // Block align
        header.putShort((short) 16); // Bits per sample
        header.put(new byte[]{'d', 'a', 't', 'a'});
        header.putInt(dataSize);
        header.put(pcmData);
        return header.array();
    }

    // ==================== On-Device SpeechRecognizer ====================

    @PluginMethod
    public void startNativeSpeechRecognition(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "speechRecognitionPermissionCallback");
            return;
        }
        beginNativeSpeechRecognition(call);
    }

    @PermissionCallback
    private void speechRecognitionPermissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            beginNativeSpeechRecognition(call);
        } else {
            call.reject("未授予麦克风权限");
        }
    }

    private void beginNativeSpeechRecognition(PluginCall call) {
        final String rawLang = call.getString("language", "");
        mainHandler.post(() -> {
            Context ctx = getContext();
            if (ctx == null || !SpeechRecognizer.isRecognitionAvailable(ctx)) {
                call.reject("本机未安装系统语音识别服务，请切换为「桌面端高精度引擎」");
                return;
            }
            destroySpeechRecognizerOnMain();
            latestSpeechText = "";
            try {
                final SpeechRecognizer recognizer = SpeechRecognizer.createSpeechRecognizer(ctx);
                recognizer.setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle params) {}
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float rmsdB) {}
                    @Override public void onBufferReceived(byte[] buffer) {}
                    @Override public void onEndOfSpeech() {}

                    @Override
                    public void onError(int error) {
                        if (speechRecognizer != recognizer) {
                            return;
                        }
                        JSObject errObj = new JSObject();
                        errObj.put("message", "系统语音识别失败 (code=" + error + ")，可改用桌面端高精度引擎");
                        notifyListeners("speechError", errObj);
                        destroySpeechRecognizerOnMain();
                    }

                    @Override
                    public void onResults(Bundle results) {
                        if (speechRecognizer != recognizer) {
                            return;
                        }
                        ArrayList<String> matches =
                                results != null ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                        String text = (matches != null && !matches.isEmpty()) ? matches.get(0) : latestSpeechText;
                        latestSpeechText = text != null ? text : "";
                        JSObject out = new JSObject();
                        out.put("text", latestSpeechText);
                        notifyListeners("speechResult", out);
                        destroySpeechRecognizerOnMain();
                    }

                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        if (speechRecognizer != recognizer) {
                            return;
                        }
                        ArrayList<String> matches =
                                partialResults != null ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                        if (matches != null && !matches.isEmpty() && matches.get(0) != null) {
                            latestSpeechText = matches.get(0);
                            JSObject out = new JSObject();
                            out.put("text", latestSpeechText);
                            notifyListeners("speechPartial", out);
                        }
                    }

                    @Override public void onEvent(int eventType, Bundle params) {}
                });

                Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                if (rawLang != null && !rawLang.trim().isEmpty() && !"auto".equalsIgnoreCase(rawLang.trim())) {
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, rawLang.trim());
                }
                this.speechRecognizer = recognizer;
                recognizer.startListening(intent);
                call.resolve();
            } catch (Exception err) {
                destroySpeechRecognizerOnMain();
                call.reject("启动系统语音识别失败: " + err.getMessage(), err);
            }
        });
    }

    @PluginMethod
    public void stopNativeSpeechRecognition(PluginCall call) {
        final boolean cancel = Boolean.TRUE.equals(call.getBoolean("cancel", false));
        mainHandler.post(() -> {
            String captured = cancel ? "" : latestSpeechText;
            destroySpeechRecognizerOnMain();
            JSObject out = new JSObject();
            out.put("text", captured != null ? captured : "");
            call.resolve(out);
        });
    }

    private void destroySpeechRecognizerOnMain() {
        SpeechRecognizer rec = this.speechRecognizer;
        this.speechRecognizer = null;
        if (rec != null) {
            try {
                rec.cancel();
                rec.destroy();
            } catch (Exception ignored) {
                // ignore
            }
        }
    }

    // ==================== Native Text-to-Speech ====================

    @PluginMethod
    public void speakText(PluginCall call) {
        final String text = call.getString("text", "");
        if (text == null || text.trim().isEmpty()) {
            call.resolve();
            return;
        }
        final String lang = call.getString("language", "auto");
        Double rateVal = call.getDouble("rate", 1.05);
        final float rate = rateVal != null ? (float) Math.max(0.7, Math.min(1.6, rateVal)) : 1.05f;

        mainHandler.post(() -> {
            Context ctx = getContext();
            if (ctx == null) {
                call.reject("Context unavailable");
                return;
            }
            if (textToSpeech == null) {
                pendingTtsText = text;
                pendingTtsLanguage = lang;
                pendingTtsRate = rate;
                textToSpeech = new TextToSpeech(ctx.getApplicationContext(), status -> {
                    if (status == TextToSpeech.SUCCESS) {
                        ttsReady.set(true);
                        TextToSpeech active = textToSpeech;
                        if (active != null) {
                            active.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                                @Override
                                public void onStart(String utteranceId) {
                                    if (utteranceId != null && utteranceId.equals(activeTtsUtteranceId)) {
                                        emitTtsState(true, false);
                                    }
                                }

                                @Override
                                public void onDone(String utteranceId) {
                                    if (utteranceId != null && utteranceId.equals(activeTtsUtteranceId)) {
                                        activeTtsUtteranceId = null;
                                        emitTtsState(false, false);
                                    }
                                }

                                @Override
                                public void onStop(String utteranceId, boolean interrupted) {
                                    if (utteranceId != null && utteranceId.equals(activeTtsUtteranceId)) {
                                        activeTtsUtteranceId = null;
                                        emitTtsState(false, false);
                                    }
                                }

                                @Override
                                public void onError(String utteranceId) {
                                    if (utteranceId != null && utteranceId.equals(activeTtsUtteranceId)) {
                                        activeTtsUtteranceId = null;
                                        emitTtsState(false, true);
                                    }
                                }

                                @Override
                                public void onError(String utteranceId, int errorCode) {
                                    if (utteranceId != null && utteranceId.equals(activeTtsUtteranceId)) {
                                        activeTtsUtteranceId = null;
                                        emitTtsState(false, true);
                                    }
                                }
                            });
                            String queued = pendingTtsText;
                            pendingTtsText = null;
                            if (queued != null && !queued.isEmpty()) {
                                speakOnReadyTts(active, queued, pendingTtsLanguage, pendingTtsRate);
                            }
                        }
                    } else {
                        ttsReady.set(false);
                        pendingTtsText = null;
                        activeTtsUtteranceId = null;
                        TextToSpeech failed = textToSpeech;
                        textToSpeech = null;
                        if (failed != null) {
                            try {
                                failed.shutdown();
                            } catch (Exception ignored) {
                                // ignore
                            }
                        }
                        emitTtsState(false, true);
                    }
                });
                call.resolve();
                return;
            }
            if (ttsReady.get()) {
                speakOnReadyTts(textToSpeech, text, lang, rate);
            } else {
                pendingTtsText = text;
                pendingTtsLanguage = lang;
                pendingTtsRate = rate;
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void stopSpeak(PluginCall call) {
        mainHandler.post(() -> {
            pendingTtsText = null;
            activeTtsUtteranceId = null;
            TextToSpeech tts = this.textToSpeech;
            if (tts != null) {
                try {
                    tts.stop();
                } catch (Exception ignored) {
                    // ignore
                }
            }
            emitTtsState(false, false);
            call.resolve();
        });
    }

    private void speakOnReadyTts(TextToSpeech tts, String text, String lang, float rate) {
        try {
            Locale targetLocale;
            if (lang != null && !lang.trim().isEmpty() && !"auto".equalsIgnoreCase(lang.trim())) {
                targetLocale = Locale.forLanguageTag(lang.trim());
            } else {
                boolean hasCjk = text.matches("(?s).*[\\u4e00-\\u9fa5].*");
                targetLocale = hasCjk ? Locale.SIMPLIFIED_CHINESE : Locale.US;
            }
            tts.setLanguage(targetLocale);
            tts.setSpeechRate(rate);
            String utteranceId = "agy_tts_" + System.currentTimeMillis();
            activeTtsUtteranceId = utteranceId;
            int speakStatus = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId);
            if (speakStatus != TextToSpeech.SUCCESS) {
                activeTtsUtteranceId = null;
                emitTtsState(false, true);
            }
        } catch (Exception err) {
            Log.w(TAG, "Failed to speak text", err);
            activeTtsUtteranceId = null;
            emitTtsState(false, true);
        }
    }

    private void emitTtsState(boolean speaking, boolean failed) {
        JSObject obj = new JSObject();
        obj.put("speaking", speaking);
        if (failed) {
            obj.put("failed", true);
        }
        notifyListeners("ttsState", obj);
    }

    @PluginMethod
    public void exportTextFile(PluginCall call) {
        String rawName = call.getString("filename", "session.md");
        String content = call.getString("content");
        String mimeType = call.getString("mimeType", "text/markdown");
        if (content == null) {
            call.reject("Missing content");
            return;
        }
        String cleaned = rawName == null ? "" : rawName.replaceAll("[/\\\\:*?\"<>|\\r\\n\\t]+", "-").trim();
        while (cleaned.startsWith(".")) {
            cleaned = cleaned.substring(1);
        }
        String safeName = cleaned.isEmpty() ? "session.md" : cleaned.substring(0, Math.min(cleaned.length(), 80));
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);

        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Android context unavailable");
            return;
        }

        try {
            String location;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType != null && !mimeType.isEmpty() ? mimeType : "text/markdown");
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/AGY-Remote");
                values.put(MediaStore.Downloads.IS_PENDING, 1);

                ContentResolver resolver = ctx.getContentResolver();
                Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (itemUri == null) {
                    call.reject("Failed to create download entry");
                    return;
                }
                try {
                    try (OutputStream out = resolver.openOutputStream(itemUri)) {
                        if (out == null) {
                            resolver.delete(itemUri, null, null);
                            call.reject("Failed to open download output stream");
                            return;
                        }
                        out.write(bytes);
                        out.flush();
                    }
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(itemUri, done, null, null);
                } catch (Exception writeErr) {
                    try {
                        resolver.delete(itemUri, null, null);
                    } catch (Exception ignored) {
                        // ignore cleanup failure
                    }
                    throw writeErr;
                }
                location = "文件管理 › Download › AGY-Remote › " + safeName;
            } else {
                File baseDir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
                if (baseDir == null) {
                    baseDir = ctx.getFilesDir();
                }
                File exportsDir = new File(baseDir, "Exports");
                if (!exportsDir.exists() && !exportsDir.mkdirs()) {
                    call.reject("Failed to create Exports directory");
                    return;
                }
                File target = new File(exportsDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(target)) {
                    fos.write(bytes);
                    fos.flush();
                }
                location = target.getAbsolutePath();
            }

            JSObject res = new JSObject();
            res.put("saved", true);
            res.put("shared", false);
            res.put("cancelled", false);
            res.put("filename", safeName);
            res.put("location", location);
            call.resolve(res);
        } catch (Exception err) {
            Log.e(TAG, "exportTextFile failed", err);
            call.reject("Failed to export file: " + err.getMessage());
        }
    }
}
