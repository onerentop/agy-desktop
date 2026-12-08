import type { AcpSessionPool } from "@agy-desktop/antigravity-acp";
import type {
  AcpNormalizedEvent,
  AppConfig,
  NotificationKind,
  QueuedPromptItem,
  SendPromptInput,
} from "@agy-desktop/shared";
import { settleTodosOnTurnEnd } from "../agent/toolPolicies.ts";
import type { TurnAccumulator } from "../agent/types.ts";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { RustHostClient } from "../hostClient.ts";
import { runLifecycleHooks } from "../lifecycleHooksService.ts";
import type { LongTermMemoryService } from "../memory/longTermMemoryService.ts";
import { inferModeRunStage, resolvePostTurnModeRunAction } from "../promptContext.ts";
import type { CostGuardrailService } from "../security/costGuardrailService.ts";
import type { OtelGenAiExporter } from "../telemetry/otelGenAiExporter.ts";
import { recordTurnEnterpriseTelemetry } from "./turnEnterpriseHooks.ts";

export interface TurnFinalizerDeps {
  host: RustHostClient;
  pool: AcpSessionPool;
  logger?: DiagnosticsLogger;
  activeTurns: Map<string, TurnAccumulator>;
  staleRuntimeSessions: Set<string>;
  promptQueues: Map<string, QueuedPromptItem[]>;
  turnSettledListeners: Set<
    (info: {
      sessionId: string;
      status: "completed" | "cancelled" | "error";
      finalText: string;
      errorMessage?: string;
    }) => void
  >;
  turnCompletionWaiters: Map<
    string,
    Array<(res: { status: "completed" | "cancelled" | "error"; error?: string }) => void>
  >;
  getCachedConfig: () => AppConfig | null;
  getConfig: (forceRefresh?: boolean) => Promise<AppConfig>;
  emitEvent: (event: AcpNormalizedEvent) => void;
  onNotify?: (input: {
    kind: NotificationKind;
    title: string;
    body: string;
    sessionId?: string | null;
    alwaysRecord?: boolean;
  }) => void;
  onRunningChanged?: () => void;
  onTurnSettled?: (event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "cancelled" | "error";
    replyPreview: string;
    error?: string;
  }) => void;
  notifyTurnFinished: (event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "failed" | "cancelled";
  }) => void;
  clearPendingInteractionsForSession: (sessionId: string) => void;
  clearRateLimitForModel: (modelId: string | null | undefined, backendId?: string) => void;
  sealActiveThinkingSegment: (acc: TurnAccumulator) => Promise<void>;
  notifyUntrustedProjectHooks: (
    sessionId: string,
    info: { projectPath: string; filePath: string; sha256: string },
  ) => void;
  refineAutoTitleAsync: (acc: TurnAccumulator) => Promise<void>;
  executeTurn: (input: SendPromptInput) => Promise<{ turnId: string }>;
  getLongTermMemoryService?: () => LongTermMemoryService | null;
  getCostGuardrailService?: () => CostGuardrailService | null;
  getOtelExporter?: () => OtelGenAiExporter | null;
}

function estimateFallbackTokens(text: string): number {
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
  return Math.max(1, Math.ceil(cjk / 1.5 + (text.length - cjk) / 3.8));
}

