import { describe, expect, it } from "vitest";
import {
  calculateCacheHitRate,
  calculateTokensPerSecond,
  closeTelemetryWaitWindowIfIdle,
  computeContextInspectorView,
  computeContextUsageStaticSnapshot,
  computeGeneratedTokens,
  createEmptySessionTelemetry,
  estimateApiCostUsd,
  estimateToolCallArgsTokens,
  finalizeContextInspectorView,
  formatCompactTokens,
  formatDurationCompact,
  inferContextWindowForModel,
  isThinkingIncludedInOutput,
  mergeTimeIntervalsMs,
  openTelemetryWaitWindow,
  settleCompletedTurnTelemetry,
  settlePostToolNetworkWait,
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
    // Fallback equivalent API cost estimation when ACP omits billing cost (subscription OAuth)
    expect(view.turnCostLabel).toMatch(/^≈ \$0\.\d{4}$/);
    expect(view.sessionCostLabel).toBe(view.turnCostLabel);
    expect(estimateApiCostUsd("gemini-4-neon", 5_000, 428, 87, 26_600)).toBeGreaterThan(0.01);
    expect(estimateApiCostUsd("claude-opus-5-5", 10_000, 1_000, 0, 0)).toBeGreaterThan(
      estimateApiCostUsd("gemini-3.8-flash", 10_000, 1_000, 0, 0),
    );
  });

  it("reports real-time generation speed during multi-tool turns before final text arrives", () => {
    const tel = {
      ...createEmptySessionTelemetry(),
      activeTurnStartedAt: 100_000,
      activeFirstTokenAt: 102_000,
      activeLastTokenAt: 108_000,
      activeToolWindowStartedAt: 108_000,
      activeToolElapsedMs: 2_000,
    };

    const view = computeContextInspectorView({
      blocks: [],
      turns: [],
      liveText: "",
      liveThinking: "",
      liveTools: [
        {
          toolCallId: "tc-1",
          title: "Search codebase",
          kind: "read",
          status: "completed",
          rawInput: {
            query: "find quota summary and live throughput calculation logic across files",
          },
        },
        {
          toolCallId: "tc-2",
          title: "Read contextUsageMetrics.ts",
          kind: "read",
          status: "in_progress",
          rawInput: {
            path: "apps/desktop/src/lib/contextUsageMetrics.ts",
            startLine: 1,
            endLine: 400,
          },
        },
      ],
      isRunning: true,
      telemetry: tel,
      modelId: "gemini-4-neon",
      nowMs: 110_000,
    });

    expect(view.tokensPerSec).not.toBeNull();
    expect(view.tokensPerSec ?? 0).toBeGreaterThan(0);
    expect(view.tokensPerSecEstimated).toBe(true);
    expect(view.modelResponseMs).toBe(4_000);
    expect(view.toolCallMs).toBe(4_000);
  });

  it("separates cumulative multi-tool turn totalTokens from single-request context window occupancy", () => {
    const toolTurnBlocks = [
      {
        id: "b1",
        sessionId: "s1",
        turnId: "t1",
        seq: 1,
        role: "user" as const,
        kind: "text" as const,
        payload: { text: "Inspect and refactor the ACP standby pool." },
        createdAt: 1000,
      },
      {
        id: "b2",
        sessionId: "s1",
        turnId: "t1",
        seq: 2,
        role: "assistant" as const,
        kind: "tool_call" as const,
        payload: {
          toolCallId: "tc-1",
          title: "Read pool.ts",
          kind: "read",
          status: "completed",
          output: "export class AcpSessionPool {}".repeat(50),
        },
        createdAt: 2000,
      },
    ];
    const turns = [
      {
        id: "t1",
        sessionId: "s1",
        seq: 1,
        status: "completed" as const,
        preTreeOid: null,
        postTreeOid: null,
        inputTokens: 10_900,
        outputTokens: 1_100,
        thinkingTokens: 510,
        startedAt: 1000,
        endedAt: 20_000,
      },
    ];

    // Case A: Server reported real window occupancy via usage_update.used (95K),
    // while PromptResponse.usage reported cumulative 1.3M across multi-step tool round-trips.
    const viewWithServerUsed = computeContextInspectorView({
      blocks: toolTurnBlocks,
      turns,
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: {
        ...createEmptySessionTelemetry(),
        contextWindow: 1_000_000,
        contextUsed: 95_000,
        lastTurnInputTokens: 10_900,
        lastTurnOutputTokens: 1_100,
        lastTurnThinkingTokens: 510,
        lastTurnCachedReadTokens: 1_200_000,
        lastTurnTotalTokens: 1_300_000,
      },
      modelId: "gemini-4-neon",
      nowMs: 25_000,
    });
    expect(viewWithServerUsed.usedTokens).toBe(95_000);
    expect(viewWithServerUsed.remainPct).toBe(90);
    expect(viewWithServerUsed.turnTotalTokens).toBe(1_300_000);

    // Case B: Server omitted usage_update.used (contextUsed === null) on a multi-tool turn;
    // cumulative 1.2M cached reads must NOT overflow the 1M context window to 0% remaining.
    const viewFallback = computeContextInspectorView({
      blocks: toolTurnBlocks,
      turns,
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: {
        ...createEmptySessionTelemetry(),
        contextWindow: 1_000_000,
        contextUsed: null,
        lastTurnInputTokens: 10_900,
        lastTurnOutputTokens: 1_100,
        lastTurnThinkingTokens: 510,
        lastTurnCachedReadTokens: 1_200_000,
        lastTurnTotalTokens: 1_300_000,
      },
      modelId: "gemini-4-neon",
      nowMs: 25_000,
    });
    expect(viewFallback.usedTokens).toBeLessThan(100_000);
    expect(viewFallback.remainPct).toBeGreaterThan(90);
    expect(viewFallback.turnTotalTokens).toBe(1_300_000);
  });

  it("never sums historical turns' inputTokens into context occupancy when latest turn is running or cancelled", () => {
    const historicalTurns = Array.from({ length: 12 }, (_, idx) => ({
      id: `t-${idx + 1}`,
      sessionId: "s1",
      seq: idx + 1,
      status: "completed" as const,
      preTreeOid: null,
      postTreeOid: null,
      inputTokens: idx === 11 ? 88_169 : 450_000,
      outputTokens: 2_000,
      thinkingTokens: 800,
      startedAt: (idx + 1) * 10_000,
      endedAt: (idx + 1) * 10_000 + 5_000,
    }));

    // Case 1: New turn is running with 0 tokens so far (e.g., right after app restart)
    const runningTurns = [
      ...historicalTurns,
      {
        id: "t-13",
        sessionId: "s1",
        seq: 13,
        status: "running" as const,
        preTreeOid: null,
        postTreeOid: null,
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        startedAt: 130_000,
        endedAt: null,
      },
    ];
    const runningView = computeContextInspectorView({
      blocks: [],
      turns: runningTurns,
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: true,
      telemetry: createEmptySessionTelemetry(),
      modelId: "gemini-4-neon",
      nowMs: 135_000,
    });
    expect(runningView.inputTokens).toBe(88_169);
    expect(runningView.usedTokens).toBe(88_169);
    expect(runningView.remainPct).toBe(91);

    // Case 2: Latest turn was cancelled with 0 tokens
    const cancelledTurns = [
      ...historicalTurns,
      {
        id: "t-13",
        sessionId: "s1",
        seq: 13,
        status: "cancelled" as const,
        preTreeOid: null,
        postTreeOid: null,
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        startedAt: 130_000,
        endedAt: 132_000,
      },
    ];
    const cancelledView = computeContextInspectorView({
      blocks: [],
      turns: cancelledTurns,
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: undefined,
      modelId: "gemini-4-neon",
      nowMs: 140_000,
    });
    expect(cancelledView.inputTokens).toBe(88_169);
    expect(cancelledView.usedTokens).toBeLessThan(100_000);
    expect(cancelledView.remainPct).toBeGreaterThan(90);

    // Case 3: Restarted right after a compaction block — pre-compaction turns must be ignored
    const compactedView = computeContextInspectorView({
      blocks: [
        {
          id: "c1",
          sessionId: "s1",
          turnId: null,
          seq: 100,
          role: "system" as const,
          kind: "compaction" as const,
          payload: { summary: "Compacted session summary." },
          createdAt: 150_000,
        },
      ],
      turns: historicalTurns,
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: undefined,
      modelId: "gemini-4-neon",
      nowMs: 155_000,
    });
    expect(compactedView.inputTokens).toBeLessThan(1_000);
    expect(compactedView.usedTokens).toBeLessThan(1_000);
  });

  it("merges overlapping parent and parallel child subagent durations and rolls up subagent steps/tokens/cost", () => {
    expect(
      mergeTimeIntervalsMs([
        [1_000, 5_000],
        [4_000, 64_000],
        [4_000, 44_000],
      ]),
    ).toBe(63_000);

    const view = computeContextInspectorView({
      blocks: [],
      turns: [
        {
          id: "p1",
          sessionId: "parent-1",
          seq: 1,
          status: "completed",
          preTreeOid: null,
          postTreeOid: null,
          inputTokens: 10_000,
          outputTokens: 500,
          thinkingTokens: 200,
          startedAt: 10_000,
          endedAt: 15_000, // 5s parent dispatch
        },
      ],
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: createEmptySessionTelemetry(),
      modelId: "gemini-4-neon",
      nowMs: 120_000,
      workerMetrics: [
        {
          sessionId: "w1",
          parentSessionId: "parent-1",
          stepCount: 6,
          durationMs: 60_000,
          startedAt: 12_000,
          endedAt: 72_000, // overlaps parent [10s..15s] and w2 [12s..52s]
          inputTokens: 20_000,
          outputTokens: 1_500,
          thinkingTokens: 500,
          totalTokens: 22_000,
          modelId: "gemini-4-neon",
          recentSteps: [],
        },
        {
          sessionId: "w2",
          parentSessionId: "parent-1",
          stepCount: 4,
          durationMs: 40_000,
          startedAt: 12_000,
          endedAt: 52_000,
          inputTokens: 15_000,
          outputTokens: 1_000,
          thinkingTokens: 300,
          totalTokens: 16_300,
          modelId: "claude-sonnet-5-5",
          recentSteps: [],
        },
      ],
    });

    // Union of [10s..15s], [12s..72s], [12s..52s] => [10s..72s] = 62s (NOT 5s, and NOT 105s!)
    expect(view.sessionTotalMs).toBe(62_000);
    expect(view.subagentDurationMs).toBe(60_000);
    expect(view.subagentCount).toBe(2);
    expect(view.subagentTotalSteps).toBe(10);
    expect(view.subagentTotalTokens).toBe(38_300);
    expect(view.sessionCostLabel).not.toBe(view.turnCostLabel);
  });

  it("preserves fallback worker durations alongside interval workers and excludes inter-turn idle gaps on multi-turn/rerun workers", () => {
    const view = computeContextInspectorView({
      blocks: [],
      turns: [
        {
          id: "p1",
          sessionId: "parent-2",
          seq: 1,
          status: "completed",
          preTreeOid: null,
          postTreeOid: null,
          inputTokens: 5_000,
          outputTokens: 200,
          thinkingTokens: 0,
          startedAt: 10_000,
          endedAt: 15_000, // 5s parent
        },
      ],
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: createEmptySessionTelemetry(),
      modelId: "gemini-4-neon",
      nowMs: 120_000,
      workerMetrics: [
        // Worker A: multi-turn worker with 80s idle gap between Turn 1 [12s..22s] and Turn 2 [102s..112s],
        // currently re-running Turn 3 starting at 115s (nowMs = 120s => +5s).
        {
          sessionId: "wa",
          parentSessionId: "parent-2",
          stepCount: 5,
          durationMs: 20_000,
          startedAt: 12_000,
          endedAt: null,
          turnIntervals: [
            [12_000, 22_000],
            [102_000, 112_000],
          ],
          activeTurnStartedAt: 115_000,
          inputTokens: 8_000,
          outputTokens: 400,
          thinkingTokens: 100,
          totalTokens: 8_500,
          modelId: "gemini-4-neon",
          recentSteps: [],
        },
        // Worker B: fallback-only durationMs (no start/end timestamps)
        {
          sessionId: "wb",
          parentSessionId: "parent-2",
          stepCount: 2,
          durationMs: 15_000,
          startedAt: null,
          endedAt: null,
          inputTokens: 3_000,
          outputTokens: 200,
          thinkingTokens: 0,
          totalTokens: 3_200,
          modelId: "gemini-4-neon",
          recentSteps: [],
        },
      ],
      activeWorkerLiveMeta: [
        {
          sessionId: "wa",
          startedAt: 115_000,
          fallbackCreatedAt: 12_000,
          liveStepCount: 6,
          running: true,
        },
      ],
    });

    // Worker A active intervals: [12s..22s] (10s) + [102s..112s] (10s) + [115s..120s] (5s) = 25s
    // Worker B fallback: +15s (MUST NOT be dropped when childIntervals is non-empty!)
    expect(view.subagentDurationMs).toBe(40_000);
    // Parent [10s..15s] merged with Worker A [12s..22s], [102s..112s], [115s..120s] = [10s..22s] (12s) + 10s + 5s = 27s, + Worker B fallback 15s = 42s
    expect(view.sessionTotalMs).toBe(42_000);
    expect(view.subagentTotalSteps).toBe(8);
  });

  it("keeps 2^20 context window formatting distinct, avoids thinking double-billing, and splits legacy window-polluted turn costs", () => {
    // 1. 1,048,576 - 33,726 = 1,014,850 must not round both window and remaining to "1M"
    expect(formatCompactTokens(1_000_000)).toBe("1M");
    expect(formatCompactTokens(1_048_576)).toBe("1.05M");
    expect(formatCompactTokens(1_014_850)).toBe("1.01M");
    expect(formatCompactTokens(1_200_000)).toBe("1.2M");

    // 2. When provider turnTotalTokens === input + output + cachedRead (without adding thinking again),
    // outputTokens already includes thinkingTokens and must not be double-billed.
    expect(isThinkingIncludedInOutput(15_924, 2_594, 1_200, 124_547, 143_065)).toBe(true);
    expect(isThinkingIncludedInOutput(15_924, 2_594, 1_200, 124_547, 144_265)).toBe(false);

    const exactCost = estimateApiCostUsd("gemini-4-neon", 15_924, 2_594, 1_200, 124_547, true);
    const doubleBilled = estimateApiCostUsd("gemini-4-neon", 15_924, 2_594, 1_200, 124_547, false);
    expect(exactCost).toBeLessThan(doubleBilled);

    // 3. Legacy SQLite rows polluted with 400K contextUsed in `inputTokens` must be split
    // into uncached + cached reads rather than billed at 100% uncached input rate.
    const pollutedTurns = Array.from({ length: 100 }, (_, idx) => ({
      id: `old-${idx + 1}`,
      sessionId: "s-cost",
      seq: idx + 1,
      status: "completed" as const,
      preTreeOid: null,
      postTreeOid: null,
      inputTokens: 400_000,
      outputTokens: 1_500,
      thinkingTokens: 800,
      startedAt: idx * 60_000,
      endedAt: idx * 60_000 + 30_000,
    }));
    const view = computeContextInspectorView({
      blocks: [],
      turns: pollutedTurns,
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: {
        ...createEmptySessionTelemetry(),
        contextWindow: 1_048_576,
        contextUsed: 33_726,
        lastTurnInputTokens: 15_924,
        lastTurnOutputTokens: 2_594,
        lastTurnThinkingTokens: 1_200,
        lastTurnCachedReadTokens: 124_547,
        lastTurnTotalTokens: 143_065,
      },
      modelId: "gemini-4-neon",
      nowMs: 10_000_000,
    });
    expect(view.turnCostLabel).toBe(`≈ $${exactCost.toFixed(4)}`);
    // 100 polluted turns at full $1.25/M input would exceed $50+; split by ~89% cache hit rate drops below $20.
    const parsedSessionUsd = Number(view.sessionCostLabel.replace(/[^0-9.]/g, ""));
    expect(parsedSessionUsd).toBeGreaterThan(5);
    expect(parsedSessionUsd).toBeLessThan(20);
  });

  it("clips pre-auto-compaction tool context to active window budget and computes non-zero phase percentages after restart", () => {
    // Simulate 120 historical tool_call blocks whose estimated tokens (~55K) exceed post-compaction contextUsed (33.7K)
    const manyToolBlocks = Array.from({ length: 120 }, (_, idx) => ({
      id: `tb-${idx}`,
      sessionId: "s-auto",
      turnId: `t-${Math.floor(idx / 4) + 1}`,
      seq: idx + 1,
      role: "assistant" as const,
      kind: "tool_call" as const,
      payload: {
        toolCallId: `tc-${idx}`,
        title: `Run step ${idx}`,
        kind: idx % 2 === 0 ? "read" : "execute",
        status: "completed",
        output: "const payload = 'sample output content for token estimation';\n".repeat(30),
      },
      createdAt: (idx + 1) * 1_000,
    }));

    // Simulate 5h persisted session duration while in-memory phase timers only have 174s since app restart
    const longPersistedTurns = [
      {
        id: "t-long",
        sessionId: "s-auto",
        seq: 1,
        status: "completed" as const,
        preTreeOid: null,
        postTreeOid: null,
        inputTokens: 15_000,
        outputTokens: 2_000,
        thinkingTokens: 500,
        startedAt: 1_000,
        endedAt: 1_000 + 5 * 3600_000, // 5h persisted duration
      },
    ];

    const view = computeContextInspectorView({
      blocks: manyToolBlocks,
      turns: longPersistedTurns,
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: {
        ...createEmptySessionTelemetry(),
        contextWindow: 1_048_576,
        contextUsed: 33_726,
        totalNetworkRequestMs: 37_000,
        totalModelResponseMs: 45_000,
        totalToolCallMs: 92_000,
        autoCompactionCount: 2,
        lastAutoCompactionAt: null,
        lastAutoCompactionBeforeTokens: 396_352,
        lastAutoCompactionAfterTokens: 21_657,
      },
      modelId: "gemini-4-neon",
      nowMs: 20_000_000,
      workerMetrics: [
        {
          sessionId: "w-1",
          parentSessionId: "s-auto",
          stepCount: 10,
          durationMs: 30 * 60_000, // 30m out of 5h => 10%
          startedAt: 10_000,
          endedAt: 10_000 + 30 * 60_000,
          inputTokens: 10_000,
          outputTokens: 1_000,
          thinkingTokens: 0,
          totalTokens: 11_000,
          modelId: "gemini-4-neon",
          recentSteps: [],
        },
      ],
    });

    // Tool context must never exceed the authoritative active context window occupancy
    expect(view.toolContextTokens).toBeLessThanOrEqual(33_726);
    expect(view.toolCallCount).toBeLessThan(120);
    expect(view.autoCompactionCount).toBe(2);
    expect(view.lastAutoCompactionBeforeTokens).toBe(396_352);
    expect(view.lastAutoCompactionAfterTokens).toBe(21_657);

    // Phase breakdown switches to `since_restart` scope so percentages reflect the 174s active run (21% / 26% / 53%)
    expect(view.phaseTimingScope).toBe("since_restart");
    expect(view.networkRequestPct).toBe(21);
    expect(view.modelResponsePct).toBe(26);
    expect(view.toolCallPct).toBe(53);
    // Subagent percentage still divides against full persisted session duration (30m / 5h = 10%)
    expect(view.subagentDurationPct).toBe(10);
  });

  it("deduplicates overlapping toolCallIds across blocks and liveTools and includes liveToolContextTokens in occupancy", () => {
    const sharedOutput = "x".repeat(400); // ~106 tokens
    const liveOnlyOutput = "y".repeat(400); // ~106 tokens

    const blocks = [
      {
        id: "b-tool-1",
        sessionId: "s-dedup",
        turnId: "t1",
        seq: 1,
        role: "assistant" as const,
        kind: "tool_call" as const,
        payload: {
          toolCallId: "tc-shared",
          title: "Read file",
          kind: "read",
          status: "completed",
          output: sharedOutput,
        },
        createdAt: 1_000,
      },
      {
        id: "b-tool-1-dup",
        sessionId: "s-dedup",
        turnId: "t1",
        seq: 2,
        role: "assistant" as const,
        kind: "tool_call" as const,
        payload: {
          toolCallId: "tc-shared",
          title: "Read file",
          kind: "read",
          status: "completed",
          output: sharedOutput,
        },
        createdAt: 1_500,
      },
    ];

    const baseline = computeContextInspectorView({
      blocks: blocks.slice(0, 1),
      turns: [],
      liveText: "",
      liveThinking: "",
      liveTools: [
        {
          toolCallId: "tc-live-only",
          title: "Search",
          kind: "execute",
          status: "in_progress",
          output: liveOnlyOutput,
        },
      ],
      isRunning: true,
      telemetry: createEmptySessionTelemetry(),
      modelId: "gemini-4-neon",
      nowMs: 2_000,
    });

    const withDuplicates = computeContextInspectorView({
      blocks,
      turns: [],
      liveText: "",
      liveThinking: "",
      liveTools: [
        {
          toolCallId: "tc-shared",
          title: "Read file",
          kind: "read",
          status: "completed",
          output: sharedOutput,
        },
        {
          toolCallId: "tc-live-only",
          title: "Search",
          kind: "execute",
          status: "in_progress",
          output: liveOnlyOutput,
        },
        {
          toolCallId: "tc-live-only",
          title: "Search",
          kind: "execute",
          status: "in_progress",
          output: liveOnlyOutput,
        },
      ],
      isRunning: true,
      telemetry: createEmptySessionTelemetry(),
      modelId: "gemini-4-neon",
      nowMs: 2_000,
    });

    // No double counting of toolCallCount or toolContextTokens
    expect(withDuplicates.toolCallCount).toBe(2);
    expect(withDuplicates.toolContextTokens).toBe(baseline.toolContextTokens);
    // estTotalOccupancy / usedTokens includes deduplicated liveToolContextTokens
    expect(withDuplicates.usedTokens).toBe(baseline.usedTokens);
    expect(withDuplicates.usedTokens).toBeGreaterThanOrEqual(withDuplicates.toolContextTokens);

    // Clipped auto-compaction path must also deduplicate toolCallIds across blocks & liveTools
    const clippedBaseline = computeContextInspectorView({
      blocks: blocks.slice(0, 1),
      turns: [],
      liveText: "",
      liveThinking: "",
      liveTools: [
        {
          toolCallId: "tc-live-only",
          title: "Search",
          kind: "execute",
          status: "in_progress",
          output: liveOnlyOutput,
        },
      ],
      isRunning: true,
      telemetry: {
        ...createEmptySessionTelemetry(),
        contextUsed: 200, // forces clipping because estToolContextTokens (~212) > 200
      },
      modelId: "gemini-4-neon",
      nowMs: 2_000,
    });

    const clippedWithDups = computeContextInspectorView({
      blocks: [
        {
          id: "b-old-huge",
          sessionId: "s-dedup",
          turnId: "t0",
          seq: 0,
          role: "user" as const,
          kind: "text" as const,
          payload: { text: "z".repeat(2_000) }, // ~527 tokens, forces clipping branch when contextUsed=250
          createdAt: 500,
        },
        ...blocks,
      ],
      turns: [],
      liveText: "",
      liveThinking: "",
      liveTools: [
        {
          toolCallId: "tc-shared",
          title: "Read file",
          kind: "read",
          status: "completed",
          output: sharedOutput,
        },
        {
          toolCallId: "tc-live-only",
          title: "Search",
          kind: "execute",
          status: "in_progress",
          output: liveOnlyOutput,
        },
        {
          toolCallId: "tc-live-only",
          title: "Search",
          kind: "execute",
          status: "in_progress",
          output: liveOnlyOutput,
        },
      ],
      isRunning: true,
      telemetry: {
        ...createEmptySessionTelemetry(),
        contextUsed: 250,
      },
      modelId: "gemini-4-neon",
      nowMs: 2_000,
    });

    expect(clippedBaseline.toolContextTokens).toBeLessThanOrEqual(200);
    expect(clippedWithDups.toolCallCount).toBe(2);
    expect(clippedWithDups.toolContextTokens).toBe(baseline.toolContextTokens);
  });

  it("avoids double-counting thinkingTokens in generation speed when provider folds thinking into outputTokens", () => {
    // Provider reports outputTokens=2000 (already includes 1000 thinkingTokens):
    // totalTokens = input(5000) + output(2000) + cachedRead(10000) = 17000
    expect(computeGeneratedTokens(2_000, 1_000, true)).toBe(2_000);
    expect(computeGeneratedTokens(2_000, 1_000, false)).toBe(3_000);

    // 1. Live streaming path
    const liveView = computeContextInspectorView({
      blocks: [],
      turns: [],
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: true,
      telemetry: {
        ...createEmptySessionTelemetry(),
        lastTurnInputTokens: 5_000,
        lastTurnOutputTokens: 2_000,
        lastTurnThinkingTokens: 1_000,
        lastTurnCachedReadTokens: 10_000,
        lastTurnTotalTokens: 17_000,
        activeTurnStartedAt: 100_000,
        activeFirstTokenAt: 101_000,
        activeLastTokenAt: 111_000,
        activeTurnOutputTokens: 2_000,
        activeTurnThinkingTokens: 1_000,
      },
      modelId: "claude-sonnet-4-5",
      nowMs: 111_000,
    });
    // 2000 / 10s = 200 t/s (NOT 3000 / 10s = 300 t/s)
    expect(liveView.tokensPerSec).toBe(200);
    expect(liveView.tokensPerSecEstimated).toBe(false);

    // 2. Turn settlement path
    const settled = settleCompletedTurnTelemetry({
      prevTel: {
        ...createEmptySessionTelemetry(),
        lastTurnInputTokens: 5_000,
        lastTurnOutputTokens: 2_000,
        lastTurnThinkingTokens: 1_000,
        lastTurnCachedReadTokens: 10_000,
        lastTurnTotalTokens: 17_000,
        activeTurnStartedAt: 100_000,
        activeFirstTokenAt: 101_000,
        activeLastTokenAt: 111_000,
        activeTurnOutputTokens: 2_000,
        activeTurnThinkingTokens: 1_000,
      },
      nowMs: 111_500, // includes 500ms finalize/DB latency after activeLastTokenAt
      liveText: "",
      liveThinking: "",
      liveTools: [],
    });
    expect(settled.lastTurnOutputTokensMeasured).toBe(2_000);
    expect(settled.lastTurnResponseMs).toBe(10_000);
    expect(settled.lastTurnOutputEstimated).toBe(false);

    // 3. Post-restart persisted turn fallback marks speed as estimated (end-to-end wall clock)
    const restartView = computeContextInspectorView({
      blocks: [],
      turns: [
        {
          id: "t-restart",
          sessionId: "s-speed",
          seq: 1,
          status: "completed",
          preTreeOid: null,
          postTreeOid: null,
          inputTokens: 5_000,
          outputTokens: 2_000,
          thinkingTokens: 1_000,
          startedAt: 100_000,
          endedAt: 120_000,
        },
      ],
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: {
        ...createEmptySessionTelemetry(),
        lastTurnInputTokens: 5_000,
        lastTurnOutputTokens: 2_000,
        lastTurnThinkingTokens: 1_000,
        lastTurnCachedReadTokens: 10_000,
        lastTurnTotalTokens: 17_000,
      },
      modelId: "claude-sonnet-4-5",
      nowMs: 130_000,
    });
    expect(restartView.tokensPerSec).toBe(100); // 2000 / 20s, not 3000 / 20s
    expect(restartView.tokensPerSecEstimated).toBe(true);
  });

  it("prevents cross-turn token pollution when a new turn starts or settles without usage", () => {
    // Previous turn produced 4000 tokens over 20s (200 t/s, exact).
    // New turn starts with activeTurnOutputTokens=0 and is cancelled after 1s with 10 chars.
    const prevTurnTel = {
      ...createEmptySessionTelemetry(),
      lastTurnInputTokens: 8_000,
      lastTurnOutputTokens: 4_000,
      lastTurnThinkingTokens: 500,
      lastTurnOutputTokensMeasured: 4_500,
      lastTurnOutputEstimated: false,
      lastTurnResponseMs: 20_000,
      activeTurnStartedAt: 200_000,
      activeFirstTokenAt: 200_500,
      activeLastTokenAt: 201_500,
      activeTurnOutputTokens: 0,
      activeTurnThinkingTokens: 0,
    };

    // During running before server usage arrives, must estimate from current turn only (~3 tok/s),
    // NEVER divide previous turn's 4500 tokens by 1s (= 4500 t/s).
    const liveView = computeContextInspectorView({
      blocks: [],
      turns: [],
      liveText: "Hello there!",
      liveThinking: "",
      liveTools: [],
      isRunning: true,
      telemetry: prevTurnTel,
      modelId: "gemini-4-neon",
      nowMs: 201_500,
    });
    expect(liveView.tokensPerSec).toBeLessThan(20);
    expect(liveView.tokensPerSecEstimated).toBe(true);

    // On settlement without active usage, must fall back to current turn's estimated tokens,
    // NOT previous turn's `lastTurnOutputTokens`.
    const settledWithText = settleCompletedTurnTelemetry({
      prevTel: prevTurnTel,
      nowMs: 201_500,
      liveText: "Hello there!",
      liveThinking: "",
      liveTools: [],
    });
    expect(settledWithText.lastTurnOutputTokensMeasured).toBeLessThan(20);
    expect(settledWithText.lastTurnOutputEstimated).toBe(true);

    // If cancelled immediately with 0 output, preserve previous turn's settled speed & exact flag.
    const settledEmpty = settleCompletedTurnTelemetry({
      prevTel: {
        ...prevTurnTel,
        activeFirstTokenAt: null,
        activeLastTokenAt: null,
      },
      nowMs: 200_300,
      liveText: "",
      liveThinking: "",
      liveTools: [],
    });
    expect(settledEmpty.lastTurnOutputTokensMeasured).toBe(4_500);
    expect(settledEmpty.lastTurnResponseMs).toBe(20_000);
    expect(settledEmpty.lastTurnOutputEstimated).toBe(false);
  });

  it("isolates multi-step tool execution, human approval wait, and post-tool prefill from decode speed", () => {
    // Timeline:
    // t=0s: turn starts
    // t=2s: first token (initial TTFT = 2s)
    // t=5s: model invokes tool (3s decode so far)
    // t=5s..15s: tool + human permission approval wait (10s)
    // t=15s: tool & approval complete -> enters post-tool prefill wait
    // t=23s: still waiting on step-2 prefill (8s) -> modelResponseMs must stay frozen at 3s!
    // t=23s: step-2 first token arrives -> post-tool prefill (8s) settled to networkRequestMs
    // t=26s: step-2 finishes streaming (+3s decode => 6s total decode)
    // t=27s: turn_completed after 1s DB/git finalize (must not inflate decode time)
    let tel = {
      ...createEmptySessionTelemetry(),
      activeTurnStartedAt: 100_000,
      activeFirstTokenAt: 102_000,
      activeLastTokenAt: 105_000,
      activeTurnOutputTokens: 0,
      activeTurnThinkingTokens: 0,
    };

    // Tool + approval starts at t=5s (105_000)
    tel = openTelemetryWaitWindow(tel, 105_000);
    // Permission resolved at t=12s, tool still running -> wait stays open
    tel = closeTelemetryWaitWindowIfIdle(tel, 112_000, true);
    expect(tel.activeToolWindowStartedAt).toBe(105_000);
    // Tool finishes at t=15s (115_000) -> closes tool window (10s) & starts post-tool prefill wait
    tel = closeTelemetryWaitWindowIfIdle(tel, 115_000, false);
    expect(tel.activeToolElapsedMs).toBe(10_000);
    expect(tel.activeToolWindowStartedAt).toBeNull();
    expect(tel.activePostToolWaitStartedAt).toBe(115_000);

    // At t=23s (8s into step-2 prefill), model decode time must stay frozen at 3s (not decay!)
    const waitingView = computeContextInspectorView({
      blocks: [],
      turns: [],
      liveText: "a".repeat(1_140), // 300 est tokens => 300 / 3s = 100 t/s
      liveThinking: "",
      liveTools: [],
      isRunning: true,
      telemetry: tel,
      modelId: "gemini-4-neon",
      nowMs: 123_000,
    });
    expect(waitingView.modelResponseMs).toBe(3_000);
    expect(waitingView.toolCallMs).toBe(10_000);
    expect(waitingView.networkRequestMs).toBe(10_000); // 2s initial TTFT + 8s step-2 prefill
    expect(waitingView.tokensPerSec).toBe(100);

    // Step-2 token arrives at t=23s, streams until t=26s, reports 600 output tokens
    tel = {
      ...settlePostToolNetworkWait(tel, 123_000),
      activeLastTokenAt: 126_000,
      activeTurnOutputTokens: 600,
      lastTurnOutputTokens: 600,
    };
    const settled = settleCompletedTurnTelemetry({
      prevTel: tel,
      nowMs: 127_000, // +1s post-stream DB finalize
      liveText: "done",
      liveThinking: "",
      liveTools: [],
    });
    expect(settled.totalToolCallMs).toBe(10_000);
    expect(settled.totalNetworkRequestMs).toBe(10_000);
    expect(settled.totalModelResponseMs).toBe(6_000);
    expect(settled.lastTurnResponseMs).toBe(6_000);
    expect(settled.lastTurnOutputTokensMeasured).toBe(600);
    expect(
      calculateTokensPerSecond(settled.lastTurnOutputTokensMeasured, settled.lastTurnResponseMs),
    ).toBe(100);
  });

  it("respects the 200ms minimum sampling window and counts full tool-call argument tokens consistently", () => {
    // Sub-200ms active streaming must return null instead of clamping denominator to 200ms
    const earlyView = computeContextInspectorView({
      blocks: [],
      turns: [],
      liveText: "Hello",
      liveThinking: "",
      liveTools: [],
      isRunning: true,
      telemetry: {
        ...createEmptySessionTelemetry(),
        activeTurnStartedAt: 100_000,
        activeFirstTokenAt: 100_500,
        activeLastTokenAt: 100_550,
        activeTurnOutputTokens: 0,
        activeTurnThinkingTokens: 0,
      },
      modelId: "gemini-4-neon",
      nowMs: 100_580, // only 80ms of decode so far
    });
    expect(earlyView.tokensPerSec).toBeNull();

    // Large write_file tool arguments (> 1200 chars) are counted in full during both live and settle
    const largeContent = "export const value = 42;\n".repeat(200); // 5000 chars (~1316 tok)
    const largeTools = [
      {
        toolCallId: "tc-write-large",
        title: "Write file",
        kind: "edit",
        status: "completed" as const,
        rawInput: { path: "src/foo.ts", content: largeContent },
      },
    ];
    expect(estimateToolCallArgsTokens(largeTools)).toBeGreaterThan(1_200);

    const settledToolOnly = settleCompletedTurnTelemetry({
      prevTel: {
        ...createEmptySessionTelemetry(),
        activeTurnStartedAt: 100_000,
        activeFirstTokenAt: 101_000,
        activeLastTokenAt: 111_000,
        activeTurnOutputTokens: 0,
        activeTurnThinkingTokens: 0,
      },
      nowMs: 111_000,
      liveText: "",
      liveThinking: "",
      liveTools: largeTools,
    });
    expect(settledToolOnly.lastTurnOutputTokensMeasured).toBeGreaterThan(1_200);
    expect(settledToolOnly.lastTurnOutputEstimated).toBe(true);
  });

  it("infers 1M context window for custom orchestrator with Gemini 4 Neon/Hydrogen and takes min when paired with Claude", () => {
    expect(
      inferContextWindowForModel("agy-custom-orchestrator", {
        plannerModelId: "gemini-4-neon",
        executorModelId: "gemini-4-hydrogen",
      }),
    ).toEqual({ tokens: 1_000_000, estimated: true });

    expect(
      inferContextWindowForModel("agy-custom-orchestrator", {
        plannerModelId: "gemini-4-neon",
        executorModelId: "claude-sonnet-4-5",
      }),
    ).toEqual({ tokens: 200_000, estimated: true });

    expect(inferContextWindowForModel("gemini-4-hydrogen").tokens).toBe(1_000_000);
    expect(inferContextWindowForModel("gemini-4-carbon").tokens).toBe(1_000_000);

    const view = computeContextInspectorView({
      blocks: [],
      turns: [],
      liveText: "",
      liveThinking: "",
      liveTools: [],
      isRunning: false,
      telemetry: {
        ...createEmptySessionTelemetry(),
        contextWindow: null,
        contextUsed: 375_400,
      },
      modelId: "agy-custom-orchestrator",
      orchestratorModels: {
        plannerModelId: "gemini-4-neon",
        executorModelId: "gemini-4-hydrogen",
      },
      nowMs: 100_000,
    });
    expect(view.contextWindow).toBe(1_000_000);
    expect(view.remainingTokens).toBe(624_600);
    expect(view.remainPct).toBe(62);
  });

  it("P2-1: splits static block estimation from high-frequency nowMs finalization with identical output", () => {
    const telemetry = {
      ...createEmptySessionTelemetry(),
      activeTurnStartedAt: 100_000,
      activeFirstTokenAt: 101_000,
      activeLastTokenAt: 104_000,
      activeTurnOutputTokens: 300,
    };
    const baseInput = {
      blocks: [
        {
          id: "b1",
          sessionId: "s1",
          turnId: "t1",
          seq: 1,
          role: "user" as const,
          kind: "text" as const,
          payload: { text: "请分析这段中文和 TypeScript 代码的性能开销" },
          createdAt: 99_000,
        },
      ],
      turns: [],
      liveText: "正在分析结果",
      liveThinking: "检查高频渲染路径",
      liveTools: [],
      isRunning: true,
      telemetry,
      modelId: "claude-sonnet-4-5",
    };

    const staticSnap = computeContextUsageStaticSnapshot(baseInput);
    const finalizedT1 = finalizeContextInspectorView(staticSnap, {
      isRunning: true,
      telemetry,
      modelId: "claude-sonnet-4-5",
      nowMs: 104_000,
    });
    const combinedT1 = computeContextInspectorView({ ...baseInput, nowMs: 104_000 });
    expect(finalizedT1).toEqual(combinedT1);

    const finalizedT2 = finalizeContextInspectorView(staticSnap, {
      isRunning: true,
      telemetry,
      modelId: "claude-sonnet-4-5",
      nowMs: 106_000,
    });
    expect(finalizedT2.sessionTotalMs).toBeGreaterThan(finalizedT1.sessionTotalMs);
    expect(finalizedT2.usedTokens).toBe(finalizedT1.usedTokens);
  });
});
