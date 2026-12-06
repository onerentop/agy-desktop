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
import {
  ComposerAssistOverlay,
  detectComposerTrigger,
  SnippetsSheet,
} from "../src/components/ComposerAssistOverlay.tsx";
import { MarkdownView } from "../src/components/MarkdownView.tsx";
import {
  MobileToolImageGallery,
  setCachedMobileToolImage,
} from "../src/components/MobileToolImageGallery.tsx";
import { SessionTopologySheet } from "../src/components/MobileTopologyGraph.tsx";
import { NewSessionModal } from "../src/components/NewSessionModal.tsx";
import { PromptQueueBar } from "../src/components/PromptQueueBar.tsx";
import { QuotaSheet } from "../src/components/QuotaSheet.tsx";
import { SessionActionSheet } from "../src/components/SessionActionSheet.tsx";
import { SessionDrawer } from "../src/components/SessionDrawer.tsx";
import { TodoListSheet, TodoProgressStrip } from "../src/components/TodoListSheet.tsx";
import { TopBar } from "../src/components/TopBar.tsx";
import { WorkspaceToolsSheet } from "../src/components/WorkspaceToolsSheet.tsx";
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
import { useThemeStore } from "../src/utils/theme.ts";
import {
  buildSessionFamilyTree,
  computeDelegationFlowLayout,
  computeSessionForestLayout,
  expandDelegationTools,
} from "../src/utils/topologyLayout.ts";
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
    participantBotIds: [],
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

  it("preserves sequential ordered list numbering across blank lines, nested bullet sub-items, and code blocks", () => {
    const md = [
      "1. **第一项**",
      "   - 子说明 A",
      "   - 子说明 B",
      "",
      "2. **第二项**",
      "   - 子说明 C",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "3. **第三项**",
      "",
      "4. **第四项**",
    ].join("\n");

    const ast = parseSafeMarkdown(md);
    const listBlocks = ast.filter((b) => b.type === "list");
    expect(listBlocks).toHaveLength(2);

    // First ordered list merges item 1 + item 2 with nested sub-lists intact
    expect(listBlocks[0]).toMatchObject({ type: "list", ordered: true, start: 1 });
    if (listBlocks[0]?.type === "list") {
      expect(listBlocks[0].items.map((it) => it.value)).toEqual([1, 2]);
      expect(listBlocks[0].items[0]?.subList?.items).toHaveLength(2);
      expect(listBlocks[0].items[1]?.subList?.items).toHaveLength(1);
    }

    // Second ordered list after fenced code block starts at 3 (not reset to 1!)
    expect(listBlocks[1]).toMatchObject({ type: "list", ordered: true, start: 3 });
    if (listBlocks[1]?.type === "list") {
      expect(listBlocks[1].items.map((it) => it.value)).toEqual([3, 4]);
    }

    const html = renderToStaticMarkup(createElement(MarkdownView, { text: md }));
    expect(html).toContain('start="3"');
    expect(html).toContain('value="2"');
    expect(html).toContain('value="3"');
    expect(html).toContain('value="4"');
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
    expect(askHtml).toContain("跳过 / 拒绝");

    const singleAskHtml = renderToStaticMarkup(
      createElement(AskApprovalCard, {
        request: {
          requestId: "ask-2",
          sessionId: "sess-1",
          toolCallId: "tc-3",
          title: "选择发布方式",
          prompt: "选择发布方式",
          multiSelect: false,
          options: [
            { optionId: "a", label: "(Recommended) 仅推送代码提交" },
            { optionId: "b", label: "暂不推送" },
          ],
          createdAt: Date.now(),
        },
        onRespond: async () => {},
      }),
    );
    expect(singleAskHtml).toContain("仅推送代码提交");
    expect(singleAskHtml).not.toContain("(Recommended)");
    expect(singleAskHtml).toContain(">推荐<");
    expect(singleAskHtml).toContain(">1<");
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

  it("renders Desktop-identical SessionDrawer with Pinned section, collapsible Projects, subagent tree, and Temporary section", () => {
    const now = Date.now();
    useMobileStore.setState({
      projects: [
        {
          id: "proj-main",
          name: "agy-desktop",
          rootPath: "/repo/agy-desktop",
          roots: [
            {
              id: "root-1",
              projectId: "proj-main",
              path: "/repo/agy-desktop",
              isPrimary: true,
              sortOrder: 0,
              createdAt: now - 10_000,
            },
          ],
          pinned: true,
          archived: false,
          sortOrder: 0,
          instructionsEnabled: true,
          remoteHostId: null,
          remotePath: null,
          createdAt: now - 10_000,
          updatedAt: now,
        },
      ],
      sessions: [
        makeSession({
          id: "sess-pinned",
          projectId: "proj-main",
          title: "置顶主线任务",
          pinned: true,
          updatedAt: now - 1_000,
        }),
        makeSession({
          id: "sess-parent",
          projectId: "proj-main",
          title: "多智能体重构",
          worktreePath: "/repo/.wt/feat-tree",
          worktreeBranch: "feat/sidebar-tree",
          updatedAt: now - 2_000,
        }),
        makeSession({
          id: "sess-child-1",
          projectId: "proj-main",
          parentSessionId: "sess-parent",
          title: "子任务：前端排查",
          workerRole: "代码探索者",
          workerStatus: "running",
          createdAt: now - 1_500,
          updatedAt: now - 500,
        }),
        makeSession({
          id: "sess-temp",
          projectId: null,
          title: "随手问个问题",
          updatedAt: now - 3_000,
        }),
        makeSession({
          id: "sess-sched",
          projectId: "proj-main",
          title: "定时巡检任务",
          isScheduled: true,
          updatedAt: now - 4_000,
        }),
      ],
      activeSessionId: "sess-parent",
    });

    const html = renderToStaticMarkup(
      createElement(SessionDrawer, {
        open: true,
        onClose: () => {},
        onSelectSession: () => {},
        onOpenNewSession: () => {},
      }),
    );

    // Pinned section -> Projects section -> Temporary section order matches Desktop Sidebar
    const idxPinned = html.indexOf("已置顶");
    const idxProjects = html.indexOf("agy-desktop");
    const idxTemp = html.indexOf("临时会话");
    expect(idxPinned).toBeGreaterThan(-1);
    expect(idxProjects).toBeGreaterThan(idxPinned);
    expect(idxTemp).toBeGreaterThan(idxProjects);

    // Worktree branch pill, subagent running badge, child role badge & auto-expanded child row
    expect(html).toContain("置顶主线任务");
    expect(html).toContain("feat/sidebar-tree");
    expect(html).toContain("1/1");
    expect(html).toContain("子任务：前端排查");
    expect(html).toContain("代码探索者");
    expect(html).toContain("随手问个问题");
    // Scheduled sessions must be excluded from main sidebar list like Desktop
    expect(html).not.toContain("定时巡检任务");
    // Sort trigger exists
    expect(html).toContain("排序会话");
  });

  it("renders unified two-tier mobile Composer (attachment + mode/perm + model), TopBar quota pill, and QuotaSheet", () => {
    const sess = makeSession({
      id: "sess-composer",
      mode: "agent",
      permissionMode: "auto",
      modelId: "gemini-4-neon",
    });
    const now = Date.now();
    useMobileStore.setState({
      sessions: [sess],
      activeSessionId: sess.id,
      models: [
        {
          id: "gemini-4-neon",
          name: "Gemini 4 Neon",
          thoughtLevels: [
            { value: "low", label: "低" },
            { value: "high", label: "高" },
          ],
        },
      ],
      capabilities: {
        projects: true,
        models: true,
        createSession: true,
        updateSession: true,
        diff: true,
        plans: true,
        approvals: true,
        attachments: true,
        quota: true,
      },
      quota: {
        data: {
          state: "available",
          authMethod: "oauth-personal",
          profileName: "pro-user",
          credentialSource: "cli",
          summary: "额度正常",
          details: "ok",
          checkedAt: now,
          tierName: "Antigravity Pro",
          officialQuota: {
            groups: [
              {
                name: "Gemini 旗舰组",
                buckets: [
                  {
                    id: "b1",
                    name: "Gemini 4 Neon",
                    window: "5 小时滚动配额",
                    remainingFraction: 0.42,
                    resetTime: new Date(now + 2 * 3_600_000).toISOString(),
                  },
                ],
              },
            ],
            fetchedAt: now,
            profileSlug: "pro-user",
          },
        },
        loading: false,
        error: null,
        fetchedAt: now,
      },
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

    // ChatScreen unified bottom bar includes attachment button, mode/perm pill, and model pill
    const chatHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(chatHtml).toContain("添加附件");
    expect(chatHtml).toContain("切换模式与权限");
    expect(chatHtml).toContain("切换模型与思考深度");
    expect(chatHtml).toContain("Agent");
    expect(chatHtml).toContain("Auto");
    expect(chatHtml).toContain("Gemini 4 Neon");
    // No redundant /plan chip or Diff chip above composer anymore
    expect(chatHtml).not.toContain("/plan");

    // TopBar shows clean quota pill with lowest remaining percent (42%)
    const topBarHtml = renderToStaticMarkup(
      createElement(TopBar, {
        activeTab: "chat",
        onToggleDrawer: () => {},
        onOpenNewSession: () => {},
        onOpenQuota: () => {},
      }),
    );
    expect(topBarHtml).toContain("42%");
    expect(topBarHtml).toContain("查看模型额度");

    // QuotaSheet displays tier, group, bar percent, and reset countdown
    const quotaHtml = renderToStaticMarkup(
      createElement(QuotaSheet, { open: true, onClose: () => {} }),
    );
    expect(quotaHtml).toContain("模型剩余额度");
    expect(quotaHtml).toContain("Antigravity Pro");
    expect(quotaHtml).toContain("Gemini 旗舰组");
    expect(quotaHtml).toContain("42%");
    expect(quotaHtml).toContain("后重置");

    // HostsScreen also includes quota panel & new capabilities
    const hostsHtml = renderToStaticMarkup(createElement(HostsScreen, { onOpenPairNew: () => {} }));
    expect(hostsHtml).toContain("模型剩余额度");
    expect(hostsHtml).toContain("附件上传");
    expect(hostsHtml).toContain("额度查询");
  });

  it("renders inline delegation topology graphs in ChatScreen and full family SessionTopologySheet", () => {
    const now = Date.now();
    const rootSess = makeSession({
      id: "sess-topo-root",
      projectId: "proj-1",
      title: "重构手机端架构",
      mode: "agent",
      permissionMode: "auto",
      modelId: "gemini-4",
      createdAt: now - 120_000,
      updatedAt: now - 2_000,
    });
    const childA = makeSession({
      ...rootSess,
      id: "sess-topo-child-a",
      title: "前端目录结构分析",
      parentSessionId: rootSess.id,
      workerRole: "前端分析",
      workerTask: "分析前端组件",
      workerStatus: "completed",
      workerSummary: "已梳理 12 个页面组件",
      worktreeBranch: "feat/ui-scan",
      createdAt: now - 90_000,
      updatedAt: now - 30_000,
    });
    const childB = makeSession({
      ...rootSess,
      id: "sess-topo-child-b",
      title: "后端接口审计",
      parentSessionId: rootSess.id,
      workerRole: "后端审计",
      workerTask: "审计 API 接口",
      workerStatus: "running",
      createdAt: now - 80_000,
      updatedAt: now - 1_000,
    });
    const grandChild = makeSession({
      ...rootSess,
      id: "sess-topo-grand-1",
      title: "权限中间件深查",
      parentSessionId: childB.id,
      workerRole: "安全审查",
      workerStatus: "running",
      createdAt: now - 40_000,
      updatedAt: now - 1_000,
    });

    const allSessions = [rootSess, childA, childB, grandChild];
    const runningSet = new Set([childB.id, grandChild.id]);

    // 1. Pure topology layout & family tree contracts
    const family = buildSessionFamilyTree({
      sessions: allSessions,
      activeSessionId: childB.id,
      runningSessionIds: runningSet,
      pendingApprovalCountBySession: { [grandChild.id]: 1 },
    });
    expect(family).not.toBeNull();
    expect(family!.rootSessionId).toBe(rootSess.id);
    expect(family!.totalNodes).toBe(4);
    expect(family!.runningNodes).toBe(2);
    expect(family!.pendingApprovalNodes).toBe(1);
    expect(family!.isViewingChild).toBe(true);

    const forestLayout = computeSessionForestLayout({
      roots: [family!.root],
      runningSessionIds: runningSet,
    });
    expect(forestLayout.placements).toHaveLength(4);
    expect(forestLayout.edges).toHaveLength(3);
    expect(forestLayout.width).toBeGreaterThan(500);

    const expanded = expandDelegationTools([
      {
        kind: "tool",
        id: "b-del",
        toolCallId: "tc-batch-1",
        title: "delegate_task",
        rawTitle: "mcp_agy-browser_delegate_task",
        category: "agent",
        status: "in_progress",
        rawInput: {
          tasks: [
            { title: "前端目录结构分析", role: "前端分析", task: "分析前端组件" },
            { title: "后端接口审计", role: "后端审计", task: "审计 API 接口" },
          ],
        },
        output: JSON.stringify({
          batch: true,
          results: [
            {
              title: "前端目录结构分析",
              role: "前端分析",
              childSessionId: childA.id,
              status: "completed",
              durationMs: 14_000,
            },
            {
              title: "后端接口审计",
              role: "后端审计",
              childSessionId: childB.id,
              status: "running",
            },
          ],
        }),
      },
    ]);
    expect(expanded).toHaveLength(2);

    const flowLayout = computeDelegationFlowLayout({
      workers: [
        {
          id: "w1",
          childSessionId: childA.id,
          title: "前端目录结构分析",
          role: "前端分析",
          status: "completed",
        },
        {
          id: "w2",
          childSessionId: childB.id,
          title: "后端接口审计",
          role: "后端审计",
          status: "running",
        },
      ],
    });
    expect(flowLayout.workerBoxes).toHaveLength(2);
    expect(flowLayout.edges).toHaveLength(4);

    // 2. ChatScreen displays inline delegation topology graph & top family banner
    useMobileStore.setState({
      sessions: allSessions,
      activeSessionId: rootSess.id,
      transcript: {
        session: rootSess,
        blocks: [
          {
            id: "u1",
            sessionId: rootSess.id,
            turnId: "turn-1",
            role: "user",
            kind: "text",
            payload: { text: "并行分析前后端模块" },
            seq: 1,
            createdAt: now - 100_000,
          },
          {
            id: "t1",
            sessionId: rootSess.id,
            turnId: "turn-1",
            role: "assistant",
            kind: "tool_call",
            payload: {
              toolCallId: "tc-batch-1",
              title: "delegate_task",
              kind: "other",
              status: "completed",
              rawInput: {
                tasks: [
                  { title: "前端目录结构分析", role: "前端分析", task: "分析前端组件" },
                  { title: "后端接口审计", role: "后端审计", task: "审计 API 接口" },
                ],
              },
              output: JSON.stringify({
                batch: true,
                results: [
                  {
                    title: "前端目录结构分析",
                    role: "前端分析",
                    childSessionId: childA.id,
                    status: "completed",
                    durationMs: 14_000,
                  },
                  {
                    title: "后端接口审计",
                    role: "后端审计",
                    childSessionId: childB.id,
                    status: "running",
                  },
                ],
              }),
            },
            seq: 2,
            createdAt: now - 95_000,
          },
          {
            id: "a1",
            sessionId: rootSess.id,
            turnId: "turn-1",
            role: "assistant",
            kind: "text",
            payload: { text: "已启动两个并行子智能体分析模块。" },
            seq: 3,
            createdAt: now - 10_000,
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
    // Top session family topology banner
    expect(chatHtml).toContain("chat-topology-banner");
    expect(chatHtml).toContain("会话拓扑 · 4 节点");
    expect(chatHtml).toContain("2 运行中");
    // Inline delegation topology graph stays directly visible even when process pill is collapsed
    expect(chatHtml).toContain("mobile-subagent-group-card");
    expect(chatHtml).toContain("mobile-delegation-topology-graph");
    expect(chatHtml).toContain("前端目录结构分析");
    expect(chatHtml).toContain("后端接口审计");
    expect(chatHtml).toContain("权限中间件深查");
    expect(chatHtml).toContain("等待子智能体返回");

    // 3. Full SessionTopologySheet renders parent -> child -> grandchild forest with return button
    const sheetHtml = renderToStaticMarkup(
      createElement(SessionTopologySheet, {
        open: true,
        onClose: () => {},
        family,
        runningSessionIds: runningSet,
        activeSessionId: childB.id,
        pendingApprovalCountBySession: { [grandChild.id]: 1 },
        onSelectSession: () => {},
        onStopSession: () => {},
      }),
    );
    expect(sheetHtml).toContain("mobile-session-forest-graph");
    expect(sheetHtml).toContain("会话拓扑图");
    expect(sheetHtml).toContain("4 节点");
    expect(sheetHtml).toContain("重构手机端架构");
    expect(sheetHtml).toContain("权限中间件深查");
    expect(sheetHtml).toContain("返回主会话");
  });

  it("renders Desktop-aligned session actions button in SessionDrawer and full SessionActionSheet", () => {
    const now = Date.now();
    const activeSess = makeSession({
      id: "sess-act-1",
      title: "核心业务开发",
      pinned: true,
      worktreePath: "/repo/.wt/feat",
      worktreeBranch: "feat/mobile-actions",
      updatedAt: now - 1000,
    });
    const archivedSess = makeSession({
      id: "sess-act-2",
      title: "已完成的旧任务",
      archived: true,
      updatedAt: now - 50_000,
    });

    useMobileStore.setState({
      sessions: [activeSess, archivedSess],
      activeSessionId: activeSess.id,
      capabilities: {
        projects: true,
        models: true,
        createSession: true,
        updateSession: true,
        deleteSession: true,
        forkSession: true,
        diff: true,
        plans: true,
        approvals: true,
      },
    });

    const drawerHtml = renderToStaticMarkup(
      createElement(SessionDrawer, {
        open: true,
        onClose: () => {},
        onSelectSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(drawerHtml).toContain("更多会话操作：核心业务开发");
    expect(drawerHtml).toContain("已归档 1");

    const sheetHtml = renderToStaticMarkup(
      createElement(SessionActionSheet, {
        session: activeSess,
        isRunning: false,
        onClose: () => {},
        onSelectSession: () => {},
      }),
    );
    expect(sheetHtml).toContain("session-action-sheet");
    expect(sheetHtml).toContain("重命名");
    expect(sheetHtml).toContain("取消置顶");
    expect(sheetHtml).toContain("创建分支");
    expect(sheetHtml).toContain("复制会话引用");
    expect(sheetHtml).toContain("复制对话内容");
    expect(sheetHtml).toContain("导出 Markdown");
    expect(sheetHtml).toContain("归档会话");
    expect(sheetHtml).toContain("删除会话");
    expect(sheetHtml).toContain("feat/mobile-actions");
  });

  it("does not short-circuit archived-only SessionDrawer when showing archived or searching", () => {
    const archivedOnly = makeSession({
      id: "sess-archived-only-1",
      projectId: null,
      title: "历史归档排查记录",
      archived: true,
    });

    useMobileStore.setState({
      projects: [],
      sessions: [archivedOnly],
      activeSessionId: null,
    });

    // 默认折叠已归档时：主体显示空态，但底部仍展示「已归档 1」切换按钮
    const collapsedHtml = renderToStaticMarkup(
      createElement(SessionDrawer, {
        open: true,
        onClose: () => {},
        onSelectSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(collapsedHtml).toContain("暂无远程会话");
    expect(collapsedHtml).toContain("已归档 1");
    expect(collapsedHtml).not.toContain("历史归档排查记录");

    // 点击显示已归档时：不再被空态分支短路，直接渲染已归档列表
    const expandedHtml = renderToStaticMarkup(
      createElement(SessionDrawer, {
        open: true,
        initialShowArchived: true,
        onClose: () => {},
        onSelectSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(expandedHtml).not.toContain("暂无远程会话");
    expect(expandedHtml).toContain("历史归档排查记录");
    expect(expandedHtml).toContain('aria-pressed="true"');

    // 搜索已归档关键字时：即使未手动打开已归档，也不应被空态短路隐藏
    const searchHtml = renderToStaticMarkup(
      createElement(SessionDrawer, {
        open: true,
        initialQuery: "历史归档",
        onClose: () => {},
        onSelectSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(searchHtml).not.toContain("未找到包含");
    expect(searchHtml).toContain("匹配 1 / 1 个会话");
    expect(searchHtml).toContain("历史归档排查记录");
  });

  it("counts pending approvals.plans in ChatScreen pendingApprovalCountBySession and topology banner", () => {
    const now = Date.now();
    const rootSess = makeSession({
      id: "sess-plan-root",
      title: "主控会话",
      createdAt: now - 60_000,
      updatedAt: now - 1_000,
    });
    const childSess = makeSession({
      id: "sess-plan-child",
      title: "子任务方案审阅",
      parentSessionId: rootSess.id,
      workerRole: "架构师",
      workerStatus: "completed",
      createdAt: now - 30_000,
      updatedAt: now - 500,
    });
    const pendingPlan: PlanApproval = {
      id: "plan-pending-1",
      sessionId: childSess.id,
      turnId: "turn-p1",
      kind: "plan",
      version: 1,
      title: "迁移存储层方案",
      planMarkdown: "## 计划\n- 迁移表结构",
      status: "pending",
      approvedPermissionMode: null,
      artifactRelPath: null,
      artifactSha256: null,
      executionState: null,
      createdAt: now,
      resolvedAt: null,
    };
    const approvedPlan: PlanApproval = {
      ...pendingPlan,
      id: "plan-approved-2",
      status: "approved",
      resolvedAt: now,
    };

    useMobileStore.setState({
      sessions: [rootSess, childSess],
      activeSessionId: rootSess.id,
      transcript: {
        session: rootSess,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
        loading: false,
        error: null,
      },
      approvals: {
        permissions: [],
        asks: [],
        plans: [pendingPlan, approvedPlan],
      },
    });

    const withPendingPlanHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(withPendingPlanHtml).toContain("其他会话有 1 项待审批");
    expect(withPendingPlanHtml).toContain("chat-topology-banner");
    expect(withPendingPlanHtml).toContain("bg-[var(--status-warning-soft)]");

    // 仅存在已审批（非 pending）计划时，不计入待审批数量
    useMobileStore.setState({
      approvals: {
        permissions: [],
        asks: [],
        plans: [approvedPlan],
      },
    });
    const resolvedOnlyHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(resolvedOnlyHtml).not.toContain("其他会话有");
    expect(resolvedOnlyHtml).not.toContain("bg-[var(--status-warning-soft)]");
  });

  it("preserves per-session composer drafts across ChatScreen mounts and keeps ChatScreen mounted in App", () => {
    const sessA = makeSession({ id: "sess-draft-a", title: "会话 A" });
    const sessB = makeSession({ id: "sess-draft-b", title: "会话 B" });

    const now = Date.now();
    useMobileStore.setState({
      hosts: [
        {
          id: "host-draft-1",
          name: "测试主机",
          baseUrl: "http://127.0.0.1:39393",
          token: "tok-draft-123456",
          connectionKind: "lan",
          deviceId: "dev-draft-1",
          deviceLabel: "iPhone",
          latencyMs: 12,
          createdAt: now,
          updatedAt: now,
          lastConnectedAt: now,
        },
      ],
      activeHostId: "host-draft-1",
      connectionStatus: "live",
      sessions: [sessA, sessB],
      activeSessionId: sessA.id,
      transcript: {
        session: sessA,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
        loading: false,
        error: null,
      },
    });

    useMobileStore.getState().setSessionDraft(sessA.id, "会话 A 未发送草稿");
    useMobileStore.getState().setSessionDraft(sessB.id, "会话 B 未发送草稿");

    // App 保持 ChatScreen 常驻挂载并展示当前会话草稿
    const appHtml = renderToStaticMarkup(createElement(App));
    expect(appHtml).toContain("会话 A 未发送草稿");

    // 切换活跃会话后读取对应草稿，切回后原草稿保持不丢失
    useMobileStore.setState({
      activeSessionId: sessB.id,
      transcript: {
        ...useMobileStore.getState().transcript,
        session: sessB,
      },
    });
    const chatBHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(chatBHtml).toContain("会话 B 未发送草稿");
    expect(chatBHtml).not.toContain("会话 A 未发送草稿");

    useMobileStore.setState({
      activeSessionId: sessA.id,
      transcript: {
        ...useMobileStore.getState().transcript,
        session: sessA,
      },
    });
    const chatARemountHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(chatARemountHtml).toContain("会话 A 未发送草稿");

    // 显式清空后草稿才移除
    useMobileStore.getState().clearSessionComposer(sessA.id);
    const chatAClearedHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(chatAClearedHtml).not.toContain("会话 A 未发送草稿");
  });

  it("renders Stage 3 chat upgrades: PromptQueueBar, running dual stop+queue buttons, ComposerAssistOverlay, SnippetsSheet, TodoProgressStrip/Sheet, and copy/quote/search/tools", () => {
    // 1. detectComposerTrigger pure contract
    expect(detectComposerTrigger("查看 @src/App", 11)).toEqual({
      kind: "file",
      query: "src/App",
      start: 3,
      end: 11,
    });
    expect(detectComposerTrigger("/comp", 5)).toEqual({
      kind: "slash",
      query: "comp",
      start: 0,
      end: 5,
    });
    expect(detectComposerTrigger("普通消息 email@example.com", 24)).toBeNull();

    // 2. ChatScreen with running queue + todos + assistant reply + draft + workspace tools entry
    const sess = makeSession({ id: "sess-stage3", title: "第 3 阶段联调" });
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
        promptQueue: true,
        contextPicker: true,
        compact: true,
        todos: true,
        files: true,
      },
      draftsBySession: {
        [sess.id]: "顺便跑一下移动端构建",
      },
      transcript: {
        session: sess,
        blocks: [
          {
            id: "b-ai-1",
            sessionId: sess.id,
            turnId: "t1",
            role: "assistant",
            kind: "text",
            payload: { text: "已经定位到登录回调丢失的原因。" },
            seq: 1,
            createdAt: Date.now(),
          },
        ],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        queuedPrompts: [
          {
            id: "q-stage3-1",
            text: "排查完成后帮我补充单测",
            attachments: [
              {
                name: "err.png",
                path: "/tmp/err.png",
                mimeType: "image/png",
                type: "image",
              },
            ],
            createdAt: Date.now(),
          },
        ],
        todos: [
          {
            id: "td-1",
            sessionId: sess.id,
            content: "分析报错日志",
            status: "completed",
            priority: "high",
            sortOrder: 0,
            updatedAt: Date.now(),
          },
          {
            id: "td-2",
            sessionId: sess.id,
            content: "修复登录回调",
            status: "in_progress",
            priority: "high",
            sortOrder: 1,
            updatedAt: Date.now(),
          },
        ],
        isRunning: true,
        loading: false,
        error: null,
      },
    });

    const chatHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onOpenWorkspaceTools: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );

    // #1 Queue bar & running dual Stop + Queue buttons
    expect(chatHtml).toContain("prompt-queue-bar");
    expect(chatHtml).toContain("发送队列 · 1 条待执行");
    expect(chatHtml).toContain("排查完成后帮我补充单测");
    expect(chatHtml).toContain("1 个附件");
    expect(chatHtml).toContain("立即引导");
    expect(chatHtml).toContain("停止生成");
    expect(chatHtml).toContain("加入发送队列");
    expect(chatHtml).toContain(">排队<");

    // #4 Todo progress strip
    expect(chatHtml).toContain("chat-todo-strip");
    expect(chatHtml).toContain("任务进度 1/2");
    expect(chatHtml).toContain("进行中：修复登录回调");

    // #8 Copy/Quote actions, Search & Workspace Tools entry
    expect(chatHtml).toContain("复制回复");
    expect(chatHtml).toContain("引用回复");
    expect(chatHtml).toContain("搜索对话");
    expect(chatHtml).toContain("工作区工具");

    // Standalone overlays & sheets render cleanly
    const slashOverlayHtml = renderToStaticMarkup(
      createElement(ComposerAssistOverlay, {
        trigger: { kind: "slash", query: "", start: 0, end: 1 },
        sessionId: sess.id,
        isRunning: false,
        onClose: () => {},
        onSelectFile: () => {},
        onSelectSkill: () => {},
        onRunCompact: () => {},
      }),
    );
    expect(slashOverlayHtml).toContain("composer-assist-overlay");
    expect(slashOverlayHtml).toContain("/compact");
    expect(slashOverlayHtml).toContain("压缩当前会话历史上下文");

    const snippetsHtml = renderToStaticMarkup(
      createElement(SnippetsSheet, {
        open: true,
        onClose: () => {},
        onApplySnippet: () => {},
      }),
    );
    expect(snippetsHtml).toContain("snippets-sheet");
    expect(snippetsHtml).toContain("只读排查并给根因");
    expect(snippetsHtml).toContain("内置");

    const todoSheetHtml = renderToStaticMarkup(
      createElement(TodoListSheet, {
        open: true,
        todos: useMobileStore.getState().transcript.todos ?? [],
        onClose: () => {},
      }),
    );
    expect(todoSheetHtml).toContain("todo-list-sheet");
    expect(todoSheetHtml).toContain("已完成 1 / 2 项");
    expect(todoSheetHtml).toContain("修复登录回调");

    const queueBarHtml = renderToStaticMarkup(createElement(PromptQueueBar));
    expect(queueBarHtml).toContain("立即引导");

    const stripHtml = renderToStaticMarkup(
      createElement(TodoProgressStrip, {
        todos: useMobileStore.getState().transcript.todos ?? [],
        onOpenSheet: () => {},
      }),
    );
    expect(stripHtml).toContain("任务进度 1/2");
  });

  it("renders Stage 4 upgrades: WorkspaceToolsSheet (files/bg/preview), DiffScreen (annotate/snapshots/commit), NewSessionModal (worktree/model), and HostsScreen (notification prefs & capabilities)", () => {
    const now = Date.now();
    const sess = makeSession({ id: "sess-stage4", title: "第 4 阶段验证" });
    useMobileStore.setState({
      projects: [
        {
          id: "proj-1",
          name: "agy-desktop",
          rootPath: "/workspace/agy-desktop",
          pinned: false,
          archived: false,
          sortOrder: 0,
          instructionsEnabled: true,
          remoteHostId: null,
          remotePath: null,
          roots: [],
          createdAt: now,
          updatedAt: now,
        },
      ],
      models: [
        {
          id: "gemini-2.5-pro",
          name: "Gemini 2.5 Pro",
          thoughtLevels: [{ value: "high", label: "High" }],
        },
        {
          id: "claude-sonnet-4",
          name: "Claude Sonnet 4",
          thoughtLevels: [],
        },
      ],
      defaultModelId: "gemini-2.5-pro",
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
      diff: {
        status: { isGitRepo: true, branch: "feat/stage4", dirtyCount: 1 },
        entries: [
          {
            relPath: "apps/mobile/src/App.tsx",
            status: "modified",
            diff: "@@ -1,2 +1,3 @@\n const a = 1;\n+const b = 2;",
          },
        ],
        projectPath: "/workspace/agy-desktop",
        loading: false,
        error: null,
        fetchedAt: now,
      },
      notificationPrefs: {
        onApproval: true,
        onComplete: true,
        onError: false,
      },
    });

    // 1. WorkspaceToolsSheet renders all 3 tabs cleanly
    const filesSheetHtml = renderToStaticMarkup(
      createElement(WorkspaceToolsSheet, {
        open: true,
        initialTab: "files",
        onClose: () => {},
        onInsertFileRef: () => {},
      }),
    );
    expect(filesSheetHtml).toContain("workspace-tools-sheet");
    expect(filesSheetHtml).toContain(">文件<");
    expect(filesSheetHtml).toContain(">后台日志<");
    expect(filesSheetHtml).toContain(">预览<");
    expect(filesSheetHtml).toContain("过滤工作区文件名");

    const bgSheetHtml = renderToStaticMarkup(
      createElement(WorkspaceToolsSheet, {
        open: true,
        initialTab: "bg",
        onClose: () => {},
        onInsertFileRef: () => {},
      }),
    );
    expect(bgSheetHtml).toContain("后台命令 · 0 个任务");

    const previewSheetHtml = renderToStaticMarkup(
      createElement(WorkspaceToolsSheet, {
        open: true,
        initialTab: "preview",
        onClose: () => {},
        onInsertFileRef: () => {},
      }),
    );
    expect(previewSheetHtml).toContain("未发现活跃的本地 Dev Server");

    // 2. DiffScreen exposes snapshots rollback, git commit & file/line annotation buttons
    const diffHtml = renderToStaticMarkup(createElement(DiffScreen, { onJumpToChat: () => {} }));
    expect(diffHtml).toContain("回滚快照");
    expect(diffHtml).toContain("提交变更");
    expect(diffHtml).toContain("批注文件 apps/mobile/src/App.tsx");
    expect(diffHtml).toContain("点击针对此行批注并回传 Agent");

    // 3. NewSessionModal exposes Worktree toggle (when Git repo probed) & initial model selector
    const modalHtml = renderToStaticMarkup(
      createElement(NewSessionModal, {
        open: true,
        initialProjectId: "proj-1",
        initialWorktreeProbe: {
          isGitRepo: true,
          hasCommits: true,
          isDetachedHead: false,
          isDirty: false,
          currentBranch: "main",
          canCreate: true,
          reason: null,
        },
        onClose: () => {},
        onCreated: () => {},
      }),
    );
    expect(modalHtml).toContain("new-session-worktree-section");
    expect(modalHtml).toContain("Git Worktree 隔离分支");
    expect(modalHtml).toContain("基于 main 创建独立工作树");
    expect(modalHtml).toContain("初始模型");
    expect(modalHtml).toContain("Gemini 2.5 Pro");
    expect(modalHtml).toContain("Claude Sonnet 4");

    // 4. HostsScreen renders Notification Prefs card & all new capability tags
    const hostsHtml = renderToStaticMarkup(createElement(HostsScreen, { onOpenPairNew: () => {} }));
    expect(hostsHtml).toContain("notification-prefs-card");
    expect(hostsHtml).toContain("推送通知设置");
    expect(hostsHtml).toContain("待审批提醒");
    expect(hostsHtml).toContain("任务完成提醒");
    expect(hostsHtml).toContain("异常报错提醒");
    for (const label of [
      "排队引导",
      "上下文补全",
      "快照回滚",
      "文件浏览",
      "后台日志",
      "Worktree",
      "Git 提交",
      "本地预览",
    ]) {
      expect(hostsHtml).toContain(label);
    }
  });

  it("enforces strict sandbox without allow-same-origin on WorkspaceToolsSheet preview iframes", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const sheetSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/WorkspaceToolsSheet.tsx"),
      "utf8",
    );
    const sandboxMatches = [...sheetSrc.matchAll(/sandbox="([^"]*)"/g)].map((m) => m[1]);
    expect(sandboxMatches.length).toBeGreaterThanOrEqual(2);
    for (const val of sandboxMatches) {
      expect(val).toBe("allow-scripts allow-forms");
      expect(val).not.toContain("allow-same-origin");
    }
  });

  it("renders inline Visual Replies (html:viz/viz/svg in MarkdownView, hoisted html_render in ChatScreen) with strict iframe sandbox", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");

    // 1. VisualRenderCard source MUST use strict sandbox and NEVER contain allow-same-origin
    const cardSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/VisualRenderCard.tsx"),
      "utf8",
    );
    expect(cardSrc).not.toContain("allow-same-origin");
    const sandboxMatches = [...cardSrc.matchAll(/sandbox="([^"]*)"/g)].map((m) => m[1]);
    expect(sandboxMatches.length).toBeGreaterThanOrEqual(2);
    for (const val of sandboxMatches) {
      expect(val).toBe("allow-scripts allow-forms");
    }

    // 2. MarkdownView renders html:viz, viz, and svg blocks as VisualRenderCard
    const mdHtml = renderToStaticMarkup(
      createElement(MarkdownView, {
        text: [
          "图表示例：",
          "```html:viz",
          "<div><strong>吞吐对比</strong></div>",
          "```",
          "```viz",
          "<section>指标卡片</section>",
          "```",
          "```svg",
          '<svg viewBox="0 0 100 40"><rect width="100" height="40" /></svg>',
          "```",
        ].join("\n"),
      }),
    );
    const cardHits = mdHtml.match(/data-testid="mobile-visual-render-card"/g) ?? [];
    expect(cardHits).toHaveLength(3);
    expect(mdHtml).toContain('sandbox="allow-scripts allow-forms"');
    expect(mdHtml).not.toContain("allow-same-origin");

    // 3. ChatScreen hoists completed html_render out of collapsed process block and skips duplicate in_progress snapshot
    const now = Date.now();
    const sess = makeSession({ id: "sess-visual", title: "视觉图表会话" });
    useMobileStore.setState({
      sessions: [sess],
      activeSessionId: sess.id,
      capabilities: {
        ...useMobileStore.getState().capabilities,
        visualRenders: true,
      },
      transcript: {
        session: sess,
        blocks: [
          {
            id: "u-vis-1",
            sessionId: sess.id,
            turnId: "turn-vis-1",
            role: "user",
            kind: "text",
            payload: { text: "画一个延迟对比图" },
            seq: 1,
            createdAt: now - 3000,
          },
          {
            id: "tc-vis-pending",
            sessionId: sess.id,
            turnId: "turn-vis-1",
            role: "assistant",
            kind: "tool_call",
            payload: {
              toolCallId: "call-vis-1",
              title: "mcp_agy-browser_html_render",
              kind: "other",
              status: "in_progress",
              rawInput: { title: "延迟对比图", height: 320 },
            },
            seq: 2,
            createdAt: now - 2500,
          },
          {
            id: "tc-vis-done",
            sessionId: sess.id,
            turnId: "turn-vis-1",
            role: "assistant",
            kind: "tool_call",
            payload: {
              toolCallId: "call-vis-1",
              title: "mcp_agy-browser_html_render",
              kind: "other",
              status: "completed",
              rawInput: { title: "延迟对比图", height: 320 },
              output: JSON.stringify({
                ok: true,
                visualRender: {
                  visualId: "vis_mobile_01",
                  title: "延迟对比图",
                  height: 320,
                },
              }),
            },
            seq: 3,
            createdAt: now - 2000,
          },
          {
            id: "tc-vis-dup-same-id",
            sessionId: sess.id,
            turnId: "turn-vis-1",
            role: "assistant",
            kind: "tool_call",
            payload: {
              toolCallId: "call-vis-2",
              title: "mcp_agy-browser_html_render",
              kind: "other",
              status: "completed",
              rawInput: { title: "延迟对比图", height: 320 },
              output: JSON.stringify({
                ok: true,
                visualRender: {
                  visualId: "vis_mobile_01",
                  title: "延迟对比图",
                  height: 320,
                },
              }),
            },
            seq: 4,
            createdAt: now - 1500,
          },
          {
            id: "a-vis-1",
            sessionId: sess.id,
            turnId: "turn-vis-1",
            role: "assistant",
            kind: "text",
            payload: { text: "如上图所示，P95 延迟降低了 42%。" },
            seq: 5,
            createdAt: now - 1000,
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
    expect(chatHtml.match(/data-visual-id="vis_mobile_01"/g) ?? []).toHaveLength(1);
    expect(chatHtml).toContain('data-testid="mobile-visual-render-card"');
    expect(chatHtml).toContain('data-visual-id="vis_mobile_01"');
    expect(chatHtml).toContain("延迟对比图");
    expect(chatHtml).toContain("P95 延迟降低了 42%");
    // No redundant collapsed process step emitted for the skipped in_progress html_render block
    expect(chatHtml).not.toContain("1 项操作");

    // 4. HostsScreen advertises 内联图表 capability badge
    const hostsHtml = renderToStaticMarkup(createElement(HostsScreen, { onOpenPairNew: () => {} }));
    expect(hostsHtml).toContain("内联图表");
  });

  it("renders P1/P2 polish updates across QuotaSheet, SessionActionSheet, SessionDrawer, ChatScreen, and MobileToolImageGallery", () => {
    const sess = makeSession({
      id: "sess-polish-1",
      projectId: "proj-polish",
      title: "交互体验打磨",
    });

    const now = Date.now();
    useMobileStore.setState({
      projects: [
        {
          id: "proj-polish",
          name: "核心工作区",
          rootPath: "/repo/core",
          sortOrder: 0,
          instructionsEnabled: true,
          remoteHostId: null,
          remotePath: null,
          roots: [
            {
              id: "root-polish-1",
              projectId: "proj-polish",
              path: "/repo/core",
              isPrimary: true,
              sortOrder: 0,
              createdAt: now,
            },
          ],
          pinned: false,
          archived: false,
          createdAt: now,
          updatedAt: now,
        },
      ],
      sessions: [sess],
      activeSessionId: sess.id,
      capabilities: {
        projects: true,
        models: true,
        createSession: true,
        updateSession: true,
        forkSession: true,
        diff: true,
        plans: true,
        approvals: true,
        quota: true,
        toolImages: true,
        files: true,
      },
      quota: {
        loading: false,
        error: null,
        fetchedAt: now,
        data: {
          state: "available",
          authMethod: "oauth-personal",
          profileName: "pro-user",
          credentialSource: "cli",
          summary: "额度正常",
          details: "ok",
          checkedAt: now,
          tierName: "Antigravity Pro",
          officialQuota: {
            groups: [
              {
                name: "Gemini Models",
                models: ["Gemini 4 Neon", "Gemini 4 Hydrogen", "Gemini 4 Xenon"],
                buckets: [
                  {
                    id: "g1",
                    name: "主配额",
                    window: "5h",
                    remainingFraction: 0.72,
                    resetTime: null,
                  },
                ],
              },
            ],
            fetchedAt: now,
            profileSlug: "pro-user",
          },
        },
      },
    });

    // P2-5: QuotaSheet renders wrapping model chips instead of comma-joined single-line truncate
    const quotaHtml = renderToStaticMarkup(
      createElement(QuotaSheet, { open: true, onClose: () => {} }),
    );
    expect(quotaHtml).toContain("Gemini 4 Neon");
    expect(quotaHtml).toContain("Gemini 4 Hydrogen");
    expect(quotaHtml).toContain("Gemini 4 Xenon");
    expect(quotaHtml).not.toContain("Gemini 4 Neon, Gemini 4 Hydrogen");
    expect(quotaHtml).toContain('aria-modal="true"');

    // P2-4: SessionActionSheet renders high-contrast 运行中不可用 badge when running
    const actionHtml = renderToStaticMarkup(
      createElement(SessionActionSheet, {
        session: sess,
        isRunning: true,
        onClose: () => {},
      }),
    );
    expect(actionHtml).toContain("运行中不可用");
    expect(actionHtml).toContain("--status-warning-fg");

    // P1-3: SessionDrawer renders empty state for 临时会话 and accessible + button
    const drawerHtml = renderToStaticMarkup(
      createElement(SessionDrawer, {
        open: true,
        onClose: () => {},
        onSelectSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(drawerHtml).toContain("暂无临时会话");
    expect(drawerHtml).toContain("新建临时会话");

    // P1-2: ChatScreen renders balanced top bar with active project name + workspace tools button
    const chatHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(chatHtml).toContain("核心工作区");
    expect(chatHtml).toContain("工作区工具");

    // P2-6: MobileToolImageGallery renders flex layout for single pending image and grid-cols-2 for multiple images
    const singleGalleryHtml = renderToStaticMarkup(
      createElement(MobileToolImageGallery, {
        sessionId: sess.id,
        images: [{ path: "/tmp/one.png", label: "one.png", pending: true }],
      }),
    );
    expect(singleGalleryHtml).not.toContain("grid-cols-2");

    const multiGalleryHtml = renderToStaticMarkup(
      createElement(MobileToolImageGallery, {
        sessionId: sess.id,
        images: [
          { path: "/tmp/a.png", label: "a.png", pending: true },
          { path: "/tmp/b.png", label: "b.png", pending: true },
        ],
      }),
    );
    expect(multiGalleryHtml).toContain("grid-cols-2");

    // User image-only & mixed-attachment blocks render without dropping empty text
    useMobileStore.setState({
      transcript: {
        session: sess,
        blocks: [
          {
            id: "u-img-only",
            sessionId: sess.id,
            turnId: "t-img-1",
            role: "user",
            kind: "text",
            payload: {
              text: "",
              attachments: [{ type: "image", name: "photo.jpg", path: "/tmp/photo.jpg" }],
            },
            seq: 1,
            createdAt: now,
          },
          {
            id: "u-img-file-text",
            sessionId: sess.id,
            turnId: "t-img-2",
            role: "user",
            kind: "text",
            payload: {
              text: "请看这张截图和日志",
              attachments: [
                { type: "image", name: "screen.png", path: "/tmp/screen.png" },
                { type: "file", name: "error.log", path: "/tmp/error.log" },
              ],
            },
            seq: 2,
            createdAt: now + 1,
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
    const userAttachChatHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(userAttachChatHtml).toContain('data-block-id="u-img-only"');
    expect(userAttachChatHtml).toContain('aria-label="photo.jpg"');
    expect(userAttachChatHtml).toContain("error.log");
    expect(userAttachChatHtml).toContain("请看这张截图和日志");

    // When toolImages capability is unavailable, user image attachments still render a visible fallback chip instead of vanishing
    useMobileStore.setState({
      capabilities: {
        ...useMobileStore.getState().capabilities,
        toolImages: false,
      },
    });
    const fallbackGalleryHtml = renderToStaticMarkup(
      createElement(MobileToolImageGallery, {
        sessionId: sess.id,
        showFailedFallback: true,
        images: [{ path: "/tmp/IMG_3991.jpg", label: "IMG_3991.jpg", pending: false }],
      }),
    );
    expect(fallbackGalleryHtml).toContain("IMG_3991.jpg");

    const fallbackChatHtml = renderToStaticMarkup(
      createElement(ChatScreen, {
        controlsOpen: false,
        onOpenApprovalsTab: () => {},
        onJumpToSession: () => {},
        onOpenNewSession: () => {},
      }),
    );
    expect(fallbackChatHtml).toContain("photo.jpg");
    expect(fallbackChatHtml).toContain("screen.png");
  });

  it("supports Quiet Luxury 4-palette switching in useThemeStore and HostsScreen", () => {
    expect(useThemeStore.getState().palette).toBe("porcelain-air");
    useThemeStore.getState().setPalette("linen-ecru");
    expect(useThemeStore.getState().palette).toBe("linen-ecru");
    useThemeStore.getState().setPalette("porcelain-air");

    resetMobileStoreForTest();
    const html = renderToStaticMarkup(createElement(HostsScreen, { onOpenPairNew: () => {} }));
    expect(html).toContain("01 · 晨雾白瓷");
    expect(html).toContain("02 · 亚麻羊皮");
    expect(html).toContain("03 · 汝窑青瓷");
    expect(html).toContain("04 · 雾银钛灰");
  });

  it("renders MobileToolImageGallery lightbox with safe-area padding and bottom close pill", () => {
    useMobileStore.setState({
      capabilities: {
        ...useMobileStore.getState().capabilities,
        toolImages: true,
      },
    });
    setCachedMobileToolImage("sess-lb|/tmp/preview-check.png", {
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      fileName: "preview-check.png",
    });
    const html = renderToStaticMarkup(
      createElement(MobileToolImageGallery, {
        sessionId: "sess-lb",
        initialLightboxIndex: 0,
        images: [{ path: "/tmp/preview-check.png", label: "preview-check.png", pending: false }],
      }),
    );
    expect(html).toContain("safe-area-inset-top");
    expect(html).toContain("safe-area-inset-bottom");
    expect(html).toContain('data-testid="lightbox-bottom-close"');
    expect(html).toContain("关闭预览");
  });
});
