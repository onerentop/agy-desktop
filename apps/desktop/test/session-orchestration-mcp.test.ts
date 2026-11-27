import { AppConfigSchema, type Session, type TranscriptBlock } from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BuiltInBrowserMcpServer } from "../electron/main/builtInBrowserMcp.ts";
import type { PreviewBrowserController } from "../electron/main/previewView.ts";
import {
  assertTargetWithinCallerLimits,
  McpSessionTokenRegistry,
  resolveDelegatedModes,
  SessionOrchestrationMcpService,
} from "../electron/main/sessionOrchestrationMcp.ts";
import { formatWorkerDisplayName } from "../src/features/work-panel/workerInspectorUtils.ts";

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
    expect(tools).toHaveLength(21);

    // Delegate two parallel async workers
    const d1 = await callRpc(2, "tools/call", {
      name: "delegate_task",
      arguments: { role: "frontend", task: "Build login page" },
    });
    const d2 = await callRpc(3, "tools/call", {
      name: "delegate_task",
      arguments: { role: "backend", task: "Build auth API" },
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
});
