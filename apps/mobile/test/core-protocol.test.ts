import type { AcpNormalizedEvent, PlanApproval, Project, Session } from "@agy-desktop/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApiClient, MobileApiError } from "../src/services/apiClient.ts";
import {
  type HapticOptions,
  type MobileBridge,
  type NativeFetchRequest,
  type NativeFetchResponse,
  type NotifyApprovalOptions,
  type OpenSseOptions,
  setMobileBridgeForTest,
} from "../src/services/nativeBridge.ts";
import {
  inferConnectionKind,
  normalizeBaseUrl,
  parsePairInput,
} from "../src/services/pairLinkParser.ts";
import { computeReconnectDelayMs, SseManager } from "../src/services/sseManager.ts";
import {
  MOBILE_HOSTS_STORAGE_KEY,
  resetMobileStoreForTest,
  useMobileStore,
} from "../src/stores/mobileStore.ts";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

interface MockSseConnection {
  options: OpenSseOptions;
  closed: boolean;
  emitOpen: () => void;
  emitEvent: (event: string, data: string) => void;
  emitError: (message: string, status?: number) => void;
}

function createMockBridge(
  fetchHandler: (req: NativeFetchRequest) => Promise<NativeFetchResponse> | NativeFetchResponse,
) {
  const fetchCalls: NativeFetchRequest[] = [];
  const sseConnections: MockSseConnection[] = [];
  const notifications: NotifyApprovalOptions[] = [];
  const haptics: HapticOptions[] = [];
  const resumeListeners = new Set<() => void>();

  const bridge: MobileBridge = {
    mode: "native",
    async fetch(req: NativeFetchRequest): Promise<NativeFetchResponse> {
      fetchCalls.push(req);
      return await fetchHandler(req);
    },
    async openSse(options: OpenSseOptions) {
      const conn: MockSseConnection = {
        options,
        closed: false,
        emitOpen: () => {
          if (!conn.closed) options.onOpen();
        },
        emitEvent: (event, data) => {
          if (!conn.closed) options.onEvent(event, data);
        },
        emitError: (message, status) => {
          if (!conn.closed) options.onError(message, status);
        },
      };
      sseConnections.push(conn);
      return {
        close: async () => {
          conn.closed = true;
        },
      };
    },
    async notifyApproval(options: NotifyApprovalOptions) {
      notifications.push(options);
    },
    async haptic(options: HapticOptions) {
      haptics.push(options);
    },
    async scanQrCode() {
      return { content: "http://192.168.1.20:39393/#code=123456" };
    },
    onAppResume(listener: () => void) {
      resumeListeners.add(listener);
      return () => {
        resumeListeners.delete(listener);
      };
    },
  };

  return {
    bridge,
    fetchCalls,
    sseConnections,
    notifications,
    haptics,
    triggerResume: () => {
      for (const listener of resumeListeners) listener();
    },
  };
}

function jsonRes(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): NativeFetchResponse {
  return {
    status,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  };
}

