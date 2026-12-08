import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  AttachmentInput,
  ComputerGrantNeededEvent,
  ComputerUsePolicyState,
} from "@agy-desktop/shared";
import type { ControlPlaneRouter } from "../controlPlaneRouter.ts";
import {
  applyCorsHeaders,
  HttpRequestError,
  isRequestSecure,
  REMOTE_SPA_CSP,
  readJsonBody,
  resolveAllowedCorsOrigin,
  type StoredDevice,
  sendJson,
} from "../remote/httpHelpers.ts";
import {
  type MobileWebHostingConfig,
  tryServeMobileWebRequest,
} from "../remote/mobileWebHosting.ts";
import type { RemoteSseManager } from "../remote/sseManager.ts";
import { REMOTE_APP_ICON_SVG, REMOTE_PWA_MANIFEST, REMOTE_SPA_HTML } from "../remoteSpa.ts";
import { handleAuthenticatedApiRoutes } from "./apiRoutes.ts";
import type { AuthAndRateLimitController } from "./authAndRateLimit.ts";
import type { DeviceAndPushStore } from "./deviceAndPushStore.ts";
import type { LanWebUiDelegate } from "./types.ts";

export interface LanWebUiRequestRouterDeps {
  boundPort: number;
  delegate: LanWebUiDelegate;
  store: DeviceAndPushStore;
  auth: AuthAndRateLimitController;
  sseManager: RemoteSseManager;
  mobileWebHosting: MobileWebHostingConfig;
  allowedCorsOrigins: Set<string>;
  controlPlaneRouter: ControlPlaneRouter | null;
  botInboundHandler?: (
    kind: "feishu" | "telegram",
    payload: unknown,
  ) => Promise<{ ok: boolean; challenge?: string; ignored?: string }>;
  botWebhookHandler?: (input: {
    triggerId: string;
    headers: Record<string, string | string[] | undefined>;
    rawBody: string;
  }) =>
    | Promise<{ status: number; body: Record<string, unknown> }>
    | { status: number; body: Record<string, unknown> };
  agentCardHandler?: (input: {
    botId: string | null;
    catalog: boolean;
    baseUrl: string;
  }) => Promise<unknown> | unknown;
  remoteAttachments: Map<
    string,
    { deviceId: string; attachment: AttachmentInput; createdAt: number }
  >;
  inFlightApprovals: Set<string>;
  inFlightWorkspaceOps: Set<string>;
  isRemoteFullAccessAllowed: () => boolean;
  rejectFullAccessIfDisabled: (
    res: ServerResponse,
    device: StoredDevice,
    action: string,
  ) => boolean;
  listDirectAccessUrls: () => string[];
  revokeDevice: (deviceId: string) => void;
  getPendingComputerGrantPrompt: () => ComputerGrantNeededEvent | null;
  setPendingComputerGrantPrompt: (ev: ComputerGrantNeededEvent | null) => void;
  getLastComputerActionLabel: () => string | null;
  setLastComputerActionLabel: (label: string | null) => void;
  isComputerGrantEffectivelyActive: (policy: ComputerUsePolicyState | null | undefined) => boolean;
}

const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;

function readRawTextBody(req: IncomingMessage, maxBytes = MAX_WEBHOOK_BODY_BYTES): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      total += buf.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new HttpRequestError(413, `Webhook payload exceeds ${maxBytes} bytes`));
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => reject(err));
  });
}

