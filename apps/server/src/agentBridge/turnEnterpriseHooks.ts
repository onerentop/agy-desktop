import {
  type AppConfig,
  inferPromptDifficulty,
  type MemoryBotProfile,
  type ModelDifficultyTier,
  type ModelOption,
  type Session,
  selectModelForDifficulty,
} from "@agy-desktop/shared";
import { BUILTIN_MODEL_PRICING } from "../agent/modelPricingSync.ts";
import type { TurnAccumulator } from "../agent/types.ts";
import type { RustHostClient } from "../hostClient.ts";
import { formatBotKnowledgeBlock, searchBotKnowledge } from "../memory/botKnowledgeService.ts";
import type { CostGuardrailService } from "../security/costGuardrailService.ts";
import { sharedAgentLoopDiagnostics } from "../telemetry/agentLoopDiagnostics.ts";
import type { OtelGenAiExporter } from "../telemetry/otelGenAiExporter.ts";

const ONE_MILLION = 1_000_000;
const FALLBACK_INPUT_PER_MILLION_USD = 3;
const FALLBACK_OUTPUT_PER_MILLION_USD = 15;
const FALLBACK_CACHE_READ_PER_MILLION_USD = 0.3;

const BOT_BUDGET_SOFT_WARN_RATIO = 0.8;
const softWarnedBotDayKeys = new Set<string>();

/**
 * Paperclip-inspired per-Bot monthly budget enforcement:
 *   - Blocks immediately when `bot.paused === true`.
 *   - At >= 80% of `bot.monthlyBudgetUsd`, emits a once-per-day soft warning notification + audit.
 *   - At >= 100%, auto-pauses the Bot in config, records audit/notification, and blocks execution
 *     until the Board (user) raises the budget or manually resumes the Bot.
 */
export async function enforceBotMonthlyBudgetAndPause(params: {
  activeBot: MemoryBotProfile | null | undefined;
  cfg?: AppConfig | null;
  costGuardrail?: CostGuardrailService | null;
  host: RustHostClient;
  sessionId: string;
  updateConfig?: (patch: Partial<AppConfig>) => Promise<unknown>;
  nowMs?: number;
}): Promise<{
  status: "ok" | "soft_warn" | "paused_blocked" | "budget_auto_paused";
  spentUsd?: number;
  limitUsd?: number;
}> {
  const { activeBot, cfg, costGuardrail, host, sessionId, updateConfig } = params;
  if (!activeBot) return { status: "ok" };

  if (activeBot.paused) {
    const reason = `Bot「${activeBot.name}」当前处于暂停状态（可能已触发月度预算熔断或被手动暂停），请在「活动看板 → AI 组织与工单」恢复后再运行。`;
    throw new Error(reason);
  }

  const limit = activeBot.monthlyBudgetUsd;
  if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) {
    return { status: "ok" };
  }

  const usage = await host
    .call("stats.tokenUsage", { days: 30, tzOffsetMinutes: -new Date().getTimezoneOffset() })
    .catch(() => null);
  const dbSpent = usage?.byBot?.find((b) => b.botId === activeBot.id)?.estimatedCostUsd ?? 0;
  const liveSpent = costGuardrail?.getBotSpentTodayUsd(activeBot.id) ?? 0;
  const spent = Math.max(dbSpent, liveSpent);

  if (spent >= limit) {
    if (cfg?.longTermMemory && updateConfig) {
      const nextBots = cfg.longTermMemory.bots.map((b) =>
        b.id === activeBot.id ? { ...b, paused: true, updatedAt: params.nowMs ?? Date.now() } : b,
      );
      await updateConfig({
        longTermMemory: {
          ...cfg.longTermMemory,
          bots: nextBots,
        },
      }).catch(() => {});
    }
    const reason = `Bot「${activeBot.name}」近 30 天消耗已达月度预算上限（$${spent.toFixed(3)} / $${limit.toFixed(2)}），已自动暂停以防超支。请在组织看板提高预算并手动恢复。`;
    void host
      .call("audit.record", {
        category: "security",
        action: "bot_budget.auto_paused",
        summary: reason,
        detail: { botId: activeBot.id, spentUsd: spent, limitUsd: limit },
        severity: "warn",
        sessionId,
      })
      .catch(() => {});
    void host
      .call("notification.create", {
        kind: "system",
        title: `Bot 预算熔断 · ${activeBot.name}`,
        body: reason,
        sessionId,
      })
      .catch(() => {});
    throw new Error(reason);
  }

  if (spent >= limit * BOT_BUDGET_SOFT_WARN_RATIO) {
    const dayKey = new Date(params.nowMs ?? Date.now()).toISOString().slice(0, 10);
    const dedupKey = `${activeBot.id}:${dayKey}`;
    if (!softWarnedBotDayKeys.has(dedupKey)) {
      softWarnedBotDayKeys.add(dedupKey);
      const pct = Math.round((spent / limit) * 100);
      const msg = `Bot「${activeBot.name}」月度预算已消耗 ${pct}%（$${spent.toFixed(3)} / $${limit.toFixed(2)}），达到 100% 时将自动暂停。`;
      void host
        .call("audit.record", {
          category: "security",
          action: "bot_budget.soft_warning",
          summary: msg,
          detail: { botId: activeBot.id, spentUsd: spent, limitUsd: limit, percent: pct },
          severity: "warn",
          sessionId,
        })
        .catch(() => {});
      void host
        .call("notification.create", {
          kind: "system",
          title: `Bot 预算 80% 预警 · ${activeBot.name}`,
          body: msg,
          sessionId,
        })
        .catch(() => {});
    }
    return { status: "soft_warn", spentUsd: spent, limitUsd: limit };
  }

  return { status: "ok", spentUsd: spent, limitUsd: limit };
}

