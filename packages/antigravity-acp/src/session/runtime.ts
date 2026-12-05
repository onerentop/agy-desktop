import type * as acp from "@agentclientprotocol/sdk";
import {
  type AttachmentInput,
  isCloudOrchestratorModel,
  type ModelOption,
  mergeNormalizedModelCatalog,
  type SlashCommand,
} from "@agy-desktop/shared";
import { buildPromptContentBlocks } from "../attachments.ts";
import type { AcpProcessHost, AcpRuntimeRetryNotice, AcpSessionSlot } from "../processHost.ts";
import {
  createReadCompletionRepair,
  normalizeSlashCommands,
  parseAcpConfigOptions,
} from "../protocol.ts";
import {
  type AntigravityTurnFailure,
  inspectNativeTurnOutcome,
  readLastNativeStepIndex,
} from "../turn-outcome.ts";
import { TurnStreamTimer, UsageLedgerNormalizer } from "../usage-telemetry.ts";
import {
  bestEffortCloseAcpSession,
  bestEffortDeleteAcpSession,
  createDedicatedProcessHost,
  openOrResumeAcpSession,
} from "./processLifecycle.ts";
import type {
  AcpAccountTier,
  AcpHostCallbacks,
  AcpSessionAttachOptions,
  AcpSessionRuntimeOptions,
  AcpSessionStartResult,
} from "./types.ts";
import {
  type AcpUpdateHandlerContext,
  handleAcpElicitationRequest,
  handleAcpPermissionRequest,
  handleAcpSessionUpdate,
} from "./updateHandler.ts";
import { parseAcpAccountTier } from "./usageParser.ts";

export class AcpSessionRuntime {
  private host: AcpProcessHost | null = null;
  private readonly ownsHost: boolean;
  private boundSessionId: string;
  private boundCwd: string;
  private boundCallbacks: AcpHostCallbacks;
  private appliedNativeSystemPrompt: string | null = null;
  private acpSessionId: string | null = null;
  private activeTurnId: string | null = null;
  private inFlightPromptCount = 0;
  private turnEmittedText = false;
  private models: ModelOption[] = [];
  private currentModelId: string | null = null;
  private currentThoughtLevel: string | null = null;
  private modelConfigId = "model";
  private thoughtConfigId = "thought_level";
  private legacySetModelOnly = false;
  private commands: SlashCommand[] = [];
  private availableModes: Array<{ id: string; name: string; description?: string }> = [];
  private currentModeId: string | null = null;
  private suppressingLoadReplay = false;
  private accountTier: AcpAccountTier | null = null;
  private closed = false;
  private readonly activePromptAborters = new Set<(err: Error) => void>();
  private readonly readRepair = createReadCompletionRepair();
  private readonly streamTimer = new TurnStreamTimer();
  private readonly usageLedger = new UsageLedgerNormalizer();
  private readonly options: AcpSessionRuntimeOptions;
  private readonly updateCtx: AcpUpdateHandlerContext;

  constructor(options: AcpSessionRuntimeOptions) {
    this.options = options;
    this.boundSessionId = options.sessionId;
    this.boundCwd = options.cwd;
    this.boundCallbacks = options.callbacks;
    if (options.sharedHost) {
      this.host = options.sharedHost;
      this.ownsHost = false;
    } else {
      this.ownsHost = true;
    }
    this.updateCtx = {
      getBoundSessionId: () => this.boundSessionId,
      getBoundCallbacks: () => this.boundCallbacks,
      isSuppressingLoadReplay: () => this.suppressingLoadReplay,
      getActiveTurnId: () => this.activeTurnId,
      markTurnEmittedText: () => {
        this.turnEmittedText = true;
      },
      getModels: () => this.models,
      setModels: (models) => {
        this.models = models;
      },
      getCurrentModelId: () => this.currentModelId,
      setCurrentModelId: (modelId) => {
        this.currentModelId = modelId;
      },
      getCurrentThoughtLevel: () => this.currentThoughtLevel,
      setCurrentThoughtLevel: (level) => {
        this.currentThoughtLevel = level;
      },
      setModelConfigId: (id) => {
        this.modelConfigId = id;
      },
      setThoughtConfigId: (id) => {
        this.thoughtConfigId = id;
      },
      setCommands: (commands) => {
        this.commands = commands;
      },
      setCurrentModeId: (modeId) => {
        this.currentModeId = modeId;
      },
      streamTimer: this.streamTimer,
      usageLedger: this.usageLedger,
      readRepair: this.readRepair,
    };
  }

