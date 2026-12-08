import crypto from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { TailscaleStatus } from "@agy-desktop/shared";
import {
  type AuthMethod,
  buildSessionCookie,
  constantTimeEquals,
  isAllowedSameOriginRequest,
  isLoopbackIp,
  MAX_GLOBAL_PAIR_FAILURES,
  MAX_PAIR_FAILURE_ENTRIES,
  MAX_PREVIEW_PROXY_BYTES,
  MAX_PREVIEW_PROXY_REDIRECTS,
  MAX_READ_RPC_PER_WINDOW,
  MAX_WRITES_PER_WINDOW,
  normalizeRemoteIp,
  PAIR_FAILURE_WINDOW_MS,
  PAIRING_TTL_MS,
  PREVIEW_PROXY_TIMEOUT_MS,
  parseCookies,
  parseHostHeader,
  readJsonBody,
  SESSION_COOKIE_NAME,
  type StoredDevice,
  sendJson,
  sha256Buf,
  WRITE_RATE_WINDOW_MS,
} from "../remote/httpHelpers.ts";
import type { RemoteSseManager } from "../remote/sseManager.ts";
import { type CloudflareTunnelController, classifyNetworkAddresses } from "../remoteNetwork.ts";
import type { DeviceAndPushStore } from "./deviceAndPushStore.ts";
import type { LanWebUiDelegate } from "./types.ts";

export class AuthAndRateLimitController {
  pairingCode: string | null = null;
  pairingExpiresAt: number | null = null;
  readonly allowedPreviewPorts = new Map<number, number>();

  readonly pairFailuresByIp = new Map<
    string,
    { count: number; windowStart: number; lockedUntil: number }
  >();
  private globalPairFailures = { count: 0, windowStart: 0 };
  private writeRateByDevice = new Map<string, { count: number; windowStart: number }>();
  private readRpcRateByDevice = new Map<string, { count: number; windowStart: number }>();

  private readonly store: DeviceAndPushStore;
  private readonly sseManager: RemoteSseManager;
  private readonly tunnelController: CloudflareTunnelController;
  private readonly allowedCorsOrigins: Set<string>;
  private readonly delegate: LanWebUiDelegate;
  private readonly getBoundPort: () => number;
  private readonly getTailscaleStatus: () => TailscaleStatus;

  constructor(options: {
    store: DeviceAndPushStore;
    sseManager: RemoteSseManager;
    tunnelController: CloudflareTunnelController;
    allowedCorsOrigins: Set<string>;
    delegate: LanWebUiDelegate;
    getBoundPort: () => number;
    getTailscaleStatus: () => TailscaleStatus;
  }) {
    this.store = options.store;
    this.sseManager = options.sseManager;
    this.tunnelController = options.tunnelController;
    this.allowedCorsOrigins = options.allowedCorsOrigins;
    this.delegate = options.delegate;
    this.getBoundPort = options.getBoundPort;
    this.getTailscaleStatus = options.getTailscaleStatus;
  }

  generatePairingCode(): void {
    this.pairingCode = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
    this.pairingExpiresAt = Date.now() + PAIRING_TTL_MS;
  }

  clearWriteRateForDevice(deviceId: string): void {
    this.writeRateByDevice.delete(deviceId);
    this.readRpcRateByDevice.delete(deviceId);
  }

  clearAllWriteRates(): void {
    this.writeRateByDevice.clear();
    this.readRpcRateByDevice.clear();
  }

  private consumeSseTicket(ticket: string, remoteIp: string): StoredDevice | null {
    const ticketDeviceId = this.sseManager.consumeTicket(ticket);
    if (!ticketDeviceId) return null;
    const entry = { deviceId: ticketDeviceId };
    let device: StoredDevice | undefined;
    let isRelay = false;
    if (isLoopbackIp(remoteIp) && entry.deviceId === this.store.relayBridgeDevice.id) {
      if (
        this.store.revokedAllRelayBefore > 0 ||
        this.store.revokedRelayDeviceIds.has(entry.deviceId)
      ) {
        return null;
      }
      device = this.store.relayBridgeDevice;
      isRelay = true;
    } else if (isLoopbackIp(remoteIp) && this.store.relayDevices.has(entry.deviceId)) {
      if (
        this.store.revokedAllRelayBefore > 0 ||
        this.store.revokedRelayDeviceIds.has(entry.deviceId)
      ) {
        return null;
      }
      device = this.store.relayDevices.get(entry.deviceId);
      isRelay = true;
    } else {
      device = this.store.devices.get(entry.deviceId);
    }
    if (!device) return null;
    device.lastSeenAt = Date.now();
    if (!isRelay || !isLoopbackIp(remoteIp)) {
      device.lastIp = remoteIp;
    }
    return device;
  }

