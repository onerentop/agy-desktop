import { afterEach, describe, expect, it, vi } from "vitest";
import { isMutatingToolCall, settleTodosOnTurnEnd } from "../electron/main/agentBridge.ts";
import {
  BuiltInBrowserMcpServer,
  MCP_TOOL_CALL_NAME,
  MCP_TOOL_SEARCH_NAME,
  ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
  ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
  selectMcpToolsForSession,
} from "../electron/main/builtInBrowserMcp.ts";
import type { PreviewBrowserController } from "../electron/main/previewView.ts";
import {
  buildEffectivePrompt,
  hasStrictOutputConstraint,
  isTrivialQuickPrompt,
} from "../electron/main/promptContext.ts";
import { McpSessionTokenRegistry } from "../electron/main/sessionOrchestrationMcp.ts";

describe("speed optimization helpers", () => {
  const servers: BuiltInBrowserMcpServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()?.stop();
    }
  });

  it("classifies read-only vs mutating tool calls conservatively", () => {
    expect(isMutatingToolCall("read", "read_file")).toBe(false);
    expect(isMutatingToolCall("search", "grep")).toBe(false);
    expect(isMutatingToolCall("other", "browser_snapshot")).toBe(false);
    expect(isMutatingToolCall("other", "session_read")).toBe(false);
    expect(isMutatingToolCall("other", "tool_search")).toBe(false);
    expect(isMutatingToolCall("other", "update_steps")).toBe(false);

    expect(isMutatingToolCall("edit", "edit_file")).toBe(true);
    expect(isMutatingToolCall("write", "write_file")).toBe(true);
    expect(isMutatingToolCall("execute", "run_command")).toBe(true);
    expect(isMutatingToolCall("other", "delegate_task")).toBe(true);
    expect(isMutatingToolCall("other", "unknown_custom_mcp_tool")).toBe(true);
    expect(isMutatingToolCall("", "")).toBe(true);
  });

  it("atomically rebinds per-session MCP bearer tokens from prewarm placeholder to real session", () => {
    const registry = new McpSessionTokenRegistry();
    const token = registry.issueForSession("prewarm:abc");
    expect(registry.resolveSessionId(token)).toBe("prewarm:abc");

    expect(registry.rebindSession("prewarm:abc", "sess-real-1")).toBe(true);
    expect(registry.resolveSessionId(token)).toBe("sess-real-1");
    expect(registry.issueForSession("sess-real-1")).toBe(token);

    // Rebinding a missing placeholder returns false safely
    expect(registry.rebindSession("prewarm:missing", "sess-real-2")).toBe(false);

    // Revoking the real session revokes the rebound token
    registry.revokeSession("sess-real-1");
    expect(registry.resolveSessionId(token)).toBeNull();
  });

  it("defers secondary built-in MCP tools behind tool_search + tool_call to shrink per-turn tool schema", async () => {
    const full = selectMcpToolsForSession({
      hasSessionOrchestration: true,
      hasComputerUse: true,
      hasRemoteSsh: true,
      policy: null,
      deferSecondaryTools: false,
    });
    const deferred = selectMcpToolsForSession({
      hasSessionOrchestration: true,
      hasComputerUse: true,
      hasRemoteSsh: true,
      policy: null,
      deferSecondaryTools: true,
    });
    expect(full.tools.length).toBeGreaterThan(20);
    expect(deferred.tools.length).toBeLessThanOrEqual(4);
    expect(deferred.tools.map((t) => t.name)).toContain("delegate_task");
    expect(deferred.tools.map((t) => t.name)).toContain("browser_open");
    expect(deferred.tools.map((t) => t.name)).toContain(MCP_TOOL_SEARCH_NAME);
    expect(deferred.tools.map((t) => t.name)).toContain(MCP_TOOL_CALL_NAME);
    expect(deferred.deferredTools.map((t) => t.name)).toContain("browser_click");
    expect(deferred.deferredTools.map((t) => t.name)).toContain("session_list");

    const tab = {
      tabId: "t1",
      url: "https://example.com/",
      title: "Example",
      canGoBack: false,
      canGoForward: false,
      isLoading: false,
      isLocalHtml: false,
      localFilePath: null,
    };
    const click = vi
      .fn()
      .mockResolvedValue({ ok: true, clicked: "Submit", url: tab.url, title: tab.title });
    const browser: PreviewBrowserController = {
      getState: vi.fn().mockReturnValue({ activeTabId: "t1", tabs: [tab] }),
      openForAutomation: vi.fn().mockResolvedValue(tab),
      navigateAndWait: vi.fn().mockResolvedValue(tab),
      snapshot: vi.fn().mockResolvedValue({
        tabId: "t1",
        url: tab.url,
        title: tab.title,
        isLoading: false,
        viewport: { width: 800, height: 600, scrollX: 0, scrollY: 0, scrollHeight: 600 },
        text: "Example",
        elements: [],
      }),
      click,
      typeText: vi.fn().mockResolvedValue({ ok: true, url: tab.url, title: tab.title }),
      pressKey: vi.fn().mockResolvedValue({ ok: true, url: tab.url, title: tab.title }),
      scroll: vi.fn().mockResolvedValue({ ok: true, scrollX: 0, scrollY: 0, scrollHeight: 600 }),
      waitFor: vi
        .fn()
        .mockResolvedValue({ ok: true, matched: true, url: tab.url, title: tab.title }),
      screenshot: vi.fn().mockResolvedValue({
        tabId: "t1",
        url: tab.url,
        title: tab.title,
        mimeType: "image/png",
        dataBase64: "",
        width: 800,
        height: 600,
      }),
      evaluate: vi.fn().mockResolvedValue({ ok: true, value: null }),
      goBack: vi.fn().mockReturnValue({ activeTabId: "t1", tabs: [tab] }),
      goForward: vi.fn().mockReturnValue({ activeTabId: "t1", tabs: [tab] }),
      reload: vi.fn().mockReturnValue({ activeTabId: "t1", tabs: [tab] }),
      closeTab: vi.fn().mockReturnValue({ activeTabId: null, tabs: [] }),
    };

    const server = new BuiltInBrowserMcpServer({ browser, deferSecondaryTools: true });
    servers.push(server);
    const { url } = await server.start();
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${server.getToken()}`,
    };

    // tools/list returns compact core + proxy tools instead of all 12 browser tools
    const listRes = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    const listedNames = listJson.result.tools.map((t) => t.name);
    expect(listedNames).toContain("browser_open");
    expect(listedNames).toContain(MCP_TOOL_SEARCH_NAME);
    expect(listedNames).toContain(MCP_TOOL_CALL_NAME);
    expect(listedNames).not.toContain("browser_click");

    // tool_search returns schema for browser_click
    const searchRes = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: MCP_TOOL_SEARCH_NAME, arguments: { query: "click" } },
      }),
    });
    const searchJson = (await searchRes.json()) as {
      result: { content: Array<{ text: string }> };
    };
    expect(searchJson.result.content[0]?.text).toContain("browser_click");
    expect(searchJson.result.content[0]?.text).toContain("inputSchema");

    // tool_call invokes browser_click seamlessly
    const callRes = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: MCP_TOOL_CALL_NAME,
          arguments: { name: "browser_click", arguments: { ref: "e1" } },
        },
      }),
    });
    expect(callRes.status).toBe(200);
    expect(click).toHaveBeenCalledWith({ ref: "e1", selector: undefined, tabId: undefined });

    // tool_call blocks disallowed/unknown tools cleanly
    const blockedRes = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: MCP_TOOL_CALL_NAME, arguments: { name: "ssh_exec", arguments: {} } },
      }),
    });
    const blockedJson = (await blockedRes.json()) as { result: { isError?: boolean } };
    expect(blockedJson.result.isError).toBe(true);
  });

  it("settles lingering in_progress todos when a turn finishes so TaskDock stops spinning", () => {
    // 1. No in_progress items -> returns null (no redundant DB write)
    expect(
      settleTodosOnTurnEnd(
        [{ id: "1", content: "Done", status: "completed", priority: "medium" }],
        "completed",
      ),
    ).toBeNull();

    // 2. Completed turn with trailing in_progress and no remaining pending -> promotes to completed
    const promoted = settleTodosOnTurnEnd(
      [
        { id: "1", content: "Step 1", status: "completed", priority: "medium" },
        { id: "2", content: "Step 2", status: "in_progress", priority: "medium" },
      ],
      "completed",
    );
    expect(promoted?.map((t) => t.status)).toEqual(["completed", "completed"]);

    // 3. Completed turn with pending steps left -> resets in_progress back to pending
    const paused = settleTodosOnTurnEnd(
      [
        { id: "1", content: "Step 1", status: "in_progress", priority: "medium" },
        { id: "2", content: "Step 2", status: "pending", priority: "medium" },
      ],
      "completed",
    );
    expect(paused?.map((t) => t.status)).toEqual(["pending", "pending"]);

    // 4. Cancelled / error turn -> resets in_progress back to pending
    const cancelled = settleTodosOnTurnEnd(
      [{ id: "1", content: "Step 1", status: "in_progress", priority: "medium" }],
      "cancelled",
    );
    expect(cancelled?.map((t) => t.status)).toEqual(["pending"]);
  });

  it("omits orchestrator handoff MCP tools when orchestratorHandoffEnabled is false", () => {
    const regularSession = selectMcpToolsForSession({
      hasSessionOrchestration: true,
      hasComputerUse: false,
      hasRemoteSsh: false,
      hasVisualRender: true,
      hasOrchestratorHandoff: true,
      deferSecondaryTools: true,
      policy: {
        isWorker: false,
        allowedSubagentTools: null,
        computerUseEnabled: false,
        hasSshHosts: false,
        orchestratorHandoffEnabled: false,
      },
    });
    expect(regularSession.includeOrchestratorHandoff).toBe(false);
    expect(regularSession.allTools.map((t) => t.name)).not.toContain(
      ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
    );
    expect(regularSession.allTools.map((t) => t.name)).not.toContain(
      ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
    );

    const orchSession = selectMcpToolsForSession({
      hasSessionOrchestration: true,
      hasComputerUse: false,
      hasRemoteSsh: false,
      hasVisualRender: true,
      hasOrchestratorHandoff: true,
      deferSecondaryTools: true,
      policy: {
        isWorker: false,
        allowedSubagentTools: null,
        computerUseEnabled: false,
        hasSshHosts: false,
        orchestratorHandoffEnabled: true,
      },
    });
    expect(orchSession.includeOrchestratorHandoff).toBe(true);
    expect(orchSession.tools.map((t) => t.name)).toContain(ORCHESTRATOR_EXIT_PLAN_TOOL_NAME);
    expect(orchSession.tools.map((t) => t.name)).toContain(ORCHESTRATOR_ENTER_PLAN_TOOL_NAME);
  });

  it("suppresses conflicting FOLLOW_UPS and bloated turn-1 rubrics for trivial / strict-output prompts", () => {
    expect(hasStrictOutputConstraint("只回复两个字：收到")).toBe(true);
    expect(hasStrictOutputConstraint("Reply only OK")).toBe(true);
    expect(hasStrictOutputConstraint("请帮我重构整个登录流程")).toBe(false);

    expect(isTrivialQuickPrompt("你好")).toBe(true);
    expect(isTrivialQuickPrompt("只回复两个字：收到")).toBe(true);
    expect(isTrivialQuickPrompt("帮我优化设置页并做代码审查")).toBe(false);
    expect(isTrivialQuickPrompt("检查一下构建脚本")).toBe(false);

    const leanPrompt = buildEffectivePrompt({
      userText: "只回复两个字：收到",
      sessionMode: "agent",
      preferredLocale: "zh-CN",
      showFollowUpSuggestions: true,
      availableSubagents: [
        {
          id: "s1",
          slug: "explorer",
          name: "explorer",
          description: "Fast codebase search",
          systemPrompt: "Search fast",
          model: null,
          permissionMode: "ask",
          enabled: true,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    expect(leanPrompt).not.toContain("FOLLOW_UPS");
    expect(leanPrompt).not.toContain("可用子智能体");
    expect(leanPrompt).not.toContain("Visual Replies");
    expect(leanPrompt.length).toBeLessThan(260);
  });
});
