import { isThinkingIncludedInOutput } from "./modelLimits.ts";
import {
  computeGeneratedTokens,
  estimateTextTokens,
  estimateToolCallArgsTokens,
} from "./tokenEstimation.ts";
import type { ActivePhaseTimings, SessionTelemetry } from "./types.ts";

/**
 * Splits an in-flight turn's elapsed time into mutually exclusive, non-overlapping phases:
 *   1. `activeToolMs`: tool execution + human approval / ask_question wait windows
 *   2. `activeNetworkMs`: initial TTFT + post-tool subsequent-step prefill/TTFT waits
 *   3. `activeModelMs`: pure model decode time (frozen while waiting on tools/approvals/prefill)
 */
export function computeActivePhaseTimings(
  telemetry: SessionTelemetry | undefined,
  isRunning: boolean,
  nowMs: number,
): ActivePhaseTimings {
  const activeStart = telemetry?.activeTurnStartedAt ?? null;
  const activeFirstTok = telemetry?.activeFirstTokenAt ?? null;
  if (!isRunning || !activeStart || !telemetry) {
    return {
      activeTurnElapsed: 0,
      activeToolMs: 0,
      activePostToolNetworkMs: 0,
      activeNetworkMs: 0,
      activeModelMs: 0,
    };
  }

  const activeTurnElapsed = Math.max(0, nowMs - activeStart);
  let activeToolMs = telemetry.activeToolElapsedMs ?? 0;
  let hasOpenToolWindow = false;
  if (telemetry.activeToolWindowStartedAt) {
    activeToolMs += Math.max(0, nowMs - telemetry.activeToolWindowStartedAt);
    hasOpenToolWindow = true;
  } else {
    const activeStarts = Object.values(telemetry.activeToolStarts);
    if (activeStarts.length > 0) {
      const earliest = Math.min(...activeStarts);
      activeToolMs += Math.max(0, nowMs - earliest);
      hasOpenToolWindow = true;
    }
  }
  if (activeTurnElapsed > 0) {
    activeToolMs = Math.min(activeToolMs, activeTurnElapsed);
  }

  let activePostToolNetworkMs = telemetry.activeNetworkElapsedMs ?? 0;
  if (!hasOpenToolWindow && telemetry.activePostToolWaitStartedAt) {
    activePostToolNetworkMs += Math.max(0, nowMs - telemetry.activePostToolWaitStartedAt);
  }

  const firstTurnNetworkMs = activeFirstTok
    ? Math.max(0, activeFirstTok - activeStart)
    : Math.max(0, activeTurnElapsed - activeToolMs);

  const nonToolBudget = Math.max(0, activeTurnElapsed - activeToolMs);
  const activeNetworkMs = activeFirstTok
    ? Math.min(nonToolBudget, firstTurnNetworkMs + activePostToolNetworkMs)
    : nonToolBudget;
  const activeModelMs = activeFirstTok ? Math.max(0, nonToolBudget - activeNetworkMs) : 0;

  return {
    activeTurnElapsed,
    activeToolMs,
    activePostToolNetworkMs: Math.min(activePostToolNetworkMs, activeNetworkMs),
    activeNetworkMs,
    activeModelMs,
  };
}

/**
 * Settles any open post-tool prefill/TTFT wait window into `activeNetworkElapsedMs`
 * when the next model step emits its first token or invokes a new tool.
 */
export function settlePostToolNetworkWait(tel: SessionTelemetry, atMs: number): SessionTelemetry {
  if (!tel.activePostToolWaitStartedAt) return tel;
  return {
    ...tel,
    activeNetworkElapsedMs:
      (tel.activeNetworkElapsedMs ?? 0) + Math.max(0, atMs - tel.activePostToolWaitStartedAt),
    activePostToolWaitStartedAt: null,
  };
}

/**
 * Ensures the non-model wait window (tool execution or human approval/question prompt) is open,
 * settling any prior post-tool network wait first so intervals never overlap.
 */
export function openTelemetryWaitWindow(tel: SessionTelemetry, atMs: number): SessionTelemetry {
  const settled = settlePostToolNetworkWait(tel, atMs);
  if (settled.activeToolWindowStartedAt != null) return settled;
  return {
    ...settled,
    activeToolWindowStartedAt: atMs,
  };
}

/**
 * Closes the active tool/approval wait window once no tools, permission prompts, or ask prompts
 * remain pending, and starts measuring subsequent-step prefill/TTFT until the model speaks again.
 */
export function closeTelemetryWaitWindowIfIdle(
  tel: SessionTelemetry,
  atMs: number,
  hasRemainingWaits: boolean,
): SessionTelemetry {
  if (hasRemainingWaits || tel.activeToolWindowStartedAt == null) return tel;
  return {
    ...tel,
    activeToolElapsedMs:
      tel.activeToolElapsedMs + Math.max(0, atMs - tel.activeToolWindowStartedAt),
    activeToolWindowStartedAt: null,
    activePostToolWaitStartedAt: tel.activeFirstTokenAt != null ? atMs : null,
  };
}

/**
 * Settles an active turn's telemetry on `turn_completed`:
 * - Uses per-turn `activeTurnOutputTokens`/`activeTurnThinkingTokens` (never previous turn's values)
 * - Avoids double-counting `thinkingTokens` when already folded into `outputTokens`
 * - Includes full tool-call argument tokens in character fallback estimation
 * - Excludes post-tool prefill waits, tool/approval windows, and post-stream persistence latency
 */