  private get connection(): acp.ClientConnection | null {
    return this.host?.connection ?? null;
  }

  get hostPid(): number | null {
    return this.host?.pid ?? null;
  }

  get isRunning(): boolean {
    return !this.closed && Boolean(this.host?.isRunning);
  }

  get isPrewarmed(): boolean {
    return !this.closed && Boolean(this.host?.isReady);
  }

  get isSessionAttached(): boolean {
    return this.isRunning && this.acpSessionId !== null;
  }

  get supportsAdditionalDirectories(): boolean {
    return Boolean(this.host?.supportsAdditionalDirectories);
  }

  get supportsSessionClose(): boolean {
    return Boolean(this.host?.supportsSessionClose);
  }

  get supportsSystemPromptAppend(): boolean {
    return Boolean(this.host?.supportsSystemPromptAppend);
  }

  get nativeSystemPromptApplied(): string | null {
    return this.appliedNativeSystemPrompt;
  }

  get availableModels(): ModelOption[] {
    return this.models;
  }

  get availableCommands(): SlashCommand[] {
    return this.commands;
  }

  get isTurnActive(): boolean {
    return this.inFlightPromptCount > 0 || this.activeTurnId !== null;
  }

  get canSteer(): boolean {
    return this.host?.steersWithPrompt ?? true;
  }

  get nativeSessionId(): string | null {
    return this.acpSessionId;
  }

  get currentModel(): string | null {
    return this.currentModelId;
  }

  get currentThought(): string | null {
    return this.currentThoughtLevel;
  }

  get tier(): AcpAccountTier | null {
    return this.accountTier;
  }

  private createSlot(acpSessionId: string): AcpSessionSlot {
    return {
      acpSessionId,
      handleSessionUpdate: (notification) => handleAcpSessionUpdate(this.updateCtx, notification),
      handlePermissionRequest: (params) => handleAcpPermissionRequest(this.updateCtx, params),
      handleElicitationRequest: (params) => handleAcpElicitationRequest(this.updateCtx, params),
      handleReadTextFile: (params) => this.handleReadTextFile(params),
      onAuthorizationUrl: (url) => {
        if (!this.closed) {
          this.boundCallbacks.onEvent({ type: "auth_url", url });
        }
      },
      onRetryNotice: (notice: AcpRuntimeRetryNotice) => {
        if (!this.closed && this.activeTurnId && this.boundSessionId) {
          this.boundCallbacks.onEvent({
            type: "runtime_status",
            sessionId: this.boundSessionId,
            status: "waiting_model",
            message: notice.summary,
            isRateLimit: notice.isRateLimit,
            retryAttempt: notice.attempt,
            modelId: this.currentModelId,
          });
        }
      },
      onHostExit: (reason: string) => {
        if (this.closed) return;
        this.closed = true;
        this.abortInFlightPrompts(new Error(reason));
        if (this.boundSessionId) {
          this.boundCallbacks.onEvent({
            type: "runtime_status",
            sessionId: this.boundSessionId,
            status: "error",
            message: reason,
          });
        }
      },
      isTurnActive: () => this.isTurnActive,
    };
  }

  /**
   * Phase 1: Ensures the underlying `AcpProcessHost` (shared or dedicated) has spawned,
   * performed `initialize`, and completed `authenticate`.
   */
  async prewarm(): Promise<void> {
    if (this.closed) {
      throw new Error("ACP session runtime is closed");
    }
    if (this.host?.isReady) return;

    if (this.boundSessionId && this.ownsHost) {
      this.boundCallbacks.onEvent({
        type: "runtime_status",
        sessionId: this.boundSessionId,
        status: "starting",
        message: "正在启动 Antigravity ACP 运行时...",
      });
    }

    if (!this.host) {
      this.host = createDedicatedProcessHost({
        options: this.options,
        getBoundCwd: () => this.boundCwd,
        getBoundSessionId: () => this.boundSessionId,
        getBoundCallbacks: () => this.boundCallbacks,
        isClosed: () => this.closed,
        hasAcpSession: () => Boolean(this.acpSessionId),
      });
    }

    await this.host.ensureReady();
  }

