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
  type AgentBackendConfig,
  type AppConfig,
  type AuthProfile,
  type AuthStatus,
  isCloudOrchestratorModel,
  isCustomOrchestratorModel,
} from "@agy-desktop/shared";
import { MAX_IDLE_PREATTACHED_SESSIONS, PREATTACH_DEBOUNCE_MS } from "../agent/constants.ts";
import type { ModelCatalogService } from "../agent/modelCatalog.ts";
import type { StreamPersistenceService } from "../agent/streamPersistence.ts";
import { extractBaseSessionIdFromSlot } from "../agent/toolPolicies.ts";
import type { TurnAccumulator } from "../agent/types.ts";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { ExtensionsService } from "../extensionsService.ts";
import type { RustHostClient } from "../hostClient.ts";
import { resolveGlobalSystemPrompt } from "../promptContext.ts";
import type { SecretStore } from "../secrets.ts";
import type { BackendConfigVault } from "./backendConfigVault.ts";

export class RuntimePrewarmController {
  private preattachTimer: ReturnType<typeof setTimeout> | null = null;
  preattachTargetSessionId: string | null = null;

  private readonly userDataDir: string;
  private readonly host: RustHostClient;
  private readonly secrets: SecretStore;
  private readonly extensions: ExtensionsService;
  private readonly pool: AcpSessionPool;
  private readonly runtimeCoordinator: AcpRuntimeCoordinator;
  private readonly vault: BackendConfigVault;
  private readonly activeTurns: Map<string, TurnAccumulator>;
  private readonly startingTurnSessions: Set<string>;
  private readonly staleRuntimeSessions: Set<string>;
  private readonly logger?: DiagnosticsLogger;
  private readonly getBuiltInMcpServers?: (sessionId: string) => AcpMcpServerInput[];
  private readonly onRebindPrewarmSession?: (fromSessionId: string, toSessionId: string) => void;
  private readonly onReleasePrewarmSession?: (prewarmSessionId: string) => void;
  private readonly getAuthStatus: () => Promise<AuthStatus>;
  private readonly recordAccountTier: (
    profileSlug: string,
    tier: AcpAccountTier | null | undefined,
  ) => void;
  private readonly resolveRealModelTarget: (
    ...args: Parameters<ModelCatalogService["resolveRealModelTarget"]>
  ) => ReturnType<ModelCatalogService["resolveRealModelTarget"]>;
  private readonly makeCallbacks: (
    ...args: Parameters<StreamPersistenceService["makeCallbacks"]>
  ) => ReturnType<StreamPersistenceService["makeCallbacks"]>;

  constructor(options: {
    userDataDir: string;
    host: RustHostClient;
    secrets: SecretStore;
    extensions: ExtensionsService;
    pool: AcpSessionPool;
    runtimeCoordinator: AcpRuntimeCoordinator;
    vault: BackendConfigVault;
    activeTurns: Map<string, TurnAccumulator>;
    startingTurnSessions: Set<string>;
    staleRuntimeSessions: Set<string>;
    logger?: DiagnosticsLogger;
    getBuiltInMcpServers?: (sessionId: string) => AcpMcpServerInput[];
    onRebindPrewarmSession?: (fromSessionId: string, toSessionId: string) => void;
    onReleasePrewarmSession?: (prewarmSessionId: string) => void;
    getAuthStatus: () => Promise<AuthStatus>;
    recordAccountTier: (profileSlug: string, tier: AcpAccountTier | null | undefined) => void;
    resolveRealModelTarget: (
      ...args: Parameters<ModelCatalogService["resolveRealModelTarget"]>
    ) => ReturnType<ModelCatalogService["resolveRealModelTarget"]>;
    makeCallbacks: (
      ...args: Parameters<StreamPersistenceService["makeCallbacks"]>
    ) => ReturnType<StreamPersistenceService["makeCallbacks"]>;
  }) {
    this.userDataDir = options.userDataDir;
    this.host = options.host;
    this.secrets = options.secrets;
    this.extensions = options.extensions;
    this.pool = options.pool;
    this.runtimeCoordinator = options.runtimeCoordinator;
    this.vault = options.vault;
    this.activeTurns = options.activeTurns;
    this.startingTurnSessions = options.startingTurnSessions;
    this.staleRuntimeSessions = options.staleRuntimeSessions;
    this.logger = options.logger;
    this.getBuiltInMcpServers = options.getBuiltInMcpServers;
    this.onRebindPrewarmSession = options.onRebindPrewarmSession;
    this.onReleasePrewarmSession = options.onReleasePrewarmSession;
    this.getAuthStatus = options.getAuthStatus;
    this.recordAccountTier = options.recordAccountTier;
    this.resolveRealModelTarget = options.resolveRealModelTarget;
    this.makeCallbacks = options.makeCallbacks;
  }

