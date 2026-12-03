export interface TurnTimingSnapshot {
  ttftMs: number | null;
  activeDecodeMs: number;
}

export interface NormalizedMetaUsage {
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
}

const TERMINAL_TOOL_STATUSES = new Set(["completed", "failed", "cancelled"]);

function clampNonNegInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.trunc(value);
}

function readOptionalNumber(obj: Record<string, unknown> | undefined, keys: readonly string[]): number | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  return undefined;
}

/**
 * Measures protocol-level monotonic TTFT (`ttftMs`) and pure model decode duration
 * (`activeDecodeMs`) across multi-step ACP tool calls, permission prompts, and ask waits.
 *
 * Only active `[segFirstChunkAt, segLastChunkAt]` chunk streaming windows count toward
 * `activeDecodeMs`. Tool execution waits, human approval waits, and subsequent-step
 * prompt prefill pauses after a tool finishes are excluded automatically.
 */
export class TurnStreamTimer {
  private readonly now: () => number;
  private activeTurnId: string | null = null;
  private promptStartAt: number | null = null;
  private ttftMs: number | null = null;
  private completedDecodeMs = 0;
  private segFirstChunkAt: number | null = null;
  private segLastChunkAt: number | null = null;
  private readonly activeWaitKeys = new Set<string>();

  constructor(now: () => number = () => performance.now()) {
    this.now = now;
  }

  reset(): void {
    this.activeTurnId = null;
    this.promptStartAt = null;
    this.ttftMs = null;
    this.completedDecodeMs = 0;
    this.segFirstChunkAt = null;
    this.segLastChunkAt = null;
    this.activeWaitKeys.clear();
  }

  startTurn(turnId: string): void {
    this.reset();
    this.activeTurnId = turnId;
    this.promptStartAt = this.now();
  }

  get turnId(): string | null {
    return this.activeTurnId;
  }

  /**
   * Records arrival of a non-empty `agent_thought_chunk` or `agent_message_chunk`.
   * A single-chunk burst contributes 0ms to `activeDecodeMs` until a second chunk arrives.
   */
  onContentChunk(text: string): void {
    if (!text || text.length === 0) return;
    const t = this.now();
    if (this.promptStartAt !== null && this.ttftMs === null) {
      this.ttftMs = Math.max(0, Math.round(t - this.promptStartAt));
    }
    if (this.segFirstChunkAt === null) {
      this.segFirstChunkAt = t;
      this.segLastChunkAt = t;
    } else {
      this.segLastChunkAt = Math.max(this.segLastChunkAt ?? t, t);
    }
  }

  /**
   * Closes the currently open decode segment (if any) so subsequent wait/prefill time is excluded.
   */
  closeActiveSegment(): void {
    if (
      this.segFirstChunkAt !== null &&
      this.segLastChunkAt !== null &&
      this.segLastChunkAt > this.segFirstChunkAt
    ) {
      this.completedDecodeMs += this.segLastChunkAt - this.segFirstChunkAt;
    }
    this.segFirstChunkAt = null;
    this.segLastChunkAt = null;
  }

  /**
   * Cuts off the current decode segment whenever a tool call notification arrives and tracks
   * non-terminal tool waits.
   */
  onToolCall(toolCallId: string, status?: string): void {
    this.closeActiveSegment();
    if (!toolCallId) return;
    if (status && TERMINAL_TOOL_STATUSES.has(status)) {
      this.activeWaitKeys.delete(`tool:${toolCallId}`);
    } else {
      this.activeWaitKeys.add(`tool:${toolCallId}`);
    }
  }

  beginWait(key: string): void {
    this.closeActiveSegment();
    if (key) {
      this.activeWaitKeys.add(key);
    }
  }

  endWait(key: string): void {
    if (key) {
      this.activeWaitKeys.delete(key);
    }
  }

  snapshot(): TurnTimingSnapshot {
    const openMs =
      this.segFirstChunkAt !== null &&
      this.segLastChunkAt !== null &&
      this.segLastChunkAt > this.segFirstChunkAt
        ? this.segLastChunkAt - this.segFirstChunkAt
        : 0;
    return {
      ttftMs: this.ttftMs,
      activeDecodeMs: Math.max(0, Math.round(this.completedDecodeMs + openMs)),
    };
  }

  finishTurn(): TurnTimingSnapshot {
    this.closeActiveSegment();
    return this.snapshot();
  }
}

interface LedgerCounterState {
  turnBaseline: number;
  lastSeen: number;
}