  /**
   * Phase 2: Binds a concrete desktop session (`sessionId`, `cwd`, `mcpServers`, `callbacks`)
   * to the ready `AcpProcessHost` via `session/new` or `session/resume` (~40-70ms on warm host).
   */
  async attachSession(binding: AcpSessionAttachOptions): Promise<AcpSessionStartResult> {
    this.boundSessionId = binding.sessionId;
    this.boundCwd = binding.cwd;
    this.boundCallbacks = binding.callbacks;

    if (!this.host?.isReady) {
      await this.prewarm();
    }
    const host = this.host;
    if (!host?.connection) {
      throw new Error("ACP connection is not initialized");
    }

    if (this.acpSessionId) {
      host.unregisterSession(this.acpSessionId);
      this.acpSessionId = null;
    }
    this.streamTimer.reset();
    this.usageLedger.resetSession();

    const { sessionResp, appliedNativeSystemPrompt } = await openOrResumeAcpSession({
      host,
      options: this.options,
      binding,
      createSlot: (acpSid) => this.createSlot(acpSid),
      setSuppressingLoadReplay: (value) => {
        this.suppressingLoadReplay = value;
      },
    });
    this.appliedNativeSystemPrompt = appliedNativeSystemPrompt;

    this.acpSessionId = sessionResp.sessionId;
    host.registerSession(this.createSlot(sessionResp.sessionId));

    const parsedTier = parseAcpAccountTier(sessionResp._meta);
    if (parsedTier) {
      this.accountTier = parsedTier;
    }
    const rawSessionResp = sessionResp as unknown as Record<string, unknown>;
    if (rawSessionResp.availableCommands !== undefined) {
      this.commands = normalizeSlashCommands(rawSessionResp.availableCommands);
    }
    const parsedConfig = parseAcpConfigOptions(
      sessionResp.configOptions,
      rawSessionResp.models,
      rawSessionResp.modes,
    );
    if (parsedConfig.modes && parsedConfig.modes.length > 0) {
      this.availableModes = parsedConfig.modes;
    }
    if (parsedConfig.currentModeId !== undefined) {
      this.currentModeId = parsedConfig.currentModeId;
    }
    if (parsedConfig.modelConfigId) this.modelConfigId = parsedConfig.modelConfigId;
    if (parsedConfig.thoughtConfigId) this.thoughtConfigId = parsedConfig.thoughtConfigId;
    this.legacySetModelOnly = Boolean(
      parsedConfig.legacySetModelOnly && !parsedConfig.modelConfigId,
    );
    this.models = mergeNormalizedModelCatalog(parsedConfig.models, this.models);
    this.currentModelId = parsedConfig.currentModelId;
    this.currentThoughtLevel = parsedConfig.currentThoughtLevel;

    if (this.models.length > 0) {
      this.boundCallbacks.onEvent({
        type: "config_options_updated",
        sessionId: this.boundSessionId,
        models: this.models,
        currentModelId: this.currentModelId,
        currentThoughtLevel: this.currentThoughtLevel,
      });
    }

    this.boundCallbacks.onEvent({
      type: "runtime_status",
      sessionId: this.boundSessionId,
      status: "ready",
    });

    return {
      acpSessionId: sessionResp.sessionId,
      agentVersion: host.agentVersion,
      compatibleVersion: host.compatibleVersion,
      steersWithPrompt: host.steersWithPrompt,
      supportsSystemPromptAppend: host.supportsSystemPromptAppend,
      nativeSystemPromptApplied: this.appliedNativeSystemPrompt,
      models: this.models,
      currentModelId: this.currentModelId,
      currentThoughtLevel: this.currentThoughtLevel,
      commands: this.commands,
      accountTier: this.accountTier,
    };
  }

