import type { TranscriptBlock, Turn, WorkerMetricsSummary } from "@agy-desktop/shared";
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

export function inferContextWindowForModel(modelId: string | null | undefined): {
  tokens: number;
  estimated: boolean;
} {
  const id = (modelId ?? "").toLowerCase();
  if (!id || id.includes("gemini") || id.includes("neon") || id.includes("antigravity")) {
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

export function computeContextInspectorView(input: {
  blocks: TranscriptBlock[];
  turns: Turn[];
  liveText: string;
  liveThinking: string;
  liveTools: LiveToolCall[];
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
}): ComputedContextInspectorView {
  const {
    blocks,
    turns,
    liveText,
    liveThinking,
    liveTools,
    isRunning,
    telemetry,
    modelId,
    nowMs,
    workerMetrics = [],
    activeWorkerLiveMeta = [],
  } = input;

  const inferredWin = inferContextWindowForModel(modelId);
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

  let liveToolCallArgsTokens = 0;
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
      liveToolCallArgsTokens += estimateTextTokens((lt.title || "") + inStr.slice(0, 1200));
    }
  }

  const liveStreamOutputTokens = estimateTextTokens(liveText);
  const liveStreamThinkingTokens = estimateTextTokens(liveThinking);
  const estTotalOccupancy =
    estBlocksTokens + liveStreamOutputTokens + liveStreamThinkingTokens + liveToolContextTokens;

  // Prefer ACP-reported usage; fall back to the most recent post-compaction turn with usage
  // (NEVER sum all historical turns' inputTokens into single-turn/context occupancy) and finally
  // to accurate CJK/ASCII block estimation.
  let persistedDurationMs = 0;
  for (const tr of turns) {
    if (tr.endedAt && tr.endedAt > tr.startedAt) {
      persistedDurationMs += tr.endedAt - tr.startedAt;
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

  // Live & settled timing breakdown (wall-clock non-overlapping tool duration)
  const activeStart = telemetry?.activeTurnStartedAt ?? null;
  const activeFirstTok = telemetry?.activeFirstTokenAt ?? null;
  const activeLastTok = telemetry?.activeLastTokenAt ?? null;
  const activeTurnElapsed = isRunning && activeStart ? Math.max(0, nowMs - activeStart) : 0;

  let activeToolMs = telemetry?.activeToolElapsedMs ?? 0;
  if (isRunning && telemetry) {
    if (telemetry.activeToolWindowStartedAt) {
      activeToolMs += Math.max(0, nowMs - telemetry.activeToolWindowStartedAt);
    } else {
      const activeStarts = Object.values(telemetry.activeToolStarts);
      if (activeStarts.length > 0) {
        const earliest = Math.min(...activeStarts);
        activeToolMs += Math.max(0, nowMs - earliest);
      }
    }
    if (activeTurnElapsed > 0) {
      activeToolMs = Math.min(activeToolMs, activeTurnElapsed);
    }
  }

  const activeNetworkMs =
    isRunning && activeStart
      ? activeFirstTok
        ? Math.max(0, activeFirstTok - activeStart)
        : Math.max(0, activeTurnElapsed - activeToolMs)
      : 0;

  const activeModelMs =
    isRunning && activeFirstTok ? Math.max(0, nowMs - activeFirstTok - activeToolMs) : 0;

  const networkRequestMs = (telemetry?.totalNetworkRequestMs ?? 0) + activeNetworkMs;
  const modelResponseMs = (telemetry?.totalModelResponseMs ?? 0) + activeModelMs;
  const toolCallMs = (telemetry?.totalToolCallMs ?? 0) + activeToolMs;

  const trackedBreakdownMs = networkRequestMs + modelResponseMs + toolCallMs;

  // Roll up child subagent intervals (union-merged so parallel workers aren't double-counted),
  // step counts, token usage, and estimated cost into the parent session summary.
  const liveWorkerMap = new Map(activeWorkerLiveMeta.map((w) => [w.sessionId, w]));
  const parentIntervals: Array<[number, number]> = [];
  for (const tr of turns) {
    if (tr.endedAt && tr.endedAt > tr.startedAt) {
      parentIntervals.push([tr.startedAt, tr.endedAt]);
    }
  }
  if (isRunning && activeStart && nowMs > activeStart) {
    parentIntervals.push([activeStart, nowMs]);
  }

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
      // Legacy summary without per-turn intervals: if span exceeds recorded durationMs,
      // avoid counting inter-turn idle gaps by falling back to recorded active durationMs.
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
      // Never stretch an active re-run turn back to Turn 1's `wm.startedAt` across idle gaps.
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
    persistedDurationMs + activeTurnElapsed + subagentFallbackDurationMs,
    trackedBreakdownMs,
  );

  const pctOf = (part: number, denom = sessionTotalMs) =>
    denom > 0 && part > 0 ? Math.min(100, Math.round((part / denom) * 100)) : null;

  // Phase timings (`networkRequestMs`, `modelResponseMs`, `toolCallMs`) live in renderer memory
  // and reset across app restarts, whereas `sessionTotalMs` accumulates all persisted SQLite turns.
  // When tracked phase timings cover less than half of persisted session duration, compute their
  // percentages against `trackedBreakdownMs` instead of displaying misleading `0%` across all phases.
  const phaseTimingScope: "session" | "since_restart" =
    trackedBreakdownMs > 0 && sessionTotalMs > 0 && trackedBreakdownMs < sessionTotalMs * 0.5
      ? "since_restart"
      : "session";
  const phaseDenomMs = phaseTimingScope === "since_restart" ? trackedBreakdownMs : sessionTotalMs;

  // Real-time token generation speed (tokens/s) across text, thinking, and tool-call generation
  let tokensPerSec: number | null = null;
  let tokensPerSecEstimated = true;
  if (isRunning) {
    const activeReportedGen =
      (telemetry?.activeTurnOutputTokens ?? 0) + (telemetry?.activeTurnThinkingTokens ?? 0);
    const legacyReportedGen =
      telemetry?.activeTurnOutputTokens === undefined
        ? (telemetry?.lastTurnOutputTokens ?? 0) + (telemetry?.lastTurnThinkingTokens ?? 0)
        : 0;
    const liveReportedGen = activeReportedGen > 0 ? activeReportedGen : legacyReportedGen;
    const liveEstGen = liveStreamOutputTokens + liveStreamThinkingTokens + liveToolCallArgsTokens;
    const genTokens = liveReportedGen > 0 ? liveReportedGen : liveEstGen;
    tokensPerSecEstimated = liveReportedGen === 0;
    const streamingWindowMs =
      activeModelMs >= 200
        ? activeModelMs
        : activeFirstTok && activeLastTok && activeLastTok > activeFirstTok
          ? Math.max(200, activeLastTok - activeFirstTok - activeToolMs)
          : Math.max(200, activeTurnElapsed - activeToolMs);
    tokensPerSec = calculateTokensPerSecond(genTokens, streamingWindowMs);
  } else if (telemetry && telemetry.lastTurnResponseMs > 0) {
    tokensPerSec = calculateTokensPerSecond(
      telemetry.lastTurnOutputTokensMeasured,
      telemetry.lastTurnResponseMs,
    );
    tokensPerSecEstimated = telemetry.lastTurnOutputEstimated;
  } else if (referenceTurn?.endedAt && referenceTurn.endedAt > referenceTurn.startedAt) {
    const turnGen = referenceTurn.outputTokens + referenceTurn.thinkingTokens;
    if (turnGen > 0) {
      tokensPerSec = calculateTokensPerSecond(
        turnGen,
        referenceTurn.endedAt - referenceTurn.startedAt,
      );
      tokensPerSecEstimated = false;
    }
  }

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
    // Legacy builds persisted ACP `usage_update.used` (entire cached context window) into
    // `turns.input_tokens`. Detect those high-watermark window-polluted rows and split them
    // into uncached + cached-read buckets instead of billing the whole window at full input rate.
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
  const estSessionCostUsd = priorTurnsCostUsd + estTurnCostUsd + subagentCostUsd;

  const hasReportedTurnCost =
    telemetry?.lastTurnCostAmount !== undefined && telemetry.lastTurnCostAmount > 0;
  const hasReportedSessionCost =
    telemetry?.sessionCostAmount !== undefined && telemetry.sessionCostAmount > 0;

  return {
    contextWindow,
    contextWindowEstimated,
    usedTokens,
    remainingTokens,
    usedRatio,
    usedPct,
    remainPct,
    turnTotalTokens,
    tokensPerSec,
    tokensPerSecEstimated,
    turnCostLabel: hasReportedTurnCost
      ? formatCost(telemetry?.lastTurnCostAmount, telemetry?.costCurrency, false)
      : formatCost(estTurnCostUsd, "USD", true),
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
    inputTokens,
    outputTokens,
    cachedReadTokens,
    cacheHitRate,
    cachedWriteTokens,
    thinkingTokens,
    toolKindCount: toolKinds.size,
    toolCallCount,
    toolContextTokens: estToolContextTokens,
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
