import type { Turn } from "@agy-desktop/shared";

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

export interface ActivePhaseTimings {
  activeTurnElapsed: number;
  activeToolMs: number;
  activePostToolNetworkMs: number;
  activeNetworkMs: number;
  activeModelMs: number;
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