  private prunePairFailures(nowTs: number, windowMs: number): void {
    for (const [ip, rec] of this.pairFailuresByIp.entries()) {
      if (rec.lockedUntil <= nowTs && nowTs - rec.windowStart >= windowMs) {
        this.pairFailuresByIp.delete(ip);
      }
    }
    while (this.pairFailuresByIp.size >= MAX_PAIR_FAILURE_ENTRIES) {
      const oldestIp = this.pairFailuresByIp.keys().next().value;
      if (!oldestIp) break;
      this.pairFailuresByIp.delete(oldestIp);
    }
  }

  isTrustedTunnelRequest(req: IncomingMessage): boolean {
    const socketIp = normalizeRemoteIp(req.socket.remoteAddress);
    if (!isLoopbackIp(socketIp)) return false;
    const tunnelHost = this.tunnelController.getPublicHostname();
    if (!tunnelHost) return false;
    const parsedHost = parseHostHeader(req.headers.host);
    return Boolean(parsedHost && parsedHost.hostname === tunnelHost);
  }

  resolveClientIp(req: IncomingMessage, viaTunnel: boolean): string {
    if (viaTunnel) {
      const cfIp = req.headers["cf-connecting-ip"];
      if (typeof cfIp === "string" && cfIp.trim()) {
        return normalizeRemoteIp(cfIp.trim().slice(0, 64));
      }
      const xff = req.headers["x-forwarded-for"];
      if (typeof xff === "string" && xff.trim()) {
        const first = xff.split(",")[0]?.trim();
        if (first) return normalizeRemoteIp(first.slice(0, 64));
      }
    }
    return normalizeRemoteIp(req.socket.remoteAddress);
  }

  isTrustedHost(hostHeader: string | undefined): boolean {
    const parsed = parseHostHeader(hostHeader);
    if (!parsed) return false;
    const { hostname, port } = parsed;

    const tunnelHost = this.tunnelController.getPublicHostname();
    if (tunnelHost && tunnelHost === hostname) {
      return !port || port === "443" || port === "80";
    }

    if (port && port !== String(this.getBoundPort())) {
      return false;
    }

    if (hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1") {
      return true;
    }
    const classified = classifyNetworkAddresses();
    if (
      classified.lanIps.includes(hostname) ||
      classified.tailscaleIps.includes(hostname) ||
      classified.otherIps.includes(hostname)
    ) {
      return true;
    }
    const tailscaleStatus = this.getTailscaleStatus();
    if (tailscaleStatus.ip && tailscaleStatus.ip.toLowerCase() === hostname) {
      return true;
    }
    if (tailscaleStatus.magicDnsName && tailscaleStatus.magicDnsName.toLowerCase() === hostname) {
      return true;
    }
    return false;
  }

  checkSameOrigin(req: IncomingMessage): boolean {
    return isAllowedSameOriginRequest(req, this.allowedCorsOrigins);
  }

  private checkDeviceRateLimit(
    bucket: Map<string, { count: number; windowStart: number }>,
    deviceId: string,
    maxRequests: number,
  ): { allowed: boolean; retrySec?: number } {
    const now = Date.now();
    if (bucket.size > 128) {
      for (const [k, v] of bucket.entries()) {
        if (now - v.windowStart >= WRITE_RATE_WINDOW_MS) {
          bucket.delete(k);
        }
      }
    }
    const rec = bucket.get(deviceId);
    if (!rec || now - rec.windowStart >= WRITE_RATE_WINDOW_MS) {
      bucket.set(deviceId, { count: 1, windowStart: now });
      return { allowed: true };
    }
    if (rec.count >= maxRequests) {
      const retrySec = Math.max(
        1,
        Math.ceil((rec.windowStart + WRITE_RATE_WINDOW_MS - now) / 1000),
      );
      return { allowed: false, retrySec };
    }
    rec.count += 1;
    return { allowed: true };
  }

