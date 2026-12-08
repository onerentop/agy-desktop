import crypto from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import { RelayAuthStore, type RelayHostRecord, type VerifiedRelayToken } from "./authStore.ts";
import { acceptWebSocketUpgrade, type SimpleWebSocket } from "./wsServer.ts";

export interface RelayServerOptions {
  host?: string;
  port?: number;
  publicBaseUrl?: string;
  trustProxy?: boolean;
  allowedHosts?: string[];
  dataFilePath?: string | null;
  jwtSecret?: string;
  allowRegistration?: boolean;
  seedAdmin?: { username: string; password: string } | null;
  requestTimeoutMs?: number;
}

interface PendingHttpTunnelCall {
  resolve: (res: TunnelHttpResponse) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface ActiveSseStream {
  streamId: string;
  hostId: string;
  res: ServerResponse;
  opened: boolean;
  openTimer: NodeJS.Timeout;
}

interface ActiveAgentSession {
  hostId: string;
  userId: string;
  username: string;
  name: string;
  platform: string;
  desktopVersion: string;
  e2eePublicKey?: string;
  connectedAt: number;
  lastHeartbeatAt: number;
  lastPongAt: number;
  ws: SimpleWebSocket;
  pendingHttp: Map<string, PendingHttpTunnelCall>;
  activeSse: Map<string, ActiveSseStream>;
}

interface TunnelHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  bodyEncoding?: "utf8" | "base64";
}

interface SseTicketEntry {
  hostId: string;
  userId: string;
  expiresAt: number;
}

const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB
const DEFAULT_TUNNEL_TIMEOUT_MS = 30_000;
const VOICE_TRANSCRIBE_TUNNEL_TIMEOUT_MS = 50_000;
const SSE_TICKET_TTL_MS = 45_000;
const AUTH_RATE_WINDOW_MS = 5 * 60 * 1000;
const AUTH_MAX_FAILURES = 20;
const MAX_AUTH_FAILURE_ENTRIES = 10_000;
const MAX_PENDING_HTTP_PER_AGENT = 128;
const MAX_ACTIVE_SSE_PER_AGENT = 32;
const MAX_SSE_TICKETS = 2048;
const MAX_SSE_RES_BACKPRESSURE_BYTES = 2 * 1024 * 1024; // 2 MiB
const VALID_HOST_HEADER_RE = /^(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::\d{1,5})?$/;

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

function readBodyBuffer(req: IncomingMessage, maxBytes = MAX_REQUEST_BODY_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const buf = await readBodyBuffer(req, 128 * 1024);
  if (buf.length === 0) return {};
  try {
    const parsed = JSON.parse(buf.toString("utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new Error("Invalid JSON body");
  }
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  if (res.writableEnded) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(payload);
}

function isOriginAllowed(origin: string, allowedHosts: ReadonlySet<string>): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  const host = parsed.host.toLowerCase();
  return allowedHosts.has(hostname) || allowedHosts.has(host);
}

function setCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  allowedHosts?: ReadonlySet<string>,
): void {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
  const enforceAllowlist = Boolean(allowedHosts && allowedHosts.size > 0);
  if (enforceAllowlist && allowedHosts) {
    res.setHeader("Vary", "Origin");
    if (origin && isOriginAllowed(origin, allowedHosts)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
    }
  } else if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  } else {
    res.setHeader("Access-Control-Allow-Origin", "*");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, X-AGY-Remote, X-AGY-Device-Id, X-AGY-Device-Name, X-AGY-E2EE, X-AGY-Client-PubKey",
  );
  res.setHeader("Access-Control-Max-Age", "600");
}

function extractBearerToken(req: IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === "string") {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

function resolveClientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = req.headers["x-forwarded-for"];
    if (typeof xff === "string" && xff.trim()) {
      const parts = xff
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p.length > 0 && net.isIP(p) !== 0);
      const rightmost = parts[parts.length - 1];
      if (rightmost) return rightmost;
    }
  }
  return req.socket.remoteAddress ?? "unknown";
}

