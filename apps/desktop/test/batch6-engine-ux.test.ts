import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseAcpConfigOptions } from "@agy-desktop/antigravity-acp";
import { isCloudOrchestratorModel, mergeNormalizedModelCatalog } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import {
  buildEffectivePrompt,
  deriveCleanAutoTitle,
  evaluateModeRunGate,
  resolveFileLineReferences,
  resolvePostTurnModeRunAction,
} from "../electron/main/promptContext.ts";
import {
  injectPluginCsp,
  MAX_STORED_BYTES,
  MAX_TOTAL_PLUGIN_STORAGE_BYTES,
  writePluginStorage,
} from "../src/features/extensions/SandboxedPluginFrame.tsx";
import { computeDisplayModeRunElapsedMs } from "../src/features/modes/ModeRunStatusBar.tsx";
import {
  extractFollowUpSuggestions,
  generateFollowUpSuggestions,
} from "../src/lib/followUpSuggestions.ts";
import {
  buildGenUiSrcDoc,
  enforceHtmlCsp,
  GENUI_SANDBOX_CSP,
  isGenUiLanguage,
} from "../src/lib/genUiUtils.ts";
import { stripProtocolMarkers } from "../src/lib/protocolMarkers.ts";

describe("Batch 6 engine & UX utilities", () => {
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
});