  /**
   * Re-binds a project-ready runtime (which already completed `session/new` for the same
   * workspace and MCP topology) to a concrete desktop `sessionId` and live callbacks in 0ms
   * without issuing another `session/new` RPC round-trip.
   */
  rebindSession(sessionId: string, callbacks: AcpHostCallbacks): AcpSessionStartResult {
    if (!this.isRunning || !this.acpSessionId || !this.host) {
      throw new Error("Cannot rebind ACP runtime without an active attached session");
    }
    this.boundSessionId = sessionId;
    this.boundCallbacks = callbacks;

    if (this.models.length > 0) {
      this.boundCallbacks.onEvent({
        type: "config_options_updated",
        sessionId: this.boundSessionId,
        models: this.models,
        currentModelId: this.currentModelId,
        currentThoughtLevel: this.currentThoughtLevel,
      });
    }
    this.boundCallbacks.onEvent({
      type: "runtime_status",
      sessionId: this.boundSessionId,
      status: "ready",
    });

    return {
      acpSessionId: this.acpSessionId,
      agentVersion: this.host.agentVersion,
      compatibleVersion: this.host.compatibleVersion,
      steersWithPrompt: this.host.steersWithPrompt,
      supportsSystemPromptAppend: this.host.supportsSystemPromptAppend,
      nativeSystemPromptApplied: this.appliedNativeSystemPrompt,
      models: this.models,
      currentModelId: this.currentModelId,
      currentThoughtLevel: this.currentThoughtLevel,
      commands: this.commands,
      accountTier: this.accountTier,
    };
  }

  async start(): Promise<AcpSessionStartResult> {
    await this.prewarm();
    return await this.attachSession({
      sessionId: this.options.sessionId,
      cwd: this.options.cwd,
      additionalDirs: this.options.additionalDirs,
      mcpServers: this.options.mcpServers,
      systemPromptAppend: this.options.systemPromptAppend,
      resumeAcpSessionId: this.options.resumeAcpSessionId,
      callbacks: this.options.callbacks,
    });
  }

