import type { HostConnectionKind, ParsedPairInput } from "../types/mobile.ts";

const SIX_DIGIT_RE = /^\d{6}$/;

function isPrivateLanIpv4(hostname: string): boolean {
  if (
    hostname.startsWith("192.168.") ||
    hostname.startsWith("10.") ||
    hostname.startsWith("169.254.")
  ) {
    return true;
  }
  return /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname);
}

function isLocalLanHostname(hostname: string): boolean {
  if (isPrivateLanIpv4(hostname)) return true;
  if (!hostname.includes(".")) return true;
  return /\.(local|lan|home|internal|localdomain)$/i.test(hostname);
}

function isTailscaleHostname(hostname: string): boolean {
  return (
    isTailscaleIpv4(hostname) ||
    hostname.endsWith(".ts.net") ||
    /\.ts\.[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i.test(hostname)
  );
}

function isTailscaleIpv4(hostname: string): boolean {
  const match = /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) return false;
  const second = Number.parseInt(match[1] ?? "", 10);
  const third = Number.parseInt(match[2] ?? "", 10);
  const fourth = Number.parseInt(match[3] ?? "", 10);
  return second >= 64 && second <= 127 && third <= 255 && fourth <= 255;
}

/**
 * Extracts a 6-digit pairing code from raw text (accepts spaces/dashes like "123 456").
 */
export function normalizePairingCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const compact = raw.replace(/[\s-]+/g, "").trim();
  return SIX_DIGIT_RE.test(compact) ? compact : null;
}

/**
 * Normalizes a host address into a canonical http(s) Base URL without trailing slash, query, or hash.
 */
export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("主机地址不能为空");
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const looksHttps =
      /\.trycloudflare\.com(?:\/|$)/i.test(candidate) || /:443(?:\/|$)/.test(candidate);
    candidate = `${looksHttps ? "https" : "http"}://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`无效的主机地址：${rawUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`不支持的协议：${parsed.protocol}，仅支持 http:// 或 https://`);
  }
  if (!parsed.hostname) {
    throw new Error(`主机地址缺少域名或 IP：${rawUrl}`);
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (cleanPath && cleanPath !== "/") {
    return `${parsed.origin}${cleanPath}`;
  }
  return parsed.origin;
}

/**
 * Infers connection kind (local / tailscale / tunnel / lan) from a normalized base URL.
 */
export function inferConnectionKind(baseUrl: string): HostConnectionKind {
  try {
    const parsed = new URL(baseUrl);
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1") {
      return "local";
    }
    if (isTailscaleHostname(hostname)) {
      return "tailscale";
    }
    if (hostname.endsWith(".trycloudflare.com") || !isLocalLanHostname(hostname)) {
      return "tunnel";
    }
    return "lan";
  } catch {
    return "lan";
  }
}

/**
 * Builds a friendly default host display name from a base URL and connection kind.
 */
export function suggestHostName(baseUrl: string, kind?: HostConnectionKind): string {
  const resolvedKind = kind ?? inferConnectionKind(baseUrl);
  try {
    const parsed = new URL(baseUrl);
    const host = parsed.hostname;
    switch (resolvedKind) {
      case "local":
        return `ADB Local (${parsed.host})`;
      case "tailscale":
        return `Tailscale · ${host}`;
      case "tunnel":
        return `Tunnel · ${host}`;
      default:
        return `LAN · ${host}`;
    }
  } catch {
    return baseUrl;
  }
}

function extractCodeFromFragment(hash: string): string | null {
  if (!hash) return null;
  const clean = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(clean);
  return normalizePairingCode(params.get("code"));
}

/**
 * Parses a pairing input string from QR scan, deep link, clipboard, or manual input.
 * Supports:
 * - Pure 6-digit code: "123456" / "123 456" / "123-456"
 * - Hash pairing URL: "http://192.168.1.10:39393/#code=123456"
 * - Query pairing URL: "https://demo.trycloudflare.com/?code=123456"
 * - Custom scheme deep link: "agy://pair?url=http%3A%2F%2F192.168.1.10%3A39393&code=123456"
 * - Bare host URL: "192.168.1.10:39393" or "http://100.64.0.5:39393"
 */
