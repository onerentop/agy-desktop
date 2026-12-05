import {
  type ControlPlaneSseClient,
  createControlPlaneSseClient,
  DualSourceSseDeduplicator,
  type EventSourceLike,
} from "@agy-desktop/client-runtime";
import { decryptE2eeText, isE2eeEnvelope } from "@agy-desktop/shared";
import type { ConnectionStatus, MobileSseEvent } from "../types/mobile.ts";
import type { ActiveE2eeContext, MobileApiClient } from "./apiClient.ts";
import { getMobileBridge, type MobileBridge, type SseSubscriptionHandle } from "./nativeBridge.ts";

const MAX_BACKOFF_MS = 15_000;
const BASE_BACKOFF_MS = 1_000;
const MAX_JITTER_MS = 400;
const DEFAULT_SSE_LIVENESS_TIMEOUT_MS = 45_000;

const DUAL_SOURCE_MAPPED_TYPES: ReadonlySet<string> = new Set([
  "sessions_updated",
  "computer_policy_changed",
  "computer_grant_needed",
  "terminal_data",
  "terminal_exit",
]);

/**
 * Computes exponential backoff delay: 1s -> 2s -> 4s -> 8s -> 15s (capped) + random jitter.
 */
export function computeReconnectDelayMs(
  attempt: number,
  randomFn: () => number = Math.random,
): number {
  const safeAttempt = Math.max(0, Math.min(attempt, 10));
  const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** safeAttempt);
  const jitter = Math.floor(Math.max(0, Math.min(0.9999, randomFn())) * MAX_JITTER_MS);
  return base + jitter;
}

/**
 * Maps unified control-plane `rpc_event` (channel + payload) and legacy `agent:event`
 * payloads into `MobileSseEvent`.
 */
export function mapControlPlaneEventToMobileSseEvent(
  channel: string,
  payload: unknown,
): MobileSseEvent | null {
  if (channel === "agent:event") {
    if (
      payload &&
      typeof payload === "object" &&
      "type" in payload &&
      typeof (payload as { type?: unknown }).type === "string"
    ) {
      return payload as MobileSseEvent;
    }
    return null;
  }

  if (channel === "sessions:updated") {
    return { type: "sessions_updated" } as MobileSseEvent;
  }

  if (!payload || typeof payload !== "object") {
    return null;
  }
  const rec = payload as Record<string, unknown>;

  if (channel === "computer:policyChanged") {
    return {
      type: "computer_policy_changed",
      ...rec,
    } as MobileSseEvent;
  }

  if (channel === "computer:grantNeeded") {
    return {
      type: "computer_grant_needed",
      ...rec,
    } as MobileSseEvent;
  }

  if (channel === "terminal:data") {
    if (typeof rec.id === "string" && typeof rec.chunk === "string") {
      return {
        type: "terminal_data",
        id: rec.id,
        chunk: rec.chunk,
        ...(typeof rec.seq === "number" ? { seq: rec.seq } : {}),
      };
    }
    return null;
  }

  if (channel === "terminal:exit") {
    if (typeof rec.id === "string") {
      return {
        type: "terminal_exit",
        id: rec.id,
        exitCode: typeof rec.exitCode === "number" ? rec.exitCode : null,
      };
    }
    return null;
  }

  return null;
}

function normalizeFetchHeaders(headers?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      out[key] = value;
    }
    return out;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) {
      out[key] = String(value);
    }
  }
  return out;
}

export interface SseManagerCallbacks {
  onStatusChange: (status: ConnectionStatus, detail?: string) => void;
  onEvent: (event: MobileSseEvent) => void;
  onReconnectSync: () => void;
  onUnauthorized: (message: string) => void;
}

export interface SseManagerOptions {
  apiClient: MobileApiClient;
  callbacks: SseManagerCallbacks;
  bridge?: MobileBridge;
  randomFn?: () => number;
  isOnlineFn?: () => boolean;
  livenessTimeoutMs?: number;
  backgroundGraceMs?: number;
  silentReconnectMs?: number;
  shouldKeepAliveInBackground?: () => boolean;
}