/**
 * Evaluate configured financial/step guardrails before starting a turn.
 * Blocks execution and emits audit + notification when action === "block".
 */
export async function enforceCostGuardrailBeforeTurn(params: {
  costGuardrail: CostGuardrailService | null;
  host: RustHostClient;
  sessionId: string;
  botId: string | null;
  activeBot?: MemoryBotProfile | null;
  cfg?: AppConfig | null;
  updateConfig?: (patch: Partial<AppConfig>) => Promise<unknown>;
}): Promise<void> {
  const { costGuardrail, host, sessionId, botId, activeBot, cfg, updateConfig } = params;
  await enforceBotMonthlyBudgetAndPause({
    activeBot,
    cfg,
    costGuardrail,
    host,
    sessionId,
    updateConfig,
  });
  if (!costGuardrail) return;

  const decision = await costGuardrail.evaluateBeforeTurn({ sessionId, botId });
  if (!decision.allowed) {
    const reason = decision.blockedReason || "Turn blocked by cost guardrail policy.";
    void host
      .call("audit.record", {
        category: "security",
        action: "cost_guardrail.blocked",
        summary: reason,
        detail: {
          scope: decision.scope ?? null,
          spent: decision.spent ?? null,
          limit: decision.limit ?? null,
          botId,
        },
        severity: "warn",
        sessionId,
      })
      .catch(() => {});
    void host
      .call("notification.create", {
        kind: "system",
        title: "Cost Guardrail Triggered",
        body: reason,
        sessionId,
      })
      .catch(() => {});
    throw new Error(reason);
  }

  if (decision.warning) {
    void host
      .call("audit.record", {
        category: "security",
        action: "cost_guardrail.warning",
        summary: decision.warning,
        detail: {
          scope: decision.scope ?? null,
          spent: decision.spent ?? null,
          limit: decision.limit ?? null,
          botId,
        },
        severity: "warn",
        sessionId,
      })
      .catch(() => {});
  }
}

/**
 * Auto-route main-turn model + thought level based on prompt difficulty when
 * `config.fleet.autoRouteModelByDifficulty` is enabled and no model is explicitly pinned.
 */
