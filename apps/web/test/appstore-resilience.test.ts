import type {
  PendingAskRequest,
  PendingPermissionRequest,
  ReviewStatusResult,
  Session,
} from "@agy-desktop/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppErrorBoundary } from "../src/components/AppErrorBoundary.tsx";
import { evaluateAutoScrollPin } from "../src/features/chat/autoScrollUtils.ts";
import { computePromptCacheStatus } from "../src/features/composer/promptCacheClock.ts";
import { createEmptySessionTelemetry } from "../src/lib/contextUsageMetrics.ts";
import { useAppStore } from "../src/stores/appStore.ts";

function makeSession(id: string): Session {
  return {
    id,
    projectId: null,
    title: `Session ${id}`,
    titleSource: "auto",
    mode: "agent",
    permissionMode: "ask",
    modelId: null,
    thoughtLevel: null,
    pinned: false,
    archived: false,
    fastMode: false,
    isScheduled: false,
    scheduledTaskId: null,
    parentSessionId: null,
    workerRole: null,
    workerStatus: null,
    worktreePath: null,
    worktreeBranch: null,
    worktreeBaseBranch: null,
    worktreeStatus: null,
    customModeId: null,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

function installMockDomAndBridge(overrides?: Record<string, unknown>) {
  const noopAsyncArray = vi.fn().mockResolvedValue([]);
  const noopAsyncNull = vi.fn().mockResolvedValue(null);
  const emptyTranscript = {
    turns: [],
    blocks: [],
    hasMoreBlocks: false,
    totalBlockCount: 0,
    oldestBlockSeq: null,
    planApprovals: [],
    pendingPermissions: [],
    pendingAsks: [],
    queuedPrompts: [],
  };

  const agyDesktop = {
    config: {
      get: vi.fn().mockResolvedValue(useAppStore.getState().config),
      update: vi.fn().mockResolvedValue(useAppStore.getState().config),
      setTheme: vi.fn().mockResolvedValue(undefined),
    },
    auth: {
      getStatus: vi.fn().mockResolvedValue({ authenticated: true, method: "oauth-personal" }),
      getBinaryStatus: vi.fn().mockResolvedValue({ found: true, path: "/bin/agy", version: "1.0" }),
      getQuotaStatus: noopAsyncNull,
    },
    projects: {
      list: noopAsyncArray,
    },
    sessions: {
      list: noopAsyncArray,
      getTranscript: vi.fn().mockResolvedValue(emptyTranscript),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    agent: {
      preattachSession: vi.fn().mockResolvedValue(undefined),
      respondPermission: vi.fn().mockResolvedValue(undefined),
      respondAsk: vi.fn().mockResolvedValue(undefined),
    },
    review: { status: noopAsyncNull },
    worktree: { status: noopAsyncNull },
    orchestrator: {
      listWorkers: noopAsyncArray,
      getWorkerMetrics: noopAsyncArray,
    },
    context: { listCheckpoints: noopAsyncArray },
    skills: { list: noopAsyncArray },
    subagents: { list: noopAsyncArray },
    mcp: { list: noopAsyncArray },
    plugins: {
      list: noopAsyncArray,
      listCatalog: noopAsyncArray,
      listReviews: noopAsyncArray,
    },
    scheduled: {
      list: noopAsyncArray,
      listRuns: noopAsyncArray,
    },
    profiles: { list: noopAsyncArray },
    notifications: { list: noopAsyncArray },
    modes: { list: noopAsyncArray },
    modeRun: { get: noopAsyncNull },
    todos: { list: noopAsyncArray },
    bg: { list: noopAsyncArray },
    artifacts: { list: noopAsyncArray },
    localApps: { list: noopAsyncArray },
    remoteHosts: { list: noopAsyncArray },
    computer: { getPolicyState: noopAsyncNull },
    ...overrides,
  };

  const styleMap = new Map<string, string>();
  const mockDoc = {
    documentElement: {
      classList: { toggle: vi.fn() },
      dataset: {} as Record<string, string>,
      style: {
        setProperty: vi.fn((k: string, v: string) => styleMap.set(k, v)),
        removeProperty: vi.fn((k: string) => styleMap.delete(k)),
      },
    },
  };

  const mockWin = {
    agyDesktop,
    matchMedia: vi.fn().mockReturnValue({ matches: true }),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };

  Object.defineProperty(globalThis, "window", {
    value: mockWin,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "document", {
    value: mockDoc,
    configurable: true,
    writable: true,
  });

  return agyDesktop;
}

const initialSnapshot = useAppStore.getState();

describe("appStore resilience & cleanup", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useAppStore.setState(initialSnapshot, true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("deleteSession cleans all sessionId-keyed records, pending stream deltas, and repairs navHistory", async () => {
    const s1 = makeSession("s1");
    const s2 = makeSession("s2");
    const s3 = makeSession("s3");
    const bridge = installMockDomAndBridge();
    bridge.sessions.list = vi.fn().mockResolvedValue([s1, s3]);

    const askReq: PendingAskRequest = {
      requestId: "ask-1",
      sessionId: "s2",
      question: "Proceed?",
      multiSelect: false,
      allowCustom: true,
      options: [{ id: "yes", label: "Yes" }],
    };
    const permReq: PendingPermissionRequest = {
      requestId: "perm-1",
      sessionId: "s2",
      toolCallId: "tc-1",
      title: "Run shell",
      kind: "execute",
      options: [],
    };

    useAppStore.setState({
      sessions: [s1, s2, s3],
      activeSessionId: "s3",
      navHistory: [{ sessionId: "s1" }, { sessionId: "s2" }, { sessionId: "s3" }],
      navIndex: 2,
      runningSessions: { s2: true, s3: false },
      turnStartedAtBySession: { s2: 12345 },
      runtimeStatusBySession: { s2: { status: "waiting_model" } },
      streamingTextBySession: { s2: "hello" },
      streamingThinkingBySession: { s2: "thinking..." },
      streamingToolsBySession: {
        s2: [{ toolCallId: "t1", title: "Read", kind: "read", status: "completed" }],
      },
      streamingTimelineBySession: { s2: [{ kind: "thinking", id: "live-0", text: "t" }] },
      telemetryBySession: { s2: createEmptySessionTelemetry() },
      queuedPromptsBySession: { s2: [{ id: "q1", text: "next", createdAt: 1 }] },
      pendingPermissionsBySession: { s2: [permReq] },
      pendingAsksBySession: { s2: [askReq] },
      askDraftsByRequestId: { "ask-1": { selected: ["yes"], customText: "", useCustom: false } },
      todoStepsBySession: { s2: [{ id: "1", title: "Step", status: "pending" }] },
      workersByParent: { s2: [makeSession("w1")] },
      workerMetricsByParent: { s2: [] },
      workPanelBySession: {
        s2: {
          open: true,
          activeTab: "files",
          selectedFile: "a.ts",
          previewUrl: "",
          maximized: false,
        },
      },
      draftsBySession: { s2: { text: "draft", attachments: [] } },
      inputHistoryBySession: { s2: ["prev cmd"] },
      modeRunBySession: { s2: null },
      todosBySession: { s2: [] },
      bgTasksBySession: { s2: [] },
      artifactsBySession: { s2: [] },
    });

    // Queue an unflushed streaming delta for s2 right before deletion
    useAppStore.getState().handleAgentEvent({
      type: "text_delta",
      sessionId: "s2",
      delta: "buffered-after-delete",
    });

    await useAppStore.getState().deleteSession("s2");

    // Advance timers so any scheduled stream flush would fire if not cancelled/deleted
    vi.advanceTimersByTime(50);

    const state = useAppStore.getState();
    expect("s2" in state.runningSessions).toBe(false);
    expect("s2" in state.turnStartedAtBySession).toBe(false);
    expect("s2" in state.runtimeStatusBySession).toBe(false);
    expect("s2" in state.streamingTextBySession).toBe(false);
    expect("s2" in state.streamingThinkingBySession).toBe(false);
    expect("s2" in state.streamingToolsBySession).toBe(false);
    expect("s2" in state.streamingTimelineBySession).toBe(false);
    expect("s2" in state.telemetryBySession).toBe(false);
    expect("s2" in state.queuedPromptsBySession).toBe(false);
    expect("s2" in state.pendingPermissionsBySession).toBe(false);
    expect("s2" in state.pendingAsksBySession).toBe(false);
    expect("ask-1" in state.askDraftsByRequestId).toBe(false);
    expect("s2" in state.todoStepsBySession).toBe(false);
    expect("s2" in state.workersByParent).toBe(false);
    expect("s2" in state.workerMetricsByParent).toBe(false);
    expect("s2" in state.workPanelBySession).toBe(false);
    expect("s2" in state.draftsBySession).toBe(false);
    expect("s2" in state.inputHistoryBySession).toBe(false);
    expect("s2" in state.modeRunBySession).toBe(false);
    expect("s2" in state.todosBySession).toBe(false);
    expect("s2" in state.bgTasksBySession).toBe(false);
    expect("s2" in state.artifactsBySession).toBe(false);

    // navHistory filtered out s2 and adjusted navIndex to still point at s3
    expect(state.navHistory).toEqual([{ sessionId: "s1" }, { sessionId: "s3" }]);
    expect(state.navIndex).toBe(1);
    expect(state.navHistory[state.navIndex]?.sessionId).toBe("s3");
  });

  it("caps navHistory at 100 entries when selecting many sessions", async () => {
    installMockDomAndBridge();
    for (let i = 1; i <= 125; i += 1) {
      await useAppStore.getState().selectSession(`sess-${i}`);
    }
    const state = useAppStore.getState();
    expect(state.navHistory.length).toBe(100);
    expect(state.navIndex).toBe(99);
    expect(state.navHistory[99]?.sessionId).toBe("sess-125");
    expect(state.navHistory[0]?.sessionId).toBe("sess-26");
  });

  it("respondPermission restores removed permission item and shows error toast on IPC failure", async () => {
    const bridge = installMockDomAndBridge();
    bridge.agent.respondPermission = vi.fn().mockRejectedValue(new Error("IPC channel closed"));

    const p1: PendingPermissionRequest = {
      requestId: "perm-1",
      sessionId: "s1",
      toolCallId: "tc-1",
      title: "Edit file",
      kind: "edit",
      options: [],
    };
    const p2: PendingPermissionRequest = {
      requestId: "perm-2",
      sessionId: "s1",
      toolCallId: "tc-2",
      title: "Run cmd",
      kind: "execute",
      options: [],
    };

    useAppStore.setState({
      pendingPermissionsBySession: { s1: [p1, p2] },
      toasts: [],
    });

    await useAppStore.getState().respondPermission("s1", "perm-1", "allow_once");

    const state = useAppStore.getState();
    expect(state.pendingPermissionsBySession.s1?.map((r) => r.requestId)).toEqual([
      "perm-1",
      "perm-2",
    ]);
    expect(
      state.toasts.some((t) => t.kind === "error" && t.text.includes("IPC channel closed")),
    ).toBe(true);
  });

  it("respondAsk restores removed ask item and draft and shows error toast on IPC failure", async () => {
    const bridge = installMockDomAndBridge();
    bridge.agent.respondAsk = vi.fn().mockRejectedValue(new Error("Agent disconnected"));

    const a1: PendingAskRequest = {
      requestId: "ask-1",
      sessionId: "s1",
      question: "Choose mode",
      multiSelect: false,
      allowCustom: false,
      options: [{ id: "fast", label: "Fast" }],
    };
    const a2: PendingAskRequest = {
      requestId: "ask-2",
      sessionId: "s1",
      question: "Confirm?",
      multiSelect: false,
      allowCustom: false,
      options: [{ id: "ok", label: "OK" }],
    };

    useAppStore.setState({
      pendingAsksBySession: { s1: [a1, a2] },
      askDraftsByRequestId: {
        "ask-1": { selected: ["fast"], customText: "", useCustom: false },
      },
      toasts: [],
    });

    await useAppStore.getState().respondAsk("s1", "ask-1", ["fast"]);

    const state = useAppStore.getState();
    expect(state.pendingAsksBySession.s1?.map((r) => r.requestId)).toEqual(["ask-1", "ask-2"]);
    expect(state.askDraftsByRequestId["ask-1"]?.selected).toEqual(["fast"]);
    expect(
      state.toasts.some((t) => t.kind === "error" && t.text.includes("Agent disconnected")),
    ).toBe(true);
  });

  it("bootstrap handles top-level Promise.all failure and binaryStatus rejection without unhandled rejection", async () => {
    const bridge = installMockDomAndBridge();
    bridge.config.get = vi.fn().mockRejectedValue(new Error("DB corrupt"));

    await expect(useAppStore.getState().bootstrap()).resolves.toBeUndefined();
    expect(useAppStore.getState().initialized).toBe(true);
    expect(
      useAppStore
        .getState()
        .toasts.some((t) => t.kind === "error" && t.text.includes("DB corrupt")),
    ).toBe(true);

    // Also verify background getBinaryStatus rejection is caught cleanly
    useAppStore.setState(initialSnapshot, true);
    const bridge2 = installMockDomAndBridge();
    bridge2.auth.getBinaryStatus = vi.fn().mockRejectedValue(new Error("Binary probe failed"));

    await expect(useAppStore.getState().bootstrap()).resolves.toBeUndefined();
    await Promise.resolve();
    expect(
      useAppStore
        .getState()
        .toasts.some((t) => t.kind === "error" && t.text.includes("Binary probe failed")),
    ).toBe(true);
  });

  it("jumpToSessionBlock cancels prior highlight timer so rapid jumps do not prematurely clear highlight", async () => {
    installMockDomAndBridge();

    await useAppStore.getState().jumpToSessionBlock("s1", "block-A");
    expect(useAppStore.getState().highlightBlockId).toBe("block-A");

    // 2000ms later, jump again to block-B (within the 2600ms window of block-A)
    vi.advanceTimersByTime(2000);
    await useAppStore.getState().jumpToSessionBlock("s1", "block-B");
    expect(useAppStore.getState().highlightBlockId).toBe("block-B");

    // 700ms later (2700ms since block-A, only 700ms since block-B): block-B must STILL be highlighted
    vi.advanceTimersByTime(700);
    expect(useAppStore.getState().highlightBlockId).toBe("block-B");

    // After full 2600ms from block-B, highlight clears
    vi.advanceTimersByTime(1900);
    expect(useAppStore.getState().highlightBlockId).toBeNull();
  });

  it("clears stale streaming buffers on turn_started and resets live segment on mid-turn steer", () => {
    installMockDomAndBridge();
    useAppStore.setState({
      runningSessions: { s1: true },
      streamingTextBySession: { s1: "Previous turn answer leaked in live buffer" },
      streamingThinkingBySession: { s1: "Old thought" },
      streamingToolsBySession: {
        s1: [{ toolCallId: "old-tc", title: "Old tool", kind: "read", status: "completed" }],
      },
      streamingTimelineBySession: {
        s1: [{ kind: "thinking", id: "live-old", text: "Old thought" }],
      },
    });

    // 1. Mid-turn steer resets live overlay segment while keeping the session running
    useAppStore.getState().resetLiveStreamSegment("s1");
    let state = useAppStore.getState();
    expect(state.runningSessions.s1).toBe(true);
    expect(state.streamingTextBySession.s1).toBe("");
    expect(state.streamingThinkingBySession.s1).toBe("");
    expect(state.streamingToolsBySession.s1).toEqual([]);
    expect(state.streamingTimelineBySession.s1).toEqual([]);

    // 2. Starting a new turn clears any residual streaming text/thinking/tools from prior turn
    useAppStore.setState({
      streamingTextBySession: { s1: "Stale answer" },
      streamingThinkingBySession: { s1: "Stale thought" },
      streamingToolsBySession: {
        s1: [{ toolCallId: "stale-tc", title: "Stale", kind: "read", status: "completed" }],
      },
    });
    useAppStore.getState().handleAgentEvent({
      type: "turn_started",
      sessionId: "s1",
      turnId: "t-next",
      startedAt: 50_000,
    });
    state = useAppStore.getState();
    expect(state.runningSessions.s1).toBe(true);
    expect(state.streamingTextBySession.s1).toBe("");
    expect(state.streamingThinkingBySession.s1).toBe("");
    expect(state.streamingToolsBySession.s1).toEqual([]);
    expect(state.streamingTimelineBySession.s1).toEqual([]);
  });

  it("ignores stale out-of-order review.status responses across rapid A -> B -> A session switches", async () => {
    const sA: Session = { ...makeSession("sA"), worktreePath: "/repo/a" };
    const sB: Session = { ...makeSession("sB"), worktreePath: "/repo/b" };

    const deferreds: Array<(val: ReviewStatusResult) => void> = [];
    const reviewStatusMock = vi.fn().mockImplementation(
      () =>
        new Promise<ReviewStatusResult>((resolve) => {
          deferreds.push(resolve);
        }),
    );

    installMockDomAndBridge({
      review: { status: reviewStatusMock },
    });

    useAppStore.setState({
      sessions: [sA, sB],
      activeSessionId: null,
      reviewStatus: null,
    });

    // Switch A -> B -> A rapidly
    await useAppStore.getState().selectSession("sA");
    await useAppStore.getState().selectSession("sB");
    await useAppStore.getState().selectSession("sA");

    expect(reviewStatusMock).toHaveBeenCalledTimes(3);
    expect(useAppStore.getState().activeSessionId).toBe("sA");

    const staleA: ReviewStatusResult = {
      isGitRepo: true,
      branch: "stale-a",
      ahead: 0,
      behind: 0,
      dirtyCount: 99,
      stagedCount: 0,
      untrackedCount: 0,
      files: [],
    };
    const freshA: ReviewStatusResult = {
      isGitRepo: true,
      branch: "fresh-a",
      ahead: 1,
      behind: 0,
      dirtyCount: 2,
      stagedCount: 0,
      untrackedCount: 0,
      files: [],
    };

    // Latest A response arrives first
    deferreds[2]?.(freshA);
    await Promise.resolve();
    await Promise.resolve();
    expect(useAppStore.getState().reviewStatus?.branch).toBe("fresh-a");
    expect(useAppStore.getState().reviewStatus?.dirtyCount).toBe(2);

    // Earlier slow A response arrives later — must NOT overwrite freshA
    deferreds[0]?.(staleA);
    await Promise.resolve();
    await Promise.resolve();
    expect(useAppStore.getState().reviewStatus?.branch).toBe("fresh-a");
    expect(useAppStore.getState().reviewStatus?.dirtyCount).toBe(2);
  });

  it("AppErrorBoundary supports panel variant fallback and resets error when resetKey changes", () => {
    const boundary = new AppErrorBoundary({
      variant: "panel",
      label: "Work Panel",
      resetKey: "session-1:files",
      children: createElement("div", null, "Healthy Content"),
    });
    const setStateSpy = vi.fn((patch: { error: Error | null }) => {
      boundary.state = { ...boundary.state, ...patch };
    });
    boundary.setState = setStateSpy as typeof boundary.setState;

    // Simulate caught error state
    boundary.state = AppErrorBoundary.getDerivedStateFromError(new Error("Broken Diff Hunk"));
    const errorHtml = renderToStaticMarkup(boundary.render() as React.ReactElement);
    expect(errorHtml).toContain("Work Panel Error Recovered");
    expect(errorHtml).toContain("Broken Diff Hunk");
    expect(errorHtml).toContain("Other workspace areas remain unaffected");

    // Same resetKey does not reset
    boundary.componentDidUpdate({
      variant: "panel",
      label: "Work Panel",
      resetKey: "session-1:files",
      children: null,
    });
    expect(setStateSpy).not.toHaveBeenCalled();

    // Changing resetKey automatically recovers
    boundary.props = {
      ...boundary.props,
      resetKey: "session-2:files",
    };
    boundary.componentDidUpdate({
      variant: "panel",
      label: "Work Panel",
      resetKey: "session-1:files",
      children: null,
    });
    expect(setStateSpy).toHaveBeenCalledWith({ error: null });
    expect(boundary.state.error).toBeNull();
    const recoveredHtml = renderToStaticMarkup(boundary.render() as React.ReactElement);
    expect(recoveredHtml).toContain("Healthy Content");
  });

  it("ignores post-settle events for idle sessions and reconciles stale runningSessions in refreshWorkers", async () => {
    const bridge = installMockDomAndBridge();
    bridge.orchestrator.listWorkers = vi.fn().mockResolvedValue([
      {
        id: "w-1",
        projectId: "p-1",
        title: "Worker 1",
        acpSessionId: null,
        mode: "agent",
        permissionMode: "auto",
        modelId: null,
        thoughtLevel: null,
        pinned: false,
        archived: false,
        isScheduled: false,
        scheduledTaskId: null,
        worktreePath: null,
        worktreeBranch: null,
        worktreeBaseBranch: null,
        worktreeStatus: null,
        parentSessionId: "s-parent",
        workerRole: "explorer",
        workerStatus: "cancelled",
        workerTask: "Scan",
        workerSummary: "Cancelled",
        importSource: null,
        importExternalId: null,
        fastMode: false,
        titleSource: "user",
        customModeId: null,
        createdAt: 1,
        updatedAt: 2,
      },
    ]);
    bridge.orchestrator.getWorkerMetrics = vi.fn().mockResolvedValue([]);

    // Start with w-1 falsely stuck in runningSessions=true
    useAppStore.setState({
      runningSessions: { "w-1": true, "s-idle": false },
      turnStartedAtBySession: { "w-1": 1000 },
    });

    // Late post-settle tool_call / text_delta on idle session must NOT flip runningSessions back to true
    useAppStore.getState().handleAgentEvent({
      type: "tool_call",
      sessionId: "s-idle",
      turnId: "post-settle",
      toolCallId: "tc-late",
      title: "Read file",
      kind: "read",
      status: "completed",
    });
    useAppStore.getState().handleAgentEvent({
      type: "text_delta",
      sessionId: "s-idle",
      turnId: "post-settle",
      delta: "late chunk",
    });
    vi.advanceTimersByTime(100);
    expect(useAppStore.getState().runningSessions["s-idle"]).toBe(false);

    // refreshWorkers reconciles terminal workerStatus back into runningSessions
    await useAppStore.getState().refreshWorkers("s-parent");
    expect(useAppStore.getState().runningSessions["w-1"]).toBe(false);
    expect(useAppStore.getState().turnStartedAtBySession["w-1"]).toBeUndefined();
  });

  it("holds active session streamed output in settlingSessions until refreshActiveTranscript atomically swaps persisted blocks", async () => {
    const bridge = installMockDomAndBridge();
    let resolveTranscript!: (value: unknown) => void;
    bridge.sessions.getTranscript = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveTranscript = resolve;
        }),
    );
    bridge.sessions.list = vi.fn().mockResolvedValue([makeSession("s-handoff")]);

    useAppStore.setState({
      activeSessionId: "s-handoff",
      runningSessions: { "s-handoff": true },
      streamingTextBySession: { "s-handoff": "Final streamed conclusion" },
      streamingTimelineBySession: {
        "s-handoff": [{ kind: "thinking", id: "live-t-0", text: "Deep reasoning" }],
      },
      blocks: [],
      turns: [],
    });

    // Turn completes -> runningSessions flips to false immediately, while live output stays visible
    useAppStore.getState().handleAgentEvent({
      type: "turn_completed",
      sessionId: "s-handoff",
      turnId: "t-1",
      stopReason: "end_turn",
    });

    const midState = useAppStore.getState();
    expect(midState.runningSessions["s-handoff"]).toBe(false);
    expect(midState.settlingSessions["s-handoff"]).toBe(true);
    expect(midState.streamingTextBySession["s-handoff"]).toBe("Final streamed conclusion");
    expect(midState.streamingTimelineBySession["s-handoff"]).toHaveLength(1);

    // Persisted transcript resolves -> blocks & clearing of live buffers happen atomically together
    resolveTranscript({
      turns: [
        {
          id: "t-1",
          sessionId: "s-handoff",
          seq: 1,
          status: "completed",
          startedAt: 1,
          endedAt: 2,
        },
      ],
      blocks: [
        {
          id: "b-1",
          sessionId: "s-handoff",
          turnId: "t-1",
          seq: 1,
          role: "assistant",
          kind: "text",
          payload: { text: "Final streamed conclusion" },
          createdAt: 2,
        },
      ],
      planApprovals: [],
      pendingPermissions: [],
      pendingAsks: [],
      queuedPrompts: [],
    });

    // Flush microtasks for refreshActiveTranscript Promise.all
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const finalState = useAppStore.getState();
    expect(finalState.blocks).toHaveLength(1);
    expect(finalState.settlingSessions["s-handoff"]).toBeUndefined();
    expect(finalState.streamingTextBySession["s-handoff"]).toBe("");
    expect(finalState.streamingTimelineBySession["s-handoff"]).toEqual([]);
  });

  it("evaluateAutoScrollPin keeps sticky follow during smooth scroll & DOM growth, and unpins only on user upward scroll", () => {
    // 1. Mid-smooth-scroll animation: never unpin even if still 320px above bottom
    const duringSmooth = evaluateAutoScrollPin({
      wasPinned: true,
      scrollTop: 500,
      prevScrollTop: 200,
      distFromBottom: 320,
      nowMs: 1000,
      programmaticScrollUntilMs: 1500,
      userScrolledUp: false,
    });
    expect(duringSmooth.pinned).toBe(true);
    expect(duringSmooth.showScrollBottom).toBe(false);

    // 2. Content grew downward by 220px (e.g. topology graph / code block appeared) while pinned
    const contentGrew = evaluateAutoScrollPin({
      wasPinned: true,
      scrollTop: 800,
      prevScrollTop: 800,
      distFromBottom: 220,
      nowMs: 2000,
      programmaticScrollUntilMs: 0,
      userScrolledUp: false,
    });
    expect(contentGrew.pinned).toBe(true);
    expect(contentGrew.shouldSnapToBottom).toBe(true);
    expect(contentGrew.showScrollBottom).toBe(false);

    // 3. User scrolled upward past unpin threshold -> unlock immediately
    const userUp = evaluateAutoScrollPin({
      wasPinned: true,
      scrollTop: 650,
      prevScrollTop: 800,
      distFromBottom: 150,
      nowMs: 2100,
      programmaticScrollUntilMs: 0,
      userScrolledUp: true,
    });
    expect(userUp.pinned).toBe(false);
    expect(userUp.showScrollBottom).toBe(true);
    expect(userUp.shouldSnapToBottom).toBe(false);

    // 4. User scrolls back near bottom (<= 64px) -> re-pin
    const repin = evaluateAutoScrollPin({
      wasPinned: false,
      scrollTop: 950,
      prevScrollTop: 850,
      distFromBottom: 50,
      nowMs: 2200,
      programmaticScrollUntilMs: 0,
      userScrolledUp: false,
    });
    expect(repin.pinned).toBe(true);
    expect(repin.showScrollBottom).toBe(false);
  });

  it("handles turn_steered by atomically resetting live buffers & timer before post-steer thinking arrives", () => {
    const bridge = installMockDomAndBridge();
    bridge.sessions.getTranscript = vi.fn().mockResolvedValue({
      turns: [],
      blocks: [],
      planApprovals: [],
      pendingPermissions: [],
      pendingAsks: [],
      queuedPrompts: [],
    });
    bridge.sessions.list = vi.fn().mockResolvedValue([makeSession("s-steer")]);

    useAppStore.setState({
      activeSessionId: "s-steer",
      runningSessions: { "s-steer": true },
      turnStartedAtBySession: { "s-steer": 10_000 },
      streamingTextBySession: { "s-steer": "Old pre-steer partial answer" },
      streamingThinkingBySession: { "s-steer": "Old pre-steer thinking" },
      streamingToolsBySession: {
        "s-steer": [{ toolCallId: "old-tool", title: "Read", kind: "read", status: "completed" }],
      },
      streamingTimelineBySession: {
        "s-steer": [{ kind: "thinking", id: "live-old", text: "Old pre-steer thinking" }],
      },
    });

    // Backend emits turn_steered right after sealing pre-steer blocks and BEFORE sending steer prompt
    useAppStore.getState().handleAgentEvent({
      type: "turn_steered",
      sessionId: "s-steer",
      turnId: "turn-1",
      startedAt: 55_000,
    });

    let state = useAppStore.getState();
    expect(state.runningSessions["s-steer"]).toBe(true);
    expect(state.turnStartedAtBySession["s-steer"]).toBe(55_000);
    expect(state.streamingTextBySession["s-steer"]).toBe("");
    expect(state.streamingThinkingBySession["s-steer"]).toBe("");
    expect(state.streamingToolsBySession["s-steer"]).toEqual([]);
    expect(state.streamingTimelineBySession["s-steer"]).toEqual([]);

    // Post-steer thinking arrives first, followed by post-steer answer -> both preserved cleanly
    useAppStore.getState().handleAgentEvent({
      type: "thinking_delta",
      sessionId: "s-steer",
      turnId: "turn-1",
      delta: "先思考联网审查要点",
    });
    vi.advanceTimersByTime(50);
    state = useAppStore.getState();
    expect(state.streamingThinkingBySession["s-steer"]).toBe("先思考联网审查要点");
    expect(state.streamingTimelineBySession["s-steer"]).toHaveLength(1);
    expect(state.streamingTextBySession["s-steer"]).toBe("");
  });

  it("steerQueuedPrompt invokes IPC and refreshes active transcript only when steer succeeds", async () => {
    const steerMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, queued: true, reason: "steer_unavailable" })
      .mockResolvedValueOnce({ ok: true, turnId: "turn-1" });
    const bridge = installMockDomAndBridge({
      agent: {
        respondPermission: vi.fn().mockResolvedValue(undefined),
        respondAsk: vi.fn().mockResolvedValue(undefined),
        resolvePlan: vi.fn().mockResolvedValue(undefined),
        steerQueuedPrompt: steerMock,
      },
    });
    const getTranscriptMock = vi.fn().mockResolvedValue({
      turns: [],
      blocks: [],
      planApprovals: [],
      pendingPermissions: [],
      pendingAsks: [],
      queuedPrompts: [],
    });
    bridge.sessions.getTranscript = getTranscriptMock;
    bridge.sessions.list = vi.fn().mockResolvedValue([makeSession("s-q")]);

    useAppStore.setState({ activeSessionId: "s-q" });

    const unavailable = await useAppStore.getState().steerQueuedPrompt("s-q", "q-1");
    expect(unavailable).toEqual({ ok: false, queued: true, reason: "steer_unavailable" });
    expect(getTranscriptMock).not.toHaveBeenCalled();

    const succeeded = await useAppStore.getState().steerQueuedPrompt("s-q", "q-1");
    expect(succeeded).toEqual({ ok: true, turnId: "turn-1" });
    expect(steerMock).toHaveBeenCalledWith("s-q", "q-1");
    expect(getTranscriptMock).toHaveBeenCalledTimes(1);
  });

  it("P1-1: refreshActiveTranscript clears settling buffers on stale early return and decouples older block loads & sessionsListSeq", async () => {
    let resolveTranscript!: (v: unknown) => void;
    let resolveOldSessionsList!: (v: Session[]) => void;
    let resolveOlderBlocks!: (v: unknown) => void;

    const s1 = makeSession("s1");
    const s2 = makeSession("s2");
    const s3 = makeSession("s3");

    const bridge = installMockDomAndBridge();
    bridge.sessions.getTranscript = vi.fn().mockImplementation((sid: string) => {
      if (sid === "s1") {
        return new Promise((r) => {
          resolveTranscript = r;
        });
      }
      return Promise.resolve({
        turns: [],
        blocks: [],
        hasMoreBlocks: false,
        totalBlockCount: 0,
        oldestBlockSeq: null,
        planApprovals: [],
        pendingPermissions: [],
        pendingAsks: [],
        queuedPrompts: [],
      });
    });
    let listCall = 0;
    bridge.sessions.list = vi.fn().mockImplementation(() => {
      listCall += 1;
      if (listCall === 1) {
        return new Promise<Session[]>((r) => {
          resolveOldSessionsList = r;
        });
      }
      return Promise.resolve([s1, s2, s3]);
    });
    bridge.sessions = {
      ...bridge.sessions,
      loadOlderBlocks: vi.fn().mockImplementation(
        () =>
          new Promise((r) => {
            resolveOlderBlocks = r;
          }),
      ),
    } as typeof bridge.sessions;

    useAppStore.setState({
      sessions: [s1, s2],
      activeSessionId: "s1",
      runningSessions: { s1: false },
      settlingSessions: { s1: true },
      streamingTextBySession: { s1: "stale stream text" },
      streamingThinkingBySession: { s1: "stale thinking" },
      streamingToolsBySession: {
        s1: [{ toolCallId: "t1", title: "Read", kind: "read", status: "completed" }],
      },
      streamingTimelineBySession: { s1: [{ kind: "thinking", id: "live-1", text: "stale" }] },
      transcriptHasMoreBlocks: true,
      transcriptOldestSeq: 50,
    });

    // Kick off refreshActiveTranscript for s1, then concurrently loadOlderBlocks & refreshProjectsAndSessions
    const refreshP = useAppStore.getState().refreshActiveTranscript();
    const olderP = useAppStore.getState().loadOlderTranscriptBlocks(false);
    // Newer sessions list finishes BEFORE the stale list inside refreshActiveTranscript
    await useAppStore.getState().refreshProjectsAndSessions();
    expect(useAppStore.getState().sessions.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);

    // Switch away to s2 before s1's refreshActiveTranscript finishes
    await useAppStore.getState().selectSession("s2");

    resolveOlderBlocks({ blocks: [], hasMore: false, totalCount: 0, oldestSeq: null });
    resolveTranscript({
      turns: [],
      blocks: [],
      hasMoreBlocks: false,
      totalBlockCount: 0,
      oldestBlockSeq: null,
      planApprovals: [],
      pendingPermissions: [],
      pendingAsks: [],
      queuedPrompts: [],
    });
    resolveOldSessionsList([s1]); // stale shorter list
    await Promise.all([refreshP, olderP]);

    const state = useAppStore.getState();
    // Stale early return MUST clear settling buffers for s1 and MUST NOT overwrite newer sessions list
    expect(state.settlingSessions.s1).toBeUndefined();
    expect(state.streamingTextBySession.s1).toBe("");
    expect(state.streamingThinkingBySession.s1).toBe("");
    expect(state.streamingToolsBySession.s1).toEqual([]);
    expect(state.streamingTimelineBySession.s1).toEqual([]);
    expect(state.sessions.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
  });

  it("P1-2: beginOptimisticSend clears pendingStreamDeltas and rollbackOptimisticSend keepRunning preserves running state", () => {
    installMockDomAndBridge();
    const s1 = makeSession("s1");
    useAppStore.setState({
      sessions: [s1],
      activeSessionId: "s1",
      blocks: [],
    });

    // Enqueue a pending delta right before optimistic send
    useAppStore.getState().handleAgentEvent({
      type: "text_delta",
      sessionId: "s1",
      delta: "leftover-delta",
    });

    const tempId = useAppStore.getState().beginOptimisticSend("s1", "Hello", []);
    vi.advanceTimersByTime(50);

    // Leftover delta must have been discarded
    expect(useAppStore.getState().streamingTextBySession.s1).toBe("");
    expect(useAppStore.getState().blocks.some((b) => b.id === tempId)).toBe(true);
    expect(useAppStore.getState().runningSessions.s1).toBe(true);

    // Rollback with keepRunning=true (queued fallback) keeps runningSessions & telemetry intact
    useAppStore.getState().rollbackOptimisticSend("s1", tempId, { keepRunning: true });
    const afterQueuedRollback = useAppStore.getState();
    expect(afterQueuedRollback.blocks.some((b) => b.id === tempId)).toBe(false);
    expect(afterQueuedRollback.runningSessions.s1).toBe(true);
    expect(afterQueuedRollback.telemetryBySession.s1?.activeTurnStartedAt).not.toBeNull();
  });

  it("P1-3: computePromptCacheStatus clamps nowMs >= lastTurnEndedAt and remainingMs <= totalMs", () => {
    const status = computePromptCacheStatus({
      lastTurnEndedAt: 10_000_000,
      modelId: "claude-sonnet-4-5",
      isRunning: false,
      nowMs: 9_000_000, // stale clock value after idle restart
    });
    expect(status).not.toBeNull();
    expect(status?.remainingMs).toBe(status?.totalMs);
    expect(status?.formatted).toBe("05:00");
  });

  it("P1-6 & P2-2: deleteSession cleans compacting/bookmarks/sideChat and blocks stale side-panel & side-chat writes", async () => {
    let resolveTodos!: (v: unknown[]) => void;
    let resolveSideChat!: (v: unknown) => void;
    const s1 = makeSession("s1");
    const s2 = makeSession("s2");
    const bridge = installMockDomAndBridge();
    bridge.todos.list = vi.fn().mockImplementation(
      () =>
        new Promise((r) => {
          resolveTodos = r;
        }),
    );
    bridge.sessions = {
      ...bridge.sessions,
      list: vi.fn().mockResolvedValue([s2]),
      askSideChat: vi.fn().mockImplementation(
        () =>
          new Promise((r) => {
            resolveSideChat = r;
          }),
      ),
    } as typeof bridge.sessions;

    useAppStore.setState({
      sessions: [s1, s2],
      activeSessionId: "s2",
      compactingSessions: { s1: true },
      bookmarkedBlockIdsBySession: { s1: ["b1"] },
      pendingSideChatQuote: { sessionId: "s1", quote: "hello", nonce: 1 },
      sideChatInputBySession: { s1: "What is this?" },
    });

    const todosP = useAppStore.getState().refreshTodos("s1");
    const sideChatP = useAppStore.getState().sendSideChatQuestion("s1", true);

    await useAppStore.getState().deleteSession("s1");

    // Resolve stale in-flight responses after s1 deletion
    resolveTodos([
      {
        id: "t1",
        sessionId: "s1",
        content: "stale",
        status: "pending",
        priority: "low",
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    resolveSideChat({ ok: true, answer: "stale answer" });
    await Promise.all([todosP, sideChatP]);

    const state = useAppStore.getState();
    expect("s1" in state.compactingSessions).toBe(false);
    expect("s1" in state.bookmarkedBlockIdsBySession).toBe(false);
    expect(state.pendingSideChatQuote).toBeNull();
    expect("s1" in state.todosBySession).toBe(false);
    expect("s1" in state.sideChatHistoryBySession).toBe(false);
    expect("s1" in state.sideChatInputBySession).toBe(false);
    expect("s1" in state.sideChatQuoteBySession).toBe(false);
    expect("s1" in state.sideChatLoadingBySession).toBe(false);
  });
});
