import { describe, expect, it, vi } from "vitest";
import {
  clearRemoteControlPlaneTarget,
  createControlPlaneSseClient,
  createHttpSseTransport,
  detectBrowserSameOriginUrl,
  type EventSourceLike,
  extractControlPlaneErrorMessage,
  isSameOriginUrl,
  loadControlPlaneTarget,
  normalizeServerBaseUrl,
  pairWithRemoteServer,
  parseControlPlaneRpcResponse,
  type StorageLike,
  saveControlPlaneTarget,
} from "../src/index.ts";

class MemoryStorage implements StorageLike {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

class MockEventSource implements EventSourceLike {
  onopen: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  closed = false;
  readonly url: string;
  readonly withCredentials: boolean;
  private readonly listeners = new Map<string, Array<(ev: Event) => void>>();

  constructor(url: string, init: { withCredentials: boolean }) {
    this.url = url;
    this.withCredentials = init.withCredentials;
  }

  addEventListener(type: string, listener: (ev: Event) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  emit(type: string, data: string): void {
    const list = this.listeners.get(type) ?? [];
    const ev = { data } as unknown as Event;
    for (const listener of list) {
      listener(ev);
    }
  }

  triggerOpen(): void {
    this.onopen?.({} as Event);
  }

  triggerError(): void {
    this.onerror?.({} as Event);
  }

  close(): void {
    this.closed = true;
  }
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("@agy-desktop/client-runtime", () => {
  describe("URL normalization & same-origin detection", () => {
    it("normalizes URLs, adds default scheme, strips trailing slashes, and rejects invalid protocols", () => {
      expect(normalizeServerBaseUrl("")).toBe("");
      expect(normalizeServerBaseUrl("   ")).toBe("");
      expect(() => normalizeServerBaseUrl("", { allowEmpty: false })).toThrow(/empty/i);
      expect(normalizeServerBaseUrl("192.168.1.20:39393/")).toBe("http://192.168.1.20:39393");
      expect(normalizeServerBaseUrl("https://host.example/app///")).toBe(
        "https://host.example/app",
      );
      expect(normalizeServerBaseUrl("bright-fox.trycloudflare.com/")).toBe(
        "https://bright-fox.trycloudflare.com",
      );
      expect(() => normalizeServerBaseUrl("ftp://example.com")).toThrow(/Unsupported/);
    });

    it("detects browser same-origin URL and compares origins safely", () => {
      expect(detectBrowserSameOriginUrl(null)).toBeNull();
      expect(detectBrowserSameOriginUrl({ protocol: "file:", origin: "null" })).toBeNull();
      expect(
        detectBrowserSameOriginUrl({ protocol: "https:", origin: "https://agy.local:8443/" }),
      ).toBe("https://agy.local:8443");

      expect(isSameOriginUrl("", "http://127.0.0.1:39393")).toBe(true);
      expect(isSameOriginUrl("http://127.0.0.1:39393/api", "http://127.0.0.1:39393")).toBe(true);
      expect(isSameOriginUrl("http://192.168.1.10:39393", "http://127.0.0.1:39393")).toBe(false);
      expect(isSameOriginUrl("http://192.168.1.10:39393", null)).toBe(false);
    });

    it("loads, saves, and clears control-plane target using custom StorageLike", () => {
      const storage = new MemoryStorage();
      expect(loadControlPlaneTarget({ storage })).toEqual({ mode: "local" });

      saveControlPlaneTarget(
        {
          mode: "remote",
          baseUrl: "192.168.1.5:39393/",
          token: "  tok-123  ",
          label: "  My Host  ",
        },
        { storage },
      );

      expect(loadControlPlaneTarget({ storage })).toEqual({
        mode: "remote",
        baseUrl: "http://192.168.1.5:39393",
        token: "tok-123",
        label: "My Host",
      });

      clearRemoteControlPlaneTarget({ storage });
      expect(loadControlPlaneTarget({ storage })).toEqual({ mode: "local" });
    });
  });

  describe("pairWithRemoteServer", () => {
    it("pairs with remote server, extracts token/label, and persists to storage", async () => {
      const storage = new MemoryStorage();
      const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toBe("http://192.168.1.10:39393/api/pair");
        expect(init?.method).toBe("POST");
        const body = JSON.parse(String(init?.body)) as { code: string; label: string };
        expect(body).toEqual({ code: "123456", label: "Work Laptop" });
        return makeJsonResponse({
          token: "paired-token-xyz",
          device: { label: "Server Label" },
        });
      }) as unknown as typeof fetch;

      const result = await pairWithRemoteServer("192.168.1.10:39393/", " 123456 ", "Work Laptop", {
        fetchImpl,
        storage,
        currentOrigin: "http://localhost:5173",
      });

      expect(result).toEqual({
        token: "paired-token-xyz",
        baseUrl: "http://192.168.1.10:39393",
        label: "Server Label",
      });
      expect(loadControlPlaneTarget({ storage })).toEqual({
        mode: "remote",
        baseUrl: "http://192.168.1.10:39393",
        token: "paired-token-xyz",
        label: "Server Label",
      });
    });

    it("rejects empty pairing codes and propagates server error messages", async () => {
      await expect(pairWithRemoteServer("http://127.0.0.1:39393", "   ")).rejects.toThrow(
        /Pairing code is required/,
      );

      const fetchImpl = vi.fn(async () =>
        makeJsonResponse({ error: "Invalid pairing code" }, 403),
      ) as unknown as typeof fetch;

      await expect(
        pairWithRemoteServer("http://127.0.0.1:39393", "000000", "Client", {
          fetchImpl,
          persist: false,
        }),
      ).rejects.toThrow("Invalid pairing code");
    });
  });

  describe("parseControlPlaneRpcResponse & extractControlPlaneErrorMessage", () => {
    it("extracts nested error messages and parses RPC envelopes accurately", () => {
      expect(extractControlPlaneErrorMessage({ error: "plain err" }, "fallback")).toBe("plain err");
      expect(
        extractControlPlaneErrorMessage({ error: { message: "nested err" } }, "fallback"),
      ).toBe("nested err");
      expect(extractControlPlaneErrorMessage({}, "fallback")).toBe("fallback");

      expect(
        parseControlPlaneRpcResponse<{ ping: boolean }>({
          status: 200,
          parsed: { ok: true, result: { ping: true } },
        }),
      ).toEqual({ ok: true, result: { ping: true } });

      expect(
        parseControlPlaneRpcResponse({
          status: 401,
          parsed: { ok: false, error: { code: "UNAUTHORIZED", message: "Token expired" } },
        }),
      ).toEqual({
        ok: false,
        status: 401,
        code: "UNAUTHORIZED",
        message: "Token expired",
        isAuthRequired: true,
      });

      expect(
        parseControlPlaneRpcResponse({
          status: 403,
          parsed: {
            ok: false,
            error: { code: "FORBIDDEN", message: "Write blocked", statusCode: 403 },
          },
        }),
      ).toEqual({
        ok: false,
        status: 403,
        code: "FORBIDDEN",
        message: "Write blocked",
        isAuthRequired: false,
      });

      expect(
        parseControlPlaneRpcResponse({
          status: 200,
          parsed: null,
          parsedOk: false,
        }),
      ).toMatchObject({
        ok: false,
        status: 200,
        isAuthRequired: false,
      });

      expect(
        parseControlPlaneRpcResponse({
          status: 200,
          parsed: { error: "missing ok flag" },
          requireEnvelope: true,
        }),
      ).toEqual({
        ok: false,
        status: 500,
        message: "missing ok flag",
        isAuthRequired: false,
      });
    });
  });

  describe("createHttpSseTransport", () => {
    it("invokes POST /api/rpc for success, 401 auth callback, 403 errors, and desktop-only fallback", async () => {
      const onAuthRequired = vi.fn();
      let nextResponse: Response = makeJsonResponse({ ok: true, result: { version: "1.0.0" } });

      const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toBe("http://127.0.0.1:39393/api/rpc");
        expect(init?.method).toBe("POST");
        const headers = init?.headers as Record<string, string>;
        expect(headers.Authorization).toBe("Bearer sec-tok");
        expect(headers["X-AGY-Requested-With"]).toBe("1");
        expect(headers["X-AGY-Remote"]).toBe("1");
        return nextResponse;
      });
      const fetchImpl = fetchSpy as unknown as typeof fetch;

      const transport = createHttpSseTransport({
        baseUrl: "http://127.0.0.1:39393/",
        token: "sec-tok",
        onAuthRequired,
        fetchImpl,
      });

      // Success 200
      const ping = await transport.invoke<{ version: string }>("host:ping", []);
      expect(ping).toEqual({ version: "1.0.0" });

      // 403 Forbidden
      nextResponse = makeJsonResponse(
        { ok: false, error: { code: "FORBIDDEN", message: "Read-only mode" } },
        403,
      );
      await expect(transport.invoke("config:update", [{}])).rejects.toThrow("Read-only mode");
      expect(onAuthRequired).not.toHaveBeenCalled();

      // 401 Unauthorized -> invokes onAuthRequired
      nextResponse = makeJsonResponse(
        { ok: false, error: { code: "UNAUTHORIZED", message: "Auth expired" } },
        401,
      );
      await expect(transport.invoke("host:ping", [])).rejects.toThrow("Auth expired");
      expect(onAuthRequired).toHaveBeenCalledTimes(1);

      // Desktop-only fallback does not hit network
      const callCountBefore = fetchSpy.mock.calls.length;
      const winState = await transport.invoke<{ isFocused: boolean }>("native:getWindowState", []);
      expect(winState).toEqual({ isMaximized: false, isFullScreen: false, isFocused: true });
      expect(fetchSpy.mock.calls.length).toBe(callCountBefore);
    });
  });