  checkWriteRateLimit(deviceId: string): { allowed: boolean; retrySec?: number } {
    return this.checkDeviceRateLimit(this.writeRateByDevice, deviceId, MAX_WRITES_PER_WINDOW);
  }

  checkReadRpcRateLimit(deviceId: string): { allowed: boolean; retrySec?: number } {
    return this.checkDeviceRateLimit(this.readRpcRateByDevice, deviceId, MAX_READ_RPC_PER_WINDOW);
  }

  private matchDeviceByToken(
    rawToken: string,
    remoteIp: string,
    req?: IncomingMessage,
  ): StoredDevice | null {
    if (!rawToken) return null;
    const candidateHash = sha256Buf(rawToken);
    if (
      isLoopbackIp(remoteIp) &&
      constantTimeEquals(this.store.relayBridgeDevice.tokenHash, candidateHash)
    ) {
      if (
        this.store.revokedAllRelayBefore > 0 ||
        this.store.revokedRelayDeviceIds.has(this.store.relayBridgeDevice.id)
      ) {
        return null;
      }
      if (req) {
        const relayDev = this.store.resolveRelayClientDevice(req);
        if (!relayDev) return null;
        this.store.relayBridgeDevice.lastSeenAt = Date.now();
        this.store.relayBridgeDevice.lastIp = remoteIp;
        return relayDev;
      }
      this.store.relayBridgeDevice.lastSeenAt = Date.now();
      this.store.relayBridgeDevice.lastIp = remoteIp;
      return this.store.relayBridgeDevice;
    }
    for (const device of this.store.devices.values()) {
      if (constantTimeEquals(device.tokenHash, candidateHash)) {
        device.lastSeenAt = Date.now();
        device.lastIp = remoteIp;
        return device;
      }
    }
    return null;
  }

  authenticate(
    req: IncomingMessage,
    url: URL,
    remoteIp: string,
  ): { device: StoredDevice; authMethod: AuthMethod } | null {
    // SSE endpoint MUST strictly authenticate via single-use ticket (never query token or bare cookie)
    if (url.pathname === "/api/events") {
      const ticket = url.searchParams.get("ticket")?.trim() ?? "";
      if (!ticket) return null;
      const dev = this.consumeSseTicket(ticket, remoteIp);
      return dev ? { device: dev, authMethod: "ticket" } : null;
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      const rawToken = authHeader.slice(7).trim();
      const dev = this.matchDeviceByToken(rawToken, remoteIp, req);
      return dev ? { device: dev, authMethod: "bearer" } : null;
    }

    // Controlled local preview proxy MUST NOT accept session cookie auth;
    // only single-use ticket (or Bearer above) is allowed so sandboxed previews cannot abuse ambient cookies.
    if (url.pathname.startsWith("/api/preview/proxy/")) {
      const ticket = url.searchParams.get("ticket")?.trim() ?? "";
      if (ticket) {
        const dev = this.consumeSseTicket(ticket, remoteIp);
        return dev ? { device: dev, authMethod: "ticket" } : null;
      }
      return null;
    }

    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim() ?? "";
    if (cookieToken) {
      const dev = this.matchDeviceByToken(cookieToken, remoteIp, req);
      return dev ? { device: dev, authMethod: "cookie" } : null;
    }

    return null;
  }

