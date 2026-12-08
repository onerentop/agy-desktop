import os from "node:os";
import path from "node:path";
import {
  AcpProcessHost,
  type AcpSessionPool,
  type AgyProfile,
  BUILTIN_AGENT_BACKENDS,
  clearAgyBinaryCache,
  ensureLoopbackNoProxy,
  fetchOfficialAcpRegistry,
  hasBackendRuntimeConfigChanged,
  installManagedBackendBridge,
  installRegistryAgentPackage,
  isOfficialAntigravityRegistryId,
  materializeBackendShadowHome,
  mergeBackendConfigs,
  probeAllBackends,
  probeBackendStatus,
  readInstalledRegistryReceipt,
  resolveAgyBinary,
  resolveBackendAuthCommandHint,
  resolveBackendSpawnSpec,
  sanitizeBackendEnv,
  toRegistryAgentSummary,
  uninstallRegistryAgentFiles,
  validateBackendCommand,
} from "@agy-desktop/antigravity-acp";
import {
  type AcpDistributionPreference,
  type AcpNormalizedEvent,
  type AcpRegistryAgentSummary,
  type AgentBackendConfig,
  AgentBackendConfigSchema,
  type AgentBackendStatus,
  type AppConfig,
  type ExternalAcpSessionEntry,
  type OfficialQuotaSnapshot,
  type Session,
} from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";
import type { SecretStore } from "../secrets.ts";
import {
  BACKEND_PROBE_CACHE_TTL_MS,
  BACKEND_SECRET_MASK,
  SENSITIVE_BACKEND_ENV_KEY_RE,
} from "./constants.ts";
import type {
  BackendAuthFlowEntry,
  BackendAuthMetaEntry,
  PendingBackendHandoffEntry,
} from "./types.ts";

export interface BackendManagementContext {
  readonly userDataDir: string;
  readonly bridgesRootDir: string;
  readonly acpToolsRootDir: string;
  readonly host: RustHostClient;
  readonly secrets: SecretStore;
  readonly pool: AcpSessionPool;
  readonly backendAuthMeta: Map<string, BackendAuthMetaEntry>;
  readonly authFlowsByBackend: Map<string, BackendAuthFlowEntry>;
  readonly officialQuotaByBackend: Map<string, OfficialQuotaSnapshot>;
  readonly claudeQuotaCooldownByBackend: Map<string, number>;
  readonly claudeQuotaTierByBackend: Map<string, string>;
  readonly startingTurnSessions: Set<string>;
  readonly staleRuntimeSessions: Set<string>;
  readonly appliedSystemPromptBySession: Map<string, string>;
  readonly appliedSubagentRosterBySession: Map<string, string>;
  readonly appliedTurnDirectivesBySession: Map<string, string>;
  readonly pendingBackendHandoffBySession: Map<string, PendingBackendHandoffEntry>;
  getCachedBackendStatuses: () => AgentBackendStatus[] | null;
  getCachedBackendStatusesAt: () => number;
  setCachedBackendStatuses: (statuses: AgentBackendStatus[] | null, at: number) => void;
  emitEvent: (event: AcpNormalizedEvent) => void;
  getConfig: (forceRefresh?: boolean) => Promise<AppConfig>;
  updateConfig: (patch: Partial<AppConfig>) => Promise<AppConfig>;
  backendEnvSecretName: (backendId: string, envKey: string) => string;
  hydrateBackendEnv: (backend: AgentBackendConfig) => AgentBackendConfig;
  maskBackendStatus: (status: AgentBackendStatus) => AgentBackendStatus;
  resolveBackendById: (backendId: string, cfg: AppConfig) => AgentBackendConfig;
  resolveNonAgyBackendProfile: (backendId: string) => AgyProfile;
  resolveSessionBackendConfig: (
    session: Pick<Session, "backendId"> | null | undefined,
    cfg?: AppConfig,
  ) => Promise<AgentBackendConfig>;
  isSessionRunning: (sessionId: string) => boolean;
  invalidateRuntimes: (options?: { backendId?: string }) => Promise<void>;
  cleanupBackendAuthFlow: (backendId: string) => Promise<void>;
}

export class BackendManagementService {
  private readonly ctx: BackendManagementContext;

  constructor(ctx: BackendManagementContext) {
    this.ctx = ctx;
  }

  async listBackends(): Promise<AgentBackendStatus[]> {
    const cached = this.ctx.getCachedBackendStatuses();
    if (cached && Date.now() - this.ctx.getCachedBackendStatusesAt() < BACKEND_PROBE_CACHE_TTL_MS) {
      return cached.map((item) => this.ctx.maskBackendStatus(item));
    }
    const cfg = await this.ctx.getConfig();
    const hydratedBackends = Array.isArray(cfg.agentBackends)
      ? cfg.agentBackends.map((b) => this.ctx.hydrateBackendEnv(b))
      : cfg.agentBackends;
    const statuses = (
      await probeAllBackends(hydratedBackends, {
        agyBinaryOverride: cfg.agyBinaryOverride,
        bridgesRootDir: this.ctx.bridgesRootDir,
        acpToolsRootDir: this.ctx.acpToolsRootDir,
        networkProxy: cfg.networkProxy,
      })
    ).map((item) => this.ctx.maskBackendStatus(item));
    this.ctx.setCachedBackendStatuses(statuses, Date.now());
    return statuses.map((item) => this.ctx.maskBackendStatus(item));
  }

