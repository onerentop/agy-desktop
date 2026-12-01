import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  parseTranscriptUsageLine,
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
});
