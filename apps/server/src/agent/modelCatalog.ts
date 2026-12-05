import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type AcpAccountTier,
  AcpAuthenticationRequiredError,
  type AcpRuntimeCoordinator,
  type AcpSessionPool,
  type AcpSessionRuntime,
  type AgyProfile,
  buildAgyEnv,
  cleanupTempDirWithRetry,
  mergeBackendConfigs,
  probeCliModelLabels,
  removeNativeSessionFiles,
  resolveAgyBinary,
  resolveBackendSpawnSpec,
} from "@agy-desktop/antigravity-acp";
import {
  type AcpAuthMethod,
  type AcpNormalizedEvent,
  type AgentBackendConfig,
  type AgentBackendKind,
  type AppConfig,
  type AuthProfile,
  type EffectiveOrchestratorPair,
  isAnyOrchestratorModel,
  isCloudOrchestratorModel,
  isCustomOrchestratorModel,
  type ModelOption,
  mergeNormalizedModelCatalog,
  resolveBackendModelCatalog,
  resolveEffectiveOrchestratorPair,
  type SlashCommand,
  type ThoughtLevelOption,
} from "@agy-desktop/shared";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { SecretStore } from "../secrets.ts";
import type { StreamPersistenceService } from "./streamPersistence.ts";
import type { BackendAuthMetaEntry } from "./types.ts";

export interface ModelCatalogContext {
  readonly userDataDir: string;
  readonly bridgesRootDir: string;
  readonly acpToolsRootDir: string;
  readonly secrets: SecretStore;
  readonly pool: AcpSessionPool;
  readonly runtimeCoordinator: AcpRuntimeCoordinator;
  readonly logger?: DiagnosticsLogger;
  readonly backendAuthMeta: Map<string, BackendAuthMetaEntry>;
  readonly probeGraceWaiters: Map<string, () => void>;
  getCachedConfig: () => AppConfig | null;
  emitEvent: (event: AcpNormalizedEvent) => void;
  apiKeySecretName: (slug: string) => string;
  resolveProfileDir: (slug: string) => AgyProfile;
  resolveNonAgyBackendProfile: (backendId: string) => AgyProfile;
  resolveBackendById: (backendId: string, cfg: AppConfig) => AgentBackendConfig;
  getConfig: (forceRefresh?: boolean) => Promise<AppConfig>;
  updateConfig: (patch: Partial<AppConfig>) => Promise<AppConfig>;
  getActiveProfileRecord: (forceRefresh?: boolean) => Promise<AuthProfile>;
  recordAccountTier: (profileSlug: string, tier: AcpAccountTier | null | undefined) => void;
  augmentBuiltinEnvAuthMethods: (
    kind: AgentBackendKind,
    methods: AcpAuthMethod[],
  ) => AcpAuthMethod[];
  makeCallbacks: (
    allowedRoots?: string[],
    options?: { backendId?: string; backendKind?: AgentBackendKind; isAuxiliarySlot?: boolean },
  ) => ReturnType<StreamPersistenceService["makeCallbacks"]>;
}

export class ModelCatalogService {
  private readonly ctx: ModelCatalogContext;

  constructor(ctx: ModelCatalogContext) {
    this.ctx = ctx;
  }

  buildBackendModelsMap(cfg: AppConfig | null | undefined): Record<string, ModelOption[]> {
    const mergedBackends = mergeBackendConfigs(cfg?.agentBackends);
    const map: Record<string, ModelOption[]> = {};
    for (const backend of mergedBackends) {
      map[backend.id] = resolveBackendModelCatalog({
        backendId: backend.id,
        backendKind: backend.kind,
        agyModels: cfg?.cachedModels ?? [],
        cachedBackendModels: cfg?.cachedBackendModels,
        customModels: backend.customModels,
        learnedOptions: cfg?.learnedBackendModelOptions?.[backend.id],
      });
    }
    return map;
  }

