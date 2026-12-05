import { isSameOriginUrl } from "@agy-desktop/client-runtime";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor, type PluginListenerHandle, registerPlugin } from "@capacitor/core";
import type {
  LiveActivityStatusResult,
  LiveActivityUpdateOptions,
  LiveActivityUpdateResult,
} from "../types/mobile.ts";
import {
  MAX_VOICE_CAPTURE_MS,
  MobileWebPcmRecorder,
  sanitizeTextForSpeech,
  speakWithWebSynthesis,
  stopWebSynthesis,
  WebSpeechRecognizerController,
} from "./voiceService.ts";

export interface NativeFetchRequest {
  url: string;
  method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT" | "HEAD";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface NativeFetchResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface NativeSseStartOptions {
  id: string;
  url: string;
  headers?: Record<string, string>;
}

export interface NativeSseStopOptions {
  id: string;
}

export interface NativeSseOpenPayload {
  id: string;
}

export interface NativeSseEventPayload {
  id: string;
  event: string;
  data: string;
}

export interface NativeSseErrorPayload {
  id: string;
  message: string;
  status?: number;
}

export interface NotifyApprovalOptions {
  title: string;
  body: string;
  sessionId?: string;
  count?: number;
}

export type HapticStyle = "light" | "medium" | "heavy" | "success" | "warning" | "error";

export interface HapticOptions {
  style: HapticStyle;
}

export interface ScanQrCodeResult {
  content?: string;
  cancelled?: boolean;
  reason?: string;
}

export interface AudioCaptureStartOptions {
  maxDurationMs?: number;
}

export interface AudioCaptureStopOptions {
  cancel?: boolean;
}

export interface AudioCaptureStopResult {
  audioBase64?: string;
  mimeType?: string;
  durationMs?: number;
  cancelled?: boolean;
}

export interface VoiceLevelPayload {
  level: number;
  durationMs: number;
}

export interface SpeechRecognitionStartOptions {
  language?: string;
}

export interface SpeechTextPayload {
  text: string;
}

export interface SpeechErrorPayload {
  message: string;
}

export interface SpeakTextOptions {
  text: string;
  language?: string;
  rate?: number;
}

export interface TtsStatePayload {
  speaking: boolean;
  failed?: boolean;
}

export interface ExportTextFileOptions {
  filename: string;
  content: string;
  mimeType?: string;
}

export interface ExportTextFileResult {
  saved: boolean;
  shared?: boolean;
  cancelled?: boolean;
  filename: string;
  location?: string;
  fallback?: "web_share" | "browser_download";
}

export interface AudioCaptureSessionHandle {
  stop: (cancel?: boolean) => Promise<AudioCaptureStopResult>;
}

export interface SpeechRecognitionSessionHandle {
  stop: (cancel?: boolean) => Promise<string>;
}

/**
 * Native Capacitor plugin contract mirrored by Android `AgyNativePlugin.java`
 * and iOS `AgyNativePlugin.swift`.
 */
export interface AgyNativePlugin {
  nativeFetch(options: NativeFetchRequest): Promise<NativeFetchResponse>;
  startSse(options: NativeSseStartOptions): Promise<void>;
  stopSse(options: NativeSseStopOptions): Promise<void>;
  notifyApproval(options: NotifyApprovalOptions): Promise<void>;
  updateLiveActivity(options: LiveActivityUpdateOptions): Promise<LiveActivityUpdateResult>;
  dismissLiveActivity(): Promise<{ ok: boolean }>;
  getLiveActivityStatus(): Promise<LiveActivityStatusResult>;
  openLiveActivitySettings(): Promise<{ opened: boolean }>;
  haptic(options: HapticOptions): Promise<void>;
  scanQrCode(): Promise<ScanQrCodeResult>;
  startAudioCapture(options?: AudioCaptureStartOptions): Promise<void>;
  stopAudioCapture(options?: AudioCaptureStopOptions): Promise<AudioCaptureStopResult>;
  startNativeSpeechRecognition(options?: SpeechRecognitionStartOptions): Promise<void>;
  stopNativeSpeechRecognition(options?: { cancel?: boolean }): Promise<SpeechTextPayload>;
  speakText(options: SpeakTextOptions): Promise<void>;
  stopSpeak(): Promise<void>;
  exportTextFile(options: ExportTextFileOptions): Promise<ExportTextFileResult>;
  writeClipboard(options: { text: string }): Promise<{ ok: boolean }>;
  addListener(
    eventName: "sseOpen",
    listenerFunc: (payload: NativeSseOpenPayload) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "sseEvent",
    listenerFunc: (payload: NativeSseEventPayload) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "sseError",
    listenerFunc: (payload: NativeSseErrorPayload) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "voiceLevel",
    listenerFunc: (payload: VoiceLevelPayload) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "speechPartial",
    listenerFunc: (payload: SpeechTextPayload) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "speechResult",
    listenerFunc: (payload: SpeechTextPayload) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "speechError",
    listenerFunc: (payload: SpeechErrorPayload) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "ttsState",
    listenerFunc: (payload: TtsStatePayload) => void,
  ): Promise<PluginListenerHandle>;
}

