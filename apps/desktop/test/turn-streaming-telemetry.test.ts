import { describe, expect, it } from "vitest";
import { applyUsageUpdatedToTurnAccumulator } from "../../server/src/agentBridge.ts";
import {
  computeContextUsageStaticSnapshot,
  computeTurnTokensPerSecond,
  createEmptySessionTelemetry,
  finalizeContextInspectorView,
  formatTtftCompact,
} from "../../web/src/lib/contextUsageMetrics.ts";

describe("turn streaming telemetry metrics", () => {
  it("applies anti-spike guards in computeTurnTokensPerSecond and sums reasoning + output", () => {
    // Sub-150ms decode window -> suppressed
    expect(
      computeTurnTokensPerSecond({ outputTokens: 200, thinkingTokens: 50, activeDecodeMs: 80 }),
    ).toBeNull();

    // < 10 generated tokens -> suppressed
    expect(
      computeTurnTokensPerSecond({ outputTokens: 5, thinkingTokens: 3, activeDecodeMs: 500 }),
    ).toBeNull();

    // Missing activeDecodeMs -> null
    expect(
      computeTurnTokensPerSecond({ outputTokens: 120, thinkingTokens: 0, activeDecodeMs: null }),
    ).toBeNull();

    // Normal reasoning turn: (200 + 100) / 2.0s = 150 tok/s
    expect(
      computeTurnTokensPerSecond({ outputTokens: 200, thinkingTokens: 100, activeDecodeMs: 2000 }),
    ).toBe(150);

    // When thinking is already folded into outputTokens
    expect(
      computeTurnTokensPerSecond(
        { outputTokens: 200, thinkingTokens: 100, activeDecodeMs: 2000 },
        { thinkingIncludedInOutput: true },
      ),
    ).toBe(100);
  });

  it("formats TTFT compactly in ms below 1s and seconds at >= 1s", () => {
    expect(formatTtftCompact(null)).toBeNull();
    expect(formatTtftCompact(-5)).toBeNull();
    expect(formatTtftCompact(384.6)).toBe("385ms");
    expect(formatTtftCompact(1420)).toBe("1.4s");
  });

  it("prefers persisted activeDecodeMs over raw wall-clock duration for historical turns", () => {
    // Wall-clock is 60s (due to tool/approval waits), but pure activeDecodeMs is 4s for 400 tokens -> 100 tok/s
    const staticSnap = computeContextUsageStaticSnapshot({
      blocks: [],
      turns: [
        {
          id: "turn-hist-1",
          sessionId: "sess-1",
          seq: 1,
          status: "completed",
          preTreeOid: null,
          postTreeOid: null,
          inputTokens: 2000,
          outputTokens: 300,
          thinkingTokens: 100,
          cachedReadTokens: 1500,
          ttftMs: 420,
          activeDecodeMs: 4000,
          startedAt: 10_000,
          endedAt: 70_000,
        },
      ],
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: createEmptySessionTelemetry(),
      modelId: "claude-sonnet-4-5",
    });

    const view = finalizeContextInspectorView(staticSnap, {
      isRunning: false,
      telemetry: createEmptySessionTelemetry(),
      modelId: "claude-sonnet-4-5",
      nowMs: 80_000,
    });

    expect(view.tokensPerSec).toBe(100);
    expect(view.tokensPerSecEstimated).toBe(false);
  });

  it("accumulates concurrent isSteer PromptResponse.usage reports within the same stage without overwriting", () => {
    const acc = {
      inputTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      cachedReadTokens: 0,
      hasStageTurnUsageReport: false,
      ttftMs: null as number | null,
      activeDecodeMs: 0,
    };

    // Intermediate streaming update
    applyUsageUpdatedToTurnAccumulator(acc, {
      type: "usage_updated",
      sessionId: "s1",
      turnId: "t1",
      inputTokens: 500,
      outputTokens: 40,
      thinkingTokens: 10,
      contextUsed: 5000,
      ttftMs: 310,
      activeDecodeMs: 400,
    });
    expect(acc.ttftMs).toBe(310);
    expect(acc.activeDecodeMs).toBe(400);
    expect(acc.hasStageTurnUsageReport).toBe(false);

    // First authoritative PromptResponse.usage (e.g. steer prompt resolves first)
    applyUsageUpdatedToTurnAccumulator(acc, {
      type: "usage_updated",
      sessionId: "s1",
      turnId: "t1",
      inputTokens: 300,
      outputTokens: 100,
      thinkingTokens: 20,
      cachedReadTokens: 800,
      turnTotalTokens: 1220,
      ttftMs: 999, // Should NOT overwrite initial 310ms TTFT
      activeDecodeMs: 900,
      isSteerDelta: true,
    });
    expect(acc.hasStageTurnUsageReport).toBe(true);
    expect(acc.inputTokens).toBe(300);
    expect(acc.outputTokens).toBe(100);
    expect(acc.thinkingTokens).toBe(20);
    expect(acc.cachedReadTokens).toBe(800);
    expect(acc.ttftMs).toBe(310);
    expect(acc.activeDecodeMs).toBe(900);

    // Second authoritative PromptResponse.usage in the same stage -> MUST sum, not overwrite
    applyUsageUpdatedToTurnAccumulator(acc, {
      type: "usage_updated",
      sessionId: "s1",
      turnId: "t1",
      inputTokens: 1000,
      outputTokens: 250,
      thinkingTokens: 50,
      cachedReadTokens: 2000,
      turnTotalTokens: 3300,
      ttftMs: 310,
      activeDecodeMs: 1450,
    });
    expect(acc.inputTokens).toBe(1300);
    expect(acc.outputTokens).toBe(350);
    expect(acc.thinkingTokens).toBe(70);
    expect(acc.cachedReadTokens).toBe(2800);
    expect(acc.activeDecodeMs).toBe(1450);
  });
});