  async probeBackends(id?: string): Promise<AgentBackendStatus[]> {
    const cfg = await this.ctx.getConfig();
    const hydratedBackends = Array.isArray(cfg.agentBackends)
      ? cfg.agentBackends.map((b) => this.ctx.hydrateBackendEnv(b))
      : cfg.agentBackends;
    const targetId = id?.trim();
    if (!targetId) {
      const statuses = (
        await probeAllBackends(hydratedBackends, {
          agyBinaryOverride: cfg.agyBinaryOverride,
          bridgesRootDir: this.ctx.bridgesRootDir,
          acpToolsRootDir: this.ctx.acpToolsRootDir,
          networkProxy: cfg.networkProxy,
          forceSpawn: true,
        })
      ).map((item) => this.ctx.maskBackendStatus(item));
      this.ctx.setCachedBackendStatuses(statuses, Date.now());
      return statuses.map((item) => this.ctx.maskBackendStatus(item));
    }

    const merged = mergeBackendConfigs(hydratedBackends);
    const target = merged.find((item) => item.id === targetId);
    if (!target) {
      const statuses = (
        await probeAllBackends(hydratedBackends, {
          agyBinaryOverride: cfg.agyBinaryOverride,
          bridgesRootDir: this.ctx.bridgesRootDir,
          acpToolsRootDir: this.ctx.acpToolsRootDir,
          networkProxy: cfg.networkProxy,
          forceSpawn: true,
        })
      ).map((item) => this.ctx.maskBackendStatus(item));
      this.ctx.setCachedBackendStatuses(statuses, Date.now());
      return statuses.map((item) => this.ctx.maskBackendStatus(item));
    }

    const singleStatus = this.ctx.maskBackendStatus(
      await probeBackendStatus(target, {
        agyBinaryOverride: cfg.agyBinaryOverride,
        bridgesRootDir: this.ctx.bridgesRootDir,
        acpToolsRootDir: this.ctx.acpToolsRootDir,
        networkProxy: cfg.networkProxy,
        forceSpawn: true,
      }),
    );

    const existingCached = this.ctx.getCachedBackendStatuses();
    if (existingCached && existingCached.length > 0) {
      const next = existingCached.map((item) => (item.id === targetId ? singleStatus : item));
      if (!next.some((item) => item.id === targetId)) {
        next.push(singleStatus);
      }
      this.ctx.setCachedBackendStatuses(next, Date.now());
      return next.map((item) => this.ctx.maskBackendStatus(item));
    }

    const all = (
      await probeAllBackends(hydratedBackends, {
        agyBinaryOverride: cfg.agyBinaryOverride,
        bridgesRootDir: this.ctx.bridgesRootDir,
        acpToolsRootDir: this.ctx.acpToolsRootDir,
        networkProxy: cfg.networkProxy,
      })
    ).map((item) => this.ctx.maskBackendStatus(item));
    const next = all.map((item) => (item.id === targetId ? singleStatus : item));
    this.ctx.setCachedBackendStatuses(next, Date.now());
    return next.map((item) => this.ctx.maskBackendStatus(item));
  }

