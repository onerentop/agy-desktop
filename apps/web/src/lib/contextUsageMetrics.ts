import {
  isCustomOrchestratorModel,
  type TranscriptBlock,
  type Turn,
  type WorkerMetricsSummary,
} from "@agy-desktop/shared";
import type { LiveToolCall } from "../stores/appStore.ts";

export interface SessionTelemetry {
  contextWindow: number | null;
  contextUsed: number | null;
  lastTurnInputTokens: number;
  lastTurnOutputTokens: number;
  lastTurnThinkingTokens: number;
  lastTurnCachedReadTokens?: number;
  lastTurnCachedWriteTokens?: number;
  lastTurnTotalTokens?: number;
  lastTurnCostAmount?: number;
  sessionCostAmount?: number;
  costCurrency?: string;
  // Active & cumulative timing
  activeTurnStartedAt: number | null;
  activeFirstTokenAt: number | null;
  activeLastTokenAt: number | null;
  activeLiveOutputChars: number;
  activeLiveThinkingChars: number;
  activeToolStarts: Record<string, number>;
  activeToolWindowStartedAt?: number | null;
  activeToolElapsedMs: number;
  activeNetworkElapsedMs?: number;
  activePostToolWaitStartedAt?: number | null;
  activeTurnOutputTokens?: number;
  activeTurnThinkingTokens?: number;
  // Last settled turn metrics (for stable display after turn completes)
  lastTurnOutputTokensMeasured: number;
  lastTurnOutputEstimated: boolean;
  lastTurnResponseMs: number;
  // Session cumulative timing breakdown
  totalNetworkRequestMs: number;
  totalModelResponseMs: number;
  totalToolCallMs: number;
  // Runtime-detected backend auto-compaction (Antigravity CHECKPOINT) telemetry
  autoCompactionCount?: number;
  lastAutoCompactionAt?: number | null;
  lastAutoCompactionBeforeTokens?: number | null;
  lastAutoCompactionAfterTokens?: number | null;
  /** Timestamp (ms) when the most recent turn ended, used for Prompt Cache TTL countdown. */
  lastTurnEndedAt?: number | null;
}

export function createEmptySessionTelemetry(): SessionTelemetry {
  return {
    contextWindow: null,
    contextUsed: null,
    lastTurnInputTokens: 0,
    lastTurnOutputTokens: 0,
    lastTurnThinkingTokens: 0,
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
    lastTurnOutputTokensMeasured: 0,
    lastTurnOutputEstimated: true,
    lastTurnResponseMs: 0,
    totalNetworkRequestMs: 0,
    totalModelResponseMs: 0,
    totalToolCallMs: 0,
    autoCompactionCount: 0,
    lastAutoCompactionAt: null,
    lastAutoCompactionBeforeTokens: null,
    lastAutoCompactionAfterTokens: null,
    lastTurnEndedAt: null,
  };
}