export function resolveDifficultyRoutedModel(params: {
  cfg: AppConfig;
  session: Session;
  effectiveModelId: string | null | undefined;
  promptText: string | null | undefined;
  availableModels: readonly ModelOption[];
}): { modelId: string; thoughtLevel: string | null; tier: ModelDifficultyTier } | null {
  const { cfg, session, effectiveModelId, promptText, availableModels } = params;
  if (!cfg.fleet?.autoRouteModelByDifficulty) return null;
  if (effectiveModelId?.trim() || session.modelId?.trim()) return null;
  if (!promptText?.trim() || availableModels.length === 0) return null;

  const tier = inferPromptDifficulty(promptText);
  const picked = selectModelForDifficulty(tier, availableModels);
  if (!picked) return null;
  return { ...picked, tier };
}

/**
 * Estimate turn cost in USD from token counts and built-in model pricing rates.
 */
export function estimateTurnCostUsd(params: {
  modelId: string | null | undefined;
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens?: number;
}): number {
  const inputTokens = Math.max(0, params.inputTokens);
  const outputTokens = Math.max(0, params.outputTokens);
  const cachedReadTokens = Math.max(0, params.cachedReadTokens ?? 0);
  if (inputTokens === 0 && outputTokens === 0 && cachedReadTokens === 0) return 0;

  const rawId = (params.modelId ?? "").trim().toLowerCase();
  const bare = rawId.includes("/") ? (rawId.split("/").pop() ?? rawId) : rawId;
  let matched = BUILTIN_MODEL_PRICING.find((e) => {
    const id = e.modelId.toLowerCase();
    return id === rawId || id === bare;
  });
  if (!matched && bare) {
    let bestLen = 0;
    for (const entry of BUILTIN_MODEL_PRICING) {
      const id = entry.modelId.toLowerCase();
      if ((bare.startsWith(id) || id.startsWith(bare)) && id.length > bestLen) {
        matched = entry;
        bestLen = id.length;
      }
    }
  }

  const inRate = matched?.inputPerMillionUsd ?? FALLBACK_INPUT_PER_MILLION_USD;
  const outRate = matched?.outputPerMillionUsd ?? FALLBACK_OUTPUT_PER_MILLION_USD;
  const cacheRate = matched?.cacheReadPerMillionUsd ?? FALLBACK_CACHE_READ_PER_MILLION_USD;
  const uncachedInput = Math.max(0, inputTokens - cachedReadTokens);
  const cost =
    (uncachedInput * inRate + cachedReadTokens * cacheRate + outputTokens * outRate) / ONE_MILLION;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

/**
 * Record post-turn usage to CostGuardrailService and emit an OpenTelemetry GenAI `gen_ai.chat` span.
 * Strictly omits prompt/response text when `capturePrompts` is disabled.
 */
export function recordTurnEnterpriseTelemetry(params: {
  costGuardrail: CostGuardrailService | null;
  otelExporter: OtelGenAiExporter | null;
  cfg: AppConfig | null;
  acc: TurnAccumulator;
  status: "completed" | "cancelled" | "error";
  errorMessage?: string;
  stopReason: string;
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens: number;
  endTimeMs?: number;
}): void {
  const {
    costGuardrail,
    otelExporter,
    cfg,
    acc,
    status,
    errorMessage,
    stopReason,
    inputTokens,
    outputTokens,
    cachedReadTokens,
  } = params;

  const costUsd = estimateTurnCostUsd({
    modelId: acc.modelId,
    inputTokens,
    outputTokens,
    cachedReadTokens,
  });

  if (costGuardrail && costUsd > 0) {
    costGuardrail.recordUsage({
      sessionId: acc.sessionId,
      botId: acc.speakerBotId ?? acc.billingBotId ?? null,
      costUsd,
    });
  }

  const loopSummary = sharedAgentLoopDiagnostics.consumeTurnSummary(acc.sessionId);

  if (otelExporter) {
    const endTimeMs = params.endTimeMs ?? Date.now();
    const durationMs = Math.max(
      0,
      acc.startedAt
        ? endTimeMs - acc.startedAt
        : acc.accumulatedActiveDecodeMs + acc.activeDecodeMs,
    );
    const startTimeMs = acc.startedAt ?? Math.max(0, endTimeMs - durationMs);
    const capturePrompts = Boolean(cfg?.telemetry?.capturePrompts);
    otelExporter.recordSpan({
      name: "gen_ai.chat",
      operationName: "chat",
      model: acc.modelId ?? "unknown",
      sessionId: acc.sessionId,
      botId: acc.speakerBotId ?? null,
      startTimeMs,
      endTimeMs,
      inputTokens,
      outputTokens,
      costUsd,
      finishReason: stopReason,
      error: status === "error" ? (errorMessage ?? "turn_error") : null,
      promptText: capturePrompts ? (acc.userPromptText ?? null) : null,
      responseText: capturePrompts ? acc.totalTextContent || acc.textContent || null : null,
      attributes: {
        "agy.turn.status": status,
        "agy.turn.duration_ms": durationMs,
        "gen_ai.agent.tool_call_count": loopSummary.toolCallCount,
        "gen_ai.agent.failed_tool_count": loopSummary.failedToolCount,
        "gen_ai.agent.silent_tool_failures": loopSummary.silentFailureCount,
        "gen_ai.agent.loop_stalled": loopSummary.loopStalled,
        "gen_ai.agent.max_identical_repeats": loopSummary.maxIdenticalRepeats,
        ...(loopSummary.stalledToolTitle
          ? { "gen_ai.agent.stalled_tool": loopSummary.stalledToolTitle }
          : {}),
      },
    });
  }
}

export async function handleStageTurnFailure(params: {
  failure: { kind: string; message: string };
  acc: TurnAccumulator;
  sessionId: string;
  turnId: string;
  backendId: string;
  recordRateLimitHit: (
    modelId: string,
    retryCount: number,
    message: string,
    backendId: string,
  ) => void;
  emitEvent: (ev: { type: "error"; sessionId: string; message: string }) => void;
  host: RustHostClient;
  finalizeTurn: (
    acc: TurnAccumulator,
    status: "completed" | "cancelled" | "error",
    errorMessage?: string,
    stopReason?: string,
  ) => Promise<void>;
}): Promise<void> {
  const { failure, acc, sessionId, turnId, backendId } = params;
  if (failure.kind === "quota_exhausted" && acc.modelId) {
    params.recordRateLimitHit(acc.modelId, 1, failure.message, backendId);
  }
  params.emitEvent({ type: "error", sessionId, message: failure.message });
  await params.host.call("transcript.appendBlock", {
    sessionId,
    turnId,
    role: "system",
    kind: "text",
    payload: { text: failure.message, isError: true, failureKind: failure.kind },
  });
  await params.finalizeTurn(acc, "error", failure.message, "error");
}

export async function finalizeUnexpectedTurnError(params: {
  acc: TurnAccumulator;
  err: unknown;
  sessionId: string;
  turnId: string;
  host: RustHostClient;
  logger?: { log: (scope: "acp", level: "error", msg: string) => void };
  emitEvent: (ev: { type: "error"; sessionId: string; message: string }) => void;
  finalizeTurn: (
    acc: TurnAccumulator,
    status: "completed" | "cancelled" | "error",
    errorMessage?: string,
    stopReason?: string,
  ) => Promise<void>;
}): Promise<void> {
  if (params.acc.finalized) return;
  const message = params.err instanceof Error ? params.err.message : String(params.err);
  params.logger?.log(
    "acp",
    "error",
    `Turn ${params.turnId} error (session=${params.sessionId}): ${message}`,
  );
  params.emitEvent({ type: "error", sessionId: params.sessionId, message });
  await params.host.call("transcript.appendBlock", {
    sessionId: params.sessionId,
    turnId: params.turnId,
    role: "system",
    kind: "text",
    payload: { text: `Error: ${message}`, isError: true },
  });
  await params.finalizeTurn(params.acc, "error", message, "error");
}

export function composeCombinedDynamicRecall(
  baseRecallBlock: string | null | undefined,
  knowledgePaths: readonly string[] | null | undefined,
  query: string,
): string {
  const knowledgeBlock =
    knowledgePaths && knowledgePaths.length > 0
      ? formatBotKnowledgeBlock(searchBotKnowledge(knowledgePaths, query, { limit: 4 }))
      : "";
  return [baseRecallBlock ?? "", knowledgeBlock]
    .filter((part) => part.trim().length > 0)
    .join("\n\n");
}