  describe("createControlPlaneSseClient", () => {
    it("acquires ticket, deduplicates agy & rpc_event agent:event frames, and cleans up on close()", async () => {
      const received: Array<{ channel: string; payload: unknown }> = [];
      let createdEs: MockEventSource | null = null;

      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        expect(String(input)).toBe("http://127.0.0.1:39393/api/events/ticket");
        return makeJsonResponse({ ticket: "ticket-abc" });
      }) as unknown as typeof fetch;

      const client = createControlPlaneSseClient({
        baseUrl: "http://127.0.0.1:39393",
        token: "tok-sse",
        onEvent: (channel, payload) => {
          received.push({ channel, payload });
        },
        fetchImpl,
        eventSourceFactory: (url, init) => {
          createdEs = new MockEventSource(url, init);
          return createdEs;
        },
        currentOrigin: "http://localhost:5173",
      });

      client.start();
      await vi.waitFor(() => {
        expect(createdEs).not.toBeNull();
      });

      const es = createdEs as unknown as MockEventSource;
      expect(es.url).toBe("http://127.0.0.1:39393/api/events?ticket=ticket-abc");
      expect(es.withCredentials).toBe(false);
      expect(client.isConnected()).toBe(true);

      // Same payload emitted on both `agy` and `rpc_event` (agent:event) -> dispatched once
      const agentPayload = { type: "delta", sessionId: "s1", text: "hello" };
      es.emit("agy", JSON.stringify(agentPayload));
      es.emit("rpc_event", JSON.stringify({ channel: "agent:event", payload: agentPayload }));

      // Non-agent rpc_event channel passes through normally
      es.emit("rpc_event", JSON.stringify({ channel: "sessions:updated", payload: { id: "s1" } }));

      expect(received).toEqual([
        { channel: "agent:event", payload: agentPayload },
        { channel: "sessions:updated", payload: { id: "s1" } },
      ]);

      client.close();
      expect(es.closed).toBe(true);
      expect(client.isConnected()).toBe(false);
    });

