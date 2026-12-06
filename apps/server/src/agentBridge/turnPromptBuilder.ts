import type {
  AcpMcpServerInput,
  AcpSessionPool,
  AcpSessionRuntime,
} from "@agy-desktop/antigravity-acp";
import {
  type AgentBackendConfig,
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
import { sanitizePersonaField } from "../memory/sanitizeMemoryText.ts";
import {
  buildEffectivePrompt,
  buildOrchestratorPlanningDirective,
  resolveFileLineReferences,
} from "../promptContext.ts";
import { buildSessionHandoffContext } from "../sessionContextHandoff.ts";
import type { BackendConfigVault } from "./backendConfigVault.ts";
import type { RuntimePrewarmController } from "./runtimePrewarm.ts";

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

  const desiredModel =
    orchestratorModeEnabled && orchPair ? orchPair.planner.modelId : realModelTarget.modelId;

  if (desiredModel && desiredModel.trim().length > 0 && desiredModel !== runtime.currentModel) {
    await runtime.setModel(desiredModel).catch(() => {});
  }
  acc.modelId = runtime.currentModel ?? (desiredModel || acc.modelId);
  const discoveredModels =
    runtime.availableModels.length > 0 ? runtime.availableModels : (started?.models ?? []);
  const modelCatalog = isActiveStageAgy
    ? discoveredModels.length > 0
      ? mergeNormalizedModelCatalog(discoveredModels, cfg.cachedModels)
      : cfg.cachedModels.map(normalizeModelOption)
    : discoveredModels.map(normalizeModelOption);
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
  const skipProjectInstructions = instSnap?.projectFile === "AGENTS.md";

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
    const safeName =
      sanitizePersonaField(botProfile.name, {
        singleLine: true,
        stripBrackets: true,
        maxChars: 80,
      }) || "Assistant";
    const safePrompt = sanitizePersonaField(botProfile.systemPrompt, { maxChars: 4000 });
    const safeMission = sanitizePersonaField(botProfile.mission, { maxChars: 2000 });
    const safePinnedNotes = (botProfile.pinnedNotes ?? [])
      .map((note) => sanitizePersonaField(note, { maxChars: 600 }))
      .filter(Boolean)
      .slice(0, 12);
    const parts: string[] = [];
    parts.push(`[BOT PERSONA: ${safeName}]`);
    if (safePrompt) {
      parts.push(safePrompt);
    }
    if (safeMission) {
      parts.push(`Mission: ${safeMission}`);
    }
    if (safePinnedNotes.length > 0) {
      parts.push(
        `[BOT PINNED NOTES (L1 · Always-On)]\n${safePinnedNotes.map((n) => `- ${n}`).join("\n")}`,
      );
    }
    if (botProfile.sandboxPolicy === "read-only") {
      parts.push(
        "[BOT SANDBOX POLICY: READ-ONLY]\nDo not modify files, run destructive shell commands, or mutate external state without explicit user approval.",
      );
    }
    const rendered = parts.join("\n");
    const fingerprint = `${botProfile.id}:${botProfile.bankId}:${rendered}`;
    const prevFingerprint = appliedBotStaticBySession.get(session.id);
    if (appliedBotStaticBySession.size > 500 && !appliedBotStaticBySession.has(session.id)) {
      appliedBotStaticBySession.clear();
    }
    appliedBotStaticBySession.set(session.id, fingerprint);
    // Inject on first turn (or context rebuild), and also re-inject incrementally
    // when the user edits this Bot's persona/mission/bankId during an existing session.
    const personaChanged = prevFingerprint !== undefined && prevFingerprint !== fingerprint;
    if (skipStaticContext && !personaChanged) return "";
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
  const initialPromptToSend = acc.orchestratorState
    ? `${buildOrchestratorPlanningDirective({
        plannerLabel: acc.orchestratorState.pair.planner.label,
        executorLabel: acc.orchestratorState.pair.executor.label,
        locale: cfg.locale,
        isReview: false,
      })}\n\n---\n\n${promptWithHandoff}`
    : promptWithHandoff;

  return { initialPromptToSend, effectiveCompactionSummary };
}