export class SseManager {
  private readonly apiClient: MobileApiClient;
  private readonly callbacks: SseManagerCallbacks;
  private readonly bridge: MobileBridge;
  private readonly randomFn?: () => number;
  private readonly isOnlineFn: () => boolean;
  private readonly livenessTimeoutMs: number;
  private readonly backgroundGraceMs: number;
  private readonly silentReconnectMs: number;
  private readonly shouldKeepAliveInBackground: () => boolean;
  private readonly channelDedup = new DualSourceSseDeduplicator();

  private connectSeq = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private livenessTimer: ReturnType<typeof setTimeout> | null = null;
  private pauseGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private silentStatusTimer: ReturnType<typeof setTimeout> | null = null;
  private activeClient: ControlPlaneSseClient | null = null;
  private resumeUnsubscribe: (() => void) | null = null;
  private pauseUnsubscribe: (() => void) | null = null;
  private inBackground = false;
  private pausedInBackground = false;
  private pendingResumeSync = false;
  private everConnected = false;
  private running = false;
  private status: ConnectionStatus = "disconnected";

  constructor(options: SseManagerOptions) {
    this.apiClient = options.apiClient;
    this.callbacks = options.callbacks;
    this.bridge = options.bridge ?? getMobileBridge();
    this.randomFn = options.randomFn;
    this.isOnlineFn =
      options.isOnlineFn ??
      (() => (typeof navigator !== "undefined" ? navigator.onLine !== false : true));
    this.livenessTimeoutMs = options.livenessTimeoutMs ?? DEFAULT_SSE_LIVENESS_TIMEOUT_MS;
    this.backgroundGraceMs = Math.max(0, options.backgroundGraceMs ?? 0);
    this.silentReconnectMs = Math.max(0, options.silentReconnectMs ?? 0);
    this.shouldKeepAliveInBackground = options.shouldKeepAliveInBackground ?? (() => false);
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getReconnectAttempt(): number {
    return this.reconnectAttempt;
  }

  /**
   * Called when background keep-alive eligibility changes (e.g. an AI turn finishes while
   * the app is already backgrounded so we can release SSE after the grace period).
   */
  notifyBackgroundPolicyChanged(): void {
    if (!this.running || !this.inBackground || this.pausedInBackground) return;
    if (this.shouldKeepAliveInBackground()) {
      this.clearPauseGraceTimer();
      return;
    }
    this.scheduleBackgroundPause();
  }

  private enterBackgroundPause(): void {
    if (!this.running || this.pausedInBackground) return;
    if (this.shouldKeepAliveInBackground()) return;
    this.pausedInBackground = true;
    this.connectSeq += 1;
    this.clearReconnectTimer();
    this.clearLivenessTimer();
    this.clearSilentStatusTimer();
    this.closeActiveClient();
  }

  private scheduleBackgroundPause(): void {
    if (!this.running || this.pausedInBackground) return;
    if (this.shouldKeepAliveInBackground()) return;
    if (this.backgroundGraceMs <= 0) {
      this.enterBackgroundPause();
      return;
    }
    this.clearPauseGraceTimer();
    this.pauseGraceTimer = setTimeout(() => {
      this.pauseGraceTimer = null;
      this.enterBackgroundPause();
    }, this.backgroundGraceMs);
  }

  start(): void {
    this.stopInternal(false);
    this.running = true;
    this.reconnectAttempt = 0;
    this.everConnected = false;

    this.pauseUnsubscribe =
      this.bridge.onAppPause?.(() => {
        this.inBackground = true;
        if (!this.running || this.pausedInBackground) return;
        if (this.shouldKeepAliveInBackground()) {
          this.clearPauseGraceTimer();
          return;
        }
        this.scheduleBackgroundPause();
      }) ?? null;

    this.resumeUnsubscribe = this.bridge.onAppResume(() => {
      this.inBackground = false;
      if (!this.running) return;
      this.clearPauseGraceTimer();
      const wasPaused = this.pausedInBackground;
      this.pausedInBackground = false;
      if (wasPaused || this.status !== "live") {
        this.pendingResumeSync = true;
        this.reconnectNow();
      } else {
        this.callbacks.onReconnectSync();
      }
    });

    void this.connect();
  }

  reconnectNow(): void {
    if (!this.running) return;
    this.clearPauseGraceTimer();
    this.pausedInBackground = false;
    this.clearReconnectTimer();
    this.clearLivenessTimer();
    this.reconnectAttempt = 0;
    void this.connect();
  }

  stop(): void {
    this.stopInternal(true);
  }

  private closeActiveClient(): void {
    const client = this.activeClient;
    this.activeClient = null;
    if (client) {
      client.close();
    }
    this.channelDedup.clear();
  }

  private stopInternal(emitDisconnected: boolean): void {
    this.running = false;
    this.inBackground = false;
    this.pausedInBackground = false;
    this.pendingResumeSync = false;
    this.connectSeq += 1;
    this.clearPauseGraceTimer();
    this.clearSilentStatusTimer();
    this.clearReconnectTimer();
    this.clearLivenessTimer();
    if (this.pauseUnsubscribe) {
      this.pauseUnsubscribe();
      this.pauseUnsubscribe = null;
    }
    if (this.resumeUnsubscribe) {
      this.resumeUnsubscribe();
      this.resumeUnsubscribe = null;
    }
    this.closeActiveClient();
    if (emitDisconnected) {
      this.setStatus("disconnected");
    }
  }

  private clearPauseGraceTimer(): void {
    if (this.pauseGraceTimer !== null) {
      clearTimeout(this.pauseGraceTimer);
      this.pauseGraceTimer = null;
    }
  }

  private clearSilentStatusTimer(): void {
    if (this.silentStatusTimer !== null) {
      clearTimeout(this.silentStatusTimer);
      this.silentStatusTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearLivenessTimer(): void {
    if (this.livenessTimer !== null) {
      clearTimeout(this.livenessTimer);
      this.livenessTimer = null;
    }
  }

  private resetLivenessWatchdog(expectedSeq: number): void {
    this.clearLivenessTimer();
    if (!this.running || this.livenessTimeoutMs <= 0) return;
    this.livenessTimer = setTimeout(() => {
      this.livenessTimer = null;
      if (!this.running || expectedSeq !== this.connectSeq) return;
      this.reconnectNow();
    }, this.livenessTimeoutMs);
  }

  private setStatus(next: ConnectionStatus, detail?: string): void {
    if (this.status === next && detail === undefined) return;
    this.status = next;
    this.callbacks.onStatusChange(next, detail);
  }

  private handleUnauthorized(message: string): void {
    this.running = false;
    this.clearPauseGraceTimer();
    this.clearSilentStatusTimer();
    this.clearReconnectTimer();
    this.clearLivenessTimer();
    this.closeActiveClient();
    this.setStatus("unauthorized", message);
    this.callbacks.onUnauthorized(message);
  }

  private createBridgeFetchImpl(): typeof fetch {
    const bridge = this.bridge;
    return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method?.toUpperCase() ?? "POST") as
        | "GET"
        | "POST"
        | "PATCH"
        | "DELETE"
        | "PUT"
        | "HEAD";
      const headers = normalizeFetchHeaders(init?.headers);
      headers.Accept = headers.Accept ?? "application/json";
      if (method === "POST" && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
      const res = await bridge.fetch({
        url,
        method,
        headers,
        body: typeof init?.body === "string" ? init.body : method === "POST" ? "{}" : undefined,
        timeoutMs: 15_000,
      });
      const responseHeaders = new Headers(res.headers);
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        headers: responseHeaders,
        text: async () => res.body,
        json: async () => JSON.parse(res.body) as unknown,
      } as Response;
    }) as typeof fetch;
  }

