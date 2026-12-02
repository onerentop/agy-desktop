import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Session } from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiClient } from "../src/services/apiClient.ts";
import {
  deriveLiveActivitySnapshot,
  hasActiveKeepAliveWorkload,
  LIVE_ACTIVITY_TERMINAL_HOLD_MS,
  LiveActivityDispatcher,
} from "../src/services/liveActivityController.ts";
import type { MobileBridge } from "../src/services/nativeBridge.ts";
import { SseManager } from "../src/services/sseManager.ts";
import type { LiveStreamState } from "../src/types/mobile.ts";

const EMPTY_STREAM: LiveStreamState = {
  active: false,
  settling: false,
  turnId: null,
  startedAt: null,
  text: "",
  thinking: "",
  toolCalls: [],
  timeline: [],
  runtimeStatus: null,
  runtimeMessage: null,
};

const EMPTY_APPROVALS = {
  permissions: [],
  asks: [],
  plans: [],
};

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: "sess-1",
    projectId: "proj-1",
    title: "重构 Android 流体云",
    mode: "agent",
    permissionMode: "ask",
    modelId: "claude",
    thoughtLevel: null,
    worktreePath: null,
    worktreeBranch: null,
    pinned: false,
    archived: false,
    workerStatus: "idle",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  } as Session;
}

