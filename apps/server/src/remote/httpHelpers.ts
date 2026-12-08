import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { LanPairedDevice, PermissionMode, SessionMode } from "@agy-desktop/shared";

export const PAIRING_TTL_MS = 5 * 60 * 1000;
export const PAIR_FAILURE_WINDOW_MS = 5 * 60 * 1000;
export const MAX_GLOBAL_PAIR_FAILURES = 20;
export const SSE_TICKET_TTL_MS = 30 * 1000;
export const MAX_SSE_TICKETS = 256;
export const MAX_SSE_CLIENTS_GLOBAL = 64;
export const MAX_SSE_CLIENTS_PER_DEVICE = 8;
export const MAX_SSE_BACKPRESSURE_BYTES = 512 * 1024;
export const MAX_PAIR_FAILURE_ENTRIES = 1024;
export const MAX_BODY_BYTES = 256 * 1024;
export const MAX_VOICE_BODY_BYTES = 1_800_000;
export const MAX_VOICE_AUDIO_BASE64_CHARS = 1_750_000;
export const MAX_VOICE_PROMPT_CHARS = 512;
export const MAX_ATTACHMENT_BODY_BYTES = 1_850_000;
export const MAX_ATTACHMENT_DECODED_BYTES = 1_350_000;
export const MAX_REMOTE_ATTACHMENTS_PER_PROMPT = 6;
export const MAX_REMOTE_ATTACHMENT_CACHE = 128;
export const MAX_PROMPT_CHARS = 64 * 1024;
export const MAX_THOUGHT_TRANSLATE_CHARS = 32 * 1024;
export const MAX_DIFF_ENTRY_CHARS = 120 * 1024;
export const MAX_FILE_SEARCH_LIMIT = 50;
export const MAX_FILE_TREE_DEPTH = 3;
export const MAX_FILE_READ_CHARS = 200_000;
export const MAX_BG_OUTPUT_CHARS = 120_000;
export const MAX_COMMIT_MESSAGE_CHARS = 500;
export const MAX_COMPACT_FOCUS_CHARS = 2_000;
export const MAX_PREVIEW_PROXY_BYTES = 5 * 1024 * 1024;
export const PREVIEW_PROXY_TIMEOUT_MS = 12_000;
export const MAX_PREVIEW_PROXY_REDIRECTS = 3;
export const PREVIEW_PORT_ALLOWLIST_TTL_MS = 30 * 60 * 1000;
export const WRITE_RATE_WINDOW_MS = 10 * 1000;
export const MAX_WRITES_PER_WINDOW = 60;
export const MAX_READ_RPC_PER_WINDOW = 600;
export const SESSION_COOKIE_NAME = "agy_remote_session";
export const SESSION_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60;
export const MAX_RELAY_DEVICES = 32;
export const RELAY_DEVICE_IDLE_TTL_MS = 24 * 60 * 60 * 1000;

export class HttpRequestError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export const VALID_SESSION_MODES = new Set<SessionMode>(["agent", "plan", "goal"]);
export const VALID_PERMISSION_MODES = new Set<PermissionMode>([
  "ask",
  "accept-edits",
  "auto",
  "full-access",
]);

export const REMOTE_SPA_CSP =
  "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self';";

export interface StoredDevice extends LanPairedDevice {
  tokenHash: Buffer;
}

export type AuthMethod = "bearer" | "cookie" | "ticket";

export function sha256Buf(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

export function constantTimeEquals(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function normalizeRemoteIp(rawIp: string | undefined): string {
  if (!rawIp) return "unknown";
  return rawIp.startsWith("::ffff:") ? rawIp.slice(7) : rawIp;
}

export function isLoopbackIp(ip: string): boolean {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

export function readSingleHeader(req: IncomingMessage, name: string): string {
  const val = req.headers[name];
  if (typeof val === "string") return val.trim();
  if (Array.isArray(val) && typeof val[0] === "string") return val[0].trim();
  return "";
}

export function extractRelayClientIp(req: IncomingMessage): string {
  const cfIp = readSingleHeader(req, "cf-connecting-ip");
  if (cfIp) {
    const normalized = normalizeRemoteIp(cfIp);
    if (normalized && normalized !== "unknown" && !isLoopbackIp(normalized)) return normalized;
  }
  const xff = readSingleHeader(req, "x-forwarded-for");
  if (xff) {
    const first = normalizeRemoteIp(xff.split(",")[0]?.trim());
    if (first && first !== "unknown" && !isLoopbackIp(first)) return first;
  }
  const realIp = readSingleHeader(req, "x-real-ip");
  if (realIp) {
    const normalized = normalizeRemoteIp(realIp);
    if (normalized && normalized !== "unknown" && !isLoopbackIp(normalized)) return normalized;
  }
  return "";
}

export function sanitizeRelayDeviceId(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, "")
    .slice(0, 64);
}

export function sanitizeRelayDeviceName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  let decoded = trimmed;
  if (/%[0-9a-fA-F]{2}/.test(trimmed)) {
    try {
      decoded = decodeURIComponent(trimmed);
    } catch {
      decoded = trimmed;
    }
  }
  let cleaned = "";
  for (const ch of decoded) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += ch;
    }
  }
  return cleaned.trim().slice(0, 48);
}

