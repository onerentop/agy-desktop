import { type AcpSessionRuntime, normalizeRelativeReadPath } from "@agy-desktop/antigravity-acp";
import {
  type AcpNormalizedEvent,
  type AgentBackendKind,
  type AppConfig,
  isCloudOrchestratorModel,
  isVisualRenderToolCall,
  mergeNormalizedModelCatalog,
  type NotificationKind,
  type PendingAskRequest,
  type PendingPermissionRequest,
  type ThoughtLevelOption,
  type ToolImageSource,
} from "@agy-desktop/shared";
import { evaluateSubagentToolPolicy } from "../builtinSubagents.ts";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { RustHostClient } from "../hostClient.ts";
import { runLifecycleHooks } from "../lifecycleHooksService.ts";
import { sharedCamelProvenanceGuard } from "../security/camelProvenanceGuard.ts";
import { sharedOutboundSecretGuard } from "../security/outboundSecretGuard.ts";
import { sharedTurnTaintTracker } from "../security/taintGuard.ts";
import { sharedAgentLoopDiagnostics } from "../telemetry/agentLoopDiagnostics.ts";
import {
  MAX_ORCHESTRATOR_HANDOFFS,
  ORCHESTRATOR_REVIEW_CADENCE_CALLS,
  PRE_TURN_SNAPSHOT_WAIT_MS,
} from "./constants.ts";
import {
  isOrchestratorHandoffToolCall,
  isOrchestratorPlanBlockedTool,
} from "./orchestratorHelpers.ts";
import {
  applyTurnPermissionOverride,
  applyUsageUpdatedToTurnAccumulator,
  isMutatingToolCall,
  isSafeReadOnlyApproval,
} from "./toolPolicies.ts";
import type {
  PendingAskEntry,
  PendingPermissionEntry,
  TurnAccumulator,
  TurnToolState,
} from "./types.ts";

export interface StreamPersistenceContext {
  readonly host: RustHostClient;
  readonly logger?: DiagnosticsLogger;
  readonly activeTurns: Map<string, TurnAccumulator>;
  readonly pendingPermissions: Map<string, PendingPermissionEntry>;
  readonly pendingAsks: Map<string, PendingAskEntry>;
  readonly probeGraceWaiters: Map<string, () => void>;
  readonly onNotify?: (input: {
    kind: NotificationKind;
    title: string;
    body: string;
    sessionId?: string | null;
    alwaysRecord?: boolean;
  }) => void;
  getCachedConfig: () => AppConfig | null;
  emitEvent: (event: AcpNormalizedEvent) => void;
  updateConfig: (patch: Partial<AppConfig>) => Promise<AppConfig>;
  getActiveTurnRuntime: (sessionId: string) => AcpSessionRuntime | undefined;
  approveToolImagesFromToolCall: (tool: ToolImageSource, workspacePath?: string | null) => void;
  recordRateLimitHit: (
    modelId: string | null | undefined,
    retryAttempt: number,
    message?: string,
    backendId?: string,
  ) => void;
  recordLearnedBackendModelOptions: (
    backendId: string,
    modelId: string | null | undefined,
    thoughtLevels: readonly ThoughtLevelOption[],
  ) => void;
  notifyUntrustedProjectHooks: (
    sessionId: string,
    info: { projectPath: string; filePath: string; sha256: string },
  ) => void;
  emitPermissionRequest: (request: PendingPermissionRequest) => void;
}

export class StreamPersistenceService {
  private readonly ctx: StreamPersistenceContext;

  constructor(ctx: StreamPersistenceContext) {
    this.ctx = ctx;
  }