/**
 * Normalizes `usage_update._meta` payloads across ACP backends.
 *
 * Backends that emit per-turn counts (default) are sanitized to non-negative integers without
 * subtracting previous turns. Backends that explicitly emit cumulative session-scoped counters
 * (`_meta.scope === "session" | "cumulative"`, `_meta.cumulative === true`, or
 * `cumulative*Tokens` / `session*Tokens` keys) are converted into monotonic per-turn deltas
 * with automatic baseline reset if a compaction shrinks the cumulative counter.
 */
export class UsageLedgerNormalizer {
  private readonly counters: Record<
    "input" | "output" | "thinking" | "cachedRead" | "cachedWrite",
    LedgerCounterState
  > = {
    input: { turnBaseline: 0, lastSeen: 0 },
    output: { turnBaseline: 0, lastSeen: 0 },
    thinking: { turnBaseline: 0, lastSeen: 0 },
    cachedRead: { turnBaseline: 0, lastSeen: 0 },
    cachedWrite: { turnBaseline: 0, lastSeen: 0 },
  };

  resetSession(): void {
    for (const key of Object.keys(this.counters) as Array<keyof typeof this.counters>) {
      this.counters[key] = { turnBaseline: 0, lastSeen: 0 };
    }
  }

  startTurn(): void {
    for (const key of Object.keys(this.counters) as Array<keyof typeof this.counters>) {
      this.counters[key].turnBaseline = this.counters[key].lastSeen;
    }
  }

  private applyCumulativeDelta(
    key: keyof typeof this.counters,
    rawCumulative: number,
  ): number {
    const curr = clampNonNegInt(rawCumulative);
    const state = this.counters[key];
    if (curr < state.lastSeen) {
      // Session compaction or backend counter reset: roll baseline back cleanly to avoid negatives.
      state.turnBaseline = 0;
    }
    state.lastSeen = curr;
    return Math.max(0, curr - state.turnBaseline);
  }

  normalizeMetaUsage(meta: Record<string, unknown> | undefined): NormalizedMetaUsage {
    if (!meta || typeof meta !== "object") {
      return { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };
    }

    const scope = typeof meta.scope === "string" ? meta.scope.toLowerCase() : "";
    const hasExplicitCumulativeKeys =
      readOptionalNumber(meta, [
        "cumulativeInputTokens",
        "sessionInputTokens",
        "cumulativeOutputTokens",
        "sessionOutputTokens",
      ]) !== undefined;
    const isCumulative =
      scope === "session" ||
      scope === "cumulative" ||
      meta.cumulative === true ||
      meta.isCumulative === true ||
      hasExplicitCumulativeKeys;

    const rawInput =
      readOptionalNumber(meta, ["cumulativeInputTokens", "sessionInputTokens", "inputTokens"]) ??
      0;
    const rawOutput =
      readOptionalNumber(meta, ["cumulativeOutputTokens", "sessionOutputTokens", "outputTokens"]) ??
      0;
    const rawThinking =
      readOptionalNumber(meta, [
        "cumulativeThoughtTokens",
        "cumulativeThinkingTokens",
        "sessionThoughtTokens",
        "sessionThinkingTokens",
        "thoughtTokens",
        "thinkingTokens",
      ]) ?? 0;
    const rawCachedRead = readOptionalNumber(meta, [
      "cumulativeCachedReadTokens",
      "sessionCachedReadTokens",
      "cachedReadTokens",
      "cacheReadTokens",
    ]);
    const rawCachedWrite = readOptionalNumber(meta, [
      "cumulativeCachedWriteTokens",
      "sessionCachedWriteTokens",
      "cachedWriteTokens",
      "cacheWriteTokens",
    ]);

    if (!isCumulative) {
      return {
        inputTokens: clampNonNegInt(rawInput),
        outputTokens: clampNonNegInt(rawOutput),
        thinkingTokens: clampNonNegInt(rawThinking),
        ...(rawCachedRead !== undefined ? { cachedReadTokens: clampNonNegInt(rawCachedRead) } : {}),
        ...(rawCachedWrite !== undefined
          ? { cachedWriteTokens: clampNonNegInt(rawCachedWrite) }
          : {}),
      };
    }

    return {
      inputTokens: this.applyCumulativeDelta("input", rawInput),
      outputTokens: this.applyCumulativeDelta("output", rawOutput),
      thinkingTokens: this.applyCumulativeDelta("thinking", rawThinking),
      ...(rawCachedRead !== undefined
        ? { cachedReadTokens: this.applyCumulativeDelta("cachedRead", rawCachedRead) }
        : {}),
      ...(rawCachedWrite !== undefined
        ? { cachedWriteTokens: this.applyCumulativeDelta("cachedWrite", rawCachedWrite) }
        : {}),
    };
  }
}