export function settleCompletedTurnTelemetry(input: {
  prevTel: SessionTelemetry;
  turnStart?: number;
  nowMs: number;
  liveText: string;
  liveThinking: string;
  liveTools: ReadonlyArray<{
    toolCallId?: string;
    title?: string;
    rawInput?: Record<string, unknown>;
  }>;
  protocolActiveDecodeMs?: number;
}): SessionTelemetry {
  const { prevTel, turnStart, nowMs, liveText, liveThinking, liveTools, protocolActiveDecodeMs } =
    input;
  const effectiveStart = prevTel.activeTurnStartedAt ?? turnStart;
  const turnElapsed = effectiveStart ? Math.max(0, nowMs - effectiveStart) : 0;

  let turnToolMs = prevTel.activeToolElapsedMs;
  let hasOpenToolWindow = false;
  if (prevTel.activeToolWindowStartedAt != null) {
    turnToolMs += Math.max(0, nowMs - prevTel.activeToolWindowStartedAt);
    hasOpenToolWindow = true;
  } else {
    const activeStarts = Object.values(prevTel.activeToolStarts);
    if (activeStarts.length > 0) {
      turnToolMs += Math.max(0, nowMs - Math.min(...activeStarts));
      hasOpenToolWindow = true;
    }
  }
  if (effectiveStart) {
    turnToolMs = Math.min(turnToolMs, turnElapsed);
  }

  const settledPostToolNetworkMs = prevTel.activeNetworkElapsedMs ?? 0;
  const openPostToolWaitMs =
    !hasOpenToolWindow && prevTel.activePostToolWaitStartedAt != null
      ? Math.max(0, nowMs - prevTel.activePostToolWaitStartedAt)
      : 0;
  const postToolNetworkMs = settledPostToolNetworkMs + openPostToolWaitMs;

  const firstNetworkMs =
    effectiveStart && prevTel.activeFirstTokenAt != null
      ? Math.max(0, prevTel.activeFirstTokenAt - effectiveStart)
      : effectiveStart
        ? Math.max(0, turnElapsed - turnToolMs)
        : 0;
  const nonToolBudget = effectiveStart
    ? Math.max(0, turnElapsed - turnToolMs)
    : Number.POSITIVE_INFINITY;
  const turnNetworkMs =
    prevTel.activeFirstTokenAt != null
      ? Math.min(nonToolBudget, firstNetworkMs + postToolNetworkMs)
      : firstNetworkMs;

  let turnModelMs = 0;
  if (prevTel.activeFirstTokenAt != null) {
    if (hasOpenToolWindow || prevTel.activePostToolWaitStartedAt != null) {
      turnModelMs = Math.max(
        0,
        nowMs - prevTel.activeFirstTokenAt - turnToolMs - postToolNetworkMs,
      );
    } else {
      const endRef = Math.max(prevTel.activeFirstTokenAt, prevTel.activeLastTokenAt ?? nowMs);
      turnModelMs = Math.max(
        0,
        endRef - prevTel.activeFirstTokenAt - turnToolMs - settledPostToolNetworkMs,
      );
    }
  }

  const activeOut = prevTel.activeTurnOutputTokens ?? 0;
  const activeThink = prevTel.activeTurnThinkingTokens ?? 0;
  const thinkingIncluded = isThinkingIncludedInOutput(
    prevTel.lastTurnInputTokens,
    activeOut,
    activeThink,
    prevTel.lastTurnCachedReadTokens,
    prevTel.lastTurnTotalTokens,
  );
  const reportedGen = computeGeneratedTokens(activeOut, activeThink, thinkingIncluded);
  const estGen =
    estimateTextTokens(liveText) +
    estimateTextTokens(liveThinking) +
    estimateToolCallArgsTokens(liveTools);
  const measuredGen = reportedGen > 0 ? reportedGen : estGen;
  const protocolDecodeMs =
    typeof protocolActiveDecodeMs === "number" &&
    Number.isFinite(protocolActiveDecodeMs) &&
    protocolActiveDecodeMs >= 150
      ? Math.round(protocolActiveDecodeMs)
      : 0;
  const measuredWindowMs =
    protocolDecodeMs > 0
      ? protocolDecodeMs
      : turnModelMs >= 200
        ? turnModelMs
        : effectiveStart
          ? Math.max(0, turnElapsed - turnToolMs - turnNetworkMs)
          : 0;
  const hasValidMeasurement =
    measuredGen > 0 && (protocolDecodeMs >= 150 ? measuredGen >= 10 : measuredWindowMs >= 200);

  return {
    ...prevTel,
    activeTurnStartedAt: null,
    activeFirstTokenAt: null,
    activeLastTokenAt: null,
    activeLiveOutputChars: 0,
    activeLiveThinkingChars: 0,
    activeToolStarts: {},
    activeToolWindowStartedAt: null,
    activeToolElapsedMs: 0,
    activeNetworkElapsedMs: 0,
    activePostToolWaitStartedAt: null,
    activeTurnOutputTokens: 0,
    activeTurnThinkingTokens: 0,
    lastTurnOutputTokensMeasured: hasValidMeasurement
      ? measuredGen
      : prevTel.lastTurnOutputTokensMeasured,
    lastTurnOutputEstimated: hasValidMeasurement
      ? reportedGen === 0
      : prevTel.lastTurnOutputEstimated,
    lastTurnResponseMs: hasValidMeasurement ? measuredWindowMs : prevTel.lastTurnResponseMs,
    totalNetworkRequestMs: prevTel.totalNetworkRequestMs + turnNetworkMs,
    totalModelResponseMs: prevTel.totalModelResponseMs + turnModelMs,
    totalToolCallMs: prevTel.totalToolCallMs + turnToolMs,
  };
}
