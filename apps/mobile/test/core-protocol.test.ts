import type { AcpNormalizedEvent, PlanApproval, Project, Session } from "@agy-desktop/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApiClient, MobileApiError } from "../src/services/apiClient.ts";
import { prepareFileForMobileUpload } from "../src/services/attachmentHelper.ts";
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
  parseAppOpenLink,
  parsePairInput,
} from "../src/services/pairLinkParser.ts";
import { computeReconnectDelayMs, SseManager } from "../src/services/sseManager.ts";
import {
  DEFAULT_BUILTIN_SNIPPETS,
  hasHostAuth,
  MOBILE_DRAFTS_STORAGE_KEY,
  MOBILE_HOSTS_STORAGE_KEY,
  MOBILE_SNIPPETS_STORAGE_KEY,
  resetMobileStoreForTest,
  useMobileStore,
} from "../src/stores/mobileStore.ts";
import type { MobileSseEvent } from "../src/types/mobile.ts";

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
    participantBotIds: [],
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
    const receivedEvents: MobileSseEvent[] = [];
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
      if (req.method === "POST" && url.pathname === "/api/rpc") {
        const rpc = JSON.parse(req.body ?? "{}") as { method?: string; args?: unknown[] };
        if (rpc.method === "projects:list") {
          return jsonRes({ ok: true, result: [makeProject("proj-1", "agy-desktop")] });
        }
        if (rpc.method === "sessions:list") {
          return jsonRes({
            ok: true,
            result: [makeSession("sess-1", "First"), makeSession("sess-2", "Second")],
          });
        }
        if (rpc.method === "agent:respondPermission") {
          return jsonRes({ error: "Permission request is already being processed" }, 409);
        }
        return jsonRes({ ok: false, error: { code: "NOT_FOUND", message: "Not found" } }, 404);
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

describe("attachmentHelper (prepareFileForMobileUpload)", () => {
  it("normalizes TypeScript files misclassified as video/mp2t to text/typescript while still rejecting real videos", async () => {
    const tsFile = new File(["export const x = 1;"], "app.ts", { type: "video/mp2t" });
    const preparedTs = await prepareFileForMobileUpload(tsFile);
    expect(preparedTs.type).toBe("file");
    expect(preparedTs.name).toBe("app.ts");
    expect(preparedTs.mimeType).toBe("text/typescript");
    expect(Buffer.from(preparedTs.dataBase64, "base64").toString("utf8")).toBe(
      "export const x = 1;",
    );

    const mtsFile = new File(["export default 42;"], "mod.mts", { type: "video/mp2ts" });
    const preparedMts = await prepareFileForMobileUpload(mtsFile);
    expect(preparedMts.type).toBe("file");
    expect(preparedMts.mimeType).toBe("text/typescript");

    const mp4File = new File(["fake-mp4-data"], "clip.mp4", { type: "video/mp4" });
    await expect(prepareFileForMobileUpload(mp4File)).rejects.toThrow(/暂不支持发送音视频/);
  });
});

describe("Stage 2 Mobile Data Layer (Persisted Drafts/Snippets, Lifecycle Notifications & Top 1-8 APIs)", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: new MemoryStorage(),
      configurable: true,
      writable: true,
    });
    resetMobileStoreForTest();
  });

  afterEach(() => {
    setMobileBridgeForTest(null);
    resetMobileStoreForTest();
  });

  it("persists drafts (max 8000 chars, max 40 sessions) and snippets CRUD to localStorage", () => {
    const store = useMobileStore.getState();

    // 1. Draft persistence, truncation & 40-session LRU cap
    for (let i = 1; i <= 42; i += 1) {
      store.setSessionDraft(`sess-${i}`, `draft-${i}`);
    }
    store.setSessionDraft("sess-long", "a".repeat(8500));

    const persistedRaw = globalThis.localStorage.getItem(MOBILE_DRAFTS_STORAGE_KEY);
    expect(persistedRaw).toBeTruthy();
    const persisted = JSON.parse(persistedRaw!) as Record<string, string>;
    expect(Object.keys(persisted)).toHaveLength(40);
    expect(persisted["__default__::sess-1"]).toBeUndefined();
    expect(persisted["__default__::sess-long"]?.length).toBe(8000);

    // Clear in-memory state and hydrate back from localStorage
    useMobileStore.setState({ draftsBySession: {} });
    useMobileStore.getState().hydrateFromStorage();
    expect(useMobileStore.getState().draftsBySession["sess-42"]).toBe("draft-42");
    expect(useMobileStore.getState().draftsBySession["sess-long"]?.length).toBe(8000);

    // 2. Snippets defaults & CRUD persistence
    expect(useMobileStore.getState().snippets).toHaveLength(DEFAULT_BUILTIN_SNIPPETS.length);
    const added = useMobileStore.getState().addSnippet({
      title: "检查构建产物",
      content: "检查 dist 目录体积与 sourcemap 配置",
    });
    useMobileStore.getState().updateSnippet(added.id, { title: "核查构建产物" });
    expect(globalThis.localStorage.getItem(MOBILE_SNIPPETS_STORAGE_KEY)).toContain("核查构建产物");

    useMobileStore.getState().removeSnippet(added.id);
    useMobileStore.setState({ snippets: [] });
    useMobileStore.getState().hydrateFromStorage();
    expect(useMobileStore.getState().snippets.some((s) => s.id === added.id)).toBe(false);
    expect(useMobileStore.getState().snippets).toHaveLength(DEFAULT_BUILTIN_SNIPPETS.length);
  });

  it("handles queue_updated, Top 1-8 API pass-through actions, and lifecycle notifications with prefs & dedup", async () => {
    const pendingPlan: PlanApproval = {
      id: "plan-stage2-1",
      sessionId: "sess-s2",
      turnId: "turn-s2",
      kind: "plan",
      version: 1,
      title: "上线前最终检查计划",
      planMarkdown: "## 检查项",
      status: "pending",
      approvedPermissionMode: null,
      artifactRelPath: null,
      artifactSha256: null,
      executionState: null,
      createdAt: Date.now(),
      resolvedAt: null,
    };

    const mock = createMockBridge((req) => {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/api/pair") {
        return jsonRes({
          token: "tok-stage2",
          device: {
            id: "dev-s2",
            label: "iPhone S2",
            userAgent: "AGY",
            pairedAt: 1,
            lastSeenAt: 1,
          },
        });
      }
      if (req.method === "GET" && url.pathname === "/api/status") {
        return jsonRes({
          ok: true,
          deviceId: "dev-s2",
          label: "iPhone S2",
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
            promptQueue: true,
            contextPicker: true,
            compact: true,
            snapshots: true,
            todos: true,
            files: true,
            bgProcesses: true,
            worktree: true,
            gitCommit: true,
            preview: true,
          },
        });
      }
      if (req.method === "GET" && url.pathname === "/api/projects") {
        return jsonRes([makeProject("proj-1", "agy-desktop")]);
      }
      if (req.method === "GET" && url.pathname === "/api/models") {
        return jsonRes({ models: [], defaultModelId: null, defaultThoughtLevel: null });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions") {
        return jsonRes([makeSession("sess-s2", "Stage2 会话")]);
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-s2/transcript") {
        return jsonRes({
          session: makeSession("sess-s2", "Stage2 会话"),
          blocks: [],
          pendingPermissions: [],
          pendingAsks: [],
          pendingPlans: [],
          queuedPrompts: [],
          todos: [],
          isRunning: false,
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-s2/diff") {
        return jsonRes({
          status: { isGitRepo: true, branch: "main", dirtyCount: 0 },
          entries: [],
          projectPath: "/workspace/agy-desktop",
        });
      }
      if (req.method === "GET" && url.pathname === "/api/approvals") {
        return jsonRes({ permissions: [], asks: [], plans: [pendingPlan] });
      }
      if (req.method === "POST" && url.pathname === "/api/events/ticket") {
        return jsonRes({ ticket: "tkt-preview-1", expiresInMs: 30_000 });
      }
      if (req.method === "DELETE" && url.pathname === "/api/sessions/sess-s2/queue/q1") {
        return jsonRes({ ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/sessions/sess-s2/queue/q2/steer") {
        return jsonRes({ ok: true, turnId: "turn-steered" });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-s2/files/search") {
        return jsonRes({ projectPath: "/workspace/agy-desktop", files: ["src/App.tsx"] });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-s2/skills") {
        return jsonRes({
          skills: [
            {
              id: "sk1",
              name: "Trellis Check",
              description: "校验",
              scope: "project",
              slug: "trellis-check",
            },
          ],
        });
      }
      if (req.method === "POST" && url.pathname === "/api/sessions/sess-s2/compact") {
        return jsonRes({ ok: true });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-s2/snapshots") {
        return jsonRes({ snapshots: [] });
      }
      if (
        req.method === "POST" &&
        url.pathname === "/api/sessions/sess-s2/snapshots/turn-1/rollback"
      ) {
        return jsonRes({ ok: true, rolledBackPaths: ["src/App.tsx"] });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-s2/todos") {
        return jsonRes({
          todos: [
            {
              id: "td-1",
              sessionId: "sess-s2",
              content: "验证 Stage 2",
              status: "completed",
              priority: "high",
              sortOrder: 0,
              updatedAt: 1,
            },
          ],
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-s2/files/tree") {
        return jsonRes({
          projectPath: "/workspace/agy-desktop",
          entries: [{ name: "src", relPath: "src", isDir: true }],
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-s2/files/read") {
        return jsonRes({
          path: "src/App.tsx",
          content: "export function App() {}",
          truncated: false,
          language: "typescript",
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-s2/bg") {
        return jsonRes({ processes: [] });
      }
      if (req.method === "GET" && url.pathname === "/api/bg/bg-1/output") {
        return jsonRes({ id: "bg-1", output: "ready on 5173", truncated: false });
      }
      if (req.method === "POST" && url.pathname === "/api/bg/bg-1/stop") {
        return jsonRes({ ok: true, id: "bg-1" });
      }
      if (req.method === "GET" && url.pathname === "/api/projects/proj-1/worktree/probe") {
        return jsonRes({
          isGitRepo: true,
          hasCommits: true,
          isDetachedHead: false,
          isDirty: false,
          currentBranch: "main",
          canCreate: true,
          reason: null,
        });
      }
      if (req.method === "POST" && url.pathname === "/api/sessions/sess-s2/git/commit") {
        return jsonRes({ ok: true, commitHash: "deadbeef" });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-s2/preview/targets") {
        return jsonRes({
          targets: [
            {
              id: "tab:1",
              title: "Vite",
              url: "http://127.0.0.1:5173/",
              port: 5173,
              path: "/",
              source: "preview_tab",
            },
          ],
        });
      }
      if (req.method === "GET" && url.pathname === "/api/preview/proxy/5173/") {
        return {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
          body: "<html><body>Hello Mobile Preview</body></html>",
        };
      }
      return jsonRes({ error: "Not found" }, 404);
    });
    setMobileBridgeForTest(mock.bridge);

    await useMobileStore.getState().pairHost({
      baseUrl: "http://127.0.0.1:39393",
      code: "123456",
    });

    // Live queue_updated event updates transcript.queuedPrompts immediately
    useMobileStore.getState().handleAgyEvent({
      type: "queue_updated",
      sessionId: "sess-s2",
      queue: [
        { id: "q1", text: "第一条", attachments: [], createdAt: 1 },
        { id: "q2", text: "第二条", attachments: [], createdAt: 2 },
      ],
    });
    expect(useMobileStore.getState().transcript.queuedPrompts?.map((q) => q.id)).toEqual([
      "q1",
      "q2",
    ]);

    await useMobileStore.getState().removeQueuedPrompt("q1");
    expect(useMobileStore.getState().transcript.queuedPrompts?.map((q) => q.id)).toEqual(["q2"]);

    const steerRes = await useMobileStore.getState().steerQueuedPrompt("q2");
    expect(steerRes).toMatchObject({ ok: true, turnId: "turn-steered" });

    // Top 2-8 pass-through actions
    expect((await useMobileStore.getState().searchSessionFiles("App")).files).toEqual([
      "src/App.tsx",
    ]);
    expect((await useMobileStore.getState().listSessionSkills())[0]?.slug).toBe("trellis-check");
    await useMobileStore.getState().compactSession("重点保留测试");
    expect(await useMobileStore.getState().listTurnSnapshots()).toEqual([]);
    expect((await useMobileStore.getState().rollbackTurnSnapshot("turn-1")).ok).toBe(true);
    expect((await useMobileStore.getState().listSessionTodos())[0]?.id).toBe("td-1");
    expect((await useMobileStore.getState().listSessionFileTree()).entries[0]?.name).toBe("src");
    expect((await useMobileStore.getState().readSessionFile("src/App.tsx")).language).toBe(
      "typescript",
    );
    expect(await useMobileStore.getState().listBgProcesses(true)).toEqual([]);
    expect((await useMobileStore.getState().getBgOutput("bg-1")).output).toBe("ready on 5173");
    expect((await useMobileStore.getState().stopBgProcess("bg-1")).ok).toBe(true);
    expect((await useMobileStore.getState().probeProjectWorktree("proj-1")).canCreate).toBe(true);
    expect((await useMobileStore.getState().commitSessionGit("feat: test")).commitHash).toBe(
      "deadbeef",
    );
    expect((await useMobileStore.getState().listPreviewTargets())[0]?.port).toBe(5173);

    const proxyUrl = await useMobileStore.getState().issuePreviewProxyUrl(5173, "/");
    expect(proxyUrl).toBe("http://127.0.0.1:39393/api/preview/proxy/5173/?ticket=tkt-preview-1");
    const previewHtml = await useMobileStore.getState().fetchPreviewContent(5173, "/");
    expect(previewHtml.body).toContain("Hello Mobile Preview");

    // Lifecycle notifications: foreground active session completion stays quiet;
    // non-active session completion, error, and plan_updated notify with dedup & prefs toggle
    useMobileStore.getState().handleAgyEvent({
      type: "turn_completed",
      sessionId: "sess-s2",
      turnId: "turn-fg-quiet",
      stopReason: "end_turn",
      status: "completed",
    });
    expect(mock.notifications.some((n) => n.title === "任务已完成")).toBe(false);

    useMobileStore.getState().handleAgyEvent({
      type: "turn_completed",
      sessionId: "sess-bg-other",
      turnId: "turn-done-1",
      stopReason: "end_turn",
      status: "completed",
    });
    // Duplicate same turnId must be deduped
    useMobileStore.getState().handleAgyEvent({
      type: "turn_completed",
      sessionId: "sess-bg-other",
      turnId: "turn-done-1",
      stopReason: "end_turn",
      status: "completed",
    });
    useMobileStore.getState().handleAgyEvent({
      type: "error",
      sessionId: "sess-s2",
      message: "上游模型限流",
    });
    useMobileStore.getState().handleAgyEvent({
      type: "plan_updated",
      sessionId: "sess-s2",
    });
    // Wait a tick for async loadApprovals().then(...) inside plan_updated
    await new Promise((r) => setTimeout(r, 20));

    expect(mock.notifications.some((n) => n.title === "任务已完成")).toBe(true);
    expect(mock.notifications.filter((n) => n.title === "任务已完成")).toHaveLength(1);
    expect(mock.notifications.some((n) => n.title === "任务执行异常")).toBe(true);
    expect(mock.notifications.some((n) => n.title === "新的执行计划待审批")).toBe(true);

    // Turning off onComplete suppresses new completion notifications
    const beforeCount = mock.notifications.length;
    useMobileStore.getState().setNotificationPrefs({ onComplete: false });
    useMobileStore.getState().handleAgyEvent({
      type: "turn_completed",
      sessionId: "sess-bg-other",
      turnId: "turn-done-2",
      stopReason: "end_turn",
      status: "completed",
    });
    expect(mock.notifications.length).toBe(beforeCount);
  });

  it("isolates persisted drafts per host namespace and clears lifecycle notification dedup on host switch / logout", async () => {
    const mock = createMockBridge((req) => {
      const url = new URL(req.url);
      if (req.method === "GET" && url.pathname === "/api/status") {
        return jsonRes({
          ok: true,
          deviceId: "dev-iso",
          label: "Iso Phone",
          pairedAt: 1,
          allowRemoteFullAccess: false,
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions") {
        return jsonRes({ sessions: [] });
      }
      if (req.method === "POST" && url.pathname === "/api/rpc") {
        const rpc = JSON.parse(req.body ?? "{}") as { method?: string; args?: unknown[] };
        if (rpc.method === "projects:list") {
          return jsonRes({ ok: true, result: [makeProject("proj-1", "agy-desktop")] });
        }
        if (rpc.method === "sessions:list") {
          return jsonRes({
            ok: true,
            result: [makeSession("sess-1", "First"), makeSession("sess-2", "Second")],
          });
        }
        if (rpc.method === "agent:respondPermission") {
          return jsonRes({ error: "Permission request is already being processed" }, 409);
        }
        return jsonRes({ ok: false, error: { code: "NOT_FOUND", message: "Not found" } }, 404);
      }
      if (req.method === "GET" && url.pathname === "/api/projects") {
        return jsonRes({ projects: [] });
      }
      if (req.method === "GET" && url.pathname === "/api/models") {
        return jsonRes({ models: [] });
      }
      if (req.method === "GET" && url.pathname === "/api/approvals") {
        return jsonRes({ permissions: [], asks: [], plans: [] });
      }
      if (req.method === "POST" && url.pathname === "/api/events/ticket") {
        return jsonRes({ ticket: "tkt-iso" });
      }
      if (req.method === "POST" && url.pathname === "/api/logout") {
        return jsonRes({ ok: true });
      }
      return jsonRes({ ok: true });
    });
    setMobileBridgeForTest(mock.bridge);

    const now = Date.now();
    const hostA = {
      id: "host-a",
      name: "Host A",
      baseUrl: "http://192.168.1.10:39393",
      connectionKind: "lan" as const,
      token: "tok-a",
      deviceId: "dev-a",
      deviceLabel: "Phone A",
      lastConnectedAt: now,
      latencyMs: 5,
      createdAt: now,
      updatedAt: now,
    };
    const hostB = {
      id: "host-b",
      name: "Host B",
      baseUrl: "http://192.168.1.20:39393",
      connectionKind: "lan" as const,
      token: "tok-b",
      deviceId: "dev-b",
      deviceLabel: "Phone B",
      lastConnectedAt: now,
      latencyMs: 8,
      createdAt: now,
      updatedAt: now,
    };

    useMobileStore.setState({
      hosts: [hostA, hostB],
      activeHostId: hostA.id,
      activeSessionId: "sess-active",
    });

    // 1. Write draft on Host A
    useMobileStore.getState().setSessionDraft("sess-shared", "主机A专属草稿");
    expect(useMobileStore.getState().draftsBySession["sess-shared"]).toBe("主机A专属草稿");

    // Trigger a completion notification for turn-iso-1 on Host A
    useMobileStore.getState().handleAgyEvent({
      type: "turn_completed",
      sessionId: "sess-other",
      turnId: "turn-iso-1",
      stopReason: "end_turn",
      status: "completed",
    });
    expect(mock.notifications.filter((n) => n.title === "任务已完成")).toHaveLength(1);

    // 2. Switch to Host B -> Host A's draft MUST NOT leak into memory, and dedup set is cleared
    await useMobileStore.getState().selectHost(hostB.id);
    expect(useMobileStore.getState().draftsBySession["sess-shared"]).toBeUndefined();

    // Same turnId on Host B can notify again because notifiedLifecycleKeys was cleared
    useMobileStore.getState().handleAgyEvent({
      type: "turn_completed",
      sessionId: "sess-other",
      turnId: "turn-iso-1",
      stopReason: "end_turn",
      status: "completed",
    });
    expect(mock.notifications.filter((n) => n.title === "任务已完成")).toHaveLength(2);

    // Write draft on Host B
    useMobileStore.getState().setSessionDraft("sess-shared", "主机B专属草稿");

    // 3. Switch back to Host A -> restores Host A's draft accurately
    await useMobileStore.getState().selectHost(hostA.id);
    expect(useMobileStore.getState().draftsBySession["sess-shared"]).toBe("主机A专属草稿");

    // 4. Logout Host A -> does not wipe Host B's persisted draft
    await useMobileStore.getState().logoutActiveHost();
    const afterLogout = JSON.parse(
      globalThis.localStorage.getItem(MOBILE_DRAFTS_STORAGE_KEY) || "{}",
    ) as Record<string, string>;
    expect(afterLogout["host-b::sess-shared"]).toBe("主机B专属草稿");

    // 5. Remove Host B -> deletes Host B's persisted drafts while keeping Host A's persisted drafts
    useMobileStore.getState().removeHost(hostB.id);
    const afterRemoveB = JSON.parse(
      globalThis.localStorage.getItem(MOBILE_DRAFTS_STORAGE_KEY) || "{}",
    ) as Record<string, string>;
    expect(afterRemoveB["host-b::sess-shared"]).toBeUndefined();
    expect(afterRemoveB["host-a::sess-shared"]).toBe("主机A专属草稿");
  });

  it("fetches /api/visuals/:visualId via apiClient and isolates visualRenderCache strictly per host", async () => {
    let hostAFetches = 0;
    let hostBFetches = 0;
    const mock = createMockBridge((req) => {
      const url = new URL(req.url);
      if (url.pathname === "/api/visuals/vis_shared_01") {
        if (url.hostname === "192.168.1.10") {
          hostAFetches += 1;
          return jsonRes({
            ok: true,
            visualId: "vis_shared_01",
            title: "主机 A 图表",
            height: 300,
            html: "<div>Host A Visual</div>",
            createdAt: 1001,
          });
        }
        if (url.hostname === "192.168.1.20") {
          hostBFetches += 1;
          return jsonRes({
            ok: true,
            visualId: "vis_shared_01",
            title: "主机 B 图表",
            height: 420,
            html: "<div>Host B Visual</div>",
            createdAt: 2002,
          });
        }
      }
      if (url.pathname === "/api/logout") {
        return jsonRes({ ok: true });
      }
      return jsonRes({ ok: true });
    });
    setMobileBridgeForTest(mock.bridge);

    const now = Date.now();
    const hostA = {
      id: "host-vis-a",
      name: "Host A",
      baseUrl: "http://192.168.1.10:39393",
      connectionKind: "lan" as const,
      token: "tok-vis-a",
      deviceId: "dev-a",
      deviceLabel: "Phone A",
      lastConnectedAt: now,
      latencyMs: 5,
      createdAt: now,
      updatedAt: now,
    };
    const hostB = {
      id: "host-vis-b",
      name: "Host B",
      baseUrl: "http://192.168.1.20:39393",
      connectionKind: "lan" as const,
      token: "tok-vis-b",
      deviceId: "dev-b",
      deviceLabel: "Phone B",
      lastConnectedAt: now,
      latencyMs: 8,
      createdAt: now,
      updatedAt: now,
    };

    useMobileStore.setState({
      hosts: [hostA, hostB],
      activeHostId: hostA.id,
    });

    // 1. Fetch on Host A & hit LRU cache on second call
    const resA1 = await useMobileStore.getState().getVisualRender("vis_shared_01");
    expect(resA1.html).toBe("<div>Host A Visual</div>");
    expect(resA1.title).toBe("主机 A 图表");
    const resA2 = await useMobileStore.getState().getVisualRender("vis_shared_01");
    expect(resA2.html).toBe("<div>Host A Visual</div>");
    expect(hostAFetches).toBe(1);

    // 2. Switch to Host B (without autoConnect) -> same visualId MUST NOT hit Host A's cache
    await useMobileStore.getState().selectHost(hostB.id, { autoConnect: false });
    const resB1 = await useMobileStore.getState().getVisualRender("vis_shared_01");
    expect(resB1.html).toBe("<div>Host B Visual</div>");
    expect(resB1.title).toBe("主机 B 图表");
    expect(hostBFetches).toBe(1);

    // 3. Logout Host B clears Host B's cache, while Host A's cache remains intact
    await useMobileStore.getState().logoutActiveHost(false);
    await useMobileStore.getState().selectHost(hostA.id, { autoConnect: false });
    const resA3 = await useMobileStore.getState().getVisualRender("vis_shared_01");
    expect(resA3.html).toBe("<div>Host A Visual</div>");
    expect(hostAFetches).toBe(1);
  });

  it("P1-5: SseManager triggers liveness watchdog reconnect on silence and avoids duplicate onReconnectSync on resume", async () => {
    vi.useFakeTimers();
    try {
      let openCount = 0;
      let closeCount = 0;
      let reconnectSyncCalls = 0;
      const pauseListeners = new Set<() => void>();
      const sseHandlers: Array<{ onOpen: () => void; onEvent: (e: string, d: string) => void }> =
        [];

      const mock = createMockBridge((req) => {
        if (req.url.includes("/api/events/ticket")) {
          return jsonRes({ ticket: `tkt-${++openCount}`, expiresInMs: 30_000 });
        }
        return jsonRes({ ok: true });
      });

      mock.bridge.onAppPause = (cb) => {
        pauseListeners.add(cb);
        return () => {
          pauseListeners.delete(cb);
        };
      };

      const origOpenSse = mock.bridge.openSse.bind(mock.bridge);
      mock.bridge.openSse = async (opts) => {
        sseHandlers.push({ onOpen: opts.onOpen, onEvent: opts.onEvent });
        const handle = await origOpenSse(opts);
        return {
          close: async () => {
            closeCount += 1;
            await handle.close();
          },
        };
      };

      const apiClient = createApiClient({
        baseUrl: "http://127.0.0.1:39393",
        token: "tok-sse-watchdog",
        bridge: mock.bridge,
      });

      const manager = new SseManager({
        apiClient,
        bridge: mock.bridge,
        livenessTimeoutMs: 45_000,
        callbacks: {
          onStatusChange: () => {},
          onEvent: () => {},
          onReconnectSync: () => {
            reconnectSyncCalls += 1;
          },
          onUnauthorized: () => {},
        },
      });

      manager.start();
      await vi.advanceTimersByTimeAsync(10);
      expect(sseHandlers).toHaveLength(1);
      sseHandlers[0]!.onOpen();
      expect(manager.getStatus()).toBe("live");
      expect(reconnectSyncCalls).toBe(0);

      // Pause & resume: reconnectNow triggers exactly ONE onReconnectSync when new stream opens
      for (const cb of pauseListeners) cb();
      mock.triggerResume();
      await vi.advanceTimersByTimeAsync(10);
      expect(sseHandlers).toHaveLength(2);
      expect(reconnectSyncCalls).toBe(0); // not duplicated before onOpen
      sseHandlers[1]!.onOpen();
      expect(reconnectSyncCalls).toBe(1);

      // Receiving an event before 45s resets the watchdog
      await vi.advanceTimersByTimeAsync(30_000);
      sseHandlers[1]!.onEvent("heartbeat", "");
      await vi.advanceTimersByTimeAsync(30_000);
      expect(sseHandlers).toHaveLength(2); // still alive

      // 45s of total silence triggers watchdog reconnect
      await vi.advanceTimersByTimeAsync(16_000);
      expect(sseHandlers).toHaveLength(3);
      expect(closeCount).toBeGreaterThanOrEqual(2);

      manager.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("parses agy://open & agy://session deep links and honors backgroundGraceMs / silentReconnectMs", async () => {
    expect(parseAppOpenLink("agy://open?tab=approvals&sessionId=sess-99")).toEqual({
      kind: "open",
      tab: "approvals",
      sessionId: "sess-99",
    });
    expect(parseAppOpenLink("agy://session/sess-abc")).toEqual({
      kind: "open",
      tab: "chat",
      sessionId: "sess-abc",
    });
    expect(parseAppOpenLink("agy://open?tab=invalid")).toEqual({
      kind: "open",
      tab: "chat",
      sessionId: null,
    });
    expect(parseAppOpenLink("agy://pair?url=http://1.2.3.4&code=123456")).toBeNull();

    vi.useFakeTimers();
    try {
      let openCount = 0;
      let closeCount = 0;
      let reconnectSyncCalls = 0;
      const statuses: string[] = [];
      const pauseListeners = new Set<() => void>();
      const sseHandlers: Array<{ onOpen: () => void }> = [];

      const mock = createMockBridge((req) => {
        if (req.url.includes("/api/events/ticket")) {
          return jsonRes({ ticket: `tkt-${++openCount}`, expiresInMs: 30_000 });
        }
        return jsonRes({ ok: true });
      });

      mock.bridge.onAppPause = (cb) => {
        pauseListeners.add(cb);
        return () => {
          pauseListeners.delete(cb);
        };
      };

      const origOpenSse = mock.bridge.openSse.bind(mock.bridge);
      mock.bridge.openSse = async (opts) => {
        sseHandlers.push({ onOpen: opts.onOpen });
        const handle = await origOpenSse(opts);
        return {
          close: async () => {
            closeCount += 1;
            await handle.close();
          },
        };
      };

      const apiClient = createApiClient({
        baseUrl: "http://127.0.0.1:39393",
        token: "tok-grace",
        bridge: mock.bridge,
      });

      const manager = new SseManager({
        apiClient,
        bridge: mock.bridge,
        backgroundGraceMs: 15_000,
        silentReconnectMs: 2_500,
        callbacks: {
          onStatusChange: (status) => {
            statuses.push(status);
          },
          onEvent: () => {},
          onReconnectSync: () => {
            reconnectSyncCalls += 1;
          },
          onUnauthorized: () => {},
        },
      });

      manager.start();
      await vi.advanceTimersByTimeAsync(10);
      sseHandlers[0]!.onOpen();
      expect(manager.getStatus()).toBe("live");

      // Short 5s background switch: SSE stays open and does NOT reconnect
      for (const cb of pauseListeners) cb();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(closeCount).toBe(0);
      mock.triggerResume();
      await vi.advanceTimersByTimeAsync(10);
      expect(sseHandlers).toHaveLength(1);
      expect(reconnectSyncCalls).toBe(1);

      // Long 16s background switch: SSE closes gracefully, and fast resume avoids flashing "reconnecting"
      statuses.length = 0;
      for (const cb of pauseListeners) cb();
      await vi.advanceTimersByTimeAsync(16_000);
      expect(closeCount).toBe(1);

      mock.triggerResume();
      await vi.advanceTimersByTimeAsync(10);
      expect(sseHandlers).toHaveLength(2);
      expect(statuses).not.toContain("reconnecting");
      sseHandlers[1]!.onOpen();
      expect(manager.getStatus()).toBe("live");
      expect(statuses).not.toContain("reconnecting");

      manager.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Unified Control-Plane RPC, rpc_event SSE & Same-Origin Cookie Auth", () => {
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

  it("allows same-origin cookie mode (token: null) across store guards, sessions, transcript, diff, approvals, computer status, and sendPrompt", async () => {
    const origin = "http://192.168.1.88:39393";
    vi.stubGlobal("window", { location: { origin, protocol: "http:", href: `${origin}/` } });

    expect(hasHostAuth({ baseUrl: origin, token: null })).toBe(true);
    expect(hasHostAuth({ baseUrl: "http://192.168.1.99:39393", token: null })).toBe(false);
    expect(hasHostAuth({ baseUrl: "http://192.168.1.99:39393", token: "tok-1" })).toBe(true);

    const seenAuthHeaders: Array<string | undefined> = [];
    const seenRpcMethods: string[] = [];

    const mock = createMockBridge((req) => {
      seenAuthHeaders.push(req.headers?.Authorization);
      const url = new URL(req.url);
      if (req.method === "GET" && url.pathname === "/api/status") {
        return jsonRes({
          ok: true,
          deviceId: "cookie-dev-1",
          label: "Same-Origin Browser",
          pairedAt: 1,
          allowRemoteFullAccess: true,
          capabilities: {
            projects: true,
            models: false,
            createSession: true,
            updateSession: true,
            diff: true,
            plans: true,
            approvals: true,
            computerUse: true,
          },
        });
      }
      if (req.method === "POST" && url.pathname === "/api/rpc") {
        const rpc = JSON.parse(req.body ?? "{}") as { method: string; args?: unknown[] };
        seenRpcMethods.push(rpc.method);
        if (rpc.method === "projects:list") {
          return jsonRes({ ok: true, result: [makeProject("p-cookie", "same-origin")] });
        }
        if (rpc.method === "sessions:list") {
          return jsonRes({ ok: true, result: [makeSession("sess-cookie", "同源会话")] });
        }
        if (rpc.method === "agent:sendPrompt") {
          return jsonRes({ ok: true, result: { turnId: "turn-cookie-1" } });
        }
        return jsonRes({ ok: false, error: { code: "NOT_FOUND", message: "Not found" } }, 404);
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-cookie/transcript") {
        return jsonRes({
          session: makeSession("sess-cookie", "同源会话"),
          blocks: [],
          pendingPermissions: [],
          pendingAsks: [],
          pendingPlans: [],
          isRunning: false,
        });
      }
      if (req.method === "GET" && url.pathname === "/api/sessions/sess-cookie/diff") {
        return jsonRes({
          status: { isGitRepo: true, branch: "main", dirtyCount: 2 },
          entries: [{ relPath: "src/App.tsx", status: "modified", diff: "+ok" }],
          projectPath: "/repo",
        });
      }
      if (req.method === "GET" && url.pathname === "/api/approvals") {
        return jsonRes({ permissions: [], asks: [], plans: [] });
      }
      if (req.method === "GET" && url.pathname === "/api/computer/status") {
        return jsonRes({
          policy: { enabled: true, defaultMaxSteps: 10, defaultTtlSeconds: 60, activeGrant: null },
          pendingGrantPrompt: null,
          lastActionLabel: "ready",
          emergencyShortcut: "Ctrl+Shift+Esc",
        });
      }
      if (req.method === "POST" && url.pathname === "/api/events/ticket") {
        return jsonRes({ ticket: "tkt-cookie-1", expiresInMs: 30_000 });
      }
      return jsonRes({ ok: true });
    });
    setMobileBridgeForTest(mock.bridge);

    const host = useMobileStore.getState().addOrUpdateHost({
      name: "Same Origin",
      baseUrl: origin,
      token: null,
    });
    useMobileStore.setState({ activeHostId: host.id });

    const connected = await useMobileStore.getState().connectActiveHost();
    expect(connected).toBe(true);
    expect(useMobileStore.getState().projects).toHaveLength(1);
    expect(useMobileStore.getState().sessions).toHaveLength(1);
    expect(useMobileStore.getState().activeSessionId).toBe("sess-cookie");
    expect(useMobileStore.getState().transcript.session?.id).toBe("sess-cookie");

    await useMobileStore.getState().loadDiff({ sessionId: "sess-cookie" });
    expect(useMobileStore.getState().diff.status?.dirtyCount).toBe(2);

    const compStatus = await useMobileStore.getState().refreshComputerStatus();
    expect(compStatus?.policy.enabled).toBe(true);

    const sendRes = await useMobileStore.getState().sendPrompt("你好，同源 Cookie 模式");
    expect(sendRes).toEqual({ ok: true, turnId: "turn-cookie-1" });

    // No Bearer header sent when token is null
    expect(seenAuthHeaders.every((h) => h === undefined)).toBe(true);
    expect(seenRpcMethods).toContain("projects:list");
    expect(seenRpcMethods).toContain("sessions:list");
    expect(seenRpcMethods).toContain("agent:sendPrompt");
  });

  it("consumes unified control-plane rpc_event frames and deduplicates dual-source agy + rpc_event frames", async () => {
    vi.useFakeTimers();
    const mock = createMockBridge((req) => {
      if (req.url.endsWith("/api/events/ticket")) {
        return jsonRes({ ticket: "tkt-rpc-sse", expiresInMs: 30_000 });
      }
      return jsonRes({ ok: true });
    });

    const received: MobileSseEvent[] = [];
    const apiClient = createApiClient({
      baseUrl: "http://127.0.0.1:39393",
      token: "tok-rpc-sse",
      bridge: mock.bridge,
    });

    const manager = new SseManager({
      apiClient,
      bridge: mock.bridge,
      randomFn: () => 0,
      callbacks: {
        onStatusChange: () => {},
        onEvent: (ev) => received.push(ev),
        onReconnectSync: () => {},
        onUnauthorized: () => {},
      },
    });

    manager.start();
    await vi.runOnlyPendingTimersAsync();
    const conn = mock.sseConnections[0];
    expect(conn).toBeDefined();
    conn?.emitOpen();

    // 1. agent:event via rpc_event + duplicate legacy agy frame -> dispatched once
    const deltaPayload = { type: "text_delta", sessionId: "s1", turnId: "t1", delta: "RPC stream" };
    conn?.emitEvent("rpc_event", JSON.stringify({ channel: "agent:event", payload: deltaPayload }));
    conn?.emitEvent("agy", JSON.stringify(deltaPayload));

    // 2. sessions:updated via rpc_event
    conn?.emitEvent("rpc_event", JSON.stringify({ channel: "sessions:updated", payload: {} }));

    // 3. computer:policyChanged via rpc_event + duplicate agy frame -> dispatched once
    const policyPayload = {
      policy: { enabled: true, defaultMaxSteps: 8, defaultTtlSeconds: 60, activeGrant: null },
      lastActionLabel: "click",
    };
    conn?.emitEvent(
      "rpc_event",
      JSON.stringify({ channel: "computer:policyChanged", payload: policyPayload }),
    );
    conn?.emitEvent("agy", JSON.stringify({ type: "computer_policy_changed", ...policyPayload }));

    // 4. computer:grantNeeded via rpc_event
    conn?.emitEvent(
      "rpc_event",
      JSON.stringify({
        channel: "computer:grantNeeded",
        payload: {
          sessionId: "s1",
          toolName: "computer_click",
          code: "GRANT_REQUIRED",
          reason: "需要授权",
          timestamp: 12345,
        },
      }),
    );

    // 5. terminal:data & terminal:exit via rpc_event
    conn?.emitEvent(
      "rpc_event",
      JSON.stringify({
        channel: "terminal:data",
        payload: { id: "term-rpc", chunk: "ok\n", seq: 7 },
      }),
    );
    conn?.emitEvent(
      "rpc_event",
      JSON.stringify({
        channel: "terminal:exit",
        payload: { id: "term-rpc", exitCode: 0 },
      }),
    );

    expect(received.map((e) => e.type)).toEqual([
      "text_delta",
      "sessions_updated",
      "computer_policy_changed",
      "computer_grant_needed",
      "terminal_data",
      "terminal_exit",
    ]);
    manager.stop();
  });

  it("routes control-plane methods through POST /api/rpc with adapters and falls back to REST on REMOTE_READ_ONLY", async () => {
    const rpcCalls: Array<{ method: string; args: unknown[] }> = [];
    const restCalls: string[] = [];
    let readOnlyMode = false;

    const mockPlan: PlanApproval = {
      id: "plan-rpc-1",
      sessionId: "s-rpc",
      turnId: "t-rpc",
      kind: "plan",
      version: 1,
      title: "RPC Plan",
      planMarkdown: "## Plan",
      status: "approved",
      approvedPermissionMode: "accept-edits",
      artifactRelPath: null,
      artifactSha256: null,
      executionState: "queued",
      createdAt: 1,
      resolvedAt: 2,
    };

    const mock = createMockBridge((req) => {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/api/rpc") {
        const parsed = JSON.parse(req.body ?? "{}") as { method: string; args: unknown[] };
        rpcCalls.push(parsed);
        if (readOnlyMode && parsed.method === "agent:sendPrompt") {
          return jsonRes(
            {
              ok: false,
              error: {
                code: "REMOTE_READ_ONLY",
                message: 'RPC method "agent:sendPrompt" requires remote full access.',
              },
            },
            403,
          );
        }
        switch (parsed.method) {
          case "projects:list":
            return jsonRes({ ok: true, result: [makeProject("p-rpc", "rpc-proj")] });
          case "sessions:list":
            return jsonRes({ ok: true, result: [makeSession("s-rpc", "RPC Session")] });
          case "sessions:create":
            return jsonRes({ ok: true, result: makeSession("s-new", "Created via RPC") });
          case "sessions:update":
            return jsonRes({ ok: true, result: makeSession("s-new", "Updated via RPC") });
          case "sessions:delete":
            return jsonRes({ ok: true, result: null });
          case "agent:sendPrompt":
            return jsonRes({ ok: true, result: { turnId: "turn-rpc-1" } });
          case "agent:cancelTurn":
            return jsonRes({ ok: true, result: null });
          case "agent:respondPermission":
            return jsonRes({ ok: true, result: { ok: true } });
          case "agent:respondAsk":
            return jsonRes({ ok: true, result: { ok: true } });
          case "agent:resolvePlan":
            return jsonRes({ ok: true, result: mockPlan });
          case "bg:list":
            return jsonRes({ ok: true, result: [] });
          case "bg:getOutput":
            return jsonRes({ ok: true, result: { output: "bg-ok", truncated: false } });
          case "bg:stop":
            return jsonRes({ ok: true, result: { ok: true } });
          case "computer:getPolicyState":
            return jsonRes({
              ok: true,
              result: {
                enabled: true,
                defaultMaxSteps: 12,
                defaultTtlSeconds: 120,
                activeGrant: null,
              },
            });
          default:
            return jsonRes({ ok: false, error: { code: "NOT_FOUND", message: "Unknown" } }, 404);
        }
      }

      restCalls.push(`${req.method} ${url.pathname}`);
      if (req.method === "POST" && url.pathname === "/api/sessions/s-rpc/prompt") {
        return jsonRes({ ok: true, turnId: "turn-rest-fallback" });
      }
      return jsonRes({ error: "Not found" }, 404);
    });

    const client = createApiClient({
      baseUrl: "http://127.0.0.1:39393",
      token: "tok-rpc",
      bridge: mock.bridge,
    });

    expect((await client.listProjects())[0]?.id).toBe("p-rpc");
    expect((await client.listSessions(true))[0]?.id).toBe("s-rpc");
    expect((await client.createSession({ projectId: "p-rpc", title: "Created via RPC" })).id).toBe(
      "s-new",
    );
    expect((await client.updateSession("s-new", { title: "Updated via RPC" })).title).toBe(
      "Updated via RPC",
    );
    expect(await client.deleteSession("s-new")).toEqual({ ok: true, id: "s-new" });
    expect(await client.sendPrompt("s-rpc", "hello rpc")).toEqual({
      ok: true,
      turnId: "turn-rpc-1",
    });
    expect(await client.cancelTurn("s-rpc")).toEqual({ ok: true });
    expect(await client.respondPermission("perm-1", { decision: "allow_once" })).toEqual({
      ok: true,
    });
    expect(await client.respondAsk("ask-1", { optionIds: ["a"] })).toEqual({ ok: true });
    expect((await client.resolvePlan("plan-rpc-1", { decision: "approved" })).plan.id).toBe(
      "plan-rpc-1",
    );
    expect(await client.listBgProcesses("s-rpc")).toEqual([]);
    expect(await client.getBgOutput("bg-1")).toEqual({
      id: "bg-1",
      output: "bg-ok",
      truncated: false,
    });
    expect(await client.stopBgProcess("bg-1")).toEqual({ ok: true, id: "bg-1" });
    expect((await client.getComputerPolicyState()).defaultMaxSteps).toBe(12);
    expect(restCalls).toHaveLength(0);

    // Verify REMOTE_READ_ONLY (403) falls back cleanly to controlled REST endpoint
    readOnlyMode = true;
    expect(await client.sendPrompt("s-rpc", "fallback test")).toEqual({
      ok: true,
      turnId: "turn-rest-fallback",
    });
    expect(restCalls).toEqual(["POST /api/sessions/s-rpc/prompt"]);
    expect(rpcCalls.map((c) => c.method)).toContain("computer:getPolicyState");
  });
});