function makeSession(id: string, title = `Session ${id}`): Session {
  const now = 1_700_000_000_000;
  return {
    id,
    projectId: "proj-1",
    title,
    acpSessionId: null,
    mode: "agent",
    permissionMode: "ask",
    modelId: "gemini-2.5-pro",
    thoughtLevel: "high",
    pinned: false,
    archived: false,
    isScheduled: false,
    scheduledTaskId: null,
    worktreePath: null,
    worktreeBranch: null,
    worktreeBaseBranch: null,
    worktreeStatus: null,
    parentSessionId: null,
    workerRole: null,
    workerStatus: null,
    workerTask: null,
    workerSummary: null,
    importSource: null,
    importExternalId: null,
    fastMode: false,
    titleSource: "auto",
    customModeId: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeProject(id: string, name: string): Project {
  const now = 1_700_000_000_000;
  return {
    id,
    name,
    rootPath: `/workspace/${name}`,
    pinned: false,
    archived: false,
    sortOrder: 0,
    instructionsEnabled: true,
    remoteHostId: null,
    remotePath: null,
    roots: [],
    createdAt: now,
    updatedAt: now,
  };
}

describe("pairLinkParser", () => {
  it("parses #code, ?code, agy://pair deep links, and pure 6-digit codes", () => {
    const hashParsed = parsePairInput("http://192.168.1.88:39393/#code=482910");
    expect(hashParsed.baseUrl).toBe("http://192.168.1.88:39393");
    expect(hashParsed.code).toBe("482910");
    expect(hashParsed.connectionKind).toBe("lan");

    const queryParsed = parsePairInput("https://bright-fox.trycloudflare.com/?code=009988");
    expect(queryParsed.baseUrl).toBe("https://bright-fox.trycloudflare.com");
    expect(queryParsed.code).toBe("009988");
    expect(queryParsed.connectionKind).toBe("tunnel");

    const deepLink = parsePairInput("agy://pair?url=http%3A%2F%2F100.101.20.5%3A39393&code=777123");
    expect(deepLink.baseUrl).toBe("http://100.101.20.5:39393");
    expect(deepLink.code).toBe("777123");
    expect(deepLink.connectionKind).toBe("tailscale");

    const codeOnly = parsePairInput("123-456");
    expect(codeOnly.baseUrl).toBeNull();
    expect(codeOnly.code).toBe("123456");
    expect(codeOnly.connectionKind).toBeNull();

    const localHost = parsePairInput("http://127.0.0.1:39393/#code=654321");
    expect(localHost.baseUrl).toBe("http://127.0.0.1:39393");
    expect(localHost.connectionKind).toBe("local");
    expect(localHost.code).toBe("654321");
  });

  it("normalizes base URLs and classifies network kinds accurately", () => {
    expect(normalizeBaseUrl("192.168.31.7:39393/")).toBe("http://192.168.31.7:39393");
    expect(normalizeBaseUrl("demo-app.trycloudflare.com/")).toBe(
      "https://demo-app.trycloudflare.com",
    );
    expect(inferConnectionKind("http://workstation.tail9a21.ts.net:39393")).toBe("tailscale");
    expect(inferConnectionKind("http://win-pc.ts.topren.top:39393")).toBe("tailscale");
    expect(inferConnectionKind("https://agy.example.com")).toBe("tunnel");
    expect(inferConnectionKind("http://agy.example.com:39393")).toBe("tunnel");
    expect(inferConnectionKind("http://203.0.113.10:39393")).toBe("tunnel");
    expect(inferConnectionKind("http://mac-studio.local:39393")).toBe("lan");
    expect(inferConnectionKind("http://localhost:39393")).toBe("local");
    expect(() => normalizeBaseUrl("ftp://192.168.1.1")).toThrow(/不支持的协议/);
  });
});

describe("MobileApiClient", () => {
  it("covers all remote REST endpoints with Bearer & X-AGY-Remote headers", async () => {
    const plan: PlanApproval = {
      id: "plan-1",
      sessionId: "sess-1",
      turnId: "turn-1",
      kind: "plan",
      version: 1,
      title: "Refactor auth",
      planMarkdown: "## Steps",
      status: "approved",
      approvedPermissionMode: "accept-edits",
      artifactRelPath: null,
      artifactSha256: null,
      executionState: "queued",
      createdAt: 100,
      resolvedAt: 200,
    };

    const mock = createMockBridge((req) => {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/api/pair") {
        return jsonRes({
          token: "tok-secret-1",
          device: {
            id: "dev-1",
            label: "MuMu Pixel",
            userAgent: "AGY",
            pairedAt: 1000,
            lastSeenAt: 1000,
          },
        });
      }
      if (req.method === "GET" && url.pathname === "/api/status") {
        return jsonRes({
          ok: true,
          deviceId: "dev-1",
          label: "MuMu Pixel",
          pairedAt: 1000,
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
      if (req.method === "POST" && url.pathname === "/api/events/ticket") {
        return jsonRes({ ticket: "sse-tkt-1", expiresInMs: 30_000 });
      }
      if (req.method === "GET" && url.pathname === "/api/projects") {
        return jsonRes([makeProject("proj-1", "agy-desktop")]);
      }
      if (req.method === "GET" && url.pathname === "/api/models") {
        return jsonRes({
          models: [{ id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", thoughtLevels: [] }],
          defaultModelId: "gemini-2.5-pro",
          defaultThoughtLevel: "high",
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions") {
        return jsonRes([makeSession("sess-1")]);
      }
      if (req.method === "POST" && url.pathname === "/api/sessions") {
        return jsonRes(makeSession("sess-2", "New Task"), 201);
      }
      if (req.method === "PATCH" && url.pathname === "/api/sessions/sess-2") {
        return jsonRes({ ...makeSession("sess-2", "Renamed"), mode: "plan" });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-1/transcript") {
        return jsonRes({
          session: makeSession("sess-1"),
          blocks: [],
          pendingPermissions: [],
          pendingAsks: [],
          pendingPlans: [],
          isRunning: false,
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-1/diff") {
        return jsonRes({
          status: { isGitRepo: true, branch: "main", dirtyCount: 1 },
          entries: [{ relPath: "src/app.ts", status: "modified", diff: "+const a = 1;" }],
          projectPath: "/workspace/agy-desktop",
        });
      }
      if (req.method === "POST" && url.pathname === "/api/sessions/sess-1/prompt") {
        return jsonRes({ ok: true, turnId: "turn-99" });
      }
      if (req.method === "POST" && url.pathname === "/api/sessions/sess-1/cancel") {
        return jsonRes({ ok: true });
      }
      if (req.method === "GET" && url.pathname === "/api/approvals") {
        return jsonRes({ permissions: [], asks: [], plans: [] });
      }
      if (req.method === "POST" && url.pathname === "/api/permissions/perm-1") {
        return jsonRes({ ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/asks/ask-1") {
        return jsonRes({ ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/plans/plan-1/resolve") {
        return jsonRes({ ok: true, plan });
      }
      if (req.method === "POST" && url.pathname === "/api/logout") {
        return jsonRes({ ok: true });
      }
      return jsonRes({ error: "Not found" }, 404);
    });

    const client = createApiClient({
      baseUrl: "http://192.168.1.50:39393/",
      bridge: mock.bridge,
    });

    const paired = await client.pair("123456", "MuMu Pixel");
    expect(paired.token).toBe("tok-secret-1");
    expect(mock.fetchCalls[0]?.headers?.Authorization).toBeUndefined();
    expect(mock.fetchCalls[0]?.headers?.["X-AGY-Remote"]).toBe("1");

    const status = await client.getStatus();
    expect(status.deviceId).toBe("dev-1");
    expect(mock.fetchCalls[1]?.headers?.Authorization).toBe("Bearer tok-secret-1");

    expect((await client.issueSseTicket()).ticket).toBe("sse-tkt-1");
    expect((await client.listProjects()).length).toBe(1);
    expect((await client.listModels()).defaultModelId).toBe("gemini-2.5-pro");
    expect((await client.listSessions()).length).toBe(1);
    expect((await client.createSession({ projectId: "proj-1", title: "New Task" })).id).toBe(
      "sess-2",
    );
    expect((await client.updateSession("sess-2", { mode: "plan" })).mode).toBe("plan");
    expect((await client.getTranscript("sess-1")).isRunning).toBe(false);
    expect((await client.getDiff("sess-1")).entries[0]?.relPath).toBe("src/app.ts");
    expect((await client.sendPrompt("sess-1", "hello")).turnId).toBe("turn-99");
    expect((await client.cancelTurn("sess-1")).ok).toBe(true);
    expect((await client.listApprovals()).permissions).toEqual([]);
    expect((await client.respondPermission("perm-1", { decision: "allow_once" })).ok).toBe(true);
    expect((await client.respondAsk("ask-1", { optionIds: ["opt-a"] })).ok).toBe(true);
    expect((await client.resolvePlan("plan-1", { decision: "approved" })).plan.status).toBe(
      "approved",
    );
    expect(await client.pingLatency()).toBeGreaterThanOrEqual(1);
    expect((await client.logout(true)).ok).toBe(true);
  });

  it("classifies 401, 403, 409, 429, and timeout errors accurately", async () => {
    let mode: "401" | "403" | "409" | "429" | "timeout" = "401";
    const mock = createMockBridge(() => {
      if (mode === "401") return jsonRes({ error: "Unauthorized" }, 401);
      if (mode === "403") {
        return jsonRes({ error: "Remote escalation to full-access is disabled" }, 403);
      }
      if (mode === "409")
        return jsonRes({ error: "Permission request is already being processed" }, 409);
      if (mode === "429") {
        return jsonRes({ error: "Too many write requests" }, 429, { "retry-after": "12" });
      }
      throw new Error("Request timed out after 15000ms");
    });

    const client = createApiClient({
      baseUrl: "http://127.0.0.1:39393",
      token: "t1",
      bridge: mock.bridge,
    });

    await expect(client.getStatus()).rejects.toMatchObject({
      name: "MobileApiError",
      status: 401,
      code: "unauthorized",
    });

    mode = "403";
    await expect(
      client.updateSession("s1", { permissionMode: "full-access" }),
    ).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
    });

    mode = "409";
    await expect(client.respondPermission("p1", { decision: "allow_once" })).rejects.toMatchObject({
      status: 409,
      code: "conflict",
    });

    mode = "429";
    try {
      await client.sendPrompt("s1", "hi");
      expect.fail("expected 429 error");
    } catch (err) {
      expect(err).toBeInstanceOf(MobileApiError);
      const apiErr = err as MobileApiError;
      expect(apiErr.code).toBe("rate_limited");
      expect(apiErr.retryAfterSec).toBe(12);
    }

    mode = "timeout";
    await expect(client.listSessions()).rejects.toMatchObject({
      status: 0,
      code: "timeout",
    });
  });
});

describe("SseManager", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("calculates exponential backoff 1s -> 2s -> 4s -> 8s -> 15s with jitter", () => {
    expect(computeReconnectDelayMs(0, () => 0)).toBe(1000);
    expect(computeReconnectDelayMs(1, () => 0)).toBe(2000);
    expect(computeReconnectDelayMs(2, () => 0)).toBe(4000);
    expect(computeReconnectDelayMs(3, () => 0)).toBe(8000);
    expect(computeReconnectDelayMs(4, () => 0)).toBe(15000);
    expect(computeReconnectDelayMs(8, () => 0.5)).toBe(15200);
  });

  it("reconnects with backoff, triggers sync on reconnect, and ignores stale sockets", async () => {
    let ticketCounter = 0;
    const mock = createMockBridge((req) => {
      if (req.url.endsWith("/api/events/ticket")) {
        ticketCounter += 1;
        return jsonRes({ ticket: `tkt-${ticketCounter}`, expiresInMs: 30_000 });
      }
      return jsonRes({ ok: true });
    });

    const statuses: string[] = [];
    const receivedEvents: AcpNormalizedEvent[] = [];
    let reconnectSyncCount = 0;
    let unauthorizedCount = 0;

    const apiClient = createApiClient({
      baseUrl: "http://127.0.0.1:39393",
      token: "tok-1",
      bridge: mock.bridge,
    });

    const manager = new SseManager({
      apiClient,
      bridge: mock.bridge,
      randomFn: () => 0,
      isOnlineFn: () => true,
      callbacks: {
        onStatusChange: (status) => statuses.push(status),
        onEvent: (ev) => receivedEvents.push(ev),
        onReconnectSync: () => {
          reconnectSyncCount += 1;
        },
        onUnauthorized: () => {
          unauthorizedCount += 1;
        },
      },
    });

    manager.start();
    await vi.runOnlyPendingTimersAsync();
    expect(mock.sseConnections.length).toBe(1);
    const firstConn = mock.sseConnections[0];
    expect(firstConn?.options.url).toBe("http://127.0.0.1:39393/api/events?ticket=tkt-1");

    firstConn?.emitOpen();
    expect(manager.getStatus()).toBe("live");
    expect(reconnectSyncCount).toBe(0);

    firstConn?.emitEvent(
      "agy",
      JSON.stringify({ type: "text_delta", sessionId: "s1", turnId: "t1", delta: "hello" }),
    );
    expect(receivedEvents).toHaveLength(1);

    // Drop stream -> schedules reconnect after 1000ms
    firstConn?.emitError("socket reset");
    expect(manager.getStatus()).toBe("reconnecting");
    expect(firstConn?.closed).toBe(true);

    await vi.advanceTimersByTimeAsync(1000);
    expect(mock.sseConnections.length).toBe(2);
    const secondConn = mock.sseConnections[1];
    expect(secondConn?.options.url).toBe("http://127.0.0.1:39393/api/events?ticket=tkt-2");

    // Stale event from firstConn must be ignored
    firstConn?.options.onEvent(
      "agy",
      JSON.stringify({ type: "text_delta", sessionId: "s1", turnId: "t1", delta: "stale" }),
    );
    expect(receivedEvents).toHaveLength(1);

    // Second connection opens -> triggers reconnect sync
    secondConn?.emitOpen();
    expect(manager.getStatus()).toBe("live");
    expect(reconnectSyncCount).toBe(1);

    // App resumes while live -> triggers sync
    mock.triggerResume();
    expect(reconnectSyncCount).toBe(2);

    // 401 stops reconnection immediately
    secondConn?.emitError("revoked", 401);
    expect(manager.getStatus()).toBe("unauthorized");
    expect(unauthorizedCount).toBe(1);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(mock.sseConnections.length).toBe(2);

    manager.stop();
    expect(statuses).toContain("live");
  });
});

describe("mobileStore", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    resetMobileStoreForTest();
  });

  afterEach(() => {
    resetMobileStoreForTest();
    setMobileBridgeForTest(null);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("manages multi-host profiles, persists to localStorage, and switches cleanly", async () => {
    const store = useMobileStore.getState();
    const h1 = store.addOrUpdateHost({
      name: "Office PC",
      baseUrl: "http://192.168.1.10:39393/",
      token: "tok-a",
    });
    const h2 = store.addOrUpdateHost({
      name: "Home Tailscale",
      baseUrl: "http://100.88.1.9:39393",
      token: "tok-b",
    });

    expect(useMobileStore.getState().hosts).toHaveLength(2);
    expect(h1.connectionKind).toBe("lan");
    expect(h2.connectionKind).toBe("tailscale");

    // Updating same URL merges instead of duplicating
    const updated = useMobileStore.getState().addOrUpdateHost({
      baseUrl: "192.168.1.10:39393",
      name: "Office Workstation",
    });
    expect(updated.id).toBe(h1.id);
    expect(updated.name).toBe("Office Workstation");
    expect(useMobileStore.getState().hosts).toHaveLength(2);

    // Verify localStorage persistence and re-hydration
    const rawSaved = localStorage.getItem(MOBILE_HOSTS_STORAGE_KEY);
    expect(rawSaved).toBeTruthy();

    await useMobileStore.getState().selectHost(h2.id, { autoConnect: false });
    expect(useMobileStore.getState().activeHostId).toBe(h2.id);

    resetMobileStoreForTest();
    expect(useMobileStore.getState().hosts).toHaveLength(0);

    useMobileStore.getState().hydrateFromStorage();
    expect(useMobileStore.getState().hosts).toHaveLength(2);
    expect(useMobileStore.getState().activeHostId).toBe(h2.id);

    useMobileStore.getState().removeHost(h2.id);
    expect(useMobileStore.getState().hosts).toHaveLength(1);
    expect(useMobileStore.getState().activeHostId).toBe(h1.id);
  });

  it("pairs host, streams deltas without flicker, guards session switch race, and notifies approvals", async () => {
    let resolveSlowTranscript: ((res: NativeFetchResponse) => void) | null = null;
    let transcriptBlocksForS1: Array<Record<string, unknown>> = [];

    const mock = createMockBridge(async (req) => {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/api/pair") {
        return jsonRes({
          token: "tok-live",
          device: {
            id: "dev-mumu",
            label: "AGY Android",
            userAgent: "AGY",
            pairedAt: 1000,
            lastSeenAt: 1000,
          },
        });
      }
      if (req.method === "GET" && url.pathname === "/api/status") {
        return jsonRes({
          ok: true,
          deviceId: "dev-mumu",
          label: "AGY Android",
          pairedAt: 1000,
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
      if (req.method === "GET" && url.pathname === "/api/projects") {
        return jsonRes([makeProject("proj-1", "agy-desktop")]);
      }
      if (req.method === "GET" && url.pathname === "/api/models") {
        return jsonRes({
          models: [{ id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", thoughtLevels: [] }],
          defaultModelId: "gemini-2.5-pro",
          defaultThoughtLevel: "high",
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions") {
        return jsonRes([makeSession("sess-1", "First"), makeSession("sess-2", "Second")]);
      }
      if (req.method === "GET" && url.pathname === "/api/approvals") {
        return jsonRes({ permissions: [], asks: [], plans: [] });
      }
      if (req.method === "POST" && url.pathname === "/api/events/ticket") {
        return jsonRes({ ticket: "tkt-store-1", expiresInMs: 30_000 });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-1/transcript") {
        return jsonRes({
          session: makeSession("sess-1", "First"),
          blocks: transcriptBlocksForS1,
          pendingPermissions: [],
          pendingAsks: [],
          pendingPlans: [],
          isRunning: false,
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-2/transcript") {
        if (resolveSlowTranscript === null) {
          return await new Promise<NativeFetchResponse>((resolve) => {
            resolveSlowTranscript = resolve;
          });
        }
        return jsonRes({
          session: makeSession("sess-2", "Second"),
          blocks: [],
          pendingPermissions: [],
          pendingAsks: [],
          pendingPlans: [],
          isRunning: false,
        });
      }
      if (req.method === "GET" && url.pathname.endsWith("/diff")) {
        return jsonRes({
          status: { isGitRepo: true, branch: "main", dirtyCount: 0 },
          entries: [],
          projectPath: "/workspace/agy-desktop",
        });
      }
      if (req.method === "POST" && url.pathname === "/api/permissions/perm-99") {
        return jsonRes({ error: "Permission request is already being processed" }, 409);
      }
      if (req.method === "POST" && url.pathname === "/api/logout") {
        return jsonRes({ ok: true });
      }
      return jsonRes({ ok: true });
    });

    setMobileBridgeForTest(mock.bridge);

    // 1. Pair & auto-connect
    const host = await useMobileStore.getState().pairHost({
      baseUrl: "http://192.168.1.99:39393",
      code: "123456",
      name: "Dev Host",
    });
    expect(host.token).toBe("tok-live");
    expect(useMobileStore.getState().projects).toHaveLength(1);
    expect(useMobileStore.getState().sessions).toHaveLength(2);
    expect(useMobileStore.getState().activeSessionId).toBe("sess-1");

    // Open SSE stream
    await Promise.resolve();
    mock.sseConnections[0]?.emitOpen();
    expect(useMobileStore.getState().connectionStatus).toBe("live");

    // 2. Stream deltas & tool call updates
    const store = useMobileStore.getState();
    store.handleAgyEvent({
      type: "turn_started",
      sessionId: "sess-1",
      turnId: "turn-1",
      startedAt: Date.now(),
    });
    store.handleAgyEvent({
      type: "thinking_delta",
      sessionId: "sess-1",
      turnId: "turn-1",
      delta: "分析问题...",
    });
    store.handleAgyEvent({
      type: "text_delta",
      sessionId: "sess-1",
      turnId: "turn-1",
      delta: "第一段",
    });
    store.handleAgyEvent({
      type: "text_delta",
      sessionId: "sess-1",
      turnId: "turn-1",
      delta: "第二段",
    });
    store.handleAgyEvent({
      type: "tool_call",
      sessionId: "sess-1",
      turnId: "turn-1",
      toolCallId: "tc-1",
      title: "read_file",
      kind: "read",
      status: "in_progress",
    });
    store.handleAgyEvent({
      type: "tool_call",
      sessionId: "sess-1",
      turnId: "turn-1",
      toolCallId: "tc-1",
      title: "read_file",
      kind: "read",
      status: "completed",
      output: "ok",
    });

    const liveAfterDelta = useMobileStore.getState().liveStream;
    expect(liveAfterDelta.active).toBe(true);
    expect(liveAfterDelta.thinking).toBe("分析问题...");
    expect(liveAfterDelta.text).toBe("第一段第二段");
    expect(liveAfterDelta.toolCalls).toHaveLength(1);
    expect(liveAfterDelta.toolCalls[0]?.status).toBe("completed");

    // 3. Turn completed keeps settling buffer until transcript reloads (no flicker)
    transcriptBlocksForS1 = [
      {
        id: "blk-1",
        sessionId: "sess-1",
        turnId: "turn-1",
        role: "assistant",
        kind: "text",
        payload: { text: "第一段第二段" },
        seq: 1,
        createdAt: 1000,
      },
    ];
    store.handleAgyEvent({
      type: "turn_completed",
      sessionId: "sess-1",
      turnId: "turn-1",
      stopReason: "end_turn",
      status: "completed",
    });
    expect(useMobileStore.getState().liveStream.active).toBe(false);
    expect(useMobileStore.getState().liveStream.settling).toBe(true);
    expect(useMobileStore.getState().liveStream.text).toBe("第一段第二段");

    await useMobileStore.getState().loadTranscript("sess-1");
    expect(useMobileStore.getState().liveStream.settling).toBe(false);
    expect(useMobileStore.getState().liveStream.text).toBe("");
    expect(useMobileStore.getState().transcript.blocks).toHaveLength(1);

    // 4. Approval notification & haptic feedback
    store.handleAgyEvent({
      type: "permission_request",
      request: {
        requestId: "perm-99",
        sessionId: "sess-1",
        toolCallId: "tc-2",
        toolKind: "exec",
        toolTitle: "pnpm test",
        toolKey: "exec:pnpm",
        reason: "Run unit tests",
        options: [],
        createdAt: Date.now(),
      },
    });
    expect(mock.notifications).toHaveLength(1);
    expect(mock.notifications[0]?.title).toContain("权限审批");
    expect(mock.haptics.some((h) => h.style === "warning")).toBe(true);

    // 409 conflict on respondPermission resolves cleanly via resync instead of throwing
    await expect(
      useMobileStore.getState().respondPermission("perm-99", { decision: "allow_once" }),
    ).resolves.toBeUndefined();

    // 5. Session switch race guard: slow sess-2 response must NOT overwrite sess-1 after switching back
    const selectS2Promise = useMobileStore.getState().selectSession("sess-2");
    await Promise.resolve();
    const selectS1Promise = useMobileStore.getState().selectSession("sess-1");
    await selectS1Promise;

    // Now resolve the stale sess-2 response
    const finishSlow = resolveSlowTranscript as ((res: NativeFetchResponse) => void) | null;
    finishSlow?.(
      jsonRes({
        session: makeSession("sess-2", "Second"),
        blocks: [
          {
            id: "stale-blk",
            sessionId: "sess-2",
            turnId: null,
            role: "assistant",
            kind: "text",
            payload: { text: "stale" },
            seq: 1,
            createdAt: 1000,
          },
        ],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
      }),
    );
    await selectS2Promise;

    expect(useMobileStore.getState().activeSessionId).toBe("sess-1");
    expect(useMobileStore.getState().transcript.session?.id).toBe("sess-1");
    expect(useMobileStore.getState().transcript.blocks[0]?.id).toBe("blk-1");

    // 6. Logout clears token and resets session state
    await useMobileStore.getState().logoutActiveHost(true);
    expect(useMobileStore.getState().connectionStatus).toBe("disconnected");
    expect(useMobileStore.getState().hosts[0]?.token).toBeNull();
    expect(useMobileStore.getState().sessions).toHaveLength(0);
  });

  it("caches and deduplicates thought translations via POST /api/thoughts/translate", async () => {
    let translateCalls = 0;
    const mock = createMockBridge(async (req) => {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/api/pair") {
        return jsonRes({
          token: "tok-tr",
          device: { id: "dev-tr", label: "Android", userAgent: "", pairedAt: 1, lastSeenAt: 1 },
        });
      }
      if (req.method === "GET" && url.pathname === "/api/status") {
        return jsonRes({
          ok: true,
          deviceId: "dev-tr",
          label: "Android",
          pairedAt: 1,
          allowRemoteFullAccess: false,
          capabilities: {
            projects: false,
            models: false,
            createSession: false,
            updateSession: false,
            diff: false,
            plans: false,
            approvals: false,
            translateThought: true,
          },
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions") {
        return jsonRes([]);
      }
      if (req.method === "POST" && url.pathname === "/api/events/ticket") {
        return jsonRes({ ticket: "tkt-tr", expiresInMs: 30_000 });
      }
      if (req.method === "POST" && url.pathname === "/api/thoughts/translate") {
        translateCalls += 1;
        return jsonRes({ text: "正在分析代码结构。", translated: true });
      }
      return jsonRes({ error: "Not found" }, 404);
    });
    setMobileBridgeForTest(mock.bridge);

    await useMobileStore.getState().pairHost({
      baseUrl: "http://127.0.0.1:39393",
      code: "123456",
    });
    expect(useMobileStore.getState().capabilities.translateThought).toBe(true);

    const sample = "Analyzing the codebase architecture carefully.";
    const [r1, r2] = await Promise.all([
      useMobileStore.getState().translateThought(sample, "zh-CN"),
      useMobileStore.getState().translateThought(sample, "zh-CN"),
    ]);
    expect(r1).toEqual({ text: "正在分析代码结构。", translated: true });
    expect(r2).toEqual({ text: "正在分析代码结构。", translated: true });
    expect(translateCalls).toBe(1);

    // Subsequent call hits LRU cache without hitting network
    const r3 = await useMobileStore.getState().translateThought(sample, "zh-CN");
    expect(r3.translated).toBe(true);
    expect(translateCalls).toBe(1);
  });
});
