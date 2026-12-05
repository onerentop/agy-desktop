import { classifyModelGroup } from "@agy-desktop/shared";
import { useSyncExternalStore } from "react";

const DEFAULT_PROMPT_CACHE_TTL_MS = 5 * 60_000;

export interface PromptCacheStatus {
  remainingMs: number;
  totalMs: number;
  ratio: number;
  urgency: "warm" | "expiring";
  cachedReadTokens: number;
  cachedWriteTokens: number;
  formatted: string;
}

/**
 * Resolves the ephemeral Prompt Cache TTL window in milliseconds for a given model ID.
 * Standard provider prefix-cache windows (Claude / Gemini / OpenAI) warm for 5 minutes.
 */
export function resolvePromptCacheTtlMs(modelId: string | null | undefined): number {
  const group = classifyModelGroup(modelId);
  switch (group) {
    case "claude":
    case "gemini":
    case "gpt":
    default:
      return DEFAULT_PROMPT_CACHE_TTL_MS;
  }
}

function formatCountdownMmSs(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/**
 * Computes current Prompt Cache warmth status from the last turn end timestamp.
 * Returns null while a turn is actively running or once the cache window has expired.
 */
export function computePromptCacheStatus(input: {
  lastTurnEndedAt: number | null | undefined;
  modelId?: string | null;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
  isRunning: boolean;
  nowMs: number;
}): PromptCacheStatus | null {
  if (input.isRunning || !input.lastTurnEndedAt || input.lastTurnEndedAt <= 0) {
    return null;
  }
  const totalMs = resolvePromptCacheTtlMs(input.modelId);
  const effectiveNowMs = Math.max(input.nowMs, input.lastTurnEndedAt);
  const remainingMs = Math.min(totalMs, input.lastTurnEndedAt + totalMs - effectiveNowMs);
  if (remainingMs <= 0) {
    return null;
  }
  return {
    remainingMs,
    totalMs,
    ratio: Math.min(1, Math.max(0, remainingMs / totalMs)),
    urgency: remainingMs <= 60_000 ? "expiring" : "warm",
    cachedReadTokens: input.cachedReadTokens ?? 0,
    cachedWriteTokens: input.cachedWriteTokens ?? 0,
    formatted: formatCountdownMmSs(remainingMs),
  };
}

// ---------------------------------------------------------------------------
// Zero-idle shared 1Hz clock backed by useSyncExternalStore
// ---------------------------------------------------------------------------

const listeners = new Set<() => void>();
let currentSecondMs = Date.now();
let intervalId: ReturnType<typeof setInterval> | null = null;

function ensureClockRunning() {
  if (intervalId !== null || listeners.size === 0) return;
  const freshNow = Date.now();
  const changed = freshNow !== currentSecondMs;
  currentSecondMs = freshNow;
  intervalId = setInterval(() => {
    currentSecondMs = Date.now();
    for (const cb of listeners) {
      cb();
    }
  }, 1000);
  if (changed) {
    queueMicrotask(() => {
      for (const cb of listeners) {
        cb();
      }
    });
  }
}

function stopClockIfIdle() {
  if (listeners.size === 0 && intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  ensureClockRunning();
  return () => {
    listeners.delete(callback);
    stopClockIfIdle();
  };
}

function subscribeNoop(): () => void {
  return () => {};
}

function getSnapshot(): number {
  return currentSecondMs;
}

/**
 * Subscribes to a single shared 1Hz wall-clock tick when `enabled` is true.
 * When no active subscribers exist, the underlying timer is completely stopped.
 */
export function useSharedSecondClock(enabled: boolean): number {
  return useSyncExternalStore(
    enabled ? subscribe : subscribeNoop,
    getSnapshot,
    getSnapshot,
  );
}
