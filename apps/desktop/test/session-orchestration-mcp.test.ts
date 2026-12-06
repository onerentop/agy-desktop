import { AppConfigSchema, type Session, type TranscriptBlock } from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BuiltInBrowserMcpServer,
  selectMcpToolsForSession,
} from "../../server/src/builtInBrowserMcp.ts";
import {
  assertTargetWithinCallerLimits,
  McpSessionTokenRegistry,
  resolveDelegatedModes,
  SessionOrchestrationMcpService,
} from "../../server/src/sessionOrchestrationMcp.ts";
import { formatWorkerDisplayName } from "../../web/src/features/work-panel/workerInspectorUtils.ts";
import type { PreviewBrowserController } from "../electron/main/previewView.ts";

function makeSession(overrides: Partial<Session> & { id: string }): Session {
  const now = Date.now();
  return {
    projectId: "proj-1",
    title: `Session ${overrides.id}`,
    acpSessionId: null,
    mode: "agent",
    permissionMode: "auto",
    modelId: "gemini-4-neon",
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
    ...overrides,
  };
}

function createStubBrowser(): PreviewBrowserController {
  return {
    getState: vi.fn().mockReturnValue({ activeTabId: null, tabs: [] }),
    openForAutomation: vi.fn(),
    navigateAndWait: vi.fn(),
    snapshot: vi.fn(),
    click: vi.fn(),
    typeText: vi.fn(),
    pressKey: vi.fn(),
    scroll: vi.fn(),
    waitFor: vi.fn(),
    screenshot: vi.fn(),
    evaluate: vi.fn(),
    goBack: vi.fn(),
    goForward: vi.fn(),
    reload: vi.fn(),
    closeTab: vi.fn(),
    waitForAttachment: vi.fn().mockResolvedValue(true),
  };
}

const activeServers: BuiltInBrowserMcpServer[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) await srv.stop();
  }
});