export function parsePairInput(rawInput: string): ParsedPairInput {
  const raw = rawInput.trim();
  if (!raw) {
    return { baseUrl: null, code: null, connectionKind: null, raw };
  }

  // 1. Pure 6-digit code
  const directCode = normalizePairingCode(raw);
  if (directCode) {
    return { baseUrl: null, code: directCode, connectionKind: null, raw };
  }

  // 2. Custom deep link: agy://pair?url=...&code=...
  const deepLinkMatch = raw.match(/agy:\/\/pair\S*/i);
  if (deepLinkMatch?.[0]) {
    try {
      const parsed = new URL(deepLinkMatch[0]);
      const targetRaw =
        parsed.searchParams.get("url") ??
        parsed.searchParams.get("host") ??
        parsed.searchParams.get("endpoint") ??
        "";
      const code =
        normalizePairingCode(parsed.searchParams.get("code")) ??
        extractCodeFromFragment(parsed.hash);
      const baseUrl = targetRaw.trim() ? normalizeBaseUrl(targetRaw) : null;
      return {
        baseUrl,
        code,
        connectionKind: baseUrl ? inferConnectionKind(baseUrl) : null,
        raw,
      };
    } catch {
      // Fall through to URL extraction
    }
  }

  // 3. Extract embedded http(s) URL if wrapped in surrounding copy text
  const embeddedUrlMatch = raw.match(/https?:\/\/[^\s]+/i);
  const urlCandidate = embeddedUrlMatch?.[0] ?? raw;

  try {
    const normalizedCandidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(urlCandidate)
      ? urlCandidate
      : `http://${urlCandidate}`;
    const parsed = new URL(normalizedCandidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      const codeFromHash = extractCodeFromFragment(parsed.hash);
      const codeFromQuery = normalizePairingCode(parsed.searchParams.get("code"));
      const code = codeFromHash ?? codeFromQuery;

      // Preserve path only if it isn't root or /index.html
      const cleanPath =
        parsed.pathname === "/" || parsed.pathname === "/index.html"
          ? ""
          : parsed.pathname.replace(/\/+$/, "");
      const baseUrl = `${parsed.origin}${cleanPath}`;
      return {
        baseUrl,
        code,
        connectionKind: inferConnectionKind(baseUrl),
        raw,
      };
    }
  } catch {
    // Ignore parse error and attempt bare code fallback
  }

  // 4. Fallback: find standalone 6-digit code in text
  const looseCodeMatch = raw.match(/\b(\d{6})\b/);
  if (looseCodeMatch?.[1]) {
    return { baseUrl: null, code: looseCodeMatch[1], connectionKind: null, raw };
  }

  return { baseUrl: null, code: null, connectionKind: null, raw };
}

export type AppOpenTab = "chat" | "approvals" | "diff" | "hosts";

export interface ParsedAppOpenLink {
  kind: "open";
  sessionId: string | null;
  tab: AppOpenTab;
}

const VALID_OPEN_TABS = new Set<AppOpenTab>(["chat", "approvals", "diff", "hosts"]);

/**
 * Parses deep links launched from Bark or system notifications:
 * - "agy://open?tab=approvals&sessionId=sess-1"
 * - "agy://session/sess-1"
 */
export function parseAppOpenLink(rawInput: string): ParsedAppOpenLink | null {
  const raw = rawInput.trim();
  if (!raw) return null;
  const match = raw.match(/agy:\/\/(?:open|session)\S*/i);
  if (!match?.[0]) return null;
  try {
    const parsed = new URL(match[0]);
    const hostLower = parsed.hostname.toLowerCase();
    const pathSegments = parsed.pathname.split("/").filter(Boolean);

    if (hostLower === "session") {
      const sid = pathSegments[0] ? decodeURIComponent(pathSegments[0]).trim() : "";
      const rawTab = parsed.searchParams.get("tab")?.trim().toLowerCase() as AppOpenTab | undefined;
      const tab = rawTab && VALID_OPEN_TABS.has(rawTab) ? rawTab : "chat";
      return {
        kind: "open",
        sessionId: sid || null,
        tab,
      };
    }

    if (hostLower === "open") {
      const rawTab = parsed.searchParams.get("tab")?.trim().toLowerCase() as AppOpenTab | undefined;
      const tab = rawTab && VALID_OPEN_TABS.has(rawTab) ? rawTab : "chat";
      const sid = parsed.searchParams.get("sessionId")?.trim() || null;
      return {
        kind: "open",
        sessionId: sid,
        tab,
      };
    }
  } catch {
    return null;
  }
  return null;
}
