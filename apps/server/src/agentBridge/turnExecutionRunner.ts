import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import {
  type AcpAccountTier,
  type AcpMcpServerInput,
  type AcpRuntimeCoordinator,
  type AcpSessionPool,
  type AcpSessionRuntime,
  getBackendCapabilities,
  resolveAgyBinary,
  resolveBackendSpawnSpec,
} from "@agy-desktop/antigravity-acp";
import {
  type AcpNormalizedEvent,
  type AuthProfile,
  type CustomMode,
  type CustomSubagent,
  clampPermissionMode,
  isCustomOrchestratorModel,
  mergeNormalizedModelCatalog,
  type PermissionMode,
  type QueuedPromptItem,
  resolveBotPermissionCeiling,
  type SendPromptInput,
  type Session,
} from "@agy-desktop/shared";
import type { ContextCompactionService } from "../agent/contextCompaction.ts";
import type { ModelCatalogService } from "../agent/modelCatalog.ts";
import type { AgentQuotaService } from "../agent/quotaService.ts";
import type { StreamPersistenceService } from "../agent/streamPersistence.ts";
import { resolveEffectiveSubagentPermissionMode } from "../agent/toolPolicies.ts";
import type { PendingBackendHandoffEntry, TurnAccumulator } from "../agent/types.ts";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { ExtensionsService } from "../extensionsService.ts";
import type { RustHostClient } from "../hostClient.ts";
import { formatBotKnowledgeBlock, searchBotKnowledge } from "../memory/botKnowledgeService.ts";
import type { LongTermMemoryService } from "../memory/longTermMemoryService.ts";
import {
  deriveCleanAutoTitle,
  evaluateModeRunGate,
  parseInvokedSkill,
  parseInvokedSubagent,
  resolveGlobalSystemPrompt,
} from "../promptContext.ts";
import type { SecretStore } from "../secrets.ts";
import type { BackendConfigVault } from "./backendConfigVault.ts";
import {
  composeSessionSystemPromptAppend,
  dispatchMultiBotGroupPrompt,
  filterBuiltInMcpServersForBot,
  filterMcpServersForBot,
  filterSkillsForBot,
  resolveEffectiveBotSession,
} from "./botTurnHelpers.ts";
import type { RuntimePrewarmController } from "./runtimePrewarm.ts";
import type { ToolImageApprovalTracker } from "./toolImageApproval.ts";
import {
  dispatchPromptAndWaitWithSteers,
  type PromptTurnResult,
  runTurnExecutionLoop,
} from "./turnLoopExecutor.ts";
import { buildTurnInitialPrompt, configureModelAndOrchestrator } from "./turnPromptBuilder.ts";

export interface TurnExecutionRunnerDeps {
  userDataDir: string;
  host: RustHostClient;
  secrets: SecretStore;
  extensions: ExtensionsService;
  pool: AcpSessionPool;
  runtimeCoordinator: AcpRuntimeCoordinator;
  vault: BackendConfigVault;
  prewarmController: RuntimePrewarmController;
  toolImageApproval: ToolImageApprovalTracker;
  logger?: DiagnosticsLogger;
  activeTurns: Map<string, TurnAccumulator>;
  startingTurnSessions: Set<string>;
  cancelledStartingSessions: Set<string>;
  compactingSessions: Set<string>;
  activePlanApprovalBySession: Map<string, string>;
  promptQueues: Map<string, QueuedPromptItem[]>;
  appliedSystemPromptBySession: Map<string, string>;
  appliedSubagentRosterBySession: Map<string, string>;
  appliedTurnDirectivesBySession: Map<string, string>;
  pendingBackendHandoffBySession: Map<string, PendingBackendHandoffEntry>;
  turnCompletionWaiters: Map<
    string,
    Array<(res: { status: "completed" | "cancelled" | "error"; error?: string }) => void>
  >;
  getBuiltInMcpServers?: (sessionId: string) => AcpMcpServerInput[];
  getLongTermMemoryService?: () => LongTermMemoryService | null;
  onRebindPrewarmSession?: (fromSessionId: string, toSessionId: string) => void;
  onRunningChanged?: () => void;
  hasPendingSyncChildren?: (parentSessionId: string) => boolean;
  awaitPendingSyncChildren?: (
    parentSessionId: string,
    options?: { isCancelled?: () => boolean },
  ) => Promise<{ count: number; summaryPrompt: string } | null>;
  emitEvent: (event: AcpNormalizedEvent) => void;
  notifyTurnFinished: (event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "failed" | "cancelled";
  }) => void;
  isSessionRunning: (sessionId: string) => boolean;
  getActiveTurnRuntime: (sessionId: string) => AcpSessionRuntime | undefined;
  recordAccountTier: (profileSlug: string, tier: AcpAccountTier | null | undefined) => void;
  recordRateLimitHit: (...args: Parameters<AgentQuotaService["recordRateLimitHit"]>) => void;
  sanitizeSessionModelForBackend: (
    ...args: Parameters<ModelCatalogService["sanitizeSessionModelForBackend"]>
  ) => string | null;
  resolveRealModelTarget: (
    ...args: Parameters<ModelCatalogService["resolveRealModelTarget"]>
  ) => ReturnType<ModelCatalogService["resolveRealModelTarget"]>;
  summarizeContextWithLlm: (
    ...args: Parameters<ContextCompactionService["summarizeContextWithLlm"]>
  ) => ReturnType<ContextCompactionService["summarizeContextWithLlm"]>;
  makeCallbacks: (
    ...args: Parameters<StreamPersistenceService["makeCallbacks"]>
  ) => ReturnType<StreamPersistenceService["makeCallbacks"]>;
  sealActiveThinkingSegment: (acc: TurnAccumulator) => Promise<void>;
  sealActiveTextSegment: (acc: TurnAccumulator) => Promise<void>;
  finalizeTurn: (
    acc: TurnAccumulator,
    status: "completed" | "cancelled" | "error",
    errorMessage?: string,
    stopReason?: string,
  ) => Promise<void>;
}