  recordLearnedBackendModelOptions(
    backendId: string,
    modelId: string | null | undefined,
    thoughtLevels: readonly ThoughtLevelOption[],
  ): void {
    const trimmedBackend = backendId.trim();
    const trimmedModel = typeof modelId === "string" ? modelId.trim() : "";
    if (!trimmedBackend || trimmedBackend === "antigravity" || !trimmedModel) return;
    if (thoughtLevels.length === 0) return;

    const currentLearned = this.ctx.getCachedConfig()?.learnedBackendModelOptions ?? {};
    const backendLearned = currentLearned[trimmedBackend] ?? {};
    const prevLevels = backendLearned[trimmedModel] ?? [];
    const prevSig = prevLevels.map((l) => `${l.value}:${l.label}`).join(",");
    const nextSig = thoughtLevels.map((l) => `${l.value}:${l.label}`).join(",");
    if (prevSig === nextSig) return;

    void this.ctx
      .updateConfig({
        learnedBackendModelOptions: {
          ...currentLearned,
          [trimmedBackend]: {
            ...backendLearned,
            [trimmedModel]: thoughtLevels.map((l) => ({ ...l })),
          },
        },
      })
      .catch(() => {});
  }

  sanitizeSessionModelForBackend(
    rawModelId: string | null | undefined,
    sessionBackend: Pick<AgentBackendConfig, "id" | "kind"> | null | undefined,
    cfg: AppConfig | null | undefined,
  ): string | null {
    const trimmed = typeof rawModelId === "string" ? rawModelId.trim() : "";
    if (!trimmed) return null;
    const isAntigravityBackend = !sessionBackend || sessionBackend.kind === "antigravity";
    if (isAntigravityBackend || isCustomOrchestratorModel(trimmed)) {
      return trimmed;
    }
    const ownCatalog = resolveBackendModelCatalog({
      backendId: sessionBackend.id,
      backendKind: sessionBackend.kind,
      agyModels: cfg?.cachedModels ?? [],
      cachedBackendModels: cfg?.cachedBackendModels,
      customModels: (sessionBackend as AgentBackendConfig).customModels,
      learnedOptions: cfg?.learnedBackendModelOptions?.[sessionBackend.id],
    });
    if (ownCatalog.some((m) => m.id === trimmed)) {
      return trimmed;
    }
    if (isCloudOrchestratorModel(trimmed) || cfg?.cachedModels?.some((m) => m.id === trimmed)) {
      return null;
    }
    return trimmed;
  }

  resolveRealModelTarget(
    desiredModelId: string | null | undefined,
    desiredThoughtLevel: string | null | undefined,
    cfg: AppConfig,
    sessionId?: string | null,
    roleForBackground: "planner" | "executor" = "planner",
    sessionBackendId?: string | null,
  ): {
    modelId: string | null;
    thoughtLevel: string | null;
    isCustomOrch: boolean;
    orchestratorPair: EffectiveOrchestratorPair | null;
  } {
    if (!isCustomOrchestratorModel(desiredModelId)) {
      return {
        modelId: desiredModelId ?? null,
        thoughtLevel: desiredThoughtLevel ?? null,
        isCustomOrch: false,
        orchestratorPair: null,
      };
    }
    const sessionOverride = sessionId
      ? (cfg.sessionOrchestratorOverrides?.[sessionId] ?? null)
      : null;
    const mergedBackends = mergeBackendConfigs(cfg.agentBackends);
    const backendLabels: Record<string, string> = {};
    for (const item of mergedBackends) {
      backendLabels[item.id] = item.label;
    }
    const backendModels = this.buildBackendModelsMap(cfg);
    const pair = resolveEffectiveOrchestratorPair({
      settings: cfg.orchestratorSettings,
      sessionOverride,
      models: cfg.cachedModels,
      cliLabels: cfg.cachedCliModelLabels,
      sessionBackendId,
      backendLabels,
      backendModels,
    });
    if (!pair) {
      const fallbackStd = cfg.cachedModels.find((m) => !isAnyOrchestratorModel(m)) ?? null;
      return {
        modelId: fallbackStd?.id ?? null,
        thoughtLevel: roleForBackground === "executor" ? "low" : (desiredThoughtLevel ?? "high"),
        isCustomOrch: true,
        orchestratorPair: null,
      };
    }
    if (roleForBackground === "executor") {
      return {
        modelId: pair.executor.modelId,
        thoughtLevel: "low",
        isCustomOrch: true,
        orchestratorPair: pair,
      };
    }
    return {
      modelId: pair.planner.modelId,
      thoughtLevel: pair.planner.thoughtLevel,
      isCustomOrch: true,
      orchestratorPair: pair,
    };
  }

