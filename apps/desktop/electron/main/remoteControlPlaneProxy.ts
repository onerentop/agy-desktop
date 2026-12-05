import type { DiagnosticsLogger } from "@agy-desktop/server/diagnosticsLogger";
import { proxyFetch } from "@agy-desktop/server/networkProxy";
import type { SecretStore } from "@agy-desktop/server/secrets";
import {
  ControlPlaneRpcRequestSchema,
  type ControlPlaneRpcResponse,
  isDesktopOnlyRpcMethod,
} from "@agy-desktop/shared";
import type { BrowserWindow } from "electron";

const REMOTE_CONNECTION_SECRET_KEY = "controlPlane.remoteConnection.v1";
const MAX_SSE_DEDUP_ENTRIES = 256;
const SSE_DEDUP_TTL_MS = 1_000;

interface StoredRemoteConnection {
  baseUrl: string;
  token: string;
  label?: string;
}

export interface RemoteTargetSummary {
  mode: "local" | "remote";
  baseUrl?: string;
  label?: string;
}

export interface RemoteControlPlaneProxyDeps {
  secrets?: SecretStore;
  getWindow: () => BrowserWindow | null;
  diagnosticsLogger?: DiagnosticsLogger;
  fetchImpl?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

export function normalizeRemoteBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Remote server URL is required.");
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error(`Invalid remote server URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported remote server protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Embedded credentials in remote server URL are not allowed.");
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

function isJsonResponse(res: Response): boolean {
  const ct = res.headers.get("content-type") ?? "";
  return ct.toLowerCase().includes("application/json");
}

function isRpcResponseEnvelope(value: unknown): value is ControlPlaneRpcResponse {
  if (typeof value !== "object" || value === null || !("ok" in value)) {
    return false;
  }
  const ok = (value as { ok: unknown }).ok;
  return ok === true || ok === false;
}

/**
 * Dual-source SSE deduplicator:
 * AGY servers emit agent events on both `event: agy` (legacy mobile stream) and
 * `event: rpc_event` (`channel: "agent:event"`). Counting matches by opposite source
 * prevents duplicate delivery while never dropping genuinely repeated identical deltas.
 */
class DualSourceSseDeduplicator {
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

export class RemoteControlPlaneProxy {
  private readonly secrets?: SecretStore;
  private readonly getWindow: () => BrowserWindow | null;
  private readonly diagnosticsLogger?: DiagnosticsLogger;
  private readonly fetchFn: (
    input: string | URL | Request,
    init?: RequestInit,
  ) => Promise<Response>;

  // In-memory fallback if SecretStore is not provided (e.g. unit tests)
  private memoryConnection: StoredRemoteConnection | null = null;
  private sseActive = false;
  private sseAbort: AbortController | null = null;
  private sseReconnectTimer: NodeJS.Timeout | null = null;
  private sseReconnectAttempt = 0;
  private sseAuthBlocked = false;
  private readonly sseDedup = new DualSourceSseDeduplicator();

  constructor(deps: RemoteControlPlaneProxyDeps) {
    this.secrets = deps.secrets;
    this.getWindow = deps.getWindow;
    this.diagnosticsLogger = deps.diagnosticsLogger;
    this.fetchFn = deps.fetchImpl ?? proxyFetch;
  }

  private readConnection(): StoredRemoteConnection | null {
    if (!this.secrets) {
      return this.memoryConnection;
    }
    const raw = this.secrets.get(REMOTE_CONNECTION_SECRET_KEY);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null) return null;
      const obj = parsed as Record<string, unknown>;
      const baseUrl =
        typeof obj.baseUrl === "string" && obj.baseUrl.trim()
          ? normalizeRemoteBaseUrl(obj.baseUrl)
          : "";
      const token = typeof obj.token === "string" ? obj.token.trim() : "";
      const label =
        typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : undefined;
      if (!baseUrl || !token) return null;
      return { baseUrl, token, ...(label ? { label } : {}) };
    } catch {
      return null;
    }
  }

  private saveConnection(conn: StoredRemoteConnection): void {
    if (!this.secrets) {
      this.memoryConnection = conn;
      return;
    }
    this.secrets.set(REMOTE_CONNECTION_SECRET_KEY, JSON.stringify(conn), {
      preserveWhitespace: true,
    });
  }

  private clearConnection(): void {
    this.memoryConnection = null;
    this.secrets?.delete(REMOTE_CONNECTION_SECRET_KEY);
  }

  private sendToRenderer(channel: string, payload?: unknown): void {
    const win = this.getWindow();
    if (!win || win.isDestroyed()) return;
    if (payload === undefined) {
      win.webContents.send(channel);
    } else {
      win.webContents.send(channel, payload);
    }
  }

  getTarget(): RemoteTargetSummary {
    const conn = this.readConnection();
    if (!conn) {
      return { mode: "local" };
    }
    return {
      mode: "remote",
      baseUrl: conn.baseUrl,
      ...(conn.label ? { label: conn.label } : {}),
    };
  }

  async pair(input: {
    baseUrl: string;
    code: string;
    deviceName?: string;
  }): Promise<{ baseUrl: string; label: string }> {
    const normalizedBaseUrl = normalizeRemoteBaseUrl(input.baseUrl);
    const trimmedCode = input.code.trim();
    if (!trimmedCode) {
      throw new Error("Pairing code is required.");
    }
    const trimmedLabel = (input.deviceName ?? "AGY Desktop").trim() || "AGY Desktop";

    const response = await this.fetchFn(`${normalizedBaseUrl}/api/pair`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-AGY-Requested-With": "1",
        "X-AGY-Remote": "1",
      },
      body: JSON.stringify({
        code: trimmedCode,
        label: trimmedLabel,
      }),
    });

    let data: Record<string, unknown> | null = null;
    if (isJsonResponse(response)) {
      try {
        const parsed: unknown = await response.json();
        if (typeof parsed === "object" && parsed !== null) {
          data = parsed as Record<string, unknown>;
        }
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const errMsg =
        typeof data?.error === "string"
          ? data.error
          : typeof data?.message === "string"
            ? data.message
            : `Pairing failed (HTTP ${response.status})`;
      throw new Error(errMsg);
    }

    const token = typeof data?.token === "string" ? data.token.trim() : "";
    if (!token) {
      throw new Error("Remote server did not return a pairing token.");
    }

    const deviceObj =
      typeof data?.device === "object" && data.device !== null
        ? (data.device as Record<string, unknown>)
        : null;
    const resolvedLabel =
      typeof deviceObj?.label === "string" && deviceObj.label.trim()
        ? deviceObj.label.trim()
        : trimmedLabel;

    this.stopSse();
    this.sseAuthBlocked = false;
    this.saveConnection({
      baseUrl: normalizedBaseUrl,
      token,
      label: resolvedLabel,
    });

    return {
      baseUrl: normalizedBaseUrl,
      label: resolvedLabel,
    };
  }

  switchLocal(): void {
    this.stopSse();
    this.sseAuthBlocked = false;
    this.clearConnection();
  }

  async checkStatus(): Promise<{ ok: boolean; status: number }> {
    const conn = this.readConnection();
    if (!conn) {
      return { ok: false, status: 401 };
    }
    try {
      const res = await this.fetchFn(`${conn.baseUrl}/api/status`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${conn.token}`,
          "X-AGY-Requested-With": "1",
          "X-AGY-Remote": "1",
        },
      });
      if (!res.ok || !isJsonResponse(res)) {
        return { ok: false, status: res.status };
      }
      const data: unknown = await res.json().catch(() => null);
      const valid = typeof data === "object" && data !== null;
      return { ok: valid, status: res.status };
    } catch {
      return { ok: false, status: 0 };
    }
  }

  async invoke(rawReq: unknown): Promise<unknown> {
    const req = ControlPlaneRpcRequestSchema.parse(rawReq);
    if (isDesktopOnlyRpcMethod(req.method)) {
      throw new Error(`RPC method "${req.method}" is only available on the local desktop host.`);
    }

    const conn = this.readConnection();
    if (!conn) {
      this.sseAuthBlocked = true;
      this.stopSse();
      this.sendToRenderer("agy:remote:authRequired");
      throw new Error("Authentication required");
    }

    const response = await this.fetchFn(`${conn.baseUrl}/api/rpc`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${conn.token}`,
        "X-AGY-Requested-With": "1",
        "X-AGY-Remote": "1",
      },
      body: JSON.stringify({ method: req.method, args: req.args }),
    });

    let parsed: unknown = null;
    if (isJsonResponse(response)) {
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }
    }

    if (response.status === 401) {
      this.sseAuthBlocked = true;
      this.stopSse();
      this.sendToRenderer("agy:remote:authRequired");
      const message =
        isRpcResponseEnvelope(parsed) && !parsed.ok
          ? parsed.error.message
          : "Authentication required";
      throw new Error(message);
    }

    if (isRpcResponseEnvelope(parsed)) {
      if (parsed.ok) {
        return parsed.result;
      }
      throw new Error(parsed.error.message || `RPC failed (${parsed.error.code})`);
    }

    if (!response.ok) {
      const fallbackError =
        typeof parsed === "object" &&
        parsed !== null &&
        "error" in parsed &&
        typeof (parsed as { error?: unknown }).error === "string"
          ? (parsed as { error: string }).error
          : `RPC request failed (HTTP ${response.status})`;
      throw new Error(fallbackError);
    }

    throw new Error(`Unexpected non-JSON RPC response (HTTP ${response.status})`);
  }

  startSse(): void {
    this.sseActive = true;
    this.sseAuthBlocked = false;
    if (this.sseAbort || this.sseReconnectTimer) {
      return;
    }
    void this.connectSseLoop();
  }

  stopSse(): void {
    this.sseActive = false;
    if (this.sseReconnectTimer) {
      clearTimeout(this.sseReconnectTimer);
      this.sseReconnectTimer = null;
    }
    if (this.sseAbort) {
      this.sseAbort.abort();
      this.sseAbort = null;
    }
    this.sseDedup.clear();
  }

  dispose(): void {
    this.stopSse();
  }

  private scheduleSseReconnect(): void {
    if (!this.sseActive || this.sseAuthBlocked || this.sseReconnectTimer) {
      return;
    }
    const baseDelay = Math.min(30_000, 1_000 * 2 ** Math.min(this.sseReconnectAttempt, 5));
    const jitter = Math.floor(Math.random() * 400);
    this.sseReconnectAttempt += 1;
    this.sseReconnectTimer = setTimeout(() => {
      this.sseReconnectTimer = null;
      void this.connectSseLoop();
    }, baseDelay + jitter);
    this.sseReconnectTimer.unref?.();
  }

  private dispatchSseFrame(eventName: string, rawData: string): void {
    if (!rawData) return;
    if (eventName === "rpc_event") {
      try {
        const parsed = JSON.parse(rawData) as { channel?: unknown; payload?: unknown };
        if (typeof parsed.channel !== "string") return;
        if (parsed.channel === "agent:event") {
          const payloadKey = JSON.stringify(parsed.payload);
          if (!this.sseDedup.shouldDispatch("rpc", payloadKey)) {
            return;
          }
        }
        this.sendToRenderer("agy:remote:event", {
          channel: parsed.channel,
          payload: parsed.payload,
        });
      } catch {
        // Ignore malformed SSE frame
      }
      return;
    }

    if (eventName === "agy" || eventName === "agent_event") {
      try {
        const parsed: unknown = JSON.parse(rawData);
        const payloadKey = JSON.stringify(parsed);
        if (!this.sseDedup.shouldDispatch("agy", payloadKey)) {
          return;
        }
        this.sendToRenderer("agy:remote:event", {
          channel: "agent:event",
          payload: parsed,
        });
      } catch {
        // Ignore malformed SSE frame
      }
    }
  }

  private async connectSseLoop(): Promise<void> {
    if (!this.sseActive || this.sseAuthBlocked) return;
    const conn = this.readConnection();
    if (!conn) {
      this.sseAuthBlocked = true;
      this.sendToRenderer("agy:remote:authRequired");
      return;
    }

    const abort = new AbortController();
    this.sseAbort = abort;

    try {
      const ticketRes = await this.fetchFn(`${conn.baseUrl}/api/events/ticket`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${conn.token}`,
          "X-AGY-Requested-With": "1",
          "X-AGY-Remote": "1",
        },
        signal: abort.signal,
      });

      if (ticketRes.status === 401) {
        this.sseAuthBlocked = true;
        this.sendToRenderer("agy:remote:authRequired");
        return;
      }
      if (!ticketRes.ok || !isJsonResponse(ticketRes)) {
        throw new Error(`Failed to acquire remote SSE ticket (HTTP ${ticketRes.status})`);
      }

      const ticketData = (await ticketRes.json()) as { ticket?: unknown };
      const ticket = typeof ticketData.ticket === "string" ? ticketData.ticket : "";
      if (!ticket) {
        throw new Error("Missing SSE ticket in response");
      }

      const streamRes = await this.fetchFn(
        `${conn.baseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`,
        {
          method: "GET",
          headers: {
            Accept: "text/event-stream",
            "X-AGY-Requested-With": "1",
            "X-AGY-Remote": "1",
          },
          signal: abort.signal,
        },
      );

      if (streamRes.status === 401) {
        this.sseAuthBlocked = true;
        this.sendToRenderer("agy:remote:authRequired");
        return;
      }
      if (!streamRes.ok || !streamRes.body) {
        throw new Error(`Remote SSE stream failed (HTTP ${streamRes.status})`);
      }

      this.sseReconnectAttempt = 0;
      const reader = streamRes.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (this.sseActive && !abort.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundaryIdx = buffer.search(/\r?\n\r?\n/);
        while (boundaryIdx !== -1) {
          const rawBlock = buffer.slice(0, boundaryIdx);
          const sepLen = buffer.startsWith("\r\n\r\n", boundaryIdx) ? 4 : 2;
          buffer = buffer.slice(boundaryIdx + sepLen);

          let eventName = "message";
          const dataLines: string[] = [];
          for (const rawLine of rawBlock.split(/\r?\n/)) {
            if (!rawLine || rawLine.startsWith(":")) continue;
            if (rawLine.startsWith("event:")) {
              eventName = rawLine.slice(6).trim();
            } else if (rawLine.startsWith("data:")) {
              dataLines.push(rawLine.slice(5).trimStart());
            }
          }
          if (dataLines.length > 0) {
            this.dispatchSseFrame(eventName, dataLines.join("\n"));
          }

          boundaryIdx = buffer.search(/\r?\n\r?\n/);
        }
      }
    } catch (err) {
      if (!abort.signal.aborted) {
        this.diagnosticsLogger?.log(
          "main",
          "warn",
          `Remote control-plane SSE error: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } finally {
      if (this.sseAbort === abort) {
        this.sseAbort = null;
      }
      if (this.sseActive && !this.sseAuthBlocked) {
        this.scheduleSseReconnect();
      }
    }
  }
}
