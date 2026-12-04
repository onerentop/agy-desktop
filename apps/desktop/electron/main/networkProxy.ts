import net from "node:net";
import type { NetworkProxyConfig, ProxyTestResult } from "@agy-desktop/shared";
import { app, net as electronNet, session } from "electron";
import { PREVIEW_SESSION_PARTITION } from "./security.ts";

/**
 * Outbound fetch wrapper for Electron main process services.
 * Routes through Chromium's network stack (`electron.net.fetch`) once the app is ready so
 * `session.defaultSession.setProxy(...)` rules (`direct` / `system` / `fixed_servers` +
 * `proxyBypassRules`) are respected automatically; safely falls back to `globalThis.fetch`
 * in Node/Vitest environments or before `app.isReady()`.
 */
export function proxyFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  if (
    typeof electronNet?.fetch === "function" &&
    typeof app?.isReady === "function" &&
    app.isReady()
  ) {
    return electronNet.fetch(
      input as Parameters<typeof electronNet.fetch>[0],
      init as Parameters<typeof electronNet.fetch>[1],
    );
  }
  return globalThis.fetch(input, init);
}

/**
 * Applies the active NetworkProxyConfig to both Electron's defaultSession
 * and the isolated Preview browser partition.
 */
export async function applyElectronProxy(proxy: NetworkProxyConfig): Promise<void> {
  const targets = [session.defaultSession, session.fromPartition(PREVIEW_SESSION_PARTITION)];
  const config: Electron.ProxyConfig =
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
