import type {
  PendingAskRequest,
  PendingPermissionRequest,
  PlanApproval,
  Session,
} from "@agy-desktop/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import {
  AskApprovalCard,
  PermissionApprovalCard,
  PlanApprovalCard,
} from "../src/components/ApprovalCards.tsx";
import { BottomNav } from "../src/components/BottomNav.tsx";
import { MarkdownView } from "../src/components/MarkdownView.tsx";
import { ApprovalsScreen } from "../src/screens/ApprovalsScreen.tsx";
import { ChatScreen, normalizeLegacyTurnBlockOrder } from "../src/screens/ChatScreen.tsx";
import { DiffScreen } from "../src/screens/DiffScreen.tsx";
import { HostsScreen } from "../src/screens/HostsScreen.tsx";
import { PairingScreen } from "../src/screens/PairingScreen.tsx";
import {
  encodePcm16Wav,
  mergeDictatedText,
  sanitizeTextForSpeech,
} from "../src/services/voiceService.ts";
import { resetMobileStoreForTest, useMobileStore } from "../src/stores/mobileStore.ts";
import { formatRelativeTime, parseUnifiedDiffLines } from "../src/utils/format.ts";
import { parseSafeMarkdown, sanitizeExternalUrl } from "../src/utils/markdown.ts";
import {
  filterSupersededLiveBlocks,
  mergePersistedAndLiveProcessEntries,
  projectMobileTranscriptSegments,
  resolveEffectiveLiveTimeline,
} from "../src/utils/turnProcessModel.ts";

vi.mock("zustand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("zustand")>();
  return {
    ...actual,
    create: ((initializer: unknown) => {
      const store = (actual.create as (init: unknown) => unknown)(initializer) as {
        getState: () => unknown;
      };
      const hook = (selector?: (state: unknown) => unknown) =>
        selector ? selector(store.getState()) : store.getState();
      return Object.assign(hook, store);
    }) as typeof actual.create,
  };
});

function makeSession(overrides: Partial<Session> = {}): Session {
  const now = 1_700_000_000_000;
  return {
    id: "sess-1",
    projectId: "proj-1",
    title: "排查移动端构建",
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
    ...overrides,
  };
}

afterEach(() => {
  resetMobileStoreForTest();
});