  async setModel(modelId: string): Promise<void> {
    if (!this.connection || !this.acpSessionId) return;
    let resp: unknown;
    if (this.legacySetModelOnly) {
      await this.connection.agent.request("session/set_model", {
        sessionId: this.acpSessionId,
        modelId,
      });
      this.currentModelId = modelId;
      return;
    }
    try {
      resp = await this.connection.agent.request("session/set_config_option", {
        sessionId: this.acpSessionId,
        configId: this.modelConfigId,
        value: modelId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = (err as { code?: unknown })?.code;
      if (code === -32601 || /method not found/i.test(msg)) {
        await this.connection.agent.request("session/set_model", {
          sessionId: this.acpSessionId,
          modelId,
        });
        this.legacySetModelOnly = true;
        this.currentModelId = modelId;
        return;
      }
      throw err;
    }
    const parsed = parseAcpConfigOptions((resp as Record<string, unknown>).configOptions);
    if (parsed.modelConfigId) this.modelConfigId = parsed.modelConfigId;
    if (parsed.thoughtConfigId) this.thoughtConfigId = parsed.thoughtConfigId;
    if (parsed.models.length > 0) {
      this.models = mergeNormalizedModelCatalog(parsed.models, this.models);
      this.currentModelId = parsed.currentModelId ?? modelId;
      const activeObj =
        this.models.find((m) => m.id === this.currentModelId) ?? this.currentModelId;
      this.currentThoughtLevel = isCloudOrchestratorModel(activeObj)
        ? null
        : parsed.currentThoughtLevel;
      this.boundCallbacks.onEvent({
        type: "config_options_updated",
        sessionId: this.boundSessionId,
        models: this.models,
        currentModelId: this.currentModelId,
        currentThoughtLevel: this.currentThoughtLevel,
      });
    } else {
      this.currentModelId = modelId;
      const modelObj = this.models.find((m) => m.id === modelId) ?? modelId;
      if (isCloudOrchestratorModel(modelObj)) {
        this.currentThoughtLevel = null;
      }
    }
  }

  async setThoughtLevel(thoughtLevel: string): Promise<void> {
    if (!this.connection || !this.acpSessionId) return;
    const resp = await this.connection.agent.request("session/set_config_option", {
      sessionId: this.acpSessionId,
      configId: this.thoughtConfigId,
      value: thoughtLevel,
    });
    const parsed = parseAcpConfigOptions((resp as Record<string, unknown>).configOptions);
    if (parsed.modelConfigId) this.modelConfigId = parsed.modelConfigId;
    if (parsed.thoughtConfigId) this.thoughtConfigId = parsed.thoughtConfigId;
    if (parsed.models.length > 0) {
      this.models = mergeNormalizedModelCatalog(parsed.models, this.models);
    }
    const activeObj = this.models.find((m) => m.id === this.currentModelId) ?? this.currentModelId;
    this.currentThoughtLevel = isCloudOrchestratorModel(activeObj)
      ? null
      : (parsed.currentThoughtLevel ?? thoughtLevel);
    if (parsed.models.length > 0) {
      this.boundCallbacks.onEvent({
        type: "config_options_updated",
        sessionId: this.boundSessionId,
        models: this.models,
        currentModelId: this.currentModelId,
        currentThoughtLevel: this.currentThoughtLevel,
      });
    }
  }

  private emitPromptResponseUsage(
    turnId: string,
    result: unknown,
    options?: { isSteerDelta?: boolean },
  ): void {
    const usageObj = (result as { usage?: Record<string, unknown> | null } | null)?.usage;
    if (!usageObj || typeof usageObj !== "object") return;
    const inputTokens = typeof usageObj.inputTokens === "number" ? usageObj.inputTokens : 0;
    const outputTokens = typeof usageObj.outputTokens === "number" ? usageObj.outputTokens : 0;
    const thinkingTokens =
      typeof usageObj.thoughtTokens === "number"
        ? usageObj.thoughtTokens
        : typeof usageObj.thinkingTokens === "number"
          ? usageObj.thinkingTokens
          : 0;
    const cachedReadTokens =
      typeof usageObj.cachedReadTokens === "number"
        ? usageObj.cachedReadTokens
        : typeof usageObj.cacheReadTokens === "number"
          ? usageObj.cacheReadTokens
          : undefined;
    const cachedWriteTokens =
      typeof usageObj.cachedWriteTokens === "number"
        ? usageObj.cachedWriteTokens
        : typeof usageObj.cacheWriteTokens === "number"
          ? usageObj.cacheWriteTokens
          : undefined;
    const totalTokens = typeof usageObj.totalTokens === "number" ? usageObj.totalTokens : undefined;
    if (
      inputTokens > 0 ||
      outputTokens > 0 ||
      thinkingTokens > 0 ||
      (cachedReadTokens ?? 0) > 0 ||
      (totalTokens ?? 0) > 0
    ) {
      const timing = this.streamTimer.snapshot();
      // PromptResponse.usage aggregates cumulative tokens across all multi-step tool calls
      // in the turn (so cachedReadTokens/totalTokens can exceed contextWindow). Never write
      // it into `contextUsed`, which represents single-request context window occupancy
      // reported by `session/update` (`usage_update.used`).
      this.boundCallbacks.onEvent({
        type: "usage_updated",
        sessionId: this.boundSessionId,
        turnId,
        inputTokens,
        outputTokens,
        thinkingTokens,
        cachedReadTokens,
        cachedWriteTokens,
        turnTotalTokens: totalTokens,
        ttftMs: timing.ttftMs,
        activeDecodeMs: timing.activeDecodeMs,
        ...(options?.isSteerDelta ? { isSteerDelta: true } : {}),
      });
    }
  }

  private abortInFlightPrompts(error: Error): void {
    if (this.activePromptAborters.size === 0) return;
    const aborters = [...this.activePromptAborters];
    this.activePromptAborters.clear();
    for (const abort of aborters) {
      abort(error);
    }
  }

  private async requestSessionPrompt(
    connection: acp.ClientConnection,
    acpSessionId: string,
    prompt: acp.ContentBlock[],
  ): Promise<acp.PromptResponse> {
    let abortReject: ((err: Error) => void) | null = null;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      abortReject = reject;
    });
    const aborter = (err: Error) => {
      abortReject?.(err);
    };
    this.activePromptAborters.add(aborter);
    const reqPromise = connection.agent.request("session/prompt", {
      sessionId: acpSessionId,
      prompt,
    });
    // Prevent unhandled rejection if `abortPromise` settles first (e.g. via stop()/onHostExit)
    // and the underlying JSON-RPC transport later rejects the orphaned prompt request.
    reqPromise.catch(() => {});
    try {
      return await Promise.race([reqPromise, abortPromise]);
    } finally {
      this.activePromptAborters.delete(aborter);
    }
  }

