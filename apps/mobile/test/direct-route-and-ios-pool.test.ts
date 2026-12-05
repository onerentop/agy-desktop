import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_DIRECT_PROBE_TIMEOUT_MS,
  probeFastestDirectRoute,
  sanitizeDirectUrls,
} from "../src/services/directRouteResolver.ts";
import {
  type MobileBridge,
  type NativeFetchRequest,
  type NativeFetchResponse,
  setMobileBridgeForTest,
} from "../src/services/nativeBridge.ts";
import { resetMobileStoreForTest, useMobileStore } from "../src/stores/mobileStore.ts";

function makeJsonResponse(data: unknown, status = 200): NativeFetchResponse {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  };
}

describe("Direct LAN auto-upgrade & iOS URLSession connection pooling", () => {
  afterEach(() => {
    resetMobileStoreForTest();
    setMobileBridgeForTest(null);
  });

  it("sanitizes directUrls to private LAN & Tailscale only, ranking LAN ahead of Tailscale", () => {
    const result = sanitizeDirectUrls([
      "https://evil.example.com:39393",
      "http://100.64.0.9:39393/",
      "http://192.168.124.26:39393/",
      "http://192.168.124.26:39393",
      "http://127.0.0.1:39393",
      "http://10.0.0.5:39393",
    ]);

    expect(result).toEqual([
      "http://192.168.124.26:39393",
      "http://10.0.0.5:39393",
      "http://100.64.0.9:39393",
    ]);
  });

  it("picks the fastest matching LAN candidate and rejects mismatched deviceId", async () => {
    const bridge: MobileBridge = {
      mode: "native",
      platform: "ios",
      async fetch(req: NativeFetchRequest) {
        if (req.url.startsWith("http://192.168.124.26:39393")) {
          // Wrong host on same LAN subnet -> different deviceId
          return makeJsonResponse({
            ok: true,
            deviceId: "other-device",
            label: "Other PC",
            pairedAt: 1,
            allowRemoteFullAccess: false,
            capabilities: {
              projects: true,
              models: true,
              createSession: true,
              updateSession: true,
              diff: true,
              plans: true,
              approvals: true,
            },
          });
        }
        if (req.url.startsWith("http://100.64.0.9:39393")) {
          return makeJsonResponse({
            ok: true,
            deviceId: "direct-dev-1",
            label: "AGY iPhone (直连)",
            pairedAt: 1,
            allowRemoteFullAccess: false,
            capabilities: {
              projects: true,
              models: true,
              createSession: true,
              updateSession: true,
              diff: true,
              plans: true,
              approvals: true,
            },
          });
        }
        throw new Error("unreachable");
      },
      async openSse() {
        return { close: async () => {} };
      },
      async notifyApproval() {},
      async haptic() {},
      async scanQrCode() {
        return { cancelled: true };
      },
      onAppResume() {
        return () => {};
      },
    };

    const match = await probeFastestDirectRoute({
      directUrls: ["http://192.168.124.26:39393", "http://100.64.0.9:39393"],
      token: "lan-token-123",
      expectedDeviceId: "direct-dev-1",
      bridge,
    });

    expect(match).not.toBeNull();
    expect(match?.url).toBe("http://100.64.0.9:39393");
    expect(match?.kind).toBe("tailscale");
  });

  it("bootstraps a direct token from relay host and hot-upgrades to LAN on same Wi-Fi", async () => {
    const requestedUrls: string[] = [];
    const sseUrls: string[] = [];

    const bridge: MobileBridge = {
      mode: "native",
      platform: "ios",
      async fetch(req: NativeFetchRequest) {
        requestedUrls.push(`${req.method} ${req.url}`);

        if (req.url === "https://agy.topren.top/t/host-1/api/status") {
          return makeJsonResponse({
            ok: true,
            deviceId: "relay-dev-1",
            label: "AGY iPhone",
            pairedAt: 1,
            allowRemoteFullAccess: false,
            directUrls: ["http://192.168.124.26:39393"],
            capabilities: {
              projects: false,
              models: false,
              createSession: true,
              updateSession: true,
              diff: false,
              plans: false,
              approvals: false,
              directBootstrap: true,
            },
          });
        }

        if (req.url === "https://agy.topren.top/t/host-1/api/direct-bootstrap") {
          return makeJsonResponse({
            ok: true,
            directUrls: ["http://192.168.124.26:39393"],
            reuseCurrentToken: false,
            directToken: "lan-secret-token-xyz",
            deviceId: "direct-relay-dev-1",
          });
        }

        if (req.url === "http://192.168.124.26:39393/api/status") {
          if (req.headers?.Authorization !== "Bearer lan-secret-token-xyz") {
            return makeJsonResponse({ error: "Unauthorized" }, 401);
          }
          return makeJsonResponse({
            ok: true,
            deviceId: "direct-relay-dev-1",
            label: "AGY iPhone (直连)",
            pairedAt: 1,
            allowRemoteFullAccess: false,
            directUrls: ["http://192.168.124.26:39393"],
            capabilities: {
              projects: false,
              models: false,
              createSession: true,
              updateSession: true,
              diff: false,
              plans: false,
              approvals: false,
              directBootstrap: true,
            },
          });
        }

        if (req.method === "POST" && req.url.endsWith("/api/rpc")) {
          const rpc = JSON.parse(req.body ?? "{}") as { method?: string };
          if (rpc.method === "sessions:list") {
            return makeJsonResponse({ ok: true, result: [] });
          }
          return makeJsonResponse(
            { ok: false, error: { code: "NOT_FOUND", message: "Not found" } },
            404,
          );
        }
        if (req.url.endsWith("/api/sessions")) {
          return makeJsonResponse([]);
        }
        if (req.url.endsWith("/api/events/ticket")) {
          return makeJsonResponse({ ticket: "tk-1", expiresInMs: 60_000 });
        }

        return makeJsonResponse({ ok: true });
      },
      async openSse(options) {
        sseUrls.push(options.url);
        queueMicrotask(() => options.onOpen());
        return { close: async () => {} };
      },
      async notifyApproval() {},
      async haptic() {},
      async scanQrCode() {
        return { cancelled: true };
      },
      onAppResume() {
        return () => {};
      },
    };

    setMobileBridgeForTest(bridge);
    const store = useMobileStore.getState();
    const host = store.addOrUpdateHost({
      name: "renwanga",
      baseUrl: "https://agy.topren.top/t/host-1",
      connectionKind: "tunnel",
      token: "relay-jwt-token",
      relayHostId: "host-1",
    });
    useMobileStore.setState({ activeHostId: host.id });

    const ok = await useMobileStore.getState().connectActiveHost();
    expect(ok).toBe(true);

    // Allow background opportunistic upgrade to finish
    await new Promise((r) => setTimeout(r, 40));

    const updatedState = useMobileStore.getState();
    expect(updatedState.activeRouteUpgraded).toBe(true);
    expect(updatedState.activeRouteKind).toBe("lan");
    expect(updatedState.activeRouteUrl).toBe("http://192.168.124.26:39393");

    const updatedHost = updatedState.hosts.find((h) => h.id === host.id);
    expect(updatedHost?.directToken).toBe("lan-secret-token-xyz");
    expect(updatedHost?.directUrls).toContain("http://192.168.124.26:39393");
    expect(sseUrls.some((u) => u.startsWith("http://192.168.124.26:39393/api/events"))).toBe(true);
    expect(requestedUrls).toContain("POST https://agy.topren.top/t/host-1/api/direct-bootstrap");

    // Subsequent API calls via ensureClientForActiveHost must stay on the upgraded LAN route
    requestedUrls.length = 0;
    await useMobileStore.getState().syncAll();
    expect(
      requestedUrls.some(
        (u) =>
          u.includes("http://192.168.124.26:39393/api/rpc") ||
          u.includes("http://192.168.124.26:39393/api/sessions"),
      ),
    ).toBe(true);
    expect(
      requestedUrls.some(
        (u) =>
          u.includes("https://agy.topren.top/t/host-1/api/rpc") ||
          u.includes("https://agy.topren.top/t/host-1/api/sessions"),
      ),
    ).toBe(false);
  });

  it("never blocks connectActiveHost or probeHostLatency when LAN direct route hangs (away from home / no Local Network permission)", async () => {
    expect(DEFAULT_DIRECT_PROBE_TIMEOUT_MS).toBe(600);
    const seenDirectTimeouts: number[] = [];

    const bridge: MobileBridge = {
      mode: "native",
      platform: "ios",
      async fetch(req: NativeFetchRequest) {
        if (req.url.startsWith("http://192.168.124.26:39393")) {
          if (typeof req.timeoutMs === "number") {
            seenDirectTimeouts.push(req.timeoutMs);
          }
          // Simulate an unreachable / iOS Local-Network-blocked LAN endpoint that hangs until timeout
          await new Promise((r) => setTimeout(r, req.timeoutMs ?? 600));
          throw new Error("LAN timeout");
        }
        if (req.url === "https://agy.topren.top/t/host-away/api/status") {
          await new Promise((r) => setTimeout(r, 15));
          return makeJsonResponse({
            ok: true,
            deviceId: "relay-dev-away",
            label: "AGY iPhone",
            pairedAt: 1,
            allowRemoteFullAccess: false,
            directUrls: ["http://192.168.124.26:39393"],
            capabilities: {
              projects: false,
              models: false,
              createSession: true,
              updateSession: true,
              diff: false,
              plans: false,
              approvals: false,
              directBootstrap: true,
            },
          });
        }
        if (req.method === "POST" && req.url.endsWith("/api/rpc")) {
          const rpc = JSON.parse(req.body ?? "{}") as { method?: string };
          if (rpc.method === "sessions:list") {
            return makeJsonResponse({ ok: true, result: [] });
          }
          return makeJsonResponse(
            { ok: false, error: { code: "NOT_FOUND", message: "Not found" } },
            404,
          );
        }
        if (req.url.endsWith("/api/sessions")) {
          return makeJsonResponse([]);
        }
        if (req.url.endsWith("/api/events/ticket")) {
          return makeJsonResponse({ ticket: "tk-away", expiresInMs: 60_000 });
        }
        return makeJsonResponse({ ok: true });
      },
      async openSse(options) {
        queueMicrotask(() => options.onOpen());
        return { close: async () => {} };
      },
      async notifyApproval() {},
      async haptic() {},
      async scanQrCode() {
        return { cancelled: true };
      },
      onAppResume() {
        return () => {};
      },
    };

    setMobileBridgeForTest(bridge);
    const store = useMobileStore.getState();
    const host = store.addOrUpdateHost({
      name: "renwanga",
      baseUrl: "https://agy.topren.top/t/host-away",
      connectionKind: "tunnel",
      token: "relay-jwt-token",
      relayHostId: "host-away",
    });
    useMobileStore.setState((state) => ({
      activeHostId: host.id,
      hosts: state.hosts.map((h) =>
        h.id === host.id
          ? {
              ...h,
              directUrls: ["http://192.168.124.26:39393"],
              directToken: "cached-lan-token",
              directDeviceId: "direct-dev-away",
            }
          : h,
      ),
    }));

    const connectStart = Date.now();
    const ok = await useMobileStore.getState().connectActiveHost();
    const connectElapsed = Date.now() - connectStart;
    expect(ok).toBe(true);
    expect(connectElapsed).toBeLessThan(350);
    expect(useMobileStore.getState().activeRouteUpgraded).toBe(false);

    const probeStart = Date.now();
    const latencyMs = await useMobileStore.getState().probeHostLatency(host.id);
    const probeElapsed = Date.now() - probeStart;
    expect(latencyMs).not.toBeNull();
    expect(probeElapsed).toBeLessThan(350);
    expect(seenDirectTimeouts.length).toBeGreaterThanOrEqual(1);
    expect(seenDirectTimeouts.every((t) => t === 600)).toBe(true);
  });

  it("verifies iOS AgyNativePlugin reuses a shared URLSession for HTTP/2 + TLS keep-alive", () => {
    const swiftPath = resolve(process.cwd(), "ios/App/App/AgyNativePlugin.swift");
    const source = readFileSync(swiftPath, "utf8");

    expect(source).toContain("private lazy var httpSession: URLSession");
    expect(source).toContain("httpSession.dataTask(with: request)");
    expect(source).toContain("httpSession.invalidateAndCancel()");
    expect(source).not.toContain("defer { session.finishTasksAndInvalidate() }");
  });
});