  computeProjectStandbyKey(
    cwd: string,
    additionalDirs: string[],
    userMcpServers: AcpMcpServerInput[],
    systemPromptAppend?: string | null,
  ): string {
    const normalizedDirs = [...additionalDirs]
      .map((d) => d.trim())
      .filter(Boolean)
      .sort();
    const mcpFingerprint = [...userMcpServers]
      .filter((s) => s.enabled !== false)
      .map(
        (s) =>
          `${s.name}|${s.transport}|${s.command ?? ""}|${(s.args ?? []).join(",")}|${s.url ?? ""}`,
      )
      .sort()
      .join(";");
    const sysPromptHash = systemPromptAppend?.trim()
      ? crypto.createHash("sha256").update(systemPromptAppend.trim()).digest("hex").slice(0, 12)
      : "";
    return JSON.stringify({
      cwd,
      dirs: normalizedDirs,
      mcp: mcpFingerprint,
      builtIn: Boolean(this.getBuiltInMcpServers),
      sysPrompt: sysPromptHash,
    });
  }

  async prewarmProjectWorkspace(params: {
    projectId: string | null;
    cwd: string;
    additionalDirs: string[];
    cfg: AppConfig;
    activeProfile: AuthProfile;
    binaryPath: string;
    userMcpServers?: AcpMcpServerInput[];
  }): Promise<void> {
    if (!this.onRebindPrewarmSession) return;
    const userMcpServers =
      params.userMcpServers ?? (await this.vault.getCachedUserMcpServers(params.projectId));
    const profileDir = this.vault.resolveProfileDir(params.activeProfile.slug);
    const systemPromptAppend = resolveGlobalSystemPrompt(
      this.extensions.getGlobalInstructionsContent(),
      params.cfg.systemPrompt,
    );
    const projectKey = this.computeProjectStandbyKey(
      params.cwd,
      params.additionalDirs,
      userMcpServers,
      systemPromptAppend,
    );
    if (this.pool.hasWarmProjectStandby(projectKey)) return;

    const prewarmSessionId = `prewarm:${crypto.randomUUID()}`;
    const builtInMcpServers = this.getBuiltInMcpServers?.(prewarmSessionId) ?? [];
    const existingMcpNames = new Set(userMcpServers.map((s) => s.name.trim().toLowerCase()));
    const mcpServers: AcpMcpServerInput[] = [
      ...userMcpServers,
      ...builtInMcpServers.filter((s) => !existingMcpNames.has(s.name.trim().toLowerCase())),
    ];

    const prewarmTarget = this.resolveRealModelTarget(
      params.cfg.defaultModelId,
      params.cfg.defaultThoughtLevel,
      params.cfg,
      null,
      "planner",
    );
    await this.pool.prewarmProjectSession({
      prewarmSessionId,
      projectKey,
      cwd: params.cwd,
      additionalDirs: params.additionalDirs,
      mcpServers,
      systemPromptAppend,
      defaultModelId: prewarmTarget.modelId,
      defaultThoughtLevel: isCloudOrchestratorModel(
        params.cfg.cachedModels.find((m) => m.id === prewarmTarget.modelId) ??
          prewarmTarget.modelId,
      )
        ? null
        : (prewarmTarget.thoughtLevel ?? "medium"),
      binaryPath: params.binaryPath,
      profile: profileDir,
      authMethod: params.activeProfile.authMethod,
      apiKey: this.secrets.get(this.vault.apiKeySecretName(params.activeProfile.slug)),
      vertexProject: params.activeProfile.vertexProject,
      vertexLocation: params.activeProfile.vertexLocation,
      vertexCredentialsPath: params.activeProfile.vertexCredentialsPath,
      networkProxy: params.cfg.networkProxy,
      includeDefaultCustomizations: true,
      onRelease: (id) => {
        this.onReleasePrewarmSession?.(id);
      },
    });
    if (this.pool.hasWarmProjectStandby(projectKey)) {
      this.logger?.log(
        "acp",
        "info",
        `Pre-warmed project-ready ACP session (cwd=${params.cwd}, warmStandby=${this.pool.warmStandbyCount()})`,
      );
    }
  }

