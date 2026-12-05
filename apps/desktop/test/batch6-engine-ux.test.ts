import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseAcpConfigOptions } from "@agy-desktop/antigravity-acp";
import {
  buildSelectableModelCatalog,
  createCustomOrchestratorModelOption,
  CUSTOM_ORCHESTRATOR_MODEL_ID,
  formatAgyEffortLabel,
  getSupportedEffortsForModel,
  isAnyOrchestratorModel,
  isCloudOrchestratorModel,
  mergeNormalizedModelCatalog,
  type ModelOption,
  parseAgyModelsOutput,
  resolveEffectiveOrchestratorPair,
} from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isOrchestratorHandoffToolCall,
  isOrchestratorPlanBlockedTool,
  ORCHESTRATOR_REVIEW_CADENCE_CALLS,
  resolveAutomaticOrchestratorHandoff,
} from "../../server/src/agentBridge.ts";
import {
  BuiltInBrowserMcpServer,
  MCP_TOOL_CALL_NAME,
  ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
  ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
  selectMcpToolsForSession,
} from "../../server/src/builtInBrowserMcp.ts";
import type { PreviewBrowserController } from "../electron/main/previewView.ts";
import {
  buildEffectivePrompt,
  buildOrchestratorExecutionPrompt,
  buildOrchestratorPlanningDirective,
  deriveCleanAutoTitle,
  evaluateModeRunGate,
  resolveFileLineReferences,
  resolvePostTurnModeRunAction,
} from "../../server/src/promptContext.ts";
import {
  injectPluginCsp,
  MAX_STORED_BYTES,
  MAX_TOTAL_PLUGIN_STORAGE_BYTES,
  writePluginStorage,
} from "../../web/src/features/extensions/SandboxedPluginFrame.tsx";
import { computeDisplayModeRunElapsedMs } from "../../web/src/features/modes/ModeRunStatusBar.tsx";
import {
  extractFollowUpSuggestions,
  generateFollowUpSuggestions,
} from "../../web/src/lib/followUpSuggestions.ts";
import {
  buildGenUiSrcDoc,
  enforceHtmlCsp,
  GENUI_SANDBOX_CSP,
  isGenUiLanguage,
} from "../../web/src/lib/genUiUtils.ts";
import { stripProtocolMarkers } from "../../web/src/lib/protocolMarkers.ts";

