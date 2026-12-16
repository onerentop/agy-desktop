import {
  type AcpMcpServerInput,
  type AcpSessionPool,
  type AcpSessionRuntime,
  backendNativelyReadsAgentsMd,
} from "@agy-desktop/antigravity-acp";
import {
  type AgentBackendConfig,
  type AgentBackendKind,
  type AppConfig,
  type AuthProfile,
  type ContextCheckpoint,
  type CustomMode,
  type CustomSubagent,
  type InstructionsSnapshot,
  isCloudOrchestratorModel,
  isCustomOrchestratorModel,
  mergeNormalizedModelCatalog,
  normalizeModelOption,
  type ProjectMemory,
  parseSessionContextRefs,
  type Session,
  type SkillEntry,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import {
  BACKEND_HANDOFF_DEFAULT_MAX_CHARS,
  buildBackendHandoffContextBlock,
  extractTrailingBackendHandoff,
} from "../agent/backendHandoff.ts";
import type { ContextCompactionService } from "../agent/contextCompaction.ts";
import type { ModelCatalogService } from "../agent/modelCatalog.ts";
import type { PendingBackendHandoffEntry, TurnAccumulator } from "../agent/types.ts";
import {
  buildCompactionLlmPrompt,
  buildCompactionSummary,
  buildPriorHistoryReplay,
  estimateTokens,
  sanitizeLlmCompactionSummary,
} from "../compaction.ts";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { RustHostClient } from "../hostClient.ts";
import {
  buildEffectivePrompt,
  buildOrchestratorPlanningDirective,
  resolveFileLineReferences,
} from "../promptContext.ts";
import type { SecretStore } from "../secrets.ts";
import { sharedCamelProvenanceGuard } from "../security/camelProvenanceGuard.ts";
import {
  CUSTOM_SECRET_KEY_PREFIX,
  type CustomSecretEntry,
  sharedOutboundSecretGuard,
} from "../security/outboundSecretGuard.ts";
import { sharedTurnTaintTracker } from "../security/taintGuard.ts";
import { buildSessionHandoffContext } from "../sessionContextHandoff.ts";
import { sharedAgentLoopDiagnostics } from "../telemetry/agentLoopDiagnostics.ts";
import type { BackendConfigVault } from "./backendConfigVault.ts";
import { buildBotPersonaPromptBlock } from "./botTurnHelpers.ts";
import type { RuntimePrewarmController } from "./runtimePrewarm.ts";
import { resolveDifficultyRoutedModel } from "./turnEnterpriseHooks.ts";

const appliedBotStaticBySession = new Map<string, string>();

export interface ConfigureModelAndOrchestratorParams {
  acc: TurnAccumulator;
  session: Session;
  sessionBackend: AgentBackendConfig;
  initialPlannerBackend: AgentBackendConfig;
  isCrossBackendInitialStage: boolean;
  isAntigravityBackend: boolean;
  primaryRuntime: AcpSessionRuntime;
  started: Awaited<ReturnType<AcpSessionPool["ensureStarted"]>>["started"] | null | undefined;
  activeSubagent: CustomSubagent | null;
  hasOverrideSubagent: boolean;
  effectiveFallbackRawModel: string | null;
  cwd: string;
  effectiveAdditionalDirs: string[];
  mcpServers: AcpMcpServerInput[];
  systemPromptAppend: string | null;
  cfg: AppConfig;
  activeProfile: AuthProfile | null;
  resolvedAgyPath: string | null;
  effectiveWorkspacePath: string | null;
  host: RustHostClient;
  vault: BackendConfigVault;
  prewarmController: RuntimePrewarmController;
  resolveRealModelTarget: (
    ...args: Parameters<ModelCatalogService["resolveRealModelTarget"]>
  ) => ReturnType<ModelCatalogService["resolveRealModelTarget"]>;
  promptText?: string;
}

export async function configureModelAndOrchestrator(
  params: ConfigureModelAndOrchestratorParams,
): Promise<AcpSessionRuntime> {
  const {
    acc,
    session,
    sessionBackend,
    initialPlannerBackend,
    isCrossBackendInitialStage,
    isAntigravityBackend,
    primaryRuntime,
    started,
    activeSubagent,
    hasOverrideSubagent,
    effectiveFallbackRawModel,
    cwd,
    effectiveAdditionalDirs,
    mcpServers,
    systemPromptAppend,
    cfg,
    activeProfile,
    resolvedAgyPath,
    effectiveWorkspacePath,
    host,
    vault,
    prewarmController,
    resolveRealModelTarget,
    promptText,
  } = params;

  const subagentModelCompatible = Boolean(
    activeSubagent?.model &&
      (isAntigravityBackend ||
        hasOverrideSubagent ||
        activeSubagent.backendId === sessionBackend.id),
  );
  const desiredRawModel = subagentModelCompatible
    ? activeSubagent?.model
    : effectiveFallbackRawModel;
  const isCustomOrchSessionTurn =
    !activeSubagent &&
    !session.parentSessionId &&
    session.mode !== "plan" &&
    isCustomOrchestratorModel(desiredRawModel);
  const realModelTarget = resolveRealModelTarget(
    desiredRawModel,
    session.thoughtLevel ?? (isAntigravityBackend ? cfg.defaultThoughtLevel : null),
    cfg,
    session.id,
    "planner",
    sessionBackend.id,
  );
  const orchPair = isCustomOrchSessionTurn ? realModelTarget.orchestratorPair : null;
  const orchestratorModeEnabled = Boolean(orchPair && !orchPair.isSingleModelDegenerate);
  let runtime = primaryRuntime;

  if (orchestratorModeEnabled && orchPair) {
    const plannerBackend = orchPair.planner.backendId
      ? vault.resolveBackendById(orchPair.planner.backendId, cfg)
      : sessionBackend;
    const executorBackend = orchPair.executor.backendId
      ? vault.resolveBackendById(orchPair.executor.backendId, cfg)
      : sessionBackend;
    const roleRuntimes = new Map<string, AcpSessionRuntime>(
      isCrossBackendInitialStage
        ? [[initialPlannerBackend.id, primaryRuntime]]
        : [[sessionBackend.id, primaryRuntime]],
    );
    if (plannerBackend.id !== sessionBackend.id && !roleRuntimes.has(plannerBackend.id)) {
      runtime = await prewarmController.ensureOrchestratorRoleRuntime({
        sessionId: session.id,
        sessionBackendId: sessionBackend.id,
        targetBackend: plannerBackend,
        cwd,
        additionalDirs: effectiveAdditionalDirs,
        mcpServers,
        systemPromptAppend,
        cfg,
        activeProfile,
        resolvedAgyPath,
        effectiveWorkspacePath,
      });
      roleRuntimes.set(plannerBackend.id, runtime);
    }
    acc.orchestratorState = {
      pair: orchPair,
      phase: "planning",
      handoffCount: 0,
      execToolCallsSinceReview: 0,
      reviewDueTriggered: false,
      userSteeredDuringExec: false,
      planReadOnlyBlocked: false,
      planReadOnlyRecoveryCount: 0,
      activeBackendId: plannerBackend.id,
      plannerBackend,
      executorBackend,
      roleRuntimes,
      initializedBackends: new Set<string>([plannerBackend.id]),
      pendingHandoff: null,
    };
  }

  const isActiveStageAgy =
    orchestratorModeEnabled && orchPair
      ? acc.orchestratorState?.plannerBackend.kind === "antigravity"
      : isAntigravityBackend;

  const discoveredModels =
    runtime.availableModels.length > 0 ? runtime.availableModels : (started?.models ?? []);
  const modelCatalog = isActiveStageAgy
    ? discoveredModels.length > 0
      ? mergeNormalizedModelCatalog(discoveredModels, cfg.cachedModels)
      : cfg.cachedModels.map(normalizeModelOption)
    : discoveredModels.map(normalizeModelOption);

  let desiredModel =
    orchestratorModeEnabled && orchPair ? orchPair.planner.modelId : realModelTarget.modelId;
  let difficultyRoutedThought: string | null = null;
  if (!orchestratorModeEnabled && !activeSubagent) {
    const routed = resolveDifficultyRoutedModel({
      cfg,
      session,
      effectiveModelId: desiredModel,
      promptText,
      availableModels: modelCatalog,
    });
    if (routed) {
      desiredModel = routed.modelId;
      difficultyRoutedThought = routed.thoughtLevel;
    }
  }

  if (desiredModel && desiredModel.trim().length > 0 && desiredModel !== runtime.currentModel) {
    await runtime.setModel(desiredModel).catch(() => {});
  }
  acc.modelId = runtime.currentModel ?? (desiredModel || acc.modelId);
  const activeModelObj = modelCatalog.find((m) => m.id === (runtime.currentModel ?? desiredModel));
  const isActiveOrch = isCloudOrchestratorModel(
    activeModelObj ?? runtime.currentModel ?? desiredModel,
  );
  const fastThought =
    activeModelObj?.thoughtLevels.find((lvl) => /low|minimal|none|off/i.test(lvl.value))?.value ??
    activeModelObj?.thoughtLevels[0]?.value ??
    "low";
  const resolveModelThought = (wanted: string | null | undefined): string | null => {
    const norm = wanted?.trim();
    if (!norm) return null;
    if (!activeModelObj || activeModelObj.thoughtLevels.length === 0) return norm;
    const exact = activeModelObj.thoughtLevels.find(
      (lvl) => lvl.value.toLowerCase() === norm.toLowerCase(),
    );
    if (exact) return exact.value;
    if (norm.toLowerCase() === "low") return fastThought;
    return activeModelObj.thoughtLevels[0]?.value ?? norm;
  };
  const balancedDefaultThought = resolveModelThought("medium");
  const desiredThought =
    orchestratorModeEnabled && orchPair
      ? orchPair.planner.thoughtLevel
      : realModelTarget.isCustomOrch
        ? realModelTarget.thoughtLevel
        : isActiveOrch
          ? null
          : difficultyRoutedThought
            ? resolveModelThought(difficultyRoutedThought)
            : isActiveStageAgy
              ? (resolveModelThought(activeSubagent?.thoughtLevel) ??
                resolveModelThought(session.thoughtLevel) ??
                resolveModelThought(cfg.defaultThoughtLevel) ??
                balancedDefaultThought)
              : (resolveModelThought(activeSubagent?.thoughtLevel) ??
                resolveModelThought(session.thoughtLevel));
  if (!isActiveOrch && desiredThought && desiredThought !== runtime.currentThought) {
    await runtime.setThoughtLevel(desiredThought).catch(() => {});
    if (
      !activeSubagent &&
      !isCustomOrchestratorModel(desiredRawModel) &&
      runtime.currentThought === desiredThought &&
      session.thoughtLevel !== desiredThought
    ) {
      void host
        .call("session.update", {
          id: session.id,
          thoughtLevel: desiredThought,
        })
        .catch(() => {});
    }
  }

  return runtime;
}

export interface BuildTurnInitialPromptParams {
  acc: TurnAccumulator;
  session: Session;
  turnId: string;
  workingText: string;
  runtime: AcpSessionRuntime;
  started: Awaited<ReturnType<AcpSessionPool["ensureStarted"]>>["started"] | null | undefined;
  isCrossBackendInitialStage: boolean;
  activeBackendKind?: AgentBackendKind | null;
  effectiveWorkspacePath: string | null;
  projectInstructionsEnabled: boolean;
  remoteWorkspace: { hostId: string; remotePath: string; label?: string } | null;
  systemPromptAppend: string | null;
  instSnap: InstructionsSnapshot | null;
  memories: ProjectMemory[];
  checkpoints: ContextCheckpoint[];
  priorBlocks: TranscriptBlock[];
  pendingBackendHandoff: PendingBackendHandoffEntry | null;
  activeSkill: SkillEntry | null;
  activeSubagent: CustomSubagent | null;
  allSubs: CustomSubagent[];
  activeCustomMode: CustomMode | null;
  botProfile?: import("@agy-desktop/shared").MemoryBotProfile | null;
  staticMentalModelsBlock?: string;
  dynamicRecallBlock?: string;
  cfg: AppConfig;
  host: RustHostClient;
  vault: BackendConfigVault;
  secrets?: SecretStore;
  logger?: DiagnosticsLogger;
  appliedSystemPromptBySession: Map<string, string>;
  appliedSubagentRosterBySession: Map<string, string>;
  appliedTurnDirectivesBySession: Map<string, string>;
  isSessionRunning: (sessionId: string) => boolean;
  summarizeContextWithLlm: (
    ...args: Parameters<ContextCompactionService["summarizeContextWithLlm"]>
  ) => ReturnType<ContextCompactionService["summarizeContextWithLlm"]>;
}

export async function buildTurnInitialPrompt(params: BuildTurnInitialPromptParams): Promise<{
  initialPromptToSend: string;
  effectiveCompactionSummary: string | null;
}> {
  const {
    acc,
    session,
    turnId,
    workingText,
    runtime,
    started,
    isCrossBackendInitialStage,
    activeBackendKind,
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
    botProfile,
    staticMentalModelsBlock,
    dynamicRecallBlock,
    cfg,
    host,
    vault,
    secrets,
    logger,
    appliedSystemPromptBySession,
    appliedSubagentRosterBySession,
    appliedTurnDirectivesBySession,
    isSessionRunning,
    summarizeContextWithLlm,
  } = params;

  const referencedSnippets = resolveFileLineReferences(workingText, effectiveWorkspacePath);

  let referencedSessionContexts = "";
  const crossSessionRefs = parseSessionContextRefs(workingText).filter(
    (ref) => ref.sessionId !== session.id,
  );
  if (crossSessionRefs.length > 0) {
    const perRefBudget = Math.max(2_500, Math.floor(14_000 / crossSessionRefs.length));
    const allProjects = await vault.getCachedProjects().catch(() => []);
    const resolvedBlocks = await Promise.all(
      crossSessionRefs.map(async (ref) => {
        try {
          const targetSess = await host.call("session.get", { id: ref.sessionId });
          if (!targetSess) return null;
          const targetBlocks = await host.call("transcript.list", {
            sessionId: ref.sessionId,
          });
          const targetProj = targetSess.projectId
            ? (allProjects.find((p) => p.id === targetSess.projectId) ?? null)
            : null;
          return buildSessionHandoffContext({
            session: targetSess,
            blocks: targetBlocks,
            project: targetProj,
            focusBlockId: ref.blockId ?? null,
            isRunning: isSessionRunning(targetSess.id),
            maxTotalChars: perRefBudget,
            locale: cfg.locale,
          }).promptBlock;
        } catch {
          return null;
        }
      }),
    );
    referencedSessionContexts = resolvedBlocks
      .filter((item): item is string => Boolean(item))
      .join("\n\n---\n\n");
  }

  const resumedExistingSession = Boolean(
    !isCrossBackendInitialStage &&
      session.acpSessionId &&
      (!started || started.acpSessionId === session.acpSessionId),
  );
  const isSubsequentTurn = resumedExistingSession;
  const skipStaticContext = isSubsequentTurn;
  const skipProjectInstructions =
    instSnap?.projectFile === "AGENTS.md" &&
    backendNativelyReadsAgentsMd(activeBackendKind ?? "antigravity");

  const desiredSysPrompt = systemPromptAppend?.trim() ?? "";
  const carriedNativelyByAcp =
    Boolean(desiredSysPrompt) && runtime.nativeSystemPromptApplied === desiredSysPrompt;
  const shouldInjectSystemPrompt =
    Boolean(desiredSysPrompt) &&
    !carriedNativelyByAcp &&
    (!isSubsequentTurn || appliedSystemPromptBySession.get(session.id) !== desiredSysPrompt);
  if (desiredSysPrompt) {
    appliedSystemPromptBySession.set(session.id, desiredSysPrompt);
  } else {
    appliedSystemPromptBySession.delete(session.id);
  }

  const autoDelegateSubagents = cfg.autoDelegateSubagents !== false;
  const isWorkerSession = Boolean(session.parentSessionId);
  const rosterFingerprint =
    !activeSubagent && !isWorkerSession
      ? `${autoDelegateSubagents ? "auto" : "manual"}:${allSubs
          .filter((s) => s.enabled)
          .map((s) => `${s.slug}:${s.scope ?? ""}:${s.name}:${s.description}`)
          .sort()
          .join("|")}`
      : "";
  const forceSubagentRoster =
    Boolean(rosterFingerprint) &&
    appliedSubagentRosterBySession.get(session.id) !== rosterFingerprint;
  if (rosterFingerprint) {
    appliedSubagentRosterBySession.set(session.id, rosterFingerprint);
  } else {
    appliedSubagentRosterBySession.delete(session.id);
  }

  const directiveFingerprint = `${cfg.locale ?? ""}:${Boolean(cfg.showFollowUpSuggestions)}`;
  const compactSubsequentTurn =
    isSubsequentTurn && appliedTurnDirectivesBySession.get(session.id) === directiveFingerprint;
  appliedTurnDirectivesBySession.set(session.id, directiveFingerprint);

  let effectiveCompactionSummary: string | null = !resumedExistingSession
    ? (checkpoints[0]?.summary ?? null)
    : null;
  let priorHistoryReplay: string | null = null;
  let backendHandoffContextBlock: string | null = null;

  const effectiveBackendHandoff =
    pendingBackendHandoff ??
    (!resumedExistingSession && priorBlocks.length > 0
      ? extractTrailingBackendHandoff(priorBlocks, turnId)
      : null);

  if (effectiveBackendHandoff && priorBlocks.length > 0) {
    backendHandoffContextBlock = buildBackendHandoffContextBlock(
      priorBlocks,
      effectiveBackendHandoff,
      { excludeTurnId: turnId, maxTotalChars: BACKEND_HANDOFF_DEFAULT_MAX_CHARS },
    );
  }

  if (!backendHandoffContextBlock && !resumedExistingSession && priorBlocks.length > 0) {
    const historyPlan = buildPriorHistoryReplay(priorBlocks, { excludeTurnId: turnId });
    if (historyPlan.mode === "replay" && historyPlan.replayText) {
      priorHistoryReplay = historyPlan.replayText;
    } else if (historyPlan.mode === "needs_summary") {
      let restoredSummary = buildCompactionSummary(
        historyPlan.eligibleBlocks,
        effectiveCompactionSummary,
      ).summary;
      try {
        const handoffPrompt = buildCompactionLlmPrompt({
          activeBlocks: historyPlan.eligibleBlocks,
          priorCheckpointSummary: effectiveCompactionSummary,
          locale: cfg.locale ?? null,
        });
        const llmRes = await summarizeContextWithLlm({
          sessionId: session.id,
          prompt: handoffPrompt,
          desiredModelId: acc.modelId ?? cfg.defaultModelId ?? null,
        });
        const sanitized = sanitizeLlmCompactionSummary(llmRes.summary);
        if (sanitized) {
          restoredSummary = sanitized;
        }
      } catch (err) {
        logger?.log(
          "acp",
          "warn",
          `Auto history handoff summary fell back to deterministic mode for session=${session.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      effectiveCompactionSummary = restoredSummary;
      void host
        .call("context.createCheckpoint", {
          sessionId: session.id,
          summary: restoredSummary,
          compactedBlockCount: historyPlan.eligibleBlocks.length,
          estimatedTokensBefore: historyPlan.estimatedTokens,
          estimatedTokensAfter: estimateTokens(restoredSummary),
        })
        .catch(() => {});
    }
  }

  const botStaticBlock = (() => {
    if (!botProfile) return "";
    const isPureBotSession = Boolean(!effectiveWorkspacePath && !remoteWorkspace);
    const rendered = buildBotPersonaPromptBlock(botProfile, {
      isPureBotSession,
      locale: cfg.locale,
    });
    const fingerprint = `${botProfile.id}:${botProfile.bankId}:${rendered}`;
    const prevFingerprint = appliedBotStaticBySession.get(session.id);
    if (appliedBotStaticBySession.size > 500 && !appliedBotStaticBySession.has(session.id)) {
      appliedBotStaticBySession.clear();
    }
    appliedBotStaticBySession.set(session.id, fingerprint);

    // If ACP native `_meta.antigravity.systemPrompt.append` already carries this exact
    // Bot persona (or `shouldInjectSystemPrompt` is about to inject `desiredSysPrompt`
    // which already contains it), avoid duplicating the persona block on fresh sessions.
    // On the first turn after an app restart (`resumedExistingSession` with empty in-memory
    // cache), still reinforce once in case `session/resume` kept an older system prompt.
    const isFreshlyResumedAfterRestart = skipStaticContext && prevFingerprint === undefined;
    const desiredAlreadyCarriesBot = Boolean(
      desiredSysPrompt && desiredSysPrompt.includes(rendered),
    );
    if (
      desiredAlreadyCarriesBot &&
      !isFreshlyResumedAfterRestart &&
      (carriedNativelyByAcp || shouldInjectSystemPrompt)
    ) {
      return "";
    }

    // Re-inject when persona changed mid-session, on first turn, or on first turn after restart.
    const personaChanged = prevFingerprint !== undefined && prevFingerprint !== fingerprint;
    if (skipStaticContext && !personaChanged && !isFreshlyResumedAfterRestart) return "";
    return rendered;
  })();

  const staticMemorySuffix =
    !skipStaticContext && staticMentalModelsBlock?.trim() ? staticMentalModelsBlock.trim() : "";

  const effectiveSystemPrompt = (() => {
    const base = shouldInjectSystemPrompt ? desiredSysPrompt : "";
    const extras = [botStaticBlock, staticMemorySuffix].filter(Boolean);
    if (extras.length === 0) return base || null;
    return [base, ...extras].filter(Boolean).join("\n\n");
  })();

  // Tier 2 (Dynamic): attach recalled memories strictly to the current user turn prefix
  // so the static system prompt prefix remains byte-identical for LLM Prompt Caching.
  const userTextWithDynamicRecall = dynamicRecallBlock?.trim()
    ? `${dynamicRecallBlock.trim()}\n\n${workingText}`
    : workingText;

  const effectivePrompt = buildEffectivePrompt({
    userText: userTextWithDynamicRecall,
    sessionMode: session.mode,
    systemPrompt: effectiveSystemPrompt,
    globalInstructions: undefined,
    projectInstructions: instSnap?.projectContent,
    instructionsEnabled: projectInstructionsEnabled,
    skipStaticContext,
    skipProjectInstructions,
    memories,
    activeSkill,
    activeSubagent,
    availableSubagents: allSubs,
    autoDelegateSubagents,
    isWorkerSession,
    forceSubagentRoster,
    activeCustomMode,
    referencedSnippets,
    referencedSessionContexts,
    preferredLocale: cfg.locale,
    showFollowUpSuggestions: Boolean(cfg.showFollowUpSuggestions),
    compactSubsequentTurn,
    compactionSummary: effectiveCompactionSummary,
    priorHistoryReplay,
    remoteWorkspace,
  });

  const promptWithHandoff = backendHandoffContextBlock
    ? `${backendHandoffContextBlock}\n\n${effectivePrompt}`
    : effectivePrompt;
  sharedTurnTaintTracker.beginTurn(session.id);
  sharedCamelProvenanceGuard.beginTurn(session.id, workingText);
  sharedAgentLoopDiagnostics.beginTurn(session.id);
  if (workingText.includes("<untrusted_event_payload")) {
    sharedTurnTaintTracker.markTainted(session.id, "untrusted_event_payload");
  }

  const rawPromptToSend = acc.orchestratorState
    ? `${buildOrchestratorPlanningDirective({
        plannerLabel: acc.orchestratorState.pair.planner.label,
        executorLabel: acc.orchestratorState.pair.executor.label,
        locale: cfg.locale,
        isReview: false,
      })}\n\n---\n\n${promptWithHandoff}`
    : promptWithHandoff;

  const customSecrets: CustomSecretEntry[] = [];
  const customMetas = cfg.securityPrivacy?.outboundCustomSecrets ?? [];
  if (secrets && customMetas.length > 0) {
    for (const meta of customMetas) {
      const secretVal = secrets.get(`${CUSTOM_SECRET_KEY_PREFIX}${meta.id}`);
      if (secretVal && secretVal.length >= 8) {
        customSecrets.push({ id: meta.id, label: meta.label, value: secretVal });
      }
    }
  }

  const redactionResult = sharedOutboundSecretGuard.processOutboundText(rawPromptToSend, {
    sessionId: session.id,
    modelOrEndpoint: acc.modelId ?? session.backendId ?? null,
    config: cfg.securityPrivacy,
    customSecrets,
  });
  if (redactionResult.blocked) {
    const kinds = [...new Set(redactionResult.matches.map((m) => m.kind))].join(", ");
    throw new Error(
      `出站密钥保护已拦截本次发送：检测到敏感凭据（${kinds || "secret"}），未向云端模型发送。可在「设置 → 安全与隐私」中调整处理策略。`,
    );
  }
  if (redactionResult.matches.length > 0) {
    logger?.log(
      "main",
      "info",
      `[OutboundSecretGuard] session=${session.id} action=${redactionResult.action} matched=${redactionResult.matches.length} kinds=${redactionResult.matches.map((m) => m.kind).join(",")}`,
    );
  }
  const initialPromptToSend =
    redactionResult.action === "redact" ? redactionResult.redactedText : rawPromptToSend;

  return { initialPromptToSend, effectiveCompactionSummary };
}
