import { describe, expect, it } from "vitest";
import {
  calculateCacheHitRate,
  calculateTokensPerSecond,
  computeContextInspectorView,
  createEmptySessionTelemetry,
  formatCompactTokens,
  formatDurationCompact,
} from "../src/lib/contextUsageMetrics.ts";

describe("Context usage inspector & live token throughput metrics", () => {
  it("formats compact token counts and durations cleanly", () => {
    expect(formatCompactTokens(398)).toBe("398");
    expect(formatCompactTokens(2_100)).toBe("2.1K");
    expect(formatCompactTokens(56_500)).toBe("56.5K");
    expect(formatCompactTokens(943_500)).toBe("943.5K");
    expect(formatCompactTokens(1_000_000)).toBe("1M");
    expect(formatDurationCompact(21_000)).toBe("21s");
    expect(formatDurationCompact(211_000)).toBe("3m 31s");
    expect(formatDurationCompact(498_000)).toBe("8m 18s");
  });

  it("computes real-time live token speed, phase timing percentages, and cache hit rate", () => {
    expect(calculateTokensPerSecond(595, 5_000)).toBe(119);
    expect(calculateCacheHitRate(2_100, 53_200)).toBe(96);

    const tel = {
      ...createEmptySessionTelemetry(),
      contextWindow: 1_000_000,
      contextUsed: 56_500,
      lastTurnInputTokens: 2_100,
      lastTurnOutputTokens: 1_100,
      lastTurnThinkingTokens: 398,
      lastTurnCachedReadTokens: 53_200,
      lastTurnCachedWriteTokens: 0,
      activeTurnStartedAt: 100_000,
      activeFirstTokenAt: 102_000,
      activeLastTokenAt: 112_000,
      activeToolElapsedMs: 2_000,
    };

    const view = computeContextInspectorView({
      blocks: [],
      turns: [],
      liveText: "Hello world ".repeat(100),
      liveThinking: "",
      liveTools: [
        {
          toolCallId: "t1",
          title: "Read README",
          kind: "read",
          status: "completed",
          output: "abc",
        },
        {
          toolCallId: "t2",
          title: "Run tests",
          kind: "execute",
          status: "completed",
          output: "ok",
        },
      ],
      isRunning: true,
      telemetry: tel,
      modelId: "gemini-4-neon",
      nowMs: 114_000,
    });

    expect(view.contextWindow).toBe(1_000_000);
    expect(view.remainPct).toBe(94);
    expect(view.usedPct).toBe(6);
    expect(view.cacheHitRate).toBe(96);
    // 1498 reported output+thinking tokens over (114s - 102s - 2s = 10s) => 150 tok/s
    expect(view.tokensPerSec).toBe(150);
    expect(view.tokensPerSecEstimated).toBe(false);
    expect(view.networkRequestMs).toBe(2_000);
    expect(view.modelResponseMs).toBe(10_000);
    expect(view.toolCallMs).toBe(2_000);
    expect(view.toolKindCount).toBe(2);
    expect(view.toolCallCount).toBe(2);
  });
});