  async saveBackend(config: AgentBackendConfig): Promise<AgentBackendStatus> {
    const trimmedId = typeof config?.id === "string" ? config.id.trim() : "";
    const trimmedLabel = typeof config?.label === "string" ? config.label.trim() : "";
    if (!trimmedId) {
      throw new Error("Backend config requires a non-empty id.");
    }
    if (!trimmedLabel) {
      throw new Error("Backend config requires a non-empty label.");
    }
    const validatedCommand = validateBackendCommand(
      typeof config.command === "string" ? config.command : null,
    );
    let normalizedShadowHomeDir: string | null | undefined;
    if (config.shadowHomeDir !== undefined) {
      if (config.shadowHomeDir === null) {
        normalizedShadowHomeDir = null;
      } else if (typeof config.shadowHomeDir === "string") {
        // biome-ignore lint/suspicious/noControlCharactersInRegex: reject ASCII control characters in filesystem paths
        if (/[\x00-\x1f\x7f]/.test(config.shadowHomeDir)) {
          throw new Error("shadowHomeDir 包含非法控制字符");
        }
        const trimmedShadow = config.shadowHomeDir.trim();
        if (!trimmedShadow) {
          normalizedShadowHomeDir = null;
        } else if (/^(\\\\|\/\/)/.test(trimmedShadow)) {
          throw new Error(
            `出于安全限制，不允许使用 UNC 网络路径作为 shadowHomeDir: ${trimmedShadow}`,
          );
        } else {
          normalizedShadowHomeDir = trimmedShadow;
        }
      }
    }
    const rawEnv: Record<string, string> =
      config.env && typeof config.env === "object"
        ? Object.fromEntries(
            Object.entries(config.env)
              .map(([k, v]) => [k.trim(), String(v)] as const)
              .filter(([k]) => Boolean(k)),
          )
        : {};
    const sanitizedEnv = sanitizeBackendEnv(rawEnv);

    const builtinPreset = BUILTIN_AGENT_BACKENDS.find((item) => item.id === trimmedId);
    const isBuiltin = Boolean(builtinPreset);

    const cfg = await this.ctx.getConfig();
    const existing = Array.isArray(cfg.agentBackends) ? [...cfg.agentBackends] : [];
    const prevBackend = existing.find((item) => item.id === trimmedId) ?? builtinPreset;

    const persistedEnv: Record<string, string> = {};
    const nextSensitiveKeys = new Set<string>();
    let hasNewOrUpdatedSecret = false;
    for (const [k, v] of Object.entries(sanitizedEnv)) {
      if (SENSITIVE_BACKEND_ENV_KEY_RE.test(k)) {
        nextSensitiveKeys.add(k);
        const secretKey = this.ctx.backendEnvSecretName(trimmedId, k);
        if (v === BACKEND_SECRET_MASK) {
          // Preserve existing secret in SecretStore when renderer sends back mask placeholder
          if (this.ctx.secrets.has(secretKey)) {
            persistedEnv[k] = BACKEND_SECRET_MASK;
          }
        } else if (v.trim()) {
          this.ctx.secrets.set(secretKey, v, { preserveWhitespace: true });
          persistedEnv[k] = BACKEND_SECRET_MASK;
          hasNewOrUpdatedSecret = true;
        } else {
          this.ctx.secrets.delete(secretKey);
          hasNewOrUpdatedSecret = true;
        }
      } else {
        persistedEnv[k] = v;
      }
    }

    // Delete secrets for sensitive env keys that were removed from this backend
    if (prevBackend?.env) {
      for (const prevKey of Object.keys(prevBackend.env)) {
        if (SENSITIVE_BACKEND_ENV_KEY_RE.test(prevKey) && !nextSensitiveKeys.has(prevKey)) {
          this.ctx.secrets.delete(this.ctx.backendEnvSecretName(trimmedId, prevKey));
          hasNewOrUpdatedSecret = true;
        }
      }
    }

    const parsed = AgentBackendConfigSchema.parse({
      ...config,
      id: trimmedId,
      kind: builtinPreset ? builtinPreset.kind : config.kind,
      label: trimmedLabel,
      command: validatedCommand,
      args: Array.isArray(config.args) ? config.args.map((a) => String(a)) : undefined,
      env: persistedEnv,
      builtin: isBuiltin,
      configured: config.configured ?? true,
      ...(config.accentColor !== undefined ? { accentColor: config.accentColor } : {}),
      ...(Array.isArray(config.favoriteModels)
        ? { favoriteModels: config.favoriteModels.map((m) => String(m).trim()).filter(Boolean) }
        : {}),
      ...(Array.isArray(config.hiddenModels)
        ? { hiddenModels: config.hiddenModels.map((m) => String(m).trim()).filter(Boolean) }
        : {}),
      ...(config.source !== undefined ? { source: config.source } : {}),
      ...(config.registryAgentId !== undefined ? { registryAgentId: config.registryAgentId } : {}),
      ...(config.distribution !== undefined ? { distribution: config.distribution } : {}),
      ...(config.authMethodId !== undefined ? { authMethodId: config.authMethodId } : {}),
      ...(Array.isArray(config.customModels)
        ? {
            customModels: config.customModels.map((m) => String(m).trim()).filter(Boolean),
          }
        : {}),
      ...(config.isolationMode !== undefined ? { isolationMode: config.isolationMode } : {}),
      ...(normalizedShadowHomeDir !== undefined ? { shadowHomeDir: normalizedShadowHomeDir } : {}),
      ...(typeof config.mirrorSharedConfig === "boolean"
        ? { mirrorSharedConfig: config.mirrorSharedConfig }
        : {}),
    });

    const isPresentationOnlyUpdate =
      Boolean(prevBackend) &&
      !hasNewOrUpdatedSecret &&
      !hasBackendRuntimeConfigChanged(prevBackend, parsed);

    const idx = existing.findIndex((item) => item.id === parsed.id);
    if (idx >= 0) {
      existing[idx] = parsed;
    } else {
      existing.push(parsed);
    }

    const prevCachedStatuses = this.ctx.getCachedBackendStatuses();
    const prevCachedStatusesAt = this.ctx.getCachedBackendStatusesAt();
    const updatedCfg = await this.ctx.updateConfig({ agentBackends: existing });

    if (isPresentationOnlyUpdate) {
      if (prevCachedStatuses) {
        const cachedHit = prevCachedStatuses.find((b) => b.id === parsed.id);
        if (cachedHit) {
          const liveUpdated: AgentBackendStatus = {
            ...cachedHit,
            label: parsed.label,
            configured: parsed.configured ?? true,
            accentColor:
              parsed.accentColor !== undefined ? parsed.accentColor : cachedHit.accentColor,
            favoriteModels: parsed.favoriteModels ?? cachedHit.favoriteModels,
            hiddenModels: parsed.hiddenModels ?? cachedHit.hiddenModels,
            customModels: parsed.customModels ?? cachedHit.customModels,
          };
          this.ctx.setCachedBackendStatuses(
            prevCachedStatuses.map((b) => (b.id === parsed.id ? liveUpdated : b)),
            prevCachedStatusesAt,
          );
          return this.ctx.maskBackendStatus(liveUpdated);
        }
      }
      const effective =
        mergeBackendConfigs(updatedCfg.agentBackends).find((b) => b.id === parsed.id) ?? parsed;
      const probed = await probeBackendStatus(this.ctx.hydrateBackendEnv(effective), {
        agyBinaryOverride: updatedCfg.agyBinaryOverride,
        bridgesRootDir: this.ctx.bridgesRootDir,
        acpToolsRootDir: this.ctx.acpToolsRootDir,
        networkProxy: updatedCfg.networkProxy,
      });
      return this.ctx.maskBackendStatus(probed);
    }

    this.ctx.setCachedBackendStatuses(null, 0);
    if (parsed.id === "antigravity" || parsed.kind === "antigravity") {
      clearAgyBinaryCache();
    }
    // `updateConfig({ agentBackends })` already invalidated `parsed.id` whenever runtime config changed.
    // Only trigger an explicit invalidation here when secrets changed without altering the masked config fields.
    if (
      hasNewOrUpdatedSecret &&
      prevBackend &&
      !hasBackendRuntimeConfigChanged(prevBackend, parsed)
    ) {
      await this.ctx.invalidateRuntimes({ backendId: parsed.id });
    }

    const effective =
      mergeBackendConfigs(updatedCfg.agentBackends).find((b) => b.id === parsed.id) ?? parsed;
    const probed = await probeBackendStatus(this.ctx.hydrateBackendEnv(effective), {
      agyBinaryOverride: updatedCfg.agyBinaryOverride,
      bridgesRootDir: this.ctx.bridgesRootDir,
      acpToolsRootDir: this.ctx.acpToolsRootDir,
      networkProxy: updatedCfg.networkProxy,
    });
    return this.ctx.maskBackendStatus(probed);
  }