  async refreshModels(): Promise<{ models: ModelOption[]; commands: SlashCommand[] }> {
    const cfg = await this.ctx.getConfig();
    const active = await this.ctx.getActiveProfileRecord();
    const profileDir = this.ctx.resolveProfileDir(active.slug);
    const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
    if (!resolved.found || !resolved.path) {
      throw new Error("未找到 agy 可执行文件。");
    }
    const probeSessionId = `__model-probe__-${crypto.randomUUID().slice(0, 8)}`;
    const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-probe-"));
    let probedAcpSessionId: string | null = null;
    try {
      const apiKey = this.ctx.secrets.get(this.ctx.apiKeySecretName(active.slug));
      const baseEnv = buildAgyEnv({
        profile: profileDir,
        tempDir: os.tmpdir(),
        authMethod: active.authMethod,
        apiKey,
        vertexProject: active.vertexProject,
        vertexLocation: active.vertexLocation,
        vertexCredentialsPath: active.vertexCredentialsPath,
        networkProxy: cfg.networkProxy,
      });
      const [{ started }, cliLabels] = await Promise.all([
        this.ctx.pool.ensureStarted({
          sessionId: probeSessionId,
          cwd: tempCwd,
          binaryPath: resolved.path,
          profile: profileDir,
          authMethod: active.authMethod,
          apiKey,
          vertexProject: active.vertexProject,
          vertexLocation: active.vertexLocation,
          vertexCredentialsPath: active.vertexCredentialsPath,
          networkProxy: cfg.networkProxy,
          includeDefaultCustomizations: true,
          callbacks: this.ctx.makeCallbacks(),
        }),
        probeCliModelLabels({
          binaryPath: resolved.path,
          profile: profileDir,
          env: baseEnv,
        }).catch(() => []),
      ]);
      probedAcpSessionId = started?.acpSessionId ?? null;
      const models = mergeNormalizedModelCatalog(started?.models ?? [], cfg.cachedModels);
      const commands = started?.commands ?? [];
      if (started?.accountTier) {
        this.ctx.recordAccountTier(active.slug, started.accountTier);
      }
      this.ctx.logger?.log(
        "acp",
        "info",
        `Refreshed ACP models (${models.length} models, ${cliLabels.length} CLI labels, ${commands.length} commands)`,
      );
      if (models.length > 0) {
        const nextDefaultModelId =
          cfg.defaultModelId ?? started?.currentModelId ?? models[0]?.id ?? null;
        const nextDefaultModelObj =
          models.find((m) => m.id === nextDefaultModelId) ?? nextDefaultModelId;
        const isDefaultOrch =
          isCloudOrchestratorModel(nextDefaultModelObj) ||
          isCustomOrchestratorModel(nextDefaultModelId);
        await this.ctx.updateConfig({
          cachedModels: models,
          ...(cliLabels.length > 0 ? { cachedCliModelLabels: cliLabels } : {}),
          ...(cfg.defaultModelId ? {} : { defaultModelId: nextDefaultModelId }),
          ...(isDefaultOrch
            ? cfg.defaultThoughtLevel !== null
              ? { defaultThoughtLevel: null }
              : {}
            : cfg.defaultThoughtLevel
              ? {}
              : { defaultThoughtLevel: started?.currentThoughtLevel ?? null }),
        });
      } else if (cliLabels.length > 0) {
        await this.ctx.updateConfig({ cachedCliModelLabels: cliLabels });
      }
      return { models, commands };
    } finally {
      await this.ctx.pool.closeSession(probeSessionId);
      await removeNativeSessionFiles(profileDir, probedAcpSessionId).catch(() => {});
      void cleanupTempDirWithRetry(tempCwd).catch(() => {});
    }
  }

