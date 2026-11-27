import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildEffectivePrompt,
  deriveCleanAutoTitle,
  evaluateModeRunGate,
  resolveFileLineReferences,
  resolvePostTurnModeRunAction,
} from "../electron/main/promptContext.ts";
import { computeDisplayModeRunElapsedMs } from "../src/features/modes/ModeRunStatusBar.tsx";
import {
  extractFollowUpSuggestions,
  generateFollowUpSuggestions,
} from "../src/lib/followUpSuggestions.ts";
import { buildGenUiSrcDoc, isGenUiLanguage } from "../src/lib/genUiUtils.ts";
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

  it("injects custom mode, referenced snippets, and fast mode cleanly without breaking /goal", () => {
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
      fastMode: true,
    });
    expect(prompt.startsWith("/goal ")).toBe(true);
    expect(prompt).toContain("[CUSTOM EXECUTION MODE: Performance Mode (perf)]");
    expect(prompt).toContain("[REFERENCED WORKSPACE SNIPPETS]");
    expect(prompt).toContain("[FAST MODE]");
  });

  it("identifies Gen-UI languages and builds theme-aware sandboxed srcDoc with height postMessage", () => {
    expect(isGenUiLanguage("html:viz")).toBe(true);
    expect(isGenUiLanguage("viz")).toBe(true);
    expect(isGenUiLanguage("svg")).toBe(true);
    expect(isGenUiLanguage("typescript")).toBe(false);

    const htmlDoc = buildGenUiSrcDoc("<div>Chart</div>", "html:viz", true, "frame-1");
    expect(htmlDoc).toContain('data-theme="dark"');
    expect(htmlDoc).toContain("agy-genui-height");
    expect(htmlDoc).toContain("<div>Chart</div>");

    const svgDoc = buildGenUiSrcDoc("<svg><circle r='5'/></svg>", "svg", false, "frame-2");
    expect(svgDoc).toContain('data-theme="light"');
    expect(svgDoc).toContain("agy-svg-wrap");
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
});
