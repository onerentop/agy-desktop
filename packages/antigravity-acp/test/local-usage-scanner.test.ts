import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  estimateUsageCostUsd,
  parseTranscriptUsageLine,
  resolveSupplementaryModelId,
  scanLocalAntigravityUsage,
} from "../src/localUsageScanner.ts";

const tempRoots: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-usage-scan-"));
  tempRoots.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("parseTranscriptUsageLine", () => {
  it("extracts usage metrics from valid JSONL lines and rejects invalid/empty ones", () => {
    const line = JSON.stringify({
      created_at: "2026-11-30T10:15:00Z",
      model: "claude-sonnet-4-5",
      input_tokens: 1200,
      output_tokens: 350,
      thinking_tokens: 100,
      cache_read_tokens: 800,
    });
    const parsed = parseTranscriptUsageLine(line);
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({
      model: "claude-sonnet-4-5",
      inputTokens: 1200,
      outputTokens: 350,
      thinkingTokens: 100,
      cachedReadTokens: 800,
    });

    expect(parseTranscriptUsageLine("not json")).toBeNull();
    expect(
      parseTranscriptUsageLine(JSON.stringify({ created_at: "2026-11-30T10:00:00Z" })),
    ).toBeNull();
  });
});

describe("scanLocalAntigravityUsage", () => {
  it("aggregates multi-source JSONLs, fills day window, computes cache hit rate, and reuses incremental cache", async () => {
    const root = createTempDir();
    const homeDir = path.join(root, "home");
    const desktopDir = path.join(root, "desktop-data");
    const nowMs = Date.now();
    const recentIso = new Date(nowMs - 2 * 3600_000).toISOString();

    const desktopTranscript = path.join(
      desktopDir,
      "profiles",
      "default",
      "antigravity-acp",
      "brain",
      "conv-1",
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    fs.mkdirSync(path.dirname(desktopTranscript), { recursive: true });
    fs.writeFileSync(
      desktopTranscript,
      `${JSON.stringify({
        created_at: recentIso,
        model: "gemini-3-pro",
        input_tokens: 1000,
        output_tokens: 200,
        cache_read_tokens: 1000,
      })}\n`,
      "utf8",
    );

    const cliLog = path.join(homeDir, ".gemini", "antigravity-cli", "runs", "run-1.jsonl");
    fs.mkdirSync(path.dirname(cliLog), { recursive: true });
    fs.writeFileSync(
      cliLog,
      `${JSON.stringify({
        timestamp: recentIso,
        model: "claude-sonnet-4-5",
        input_tokens: 500,
        output_tokens: 100,
        cache_read_tokens: 500,
      })}\n`,
      "utf8",
    );

    const report1 = await scanLocalAntigravityUsage({
      days: 7,
      desktopDataDirs: [desktopDir],
      homeDir,
      nowMs,
    });

    expect(report1.byDay).toHaveLength(7);
    expect(report1.totalInputTokens).toBe(1500);
    expect(report1.totalOutputTokens).toBe(300);
    expect(report1.totalCachedReadTokens).toBe(1500);
    expect(report1.totalTurns).toBe(2);
    // 1500 / (1500 + 1500) = 50%
    expect(report1.cacheHitRatePct).toBe(50);
    expect(report1.bySource.map((s) => s.source).sort()).toEqual(["cli", "desktop-transcript"]);
    expect(report1.byHour).toHaveLength(24);
    expect(report1.byModel.length).toBe(2);

    // Second call with unchanged mtime+size returns identical totals via cache
    const report2 = await scanLocalAntigravityUsage({
      days: 7,
      desktopDataDirs: [desktopDir],
      homeDir,
      nowMs,
    });
    expect(report2.totalTurns).toBe(2);
    expect(report2.totalInputTokens).toBe(1500);
  });

  it("attributes legacy desktop-transcript cachedReadTokens to matching desktop-db base models without polluting IDE/CLI tiered entries", async () => {
    const root = createTempDir();
    const homeDir = path.join(root, "home");
    const desktopDir = path.join(root, "desktop-data");
    const nowMs = Date.UTC(2026, 10, 30, 12, 0, 0);
    const recentIso = new Date(nowMs - 3600_000).toISOString();

    const desktopTranscript = path.join(
      desktopDir,
      "profiles",
      "default",
      "antigravity-acp",
      "brain",
      "conv-neon",
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    fs.mkdirSync(path.dirname(desktopTranscript), { recursive: true });
    fs.writeFileSync(
      desktopTranscript,
      `${[
        JSON.stringify({
          created_at: recentIso,
          model: "gemini-4-neon-high",
          input_tokens: 40_000,
          output_tokens: 2_000,
          cache_read_tokens: 1_200_000,
        }),
        JSON.stringify({
          created_at: recentIso,
          model: "gemini-4-neon-medium",
          input_tokens: 10_000,
          output_tokens: 500,
          cache_read_tokens: 50_000,
        }),
      ].join("\n")}\n`,
      "utf8",
    );

    const ideTranscript = path.join(
      homeDir,
      ".gemini",
      "antigravity",
      "brain",
      "ide-conv-1",
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    fs.mkdirSync(path.dirname(ideTranscript), { recursive: true });
    fs.writeFileSync(
      ideTranscript,
      `${JSON.stringify({
        created_at: recentIso,
        model: "gemini-4-neon-high",
        input_tokens: 20_000,
        output_tokens: 1_000,
        cache_read_tokens: 300_000,
      })}\n`,
      "utf8",
    );

    const report = await scanLocalAntigravityUsage({
      days: 7,
      desktopDataDirs: [desktopDir],
      homeDir,
      nowMs,
      desktopDbStats: {
        days: 7,
        totalInputTokens: 50_000,
        totalOutputTokens: 2_500,
        totalThinkingTokens: 0,
        totalCachedReadTokens: 0,
        totalTurns: 5,
        estimatedCostUsd: 0.1,
        byDay: [
          {
            day: "2026-11-30",
            inputTokens: 50_000,
            outputTokens: 2_500,
            thinkingTokens: 0,
            cachedReadTokens: 0,
            turns: 5,
            estimatedCostUsd: 0.1,
          },
        ],
        byModel: [
          {
            modelId: "gemini-4-neon",
            inputTokens: 50_000,
            outputTokens: 2_500,
            thinkingTokens: 0,
            cachedReadTokens: 0,
            turns: 5,
            estimatedCostUsd: 0.1,
          },
        ],
        byProject: [],
      },
    });

    const neonBase = report.byModel.find((m) => m.modelId === "gemini-4-neon");
    const neonHigh = report.byModel.find((m) => m.modelId === "gemini-4-neon-high");
    const neonMedium = report.byModel.find((m) => m.modelId === "gemini-4-neon-medium");

    expect(neonBase?.cachedReadTokens).toBe(1_250_000);
    expect(neonHigh?.cachedReadTokens).toBe(300_000);
    expect(neonMedium).toBeUndefined();
    expect(report.totalCachedReadTokens).toBe(1_550_000);
    expect(report.bySource.find((s) => s.source === "desktop-db")?.cachedReadTokens).toBe(
      1_250_000,
    );
  });

  it("prefers authoritative desktop-db cachedReadTokens per day without double-counting desktop-transcript", async () => {
    const root = createTempDir();
    const homeDir = path.join(root, "home");
    const desktopDir = path.join(root, "desktop-data");
    const nowMs = Date.UTC(2026, 10, 30, 12, 0, 0);
    const todayIso = new Date(Date.UTC(2026, 10, 30, 10, 0, 0)).toISOString();
    const yesterdayIso = new Date(Date.UTC(2026, 10, 29, 10, 0, 0)).toISOString();

    const desktopTranscript = path.join(
      desktopDir,
      "profiles",
      "default",
      "antigravity-acp",
      "brain",
      "conv-mixed",
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    fs.mkdirSync(path.dirname(desktopTranscript), { recursive: true });
    fs.writeFileSync(
      desktopTranscript,
      `${[
        // Legacy day (2026-11-29): DB had 0 cachedReadTokens -> should supplement 400k into gemini-4-neon
        JSON.stringify({
          created_at: yesterdayIso,
          model: "gemini-4-neon-high",
          input_tokens: 15_000,
          output_tokens: 500,
          cache_read_tokens: 400_000,
        }),
        // Migrated day (2026-11-30): DB already persisted 900k -> must NOT double-count
        JSON.stringify({
          created_at: todayIso,
          model: "gemini-4-neon-high",
          input_tokens: 25_000,
          output_tokens: 1_000,
          cache_read_tokens: 900_000,
        }),
      ].join("\n")}\n`,
      "utf8",
    );

    const report = await scanLocalAntigravityUsage({
      days: 7,
      desktopDataDirs: [desktopDir],
      homeDir,
      nowMs,
      desktopDbStats: {
        days: 7,
        totalInputTokens: 40_000,
        totalOutputTokens: 1_500,
        totalThinkingTokens: 0,
        totalCachedReadTokens: 900_000,
        totalTurns: 2,
        estimatedCostUsd: 0.2,
        byDay: [
          {
            day: "2026-11-29",
            inputTokens: 15_000,
            outputTokens: 500,
            thinkingTokens: 0,
            cachedReadTokens: 0,
            turns: 1,
            estimatedCostUsd: 0.05,
          },
          {
            day: "2026-11-30",
            inputTokens: 25_000,
            outputTokens: 1_000,
            thinkingTokens: 0,
            cachedReadTokens: 900_000,
            turns: 1,
            estimatedCostUsd: 0.15,
          },
        ],
        byModel: [
          {
            modelId: "gemini-4-neon",
            inputTokens: 40_000,
            outputTokens: 1_500,
            thinkingTokens: 0,
            cachedReadTokens: 900_000,
            turns: 2,
            estimatedCostUsd: 0.2,
          },
        ],
        byProject: [],
      },
    });

    const neon = report.byModel.find((m) => m.modelId === "gemini-4-neon");
    expect(neon?.cachedReadTokens).toBe(1_300_000);
    expect(report.byModel.find((m) => m.modelId === "gemini-4-neon-high")).toBeUndefined();
    expect(report.totalCachedReadTokens).toBe(1_300_000);
    expect(report.bySource.find((s) => s.source === "desktop-db")?.cachedReadTokens).toBe(
      1_300_000,
    );
    // Hourly distribution still counts both days from transcript
    expect(report.byHour.reduce((sum, h) => sum + h.turns, 0)).toBe(2);
  });
});

describe("resolveSupplementaryModelId", () => {
  it("prioritizes acpSessionModelMap, then exact/stripped DB model, and returns null when unmatched", () => {
    const dbModels = new Set([
      "gemini-4-neon",
      "gemini-3.8-flash",
      "gemini-pro-orchestrator-neon",
      "agy-custom-orchestrator",
    ]);
    const sessionMap = {
      "conv-orch": "agy-custom-orchestrator",
      "conv-neon": "gemini-4-neon",
      "conv-orphan": "deleted-old-model",
    };

    // Orchestrator session attributes underlying planner/executor & missing-model lines to orchestrator
    expect(
      resolveSupplementaryModelId("gemini-4-neon-high", dbModels, "conv-orch", sessionMap),
    ).toBe("agy-custom-orchestrator");
    expect(
      resolveSupplementaryModelId("gemini-4-hydrogen-medium", dbModels, "conv-orch", sessionMap),
    ).toBe("agy-custom-orchestrator");
    expect(resolveSupplementaryModelId("default", dbModels, "conv-orch", sessionMap)).toBe(
      "agy-custom-orchestrator",
    );
    expect(resolveSupplementaryModelId("default", dbModels, "conv-neon", sessionMap)).toBe(
      "gemini-4-neon",
    );

    // Fallback when conversationId is absent or not in sessionMap
    expect(resolveSupplementaryModelId("gemini-4-neon-high", dbModels)).toBe("gemini-4-neon");
    expect(resolveSupplementaryModelId("gemini-4-neon-medium", dbModels)).toBe("gemini-4-neon");
    expect(resolveSupplementaryModelId("gemini-3.8-flash-low", dbModels)).toBe("gemini-3.8-flash");
    expect(resolveSupplementaryModelId("gemini-pro-orchestrator-neon", dbModels)).toBe(
      "gemini-pro-orchestrator-neon",
    );

    // Unmatched transcript models return null to prevent 0-turn ghost rows or IDE pollution
    expect(resolveSupplementaryModelId("default", dbModels)).toBeNull();
    expect(resolveSupplementaryModelId("claude-opus-5-5-high", dbModels)).toBeNull();
    expect(
      resolveSupplementaryModelId(
        "gemini-4-hydrogen-tiered-high",
        dbModels,
        "conv-orphan",
        sessionMap,
      ),
    ).toBeNull();
  });
});

describe("same-day cutoff, orchestrator attribution, ghost-row prevention, and model pricing", () => {
  it("uses earliestCachedTurnAt for same-day split, attributes orchestrator cache, blocks ghost/IDE pollution, and prices per model", async () => {
    const root = createTempDir();
    const homeDir = path.join(root, "home");
    const desktopDir = path.join(root, "desktop-data");

    const nowMs = Date.UTC(2026, 11, 1, 22, 0, 0);
    const upgradeCutoffMs = Date.UTC(2026, 11, 1, 19, 20, 0);
    const beforeUpgradeIso = new Date(Date.UTC(2026, 11, 1, 17, 0, 0)).toISOString();
    const afterUpgradeIso = new Date(Date.UTC(2026, 11, 1, 20, 0, 0)).toISOString();

    const writeBrainTranscript = (baseDir: string, convId: string, lines: object[]) => {
      const fp = path.join(baseDir, convId, ".system_generated", "logs", "transcript.jsonl");
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      fs.writeFileSync(fp, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`, "utf8");
    };

    const desktopBrain = path.join(desktopDir, "profiles", "default", "antigravity-acp", "brain");
    // 1. Orchestrator conversation BEFORE upgrade: underlying neon-high + hydrogen-medium + missing model
    writeBrainTranscript(desktopBrain, "conv-orch", [
      {
        created_at: beforeUpgradeIso,
        model: "gemini-4-neon-high",
        input_tokens: 100_000,
        output_tokens: 5_000,
        cache_read_tokens: 2_000_000,
      },
      {
        created_at: beforeUpgradeIso,
        model: "gemini-4-hydrogen-medium",
        input_tokens: 50_000,
        output_tokens: 2_000,
        cache_read_tokens: 4_000_000,
      },
      {
        created_at: beforeUpgradeIso,
        input_tokens: 10_000,
        output_tokens: 1_000,
        cache_read_tokens: 500_000,
      },
    ]);
    // 2. Same-day pre-upgrade orchestrator-neon + post-upgrade neon (already in DB)
    writeBrainTranscript(desktopBrain, "conv-pro-orch", [
      {
        created_at: beforeUpgradeIso,
        model: "gemini-pro-orchestrator-neon",
        input_tokens: 20_000,
        output_tokens: 1_000,
        cache_read_tokens: 35_000_000,
      },
    ]);
    writeBrainTranscript(desktopBrain, "conv-neon-post", [
      {
        created_at: beforeUpgradeIso,
        model: "gemini-4-neon-high",
        input_tokens: 20_000,
        output_tokens: 1_000,
        cache_read_tokens: 1_000_000,
      },
      {
        created_at: afterUpgradeIso,
        model: "gemini-4-neon-high",
        input_tokens: 30_000,
        output_tokens: 2_000,
        cache_read_tokens: 5_000_000,
      },
    ]);
    // 3. Unmatched desktop transcript with missing model & IDE-only tiered model -> must NOT create ghost row or pollute IDE
    writeBrainTranscript(desktopBrain, "conv-unmatched", [
      {
        created_at: beforeUpgradeIso,
        input_tokens: 5_000,
        output_tokens: 200,
        cache_read_tokens: 900_000,
      },
      {
        created_at: beforeUpgradeIso,
        model: "gemini-4-hydrogen-tiered-high",
        input_tokens: 5_000,
        output_tokens: 200,
        cache_read_tokens: 68_000,
      },
    ]);

    // 4. IDE + CLI entries to verify per-model pricing & isolation
    const ideBrain = path.join(homeDir, ".gemini", "antigravity", "brain");
    writeBrainTranscript(ideBrain, "ide-1", [
      {
        created_at: beforeUpgradeIso,
        model: "gemini-4-hydrogen-tiered-high",
        input_tokens: 100_000,
        output_tokens: 10_000,
        cache_read_tokens: 7_000,
      },
    ]);
    const cliLog = path.join(homeDir, ".gemini", "antigravity-cli", "runs", "opus.jsonl");
    fs.mkdirSync(path.dirname(cliLog), { recursive: true });
    fs.writeFileSync(
      cliLog,
      `${JSON.stringify({
        timestamp: beforeUpgradeIso,
        model: "claude-opus-5-5-high",
        input_tokens: 1_000_000,
        output_tokens: 0,
        cache_read_tokens: 1_000_000,
      })}\n`,
      "utf8",
    );

    const report = await scanLocalAntigravityUsage({
      days: 7,
      desktopDataDirs: [desktopDir],
      homeDir,
      nowMs,
      desktopDbStats: {
        days: 7,
        totalInputTokens: 200_000,
        totalOutputTokens: 10_000,
        totalThinkingTokens: 0,
        totalCachedReadTokens: 5_000_000,
        totalTurns: 4,
        estimatedCostUsd: 1.0,
        earliestCachedTurnAt: upgradeCutoffMs,
        acpSessionModelMap: {
          "conv-orch": "agy-custom-orchestrator",
          "conv-pro-orch": "gemini-pro-orchestrator-neon",
          "conv-neon-post": "gemini-4-neon",
        },
        byDay: [
          {
            day: "2026-12-01",
            inputTokens: 200_000,
            outputTokens: 10_000,
            thinkingTokens: 0,
            cachedReadTokens: 5_000_000,
            turns: 4,
            estimatedCostUsd: 1.0,
          },
        ],
        byModel: [
          {
            modelId: "gemini-4-neon",
            inputTokens: 80_000,
            outputTokens: 4_000,
            thinkingTokens: 0,
            cachedReadTokens: 5_000_000,
            turns: 2,
            estimatedCostUsd: 0.5,
          },
          {
            modelId: "agy-custom-orchestrator",
            inputTokens: 100_000,
            outputTokens: 5_000,
            thinkingTokens: 0,
            cachedReadTokens: 0,
            turns: 1,
            estimatedCostUsd: 0.4,
          },
          {
            modelId: "gemini-pro-orchestrator-neon",
            inputTokens: 20_000,
            outputTokens: 1_000,
            thinkingTokens: 0,
            cachedReadTokens: 0,
            turns: 1,
            estimatedCostUsd: 0.1,
          },
        ],
        byProject: [],
      },
    });

    const neon = report.byModel.find((m) => m.modelId === "gemini-4-neon");
    const orch = report.byModel.find((m) => m.modelId === "agy-custom-orchestrator");
    const proOrch = report.byModel.find((m) => m.modelId === "gemini-pro-orchestrator-neon");
    const ideTiered = report.byModel.find((m) => m.modelId === "gemini-4-hydrogen-tiered-high");
    const opus = report.byModel.find((m) => m.modelId === "claude-opus-5-5-high");
    const ghostDefault = report.byModel.find((m) => m.modelId === "default");

    // Same-day split: pre-upgrade 1M added to DB's 5M = 6M; post-upgrade 5M NOT double-counted
    expect(neon?.cachedReadTokens).toBe(6_000_000);
    // Orchestrator recovers all 2M + 4M + 0.5M = 6.5M via acpSessionModelMap
    expect(orch?.cachedReadTokens).toBe(6_500_000);
    // Same-day pre-upgrade gemini-pro-orchestrator-neon recovers 35M instead of being wiped to 0
    expect(proOrch?.cachedReadTokens).toBe(35_000_000);
    // No 0-turn `default` ghost row, and IDE `gemini-4-hydrogen-tiered-high` keeps only its own 7K
    expect(ghostDefault).toBeUndefined();
    expect(ideTiered?.cachedReadTokens).toBe(7_000);
    // Per-model pricing: Opus 1M input ($15) + 1M cached ($1.5) = $16.50
    expect(opus?.estimatedCostUsd).toBeCloseTo(16.5, 4);
    // Hydrogen 100K input ($0.01) + 10K output ($0.004) + 7K cached ($0.000175) = $0.014175
    expect(ideTiered?.estimatedCostUsd).toBeCloseTo(0.014175, 5);
    expect(
      estimateUsageCostUsd("claude-sonnet-5-5-medium", 1_000_000, 1_000_000, 0, 1_000_000),
    ).toBeCloseTo(18.3, 4);
  });
});
