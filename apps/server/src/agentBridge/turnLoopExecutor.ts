import type { AcpMcpServerInput, AcpSessionRuntime } from "@agy-desktop/antigravity-acp";
import type {
  AcpNormalizedEvent,
  AgentBackendConfig,
  AppConfig,
  AttachmentInput,
  AuthProfile,
  Session,
} from "@agy-desktop/shared";
import {
  MAX_ORCHESTRATOR_HANDOFFS,
  MAX_TURN_AUTO_RECOVERIES,
  ORCHESTRATOR_REVIEW_CADENCE_CALLS,
} from "../agent/constants.ts";
import {
  buildToolFailureRecoveryPrompt,
  resolveAutomaticOrchestratorHandoff,
} from "../agent/orchestratorHelpers.ts";
import type { TurnAccumulator } from "../agent/types.ts";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { RustHostClient } from "../hostClient.ts";
import {
  buildOrchestratorExecutionPrompt,
  buildOrchestratorPlanningDirective,
} from "../promptContext.ts";

export type PromptTurnFailure = {
  kind: string;
  message: string;
};

export type PromptTurnResult = {
  stopReason: string;
  turnFailure?: PromptTurnFailure | null;
};

export async function emitOrchestratorPhaseNotice(
  host: RustHostClient,
  acc: TurnAccumulator,
  plainLine: string,
): Promise<void> {
  await host
    .call("transcript.appendBlock", {
      sessionId: acc.sessionId,
      turnId: acc.turnId,
      role: "system",
      kind: "text",
      payload: { text: plainLine },
    })
    .catch(() => {});
}

export async function snapshotAndResetStageTokens(acc: TurnAccumulator): Promise<void> {
  await acc.persistChain.catch(() => {});
  acc.accumulatedInputTokens += acc.inputTokens;
  acc.accumulatedOutputTokens += acc.outputTokens;
  acc.accumulatedThinkingTokens += acc.thinkingTokens;
  acc.accumulatedCachedReadTokens += acc.cachedReadTokens;
  acc.accumulatedActiveDecodeMs += acc.activeDecodeMs;
  acc.inputTokens = 0;
  acc.outputTokens = 0;
  acc.thinkingTokens = 0;
  acc.cachedReadTokens = 0;
  acc.activeDecodeMs = 0;
  acc.hasStageTurnUsageReport = false;
}

export async function dispatchPromptAndWaitWithSteers<
  TFailure = unknown,
  TResult extends { stopReason: string; turnFailure?: TFailure | null } = {
    stopReason: string;
    turnFailure?: TFailure | null;
  },
>(
  acc: TurnAccumulator,
  runtime: {
    sendPrompt(turnId: string, text: string, attachments?: AttachmentInput[]): Promise<TResult>;
  },
  turnId: string,
  promptText: string,
  attachments: AttachmentInput[] = [],
): Promise<TResult> {
  let res = await runtime.sendPrompt(turnId, promptText, attachments);
  while (acc.pendingSteerPromises.length > 0 && !acc.cancelled && !acc.finalized) {
    const batch = acc.pendingSteerPromises.splice(0, acc.pendingSteerPromises.length);
    const steerResults = await Promise.all(batch);
    const lastSteer = steerResults[steerResults.length - 1];
    if (lastSteer && !lastSteer.failed && lastSteer.stopReason) {
      res = {
        ...res,
        stopReason: lastSteer.stopReason,
      };
    }
  }
  return res;
}