  async sendPrompt(
    turnId: string,
    text: string,
    attachments: AttachmentInput[] = [],
    options?: { isSteer?: boolean },
  ): Promise<{ stopReason: string; turnFailure?: AntigravityTurnFailure | null }> {
    if (!this.connection || !this.acpSessionId) {
      throw new Error("ACP session is not started");
    }
    const contentBlocks = buildPromptContentBlocks(text, attachments);
    if (contentBlocks.length === 0) {
      throw new Error("Prompt requires non-empty text or supported attachments");
    }

    if (options?.isSteer) {
      const effectiveTurnId = this.activeTurnId ?? turnId;
      this.inFlightPromptCount += 1;
      if (!this.activeTurnId) {
        this.activeTurnId = effectiveTurnId;
      }
      this.host?.notifyTurnStateChanged();
      try {
        const result = await this.requestSessionPrompt(
          this.connection,
          this.acpSessionId,
          contentBlocks,
        );
        const stopReason = result.stopReason ?? "end_turn";
        this.emitPromptResponseUsage(effectiveTurnId, result, { isSteerDelta: true });
        if (this.inFlightPromptCount <= 1) {
          const finalTiming = this.streamTimer.finishTurn();
          this.boundCallbacks.onEvent({
            type: "turn_completed",
            sessionId: this.boundSessionId,
            turnId: effectiveTurnId,
            stopReason,
            status: stopReason === "cancelled" ? "cancelled" : "completed",
            ttftMs: finalTiming.ttftMs,
            activeDecodeMs: finalTiming.activeDecodeMs,
          });
        }
        return { stopReason };
      } catch (err) {
        if (this.inFlightPromptCount <= 1) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const finalTiming = this.streamTimer.finishTurn();
          this.boundCallbacks.onEvent({
            type: "turn_completed",
            sessionId: this.boundSessionId,
            turnId: effectiveTurnId,
            stopReason: "error",
            status: "error",
            error: errMsg,
            ttftMs: finalTiming.ttftMs,
            activeDecodeMs: finalTiming.activeDecodeMs,
          });
        }
        throw err;
      } finally {
        this.inFlightPromptCount = Math.max(0, this.inFlightPromptCount - 1);
        if (this.inFlightPromptCount === 0) {
          this.readRepair.reset();
          if (this.activeTurnId === effectiveTurnId) {
            this.activeTurnId = null;
          }
        }
        this.host?.notifyTurnStateChanged();
      }
    }