  async handlePairRequest(
    req: IncomingMessage,
    res: ServerResponse,
    remoteIp: string,
    secureReq: boolean,
  ): Promise<void> {
    const nowTs = Date.now();
    const failure = this.pairFailuresByIp.get(remoteIp);
    if (failure && failure.lockedUntil > nowTs) {
      const retrySec = Math.max(1, Math.ceil((failure.lockedUntil - nowTs) / 1000));
      res.setHeader("Retry-After", String(retrySec));
      sendJson(res, 429, {
        error: `Too many failed pairing attempts. Try again in ${retrySec}s.`,
      });
      return;
    }
    const body = await readJsonBody(req);
    const code = typeof body.code === "string" ? body.code.trim() : "";
    const label =
      typeof body.label === "string" && body.label.trim()
        ? body.label.trim().slice(0, 64)
        : "LAN Device";
    if (
      !this.pairingCode ||
      !this.pairingExpiresAt ||
      nowTs > this.pairingExpiresAt ||
      !code ||
      !constantTimeEquals(sha256Buf(code), sha256Buf(this.pairingCode))
    ) {
      const windowMs = PAIR_FAILURE_WINDOW_MS;
      const prev =
        failure && nowTs - failure.windowStart < windowMs
          ? failure
          : { count: 0, windowStart: nowTs, lockedUntil: 0 };
      const nextCount = prev.count + 1;
      const lockedUntil = nextCount >= 5 ? nowTs + windowMs : 0;
      this.prunePairFailures(nowTs, windowMs);
      this.pairFailuresByIp.set(remoteIp, {
        count: nextCount,
        windowStart: prev.windowStart,
        lockedUntil,
      });
      if (nowTs - this.globalPairFailures.windowStart >= windowMs) {
        this.globalPairFailures = { count: 1, windowStart: nowTs };
      } else {
        this.globalPairFailures.count += 1;
      }
      if (this.globalPairFailures.count >= MAX_GLOBAL_PAIR_FAILURES) {
        this.generatePairingCode();
        this.globalPairFailures = { count: 0, windowStart: nowTs };
        this.delegate.onAudit?.(
          "lan.pair_global_circuit_breaker",
          "Global pairing failure threshold reached; rotated pairing code",
          { clientIp: remoteIp, threshold: MAX_GLOBAL_PAIR_FAILURES },
          "warn",
        );
        res.setHeader("Retry-After", String(Math.ceil(windowMs / 1000)));
        sendJson(res, 429, {
          error: "Too many failed pairing attempts globally. Pairing code has been rotated.",
        });
        return;
      }
      if (lockedUntil > 0) {
        this.delegate.onAudit?.(
          "lan.pair_rate_limited",
          `Blocked brute-force pairing attempts from ${remoteIp}`,
          { clientIp: remoteIp, attempts: nextCount },
          "warn",
        );
      }
      sendJson(res, 401, { error: "Invalid or expired pairing code" });
      return;
    }

    this.pairFailuresByIp.delete(remoteIp);
    const token = crypto.randomBytes(32).toString("hex");
    const now = Date.now();
    const device: StoredDevice = {
      id: crypto.randomUUID(),
      label,
      userAgent: String(req.headers["user-agent"] ?? "").slice(0, 120),
      pairedAt: now,
      lastSeenAt: now,
      lastIp: remoteIp,
      tokenHash: sha256Buf(token),
    };
    this.store.devices.set(device.id, device);
    this.store.persistDevices();
    const relayIdentity = this.store.computeRelayClientIdentity(req);
    this.store.revokedRelayDeviceIds.delete(relayIdentity.id);
    // Consume one-time code and rotate immediately
    this.generatePairingCode();
    this.delegate.onAudit?.(
      "lan.pair",
      `Paired LAN device "${device.label}"`,
      { deviceId: device.id, label: device.label, remoteIp },
      "info",
    );
    const { tokenHash: _omit, ...publicDevice } = device;
    sendJson(
      res,
      200,
      { token, device: publicDevice },
      { "Set-Cookie": buildSessionCookie(token, secureReq) },
    );
  }

  pruneExpiredPreviewPorts(now = Date.now()): void {
    const boundPort = this.getBoundPort();
    for (const [port, expiresAt] of this.allowedPreviewPorts.entries()) {
      if (expiresAt <= now || port === boundPort) {
        this.allowedPreviewPorts.delete(port);
      }
    }
  }

  isAllowedPreviewPort(port: number, now = Date.now()): boolean {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return false;
    if (port === this.getBoundPort()) return false;
    this.pruneExpiredPreviewPorts(now);
    const expiresAt = this.allowedPreviewPorts.get(port);
    return typeof expiresAt === "number" && expiresAt > now;
  }

