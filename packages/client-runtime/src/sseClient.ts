import { isSameOriginUrl, normalizeServerBaseUrl } from "./connectionTarget.ts";

const MAX_SSE_DEDUP_ENTRIES = 256;
const SSE_DEDUP_TTL_MS = 1_000;

export class DualSourceSseDeduplicator {
  private readonly agyPending = new Map<string, { count: number; ts: number }>();
  private readonly rpcPending = new Map<string, { count: number; ts: number }>();

  private prune(map: Map<string, { count: number; ts: number }>, now: number): void {
    if (map.size < MAX_SSE_DEDUP_ENTRIES) return;
    for (const [k, v] of map.entries()) {
      if (now - v.ts > SSE_DEDUP_TTL_MS) {
        map.delete(k);
      }
    }
    while (map.size >= MAX_SSE_DEDUP_ENTRIES) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  shouldDispatch(source: "agy" | "rpc", key: string): boolean {
    const now = Date.now();
    const otherMap = source === "agy" ? this.rpcPending : this.agyPending;
    const ownMap = source === "agy" ? this.agyPending : this.rpcPending;

    const match = otherMap.get(key);
    if (match && now - match.ts <= SSE_DEDUP_TTL_MS && match.count > 0) {
      if (match.count <= 1) {
        otherMap.delete(key);
      } else {
        match.count -= 1;
      }
      return false;
    }

    this.prune(ownMap, now);
    const existing = ownMap.get(key);
    if (existing && now - existing.ts <= SSE_DEDUP_TTL_MS) {
      existing.count += 1;
      existing.ts = now;
    } else {
      ownMap.set(key, { count: 1, ts: now });
    }
    return true;
  }

  clear(): void {
    this.agyPending.clear();
    this.rpcPending.clear();
  }
}

export interface EventSourceLike {
  onopen: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  addEventListener(type: string, listener: (ev: Event) => void): void;
  close(): void;
}

export type EventSourceFactory = (
  url: string,
  init: { withCredentials: boolean },
) => EventSourceLike;

export interface ControlPlaneSseClientOptions {
  baseUrl: string;
  token?: string | null;
  onEvent: (channel: string, payload: unknown) => void;
  onOpen?: () => void;
  onError?: (error?: unknown) => void;
  onAuthRequired?: () => void;
  fetchImpl?: typeof fetch;
  eventSourceFactory?: EventSourceFactory;
  currentOrigin?: string | null;
  maxReconnectDelayMs?: number;
}

export interface ControlPlaneSseClient {
  start(): void;
  close(): void;
  isConnected(): boolean;
  resetAuthBlock(): void;
}

function readEventDataString(ev: Event): string | null {
  if (typeof ev !== "object" || ev === null || !("data" in ev)) {
    return null;
  }
  const data = (ev as { data?: unknown }).data;
  return typeof data === "string" ? data : null;
}

export function createControlPlaneSseClient(
  options: ControlPlaneSseClientOptions,
): ControlPlaneSseClient {
  const normalizedBaseUrl = normalizeServerBaseUrl(options.baseUrl);
  const sameOrigin = isSameOriginUrl(normalizedBaseUrl, options.currentOrigin);
  const token = options.token?.trim() || null;
  const maxReconnectDelayMs = options.maxReconnectDelayMs ?? 30_000;
  const sseDedup = new DualSourceSseDeduplicator();

  let active = false;
  let eventSource: EventSourceLike | null = null;
  let connecting = false;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let authBlocked = false;

  const buildTicketHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {
      "X-AGY-Requested-With": "1",
      "X-AGY-Remote": "1",
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  };

  const clearReconnectTimer = (): void => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const closeConnection = (): void => {
    clearReconnectTimer();
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
  };

  const scheduleReconnect = (): void => {
    if (!active || authBlocked || reconnectTimer !== null) {
      return;
    }
    const baseDelay = Math.min(maxReconnectDelayMs, 1_000 * 2 ** Math.min(reconnectAttempt, 5));
    const jitter = Math.floor(Math.random() * 400);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void ensureConnected();
    }, baseDelay + jitter);
  };

  const resolveEventSourceFactory = (): EventSourceFactory | null => {
    if (options.eventSourceFactory) {
      return options.eventSourceFactory;
    }
    if (typeof EventSource === "undefined") {
      return null;
    }
    return (url, init) => new EventSource(url, init);
  };

  const ensureConnected = async (): Promise<void> => {
    if (!active || authBlocked || connecting || eventSource !== null) {
      return;
    }
    const createEventSource = resolveEventSourceFactory();
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    if (!createEventSource || typeof fetchImpl !== "function") {
      return;
    }

    connecting = true;
    try {
      const ticketRes = await fetchImpl(`${normalizedBaseUrl}/api/events/ticket`, {
        method: "POST",
        headers: buildTicketHeaders(),
        credentials: sameOrigin ? "include" : "omit",
      });

      if (ticketRes.status === 401) {
        authBlocked = true;
        options.onAuthRequired?.();
        return;
      }

      if (!ticketRes.ok) {
        throw new Error(`Failed to acquire SSE ticket (HTTP ${ticketRes.status})`);
      }

      const ticketData = (await ticketRes.json()) as { ticket?: unknown };
      const ticket = typeof ticketData.ticket === "string" ? ticketData.ticket : "";
      if (!ticket) {
        throw new Error("Missing SSE ticket in response");
      }

      if (!active || authBlocked) {
        return;
      }

      const sseUrl = `${normalizedBaseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`;
      const es = createEventSource(sseUrl, { withCredentials: sameOrigin });
      eventSource = es;

      es.onopen = () => {
        reconnectAttempt = 0;
        options.onOpen?.();
      };

      es.addEventListener("rpc_event", (ev) => {
        const raw = readEventDataString(ev);
        if (raw === null) {
          return;
        }
        try {
          const parsed = JSON.parse(raw) as { channel?: unknown; payload?: unknown };
          if (typeof parsed.channel === "string") {
            if (parsed.channel === "agent:event") {
              const key = JSON.stringify(parsed.payload);
              if (!sseDedup.shouldDispatch("rpc", key)) {
                return;
              }
            }
            options.onEvent(parsed.channel, parsed.payload);
          }
        } catch {
          // Ignore malformed SSE frame
        }
      });

      const handleAgyEvent = (ev: Event) => {
        const raw = readEventDataString(ev);
        if (raw === null) {
          return;
        }
        try {
          const parsed: unknown = JSON.parse(raw);
          const key = JSON.stringify(parsed);
          if (!sseDedup.shouldDispatch("agy", key)) {
            return;
          }
          options.onEvent("agent:event", parsed);
        } catch {
          // Ignore malformed SSE frame
        }
      };

      // Server emits `event: agy` (primary mobile/remote SSE stream); keep `agent_event` alias for compat.
      es.addEventListener("agy", handleAgyEvent);
      es.addEventListener("agent_event", handleAgyEvent);

      es.onerror = (err) => {
        if (eventSource === es) {
          es.close();
          eventSource = null;
        }
        sseDedup.clear();
        options.onError?.(err);
        if (active && !authBlocked) {
          scheduleReconnect();
        }
      };
    } catch (err) {
      options.onError?.(err);
      if (active && !authBlocked) {
        scheduleReconnect();
      }
    } finally {
      connecting = false;
    }
  };

  return {
    start() {
      active = true;
      void ensureConnected();
    },
    close() {
      active = false;
      closeConnection();
      sseDedup.clear();
    },
    isConnected() {
      return eventSource !== null;
    },
    resetAuthBlock() {
      authBlocked = false;
    },
  };
}