export interface TurnLoopExecutorParams {
  acc: TurnAccumulator;
  session: Session;
  sessionBackend: AgentBackendConfig;
  turnId: string;
  initialRuntime: AcpSessionRuntime;
  initialResult: PromptTurnResult;
  initialLastStageHadText: boolean;
  workingText: string;
  effectiveCompactionSummary: string | null;
  cwd: string;
  effectiveAdditionalDirs: string[];
  mcpServers: AcpMcpServerInput[];
  systemPromptAppend: string | null;
  cfg: AppConfig;
  activeProfile: AuthProfile | null;
  resolvedAgyPath: string | null;
  effectiveWorkspacePath: string | null;
  host: RustHostClient;
  logger?: DiagnosticsLogger;
  emitEvent: (event: AcpNormalizedEvent) => void;
  sealActiveThinkingSegment: (acc: TurnAccumulator) => Promise<void>;
  sealActiveTextSegment: (acc: TurnAccumulator) => Promise<void>;
  ensureOrchestratorRoleRuntime: (params: {
    sessionId: string;
    sessionBackendId: string;
    targetBackend: AgentBackendConfig;
    cwd: string;
    additionalDirs: string[];
    mcpServers: AcpMcpServerInput[];
    systemPromptAppend: string | null;
    cfg: AppConfig;
    activeProfile: AuthProfile | null;
    resolvedAgyPath: string | null;
    effectiveWorkspacePath: string | null;
  }) => Promise<AcpSessionRuntime>;
  hasPendingSyncChildren?: (parentSessionId: string) => boolean;
  awaitPendingSyncChildren?: (
    parentSessionId: string,
    options?: { isCancelled?: () => boolean },
  ) => Promise<{ count: number; summaryPrompt: string } | null>;
}

/**
 * Unified Plan-and-Execute + Tool-Failure Auto-Recovery + Fan-In Barrier loop
 * executed inside the same turn & context.
 */
