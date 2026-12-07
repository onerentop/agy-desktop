import crypto from "node:crypto";
import dns from "node:dns";
import http from "node:http";
import net from "node:net";
import type { McpOAuthStatus, McpServer, McpServerPolicyOverride } from "@agy-desktop/shared";
import { isBlockedIpAddress, timingSafeEqualToken } from "../botGateway/webhookSecurity.ts";
import { proxyFetch } from "../networkProxy.ts";
import type { SecretStore } from "../secrets.ts";

const DEFAULT_CALLBACK_TIMEOUT_MS = 2 * 60 * 1000;
const DEFAULT_REFRESH_LEEWAY_MS = 60 * 1000;
const DEFAULT_FETCH_TIMEOUT_MS = 15 * 1000;
const DEFAULT_CLIENT_ID = "agy-desktop";

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
}

export interface McpOAuthMetadata {
  resource?: string;
  authorizationServer: string;
  issuer?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
  scopesSupported?: string[];
  codeChallengeMethodsSupported?: string[];
}

export interface McpOAuthFlowResult {
  status: McpOAuthStatus;
  authorizationUrl: string;
  redirectUri: string;
  state: string;
  waitForCompletion: () => Promise<McpOAuthStatus>;
  cancel: () => void;
}

export interface McpOAuthServiceOptions {
  fetchFn?: typeof proxyFetch;
  allowPrivateNetwork?: boolean;
  callbackTimeoutMs?: number;
  refreshLeewayMs?: number;
  now?: () => number;
}

interface StoredMcpOAuthRecord {
  serverId: string;
  accessToken: string;
  refreshToken: string | null;
  tokenType: string;
  scope: string | null;
  expiresAt: number | null;
  authorizationServer: string | null;
  tokenEndpoint: string | null;
  revocationEndpoint: string | null;
  clientId: string;
  updatedAt: number;
}

interface OAuthTokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
  token_type?: unknown;
  error?: unknown;
  error_description?: unknown;
}

function secretKeyForServer(serverId: string): string {
  return `mcp-oauth:${serverId}`;
}

/**
 * Generate a cryptographically secure PKCE S256 verifier/challenge pair (RFC 7636).
 */
export function generatePkcePair(): PkcePair {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier, "ascii")
    .digest("base64url");
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: "S256",
  };
}

/**
 * Validate an outbound OAuth URL against protocol and SSRF rules.
 */
export async function assertSafeOAuthUrl(
  rawUrl: string,
  allowPrivateNetwork = false,
): Promise<URL> {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid OAuth URL: ${rawUrl}`);
  }

  if (parsed.username || parsed.password) {
    throw new Error("OAuth URL must not include embedded credentials");
  }

  if (allowPrivateNetwork) {
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("OAuth URL must use http: or https:");
    }
    return parsed;
  }

  if (parsed.protocol !== "https:") {
    throw new Error("OAuth URL must use https:");
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) {
    throw new Error("OAuth URL missing hostname");
  }
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("OAuth URL host is not allowed");
  }

  const literalFamily = net.isIP(hostname);
  if (literalFamily !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new Error("OAuth URL targets a blocked private or internal IP");
    }
    return parsed;
  }

  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error("OAuth URL hostname did not resolve");
  }
  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new Error("OAuth URL resolved to a blocked private or internal IP");
    }
  }
  return parsed;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim());
  return items.length > 0 ? items : undefined;
}

function buildCallbackHtml(title: string, message: string): string {
  const escapeHtml = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:520px;margin:48px auto;padding:0 16px;">
  <h2>${escapeHtml(title)}</h2>
  <p>${escapeHtml(message)}</p>
</body>
</html>`;
}

export class McpOAuthService {
  private readonly secretStore: SecretStore;
  private readonly fetchFn: typeof proxyFetch;
  private readonly allowPrivateNetwork: boolean;
  private readonly callbackTimeoutMs: number;
  private readonly refreshLeewayMs: number;
  private readonly now: () => number;

