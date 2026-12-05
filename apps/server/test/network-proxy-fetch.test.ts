import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getHostPlatformRuntime,
  type HostNet,
  registerHostPlatformRuntime,
  resetHostPlatformRuntime,
} from "../src/hostPlatform.ts";
import { proxyFetch, testProxyConnectivity } from "../src/networkProxy.ts";

const mockHostState = {
  ready: false,
  netFetch: vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(),
  hasNetFetch: true,
};

describe("networkProxy proxyFetch", () => {
  beforeEach(() => {
    const baseApp = getHostPlatformRuntime().app;
    registerHostPlatformRuntime({
      app: {
        ...baseApp,
        isReady: () => mockHostState.ready,
      },
      net: {
        get fetch() {
          return (mockHostState.hasNetFetch
            ? mockHostState.netFetch
            : undefined) as unknown as HostNet["fetch"];
        },
      },
      session: {
        defaultSession: { setProxy: vi.fn(async () => {}) },
        fromPartition: vi.fn(() => ({ setProxy: vi.fn(async () => {}) })),
      },
    });
  });

  afterEach(() => {
    resetHostPlatformRuntime();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mockHostState.ready = false;
    mockHostState.hasNetFetch = true;
    mockHostState.netFetch.mockReset();
  });

  it("uses electron net.fetch when app is ready and net.fetch is available", async () => {
    const expected = new Response("via-electron", { status: 200 });
    mockHostState.ready = true;
    mockHostState.hasNetFetch = true;
    mockHostState.netFetch.mockResolvedValue(expected);

    const globalFetchSpy = vi.fn(async () => new Response("via-global", { status: 200 }));
    vi.stubGlobal("fetch", globalFetchSpy);

    const res = await proxyFetch("https://example.com/api", { method: "POST", body: "{}" });
    expect(res).toBe(expected);
    expect(mockHostState.netFetch).toHaveBeenCalledTimes(1);
    expect(mockHostState.netFetch).toHaveBeenCalledWith("https://example.com/api", {
      method: "POST",
      body: "{}",
    });
    expect(globalFetchSpy).not.toHaveBeenCalled();
  });

  it("falls back to globalThis.fetch when electron app is not ready", async () => {
    const expected = new Response("via-global", { status: 200 });
    mockHostState.ready = false;
    mockHostState.hasNetFetch = true;

    const globalFetchSpy = vi.fn(async () => expected);
    vi.stubGlobal("fetch", globalFetchSpy);

    const res = await proxyFetch("https://example.com/fallback", { method: "GET" });
    expect(res).toBe(expected);
    expect(globalFetchSpy).toHaveBeenCalledTimes(1);
    expect(mockHostState.netFetch).not.toHaveBeenCalled();
  });

  it("falls back to globalThis.fetch when electron net.fetch is unavailable", async () => {
    const expected = new Response("via-global-no-net", { status: 200 });
    mockHostState.ready = true;
    mockHostState.hasNetFetch = false;

    const globalFetchSpy = vi.fn(async () => expected);
    vi.stubGlobal("fetch", globalFetchSpy);

    const res = await proxyFetch("https://example.com/no-net");
    expect(res).toBe(expected);
    expect(globalFetchSpy).toHaveBeenCalledTimes(1);
  });

  it("routes testProxyConnectivity system/direct probe through proxyFetch", async () => {
    mockHostState.ready = true;
    mockHostState.hasNetFetch = true;
    mockHostState.netFetch.mockResolvedValue(new Response(null, { status: 200 }));

    const globalFetchSpy = vi.fn();
    vi.stubGlobal("fetch", globalFetchSpy);

    const result = await testProxyConnectivity({ mode: "system", url: "", bypass: "" });
    expect(result.ok).toBe(true);
    expect(result.message).toContain("HTTP 200");
    expect(mockHostState.netFetch).toHaveBeenCalledTimes(1);
    expect(mockHostState.netFetch.mock.calls[0]?.[0]).toBe(
      "https://generativelanguage.googleapis.com/",
    );
    expect(globalFetchSpy).not.toHaveBeenCalled();
  });
});