export async function runTurnExecutionLoop(
  params: TurnLoopExecutorParams,
): Promise<{ res: PromptTurnResult; lastStageHadText: boolean; exitedEarly: boolean }> {
  const {
    acc,
    session,
    sessionBackend,
    turnId,
    workingText,
    effectiveCompactionSummary,
    cwd,
    effectiveAdditionalDirs,
    mcpServers,
    systemPromptAppend,
    cfg,
    activeProfile,
    resolvedAgyPath,
    effectiveWorkspacePath,
    host,
    logger,
    emitEvent,
    sealActiveThinkingSegment,
    sealActiveTextSegment,
    ensureOrchestratorRoleRuntime,
    hasPendingSyncChildren,
    awaitPendingSyncChildren,
  } = params;

  const isZhLocale = (cfg.locale ?? "zh-CN") === "zh-CN";
  let runtime = params.initialRuntime;
  let res = params.initialResult;
  let lastStageHadText = params.initialLastStageHadText;

  const MAX_SYNC_BARRIER_PASSES = 3;
  let barrierPass = 0;

  while (!acc.cancelled && !acc.finalized) {
    if (
      res.turnFailure &&
      !acc.cancelled &&
      (!lastStageHadText || res.turnFailure.kind === "quota_exhausted")
    ) {
      break;
    }

    // Branch A: Orchestrator Planner <-> Executor handoffs
    if (acc.orchestratorState) {
      const st = acc.orchestratorState;
      let pending = st.pendingHandoff;
      st.pendingHandoff = null;

      if (!pending) {
        pending = resolveAutomaticOrchestratorHandoff({
          phase: st.phase,
          handoffCount: st.handoffCount,
          maxHandoffs: MAX_ORCHESTRATOR_HANDOFFS,
          userSteeredDuringExec: st.userSteeredDuringExec,
          reviewDueTriggered: st.reviewDueTriggered,
          lastStageHadText,
          hasTurnFailure: Boolean(res.turnFailure),
          locale: cfg.locale,
        });
      }

      if (
        !pending &&
        st.phase === "planning" &&
        st.planReadOnlyBlocked &&
        !lastStageHadText &&
        !res.turnFailure &&
        st.planReadOnlyRecoveryCount < 1
      ) {
        st.planReadOnlyBlocked = false;
        st.planReadOnlyRecoveryCount += 1;
        const recoveryPrompt = isZhLocale
          ? "[规划阶段只读锁恢复]\n你刚才调用的写入/编辑/桌面操作工具因规划阶段只读锁被系统拦截。请勿在规划阶段直接修改文件，请立即调用 `orchestrator_exit_plan({ plan })` 将具体修改方案移交 Executor 执行（若纯属无需改动的问答，请直接回复用户）。"
          : "[PLANNER READ-ONLY RECOVERY]\nYour previous mutating tool call was blocked by the Planner read-only lock. Do not edit files in the Planner phase; call `orchestrator_exit_plan({ plan })` now to hand off edits to the Executor (or answer the user directly if no edits are needed).";
        const textLenBeforeStage = acc.totalTextContent.length;
        res = await dispatchPromptAndWaitWithSteers(acc, runtime, turnId, recoveryPrompt, []);
        if (acc.finalized) {
          return { res, lastStageHadText, exitedEarly: true };
        }
        await acc.persistChain.catch(() => {});
        lastStageHadText =
          acc.totalTextContent.length > textLenBeforeStage || acc.textContent.trim().length > 0;
        continue;
      }

      if (pending && st.handoffCount < MAX_ORCHESTRATOR_HANDOFFS) {
        st.handoffCount += 1;
        await snapshotAndResetStageTokens(acc);
        await sealActiveThinkingSegment(acc);
        await sealActiveTextSegment(acc);

        let nextPromptText = "";
        if (pending.type === "exit_plan") {
          const noticeText = isZhLocale
            ? `⚡ 规划完成，交棒执行：${st.pair.planner.label} → ${st.pair.executor.label}`
            : `⚡ Plan ready — handing off to Executor: ${st.pair.planner.label} → ${st.pair.executor.label}`;
          await emitOrchestratorPhaseNotice(host, acc, noticeText);

          if (st.executorBackend.id !== st.activeBackendId) {
            let nextRuntime = st.roleRuntimes.get(st.executorBackend.id);
            if (!nextRuntime?.isRunning) {
              nextRuntime = await ensureOrchestratorRoleRuntime({
                sessionId: session.id,
                sessionBackendId: sessionBackend.id,
                targetBackend: st.executorBackend,
                cwd,
                additionalDirs: effectiveAdditionalDirs,
                mcpServers,
                systemPromptAppend,
                cfg,
                activeProfile,
                resolvedAgyPath,
                effectiveWorkspacePath,
              });
              st.roleRuntimes.set(st.executorBackend.id, nextRuntime);
            }
            runtime = nextRuntime;
            st.activeBackendId = st.executorBackend.id;
          }

          if (
            st.pair.executor.modelId &&
            st.pair.executor.modelId.trim().length > 0 &&
            st.pair.executor.modelId !== runtime.currentModel
          ) {
            await runtime.setModel(st.pair.executor.modelId).catch(() => {});
          }
          if (
            st.pair.executor.thoughtLevel &&
            st.pair.executor.thoughtLevel !== runtime.currentThought
          ) {
            await runtime.setThoughtLevel(st.pair.executor.thoughtLevel).catch(() => {});
          }
          st.phase = "executing";
          st.execToolCallsSinceReview = 0;
          st.reviewDueTriggered = false;
          st.userSteeredDuringExec = false;
          st.planReadOnlyBlocked = false;
          acc.modelId =
            runtime.currentModel ?? (st.pair.executor.modelId || st.executorBackend.label);

          emitEvent({
            type: "runtime_status",
            sessionId: session.id,
            status: "waiting_model",
            message: isZhLocale
              ? `执行阶段 · ${st.pair.executor.label}`
              : `Executing · ${st.pair.executor.label}`,
          });
          nextPromptText = buildOrchestratorExecutionPrompt({
            plan: pending.plan,
            plannerLabel: st.pair.planner.label,
            executorLabel: st.pair.executor.label,
            locale: cfg.locale,
            reviewCadenceCalls: ORCHESTRATOR_REVIEW_CADENCE_CALLS,
          });
          if (!st.initializedBackends.has(st.executorBackend.id)) {
            st.initializedBackends.add(st.executorBackend.id);
            const contextHeader = isZhLocale
              ? `[跨后端上下文接力]\n用户原始请求：${workingText}${
                  effectiveCompactionSummary
                    ? `\n前序会话摘要：${effectiveCompactionSummary.slice(0, 1500)}`
                    : ""
                }\n\n---\n\n`
              : `[CROSS-BACKEND HANDOFF CONTEXT]\nOriginal user request: ${workingText}${
                  effectiveCompactionSummary
                    ? `\nPrior session summary: ${effectiveCompactionSummary.slice(0, 1500)}`
                    : ""
                }\n\n---\n\n`;
            nextPromptText = `${contextHeader}${nextPromptText}`;
          }
        } else {
          const noticeText = isZhLocale
            ? `🔄 交回规划复核：${st.pair.executor.label} → ${st.pair.planner.label}`
            : `🔄 Returning to Planner for review: ${st.pair.executor.label} → ${st.pair.planner.label}`;
          await emitOrchestratorPhaseNotice(host, acc, noticeText);

          if (st.plannerBackend.id !== st.activeBackendId) {
            let nextRuntime = st.roleRuntimes.get(st.plannerBackend.id);
            if (!nextRuntime?.isRunning) {
              nextRuntime = await ensureOrchestratorRoleRuntime({
                sessionId: session.id,
                sessionBackendId: sessionBackend.id,
                targetBackend: st.plannerBackend,
                cwd,
                additionalDirs: effectiveAdditionalDirs,
                mcpServers,
                systemPromptAppend,
                cfg,
                activeProfile,
                resolvedAgyPath,
                effectiveWorkspacePath,
              });
              st.roleRuntimes.set(st.plannerBackend.id, nextRuntime);
            }
            runtime = nextRuntime;
            st.activeBackendId = st.plannerBackend.id;
          }

          if (
            st.pair.planner.modelId &&
            st.pair.planner.modelId.trim().length > 0 &&
            st.pair.planner.modelId !== runtime.currentModel
          ) {
            await runtime.setModel(st.pair.planner.modelId).catch(() => {});
          }
          if (
            st.pair.planner.thoughtLevel &&
            st.pair.planner.thoughtLevel !== runtime.currentThought
          ) {
            await runtime.setThoughtLevel(st.pair.planner.thoughtLevel).catch(() => {});
          }
          const hadUserSteer = st.userSteeredDuringExec;
          st.phase = "planning";
          st.execToolCallsSinceReview = 0;
          st.reviewDueTriggered = false;
          st.userSteeredDuringExec = false;
          st.planReadOnlyBlocked = false;
          acc.modelId =
            runtime.currentModel ?? (st.pair.planner.modelId || st.plannerBackend.label);

          emitEvent({
            type: "runtime_status",
            sessionId: session.id,
            status: "waiting_model",
            message: isZhLocale
              ? `复核规划 · ${st.pair.planner.label}`
              : `Plan Review · ${st.pair.planner.label}`,
          });
          nextPromptText = buildOrchestratorPlanningDirective({
            plannerLabel: st.pair.planner.label,
            executorLabel: st.pair.executor.label,
            locale: cfg.locale,
            isReview: true,
            reviewReason: pending.reason,
            userSteered: hadUserSteer,
          });
          if (!st.initializedBackends.has(st.plannerBackend.id)) {
            st.initializedBackends.add(st.plannerBackend.id);
            const contextHeader = isZhLocale
              ? `[跨后端上下文接力]\n用户原始请求：${workingText}${
                  effectiveCompactionSummary
                    ? `\n前序会话摘要：${effectiveCompactionSummary.slice(0, 1500)}`
                    : ""
                }\n\n---\n\n`
              : `[CROSS-BACKEND HANDOFF CONTEXT]\nOriginal user request: ${workingText}${
                  effectiveCompactionSummary
                    ? `\nPrior session summary: ${effectiveCompactionSummary.slice(0, 1500)}`
                    : ""
                }\n\n---\n\n`;
            nextPromptText = `${contextHeader}${nextPromptText}`;
          }
        }

        if (acc.cancelled || acc.finalized) break;
        const textLenBeforeStage = acc.totalTextContent.length;
        res = await dispatchPromptAndWaitWithSteers(acc, runtime, turnId, nextPromptText, []);
        if (acc.finalized) {
          return { res, lastStageHadText, exitedEarly: true };
        }
        await acc.persistChain.catch(() => {});
        lastStageHadText =
          acc.totalTextContent.length > textLenBeforeStage || acc.textContent.trim().length > 0;
        continue;
      }
    }

    // Branch A2: Universal recovery when upstream ACP terminates a stage without any
    // assistant text right after a policy denial, user denial, or tool execution failure.
    if (
      !res.turnFailure &&
      !lastStageHadText &&
      acc.autoRecoveryCount < MAX_TURN_AUTO_RECOVERIES &&
      (acc.policyDeniedTools.length > 0 ||
        acc.userDeniedTools.length > 0 ||
        acc.failedToolsInStage.length > 0)
    ) {
      const recoveryPrompt = buildToolFailureRecoveryPrompt({
        policyDeniedTools: acc.policyDeniedTools.splice(0),
        userDeniedTools: acc.userDeniedTools.splice(0),
        failedTools: acc.failedToolsInStage.splice(0),
        isPlanTurn: acc.isPlanTurn,
        isWorkerSession: Boolean(session.parentSessionId),
        locale: cfg.locale,
      });
      if (recoveryPrompt) {
        acc.autoRecoveryCount += 1;
        await snapshotAndResetStageTokens(acc);
        await sealActiveThinkingSegment(acc);
        await sealActiveTextSegment(acc);
        logger?.log(
          "acp",
          "info",
          `Auto-recovering turn=${turnId} session=${session.id} after tool denial/failure without assistant reply (attempt=${acc.autoRecoveryCount}/${MAX_TURN_AUTO_RECOVERIES}, prevStopReason=${res.stopReason})`,
        );
        emitEvent({
          type: "runtime_status",
          sessionId: session.id,
          status: "waiting_model",
          message: isZhLocale
            ? "部分工具执行受限或失败，正在自动切换方案继续..."
            : "Tool execution was blocked or failed; automatically continuing with fallback...",
        });
        const textLenBeforeStage = acc.totalTextContent.length;
        res = await dispatchPromptAndWaitWithSteers(acc, runtime, turnId, recoveryPrompt, []);
        if (acc.finalized) {
          return { res, lastStageHadText, exitedEarly: true };
        }
        await acc.persistChain.catch(() => {});
        lastStageHadText =
          acc.totalTextContent.length > textLenBeforeStage || acc.textContent.trim().length > 0;
        continue;
      }
    }

    // Branch B: Engine-level Fan-In Barrier Gate for synchronous delegated children
    if (
      barrierPass < MAX_SYNC_BARRIER_PASSES &&
      awaitPendingSyncChildren &&
      res.stopReason === "end_turn"
    ) {
      if (hasPendingSyncChildren?.(acc.sessionId)) {
        emitEvent({
          type: "runtime_status",
          sessionId: session.id,
          status: "waiting_model",
          message: "正在等待全部子智能体执行完成并统一汇总...",
        });
      }
      const barrier = await awaitPendingSyncChildren(acc.sessionId, {
        isCancelled: () => Boolean(acc.cancelled || acc.finalized),
      });
      if (!barrier || acc.cancelled || acc.finalized) {
        break;
      }
      barrierPass += 1;
      await snapshotAndResetStageTokens(acc);
      await sealActiveThinkingSegment(acc);
      await sealActiveTextSegment(acc);
      emitEvent({
        type: "runtime_status",
        sessionId: session.id,
        status: "waiting_model",
        message: `全部 ${barrier.count} 个子智能体已返回，正在综合生成最终结论...`,
      });
      const textLenBeforeStage = acc.totalTextContent.length;
      res = await dispatchPromptAndWaitWithSteers(acc, runtime, turnId, barrier.summaryPrompt, []);
      if (acc.finalized) {
        return { res, lastStageHadText, exitedEarly: true };
      }
      await acc.persistChain.catch(() => {});
      lastStageHadText =
        acc.totalTextContent.length > textLenBeforeStage || acc.textContent.trim().length > 0;
      continue;
    }

    break;
  }

  return { res, lastStageHadText, exitedEarly: false };
}