  private createBridgeEventSource(
    seq: number,
    url: string,
    e2eeCtx: ActiveE2eeContext | null,
    onLiveSignal: () => void,
    onUnauthorizedStream: (message: string) => void,
  ): EventSourceLike {
    const listeners = new Map<string, Set<(ev: Event) => void>>();
    let closed = false;
    let opened = false;
    let handle: SseSubscriptionHandle | null = null;
    let decryptChain = Promise.resolve();

    const targetUrl = e2eeCtx
      ? `${url}${url.includes("?") ? "&" : "?"}e2eePub=${encodeURIComponent(e2eeCtx.clientPublicKey)}`
      : url;
    const sseId = `agy-sse-${seq}-${Math.random().toString(36).slice(2, 7)}`;

    const emitToListeners = (eventName: string, data: string): void => {
      const targetName = eventName === "message" ? "agy" : eventName;
      const set = listeners.get(targetName);
      if (!set || set.size === 0) return;
      const ev = { type: targetName, data } as unknown as Event;
      for (const listener of set) {
        try {
          listener(ev);
        } catch {
          // Isolate listener errors
        }
      }
    };

    const es: EventSourceLike = {
      onopen: null,
      onerror: null,
      addEventListener(type: string, listener: (ev: Event) => void): void {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(listener);
      },
      close(): void {
        if (closed) return;
        closed = true;
        const current = handle;
        handle = null;
        if (current) {
          void current.close().catch(() => {
            // ignore
          });
        }
      },
    };

    const dispatchDecodedFrame = (eventName: string, data: string): void => {
      if (closed || !this.running || seq !== this.connectSeq) return;
      if (eventName === "connected") {
        if (!opened) {
          opened = true;
          es.onopen?.({ type: "open" } as Event);
        } else {
          onLiveSignal();
        }
        return;
      }
      if (eventName === "heartbeat" || eventName === "ping") {
        return;
      }
      emitToListeners(eventName, data);
    };

    void this.bridge
      .openSse({
        id: sseId,
        url: targetUrl,
        headers: {
          Accept: "text/event-stream",
          "Cache-Control": "no-cache",
        },
        onOpen: () => {
          if (closed || !this.running || seq !== this.connectSeq) return;
          opened = true;
          es.onopen?.({ type: "open" } as Event);
        },
        onEvent: (eventName, data) => {
          if (closed || !this.running || seq !== this.connectSeq) return;
          this.resetLivenessWatchdog(seq);
          if (eventName === "e2ee" && e2eeCtx) {
            decryptChain = decryptChain
              .then(async () => {
                if (closed || !this.running || seq !== this.connectSeq) return;
                const env = JSON.parse(data) as unknown;
                if (!isE2eeEnvelope(env)) return;
                const plainFrame = await decryptE2eeText(
                  e2eeCtx.sharedKey,
                  env,
                  `sse:${e2eeCtx.hostId}`,
                );
                let innerEvent = "message";
                const dataLines: string[] = [];
                for (const line of plainFrame.split(/\r?\n/)) {
                  if (line.startsWith("event:")) {
                    innerEvent = line.slice(6).trim() || "message";
                  } else if (line.startsWith("data:")) {
                    dataLines.push(line.slice(5).replace(/^ /, ""));
                  }
                }
                if (dataLines.length > 0) {
                  dispatchDecodedFrame(innerEvent, dataLines.join("\n"));
                }
              })
              .catch(() => {
                // Ignore undecryptable or stale frame
              });
            return;
          }
          dispatchDecodedFrame(eventName, data);
        },
        onError: (message, status) => {
          if (closed || !this.running || seq !== this.connectSeq) return;
          es.close();
          if (status === 401) {
            onUnauthorizedStream(message);
            return;
          }
          es.onerror?.(new Error(message) as unknown as Event);
        },
      })
      .then((openedHandle) => {
        if (closed || !this.running || seq !== this.connectSeq) {
          void openedHandle.close().catch(() => {
            // ignore
          });
          return;
        }
        handle = openedHandle;
      })
      .catch((err) => {
        if (closed || !this.running || seq !== this.connectSeq) return;
        es.close();
        es.onerror?.((err instanceof Error ? err : new Error(String(err))) as unknown as Event);
      });

    return es;
  }

