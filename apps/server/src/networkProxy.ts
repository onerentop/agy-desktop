import net from "node:net";
import type { NetworkProxyConfig, ProxyTestResult } from "@agy-desktop/shared";
import { app, type HostProxyConfig, net as hostNet, session } from "./hostPlatform.ts";
import { PREVIEW_SESSION_PARTITION } from "./securityPolicy.ts";

const DEFAULT_PROXY_BYPASS_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

let activeNetworkProxy: NetworkProxyConfig = {
  mode: "system",
  url: "",
  bypass: "",
};

export function getActiveNetworkProxy(): NetworkProxyConfig {
  return { ...activeNetworkProxy };
}

export function setActiveNetworkProxyForTest(proxy: NetworkProxyConfig): void {
  activeNetworkProxy = { ...proxy };
}

/**
 * Checks whether a target hostname should bypass the configured proxy.
 * Always bypasses loopback hosts (`localhost`, `127.0.0.1`, `::1`), and supports
 * comma/semicolon-separated rules including `*.example.com` and `.example.com`.
 */
export function shouldBypassProxy(hostname: string, bypassRules?: string): boolean {
  const normalized = hostname
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (!normalized || DEFAULT_PROXY_BYPASS_HOSTS.has(normalized)) {
    return true;
  }
  if (!bypassRules?.trim()) {
    return false;
  }

  const rules = bypassRules
    .split(/[,;]/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  for (const rawRule of rules) {
    if (rawRule === "*") return true;
    if (rawRule === "<local>" && !normalized.includes(".")) return true;
    const rule = rawRule.replace(/^\[|\]$/g, "");
    if (rule === normalized) return true;
    if (rule.startsWith("*.")) {
      const suffix = rule.slice(1); // ".example.com"
      if (suffix.length > 1 && normalized.endsWith(suffix)) {
        return true;
      }
      continue;
    }
    if (rule.startsWith(".")) {
      const bare = rule.slice(1);
      if (bare.length > 0 && (normalized === bare || normalized.endsWith(rule))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Outbound fetch wrapper for Electron main process services.
 * Routes through Chromium's network stack (`electron.net.fetch`) once the app is ready so
 * `session.defaultSession.setProxy(...)` rules (`direct` / `system` / `fixed_servers` +
 * `proxyBypassRules`) are respected automatically; safely falls back to `globalThis.fetch`
 * in Node/Vitest environments or before `app.isReady()`.
 */
export function proxyFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  if (typeof hostNet?.fetch === "function" && typeof app?.isReady === "function" && app.isReady()) {
    return hostNet.fetch(input, init);
  }
  return globalThis.fetch(input, init);
}

/**
 * Applies the active NetworkProxyConfig to both Electron's defaultSession
 * and the isolated Preview browser partition.
 */
export async function applyElectronProxy(proxy: NetworkProxyConfig): Promise<void> {
  activeNetworkProxy = { ...proxy };
  const targets = [session.defaultSession, session.fromPartition(PREVIEW_SESSION_PARTITION)];
  const config: HostProxyConfig =
    proxy.mode === "direct"
      ? { mode: "direct" }
      : proxy.mode === "custom" && proxy.url.trim()
        ? {
            mode: "fixed_servers",
            proxyRules: proxy.url.trim(),
            proxyBypassRules: proxy.bypass.trim() || "localhost,127.0.0.1,::1",
          }
        : { mode: "system" };
  await Promise.all(targets.map((s) => s.setProxy(config)));
}

function tcpProbe(host: string, port: number, timeoutMs = 5000): Promise<number> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(Date.now() - started);
    };
    socket.setTimeout(timeoutMs, () => finish(new Error(`Connection timed out (${timeoutMs}ms)`)));
    socket.once("connect", () => finish());
    socket.once("error", (err) => finish(err));
  });
}

/**
 * Runs a real TCP connectivity probe against the configured proxy endpoint (or direct HTTPS probe).
 */
export async function testProxyConnectivity(proxy: NetworkProxyConfig): Promise<ProxyTestResult> {
  const started = Date.now();
  try {
    if (proxy.mode === "custom") {
      const trimmed = proxy.url.trim();
      if (!trimmed) {
        return { ok: false, latencyMs: 0, message: "Proxy URL is empty." };
      }
      const parsed = new URL(trimmed);
      const host = parsed.hostname.replace(/^\[|\]$/g, "");
      const defaultPort =
        parsed.protocol === "https:" ? 443 : parsed.protocol.startsWith("socks") ? 1080 : 80;
      const port = parsed.port ? Number.parseInt(parsed.port, 10) : defaultPort;
      const ms = await tcpProbe(host, port, 5000);
      return {
        ok: true,
        latencyMs: ms,
        message: `Connected to proxy ${host}:${port}`,
      };
    }

    // For system/direct mode, probe well-known HTTPS endpoint reachability via proxyFetch HEAD
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await proxyFetch("https://generativelanguage.googleapis.com/", {
        method: "HEAD",
        signal: ctrl.signal,
      });
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: `Endpoint reachable (HTTP ${res.status})`,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
