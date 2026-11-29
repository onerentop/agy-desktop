import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor, type PluginListenerHandle, registerPlugin } from "@capacitor/core";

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

/**
 * Native Capacitor plugin contract mirrored by Android `AgyNativePlugin.java`
 * and iOS `AgyNativePlugin.swift`.
 */
export interface AgyNativePlugin {
  nativeFetch(options: NativeFetchRequest): Promise<NativeFetchResponse>;
  startSse(options: NativeSseStartOptions): Promise<void>;
  stopSse(options: NativeSseStopOptions): Promise<void>;
  notifyApproval(options: NotifyApprovalOptions): Promise<void>;
  haptic(options: HapticOptions): Promise<void>;
  scanQrCode(): Promise<ScanQrCodeResult>;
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
  haptic(options: HapticOptions): Promise<void>;
  scanQrCode(): Promise<ScanQrCodeResult>;
  onAppResume(listener: () => void): () => void;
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

function createWebBridge(): MobileBridge {
  return {
    mode: "web",
    platform: "web",
    async fetch(request: NativeFetchRequest): Promise<NativeFetchResponse> {
      const controller = new AbortController();
      const timeoutMs = request.timeoutMs ?? 15_000;
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await globalThis.fetch(request.url, {
          method: request.method,
          headers: request.headers,
          body: request.body,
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

      const es = new EventSourceCtor(options.url);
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
      const handleConnected = (ev: Event) => {
        if (closed) return;
        const data = (ev as MessageEvent<string>).data;
        options.onEvent("connected", typeof data === "string" ? data : String(data ?? ""));
      };
      const handleMessage = (ev: MessageEvent) => {
        if (closed) return;
        options.onEvent("message", typeof ev.data === "string" ? ev.data : String(ev.data ?? ""));
      };
      const handleError = () => {
        if (closed) return;
        options.onError("SSE connection lost");
      };

      es.onopen = handleOpen;
      es.onmessage = handleMessage;
      es.onerror = handleError;
      es.addEventListener("agy", handleAgy);
      es.addEventListener("connected", handleConnected);

      return {
        close: async () => {
          if (closed) return;
          closed = true;
          es.removeEventListener("agy", handleAgy);
          es.removeEventListener("connected", handleConnected);
          es.onopen = null;
          es.onmessage = null;
          es.onerror = null;
          es.close();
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
  };
}

function createNativeBridge(): MobileBridge {
  const platform = getMobilePlatform();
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

    async haptic(options: HapticOptions): Promise<void> {
      await AgyNative.haptic(options).catch(() => {
        // Non-fatal on devices without vibrator
      });
    },

    async scanQrCode(): Promise<ScanQrCodeResult> {
      return AgyNative.scanQrCode();
    },

    onAppResume(listener: () => void): () => void {
      let disposed = false;
      let capHandle: PluginListenerHandle | null = null;
      void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
        if (!disposed && isActive) {
          listener();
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

      const onOnline = () => {
        if (!disposed) listener();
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
        if (typeof window !== "undefined") {
          window.removeEventListener("online", onOnline);
        }
      };
    },

    onAppUrlOpen(listener: (url: string) => void): () => void {
      let disposed = false;
      let capHandle: PluginListenerHandle | null = null;
      void CapacitorApp.addListener("appUrlOpen", ({ url }) => {
        if (!disposed && url) {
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