describe("Safe Markdown parser & MarkdownView (Zero XSS)", () => {
  it("sanitizes unsafe URLs and neutralizes raw HTML / script payloads", () => {
    expect(sanitizeExternalUrl("https://example.com/docs?a=1")).toBe(
      "https://example.com/docs?a=1",
    );
    expect(sanitizeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeExternalUrl('https://evil.test/" onclick="alert(1)')).toBeNull();

    const md = [
      "# 标题",
      "",
      '普通文本 <script>alert("xss")</script> 和 `inline_code`',
      "",
      "[合法外链](https://agy.dev/guide) 与 [恶意链接](javascript:alert(1))",
      "",
      "- 列表项 **加粗**",
      "",
      "```ts",
      'const msg = "<b>raw</b>";',
      "```",
    ].join("\n");

    const ast = parseSafeMarkdown(md);
    expect(ast.some((b) => b.type === "code_block" && b.lang === "ts")).toBe(true);

    const html = renderToStaticMarkup(createElement(MarkdownView, { text: md }));
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(html).toContain('href="https://agy.dev/guide"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("复制");
    expect(html).toContain("inline_code");
  });

  it("handles unclosed fenced code blocks safely while streaming", () => {
    const partial = "```bash\npnpm --filter @agy-desktop/mobile build";
    const ast = parseSafeMarkdown(partial);
    expect(ast).toHaveLength(1);
    expect(ast[0]).toMatchObject({
      type: "code_block",
      lang: "bash",
      code: "pnpm --filter @agy-desktop/mobile build",
    });
  });

  it("renders nested bold, inline code, and local file:// links cleanly inside italic text", () => {
    const sample =
      "*如果你打算用**自有公网域名 + FRP**，还需要给桌面端 [lanWebUiServer.ts](file:///D:/workspace/projects/agy-desktop/apps/desktop/electron/main/lanWebUiServer.ts#L836-L871) 加白名单，否则返回 `403 Untrusted Host`。*";
    const html = renderToStaticMarkup(createElement(MarkdownView, { text: sample }));
    expect(html).toContain("<em");
    expect(html).toContain("<strong");
    expect(html).toContain("自有公网域名 + FRP");
    expect(html).toContain("<code");
    expect(html).toContain("lanWebUiServer.ts");
    expect(html).toContain("403 Untrusted Host");
    expect(html).not.toContain("file:///");
    expect(html).not.toContain("[lanWebUiServer.ts]");
  });

  it("hoists trailing thinking/tool_call blocks ahead of the single assistant text block in legacy inverted turns", () => {
    const now = Date.now();
    const mk = (
      id: string,
      role: "user" | "assistant",
      kind: "text" | "thinking" | "tool_call",
      turnId: string,
      seq: number,
    ) => ({
      id,
      sessionId: "sess-1",
      turnId,
      role,
      kind,
      payload: { text: id },
      seq,
      createdAt: now,
    });

    const legacy = [
      mk("u1", "user", "text", "t1", 1),
      mk("th1", "assistant", "thinking", "t1", 2),
      mk("a1", "assistant", "text", "t1", 3),
      mk("tc1", "assistant", "tool_call", "t1", 4),
      mk("th2", "assistant", "thinking", "t1", 5),
      mk("tc2", "assistant", "tool_call", "t1", 6),
    ];
    expect(normalizeLegacyTurnBlockOrder(legacy).map((b) => b.id)).toEqual([
      "u1",
      "th1",
      "tc1",
      "th2",
      "tc2",
      "a1",
    ]);

    // Normal sealed turn with multiple assistant text blocks stays strictly chronological
    const chronological = [
      mk("u2", "user", "text", "t2", 1),
      mk("a-pre", "assistant", "text", "t2", 2),
      mk("tc-mid", "assistant", "tool_call", "t2", 3),
      mk("th-mid", "assistant", "thinking", "t2", 4),
      mk("a-final", "assistant", "text", "t2", 5),
    ];
    expect(normalizeLegacyTurnBlockOrder(chronological).map((b) => b.id)).toEqual([
      "u2",
      "a-pre",
      "tc-mid",
      "th-mid",
      "a-final",
    ]);
  });
});

describe("format utilities & Unified Diff parser", () => {
  it("classifies diff lines and counts additions/deletions accurately", () => {
    const sample = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,2 +1,3 @@",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 3;",
      "+const c = 4;",
    ].join("\n");

    const parsed = parseUnifiedDiffLines(sample);
    expect(parsed.stats).toEqual({ additions: 2, deletions: 1 });
    expect(parsed.lines.find((l) => l.kind === "hunk")?.text).toBe("@@ -1,2 +1,3 @@");
    expect(parsed.lines.filter((l) => l.kind === "meta")).toHaveLength(3);
  });

  it("formats relative timestamps in Chinese", () => {
    const base = 1_700_000_100_000;
    expect(formatRelativeTime(base - 20_000, base)).toBe("刚刚");
    expect(formatRelativeTime(base - 180_000, base)).toBe("3 分钟前");
    expect(formatRelativeTime(null, base)).toBe("从未");
  });
});