    this.activeTurnId = turnId;
    if (this.inFlightPromptCount === 0) {
      this.streamTimer.startTurn(turnId);
      this.usageLedger.startTurn();
    }
    this.inFlightPromptCount += 1;
    this.turnEmittedText = false;
    this.readRepair.reset();
    const isGenericBackend =
      Boolean(this.options.spawnOverride) ||
      (this.options.backendKind !== undefined && this.options.backendKind !== "antigravity");
    // Kick off step-index baseline read concurrently WITHOUT blocking `session/prompt` dispatch.
    const beforeStepIdxPromise =
      this.options.customArgs || isGenericBackend
        ? Promise.resolve(-1)
        : readLastNativeStepIndex(this.options.profile, this.acpSessionId).catch(() => -1);
    this.host?.notifyTurnStateChanged();
    try {
      if (this.closed || !this.connection || !this.acpSessionId) {
        throw new Error("ACP session runtime stopped");
      }
      const result = await this.requestSessionPrompt(
        this.connection,
        this.acpSessionId,
        contentBlocks,
      );
      const stopReason = result.stopReason ?? "end_turn";
      this.emitPromptResponseUsage(turnId, result);
      // Only open the native conversation SQLite file to probe for silent errors when the turn
      // ended without emitting any assistant text (saves 2 sync SQLite file opens per normal turn).
      let turnFailure: AntigravityTurnFailure | null = null;
      if (
        !this.options.customArgs &&
        !isGenericBackend &&
        stopReason === "end_turn" &&
        !this.turnEmittedText
      ) {
        const beforeStepIdx = await beforeStepIdxPromise;
        turnFailure = await inspectNativeTurnOutcome(
          this.options.profile,
          this.acpSessionId,
          beforeStepIdx,
        );
      }
      if (this.inFlightPromptCount <= 1) {
        const finalTiming = this.streamTimer.finishTurn();
        this.boundCallbacks.onEvent({
          type: "turn_completed",
          sessionId: this.boundSessionId,
          turnId,
          stopReason,
          status: stopReason === "cancelled" ? "cancelled" : "completed",
          ttftMs: finalTiming.ttftMs,
          activeDecodeMs: finalTiming.activeDecodeMs,
        });
      }
      return { stopReason, ...(turnFailure ? { turnFailure } : {}) };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (this.inFlightPromptCount <= 1) {
        const finalTiming = this.streamTimer.finishTurn();
        this.boundCallbacks.onEvent({
          type: "turn_completed",
          sessionId: this.boundSessionId,
          turnId,
          stopReason: "error",
          status: "error",
          error: message,
          ttftMs: finalTiming.ttftMs,
          activeDecodeMs: finalTiming.activeDecodeMs,
        });
      }
      throw err;
    } finally {
      this.inFlightPromptCount = Math.max(0, this.inFlightPromptCount - 1);
      if (this.inFlightPromptCount === 0) {
        this.readRepair.reset();
        if (this.activeTurnId === turnId) {
          this.activeTurnId = null;
        }
      }
      this.host?.notifyTurnStateChanged();
    }
  }

  private async handleReadTextFile(
    params: acp.ReadTextFileRequest,
  ): Promise<acp.ReadTextFileResponse> {
    let succeeded = false;
    try {
      const fullContent = await this.boundCallbacks.readWorkspaceTextFile({
        sessionId: this.boundSessionId,
        cwd: this.boundCwd,
        filePath: params.path,
      });
      succeeded = true;
      const rawLine =
        typeof params.line === "number" && Number.isFinite(params.line)
          ? Math.floor(params.line)
          : null;
      const rawLimit =
        typeof params.limit === "number" && Number.isFinite(params.limit)
          ? Math.floor(params.limit)
          : null;
      if ((rawLine !== null && rawLine > 0) || (rawLimit !== null && rawLimit >= 0)) {
        const newline = fullContent.includes("\r\n") ? "\r\n" : "\n";
        const lines = fullContent.split(/\r?\n/);
        const startIdx = rawLine !== null && rawLine > 0 ? Math.max(0, rawLine - 1) : 0;
        const endIdx = rawLimit !== null && rawLimit >= 0 ? startIdx + rawLimit : lines.length;
        return { content: lines.slice(startIdx, endIdx).join(newline) };
      }
      return { content: fullContent };
    } finally {
      const repaired = this.readRepair.markReadServed(params.path, succeeded);
      if (repaired && this.boundSessionId) {
        this.boundCallbacks.onEvent({
          type: "tool_call",
          sessionId: this.boundSessionId,
          turnId: this.activeTurnId ?? "post-settle",
          toolCallId: repaired.toolCallId,
          title: repaired.title,
          kind: repaired.kind,
          status: repaired.status,
        });
      }
    }
  }

  async cancel(): Promise<void> {
    if (!this.connection || !this.acpSessionId) return;
    try {
      await this.connection.agent.notify("session/cancel", { sessionId: this.acpSessionId });
    } catch {
      // ignore cancellation race
    }
  }

  async setMode(modeId: string): Promise<void> {
    if (!this.connection || !this.acpSessionId) return;
    const rawConn = this.connection.agent as unknown as {
      request: (method: string, params?: unknown) => Promise<unknown>;
    };
    await rawConn.request("session/set_mode", {
      sessionId: this.acpSessionId,
      modeId,
    });
    this.currentModeId = modeId;
  }

  get currentMode(): string | null {
    return this.currentModeId;
  }

  get sessionModes(): ReadonlyArray<{ id: string; name: string; description?: string }> {
    return this.availableModes;
  }

  async deleteSession(targetSessionId?: string): Promise<void> {
    await bestEffortDeleteAcpSession(this.host, targetSessionId ?? this.acpSessionId);
  }

  async stop(): Promise<void> {
    if (this.closed && !this.ownsHost) {
      this.abortInFlightPrompts(new Error("ACP session runtime stopped"));
      return;
    }
    this.closed = true;
    const host = this.host;
    const acpSid = this.acpSessionId;
    this.acpSessionId = null;
    this.activeTurnId = null;
    this.abortInFlightPrompts(new Error("ACP session runtime stopped"));

    if (host && acpSid) {
      host.unregisterSession(acpSid);
      await bestEffortCloseAcpSession(host, acpSid);
    }

    if (this.ownsHost) {
      this.host = null;
      if (host) {
        await host.stop();
      }
    } else {
      host?.notifyTurnStateChanged();
    }
  }
}