describe("Batch 6 engine & UX utilities", () => {
  const mcpServers: BuiltInBrowserMcpServer[] = [];

  afterEach(async () => {
    while (mcpServers.length > 0) {
      await mcpServers.pop()?.stop();
    }
  });

  it("derives clean auto-titles stripping leading slash commands and markdown noise", () => {
    expect(deriveCleanAutoTitle("/goal   # Fix `auth` bug\nSecond line details")).toBe(
      "Fix auth bug",
    );
    expect(deriveCleanAutoTitle("/skill:audit Check all boundaries")).toBe("Check all boundaries");
    const longInput = "a".repeat(80);
    const title = deriveCleanAutoTitle(longInput, 40);
    expect(title.length).toBeLessThanOrEqual(40);
    expect(title.endsWith("…")).toBe(true);
  });

  it("resolves jailed @file:L10-L25 and @folder/ references while rejecting path traversal", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-b6-refs-"));
    try {
      const subDir = path.join(tmpDir, "src");
      fs.mkdirSync(subDir, { recursive: true });
      fs.writeFileSync(
        path.join(subDir, "demo.ts"),
        ["line1", "line2", "line3", "line4", "line5"].join("\n"),
        "utf8",
      );

      // Outside file to verify traversal rejection
      const outsideFile = path.join(os.tmpdir(), `agy-b6-outside-${Date.now()}.txt`);
      fs.writeFileSync(outsideFile, "SECRET_OUTSIDE_CONTENT", "utf8");
      try {
        const out = resolveFileLineReferences(
          `Inspect @src/demo.ts:L2-L4 and @src/ and try @../${path.basename(outsideFile)}:L1-L2`,
          tmpDir,
        );
        expect(out).toContain("### @src/demo.ts:L2-L4");
        expect(out).toContain("2: line2");
        expect(out).toContain("4: line4");
        expect(out).not.toContain("1: line1");
        expect(out).toContain("### @src/");
        expect(out).toContain("- src/demo.ts");
        expect(out).not.toContain("SECRET_OUTSIDE_CONTENT");
      } finally {
        fs.rmSync(outsideFile, { force: true });
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("injects custom mode and referenced snippets cleanly without breaking /goal", () => {
    const prompt = buildEffectivePrompt({
      userText: "Check API latency",
      sessionMode: "goal",
      activeCustomMode: {
        id: "m1",
        slug: "perf",
        name: "Performance Mode",
        description: "Focus on latency",
        systemPrompt: "Profile before optimizing",
        defaultMaxTurns: 8,
        defaultMaxTokens: 100000,
        permissionMode: "ask",
        createdAt: 0,
        updatedAt: 0,
      },
      referencedSnippets: "### @src/api.ts:L1-L2\n```\n1: foo\n```",
    });
    expect(prompt.startsWith("/goal ")).toBe(true);
    expect(prompt).toContain("[CUSTOM EXECUTION MODE: Performance Mode (perf)]");
    expect(prompt).toContain("[REFERENCED WORKSPACE SNIPPETS]");
  });

  it("identifies Gen-UI languages and builds theme-aware sandboxed srcDoc with height postMessage", () => {
    expect(isGenUiLanguage("html:viz")).toBe(true);
    expect(isGenUiLanguage("viz")).toBe(true);
    expect(isGenUiLanguage("svg")).toBe(true);
    expect(isGenUiLanguage("typescript")).toBe(false);

    const htmlDoc = buildGenUiSrcDoc("<div>Chart</div>", "html:viz", true, "frame-1");
    expect(htmlDoc).toContain('data-theme="dark"');
    expect(htmlDoc).toContain("agy-visual-height");
    expect(htmlDoc).toContain("<div>Chart</div>");

    const svgDoc = buildGenUiSrcDoc("<svg><circle r='5'/></svg>", "svg", false, "frame-2");
    expect(svgDoc).toContain('data-theme="light"');
    expect(svgDoc).toContain("agy-svg-wrap");
  });

  it("enforces CSP safely without matching <header>, HTML comments, or <head> after <body>", () => {
    const policy = "default-src 'none'; script-src 'unsafe-inline';";
    const expectedMeta = `<meta http-equiv="Content-Security-Policy" content="${policy}" />`;

    // 1. Must not match <header> as <head>
    const withHeader = "<header><h1>Title</h1></header><main>Body</main>";
    const wrappedHeader = enforceHtmlCsp(withHeader, policy);
    expect(wrappedHeader).toBe(
      `<!DOCTYPE html><html><head><meta charset="UTF-8" />${expectedMeta}</head><body>${withHeader}</body></html>`,
    );

    // 2. Must ignore commented-out <!-- <head> -->
    const withCommentedHead = "<!-- <head> --><div>content</div>";
    const wrappedComment = enforceHtmlCsp(withCommentedHead, policy);
    expect(
      wrappedComment.startsWith(
        `<!DOCTYPE html><html><head><meta charset="UTF-8" />${expectedMeta}</head><body>`,
      ),
    ).toBe(true);

    // 3. Must skip commented <!-- <head> --> and inject into the real <head> that follows
    const commentThenRealHead =
      "<!-- <head> --><html><head><title>OK</title></head><body>Hi</body></html>";
    const injectedRealHead = enforceHtmlCsp(commentThenRealHead, policy);
    expect(injectedRealHead).toContain(`<head>\n  ${expectedMeta}<title>OK</title>`);
    expect(injectedRealHead).not.toContain(`<!-- <head>\n  ${expectedMeta}`);

    // 4. Must not match a <head> appearing after <body>
    const headAfterBody = "<body><head></head><p>Sneaky</p></body>";
    const wrappedAfterBody = enforceHtmlCsp(headAfterBody, policy);
    expect(wrappedAfterBody).toBe(
      `<!DOCTYPE html><html><head><meta charset="UTF-8" />${expectedMeta}</head><body>${headAfterBody}</body></html>`,
    );

    // 5. Strips existing untrusted CSP meta tags in both enforceHtmlCsp, injectPluginCsp, and buildGenUiSrcDoc
    const malicious =
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *" /></head><body>ok</body></html>';
    const enforced = enforceHtmlCsp(malicious, policy);
    expect(enforced).not.toContain("default-src *");
    expect(enforced).toContain(expectedMeta);

    const pluginHtml = injectPluginCsp("<header>Plugin</header>");
    expect(
      pluginHtml.startsWith(
        '<!DOCTYPE html><html><head><meta charset="UTF-8" /><meta http-equiv="Content-Security-Policy"',
      ),
    ).toBe(true);

    const genUi = buildGenUiSrcDoc(
      '<meta http-equiv="Content-Security-Policy" content="default-src *" /><div>Viz</div>',
      "html:viz",
      true,
      "frame-csp",
    );
    expect(genUi).not.toContain("default-src *");
    expect(genUi).toContain(GENUI_SANDBOX_CSP);
  });

  it("enforces per-key and total prefix byte quotas in writePluginStorage", () => {
    const backing = new Map<string, string>();
    const fakeStorage = {
      get length() {
        return backing.size;
      },
      key(index: number) {
        return Array.from(backing.keys())[index] ?? null;
      },
      getItem(key: string) {
        return backing.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        backing.set(key, value);
      },
      removeItem(key: string) {
        backing.delete(key);
      },
      clear() {
        backing.clear();
      },
    };
    const origWindow = (globalThis as { window?: unknown }).window;
    const dispatched: Event[] = [];
    (globalThis as { window?: unknown }).window = {
      localStorage: fakeStorage,
      dispatchEvent: (ev: Event) => {
        dispatched.push(ev);
        return true;
      },
    };
    try {
      // Single key exceeding MAX_STORED_BYTES must be rejected
      expect(writePluginStorage("p-oversize", "x".repeat(MAX_STORED_BYTES + 10))).toBe(false);
      expect(backing.size).toBe(0);

      // Fill up to MAX_TOTAL_PLUGIN_STORAGE_BYTES using valid per-key chunks
      const chunkPayload = "a".repeat(MAX_STORED_BYTES - 2); // JSON quotes add 2 bytes => exact MAX_STORED_BYTES
      const maxFullChunks = Math.floor(MAX_TOTAL_PLUGIN_STORAGE_BYTES / MAX_STORED_BYTES);
      for (let i = 0; i < maxFullChunks; i++) {
        expect(writePluginStorage(`p-${i}`, chunkPayload)).toBe(true);
      }

      // Writing an additional new plugin key must be rejected by the total prefix quota
      expect(writePluginStorage("p-overflow", "hello")).toBe(false);
      expect(backing.has("agy-plugin-store:p-overflow")).toBe(false);

      // Overwriting an existing key within quota must still succeed
      expect(writePluginStorage("p-0", "small")).toBe(true);
      expect(backing.get("agy-plugin-store:p-0")).toBe('"small"');
      expect(dispatched.length).toBe(maxFullChunks + 1);
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = origWindow;
      }
    }
  });

  it("generates 1-3 contextual follow-up suggestions in both zh-CN and en-US", () => {
    const zhErr = generateFollowUpSuggestions("TypeError failed at line 42", "agent", "zh-CN");
    expect(zhErr.length).toBeGreaterThanOrEqual(1);
    expect(zhErr.length).toBeLessThanOrEqual(3);
    expect(zhErr.some((s) => s.includes("根本原因"))).toBe(true);

    const enPlan = generateFollowUpSuggestions("## Steps\n1. Refactor", "plan", "en-US");
    expect(enPlan.length).toBeGreaterThanOrEqual(1);
    expect(enPlan.length).toBeLessThanOrEqual(3);

    // Model-generated follow-up extraction + invisible protocol marker stripping (including streaming tails)
    const modelReply =
      '北京今天晴，气温 4°C~10°C。\n<!-- FOLLOW_UPS: ["查一下明天北京天气", "推荐今天适合穿什么", "查一下上海今天的天气"] -->';
    expect(extractFollowUpSuggestions(modelReply)).toEqual([
      "查一下明天北京天气",
      "推荐今天适合穿什么",
      "查一下上海今天的天气",
    ]);
    expect(stripProtocolMarkers(modelReply)).toBe("北京今天晴，气温 4°C~10°C。");
    expect(stripProtocolMarkers('正在生成回复。\n<!-- FOLLOW_UPS: ["半截流式')).toBe(
      "正在生成回复。",
    );
    expect(extractFollowUpSuggestions('示例：`<!-- FOLLOW_UPS: ["不应提取"] -->`')).toEqual([]);
  });

  it("enforces budget_exhausted gate without silently resetting and explicitly resumes paused runs", () => {
    const baseRun = {
      id: "run-1",
      sessionId: "sess-1",
      modeId: "goal",
      input: "ship feature",
      stageId: "execute",
      waitReason: null,
      roundsCompleted: 2,
      maxTurns: 2,
      tokensUsed: 5000,
      maxTokens: 10000,
      elapsedMs: 12000,
      activeSinceMs: null,
      completionReport: null,
      createdAt: 1000,
      updatedAt: 2000,
      finishedAt: null,
    };

    const exhausted = evaluateModeRunGate({ ...baseRun, state: "budget_exhausted" });
    expect(exhausted.action).toBe("reject");
    if (exhausted.action === "reject") {
      expect(exhausted.reason).toContain("budget exhausted");
    }

    const paused = evaluateModeRunGate({ ...baseRun, state: "paused" });
    expect(paused).toEqual({ action: "resume", runId: "run-1" });

    const running = evaluateModeRunGate({ ...baseRun, state: "running" });
    expect(running).toEqual({ action: "continue", runId: "run-1" });

    expect(evaluateModeRunGate({ ...baseRun, state: "completed" })).toEqual({
      action: "start_new",
    });
    expect(evaluateModeRunGate(null)).toEqual({ action: "start_new" });

    // Post-turn ModeRun transition prevents finished/idle Goal turns from staying stuck as "running"
    expect(
      resolvePostTurnModeRunAction({
        status: "completed",
        assistantText: "All done!\n<!-- GOAL_COMPLETE -->",
        currentState: "running",
      }),
    ).toBe("finish");
    expect(
      resolvePostTurnModeRunAction({
        status: "completed",
        assistantText: "Here are the results, let me know if you want more.",
        currentState: "running",
      }),
    ).toBe("pause");
    expect(
      resolvePostTurnModeRunAction({
        status: "cancelled",
        assistantText: "",
        currentState: "running",
      }),
    ).toBe("stop");
    expect(
      resolvePostTurnModeRunAction({
        status: "completed",
        assistantText: "<!-- GOAL_COMPLETE -->",
        currentState: "budget_exhausted",
      }),
    ).toBe("none");
  });

  it("computes display ModeRun elapsed time without double-counting backend hydrated elapsedMs", () => {
    // Backend already hydrated elapsedMs = 15_000 at syncedAt = 100_000
    expect(
      computeDisplayModeRunElapsedMs({ state: "running", elapsedMs: 15_000 }, 100_000, 100_000),
    ).toBe(15_000);
    // 3 seconds later -> exactly 18_000 (not 30_000+)
    expect(
      computeDisplayModeRunElapsedMs({ state: "running", elapsedMs: 15_000 }, 100_000, 103_000),
    ).toBe(18_000);
    // Paused stays frozen even as wall clock ticks
    expect(
      computeDisplayModeRunElapsedMs({ state: "paused", elapsedMs: 15_000 }, 100_000, 125_000),
    ).toBe(15_000);
  });

  it("strips thoughtLevels from cloud Orchestrator models while preserving standard model levels on merge", () => {
    expect(isCloudOrchestratorModel("gemini-pro-orchestrator-neon")).toBe(true);
    expect(
      isCloudOrchestratorModel({ id: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" }),
    ).toBe(true);
    expect(isCloudOrchestratorModel({ id: "gemini-4-neon", name: "Gemini 4 Neon" })).toBe(false);
    expect(isCloudOrchestratorModel(null)).toBe(false);
    expect(isCloudOrchestratorModel(undefined)).toBe(false);
    expect(isCloudOrchestratorModel("")).toBe(false);
    expect(
      isCloudOrchestratorModel({ id: "gemini-4-neon", name: "My Orchestrator Helper" }),
    ).toBe(false);

    const parsed = parseAcpConfigOptions([
      {
        id: "model",
        type: "select",
        currentValue: "gemini-4-neon",
        options: [
          { value: "gemini-4-neon", name: "Gemini 4 Neon" },
          { value: "gemini-4-carbon", name: "Gemini 4 Carbon" },
          { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
        ],
      },
      {
        id: "thought_level",
        type: "select",
        currentValue: "high",
        options: [
          { value: "low", name: "Low" },
          { value: "high", name: "High" },
        ],
      },
    ]);

    const neon = parsed.models.find((m) => m.id === "gemini-4-neon");
    const carbon = parsed.models.find((m) => m.id === "gemini-4-carbon");
    const orch = parsed.models.find((m) => m.id === "gemini-pro-orchestrator-neon");
    expect(neon?.thoughtLevels.map((t) => t.value)).toEqual(["low", "high"]);
    expect(neon?.thoughtLevels).not.toBe(carbon?.thoughtLevels);
    expect(orch?.thoughtLevels).toEqual([]);

    const onOrch = parseAcpConfigOptions([
      {
        id: "model",
        type: "select",
        currentValue: "gemini-pro-orchestrator-neon",
        options: [
          { value: "gemini-4-neon", name: "Gemini 4 Neon" },
          { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
        ],
      },
    ]);
    expect(onOrch.currentThoughtLevel).toBeNull();

    const onOrchWithStaleThought = parseAcpConfigOptions([
      {
        id: "model",
        type: "select",
        currentValue: "gemini-pro-orchestrator-neon",
        options: [
          { value: "gemini-4-neon", name: "Gemini 4 Neon" },
          { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
        ],
      },
      {
        id: "thought_level",
        type: "select",
        currentValue: "high",
        options: [{ value: "high", name: "High" }],
      },
    ]);
    expect(onOrchWithStaleThought.currentThoughtLevel).toBeNull();
    expect(
      onOrchWithStaleThought.models.find((m) => m.id === "gemini-pro-orchestrator-neon")
        ?.thoughtLevels,
    ).toEqual([]);

    const dirtyCached = [
      ...parsed.models.filter((m) => m.id !== "gemini-pro-orchestrator-neon"),
      {
        id: "gemini-pro-orchestrator-neon",
        name: "Orchestrator (Neon)",
        thoughtLevels: [{ value: "high", label: "High" }],
      },
    ];
    const merged = mergeNormalizedModelCatalog(onOrch.models, dirtyCached);
    expect(merged.find((m) => m.id === "gemini-4-neon")?.thoughtLevels.map((t) => t.value)).toEqual([
      "low",
      "high",
    ]);
    expect(merged.find((m) => m.id === "gemini-pro-orchestrator-neon")?.thoughtLevels).toEqual([]);
    // Empty incoming should stay empty so probes can distinguish failure vs cached fallback
    expect(mergeNormalizedModelCatalog([], dirtyCached)).toEqual([]);
  });

  it("parses CLI model labels and filters supported efforts accurately", () => {
    expect(formatAgyEffortLabel("low")).toBe("Low");
    expect(formatAgyEffortLabel("medium")).toBe("Medium");
    expect(formatAgyEffortLabel("high")).toBe("High");
    expect(formatAgyEffortLabel("xhigh")).toBe("XHigh");

    const parsed = parseAgyModelsOutput(
      [
        "Fetching models...",
        "gemini-4-neon-xhigh\tGemini 4 Neon XHigh",
        "gemini-4-neon-high\tGemini 4 Neon High",
        "gemini-4-neon-high\tDuplicate Should Ignore",
        "gemini-4-carbon-high\tGemini 4 Carbon High",
        "claude-opus-5-5-medium\tClaude Opus 5.5 Medium",
        "claude-sonnet-5-5-high\tClaude Sonnet 5.5 High",
        "bad line without tab",
        "",
      ].join("\n"),
    );
    expect(parsed).toEqual([
      { id: "gemini-4-neon-xhigh", label: "Gemini 4 Neon XHigh" },
      { id: "gemini-4-neon-high", label: "Gemini 4 Neon High" },
      { id: "gemini-4-carbon-high", label: "Gemini 4 Carbon High" },
      { id: "claude-opus-5-5-medium", label: "Claude Opus 5.5 Medium" },
      { id: "claude-sonnet-5-5-high", label: "Claude Sonnet 5.5 High" },
    ]);

    const fullThoughtLevels = [
      { value: "low", label: "Low" },
      { value: "medium", label: "Medium" },
      { value: "high", label: "High" },
      { value: "xhigh", label: "Extra" },
    ];
    const makeModel = (id: string, name: string): ModelOption => ({
      id,
      name,
      description: "",
      thoughtLevels: fullThoughtLevels,
    });

    const neon = makeModel("gemini-4-neon", "Gemini 4 Neon");
    const hydrogen = makeModel("gemini-4-hydrogen", "Gemini 4 Hydrogen");
    const carbon = makeModel("gemini-4-carbon", "Gemini 4 Carbon");
    const opus = makeModel("claude-opus-5-5", "Claude Opus 5.5");
    const sonnet = makeModel("claude-sonnet-5-5", "Claude Sonnet 5.5");

    expect(getSupportedEffortsForModel(neon).map((e) => e.value)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
    expect(getSupportedEffortsForModel(hydrogen).map((e) => e.value)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
    expect(getSupportedEffortsForModel(carbon).map((e) => e.value)).toEqual([
      "low",
      "medium",
      "high",
    ]);
    expect(getSupportedEffortsForModel(opus).map((e) => e.value)).toEqual([
      "low",
      "medium",
      "high",
    ]);
    expect(getSupportedEffortsForModel(sonnet).map((e) => e.value)).toEqual([
      "low",
      "medium",
      "high",
    ]);

    // When CLI labels are provided, exact matched effort suffixes take precedence
    expect(getSupportedEffortsForModel(neon, parsed).map((e) => e.value)).toEqual([
      "high",
      "xhigh",
    ]);
    expect(getSupportedEffortsForModel(opus, parsed).map((e) => e.value)).toEqual(["medium"]);
  });

  it("builds selectable model catalog with configurable Orchestrator and resolves effective pairs", () => {
    const levels = [
      { value: "low", label: "Low" },
      { value: "medium", label: "Medium" },
      { value: "high", label: "High" },
      { value: "xhigh", label: "Extra" },
    ];
    const neon: ModelOption = {
      id: "gemini-4-neon",
      name: "Gemini 4 Neon",
      description: "",
      thoughtLevels: levels,
    };
    const hydrogen: ModelOption = {
      id: "gemini-4-hydrogen",
      name: "Gemini 4 Hydrogen",
      description: "",
      thoughtLevels: levels,
    };
    const carbon: ModelOption = {
      id: "gemini-4-carbon",
      name: "Gemini 4 Carbon",
      description: "",
      thoughtLevels: levels,
    };
    const cloudOrch: ModelOption = {
      id: "gemini-pro-orchestrator-neon",
      name: "Orchestrator (Neon)",
      description: "",
      thoughtLevels: [],
    };

    // Only cloud orchestrator without standard models should not inject custom orchestrator
    expect(buildSelectableModelCatalog([cloudOrch]).map((m) => m.id)).toEqual([
      "gemini-pro-orchestrator-neon",
    ]);

    const catalog = buildSelectableModelCatalog([neon, hydrogen, cloudOrch, carbon]);
    expect(catalog.map((m) => m.id)).toEqual([
      "gemini-4-neon",
      "gemini-4-hydrogen",
      CUSTOM_ORCHESTRATOR_MODEL_ID,
      "gemini-pro-orchestrator-neon",
      "gemini-4-carbon",
    ]);
    // Idempotent when called again on an already-augmented catalog
    expect(buildSelectableModelCatalog(catalog).map((m) => m.id)).toEqual(
      catalog.map((m) => m.id),
    );

    const standardModels = [neon, hydrogen, carbon, cloudOrch];
    const defaultPair = resolveEffectiveOrchestratorPair({ models: standardModels });
    expect(defaultPair?.planner.modelId).toBe("gemini-4-neon");
    expect(defaultPair?.planner.thoughtLevel).toBe("high");
    expect(defaultPair?.executor.modelId).toBe("gemini-4-hydrogen");
    expect(defaultPair?.executor.thoughtLevel).toBe("medium");
    expect(defaultPair?.isSingleModelDegenerate).toBe(false);

    // Session override takes priority over global planner settings and rejects unsupported xhigh for Carbon
    const overridden = resolveEffectiveOrchestratorPair({
      models: standardModels,
      settings: {
        plannerModelId: "gemini-4-neon",
        plannerThoughtLevel: "xhigh",
        executorModelId: "gemini-4-hydrogen",
        executorThoughtLevel: "low",
      },
      sessionOverride: {
        plannerModelId: "gemini-4-carbon",
        plannerThoughtLevel: "xhigh",
      },
    });
    expect(overridden?.hasSessionOverride).toBe(true);
    expect(overridden?.planner.modelId).toBe("gemini-4-carbon");
    expect(overridden?.planner.thoughtLevel).toBe("high");
    expect(overridden?.executor.modelId).toBe("gemini-4-hydrogen");
    expect(overridden?.executor.thoughtLevel).toBe("low");

    // Invalid model IDs gracefully fall back to defaults and degenerate same-model+effort sets flag
    const degenerate = resolveEffectiveOrchestratorPair({
      models: standardModels,
      settings: {
        plannerModelId: "non-existent-model",
        plannerThoughtLevel: "high",
        executorModelId: "gemini-4-neon",
        executorThoughtLevel: "high",
      },
    });
    expect(degenerate?.planner.modelId).toBe("gemini-4-neon");
    expect(degenerate?.planner.thoughtLevel).toBe("high");
    expect(degenerate?.executor.modelId).toBe("gemini-4-neon");
    expect(degenerate?.executor.thoughtLevel).toBe("high");
    expect(degenerate?.isSingleModelDegenerate).toBe(true);
  });

  it("enforces Planner read-only lock and constructs Plan-and-Execute handoff prompts", () => {
    expect(isOrchestratorPlanBlockedTool("write", "Write app.ts")).toBe(true);
    expect(isOrchestratorPlanBlockedTool("edit", "Edit utils.ts")).toBe(true);
    expect(
      isOrchestratorPlanBlockedTool("execute", "call write_file", { path: "foo.ts" }),
    ).toBe(true);
    expect(
      isOrchestratorPlanBlockedTool("execute", "mcp__agy-browser__computer_click", { x: 10 }),
    ).toBe(true);
    expect(
      isOrchestratorPlanBlockedTool("execute", "mcp__agy-browser__computer_ui_invoke"),
    ).toBe(true);
    expect(
      isOrchestratorPlanBlockedTool("execute", "tool_call", { name: "computer_click", x: 10 }),
    ).toBe(true);
    expect(
      isOrchestratorPlanBlockedTool("write", "Write file", {
        path: "src/foo.ts",
        content: "const x = 'orchestrator_exit_plan';",
      }),
    ).toBe(true);

    // Strictly detect handoff invocations without being spoofed by arbitrary arguments or file names
    expect(
      isOrchestratorHandoffToolCall(
        "execute",
        `mcp__agy-browser__${ORCHESTRATOR_EXIT_PLAN_TOOL_NAME}`,
      ),
    ).toBe(true);
    expect(
      isOrchestratorHandoffToolCall("execute", "tool_call", {
        name: ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
      }),
    ).toBe(true);
    expect(
      isOrchestratorHandoffToolCall("execute", "mcp__agy-browser__tool_call", {
        name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(true);
    expect(
      isOrchestratorHandoffToolCall("execute", `Edit ${ORCHESTRATOR_EXIT_PLAN_TOOL_NAME}.ts`),
    ).toBe(false);
    expect(
      isOrchestratorHandoffToolCall("write", "write_file", {
        content: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(false);
    expect(
      isOrchestratorHandoffToolCall("execute", "run_command", {
        command: `echo ${ORCHESTRATOR_ENTER_PLAN_TOOL_NAME}`,
      }),
    ).toBe(false);
    // Spoofed rawInput.name on non-proxy mutating/executing tools MUST be rejected
    expect(
      isOrchestratorHandoffToolCall("execute", "call write_file", {
        name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(false);
    expect(
      isOrchestratorHandoffToolCall("execute", "run_command", {
        name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(false);
    expect(
      isOrchestratorHandoffToolCall("execute", "mcp__agy-browser__computer_click", {
        name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(false);
    expect(
      isOrchestratorPlanBlockedTool("execute", "call write_file", {
        name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(true);
    expect(
      isOrchestratorPlanBlockedTool("execute", "mcp__agy-browser__computer_click", {
        name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(true);
    // Conflicting fields or empty/whitespace toolTitle must NOT bypass handoff gate or read-only lock
    expect(
      isOrchestratorHandoffToolCall("execute", "tool_call", {
        name: "computer_click",
        tool: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(false);
    expect(
      isOrchestratorPlanBlockedTool("execute", "tool_call", {
        name: "computer_click",
        tool: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(true);
    expect(
      isOrchestratorHandoffToolCall("execute", "", {
        name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(false);
    expect(
      isOrchestratorHandoffToolCall("execute", "   ", {
        name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
      }),
    ).toBe(false);

    // Custom orchestrator model is distinct from cloud preset orchestrator models
    const customOrchOption = createCustomOrchestratorModelOption("Neon → Hydrogen");
    expect(isCloudOrchestratorModel(CUSTOM_ORCHESTRATOR_MODEL_ID)).toBe(false);
    expect(isCloudOrchestratorModel(customOrchOption)).toBe(false);
    expect(isCloudOrchestratorModel({ id: ` ${CUSTOM_ORCHESTRATOR_MODEL_ID} ` })).toBe(false);
    expect(isAnyOrchestratorModel(CUSTOM_ORCHESTRATOR_MODEL_ID)).toBe(true);
    expect(isAnyOrchestratorModel(customOrchOption)).toBe(true);
    expect(isAnyOrchestratorModel({ id: ` ${CUSTOM_ORCHESTRATOR_MODEL_ID} ` })).toBe(true);
    expect(isCloudOrchestratorModel("gemini-pro-orchestrator-neon")).toBe(true);
    expect(isAnyOrchestratorModel("gemini-pro-orchestrator-neon")).toBe(true);

    expect(isOrchestratorPlanBlockedTool("read", "Read agentBridge.ts")).toBe(false);
    expect(
      isOrchestratorPlanBlockedTool("read", "Read docs", {
        path: "guide.md",
        content: "write_file example",
      }),
    ).toBe(false);
    expect(isOrchestratorPlanBlockedTool("search", "grep symbol")).toBe(false);
    expect(isOrchestratorPlanBlockedTool("execute", "git status")).toBe(false);
    expect(
      isOrchestratorPlanBlockedTool(
        "execute",
        `mcp__agy-browser__${ORCHESTRATOR_EXIT_PLAN_TOOL_NAME}`,
      ),
    ).toBe(false);
    expect(
      isOrchestratorPlanBlockedTool(
        "execute",
        `mcp__agy-browser__${ORCHESTRATOR_ENTER_PLAN_TOOL_NAME}`,
      ),
    ).toBe(false);

    const initialDirective = buildOrchestratorPlanningDirective({
      plannerLabel: "Gemini 4 Neon High",
      executorLabel: "Gemini 4 Hydrogen Medium",
      locale: "zh-CN",
    });
    expect(initialDirective).toContain(ORCHESTRATOR_EXIT_PLAN_TOOL_NAME);
    expect(initialDirective).toContain("Gemini 4 Neon High");
    expect(initialDirective).toContain("Gemini 4 Hydrogen Medium");

    const reviewDirective = buildOrchestratorPlanningDirective({
      plannerLabel: "Gemini 4 Neon High",
      executorLabel: "Gemini 4 Hydrogen Medium",
      locale: "en-US",
      isReview: true,
      reviewReason: "Hit 30 calls cadence",
      userSteered: true,
    });
    expect(reviewDirective).toContain(ORCHESTRATOR_EXIT_PLAN_TOOL_NAME);
    expect(reviewDirective).toContain("Hit 30 calls cadence");

    const execPrompt = buildOrchestratorExecutionPrompt({
      plan: "1. Update schema\n2. Run tests",
      plannerLabel: "Gemini 4 Neon High",
      executorLabel: "Gemini 4 Hydrogen Medium",
      locale: "zh-CN",
      reviewCadenceCalls: 30,
    });
    expect(execPrompt).toContain("1. Update schema");
    expect(execPrompt).toContain(ORCHESTRATOR_ENTER_PLAN_TOOL_NAME);
    expect(execPrompt).toContain("30");

    expect(ORCHESTRATOR_REVIEW_CADENCE_CALLS).toBeGreaterThanOrEqual(60);

    // Automatic handoff recovery tests (prevent silent stalls without denying legitimate tools)
    expect(
      resolveAutomaticOrchestratorHandoff({
        phase: "executing",
        handoffCount: 1,
        maxHandoffs: 7,
        userSteeredDuringExec: true,
        reviewDueTriggered: false,
        lastStageHadText: true,
        hasTurnFailure: false,
        locale: "zh-CN",
      }),
    ).toMatchObject({ type: "enter_plan" });

    expect(
      resolveAutomaticOrchestratorHandoff({
        phase: "executing",
        handoffCount: 1,
        maxHandoffs: 7,
        userSteeredDuringExec: false,
        reviewDueTriggered: true,
        lastStageHadText: false,
        hasTurnFailure: false,
        locale: "zh-CN",
      }),
    ).toMatchObject({ type: "enter_plan" });

    expect(
      resolveAutomaticOrchestratorHandoff({
        phase: "executing",
        handoffCount: 1,
        maxHandoffs: 7,
        userSteeredDuringExec: false,
        reviewDueTriggered: true,
        lastStageHadText: true,
        hasTurnFailure: false,
        locale: "zh-CN",
      }),
    ).toBeNull();

    expect(
      resolveAutomaticOrchestratorHandoff({
        phase: "executing",
        handoffCount: 1,
        maxHandoffs: 7,
        userSteeredDuringExec: false,
        reviewDueTriggered: false,
        lastStageHadText: false,
        hasTurnFailure: false,
        locale: "en-US",
      }),
    ).toMatchObject({ type: "enter_plan" });

    expect(
      resolveAutomaticOrchestratorHandoff({
        phase: "executing",
        handoffCount: 6,
        maxHandoffs: 7,
        userSteeredDuringExec: false,
        reviewDueTriggered: true,
        lastStageHadText: false,
        hasTurnFailure: false,
      }),
    ).toBeNull();

    expect(
      resolveAutomaticOrchestratorHandoff({
        phase: "executing",
        handoffCount: 1,
        maxHandoffs: 7,
        userSteeredDuringExec: false,
        reviewDueTriggered: false,
        lastStageHadText: false,
        hasTurnFailure: true,
      }),
    ).toBeNull();

    expect(
      resolveAutomaticOrchestratorHandoff({
        phase: "planning",
        handoffCount: 0,
        maxHandoffs: 7,
        userSteeredDuringExec: true,
        reviewDueTriggered: true,
        lastStageHadText: false,
        hasTurnFailure: false,
      }),
    ).toBeNull();
  });

  it("exposes and authorizes orchestrator handoff tools in BuiltInBrowserMcpServer only when enabled", async () => {
    const enabledSelection = selectMcpToolsForSession({
      hasSessionOrchestration: false,
      hasComputerUse: false,
      hasRemoteSsh: false,
      hasVisualRender: false,
      hasOrchestratorHandoff: true,
      policy: null,
      deferSecondaryTools: true,
    });
    expect(enabledSelection.tools.map((t) => t.name)).toContain(ORCHESTRATOR_EXIT_PLAN_TOOL_NAME);
    expect(enabledSelection.tools.map((t) => t.name)).toContain(ORCHESTRATOR_ENTER_PLAN_TOOL_NAME);
    expect(enabledSelection.allTools.map((t) => t.name)).toContain(
      ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
    );

    const disabledSelection = selectMcpToolsForSession({
      hasSessionOrchestration: false,
      hasComputerUse: false,
      hasRemoteSsh: false,
      hasVisualRender: false,
      hasOrchestratorHandoff: false,
      policy: null,
      deferSecondaryTools: true,
    });
    expect(disabledSelection.tools.map((t) => t.name)).not.toContain(
      ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
    );
    expect(disabledSelection.allTools.map((t) => t.name)).not.toContain(
      ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
    );

    const server = new BuiltInBrowserMcpServer({
      browser: {} as PreviewBrowserController,
      deferSecondaryTools: true,
    });
    mcpServers.push(server);

    const handoffHandler = vi.fn().mockReturnValue({ ok: true, message: "Handed off" });
    server.setOnOrchestratorHandoff(handoffHandler);
    await server.start();

    const mcpInput = server.getAcpMcpServerInput("sess-orch-1");
    expect(mcpInput).not.toBeNull();
    const url = mcpInput!.url;
    const headers = {
      "Content-Type": "application/json",
      ...mcpInput!.headers,
    };

    const listRes = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const listJson = (await listRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    const listedNames = listJson.result.tools.map((t) => t.name);
    expect(listedNames).toContain(ORCHESTRATOR_EXIT_PLAN_TOOL_NAME);
    expect(listedNames).toContain(ORCHESTRATOR_ENTER_PLAN_TOOL_NAME);

    const proxyCallRes = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: MCP_TOOL_CALL_NAME,
          arguments: {
            name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
            arguments: { plan: "1. Edit\n2. Verify" },
          },
        },
      }),
    });
    const proxyCallJson = (await proxyCallRes.json()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    expect(proxyCallJson.result.isError).not.toBe(true);
    expect(handoffHandler).toHaveBeenCalledTimes(1);
    expect(handoffHandler).toHaveBeenCalledWith({
      sessionId: "sess-orch-1",
      type: "exit_plan",
      payload: "1. Edit\n2. Verify",
    });

    server.setOnOrchestratorHandoff(null);
    const rejectedRes = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: MCP_TOOL_CALL_NAME,
          arguments: {
            name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
            arguments: { plan: "retry" },
          },
        },
      }),
    });
    const rejectedJson = (await rejectedRes.json()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    expect(rejectedJson.result.isError).toBe(true);
    expect(rejectedJson.result.content[0]?.text).toContain("not available or not permitted");
  });
});