export class TurnExecutionRunner {
  private readonly deps: TurnExecutionRunnerDeps;

  constructor(deps: TurnExecutionRunnerDeps) {
    this.deps = deps;
  }

  async sendPrompt(input: SendPromptInput): Promise<{ turnId: string; queued?: boolean }> {
    const { deps } = this;
    const session = await deps.host.call("session.get", { id: input.sessionId });
    if (!session) {
      throw new Error(`Session not found: ${input.sessionId}`);
    }

    const existingRuntime = deps.getActiveTurnRuntime(input.sessionId);
    if (deps.activeTurns.has(input.sessionId) || deps.startingTurnSessions.has(input.sessionId)) {
      if (input.steer && existingRuntime?.isRunning && existingRuntime.canSteer) {
        const activeAcc = deps.activeTurns.get(input.sessionId);
        const turnId = activeAcc?.turnId ?? null;
        const appendSteerBlock = async () => {
          if (activeAcc) {
            await deps.sealActiveTextSegment(activeAcc);
            await deps.sealActiveThinkingSegment(activeAcc);
          }
          await deps.host.call("transcript.appendBlock", {
            sessionId: input.sessionId,
            turnId,
            role: "user",
            kind: "text",
            payload: { text: input.text, attachments: input.attachments ?? [], steered: true },
          });
          deps.toolImageApproval.approveImageAttachments(
            input.attachments,
            session.worktreePath ?? null,
          );
        };
        if (activeAcc) {
          if (activeAcc.orchestratorState?.phase === "executing") {
            activeAcc.orchestratorState.userSteeredDuringExec = true;
          }
          const writeOp = activeAcc.persistChain.then(appendSteerBlock, appendSteerBlock);
          activeAcc.persistChain = writeOp.catch(() => {});
          await writeOp;
        } else {
          await appendSteerBlock();
        }
        deps.emitEvent({
          type: "turn_steered",
          sessionId: input.sessionId,
          turnId: turnId ?? "steer",
          startedAt: Date.now(),
        });
        const cfg = await deps.vault.getConfig().catch(() => null);
        const isZh = (cfg?.locale ?? "zh-CN") === "zh-CN";
        const steerDirective = isZh
          ? "[插队引导 — 保持与当前会话一致]\n请先用简体中文思考分析新的引导要求（必要时调用工具/检索），思考完成后再输出结构化最终结果；不要跳过思考直接回答。\n\n---\n\n"
          : "[STEERED GUIDANCE — KEEP CONSISTENT WITH CURRENT TURN]\nThink through this new guidance first (calling tools if needed) before writing the final response; do not skip reasoning.\n\n---\n\n";
        const effectiveSteerText = `${steerDirective}${input.text}`;
        const steerPromise = existingRuntime
          .sendPrompt(turnId ?? "steer", effectiveSteerText, input.attachments, { isSteer: true })
          .then((r) => ({ stopReason: r.stopReason, failed: false }))
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            deps.emitEvent({
              type: "error",
              sessionId: input.sessionId,
              message: `Steer failed: ${message}`,
              code: "steer_failed",
            });
            return { stopReason: "error", failed: true };
          });
        if (activeAcc) {
          activeAcc.pendingSteerPromises.push(steerPromise);
        }
        return { turnId: turnId ?? "steer" };
      }