  private async connect(): Promise<void> {
    if (!this.running) return;
    const seq = ++this.connectSeq;
    this.clearReconnectTimer();
    this.closeActiveClient();

    this.clearSilentStatusTimer();
    if (this.silentReconnectMs > 0 && this.pendingResumeSync && this.everConnected) {
      this.silentStatusTimer = setTimeout(() => {
        this.silentStatusTimer = null;
        if (!this.running || seq !== this.connectSeq || this.status === "live") return;
        this.setStatus("reconnecting");
      }, this.silentReconnectMs);
    } else {
      this.setStatus(this.everConnected ? "reconnecting" : "connecting");
    }

    const e2eeCtx = this.apiClient.isE2eeEnabled()
      ? await this.apiClient.getE2eeContext().catch(() => null)
      : null;
    if (!this.running || seq !== this.connectSeq) return;

    const markLiveAndSync = () => {
      if (!this.running || seq !== this.connectSeq) return;
      this.clearSilentStatusTimer();
      const wasReconnect =
        this.everConnected || this.reconnectAttempt > 0 || this.pendingResumeSync;
      this.pendingResumeSync = false;
      this.everConnected = true;
      this.reconnectAttempt = 0;
      this.setStatus("live");
      this.resetLivenessWatchdog(seq);
      if (wasReconnect) {
        this.callbacks.onReconnectSync();
      }
    };

    const client = createControlPlaneSseClient({
      baseUrl: this.apiClient.baseUrl,
      token: this.apiClient.getToken(),
      maxReconnectDelayMs: MAX_BACKOFF_MS,
      fetchImpl: this.createBridgeFetchImpl(),
      eventSourceFactory: (url) =>
        this.createBridgeEventSource(
          seq,
          url,
          e2eeCtx,
          () => {
            if (this.status !== "live") {
              markLiveAndSync();
            }
          },
          (message) => {
            if (!this.running || seq !== this.connectSeq) return;
            this.handleUnauthorized(message);
          },
        ),
      onOpen: () => {
        markLiveAndSync();
      },
      onEvent: (channel, payload) => {
        if (!this.running || seq !== this.connectSeq) return;
        const mapped = mapControlPlaneEventToMobileSseEvent(channel, payload);
        if (!mapped) return;
        if (DUAL_SOURCE_MAPPED_TYPES.has(mapped.type)) {
          const source = channel === "agent:event" ? "agy" : "rpc";
          const key = JSON.stringify(mapped);
          if (!this.channelDedup.shouldDispatch(source, key)) {
            return;
          }
        }
        this.callbacks.onEvent(mapped);
      },
      onAuthRequired: () => {
        if (!this.running || seq !== this.connectSeq) return;
        this.handleUnauthorized("认证已失效，请重新配对设备");
      },
      onError: (err) => {
        if (!this.running || seq !== this.connectSeq) return;
        this.clearLivenessTimer();
        this.clearSilentStatusTimer();
        const reason = err instanceof Error ? err.message : err ? String(err) : undefined;
        const online = this.isOnlineFn();
        this.setStatus(online ? "reconnecting" : "offline", reason);

        if (this.randomFn) {
          // Deterministic backoff scheduling when a custom randomFn is provided (e.g. unit tests)
          client.close();
          if (this.activeClient === client) {
            this.activeClient = null;
          }
          const delayMs = computeReconnectDelayMs(this.reconnectAttempt, this.randomFn);
          this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 5);
          this.clearReconnectTimer();
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.running || seq !== this.connectSeq) return;
            void this.connect();
          }, delayMs);
        } else {
          this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 5);
        }
      },
    });

    this.activeClient = client;
    client.start();
  }
}
