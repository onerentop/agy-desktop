import type { TranscriptBlock, Turn } from "@agy-desktop/shared";
import {
  estimateApiCostUsd,
  inferContextWindowForModel,
  isThinkingIncludedInOutput,
} from "./modelLimits.ts";
import {
  calculateCacheHitRate,
  estimateTextTokens,
  estimateToolCallArgsTokens,
} from "./tokenEstimation.ts";
import type { ContextUsageStaticSnapshot, SessionTelemetry } from "./types.ts";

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
