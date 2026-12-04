import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import {
  type AcpSessionPool,
  type AgyProfile,
  removeNativeSessionFiles,
  resolveAgyBinary,
  resolveBackendSpawnSpec,
} from "@agy-desktop/antigravity-acp";
import {
  type AcpNormalizedEvent,
  type AgentBackendConfig,
  type AppConfig,
  type AuthProfile,
  type ContextCheckpoint,
  type EffectiveOrchestratorPair,
  isCloudOrchestratorModel,
  mergeNormalizedModelCatalog,
  normalizeModelOption,
  type Session,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import {
  buildCompactionLlmPrompt,
  buildCompactionSummary,
  type CompactionStrategy,
  estimateTokens,
  extractCompactionSource,
  sanitizeLlmCompactionSummary,
} from "../compaction.ts";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { RustHostClient } from "../hostClient.ts";
import { buildAutoTitleLlmPrompt, sanitizeLlmAutoTitle } from "../promptContext.ts";
import type { SecretStore } from "../secrets.ts";
import { LLM_AUTO_TITLE_TIMEOUT_MS, LLM_COMPACTION_TIMEOUT_MS } from "./constants.ts";
import type { TurnAccumulator } from "./types.ts";

export interface ContextCompactionContext {
  readonly userDataDir: string;
  readonly bridgesRootDir: string;
  readonly acpToolsRootDir: string;
  readonly host: RustHostClient;
  readonly secrets: SecretStore;
  readonly pool: AcpSessionPool;
  readonly logger?: DiagnosticsLogger;
  readonly activeTurns: Map<string, TurnAccumulator>;
  readonly startingTurnSessions: Set<string>;
  readonly compactingSessions: Set<string>;
  readonly appliedSystemPromptBySession: Map<string, string>;
  readonly appliedSubagentRosterBySession: Map<string, string>;
  readonly appliedTurnDirectivesBySession: Map<string, string>;
  readonly compactionSummarizer?: (input: {
    sessionId: string;
    prompt: string;
    modelId: string | null;
  }) => Promise<{ summary: string; modelId: string | null }>;
  readonly titleGenerator?: (input: {
    sessionId: string;
    prompt: string;
    modelId: string | null;
  }) => Promise<string | null>;
  emitEvent: (event: AcpNormalizedEvent) => void;
  apiKeySecretName: (slug: string) => string;
  resolveProfileDir: (slug: string) => AgyProfile;
  resolveNonAgyBackendProfile: (backendId: string) => AgyProfile;
  resolveBackendById: (backendId: string, cfg: AppConfig) => AgentBackendConfig;
  resolveSessionBackendConfig: (
    session: Pick<Session, "backendId"> | null | undefined,
    cfg?: AppConfig,
  ) => Promise<AgentBackendConfig>;
  sanitizeSessionModelForBackend: (
    rawModelId: string | null | undefined,
    sessionBackend: Pick<AgentBackendConfig, "id" | "kind"> | null | undefined,
    cfg: AppConfig | null | undefined,
  ) => string | null;
  resolveRealModelTarget: (
    desiredModelId: string | null | undefined,
    desiredThoughtLevel: string | null | undefined,
    cfg: AppConfig,
    sessionId?: string | null,
    roleForBackground?: "planner" | "executor",
    sessionBackendId?: string | null,
  ) => {
    modelId: string | null;
    thoughtLevel: string | null;
    isCustomOrch: boolean;
    orchestratorPair: EffectiveOrchestratorPair | null;
  };
  getConfig: (forceRefresh?: boolean) => Promise<AppConfig>;
  getActiveProfileRecord: (forceRefresh?: boolean) => Promise<AuthProfile>;
}

export class ContextCompactionService {
  private readonly ctx: ContextCompactionContext;

  constructor(ctx: ContextCompactionContext) {
    this.ctx = ctx;
  }

  async askSideChat(input: {
    sessionId: string;
    question: string;
    quote?: string | null;
    history?: Array<{ role: "user" | "assistant"; text: string }>;
    modelId?: string | null;
  }): Promise<{ ok: boolean; answer: string; modelId: string | null; error?: string }> {
    const question = input.question.trim();
    if (!question) {
      return { ok: false, answer: "", modelId: null, error: "追问内容不能为空。" };
    }
    try {
      const [session, cfg, blocks] = await Promise.all([
        this.ctx.host.call("session.get", { id: input.sessionId }).catch(() => null),
        this.ctx.getConfig().catch(() => null),
        this.ctx.host.call("transcript.list", { sessionId: input.sessionId }).catch(() => []),
      ]);
      const textBlocks = blocks
        .filter((b) => b.kind === "text" && (b.role === "user" || b.role === "assistant"))
        .slice(-12);
      const contextLines: string[] = [];
      let totalChars = 0;
      for (const b of textBlocks) {
        const raw =
          typeof (b.payload as Record<string, unknown>)?.text === "string"
            ? ((b.payload as Record<string, unknown>).text as string)
            : "";
        const cleaned = raw.trim().slice(0, 1200);
        if (!cleaned) continue;
        const line = `[${b.role === "user" ? "User" : "Assistant"}]: ${cleaned}`;
        if (totalChars + line.length > 10_000) break;
        contextLines.push(line);
        totalChars += line.length;
      }

      const historyLines = (input.history ?? [])
        .slice(-6)
        .filter((h) => h.text.trim().length > 0)
        .map(
          (h) =>
            `[Side-${h.role === "user" ? "User" : "Assistant"}]: ${h.text.trim().slice(0, 1000)}`,
        );

      const isZh = (cfg?.locale ?? "zh-CN") === "zh-CN";
      const promptParts = [
        isZh
          ? "你正在协助用户在「侧边追问（Side-Chat）」窗口解答临时疑问。请严格基于下方主会话上下文背景简洁、直接地回答用户问题；不要修改文件或尝试调用任何工具。"
          : "You are answering a quick side-chat question alongside the main session. Answer concisely and directly based on the main session context below without calling tools or modifying files.",
        session?.title ? `Session: ${session.title}` : "",
        contextLines.length > 0
          ? `<main_session_context>\n${contextLines.join("\n\n")}\n</main_session_context>`
          : "",
        historyLines.length > 0
          ? `<side_chat_history>\n${historyLines.join("\n")}\n</side_chat_history>`
          : "",
        input.quote?.trim()
          ? `<quoted_excerpt>\n${input.quote.trim().slice(0, 2000)}\n</quoted_excerpt>`
          : "",
        `<side_question>\n${question}\n</side_question>`,
      ].filter(Boolean);

      const sessionBackend = cfg ? await this.ctx.resolveSessionBackendConfig(session, cfg) : null;
      const isNonAgySession = Boolean(
        sessionBackend
          ? sessionBackend.kind !== "antigravity"
          : session?.backendId && session.backendId !== "antigravity",
      );
      const sanitizedSessionModelId = this.ctx.sanitizeSessionModelForBackend(
        session?.modelId,
        sessionBackend,
        cfg,
      );
      const res = await this.summarizeContextWithLlm({
        sessionId: input.sessionId,
        prompt: promptParts.join("\n\n"),
        desiredModelId:
          input.modelId ??
          sanitizedSessionModelId ??
          (isNonAgySession ? null : (cfg?.defaultModelId ?? null)),
        timeoutMs: 60_000,
        sessionPrefix: "__sidechat__",
        skipCustomHook: true,
      });

      return {
        ok: true,
        answer: res.summary.trim(),
        modelId: res.modelId,
      };
    } catch (err) {
      return {
        ok: false,
        answer: "",
        modelId: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async summarizeContextWithLlm(input: {
    sessionId: string;
    prompt: string;
    desiredModelId: string | null;
    timeoutMs?: number;
    sessionPrefix?: string;
    skipCustomHook?: boolean;
  }): Promise<{ summary: string; modelId: string | null }> {
    if (this.ctx.compactionSummarizer && !input.skipCustomHook) {
      return await this.ctx.compactionSummarizer({
        sessionId: input.sessionId,
        prompt: input.prompt,
        modelId: input.desiredModelId,
      });
    }

    const [cfg, session] = await Promise.all([
      this.ctx.getConfig(),
      this.ctx.host.call("session.get", { id: input.sessionId }).catch(() => null),
    ]);
    const sessionBackend = await this.ctx.resolveSessionBackendConfig(session, cfg);
    const sanitizedDesiredModel = this.ctx.sanitizeSessionModelForBackend(
      input.desiredModelId,
      sessionBackend,
      cfg,
    );
    const rawDesiredModelId =
      sanitizedDesiredModel ??
      (sessionBackend.kind === "antigravity" ? (cfg.defaultModelId ?? null) : null);
    const resolvedCompactionTarget = this.ctx.resolveRealModelTarget(
      rawDesiredModelId,
      "low",
      cfg,
      input.sessionId,
      "executor",
      sessionBackend.id,
    );

    let targetBackend = sessionBackend;
    const executorBackendId = resolvedCompactionTarget.orchestratorPair?.executor.backendId?.trim();
    if (executorBackendId && executorBackendId !== sessionBackend.id) {
      try {
        targetBackend = this.ctx.resolveBackendById(executorBackendId, cfg);
      } catch {
        targetBackend = sessionBackend;
      }
    }

    const prefix = input.sessionPrefix ?? "__compact__";
    const timeoutMs = input.timeoutMs ?? LLM_COMPACTION_TIMEOUT_MS;
    const compactSessionId = `${prefix}-${input.sessionId.slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}`;
    let compactAcpSessionId: string | null = null;
    let agProfileDir: AgyProfile | null = null;
    const textChunks: string[] = [];

    const compactionCallbacks = {
      onEvent: (event: AcpNormalizedEvent) => {
        if (event.type === "text_delta" && event.delta) {
          textChunks.push(event.delta);
        }
      },
      evaluatePermission: async () => ({
        decision: "deny" as const,
        toolKey: "compaction",
        reason: "Tools are disabled during context compaction",
      }),
      awaitUserPermission: async () => ({ decision: "deny" as const }),
      awaitUserAsk: async () => ({ optionIds: [] }),
      readWorkspaceTextFile: async () => {
        throw new Error("File access is disabled during context compaction");
      },
    };

    try {
      const { runtime, started } =
        targetBackend.kind === "antigravity"
          ? await (async () => {
              const active = await this.ctx.getActiveProfileRecord();
              const profileDir = this.ctx.resolveProfileDir(active.slug);
              agProfileDir = profileDir;
              const resolved = resolveAgyBinary(
                targetBackend.command?.trim() || cfg.agyBinaryOverride,
              );
              if (!resolved.found || !resolved.path) {
                throw new Error("agy binary not found for LLM compaction.");
              }
              return await this.ctx.pool.ensureStarted({
                sessionId: compactSessionId,
                cwd: os.tmpdir(),
                additionalDirs: [],
                mcpServers: [],
                backendId: targetBackend.id,
                backendKind: targetBackend.kind,
                binaryPath: resolved.path,
                profile: profileDir,
                authMethod: active.authMethod,
                apiKey: this.ctx.secrets.get(this.ctx.apiKeySecretName(active.slug)),
                vertexProject: active.vertexProject,
                vertexLocation: active.vertexLocation,
                vertexCredentialsPath: active.vertexCredentialsPath,
                networkProxy: cfg.networkProxy,
                // Match shared AcpProcessHost hostKey so compaction reuses the warm process (~50ms attach, 0 extra RAM)
                includeDefaultCustomizations: true,
                callbacks: compactionCallbacks,
              });
            })()
          : await (async () => {
              const spawnOverride = resolveBackendSpawnSpec(targetBackend, {
                networkProxy: cfg.networkProxy,
                profilesRootDir: path.join(this.ctx.userDataDir, "backend-profiles"),
                bridgesRootDir: this.ctx.bridgesRootDir,
                acpToolsRootDir: this.ctx.acpToolsRootDir,
              });
              return await this.ctx.pool.ensureStarted({
                sessionId: compactSessionId,
                cwd: os.tmpdir(),
                additionalDirs: [],
                mcpServers: [],
                backendId: targetBackend.id,
                backendKind: targetBackend.kind,
                spawnOverride,
                binaryPath: spawnOverride.command,
                profile: this.ctx.resolveNonAgyBackendProfile(targetBackend.id),
                authMethod: "oauth-personal",
                networkProxy: cfg.networkProxy,
                includeDefaultCustomizations: false,
                callbacks: compactionCallbacks,
              });
            })();
      compactAcpSessionId = started?.acpSessionId ?? runtime.nativeSessionId ?? null;

      const targetModel = resolvedCompactionTarget.modelId;
      if (targetModel && targetModel !== runtime.currentModel) {
        await runtime.setModel(targetModel).catch(() => {});
      }

      const discoveredModels =
        runtime.availableModels.length > 0 ? runtime.availableModels : (started?.models ?? []);
      if (targetBackend.kind === "antigravity") {
        const modelCatalog =
          discoveredModels.length > 0
            ? mergeNormalizedModelCatalog(discoveredModels, cfg.cachedModels)
            : cfg.cachedModels.map(normalizeModelOption);
        const activeModelObj = modelCatalog.find(
          (m) => m.id === (runtime.currentModel ?? targetModel),
        );
        const isActiveOrch = isCloudOrchestratorModel(
          activeModelObj ?? runtime.currentModel ?? targetModel,
        );
        const fastThought = isActiveOrch
          ? null
          : (activeModelObj?.thoughtLevels.find((lvl) => /low|minimal|none|off/i.test(lvl.value))
              ?.value ??
            activeModelObj?.thoughtLevels[0]?.value ??
            "low");
        if (!isActiveOrch && fastThought && fastThought !== runtime.currentThought) {
          await runtime.setThoughtLevel(fastThought).catch(() => {});
        }
      } else if (discoveredModels.length > 0) {
        const activeModelObj = discoveredModels.find(
          (m) => m.id === (runtime.currentModel ?? targetModel),
        );
        if (activeModelObj && activeModelObj.thoughtLevels.length > 0) {
          const fastThought =
            activeModelObj.thoughtLevels.find((lvl) => /low|minimal|none|off/i.test(lvl.value))
              ?.value ?? activeModelObj.thoughtLevels[0]?.value;
          if (fastThought && fastThought !== runtime.currentThought) {
            await runtime.setThoughtLevel(fastThought).catch(() => {});
          }
        }
      }

      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          void runtime.cancel().catch(() => {});
          reject(new Error(`Isolated LLM prompt (${prefix}) timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      });

      const promptRes = await Promise.race([
        runtime.sendPrompt(`${prefix}-${crypto.randomUUID().slice(0, 8)}`, input.prompt, []),
        timeoutPromise,
      ]).finally(() => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      });

      if (promptRes.turnFailure) {
        throw new Error(promptRes.turnFailure.message || "LLM compaction turn failed");
      }

      return {
        summary: textChunks.join(""),
        modelId: runtime.currentModel ?? targetModel,
      };
    } finally {
      await this.ctx.pool.closeSession(compactSessionId).catch(() => {});
      if (agProfileDir && compactAcpSessionId) {
        await removeNativeSessionFiles(agProfileDir, compactAcpSessionId).catch(() => {});
      }
    }
  }

  async refineAutoTitleAsync(acc: TurnAccumulator): Promise<void> {
    const seed = acc.autoTitleSeed;
    if (!seed) return;
    // Skip very short greetings or trivial 1-word messages where the rule title is already ideal
    if (seed.userPrompt.trim().length < 8 && acc.textContent.trim().length < 40) return;

    const currentSession = await this.ctx.host
      .call("session.get", { id: acc.sessionId })
      .catch(() => null);
    if (
      !currentSession ||
      currentSession.titleSource === "user" ||
      currentSession.title !== seed.placeholderTitle
    ) {
      return;
    }

    const prompt = buildAutoTitleLlmPrompt({
      userPrompt: seed.userPrompt,
      assistantPreview: acc.textContent,
      locale: seed.locale,
    });

    let rawTitle: string | null = null;
    if (this.ctx.titleGenerator) {
      rawTitle = await this.ctx.titleGenerator({
        sessionId: acc.sessionId,
        prompt,
        modelId: acc.modelId,
      });
    } else {
      const res = await this.summarizeContextWithLlm({
        sessionId: acc.sessionId,
        prompt,
        desiredModelId: acc.modelId,
        timeoutMs: LLM_AUTO_TITLE_TIMEOUT_MS,
        sessionPrefix: "__title__",
        skipCustomHook: true,
      });
      rawTitle = res.summary;
    }

    const refined = rawTitle ? sanitizeLlmAutoTitle(rawTitle) : null;
    if (!refined || refined === seed.placeholderTitle) return;

    // Re-verify the user did not manually rename the session while the title call was in flight
    const latest = await this.ctx.host.call("session.get", { id: acc.sessionId }).catch(() => null);
    if (!latest || latest.titleSource === "user" || latest.title !== seed.placeholderTitle) {
      return;
    }

    await this.ctx.host.call("session.update", {
      id: acc.sessionId,
      title: refined,
      titleSource: "auto",
    });
    this.ctx.emitEvent({ type: "sessions_updated", sessionId: acc.sessionId });
  }

  async compactSession(
    sessionId: string,
    options?: { focus?: string },
  ): Promise<{
    checkpoint: ContextCheckpoint;
    block: TranscriptBlock;
    strategy: CompactionStrategy;
    modelId: string | null;
    fallbackReason: string | null;
  }> {
    if (this.ctx.activeTurns.has(sessionId) || this.ctx.startingTurnSessions.has(sessionId)) {
      throw new Error("Cannot compact context while a turn is currently running.");
    }
    if (this.ctx.compactingSessions.has(sessionId)) {
      throw new Error("Context compaction is already in progress for this session.");
    }

    this.ctx.compactingSessions.add(sessionId);
    try {
      const [session, cfg, blocks, existingCheckpoints] = await Promise.all([
        this.ctx.host.call("session.get", { id: sessionId }).catch(() => null),
        this.ctx.getConfig().catch(() => null),
        this.ctx.host.call("transcript.list", { sessionId }),
        this.ctx.host.call("context.listCheckpoints", { sessionId }),
      ]);

      const priorSummary = existingCheckpoints[0]?.summary ?? null;
      const source = extractCompactionSource(blocks, priorSummary);
      const fallbackResult = buildCompactionSummary(blocks, priorSummary);

      let finalSummary = fallbackResult.summary;
      let strategy: CompactionStrategy = "fallback";
      let usedModelId: string | null = null;
      let fallbackReason: string | null = null;

      if (source.activeBlocks.length > 0) {
        const llmPrompt = buildCompactionLlmPrompt({
          activeBlocks: source.activeBlocks,
          priorCheckpointSummary: priorSummary,
          locale: cfg?.locale ?? null,
          focusInstruction: options?.focus ?? null,
        });
        const startedAt = Date.now();
        try {
          const sessionBackend = cfg
            ? await this.ctx.resolveSessionBackendConfig(session, cfg)
            : null;
          const isNonAgySession = Boolean(
            sessionBackend
              ? sessionBackend.kind !== "antigravity"
              : session?.backendId && session.backendId !== "antigravity",
          );
          const sanitizedSessionModelId = this.ctx.sanitizeSessionModelForBackend(
            session?.modelId,
            sessionBackend,
            cfg,
          );
          const llmRes = await this.summarizeContextWithLlm({
            sessionId,
            prompt: llmPrompt,
            desiredModelId:
              sanitizedSessionModelId ?? (isNonAgySession ? null : (cfg?.defaultModelId ?? null)),
          });
          const sanitized = sanitizeLlmCompactionSummary(llmRes.summary);
          if (sanitized) {
            finalSummary = sanitized;
            strategy = "llm";
            usedModelId = llmRes.modelId;
            this.ctx.logger?.log(
              "acp",
              "info",
              `LLM context compaction succeeded for session=${sessionId} model=${usedModelId ?? "default"} blocks=${source.activeBlocks.length} elapsedMs=${Date.now() - startedAt}`,
            );
          } else {
            fallbackReason = "LLM returned an empty or unusable summary";
            this.ctx.logger?.log(
              "acp",
              "warn",
              `LLM compaction output rejected for session=${sessionId}; falling back to deterministic summary`,
            );
          }
        } catch (err) {
          fallbackReason = err instanceof Error ? err.message : String(err);
          this.ctx.logger?.log(
            "acp",
            "warn",
            `LLM compaction failed for session=${sessionId} (${fallbackReason}); falling back to deterministic summary`,
          );
        }
      } else {
        fallbackReason = "No new messages since the last checkpoint";
      }

      const estimatedTokensAfter = estimateTokens(finalSummary);
      const checkpoint = await this.ctx.host.call("context.createCheckpoint", {
        sessionId,
        summary: finalSummary,
        compactedBlockCount: source.activeBlocks.length,
        estimatedTokensBefore: source.estimatedTokensBefore,
        estimatedTokensAfter,
      });

      const block = await this.ctx.host.call("transcript.appendBlock", {
        sessionId,
        turnId: null,
        role: "system",
        kind: "compaction",
        payload: {
          checkpointId: checkpoint.id,
          summary: checkpoint.summary,
          compactedBlockCount: checkpoint.compactedBlockCount,
          estimatedTokensBefore: checkpoint.estimatedTokensBefore,
          estimatedTokensAfter: checkpoint.estimatedTokensAfter,
          strategy,
          modelId: usedModelId,
          ...(fallbackReason ? { fallbackReason } : {}),
        },
      });

      // Reset remote ACP session ID and tear down old runtime ONLY AFTER checkpoint succeeds
      this.ctx.appliedSystemPromptBySession.delete(sessionId);
      this.ctx.appliedSubagentRosterBySession.delete(sessionId);
      this.ctx.appliedTurnDirectivesBySession.delete(sessionId);
      await this.ctx.host.call("session.update", { id: sessionId, acpSessionId: null });
      await this.ctx.pool.closeSession(sessionId);
      await this.ctx.pool.closeSessionSlotsByPrefix(`${sessionId}::orch::`).catch(() => {});

      return {
        checkpoint,
        block,
        strategy,
        modelId: usedModelId,
        fallbackReason,
      };
    } finally {
      this.ctx.compactingSessions.delete(sessionId);
    }
  }
}