  recordRenderedVisual(
    sessionId: string,
    visualRender: { visualId: string; title: string; height: number },
  ): void {
    const acc = this.ctx.activeTurns.get(sessionId);
    if (!acc || acc.finalized) return;
    const outputJson = JSON.stringify({ ok: true, visualRender });

    const applyToExisting = async (): Promise<boolean> => {
      const candidates = [...acc.toolStates.values()].reverse();
      const target =
        candidates.find(
          (entry) =>
            !entry.payload.output &&
            isVisualRenderToolCall({
              toolCallId: entry.payload.toolCallId,
              title: entry.payload.title,
              kind: entry.payload.kind,
              rawInput: entry.payload.rawInput,
            }),
        ) ??
        candidates.find(
          (entry) =>
            !entry.payload.output &&
            typeof entry.payload.rawInput?.title === "string" &&
            entry.payload.rawInput.title.trim() === visualRender.title.trim(),
        );
      if (!target) return false;
      target.payload = {
        ...target.payload,
        status: "completed",
        output: outputJson,
      };
      await this.ctx.host
        .call("transcript.updateBlock", { id: target.blockId, payload: target.payload })
        .catch(() => {});
      this.ctx.emitEvent({
        type: "tool_call",
        sessionId: acc.sessionId,
        turnId: acc.turnId,
        toolCallId: target.payload.toolCallId,
        title: target.payload.title,
        kind: target.payload.kind,
        status: "completed",
        rawInput: target.payload.rawInput,
        output: outputJson,
        changedPaths: target.payload.changedPaths,
      });
      return true;
    };

    acc.persistChain = acc.persistChain
      .then(async () => {
        const applied = await applyToExisting();
        if (!applied) {
          if (!acc.pendingVisualOutputs) acc.pendingVisualOutputs = [];
          acc.pendingVisualOutputs.push({ title: visualRender.title, output: outputJson });
        }
      })
      .catch(() => {});
  }

