package com.agydesktop.mobile;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "AgyNative")
public class AgyNativePlugin extends Plugin {
    private static final String TAG = "AgyNativePlugin";
    private static final String APPROVAL_CHANNEL_ID = "agy_approvals";
    private static final int DEFAULT_FETCH_TIMEOUT_MS = 15_000;
    private static final int SSE_CONNECT_TIMEOUT_MS = 15_000;
    private static final int SSE_READ_TIMEOUT_MS = 70_000;

    private final ExecutorService httpExecutor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, SseSession> sseSessions = new ConcurrentHashMap<>();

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
    }

    @Override
    protected void handleOnDestroy() {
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
        String title = call.getString("title", "AGY 待审批");
        String body = call.getString("body", "桌面端有新的审批请求等待处理");
        String sessionId = call.getString("sessionId");
        Integer count = call.getInt("count", 1);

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
                Log.d(TAG, "POST_NOTIFICATIONS not granted; degrading notifyApproval gracefully");
                call.resolve();
                return;
            }
        }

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
                        // Heartbeat comment frame (e.g. ": ping")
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
}
