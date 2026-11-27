import type { TranscriptBlock, Turn } from "@agy-desktop/shared";
import type { LiveToolCall } from "../stores/appStore.ts";

export interface SessionTelemetry {
  contextWindow: number | null;
  contextUsed: number | null;
  lastTurnInputTokens: number;
  lastTurnOutputTokens: number;
  lastTurnThinkingTokens: number;
  lastTurnCachedReadTokens?: number;
  lastTurnCachedWriteTokens?: number;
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
  activeToolElapsedMs: number;
  // Last settled turn metrics (for stable display after turn completes)
  lastTurnOutputTokensMeasured: number;
  lastTurnOutputEstimated: boolean;
  lastTurnResponseMs: number;
  // Session cumulative timing breakdown
  totalNetworkRequestMs: number;
  totalModelResponseMs: number;
  totalToolCallMs: number;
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
    activeToolElapsedMs: 0,
    lastTurnOutputTokensMeasured: 0,
    lastTurnOutputEstimated: true,
    lastTurnResponseMs: 0,
    totalNetworkRequestMs: 0,
    totalModelResponseMs: 0,
    totalToolCallMs: 0,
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
    const str = m >= 10 ? Math.round(m).toString() : m.toFixed(1).replace(/\.0$/, "");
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
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens?: number;
  cacheHitRate: number | null;
  cachedWriteTokens?: number;
  thinkingTokens: number;
  toolKindCount: number;
  toolCallCount: number;
  toolContextTokens: number;
}