  async installBackendBridge(backendId: string): Promise<{
    status: AgentBackendStatus;
    installedPath: string;
  }> {
    const targetId = typeof backendId === "string" ? backendId.trim() : "";
    if (!targetId) {
      throw new Error("Backend id is required.");
    }
    const cfg = await this.ctx.getConfig();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const rawTarget = merged.find((item) => item.id === targetId);
    if (!rawTarget) {
      throw new Error(`未找到目标 ACP 后端: ${targetId}`);
    }
    const target = this.ctx.hydrateBackendEnv(rawTarget);
    const { installedPath } = await installManagedBackendBridge(
      target.kind,
      this.ctx.bridgesRootDir,
      { networkProxy: cfg.networkProxy },
    );
    this.ctx.setCachedBackendStatuses(null, 0);
    await this.ctx.invalidateRuntimes({ backendId: targetId });
    const probed = await probeBackendStatus(target, {
      agyBinaryOverride: cfg.agyBinaryOverride,
      bridgesRootDir: this.ctx.bridgesRootDir,
      acpToolsRootDir: this.ctx.acpToolsRootDir,
      networkProxy: cfg.networkProxy,
      forceSpawn: true,
    });
    return {
      status: this.ctx.maskBackendStatus(probed),
      installedPath,
    };
  }

  async searchAcpRegistry(query?: string): Promise<{
    agents: AcpRegistryAgentSummary[];
    registryVersion: string | null;
  }> {
    const catalog = await fetchOfficialAcpRegistry({
      toolsRootDir: this.ctx.acpToolsRootDir,
    });
    const q = (query ?? "").trim().toLowerCase();
    const filtered = q
      ? catalog.agents.filter(
          (a) =>
            a.id.toLowerCase().includes(q) ||
            a.name.toLowerCase().includes(q) ||
            a.description.toLowerCase().includes(q),
        )
      : catalog.agents;
    const agents = filtered.map((agent) => {
      const receipt = readInstalledRegistryReceipt(agent.id, this.ctx.acpToolsRootDir);
      return toRegistryAgentSummary(agent, receipt?.agentVersion ?? null);
    });
    return {
      agents,
      registryVersion: catalog.version,
    };
  }