  async proxyLocalPreview(
    port: number,
    subPath: string,
    searchParams: URLSearchParams,
    res: ServerResponse,
  ): Promise<void> {
    const forwardParams = new URLSearchParams(searchParams);
    forwardParams.delete("ticket");
    const qs = forwardParams.toString();
    let currentTargetPath = `${subPath.startsWith("/") ? subPath : `/${subPath}`}${qs ? `?${qs}` : ""}`;

    const fetchOnce = (
      targetPath: string,
    ): Promise<
      | { kind: "redirect"; nextPath: string }
      | { kind: "response"; status: number; contentType: string; body: Buffer }
      | { kind: "error"; status: number; message: string }
    > =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (
          outcome:
            | { kind: "redirect"; nextPath: string }
            | { kind: "response"; status: number; contentType: string; body: Buffer }
            | { kind: "error"; status: number; message: string },
        ) => {
          if (!settled) {
            settled = true;
            resolve(outcome);
          }
        };

        const upstreamReq = http.request(
          {
            hostname: "127.0.0.1",
            port,
            method: "GET",
            path: targetPath,
            headers: {
              host: `127.0.0.1:${port}`,
              "accept-encoding": "identity",
            },
            timeout: PREVIEW_PROXY_TIMEOUT_MS,
          },
          (upstreamRes) => {
            const status = upstreamRes.statusCode ?? 502;

            if (status >= 300 && status < 400 && typeof upstreamRes.headers.location === "string") {
              const rawLoc = upstreamRes.headers.location.trim();
              upstreamRes.resume();
              try {
                const resolvedLoc = new URL(rawLoc, `http://127.0.0.1:${port}${targetPath}`);
                const locHost = resolvedLoc.hostname.toLowerCase();
                const locPort = resolvedLoc.port ? Number(resolvedLoc.port) : 80;
                const sameLocalOrigin =
                  (locHost === "127.0.0.1" || locHost === "localhost") &&
                  locPort === port &&
                  resolvedLoc.protocol === "http:";
                if (!sameLocalOrigin) {
                  finish({
                    kind: "error",
                    status: 502,
                    message: "Upstream redirect to external host blocked",
                  });
                  return;
                }
                finish({
                  kind: "redirect",
                  nextPath: `${resolvedLoc.pathname || "/"}${resolvedLoc.search || ""}`,
                });
                return;
              } catch {
                finish({
                  kind: "error",
                  status: 502,
                  message: "Invalid upstream redirect location",
                });
                return;
              }
            }

            const chunks: Buffer[] = [];
            let totalBytes = 0;
            let aborted = false;

            upstreamRes.on("data", (chunk: Buffer) => {
              if (aborted) return;
              totalBytes += chunk.length;
              if (totalBytes > MAX_PREVIEW_PROXY_BYTES) {
                aborted = true;
                upstreamReq.destroy();
                finish({
                  kind: "error",
                  status: 502,
                  message: "Preview response exceeds 5MB limit",
                });
                return;
              }
              chunks.push(chunk);
            });

            upstreamRes.on("end", () => {
              if (aborted) return;
              const contentType =
                typeof upstreamRes.headers["content-type"] === "string"
                  ? upstreamRes.headers["content-type"]
                  : "application/octet-stream";
              finish({
                kind: "response",
                status,
                contentType,
                body: Buffer.concat(chunks),
              });
            });

            upstreamRes.on("error", (err) => {
              if (!aborted) {
                finish({
                  kind: "error",
                  status: 502,
                  message: err instanceof Error ? err.message : "Preview upstream read failed",
                });
              }
            });
          },
        );

        upstreamReq.on("timeout", () => {
          upstreamReq.destroy();
          finish({
            kind: "error",
            status: 504,
            message: "Local preview server timed out",
          });
        });

        upstreamReq.on("error", (err) => {
          finish({
            kind: "error",
            status: 502,
            message: err instanceof Error ? err.message : "Failed to reach local preview server",
          });
        });

        upstreamReq.end();
      });

    for (let hop = 0; hop <= MAX_PREVIEW_PROXY_REDIRECTS; hop += 1) {
      const outcome = await fetchOnce(currentTargetPath);
      if (outcome.kind === "redirect") {
        if (hop === MAX_PREVIEW_PROXY_REDIRECTS) {
          sendJson(res, 502, { error: "Too many upstream redirects" });
          return;
        }
        currentTargetPath = outcome.nextPath;
        continue;
      }
      if (outcome.kind === "error") {
        sendJson(res, outcome.status, { error: outcome.message });
        return;
      }
      if (!res.headersSent && !res.writableEnded) {
        res.writeHead(outcome.status, {
          "Content-Type": outcome.contentType,
          "Cache-Control": "no-store",
          "Content-Security-Policy":
            "sandbox allow-scripts allow-forms; default-src 'self' 'unsafe-inline' data: blob:;",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        });
        res.end(outcome.body);
      }
      return;
    }
  }
}