/**
 * Estimates token count from mixed CJK + Latin text.
 * CJK characters average ~1.5 chars/token; ASCII/Latin averages ~3.8 chars/token.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    }
  }
  const nonCjk = text.length - cjk;
  return Math.max(1, Math.ceil(cjk / 1.5 + nonCjk / 3.8));
}

export function inferContextWindowForModel(
  modelId: string | null | undefined,
  orchestratorModels?: {
    plannerModelId?: string | null;
    executorModelId?: string | null;
  },
): {
  tokens: number;
  estimated: boolean;
} {
  if (isCustomOrchestratorModel(modelId)) {
    const candidates = [
      orchestratorModels?.plannerModelId,
      orchestratorModels?.executorModelId,
    ].filter((id): id is string => Boolean(id && id.trim()));
    if (candidates.length > 0) {
      const minTokens = Math.min(...candidates.map((id) => inferContextWindowForModel(id).tokens));
      return { tokens: minTokens, estimated: true };
    }
    return { tokens: 1_000_000, estimated: true };
  }
  const id = (modelId ?? "").toLowerCase();
  if (
    !id ||
    id.includes("gemini") ||
    id.includes("neon") ||
    id.includes("hydrogen") ||
    id.includes("carbon") ||
    id.includes("argon") ||
    id.includes("orchestrator") ||
    id.includes("antigravity")
  ) {
    return { tokens: 1_000_000, estimated: true };
  }
  if (id.includes("claude")) {
    return { tokens: 200_000, estimated: true };
  }
  if (id.includes("gpt-4.1") || id.includes("gpt-5")) {
    return { tokens: 1_000_000, estimated: true };
  }
  return { tokens: 200_000, estimated: true };
}

export function formatCompactTokens(value: number): string {
  const n = Math.max(0, Math.round(value));
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    if (m >= 10) return `${Math.round(m)}M`;
    // Keep up to 2 decimals for 1M..9.99M so 1,048,576 (1.05M) and 1,014,850 (1.01M) stay distinct
    // while exact 1,000,000 still formats cleanly as "1M".
    const str = m.toFixed(2).replace(/\.?0+$/, "");
    return `${str}M`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    const str = k.toFixed(1).replace(/\.0$/, "");
    return `${str}K`;
  }
  return n.toLocaleString();
}

export function formatDurationCompact(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  if (min < 60) {
    return remSec > 0 ? `${min}m ${remSec}s` : `${min}m`;
  }
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`;
}

export function calculateTokensPerSecond(outputTokens: number, durationMs: number): number | null {
  if (outputTokens <= 0 || durationMs < 200) return null;
  const rate = outputTokens / (durationMs / 1000);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(rate);
}

/**
 * Computes pure decode throughput (`tok/s`) from a settled Turn's `activeDecodeMs` with
 * anti-spike guards (`activeDecodeMs >= 150` ms and `generatedTokens >= 10`) so single-packet
 * bursts never render inflated rates.
 */
export function computeTurnTokensPerSecond(
  turn: {
    outputTokens: number;
    thinkingTokens: number;
    activeDecodeMs?: number | null;
  },
  options?: { thinkingIncludedInOutput?: boolean },
): number | null {
  const decodeMs = turn.activeDecodeMs;
  if (typeof decodeMs !== "number" || !Number.isFinite(decodeMs) || decodeMs < 150) {
    return null;
  }
  const genTokens = computeGeneratedTokens(
    turn.outputTokens,
    turn.thinkingTokens,
    Boolean(options?.thinkingIncludedInOutput),
  );
  if (genTokens < 10) {
    return null;
  }
  const rate = genTokens / (decodeMs / 1000);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(rate);
}

export function formatTtftCompact(ttftMs: number | null | undefined): string | null {
  if (typeof ttftMs !== "number" || !Number.isFinite(ttftMs) || ttftMs < 0) return null;
  if (ttftMs < 1000) return `${Math.round(ttftMs)}ms`;
  return `${(ttftMs / 1000).toFixed(1)}s`;
}

/**
 * Computes total generated output tokens (visible + reasoning) without double-counting
 * when the provider already folds `thinkingTokens` into `outputTokens`.
 */
export function computeGeneratedTokens(
  outputTokens: number,
  thinkingTokens: number,
  thinkingIncludedInOutput: boolean,
): number {
  const out = Math.max(0, outputTokens);
  const think = Math.max(0, thinkingTokens);
  return thinkingIncludedInOutput ? Math.max(out, think) : out + think;
}

/**
 * Estimates tokens generated by the model for tool-call invocations (tool title + arguments JSON).
 * Avoids the 1,200-char context-preview cap so large `write_file`/`edit_file` payloads are not
 * severely underestimated in generation speed.
 */
export function estimateToolCallArgsTokens(
  tools: ReadonlyArray<{ toolCallId?: string; title?: string; rawInput?: Record<string, unknown> }>,
): number {
  let total = 0;
  const seen = new Set<string>();
  for (const tool of tools) {
    if (tool.toolCallId) {
      if (seen.has(tool.toolCallId)) continue;
      seen.add(tool.toolCallId);
    }
    const inStr = tool.rawInput ? JSON.stringify(tool.rawInput) : "";
    const cappedInput = inStr.length > 120_000 ? inStr.slice(0, 120_000) : inStr;
    const text = (tool.title || "") + cappedInput;
    if (text) total += estimateTextTokens(text);
  }
  return total;
}