export async function handleLanWebUiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: LanWebUiRequestRouterDeps,
): Promise<void> {
  const method = (req.method ?? "GET").toUpperCase();
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${deps.boundPort}`);
  const pathname = url.pathname;
  const viaTunnel = deps.auth.isTrustedTunnelRequest(req);
  const remoteIp = deps.auth.resolveClientIp(req, viaTunnel);
  const secureReq = isRequestSecure(req, viaTunnel);

  try {
    // Optional /desktop mount for built Desktop Web Thin Client (out/renderer)
    if (
      !pathname.startsWith("/api/") &&
      (pathname === "/desktop" || pathname.startsWith("/desktop/")) &&
      deps.mobileWebHosting.desktopDistDir
    ) {
      if (
        tryServeMobileWebRequest(req, res, pathname, deps.mobileWebHosting.desktopDistDir, {
          mountPrefix: "/desktop",
        })
      ) {
        return;
      }
    }

    // Optional /app mount for built apps/mobile/dist web assets
    if (
      !pathname.startsWith("/api/") &&
      (pathname === "/app" || pathname.startsWith("/app/")) &&
      deps.mobileWebHosting.distDir
    ) {
      if (
        tryServeMobileWebRequest(req, res, pathname, deps.mobileWebHosting.distDir, {
          mountPrefix: "/app",
        })
      ) {
        return;
      }
    }

    // Priority hosting for apps/mobile/dist when enabled via options or env
    if (
      !pathname.startsWith("/api/") &&
      deps.mobileWebHosting.preferAtRoot &&
      deps.mobileWebHosting.distDir
    ) {
      if (tryServeMobileWebRequest(req, res, pathname, deps.mobileWebHosting.distDir)) {
        return;
      }
    }

    // Fallback: built-in modular REMOTE_SPA_HTML
    if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": REMOTE_SPA_CSP,
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
      });
      res.end(REMOTE_SPA_HTML);
      return;
    }

    if (method === "GET" && pathname === "/manifest.webmanifest") {
      res.writeHead(200, {
        "Content-Type": "application/manifest+json; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(REMOTE_PWA_MANIFEST);
      return;
    }

    if (method === "GET" && pathname === "/icon.svg") {
      res.writeHead(200, {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(REMOTE_APP_ICON_SVG);
      return;
    }

    // Standard Google A2A discovery endpoints (sanitized public metadata only; never exposes secrets/prompts)
    if (
      method === "GET" &&
      (pathname === "/.well-known/agent-card.json" || pathname === "/.well-known/agent-cards.json")
    ) {
      if (!deps.auth.isTrustedHost(req.headers.host)) {
        sendJson(res, 403, { error: "Untrusted Host header" });
        return;
      }
      if (!deps.agentCardHandler) {
        sendJson(res, 404, { error: "A2A Agent Card discovery is not configured" });
        return;
      }
      const scheme = secureReq ? "https" : "http";
      const hostHeader = String(req.headers.host ?? `127.0.0.1:${deps.boundPort}`);
      const baseUrl = `${scheme}://${hostHeader}`;
      const catalog = pathname === "/.well-known/agent-cards.json";
      const botId = url.searchParams.get("botId");
      const data = await deps.agentCardHandler({ botId, catalog, baseUrl });
      if (!data) {
        sendJson(res, 404, { error: "Requested Bot Agent Card not found" });
        return;
      }
      sendJson(res, 200, data);
      return;
    }

    // All /api/* endpoints enforce DNS-rebinding Host allowlist check
    if (pathname.startsWith("/api/")) {
      if (!deps.auth.isTrustedHost(req.headers.host)) {
        deps.delegate.onAudit?.(
          "lan.host_rejected",
          `Rejected API request with untrusted Host header "${String(req.headers.host ?? "")}"`,
          { host: String(req.headers.host ?? ""), pathname, remoteIp },
          "warn",
        );
        sendJson(res, 403, { error: "Untrusted Host header" });
        return;
      }

      // Server-to-server Feishu bot webhook callback (does not carry browser Origin/Cookie;
      // fail-closed authenticated inside botGatewayService via verificationToken & allowedChatIds).
      if (method === "POST" && pathname === "/api/bots/feishu/webhook") {
        if (!deps.botInboundHandler) {
          sendJson(res, 503, { error: "Bot gateway unavailable" });
          return;
        }
        const body = await readJsonBody(req);
        const result = await deps.botInboundHandler("feishu", body);
        if (result.ok && result.challenge) {
          sendJson(res, 200, { challenge: result.challenge });
          return;
        }
        sendJson(res, result.ok ? 200 : 403, {
          ok: result.ok,
          ignored: result.ignored,
        });
        return;
      }

      // Generic Bot event webhook endpoint (fail-closed authenticated via per-trigger secret or HMAC-SHA256)
      const botWebhookMatch = /^\/api\/webhooks\/bot\/([a-zA-Z0-9._-]{1,64})$/.exec(pathname);
      if (method === "POST" && botWebhookMatch?.[1]) {
        if (!deps.botWebhookHandler) {
          sendJson(res, 503, { error: "Event trigger webhook handler unavailable" });
          return;
        }
        const rawBody = await readRawTextBody(req, MAX_WEBHOOK_BODY_BYTES);
        const result = await deps.botWebhookHandler({
          triggerId: botWebhookMatch[1],
          headers: req.headers,
          rawBody,
        });
        sendJson(res, result.status, result.body);
        return;
      }

      const cors = resolveAllowedCorsOrigin(req, deps.allowedCorsOrigins);

      // Handle CORS Preflight (OPTIONS) before write/auth guards so trusted cross-origin
      // clients (e.g. local dev / explicit allowlist) do not fail with 403.
      if (method === "OPTIONS") {
        if (cors.origin && !cors.allowed) {
          sendJson(res, 403, { error: "Cross-origin preflight rejected" });
          return;
        }
        if (cors.origin && cors.allowed) {
          applyCorsHeaders(res, cors.origin, cors.sameHost);
        }
        res.writeHead(204, {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end();
        return;
      }

      if (cors.origin && cors.allowed) {
        applyCorsHeaders(res, cors.origin, cors.sameHost);
      }

      const isWrite = method !== "GET" && method !== "HEAD";
      if (isWrite && !deps.auth.checkSameOrigin(req)) {
        sendJson(res, 403, {
          error:
            pathname === "/api/pair"
              ? "Cross-origin pairing request rejected"
              : "Cross-origin request rejected",
        });
        return;
      }

      // Public pairing endpoint (one-time 6-digit code, TTL, timingSafeEqual, rate-limit, circuit breaker)
      if (method === "POST" && pathname === "/api/pair") {
        await deps.auth.handlePairRequest(req, res, remoteIp, secureReq);
        return;
      }

      // Every other /api/* endpoint MUST pass auth (Bearer, HttpOnly Cookie, or SSE single-use ticket)
      const authResult = deps.auth.authenticate(req, url, remoteIp);
      if (!authResult) {
        sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      const { device: authed, authMethod } = authResult;

      // Cookie-authenticated write endpoints require custom anti-CSRF header
      if (isWrite && authMethod === "cookie") {
        const csrfHeader = req.headers["x-agy-remote"];
        if (csrfHeader !== "1") {
          sendJson(res, 403, { error: "Missing CSRF protection header (X-AGY-Remote)" });
          return;
        }
      }

      // Per-device write rate limit (POST /api/rpc is bucketed inside rpcRoutes by read-only vs write method)
      if (isWrite && !(method === "POST" && pathname === "/api/rpc")) {
        const rate = deps.auth.checkWriteRateLimit(authed.id);
        if (!rate.allowed) {
          res.setHeader("Retry-After", String(rate.retrySec ?? 1));
          sendJson(res, 429, { error: "Too many write requests. Please slow down." });
          return;
        }
      }

      await handleAuthenticatedApiRoutes({
        req,
        res,
        method,
        url,
        pathname,
        remoteIp,
        secureReq,
        authed,
        boundPort: deps.boundPort,
        delegate: deps.delegate,
        store: deps.store,
        auth: deps.auth,
        sseManager: deps.sseManager,
        controlPlaneRouter: deps.controlPlaneRouter,
        remoteAttachments: deps.remoteAttachments,
        inFlightApprovals: deps.inFlightApprovals,
        inFlightWorkspaceOps: deps.inFlightWorkspaceOps,
        isRemoteFullAccessAllowed: deps.isRemoteFullAccessAllowed,
        rejectFullAccessIfDisabled: deps.rejectFullAccessIfDisabled,
        listDirectAccessUrls: deps.listDirectAccessUrls,
        revokeDevice: deps.revokeDevice,
        getPendingComputerGrantPrompt: deps.getPendingComputerGrantPrompt,
        setPendingComputerGrantPrompt: deps.setPendingComputerGrantPrompt,
        getLastComputerActionLabel: deps.getLastComputerActionLabel,
        setLastComputerActionLabel: deps.setLastComputerActionLabel,
        isComputerGrantEffectivelyActive: deps.isComputerGrantEffectivelyActive,
      });
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    if (err instanceof HttpRequestError) {
      sendJson(res, err.statusCode, { error: err.message });
      return;
    }
    const statusCode =
      err &&
      typeof err === "object" &&
      typeof (err as { statusCode?: unknown }).statusCode === "number"
        ? (err as { statusCode: number }).statusCode
        : 500;
    sendJson(res, statusCode, { error: err instanceof Error ? err.message : String(err) });
  }
}
