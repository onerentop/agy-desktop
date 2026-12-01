import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type {
  RelayClientState,
  RelayConnectionStatus,
  RelayLoginInput,
} from "@agy-desktop/shared";
import type { SecretStore } from "./secrets.ts";

const RELAY_AUTH_TOKEN_SECRET = "relay-tunnel-auth-token";

interface PersistedRelayConfig {
  relayUrl: string;
  username: string;
  token: string;
  hostId: string;
  hostName: string;
  autoConnect: boolean;
}

export interface RelayTunnelClientOptions {
  stateFilePath?: string | null;
  secrets?: SecretStore;
  desktopVersion?: string;
  ensureLocalBackend: () => Promise<{ port: number; token: string }>;
  onLog?: (level: "info" | "warn" | "error", message: string) => void;
}

const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
const HEARTBEAT_INTERVAL_MS = 25_000;
const LOCAL_HTTP_TIMEOUT_MS = 25_000;
const VOICE_TRANSCRIBE_HTTP_TIMEOUT_MS = 50_000;

function normalizeRelayUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error("请填写云端中继服务器地址");
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`无效的中继服务器地址：${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("中继服务器地址必须为 http:// 或 https://");
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

function toWebSocketUrl(httpBaseUrl: string, token: string): string {
  const parsed = new URL(httpBaseUrl);
  parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  const basePath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = `${basePath}/relay/agent/ws`;
  parsed.searchParams.set("token", token);
  return parsed.toString();
}

export class RelayTunnelClient {
  private readonly stateFilePath: string | null;
  private readonly secrets?: SecretStore;
  private readonly desktopVersion: string;
  private readonly ensureLocalBackend: () => Promise<{ port: number; token: string }>;
  private readonly onLog?: (level: "info" | "warn" | "error", message: string) => void;

  private config: PersistedRelayConfig;
  private status: RelayConnectionStatus = "disconnected";
  private connectedAt: number | null = null;
  private lastError: string | null = null;

  private ws: WebSocket | null = null;
  private shouldStayConnected = false;
  private reconnectAttempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private readonly activeSseRequests = new Map<string, http.ClientRequest>();

  constructor(options: RelayTunnelClientOptions) {
    this.stateFilePath = options.stateFilePath ?? null;
    this.secrets = options.secrets;
    this.desktopVersion = options.desktopVersion ?? "0.1.0";
    this.ensureLocalBackend = options.ensureLocalBackend;
    this.onLog = options.onLog;
    this.config = this.loadConfig();
  }

  getStatus(): RelayClientState {
    return {
      status: this.status,
      relayUrl: this.config.relayUrl,
      username: this.config.username,
      hostId: this.config.hostId,
      hostName: this.config.hostName,
      loggedIn: Boolean(this.config.token && this.config.relayUrl),
      autoConnect: this.config.autoConnect,
      connectedAt: this.connectedAt,
      lastError: this.lastError,
    };
  }

  async autoConnectIfConfigured(): Promise<void> {
    if (!this.config.autoConnect || !this.config.token || !this.config.relayUrl) {
      return;
    }
    try {
      await this.connect();
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.status = "error";
      this.onLog?.("warn", `[Relay] Auto-connect failed: ${this.lastError}`);
    }
  }

  async loginAndConnect(input: RelayLoginInput): Promise<RelayClientState> {
    const relayUrl = normalizeRelayUrl(input.relayUrl);
    const username = input.username.trim();
    const password = input.password;
    if (!username || !password) {
      throw new Error("请输入用户名和密码");
    }

    const endpoint = input.register ? `${relayUrl}/relay/auth/register` : `${relayUrl}/relay/auth/login`;
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = `无法连接中继服务器：${msg}`;
      this.status = "error";
      throw new Error(this.lastError);
    }
    const rawBody = await response.text();
    let parsed: { token?: string; user?: { username?: string }; error?: string } = {};
    try {
      parsed = JSON.parse(rawBody) as typeof parsed;
    } catch {
      // Non-JSON error body
    }
    if (!response.ok || !parsed.token) {
      throw new Error(parsed.error || `中继登录失败（HTTP ${response.status}）`);
    }

    this.config = {
      relayUrl,
      username: parsed.user?.username || username,
      token: parsed.token,
      hostId: this.config.hostId || `host_${crypto.randomBytes(6).toString("hex")}`,
      hostName: input.hostName?.trim() || this.config.hostName || os.hostname() || "AGY Desktop",
      autoConnect: input.autoConnect ?? true,
    };
    this.saveConfig();
    return this.connect();
  }

  async connect(): Promise<RelayClientState> {
    if (!this.config.relayUrl || !this.config.token) {
      throw new Error("请先登录云端中继账号");
    }

    await this.ensureLocalBackend();
    this.shouldStayConnected = true;
    this.clearReconnectTimer();
    this.lastError = null;

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return this.getStatus();
    }

    await this.openSocket();
    return this.getStatus();
  }

  async disconnect(): Promise<RelayClientState> {
    this.shouldStayConnected = false;
    this.clearTimers();
    this.destroyAllSseStreams();
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try {
        sock.close(1000, "User disconnected");
      } catch {
        // Ignore
      }
    }
    this.status = "disconnected";
    this.connectedAt = null;
    this.lastError = null;
    return this.getStatus();
  }

  async logout(): Promise<RelayClientState> {
    await this.disconnect();
    this.config = {
      relayUrl: this.config.relayUrl,
      username: "",
      token: "",
      hostId: this.config.hostId,
      hostName: this.config.hostName,
      autoConnect: false,
    };
    this.saveConfig();
    return this.getStatus();
  }

  async dispose(): Promise<void> {
    await this.disconnect();
  }

  private openSocket(): Promise<void> {
    this.clearTimers();
    this.status = this.reconnectAttempt > 0 ? "reconnecting" : "connecting";

    const wsUrl = toWebSocketUrl(this.config.relayUrl, this.config.token);
    const socket = new WebSocket(wsUrl);
    this.ws = socket;

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const connectTimeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          socket.close();
        } catch {
          // Ignore
        }
        const err = new Error("连接云端中继超时");
        this.lastError = err.message;
        this.status = "error";
        reject(err);
      }, 15_000);
      connectTimeout.unref?.();

      socket.addEventListener("open", () => {
        socket.send(
          JSON.stringify({
            type: "register",
            hostId: this.config.hostId,
            name: this.config.hostName,
            platform: process.platform,
            desktopVersion: this.desktopVersion,
          }),
        );
      });

      socket.addEventListener("message", (ev) => {
        const text = typeof ev.data === "string" ? ev.data : String(ev.data ?? "");
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(text) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = String(msg.type ?? "");
        if (type === "registered") {
          clearTimeout(connectTimeout);
          this.status = "connected";
          this.connectedAt = Date.now();
          this.lastError = null;
          this.reconnectAttempt = 0;
          this.startHeartbeat(socket);
          this.onLog?.(
            "info",
            `[Relay] Connected to ${this.config.relayUrl} as ${this.config.hostName} (${this.config.hostId})`,
          );
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }

        if (type === "register_error") {
          clearTimeout(connectTimeout);
          const err = new Error(String(msg.error || "中继注册失败"));
          this.lastError = err.message;
          this.status = "error";
          this.shouldStayConnected = false;
          if (!settled) {
            settled = true;
            reject(err);
          }
          return;
        }

        if (type === "http_req") {
          void this.handleTunnelHttpRequest(socket, msg);
          return;
        }

        if (type === "sse_open") {
          void this.handleTunnelSseOpen(socket, msg);
          return;
        }

        if (type === "sse_close") {
          const streamId = String(msg.streamId ?? "");
          const existing = this.activeSseRequests.get(streamId);
          if (existing) {
            this.activeSseRequests.delete(streamId);
            existing.destroy();
          }
        }
      });

      socket.addEventListener("error", () => {
        if (!settled) {
          clearTimeout(connectTimeout);
          settled = true;
          const err = new Error("无法连接到云端中继 WebSocket");
          this.lastError = err.message;
          this.status = "error";
          reject(err);
        }
      });

      socket.addEventListener("close", (ev) => {
        clearTimeout(connectTimeout);
        this.clearHeartbeatTimer();
        this.destroyAllSseStreams();
        if (this.ws === socket) {
          this.ws = null;
        }
        this.connectedAt = null;
        if (!settled) {
          settled = true;
          const err = new Error(ev.reason || `云端中继连接已关闭 (${ev.code})`);
          this.lastError = err.message;
          this.status = "error";
          reject(err);
        }
        if (this.shouldStayConnected && ev.code !== 4003 && ev.code !== 4004) {
          this.scheduleReconnect();
        } else if (!this.shouldStayConnected) {
          this.status = "disconnected";
        }
      });
    });
  }

  private async handleTunnelHttpRequest(
    socket: WebSocket,
    msg: Record<string, unknown>,
  ): Promise<void> {
    const reqId = String(msg.reqId ?? "");
    const method = String(msg.method ?? "GET").toUpperCase();
    const rawPath = String(msg.path ?? "/api/status");
    const body = typeof msg.body === "string" ? msg.body : undefined;
    const incomingHeaders =
      msg.headers && typeof msg.headers === "object"
        ? (msg.headers as Record<string, string>)
        : {};

    const safeSend = (payload: Record<string, unknown>) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(payload));
      }
    };

    try {
      const local = await this.ensureLocalBackend();
      const strippedForwardHeaders = new Set([
        "origin",
        "referer",
        "host",
        "authorization",
        "cookie",
        "content-length",
      ]);
      const headers: Record<string, string> = {};
      for (const [rawKey, rawVal] of Object.entries(incomingHeaders)) {
        const lowerKey = rawKey.trim().toLowerCase();
        if (!lowerKey || strippedForwardHeaders.has(lowerKey)) continue;
        if (typeof rawVal === "string") {
          headers[lowerKey] = rawVal;
        }
      }
      headers.host = `127.0.0.1:${local.port}`;
      headers.authorization = `Bearer ${local.token}`;
      headers["x-agy-remote"] = "1";
      if (body !== undefined) {
        headers["content-length"] = String(Buffer.byteLength(body, "utf8"));
      }

      const normalizedPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
      const requestTimeoutMs = normalizedPath.includes("/api/voice/transcribe")
        ? VOICE_TRANSCRIBE_HTTP_TIMEOUT_MS
        : LOCAL_HTTP_TIMEOUT_MS;

      const result = await new Promise<{
        status: number;
        headers: Record<string, string>;
        body: string;
      }>((resolve, reject) => {
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port: local.port,
            path: normalizedPath,
            method,
            headers,
            timeout: requestTimeoutMs,
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
              const outHeaders: Record<string, string> = {};
              for (const [k, v] of Object.entries(res.headers)) {
                if (typeof v === "string") outHeaders[k.toLowerCase()] = v;
                else if (Array.isArray(v)) outHeaders[k.toLowerCase()] = v.join(", ");
              }
              resolve({
                status: res.statusCode ?? 500,
                headers: outHeaders,
                body: Buffer.concat(chunks).toString("utf8"),
              });
            });
          },
        );
        req.on("timeout", () => {
          req.destroy(new Error("Local backend request timed out"));
        });
        req.on("error", reject);
        if (body !== undefined) {
          req.write(body);
        }
        req.end();
      });

      safeSend({
        type: "http_res",
        reqId,
        status: result.status,
        headers: result.headers,
        body: result.body,
      });
    } catch (err) {
      safeSend({
        type: "http_res",
        reqId,
        error: err instanceof Error ? err.message : "Local backend proxy failed",
      });
    }
  }

  private async handleTunnelSseOpen(
    socket: WebSocket,
    msg: Record<string, unknown>,
  ): Promise<void> {
    const streamId = String(msg.streamId ?? "");
    const rawPath = String(msg.path ?? "/api/events");

    const safeSend = (payload: Record<string, unknown>) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(payload));
      }
    };

    try {
      const normalizedPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
      let safeSsePath = "";
      try {
        const parsedSseUrl = new URL(normalizedPath, "http://127.0.0.1");
        if (
          parsedSseUrl.origin === "http://127.0.0.1" &&
          normalizedPath.startsWith("/api/events") &&
          parsedSseUrl.pathname === "/api/events"
        ) {
          safeSsePath = `${parsedSseUrl.pathname}${parsedSseUrl.search}`;
        }
      } catch {
        safeSsePath = "";
      }
      if (!safeSsePath) {
        safeSend({
          type: "sse_open_ack",
          streamId,
          status: 403,
          error: "Invalid SSE path: must start with /api/events",
        });
        return;
      }

      const local = await this.ensureLocalBackend();
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: local.port,
          path: safeSsePath,
          method: "GET",
          headers: {
            host: `127.0.0.1:${local.port}`,
            accept: "text/event-stream",
            "cache-control": "no-cache",
          },
        },
        (res) => {
          const status = res.statusCode ?? 500;
          if (status >= 400) {
            this.activeSseRequests.delete(streamId);
            safeSend({
              type: "sse_open_ack",
              streamId,
              status,
              error: `Local SSE rejected (${status})`,
            });
            res.resume();
            return;
          }

          safeSend({ type: "sse_open_ack", streamId, status: 200 });
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => {
            safeSend({ type: "sse_chunk", streamId, chunk });
          });
          res.on("end", () => {
            this.activeSseRequests.delete(streamId);
            safeSend({ type: "sse_end", streamId, status: 200 });
          });
          res.on("error", (err) => {
            this.activeSseRequests.delete(streamId);
            safeSend({ type: "sse_end", streamId, status: 502, error: err.message });
          });
        },
      );

      this.activeSseRequests.set(streamId, req);
      req.on("error", (err) => {
        this.activeSseRequests.delete(streamId);
        safeSend({ type: "sse_end", streamId, status: 502, error: err.message });
      });
      req.end();
    } catch (err) {
      safeSend({
        type: "sse_end",
        streamId,
        status: 503,
        error: err instanceof Error ? err.message : "Failed to open local SSE",
      });
    }
  }

  private startHeartbeat(socket: WebSocket): void {
    this.clearHeartbeatTimer();
    this.heartbeatTimer = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "ping", ts: Date.now() }));
      }
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref?.();
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const delay =
      RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)] ??
      15_000;
    this.reconnectAttempt += 1;
    this.status = "reconnecting";
    this.reconnectTimer = setTimeout(() => {
      if (!this.shouldStayConnected) return;
      void this.openSocket().catch(() => {
        // Close listener handles next retry
      });
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private destroyAllSseStreams(): void {
    for (const req of this.activeSseRequests.values()) {
      req.destroy();
    }
    this.activeSseRequests.clear();
  }

  private clearHeartbeatTimer(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHeartbeatTimer();
    this.clearReconnectTimer();
  }

  private loadConfig(): PersistedRelayConfig {
    const defaults: PersistedRelayConfig = {
      relayUrl: "",
      username: "",
      token: "",
      hostId: `host_${crypto.randomBytes(6).toString("hex")}`,
      hostName: os.hostname() || "AGY Desktop",
      autoConnect: true,
    };
    let loaded = defaults;
    if (this.stateFilePath && fs.existsSync(this.stateFilePath)) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(this.stateFilePath, "utf8"),
        ) as Partial<PersistedRelayConfig>;
        loaded = {
          relayUrl: typeof parsed.relayUrl === "string" ? parsed.relayUrl : "",
          username: typeof parsed.username === "string" ? parsed.username : "",
          token: typeof parsed.token === "string" ? parsed.token : "",
          hostId:
            typeof parsed.hostId === "string" && parsed.hostId.trim()
              ? parsed.hostId.trim()
              : defaults.hostId,
          hostName:
            typeof parsed.hostName === "string" && parsed.hostName.trim()
              ? parsed.hostName.trim()
              : defaults.hostName,
          autoConnect: typeof parsed.autoConnect === "boolean" ? parsed.autoConnect : true,
        };
      } catch {
        loaded = defaults;
      }
    }

    if (this.secrets) {
      const secretToken = this.secrets.get(RELAY_AUTH_TOKEN_SECRET);
      if (secretToken && secretToken.length > 0) {
        const hadLegacyDiskToken = loaded.token.trim().length > 0;
        loaded.token = secretToken;
        if (hadLegacyDiskToken) {
          this.config = loaded;
          this.saveConfig();
        }
      } else if (loaded.token.trim().length > 0) {
        try {
          this.secrets.set(RELAY_AUTH_TOKEN_SECRET, loaded.token.trim());
          this.config = loaded;
          this.saveConfig();
        } catch {
          // Keep in-memory token even if secret migration fails
        }
      }
    }

    return loaded;
  }

  private saveConfig(): void {
    let tokenStoredInSecrets = false;
    if (this.secrets) {
      try {
        const trimmedToken = this.config.token.trim();
        if (trimmedToken) {
          this.secrets.set(RELAY_AUTH_TOKEN_SECRET, trimmedToken);
        } else {
          this.secrets.delete(RELAY_AUTH_TOKEN_SECRET);
        }
        tokenStoredInSecrets = true;
      } catch {
        tokenStoredInSecrets = false;
      }
    }
    if (!this.stateFilePath) return;
    const diskConfig: PersistedRelayConfig = {
      ...this.config,
      token: tokenStoredInSecrets ? "" : this.config.token,
    };
    fs.mkdirSync(path.dirname(this.stateFilePath), { recursive: true });
    const tmp = `${this.stateFilePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    const payload = `${JSON.stringify(diskConfig, null, 2)}\n`;
    fs.writeFileSync(tmp, payload, { mode: 0o600 });
    try {
      fs.renameSync(tmp, this.stateFilePath);
    } catch {
      fs.writeFileSync(this.stateFilePath, payload, { mode: 0o600 });
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore
      }
    }
    try {
      fs.chmodSync(this.stateFilePath, 0o600);
    } catch {
      // ignore
    }
  }
}