export const AgyNative = registerPlugin<AgyNativePlugin>("AgyNative");

export interface SseSubscriptionHandle {
  close: () => Promise<void>;
}

export interface OpenSseOptions {
  id: string;
  url: string;
  headers?: Record<string, string>;
  onOpen: () => void;
  onEvent: (eventName: string, data: string) => void;
  onError: (message: string, status?: number) => void;
}

export type MobileRuntimePlatform = "ios" | "android" | "web";

export interface MobileBridge {
  readonly mode: "native" | "web";
  readonly platform?: MobileRuntimePlatform;
  fetch(request: NativeFetchRequest): Promise<NativeFetchResponse>;
  openSse(options: OpenSseOptions): Promise<SseSubscriptionHandle>;
  notifyApproval(options: NotifyApprovalOptions): Promise<void>;
  updateLiveActivity?: (options: LiveActivityUpdateOptions) => Promise<LiveActivityUpdateResult>;
  dismissLiveActivity?: () => Promise<void>;
  getLiveActivityStatus?: () => Promise<LiveActivityStatusResult>;
  openLiveActivitySettings?: () => Promise<boolean>;
  haptic(options: HapticOptions): Promise<void>;
  scanQrCode(): Promise<ScanQrCodeResult>;
  startAudioCapture?: (options?: {
    maxDurationMs?: number;
    onLevel?: (level: number, durationMs: number) => void;
    onAutoStop?: () => void;
  }) => Promise<AudioCaptureSessionHandle>;
  startSpeechRecognition?: (options: {
    language?: string;
    onPartial: (text: string) => void;
    onResult: (text: string) => void;
    onError: (message: string) => void;
  }) => Promise<SpeechRecognitionSessionHandle>;
  speakText?: (options: {
    text: string;
    language?: string;
    rate?: number;
    onStateChange?: (speaking: boolean) => void;
  }) => Promise<void>;
  stopSpeak?: () => Promise<void>;
  exportTextFile?: (options: ExportTextFileOptions) => Promise<ExportTextFileResult>;
  copyText?: (text: string) => Promise<boolean>;
  onAppResume(listener: () => void): () => void;
  onAppPause?: (listener: () => void) => () => void;
  onAppUrlOpen?: (listener: (url: string) => void) => () => void;
}

export function getMobilePlatform(): MobileRuntimePlatform {
  try {
    const raw = Capacitor.getPlatform();
    if (raw === "ios" || raw === "android") {
      return raw;
    }
  } catch {
    // ignore in non-Capacitor environments
  }
  return "web";
}

export function isNativeCapacitorRuntime(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("AgyNative");
  } catch {
    return false;
  }
}

function normalizeHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

