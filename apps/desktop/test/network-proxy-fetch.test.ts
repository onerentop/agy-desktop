import { afterEach, describe, expect, it, vi } from "vitest";

const mockElectronState = vi.hoisted(() => ({
  ready: false,
  netFetch: vi.fn<(input: unknown, init?: unknown) => Promise<Response>>(),
  hasNetFetch: true,
}));

vi.mock("electron", () => ({
  app: {
    isReady: () => mockElectronState.ready,
  },
  net: {
    get fetch() {
      return mockElectronState.hasNetFetch ? mockElectronState.netFetch : undefined;
    },
  },
  session: {
    defaultSession: { setProxy: vi.fn(async () => {}) },
    fromPartition: vi.fn(() => ({ setProxy: vi.fn(async () => {}) })),
  },
}));

import { proxyFetch, testProxyConnectivity } from "../electron/main/networkProxy.ts";

describe("networkProxy proxyFetch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mockElectronState.ready = false;
    mockElectronState.hasNetFetch = true;
    mockElectronState.netFetch.mockReset();
  });

  it("uses electron net.fetch when app is ready and net.fetch is available", async () => {
    const expected = new Response("via-electron", { status: 200 });
    mockElectronState.ready = true;
    mockElectronState.hasNetFetch = true;
    mockElectronState.netFetch.mockResolvedValue(expected);

    const globalFetchSpy = vi.fn(async () => new Response("via-global", { status: 200 }));
    vi.stubGlobal("fetch", globalFetchSpy);

    const res = await proxyFetch("https://example.com/api", { method: "POST", body: "{}" });
    expect(res).toBe(expected);
    expect(mockElectronState.netFetch).toHaveBeenCalledTimes(1);
    expect(mockElectronState.netFetch).toHaveBeenCalledWith("https://example.com/api", {
      method: "POST",
      body: "{}",
    });
    expect(globalFetchSpy).not.toHaveBeenCalled();
  });

  it("falls back to globalThis.fetch when electron app is not ready", async () => {
    const expected = new Response("via-global", { status: 200 });
    mockElectronState.ready = false;
    mockElectronState.hasNetFetch = true;

    const globalFetchSpy = vi.fn(async () => expected);
    vi.stubGlobal("fetch", globalFetchSpy);

    const res = await proxyFetch("https://example.com/fallback", { method: "GET" });
    expect(res).toBe(expected);
    expect(globalFetchSpy).toHaveBeenCalledTimes(1);
    expect(mockElectronState.netFetch).not.toHaveBeenCalled();
  });

  it("falls back to globalThis.fetch when electron net.fetch is unavailable", async () => {
    const expected = new Response("via-global-no-net", { status: 200 });
    mockElectronState.ready = true;
    mockElectronState.hasNetFetch = false;

    const globalFetchSpy = vi.fn(async () => expected);
    vi.stubGlobal("fetch", globalFetchSpy);

    const res = await proxyFetch("https://example.com/no-net");
    expect(res).toBe(expected);
    expect(globalFetchSpy).toHaveBeenCalledTimes(1);
  });

  it("routes testProxyConnectivity system/direct probe through proxyFetch", async () => {
    mockElectronState.ready = true;
    mockElectronState.hasNetFetch = true;
    mockElectronState.netFetch.mockResolvedValue(new Response(null, { status: 200 }));

    const globalFetchSpy = vi.fn();
    vi.stubGlobal("fetch", globalFetchSpy);

    const result = await testProxyConnectivity({ mode: "system", url: "", bypass: "" });
    expect(result.ok).toBe(true);
    expect(result.message).toContain("HTTP 200");
    expect(mockElectronState.netFetch).toHaveBeenCalledTimes(1);
    expect(mockElectronState.netFetch.mock.calls[0]?.[0]).toBe(
      "https://generativelanguage.googleapis.com/",
    );
    expect(globalFetchSpy).not.toHaveBeenCalled();
  });
});
