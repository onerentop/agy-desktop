import path from "node:path";
import {
  type AcpMcpServerInput,
  type AcpSessionPool,
  type AgyProfile,
  BUILTIN_AGENT_BACKENDS,
  cleanupManagedAgentFiles,
  clearAgyBinaryCache,
  enrichNodeStdioMcpServers,
  getBackendCapabilities,
  hasBackendRuntimeConfigChanged,
  mergeBackendConfigs,
  prepareProfile,
} from "@agy-desktop/antigravity-acp";
import {
  type AgentBackendConfig,
  type AgentBackendStatus,
  type AppConfig,
  AppConfigSchema,
  type AuthProfile,
  type CustomSubagent,
  type InstructionsSnapshot,
  normalizeModelOption,
  type Project,
  type Session,
} from "@agy-desktop/shared";
import { API_KEY_SECRET_NAME, HOT_CACHE_TTL_MS } from "../agent/constants.ts";
import type { BackendAuthMetaEntry } from "../agent/types.ts";
import type { ExtensionsService } from "../extensionsService.ts";
import type { RustHostClient } from "../hostClient.ts";
import type { SecretStore } from "../secrets.ts";

const BACKEND_SECRET_MASK = "••••••••";
const SENSITIVE_BACKEND_ENV_KEY_RE = /(key|token|secret|password|auth|credential)/i;

export class BackendConfigVault {
  cachedConfig: AppConfig | null = null;
  cachedActiveProfile: AuthProfile | null = null;
  cachedBackendStatuses: AgentBackendStatus[] | null = null;
  cachedBackendStatusesAt = 0;

  private cachedProjects: { value: Project[]; expiresAt: number } | null = null;
  private readonly cachedUserMcpByProject = new Map<
    string,
    { value: AcpMcpServerInput[]; expiresAt: number }
  >();
  private readonly cachedInstructionsByProject = new Map<
    string,
    { value: InstructionsSnapshot | null; expiresAt: number }
  >();
  private readonly cachedSubagentsByPath = new Map<
    string,
    { value: CustomSubagent[]; expiresAt: number }
  >();
  private readonly cleanedManagedProfiles = new Set<string>();

  private readonly userDataDir: string;
  private readonly host: RustHostClient;
  private readonly secrets: SecretStore;
  private readonly extensions: ExtensionsService;
  private readonly pool: AcpSessionPool;
  private readonly backendAuthMeta: Map<string, BackendAuthMetaEntry>;
  private readonly invalidateRuntimes: (options?: { backendId?: string }) => Promise<void>;

  constructor(options: {
    userDataDir: string;
    host: RustHostClient;
    secrets: SecretStore;
    extensions: ExtensionsService;
    pool: AcpSessionPool;
    backendAuthMeta: Map<string, BackendAuthMetaEntry>;
    invalidateRuntimes: (options?: { backendId?: string }) => Promise<void>;
  }) {
    this.userDataDir = options.userDataDir;
    this.host = options.host;
    this.secrets = options.secrets;
    this.extensions = options.extensions;
    this.pool = options.pool;
    this.backendAuthMeta = options.backendAuthMeta;
    this.invalidateRuntimes = options.invalidateRuntimes;
  }

  get bridgesRootDir(): string {
    return path.join(this.userDataDir, "backend-bridges");
  }

  get acpToolsRootDir(): string {
    return path.join(this.userDataDir, "acp-tools");
  }

  apiKeySecretName(slug: string): string {
    return slug === "default" ? API_KEY_SECRET_NAME : `${API_KEY_SECRET_NAME}:${slug}`;
  }

  resolveProfileDir(slug: string): AgyProfile {
    return prepareProfile(this.userDataDir, slug);
  }

  resolveNonAgyBackendProfile(backendId: string): AgyProfile {
    const safeId = backendId.replace(/[^a-zA-Z0-9._-]/g, "_") || "custom";
    const base = path.join(this.userDataDir, "backends", safeId);
    return {
      geminiHome: base,
      acpDir: path.join(base, "acp"),
      tokenPath: path.join(base, "token.json"),
    };
  }

  invalidateCaches(): void {
    this.cachedConfig = null;
    this.cachedActiveProfile = null;
    this.cachedProjects = null;
    this.cachedUserMcpByProject.clear();
    this.cachedInstructionsByProject.clear();
    this.cachedSubagentsByPath.clear();
    clearAgyBinaryCache();
  }

  ensureManagedAgentFilesCleaned(profileDir: AgyProfile): void {
    if (this.cleanedManagedProfiles.has(profileDir.geminiHome)) return;
    this.cleanedManagedProfiles.add(profileDir.geminiHome);
    cleanupManagedAgentFiles(profileDir);
  }

  async getCachedProjects(): Promise<Project[]> {
    const now = Date.now();
    if (this.cachedProjects && this.cachedProjects.expiresAt > now) {
      return this.cachedProjects.value;
    }
    const projects = await this.host.call("project.list", { includeArchived: true });
    this.cachedProjects = { value: projects, expiresAt: now + HOT_CACHE_TTL_MS };
    return projects;
  }