    it("triggers onAuthRequired on 401 ticket response without opening EventSource", async () => {
      const onAuthRequired = vi.fn();
      const eventSourceFactory = vi.fn();
      const fetchImpl = vi.fn(async () =>
        makeJsonResponse({ error: "Unauthorized" }, 401),
      ) as unknown as typeof fetch;

      const client = createControlPlaneSseClient({
        baseUrl: "http://127.0.0.1:39393",
        token: "bad-tok",
        onEvent: () => {},
        onAuthRequired,
        fetchImpl,
        eventSourceFactory,
      });

      client.start();
      await vi.waitFor(() => {
        expect(onAuthRequired).toHaveBeenCalledTimes(1);
      });
      expect(eventSourceFactory).not.toHaveBeenCalled();
      client.close();
    });
  });

  describe("handleDesktopOnlyFallback (P0 browser crash guards)", () => {
    it("returns safe PreviewTabsState for all preview state mutating methods and canceled flags for dialog exports", async () => {
      const fetchImpl = vi.fn();
      const transport = createHttpSseTransport({
        baseUrl: "http://127.0.0.1:39393",
        token: "tok",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });

      for (const method of [
        "preview:getState",
        "preview:mount",
        "preview:navigate",
        "preview:createTab",
        "preview:activateTab",
        "preview:closeTab",
        "preview:setViewportPreset",
      ]) {
        const res = (await transport.invoke(method, [])) as {
          mounted: boolean;
          activeTabId: string | null;
          tabs: unknown[];
        };
        expect(res).toEqual({ mounted: false, activeTabId: null, tabs: [] });
      }

      expect(await transport.invoke("preview:setElementPicker", [true])).toEqual({ active: false });

      for (const method of [
        "diagnostics:exportBundle",
        "vaultSync:exportLocal",
        "vaultSync:inspectLocal",
        "audit:exportJson",
      ]) {
        const res = (await transport.invoke(method, [])) as { ok: boolean; canceled?: boolean };
        expect(res).toEqual({ ok: false, canceled: true });
      }

      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });
});