describe("Cross-session orchestration MCP (T3-Code-inspired)", () => {
  it("enforces per-session token binding and permission/mode ceilings", () => {
    const registry = new McpSessionTokenRegistry();
    const tokA = registry.issueForSession("sess-a");
    const tokB = registry.issueForSession("sess-b");
    expect(tokA).not.toBe(tokB);
    expect(registry.resolveSessionId(tokA)).toBe("sess-a");
    expect(registry.resolveSessionId(tokB)).toBe("sess-b");
    registry.revokeSession("sess-a");
    expect(registry.resolveSessionId(tokA)).toBeNull();

    // Ask caller cannot control full-access target
    expect(() =>
      assertTargetWithinCallerLimits(
        { id: "caller", permissionMode: "ask", mode: "agent" },
        { id: "target", permissionMode: "full-access", mode: "agent" },
      ),
    ).toThrow(/Permission ceiling exceeded/i);

    // Plan caller cannot control writable agent target
    expect(() =>
      assertTargetWithinCallerLimits(
        { id: "caller", permissionMode: "auto", mode: "plan" },
        { id: "target", permissionMode: "auto", mode: "agent" },
      ),
    ).toThrow(/Mode ceiling exceeded/i);

    // Full-access agent caller can delegate to auto/agent child
    expect(
      resolveDelegatedModes(
        { id: "caller", permissionMode: "full-access", mode: "agent" },
        { permissionMode: "auto" },
      ),
    ).toEqual({ permissionMode: "auto", mode: "agent" });
  });

  it("delegates parallel async worker sessions and auto-wakes the parent once all settle", async () => {
    const sessions = new Map<string, Session>();
    const transcripts = new Map<string, TranscriptBlock[]>();
    const running = new Set<string>();
    const wakeMessages: Array<{ sessionId: string; text: string }> = [];
    const emittedEvents: string[] = [];

    const parent = makeSession({
      id: "sess-parent",
      title: "Coordinator",
      permissionMode: "full-access",
      mode: "agent",
    });
    sessions.set(parent.id, parent);

    const pendingChildren = new Map<
      string,
      (res: { turnId: string; status: "completed" | "cancelled" | "error"; error?: string }) => void
    >();

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => {
        const s = makeSession({
          id: `sess-${sessions.size + 1}`,
          projectId: input.projectId,
          title: input.title ?? "New",
          mode: input.mode ?? "agent",
          permissionMode: input.permissionMode ?? "auto",
          modelId: input.modelId ?? null,
        });
        sessions.set(s.id, s);
        return s;
      },
      spawnWorkerSession: async (input) => {
        const s = makeSession({
          id: `worker-${sessions.size + 1}`,
          projectId: parent.projectId,
          title: `${input.role}: ${input.task.slice(0, 24)}`,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          workerStatus: "idle",
          mode: input.mode ?? "agent",
          permissionMode: input.permissionMode ?? "auto",
          modelId: input.modelId ?? null,
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async (input) => {
        const s = sessions.get(input.sessionId);
        if (s) {
          s.workerStatus = input.status;
          s.workerSummary = input.summary ?? s.workerSummary;
        }
      },
      listProjects: async () => [],
      listTranscript: async (sessionId) => transcripts.get(sessionId) ?? [],
      sendPrompt: async (input) => {
        wakeMessages.push({ sessionId: input.sessionId, text: input.text });
        return { turnId: `turn-${wakeMessages.length}` };
      },
      runTurnAndWait: async (input) => {
        running.add(input.sessionId);
        return await new Promise((resolve) => {
          pendingChildren.set(input.sessionId, (res) => {
            running.delete(input.sessionId);
            resolve(res);
          });
        });
      },
      cancelTurn: async (sessionId) => {
        running.delete(sessionId);
      },
      isSessionRunning: (sessionId) => running.has(sessionId),
      waitForSessionIdle: async () => ({ settled: true, status: "idle" }),
      emitEvent: (ev) => emittedEvents.push(ev.type),
    });

    const server = new BuiltInBrowserMcpServer({
      browser: createStubBrowser(),
      sessionOrchestration: service,
    });
    activeServers.push(server);
    const { url } = await server.start();
    const mcpConfig = server.getAcpMcpServerInput(parent.id);
    expect(mcpConfig?.headers?.Authorization).toMatch(/^Bearer /);

    const callRpc = async (id: number, method: string, params: Record<string, unknown> = {}) => {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: mcpConfig?.headers?.Authorization ?? "",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      return (await res.json()) as { result: Record<string, unknown> };
    };

    // Verify tools/list exposes both browser + 9 orchestration tools (21 total)
    const listed = await callRpc(1, "tools/list");
    const tools = listed.result.tools as Array<{ name: string }>;
    expect(tools.map((t) => t.name)).toContain("delegate_task");
    expect(tools.map((t) => t.name)).toContain("session_send");
    expect(tools.map((t) => t.name)).toContain("session_wait");
    expect(tools.map((t) => t.name)).toContain("team_task_create");
    expect(tools.map((t) => t.name)).toContain("team_claim_files");
    expect(tools.map((t) => t.name)).toContain("fleet_status");
    expect(tools).toHaveLength(30);

    // Delegate two parallel async workers (explicit mode: "async")
    const d1 = await callRpc(2, "tools/call", {
      name: "delegate_task",
      arguments: { role: "frontend", task: "Build login page", mode: "async" },
    });
    const d2 = await callRpc(3, "tools/call", {
      name: "delegate_task",
      arguments: { role: "backend", task: "Build auth API", mode: "async" },
    });
    const res1 = JSON.parse((d1.result.content as Array<{ text: string }>)[0]?.text ?? "{}") as {
      taskId: string;
      childSessionId: string;
      status: string;
      next?: string;
    };
    const res2 = JSON.parse((d2.result.content as Array<{ text: string }>)[0]?.text ?? "{}") as {
      taskId: string;
      childSessionId: string;
      status: string;
    };

    expect(res1.status).toBe("running");
    expect(res1.next).toContain("automatically wake");
    expect(emittedEvents).toContain("workers_updated");

    // Finish child 1 -> parent should NOT wake yet while child 2 is still running
    transcripts.set(res1.childSessionId, [
      {
        id: "b1",
        sessionId: res1.childSessionId,
        turnId: "t1",
        seq: 1,
        role: "assistant",
        kind: "text",
        payload: { text: "Frontend login page ready." },
        createdAt: Date.now(),
      },
    ]);
    pendingChildren.get(res1.childSessionId)?.({ turnId: "t1", status: "completed" });
    await new Promise((r) => setTimeout(r, 60));
    expect(wakeMessages).toHaveLength(0);

    // Finish child 2 -> parent wakes ONCE with BOTH results consolidated!
    transcripts.set(res2.childSessionId, [
      {
        id: "b2",
        sessionId: res2.childSessionId,
        turnId: "t2",
        seq: 1,
        role: "assistant",
        kind: "text",
        payload: { text: "Backend auth API ready." },
        createdAt: Date.now(),
      },
    ]);
    pendingChildren.get(res2.childSessionId)?.({ turnId: "t2", status: "completed" });
    await new Promise((r) => setTimeout(r, 80));

    expect(wakeMessages).toHaveLength(1);
    expect(wakeMessages[0]?.sessionId).toBe(parent.id);
    expect(wakeMessages[0]?.text).toContain("Frontend login page ready.");
    expect(wakeMessages[0]?.text).toContain("Backend auth API ready.");
  });

  it("supports peer session_list, session_read, session_send, and rejects privilege escalation", async () => {
    const sessions = new Map<string, Session>();
    const transcripts = new Map<string, TranscriptBlock[]>();
    const sent: Array<{ sessionId: string; text: string; steer?: boolean }> = [];

    const lowCaller = makeSession({
      id: "sess-low",
      title: "Planner",
      mode: "plan",
      permissionMode: "ask",
    });
    const peerPlan = makeSession({
      id: "sess-peer",
      title: "Researcher",
      mode: "plan",
      permissionMode: "ask",
    });
    const highTarget = makeSession({
      id: "sess-high",
      title: "Admin Agent",
      mode: "agent",
      permissionMode: "full-access",
    });
    sessions.set(lowCaller.id, lowCaller);
    sessions.set(peerPlan.id, peerPlan);
    sessions.set(highTarget.id, highTarget);
    transcripts.set(peerPlan.id, [
      {
        id: "m1",
        sessionId: peerPlan.id,
        turnId: "t1",
        seq: 1,
        role: "assistant",
        kind: "text",
        payload: { text: 'Research notes <!-- FOLLOW_UPS: ["a"] -->' },
        createdAt: Date.now(),
      },
    ]);

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({}),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "new-1", projectId: input.projectId }),
      spawnWorkerSession: async () => makeSession({ id: "w-1" }),
      updateWorkerStatus: async () => {},
      listProjects: async () => [],
      listTranscript: async (sessionId) => transcripts.get(sessionId) ?? [],
      sendPrompt: async (input) => {
        sent.push(input);
        return { turnId: "turn-peer" };
      },
      runTurnAndWait: async () => ({ turnId: "t", status: "completed" }),
      cancelTurn: async () => {},
      isSessionRunning: () => false,
      waitForSessionIdle: async () => ({ settled: true, status: "idle" }),
      emitEvent: () => {},
    });

    // Listing works
    const listRes = await service.handleToolCall("session_list", {}, lowCaller.id);
    expect(listRes.isError).toBeUndefined();
    const listData = JSON.parse(listRes.content[0]?.text ?? "{}") as {
      currentSessionId: string;
      sessions: Array<{ sessionId: string }>;
    };
    expect(listData.currentSessionId).toBe("sess-low");
    expect(listData.sessions).toHaveLength(3);

    // Reading strips internal protocol comments
    const readRes = await service.handleToolCall(
      "session_read",
      { sessionId: peerPlan.id },
      lowCaller.id,
    );
    const readData = JSON.parse(readRes.content[0]?.text ?? "{}") as {
      messages: Array<{ text: string }>;
    };
    expect(readData.messages[0]?.text).toBe("Research notes");

    // Sending to same-privilege peer succeeds
    const sendOk = await service.handleToolCall(
      "session_send",
      { sessionId: peerPlan.id, message: "Summarize section 2" },
      lowCaller.id,
    );
    expect(sendOk.isError).toBeUndefined();
    expect(sent).toEqual([{ sessionId: peerPlan.id, text: "Summarize section 2", steer: false }]);

    // Sending to higher-privilege session is strictly blocked
    const sendBlocked = await service.handleToolCall(
      "session_send",
      { sessionId: highTarget.id, message: "Run rm -rf" },
      lowCaller.id,
    );
    expect(sendBlocked.isError).toBe(true);
    expect(sendBlocked.content[0]?.text).toContain("Permission ceiling exceeded");

    // Waiting on self is blocked to prevent deadlock
    const selfWait = await service.handleToolCall(
      "session_wait",
      { sessionId: lowCaller.id },
      lowCaller.id,
    );
    expect(selfWait.isError).toBe(true);
    expect(selfWait.content[0]?.text).toContain("deadlock");

    // Descriptive worker display names replace repetitive generic roles like "research"
    expect(
      formatWorkerDisplayName({
        title: "[Worker] research",
        workerRole: "research",
        workerTask: "请分析当前工作区（E:\\workspace\\projects\\account）的前端目录结构。",
      }),
    ).toEqual({
      label: "前端目录结构",
      roleBadge: "research",
    });

    expect(
      formatWorkerDisplayName({
        title: "Rust 后端模块梳理",
        workerRole: "backend",
        workerTask: "检查 host-core 目录",
      }),
    ).toEqual({
      label: "Rust 后端模块梳理",
      roleBadge: "backend",
    });
  });

  it("delegates with a named subagent profile applying its model, tools, and system prompt override", async () => {
    const parent = makeSession({
      id: "parent-sub",
      permissionMode: "full-access",
      modelId: "gemini-4-neon",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    const capturedOverrides: Array<{
      sessionId: string;
      slug: string | null;
      modelId: string | null;
    }> = [];

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => ({ maxConcurrentWorkers: 4 }) as unknown as AppConfig,
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        const s = makeSession({
          id: "worker-sub-1",
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          permissionMode: input.permissionMode ?? "ask",
          modelId: input.modelId ?? null,
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async () => {},
      listProjects: async () => [],
      listSubagents: async () => [
        {
          id: "builtin:code-reviewer",
          slug: "code-reviewer",
          name: "代码审查员",
          description: "Read-only code review",
          systemPrompt: "Review strictly without editing files.",
          model: "claude-sonnet-5-5",
          permissionMode: "ask",
          enabled: true,
          scope: "builtin",
          tools: ["Read", "Glob", "Grep"],
          sourcePath: null,
          readonly: true,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      listTranscript: async () => [
        {
          id: "b1",
          sessionId: "worker-sub-1",
          turnId: "t1",
          seq: 1,
          role: "assistant",
          kind: "text",
          payload: { text: "No critical bugs found." },
          createdAt: Date.now(),
        },
      ],
      sendPrompt: async () => ({ turnId: "t-wake" }),
      runTurnAndWait: async (input, opts) => {
        const s = sessions.get(input.sessionId);
        capturedOverrides.push({
          sessionId: input.sessionId,
          slug: opts?.overrideSubagent?.slug ?? null,
          modelId: s?.modelId ?? null,
        });
        return { turnId: "t1", status: "completed" };
      },
      cancelTurn: async () => {},
      isSessionRunning: () => false,
      waitForSessionIdle: async () => ({ settled: true }),
      emitEvent: () => {},
    });

    const out = await service.handleToolCall(
      "delegate_task",
      {
        subagent: "code-reviewer",
        task: "Review apps/desktop/electron/main/ipc.ts",
        mode: "wait",
      },
      parent.id,
    );
    expect(out.isError).toBeUndefined();
    const payload = JSON.parse(out.content[0]?.text ?? "{}") as Record<string, unknown>;
    expect(payload.subagentSlug).toBe("code-reviewer");
    expect(payload.subagentName).toBe("代码审查员");
    expect(payload.subagentTools).toEqual(["Read", "Glob", "Grep"]);
    expect(payload.modelId).toBe("claude-sonnet-5-5");
    expect(payload.status).toBe("completed");
    expect(payload.summary).toBe("No critical bugs found.");
    expect(capturedOverrides).toEqual([
      {
        sessionId: "worker-sub-1",
        slug: "code-reviewer",
        modelId: "claude-sonnet-5-5",
      },
    ]);
  });

  it("blocks parent turn by default until delegated child subagents finish (including parallel calls) and propagates parent cancel", async () => {
    const parent = makeSession({
      id: "parent-wait",
      permissionMode: "full-access",
      modelId: "gemini-4-neon",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    const transcripts = new Map<string, TranscriptBlock[]>();
    const wakeMessages: Array<{ sessionId: string; text: string }> = [];
    const cancelledChildren: string[] = [];
    const pendingChildren = new Map<
      string,
      (res: { turnId: string; status: "completed" | "cancelled" | "error" }) => void
    >();

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        const s = makeSession({
          id: `w-sync-${sessions.size}`,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async (input) => {
        const s = sessions.get(input.sessionId);
        if (s) s.workerStatus = input.status;
      },
      listProjects: async () => [],
      listTranscript: async (sessionId) => transcripts.get(sessionId) ?? [],
      sendPrompt: async (input) => {
        wakeMessages.push({ sessionId: input.sessionId, text: input.text });
        return { turnId: "wake-1" };
      },
      runTurnAndWait: async (input) =>
        await new Promise((resolve) => {
          pendingChildren.set(input.sessionId, resolve);
        }),
      cancelTurn: async (sessionId) => {
        cancelledChildren.push(sessionId);
        pendingChildren.get(sessionId)?.({ turnId: "t", status: "cancelled" });
      },
      isSessionRunning: (id) => pendingChildren.has(id),
      waitForSessionIdle: async () => ({ settled: true }),
      emitEvent: () => {},
    });

    // Launch two parallel delegate_task calls WITHOUT specifying `mode` — both must wait by default
    let firstResolved = false;
    let secondResolved = false;
    const p1 = service
      .handleToolCall("delegate_task", { role: "a", task: "Task A" }, parent.id)
      .then((r) => {
        firstResolved = true;
        return r;
      });
    const p2 = service
      .handleToolCall("delegate_task", { role: "b", task: "Task B" }, parent.id)
      .then((r) => {
        secondResolved = true;
        return r;
      });

    // Wait a tick for both workers to start; neither tool call should have returned yet!
    await new Promise((r) => setTimeout(r, 30));
    expect(pendingChildren.size).toBe(2);
    expect(firstResolved).toBe(false);
    expect(secondResolved).toBe(false);

    const [childA, childB] = [...pendingChildren.keys()];
    expect(childA).toBeDefined();
    expect(childB).toBeDefined();
    if (!childA || !childB) return;

    transcripts.set(childA, [
      {
        id: "ba",
        sessionId: childA,
        turnId: "ta",
        seq: 1,
        role: "assistant",
        kind: "text",
        payload: { text: "Result A done" },
        createdAt: Date.now(),
      },
    ]);
    transcripts.set(childB, [
      {
        id: "bb",
        sessionId: childB,
        turnId: "tb",
        seq: 1,
        role: "assistant",
        kind: "text",
        payload: { text: "Result B done" },
        createdAt: Date.now(),
      },
    ]);

    pendingChildren.get(childA)?.({ turnId: "ta", status: "completed" });
    pendingChildren.get(childB)?.({ turnId: "tb", status: "completed" });

    const [r1, r2] = await Promise.all([p1, p2]);
    const data1 = JSON.parse(r1.content[0]?.text ?? "{}") as { status: string; summary: string };
    const data2 = JSON.parse(r2.content[0]?.text ?? "{}") as { status: string; summary: string };
    expect(data1).toMatchObject({ status: "completed", summary: "Result A done" });
    expect(data2).toMatchObject({ status: "completed", summary: "Result B done" });
    // No duplicate async auto-wake prompt since results were returned directly inline
    expect(wakeMessages).toHaveLength(0);

    // Cancelling the parent cleanly cancels and unblocks any waiting child
    pendingChildren.clear();
    const p3 = service.handleToolCall("delegate_task", { role: "c", task: "Task C" }, parent.id);
    await new Promise((r) => setTimeout(r, 30));
    await service.cancelWaitingTasksForParent(parent.id);
    const r3 = await p3;
    const data3 = JSON.parse(r3.content[0]?.text ?? "{}") as { status: string };
    expect(data3.status).toBe("cancelled");
    expect(cancelledChildren.length).toBe(1);
  });

  it("trims built-in MCP tool schemas per session to cut prompt bloat for workers and unconfigured features", () => {
    // Read-only subagent (`code-reviewer` / `explorer` / `test-runner`): 0 built-in desktop MCP tools exposed!
    const readOnlyWorker = selectMcpToolsForSession({
      hasSessionOrchestration: true,
      hasComputerUse: true,
      hasRemoteSsh: true,
      policy: {
        isWorker: true,
        allowedSubagentTools: ["Read", "Glob", "Grep"],
        computerUseEnabled: false,
        hasSshHosts: false,
      },
    });
    expect(readOnlyWorker.tools).toHaveLength(0);

    // UI designer subagent: gets only the 12 BrowserPreview tools (no orchestration / CU / SSH)
    const uiWorker = selectMcpToolsForSession({
      hasSessionOrchestration: true,
      hasComputerUse: true,
      hasRemoteSsh: true,
      policy: {
        isWorker: true,
        allowedSubagentTools: ["Read", "Edit", "BrowserPreview"],
        computerUseEnabled: true,
        hasSshHosts: false,
      },
    });
    expect(uiWorker.includeBrowser).toBe(true);
    expect(uiWorker.includeOrchestration).toBe(false);
    expect(uiWorker.includeComputerUse).toBe(false);
    expect(uiWorker.includeRemoteSsh).toBe(false);
    expect(uiWorker.tools).toHaveLength(12);

    // Parent session with Computer Use disabled and no SSH hosts configured: omits 9 unused CU + SSH schemas
    const normalParent = selectMcpToolsForSession({
      hasSessionOrchestration: true,
      hasComputerUse: true,
      hasRemoteSsh: true,
      policy: {
        isWorker: false,
        allowedSubagentTools: null,
        computerUseEnabled: false,
        hasSshHosts: false,
      },
    });
    expect(normalParent.includeBrowser).toBe(true);
    expect(normalParent.includeOrchestration).toBe(true);
    expect(normalParent.includeComputerUse).toBe(false);
    expect(normalParent.includeRemoteSsh).toBe(false);
    expect(normalParent.tools).toHaveLength(30);
  });

  it("marks delegated tasks delivered during session_wait so settled children do not trigger duplicate parent wakeups", async () => {
    const parent = makeSession({
      id: "parent-dedupe",
      permissionMode: "full-access",
      mode: "agent",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    const transcripts = new Map<string, TranscriptBlock[]>();
    const running = new Set<string>();
    const wakeMessages: Array<{ sessionId: string; text: string }> = [];
    let finishChild:
      | ((res: { turnId: string; status: "completed" | "cancelled" | "error" }) => void)
      | null = null;
    let idleWaiters: Array<() => void> = [];

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c-1", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        const s = makeSession({
          id: "worker-dedupe-1",
          projectId: parent.projectId,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async (input) => {
        const s = sessions.get(input.sessionId);
        if (s) {
          s.workerStatus = input.status;
          s.workerSummary = input.summary ?? s.workerSummary;
        }
      },
      listProjects: async () => [],
      listTranscript: async (sessionId) => transcripts.get(sessionId) ?? [],
      sendPrompt: async (input) => {
        wakeMessages.push({ sessionId: input.sessionId, text: input.text });
        return { turnId: "wake-1" };
      },
      runTurnAndWait: async (input) => {
        running.add(input.sessionId);
        return await new Promise((resolve) => {
          finishChild = (res) => {
            running.delete(input.sessionId);
            resolve(res);
            for (const notify of idleWaiters) notify();
            idleWaiters = [];
          };
        });
      },
      cancelTurn: async () => {},
      isSessionRunning: (sessionId) => running.has(sessionId),
      waitForSessionIdle: async (sessionId) => {
        if (!running.has(sessionId)) return { settled: true, status: "idle" };
        await new Promise<void>((resolve) => {
          idleWaiters.push(resolve);
        });
        return { settled: true, status: "idle" };
      },
      emitEvent: () => {},
    });

    // Delegate with short wait slice so delegate_task returns waitTimedOut: true
    const delegateRes = await service.handleToolCall(
      "delegate_task",
      { role: "explorer", task: "Inspect codebase", mode: "wait", timeoutMs: 500 },
      parent.id,
    );
    const delegateData = JSON.parse(delegateRes.content[0]?.text ?? "{}") as {
      childSessionId: string;
      waitTimedOut: boolean;
      next?: string;
    };
    expect(delegateData.waitTimedOut).toBe(true);
    expect(delegateData.next).toContain("session_wait(sessionIds=[...]");

    // Parent follows up with session_wait while child settles during the wait
    const waitPromise = service.handleToolCall(
      "session_wait",
      { sessionIds: [delegateData.childSessionId], timeoutMs: 5_000 },
      parent.id,
    );

    await new Promise((r) => setTimeout(r, 20));
    transcripts.set(delegateData.childSessionId, [
      {
        id: "b-final",
        sessionId: delegateData.childSessionId,
        turnId: "t-1",
        seq: 1,
        role: "assistant",
        kind: "text",
        payload: { text: "Structured architecture summary" },
        createdAt: Date.now(),
      },
    ]);
    finishChild?.({ turnId: "t-1", status: "completed" });

    const waitRes = await waitPromise;
    const waitData = JSON.parse(waitRes.content[0]?.text ?? "{}") as {
      settled: boolean;
      sessions: Array<{ sessionId: string; latestReply: string | null }>;
    };
    expect(waitData.settled).toBe(true);
    expect(waitData.sessions[0]?.latestReply).toBe("Structured architecture summary");

    // Allow microtasks/timers to flush: parent MUST NOT receive a duplicate [DELEGATED TASKS SETTLED] wakeup
    await new Promise((r) => setTimeout(r, 60));
    expect(wakeMessages).toHaveLength(0);
  });

  it("releases concurrency reservation when delegate_task fails permission-ceiling check", async () => {
    const parent = makeSession({
      id: "parent-quota",
      permissionMode: "ask",
      mode: "agent",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 1 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c-q", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        const s = makeSession({
          id: "worker-quota-1",
          projectId: parent.projectId,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          permissionMode: input.permissionMode ?? "ask",
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async () => {},
      listProjects: async () => [],
      listTranscript: async () => [],
      sendPrompt: async () => ({ turnId: "t-1" }),
      runTurnAndWait: async () => ({ turnId: "t-q", status: "completed" }),
      cancelTurn: async () => {},
      isSessionRunning: () => false,
      waitForSessionIdle: async () => ({ settled: true, status: "idle" }),
      emitEvent: () => {},
    });

    // Rejected due to permission ceiling — must release the single concurrency slot!
    const denied = await service.handleToolCall(
      "delegate_task",
      { role: "fixer", task: "Attempt escalation", permissionMode: "full-access" },
      parent.id,
    );
    expect(denied.isError).toBe(true);
    expect(denied.content[0]?.text).toContain("Permission ceiling exceeded");

    // Subsequent valid delegation with maxConcurrentWorkers=1 must succeed (no leaked reservation)
    const allowed = await service.handleToolCall(
      "delegate_task",
      { role: "explorer", task: "Valid read-only scan", permissionMode: "ask", mode: "wait" },
      parent.id,
    );
    expect(allowed.isError).toBeUndefined();
  });

  it("reaps orphaned timed-out mode='wait' children when parent turn settles while preserving explicit mode='async' children", async () => {
    const parent = makeSession({
      id: "parent-reap",
      permissionMode: "full-access",
      mode: "agent",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    const running = new Set<string>();
    const cancelledChildIds: string[] = [];
    const wakeMessages: Array<{ sessionId: string; text: string }> = [];
    const pendingChildren = new Map<
      string,
      (res: { turnId: string; status: "completed" | "cancelled" | "error" }) => void
    >();

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c-reap", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        const s = makeSession({
          id: `worker-reap-${sessions.size}`,
          projectId: parent.projectId,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async (input) => {
        const s = sessions.get(input.sessionId);
        if (s) {
          s.workerStatus = input.status;
          s.workerSummary = input.summary ?? s.workerSummary;
        }
      },
      listProjects: async () => [],
      listTranscript: async () => [],
      sendPrompt: async (input) => {
        wakeMessages.push({ sessionId: input.sessionId, text: input.text });
        return { turnId: "wake-reap" };
      },
      runTurnAndWait: async (input) => {
        running.add(input.sessionId);
        return await new Promise((resolve) => {
          pendingChildren.set(input.sessionId, (res) => {
            running.delete(input.sessionId);
            resolve(res);
          });
        });
      },
      cancelTurn: async (sessionId) => {
        cancelledChildIds.push(sessionId);
        pendingChildren.get(sessionId)?.({ turnId: "t-c", status: "cancelled" });
      },
      isSessionRunning: (id) => running.has(id),
      waitForSessionIdle: async () => ({ settled: false, status: "running" }),
      emitEvent: () => {},
    });

    // 1. Launch a default synchronous (mode="wait") worker with short wait slice -> waitTimedOut: true
    const syncRes = await service.handleToolCall(
      "delegate_task",
      { role: "sync-explorer", task: "Slow scan", mode: "wait", timeoutMs: 500 },
      parent.id,
    );
    const syncData = JSON.parse(syncRes.content[0]?.text ?? "{}") as {
      childSessionId: string;
      waitTimedOut: boolean;
    };
    expect(syncData.waitTimedOut).toBe(true);
    expect(sessions.get(syncData.childSessionId)?.workerStatus).toBe("running");

    // 2. Launch an explicit mode="async" background worker
    const asyncRes = await service.handleToolCall(
      "delegate_task",
      { role: "bg-worker", task: "Background audit", mode: "async" },
      parent.id,
    );
    const asyncData = JSON.parse(asyncRes.content[0]?.text ?? "{}") as {
      childSessionId: string;
    };
    expect(sessions.get(asyncData.childSessionId)?.workerStatus).toBe("running");

    // 3. Parent turn finishes without calling session_wait on the timed-out sync worker
    await service.handleSessionTurnSettled({
      sessionId: parent.id,
      turnId: "parent-turn-1",
      status: "completed",
      replyPreview: "Done directly",
    });

    // Timed-out mode="wait" orphan must be cancelled & marked cancelled, without waking parent
    expect(cancelledChildIds).toEqual([syncData.childSessionId]);
    expect(sessions.get(syncData.childSessionId)?.workerStatus).toBe("cancelled");
    expect(service.isChildTaskRunning(syncData.childSessionId)).toBe(false);

    // Explicit mode="async" worker must still be running untouched
    expect(sessions.get(asyncData.childSessionId)?.workerStatus).toBe("running");
    expect(service.isChildTaskRunning(asyncData.childSessionId)).toBe(true);
    expect(wakeMessages).toHaveLength(0);

    // 4. Externally interrupting the async worker via session_interrupt must NOT trigger a ghost parent wakeup
    const interruptRes = await service.handleToolCall(
      "session_interrupt",
      { sessionId: asyncData.childSessionId },
      parent.id,
    );
    expect(interruptRes.isError).toBeUndefined();
    await new Promise((r) => setTimeout(r, 40));
    expect(sessions.get(asyncData.childSessionId)?.workerStatus).toBe("cancelled");
    expect(wakeMessages).toHaveLength(0);
  });

  it("cancels timed-out mode='wait' children when parent turn is cancelled", async () => {
    const parent = makeSession({
      id: "parent-cancel-timeout",
      permissionMode: "full-access",
      mode: "agent",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    const cancelledChildIds: string[] = [];
    const pendingChildren = new Map<
      string,
      (res: { turnId: string; status: "completed" | "cancelled" | "error" }) => void
    >();

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c-ct", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        const s = makeSession({
          id: `worker-ct-${sessions.size}`,
          projectId: parent.projectId,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async (input) => {
        const s = sessions.get(input.sessionId);
        if (s) s.workerStatus = input.status;
      },
      listProjects: async () => [],
      listTranscript: async () => [],
      sendPrompt: async () => ({ turnId: "t-wake" }),
      runTurnAndWait: async (input) =>
        await new Promise((resolve) => {
          pendingChildren.set(input.sessionId, resolve);
        }),
      cancelTurn: async (sessionId) => {
        cancelledChildIds.push(sessionId);
        pendingChildren.get(sessionId)?.({ turnId: "t", status: "cancelled" });
      },
      isSessionRunning: (id) => pendingChildren.has(id),
      waitForSessionIdle: async () => ({ settled: false, status: "running" }),
      emitEvent: () => {},
    });

    const res = await service.handleToolCall(
      "delegate_task",
      { role: "explorer", task: "Long running scan", mode: "wait", timeoutMs: 500 },
      parent.id,
    );
    const data = JSON.parse(res.content[0]?.text ?? "{}") as {
      childSessionId: string;
      waitTimedOut: boolean;
    };
    expect(data.waitTimedOut).toBe(true);

    // Even after the 500ms wait slice timed out, cancelling the parent must still cancel the child
    await service.cancelWaitingTasksForParent(parent.id);
    expect(cancelledChildIds).toEqual([data.childSessionId]);
    expect(sessions.get(data.childSessionId)?.workerStatus).toBe("cancelled");
  });

  it("awaits ALL timed-out mode='wait' children in awaitPendingSyncChildrenForParent barrier and returns consolidated synthesis prompt without ghost wakeups", async () => {
    const parent = makeSession({
      id: "parent-barrier",
      permissionMode: "full-access",
      mode: "agent",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    const transcripts = new Map<string, TranscriptBlock[]>();
    const wakeMessages: Array<{ sessionId: string; text: string }> = [];
    const pendingChildren = new Map<
      string,
      (res: { turnId: string; status: "completed" | "cancelled" | "error" }) => void
    >();

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c-b", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        const s = makeSession({
          id: `worker-bar-${sessions.size}`,
          projectId: parent.projectId,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async (input) => {
        const s = sessions.get(input.sessionId);
        if (s) {
          s.workerStatus = input.status;
          s.workerSummary = input.summary ?? s.workerSummary;
        }
      },
      listProjects: async () => [],
      listTranscript: async (sessionId) => transcripts.get(sessionId) ?? [],
      sendPrompt: async (input) => {
        wakeMessages.push({ sessionId: input.sessionId, text: input.text });
        return { turnId: "wake-bar" };
      },
      runTurnAndWait: async (input) =>
        await new Promise((resolve) => {
          pendingChildren.set(input.sessionId, resolve);
        }),
      cancelTurn: async () => {},
      isSessionRunning: (id) => pendingChildren.has(id),
      waitForSessionIdle: async () => ({ settled: false, status: "running" }),
      emitEvent: () => {},
    });

    // Launch two parallel mode="wait" tasks with short wait slices -> both return waitTimedOut=true
    const [r1, r2] = await Promise.all([
      service.handleToolCall(
        "delegate_task",
        { role: "frontend", task: "Inspect UI", mode: "wait", timeoutMs: 500 },
        parent.id,
      ),
      service.handleToolCall(
        "delegate_task",
        { role: "backend", task: "Inspect API", mode: "wait", timeoutMs: 500 },
        parent.id,
      ),
    ]);
    const d1 = JSON.parse(r1.content[0]?.text ?? "{}") as {
      childSessionId: string;
      waitTimedOut: boolean;
    };
    const d2 = JSON.parse(r2.content[0]?.text ?? "{}") as {
      childSessionId: string;
      waitTimedOut: boolean;
    };
    expect(d1.waitTimedOut).toBe(true);
    expect(d2.waitTimedOut).toBe(true);
    expect(service.hasPendingSyncChildrenForParent(parent.id)).toBe(true);

    // Engine barrier starts waiting BEFORE both children finish
    let barrierSettled = false;
    const barrierPromise = service.awaitPendingSyncChildrenForParent(parent.id).then((res) => {
      barrierSettled = true;
      return res;
    });

    // Finish child 1 only -> barrier MUST still be waiting for child 2!
    transcripts.set(d1.childSessionId, [
      {
        id: "b-1",
        sessionId: d1.childSessionId,
        turnId: "t-1",
        seq: 1,
        role: "assistant",
        kind: "text",
        payload: { text: "UI analysis complete." },
        createdAt: Date.now(),
      },
    ]);
    pendingChildren.get(d1.childSessionId)?.({ turnId: "t-1", status: "completed" });
    await new Promise((r) => setTimeout(r, 40));
    expect(barrierSettled).toBe(false);

    // Finish child 2 -> barrier resolves with BOTH results consolidated!
    transcripts.set(d2.childSessionId, [
      {
        id: "b-2",
        sessionId: d2.childSessionId,
        turnId: "t-2",
        seq: 1,
        role: "assistant",
        kind: "text",
        payload: { text: "API analysis complete." },
        createdAt: Date.now(),
      },
    ]);
    pendingChildren.get(d2.childSessionId)?.({ turnId: "t-2", status: "completed" });

    const barrierResult = await barrierPromise;
    expect(barrierResult).not.toBeNull();
    expect(barrierResult?.count).toBe(2);
    expect(barrierResult?.summaryPrompt).toContain("UI analysis complete.");
    expect(barrierResult?.summaryPrompt).toContain("API analysis complete.");
    expect(service.hasPendingSyncChildrenForParent(parent.id)).toBe(false);
    // No post-hoc async wakeup should have fired
    expect(wakeMessages).toHaveLength(0);
  });

  it("propagates parentSessionId, workerRole, and workerTask when delegating with isolation='worktree'", async () => {
    const parent = makeSession({
      id: "parent-wt",
      projectId: "proj-wt",
      permissionMode: "full-access",
      mode: "agent",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    const capturedWtInput: Array<Record<string, unknown>> = [];
    const statusUpdates: Array<{ sessionId: string; status: string }> = [];

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c-wt", projectId: input.projectId }),
      spawnWorkerSession: async () => makeSession({ id: "unused" }),
      createWorktreeSession: async (input) => {
        capturedWtInput.push(input as unknown as Record<string, unknown>);
        const s = makeSession({
          id: "wt-child-1",
          projectId: input.projectId,
          title: input.sessionTitle ?? "WT Child",
          worktreePath: "/tmp/wt-1",
          worktreeBranch: "wt/branch-1",
          parentSessionId: input.parentSessionId ?? null,
          workerRole: input.workerRole ?? null,
          workerTask: input.workerTask ?? null,
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return { session: s, isDirty: false };
      },
      updateWorkerStatus: async (input) => {
        statusUpdates.push({ sessionId: input.sessionId, status: input.status });
      },
      listProjects: async () => [
        {
          id: "proj-wt",
          name: "Demo",
          rootPath: "/repo",
          roots: [{ path: "/repo", isPrimary: true }],
          instructionsEnabled: true,
          pinned: false,
          archived: false,
          remoteHostId: null,
          remotePath: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      listTranscript: async () => [],
      sendPrompt: async () => ({ turnId: "t" }),
      runTurnAndWait: async () => ({ turnId: "t-wt", status: "completed" }),
      cancelTurn: async () => {},
      isSessionRunning: () => false,
      waitForSessionIdle: async () => ({ settled: true }),
      emitEvent: () => {},
    });

    const out = await service.handleToolCall(
      "delegate_task",
      {
        role: "refactor",
        task: "Refactor module in worktree",
        isolation: "worktree",
        mode: "wait",
      },
      parent.id,
    );
    expect(out.isError).toBeUndefined();
    expect(capturedWtInput[0]).toMatchObject({
      parentSessionId: parent.id,
      workerRole: "refactor",
      workerTask: "Refactor module in worktree",
    });
    expect(statusUpdates.map((u) => u.status)).toEqual(["running", "completed"]);
  });

  it("launches all subtasks in delegate_task({ tasks: [...] }) concurrently in true parallel and returns all results together", async () => {
    const parent = makeSession({
      id: "parent-batch",
      permissionMode: "full-access",
      mode: "agent",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    const transcripts = new Map<string, TranscriptBlock[]>();
    const wakeMessages: Array<{ sessionId: string; text: string }> = [];
    const startedAtByChild: number[] = [];
    let workerSeq = 0;

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c-batch", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        workerSeq += 1;
        const s = makeSession({
          id: `batch-worker-${workerSeq}`,
          projectId: parent.projectId,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async (input) => {
        const s = sessions.get(input.sessionId);
        if (s) s.workerStatus = input.status;
      },
      listProjects: async () => [],
      listTranscript: async (sessionId) => transcripts.get(sessionId) ?? [],
      sendPrompt: async (input) => {
        wakeMessages.push({ sessionId: input.sessionId, text: input.text });
        return { turnId: "wake" };
      },
      runTurnAndWait: async (input) => {
        startedAtByChild.push(Date.now());
        await new Promise((resolve) => setTimeout(resolve, 180));
        transcripts.set(input.sessionId, [
          {
            id: `blk-${input.sessionId}`,
            sessionId: input.sessionId,
            turnId: `turn-${input.sessionId}`,
            seq: 1,
            role: "assistant",
            kind: "text",
            payload: { text: `Done:${input.text}` },
            createdAt: Date.now(),
          },
        ]);
        return { turnId: `turn-${input.sessionId}`, status: "completed" };
      },
      cancelTurn: async () => {},
      isSessionRunning: () => false,
      waitForSessionIdle: async () => ({ settled: true }),
      emitEvent: () => {},
    });

    const t0 = Date.now();
    const res = await service.handleToolCall(
      "delegate_task",
      {
        mode: "wait",
        tasks: [
          { role: "frontend", title: "Frontend Scan", task: "scan-fe" },
          { role: "backend", title: "Backend Scan", task: "scan-be" },
          { role: "tests", title: "Test Scan", task: "scan-test" },
        ],
      },
      parent.id,
    );
    const elapsedMs = Date.now() - t0;

    expect(res.isError).toBeUndefined();
    const payload = JSON.parse(res.content[0]?.text ?? "{}") as {
      batch: boolean;
      totalCount: number;
      completedCount: number;
      runningCount: number;
      waitTimedOut: boolean;
      results: Array<{ status: string; title: string; summary: string | null }>;
    };
    expect(payload.batch).toBe(true);
    expect(payload.totalCount).toBe(3);
    expect(payload.completedCount).toBe(3);
    expect(payload.runningCount).toBe(0);
    expect(payload.waitTimedOut).toBe(false);
    expect(payload.results.map((r) => r.summary)).toEqual([
      "Done:scan-fe",
      "Done:scan-be",
      "Done:scan-test",
    ]);

    // Prove true parallelism: all 3 started within ~100ms of each other and total wall time < 3x serial (540ms)
    expect(startedAtByChild).toHaveLength(3);
    const spreadMs = Math.max(...startedAtByChild) - Math.min(...startedAtByChild);
    expect(spreadMs).toBeLessThan(100);
    expect(elapsedMs).toBeLessThan(450);

    expect(service.hasPendingSyncChildrenForParent(parent.id)).toBe(false);
    expect(wakeMessages).toHaveLength(0);
  });

  it("tracks in-flight sync reservations and enforces maxWaitMs safety deadline in awaitPendingSyncChildrenForParent", async () => {
    const parent = makeSession({
      id: "parent-barrier-guard",
      permissionMode: "full-access",
      mode: "agent",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    let releaseSpawn!: () => void;
    let releaseTurn!: () => void;

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c-guard", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        await new Promise<void>((resolve) => {
          releaseSpawn = resolve;
        });
        const s = makeSession({
          id: "guard-worker-1",
          projectId: parent.projectId,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async () => {},
      listProjects: async () => [],
      listTranscript: async () => [],
      sendPrompt: async () => ({ turnId: "t" }),
      runTurnAndWait: async () => {
        await new Promise<void>((resolve) => {
          releaseTurn = resolve;
        });
        return { turnId: "t-guard", status: "completed" };
      },
      cancelTurn: async () => {},
      isSessionRunning: () => true,
      waitForSessionIdle: async () => ({ settled: false }),
      emitEvent: () => {},
    });

    // Start delegate_task while spawnWorkerSession is still paused (in-flight reservation window)
    const delegatePromise = service.handleToolCall(
      "delegate_task",
      { role: "slow", task: "Long task", mode: "wait", timeoutMs: 500 },
      parent.id,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(service.hasPendingSyncChildrenForParent(parent.id)).toBe(true);

    // Release spawn so the child registers and enters running turn, then test barrier maxWaitMs cutoff
    releaseSpawn();
    await new Promise((r) => setTimeout(r, 30));
    const barrier = await service.awaitPendingSyncChildrenForParent(parent.id, { maxWaitMs: 80 });
    expect(barrier).not.toBeNull();
    expect(barrier?.timedOut).toBe(true);
    expect(barrier?.summaryPrompt).toContain("BARRIER TIMEOUT");

    releaseTurn();
    await delegatePromise;
  });

  it("cancels both in-flight spawning siblings (Window A) and running siblings when parent stops mid-batch", async () => {
    const parent = makeSession({
      id: "parent-batch-cancel-a",
      permissionMode: "full-access",
      mode: "agent",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    const statusUpdates: Array<{ sessionId: string; status: string }> = [];
    const cancelledChildIds: string[] = [];
    const startedRunTurnIds: string[] = [];
    let releaseSlowSpawn!: () => void;
    let releaseFastTurn!: () => void;
    let workerSeq = 0;

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c-bc", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        workerSeq += 1;
        const idx = workerSeq;
        if (idx === 2) {
          // Simulate slow async worktree/worker creation still in progress when parent cancels
          await new Promise<void>((resolve) => {
            releaseSlowSpawn = resolve;
          });
        }
        const s = makeSession({
          id: `batch-cancel-w-${idx}`,
          projectId: parent.projectId,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async (input) => {
        statusUpdates.push({ sessionId: input.sessionId, status: input.status });
        const s = sessions.get(input.sessionId);
        if (s) s.workerStatus = input.status;
      },
      listProjects: async () => [],
      listTranscript: async () => [],
      sendPrompt: async () => ({ turnId: "t" }),
      runTurnAndWait: async (input) => {
        startedRunTurnIds.push(input.sessionId);
        await new Promise<void>((resolve) => {
          releaseFastTurn = resolve;
        });
        return { turnId: `turn-${input.sessionId}`, status: "cancelled" };
      },
      cancelTurn: async (sessionId) => {
        cancelledChildIds.push(sessionId);
        releaseFastTurn?.();
      },
      isSessionRunning: () => false,
      waitForSessionIdle: async () => ({ settled: true }),
      emitEvent: () => {},
    });

    const batchPromise = service.handleToolCall(
      "delegate_task",
      {
        mode: "wait",
        tasks: [
          { role: "fast", title: "Fast Child", task: "fast-work" },
          { role: "slow-spawn", title: "Slow Spawn Child", task: "slow-spawn-work" },
        ],
      },
      parent.id,
    );

    // Wait until fast child has entered runTurnAndWait while slow child is still spawning
    await new Promise((r) => setTimeout(r, 30));
    expect(startedRunTurnIds).toEqual(["batch-cancel-w-1"]);

    // User clicks Stop on parent session right in the middle of Window A
    await service.cancelWaitingTasksForParent(parent.id);
    // Now slow child finishes spawnWorkerSession after parent already cancelled
    releaseSlowSpawn();

    const res = await batchPromise;
    expect(res.isError).toBeUndefined();
    const payload = JSON.parse(res.content[0]?.text ?? "{}") as {
      batch: boolean;
      cancelledCount: number;
      runningCount: number;
    };
    expect(payload.batch).toBe(true);
    expect(payload.runningCount).toBe(0);
    expect(payload.cancelledCount).toBe(2);

    // Fast child was cancelled via cancelTurn; slow-spawn child NEVER entered runTurnAndWait!
    expect(cancelledChildIds).toContain("batch-cancel-w-1");
    expect(startedRunTurnIds).toEqual(["batch-cancel-w-1"]);
    expect(sessions.get("batch-cancel-w-1")?.workerStatus).toBe("cancelled");
    expect(sessions.get("batch-cancel-w-2")?.workerStatus).toBe("cancelled");
    expect(service.hasPendingSyncChildrenForParent(parent.id)).toBe(false);
    expect(
      statusUpdates.some((u) => u.sessionId === "batch-cancel-w-2" && u.status === "cancelled"),
    ).toBe(true);
  });

  it("persists cancelled workerStatus before slow cancelTurn and emits workers_updated on MCP signal abort", async () => {
    const parent = makeSession({
      id: "parent-batch-abort",
      permissionMode: "full-access",
      mode: "agent",
    });
    const sessions = new Map<string, Session>([[parent.id, parent]]);
    const events: string[] = [];
    const emittedEvents: string[] = [];
    const turnResolvers: Array<() => void> = [];
    let seq = 0;

    const service = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({ maxConcurrentWorkers: 4 }),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => makeSession({ id: "c-ab", projectId: input.projectId }),
      spawnWorkerSession: async (input) => {
        seq += 1;
        const s = makeSession({
          id: `abort-w-${seq}`,
          projectId: parent.projectId,
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          workerStatus: "idle",
        });
        sessions.set(s.id, s);
        return s;
      },
      updateWorkerStatus: async (input) => {
        if (input.status === "cancelled") {
          events.push(`status:${input.sessionId}:cancelled`);
        }
        const s = sessions.get(input.sessionId);
        if (s) s.workerStatus = input.status;
      },
      listProjects: async () => [],
      listTranscript: async () => [],
      sendPrompt: async () => ({ turnId: "t" }),
      runTurnAndWait: async () => {
        await new Promise<void>((resolve) => {
          turnResolvers.push(resolve);
        });
        return { turnId: "t", status: "cancelled" };
      },
      cancelTurn: async (sessionId) => {
        await new Promise((r) => setTimeout(r, 80));
        events.push(`cancelTurn:${sessionId}:done`);
        for (const resolve of turnResolvers) resolve();
      },
      isSessionRunning: () => false,
      waitForSessionIdle: async () => ({ settled: true }),
      emitEvent: (ev) => {
        emittedEvents.push(ev.type);
      },
    });

    const ac = new AbortController();
    const batchPromise = service.handleToolCall(
      "delegate_task",
      {
        mode: "wait",
        tasks: [
          { role: "r1", title: "W1", task: "t1" },
          { role: "r2", title: "W2", task: "t2" },
        ],
      },
      parent.id,
      ac.signal,
    );

    await new Promise((r) => setTimeout(r, 30));
    emittedEvents.length = 0;
    ac.abort();

    const res = await batchPromise;
    expect(res.isError).toBeUndefined();
    const payload = JSON.parse(res.content[0]?.text ?? "{}") as {
      cancelledCount: number;
      runningCount: number;
    };
    expect(payload.cancelledCount).toBe(2);
    expect(payload.runningCount).toBe(0);

    // Status persistence MUST precede slow cancelTurn completion for both children
    expect(events.indexOf("status:abort-w-1:cancelled")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("status:abort-w-1:cancelled")).toBeLessThan(
      events.indexOf("cancelTurn:abort-w-1:done"),
    );
    expect(emittedEvents).toContain("workers_updated");
  });
});
