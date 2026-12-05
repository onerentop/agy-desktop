import type { TranscriptBlock, Turn, WorkerMetricsSummary } from "@agy-desktop/shared";
import { computeContextUsageStaticSnapshot } from "./blockBreakdown.ts";
import { estimateApiCostUsd, formatCost } from "./modelLimits.ts";
import { computeActivePhaseTimings } from "./phaseTelemetry.ts";
import {
  calculateTokensPerSecond,
  computeGeneratedTokens,
  computeTurnTokensPerSecond,
  mergeTimeIntervalsMs,
} from "./tokenEstimation.ts";
import type {
  ComputedContextInspectorView,
  ContextUsageStaticSnapshot,
  SessionTelemetry,
} from "./types.ts";

/**
 * Lightweight time-dependent finalization driven by `nowMs` (250ms/1s ticks).
 */
export function finalizeContextInspectorView(
  staticSnap: ContextUsageStaticSnapshot,
  input: {
    isRunning: boolean;
    telemetry: SessionTelemetry | undefined;
    modelId: string | null | undefined;
    nowMs: number;
    workerMetrics?: WorkerMetricsSummary[];
    activeWorkerLiveMeta?: Array<{
      sessionId: string;
      startedAt: number | null;
      fallbackCreatedAt?: number | null;
      liveStepCount: number;
      running: boolean;
    }>;
  },
): ComputedContextInspectorView {
  const {
    isRunning,
    telemetry,
    modelId,
    nowMs,
    workerMetrics = [],
    activeWorkerLiveMeta = [],
  } = input;

  // Live & settled timing breakdown (mutually exclusive tool/approval, network/prefill, and decode)
  const activeStart = telemetry?.activeTurnStartedAt ?? null;
  const activeFirstTok = telemetry?.activeFirstTokenAt ?? null;
  const activeLastTok = telemetry?.activeLastTokenAt ?? null;
  const {
    activeTurnElapsed,
    activeToolMs,
    activePostToolNetworkMs,
    activeNetworkMs,
    activeModelMs,
  } = computeActivePhaseTimings(telemetry, isRunning, nowMs);

  const networkRequestMs = (telemetry?.totalNetworkRequestMs ?? 0) + activeNetworkMs;
  const modelResponseMs = (telemetry?.totalModelResponseMs ?? 0) + activeModelMs;
  const toolCallMs = (telemetry?.totalToolCallMs ?? 0) + activeToolMs;

  const trackedBreakdownMs = networkRequestMs + modelResponseMs + toolCallMs;

  // Roll up child subagent intervals (union-merged so parallel workers aren't double-counted),
  // step counts, token usage, and estimated cost into the parent session summary.
  const liveWorkerMap = new Map(activeWorkerLiveMeta.map((w) => [w.sessionId, w]));
  const parentIntervals: Array<[number, number]> =
    isRunning && activeStart && nowMs > activeStart
      ? [...staticSnap.parentIntervalsBase, [activeStart, nowMs]]
      : staticSnap.parentIntervalsBase;

  const childIntervals: Array<[number, number]> = [];
  let subagentTotalSteps = 0;
  let subagentTotalTokens = 0;
  let subagentCostUsd = 0;
  let subagentFallbackDurationMs = 0;
  const countedWorkerIds = new Set<string>();

  for (const wm of workerMetrics) {
    countedWorkerIds.add(wm.sessionId);
    const live = liveWorkerMap.get(wm.sessionId);
    subagentTotalSteps += Math.max(wm.stepCount, live?.liveStepCount ?? 0);
    subagentTotalTokens += wm.totalTokens;
    subagentCostUsd += estimateApiCostUsd(
      wm.modelId ?? modelId,
      wm.inputTokens,
      wm.outputTokens,
      wm.thinkingTokens,
      0,
    );

    let contributedHistory = false;
    if (wm.turnIntervals && wm.turnIntervals.length > 0) {
      for (const [s, e] of wm.turnIntervals) {
        if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
          childIntervals.push([s, e]);
          contributedHistory = true;
        }
      }
    } else if (wm.startedAt && wm.endedAt && wm.endedAt > wm.startedAt) {
      const spanMs = wm.endedAt - wm.startedAt;
      if (wm.durationMs > 0 && spanMs > wm.durationMs) {
        subagentFallbackDurationMs += wm.durationMs;
      } else {
        childIntervals.push([wm.startedAt, wm.endedAt]);
      }
      contributedHistory = true;
    } else if (wm.durationMs > 0) {
      subagentFallbackDurationMs += wm.durationMs;
      contributedHistory = true;
    }

    if (live?.running) {
      const activeTurnStart =
        live.startedAt ??
        wm.activeTurnStartedAt ??
        (!contributedHistory ? (wm.startedAt ?? live.fallbackCreatedAt ?? null) : null);
      if (activeTurnStart && nowMs > activeTurnStart) {
        childIntervals.push([activeTurnStart, nowMs]);
      }
    }
  }
  for (const live of activeWorkerLiveMeta) {
    if (countedWorkerIds.has(live.sessionId)) continue;
    countedWorkerIds.add(live.sessionId);
    subagentTotalSteps += live.liveStepCount;
    const liveStart = live.startedAt ?? live.fallbackCreatedAt ?? null;
    if (live.running && liveStart && nowMs > liveStart) {
      childIntervals.push([liveStart, nowMs]);
    }
  }

  const subagentCount = countedWorkerIds.size;
  const subagentDurationMs = mergeTimeIntervalsMs(childIntervals) + subagentFallbackDurationMs;
  const mergedWallClockMs =
    mergeTimeIntervalsMs([...parentIntervals, ...childIntervals]) + subagentFallbackDurationMs;
  const sessionTotalMs = Math.max(
    mergedWallClockMs,
    staticSnap.persistedDurationMs + activeTurnElapsed + subagentFallbackDurationMs,
    trackedBreakdownMs,
  );

  const pctOf = (part: number, denom = sessionTotalMs) =>
    denom > 0 && part > 0 ? Math.min(100, Math.round((part / denom) * 100)) : null;

  const phaseTimingScope: "session" | "since_restart" =
    trackedBreakdownMs > 0 && sessionTotalMs > 0 && trackedBreakdownMs < sessionTotalMs * 0.5
      ? "since_restart"
      : "session";
  const phaseDenomMs = phaseTimingScope === "since_restart" ? trackedBreakdownMs : sessionTotalMs;

  // Real-time token generation speed (tokens/s) across text, thinking, and tool-call generation
  let tokensPerSec: number | null = null;
  let tokensPerSecEstimated = true;
  if (isRunning) {
    const activeReportedGen = computeGeneratedTokens(
      telemetry?.activeTurnOutputTokens ?? 0,
      telemetry?.activeTurnThinkingTokens ?? 0,
      staticSnap.thinkingIncludedInOutput,
    );
    const legacyReportedGen =
      telemetry?.activeTurnOutputTokens === undefined && activeFirstTok !== null
        ? computeGeneratedTokens(
            telemetry?.lastTurnOutputTokens ?? 0,
            telemetry?.lastTurnThinkingTokens ?? 0,
            staticSnap.thinkingIncludedInOutput,
          )
        : 0;
    const liveReportedGen = activeReportedGen > 0 ? activeReportedGen : legacyReportedGen;
    const liveEstGen =
      staticSnap.liveStreamOutputTokens +
      staticSnap.liveStreamThinkingTokens +
      staticSnap.liveToolCallArgsTokens;
    const genTokens = liveReportedGen > 0 ? liveReportedGen : liveEstGen;
    tokensPerSecEstimated = liveReportedGen === 0;
    const streamingWindowMs =
      activeModelMs >= 200
        ? activeModelMs
        : activeFirstTok && activeLastTok && activeLastTok > activeFirstTok
          ? Math.max(0, activeLastTok - activeFirstTok - activeToolMs - activePostToolNetworkMs)
          : Math.max(0, activeTurnElapsed - activeToolMs - activeNetworkMs);
    tokensPerSec = calculateTokensPerSecond(genTokens, streamingWindowMs);
  } else if (
    staticSnap.referenceTurn?.activeDecodeMs &&
    staticSnap.referenceTurn.activeDecodeMs >= 150
  ) {
    const histThinkingIncluded =
      staticSnap.thinkingIncludedInOutput &&
      staticSnap.referenceTurn.thinkingTokens > 0 &&
      staticSnap.referenceTurn.outputTokens >= staticSnap.referenceTurn.thinkingTokens;
    const protocolTps = computeTurnTokensPerSecond(staticSnap.referenceTurn, {
      thinkingIncludedInOutput: histThinkingIncluded,
    });
    if (protocolTps !== null) {
      tokensPerSec = protocolTps;
      tokensPerSecEstimated = false;
    }
  } else if (telemetry && telemetry.lastTurnResponseMs > 0) {
    tokensPerSec = calculateTokensPerSecond(
      telemetry.lastTurnOutputTokensMeasured,
      telemetry.lastTurnResponseMs,
    );
    tokensPerSecEstimated = telemetry.lastTurnOutputEstimated;
  } else if (
    staticSnap.referenceTurn?.endedAt &&
    staticSnap.referenceTurn.endedAt > staticSnap.referenceTurn.startedAt
  ) {
    const histThinkingIncluded =
      staticSnap.thinkingIncludedInOutput &&
      staticSnap.referenceTurn.thinkingTokens > 0 &&
      staticSnap.referenceTurn.outputTokens >= staticSnap.referenceTurn.thinkingTokens;
    const turnGen = computeGeneratedTokens(
      staticSnap.referenceTurn.outputTokens,
      staticSnap.referenceTurn.thinkingTokens,
      histThinkingIncluded,
    );
    if (turnGen > 0) {
      tokensPerSec = calculateTokensPerSecond(
        turnGen,
        staticSnap.referenceTurn.endedAt - staticSnap.referenceTurn.startedAt,
      );
      tokensPerSecEstimated = true;
    }
  }

  const estSessionCostUsd =
    staticSnap.priorTurnsCostUsd + staticSnap.estTurnCostUsd + subagentCostUsd;
  const hasReportedTurnCost =
    telemetry?.lastTurnCostAmount !== undefined && telemetry.lastTurnCostAmount > 0;
  const hasReportedSessionCost =
    telemetry?.sessionCostAmount !== undefined && telemetry.sessionCostAmount > 0;

  return {
    contextWindow: staticSnap.contextWindow,
    contextWindowEstimated: staticSnap.contextWindowEstimated,
    usedTokens: staticSnap.usedTokens,
    remainingTokens: staticSnap.remainingTokens,
    usedRatio: staticSnap.usedRatio,
    usedPct: staticSnap.usedPct,
    remainPct: staticSnap.remainPct,
    turnTotalTokens: staticSnap.turnTotalTokens,
    tokensPerSec,
    tokensPerSecEstimated,
    turnCostLabel: hasReportedTurnCost
      ? formatCost(telemetry?.lastTurnCostAmount, telemetry?.costCurrency, false)
      : formatCost(staticSnap.estTurnCostUsd, "USD", true),
    sessionCostLabel: hasReportedSessionCost
      ? formatCost(telemetry?.sessionCostAmount, telemetry?.costCurrency, false)
      : formatCost(estSessionCostUsd, "USD", true),
    sessionTotalMs,
    networkRequestMs,
    networkRequestPct: pctOf(networkRequestMs, phaseDenomMs),
    modelResponseMs,
    modelResponsePct: pctOf(modelResponseMs, phaseDenomMs),
    toolCallMs,
    toolCallPct: pctOf(toolCallMs, phaseDenomMs),
    phaseTimingScope,
    inputTokens: staticSnap.inputTokens,
    outputTokens: staticSnap.outputTokens,
    cachedReadTokens: staticSnap.cachedReadTokens,
    cacheHitRate: staticSnap.cacheHitRate,
    cachedWriteTokens: staticSnap.cachedWriteTokens,
    thinkingTokens: staticSnap.thinkingTokens,
    toolKindCount: staticSnap.toolKindCount,
    toolCallCount: staticSnap.toolCallCount,
    toolContextTokens: staticSnap.toolContextTokens,
    autoCompactionCount: telemetry?.autoCompactionCount ?? 0,
    lastAutoCompactionBeforeTokens: telemetry?.lastAutoCompactionBeforeTokens ?? null,
    lastAutoCompactionAfterTokens: telemetry?.lastAutoCompactionAfterTokens ?? null,
    subagentCount,
    subagentTotalSteps,
    subagentDurationMs,
    subagentDurationPct: pctOf(subagentDurationMs, sessionTotalMs),
    subagentTotalTokens,
  };
}

export function computeContextInspectorView(input: {
  blocks: TranscriptBlock[];
  turns: Turn[];
  liveText: string;
  liveThinking: string;
  liveTools: Array<{
    toolCallId: string;
    kind: string;
    rawInput?: Record<string, unknown>;
    output?: string;
  }>;
  isRunning: boolean;
  telemetry: SessionTelemetry | undefined;
  modelId: string | null | undefined;
  orchestratorModels?: { plannerModelId?: string | null; executorModelId?: string | null };
  nowMs: number;
  workerMetrics?: WorkerMetricsSummary[];
  activeWorkerLiveMeta?: Array<{
    sessionId: string;
    startedAt: number | null;
    fallbackCreatedAt?: number | null;
    liveStepCount: number;
    running: boolean;
  }>;
}): ComputedContextInspectorView {
  const staticSnap = computeContextUsageStaticSnapshot(input);
  return finalizeContextInspectorView(staticSnap, input);
}