  async installAcpRegistryAgent(input: {
    agentId: string;
    distribution?: AcpDistributionPreference;
    customLabel?: string;
    instanceId?: string;
  }): Promise<{
    status: AgentBackendStatus;
    installedPath: string;
  }> {
    const catalog = await fetchOfficialAcpRegistry({
      toolsRootDir: this.ctx.acpToolsRootDir,
    });
    const entry = catalog.agents.find((a) => a.id === input.agentId?.trim());
    if (!entry) {
      throw new Error(`未在官方 ACP Registry 中找到 Agent: ${String(input.agentId)}`);
    }
    const cfg = await this.ctx.getConfig();
    if (isOfficialAntigravityRegistryId(entry.id)) {
      const nativeAgy = resolveAgyBinary(cfg.agyBinaryOverride);
      const mergedBackends = mergeBackendConfigs(cfg.agentBackends);
      const builtinAntigravity =
        mergedBackends.find((b) => b.id === "antigravity") ??
        BUILTIN_AGENT_BACKENDS.find((b) => b.id === "antigravity")!;

      if (nativeAgy.found && nativeAgy.path) {
        const probedBuiltin = await probeBackendStatus(
          this.ctx.hydrateBackendEnv(builtinAntigravity),
          {
            agyBinaryOverride: cfg.agyBinaryOverride,
            bridgesRootDir: this.ctx.bridgesRootDir,
            acpToolsRootDir: this.ctx.acpToolsRootDir,
            networkProxy: cfg.networkProxy,
          },
        );
        this.ctx.emitEvent({ type: "backends_updated" });
        return {
          status: this.ctx.maskBackendStatus(probedBuiltin),
          installedPath: nativeAgy.path,
        };
      }

      const receipt = await installRegistryAgentPackage({
        agent: entry,
        preference: input.distribution ?? "auto",
        toolsRootDir: this.ctx.acpToolsRootDir,
        networkProxy: cfg.networkProxy,
      });
      const existingBuiltin = (Array.isArray(cfg.agentBackends) ? cfg.agentBackends : []).find(
        (b) => b.id === "antigravity",
      );
      const status = await this.saveBackend({
        id: "antigravity",
        kind: "antigravity",
        label: existingBuiltin?.label || builtinAntigravity.label,
        enabled: true,
        configured: true,
        command: receipt.executablePath,
        args: receipt.defaultArgs,
        env: { ...(existingBuiltin?.env ?? {}), ...receipt.defaultEnv },
        source: "registry",
        registryAgentId: entry.id,
        distribution: input.distribution ?? "auto",
        ...(existingBuiltin?.customModels ? { customModels: existingBuiltin.customModels } : {}),
      });
      this.ctx.emitEvent({ type: "backends_updated" });
      return {
        status,
        installedPath: receipt.executablePath,
      };
    }

    const receipt = await installRegistryAgentPackage({
      agent: entry,
      preference: input.distribution ?? "auto",
      toolsRootDir: this.ctx.acpToolsRootDir,
      networkProxy: cfg.networkProxy,
    });

    const isBuiltinConflict = BUILTIN_AGENT_BACKENDS.some((b) => b.id === entry.id);
    const existingList = Array.isArray(cfg.agentBackends) ? cfg.agentBackends : [];
    const requestedInstanceId = input.instanceId?.trim();
    const existingByRequestedId = requestedInstanceId
      ? existingList.find((b) => b.id === requestedInstanceId)
      : undefined;
    const existingByRegistry = existingList.find(
      (b) => b.registryAgentId === entry.id || b.id === entry.id,
    );
    const matchedExisting = requestedInstanceId ? existingByRequestedId : existingByRegistry;
    const targetBackendId =
      requestedInstanceId ||
      existingByRegistry?.id ||
      (isBuiltinConflict ? `registry-${entry.id}` : entry.id);

    const status = await this.saveBackend({
      id: targetBackendId,
      kind: isBuiltinConflict && matchedExisting ? matchedExisting.kind : "custom-acp",
      label: input.customLabel?.trim() || matchedExisting?.label || entry.name,
      enabled: true,
      configured: true,
      command: receipt.executablePath,
      args: receipt.defaultArgs,
      env: { ...(matchedExisting?.env ?? {}), ...receipt.defaultEnv },
      source: "registry",
      registryAgentId: entry.id,
      distribution: input.distribution ?? "auto",
      ...(matchedExisting?.customModels ? { customModels: matchedExisting.customModels } : {}),
    });
    this.ctx.emitEvent({ type: "backends_updated" });
    return {
      status,
      installedPath: receipt.executablePath,
    };
  }

  async uninstallAcpRegistryAgent(backendId: string): Promise<{ ok: boolean }> {
    const targetId = backendId.trim();
    if (!targetId) {
      throw new Error("Backend id is required.");
    }
    const cfg = await this.ctx.getConfig();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const target = merged.find((b) => b.id === targetId);
    const registryAgentId = target?.registryAgentId?.trim() || targetId;
    try {
      uninstallRegistryAgentFiles(registryAgentId, this.ctx.acpToolsRootDir);
    } catch {
      // ignore if not a valid registry agent id
    }
    if (target && !target.builtin) {
      await this.removeBackend(targetId);
    } else {
      this.ctx.setCachedBackendStatuses(null, 0);
      await this.ctx.invalidateRuntimes();
    }
    this.ctx.emitEvent({ type: "backends_updated" });
    return { ok: true };
  }

