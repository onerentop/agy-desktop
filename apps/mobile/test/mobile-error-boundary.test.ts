import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileErrorBoundary } from "../src/components/MobileErrorBoundary.tsx";
import { resetMobileStoreForTest, useMobileStore } from "../src/stores/mobileStore.ts";
import {
  bootstrapSameOriginWebHost,
  detectWebSameOriginUrl,
} from "../src/stores/slices/connectionSlice.ts";

describe("MobileErrorBoundary", () => {
  it("renders children normally when no error occurs (SSR safe)", () => {
    const html = renderToStaticMarkup(
      createElement(
        MobileErrorBoundary,
        null,
        createElement("div", { "data-testid": "ok-child" }, "MOBILE_CHILD_OK"),
      ),
    );
    expect(html).toContain("MOBILE_CHILD_OK");
    expect(html).not.toContain("页面遇到渲染异常");
  });

  it("derives error state and renders accessible fallback UI with retry & reload actions", () => {
    const boom = new Error("Render crash: unexpected undefined session");
    const derived = MobileErrorBoundary.getDerivedStateFromError(boom);
    expect(derived).toEqual({
      hasError: true,
      error: boom,
    });

    const onError = vi.fn();
    const instance = new MobileErrorBoundary({
      children: createElement("div", null, "NORMAL_CONTENT"),
      onError,
    });
    instance.state = derived;

    const fallbackHtml = renderToStaticMarkup(
      instance.render() as ReturnType<typeof createElement>,
    );
    expect(fallbackHtml).toContain("页面遇到渲染异常");
    expect(fallbackHtml).toContain("Render crash: unexpected undefined session");
    expect(fallbackHtml).toContain('role="alert"');
    expect(fallbackHtml).toContain("重试渲染");
    expect(fallbackHtml).toContain("刷新页面");

    instance.componentDidCatch(boom, { componentStack: "\n    in BrokenScreen" });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(boom, { componentStack: "\n    in BrokenScreen" });

    // Verify retry handler resets boundary state back to normal children
    const setStateSpy = vi.fn((next: { hasError: boolean; error: Error | null }) => {
      instance.state = next;
    });
    instance.setState = setStateSpy as unknown as typeof instance.setState;
    (instance as unknown as { handleRetry: () => void }).handleRetry();
    expect(setStateSpy).toHaveBeenCalledWith({ hasError: false, error: null });

    const recoveredHtml = renderToStaticMarkup(
      instance.render() as ReturnType<typeof createElement>,
    );
    expect(recoveredHtml).toContain("NORMAL_CONTENT");
  });
});

describe("Web Thin Client same-origin auto-bootstrap", () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    resetMobileStoreForTest();
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, "window");
    } else {
      Object.defineProperty(globalThis, "window", {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
    globalThis.fetch = originalFetch;
  });

  it("returns null in SSR/Node when window is unavailable", () => {
    Reflect.deleteProperty(globalThis, "window");
    expect(detectWebSameOriginUrl()).toBeNull();
  });

  it("registers window.location.origin as default host and silently probes same-origin cookie", async () => {
    resetMobileStoreForTest();
    Object.defineProperty(globalThis, "window", {
      value: {
        location: {
          protocol: "http:",
          origin: "http://192.168.1.42:39200",
          href: "http://192.168.1.42:39200/app/",
        },
      },
      configurable: true,
      writable: true,
    });

    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 401,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => JSON.stringify({ error: "Unauthorized" }),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const connected = await bootstrapSameOriginWebHost(() => useMobileStore.getState());
    expect(connected).toBe(false);

    const state = useMobileStore.getState();
    expect(state.hosts).toHaveLength(1);
    expect(state.hosts[0]?.baseUrl).toBe("http://192.168.1.42:39200");
    expect(state.activeHostId).toBe(state.hosts[0]?.id);
    expect(state.connectionStatus).toBe("disconnected");
    expect(state.connectionError).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