  async refreshBackendModels(
    backendId: string,
    options?: { force?: boolean; background?: boolean },
  ): Promise<{
    models: ModelOption[];
    commands: SlashCommand[];
    currentModelId: string | null;
    currentThoughtLevel: string | null;
  }> {
    const targetId = typeof backendId === "string" ? backendId.trim() : "";
    if (!targetId || targetId === "antigravity") {
      const res = await this.refreshModels();
      return {
        ...res,
        currentModelId: null,
        currentThoughtLevel: null,
      };
    }

    const cfg = await this.ctx.getConfig();
    const targetBackend = this.ctx.resolveBackendById(targetId, cfg);
    if (targetBackend.kind === "antigravity") {
      const res = await this.refreshModels();
      return {
        ...res,
        currentModelId: null,
        currentThoughtLevel: null,
      };
    }

    if (!options?.force) {
      const cached = this.ctx.runtimeCoordinator.getCachedEnrichment(
        targetBackend.id,
        targetBackend,
      );
      if (cached) {
        return {
          models: cached.models,
          commands: cached.commands,
          currentModelId: cached.currentModelId,
          currentThoughtLevel: cached.currentThoughtLevel,
        };
      }
    }

    const probeTask = async (signal?: AbortSignal) => {
      if (signal?.aborted) {
        return {
          models: cfg.cachedBackendModels?.[targetBackend.id] ?? [],
          commands: [],
          currentModelId: null,
          currentThoughtLevel: null,
        };
      }
      const revision = this.ctx.runtimeCoordinator.getRevision(targetBackend.id);
      const probeSessionId = `__backend-model-probe__-${crypto.randomUUID().slice(0, 8)}`;
      const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-backend-probe-"));
      let probeRuntime: AcpSessionRuntime | null = null;
      try {
        const spawnOverride = resolveBackendSpawnSpec(targetBackend, {
          networkProxy: cfg.networkProxy,
          profilesRootDir: path.join(this.ctx.userDataDir, "backend-profiles"),
          bridgesRootDir: this.ctx.bridgesRootDir,
          acpToolsRootDir: this.ctx.acpToolsRootDir,
        });
        const { runtime, started } = await this.ctx.pool.ensureStarted({
          sessionId: probeSessionId,
          cwd: tempCwd,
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
          callbacks: this.ctx.makeCallbacks([], {
            backendId: targetBackend.id,
            backendKind: targetBackend.kind,
          }),
        });
        probeRuntime = runtime;

        let discovered =
          started?.models && started.models.length > 0 ? started.models : runtime.availableModels;

        // Grace window for async-loading ACP agents (e.g. OpenCode) that push full model catalogs
        // via `session/update` (`config_options_update`) shortly after `session/new` returns.
        if (discovered.length <= 1 && !signal?.aborted) {
          await new Promise<void>((resolve) => {
            const finish = () => {
              clearTimeout(timer);
              signal?.removeEventListener("abort", finish);
              this.ctx.probeGraceWaiters.delete(probeSessionId);
              resolve();
            };
            const timer = setTimeout(finish, 2_500);
            signal?.addEventListener("abort", finish, { once: true });
            this.ctx.probeGraceWaiters.set(probeSessionId, finish);
          });
          if (runtime.availableModels.length > discovered.length) {
            discovered = runtime.availableModels;
          }
        }

        if (signal?.aborted) {
          return {
            models: cfg.cachedBackendModels?.[targetBackend.id] ?? [],
            commands: [],
            currentModelId: null,
            currentThoughtLevel: null,
          };
        }

        const prevModels = cfg.cachedBackendModels?.[targetBackend.id] ?? [];
        const mergedModels =
          discovered.length > 0 ? mergeNormalizedModelCatalog(discovered, prevModels) : [];
        const commands = started?.commands ?? runtime.availableCommands ?? [];
        const currentModelId = started?.currentModelId ?? runtime.currentModel ?? null;
        const currentThoughtLevel = started?.currentThoughtLevel ?? runtime.currentThought ?? null;

        if (
          signal?.aborted ||
          this.ctx.runtimeCoordinator.getRevision(targetBackend.id) !== revision
        ) {
          return {
            models: mergedModels,
            commands,
            currentModelId,
            currentThoughtLevel,
          };
        }

        const prevMeta = this.ctx.backendAuthMeta.get(targetBackend.id);
        this.ctx.backendAuthMeta.set(targetBackend.id, {
          authState: "ready",
          authMethods: prevMeta?.authMethods ?? [],
          canLogout: prevMeta?.canLogout ?? false,
          agentVersion: started?.agentVersion ?? prevMeta?.agentVersion ?? null,
          nativeSessions: prevMeta?.nativeSessions,
        });

        this.ctx.runtimeCoordinator.setCachedEnrichment(
          targetBackend.id,
          targetBackend,
          {
            models: mergedModels,
            commands,
            currentModelId,
            currentThoughtLevel,
            authState: "ready",
            authMethods: prevMeta?.authMethods ?? [],
            canLogout: prevMeta?.canLogout ?? false,
            nativeSessions: prevMeta?.nativeSessions,
            agentVersion: started?.agentVersion ?? prevMeta?.agentVersion ?? null,
          },
          revision,
        );

        if (mergedModels.length > 0 && !signal?.aborted) {
          const latestCfg = await this.ctx.getConfig().catch(() => cfg);
          if (
            !signal?.aborted &&
            this.ctx.runtimeCoordinator.getRevision(targetBackend.id) === revision
          ) {
            await this.ctx.updateConfig({
              cachedBackendModels: {
                ...(latestCfg.cachedBackendModels ?? {}),
                [targetBackend.id]: mergedModels,
              },
            });
          }
          const activeModel = mergedModels.find((m) => m.id === currentModelId);
          if (activeModel && activeModel.thoughtLevels.length > 0) {
            this.recordLearnedBackendModelOptions(
              targetBackend.id,
              activeModel.id,
              activeModel.thoughtLevels,
            );
          }
          this.ctx.emitEvent({
            type: "config_options_updated",
            sessionId: probeSessionId,
            backendId: targetBackend.id,
            models: mergedModels,
            currentModelId,
            currentThoughtLevel,
          });
        }

        return {
          models: mergedModels,
          commands,
          currentModelId,
          currentThoughtLevel,
        };
      } catch (err) {
        if (err instanceof AcpAuthenticationRequiredError && !signal?.aborted) {
          const prevMeta = this.ctx.backendAuthMeta.get(targetBackend.id);
          this.ctx.backendAuthMeta.set(targetBackend.id, {
            authState: "auth_required",
            authMethods: this.ctx.augmentBuiltinEnvAuthMethods(targetBackend.kind, err.authMethods),
            canLogout: prevMeta?.canLogout ?? false,
            agentVersion: prevMeta?.agentVersion ?? null,
            nativeSessions: prevMeta?.nativeSessions,
          });
          this.ctx.emitEvent({ type: "backends_updated" });
        }
        throw err;
      } finally {
        this.ctx.probeGraceWaiters.delete(probeSessionId);
        if (probeRuntime) {
          await probeRuntime.deleteSession().catch(() => {});
        }
        await this.ctx.pool.closeSession(probeSessionId).catch(() => {});
        void cleanupTempDirWithRetry(tempCwd).catch(() => {});
      }
    };

    if (options?.background) {
      const res = await this.ctx.runtimeCoordinator.runBackgroundProbe(targetBackend.id, probeTask);
      if (res) return res;
      return {
        models: cfg.cachedBackendModels?.[targetBackend.id] ?? [],
        commands: [],
        currentModelId: null,
        currentThoughtLevel: null,
      };
    }

    return await probeTask();
  }
}