  cancelPendingPreattach(): void {
    if (this.preattachTimer) {
      clearTimeout(this.preattachTimer);
      this.preattachTimer = null;
    }
    this.preattachTargetSessionId = null;
  }

  async prewarm(): Promise<void> {
    try {
      const [cfg, authStatus] = await Promise.all([this.vault.getConfig(), this.getAuthStatus()]);
      if (!authStatus.authenticated) return;
      const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
      if (!resolved.found || !resolved.path) return;

      const activeProfile = await this.vault.getActiveProfileRecord();
      const profileDir = this.vault.resolveProfileDir(activeProfile.slug);
      this.vault.ensureManagedAgentFilesCleaned(profileDir);

      await this.pool.prewarmStandby({
        binaryPath: resolved.path,
        profile: profileDir,
        authMethod: activeProfile.authMethod,
        apiKey: this.secrets.get(this.vault.apiKeySecretName(activeProfile.slug)),
        vertexProject: activeProfile.vertexProject,
        vertexLocation: activeProfile.vertexLocation,
        vertexCredentialsPath: activeProfile.vertexCredentialsPath,
        networkProxy: cfg.networkProxy,
        includeDefaultCustomizations: true,
      });
      this.logger?.log(
        "acp",
        "info",
        `Pre-warmed standby ACP pool (profile=${activeProfile.slug}, warm=${this.pool.warmStandbyCount()})`,
      );
    } catch {
      // Non-fatal background prewarm
    }
  }

  /**
   * Debounced speculative pre-attach when the user opens/selects a session in the UI.
   * Only claims an already-warm standby runtime (never triggers a cold 3-4s spawn) so
   * pressing Enter dispatches `session/prompt` with ~0ms connection wait.
   */
  schedulePreattachSession(sessionId: string): void {
    if (!sessionId) return;
    if (
      this.activeTurns.has(sessionId) ||
      this.startingTurnSessions.has(sessionId) ||
      this.pool.get(sessionId)?.isRunning
    ) {
      return;
    }
    this.cancelPendingPreattach();
    this.preattachTargetSessionId = sessionId;
    this.preattachTimer = setTimeout(() => {
      const target = this.preattachTargetSessionId;
      this.preattachTimer = null;
      this.preattachTargetSessionId = null;
      if (target) {
        void this.preattachSessionNow(target).catch(() => {});
      }
    }, PREATTACH_DEBOUNCE_MS);
  }