      const queue = deps.promptQueues.get(input.sessionId) ?? [];
      const item: QueuedPromptItem = {
        id: crypto.randomUUID(),
        text: input.text,
        attachments: input.attachments ?? [],
        createdAt: Date.now(),
      };
      const nextQueue = [...queue, item];
      deps.promptQueues.set(input.sessionId, nextQueue);
      deps.emitEvent({ type: "queue_updated", sessionId: input.sessionId, queue: nextQueue });
      return { turnId: item.id, queued: true };
    }

    if (session.participantBotIds && session.participantBotIds.length >= 2) {
      const cfg = await deps.vault.getConfig();
      const groupResult = await dispatchMultiBotGroupPrompt({
        input,
        session,
        cfg,
        getSession: (id) => deps.host.call("session.get", { id }),
        listTranscript: (sessionId) => deps.host.call("transcript.list", { sessionId }),
        executeTurn: (i, onDone, o, s) => this.executeTurn(i, onDone, o, s),
        runTurnAndWait: (i, o) => this.runTurnAndWait(i, o),
      });
      if (groupResult) return groupResult;
    }

    return await this.executeTurn(input, undefined, undefined, session);
  }

  async runTurnAndWait(
    input: SendPromptInput,
    opts?: {
      overrideSubagent?: CustomSubagent | null;
      overrideBotId?: string | null;
      skipUserMessageBlock?: boolean;
      extraPromptPrefix?: string;
    },
  ): Promise<{
    turnId: string;
    status: "completed" | "cancelled" | "error";
    error?: string;
  }> {
    if (this.deps.activeTurns.has(input.sessionId)) {
      throw new Error(
        `Session ${input.sessionId} already has an active running turn; skipping unattended run.`,
      );
    }
    let resolveCompletion!: (res: {
      status: "completed" | "cancelled" | "error";
      error?: string;
    }) => void;
    const completionPromise = new Promise<{
      status: "completed" | "cancelled" | "error";
      error?: string;
    }>((resolve) => {
      resolveCompletion = resolve;
    });
    const { turnId } = await this.executeTurn(input, resolveCompletion, opts);
    const completion = await completionPromise;
    return { turnId, ...completion };
  }

  async executeTurn(
    input: SendPromptInput,
    onComplete?: (res: { status: "completed" | "cancelled" | "error"; error?: string }) => void,
    opts?: {
      overrideSubagent?: CustomSubagent | null;
      overrideBotId?: string | null;
      skipUserMessageBlock?: boolean;
      extraPromptPrefix?: string;
    },
    prefetchedSession?: Session,
  ): Promise<{ turnId: string }> {
    const { deps } = this;
    if (deps.activeTurns.has(input.sessionId) || deps.startingTurnSessions.has(input.sessionId)) {
      throw new Error(`Session ${input.sessionId} already has an active running turn.`);
    }
    if (deps.compactingSessions.has(input.sessionId)) {
      throw new Error("Cannot send a prompt while context compaction is in progress.");
    }
    if (deps.prewarmController.preattachTargetSessionId === input.sessionId) {
      deps.prewarmController.cancelPendingPreattach();
    }
    deps.startingTurnSessions.add(input.sessionId);
    deps.cancelledStartingSessions.delete(input.sessionId);
    let turnEnteredActive = false;
    try {
      const [cfg, rawSession] = await Promise.all([
        deps.vault.getConfig(),
        prefetchedSession
          ? Promise.resolve(prefetchedSession)
          : deps.host.call("session.get", { id: input.sessionId }),
      ]);
      if (!rawSession) throw new Error("Session not found");
      const { effectiveSession: session, activeBot } = resolveEffectiveBotSession(
        rawSession,
        cfg,
        opts?.overrideBotId,
      );

      const sessionBackend = await deps.vault.resolveSessionBackendConfig(session, cfg);
      const isAntigravityBackend = sessionBackend.kind === "antigravity";
      const backendCapabilities = getBackendCapabilities(sessionBackend.kind);
      const skillMatch = parseInvokedSkill(input.text);
      const subMatch = !opts?.overrideSubagent ? parseInvokedSubagent(input.text) : null;
      const sanitizedSessionModelId = deps.sanitizeSessionModelForBackend(
        session.modelId,
        sessionBackend,
        cfg,
      );
      const allowGlobalDefaultModel =
        isAntigravityBackend || isCustomOrchestratorModel(cfg.defaultModelId);
      const effectiveFallbackRawModel =
        sanitizedSessionModelId ?? (allowGlobalDefaultModel ? cfg.defaultModelId : null);

      const preIsCustomOrchTurn =
        !subMatch &&
        !opts?.overrideSubagent &&
        !session.parentSessionId &&
        session.mode !== "plan" &&
        isCustomOrchestratorModel(effectiveFallbackRawModel);
      const preOrchTarget = preIsCustomOrchTurn
        ? deps.resolveRealModelTarget(
            effectiveFallbackRawModel,
            session.thoughtLevel ?? (isAntigravityBackend ? cfg.defaultThoughtLevel : null),
            cfg,
            session.id,
            "planner",
            sessionBackend.id,
          )
        : null;
      const preOrchPair =
        preOrchTarget?.orchestratorPair && !preOrchTarget.orchestratorPair.isSingleModelDegenerate
          ? preOrchTarget.orchestratorPair
          : null;
      const initialPlannerBackend = preOrchPair?.planner.backendId
        ? deps.vault.resolveBackendById(preOrchPair.planner.backendId, cfg)
        : sessionBackend;
      const isCrossBackendInitialStage = Boolean(
        preOrchPair && initialPlannerBackend.id !== sessionBackend.id,
      );
      const initialEffectiveBackend = isCrossBackendInitialStage
        ? initialPlannerBackend
        : sessionBackend;
      const needsInitialAntigravity = initialEffectiveBackend.kind === "antigravity";

      let resolvedAgyPath: string | null = null;
      if (needsInitialAntigravity) {
        const resolved = resolveAgyBinary(
          initialEffectiveBackend.command?.trim() || cfg.agyBinaryOverride,
        );
        if (!resolved.found || !resolved.path) {
          throw new Error("未找到 agy 可执行文件，请先在 Settings 中配置 Antigravity CLI 路径。");
        }
        resolvedAgyPath = resolved.path;
      }

      const [projects, allModes] = await Promise.all([
        session.projectId ? deps.vault.getCachedProjects() : Promise.resolve([]),
        session.customModeId
          ? deps.host.call("modes.list", {}).catch(() => [])
          : Promise.resolve([]),
      ]);

      let projectPath: string | null = null;
      let additionalDirs: string[] = [];
      let projectInstructionsEnabled = true;
      let remoteWorkspace: { hostId: string; remotePath: string; label?: string } | null = null;
      const activeProject = session.projectId
        ? (projects.find((p) => p.id === session.projectId) ?? null)
        : null;
      if (session.projectId) {
        const proj = activeProject;
        if (proj) {
          projectInstructionsEnabled = proj.instructionsEnabled;
          if (proj.remoteHostId && proj.remotePath) {
            remoteWorkspace = {
              hostId: proj.remoteHostId,
              remotePath: proj.remotePath,
              label: proj.name,
            };
            projectPath = null;
            additionalDirs = [];
          } else {
            projectPath = proj.rootPath;
            additionalDirs = proj.roots.filter((r) => !r.isPrimary).map((r) => r.path);
          }
        }
      }
      const effectiveWorkspacePath = remoteWorkspace ? null : (session.worktreePath ?? projectPath);
      const cwd = effectiveWorkspacePath ?? os.tmpdir();
      const effectiveAdditionalDirs = additionalDirs;

      // 1. Check ModeRun budget gate BEFORE starting a turn
      const activeCustomMode: CustomMode | null = session.customModeId
        ? (allModes.find((m) => m.id === session.customModeId) ?? null)
        : null;

      let modeRunId: string | null = null;
      if (session.mode === "goal" || activeCustomMode) {
        const existingRun = await deps.host
          .call("modeRun.get", { sessionId: session.id })
          .catch(() => null);
        const gate = evaluateModeRunGate(existingRun);
        if (gate.action === "reject") {
          deps.emitEvent({ type: "mode_run_updated", sessionId: session.id });
          throw new Error(gate.reason);
        }
        if (gate.action === "resume") {
          const resumed = await deps.host.call("modeRun.resume", { id: gate.runId });
          modeRunId = resumed.id;
          deps.emitEvent({ type: "mode_run_updated", sessionId: session.id });
        } else if (gate.action === "continue") {
          modeRunId = gate.runId;
        } else {
          const startedRun = await deps.host.call("modeRun.start", {
            sessionId: session.id,
            modeId: activeCustomMode ? activeCustomMode.slug : "goal",
            input: input.text.slice(0, 500),
            maxTurns: activeCustomMode?.defaultMaxTurns ?? 12,
            maxTokens: activeCustomMode?.defaultMaxTokens ?? 250_000,
          });
          modeRunId = startedRun.id;
          deps.emitEvent({ type: "mode_run_updated", sessionId: session.id });
        }
      }

      if (deps.cancelledStartingSessions.delete(input.sessionId)) {
        const cancelledTurnId = `cancelled_${crypto.randomUUID().slice(0, 8)}`;
        onComplete?.({ status: "cancelled" });
        deps.notifyTurnFinished({
          sessionId: input.sessionId,
          turnId: cancelledTurnId,
          status: "cancelled",
        });
        return { turnId: cancelledTurnId };
      }

      // 2. Start turn & persist user message block
      const userPayload = {
        text: input.text,
        attachments: input.attachments ?? [],
      };
      const turn = opts?.skipUserMessageBlock
        ? await deps.host.call("turn.start", {
            sessionId: input.sessionId,
            preTreeOid: null,
          })
        : await deps.host
            .call("turn.startWithUserMessage", {
              sessionId: input.sessionId,
              preTreeOid: null,
              payload: userPayload,
            })
            .then((res) => res.turn)
            .catch(async () => {
              const fallbackTurn = await deps.host.call("turn.start", {
                sessionId: input.sessionId,
                preTreeOid: null,
              });
              await deps.host.call("transcript.appendBlock", {
                sessionId: input.sessionId,
                turnId: fallbackTurn.id,
                role: "user",
                kind: "text",
                payload: userPayload,
              });
              return fallbackTurn;
            });
      deps.toolImageApproval.approveImageAttachments(input.attachments, effectiveWorkspacePath);

      let autoTitleSeed: TurnAccumulator["autoTitleSeed"];
      if (session.titleSource !== "user" && session.title === "New Session" && input.text.trim()) {
        const autoTitle = deriveCleanAutoTitle(input.text);
        autoTitleSeed = {
          placeholderTitle: autoTitle,
          userPrompt: input.text,
          locale: cfg.locale ?? null,
        };
        void deps.host
          .call("session.update", {
            id: session.id,
            title: autoTitle,
            titleSource: "auto",
          })
          .catch(() => {});
      }

      let planApprovalId: string | null = null;
      if (deps.activePlanApprovalBySession.has(session.id)) {
        planApprovalId = deps.activePlanApprovalBySession.get(session.id) ?? null;
        deps.activePlanApprovalBySession.delete(session.id);
        if (planApprovalId) {
          await deps.host
            .call("plan.updateExecutionState", { id: planApprovalId, executionState: "running" })
            .catch(() => {});
          deps.emitEvent({ type: "plan_updated", sessionId: session.id });
        }
      }

      const botPermissionCeiling = resolveBotPermissionCeiling(activeBot);
      const requestedOverridePerm =
        opts?.overrideSubagent?.permissionMode ?? activeCustomMode?.permissionMode ?? null;
      const clampedOverridePerm: PermissionMode | null = botPermissionCeiling
        ? clampPermissionMode(requestedOverridePerm ?? session.permissionMode, botPermissionCeiling)
        : requestedOverridePerm;

      const acc: TurnAccumulator = {
        turnId: turn.id,
        sessionId: input.sessionId,
        modelId:
          sanitizedSessionModelId ??
          (allowGlobalDefaultModel ? (cfg.defaultModelId ?? null) : null),
        projectPath: effectiveWorkspacePath,
        preTreeOid: null,
        preTreeOidPromise: null,
        hasFileSystemMutation: false,
        isPlanTurn: session.mode === "plan",
        planApprovalId,
        modeRunId,
        overridePermissionMode: clampedOverridePerm,
        activeSubagentTools: opts?.overrideSubagent?.tools
          ? [...opts.overrideSubagent.tools]
          : null,
        textBlockId: null,
        textContent: "",
        totalTextContent: "",
        thinkingBlockId: null,
        thinkingContent: "",
        totalThinkingContent: "",
        toolStates: new Map(),
        policyDeniedTools: [],
        userDeniedTools: [],
        failedToolsInStage: [],
        autoRecoveryCount: 0,
        persistChain: Promise.resolve(),
        pendingSteerPromises: [],
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        cachedReadTokens: 0,
        accumulatedInputTokens: 0,
        accumulatedOutputTokens: 0,
        accumulatedThinkingTokens: 0,
        accumulatedCachedReadTokens: 0,
        hasStageTurnUsageReport: false,
        ttftMs: null,
        activeDecodeMs: 0,
        accumulatedActiveDecodeMs: 0,
        autoTitleSeed,
        userPromptText: input.text,
        speakerBotId: opts?.overrideBotId ? (activeBot?.id ?? opts.overrideBotId) : null,
        speakerBotName: opts?.overrideBotId ? (activeBot?.name ?? null) : null,
      };
      if (onComplete) {
        const list = deps.turnCompletionWaiters.get(turn.id) ?? [];
        list.push(onComplete);
        deps.turnCompletionWaiters.set(turn.id, list);
      }
      if (deps.cancelledStartingSessions.delete(input.sessionId)) {
        acc.cancelled = true;
      }
      deps.activeTurns.set(input.sessionId, acc);
      turnEnteredActive = true;
      deps.onRunningChanged?.();

      deps.emitEvent({
        type: "turn_started",
        sessionId: input.sessionId,
        turnId: turn.id,
        startedAt: turn.startedAt || Date.now(),
      });

      if (acc.cancelled) {
        await deps.finalizeTurn(acc, "cancelled", undefined, "cancelled");
        return { turnId: turn.id };
      }

      deps.emitEvent({
        type: "runtime_status",
        sessionId: input.sessionId,
        status: "preparing",
      });

      // 3. Run pre-turn Git snapshot, ACP startup, and prompt asynchronously so IPC returns immediately
      void (async () => {
        const dispatchStartedAt = Date.now();
        try {
          const instPromise = deps.vault.getCachedInstructions(session.projectId);
          const memoriesPromise = session.projectId
            ? deps.host.call("memory.list", { projectId: session.projectId }).catch(() => [])
            : Promise.resolve([]);
          const ltmService = deps.getLongTermMemoryService?.() ?? null;
          const longTermMemoryPromise = ltmService
            ? ltmService
                .prepareForTurn({
                  session,
                  project: activeProject,
                  queryText: input.text,
                  includeStaticMentalModels: !session.acpSessionId || isCrossBackendInitialStage,
                })
                .catch(() => null)
            : Promise.resolve(null);
          const checkpointsPromise =
            !session.acpSessionId || isCrossBackendInitialStage
              ? deps.host.call("context.listCheckpoints", { sessionId: session.id }).catch(() => [])
              : Promise.resolve([]);
          const pendingBackendHandoff = deps.pendingBackendHandoffBySession.get(session.id) ?? null;
          const priorBlocksPromise =
            !session.acpSessionId || isCrossBackendInitialStage || pendingBackendHandoff
              ? deps.host.call("transcript.list", { sessionId: session.id }).catch(() => [])
              : Promise.resolve([]);
          const isPureBotSession = Boolean(
            activeBot && !effectiveWorkspacePath && !remoteWorkspace,
          );
          const skillsPromise = skillMatch
            ? deps.extensions.listSkills(effectiveWorkspacePath).catch(() => [])
            : Promise.resolve([]);
          const subagentsPromise =
            !opts?.overrideSubagent && !isPureBotSession
              ? deps.vault.getCachedSubagents(effectiveWorkspacePath)
              : Promise.resolve([]);

          const [rawUserMcpServers, activeProfile] = await Promise.all([
            deps.vault.getCachedUserMcpServers(session.projectId),
            needsInitialAntigravity
              ? deps.vault.getActiveProfileRecord()
              : Promise.resolve<AuthProfile | null>(null),
          ]);
          const userMcpServers = filterMcpServersForBot(rawUserMcpServers, activeBot);
          const builtInMcpServers = filterBuiltInMcpServersForBot(
            deps.getBuiltInMcpServers?.(input.sessionId) ?? [],
            activeBot,
          );
          const existingMcpNames = new Set(userMcpServers.map((s) => s.name.trim().toLowerCase()));
          const mcpServers: AcpMcpServerInput[] = [
            ...userMcpServers,
            ...builtInMcpServers.filter((s) => !existingMcpNames.has(s.name.trim().toLowerCase())),
          ];

          const globalSystemPrompt = resolveGlobalSystemPrompt(
            deps.extensions.getGlobalInstructionsContent(),
            cfg.systemPrompt,
          );
          const systemPromptAppend = composeSessionSystemPromptAppend({
            bot: activeBot,
            globalSystemPrompt,
            isPureBotSession,
            locale: cfg.locale,
          });

          let ensureStartedPromise: Promise<{
            runtime: AcpSessionRuntime;
            started?: Awaited<ReturnType<AcpSessionPool["ensureStarted"]>>["started"] | null;
            fromStandby?: boolean;
            fromProjectStandby?: boolean;
          }>;
          if (isCrossBackendInitialStage) {
            ensureStartedPromise = deps.prewarmController
              .ensureOrchestratorRoleRuntime({
                sessionId: session.id,
                sessionBackendId: sessionBackend.id,
                targetBackend: initialPlannerBackend,
                cwd,
                additionalDirs: effectiveAdditionalDirs,
                mcpServers,
                systemPromptAppend,
                cfg,
                activeProfile,
                resolvedAgyPath,
                effectiveWorkspacePath,
              })
              .then((rt) => ({
                runtime: rt,
                started: null,
                fromStandby: false,
                fromProjectStandby: false,
              }));
          } else if (isAntigravityBackend) {
            const profile = activeProfile!;
            const profileDir = deps.vault.resolveProfileDir(profile.slug);
            deps.vault.ensureManagedAgentFilesCleaned(profileDir);

            const ltmGlobalMcpActive = Boolean(
              cfg.longTermMemory?.enabled &&
                cfg.longTermMemory.provider === "hindsight" &&
                cfg.longTermMemory.baseUrl.trim() &&
                cfg.longTermMemory.mcpToolsEnabled,
            );
            const sessionNeedsMcpMemory =
              ltmGlobalMcpActive &&
              !session.memoryPaused &&
              (Boolean(session.botId) || Boolean(activeProject?.longTermMemoryEnabled));

            // Skip claiming generic prewarmed standby processes when this session requires
            // dynamic MCP memory_* tools or a dedicated Bot persona, because prewarm:*
            // initialized tools/list & systemPrompt without them.
            const canClaimProjectStandby =
              backendCapabilities.supportsPrewarmPool &&
              !session.acpSessionId &&
              !session.parentSessionId &&
              !opts?.overrideSubagent &&
              !activeBot &&
              !sessionNeedsMcpMemory &&
              Boolean(deps.onRebindPrewarmSession);
            const projectStandbyKey = canClaimProjectStandby
              ? deps.prewarmController.computeProjectStandbyKey(
                  cwd,
                  effectiveAdditionalDirs,
                  userMcpServers,
                  systemPromptAppend,
                )
              : null;

            ensureStartedPromise = deps.pool.ensureStarted({
              sessionId: input.sessionId,
              cwd,
              additionalDirs: effectiveAdditionalDirs,
              mcpServers,
              systemPromptAppend,
              hostIsolationKey: isPureBotSession ? "pure-bot" : null,
              backendId: sessionBackend.id,
              backendKind: sessionBackend.kind,
              binaryPath: resolvedAgyPath ?? "agy",
              profile: profileDir,
              authMethod: profile.authMethod,
              apiKey: deps.secrets.get(deps.vault.apiKeySecretName(profile.slug)),
              vertexProject: profile.vertexProject,
              vertexLocation: profile.vertexLocation,
              vertexCredentialsPath: profile.vertexCredentialsPath,
              networkProxy: cfg.networkProxy,
              includeDefaultCustomizations: true,
              resumeAcpSessionId: session.acpSessionId,
              projectStandbyKey,
              onRebindPrewarmSession: deps.onRebindPrewarmSession,
              callbacks: deps.makeCallbacks(
                effectiveWorkspacePath ? [effectiveWorkspacePath, ...effectiveAdditionalDirs] : [],
              ),
            });
          } else {
            const spawnOverride = resolveBackendSpawnSpec(sessionBackend, {
              networkProxy: cfg.networkProxy,
              profilesRootDir: path.join(deps.userDataDir, "backend-profiles"),
              bridgesRootDir: deps.vault.bridgesRootDir,
              acpToolsRootDir: deps.vault.acpToolsRootDir,
            });
            ensureStartedPromise = deps.runtimeCoordinator.withForegroundStartup(
              sessionBackend.id,
              () =>
                deps.pool.ensureStarted({
                  sessionId: input.sessionId,
                  cwd,
                  additionalDirs: effectiveAdditionalDirs,
                  mcpServers,
                  systemPromptAppend,
                  backendId: sessionBackend.id,
                  backendKind: sessionBackend.kind,
                  spawnOverride,
                  binaryPath: spawnOverride.command,
                  profile: deps.vault.resolveNonAgyBackendProfile(sessionBackend.id),
                  authMethod: "oauth-personal",
                  networkProxy: cfg.networkProxy,
                  includeDefaultCustomizations: false,
                  resumeAcpSessionId: session.acpSessionId,
                  projectStandbyKey: null,
                  callbacks: deps.makeCallbacks(
                    effectiveWorkspacePath
                      ? [effectiveWorkspacePath, ...effectiveAdditionalDirs]
                      : [],
                    { backendId: sessionBackend.id, backendKind: sessionBackend.kind },
                  ),
                }),
            );
          }

          const [
            { runtime: primaryRuntime, started, fromStandby, fromProjectStandby },
            instSnap,
            memories,
            longTermMemoryPayload,
            checkpoints,
            priorBlocks,
            allSkills,
            allSubs,
          ] = await Promise.all([
            ensureStartedPromise,
            instPromise,
            memoriesPromise,
            longTermMemoryPromise,
            checkpointsPromise,
            priorBlocksPromise,
            skillsPromise,
            subagentsPromise,
          ]);

          // If an existing ACP session failed to resume and started a fresh context,
          // hydrate Tier 1 static mental models so the rebuilt context doesn't lose them.
          const acpContextRebuilt = Boolean(
            started && session.acpSessionId && started.acpSessionId !== session.acpSessionId,
          );
          if (
            acpContextRebuilt &&
            ltmService &&
            longTermMemoryPayload?.state.active &&
            longTermMemoryPayload.state.primaryBankId &&
            !longTermMemoryPayload.staticMentalModelsBlock
          ) {
            const hydrated = await ltmService
              .loadStaticMentalModelsWithMeta(longTermMemoryPayload.state.primaryBankId)
              .catch(() => ({ block: "", models: [] }));
            if (hydrated.block) {
              longTermMemoryPayload.staticMentalModelsBlock = hydrated.block;
              const nonEmptyNames = hydrated.models
                .filter((m) => m.content.trim().length > 0)
                .slice(0, 5)
                .map((m) => m.name.trim().slice(0, 80) || m.id);
              if (nonEmptyNames.length > 0) {
                const prev = longTermMemoryPayload.attribution;
                longTermMemoryPayload.attribution = {
                  recalledCount: prev?.recalledCount ?? 0,
                  mentalModelCount: nonEmptyNames.length,
                  mentalModelNames: nonEmptyNames,
                  bankIds: Array.from(
                    new Set([...(prev?.bankIds ?? []), longTermMemoryPayload.state.primaryBankId]),
                  ),
                  items: prev?.items ?? [],
                };
              }
            }
          }
          acc.memoryAttribution = longTermMemoryPayload?.attribution ?? null;

          if (effectiveWorkspacePath) {
            const preTurnPromise = deps.host
              .call("review.capturePreTurn", { projectPath: effectiveWorkspacePath })
              .then((snap) => snap.treeOid)
              .catch(() => null);
            acc.preTreeOidPromise = preTurnPromise;
            void preTurnPromise.then((oid) => {
              acc.preTreeOid = oid;
            });
          }

          if (started) {
            if (isAntigravityBackend && activeProfile && started.accountTier) {
              deps.recordAccountTier(activeProfile.slug, started.accountTier);
            }
            deps.logger?.log(
              "acp",
              "info",
              `ACP runtime started for session=${session.id} backend=${sessionBackend.id} (${sessionBackend.kind}) acpSessionId=${started.acpSessionId} (version=${started.agentVersion ?? "unknown"}, standby=${String(Boolean(fromStandby))}, projectStandby=${String(Boolean(fromProjectStandby))}, prePromptMs=${Date.now() - dispatchStartedAt})`,
            );
            if (
              isAntigravityBackend &&
              backendCapabilities.supportsPrewarmPool &&
              activeProfile &&
              effectiveWorkspacePath &&
              !session.parentSessionId
            ) {
              void deps.prewarmController
                .prewarmProjectWorkspace({
                  projectId: session.projectId,
                  cwd,
                  additionalDirs: effectiveAdditionalDirs,
                  cfg,
                  activeProfile,
                  binaryPath: resolvedAgyPath ?? "agy",
                  userMcpServers,
                })
                .catch(() => {});
            }
            void deps.host
              .call("session.update", {
                id: session.id,
                acpSessionId: started.acpSessionId,
              })
              .catch(() => {});
            if (isAntigravityBackend && started.models.length > 0) {
              const mergedModels = mergeNormalizedModelCatalog(started.models, cfg.cachedModels);
              const prevSig = cfg.cachedModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              const nextSig = mergedModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              if (prevSig !== nextSig) {
                void deps.vault.updateConfig({ cachedModels: mergedModels }).catch(() => {});
              }
            } else if (!isAntigravityBackend && started.models.length > 0) {
              const prevBackendModels = cfg.cachedBackendModels?.[sessionBackend.id] ?? [];
              const mergedModels = mergeNormalizedModelCatalog(started.models, prevBackendModels);
              const prevSig = prevBackendModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              const nextSig = mergedModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              if (prevSig !== nextSig) {
                void deps.vault
                  .updateConfig({
                    cachedBackendModels: {
                      ...(cfg.cachedBackendModels ?? {}),
                      [sessionBackend.id]: mergedModels,
                    },
                  })
                  .catch(() => {});
              }
              deps.emitEvent({
                type: "config_options_updated",
                sessionId: session.id,
                backendId: sessionBackend.id,
                models: mergedModels,
                currentModelId: started.currentModelId ?? null,
                currentThoughtLevel: started.currentThoughtLevel ?? null,
              });
            }
          }

          let workingText = opts?.extraPromptPrefix
            ? `${opts.extraPromptPrefix}${input.text}`
            : input.text;
          let activeSkill = null;
          if (skillMatch) {
            const allowedSkills = filterSkillsForBot(allSkills, activeBot);
            activeSkill =
              allowedSkills.find(
                (s) => s.enabled && s.name.toLowerCase() === skillMatch.skillName.toLowerCase(),
              ) ?? null;
            if (activeSkill && skillMatch.restText) {
              workingText = opts?.extraPromptPrefix
                ? `${opts.extraPromptPrefix}${skillMatch.restText}`
                : skillMatch.restText;
            }
          }

          let activeSubagent: CustomSubagent | null = opts?.overrideSubagent ?? null;
          if (!activeSubagent && subMatch) {
            const scopeRank = (scope?: CustomSubagent["scope"]) =>
              scope === "project" ? 3 : scope === "global" ? 2 : 1;
            const matchingSubs = allSubs
              .filter((a) => a.enabled && a.slug.toLowerCase() === subMatch.slug)
              .sort((a, b) => scopeRank(b.scope) - scopeRank(a.scope));
            activeSubagent = matchingSubs[0] ?? null;
            if (activeSubagent && subMatch.cleanedText) {
              workingText = subMatch.cleanedText;
            }
          }
          if (activeSubagent?.permissionMode) {
            const effectiveSubagentPerm = resolveEffectiveSubagentPermissionMode(
              activeSubagent,
              cwd,
            );
            if (effectiveSubagentPerm) {
              acc.overridePermissionMode = botPermissionCeiling
                ? clampPermissionMode(effectiveSubagentPerm, botPermissionCeiling)
                : effectiveSubagentPerm;
            }
          }
          if (activeSubagent?.tools && activeSubagent.tools.length > 0) {
            acc.activeSubagentTools = [...activeSubagent.tools];
          }

          const runtime = await configureModelAndOrchestrator({
            acc,
            session,
            sessionBackend,
            initialPlannerBackend,
            isCrossBackendInitialStage,
            isAntigravityBackend,
            primaryRuntime,
            started,
            activeSubagent,
            hasOverrideSubagent: Boolean(opts?.overrideSubagent),
            effectiveFallbackRawModel,
            cwd,
            effectiveAdditionalDirs,
            mcpServers,
            systemPromptAppend,
            cfg,
            activeProfile,
            resolvedAgyPath,
            effectiveWorkspacePath,
            host: deps.host,
            vault: deps.vault,
            prewarmController: deps.prewarmController,
            resolveRealModelTarget: deps.resolveRealModelTarget,
          });

          const activeBotForKnowledge = longTermMemoryPayload?.botProfile ?? activeBot;
          const knowledgeBlock =
            activeBotForKnowledge && (activeBotForKnowledge.knowledgePaths?.length ?? 0) > 0
              ? formatBotKnowledgeBlock(
                  searchBotKnowledge(activeBotForKnowledge.knowledgePaths, input.text, {
                    limit: 4,
                  }),
                )
              : "";
          const combinedDynamicRecall = [
            longTermMemoryPayload?.dynamicRecallBlock ?? "",
            knowledgeBlock,
          ]
            .filter((part) => part.trim().length > 0)
            .join("\n\n");

          const { initialPromptToSend, effectiveCompactionSummary } = await buildTurnInitialPrompt({
            acc,
            session,
            turnId: turn.id,
            workingText,
            runtime,
            started,
            isCrossBackendInitialStage,
            activeBackendKind: acc.orchestratorState
              ? acc.orchestratorState.plannerBackend.kind
              : sessionBackend.kind,
            effectiveWorkspacePath,
            projectInstructionsEnabled,
            remoteWorkspace,
            systemPromptAppend,
            instSnap,
            memories,
            checkpoints,
            priorBlocks,
            pendingBackendHandoff,
            activeSkill,
            activeSubagent,
            allSubs,
            activeCustomMode,
            botProfile: activeBotForKnowledge ?? null,
            staticMentalModelsBlock: longTermMemoryPayload?.staticMentalModelsBlock ?? "",
            dynamicRecallBlock: combinedDynamicRecall,
            cfg,
            host: deps.host,
            vault: deps.vault,
            secrets: deps.secrets,
            logger: deps.logger,
            appliedSystemPromptBySession: deps.appliedSystemPromptBySession,
            appliedSubagentRosterBySession: deps.appliedSubagentRosterBySession,
            appliedTurnDirectivesBySession: deps.appliedTurnDirectivesBySession,
            isSessionRunning: deps.isSessionRunning,
            summarizeContextWithLlm: deps.summarizeContextWithLlm,
          });

          if (acc.cancelled || acc.finalized) {
            await deps.finalizeTurn(acc, "cancelled", undefined, "cancelled");
            return;
          }

          const isZhLocale = (cfg.locale ?? "zh-CN") === "zh-CN";
          deps.emitEvent({
            type: "runtime_status",
            sessionId: input.sessionId,
            status: "waiting_model",
            ...(acc.orchestratorState
              ? {
                  message: isZhLocale
                    ? `规划阶段 · ${acc.orchestratorState.pair.planner.label}`
                    : `Planning · ${acc.orchestratorState.pair.planner.label}`,
                }
              : {}),
          });

          const textLenBeforeStage = acc.totalTextContent.length;
          const initialRes: PromptTurnResult = await dispatchPromptAndWaitWithSteers(
            acc,
            runtime,
            turn.id,
            initialPromptToSend,
            input.attachments,
          );
          if (!initialRes.turnFailure && !acc.cancelled) {
            deps.pendingBackendHandoffBySession.delete(session.id);
          }
          if (acc.finalized) {
            return;
          }
          await acc.persistChain.catch(() => {});
          const initialLastStageHadText =
            acc.totalTextContent.length > textLenBeforeStage || acc.textContent.trim().length > 0;

          const loopOutcome = await runTurnExecutionLoop({
            acc,
            session,
            sessionBackend,
            turnId: turn.id,
            initialRuntime: runtime,
            initialResult: initialRes,
            initialLastStageHadText,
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
            host: deps.host,
            logger: deps.logger,
            emitEvent: deps.emitEvent,
            sealActiveThinkingSegment: deps.sealActiveThinkingSegment,
            sealActiveTextSegment: deps.sealActiveTextSegment,
            ensureOrchestratorRoleRuntime: (params) =>
              deps.prewarmController.ensureOrchestratorRoleRuntime(params),
            hasPendingSyncChildren: deps.hasPendingSyncChildren,
            awaitPendingSyncChildren: deps.awaitPendingSyncChildren,
          });
          if (loopOutcome.exitedEarly || acc.finalized) {
            return;
          }
          const { res, lastStageHadText } = loopOutcome;

          deps.logger?.log(
            "acp",
            "info",
            `Turn ${turn.id} finished for session=${session.id} (stopReason=${res.stopReason}${res.turnFailure ? `, nativeFailure=${res.turnFailure.kind}` : ""})`,
          );
          if (
            res.turnFailure &&
            !acc.cancelled &&
            (!lastStageHadText || res.turnFailure.kind === "quota_exhausted")
          ) {
            const failure = res.turnFailure;
            if (failure.kind === "quota_exhausted" && acc.modelId) {
              deps.recordRateLimitHit(
                acc.modelId,
                1,
                failure.message,
                session.backendId?.trim() || "antigravity",
              );
            }
            deps.emitEvent({
              type: "error",
              sessionId: input.sessionId,
              message: failure.message,
            });
            await deps.host.call("transcript.appendBlock", {
              sessionId: input.sessionId,
              turnId: turn.id,
              role: "system",
              kind: "text",
              payload: { text: failure.message, isError: true, failureKind: failure.kind },
            });
            await deps.finalizeTurn(acc, "error", failure.message, "error");
            return;
          }
          await deps.finalizeTurn(
            acc,
            res.stopReason === "cancelled" || acc.cancelled ? "cancelled" : "completed",
            undefined,
            res.stopReason,
          );
        } catch (err) {
          if (acc.finalized) return;
          const message = err instanceof Error ? err.message : String(err);
          deps.logger?.log(
            "acp",
            "error",
            `Turn ${turn.id} error (session=${session.id}): ${message}`,
          );
          deps.emitEvent({ type: "error", sessionId: input.sessionId, message });
          await deps.host.call("transcript.appendBlock", {
            sessionId: input.sessionId,
            turnId: turn.id,
            role: "system",
            kind: "text",
            payload: { text: `Error: ${message}`, isError: true },
          });
          await deps.finalizeTurn(acc, "error", message, "error");
        }
      })();

      return { turnId: turn.id };
    } catch (err) {
      if (!turnEnteredActive) {
        deps.notifyTurnFinished({
          sessionId: input.sessionId,
          turnId: `setup_failed_${crypto.randomUUID().slice(0, 8)}`,
          status: "failed",
        });
      }
      throw err;
    } finally {
      deps.startingTurnSessions.delete(input.sessionId);
      deps.cancelledStartingSessions.delete(input.sessionId);
    }
  }
}