function isValidHostHeader(host: string): boolean {
  if (!host || host.length > 255 || !VALID_HOST_HEADER_RE.test(host)) {
    return false;
  }
  const portIdx = host.lastIndexOf(":");
  if (portIdx > -1 && !host.endsWith("]")) {
    const portNum = Number.parseInt(host.slice(portIdx + 1), 10);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return false;
    }
  }
  return true;
}

function sanitizeHostId(raw: unknown): string {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .slice(0, 64);
  return cleaned;
}

export class AgyRelayServer {
  private readonly host: string;
  private readonly requestedPort: number;
  private readonly publicBaseUrl: string;
  private readonly trustProxy: boolean;
  private readonly allowedHosts: Set<string>;
  private readonly hasWildcardAllowedHost: boolean;
  private readonly allowRegistration: boolean;
  private readonly requestTimeoutMs: number;
  readonly authStore: RelayAuthStore;

  private server: http.Server | null = null;
  private boundPort = 0;
  private readonly agentsByHostId = new Map<string, ActiveAgentSession>();
  private readonly sseTickets = new Map<string, SseTicketEntry>();
  private readonly authFailures = new Map<string, { count: number; windowStart: number }>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(options: RelayServerOptions = {}) {
    this.host = options.host ?? "0.0.0.0";
    this.requestedPort = options.port ?? 8787;
    this.publicBaseUrl = (options.publicBaseUrl ?? "").trim().replace(/\/+$/, "");
    this.trustProxy = options.trustProxy === true;
    const rawAllowedHosts = (options.allowedHosts ?? []).map((h) => h.trim().toLowerCase());
    this.hasWildcardAllowedHost = rawAllowedHosts.includes("*");
    this.allowedHosts = new Set(rawAllowedHosts.filter((h) => isValidHostHeader(h)));
    this.allowRegistration = options.allowRegistration ?? true;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_TUNNEL_TIMEOUT_MS;
    this.authStore = new RelayAuthStore({
      dataFilePath: options.dataFilePath,
      jwtSecret: options.jwtSecret,
      seedAdmin: options.seedAdmin,
    });
  }

  get port(): number {
    return this.boundPort;
  }