  private async preattachSessionNow(sessionId: string): Promise<void> {
    if (
      this.activeTurns.has(sessionId) ||
      this.startingTurnSessions.has(sessionId) ||
      this.pool.get(sessionId)?.isRunning
    ) {
      return;
    }
    // Never trigger a cold spawn solely from browsing sessions in the sidebar.
    if (!this.pool.hasWarmStandby()) {
      return;
    }

    const [cfg, session] = await Promise.all([
      this.vault.getConfig(),
      this.host.call("session.get", { id: sessionId }),
    ]);
    if (!session) return;
    if (
      this.activeTurns.has(sessionId) ||
      this.startingTurnSessions.has(sessionId) ||
      this.pool.get(sessionId)?.isRunning ||
      !this.pool.hasWarmStandby()
    ) {
      return;
    }

    const backend = await this.vault.resolveSessionBackendConfig(session, cfg);
    if (
      !session.parentSessionId &&
      session.mode !== "plan" &&
      isCustomOrchestratorModel(session.modelId ?? cfg.defaultModelId)
    ) {
      const preTarget = this.resolveRealModelTarget(
        session.modelId ?? cfg.defaultModelId,
        session.thoughtLevel ?? cfg.defaultThoughtLevel,
        cfg,
        session.id,
        "planner",
        backend.id,
      );
      const prePair = preTarget.orchestratorPair;
      if (
        prePair &&
        !prePair.isSingleModelDegenerate &&
        prePair.planner.backendId &&
        prePair.planner.backendId.trim() !== backend.id
      ) {
        return;
      }
    }
    const isAntigravityBackend = backend.kind === "antigravity";
    const backendCapabilities = getBackendCapabilities(backend.kind);
    if (!backendCapabilities.supportsPrewarmPool) {
      return;
    }

    let resolvedAgyPath: string | null = null;
    let activeProfile: AuthProfile | null = null;
    if (isAntigravityBackend) {
      const resolved = resolveAgyBinary(backend.command?.trim() || cfg.agyBinaryOverride);
      if (!resolved.found || !resolved.path) return;
      resolvedAgyPath = resolved.path;
      activeProfile = await this.vault.getActiveProfileRecord();
    }

    let projectPath: string | null = null;
    let additionalDirs: string[] = [];
    let isRemoteWorkspace = false;
    if (session.projectId) {
      const projects = await this.vault.getCachedProjects();
      const proj = projects.find((p) => p.id === session.projectId);
      if (proj) {
        if (proj.remoteHostId && proj.remotePath) {
          isRemoteWorkspace = true;
        } else {
          projectPath = proj.rootPath;
          additionalDirs = proj.roots.filter((r) => !r.isPrimary).map((r) => r.path);
        }
      }
    }

    const effectiveWorkspacePath = isRemoteWorkspace ? null : (session.worktreePath ?? projectPath);
    const cwd = effectiveWorkspacePath ?? os.tmpdir();
    const userMcpServers = await this.vault.getCachedUserMcpServers(session.projectId);
    const builtInMcpServers = this.getBuiltInMcpServers?.(sessionId) ?? [];
    const existingMcpNames = new Set(userMcpServers.map((s) => s.name.trim().toLowerCase()));
    const mcpServers: AcpMcpServerInput[] = [
      ...userMcpServers,
      ...builtInMcpServers.filter((s) => !existingMcpNames.has(s.name.trim().toLowerCase())),
    ];
    const systemPromptAppend = resolveGlobalSystemPrompt(
      this.extensions.getGlobalInstructionsContent(),
      cfg.systemPrompt,
    );

    const ensureResult = isAntigravityBackend
      ? await (() => {
          const profile = activeProfile!;
          const profileDir = this.vault.resolveProfileDir(profile.slug);
          const canClaimProjectStandby =
            backendCapabilities.supportsPrewarmPool &&
            !session.acpSessionId &&
            !session.parentSessionId &&
            Boolean(this.onRebindPrewarmSession);
          const projectStandbyKey = canClaimProjectStandby
            ? this.computeProjectStandbyKey(cwd, additionalDirs, userMcpServers, systemPromptAppend)
            : null;
          return this.pool.ensureStarted({
            sessionId,
            cwd,
            additionalDirs,
            mcpServers,
            systemPromptAppend,
            backendId: backend.id,
            backendKind: backend.kind,
            binaryPath: resolvedAgyPath!,
            profile: profileDir,
            authMethod: profile.authMethod,
            apiKey: this.secrets.get(this.vault.apiKeySecretName(profile.slug)),
            vertexProject: profile.vertexProject,
            vertexLocation: profile.vertexLocation,
            vertexCredentialsPath: profile.vertexCredentialsPath,
            networkProxy: cfg.networkProxy,
            includeDefaultCustomizations: true,
            resumeAcpSessionId: session.acpSessionId,
            projectStandbyKey,
            onRebindPrewarmSession: this.onRebindPrewarmSession,
            callbacks: this.makeCallbacks(
              effectiveWorkspacePath ? [effectiveWorkspacePath, ...additionalDirs] : [],
            ),
          });
        })()
      : await (() => {
          const spawnOverride = resolveBackendSpawnSpec(backend, {
            networkProxy: cfg.networkProxy,
            profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
            bridgesRootDir: this.vault.bridgesRootDir,
            acpToolsRootDir: this.vault.acpToolsRootDir,
          });
          return this.pool.ensureStarted({
            sessionId,
            cwd,
            additionalDirs,
            mcpServers,
            systemPromptAppend,
            backendId: backend.id,
            backendKind: backend.kind,
            spawnOverride,
            binaryPath: spawnOverride.command,
            profile: this.vault.resolveNonAgyBackendProfile(backend.id),
            authMethod: "oauth-personal",
            networkProxy: cfg.networkProxy,
            includeDefaultCustomizations: false,
            resumeAcpSessionId: session.acpSessionId,
            projectStandbyKey: null,
            callbacks: this.makeCallbacks(
              effectiveWorkspacePath ? [effectiveWorkspacePath, ...additionalDirs] : [],
              { backendKind: backend.kind },
            ),
          });
        })();

    const { started, fromStandby } = ensureResult;

    if (
      isAntigravityBackend &&
      backendCapabilities.supportsPrewarmPool &&
      activeProfile &&
      resolvedAgyPath &&
      effectiveWorkspacePath &&
      !session.parentSessionId
    ) {
      void this.prewarmProjectWorkspace({
        projectId: session.projectId,
        cwd,
        additionalDirs,
        cfg,
        activeProfile,
        binaryPath: resolvedAgyPath,
        userMcpServers,
      }).catch(() => {});
    }

    if (started) {
      if (isAntigravityBackend && activeProfile && started.accountTier) {
        this.recordAccountTier(activeProfile.slug, started.accountTier);
      }
      if (started.acpSessionId && started.acpSessionId !== session.acpSessionId) {
        void this.host
          .call("session.update", {
            id: session.id,
            acpSessionId: started.acpSessionId,
          })
          .catch(() => {});
      }
      this.logger?.log(
        "acp",
        "info",
        `Speculatively pre-attached session=${session.id} (standby=${String(Boolean(fromStandby))})`,
      );
    }

    await this.pool.evictIdleSessions(
      MAX_IDLE_PREATTACHED_SESSIONS,
      (slotId) => {
        const baseId = extractBaseSessionIdFromSlot(slotId);
        return this.activeTurns.has(baseId) || this.startingTurnSessions.has(baseId);
      },
      sessionId,
    );
  }