  constructor(secretStore: SecretStore, options?: McpOAuthServiceOptions) {
    this.secretStore = secretStore;
    this.fetchFn = options?.fetchFn ?? proxyFetch;
    this.allowPrivateNetwork = options?.allowPrivateNetwork ?? false;
    this.callbackTimeoutMs = options?.callbackTimeoutMs ?? DEFAULT_CALLBACK_TIMEOUT_MS;
    this.refreshLeewayMs = options?.refreshLeewayMs ?? DEFAULT_REFRESH_LEEWAY_MS;
    this.now = options?.now ?? (() => Date.now());
  }

  generatePkcePair(): PkcePair {
    return generatePkcePair();
  }

  private async fetchJson(
    url: string,
    init?: RequestInit,
  ): Promise<{ status: number; data: unknown }> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), DEFAULT_FETCH_TIMEOUT_MS);
    try {
      const res = await this.fetchFn(url, {
        ...init,
        signal: ctrl.signal,
      });
      const text = await res.text();
      let data: unknown = null;
      if (text.trim()) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }
      return { status: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Discover MCP OAuth 2.1 metadata via RFC 9728 (`/.well-known/oauth-protected-resource`)
   * and RFC 8414 (`/.well-known/oauth-authorization-server`).
   */
  async discoverOAuthMetadata(serverUrl: string): Promise<McpOAuthMetadata> {
    const parsedServer = await assertSafeOAuthUrl(serverUrl, this.allowPrivateNetwork);
    const serverOrigin = parsedServer.origin;

    let authorizationServer = serverOrigin;
    let resource: string | undefined;
    let protectedScopes: string[] | undefined;

    try {
      const prUrl = `${serverOrigin}/.well-known/oauth-protected-resource`;
      const prRes = await this.fetchJson(prUrl, {
        method: "GET",
        headers: { accept: "application/json" },
      });
      if (
        prRes.status >= 200 &&
        prRes.status < 300 &&
        prRes.data &&
        typeof prRes.data === "object"
      ) {
        const record = prRes.data as Record<string, unknown>;
        resource = asString(record.resource);
        protectedScopes = asStringArray(record.scopes_supported);
        const authServers = asStringArray(record.authorization_servers);
        if (authServers?.[0]) {
          const validatedAuthServer = await assertSafeOAuthUrl(
            authServers[0],
            this.allowPrivateNetwork,
          );
          authorizationServer =
            validatedAuthServer.origin + validatedAuthServer.pathname.replace(/\/+$/, "");
        }
      }
    } catch {
      // Fallback directly to authorization-server well-known endpoint on server origin
    }

    const authBase = authorizationServer.replace(/\/+$/, "");
    const asUrl = `${authBase}/.well-known/oauth-authorization-server`;
    await assertSafeOAuthUrl(asUrl, this.allowPrivateNetwork);

    const asRes = await this.fetchJson(asUrl, {
      method: "GET",
      headers: { accept: "application/json" },
    });
    if (
      asRes.status < 200 ||
      asRes.status >= 300 ||
      !asRes.data ||
      typeof asRes.data !== "object"
    ) {
      throw new Error(
        `Failed to discover OAuth authorization server metadata (HTTP ${asRes.status})`,
      );
    }

    const meta = asRes.data as Record<string, unknown>;
    const authorizationEndpoint = asString(meta.authorization_endpoint);
    const tokenEndpoint = asString(meta.token_endpoint);
    if (!authorizationEndpoint || !tokenEndpoint) {
      throw new Error("OAuth metadata missing required authorization_endpoint or token_endpoint");
    }

    await assertSafeOAuthUrl(authorizationEndpoint, this.allowPrivateNetwork);
    await assertSafeOAuthUrl(tokenEndpoint, this.allowPrivateNetwork);

    const revocationEndpoint = asString(meta.revocation_endpoint);
    if (revocationEndpoint) {
      await assertSafeOAuthUrl(revocationEndpoint, this.allowPrivateNetwork);
    }

    return {
      resource,
      authorizationServer,
      issuer: asString(meta.issuer),
      authorizationEndpoint,
      tokenEndpoint,
      revocationEndpoint,
      scopesSupported: asStringArray(meta.scopes_supported) ?? protectedScopes,
      codeChallengeMethodsSupported: asStringArray(meta.code_challenge_methods_supported),
    };
  }

  private readRecord(serverId: string): StoredMcpOAuthRecord | null {
    const raw = this.secretStore.get(secretKeyForServer(serverId));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<StoredMcpOAuthRecord>;
      if (!parsed || typeof parsed.accessToken !== "string" || !parsed.accessToken) {
        return null;
      }
      return {
        serverId: parsed.serverId ?? serverId,
        accessToken: parsed.accessToken,
        refreshToken: typeof parsed.refreshToken === "string" ? parsed.refreshToken : null,
        tokenType: typeof parsed.tokenType === "string" ? parsed.tokenType : "Bearer",
        scope: typeof parsed.scope === "string" ? parsed.scope : null,
        expiresAt: typeof parsed.expiresAt === "number" ? parsed.expiresAt : null,
        authorizationServer:
          typeof parsed.authorizationServer === "string" ? parsed.authorizationServer : null,
        tokenEndpoint: typeof parsed.tokenEndpoint === "string" ? parsed.tokenEndpoint : null,
        revocationEndpoint:
          typeof parsed.revocationEndpoint === "string" ? parsed.revocationEndpoint : null,
        clientId: typeof parsed.clientId === "string" ? parsed.clientId : DEFAULT_CLIENT_ID,
        updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : this.now(),
      };
    } catch {
      return null;
    }
  }

  private writeRecord(record: StoredMcpOAuthRecord): void {
    this.secretStore.set(secretKeyForServer(record.serverId), JSON.stringify(record), {
      preserveWhitespace: false,
    });
  }

  getStatus(serverId: string): McpOAuthStatus {
    const record = this.readRecord(serverId);
    if (!record) {
      return {
        serverId,
        authorized: false,
        expiresAt: null,
        scope: null,
        authorizationServer: null,
        tokenEndpoint: null,
      };
    }
    const now = this.now();
    const isExpiredWithoutRefresh =
      record.expiresAt !== null && record.expiresAt <= now && !record.refreshToken;
    return {
      serverId,
      authorized: !isExpiredWithoutRefresh,
      expiresAt: record.expiresAt,
      scope: record.scope,
      authorizationServer: record.authorizationServer,
      tokenEndpoint: record.tokenEndpoint,
    };
  }

  /**
   * Start an OAuth 2.1 Authorization Code + PKCE S256 flow with an ephemeral
   * `127.0.0.1` callback HTTP server (CSRF state check + 2-minute auto-timeout).
   */
  async startAuthorizationFlow(
    server: McpServer,
    policy?: McpServerPolicyOverride,
    openUrl?: (url: string) => Promise<void>,
  ): Promise<McpOAuthFlowResult> {
    if (!server.url?.trim()) {
      throw new Error(`MCP server "${server.name}" does not have a remote URL configured`);
    }

    const metadata = await this.discoverOAuthMetadata(server.url);
    const pkce = this.generatePkcePair();
    const state = crypto.randomBytes(24).toString("base64url");
    const clientId = policy?.oauthClientId?.trim() || DEFAULT_CLIENT_ID;
    const requestedScopes =
      policy?.oauthScopes && policy.oauthScopes.length > 0
        ? policy.oauthScopes.join(" ")
        : metadata.scopesSupported?.join(" ");

    let settled = false;
    let resolveFlow!: (status: McpOAuthStatus) => void;
    let rejectFlow!: (err: Error) => void;
    const completionPromise = new Promise<McpOAuthStatus>((resolve, reject) => {
      resolveFlow = resolve;
      rejectFlow = reject;
    });
    // Prevent unhandled rejection when caller does not immediately await waitForCompletion()
    completionPromise.catch(() => {});

    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let redirectUri = "";

    const cleanup = (httpServer: http.Server) => {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      try {
        httpServer.close();
      } catch {
        // ignore close errors
      }
    };

    const httpServer = http.createServer((req, res) => {
      const handleRequest = async () => {
        if (!req.url) {
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
          res.end(buildCallbackHtml("Invalid Request", "Missing request URL."));
          return;
        }
        const parsedReq = new URL(req.url, redirectUri || "http://127.0.0.1");
        if (parsedReq.pathname !== "/oauth/callback") {
          res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
          res.end("Not Found");
          return;
        }

        const receivedState = parsedReq.searchParams.get("state") ?? "";
        if (!receivedState || !timingSafeEqualToken(receivedState, state)) {
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
          res.end(
            buildCallbackHtml(
              "Authorization Rejected",
              "Invalid OAuth state parameter (CSRF check failed).",
            ),
          );
          if (!settled) {
            settled = true;
            cleanup(httpServer);
            rejectFlow(new Error("OAuth callback state mismatch (CSRF check failed)"));
          }
          return;
        }

        const oauthError = parsedReq.searchParams.get("error");
        if (oauthError) {
          const desc = parsedReq.searchParams.get("error_description") ?? oauthError;
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
          res.end(buildCallbackHtml("Authorization Failed", desc));
          if (!settled) {
            settled = true;
            cleanup(httpServer);
            rejectFlow(new Error(`OAuth authorization failed: ${desc}`));
          }
          return;
        }

        const code = parsedReq.searchParams.get("code");
        if (!code) {
          res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
          res.end(buildCallbackHtml("Authorization Failed", "Missing authorization code."));
          if (!settled) {
            settled = true;
            cleanup(httpServer);
            rejectFlow(new Error("OAuth callback missing authorization code"));
          }
          return;
        }

        try {
          const status = await this.exchangeAuthorizationCode({
            serverId: server.id,
            code,
            codeVerifier: pkce.codeVerifier,
            redirectUri,
            clientId,
            metadata,
          });
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(
            buildCallbackHtml(
              "Authorization Complete",
              "You may close this window and return to AGY Desktop.",
            ),
          );
          if (!settled) {
            settled = true;
            cleanup(httpServer);
            resolveFlow(status);
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          res.writeHead(500, { "content-type": "text/html; charset=utf-8" });
          res.end(buildCallbackHtml("Token Exchange Failed", message));
          if (!settled) {
            settled = true;
            cleanup(httpServer);
            rejectFlow(err instanceof Error ? err : new Error(message));
          }
        }
      };

      void handleRequest();
    });

    await new Promise<void>((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(0, "127.0.0.1", () => {
        httpServer.off("error", reject);
        resolve();
      });
    });

    const address = httpServer.address();
    if (!address || typeof address === "string") {
      cleanup(httpServer);
      throw new Error("Failed to bind local OAuth callback server");
    }
    redirectUri = `http://127.0.0.1:${address.port}/oauth/callback`;

    timeoutHandle = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup(httpServer);
        rejectFlow(new Error("OAuth authorization flow timed out waiting for callback"));
      }
    }, this.callbackTimeoutMs);
    if (typeof timeoutHandle.unref === "function") {
      timeoutHandle.unref();
    }

    const authUrl = new URL(metadata.authorizationEndpoint);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("code_challenge", pkce.codeChallenge);
    authUrl.searchParams.set("code_challenge_method", pkce.codeChallengeMethod);
    authUrl.searchParams.set("state", state);
    if (requestedScopes) {
      authUrl.searchParams.set("scope", requestedScopes);
    }
    if (metadata.resource) {
      authUrl.searchParams.set("resource", metadata.resource);
    }

    const authorizationUrl = authUrl.toString();
    const cancel = () => {
      if (!settled) {
        settled = true;
        cleanup(httpServer);
        rejectFlow(new Error("OAuth authorization flow cancelled"));
      }
    };

    if (openUrl) {
      try {
        await openUrl(authorizationUrl);
      } catch (err) {
        cancel();
        throw err;
      }
      const finalStatus = await completionPromise;
      return {
        status: finalStatus,
        authorizationUrl,
        redirectUri,
        state,
        waitForCompletion: () => completionPromise,
        cancel,
      };
    }

    return {
      status: this.getStatus(server.id),
      authorizationUrl,
      redirectUri,
      state,
      waitForCompletion: () => completionPromise,
      cancel,
    };
  }

  private async exchangeAuthorizationCode(input: {
    serverId: string;
    code: string;
    codeVerifier: string;
    redirectUri: string;
    clientId: string;
    metadata: McpOAuthMetadata;
  }): Promise<McpOAuthStatus> {
    await assertSafeOAuthUrl(input.metadata.tokenEndpoint, this.allowPrivateNetwork);

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      code_verifier: input.codeVerifier,
    });

    const { status, data } = await this.fetchJson(input.metadata.tokenEndpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: body.toString(),
    });

    const tokenRes = (data && typeof data === "object" ? data : {}) as OAuthTokenResponse;
    if (status < 200 || status >= 300) {
      const errMsg =
        asString(tokenRes.error_description) ??
        asString(tokenRes.error) ??
        `Token endpoint returned HTTP ${status}`;
      throw new Error(errMsg);
    }

    const accessToken = asString(tokenRes.access_token);
    if (!accessToken) {
      throw new Error("OAuth token response missing access_token");
    }

    const expiresInSec =
      typeof tokenRes.expires_in === "number" &&
      Number.isFinite(tokenRes.expires_in) &&
      tokenRes.expires_in > 0
        ? tokenRes.expires_in
        : null;
    const now = this.now();
    const record: StoredMcpOAuthRecord = {
      serverId: input.serverId,
      accessToken,
      refreshToken: asString(tokenRes.refresh_token) ?? null,
      tokenType: asString(tokenRes.token_type) ?? "Bearer",
      scope: asString(tokenRes.scope) ?? null,
      expiresAt: expiresInSec !== null ? now + Math.floor(expiresInSec * 1000) : null,
      authorizationServer: input.metadata.authorizationServer,
      tokenEndpoint: input.metadata.tokenEndpoint,
      revocationEndpoint: input.metadata.revocationEndpoint ?? null,
      clientId: input.clientId,
      updatedAt: now,
    };

    this.writeRecord(record);
    return this.getStatus(input.serverId);
  }

  /**
   * Return a valid access token for the given MCP server, automatically refreshing
   * via `refresh_token` when nearing expiration.
   */
  async getValidAccessToken(serverId: string): Promise<string | null> {
    const record = this.readRecord(serverId);
    if (!record) return null;

    const now = this.now();
    const needsRefresh =
      record.expiresAt !== null && record.expiresAt - now <= this.refreshLeewayMs;
    if (!needsRefresh) {
      return record.accessToken;
    }

    if (!record.refreshToken || !record.tokenEndpoint) {
      return record.expiresAt !== null && record.expiresAt > now ? record.accessToken : null;
    }

    try {
      await assertSafeOAuthUrl(record.tokenEndpoint, this.allowPrivateNetwork);
      const body = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: record.refreshToken,
        client_id: record.clientId,
      });

      const { status, data } = await this.fetchJson(record.tokenEndpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: body.toString(),
      });

      if (status < 200 || status >= 300 || !data || typeof data !== "object") {
        return record.expiresAt !== null && record.expiresAt > now ? record.accessToken : null;
      }

      const tokenRes = data as OAuthTokenResponse;
      const nextAccess = asString(tokenRes.access_token);
      if (!nextAccess) {
        return record.expiresAt !== null && record.expiresAt > now ? record.accessToken : null;
      }

      const expiresInSec =
        typeof tokenRes.expires_in === "number" &&
        Number.isFinite(tokenRes.expires_in) &&
        tokenRes.expires_in > 0
          ? tokenRes.expires_in
          : null;

      const updated: StoredMcpOAuthRecord = {
        ...record,
        accessToken: nextAccess,
        refreshToken: asString(tokenRes.refresh_token) ?? record.refreshToken,
        tokenType: asString(tokenRes.token_type) ?? record.tokenType,
        scope: asString(tokenRes.scope) ?? record.scope,
        expiresAt:
          expiresInSec !== null ? this.now() + Math.floor(expiresInSec * 1000) : record.expiresAt,
        updatedAt: this.now(),
      };
      this.writeRecord(updated);
      return updated.accessToken;
    } catch {
      return record.expiresAt !== null && record.expiresAt > now ? record.accessToken : null;
    }
  }

  /**
   * Revoke stored OAuth tokens (best-effort remote revocation + local SecretStore deletion).
   */
  async revoke(serverId: string): Promise<void> {
    const record = this.readRecord(serverId);
    if (record?.revocationEndpoint) {
      try {
        await assertSafeOAuthUrl(record.revocationEndpoint, this.allowPrivateNetwork);
        const body = new URLSearchParams({
          token: record.refreshToken ?? record.accessToken,
          client_id: record.clientId,
        });
        await this.fetchJson(record.revocationEndpoint, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body: body.toString(),
        });
      } catch {
        // Best-effort remote revocation; always purge local secret
      }
    }
    this.secretStore.delete(secretKeyForServer(serverId));
  }
}