describe("Android 16 Live Updates (OPPO Fluid Cloud) derivation & keep-alive", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns null when disabled or disconnected", () => {
    expect(
      deriveLiveActivitySnapshot({
        enabled: false,
        connectionStatus: "live",
        sessions: [makeSession({ workerStatus: "running" })],
        activeSessionId: "sess-1",
        transcript: { isRunning: true, session: makeSession() },
        liveStream: { ...EMPTY_STREAM, active: true },
        approvals: EMPTY_APPROVALS,
        pendingApprovalCount: 0,
        computerGrantPrompt: null,
      }),
    ).toBeNull();

    expect(
      deriveLiveActivitySnapshot({
        enabled: true,
        connectionStatus: "disconnected",
        sessions: [makeSession({ workerStatus: "running" })],
        activeSessionId: "sess-1",
        transcript: { isRunning: true, session: makeSession() },
        liveStream: { ...EMPTY_STREAM, active: true },
        approvals: EMPTY_APPROVALS,
        pendingApprovalCount: 0,
        computerGrantPrompt: null,
      }),
    ).toBeNull();
  });

  it("prioritizes pending approvals and computer grant over running stream", () => {
    const grantSnap = deriveLiveActivitySnapshot({
      enabled: true,
      connectionStatus: "live",
      sessions: [makeSession()],
      activeSessionId: "sess-1",
      transcript: { isRunning: true, session: makeSession() },
      liveStream: { ...EMPTY_STREAM, active: true, thinking: "planning..." },
      approvals: EMPTY_APPROVALS,
      pendingApprovalCount: 0,
      computerGrantPrompt: {
        sessionId: "sess-1",
        toolName: "computer_click",
        code: "GRANT_REQUIRED",
        reason: "需要点击屏幕确认弹窗",
        timestamp: 1_700_000_123_000,
      },
    });

    expect(grantSnap).toMatchObject({
      phase: "approval",
      shortText: "待授权",
      keepAlive: true,
      sessionId: "sess-1",
      tab: "chat",
    });

    const permSnap = deriveLiveActivitySnapshot({
      enabled: true,
      connectionStatus: "live",
      sessions: [makeSession()],
      activeSessionId: "sess-1",
      transcript: { isRunning: true, session: makeSession() },
      liveStream: { ...EMPTY_STREAM, active: true },
      approvals: {
        permissions: [
          {
            requestId: "req-1",
            sessionId: "sess-1",
            toolCallId: "tc-1",
            toolTitle: "run_command",
            toolKind: "execute",
            toolKey: "run_command",
            reason: "执行 gradle 构建",
            options: [],
            createdAt: 1_700_000_000_000,
          },
        ],
        asks: [],
        plans: [],
      },
      pendingApprovalCount: 1,
      computerGrantPrompt: null,
    });

    expect(permSnap).toMatchObject({
      phase: "approval",
      shortText: "待审批",
      tab: "approvals",
      keepAlive: true,
    });
    expect(permSnap?.subtitle).toContain("run_command");
  });

  it("maps thinking, active tool call, text streaming, background session, and terminal states", () => {
    const session = makeSession();

    const thinking = deriveLiveActivitySnapshot({
      enabled: true,
      connectionStatus: "live",
      sessions: [session],
      activeSessionId: "sess-1",
      transcript: { isRunning: true, session },
      liveStream: { ...EMPTY_STREAM, active: true, thinking: "分析 ColorOS 16 API" },
      approvals: EMPTY_APPROVALS,
      pendingApprovalCount: 0,
      computerGrantPrompt: null,
    });
    expect(thinking?.phase).toBe("thinking");
    expect(thinking?.shortText).toBe("思考中");
    expect(thinking?.keepAlive).toBe(true);

    const toolCalling = deriveLiveActivitySnapshot({
      enabled: true,
      connectionStatus: "live",
      sessions: [session],
      activeSessionId: "sess-1",
      transcript: { isRunning: true, session },
      liveStream: {
        ...EMPTY_STREAM,
        active: true,
        toolCalls: [
          {
            toolCallId: "t1",
            title: "edit_file AndroidManifest.xml",
            kind: "edit",
            status: "in_progress",
          },
        ],
      },
      approvals: EMPTY_APPROVALS,
      pendingApprovalCount: 0,
      computerGrantPrompt: null,
    });
    expect(toolCalling?.phase).toBe("running");
    expect(toolCalling?.shortText).toBe("调工具");
    expect(toolCalling?.subtitle).toContain("edit_file AndroidManifest.xml");

    const streamingText = deriveLiveActivitySnapshot({
      enabled: true,
      connectionStatus: "live",
      sessions: [session],
      activeSessionId: "sess-1",
      transcript: { isRunning: true, session },
      liveStream: { ...EMPTY_STREAM, active: true, text: "已经完成 Android 16 流体云适配" },
      approvals: EMPTY_APPROVALS,
      pendingApprovalCount: 0,
      computerGrantPrompt: null,
    });
    expect(streamingText?.shortText).toBe("输出中");
    expect(streamingText?.progress).toBeGreaterThanOrEqual(78);

    const completed = deriveLiveActivitySnapshot({
      enabled: true,
      connectionStatus: "live",
      sessions: [session],
      activeSessionId: "sess-1",
      transcript: { isRunning: false, session },
      liveStream: EMPTY_STREAM,
      approvals: EMPTY_APPROVALS,
      pendingApprovalCount: 0,
      computerGrantPrompt: null,
      terminalHint: {
        phase: "completed",
        sessionId: "sess-1",
        title: "重构 Android 流体云",
        subtitle: "已完成本轮回复",
        at: 1_700_000_555_000,
      },
    });
    expect(completed).toMatchObject({
      phase: "completed",
      shortText: "已完成",
      progress: 100,
      keepAlive: false,
      autoDismissMs: LIVE_ACTIVITY_TERMINAL_HOLD_MS,
    });
  });

  it("keeps SSE alive while backgrounded when Android live activity workload is active, then pauses when finished", async () => {
    const pauseRef: { fn: (() => void) | null } = { fn: null };
    let closeCalls = 0;
    let keepAlive = true;

    const bridge: MobileBridge = {
      mode: "native",
      platform: "android",
      async fetch() {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ticket: "tk-live-1", expiresInMs: 60_000 }),
        };
      },
      async openSse(options) {
        queueMicrotask(() => options.onOpen());
        return {
          close: async () => {
            closeCalls += 1;
          },
        };
      },
      async notifyApproval() {},
      async haptic() {},
      async scanQrCode() {
        return { cancelled: true };
      },
      onAppResume() {
        return () => {};
      },
      onAppPause(listener) {
        pauseRef.fn = listener;
        return () => {
          pauseRef.fn = null;
        };
      },
    };

    const apiClient = createApiClient({
      baseUrl: "http://192.168.1.10:39393",
      token: "tok-test",
      bridge,
    });

    const sse = new SseManager({
      apiClient,
      bridge,
      backgroundGraceMs: 0,
      shouldKeepAliveInBackground: () => keepAlive,
      callbacks: {
        onStatusChange: () => {},
        onEvent: () => {},
        onReconnectSync: () => {},
        onUnauthorized: () => {},
      },
    });

    sse.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(sse.getStatus()).toBe("live");

    // App enters background while AI turn is running -> SSE must stay connected
    pauseRef.fn?.();
    expect(closeCalls).toBe(0);

    // AI turn completes in background -> keep-alive drops -> SSE pauses to save battery
    keepAlive = false;
    sse.notifyBackgroundPolicyChanged();
    expect(closeCalls).toBe(1);

    sse.stop();
  });

  it("only enables background keep-alive on Android native when liveActivity pref is enabled", () => {
    const androidBridge = { mode: "native", platform: "android" } as MobileBridge;
    const iosBridge = { mode: "native", platform: "ios" } as MobileBridge;

    expect(
      hasActiveKeepAliveWorkload({
        prefs: { onApproval: true, onComplete: true, onError: true, liveActivity: true },
        connectionStatus: "live",
        sessions: [],
        transcriptRunning: true,
        liveStreamActive: true,
        pendingApprovalCount: 0,
        hasComputerGrantPrompt: false,
        bridge: androidBridge,
      }),
    ).toBe(true);

    expect(
      hasActiveKeepAliveWorkload({
        prefs: { onApproval: true, onComplete: true, onError: true, liveActivity: true },
        connectionStatus: "live",
        sessions: [],
        transcriptRunning: true,
        liveStreamActive: true,
        pendingApprovalCount: 0,
        hasComputerGrantPrompt: false,
        bridge: iosBridge,
      }),
    ).toBe(false);
  });

  it("throttles rapid stream deltas while flushing critical transitions immediately", () => {
    vi.useFakeTimers();
    const updates: Array<{ phase: string; shortText: string; progress: number }> = [];
    let dismissCount = 0;

    const bridge = {
      mode: "native",
      platform: "android",
      updateLiveActivity: vi.fn(async (opts) => {
        updates.push({ phase: opts.phase, shortText: opts.shortText, progress: opts.progress });
        return { ok: true };
      }),
      dismissLiveActivity: vi.fn(async () => {
        dismissCount += 1;
      }),
    } as unknown as MobileBridge;

    const dispatcher = new LiveActivityDispatcher();

    // First active snapshot flushes immediately
    dispatcher.push(bridge, {
      phase: "thinking",
      title: "会话 A",
      subtitle: "思考中",
      shortText: "思考中",
      progress: 20,
      keepAlive: true,
    });
    expect(updates).toHaveLength(1);

    // Rapid delta within 900ms is coalesced
    dispatcher.push(bridge, {
      phase: "running",
      title: "会话 A",
      subtitle: "输出 1",
      shortText: "输出中",
      progress: 80,
      keepAlive: true,
    });
    expect(updates).toHaveLength(1);

    // Critical approval transition bypasses throttle immediately
    dispatcher.push(bridge, {
      phase: "approval",
      title: "AI 等待审批",
      subtitle: "run_command",
      shortText: "待审批",
      progress: 65,
      keepAlive: true,
    });
    expect(updates).toHaveLength(2);
    expect(updates[1]?.phase).toBe("approval");

    // Returning to null dismisses once
    dispatcher.push(bridge, null);
    expect(dismissCount).toBe(1);
  });

  it("verifies Android 16 Fluid Cloud native manifest, SDK, and service contracts", () => {
    const root = resolve(process.cwd());
    const variablesGradle = readFileSync(resolve(root, "android/variables.gradle"), "utf8");
    const manifestXml = readFileSync(
      resolve(root, "android/app/src/main/AndroidManifest.xml"),
      "utf8",
    );
    const serviceJava = readFileSync(
      resolve(root, "android/app/src/main/java/com/agydesktop/mobile/AgyLiveUpdateService.java"),
      "utf8",
    );

    expect(variablesGradle).toContain("compileSdkVersion = 36");
    expect(variablesGradle).toContain("targetSdkVersion = 36");
    expect(variablesGradle).toContain("androidxCoreVersion = '1.17.0'");

    expect(manifestXml).toContain("android.permission.POST_PROMOTED_NOTIFICATIONS");
    expect(manifestXml).toContain("android.permission.FOREGROUND_SERVICE");
    expect(manifestXml).toContain("android.permission.FOREGROUND_SERVICE_DATA_SYNC");
    expect(manifestXml).toContain('android:name=".AgyLiveUpdateService"');
    expect(manifestXml).toContain('android:foregroundServiceType="dataSync"');
    expect(manifestXml).toContain('android:host="open"');

    expect(serviceJava).toContain("NotificationCompat.ProgressStyle");
    expect(serviceJava).toContain("setRequestPromotedOngoing");
    expect(serviceJava).toContain("setShortCriticalText");
    expect(serviceJava).toContain("FOREGROUND_SERVICE_TYPE_DATA_SYNC");
    expect(serviceJava).toContain("onTimeout(int startId, int fgsType)");
  });
});
