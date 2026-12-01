import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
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
    expect(parseTranscriptUsageLine(JSON.stringify({ created_at: "2026-11-30T10:00:00Z" }))).toBeNull();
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
  it("maps tiered transcript model ids to matching desktop-db base models", () => {
    const dbModels = new Set(["gemini-4-neon", "gemini-3.8-flash", "gemini-pro-orchestrator-neon"]);
    expect(resolveSupplementaryModelId("gemini-4-neon-high", dbModels)).toBe("gemini-4-neon");
    expect(resolveSupplementaryModelId("gemini-4-neon-medium", dbModels)).toBe("gemini-4-neon");
    expect(resolveSupplementaryModelId("gemini-3.8-flash-low", dbModels)).toBe("gemini-3.8-flash");
    expect(resolveSupplementaryModelId("gemini-pro-orchestrator-neon", dbModels)).toBe(
      "gemini-pro-orchestrator-neon",
    );
    expect(resolveSupplementaryModelId("claude-opus-5-5-high", dbModels)).toBe(
      "claude-opus-5-5-high",
    );
  });
});