describe("Mobile UI Screens & Components", () => {
  it("renders PairingScreen with cloud login mode by default and direct LAN/QR mode without MuMu preset", () => {
    const cloudHtml = renderToStaticMarkup(createElement(PairingScreen));
    expect(cloudHtml).toContain("云端账号直连");
    expect(cloudHtml).toContain("自建中继域名");
    expect(cloudHtml).toContain("登录并直连电脑");

    const directHtml = renderToStaticMarkup(
      createElement(PairingScreen, { initialMode: "direct" }),
    );
    expect(directHtml).toContain("粘贴配对链接");
    expect(directHtml).toContain("原生扫码");
    expect(directHtml).not.toContain("MuMu 本机");
    expect(directHtml).not.toContain("10.0.2.2:39393");
  });

  it("renders BottomNav with approval and dirty file badges", () => {
    const html = renderToStaticMarkup(
      createElement(BottomNav, {
        activeTab: "chat",
        pendingApprovalCount: 5,
        dirtyFileCount: 3,
        onSelectTab: () => {},
      }),
    );
    expect(html).toContain("对话");
    expect(html).toContain("审批");
    expect(html).toContain("Diff");
    expect(html).toContain("主机");
    expect(html).toContain(">5<");
    expect(html).toContain(">3<");
  });

  it("protects Full Access option in PlanApprovalCard when allowRemoteFullAccess is false", () => {
    const plan: PlanApproval = {
      id: "plan-1",
      sessionId: "sess-1",
      turnId: "turn-1",
      kind: "plan",
      version: 2,
      title: "重构移动端路由",
      planMarkdown: "## 步骤\n- 迁移导航\n- 验证单测",
      status: "pending",
      approvedPermissionMode: null,
      artifactRelPath: null,
      artifactSha256: null,
      executionState: null,
      createdAt: Date.now(),
      resolvedAt: null,
    };

    const protectedHtml = renderToStaticMarkup(
      createElement(PlanApprovalCard, {
        plan,
        allowRemoteFullAccess: false,
        onResolve: async () => {},
      }),
    );
    expect(protectedHtml).toContain("v2");
    expect(protectedHtml).toContain("桌面策略保护");
    expect(protectedHtml).toMatch(/value="full-access"[^>]*disabled/);

    const allowedHtml = renderToStaticMarkup(
      createElement(PlanApprovalCard, {
        plan,
        allowRemoteFullAccess: true,
        onResolve: async () => {},
      }),
    );
    expect(allowedHtml).not.toContain("桌面策略保护");
  });

  it("renders PermissionApprovalCard and AskApprovalCard actions", () => {
    const perm: PendingPermissionRequest = {
      requestId: "perm-1",
      sessionId: "sess-1",
      toolCallId: "tc-1",
      toolKind: "command",
      toolTitle: "运行 pnpm test",
      toolKey: "run_command",
      reason: "需要执行移动端测试套件",
      rawInput: { command: "pnpm test" },
      options: [
        { optionId: "o1", name: "Allow once", kind: "allow_once" },
        { optionId: "o2", name: "Allow always", kind: "allow_always" },
        { optionId: "o3", name: "Deny", kind: "reject_once" },
      ],
      createdAt: Date.now(),
    };

    const permHtml = renderToStaticMarkup(
      createElement(PermissionApprovalCard, {
        request: perm,
        sessionTitle: "修复测试",
        onJumpToSession: () => {},
        onRespond: async () => {},
      }),
    );
    expect(permHtml).toContain("允许一次");
    expect(permHtml).toContain("本会话允许");
    expect(permHtml).toContain("拒绝");
    expect(permHtml).toContain("进入会话");

    const ask: PendingAskRequest = {
      requestId: "ask-1",
      sessionId: "sess-1",
      toolCallId: "tc-2",
      title: "选择目标环境",
      prompt: "请选择构建渠道",
      multiSelect: true,
      options: [
        { optionId: "debug", label: "Debug APK" },
        { optionId: "release", label: "Release APK" },
      ],
      createdAt: Date.now(),
    };

    const askHtml = renderToStaticMarkup(
      createElement(AskApprovalCard, {
        request: ask,
        onRespond: async () => {},
      }),
    );
    expect(askHtml).toContain("可多选");
    expect(askHtml).toContain("Debug APK");
    expect(askHtml).toContain("提交已选选项");
  });

  it("renders ChatScreen streaming state, settling anti-flicker, and red stop button", () => {
    const sess = makeSession();
    useMobileStore.setState({
      sessions: [sess],
      activeSessionId: sess.id,
      allowRemoteFullAccess: false,
      transcript: {
        session: sess,
        blocks: [
          {
            id: "b1",
            sessionId: sess.id,
            turnId: "t1",
            role: "user",
            kind: "text",
            payload: { text: "检查构建状态" },
            seq: 1,
            createdAt: Date.now(),
          },
        ],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: true,
        loading: false,
        error: null,
      },
      liveStream: {
        active: false,
        settling: true,
        turnId: "t1",
        text: "正在汇总测试结果…",
        thinking: "先核对依赖版本",
        toolCalls: [
          {
            toolCallId: "tc-run",
            title: "pnpm typecheck",
            kind: "command",
            status: "in_progress",
          },
        ],
        runtimeStatus: "ready",
        runtimeMessage: null,
      },
    });

    const html = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: true,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );

    expect(html).toContain("检查构建状态");
    expect(html).toContain("正在汇总测试结果…");
    expect(html).toContain("先核对依赖版本");
    expect(html).toContain("pnpm typecheck");
    expect(html).toContain("停止生成");
    expect(html).toContain("受桌面保护");
  });

  it("renders ApprovalsScreen and DiffScreen with branch, dirty count, and diff hunks", () => {
    const sess = makeSession({ id: "sess-diff", title: "审阅 Diff" });
    useMobileStore.setState({
      sessions: [sess],
      activeSessionId: sess.id,
      capabilities: {
        projects: true,
        models: true,
        createSession: true,
        updateSession: true,
        diff: true,
        plans: true,
        approvals: true,
      },
      diff: {
        status: { isGitRepo: true, branch: "feat/mobile-ui", dirtyCount: 1 },
        entries: [
          {
            relPath: "apps/mobile/src/App.tsx",
            status: "modified",
            diff: "@@ -1,1 +1,2 @@\n-old\n+new",
          },
        ],
        projectPath: "/repo",
        loading: false,
        error: null,
        fetchedAt: Date.now(),
      },
      approvals: { permissions: [], asks: [], plans: [] },
      pendingApprovalCount: 0,
    });

    const approvalsHtml = renderToStaticMarkup(
      createElement(ApprovalsScreen, { onJumpToSession: () => {} }),
    );
    expect(approvalsHtml).toContain("全部审批已清空");

    const diffHtml = renderToStaticMarkup(createElement(DiffScreen));
    expect(diffHtml).toContain("feat/mobile-ui");
    expect(diffHtml).toContain("apps/mobile/src/App.tsx");
    expect(diffHtml).toContain("MODIFIED");
    expect(diffHtml).toContain("+new");
  });

  it("shows PairingScreen when unpaired and main shell when active host has token", () => {
    const unpairedHtml = renderToStaticMarkup(createElement(App));
    expect(unpairedHtml).toContain("AGY Remote · 连接桌面端");

    const now = Date.now();
    useMobileStore.setState({
      hosts: [
        {
          id: "host-1",
          name: "LAN · 192.168.1.8",
          baseUrl: "http://192.168.1.8:39393",
          connectionKind: "lan",
          token: "tok_demo",
          deviceId: "dev-1",
          deviceLabel: "AGY Android",
          lastConnectedAt: now,
          latencyMs: 12,
          createdAt: now,
          updatedAt: now,
        },
      ],
      activeHostId: "host-1",
      connectionStatus: "live",
      sessions: [makeSession()],
      activeSessionId: "sess-1",
    });

    const authedHtml = renderToStaticMarkup(createElement(App));
    expect(authedHtml).toContain("排查移动端构建");
    expect(authedHtml).toContain("实时");
    expect(authedHtml).toContain("主导航");
  });

  it("renders voice dictation mic button, assistant TTS read-aloud button, HostsScreen voice settings, and voice helpers", () => {
    // 1. Voice text sanitization, draft merging (never auto-send), and PCM-16 WAV header encoding
    const spoken = sanitizeTextForSpeech(
      "### 修复完成\n已更新 `ChatScreen.tsx`：\n```ts\nconst x = 1;\n```\n详情见 [文档](https://example.com)。",
    );
    expect(spoken).toContain("修复完成");
    expect(spoken).toContain("ChatScreen.tsx");
    expect(spoken).toContain("代码片段已略过");
    expect(spoken).toContain("文档");
    expect(spoken).not.toContain("```");
    expect(spoken).not.toContain("https://example.com");

    expect(mergeDictatedText("", "帮我检查构建日志")).toBe("帮我检查构建日志");
    expect(mergeDictatedText("Check", "vitest output")).toBe("Check vitest output");

    const wav = encodePcm16Wav(new Float32Array([0, 0.5, -0.5, 0]), 16_000);
    expect(wav.byteLength).toBe(44 + 8);
    expect(String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!)).toBe("RIFF");
    expect(String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)).toBe("WAVE");

    // 2. ChatScreen renders mic button and assistant bubble read-aloud button
    const sess = makeSession({ id: "sess-voice" });
    useMobileStore.setState({
      sessions: [sess],
      activeSessionId: sess.id,
      capabilities: {
        projects: true,
        models: true,
        createSession: true,
        updateSession: true,
        diff: true,
        plans: true,
        approvals: true,
        voiceTranscribe: true,
      },
      transcript: {
        session: sess,
        blocks: [
          {
            id: "b-assistant-1",
            sessionId: sess.id,
            turnId: "t1",
            role: "assistant",
            kind: "text",
            payload: { text: "已完成类型检查与单元测试。" },
            seq: 1,
            createdAt: Date.now(),
          },
        ],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
        loading: false,
        error: null,
      },
    });

    const chatHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(chatHtml).toContain("语音听写");
    expect(chatHtml).toContain("朗读回复");

    // 3. HostsScreen renders voice engine, language, and TTS rate controls
    const hostsHtml = renderToStaticMarkup(createElement(HostsScreen, { onOpenPairNew: () => {} }));
    expect(hostsHtml).toContain("语音听写与朗读");
    expect(hostsHtml).toContain("桌面高精度");
    expect(hostsHtml).toContain("本机实时");
    expect(hostsHtml).toContain("桌面引擎就绪");
    expect(hostsHtml).toContain("听写语言");
    expect(hostsHtml).toContain("朗读语速");
  });

  it("matches Desktop chronological thinking/tool interleaving, persisted+live dedup merge, and steered badge", () => {
    const sess = makeSession({ id: "sess-order" });
    useMobileStore.setState({
      sessions: [sess],
      activeSessionId: sess.id,
      transcript: {
        session: sess,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
        loading: false,
        error: null,
      },
    });

    const store = useMobileStore.getState();
    // Simulate realistic Desktop event stream: thinking1 -> read_file -> thinking2 -> edit_file
    store.handleAgyEvent({
      type: "turn_started",
      sessionId: sess.id,
      turnId: "t-live",
      startedAt: Date.now(),
    });
    store.handleAgyEvent({
      type: "thinking_delta",
      sessionId: sess.id,
      turnId: "t-live",
      delta: "第一步先检查配置文件",
    });
    store.handleAgyEvent({
      type: "tool_call",
      sessionId: sess.id,
      turnId: "t-live",
      toolCallId: "tc-read-1",
      title: "read_file",
      kind: "read",
      status: "completed",
      rawInput: { Path: "/repo/package.json" },
    });
    store.handleAgyEvent({
      type: "thinking_delta",
      sessionId: sess.id,
      turnId: "t-live",
      delta: "第二步更新移动端组件",
    });
    store.handleAgyEvent({
      type: "tool_call",
      sessionId: sess.id,
      turnId: "t-live",
      toolCallId: "tc-edit-1",
      title: "edit_file",
      kind: "edit",
      status: "in_progress",
      rawInput: { Path: "/repo/apps/mobile/src/screens/ChatScreen.tsx" },
    });

    const liveState = useMobileStore.getState().liveStream;
    const timeline = resolveEffectiveLiveTimeline(liveState);
    expect(timeline.map((i) => i.kind)).toEqual(["thinking", "tool", "thinking", "tool"]);

    const html = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );

    const idxThink1 = html.indexOf("第一步先检查配置文件");
    const idxRead = html.indexOf("读取 package.json");
    const idxThink2 = html.indexOf("第二步更新移动端组件");
    const idxEdit = html.indexOf("编辑 ChatScreen.tsx");
    expect(idxThink1).toBeGreaterThan(-1);
    expect(idxRead).toBeGreaterThan(idxThink1);
    expect(idxThink2).toBeGreaterThan(idxRead);
    expect(idxEdit).toBeGreaterThan(idxThink2);

    // Persisted + live dedup merge should not duplicate tc-read-1 or thinking1
    const persistedBlocks = [
      {
        id: "p-u1",
        sessionId: sess.id,
        turnId: "t-live",
        role: "user" as const,
        kind: "text" as const,
        payload: { text: "帮我查配置并修改" },
        seq: 1,
        createdAt: 1000,
      },
      {
        id: "p-th1",
        sessionId: sess.id,
        turnId: "t-live",
        role: "assistant" as const,
        kind: "thinking" as const,
        payload: { text: "第一步先检查配置文件" },
        seq: 2,
        createdAt: 1010,
      },
      {
        id: "p-tc1",
        sessionId: sess.id,
        turnId: "t-live",
        role: "assistant" as const,
        kind: "tool_call" as const,
        payload: {
          toolCallId: "tc-read-1",
          title: "read_file",
          kind: "read",
          status: "completed",
          rawInput: { Path: "/repo/package.json" },
        },
        seq: 3,
        createdAt: 1020,
      },
    ];
    const merged = mergePersistedAndLiveProcessEntries(persistedBlocks, "t-live", timeline, false);
    expect(merged).toHaveLength(4);
    expect(merged.map((m) => m.kind)).toEqual(["thinking", "tool", "thinking", "tool"]);

    const filtered = filterSupersededLiveBlocks(persistedBlocks, {
      activeRunningTurnId: "t-live",
      hasLiveProcess: true,
      hasLiveText: false,
    });
    expect(filtered.map((b) => b.id)).toEqual(["p-u1"]);

    // Steered turn seals prior process segment and renders "引导" badge on steered user bubble
    const steeredBlocks = [
      ...persistedBlocks,
      {
        id: "p-steer-u2",
        sessionId: sess.id,
        turnId: "t-live",
        role: "user" as const,
        kind: "text" as const,
        payload: { text: "顺便检查 iOS", steered: true },
        seq: 4,
        createdAt: 2000,
      },
      {
        id: "p-ans",
        sessionId: sess.id,
        turnId: "t-live",
        role: "assistant" as const,
        kind: "text" as const,
        payload: { text: "已完成双端检查。" },
        seq: 5,
        createdAt: 3000,
      },
    ];
    const segments = projectMobileTranscriptSegments(steeredBlocks, {
      activeRunningTurnId: "t-live",
    });
    expect(segments.map((s) => s.type)).toEqual(["block", "process", "block", "block"]);
    const preSteerProc = segments[1];
    expect(preSteerProc?.type === "process" && preSteerProc.sealedBySteer).toBe(true);
    expect(preSteerProc?.type === "process" && preSteerProc.isRunning).toBe(false);

    useMobileStore.setState({
      transcript: {
        session: sess,
        blocks: steeredBlocks,
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
        loading: false,
        error: null,
      },
      liveStream: {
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
      },
    });
    const steeredHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(steeredHtml).toContain("引导");
    expect(steeredHtml).toContain("已完成执行");
    expect(steeredHtml).toContain("已完成双端检查。");
  });
});