  async removeBackend(id: string): Promise<{ ok: boolean }> {
    const targetId = typeof id === "string" ? id.trim() : "";
    if (!targetId) {
      throw new Error("Backend id is required.");
    }
    if (targetId === "antigravity") {
      throw new Error("Built-in antigravity backend cannot be removed.");
    }

    const cfg = await this.ctx.getConfig();
    const existing = Array.isArray(cfg.agentBackends) ? cfg.agentBackends : [];
    const targetBackend = existing.find((item) => item.id === targetId);
    if (targetBackend?.env) {
      for (const envKey of Object.keys(targetBackend.env)) {
        if (SENSITIVE_BACKEND_ENV_KEY_RE.test(envKey)) {
          this.ctx.secrets.delete(this.ctx.backendEnvSecretName(targetId, envKey));
        }
      }
    }
    const nextBackends = existing.filter((item) => item.id !== targetId);
    const patch: Partial<AppConfig> = { agentBackends: nextBackends };
    if (cfg.defaultBackendId === targetId) {
      patch.defaultBackendId = "antigravity";
    }
    if (
      cfg.orchestratorSettings?.plannerBackendId === targetId ||
      cfg.orchestratorSettings?.executorBackendId === targetId
    ) {
      patch.orchestratorSettings = {
        ...cfg.orchestratorSettings,
        ...(cfg.orchestratorSettings.plannerBackendId === targetId
          ? { plannerBackendId: null, plannerModelId: null, plannerThoughtLevel: null }
          : {}),
        ...(cfg.orchestratorSettings.executorBackendId === targetId
          ? { executorBackendId: null, executorModelId: null, executorThoughtLevel: null }
          : {}),
      };
    }
    if (cfg.sessionOrchestratorOverrides) {
      let overridesChanged = false;
      const nextOverrides: NonNullable<AppConfig["sessionOrchestratorOverrides"]> = {};
      for (const [sid, override] of Object.entries(cfg.sessionOrchestratorOverrides)) {
        if (override?.plannerBackendId === targetId) {
          overridesChanged = true;
          if (override.plannerModelId?.trim()) {
            nextOverrides[sid] = {
              ...override,
              plannerBackendId: null,
            };
          }
        } else if (override) {
          nextOverrides[sid] = override;
        }
      }
      if (overridesChanged) {
        patch.sessionOrchestratorOverrides = nextOverrides;
      }
    }
    if (cfg.cachedBackendModels && targetId in cfg.cachedBackendModels) {
      const nextBackendModels = { ...cfg.cachedBackendModels };
      delete nextBackendModels[targetId];
      patch.cachedBackendModels = nextBackendModels;
    }
    if (cfg.learnedBackendModelOptions && targetId in cfg.learnedBackendModelOptions) {
      const nextLearned = { ...cfg.learnedBackendModelOptions };
      delete nextLearned[targetId];
      patch.learnedBackendModelOptions = nextLearned;
    }
    if (cfg.cachedBackendOfficialQuotas && targetId in cfg.cachedBackendOfficialQuotas) {
      const nextQuotas = { ...cfg.cachedBackendOfficialQuotas };
      delete nextQuotas[targetId];
      patch.cachedBackendOfficialQuotas = nextQuotas;
    }
    await this.ctx.cleanupBackendAuthFlow(targetId);
    this.ctx.authFlowsByBackend.delete(targetId);
    this.ctx.backendAuthMeta.delete(targetId);
    this.ctx.officialQuotaByBackend.delete(targetId);
    this.ctx.claudeQuotaCooldownByBackend.delete(targetId);
    this.ctx.claudeQuotaTierByBackend.delete(targetId);
    await this.ctx.updateConfig(patch);
    this.ctx.setCachedBackendStatuses(null, 0);
    await this.ctx.invalidateRuntimes({ backendId: targetId });
    return { ok: true };
  }

