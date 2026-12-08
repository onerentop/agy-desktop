import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  computeE2eeKeyFingerprint,
  decryptE2eeJson,
  deriveE2eeSharedKey,
  type E2eeCryptoKey,
  type E2eeRpcRequestPayload,
  type E2eeRpcResponsePayload,
  encryptE2eeJson,
  encryptE2eeText,
  generateE2eeKeyPair,
  isE2eeCryptoAvailable,
  isE2eeEnvelope,
  isValidE2eePublicKey,
  type RelayClientState,
  type RelayConnectionStatus,
  type RelayLoginInput,
} from "@agy-desktop/shared";
import { proxyFetch } from "./networkProxy.ts";
import type { SecretStore } from "./secrets.ts";

const RELAY_AUTH_TOKEN_SECRET = "relay-tunnel-auth-token";
const RELAY_E2EE_PRIVATE_KEY_SECRET = "relay-e2ee-private-key";

interface PersistedRelayConfig {
  relayUrl: string;
  username: string;
  token: string;
  hostId: string;
  hostName: string;
  autoConnect: boolean;
  e2eePublicKey?: string;
  e2eePrivateKey?: string;
  requireE2ee?: boolean;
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

export function sanitizeDecryptedE2eeApiPath(rawPath: unknown): string | null {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (
    !trimmed ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally rejects control characters in decrypted E2EE API paths
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed, "http://127.0.0.1");
  } catch {
    return null;
  }
  if (parsed.origin !== "http://127.0.0.1" || parsed.username || parsed.password) {
    return null;
  }
  if (!parsed.pathname.startsWith("/api/")) {
    return null;
  }
  const rawPathOnly = trimmed.split(/[?#]/, 1)[0] ?? "";
  for (const rawSeg of rawPathOnly.split("/")) {
    if (!rawSeg) continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      return null;
    }
    if (
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      // biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally rejects control characters in decoded path segments
      /[\u0000-\u001f\u007f]/.test(decoded)
    ) {
      return null;
    }
  }
  return `${parsed.pathname}${parsed.search}`;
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
  private e2eeFingerprint: string | null = null;
  private e2eeKeyInitPromise: Promise<{ publicKey: string; privateKey: string } | null> | null =
    null;
  private readonly derivedKeyCache = new Map<string, E2eeCryptoKey>();

  constructor(options: RelayTunnelClientOptions) {
    this.stateFilePath = options.stateFilePath ?? null;
    this.secrets = options.secrets;
    this.desktopVersion = options.desktopVersion ?? "0.1.0";
    this.ensureLocalBackend = options.ensureLocalBackend;
    this.onLog = options.onLog;
    this.config = this.loadConfig();
    void this.ensureE2eeKeyPair().catch(() => {
      // Non-fatal: falls back to transport TLS if WebCrypto is unavailable
    });
  }

  async ensureE2eeKeyPair(): Promise<{ publicKey: string; privateKey: string } | null> {
    if (!isE2eeCryptoAvailable()) return null;
    if (this.config.e2eePublicKey && this.config.e2eePrivateKey) {
      if (!this.e2eeFingerprint) {
        this.e2eeFingerprint = await computeE2eeKeyFingerprint(this.config.e2eePublicKey).catch(
          () => null,
        );
      }
      return {
        publicKey: this.config.e2eePublicKey,
        privateKey: this.config.e2eePrivateKey,
      };
    }
    if (!this.e2eeKeyInitPromise) {
      this.e2eeKeyInitPromise = (async () => {
        const pair = await generateE2eeKeyPair();
        this.config.e2eePublicKey = pair.publicKey;
        this.config.e2eePrivateKey = pair.privateKey;
        this.e2eeFingerprint = await computeE2eeKeyFingerprint(pair.publicKey);
        this.saveConfig();
        return pair;
      })().finally(() => {
        this.e2eeKeyInitPromise = null;
      });
    }
    return this.e2eeKeyInitPromise;
  }

  async rotateE2eeKeyPair(): Promise<RelayClientState> {
    if (!isE2eeCryptoAvailable()) {
      throw new Error("当前运行环境不支持 WebCrypto E2EE 密钥生成");
    }
    const pair = await generateE2eeKeyPair();
    this.config.e2eePublicKey = pair.publicKey;
    this.config.e2eePrivateKey = pair.privateKey;
    this.e2eeFingerprint = await computeE2eeKeyFingerprint(pair.publicKey);
    this.derivedKeyCache.clear();
    this.saveConfig();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: "register",
          hostId: this.config.hostId,
          name: this.config.hostName,
          platform: process.platform,
          desktopVersion: this.desktopVersion,
          e2eePublicKey: pair.publicKey,
        }),
      );
    }
    return this.getStatus();
  }

  setRequireE2ee(requireE2ee: boolean): RelayClientState {
    this.config.requireE2ee = Boolean(requireE2ee);
    this.saveConfig();
    return this.getStatus();
  }

  private async getDerivedKeyForPeer(peerPublicKey: string): Promise<E2eeCryptoKey> {
    const keyPair = await this.ensureE2eeKeyPair();
    if (!keyPair) {
      throw new Error("Host E2EE keypair is not initialized");
    }
    const cacheKey = `${this.config.hostId}:${peerPublicKey}`;
    const cached = this.derivedKeyCache.get(cacheKey);
    if (cached) return cached;
    const derived = await deriveE2eeSharedKey(
      keyPair.privateKey,
      peerPublicKey,
      this.config.hostId,
    );
    if (this.derivedKeyCache.size >= 64) {
      const oldest = this.derivedKeyCache.keys().next().value;
      if (oldest) this.derivedKeyCache.delete(oldest);
    }
    this.derivedKeyCache.set(cacheKey, derived);
    return derived;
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
      e2eePublicKey: this.config.e2eePublicKey ?? null,
      e2eeFingerprint: this.e2eeFingerprint,
      requireE2ee: Boolean(this.config.requireE2ee),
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

    const endpoint = input.register
      ? `${relayUrl}/relay/auth/register`
      : `${relayUrl}/relay/auth/login`;
    let response: Response;
    try {
      response = await proxyFetch(endpoint, {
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
      ...this.config,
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

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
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
      ...this.config,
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
        void (async () => {
          const e2eePair = await this.ensureE2eeKeyPair().catch(() => null);
          if (socket.readyState !== WebSocket.OPEN) return;
          socket.send(
            JSON.stringify({
              type: "register",
              hostId: this.config.hostId,
              name: this.config.hostName,
              platform: process.platform,
              desktopVersion: this.desktopVersion,
              ...(e2eePair?.publicKey ? { e2eePublicKey: e2eePair.publicKey } : {}),
            }),
          );
        })();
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
    let method = String(msg.method ?? "GET").toUpperCase();
    let rawPath = String(msg.path ?? "/api/status");
    let body = typeof msg.body === "string" ? msg.body : undefined;
    let incomingHeaders =
      msg.headers && typeof msg.headers === "object" ? (msg.headers as Record<string, string>) : {};

    const safeSend = (payload: Record<string, unknown>) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(payload));
      }
    };

    try {
      const normalizedIncomingPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
      const isE2eeRpc =
        method === "POST" &&
        (normalizedIncomingPath === "/api/e2ee/rpc" ||
          normalizedIncomingPath.startsWith("/api/e2ee/rpc?"));

      let e2eeSharedKey: E2eeCryptoKey | null = null;
      let hostPubKeyForReply: string | null = null;

      if (isE2eeRpc) {
        const keyPair = await this.ensureE2eeKeyPair();
        if (!keyPair) {
          safeSend({
            type: "http_res",
            reqId,
            status: 501,
            headers: { "content-type": "application/json; charset=utf-8" },
            body: JSON.stringify({ error: "Host E2EE is unavailable" }),
          });
          return;
        }
        let envelope: unknown;
        try {
          envelope = JSON.parse(body ?? "");
        } catch {
          safeSend({
            type: "http_res",
            reqId,
            status: 400,
            headers: { "content-type": "application/json; charset=utf-8" },
            body: JSON.stringify({ error: "Invalid E2EE envelope JSON" }),
          });
          return;
        }
        if (!isE2eeEnvelope(envelope) || !isValidE2eePublicKey(envelope.senderPubKey)) {
          safeSend({
            type: "http_res",
            reqId,
            status: 400,
            headers: { "content-type": "application/json; charset=utf-8" },
            body: JSON.stringify({ error: "Malformed E2EE envelope" }),
          });
          return;
        }
        e2eeSharedKey = await this.getDerivedKeyForPeer(envelope.senderPubKey);
        hostPubKeyForReply = keyPair.publicKey;
        let innerReq: E2eeRpcRequestPayload;
        try {
          innerReq = await decryptE2eeJson<E2eeRpcRequestPayload>(
            e2eeSharedKey,
            envelope,
            `req:${this.config.hostId}`,
          );
        } catch {
          safeSend({
            type: "http_res",
            reqId,
            status: 403,
            headers: { "content-type": "application/json; charset=utf-8" },
            body: JSON.stringify({ error: "E2EE decryption failed (key mismatch or tampered)" }),
          });
          return;
        }
        const innerPath = sanitizeDecryptedE2eeApiPath(innerReq.path);
        if (!innerPath) {
          safeSend({
            type: "http_res",
            reqId,
            status: 400,
            headers: { "content-type": "application/json; charset=utf-8" },
            body: JSON.stringify({ error: "Invalid decrypted API path" }),
          });
          return;
        }
        method = String(innerReq.method ?? "GET").toUpperCase();
        rawPath = innerPath;
        body = typeof innerReq.body === "string" ? innerReq.body : undefined;
        incomingHeaders = {
          ...incomingHeaders,
          ...(innerReq.headers && typeof innerReq.headers === "object" ? innerReq.headers : {}),
        };
      } else if (
        this.config.requireE2ee &&
        !normalizedIncomingPath.startsWith("/api/preview/proxy/") &&
        !normalizedIncomingPath.startsWith("/api/events")
      ) {
        safeSend({
          type: "http_res",
          reqId,
          status: 426,
          headers: { "content-type": "application/json; charset=utf-8" },
          body: JSON.stringify({ error: "End-to-end encryption (E2EE) is required by this host" }),
        });
        return;
      }

      const local = await this.ensureLocalBackend();
      const strippedForwardHeaders = new Set([
        "origin",
        "referer",
        "host",
        "authorization",
        "cookie",
        "content-length",
        "x-agy-e2ee",
        "x-agy-client-pubkey",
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

      if (isE2eeRpc && e2eeSharedKey && hostPubKeyForReply) {
        const responsePayload: E2eeRpcResponsePayload = {
          status: result.status,
          headers: result.headers,
          body: result.body,
          bodyEncoding: "utf8",
        };
        const encryptedReply = await encryptE2eeJson(
          e2eeSharedKey,
          hostPubKeyForReply,
          responsePayload,
          `res:${this.config.hostId}`,
        );
        safeSend({
          type: "http_res",
          reqId,
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "x-agy-e2ee": "1",
          },
          body: JSON.stringify(encryptedReply),
        });
        return;
      }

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
      let ssePeerPubKey: string | null = null;
      try {
        const parsedSseUrl = new URL(normalizedPath, "http://127.0.0.1");
        if (
          parsedSseUrl.origin === "http://127.0.0.1" &&
          normalizedPath.startsWith("/api/events") &&
          parsedSseUrl.pathname === "/api/events"
        ) {
          const rawPub = parsedSseUrl.searchParams.get("e2eePub");
          if (rawPub && isValidE2eePublicKey(rawPub)) {
            ssePeerPubKey = rawPub.trim();
            parsedSseUrl.searchParams.delete("e2eePub");
          }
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

      let sseSharedKey: E2eeCryptoKey | null = null;
      let sseHostPubKey: string | null = null;
      if (ssePeerPubKey) {
        const keyPair = await this.ensureE2eeKeyPair();
        if (keyPair) {
          sseSharedKey = await this.getDerivedKeyForPeer(ssePeerPubKey);
          sseHostPubKey = keyPair.publicKey;
        }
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
          if (!sseSharedKey || !sseHostPubKey) {
            res.on("data", (chunk: string) => {
              safeSend({ type: "sse_chunk", streamId, chunk });
            });
          } else {
            const activeKey = sseSharedKey;
            const activePub = sseHostPubKey;
            let sseBuf = "";
            let sendChain = Promise.resolve();
            const enqueueFrame = (frameText: string) => {
              sendChain = sendChain
                .then(async () => {
                  const trimmed = frameText.trim();
                  if (!trimmed) return;
                  if (trimmed.startsWith(":")) {
                    safeSend({ type: "sse_chunk", streamId, chunk: `${frameText}\n\n` });
                    return;
                  }
                  const env = await encryptE2eeText(
                    activeKey,
                    activePub,
                    frameText,
                    `sse:${this.config.hostId}`,
                  );
                  safeSend({
                    type: "sse_chunk",
                    streamId,
                    chunk: `event: e2ee\ndata: ${JSON.stringify(env)}\n\n`,
                  });
                })
                .catch(() => {
                  // Ignore closed stream encryption failure
                });
            };
            res.on("data", (chunk: string) => {
              sseBuf += chunk.replace(/\r\n/g, "\n");
              let sepIdx = sseBuf.indexOf("\n\n");
              while (sepIdx !== -1) {
                const frame = sseBuf.slice(0, sepIdx);
                sseBuf = sseBuf.slice(sepIdx + 2);
                enqueueFrame(frame);
                sepIdx = sseBuf.indexOf("\n\n");
              }
            });
          }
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
          ...(typeof parsed.e2eePublicKey === "string" && isValidE2eePublicKey(parsed.e2eePublicKey)
            ? { e2eePublicKey: parsed.e2eePublicKey.trim() }
            : {}),
          ...(typeof parsed.e2eePrivateKey === "string" && parsed.e2eePrivateKey.trim()
            ? { e2eePrivateKey: parsed.e2eePrivateKey.trim() }
            : {}),
          requireE2ee: parsed.requireE2ee === true,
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

      const secretPrivKey = this.secrets.get(RELAY_E2EE_PRIVATE_KEY_SECRET);
      if (secretPrivKey && secretPrivKey.length > 0) {
        loaded.e2eePrivateKey = secretPrivKey;
      } else if (loaded.e2eePrivateKey && loaded.e2eePrivateKey.trim().length > 0) {
        try {
          this.secrets.set(RELAY_E2EE_PRIVATE_KEY_SECRET, loaded.e2eePrivateKey.trim());
        } catch {
          // Keep in-memory key
        }
      }
    }

    return loaded;
  }

  private saveConfig(): void {
    let tokenStoredInSecrets = false;
    let e2eeKeyStoredInSecrets = false;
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
      try {
        const trimmedPriv = this.config.e2eePrivateKey?.trim() ?? "";
        if (trimmedPriv) {
          this.secrets.set(RELAY_E2EE_PRIVATE_KEY_SECRET, trimmedPriv);
          e2eeKeyStoredInSecrets = true;
        }
      } catch {
        e2eeKeyStoredInSecrets = false;
      }
    }
    if (!this.stateFilePath) return;
    const diskConfig: PersistedRelayConfig = {
      ...this.config,
      token: tokenStoredInSecrets ? "" : this.config.token,
      ...(e2eeKeyStoredInSecrets ? { e2eePrivateKey: undefined } : {}),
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