  async start(): Promise<{ host: string; port: number }> {
    if (this.server?.listening) {
      return { host: this.host, port: this.boundPort };
    }

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });

    server.on("upgrade", (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.requestedPort, this.host, () => {
        server.off("error", reject);
        resolve();
      });
    });

    const addr = server.address();
    this.boundPort =
      addr && typeof addr === "object" && typeof addr.port === "number"
        ? addr.port
        : this.requestedPort;
    this.server = server;

    this.heartbeatTimer = setInterval(() => {
      this.pruneExpiredTickets();
      const now = Date.now();
      for (const agent of Array.from(this.agentsByHostId.values())) {
        if (!agent.ws.isOpen || now - agent.lastPongAt > 90_000) {
          agent.ws.close(1001, "Heartbeat timeout");
          this.cleanupAgent(agent);
        } else {
          agent.ws.ping("hb");
        }
      }
    }, 25_000);
    this.heartbeatTimer.unref?.();

    return { host: this.host, port: this.boundPort };
  }

  async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    for (const agent of Array.from(this.agentsByHostId.values())) {
      agent.ws.close(1001, "Relay shutting down");
      this.cleanupAgent(agent);
    }
    this.sseTickets.clear();

    const srv = this.server;
    this.server = null;
    if (srv) {
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
      });
    }
  }

  private resolvePublicOrigin(req: IncomingMessage): string | null {
    if (this.publicBaseUrl) return this.publicBaseUrl;

    let proto = "http";
    if (this.trustProxy) {
      const forwardedProto = String(req.headers["x-forwarded-proto"] ?? "")
        .split(",")[0]
        ?.trim()
        .toLowerCase();
      if (forwardedProto === "https" || forwardedProto === "http") {
        proto = forwardedProto;
      }
    }

    if (this.trustProxy && this.allowedHosts.size > 0) {
      const forwardedHost = String(req.headers["x-forwarded-host"] ?? "")
        .split(",")[0]
        ?.trim();
      if (forwardedHost) {
        if (!isValidHostHeader(forwardedHost)) return null;
        if (!this.allowedHosts.has(forwardedHost.toLowerCase())) return null;
        return `${proto}://${forwardedHost}`;
      }
    }

    const rawHost = String(req.headers.host ?? "").trim();
    const host = rawHost || `127.0.0.1:${this.boundPort}`;
    if (!isValidHostHeader(host)) {
      return null;
    }
    if (this.allowedHosts.size > 0 && !this.allowedHosts.has(host.toLowerCase())) {
      return null;
    }
    return `${proto}://${host}`;
  }

  private checkAuthRateLimit(key: string): boolean {
    const now = Date.now();
    const rec = this.authFailures.get(key);
    if (!rec) return true;
    if (now - rec.windowStart >= AUTH_RATE_WINDOW_MS) {
      this.authFailures.delete(key);
      return true;
    }
    return rec.count < AUTH_MAX_FAILURES;
  }

  private recordAuthFailure(key: string): void {
    const now = Date.now();
    const rec = this.authFailures.get(key);
    if (!rec || now - rec.windowStart >= AUTH_RATE_WINDOW_MS) {
      if (!rec && this.authFailures.size >= MAX_AUTH_FAILURE_ENTRIES) {
        this.pruneExpiredAuthFailures(now);
        if (this.authFailures.size >= MAX_AUTH_FAILURE_ENTRIES) {
          const oldestKey = this.authFailures.keys().next().value;
          if (oldestKey !== undefined) {
            this.authFailures.delete(oldestKey);
          }
        }
      }
      this.authFailures.set(key, { count: 1, windowStart: now });
    } else {
      rec.count += 1;
    }
  }

  private pruneExpiredAuthFailures(now = Date.now()): void {
    for (const [key, rec] of this.authFailures.entries()) {
      if (now - rec.windowStart >= AUTH_RATE_WINDOW_MS) {
        this.authFailures.delete(key);
      }
    }
  }

  private pruneExpiredTickets(): void {
    const now = Date.now();
    for (const [ticket, entry] of this.sseTickets.entries()) {
      if (entry.expiresAt <= now) {
        this.sseTickets.delete(ticket);
      }
    }
    this.pruneExpiredAuthFailures(now);
  }

  private authenticateRequest(req: IncomingMessage): VerifiedRelayToken | null {
    const token = extractBearerToken(req);
    return this.authStore.verifyToken(token);
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const parsedUrl = new URL(req.url ?? "/", "http://relay.local");
    if (parsedUrl.pathname !== "/relay/agent/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const origin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
    const enforceOriginAllowlist = !this.hasWildcardAllowedHost && this.allowedHosts.size > 0;
    if (origin && enforceOriginAllowlist && !isOriginAllowed(origin, this.allowedHosts)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const tokenFromHeader = extractBearerToken(req);
    const tokenFromQuery = parsedUrl.searchParams.get("token");
    const verified = this.authStore.verifyToken(tokenFromHeader ?? tokenFromQuery);
    if (!verified) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const ws = acceptWebSocketUpgrade(req, socket, head);
    if (!ws) return;

    let boundAgent: ActiveAgentSession | null = null;
    const authTimeout = setTimeout(() => {
      if (!boundAgent) {
        ws.close(4001, "Register timeout");
      }
    }, 15_000);
    authTimeout.unref?.();

    ws.on("pong", () => {
      if (boundAgent) {
        const now = Date.now();
        boundAgent.lastPongAt = now;
        boundAgent.lastHeartbeatAt = now;
        this.authStore.touchHost(boundAgent.hostId);
      }
    });

    ws.on("message", (raw: string) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(msg.type ?? "");
      if (type === "ping") {
        if (boundAgent) {
          boundAgent.lastHeartbeatAt = Date.now();
          this.authStore.touchHost(boundAgent.hostId);
        }
        ws.sendText(JSON.stringify({ type: "pong", ts: Date.now() }));
        return;
      }

      if (type === "register") {
        clearTimeout(authTimeout);
        const hostId =
          sanitizeHostId(msg.hostId) || `host_${crypto.randomBytes(6).toString("hex")}`;
        const name = String(msg.name ?? "AGY Desktop").trim() || "AGY Desktop";
        const platform = String(msg.platform ?? "desktop").trim() || "desktop";
        const desktopVersion = String(msg.desktopVersion ?? "0.1.0").trim() || "0.1.0";
        const rawE2eePub = typeof msg.e2eePublicKey === "string" ? msg.e2eePublicKey.trim() : "";
        const e2eePublicKey = /^[A-Za-z0-9_-]{40,260}$/.test(rawE2eePub) ? rawE2eePub : undefined;

        let hostRecord: RelayHostRecord;
        try {
          hostRecord = this.authStore.upsertHost({
            hostId,
            userId: verified.userId,
            name,
            platform,
            desktopVersion,
            ...(e2eePublicKey ? { e2eePublicKey } : {}),
          });
        } catch (err) {
          ws.sendText(
            JSON.stringify({
              type: "register_error",
              error: err instanceof Error ? err.message : "Host registration rejected",
            }),
          );
          ws.close(4003, "Host ownership mismatch");
          return;
        }

        const now = Date.now();
        // In-place refresh when the same socket re-registers the same hostId (e.g. E2EE key rotation)
        // so in-flight HTTP requests and active SSE streams stay alive instead of getting torn down.
        if (boundAgent && boundAgent.hostId === hostRecord.hostId) {
          boundAgent.name = hostRecord.name;
          boundAgent.platform = hostRecord.platform;
          boundAgent.desktopVersion = hostRecord.desktopVersion;
          if (hostRecord.e2eePublicKey) {
            boundAgent.e2eePublicKey = hostRecord.e2eePublicKey;
          } else {
            delete boundAgent.e2eePublicKey;
          }
          boundAgent.lastHeartbeatAt = now;
        } else {
          if (boundAgent) {
            this.cleanupAgent(boundAgent);
            boundAgent = null;
          }
          const existing = this.agentsByHostId.get(hostId);
          if (existing && existing.ws !== ws) {
            existing.ws.close(4000, "Replaced by newer connection");
            this.cleanupAgent(existing);
          }

          boundAgent = {
            hostId: hostRecord.hostId,
            userId: verified.userId,
            username: verified.username,
            name: hostRecord.name,
            platform: hostRecord.platform,
            desktopVersion: hostRecord.desktopVersion,
            ...(hostRecord.e2eePublicKey ? { e2eePublicKey: hostRecord.e2eePublicKey } : {}),
            connectedAt: now,
            lastHeartbeatAt: now,
            lastPongAt: now,
            ws,
            pendingHttp: new Map(),
            activeSse: new Map(),
          };
          this.agentsByHostId.set(hostId, boundAgent);
        }

        ws.sendText(
          JSON.stringify({
            type: "registered",
            hostId: hostRecord.hostId,
            name: hostRecord.name,
            username: verified.username,
          }),
        );
        return;
      }

      if (!boundAgent) return;
      boundAgent.lastHeartbeatAt = Date.now();

      if (type === "http_res") {
        const reqId = String(msg.reqId ?? "");
        const pending = boundAgent.pendingHttp.get(reqId);
        if (!pending) return;
        boundAgent.pendingHttp.delete(reqId);
        clearTimeout(pending.timer);
        if (typeof msg.error === "string" && msg.error) {
          pending.reject(new Error(msg.error));
          return;
        }
        pending.resolve({
          status: typeof msg.status === "number" ? msg.status : 502,
          headers:
            msg.headers && typeof msg.headers === "object"
              ? (msg.headers as Record<string, string>)
              : {},
          body: typeof msg.body === "string" ? msg.body : "",
          bodyEncoding: msg.bodyEncoding === "base64" ? "base64" : "utf8",
        });
        return;
      }

      if (type === "sse_open_ack") {
        const streamId = String(msg.streamId ?? "");
        const stream = boundAgent.activeSse.get(streamId);
        if (!stream || stream.opened) return;
        clearTimeout(stream.openTimer);
        const status = typeof msg.status === "number" ? msg.status : 200;
        if (status >= 400) {
          boundAgent.activeSse.delete(streamId);
          sendJson(stream.res, status, {
            error: typeof msg.error === "string" ? msg.error : "Upstream SSE rejected",
          });
          return;
        }
        stream.opened = true;
        stream.res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        stream.res.write(": relay-connected\n\n");
        return;
      }

      if (type === "sse_chunk") {
        const streamId = String(msg.streamId ?? "");
        const stream = boundAgent.activeSse.get(streamId);
        if (!stream || stream.res.writableEnded) return;
        if (!stream.opened) {
          clearTimeout(stream.openTimer);
          stream.opened = true;
          stream.res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          });
        }
        const chunk = typeof msg.chunk === "string" ? msg.chunk : "";
        if (chunk) {
          if (stream.res.writableLength > MAX_SSE_RES_BACKPRESSURE_BYTES) {
            clearTimeout(stream.openTimer);
            boundAgent.activeSse.delete(streamId);
            try {
              stream.res.destroy();
            } catch {
              // Ignore destroy error
            }
            if (boundAgent.ws.isOpen) {
              boundAgent.ws.sendText(JSON.stringify({ type: "sse_close", streamId }));
            }
            return;
          }
          try {
            stream.res.write(chunk);
          } catch {
            clearTimeout(stream.openTimer);
            boundAgent.activeSse.delete(streamId);
            if (boundAgent.ws.isOpen) {
              boundAgent.ws.sendText(JSON.stringify({ type: "sse_close", streamId }));
            }
          }
        }
        return;
      }

      if (type === "sse_end") {
        const streamId = String(msg.streamId ?? "");
        const stream = boundAgent.activeSse.get(streamId);
        if (!stream) return;
        clearTimeout(stream.openTimer);
        boundAgent.activeSse.delete(streamId);
        if (!stream.opened) {
          const status = typeof msg.status === "number" ? msg.status : 502;
          sendJson(stream.res, status, {
            error: typeof msg.error === "string" ? msg.error : "SSE stream ended before open",
          });
        } else if (!stream.res.writableEnded) {
          stream.res.end();
        }
      }
    });

    ws.on("close", () => {
      clearTimeout(authTimeout);
      if (boundAgent) {
        this.cleanupAgent(boundAgent);
      }
    });
  }

  private cleanupAgent(agent: ActiveAgentSession): void {
    if (this.agentsByHostId.get(agent.hostId) === agent) {
      this.agentsByHostId.delete(agent.hostId);
    }
    for (const [, pending] of agent.pendingHttp.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Desktop host disconnected"));
    }
    agent.pendingHttp.clear();

    for (const [, stream] of agent.activeSse.entries()) {
      clearTimeout(stream.openTimer);
      if (!stream.opened) {
        sendJson(stream.res, 503, { error: "Desktop host disconnected" });
      } else if (!stream.res.writableEnded) {
        stream.res.end();
      }
    }
    agent.activeSse.clear();
  }

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    setCorsHeaders(req, res, this.hasWildcardAllowedHost ? undefined : this.allowedHosts);
    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url ?? "/", "http://relay.local");
    const pathname = parsedUrl.pathname;

    try {
      if (method === "GET" && (pathname === "/" || pathname === "/relay/health")) {
        sendJson(res, 200, {
          ok: true,
          service: "agy-relay",
          onlineHosts: this.agentsByHostId.size,
          allowRegistration: this.allowRegistration || this.authStore.getUserCount() === 0,
        });
        return;
      }

      if (method === "POST" && pathname === "/relay/auth/register") {
        const ipKey = `ip:${resolveClientIp(req, this.trustProxy)}`;
        if (!this.checkAuthRateLimit(ipKey)) {
          sendJson(res, 429, { error: "尝试次数过多，请稍后再试" });
          return;
        }
        const canRegister = this.allowRegistration || this.authStore.getUserCount() === 0;
        if (!canRegister) {
          sendJson(res, 403, { error: "当前中继服务器已关闭公开注册" });
          return;
        }
        const body = await readJsonBody(req);
        const username = String(body.username ?? "");
        const password = String(body.password ?? "");
        const userKey = username.trim() ? `user:${username.trim().toLowerCase()}` : null;
        if (userKey && !this.checkAuthRateLimit(userKey)) {
          sendJson(res, 429, { error: "尝试次数过多，请稍后再试" });
          return;
        }
        try {
          const user = await this.authStore.createUserAsync(username, password);
          const token = this.authStore.signToken(user);
          sendJson(res, 201, {
            token,
            user: { id: user.id, username: user.username },
          });
        } catch (err) {
          this.recordAuthFailure(ipKey);
          if (userKey) this.recordAuthFailure(userKey);
          sendJson(res, 400, { error: err instanceof Error ? err.message : "注册失败" });
        }
        return;
      }

      if (method === "POST" && pathname === "/relay/auth/login") {
        const ipKey = `ip:${resolveClientIp(req, this.trustProxy)}`;
        if (!this.checkAuthRateLimit(ipKey)) {
          sendJson(res, 429, { error: "登录尝试过于频繁，请 5 分钟后再试" });
          return;
        }
        const body = await readJsonBody(req);
        const username = String(body.username ?? "");
        const password = String(body.password ?? "");
        const userKey = username.trim() ? `user:${username.trim().toLowerCase()}` : null;
        if (userKey && !this.checkAuthRateLimit(userKey)) {
          sendJson(res, 429, { error: "登录尝试过于频繁，请 5 分钟后再试" });
          return;
        }
        const user = await this.authStore.verifyCredentialsAsync(username, password);
        if (!user) {
          this.recordAuthFailure(ipKey);
          if (userKey) this.recordAuthFailure(userKey);
          sendJson(res, 401, { error: "用户名或密码错误" });
          return;
        }
        const token = this.authStore.signToken(user);
        sendJson(res, 200, {
          token,
          user: { id: user.id, username: user.username },
        });
        return;
      }

      if (method === "GET" && pathname === "/relay/auth/me") {
        const auth = this.authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        sendJson(res, 200, {
          user: { id: auth.userId, username: auth.username },
        });
        return;
      }

      if (method === "GET" && pathname === "/relay/hosts") {
        const auth = this.authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const origin = this.resolvePublicOrigin(req);
        if (!origin) {
          sendJson(res, 400, { error: "Invalid Host header" });
          return;
        }
        const records = this.authStore.listHostsForUser(auth.userId);
        const hosts = records.map((rec) => {
          const live = this.agentsByHostId.get(rec.hostId);
          return {
            hostId: rec.hostId,
            name: live?.name ?? rec.name,
            platform: live?.platform ?? rec.platform,
            desktopVersion: live?.desktopVersion ?? rec.desktopVersion,
            online: Boolean(live && live.ws.isOpen),
            connectedAt: live?.connectedAt ?? null,
            lastSeenAt: live?.lastHeartbeatAt ?? rec.lastSeenAt,
            proxyBaseUrl: `${origin}/t/${encodeURIComponent(rec.hostId)}`,
            e2eePublicKey: live?.e2eePublicKey ?? rec.e2eePublicKey ?? null,
          };
        });
        sendJson(res, 200, { hosts });
        return;
      }

      const deleteHostMatch = /^\/relay\/hosts\/([^/]+)$/.exec(pathname);
      if (method === "DELETE" && deleteHostMatch?.[1]) {
        const auth = this.authenticateRequest(req);
        if (!auth) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const hostId = decodeURIComponent(deleteHostMatch[1]);
        const live = this.agentsByHostId.get(hostId);
        if (live && live.userId === auth.userId) {
          live.ws.close(4004, "Host removed by user");
          this.cleanupAgent(live);
        }
        const removed = this.authStore.deleteHostForUser(auth.userId, hostId);
        sendJson(res, removed ? 200 : 404, removed ? { ok: true } : { error: "Host not found" });
        return;
      }

      // Transparent HTTP + SSE tunnel proxy: /t/:hostId/api/*
      const tunnelMatch = /^\/t\/([^/]+)(\/api\/.*)$/.exec(pathname);
      if (tunnelMatch?.[1] && tunnelMatch[2]) {
        const hostId = decodeURIComponent(tunnelMatch[1]);
        const upstreamPath = `${tunnelMatch[2]}${parsedUrl.search}`;
        if (method === "GET" && tunnelMatch[2] === "/api/events") {
          await this.handleTunnelSse(
            req,
            res,
            hostId,
            upstreamPath,
            parsedUrl.searchParams.get("ticket"),
          );
        } else {
          await this.handleTunnelHttp(
            req,
            res,
            hostId,
            tunnelMatch[2],
            upstreamPath,
            parsedUrl.searchParams.get("ticket"),
          );
        }
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Internal relay error" });
    }
  }

  private async handleTunnelHttp(
    req: IncomingMessage,
    res: ServerResponse,
    hostId: string,
    apiPathname: string,
    upstreamPath: string,
    ticket: string | null = null,
  ): Promise<void> {
    let authorizedUserId: string | null = null;
    const auth = this.authenticateRequest(req);
    if (auth) {
      authorizedUserId = auth.userId;
    } else if (
      (req.method ?? "GET").toUpperCase() === "GET" &&
      apiPathname.startsWith("/api/preview/proxy/") &&
      ticket?.trim()
    ) {
      this.pruneExpiredTickets();
      const trimmedTicket = ticket.trim();
      const entry = this.sseTickets.get(trimmedTicket);
      if (entry && entry.hostId === hostId && entry.expiresAt > Date.now()) {
        this.sseTickets.delete(trimmedTicket);
        authorizedUserId = entry.userId;
      }
    }

    if (!authorizedUserId) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }

    const hostRecord = this.authStore.getHost(hostId);
    if (!hostRecord) {
      sendJson(res, 404, { error: "桌面主机不存在" });
      return;
    }
    if (hostRecord.userId !== authorizedUserId) {
      sendJson(res, 403, { error: "无权访问该桌面主机" });
      return;
    }

    const agent = this.agentsByHostId.get(hostId);
    if (!agent || !agent.ws.isOpen) {
      sendJson(res, 503, { error: "桌面端当前离线，请确认电脑上的 AGY Desktop 已连接云端中继" });
      return;
    }
    if (agent.pendingHttp.size >= MAX_PENDING_HTTP_PER_AGENT) {
      sendJson(res, 503, { error: "桌面端并发请求过多，请稍后重试" });
      return;
    }

    const bodyBuf = await readBodyBuffer(req);
    const forwardedHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      const lower = k.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(lower) || lower === "authorization" || lower === "cookie") {
        continue;
      }
      if (typeof v === "string") {
        forwardedHeaders[lower] = v;
      } else if (Array.isArray(v)) {
        forwardedHeaders[lower] = v.join(", ");
      }
    }

    const reqId = `req_${crypto.randomBytes(8).toString("hex")}`;
    const timeoutMs =
      apiPathname === "/api/voice/transcribe" || upstreamPath.includes("/api/voice/transcribe")
        ? Math.max(this.requestTimeoutMs, VOICE_TRANSCRIBE_TUNNEL_TIMEOUT_MS)
        : this.requestTimeoutMs;
    const responsePromise = new Promise<TunnelHttpResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        agent.pendingHttp.delete(reqId);
        reject(new Error("Desktop host tunnel timeout"));
      }, timeoutMs);
      timer.unref?.();
      agent.pendingHttp.set(reqId, { resolve, reject, timer });
    });

    const sent = agent.ws.sendText(
      JSON.stringify({
        type: "http_req",
        reqId,
        method: (req.method ?? "GET").toUpperCase(),
        path: upstreamPath,
        headers: forwardedHeaders,
        body: bodyBuf.length > 0 ? bodyBuf.toString("utf8") : undefined,
      }),
    );

    if (!sent) {
      const pending = agent.pendingHttp.get(reqId);
      if (pending) {
        clearTimeout(pending.timer);
        agent.pendingHttp.delete(reqId);
      }
      sendJson(res, 503, { error: "桌面端连接已断开" });
      return;
    }

    let upstreamRes: TunnelHttpResponse;
    try {
      upstreamRes = await responsePromise;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Tunnel failed";
      const status = msg.includes("timeout") ? 504 : 503;
      sendJson(res, status, { error: msg });
      return;
    }

    // Intercept freshly issued SSE tickets so subsequent GET /t/:hostId/api/events?ticket=... can authenticate
    if (
      (req.method ?? "GET").toUpperCase() === "POST" &&
      apiPathname === "/api/events/ticket" &&
      upstreamRes.status >= 200 &&
      upstreamRes.status < 300
    ) {
      try {
        const parsed = JSON.parse(upstreamRes.body) as { ticket?: unknown };
        if (typeof parsed.ticket === "string" && parsed.ticket.trim()) {
          this.pruneExpiredTickets();
          if (this.sseTickets.size >= MAX_SSE_TICKETS) {
            const oldestTicket = this.sseTickets.keys().next().value;
            if (oldestTicket !== undefined) {
              this.sseTickets.delete(oldestTicket);
            }
          }
          this.sseTickets.set(parsed.ticket.trim(), {
            hostId,
            userId: authorizedUserId,
            expiresAt: Date.now() + SSE_TICKET_TTL_MS,
          });
        }
      } catch {
        // Ignore non-JSON body
      }
    }

    const resHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(upstreamRes.headers)) {
      const lower = k.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(lower) || lower === "set-cookie") continue;
      resHeaders[lower] = v;
    }
    if (!resHeaders["content-type"]) {
      resHeaders["content-type"] = "application/json; charset=utf-8";
    }
    res.writeHead(upstreamRes.status, resHeaders);
    const outBuf =
      upstreamRes.bodyEncoding === "base64"
        ? Buffer.from(upstreamRes.body, "base64")
        : Buffer.from(upstreamRes.body, "utf8");
    res.end(outBuf);
  }

  private async handleTunnelSse(
    req: IncomingMessage,
    res: ServerResponse,
    hostId: string,
    upstreamPath: string,
    ticket: string | null,
  ): Promise<void> {
    this.pruneExpiredTickets();
    let authorizedUserId: string | null = null;

    const bearerAuth = this.authenticateRequest(req);
    if (bearerAuth) {
      const hostRec = this.authStore.getHost(hostId);
      if (hostRec && hostRec.userId === bearerAuth.userId) {
        authorizedUserId = bearerAuth.userId;
      }
    }

    if (!authorizedUserId && ticket) {
      const entry = this.sseTickets.get(ticket.trim());
      if (entry && entry.hostId === hostId && entry.expiresAt > Date.now()) {
        this.sseTickets.delete(ticket.trim());
        authorizedUserId = entry.userId;
      }
    }

    if (!authorizedUserId) {
      sendJson(res, 401, { error: "Unauthorized SSE stream" });
      return;
    }

    const agent = this.agentsByHostId.get(hostId);
    if (!agent || !agent.ws.isOpen) {
      sendJson(res, 503, { error: "Desktop host offline" });
      return;
    }
    if (agent.activeSse.size >= MAX_ACTIVE_SSE_PER_AGENT) {
      sendJson(res, 503, { error: "Too many active SSE streams for host" });
      return;
    }

    const streamId = `sse_${crypto.randomBytes(8).toString("hex")}`;
    const openTimer = setTimeout(() => {
      const active = agent.activeSse.get(streamId);
      if (active && !active.opened) {
        agent.activeSse.delete(streamId);
        sendJson(res, 504, { error: "Timed out opening desktop SSE stream" });
      }
    }, 15_000);
    openTimer.unref?.();

    agent.activeSse.set(streamId, {
      streamId,
      hostId,
      res,
      opened: false,
      openTimer,
    });

    const cleanupStream = () => {
      const existing = agent.activeSse.get(streamId);
      if (!existing) return;
      clearTimeout(existing.openTimer);
      agent.activeSse.delete(streamId);
      if (agent.ws.isOpen) {
        agent.ws.sendText(JSON.stringify({ type: "sse_close", streamId }));
      }
    };

    req.on("close", cleanupStream);
    res.on("close", cleanupStream);
    res.on("error", cleanupStream);

    const sent = agent.ws.sendText(
      JSON.stringify({
        type: "sse_open",
        streamId,
        path: upstreamPath,
      }),
    );
    if (!sent) {
      cleanupStream();
      sendJson(res, 503, { error: "Desktop host disconnected" });
    }
  }
}