  hasPendingRuntimeRestart(sessionId: string): boolean {
    return this.staleRuntimeSessions.has(sessionId);
  }

  isRuntimeSlotBusy(slotId: string): boolean {
    const baseId = extractBaseSessionIdFromSlot(slotId);
    return (
      this.activeTurns.has(baseId) ||
      this.startingTurnSessions.has(baseId) ||
      Boolean(this.pool.get(slotId)?.isTurnActive)
    );
  }

  async invalidateRuntimes(options?: { backendId?: string }): Promise<void> {
    const targetBackendId = options?.backendId?.trim();
    if (targetBackendId) {
      this.vault.invalidateCaches();
      this.runtimeCoordinator.invalidateInstance(targetBackendId);
      const deferredBaseIds = new Set<string>();
      await this.pool.closeBackendRuntimes(targetBackendId, {
        isBusy: (slotId) => this.isRuntimeSlotBusy(slotId),
        onDeferred: (slotId) => {
          const baseId = extractBaseSessionIdFromSlot(slotId);
          deferredBaseIds.add(baseId);
          this.staleRuntimeSessions.add(baseId);
        },
      });
      for (const slotId of this.pool.listSessionIds()) {
        if (this.pool.getSessionBackendId(slotId) === targetBackendId) {
          const baseId = extractBaseSessionIdFromSlot(slotId);
          if (!deferredBaseIds.has(baseId) && !this.isRuntimeSlotBusy(slotId)) {
            this.staleRuntimeSessions.delete(baseId);
          }
        }
      }
      if (targetBackendId === "antigravity") {
        void this.prewarm().catch(() => {});
      }
      return;
    }

    this.cancelPendingPreattach();
    this.vault.invalidateCaches();
    this.runtimeCoordinator.clear();
    const idleToClose: string[] = [];
    for (const slotId of this.pool.listSessionIds()) {
      const baseId = extractBaseSessionIdFromSlot(slotId);
      if (this.isRuntimeSlotBusy(slotId)) {
        this.staleRuntimeSessions.add(baseId);
      } else {
        this.staleRuntimeSessions.delete(baseId);
        idleToClose.push(slotId);
      }
    }
    await Promise.allSettled([
      this.pool.invalidateStandby(),
      ...idleToClose.map((id) => this.pool.closeSession(id)),
    ]);
    // Re-warm standby lazily with updated settings so the next new session stays instant
    void this.prewarm().catch(() => {});
  }