export interface ActivePhaseTimings {
  activeTurnElapsed: number;
  activeToolMs: number;
  activePostToolNetworkMs: number;
  activeNetworkMs: number;
  activeModelMs: number;
}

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
  const {
    prevTel,
    turnStart,
    nowMs,
    liveText,
    liveThinking,
    liveTools,
    protocolActiveDecodeMs,
  } = input;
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

export function calculateCacheHitRate(
  inputTokens: number,
  cachedReadTokens?: number,
): number | null {
  if (cachedReadTokens === undefined) return null;
  const denom = inputTokens + cachedReadTokens;
  if (denom <= 0) return null;
  return Math.round((cachedReadTokens / denom) * 100);
}

export function mergeTimeIntervalsMs(intervals: Array<[number, number]>): number {
  const valid = intervals
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end > start)
    .sort((a, b) => a[0] - b[0]);
  const first = valid[0];
  if (!first) return 0;
  let total = 0;
  let [curStart, curEnd] = first;
  for (let i = 1; i < valid.length; i += 1) {
    const next = valid[i];
    if (!next) continue;
    const [s, e] = next;
    if (s <= curEnd) {
      if (e > curEnd) curEnd = e;
    } else {
      total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  total += curEnd - curStart;
  return total;
}

export interface ComputedContextInspectorView {
  contextWindow: number;
  contextWindowEstimated: boolean;
  usedTokens: number;
  remainingTokens: number;
  usedRatio: number;
  usedPct: number;
  remainPct: number;
  turnTotalTokens: number;
  tokensPerSec: number | null;
  tokensPerSecEstimated: boolean;
  turnCostLabel: string;
  sessionCostLabel: string;
  sessionTotalMs: number;
  networkRequestMs: number;
  networkRequestPct: number | null;
  modelResponseMs: number;
  modelResponsePct: number | null;
  toolCallMs: number;
  toolCallPct: number | null;
  phaseTimingScope: "session" | "since_restart";
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens?: number;
  cacheHitRate: number | null;
  cachedWriteTokens?: number;
  thinkingTokens: number;
  toolKindCount: number;
  toolCallCount: number;
  toolContextTokens: number;
  autoCompactionCount: number;
  lastAutoCompactionBeforeTokens: number | null;
  lastAutoCompactionAfterTokens: number | null;
  subagentCount: number;
  subagentTotalSteps: number;
  subagentDurationMs: number;
  subagentDurationPct: number | null;
  subagentTotalTokens: number;
}

function formatCost(amount?: number, currency?: string, estimated = false): string {
  if (amount === undefined || !Number.isFinite(amount) || amount <= 0) return "—";
  const sym = !currency || currency.toUpperCase() === "USD" ? "$" : `${currency} `;
  const formatted = amount < 0.1 ? `${sym}${amount.toFixed(4)}` : `${sym}${amount.toFixed(2)}`;
  return estimated ? `≈ ${formatted}` : formatted;
}

/**
 * Detects whether a provider's reported `outputTokens` already includes `thinkingTokens`
 * by comparing `(input + output + cachedRead)` vs `(input + output + thinking + cachedRead)`
 * against the provider's authoritative `turnTotalTokens`.
 */
export function isThinkingIncludedInOutput(
  inputTokens: number,
  outputTokens: number,
  thinkingTokens: number,
  cachedReadTokens?: number,
  turnTotalTokens?: number,
): boolean {
  if (thinkingTokens <= 0 || outputTokens < thinkingTokens) return false;
  if (turnTotalTokens === undefined || turnTotalTokens <= 0) return false;
  const withoutThinking = inputTokens + outputTokens + (cachedReadTokens ?? 0);
  const withThinking = withoutThinking + thinkingTokens;
  const diffWithout = Math.abs(withoutThinking - turnTotalTokens);
  const diffWith = Math.abs(withThinking - turnTotalTokens);
  const tolerance = Math.max(16, Math.round(turnTotalTokens * 0.01));
  return diffWithout < diffWith && diffWithout <= tolerance;
}

/**
 * Estimates equivalent API cost in USD when ACP does not report explicit billing cost
 * (e.g., Google AI Ultra / Pro OAuth subscription accounts).
 */
export function estimateApiCostUsd(
  modelId: string | null | undefined,
  inputTokens: number,
  outputTokens: number,
  thinkingTokens: number,
  cachedReadTokens = 0,
  thinkingIncludedInOutput = false,
): number {
  const lower = (modelId ?? "").toLowerCase();
  let inPerM = 1.25;
  let cachePerM = 0.125;
  let outPerM = 10.0;

  if (lower.includes("opus")) {
    inPerM = 15.0;
    cachePerM = 1.5;
    outPerM = 75.0;
  } else if (lower.includes("haiku")) {
    inPerM = 0.8;
    cachePerM = 0.08;
    outPerM = 4.0;
  } else if (lower.includes("claude") || lower.includes("sonnet")) {
    inPerM = 3.0;
    cachePerM = 0.3;
    outPerM = 15.0;
  } else if (lower.includes("flash-lite") || lower.includes("lite") || lower.includes("hydrogen")) {
    inPerM = 0.1;
    cachePerM = 0.025;
    outPerM = 0.4;
  } else if (lower.includes("flash") || lower.includes("argon")) {
    inPerM = 0.3;
    cachePerM = 0.075;
    outPerM = 2.5;
  } else if (lower.includes("gpt") || lower.includes("openai")) {
    inPerM = 2.5;
    cachePerM = 0.25;
    outPerM = 10.0;
  }

  const inCost = (Math.max(0, inputTokens) / 1_000_000) * inPerM;
  const cacheCost = (Math.max(0, cachedReadTokens) / 1_000_000) * cachePerM;
  const billableThinking = thinkingIncludedInOutput ? 0 : Math.max(0, thinkingTokens);
  const outCost = ((Math.max(0, outputTokens) + billableThinking) / 1_000_000) * outPerM;
  return inCost + cacheCost + outCost;
}

export interface ContextUsageStaticSnapshot {
  contextWindow: number;
  contextWindowEstimated: boolean;
  usedTokens: number;
  remainingTokens: number;
  usedRatio: number;
  usedPct: number;
  remainPct: number;
  turnTotalTokens: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens: number | undefined;
  cacheHitRate: number | null;
  cachedWriteTokens: number | undefined;
  thinkingIncludedInOutput: boolean;
  toolKindCount: number;
  toolCallCount: number;
  toolContextTokens: number;
  liveStreamOutputTokens: number;
  liveStreamThinkingTokens: number;
  liveToolCallArgsTokens: number;
  persistedDurationMs: number;
  parentIntervalsBase: Array<[number, number]>;
  referenceTurn: Turn | undefined;
  estTurnCostUsd: number;
  priorTurnsCostUsd: number;
}

/**
 * Computes static + stream token/cost snapshot that does NOT depend on `nowMs`.
 * Separating this from high-frequency timer ticks avoids re-running full block
 * `JSON.stringify` and CJK character scans every 250ms while streaming.
 */
export function computeContextUsageStaticSnapshot(input: {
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
}): ContextUsageStaticSnapshot {
  const {
    blocks,
    turns,
    liveText,
    liveThinking,
    liveTools,
    isRunning,
    telemetry,
    modelId,
    orchestratorModels,
  } = input;

  const inferredWin = inferContextWindowForModel(modelId, orchestratorModels);
  const contextWindow =
    telemetry?.contextWindow && telemetry.contextWindow > 0
      ? telemetry.contextWindow
      : inferredWin.tokens;
  const contextWindowEstimated = !(telemetry?.contextWindow && telemetry.contextWindow > 0);

  // Estimate tokens from transcript blocks since last manual or runtime-detected auto compaction + live streams
  let startIdx = 0;
  let lastCompactionAt: number | null = null;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i]?.kind === "compaction") {
      startIdx = i;
      lastCompactionAt = blocks[i]?.createdAt ?? null;
      break;
    }
  }
  const runtimeAutoCompactAt = telemetry?.lastAutoCompactionAt ?? null;
  const effectiveCompactionAt =
    lastCompactionAt !== null && runtimeAutoCompactAt !== null
      ? Math.max(lastCompactionAt, runtimeAutoCompactAt)
      : (lastCompactionAt ?? runtimeAutoCompactAt);
  if (effectiveCompactionAt !== null && effectiveCompactionAt !== lastCompactionAt) {
    let firstAfterAuto = blocks.length;
    for (let i = startIdx; i < blocks.length; i++) {
      const b = blocks[i];
      if (b && b.createdAt >= effectiveCompactionAt) {
        firstAfterAuto = i;
        break;
      }
    }
    startIdx = firstAfterAuto;
  }

  let estBlocksTokens = 0;
  let estToolContextTokens = 0;
  const toolKinds = new Set<string>();
  let toolCallCount = 0;
  const seenToolCallIds = new Set<string>();

  const measureBlockTokens = (b: TranscriptBlock) => {
    const p = b.payload as Record<string, unknown>;
    let textTok = 0;
    if (typeof p.text === "string") textTok += estimateTextTokens(p.text);
    if (typeof p.summary === "string") textTok += estimateTextTokens(p.summary);
    let toolTok = 0;
    let toolCallId: string | null = null;
    let toolKind = "other";
    if (b.kind === "tool_call") {
      toolCallId = String(p.toolCallId ?? b.id);
      toolKind = String(p.kind ?? "other");
      const inStr = p.rawInput ? JSON.stringify(p.rawInput) : "";
      const outStr = typeof p.output === "string" ? p.output : "";
      toolTok = estimateTextTokens(inStr.slice(0, 1200) + outStr.slice(0, 4000));
    }
    return { totalTok: textTok + toolTok, toolTok, toolCallId, toolKind };
  };

  for (let i = startIdx; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b) continue;
    const m = measureBlockTokens(b);
    if (m.toolCallId !== null) {
      if (!seenToolCallIds.has(m.toolCallId)) {
        seenToolCallIds.add(m.toolCallId);
        toolCallCount += 1;
        toolKinds.add(m.toolKind);
        estToolContextTokens += m.toolTok;
        estBlocksTokens += m.totalTok;
      } else {
        estBlocksTokens += Math.max(0, m.totalTok - m.toolTok);
      }
    } else {
      estBlocksTokens += m.totalTok;
    }
  }

  let liveToolContextTokens = 0;
  for (const lt of liveTools) {
    if (!seenToolCallIds.has(lt.toolCallId)) {
      seenToolCallIds.add(lt.toolCallId);
      toolCallCount += 1;
      toolKinds.add(lt.kind || "other");
      const inStr = lt.rawInput ? JSON.stringify(lt.rawInput) : "";
      const outStr = lt.output ?? "";
      const ltTok = estimateTextTokens(inStr.slice(0, 1200) + outStr.slice(0, 4000));
      liveToolContextTokens += ltTok;
      estToolContextTokens += ltTok;
    }
  }
  const liveToolCallArgsTokens = estimateToolCallArgsTokens(liveTools);

  const liveStreamOutputTokens = estimateTextTokens(liveText);
  const liveStreamThinkingTokens = estimateTextTokens(liveThinking);
  const estTotalOccupancy =
    estBlocksTokens + liveStreamOutputTokens + liveStreamThinkingTokens + liveToolContextTokens;

  // Prefer ACP-reported usage; fall back to the most recent post-compaction turn with usage
  // (NEVER sum all historical turns' inputTokens into single-turn/context occupancy) and finally
  // to accurate CJK/ASCII block estimation.
  let persistedDurationMs = 0;
  const parentIntervalsBase: Array<[number, number]> = [];
  for (const tr of turns) {
    if (tr.endedAt && tr.endedAt > tr.startedAt) {
      persistedDurationMs += tr.endedAt - tr.startedAt;
      parentIntervalsBase.push([tr.startedAt, tr.endedAt]);
    }
  }
  const latestTurn = turns[turns.length - 1];
  let latestTurnWithUsage: Turn | undefined;
  for (let i = turns.length - 1; i >= 0; i--) {
    const tr = turns[i];
    if (!tr) continue;
    if (effectiveCompactionAt !== null && tr.startedAt < effectiveCompactionAt) break;
    if (tr.inputTokens > 0 || tr.outputTokens > 0 || tr.thinkingTokens > 0) {
      latestTurnWithUsage = tr;
      break;
    }
  }

  const reportedIn =
    telemetry && telemetry.lastTurnInputTokens > 0
      ? telemetry.lastTurnInputTokens
      : (latestTurnWithUsage?.inputTokens ?? 0);
  const reportedOut =
    telemetry && telemetry.lastTurnOutputTokens > 0
      ? telemetry.lastTurnOutputTokens
      : isRunning
        ? 0
        : (latestTurnWithUsage?.outputTokens ?? 0);
  const reportedThink =
    telemetry && telemetry.lastTurnThinkingTokens > 0
      ? telemetry.lastTurnThinkingTokens
      : isRunning
        ? 0
        : (latestTurnWithUsage?.thinkingTokens ?? 0);

  const inputTokens = reportedIn > 0 ? reportedIn : Math.max(0, estBlocksTokens);
  const outputTokens = reportedOut > 0 ? reportedOut : liveStreamOutputTokens;
  const thinkingTokens = reportedThink > 0 ? reportedThink : liveStreamThinkingTokens;

  const cachedReadTokens = telemetry?.lastTurnCachedReadTokens;
  const cachedWriteTokens = telemetry?.lastTurnCachedWriteTokens;
  const cacheHitRate = calculateCacheHitRate(inputTokens, cachedReadTokens);
  const thinkingIncludedInOutput = isThinkingIncludedInOutput(
    inputTokens,
    outputTokens,
    thinkingTokens,
    cachedReadTokens,
    telemetry?.lastTurnTotalTokens,
  );

  // Count tool calls in the active/latest turn so we know whether PromptResponse.usage
  // represents a single LLM call or a cumulative sum across multiple tool round-trips.
  const referenceTurn = latestTurnWithUsage ?? latestTurn;
  let latestTurnToolCallCount = isRunning ? liveTools.length : 0;
  if (!isRunning && referenceTurn) {
    for (let i = startIdx; i < blocks.length; i++) {
      const b = blocks[i];
      if (b?.kind === "tool_call" && b.turnId === referenceTurn.id) {
        latestTurnToolCallCount += 1;
      }
    }
  }

  const extraThinkingForTotal = thinkingIncludedInOutput ? 0 : thinkingTokens;
  const cumulativeTurnUsage =
    inputTokens + outputTokens + extraThinkingForTotal + (cachedReadTokens ?? 0);
  const turnTotalTokens =
    telemetry?.lastTurnTotalTokens && telemetry.lastTurnTotalTokens > 0
      ? telemetry.lastTurnTotalTokens
      : Math.max(estTotalOccupancy, cumulativeTurnUsage);

  // Context window occupancy MUST NOT treat multi-step cumulative cachedReadTokens/totalTokens
  // as single-request window usage. Prefer ACP `usage_update.used` (`telemetry.contextUsed`);
  // when unavailable, only include cachedReadTokens on single-call turns (0 tool calls).
  const fallbackOccupancy =
    latestTurnToolCallCount === 0 && cumulativeTurnUsage <= contextWindow
      ? Math.max(estTotalOccupancy, cumulativeTurnUsage)
      : Math.max(estTotalOccupancy, inputTokens + outputTokens + extraThinkingForTotal);

  const usedTokens =
    telemetry?.contextUsed && telemetry.contextUsed > 0 ? telemetry.contextUsed : fallbackOccupancy;

  // If the backend silently auto-compacted (e.g. Antigravity CHECKPOINT before app restart),
  // loaded historical blocks can far exceed the authoritative `telemetry.contextUsed`.
  // Re-scope active tool context by scanning newest blocks backwards within the active budget
  // so tool context never absurdly exceeds the entire context window.
  if (
    telemetry?.contextUsed &&
    telemetry.contextUsed > 0 &&
    (estToolContextTokens > telemetry.contextUsed || estBlocksTokens > telemetry.contextUsed * 1.2)
  ) {
    const activeBudget = telemetry.contextUsed;
    let runningTok = liveStreamOutputTokens + liveStreamThinkingTokens;
    const clippedKinds = new Set<string>();
    const clippedIds = new Set<string>();
    let clippedCalls = 0;
    let clippedToolTok = 0;

    for (const lt of liveTools) {
      if (!clippedIds.has(lt.toolCallId)) {
        clippedIds.add(lt.toolCallId);
        clippedCalls += 1;
        clippedKinds.add(lt.kind || "other");
        const inStr = lt.rawInput ? JSON.stringify(lt.rawInput) : "";
        const outStr = lt.output ?? "";
        const ltTok = estimateTextTokens(inStr.slice(0, 1200) + outStr.slice(0, 4000));
        clippedToolTok += ltTok;
        runningTok += ltTok;
      }
    }

    for (let i = blocks.length - 1; i >= startIdx; i--) {
      const b = blocks[i];
      if (!b) continue;
      const m = measureBlockTokens(b);
      const isDuplicateTool = m.toolCallId !== null && clippedIds.has(m.toolCallId);
      const addedTok = isDuplicateTool ? Math.max(0, m.totalTok - m.toolTok) : m.totalTok;
      if (runningTok + addedTok > activeBudget) {
        break;
      }
      runningTok += addedTok;
      if (m.toolCallId !== null && !clippedIds.has(m.toolCallId)) {
        clippedIds.add(m.toolCallId);
        clippedCalls += 1;
        clippedKinds.add(m.toolKind);
        clippedToolTok += m.toolTok;
      }
    }

    toolKinds.clear();
    for (const k of clippedKinds) toolKinds.add(k);
    toolCallCount = clippedCalls;
    estToolContextTokens = Math.min(clippedToolTok, activeBudget);
  }

  const remainingTokens = Math.max(0, contextWindow - usedTokens);
  const usedRatio = Math.min(1, usedTokens / Math.max(1, contextWindow));
  const usedPct = Math.round(usedRatio * 100);
  const remainPct = Math.max(0, 100 - usedPct);

  const estTurnCostUsd = estimateApiCostUsd(
    modelId,
    inputTokens,
    outputTokens,
    thinkingTokens,
    cachedReadTokens ?? 0,
    thinkingIncludedInOutput,
  );
  let priorTurnsCostUsd = 0;
  const completedTurns = turns.filter((tr) => tr.status !== "running");
  const excludedCostTurnId = isRunning ? null : (referenceTurn?.id ?? null);
  const assumedLegacyCacheRatio =
    cacheHitRate !== null ? Math.min(0.95, Math.max(0.5, cacheHitRate / 100)) : 0.85;
  for (let i = 0; i < completedTurns.length; i++) {
    const tr = completedTurns[i];
    if (!tr) continue;
    if (excludedCostTurnId && tr.id === excludedCostTurnId) continue;
    const prevTr = i > 0 ? completedTurns[i - 1] : undefined;
    const nextTr = i + 1 < completedTurns.length ? completedTurns[i + 1] : undefined;
    const looksLikeLegacyContextOccupancy =
      tr.inputTokens >= 200_000 ||
      (tr.inputTokens >= 80_000 &&
        ((prevTr !== undefined && prevTr.inputTokens >= 80_000) ||
          (nextTr !== undefined && nextTr.inputTokens >= 80_000)));
    const histInput = looksLikeLegacyContextOccupancy
      ? tr.inputTokens * (1 - assumedLegacyCacheRatio)
      : tr.inputTokens;
    const histCachedRead = looksLikeLegacyContextOccupancy
      ? tr.inputTokens * assumedLegacyCacheRatio
      : 0;
    const histThinkingIncluded =
      thinkingIncludedInOutput && tr.thinkingTokens > 0 && tr.outputTokens >= tr.thinkingTokens;
    priorTurnsCostUsd += estimateApiCostUsd(
      modelId,
      histInput,
      tr.outputTokens,
      tr.thinkingTokens,
      histCachedRead,
      histThinkingIncluded,
    );
  }

  return {
    contextWindow,
    contextWindowEstimated,
    usedTokens,
    remainingTokens,
    usedRatio,
    usedPct,
    remainPct,
    turnTotalTokens,
    inputTokens,
    outputTokens,
    thinkingTokens,
    cachedReadTokens,
    cacheHitRate,
    cachedWriteTokens,
    thinkingIncludedInOutput,
    toolKindCount: toolKinds.size,
    toolCallCount,
    toolContextTokens: estToolContextTokens,
    liveStreamOutputTokens,
    liveStreamThinkingTokens,
    liveToolCallArgsTokens,
    persistedDurationMs,
    parentIntervalsBase,
    referenceTurn,
    estTurnCostUsd,
    priorTurnsCostUsd,
  };
}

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