async function copyTextWeb(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  if (typeof document === "undefined" || !document.body) {
    return false;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return Boolean(document.execCommand("copy"));
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

function createWebBridge(): MobileBridge {
  return {
    mode: "web",
    platform: "web",
    async fetch(request: NativeFetchRequest): Promise<NativeFetchResponse> {
      const controller = new AbortController();
      const timeoutMs = request.timeoutMs ?? 15_000;
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const sameOrigin = isSameOriginUrl(request.url);
        const res = await globalThis.fetch(request.url, {
          method: request.method,
          headers: request.headers,
          body: request.body,
          credentials: sameOrigin ? "include" : "omit",
          signal: controller.signal,
        });
        const body = await res.text();
        return {
          status: res.status,
          headers: normalizeHeaders(res.headers),
          body,
        };
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          throw new Error(`Request timed out after ${timeoutMs}ms`);
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    },

    async openSse(options: OpenSseOptions): Promise<SseSubscriptionHandle> {
      const EventSourceCtor = globalThis.EventSource;
      if (typeof EventSourceCtor !== "function") {
        queueMicrotask(() => {
          options.onError("EventSource is not available in this runtime");
        });
        return {
          close: async () => {},
        };
      }

      const sameOrigin = isSameOriginUrl(options.url);
      const es = new EventSourceCtor(options.url, { withCredentials: sameOrigin });
      let closed = false;

      const handleOpen = () => {
        if (closed) return;
        options.onOpen();
      };
      const handleAgy = (ev: Event) => {
        if (closed) return;
        const data = (ev as MessageEvent<string>).data;
        options.onEvent("agy", typeof data === "string" ? data : String(data ?? ""));
      };
      const handleRpcEvent = (ev: Event) => {
        if (closed) return;
        const data = (ev as MessageEvent<string>).data;
        options.onEvent("rpc_event", typeof data === "string" ? data : String(data ?? ""));
      };
      const handleAgentEvent = (ev: Event) => {
        if (closed) return;
        const data = (ev as MessageEvent<string>).data;
        options.onEvent("agent_event", typeof data === "string" ? data : String(data ?? ""));
      };
      const handleConnected = (ev: Event) => {
        if (closed) return;
        const data = (ev as MessageEvent<string>).data;
        options.onEvent("connected", typeof data === "string" ? data : String(data ?? ""));
      };
      const handleHeartbeat = (ev: Event) => {
        if (closed) return;
        const data = (ev as MessageEvent<string>).data;
        options.onEvent("heartbeat", typeof data === "string" ? data : String(data ?? ""));
      };
      const handleMessage = (ev: MessageEvent) => {
        if (closed) return;
        options.onEvent("message", typeof ev.data === "string" ? ev.data : String(ev.data ?? ""));
      };
      const closeSource = () => {
        if (closed) return;
        closed = true;
        es.removeEventListener("agy", handleAgy);
        es.removeEventListener("rpc_event", handleRpcEvent);
        es.removeEventListener("agent_event", handleAgentEvent);
        es.removeEventListener("connected", handleConnected);
        es.removeEventListener("heartbeat", handleHeartbeat);
        es.removeEventListener("ping", handleHeartbeat);
        es.onopen = null;
        es.onmessage = null;
        es.onerror = null;
        es.close();
      };
      const handleError = () => {
        if (closed) return;
        closeSource();
        options.onError("SSE connection lost");
      };

      es.onopen = handleOpen;
      es.onmessage = handleMessage;
      es.onerror = handleError;
      es.addEventListener("agy", handleAgy);
      es.addEventListener("rpc_event", handleRpcEvent);
      es.addEventListener("agent_event", handleAgentEvent);
      es.addEventListener("connected", handleConnected);
      es.addEventListener("heartbeat", handleHeartbeat);
      es.addEventListener("ping", handleHeartbeat);

      return {
        close: async () => {
          closeSource();
        },
      };
    },

    async notifyApproval(options: NotifyApprovalOptions): Promise<void> {
      try {
        if (
          typeof globalThis.Notification === "function" &&
          Notification.permission === "granted"
        ) {
          new Notification(options.title, {
            body: options.body,
            tag: options.sessionId ? `agy-approval-${options.sessionId}` : "agy-approval",
          });
        }
      } catch {
        // Ignore browser notification restrictions
      }
    },

    async haptic(options: HapticOptions): Promise<void> {
      try {
        const nav = globalThis.navigator;
        if (nav && typeof nav.vibrate === "function") {
          const patternMap: Record<HapticStyle, number | number[]> = {
            light: 12,
            medium: 24,
            heavy: 40,
            success: [14, 30, 18],
            warning: [22, 40, 22],
            error: [35, 35, 35],
          };
          nav.vibrate(patternMap[options.style]);
        }
      } catch {
        // Ignore unsupported environments
      }
    },

    async scanQrCode(): Promise<ScanQrCodeResult> {
      return {
        cancelled: true,
        reason: "web_unsupported",
      };
    },

    async startAudioCapture(options): Promise<AudioCaptureSessionHandle> {
      const recorder = new MobileWebPcmRecorder();
      await recorder.start({
        maxDurationMs: options?.maxDurationMs ?? MAX_VOICE_CAPTURE_MS,
        onLevel: options?.onLevel,
        onAutoStop: options?.onAutoStop,
      });
      return {
        stop: (cancel = false) => recorder.stop(cancel),
      };
    },

    async startSpeechRecognition(options): Promise<SpeechRecognitionSessionHandle> {
      const controller = new WebSpeechRecognizerController();
      controller.start(options);
      return {
        stop: async (cancel = false) => controller.stop(cancel),
      };
    },

    async speakText(options): Promise<void> {
      speakWithWebSynthesis(options);
    },

    async stopSpeak(): Promise<void> {
      stopWebSynthesis();
    },

    async exportTextFile(options: ExportTextFileOptions): Promise<ExportTextFileResult> {
      const mimeType = options.mimeType || "text/markdown;charset=utf-8";
      const safeName =
        options.filename
          .replace(/[\\/:*?"<>|\r\n\t]+/g, "-")
          .replace(/^\.+/, "")
          .trim()
          .slice(0, 80) || "session.md";

      if (typeof File !== "undefined" && typeof navigator !== "undefined" && navigator.share) {
        try {
          const file = new File([options.content], safeName, { type: mimeType });
          if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
            await navigator.share({ title: safeName, files: [file] });
            return {
              saved: true,
              shared: true,
              cancelled: false,
              filename: safeName,
              location: "系统分享 / 文件",
              fallback: "web_share",
            };
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            return { saved: false, shared: false, cancelled: true, filename: safeName };
          }
        }
      }

      const blob = new Blob([options.content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = safeName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      return {
        saved: true,
        shared: false,
        cancelled: false,
        filename: safeName,
        location: "浏览器下载目录",
        fallback: "browser_download",
      };
    },

    async copyText(text: string): Promise<boolean> {
      return copyTextWeb(text);
    },

    onAppResume(listener: () => void): () => void {
      const cleanups: Array<() => void> = [];
      if (typeof document !== "undefined") {
        const onVis = () => {
          if (document.visibilityState === "visible") listener();
        };
        document.addEventListener("visibilitychange", onVis);
        cleanups.push(() => document.removeEventListener("visibilitychange", onVis));
      }
      if (typeof window !== "undefined") {
        const onOnline = () => listener();
        window.addEventListener("online", onOnline);
        cleanups.push(() => window.removeEventListener("online", onOnline));
      }
      return () => {
        for (const fn of cleanups) fn();
      };
    },

    onAppPause(listener: () => void): () => void {
      if (typeof document === "undefined") {
        return () => {};
      }
      const onVis = () => {
        if (document.visibilityState === "hidden") listener();
      };
      document.addEventListener("visibilitychange", onVis);
      return () => {
        document.removeEventListener("visibilitychange", onVis);
      };
    },
  };
}

function isPluginMethodUnimplemented(err: unknown): boolean {
  if (err && typeof err === "object" && "code" in err) {
    const code = String((err as { code?: unknown }).code ?? "");
    if (code.toUpperCase() === "UNIMPLEMENTED") return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /not implemented|unimplemented/i.test(msg);
}

function createNativeBridge(): MobileBridge {
  const platform = getMobilePlatform();
  let ttsSeq = 0;
  let activeTtsStateHandle: PluginListenerHandle | null = null;
  const clearTtsListener = async () => {
    const existing = activeTtsStateHandle;
    activeTtsStateHandle = null;
    if (existing) {
      await existing.remove().catch(() => {});
    }
  };
  return {
    mode: "native",
    platform: platform === "web" ? "android" : platform,
    async fetch(request: NativeFetchRequest): Promise<NativeFetchResponse> {
      const res = await AgyNative.nativeFetch(request);
      const lowerHeaders: Record<string, string> = {};
      if (res.headers && typeof res.headers === "object") {
        for (const [k, v] of Object.entries(res.headers)) {
          lowerHeaders[k.toLowerCase()] = String(v);
        }
      }
      return {
        status: res.status,
        headers: lowerHeaders,
        body: typeof res.body === "string" ? res.body : "",
      };
    },

    async openSse(options: OpenSseOptions): Promise<SseSubscriptionHandle> {
      let closed = false;
      const handles: PluginListenerHandle[] = [];

      const cleanupListeners = async () => {
        const copy = handles.splice(0, handles.length);
        await Promise.all(
          copy.map((h) =>
            h.remove().catch(() => {
              // ignore
            }),
          ),
        );
      };

      const openHandle = await AgyNative.addListener("sseOpen", (payload) => {
        if (closed || payload.id !== options.id) return;
        options.onOpen();
      });
      handles.push(openHandle);

      const eventHandle = await AgyNative.addListener("sseEvent", (payload) => {
        if (closed || payload.id !== options.id) return;
        options.onEvent(payload.event || "message", payload.data ?? "");
      });
      handles.push(eventHandle);

      const errorHandle = await AgyNative.addListener("sseError", (payload) => {
        if (closed || payload.id !== options.id) return;
        options.onError(payload.message || "Native SSE error", payload.status);
      });
      handles.push(errorHandle);

      try {
        await AgyNative.startSse({
          id: options.id,
          url: options.url,
          headers: options.headers,
        });
      } catch (err) {
        closed = true;
        await cleanupListeners();
        throw err;
      }

      return {
        close: async () => {
          if (closed) return;
          closed = true;
          await cleanupListeners();
          await AgyNative.stopSse({ id: options.id }).catch(() => {
            // ignore
          });
        },
      };
    },

    async notifyApproval(options: NotifyApprovalOptions): Promise<void> {
      await AgyNative.notifyApproval(options).catch(() => {
        // Non-fatal if notification permission denied
      });
    },

    async updateLiveActivity(
      options: LiveActivityUpdateOptions,
    ): Promise<LiveActivityUpdateResult> {
      if (platform !== "android") {
        return { ok: false, reason: "unsupported_platform" };
      }
      try {
        return await AgyNative.updateLiveActivity(options);
      } catch (err) {
        if (isPluginMethodUnimplemented(err)) {
          return { ok: false, reason: "unimplemented" };
        }
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
      }
    },

    async dismissLiveActivity(): Promise<void> {
      if (platform !== "android") return;
      await AgyNative.dismissLiveActivity().catch(() => {
        // Non-fatal if unsupported on older native binary
      });
    },

    async getLiveActivityStatus(): Promise<LiveActivityStatusResult> {
      if (platform !== "android") {
        return {
          supported: false,
          apiLevel: 0,
          promotedSupported: false,
          canPostNotifications: false,
          canPostPromoted: false,
          active: false,
          foregroundActive: false,
          manufacturer: "",
          model: "",
        };
      }
      try {
        return await AgyNative.getLiveActivityStatus();
      } catch {
        return {
          supported: false,
          apiLevel: 0,
          promotedSupported: false,
          canPostNotifications: false,
          canPostPromoted: false,
          active: false,
          foregroundActive: false,
          manufacturer: "",
          model: "",
        };
      }
    },

    async openLiveActivitySettings(): Promise<boolean> {
      if (platform !== "android") return false;
      try {
        const res = await AgyNative.openLiveActivitySettings();
        return Boolean(res?.opened);
      } catch {
        return false;
      }
    },

    async haptic(options: HapticOptions): Promise<void> {
      await AgyNative.haptic(options).catch(() => {
        // Non-fatal on devices without vibrator
      });
    },

    async scanQrCode(): Promise<ScanQrCodeResult> {
      return AgyNative.scanQrCode();
    },

    async startAudioCapture(options): Promise<AudioCaptureSessionHandle> {
      const maxDurationMs = Math.min(
        options?.maxDurationMs ?? MAX_VOICE_CAPTURE_MS,
        MAX_VOICE_CAPTURE_MS,
      );
      let levelHandle: PluginListenerHandle | null = null;
      let autoStopFired = false;
      let stopped = false;

      try {
        levelHandle = await AgyNative.addListener("voiceLevel", (payload) => {
          if (stopped) return;
          const level = typeof payload.level === "number" ? payload.level : 0;
          const durationMs = typeof payload.durationMs === "number" ? payload.durationMs : 0;
          options?.onLevel?.(level, durationMs);
          if (!autoStopFired && durationMs >= maxDurationMs) {
            autoStopFired = true;
            options?.onAutoStop?.();
          }
        });
        await AgyNative.startAudioCapture({ maxDurationMs });
      } catch (err) {
        if (levelHandle) {
          void levelHandle.remove().catch(() => {});
          levelHandle = null;
        }
        if (isPluginMethodUnimplemented(err)) {
          // Graceful fallback when running against an older native APK/IPA binary
          const webRecorder = new MobileWebPcmRecorder();
          await webRecorder.start({
            maxDurationMs,
            onLevel: options?.onLevel,
            onAutoStop: options?.onAutoStop,
          });
          return {
            stop: (cancel = false) => webRecorder.stop(cancel),
          };
        }
        throw err;
      }

      return {
        stop: async (cancel = false): Promise<AudioCaptureStopResult> => {
          if (stopped) return { cancelled: true, durationMs: 0 };
          stopped = true;
          if (levelHandle) {
            await levelHandle.remove().catch(() => {});
            levelHandle = null;
          }
          return AgyNative.stopAudioCapture({ cancel });
        },
      };
    },

    async startSpeechRecognition(options): Promise<SpeechRecognitionSessionHandle> {
      let stopped = false;
      const handles: PluginListenerHandle[] = [];
      const cleanup = async () => {
        const copy = handles.splice(0, handles.length);
        await Promise.all(copy.map((h) => h.remove().catch(() => {})));
      };

      try {
        handles.push(
          await AgyNative.addListener("speechPartial", (payload) => {
            if (!stopped && payload.text) options.onPartial(payload.text);
          }),
        );
        handles.push(
          await AgyNative.addListener("speechResult", (payload) => {
            if (stopped) return;
            stopped = true;
            void cleanup();
            options.onResult(payload.text ?? "");
          }),
        );
        handles.push(
          await AgyNative.addListener("speechError", (payload) => {
            if (stopped) return;
            stopped = true;
            void cleanup();
            options.onError(payload.message || "本机语音识别失败");
          }),
        );
        await AgyNative.startNativeSpeechRecognition({ language: options.language });
      } catch (err) {
        await cleanup();
        if (isPluginMethodUnimplemented(err)) {
          const webRec = new WebSpeechRecognizerController();
          webRec.start(options);
          return {
            stop: async (cancel = false) => webRec.stop(cancel),
          };
        }
        throw err;
      }

      return {
        stop: async (cancel = false): Promise<string> => {
          if (stopped) return "";
          stopped = true;
          await cleanup();
          try {
            const res = await AgyNative.stopNativeSpeechRecognition({ cancel });
            return cancel ? "" : (res?.text ?? "");
          } catch {
            return "";
          }
        },
      };
    },

    async speakText(options): Promise<void> {
      const clean = sanitizeTextForSpeech(options.text);
      const mySeq = ++ttsSeq;
      await clearTtsListener();
      if (!clean) {
        options.onStateChange?.(false);
        return;
      }
      try {
        if (options.onStateChange) {
          const cb = options.onStateChange;
          let seenStarted = false;
          const handle = await AgyNative.addListener("ttsState", (payload) => {
            if (mySeq !== ttsSeq) return;
            const speaking = Boolean(payload.speaking);
            const failed = Boolean(payload.failed);
            if (speaking) {
              seenStarted = true;
              cb(true);
            } else if (seenStarted || failed) {
              cb(false);
              void clearTtsListener();
            }
          });
          if (mySeq !== ttsSeq) {
            void handle.remove().catch(() => {});
            return;
          }
          activeTtsStateHandle = handle;
        }
        await AgyNative.speakText({
          text: clean,
          language: options.language,
          rate: options.rate,
        });
      } catch (err) {
        if (mySeq === ttsSeq) {
          await clearTtsListener();
        }
        if (isPluginMethodUnimplemented(err)) {
          speakWithWebSynthesis(options);
          return;
        }
        throw err;
      }
    },

    async stopSpeak(): Promise<void> {
      ttsSeq += 1;
      await clearTtsListener();
      try {
        await AgyNative.stopSpeak();
      } catch {
        stopWebSynthesis();
      }
    },

    async exportTextFile(options: ExportTextFileOptions): Promise<ExportTextFileResult> {
      const mimeType = options.mimeType || "text/markdown";
      try {
        return await AgyNative.exportTextFile({
          filename: options.filename,
          content: options.content,
          mimeType,
        });
      } catch (err) {
        if (isPluginMethodUnimplemented(err)) {
          throw new Error(
            "当前安装包版本暂不支持原生文件导出，请更新最新客户端或先使用「复制对话内容」",
          );
        }
        throw err;
      }
    },

    async copyText(text: string): Promise<boolean> {
      try {
        const res = await AgyNative.writeClipboard({ text });
        if (res?.ok) return true;
      } catch (err) {
        if (!isPluginMethodUnimplemented(err)) {
          // Fall through to web clipboard fallback
        }
      }
      return copyTextWeb(text);
    },

    onAppResume(listener: () => void): () => void {
      let disposed = false;
      let capHandle: PluginListenerHandle | null = null;
      let lastFiredAt = 0;
      const emitResume = () => {
        if (disposed) return;
        const now = Date.now();
        if (now - lastFiredAt < 300) return;
        lastFiredAt = now;
        listener();
      };

      void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) {
          emitResume();
        }
      })
        .then((handle) => {
          if (disposed) {
            void handle.remove();
          } else {
            capHandle = handle;
          }
        })
        .catch(() => {
          // ignore if Capacitor App plugin unavailable
        });

      const onVis = () => {
        if (document.visibilityState === "visible") {
          emitResume();
        }
      };
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVis);
      }

      const onOnline = () => {
        emitResume();
      };
      if (typeof window !== "undefined") {
        window.addEventListener("online", onOnline);
      }

      return () => {
        disposed = true;
        if (capHandle) {
          void capHandle.remove();
          capHandle = null;
        }
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", onVis);
        }
        if (typeof window !== "undefined") {
          window.removeEventListener("online", onOnline);
        }
      };
    },

    onAppPause(listener: () => void): () => void {
      let disposed = false;
      let capHandle: PluginListenerHandle | null = null;
      let lastFiredAt = 0;
      const emitPause = () => {
        if (disposed) return;
        const now = Date.now();
        if (now - lastFiredAt < 300) return;
        lastFiredAt = now;
        listener();
      };

      void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
        if (!isActive) {
          emitPause();
        }
      })
        .then((handle) => {
          if (disposed) {
            void handle.remove();
          } else {
            capHandle = handle;
          }
        })
        .catch(() => {
          // ignore if Capacitor App plugin unavailable
        });

      const onVis = () => {
        if (document.visibilityState === "hidden") {
          emitPause();
        }
      };
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVis);
      }

      return () => {
        disposed = true;
        if (capHandle) {
          void capHandle.remove();
          capHandle = null;
        }
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", onVis);
        }
      };
    },

    onAppUrlOpen(listener: (url: string) => void): () => void {
      let disposed = false;
      let capHandle: PluginListenerHandle | null = null;
      void CapacitorApp.addListener("appUrlOpen", ({ url }) => {
        if (!disposed && url) {
          handledLaunchUrl = url;
          listener(url);
        }
      })
        .then((handle) => {
          if (disposed) {
            void handle.remove();
          } else {
            capHandle = handle;
          }
        })
        .catch(() => {
          // ignore if Capacitor App plugin unavailable
        });

      void CapacitorApp.getLaunchUrl()
        .then((res) => {
          const url = res?.url?.trim();
          if (!disposed && url && url !== handledLaunchUrl) {
            handledLaunchUrl = url;
            listener(url);
          }
        })
        .catch(() => {
          // ignore if Capacitor App plugin unavailable
        });

      return () => {
        disposed = true;
        if (capHandle) {
          void capHandle.remove();
          capHandle = null;
        }
      };
    },
  };
}

let handledLaunchUrl: string | null = null;
let cachedBridge: MobileBridge | null = null;
let testBridgeOverride: MobileBridge | null = null;

export function getMobileBridge(): MobileBridge {
  if (testBridgeOverride) {
    return testBridgeOverride;
  }
  if (!cachedBridge) {
    cachedBridge = isNativeCapacitorRuntime() ? createNativeBridge() : createWebBridge();
  }
  return cachedBridge;
}

export function setMobileBridgeForTest(bridge: MobileBridge | null): void {
  testBridgeOverride = bridge;
  if (bridge === null) {
    cachedBridge = null;
  }
}