  makeCallbacks(
    allowedRoots: string[] = [],
    options?: { backendId?: string; backendKind?: AgentBackendKind; isAuxiliarySlot?: boolean },
  ) {
    const backendKind = options?.backendKind ?? "antigravity";
    const backendId =
      options?.backendId?.trim() || (backendKind === "antigravity" ? "antigravity" : "");
    const isAuxiliarySlot = Boolean(options?.isAuxiliarySlot);
    return {
      onEvent: (event: AcpNormalizedEvent) => {
        // Hold `turn_completed` until finalizeTurn() finishes flushing blocks & `turn.finish` to SQLite,
        // but capture protocol-measured TTFT / activeDecodeMs even if the backend omitted PromptResponse.usage.
        if (event.type === "turn_completed") {
          const acc = this.ctx.activeTurns.get(event.sessionId);
          if (acc) {
            if (acc.ttftMs === null && typeof event.ttftMs === "number" && event.ttftMs >= 0) {
              acc.ttftMs = Math.round(event.ttftMs);
            }
            if (typeof event.activeDecodeMs === "number" && event.activeDecodeMs >= 0) {
              acc.activeDecodeMs = Math.max(acc.activeDecodeMs, Math.round(event.activeDecodeMs));
            }
          }
          return;
        }
        if (event.type === "config_options_updated") {
          if (isAuxiliarySlot) {
            return;
          }
          if (backendKind !== "antigravity" && !backendId) {
            return;
          }
        }
        if (event.type === "available_commands_updated" && isAuxiliarySlot) {
          return;
        }
        let outgoingEvent: AcpNormalizedEvent = event;
        if (event.type === "config_options_updated" && event.models.length > 0) {
          if (backendKind === "antigravity") {
            const mergedModels = mergeNormalizedModelCatalog(
              event.models,
              this.ctx.getCachedConfig()?.cachedModels ?? [],
            );
            const activeModelObj =
              mergedModels.find((m) => m.id === event.currentModelId) ?? event.currentModelId;
            outgoingEvent = {
              ...event,
              backendId: "antigravity",
              models: mergedModels,
              currentThoughtLevel: isCloudOrchestratorModel(activeModelObj)
                ? null
                : event.currentThoughtLevel,
            };
          } else {
            const prevBackendModels =
              this.ctx.getCachedConfig()?.cachedBackendModels?.[backendId] ?? [];
            const mergedModels = mergeNormalizedModelCatalog(event.models, prevBackendModels);
            const prevSig = prevBackendModels
              .map((m) => `${m.id}:${m.thoughtLevels.length}`)
              .join(",");
            const nextSig = mergedModels.map((m) => `${m.id}:${m.thoughtLevels.length}`).join(",");
            if (prevSig !== nextSig) {
              void this.ctx
                .updateConfig({
                  cachedBackendModels: {
                    ...(this.ctx.getCachedConfig()?.cachedBackendModels ?? {}),
                    [backendId]: mergedModels,
                  },
                })
                .catch(() => {});
            }
            const activeModel = mergedModels.find((m) => m.id === event.currentModelId);
            if (activeModel && activeModel.thoughtLevels.length > 0) {
              this.ctx.recordLearnedBackendModelOptions(
                backendId,
                activeModel.id,
                activeModel.thoughtLevels,
              );
            }
            if (event.models.length > 1) {
              this.ctx.probeGraceWaiters.get(event.sessionId)?.();
            }
            outgoingEvent = {
              ...event,
              backendId,
              models: mergedModels,
            };
          }
        }
        if (outgoingEvent.type === "runtime_status" && outgoingEvent.isRateLimit) {
          const activeModelId =
            outgoingEvent.modelId ??
            this.ctx.activeTurns.get(outgoingEvent.sessionId)?.modelId ??
            null;
          this.ctx.recordRateLimitHit(
            activeModelId,
            outgoingEvent.retryAttempt ?? 1,
            outgoingEvent.message,
            backendId || "antigravity",
          );
        }
        if (
          (outgoingEvent.type === "text_delta" || outgoingEvent.type === "thinking_delta") &&
          sharedOutboundSecretGuard.hasSessionMappings(outgoingEvent.sessionId)
        ) {
          const restoredDelta = sharedOutboundSecretGuard.rehydrateForSession(
            outgoingEvent.sessionId,
            outgoingEvent.delta,
          );
          if (restoredDelta !== outgoingEvent.delta) {
            outgoingEvent = { ...outgoingEvent, delta: restoredDelta };
          }
        }
        this.ctx.emitEvent(outgoingEvent);
        if (
          outgoingEvent.type === "text_delta" ||
          outgoingEvent.type === "thinking_delta" ||
          outgoingEvent.type === "tool_call" ||
          outgoingEvent.type === "usage_updated"
        ) {
          const acc = this.ctx.activeTurns.get(outgoingEvent.sessionId);
          if (acc) {
            acc.persistChain = acc.persistChain
              .then(() => this.persistStreamEvent(outgoingEvent, acc))
              .catch(() => {});
            return;
          }
        }
        void this.persistStreamEvent(outgoingEvent);
      },
      evaluatePermission: async (input: {
        sessionId: string;
        toolKind: string;
        toolTitle: string;
        rawInput?: Record<string, unknown>;
      }) => {
        const res = await this.ctx.host.call("permission.evaluate", input);
        const activeTurn = this.ctx.activeTurns.get(input.sessionId);
        const recordPolicyDeny = (toolKey: string, reason: string) => {
          if (activeTurn && activeTurn.policyDeniedTools.length < 8) {
            activeTurn.policyDeniedTools.push({
              toolKey,
              toolTitle: input.toolTitle,
              reason,
            });
          }
        };
        // Ensure pre-turn Git snapshot settled before allowing any mutating tool to touch files.
        // Because the snapshot launched before `session/prompt`, it has typically already finished
        // during LLM TTFT so this await costs ~0ms in the common case.
        if (
          activeTurn?.preTreeOidPromise &&
          !activeTurn.preTreeOid &&
          isMutatingToolCall(input.toolKind, input.toolTitle)
        ) {
          let snapTimer: ReturnType<typeof setTimeout> | null = null;
          await Promise.race([
            activeTurn.preTreeOidPromise,
            new Promise<null>((resolve) => {
              snapTimer = setTimeout(() => resolve(null), PRE_TURN_SNAPSHOT_WAIT_MS);
            }),
          ]).finally(() => {
            if (snapTimer) clearTimeout(snapTimer);
          });
        }
        const subagentPolicy = evaluateSubagentToolPolicy(
          input.toolKind,
          input.toolTitle,
          activeTurn?.activeSubagentTools ?? undefined,
        );
        if (subagentPolicy?.decision === "deny") {
          recordPolicyDeny(res.toolKey, subagentPolicy.reason);
          return {
            ...res,
            decision: "deny" as const,
            reason: subagentPolicy.reason,
          };
        }
        // Deterministic PreToolUse lifecycle hooks MUST execute BEFORE any subagent read-only
        // auto-allow short-circuit so user-configured security hooks (e.g. blocking `.env` reads)
        // cannot be bypassed by subagents.
        const preHookRes = await runLifecycleHooks(
          {
            event: "PreToolUse",
            sessionId: input.sessionId,
            projectPath: activeTurn?.projectPath ?? null,
            toolKind: input.toolKind,
            toolTitle: input.toolTitle,
            rawInput: input.rawInput,
          },
          {
            onUntrustedSkipped: (info) =>
              this.ctx.notifyUntrustedProjectHooks(input.sessionId, info),
            onLog: (level, message) => this.ctx.logger?.log("main", level, message),
          },
        ).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          this.ctx.logger?.log("main", "warn", `[Hook:PreToolUse] runner exception: ${msg}`);
          return { blocked: false, reason: undefined, executed: [] };
        });
        if (preHookRes.blocked) {
          const reason = preHookRes.reason || "Blocked by PreToolUse lifecycle hook";
          recordPolicyDeny(res.toolKey, reason);
          return {
            ...res,
            decision: "deny" as const,
            reason,
          };
        }
        const isHandoffTool =
          Boolean(activeTurn?.orchestratorState) &&
          isOrchestratorHandoffToolCall(input.toolKind, input.toolTitle, input.rawInput);
        if (isHandoffTool && res.decision !== "deny") {
          return {
            ...res,
            decision: "allow" as const,
            reason: "Orchestrator Plan-and-Execute phase handoff tool",
          };
        }
        if (
          activeTurn?.orchestratorState?.phase === "planning" &&
          isOrchestratorPlanBlockedTool(input.toolKind, input.toolTitle, input.rawInput)
        ) {
          activeTurn.orchestratorState.planReadOnlyBlocked = true;
          const reason =
            "Plan phase is read-only inside [PLAN-EXECUTE PROTOCOL]. Complete read-only inspection first, then call orchestrator_exit_plan(plan) to hand off edits to the Executor model.";
          recordPolicyDeny(res.toolKey, reason);
          return {
            ...res,
            decision: "deny" as const,
            reason,
          };
        }
        if (activeTurn?.orchestratorState?.phase === "executing" && !isHandoffTool) {
          const st = activeTurn.orchestratorState;
          st.execToolCallsSinceReview += 1;
          if (
            st.execToolCallsSinceReview > ORCHESTRATOR_REVIEW_CADENCE_CALLS &&
            !st.reviewDueTriggered &&
            st.handoffCount < MAX_ORCHESTRATOR_HANDOFFS - 1
          ) {
            st.reviewDueTriggered = true;
            const runtime = this.ctx.getActiveTurnRuntime(input.sessionId);
            if (runtime?.isRunning && runtime.canSteer) {
              const reviewSteerPrompt = `[plan review due] 已累计执行超过 ${ORCHESTRATOR_REVIEW_CADENCE_CALLS} 次工具调用。请在本批工具完成后检查进度：若计划步骤与校验均已全部完成，请直接向用户汇报最终结果；若仍有未完成步骤或阻塞，请立即调用 orchestrator_enter_plan({ reason }) 交回 Planner 复核。`;
              const steerPromise = runtime
                .sendPrompt(activeTurn.turnId, reviewSteerPrompt, [], { isSteer: true })
                .then((r) => ({ stopReason: r.stopReason, failed: false }))
                .catch(() => ({ stopReason: "error", failed: true }));
              activeTurn.pendingSteerPromises.push(steerPromise);
            }
          }
        }
        if (subagentPolicy && res.decision !== "deny") {
          // Subagent read-only auto-allow must never override an explicit host-level deny or PreToolUse block.
          return {
            ...res,
            decision: subagentPolicy.decision,
            reason: subagentPolicy.reason,
          };
        }
        const turnOverride = activeTurn?.overridePermissionMode;
        const effectivePerm = turnOverride ?? activeTurn?.effectivePermissionMode ?? null;
        const isSafeReadOnly = isSafeReadOnlyApproval(res);
        // Only explicit per-turn overrides (Bot ceiling / subagent / custom mode) may re-approve host
        // `ask` decisions; plain `auto` sessions keep Rust host-core as the single audited authority.
        let finalDecision = applyTurnPermissionOverride(res, turnOverride, input);

        const cachedCfg = this.ctx.getCachedConfig();
        const taintGuardEnabled = cachedCfg?.securityPrivacy?.taintGuardEnabled ?? true;

        // 1. Loop Stall Circuit Breaker: stop runaway identical unproductive tool calls early
        if (finalDecision.decision !== "deny") {
          const loopCheck = sharedAgentLoopDiagnostics.evaluatePreToolCircuitBreaker({
            sessionId: input.sessionId,
            toolKind: input.toolKind,
            toolTitle: input.toolTitle,
            rawInput: input.rawInput,
          });
          if (loopCheck.trip && loopCheck.reason) {
            finalDecision = {
              ...finalDecision,
              decision: "deny" as const,
              reason: loopCheck.reason,
            };
          }
        }

        // 2. CaMeL Data-Flow Provenance Policy: block/confirm untrusted external hosts in sink args
        if (finalDecision.decision !== "deny" && !isSafeReadOnly) {
          const camelEval = sharedCamelProvenanceGuard.evaluateCapabilityPolicy({
            sessionId: input.sessionId,
            enabled: taintGuardEnabled,
            permissionMode: effectivePerm,
            toolKind: input.toolKind,
            toolTitle: input.toolTitle,
            rawInput: input.rawInput,
          });
          if (camelEval.action === "deny" && camelEval.reason) {
            finalDecision = {
              ...finalDecision,
              decision: "deny" as const,
              reason: camelEval.reason,
            };
          } else if (
            camelEval.action === "ask" &&
            finalDecision.decision === "allow" &&
            camelEval.reason
          ) {
            finalDecision = {
              ...finalDecision,
              decision: "ask" as const,
              reason: camelEval.reason,
            };
          }
        }

        // 3. Session-level External Taint Downgrade
        if (finalDecision.decision === "allow" && !isSafeReadOnly) {
          const taintDowngrade = sharedTurnTaintTracker.evaluateDowngrade({
            sessionId: input.sessionId,
            enabled: taintGuardEnabled,
            permissionMode: effectivePerm,
            currentDecision: finalDecision.decision,
            toolKind: input.toolKind,
            toolTitle: input.toolTitle,
            rawInput: input.rawInput,
          });
          if (taintDowngrade.downgradeToAsk && taintDowngrade.reason) {
            finalDecision = {
              ...finalDecision,
              decision: "ask" as const,
              reason: taintDowngrade.reason,
            };
          }
        }

        if (finalDecision.decision === "deny") {
          recordPolicyDeny(finalDecision.toolKey, finalDecision.reason);
        }
        return finalDecision;
      },
      awaitUserPermission: async (request: PendingPermissionRequest) => {
        const active = this.ctx.activeTurns.get(request.sessionId);
        if (!active || active.cancelled || active.finalized) {
          return { decision: "deny" as const };
        }
        const isZh = (this.ctx.getCachedConfig()?.locale ?? "zh-CN") === "zh-CN";
        this.ctx.onNotify?.({
          kind: "permission_request",
          title: isZh ? "需要权限审批" : "Permission Required",
          body: `${request.toolTitle}${request.reason ? ` — ${request.reason}` : ""}`.slice(0, 180),
          sessionId: request.sessionId,
          alwaysRecord: true,
        });
        return await new Promise<{
          decision: "allow_once" | "allow_session" | "deny";
          optionId?: string;
        }>((resolve) => {
          const latest = this.ctx.activeTurns.get(request.sessionId);
          if (!latest || latest.cancelled || latest.finalized) {
            resolve({ decision: "deny" });
            return;
          }
          this.ctx.pendingPermissions.set(request.requestId, { request, resolve });
        });
      },
      awaitUserAsk: async (request: PendingAskRequest) => {
        const active = this.ctx.activeTurns.get(request.sessionId);
        if (!active || active.cancelled || active.finalized) {
          return { optionIds: [] };
        }
        const isZh = (this.ctx.getCachedConfig()?.locale ?? "zh-CN") === "zh-CN";
        this.ctx.onNotify?.({
          kind: "ask_question",
          title: request.title || (isZh ? "需要你的回复" : "Input Requested"),
          body: request.prompt.slice(0, 180),
          sessionId: request.sessionId,
          alwaysRecord: true,
        });
        return await new Promise<{ optionIds: string[]; customAnswer?: string }>((resolve) => {
          const latest = this.ctx.activeTurns.get(request.sessionId);
          if (!latest || latest.cancelled || latest.finalized) {
            resolve({ optionIds: [] });
            return;
          }
          this.ctx.pendingAsks.set(request.requestId, { request, resolve });
        });
      },
      readWorkspaceTextFile: async (input: {
        sessionId: string;
        cwd: string;
        filePath: string;
      }) => {
        if (allowedRoots.length === 0) {
          throw new Error("Access denied: session has no bound workspace roots");
        }
        for (const root of allowedRoots) {
          const rel = normalizeRelativeReadPath(root, input.filePath);
          if (rel !== null) {
            const res = await this.ctx.host.call("files.readText", {
              projectPath: root,
              relPath: rel,
            });
            return res.content;
          }
        }
        throw new Error("Access denied: path outside allowed workspace roots");
      },
    };
  }

  /**
   * Flushes and closes the currently open `thinking` transcript block so subsequent
   * `thinking_delta` chunks after a tool call start a new block in chronological order
   * (`thinking₁ → tool₁ → thinking₂ → tool₂`) instead of lumping all reasoning at the top.
   */
  async sealActiveThinkingSegment(acc: TurnAccumulator): Promise<void> {
    if (!acc.thinkingBlockId) return;
    const blockId = acc.thinkingBlockId;
    const content = acc.thinkingContent;
    acc.thinkingBlockId = null;
    acc.thinkingContent = "";
    if (content) {
      await this.ctx.host
        .call("transcript.updateBlock", {
          id: blockId,
          payload: { text: content },
        })
        .catch(() => {});
    }
  }

  /**
   * Flushes and closes the currently open assistant `text` transcript block so a mid-turn
   * steered user message can be inserted chronologically between pre-steer and post-steer replies.
   */
  async sealActiveTextSegment(acc: TurnAccumulator): Promise<void> {
    if (!acc.textBlockId) return;
    const blockId = acc.textBlockId;
    const rawContent = acc.textContent;
    const content = sharedOutboundSecretGuard.hasSessionMappings(acc.sessionId)
      ? sharedOutboundSecretGuard.rehydrateForSession(acc.sessionId, rawContent)
      : rawContent;
    acc.textBlockId = null;
    acc.textContent = "";
    if (content) {
      const payload: Record<string, unknown> = { text: content };
      if (acc.memoryAttribution && acc.memoryAttributionBlockId === blockId) {
        payload.memoryAttribution = acc.memoryAttribution;
      }
      if (acc.speakerBotId) {
        payload.speakerBotId = acc.speakerBotId;
        if (acc.speakerBotName) payload.speakerBotName = acc.speakerBotName;
      }
      await this.ctx.host
        .call("transcript.updateBlock", {
          id: blockId,
          payload,
        })
        .catch(() => {});
    }
  }

  async persistStreamEvent(event: AcpNormalizedEvent, boundAcc?: TurnAccumulator): Promise<void> {
    if (event.type === "text_delta") {
      const acc = boundAcc ?? this.ctx.activeTurns.get(event.sessionId);
      if (!acc) return;
      if (!acc.textBlockId) {
        await this.sealActiveThinkingSegment(acc);
      }
      acc.textContent += event.delta;
      acc.totalTextContent += event.delta;
      if (!acc.textBlockId) {
        const attachAttribution = Boolean(acc.memoryAttribution && !acc.memoryAttributionBlockId);
        const payload: Record<string, unknown> = { text: acc.textContent };
        if (attachAttribution) {
          payload.memoryAttribution = acc.memoryAttribution;
        }
        if (acc.speakerBotId) {
          payload.speakerBotId = acc.speakerBotId;
          if (acc.speakerBotName) payload.speakerBotName = acc.speakerBotName;
        }
        const block = await this.ctx.host
          .call("transcript.appendBlock", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            role: "assistant",
            kind: "text",
            payload,
          })
          .catch(() => null);
        if (block) {
          acc.textBlockId = block.id;
          if (attachAttribution) {
            acc.memoryAttributionBlockId = block.id;
          }
        }
      }
    } else if (event.type === "thinking_delta") {
      const acc = boundAcc ?? this.ctx.activeTurns.get(event.sessionId);
      if (!acc) return;
      if (!acc.thinkingBlockId && acc.textBlockId) {
        await this.sealActiveTextSegment(acc);
      }
      acc.thinkingContent += event.delta;
      acc.totalThinkingContent += event.delta;
      if (!acc.thinkingBlockId) {
        const block = await this.ctx.host
          .call("transcript.appendBlock", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            role: "assistant",
            kind: "thinking",
            payload: { text: acc.thinkingContent },
          })
          .catch(() => null);
        if (block) acc.thinkingBlockId = block.id;
      }
    } else if (event.type === "tool_call") {
      const acc = boundAcc ?? this.ctx.activeTurns.get(event.sessionId);
      if (!acc) return;
      const existing = acc.toolStates.get(event.toolCallId);
      if (!existing) {
        await this.sealActiveThinkingSegment(acc);
        await this.sealActiveTextSegment(acc);
      }
      const mergedPaths = new Set<string>([
        ...(existing?.payload.changedPaths ?? []),
        ...(event.changedPaths ?? []),
      ]);
      const nextTitle =
        event.title && event.title !== "Tool Call"
          ? event.title
          : (existing?.payload.title ?? event.title);
      const nextKind =
        event.kind && event.kind !== "other" ? event.kind : (existing?.payload.kind ?? event.kind);
      const mutating = isMutatingToolCall(nextKind, nextTitle);
      if (mutating) {
        acc.hasFileSystemMutation = true;
      }
      sharedTurnTaintTracker.observeToolCall(event.sessionId, nextKind, nextTitle, {
        rawInput: event.rawInput ?? existing?.payload.rawInput,
        isMutating: mutating,
      });
      let resolvedOutput = event.output ?? existing?.payload.output;
      let backfilledFromPending = false;
      if (
        !resolvedOutput &&
        acc.pendingVisualOutputs &&
        acc.pendingVisualOutputs.length > 0 &&
        isVisualRenderToolCall({
          toolCallId: event.toolCallId,
          title: nextTitle,
          kind: nextKind,
          rawInput: event.rawInput ?? existing?.payload.rawInput,
        })
      ) {
        const rawTitle =
          typeof (event.rawInput ?? existing?.payload.rawInput)?.title === "string"
            ? String((event.rawInput ?? existing?.payload.rawInput)?.title).trim()
            : "";
        const matchIdx = rawTitle
          ? acc.pendingVisualOutputs.findIndex((item) => item.title.trim() === rawTitle)
          : 0;
        const pickedIdx = Math.max(matchIdx, 0);
        const picked = acc.pendingVisualOutputs.splice(pickedIdx, 1)[0];
        if (picked) {
          resolvedOutput = picked.output;
          backfilledFromPending = true;
        }
      }
      const payload: TurnToolState["payload"] = {
        toolCallId: event.toolCallId,
        title: nextTitle,
        kind: nextKind,
        status: backfilledFromPending ? "completed" : event.status,
        rawInput: event.rawInput ?? existing?.payload.rawInput,
        output: resolvedOutput,
        changedPaths: mergedPaths.size > 0 ? [...mergedPaths] : undefined,
      };
      if (payload.status === "completed" || payload.status === "failed") {
        sharedCamelProvenanceGuard.ingestToolOutput({
          sessionId: acc.sessionId,
          toolKind: payload.kind,
          toolTitle: payload.title,
          rawInput: payload.rawInput,
          output: payload.output,
        });
        sharedAgentLoopDiagnostics.observeSettledToolCall({
          sessionId: acc.sessionId,
          toolCallId: payload.toolCallId,
          toolKind: payload.kind,
          toolTitle: payload.title,
          status: payload.status,
          rawInput: payload.rawInput,
          output: payload.output,
        });
      }
      if (payload.status === "failed" && acc.failedToolsInStage.length < 8) {
        acc.failedToolsInStage.push({
          toolTitle: payload.title,
          output: payload.output,
        });
      }
      if (payload.status !== "failed") {
        this.ctx.approveToolImagesFromToolCall(payload, acc.projectPath);
      }
      if (backfilledFromPending && resolvedOutput) {
        this.ctx.emitEvent({
          type: "tool_call",
          sessionId: acc.sessionId,
          turnId: acc.turnId,
          toolCallId: payload.toolCallId,
          title: payload.title,
          kind: payload.kind,
          status: payload.status,
          rawInput: payload.rawInput,
          output: resolvedOutput,
          changedPaths: payload.changedPaths,
        });
      }
      if (existing) {
        existing.payload = payload;
        await this.ctx.host
          .call("transcript.updateBlock", { id: existing.blockId, payload })
          .catch(() => {});
      } else {
        const block = await this.ctx.host
          .call("transcript.appendBlock", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            role: "assistant",
            kind: "tool_call",
            payload,
          })
          .catch(() => null);
        if (block) {
          acc.toolStates.set(event.toolCallId, { blockId: block.id, payload });
        }
      }
      const trackedTool = acc.toolStates.get(event.toolCallId);
      if (event.status === "completed" && trackedTool && !trackedTool.postHookFired) {
        trackedTool.postHookFired = true;
        void runLifecycleHooks(
          {
            event: "PostToolUse",
            sessionId: acc.sessionId,
            projectPath: acc.projectPath,
            toolKind: nextKind,
            toolTitle: nextTitle,
            rawInput: payload.rawInput,
            changedPaths: payload.changedPaths,
            status: event.status,
          },
          {
            onUntrustedSkipped: (info) => this.ctx.notifyUntrustedProjectHooks(acc.sessionId, info),
            onLog: (level, message) => this.ctx.logger?.log("main", level, message),
          },
        ).catch(() => {});
      }
      if (event.changedPaths && event.changedPaths.length > 0) {
        const kindAndTitle = `${nextKind} ${nextTitle}`.toLowerCase();
        const isCommandTool = nextKind.trim().toLowerCase() === "execute";
        const isReadOnlyTool =
          /\b(read|view|list|search|grep|find|glob|stat|inspect|cat|head|tail|outline|ls)\b/.test(
            kindAndTitle,
          ) &&
          !/\b(write|edit|patch|replace|create|delete|remove|move|rename|save)\b/.test(
            kindAndTitle,
          );
        if (!isReadOnlyTool && !isCommandTool) {
          const op = /delete|remove/i.test(nextKind)
            ? "deleted"
            : /create|write/i.test(nextKind)
              ? "created"
              : "modified";
          for (const p of event.changedPaths) {
            await this.ctx.host
              .call("artifacts.upsert", {
                sessionId: acc.sessionId,
                path: p,
                op,
                turnId: acc.turnId,
              })
              .catch(() => {});
          }
          this.ctx.emitEvent({ type: "artifacts_updated", sessionId: acc.sessionId });
        }
      }
    } else if (event.type === "todo_steps_updated") {
      const todos = event.steps.map((s) => ({
        content: s.title,
        status:
          s.status === "done"
            ? ("completed" as const)
            : s.status === "skipped" || s.status === "failed"
              ? ("cancelled" as const)
              : s.status === "in_progress"
                ? ("in_progress" as const)
                : ("pending" as const),
      }));
      await this.ctx.host
        .call("todo.replace", { sessionId: event.sessionId, todos })
        .catch(() => {});
      this.ctx.emitEvent({ type: "todos_updated", sessionId: event.sessionId });
    } else if (event.type === "usage_updated") {
      const acc = boundAcc ?? this.ctx.activeTurns.get(event.sessionId);
      if (!acc) return;
      applyUsageUpdatedToTurnAccumulator(acc, event);
    }
  }
}