  async ensureOrchestratorRoleRuntime(params: {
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
  }): Promise<AcpSessionRuntime> {
    const {
      sessionId,
      sessionBackendId,
      targetBackend,
      cwd,
      additionalDirs,
      mcpServers,
      systemPromptAppend,
      cfg,
      activeProfile,
      resolvedAgyPath,
      effectiveWorkspacePath,
    } = params;
    const isPrimary = targetBackend.id === sessionBackendId;
    const runtimeSlotId = isPrimary ? sessionId : `${sessionId}::orch::${targetBackend.id}`;
    const allowedRoots = effectiveWorkspacePath ? [effectiveWorkspacePath, ...additionalDirs] : [];

    if (targetBackend.kind === "antigravity") {
      const effectiveProfile = activeProfile ?? (await this.vault.getActiveProfileRecord());
      if (!effectiveProfile) {
        throw new Error("Antigravity 后端需要有效的账号配置");
      }
      const effectiveAgyPath =
        resolvedAgyPath ??
        (() => {
          const resolved = resolveAgyBinary(targetBackend.command?.trim() || cfg.agyBinaryOverride);
          if (!resolved.found || !resolved.path) {
            throw new Error("未找到 agy 可执行文件，请先在 Settings 中配置 Antigravity CLI 路径。");
          }
          return resolved.path;
        })();
      const profileDir = this.vault.resolveProfileDir(effectiveProfile.slug);
      this.vault.ensureManagedAgentFilesCleaned(profileDir);
      const started = await this.pool.ensureStarted({
        sessionId,
        runtimeSlotId,
        cwd,
        additionalDirs,
        mcpServers,
        systemPromptAppend,
        backendId: targetBackend.id,
        backendKind: targetBackend.kind,
        binaryPath: effectiveAgyPath,
        profile: profileDir,
        authMethod: effectiveProfile.authMethod,
        apiKey: this.secrets.get(this.vault.apiKeySecretName(effectiveProfile.slug)),
        vertexProject: effectiveProfile.vertexProject,
        vertexLocation: effectiveProfile.vertexLocation,
        vertexCredentialsPath: effectiveProfile.vertexCredentialsPath,
        networkProxy: cfg.networkProxy,
        includeDefaultCustomizations: true,
        resumeAcpSessionId: null,
        projectStandbyKey: null,
        callbacks: this.makeCallbacks(allowedRoots, {
          backendId: targetBackend.id,
          backendKind: targetBackend.kind,
          isAuxiliarySlot: !isPrimary,
        }),
      });
      return started.runtime;
    }

    const spawnOverride = resolveBackendSpawnSpec(targetBackend, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
      bridgesRootDir: this.vault.bridgesRootDir,
      acpToolsRootDir: this.vault.acpToolsRootDir,
    });
    const started = await this.runtimeCoordinator.withForegroundStartup(targetBackend.id, () =>
      this.pool.ensureStarted({
        sessionId,
        runtimeSlotId,
        cwd,
        additionalDirs,
        mcpServers,
        systemPromptAppend,
        backendId: targetBackend.id,
        backendKind: targetBackend.kind,
        spawnOverride,
        binaryPath: spawnOverride.command,
        profile: this.vault.resolveNonAgyBackendProfile(targetBackend.id),
        authMethod: "oauth-personal",
        networkProxy: cfg.networkProxy,
        includeDefaultCustomizations: false,
        resumeAcpSessionId: null,
        projectStandbyKey: null,
        callbacks: this.makeCallbacks(allowedRoots, {
          backendId: targetBackend.id,
          backendKind: targetBackend.kind,
          isAuxiliarySlot: !isPrimary,
        }),
      }),
    );
    return started.runtime;
  }
}