export function deriveRelayDeviceLabel(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  if (ua.includes("iphone")) return "AGY iPhone";
  if (ua.includes("ipad")) return "AGY iPad";
  if (ua.includes("android") || ua.includes("okhttp") || ua.includes("dalvik")) {
    return "AGY Android";
  }
  if (ua.includes("cfnetwork") || ua.includes("darwin")) return "AGY iPhone";
  if (ua.includes("mobile")) return "AGY Mobile";
  if (ua.includes("macintosh") || ua.includes("mac os")) return "Mac Client";
  if (ua.includes("windows")) return "Windows Client";
  if (ua.includes("linux")) return "Linux Client";
  return "Relay Client";
}

export function parseHostHeader(
  hostHeader: string | undefined,
): { hostname: string; port: string } | null {
  if (typeof hostHeader !== "string") return null;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed || /[\s@/?#\\]/.test(trimmed)) return null;
  try {
    const parsed = new URL(`http://${trimmed}`);
    if (
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return null;
    }
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!hostname) return null;
    return { hostname, port: parsed.port };
  } catch {
    return null;
  }
}

export function safeDecodePathParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new HttpRequestError(400, "Invalid URL encoding in path parameter");
  }
}

export function sanitizeSafeRelativePath(
  raw: string,
  options?: { allowEmpty?: boolean },
): string | null {
  const allowEmpty = Boolean(options?.allowEmpty);
  if (raw.includes("\0")) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === ".") {
    return allowEmpty ? "" : null;
  }
  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    /^[a-zA-Z]:/.test(trimmed) ||
    path.isAbsolute(trimmed)
  ) {
    return null;
  }
  const normalized = trimmed.replace(/\\/g, "/");
  const segments = normalized.split("/");
  const cleanSegments: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") return null;
    cleanSegments.push(seg);
  }
  if (cleanSegments.length === 0) {
    return allowEmpty ? "" : null;
  }
  return cleanSegments.join("/");
}

export function containsGitMetadataSegment(relPath: string): boolean {
  if (!relPath) return false;
  return relPath.split("/").some((seg) => seg.toLowerCase() === ".git");
}

export function isValidGitBranchName(raw: string): boolean {
  if (!raw || raw.length > 120) return false;
  if (raw.startsWith("-") || raw.startsWith("/") || raw.startsWith(".")) return false;
  if (raw.endsWith("/") || raw.endsWith(".") || raw.endsWith(".lock")) return false;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return false;
  }
  if (
    raw.includes("..") ||
    raw.includes("//") ||
    raw.includes("@{") ||
    raw.includes("/.") ||
    raw.includes(".lock/") ||
    /[~^:?*[\\]/.test(raw)
  ) {
    return false;
  }
  return true;
}

export function inferLanguageFromPath(relPath: string): string | undefined {
  const ext = path.extname(relPath).toLowerCase();
  switch (ext) {
    case ".ts":
    case ".tsx":
    case ".mts":
    case ".cts":
      return "typescript";
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return "javascript";
    case ".json":
    case ".jsonc":
      return "json";
    case ".md":
    case ".mdx":
      return "markdown";
    case ".css":
    case ".scss":
    case ".less":
      return "css";
    case ".html":
    case ".htm":
      return "html";
    case ".xml":
    case ".svg":
    case ".plist":
      return "xml";
    case ".py":
      return "python";
    case ".rs":
      return "rust";
    case ".go":
      return "go";
    case ".java":
      return "java";
    case ".swift":
      return "swift";
    case ".kt":
    case ".kts":
      return "kotlin";
    case ".sh":
    case ".bash":
    case ".zsh":
      return "bash";
    case ".ps1":
      return "powershell";
    case ".yml":
    case ".yaml":
      return "yaml";
    case ".toml":
      return "toml";
    case ".sql":
      return "sql";
    case ".c":
    case ".h":
      return "c";
    case ".cpp":
    case ".cc":
    case ".cxx":
    case ".hpp":
      return "cpp";
    default:
      return undefined;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof cookieHeader !== "string" || !cookieHeader.trim()) return out;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function isRequestSecure(req: IncomingMessage, trustForwardedProto: boolean): boolean {
  const sock = req.socket as { encrypted?: boolean } | undefined;
  if (sock?.encrypted) return true;
  if (!trustForwardedProto) return false;
  const fwd = req.headers["x-forwarded-proto"];
  if (typeof fwd === "string") {
    const first = fwd.split(",")[0]?.trim().toLowerCase();
    if (first === "https") return true;
  }
  return false;
}

export function buildSessionCookie(token: string, secure: boolean): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_COOKIE_MAX_AGE_SEC}${secure ? "; Secure" : ""}`;
}

export function buildClearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? "; Secure" : ""}`;
}