  async listExternalBackendSessions(input: {
    backendId: string;
    cwd?: string | null;
    cursor?: string | null;
  }): Promise<{ sessions: ExternalAcpSessionEntry[]; nextCursor: string | null }> {
    const backendId = input.backendId?.trim();
    if (!backendId) {
      throw new Error("Backend id is required.");
    }
    const cfg = await this.ctx.getConfig();
    const target = this.ctx.resolveBackendById(backendId, cfg);
    if (target.kind === "antigravity") {
      return { sessions: [], nextCursor: null };
    }
    const spawnOverride = resolveBackendSpawnSpec(target, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.ctx.userDataDir, "backend-profiles"),
      bridgesRootDir: this.ctx.bridgesRootDir,
      acpToolsRootDir: this.ctx.acpToolsRootDir,
    });
    const host = new AcpProcessHost({
      binaryPath: spawnOverride.command,
      profile: this.ctx.resolveNonAgyBackendProfile(target.id),
      authMethod: "oauth-personal",
      backendId: target.id,
      backendKind: target.kind,
      spawnOverride,
      configuredAuthMethodId: target.authMethodId ?? null,
      networkProxy: cfg.networkProxy,
      includeDefaultCustomizations: false,
      cwd: input.cwd?.trim() || os.tmpdir(),
    });
    try {
      await host.ensureReady();
      this.ctx.backendAuthMeta.set(target.id, {
        authState: this.ctx.backendAuthMeta.get(target.id)?.authState ?? "ready",
        authMethods:
          host.authMethods.length > 0
            ? host.authMethods
            : (this.ctx.backendAuthMeta.get(target.id)?.authMethods ?? []),
        canLogout: host.supportsLogout,
        agentVersion: host.agentVersion,
        nativeSessions: {
          canList: host.supportsListSessions,
          canLoad: host.supportsLoadSession,
          canResume: host.supportsResumeSession,
          canDelete: host.supportsDeleteSession,
        },
      });
      if (!host.supportsListSessions) {
        return { sessions: [], nextCursor: null };
      }
      const listed = await host.listSessions({
        cwd: input.cwd?.trim() || undefined,
        cursor: input.cursor?.trim() || undefined,
      });
      const localSessions = await this.ctx.host
        .call("session.list", { includeArchived: true })
        .catch(() => []);
      const importedMap = new Map<string, string>();
      for (const local of localSessions) {
        if ((local.backendId ?? "antigravity") === backendId && local.acpSessionId) {
          importedMap.set(local.acpSessionId, local.id);
        }
      }
      return {
        sessions: listed.sessions.map((s) => ({
          ...s,
          importedSessionId: importedMap.get(s.sessionId) ?? null,
        })),
        nextCursor: listed.nextCursor,
      };
    } finally {
      await host.stop().catch(() => {});
    }
  }

  async importExternalBackendSession(input: {
    backendId: string;
    projectId: string | null;
    cwd?: string | null;
    externalSessionId: string;
    title?: string | null;
  }): Promise<{ ok: boolean; session?: Session; alreadyImported?: boolean; error?: string }> {
    const backendId = input.backendId?.trim();
    const externalSessionId = input.externalSessionId?.trim();
    if (!backendId || !externalSessionId) {
      return { ok: false, error: "Backend ID and external session ID are required." };
    }
    const existingList = await this.ctx.host
      .call("session.list", { includeArchived: true })
      .catch(() => []);
    const existing = existingList.find(
      (s) => (s.backendId ?? "antigravity") === backendId && s.acpSessionId === externalSessionId,
    );
    if (existing) {
      return { ok: true, session: existing, alreadyImported: true };
    }
    let resolvedProjectId = input.projectId;
    if (!resolvedProjectId && input.cwd?.trim()) {
      const proj = await this.ctx.host
        .call("project.openOrCreate", { rootPath: input.cwd.trim() })
        .catch(() => null);
      if (proj) resolvedProjectId = proj.id;
    }
    const created = await this.ctx.host.call("session.create", {
      projectId: resolvedProjectId,
      title: input.title?.trim() || `Imported (${backendId})`,
      backendId,
    });
    const updated = await this.ctx.host.call("session.update", {
      id: created.id,
      acpSessionId: externalSessionId,
      titleSource: "user",
    });
    this.ctx.emitEvent({ type: "sessions_updated", sessionId: updated.id });
    return { ok: true, session: updated, alreadyImported: false };
  }

  async deleteExternalBackendSession(input: {
    backendId: string;
    cwd?: string | null;
    externalSessionId: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const backendId = input.backendId?.trim();
    const externalSessionId = input.externalSessionId?.trim();
    if (!backendId || !externalSessionId) {
      return { ok: false, error: "Backend ID and external session ID are required." };
    }
    const cfg = await this.ctx.getConfig();
    const target = this.ctx.resolveBackendById(backendId, cfg);
    if (target.kind === "antigravity") {
      return { ok: false, error: "Antigravity built-in sessions are managed locally." };
    }
    const spawnOverride = resolveBackendSpawnSpec(target, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.ctx.userDataDir, "backend-profiles"),
      bridgesRootDir: this.ctx.bridgesRootDir,
      acpToolsRootDir: this.ctx.acpToolsRootDir,
    });
    const host = new AcpProcessHost({
      binaryPath: spawnOverride.command,
      profile: this.ctx.resolveNonAgyBackendProfile(target.id),
      authMethod: "oauth-personal",
      backendId: target.id,
      backendKind: target.kind,
      spawnOverride,
      configuredAuthMethodId: target.authMethodId ?? null,
      networkProxy: cfg.networkProxy,
      includeDefaultCustomizations: false,
      cwd: input.cwd?.trim() || os.tmpdir(),
    });
    try {
      await host.ensureReady();
      if (!host.supportsDeleteSession) {
        return { ok: false, error: "该 ACP Agent 未声明 session/delete 能力" };
      }
      await host.deleteSession(externalSessionId, input.cwd?.trim() || undefined);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      await host.stop().catch(() => {});
    }
  }

  async setDefaultBackend(id: string): Promise<AppConfig> {
    const targetId = typeof id === "string" ? id.trim() : "";
    if (!targetId) {
      throw new Error("Backend id is required.");
    }
    const cfg = await this.ctx.getConfig();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    if (!merged.some((item) => item.id === targetId)) {
      throw new Error(`Unknown ACP backend: ${targetId}`);
    }
    return await this.ctx.updateConfig({ defaultBackendId: targetId });
  }

  async switchSessionBackend(input: { sessionId: string; backendId: string }): Promise<Session> {
    const sessionId = typeof input?.sessionId === "string" ? input.sessionId.trim() : "";
    const targetBackendId = typeof input?.backendId === "string" ? input.backendId.trim() : "";
    if (!sessionId) {
      throw new Error("Session id is required.");
    }
    if (!targetBackendId) {
      throw new Error("Backend id is required.");
    }
    if (this.ctx.isSessionRunning(sessionId) || this.ctx.startingTurnSessions.has(sessionId)) {
      throw new Error("当前会话正在运行中，请先停止当前轮次再切换后端");
    }

    const [session, cfg] = await Promise.all([
      this.ctx.host.call("session.get", { id: sessionId }),
      this.ctx.getConfig(),
    ]);
    if (!session) {
      throw new Error(`未找到会话: ${sessionId}`);
    }

    const merged = mergeBackendConfigs(cfg.agentBackends);
    const target = merged.find((item) => item.id === targetBackendId);
    if (!target) {
      throw new Error(`未找到目标 ACP 后端: ${targetBackendId}`);
    }
    if (target.enabled === false) {
      throw new Error(`目标 ACP 后端 "${target.label}" 当前已禁用，请先启用后再切换`);
    }

    const currentEffective = await this.ctx.resolveSessionBackendConfig(session, cfg);
    if (currentEffective.id === target.id) {
      if (session.backendId === target.id) {
        return session;
      }
      const pinned = await this.ctx.host.call("session.update", {
        id: sessionId,
        backendId: target.id,
      });
      this.ctx.emitEvent({ type: "sessions_updated", sessionId });
      return pinned;
    }

    await this.ctx.pool.closeSession(sessionId);
    await this.ctx.pool.closeSessionSlotsByPrefix(`${sessionId}::orch::`).catch(() => {});
    this.ctx.staleRuntimeSessions.delete(sessionId);
    this.ctx.appliedSystemPromptBySession.delete(sessionId);
    this.ctx.appliedSubagentRosterBySession.delete(sessionId);
    this.ctx.appliedTurnDirectivesBySession.delete(sessionId);

    const priorBlocks = await this.ctx.host.call("transcript.list", { sessionId }).catch(() => []);
    const hasConversationHistory =
      Array.isArray(priorBlocks) &&
      priorBlocks.some(
        (b) =>
          (b.role === "user" || b.role === "assistant") &&
          b.kind === "text" &&
          typeof b.payload?.text === "string" &&
          b.payload.text.trim().length > 0,
      );

    if (hasConversationHistory) {
      this.ctx.pendingBackendHandoffBySession.set(sessionId, {
        fromBackendId: currentEffective.id,
        fromLabel: currentEffective.label,
        toBackendId: target.id,
        toLabel: target.label,
        switchedAt: Date.now(),
      });
      await this.ctx.host
        .call("transcript.appendBlock", {
          sessionId,
          turnId: null,
          role: "system",
          kind: "text",
          payload: {
            text: `Switched agent backend: ${currentEffective.label} → ${target.label} (context carried over)`,
            handoff: {
              fromBackendId: currentEffective.id,
              fromLabel: currentEffective.label,
              toBackendId: target.id,
              toLabel: target.label,
            },
          },
        })
        .catch(() => {});
    } else {
      this.ctx.pendingBackendHandoffBySession.delete(sessionId);
    }

    const updated = await this.ctx.host.call("session.update", {
      id: sessionId,
      backendId: target.id,
      acpSessionId: null,
      modelId: null,
      thoughtLevel: null,
    });
    this.ctx.emitEvent({ type: "sessions_updated", sessionId });
    return updated;
  }

  async prepareBackendAuthEnv(backendId: string): Promise<{
    cwd: string;
    envOverrides: Record<string, string>;
    commandHint: string;
    label: string;
  }> {
    const targetId = typeof backendId === "string" ? backendId.trim() : "";
    if (!targetId) {
      throw new Error("Backend id is required.");
    }
    const cfg = await this.ctx.getConfig();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const rawTarget = merged.find((item) => item.id === targetId);
    if (!rawTarget) {
      throw new Error(`Unknown ACP backend: ${targetId}`);
    }
    const target = this.ctx.hydrateBackendEnv(rawTarget);

    const proxyOverrides: Record<string, string> = {};
    if (cfg.networkProxy?.mode === "custom" && cfg.networkProxy.url?.trim()) {
      const proxyUrl = cfg.networkProxy.url.trim();
      proxyOverrides.HTTP_PROXY = proxyUrl;
      proxyOverrides.HTTPS_PROXY = proxyUrl;
      proxyOverrides.ALL_PROXY = proxyUrl;
      proxyOverrides.http_proxy = proxyUrl;
      proxyOverrides.https_proxy = proxyUrl;
      proxyOverrides.all_proxy = proxyUrl;
      const mergedNoProxy = ensureLoopbackNoProxy(cfg.networkProxy.bypass?.trim() || undefined);
      proxyOverrides.NO_PROXY = mergedNoProxy;
      proxyOverrides.no_proxy = mergedNoProxy;
    }

    if (target.kind === "antigravity") {
      return {
        cwd: os.homedir(),
        envOverrides: { ...proxyOverrides, ...(target.env ?? {}) },
        commandHint: resolveBackendAuthCommandHint("antigravity") || "agy login",
        label: target.label,
      };
    }

    if (target.isolationMode === "shadow" || target.shadowHomeDir?.trim()) {
      const shadow = materializeBackendShadowHome({
        backendId: target.id,
        kind: target.kind,
        baseProfilesRoot: path.join(this.ctx.userDataDir, "backend-profiles"),
        customShadowDir: target.shadowHomeDir,
        mirrorSharedConfig: target.mirrorSharedConfig,
      });
      return {
        cwd: shadow.shadowDir,
        envOverrides: { ...proxyOverrides, ...(target.env ?? {}), ...shadow.envOverrides },
        commandHint: shadow.authCommandHint || resolveBackendAuthCommandHint(target.kind),
        label: target.label,
      };
    }

    return {
      cwd: os.homedir(),
      envOverrides: { ...proxyOverrides, ...(target.env ?? {}) },
      commandHint: resolveBackendAuthCommandHint(target.kind),
      label: target.label,
    };
  }
}