function formatCost(amount?: number, currency?: string): string {
  if (amount === undefined || !Number.isFinite(amount) || amount <= 0) return "—";
  const sym = !currency || currency.toUpperCase() === "USD" ? "$" : `${currency} `;
  return amount < 0.01 ? `${sym}${amount.toFixed(4)}` : `${sym}${amount.toFixed(2)}`;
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
}): ComputedContextInspectorView {
  const { blocks, turns, liveText, liveThinking, liveTools, isRunning, telemetry, modelId, nowMs } =
    input;

  const inferredWin = inferContextWindowForModel(modelId);
  const contextWindow =
    telemetry?.contextWindow && telemetry.contextWindow > 0
      ? telemetry.contextWindow
      : inferredWin.tokens;
  const contextWindowEstimated = !(telemetry?.contextWindow && telemetry.contextWindow > 0);

  // Estimate tokens from transcript blocks since last compaction + live streams
  let startIdx = 0;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i]?.kind === "compaction") {
      startIdx = i;
      break;
    }
  }
  let estBlocksTokens = 0;
  let estToolContextTokens = 0;
  const toolKinds = new Set<string>();
  let toolCallCount = 0;
  const seenToolCallIds = new Set<string>();

  for (let i = startIdx; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b) continue;
    const p = b.payload as Record<string, unknown>;
    if (typeof p.text === "string") estBlocksTokens += estimateTextTokens(p.text);
    if (typeof p.summary === "string") estBlocksTokens += estimateTextTokens(p.summary);
    if (b.kind === "tool_call") {
      const tcId = String(p.toolCallId ?? b.id);
      if (!seenToolCallIds.has(tcId)) {
        seenToolCallIds.add(tcId);
        toolCallCount += 1;
        toolKinds.add(String(p.kind ?? "other"));
      }
      const inStr = p.rawInput ? JSON.stringify(p.rawInput) : "";
      const outStr = typeof p.output === "string" ? p.output : "";
      const toolTok = estimateTextTokens(inStr.slice(0, 1200) + outStr.slice(0, 4000));
      estToolContextTokens += toolTok;
      estBlocksTokens += toolTok;
    }
  }

  for (const lt of liveTools) {
    if (!seenToolCallIds.has(lt.toolCallId)) {
      seenToolCallIds.add(lt.toolCallId);
      toolCallCount += 1;
      toolKinds.add(lt.kind || "other");
    }
    const inStr = lt.rawInput ? JSON.stringify(lt.rawInput) : "";
    const outStr = lt.output ?? "";
    estToolContextTokens += estimateTextTokens(inStr.slice(0, 1200) + outStr.slice(0, 4000));
  }

  const liveStreamOutputTokens = estimateTextTokens(liveText);
  const liveStreamThinkingTokens = estimateTextTokens(liveThinking);
  const estTotalOccupancy = estBlocksTokens + liveStreamOutputTokens + liveStreamThinkingTokens;

  // Prefer ACP-reported usage; fall back to turn records and accurate CJK/ASCII estimation
  let persistedIn = 0;
  let persistedOut = 0;
  let persistedThink = 0;
  let persistedDurationMs = 0;
  for (const tr of turns) {
    persistedIn += tr.inputTokens;
    persistedOut += tr.outputTokens;
    persistedThink += tr.thinkingTokens;
    if (tr.endedAt && tr.endedAt > tr.startedAt) {
      persistedDurationMs += tr.endedAt - tr.startedAt;
    }
  }
  const latestTurn = turns[turns.length - 1];

  const reportedIn =
    telemetry && telemetry.lastTurnInputTokens > 0
      ? telemetry.lastTurnInputTokens
      : (latestTurn?.inputTokens ?? 0);
  const reportedOut =
    telemetry && telemetry.lastTurnOutputTokens > 0
      ? telemetry.lastTurnOutputTokens
      : (latestTurn?.outputTokens ?? 0);
  const reportedThink =
    telemetry && telemetry.lastTurnThinkingTokens > 0
      ? telemetry.lastTurnThinkingTokens
      : (latestTurn?.thinkingTokens ?? 0);

  const inputTokens =
    reportedIn > 0 ? reportedIn : persistedIn > 0 ? persistedIn : Math.max(0, estBlocksTokens);
  const outputTokens =
    reportedOut > 0
      ? reportedOut
      : isRunning
        ? liveStreamOutputTokens
        : persistedOut > 0
          ? persistedOut
          : liveStreamOutputTokens;
  const thinkingTokens =
    reportedThink > 0
      ? reportedThink
      : isRunning
        ? liveStreamThinkingTokens
        : persistedThink > 0
          ? persistedThink
          : liveStreamThinkingTokens;

  const cachedReadTokens = telemetry?.lastTurnCachedReadTokens;
  const cachedWriteTokens = telemetry?.lastTurnCachedWriteTokens;
  const cacheHitRate = calculateCacheHitRate(inputTokens, cachedReadTokens);

  const occupancyFromUsage = inputTokens + outputTokens + thinkingTokens + (cachedReadTokens ?? 0);
  const usedTokens =
    telemetry?.contextUsed && telemetry.contextUsed > 0
      ? telemetry.contextUsed
      : Math.max(estTotalOccupancy, occupancyFromUsage);
  const remainingTokens = Math.max(0, contextWindow - usedTokens);
  const usedRatio = Math.min(1, usedTokens / Math.max(1, contextWindow));
  const usedPct = Math.round(usedRatio * 100);
  const remainPct = Math.max(0, 100 - usedPct);

  // Live & settled timing breakdown
  const activeStart = telemetry?.activeTurnStartedAt ?? null;
  const activeFirstTok = telemetry?.activeFirstTokenAt ?? null;
  const activeTurnElapsed = isRunning && activeStart ? Math.max(0, nowMs - activeStart) : 0;

  let activeToolMs = telemetry?.activeToolElapsedMs ?? 0;
  if (isRunning && telemetry) {
    for (const started of Object.values(telemetry.activeToolStarts)) {
      activeToolMs += Math.max(0, nowMs - started);
    }
  }

  const activeNetworkMs =
    isRunning && activeStart
      ? activeFirstTok
        ? Math.max(0, activeFirstTok - activeStart)
        : activeTurnElapsed
      : 0;

  const activeModelMs =
    isRunning && activeFirstTok ? Math.max(0, nowMs - activeFirstTok - activeToolMs) : 0;

  const networkRequestMs = (telemetry?.totalNetworkRequestMs ?? 0) + activeNetworkMs;
  const modelResponseMs = (telemetry?.totalModelResponseMs ?? 0) + activeModelMs;
  const toolCallMs = (telemetry?.totalToolCallMs ?? 0) + activeToolMs;

  const trackedBreakdownMs = networkRequestMs + modelResponseMs + toolCallMs;
  const sessionTotalMs = Math.max(persistedDurationMs + activeTurnElapsed, trackedBreakdownMs);

  const pctOf = (part: number) =>
    sessionTotalMs > 0 && part > 0
      ? Math.min(100, Math.round((part / sessionTotalMs) * 100))
      : null;

  // Real-time token generation speed (tokens/s)
  let tokensPerSec: number | null = null;
  let tokensPerSecEstimated = true;
  if (isRunning) {
    const liveReportedGen =
      (telemetry?.lastTurnOutputTokens ?? 0) + (telemetry?.lastTurnThinkingTokens ?? 0);
    const liveEstGen = liveStreamOutputTokens + liveStreamThinkingTokens;
    const genTokens = liveReportedGen > 0 ? liveReportedGen : liveEstGen;
    tokensPerSecEstimated = liveReportedGen === 0;
    const genWindowMs =
      activeModelMs >= 250
        ? activeModelMs
        : activeFirstTok
          ? Math.max(250, nowMs - activeFirstTok)
          : activeTurnElapsed;
    tokensPerSec = calculateTokensPerSecond(genTokens, genWindowMs);
  } else if (telemetry && telemetry.lastTurnResponseMs > 0) {
    tokensPerSec = calculateTokensPerSecond(
      telemetry.lastTurnOutputTokensMeasured,
      telemetry.lastTurnResponseMs,
    );
    tokensPerSecEstimated = telemetry.lastTurnOutputEstimated;
  } else if (latestTurn?.endedAt && latestTurn.endedAt > latestTurn.startedAt) {
    const turnGen = latestTurn.outputTokens + latestTurn.thinkingTokens;
    if (turnGen > 0) {
      tokensPerSec = calculateTokensPerSecond(turnGen, latestTurn.endedAt - latestTurn.startedAt);
      tokensPerSecEstimated = false;
    }
  }

  return {
    contextWindow,
    contextWindowEstimated,
    usedTokens,
    remainingTokens,
    usedRatio,
    usedPct,
    remainPct,
    turnTotalTokens: usedTokens,
    tokensPerSec,
    tokensPerSecEstimated,
    turnCostLabel: formatCost(telemetry?.lastTurnCostAmount, telemetry?.costCurrency),
    sessionCostLabel: formatCost(telemetry?.sessionCostAmount, telemetry?.costCurrency),
    sessionTotalMs,
    networkRequestMs,
    networkRequestPct: pctOf(networkRequestMs),
    modelResponseMs,
    modelResponsePct: pctOf(modelResponseMs),
    toolCallMs,
    toolCallPct: pctOf(toolCallMs),
    inputTokens,
    outputTokens,
    cachedReadTokens,
    cacheHitRate,
    cachedWriteTokens,
    thinkingTokens,
    toolKindCount: toolKinds.size,
    toolCallCount,
    toolContextTokens: estToolContextTokens,
  };
}