export async function finalizeTurnExecution(
  deps: TurnFinalizerDeps,
  acc: TurnAccumulator,
  status: "completed" | "cancelled" | "error",
  errorMessage?: string,
  stopReason = status === "completed" ? "end_turn" : status,
): Promise<void> {
  if (acc.finalized) return;
  acc.finalized = true;
  if (acc.cancelForceTimer) {
    clearTimeout(acc.cancelForceTimer);
    acc.cancelForceTimer = undefined;
  }

  // Wait for all queued streaming writes to settle before finalizing blocks & turn status
  await acc.persistChain.catch(() => {});

  // If config/MCP/plugins/roots changed mid-turn, tear down the stale runtime BEFORE releasing
  // the session (activeTurns) and BEFORE resolving completion waiters / emitting turn_completed.
  // Otherwise a follow-up turn started by a waiter would race this teardown and get its freshly
  // started runtime/::orch:: slots killed ("ACP session runtime stopped").
  if (deps.staleRuntimeSessions.delete(acc.sessionId)) {
    await deps.pool.closeSession(acc.sessionId).catch(() => {});
    await deps.pool.closeSessionSlotsByPrefix(`${acc.sessionId}::orch::`).catch(() => {});
  }

  deps.activeTurns.delete(acc.sessionId);
  deps.clearPendingInteractionsForSession(acc.sessionId);
  const hadOrchState = Boolean(acc.orchestratorState);
  acc.orchestratorState = undefined;
  if (hadOrchState) {
    await deps.pool.closeSessionSlotsByPrefix(`${acc.sessionId}::orch::`).catch(() => {});
  }
  if (status === "completed") {
    deps.clearRateLimitForModel(acc.modelId);
  }
  deps.onRunningChanged?.();

  // Settle any tool_call blocks that never received a terminal status update
  const terminalToolStatus = status === "completed" ? "completed" : "failed";
  for (const entry of acc.toolStates.values()) {
    if (entry.payload.status === "in_progress" || entry.payload.status === "pending") {
      entry.payload.status = terminalToolStatus;
      await deps.host
        .call("transcript.updateBlock", {
          id: entry.blockId,
          payload: entry.payload,
        })
        .catch(() => {});
    }
  }

  // Flush final text/thinking blocks (preserve attached memoryAttribution and speakerBot metadata)
  if (acc.textBlockId && acc.textContent) {
    const finalTextPayload: Record<string, unknown> = { text: acc.textContent };
    if (acc.memoryAttribution && acc.memoryAttributionBlockId === acc.textBlockId) {
      finalTextPayload.memoryAttribution = acc.memoryAttribution;
    }
    if (acc.speakerBotId) {
      finalTextPayload.speakerBotId = acc.speakerBotId;
      if (acc.speakerBotName) finalTextPayload.speakerBotName = acc.speakerBotName;
    }
    await deps.host
      .call("transcript.updateBlock", {
        id: acc.textBlockId,
        payload: finalTextPayload,
      })
      .catch(() => {});
  }
  await deps.sealActiveThinkingSegment(acc);

  // Post-turn Git review snapshot optimization (P0-1):
  // 1. Pure Q&A / read-only turns (`!acc.hasFileSystemMutation`) reuse `preTreeOid`.
  // 2. Mutating turns commit `turn.finish` and unlock the UI immediately via `turn_completed`,
  //    then capture Git diff snapshots asynchronously in the background and emit `artifacts_updated`.
  const postTreeOid: string | null = !acc.hasFileSystemMutation ? acc.preTreeOid : null;

  const totalInputTokens = acc.accumulatedInputTokens + acc.inputTokens;
  const totalRawOutputTokens = acc.accumulatedOutputTokens + acc.outputTokens;
  const totalRawThinkingTokens = acc.accumulatedThinkingTokens + acc.thinkingTokens;
  const totalCachedReadTokens = acc.accumulatedCachedReadTokens + acc.cachedReadTokens;
  const totalActiveDecodeMs = acc.accumulatedActiveDecodeMs + acc.activeDecodeMs;

  const finalOutputTokens =
    totalRawOutputTokens > 0
      ? totalRawOutputTokens
      : estimateFallbackTokens(acc.totalTextContent || acc.textContent);
  const finalThinkingTokens =
    totalRawThinkingTokens > 0
      ? totalRawThinkingTokens
      : estimateFallbackTokens(acc.totalThinkingContent || acc.thinkingContent);

  await deps.host
    .call("turn.finish", {
      turnId: acc.turnId,
      status,
      postTreeOid,
      inputTokens: totalInputTokens,
      outputTokens: finalOutputTokens,
      thinkingTokens: finalThinkingTokens,
      cachedReadTokens: totalCachedReadTokens,
      ttftMs: acc.ttftMs,
      activeDecodeMs: totalActiveDecodeMs > 0 ? totalActiveDecodeMs : null,
    })
    .catch(() => {});

  recordTurnEnterpriseTelemetry({
    costGuardrail: deps.getCostGuardrailService?.() ?? null,
    otelExporter: deps.getOtelExporter?.() ?? null,
    cfg: deps.getCachedConfig(),
    acc,
    status,
    errorMessage,
    stopReason,
    inputTokens: totalInputTokens,
    outputTokens: finalOutputTokens,
    cachedReadTokens: totalCachedReadTokens,
  });

  // Emit turn_completed STRICTLY AFTER all blocks and turn.finish are committed to SQLite
  // so renderer refreshActiveTranscript() never observes a stale status="running" turn.
  deps.emitEvent({
    type: "turn_completed",
    sessionId: acc.sessionId,
    turnId: acc.turnId,
    stopReason,
    status,
    error: errorMessage,
    ttftMs: acc.ttftMs,
    activeDecodeMs: totalActiveDecodeMs > 0 ? totalActiveDecodeMs : undefined,
  });

  if (deps.turnSettledListeners.size > 0) {
    const settledInfo = {
      sessionId: acc.sessionId,
      status,
      finalText: (acc.totalTextContent || acc.textContent || "").trim(),
      errorMessage,
    };
    for (const listener of deps.turnSettledListeners) {
      try {
        listener(settledInfo);
      } catch {
        // Isolate listener errors
      }
    }
  }

  deps.notifyTurnFinished({
    sessionId: acc.sessionId,
    turnId: acc.turnId,
    status: (status === "error" ? "failed" : status) as "completed" | "failed" | "cancelled",
  });

  // Asynchronously retain completed turn into remote Hindsight (fire-and-forget, async: true)
  if (status === "completed") {
    const ltm = deps.getLongTermMemoryService?.() ?? null;
    const finalAssistantText = (acc.totalTextContent || acc.textContent || "").trim();
    const rawUserText = (acc.userPromptText ?? "").trim();
    if (ltm && (rawUserText || finalAssistantText)) {
      ltm.retainTurnAsync({
        sessionId: acc.sessionId,
        turnId: acc.turnId,
        userText: rawUserText,
        assistantText: finalAssistantText,
        overrideBotId: acc.speakerBotId ?? undefined,
      });
    }
  }

  // Fire deterministic Stop lifecycle hooks asynchronously after turn settlement
  void runLifecycleHooks(
    {
      event: "Stop",
      sessionId: acc.sessionId,
      projectPath: acc.projectPath,
      status,
      stopReason,
    },
    {
      onUntrustedSkipped: (info) => deps.notifyUntrustedProjectHooks(acc.sessionId, info),
      onLog: (level, message) => deps.logger?.log("main", level, message),
    },
  ).catch(() => {});

  // Asynchronously refine first-turn placeholder title via lightweight isolated LLM call
  if (
    status === "completed" &&
    acc.autoTitleSeed &&
    (acc.totalTextContent || acc.textContent).trim().length > 0
  ) {
    void deps.refineAutoTitleAsync(acc).catch(() => {});
  }

  // Settle any lingering `in_progress` session todos in the background so TaskDock never stays spinning after idle
  void deps.host
    .call("todo.list", { sessionId: acc.sessionId })
    .then(async (existingTodos) => {
      const settled = settleTodosOnTurnEnd(existingTodos, status);
      if (!settled) return;
      await deps.host.call("todo.replace", { sessionId: acc.sessionId, todos: settled });
      deps.emitEvent({ type: "todos_updated", sessionId: acc.sessionId });
    })
    .catch(() => {});

  if (acc.hasFileSystemMutation && acc.projectPath) {
    const capturedProjectPath = acc.projectPath;
    void (async () => {
      try {
        const resolvedPreTreeOid =
          acc.preTreeOid ??
          (acc.preTreeOidPromise ? await acc.preTreeOidPromise.catch(() => null) : null);
        if (!resolvedPreTreeOid) return;
        const res = await deps.host.call("review.capturePostTurn", {
          sessionId: acc.sessionId,
          turnId: acc.turnId,
          projectPath: capturedProjectPath,
          preTreeOid: resolvedPreTreeOid,
        });
        if (res.snapshots.length > 0) {
          deps.emitEvent({ type: "artifacts_updated", sessionId: acc.sessionId });
        }
      } catch {
        // non-fatal background review snapshot
      }
    })();
  }

  // Update Plan execution state if this turn executed an approved plan
  if (acc.planApprovalId) {
    const nextExec = status === "completed" ? "completed" : "interrupted";
    await deps.host
      .call("plan.updateExecutionState", { id: acc.planApprovalId, executionState: nextExec })
      .catch(() => {});
    deps.emitEvent({ type: "plan_updated", sessionId: acc.sessionId });
  }

  // Record structured ModeRun round & budget accounting, then transition out of "running"
  if (acc.modeRunId) {
    const existingModeRun = await deps.host
      .call("modeRun.get", { sessionId: acc.sessionId })
      .catch(() => null);
    const isAlreadyTerminalOrUserPaused =
      existingModeRun?.state === "completed" ||
      existingModeRun?.state === "stopped" ||
      existingModeRun?.state === "failed" ||
      (status === "cancelled" && existingModeRun?.state === "paused");

    if (!isAlreadyTerminalOrUserPaused) {
      const deltaTokens = totalInputTokens + finalOutputTokens + finalThinkingTokens;
      const toolEntries = [...acc.toolStates.values()];
      const nextStageId = inferModeRunStage({
        toolTitles: toolEntries.map((t) => t.payload.title),
        toolKinds: toolEntries.map((t) => t.payload.kind),
        status,
        assistantText: acc.textContent || acc.totalTextContent,
      });
      const recorded = await deps.host
        .call("modeRun.recordRound", { id: acc.modeRunId, deltaTokens, stageId: nextStageId })
        .catch(() => null);
      const nextAction = resolvePostTurnModeRunAction({
        status,
        assistantText: acc.textContent || acc.totalTextContent,
        currentState: recorded?.state ?? existingModeRun?.state,
      });
      if (nextAction === "finish") {
        await deps.host
          .call("modeRun.finish", {
            id: acc.modeRunId,
            completionReport: {
              summary: `Completed after ${recorded?.roundsCompleted ?? 1} round(s), ${(recorded?.tokensUsed ?? deltaTokens).toLocaleString()} tokens.`,
              roundsCompleted: recorded?.roundsCompleted ?? 1,
              tokensUsed: recorded?.tokensUsed ?? deltaTokens,
            },
          })
          .catch(() => {});
      } else if (nextAction === "stop") {
        await deps.host.call("modeRun.stop", { id: acc.modeRunId }).catch(() => {});
      } else if (nextAction === "pause") {
        await deps.host
          .call("modeRun.pause", {
            id: acc.modeRunId,
            waitReason: status === "error" ? "turn_error" : "waiting_user",
          })
          .catch(() => {});
      }
    }
    deps.emitEvent({ type: "mode_run_updated", sessionId: acc.sessionId });
  }

  // If this was a Plan mode turn that produced a plan, create a pending PlanApproval
  if (acc.isPlanTurn && status === "completed" && acc.textContent.trim().length > 0) {
    await deps.host
      .call("plan.createPending", {
        sessionId: acc.sessionId,
        turnId: acc.turnId,
        title: "Implementation Plan",
        planMarkdown: acc.textContent,
      })
      .catch(() => {});
    deps.emitEvent({ type: "plan_updated", sessionId: acc.sessionId });
  }

  // Notify any background waiters (e.g., SchedulerService) that this turn has finalized
  const waiters = deps.turnCompletionWaiters.get(acc.turnId);
  if (waiters) {
    deps.turnCompletionWaiters.delete(acc.turnId);
    for (const resolve of waiters) {
      resolve({ status, error: errorMessage });
    }
  }

  if (deps.onNotify && (status === "completed" || status === "error")) {
    const [sess, cfg] = await Promise.all([
      deps.host.call("session.get", { id: acc.sessionId }).catch(() => null),
      deps.getConfig().catch(() => null),
    ]);
    const isZh = (cfg?.locale ?? deps.getCachedConfig()?.locale ?? "zh-CN") === "zh-CN";
    const sessTitle = sess?.title ?? (isZh ? "AGY 会话" : "AGY Session");
    if (status === "error") {
      deps.onNotify({
        kind: "turn_error",
        title: isZh ? `执行失败 · ${sessTitle}` : `Turn failed · ${sessTitle}`,
        body: (
          errorMessage ??
          (isZh ? "智能体执行过程中发生错误。" : "An error occurred during agent execution.")
        ).slice(0, 180),
        sessionId: acc.sessionId,
        alwaysRecord: true,
      });
    } else {
      const preview = (acc.totalTextContent || acc.textContent).trim();
      deps.onNotify({
        kind: "turn_completed",
        title: isZh ? `已完成 · ${sessTitle}` : `Completed · ${sessTitle}`,
        body: preview || (isZh ? "本轮回复已完成。" : "Agent turn finished."),
        sessionId: acc.sessionId,
        alwaysRecord: Boolean(sess?.isScheduled || sess?.parentSessionId),
      });
    }
  }

  // Drain queued prompts for this session
  const queue = deps.promptQueues.get(acc.sessionId);
  if (queue && queue.length > 0 && (status !== "cancelled" || acc.preserveQueueOnCancel)) {
    const [next, ...rest] = queue;
    if (rest.length === 0) {
      deps.promptQueues.delete(acc.sessionId);
    } else {
      deps.promptQueues.set(acc.sessionId, rest);
    }
    deps.emitEvent({ type: "queue_updated", sessionId: acc.sessionId, queue: rest });
    if (next) {
      void deps.executeTurn({
        sessionId: acc.sessionId,
        text: next.text,
        attachments: next.attachments,
      });
      return;
    }
  }

  deps.onTurnSettled?.({
    sessionId: acc.sessionId,
    turnId: acc.turnId,
    status,
    replyPreview: (acc.totalTextContent || acc.textContent).trim(),
    error: errorMessage,
  });
}