export async function readJsonBody(
  req: IncomingMessage,
  maxBytes = MAX_BODY_BYTES,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(new HttpRequestError(413, "Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          resolve(parsed as Record<string, unknown>);
        } else {
          reject(new HttpRequestError(400, "JSON body must be an object"));
        }
      } catch {
        reject(new HttpRequestError(400, "Invalid JSON body"));
      }
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): void {
  if (res.headersSent || res.writableEnded) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(payload);
}

export function normalizeAllowedCorsOrigins(rawOrigins?: readonly string[]): Set<string> {
  const result = new Set<string>();
  for (const rawOrigin of rawOrigins ?? []) {
    const trimmed = rawOrigin.trim();
    if (!trimmed || trimmed === "*") continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        result.add(parsed.origin.toLowerCase());
      }
    } catch {
      // Ignore invalid configured CORS origins
    }
  }
  return result;
}

export function resolveAllowedCorsOrigin(
  req: IncomingMessage,
  allowedCorsOrigins: ReadonlySet<string>,
): { origin: string | null; allowed: boolean; sameHost: boolean } {
  const rawOrigin = req.headers.origin;
  if (typeof rawOrigin !== "string" || !rawOrigin.trim()) {
    return { origin: null, allowed: true, sameHost: true };
  }
  const trimmed = rawOrigin.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { origin: trimmed, allowed: false, sameHost: false };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { origin: trimmed, allowed: false, sameHost: false };
  }
  const reqHost = typeof req.headers.host === "string" ? req.headers.host.trim().toLowerCase() : "";
  const originHost = parsed.host.toLowerCase();
  const normalizedOrigin = parsed.origin.toLowerCase();

  if (reqHost && originHost === reqHost) {
    return { origin: parsed.origin, allowed: true, sameHost: true };
  }
  if (allowedCorsOrigins.has(normalizedOrigin)) {
    return { origin: parsed.origin, allowed: true, sameHost: false };
  }
  // Allow loopback dev origins ONLY when explicitly running in dev mode (or matching ELECTRON_RENDERER_URL)
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const isLoopbackHttp =
    parsed.protocol === "http:" &&
    (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1");
  const rendererDevOrigin = (() => {
    const raw = process.env.ELECTRON_RENDERER_URL?.trim();
    if (!raw) return null;
    try {
      return new URL(raw).origin.toLowerCase();
    } catch {
      return null;
    }
  })();
  if (
    isLoopbackHttp &&
    (process.env.NODE_ENV === "development" ||
      (rendererDevOrigin !== null && normalizedOrigin === rendererDevOrigin))
  ) {
    return { origin: parsed.origin, allowed: true, sameHost: false };
  }
  return { origin: parsed.origin, allowed: false, sameHost: false };
}

export function applyCorsHeaders(res: ServerResponse, origin: string, sameHost: boolean): void {
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  if (sameHost) {
    res.setHeader("Access-Control-Allow-Credentials", "true");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-AGY-Requested-With, X-AGY-Remote",
  );
  res.setHeader("Access-Control-Max-Age", "600");
}

export function isAllowedSameOriginRequest(
  req: IncomingMessage,
  allowedCorsOrigins: ReadonlySet<string>,
): boolean {
  const reqHost = typeof req.headers.host === "string" ? req.headers.host.trim().toLowerCase() : "";
  const originHeader = req.headers.origin;
  if (typeof originHeader === "string" && originHeader.trim()) {
    return resolveAllowedCorsOrigin(req, allowedCorsOrigins).allowed;
  }
  const refererHeader = req.headers.referer;
  if (typeof refererHeader === "string" && refererHeader.trim()) {
    try {
      const parsedRef = new URL(refererHeader.trim());
      const refHost = parsedRef.host.toLowerCase();
      if (refHost && reqHost && refHost === reqHost) {
        return true;
      }
      if (allowedCorsOrigins.has(parsedRef.origin.toLowerCase())) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }
  return true;
}
