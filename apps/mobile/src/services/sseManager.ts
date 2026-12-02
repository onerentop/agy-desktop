import { decryptE2eeText, isE2eeEnvelope } from "@agy-desktop/shared";
import type { ConnectionStatus, MobileSseEvent } from "../types/mobile.ts";
import { type MobileApiClient, MobileApiError } from "./apiClient.ts";
import { getMobileBridge, type MobileBridge, type SseSubscriptionHandle } from "./nativeBridge.ts";

const MAX_BACKOFF_MS = 15_000;
const BASE_BACKOFF_MS = 1_000;
const MAX_JITTER_MS = 400;
const DEFAULT_SSE_LIVENESS_TIMEOUT_MS = 45_000;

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
  private readonly randomFn: () => number;
  private readonly isOnlineFn: () => boolean;
  private readonly livenessTimeoutMs: number;
  private readonly backgroundGraceMs: number;
  private readonly silentReconnectMs: number;
  private readonly shouldKeepAliveInBackground: () => boolean;

  private connectSeq = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private livenessTimer: ReturnType<typeof setTimeout> | null = null;
  private pauseGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private silentStatusTimer: ReturnType<typeof setTimeout> | null = null;
  private activeHandle: SseSubscriptionHandle | null = null;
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
    this.randomFn = options.randomFn ?? Math.random;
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
    const handle = this.activeHandle;
    this.activeHandle = null;
    if (handle) {
      void handle.close().catch(() => {
        // ignore
      });
    }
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
    const handle = this.activeHandle;
    this.activeHandle = null;
    if (handle) {
      void handle.close().catch(() => {
        // ignore
      });
    }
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

  private async connect(): Promise<void> {
    if (!this.running) return;
    const seq = ++this.connectSeq;
    this.clearReconnectTimer();

    const prevHandle = this.activeHandle;
    this.activeHandle = null;
    if (prevHandle) {
      await prevHandle.close().catch(() => {
        // ignore
      });
    }
    if (!this.running || seq !== this.connectSeq) return;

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

    let ticket: string;
    try {
      const issued = await this.apiClient.issueSseTicket();
      ticket = issued?.ticket ?? "";
    } catch (err) {
      if (!this.running || seq !== this.connectSeq) return;
      if (err instanceof MobileApiError && err.code === "unauthorized") {
        this.running = false;
        this.setStatus("unauthorized", err.message);
        this.callbacks.onUnauthorized(err.message);
        return;
      }
      this.scheduleReconnect(err instanceof Error ? err.message : String(err));
      return;
    }

    if (!this.running || seq !== this.connectSeq) return;
    if (!ticket) {
      this.scheduleReconnect("服务端未返回有效 SSE 票据");
      return;
    }

    const e2eeCtx = this.apiClient.isE2eeEnabled()
      ? await this.apiClient.getE2eeContext().catch(() => null)
      : null;
    if (!this.running || seq !== this.connectSeq) return;

    const sseUrl = e2eeCtx
      ? `${this.apiClient.baseUrl}/api/events?ticket=${encodeURIComponent(ticket)}&e2eePub=${encodeURIComponent(e2eeCtx.clientPublicKey)}`
      : `${this.apiClient.baseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`;
    const sseId = `agy-sse-${seq}`;
    let erroredBeforeResolve = false;
    let decryptChain = Promise.resolve();

    const markLiveAndSync = () => {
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

    const dispatchDecodedEvent = (eventName: string, data: string) => {
      if (!this.running || seq !== this.connectSeq) return;
      if (eventName === "connected") {
        if (this.status !== "live") {
          markLiveAndSync();
        }
        return;
      }
      if (eventName !== "agy" && eventName !== "message") return;
      try {
        const parsed = JSON.parse(data) as MobileSseEvent;
        if (parsed && typeof parsed === "object" && "type" in parsed) {
          this.callbacks.onEvent(parsed);
        }
      } catch {
        // Ignore malformed JSON frames
      }
    };

    try {
      const handle = await this.bridge.openSse({
        id: sseId,
        url: sseUrl,
        headers: {
          Accept: "text/event-stream",
          "Cache-Control": "no-cache",
        },
        onOpen: () => {
          if (!this.running || seq !== this.connectSeq) return;
          markLiveAndSync();
        },
        onEvent: (eventName, data) => {
          if (!this.running || seq !== this.connectSeq) return;
          this.resetLivenessWatchdog(seq);
          if (eventName === "e2ee" && e2eeCtx) {
            decryptChain = decryptChain
              .then(async () => {
                if (!this.running || seq !== this.connectSeq) return;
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
                  dispatchDecodedEvent(innerEvent, dataLines.join("\n"));
                }
              })
              .catch(() => {
                // Ignore undecryptable or stale frame
              });
            return;
          }
          dispatchDecodedEvent(eventName, data);
        },
        onError: (message, status) => {
          if (!this.running || seq !== this.connectSeq) return;
          erroredBeforeResolve = true;
          this.clearLivenessTimer();
          const current = this.activeHandle;
          this.activeHandle = null;
          if (current) {
            void current.close().catch(() => {
              // ignore
            });
          }
          if (status === 401) {
            this.running = false;
            this.setStatus("unauthorized", message);
            this.callbacks.onUnauthorized(message);
            return;
          }
          this.scheduleReconnect(message);
        },
      });

      if (
        !this.running ||
        seq !== this.connectSeq ||
        erroredBeforeResolve ||
        this.status === "disconnected" ||
        this.status === "unauthorized" ||
        this.status === "offline"
      ) {
        await handle.close().catch(() => {
          // ignore
        });
        return;
      }
      this.activeHandle = handle;
    } catch (err) {
      if (!this.running || seq !== this.connectSeq) return;
      this.scheduleReconnect(err instanceof Error ? err.message : String(err));
    }
  }

  private scheduleReconnect(reason?: string): void {
    if (!this.running) return;
    this.clearSilentStatusTimer();
    const online = this.isOnlineFn();
    this.setStatus(online ? "reconnecting" : "offline", reason);

    const delayMs = computeReconnectDelayMs(this.reconnectAttempt, this.randomFn);
    this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 5);
    this.clearReconnectTimer();
    const expectedSeq = this.connectSeq;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.running || expectedSeq !== this.connectSeq) return;
      void this.connect();
    }, delayMs);
  }
}