  async getCachedUserMcpServers(
    projectId: string | null | undefined,
  ): Promise<AcpMcpServerInput[]> {
    const key = projectId ?? "__global__";
    const now = Date.now();
    const hit = this.cachedUserMcpByProject.get(key);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }
    const rawServers = await this.extensions
      .getEffectiveMcpServers(projectId ?? null)
      .catch(() => []);
    const compileCacheDir = path.join(this.userDataDir, "node-compile-cache");
    const servers = enrichNodeStdioMcpServers(rawServers, compileCacheDir);
    this.cachedUserMcpByProject.set(key, { value: servers, expiresAt: now + HOT_CACHE_TTL_MS });
    return servers;
  }

  async getCachedInstructions(
    projectId: string | null | undefined,
  ): Promise<InstructionsSnapshot | null> {
    const key = projectId ?? "__global__";
    const now = Date.now();
    const hit = this.cachedInstructionsByProject.get(key);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }
    const snap = await this.extensions.getInstructions(projectId ?? null).catch(() => null);
    this.cachedInstructionsByProject.set(key, { value: snap, expiresAt: now + HOT_CACHE_TTL_MS });
    return snap;
  }

  async getCachedSubagents(projectPath: string | null | undefined): Promise<CustomSubagent[]> {
    const key = projectPath ?? "__global__";
    const now = Date.now();
    const hit = this.cachedSubagentsByPath.get(key);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }
    const subs = await this.extensions.listSubagents(projectPath ?? null).catch(() => []);
    this.cachedSubagentsByPath.set(key, { value: subs, expiresAt: now + HOT_CACHE_TTL_MS });
    return subs;
  }

  async getActiveProfileRecord(forceRefresh = false): Promise<AuthProfile> {
    if (!forceRefresh && this.cachedActiveProfile) {
      return this.cachedActiveProfile;
    }
    const profile = await this.host.call("profile.getActive", {});
    this.cachedActiveProfile = profile;
    return profile;
  }

  async getConfig(forceRefresh = false): Promise<AppConfig> {
    if (!forceRefresh && this.cachedConfig) {
      return this.cachedConfig;
    }
    const raw = await this.host.call("config.getAll", {});
    const parsed = AppConfigSchema.parse(raw);
    if (parsed.cachedModels.length > 0) {
      parsed.cachedModels = parsed.cachedModels.map(normalizeModelOption);
    }
    this.cachedConfig = parsed;
    return parsed;
  }

  async updateConfig(patch: Partial<AppConfig>): Promise<AppConfig> {
    const hasBackendRuntimePatch =
      patch.agyBinaryOverride !== undefined || patch.agentBackends !== undefined;
    const prevConfig = hasBackendRuntimePatch
      ? (this.cachedConfig ?? (await this.getConfig().catch(() => null)))
      : null;

    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) {
        await this.host.call("config.set", { key, value });
      }
    }
    this.cachedConfig = null;
    if (patch.agyBinaryOverride !== undefined) {
      clearAgyBinaryCache();
    }
    if (hasBackendRuntimePatch) {
      this.cachedBackendStatuses = null;
      this.cachedBackendStatusesAt = 0;
    }
    const nextConfig = await this.getConfig(true);
    if (hasBackendRuntimePatch) {
      await this.refreshRuntimesForBackendConfigChange(prevConfig, nextConfig, patch);
    }
    return nextConfig;
  }

  /**
   * Hot-refreshes live pooled ACP runtimes when `agyBinaryOverride` or `agentBackends[]` changes:
   * - Clears binary & backend status caches.
   * - Immediately stops/disposes idle runtimes whose backend was disabled or whose runtime config changed.
   * - Marks busy runtimes (`activeTurns` / `startingTurnSessions` / `isTurnActive`) as stale so they are
   *   gracefully released right after their current turn finishes without interrupting generation.
   */
  private async refreshRuntimesForBackendConfigChange(
    prevConfig: AppConfig | null,
    nextConfig: AppConfig,
    patch: Partial<AppConfig>,
  ): Promise<void> {
    const prevMerged = prevConfig ? mergeBackendConfigs(prevConfig.agentBackends) : [];
    const nextMerged = mergeBackendConfigs(nextConfig.agentBackends);
    const prevById = new Map(prevMerged.map((b) => [b.id, b] as const));
    const nextById = new Map(nextMerged.map((b) => [b.id, b] as const));

    const affectedBackendIds = new Set<string>();
    const prevOverride = prevConfig?.agyBinaryOverride?.trim() || null;
    const nextOverride = nextConfig.agyBinaryOverride?.trim() || null;
    const agyOverrideChanged =
      patch.agyBinaryOverride !== undefined &&
      (prevConfig === null || prevOverride !== nextOverride);

    if (agyOverrideChanged) {
      clearAgyBinaryCache();
      affectedBackendIds.add("antigravity");
      for (const backend of [...prevMerged, ...nextMerged]) {
        if (backend.kind === "antigravity") {
          affectedBackendIds.add(backend.id);
        }
      }
    }

    if (patch.agentBackends !== undefined) {
      if (prevConfig === null) {
        for (const backend of nextMerged) {
          affectedBackendIds.add(backend.id);
        }
        for (const slotId of this.pool.listSessionIds()) {
          const bId = this.pool.getSessionBackendId(slotId);
          if (bId) affectedBackendIds.add(bId);
        }
      } else {
        for (const [id, prevBackend] of prevById.entries()) {
          const nextBackend = nextById.get(id);
          if (!nextBackend || hasBackendRuntimeConfigChanged(prevBackend, nextBackend)) {
            affectedBackendIds.add(id);
          }
        }
        for (const [id, nextBackend] of nextById.entries()) {
          if (!prevById.has(id) || nextBackend.enabled === false) {
            // If a newly added or disabled backend somehow has a live runtime slot, refresh it
            for (const slotId of this.pool.listSessionIds()) {
              if (this.pool.getSessionBackendId(slotId) === id) {
                affectedBackendIds.add(id);
                break;
              }
            }
          }
        }
      }
    }

    if (affectedBackendIds.size === 0) {
      return;
    }

    this.cachedBackendStatuses = null;
    this.cachedBackendStatusesAt = 0;

    for (const backendId of affectedBackendIds) {
      const targetMeta = nextById.get(backendId) ?? prevById.get(backendId);
      if (backendId === "antigravity" || targetMeta?.kind === "antigravity") {
        clearAgyBinaryCache();
      }
      await this.invalidateRuntimes({ backendId });
    }
  }

  backendEnvSecretName(backendId: string, envKey: string): string {
    return `backend-env-${backendId}-${envKey}`;
  }

  hydrateBackendEnv(backend: AgentBackendConfig): AgentBackendConfig {
    const rawEnv = backend.env ?? {};
    const hydrated: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawEnv)) {
      if (SENSITIVE_BACKEND_ENV_KEY_RE.test(k)) {
        const stored = this.secrets.get(this.backendEnvSecretName(backend.id, k));
        if (stored !== null && stored !== "") {
          hydrated[k] = stored;
        } else if (v && v !== BACKEND_SECRET_MASK) {
          hydrated[k] = v;
        }
      } else {
        hydrated[k] = v;
      }
    }
    return {
      ...backend,
      args: backend.args ? [...backend.args] : undefined,
      env: hydrated,
    };
  }

  maskBackendEnv(env?: Record<string, string> | null): Record<string, string> {
    if (!env) return {};
    const masked: Record<string, string> = {};
    for (const [k, v] of Object.entries(env)) {
      if (SENSITIVE_BACKEND_ENV_KEY_RE.test(k) && v) {
        masked[k] = BACKEND_SECRET_MASK;
      } else {
        masked[k] = v;
      }
    }
    return masked;
  }

  maskBackendStatus(status: AgentBackendStatus): AgentBackendStatus {
    const authMeta = this.backendAuthMeta.get(status.id);
    return {
      ...status,
      capabilities: status.capabilities
        ? { ...status.capabilities }
        : getBackendCapabilities(status.kind),
      args: status.args ? [...status.args] : [],
      env: this.maskBackendEnv(status.env),
      ...(status.isolationMode !== undefined ? { isolationMode: status.isolationMode } : {}),
      ...(status.shadowHomeDir !== undefined ? { shadowHomeDir: status.shadowHomeDir } : {}),
      ...(status.mirrorSharedConfig !== undefined
        ? { mirrorSharedConfig: status.mirrorSharedConfig }
        : {}),
      ...(authMeta
        ? {
            authState: authMeta.authState,
            authMethods: authMeta.authMethods.map((m) => ({ ...m })),
            canLogout: authMeta.canLogout,
            ...(authMeta.nativeSessions ? { nativeSessions: { ...authMeta.nativeSessions } } : {}),
          }
        : {}),
    };
  }

  resolveBackendById(backendId: string, cfg: AppConfig): AgentBackendConfig {
    const trimmed = backendId.trim();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const found = merged.find((item) => item.id === trimmed);
    if (!found) {
      throw new Error(`未找到目标 ACP 后端: ${trimmed}`);
    }
    if (found.enabled === false) {
      throw new Error(`目标 ACP 后端 "${found.label}" 当前已禁用`);
    }
    return this.hydrateBackendEnv(found);
  }

  async resolveSessionBackendConfig(
    session?: Pick<Session, "backendId"> | null,
    cfgOverride?: AppConfig,
  ): Promise<AgentBackendConfig> {
    const cfg = cfgOverride ?? (await this.getConfig());
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const targetId = session?.backendId?.trim() || cfg.defaultBackendId?.trim() || "antigravity";
    const selected = merged.find((item) => item.id === targetId) ??
      merged.find((item) => item.id === "antigravity") ?? {
        ...BUILTIN_AGENT_BACKENDS[0]!,
      };
    return this.hydrateBackendEnv(selected);
  }
}
