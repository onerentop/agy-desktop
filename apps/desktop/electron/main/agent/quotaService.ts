import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type AcpAccountTier,
  type AgyProfile,
  buildAgyEnv,
  CLAUDE_QUOTA_CACHE_TTL_MS,
  DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS,
  fetchClaudeOAuthQuota,
  fetchProviderOfficialQuota,
  formatClaudeSubscriptionTierName,
  isAgyAuthRequiredOutput,
  isOAuthPlanAuthMethod,
  type ProviderQuotaFetchResult,
  parseAgyUsageJson,
  prepareCliQuotaEnv,
  probeProviderOfficialQuotaCapability,
  resolveAgyBinary,
  resolveClaudeOAuthCredentials,
} from "@agy-desktop/antigravity-acp";
import {
  type AgentBackendConfig,
  type AppConfig,
  type AuthProfile,
  type AuthStatus,
  classifyModelGroup,
  type OfficialQuotaSnapshot,
  type QuotaStatus,
  type QuotaSummaryStats,
  type RateLimitNotice,
  resolveAccountTierMultiple,
} from "@agy-desktop/shared";
import { clipboard } from "electron";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { RustHostClient } from "../hostClient.ts";
import type { SecretStore } from "../secrets.ts";
import {
  OFFICIAL_QUOTA_FORCE_MIN_MS,
  OFFICIAL_QUOTA_SWR_MS,
  RATE_LIMIT_COOLDOWN_MS,
} from "./constants.ts";
import { emptyQuotaSummary, queryQuotaSummaryFromSqliteFallback } from "./quotaSqliteFallback.ts";
import { buildOpenOfficialCliUsageSpawnSpec } from "./toolPolicies.ts";
import type { BackendAuthMetaEntry, OfficialQuotaFetchResponse } from "./types.ts";

export interface QuotaServiceContext {
  readonly userDataDir: string;
  readonly host: RustHostClient;
  readonly secrets: SecretStore;
  readonly logger?: DiagnosticsLogger;
  readonly accountTierByProfile: Map<string, AcpAccountTier>;
  readonly officialQuotaByProfile: Map<string, OfficialQuotaSnapshot>;
  readonly officialQuotaByBackend: Map<string, OfficialQuotaSnapshot>;
  readonly claudeQuotaCooldownByBackend: Map<string, number>;
  readonly claudeQuotaTierByBackend: Map<string, string>;
  readonly officialQuotaInFlight: Map<string, Promise<OfficialQuotaFetchResponse>>;
  readonly rateLimitedModels: Map<string, RateLimitNotice>;
  readonly backendAuthMeta: Map<string, BackendAuthMetaEntry>;
  apiKeySecretName: (slug: string) => string;
  resolveProfileDir: (slug: string) => AgyProfile;
  resolveBackendById: (backendId: string, cfg: AppConfig) => AgentBackendConfig;
  hydrateBackendEnv: (backend: AgentBackendConfig) => AgentBackendConfig;
  getConfig: (forceRefresh?: boolean) => Promise<AppConfig>;
  updateConfig: (patch: Partial<AppConfig>) => Promise<AppConfig>;
  getActiveProfileRecord: (forceRefresh?: boolean) => Promise<AuthProfile>;
  getAuthStatus: () => Promise<AuthStatus>;
}

export class AgentQuotaService {
  private readonly ctx: QuotaServiceContext;

  constructor(ctx: QuotaServiceContext) {
    this.ctx = ctx;
  }

  recordAccountTier(profileSlug: string, tier: AcpAccountTier | null | undefined): void {
    if (!tier?.name.trim()) return;
    const multiple = tier.multiple ?? resolveAccountTierMultiple(tier);
    const normalizedTier: AcpAccountTier = { ...tier, multiple };
    const prev = this.ctx.accountTierByProfile.get(profileSlug);
    this.ctx.accountTierByProfile.set(profileSlug, normalizedTier);
    if (
      !prev ||
      prev.name !== normalizedTier.name ||
      prev.id !== normalizedTier.id ||
      (prev.multiple ?? null) !== (normalizedTier.multiple ?? null)
    ) {
      void this.ctx
        .updateConfig({
          cachedAccountTier: {
            name: normalizedTier.name,
            id: normalizedTier.id,
            multiple: normalizedTier.multiple ?? null,
            upgradeUri: normalizedTier.upgradeUri,
            profileSlug,
            updatedAt: Date.now(),
          },
        })
        .catch(() => {});
    }
  }

  recordRateLimitHit(
    modelId: string | null | undefined,
    retryAttempt: number,
    message?: string,
    backendId = "antigravity",
  ): void {
    const normalizedModel = modelId?.trim() || "default";
    const normalizedBackend = backendId.trim() || "antigravity";
    const key = `${normalizedBackend}::${normalizedModel}`;
    const now = Date.now();
    this.ctx.rateLimitedModels.set(key, {
      modelId: normalizedModel,
      modelGroup: classifyModelGroup(normalizedModel),
      hitAt: now,
      expiresAt: now + RATE_LIMIT_COOLDOWN_MS,
      retryAttempt,
      message,
      backendId: normalizedBackend,
    });
  }

  clearRateLimitForModel(modelId: string | null | undefined, backendId?: string): void {
    const normalizedModel = modelId?.trim() || "default";
    if (backendId?.trim()) {
      this.ctx.rateLimitedModels.delete(`${backendId.trim()}::${normalizedModel}`);
      return;
    }
    for (const key of Array.from(this.ctx.rateLimitedModels.keys())) {
      if (key === normalizedModel || key.endsWith(`::${normalizedModel}`)) {
        this.ctx.rateLimitedModels.delete(key);
      }
    }
  }

  getActiveRateLimitedModels(backendId?: string): RateLimitNotice[] {
    const now = Date.now();
    const filterBackend = backendId?.trim() || null;
    const active: RateLimitNotice[] = [];
    for (const [key, notice] of this.ctx.rateLimitedModels.entries()) {
      if (notice.expiresAt <= now) {
        this.ctx.rateLimitedModels.delete(key);
      } else if (!filterBackend || (notice.backendId ?? "antigravity") === filterBackend) {
        active.push(notice);
      }
    }
    return active.sort((a, b) => b.hitAt - a.hitAt);
  }

  /**
   * Fetches official 5h / weekly quota percentages:
   * - Antigravity (`antigravity`): via documented `agy -p /usage --output-format json` CLI flag
   * - Claude Code (`claude-code`): via Anthropic OAuth `/api/oauth/usage` with strict 15m cache & 429 cooldown
   * - Other ACP backends: returns an informative notice (local SQLite tracking only)
   */
  async fetchOfficialQuota(options?: { force?: boolean; backendId?: string }): Promise<{
    ok: boolean;
    snapshot: OfficialQuotaSnapshot | null;
    cached?: boolean;
    cooldownUntil?: number | null;
    error?: string;
  }> {
    const force = options?.force === true;
    const requestedBackendId = options?.backendId?.trim() || "antigravity";

    if (requestedBackendId !== "antigravity") {
      const cfg = await this.ctx.getConfig();
      const targetBackend = this.ctx.resolveBackendById(requestedBackendId, cfg);
      if (targetBackend.kind !== "antigravity") {
        return await this.fetchProviderBackendOfficialQuota(targetBackend, cfg, force);
      }
    }

    const [cfg, active, authStatus] = await Promise.all([
      this.ctx.getConfig(),
      this.ctx.getActiveProfileRecord(),
      this.ctx.getAuthStatus(),
    ]);
    if (!authStatus.authenticated) {
      return { ok: false, snapshot: null, error: "当前账号未登录，请先完成登录。" };
    }
    if (!isOAuthPlanAuthMethod(active.authMethod)) {
      return {
        ok: false,
        snapshot: null,
        error: "当前认证方式（API Key / Vertex AI）不使用 Google 订阅 /usage 配额接口。",
      };
    }

    const slug = active.slug;
    const existingInFlight = this.ctx.officialQuotaInFlight.get(slug);
    if (existingInFlight) {
      return await existingInFlight;
    }

    // Hydrate memory cache from persisted config so cold-start opens stay instant
    let memCached = this.ctx.officialQuotaByProfile.get(slug) ?? null;
    if (
      !memCached &&
      cfg.cachedOfficialQuota &&
      (!cfg.cachedOfficialQuota.profileSlug || cfg.cachedOfficialQuota.profileSlug === slug)
    ) {
      memCached = cfg.cachedOfficialQuota;
      this.ctx.officialQuotaByProfile.set(slug, memCached);
    }

    const minWindow = force ? OFFICIAL_QUOTA_FORCE_MIN_MS : OFFICIAL_QUOTA_SWR_MS;
    if (memCached && Date.now() - memCached.fetchedAt < minWindow) {
      return { ok: true, snapshot: memCached, cached: true };
    }

    const task = (async (): Promise<{
      ok: boolean;
      snapshot: OfficialQuotaSnapshot | null;
      cached?: boolean;
      error?: string;
    }> => {
      try {
        const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
        if (!resolved.found || !resolved.path) {
          return {
            ok: false,
            snapshot: memCached ?? null,
            error: "未找到 agy 可执行文件，请先在 Settings 中配置路径。",
          };
        }

        const profileDir = this.ctx.resolveProfileDir(slug);
        const baseEnv = buildAgyEnv({
          profile: profileDir,
          tempDir: os.tmpdir(),
          authMethod: active.authMethod,
          apiKey: this.ctx.secrets.get(this.ctx.apiKeySecretName(slug)),
          vertexProject: active.vertexProject,
          vertexLocation: active.vertexLocation,
          vertexCredentialsPath: active.vertexCredentialsPath,
          networkProxy: cfg.networkProxy,
        });
        const { env } = prepareCliQuotaEnv(profileDir, baseEnv);

        const { stdout, stderr, exitCode, earlySnapshot } = await new Promise<{
          stdout: string;
          stderr: string;
          exitCode: number | null;
          earlySnapshot: OfficialQuotaSnapshot | null;
        }>((resolve, reject) => {
          const child = spawn(
            resolved.path as string,
            ["-p", "/usage", "--output-format", "json", "--print-timeout", "15s"],
            {
              cwd: os.tmpdir(),
              env,
              stdio: ["pipe", "pipe", "pipe"],
              windowsHide: true,
            },
          );
          child.stdin?.end();
          let out = "";
          let errText = "";
          let settled = false;
          const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try {
              child.kill();
            } catch {
              // ignore
            }
            reject(new Error("查询官方配额超时 (20s)，请检查网络或代理设置后重试。"));
          }, 20_000);

          child.stdout.on("data", (chunk: Buffer) => {
            if (settled) return;
            const piece = chunk.toString("utf8");
            out += piece;
            if (isAgyAuthRequiredOutput(piece) || isAgyAuthRequiredOutput(out)) {
              settled = true;
              clearTimeout(timer);
              try {
                child.kill();
              } catch {
                // ignore
              }
              reject(
                new Error("当前 Google OAuth 登录态已失效，请在设置中重新登录账号后再查询配额。"),
              );
              return;
            }
            // Early-resolve as soon as a complete, valid JSON usage snapshot arrives
            // instead of waiting for CLI teardown/exit overhead.
            if (piece.includes("}")) {
              const parsed = parseAgyUsageJson(out, Date.now(), slug);
              if (parsed && parsed.groups.length > 0) {
                settled = true;
                clearTimeout(timer);
                try {
                  child.kill();
                } catch {
                  // ignore
                }
                resolve({ stdout: out, stderr: errText, exitCode: 0, earlySnapshot: parsed });
              }
            }
          });
          child.stderr.on("data", (chunk: Buffer) => {
            if (settled) return;
            const piece = chunk.toString("utf8");
            errText += piece;
            if (isAgyAuthRequiredOutput(piece) || isAgyAuthRequiredOutput(errText)) {
              settled = true;
              clearTimeout(timer);
              try {
                child.kill();
              } catch {
                // ignore
              }
              reject(
                new Error("当前 Google OAuth 登录态已失效，请在设置中重新登录账号后再查询配额。"),
              );
            }
          });
          child.once("error", (spawnErr) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(spawnErr);
          });
          child.once("close", (code) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ stdout: out, stderr: errText, exitCode: code, earlySnapshot: null });
          });
        });

        const snapshot = earlySnapshot ?? parseAgyUsageJson(stdout, Date.now(), slug);
        if (!snapshot) {
          const errDetail = stderr.trim() || stdout.trim().slice(0, 200);
          return {
            ok: false,
            snapshot: memCached ?? null,
            error: errDetail || `agy -p /usage 未返回有效配额数据 (exit=${String(exitCode)})`,
          };
        }

        this.ctx.officialQuotaByProfile.set(slug, snapshot);
        void this.ctx.updateConfig({ cachedOfficialQuota: snapshot }).catch(() => {});
        this.ctx.logger?.log(
          "acp",
          "info",
          `Fetched official /usage quota (${snapshot.groups.length} groups, profile=${slug}, early=${Boolean(earlySnapshot)})`,
        );
        return { ok: true, snapshot };
      } catch (err) {
        return {
          ok: false,
          snapshot: memCached ?? null,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        this.ctx.officialQuotaInFlight.delete(slug);
      }
    })();

    this.ctx.officialQuotaInFlight.set(slug, task);
    return await task;
  }

  async openOfficialCliUsage(): Promise<{ ok: boolean; command: string; error?: string }> {
    try {
      const [cfg, active] = await Promise.all([
        this.ctx.getConfig(),
        this.ctx.getActiveProfileRecord(),
      ]);
      const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
      if (!resolved.found || !resolved.path) {
        return {
          ok: false,
          command: "agy",
          error: "未找到 agy 可执行文件，请先在 Settings 中配置路径。",
        };
      }
      const profileDir = this.ctx.resolveProfileDir(active.slug);
      const baseEnv = buildAgyEnv({
        profile: profileDir,
        tempDir: os.tmpdir(),
        authMethod: active.authMethod,
        apiKey: this.ctx.secrets.get(this.ctx.apiKeySecretName(active.slug)),
        vertexProject: active.vertexProject,
        vertexLocation: active.vertexLocation,
        vertexCredentialsPath: active.vertexCredentialsPath,
        networkProxy: cfg.networkProxy,
      });
      const { env } = prepareCliQuotaEnv(profileDir, baseEnv);

      // Copy `/usage` to clipboard so the user can paste & press Enter immediately inside official agy CLI
      try {
        clipboard.writeText("/usage");
      } catch {
        // ignore headless clipboard failure
      }

      const binaryPath = resolved.path.trim();
      if (!binaryPath || /[\0\r\n]/.test(binaryPath)) {
        return { ok: false, command: "agy", error: "Invalid agy binary path." };
      }
      const resolvedBinaryPath = path.resolve(binaryPath);
      if (!fs.existsSync(resolvedBinaryPath) || !fs.statSync(resolvedBinaryPath).isFile()) {
        return {
          ok: false,
          command: "agy",
          error: `Resolved agy binary is not an executable file: ${resolvedBinaryPath}`,
        };
      }
      const spec = buildOpenOfficialCliUsageSpawnSpec(resolvedBinaryPath, process.platform);
      const child = spawn(spec.command, spec.args, {
        env: { ...env, ...spec.extraEnv },
        detached: true,
        stdio: "ignore",
        shell: false,
        ...(process.platform === "win32" ? { windowsHide: false } : {}),
      });
      child.unref();

      return { ok: true, command: `${resolvedBinaryPath} -> /usage` };
    } catch (err) {
      return {
        ok: false,
        command: "agy",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async getQuotaFetchImpl(): Promise<typeof fetch | undefined> {
    try {
      const electronMod = (await import("electron")) as unknown as {
        net?: { fetch?: typeof fetch };
      };
      if (electronMod.net && typeof electronMod.net.fetch === "function") {
        return electronMod.net.fetch.bind(electronMod.net) as typeof fetch;
      }
    } catch {
      // Test mocks for `electron` may omit `net`; fall back to globalThis.fetch
    }
    return undefined;
  }

  private async probeBackendQuotaCapability(hydrated: AgentBackendConfig, profilesRootDir: string) {
    if (hydrated.kind === "claude-code") {
      const cred = await resolveClaudeOAuthCredentials({
        backendConfig: hydrated,
        profilesRootDir,
      });
      return {
        supportsOfficialQuota: cred.mode === "oauth",
        source: (cred.mode === "oauth" ? "claude-oauth" : "none") as NonNullable<
          QuotaStatus["officialQuotaSource"]
        >,
        credentialSource: cred.credentialSource,
        tierName:
          cred.mode === "oauth"
            ? formatClaudeSubscriptionTierName(cred.subscriptionType, cred.rateLimitTier)
            : cred.mode === "oauth-expired"
              ? formatClaudeSubscriptionTierName(cred.subscriptionType, null)
              : null,
        authMode:
          cred.mode === "oauth"
            ? ("oauth" as const)
            : cred.mode === "api-key"
              ? ("api-key" as const)
              : cred.mode === "oauth-expired"
                ? ("expired" as const)
                : ("missing" as const),
        notice: cred.mode === "oauth" ? null : cred.notice,
        cacheTtlMs: CLAUDE_QUOTA_CACHE_TTL_MS,
        minForceRefreshMs: 60_000,
      };
    }
    return await probeProviderOfficialQuotaCapability({
      backendConfig: hydrated,
      profilesRootDir,
    });
  }

  private async fetchProviderBackendOfficialQuota(
    targetBackend: AgentBackendConfig,
    cfg: AppConfig,
    force: boolean,
  ): Promise<{
    ok: boolean;
    snapshot: OfficialQuotaSnapshot | null;
    cached?: boolean;
    cooldownUntil?: number | null;
    error?: string;
  }> {
    const backendId = targetBackend.id;
    const inflightKey = `backend:${backendId}`;
    const existingInFlight = this.ctx.officialQuotaInFlight.get(inflightKey);
    if (existingInFlight) {
      return await existingInFlight;
    }

    const memCached =
      this.ctx.officialQuotaByBackend.get(backendId) ??
      cfg.cachedBackendOfficialQuotas?.[backendId] ??
      null;
    if (memCached && !this.ctx.officialQuotaByBackend.has(backendId)) {
      this.ctx.officialQuotaByBackend.set(backendId, memCached);
    }

    const hydrated = this.ctx.hydrateBackendEnv(targetBackend);
    const profilesRootDir = path.join(this.ctx.userDataDir, "backend-profiles");
    const probe = await this.probeBackendQuotaCapability(hydrated, profilesRootDir);

    if (!probe.supportsOfficialQuota) {
      return {
        ok: false,
        snapshot:
          probe.authMode === "api-key" || probe.authMode === "unsupported" ? null : memCached,
        error:
          probe.notice ??
          `当前后端 (${targetBackend.label}) 暂不提供官方账号剩余百分比接口，以下展示本地 Token 统计。`,
      };
    }

    const now = Date.now();
    const cooldownUntil = this.ctx.claudeQuotaCooldownByBackend.get(backendId) ?? 0;
    if (cooldownUntil > now) {
      const remainMins = Math.max(1, Math.ceil((cooldownUntil - now) / 60_000));
      return {
        ok: Boolean(memCached),
        snapshot: memCached,
        cached: true,
        cooldownUntil,
        error: `${targetBackend.label} 额度接口冷却中（约 ${remainMins} 分钟后可重试），当前展示上次缓存。`,
      };
    }

    const minWindow = force ? probe.minForceRefreshMs : probe.cacheTtlMs;
    if (memCached && now - memCached.fetchedAt < minWindow) {
      return { ok: true, snapshot: memCached, cached: true };
    }

    const task = (async (): Promise<{
      ok: boolean;
      snapshot: OfficialQuotaSnapshot | null;
      cached?: boolean;
      cooldownUntil?: number | null;
      error?: string;
    }> => {
      try {
        const fetchImpl = await this.getQuotaFetchImpl();
        const fetched: ProviderQuotaFetchResult =
          targetBackend.kind === "claude-code"
            ? await (async (): Promise<ProviderQuotaFetchResult> => {
                const cred = await resolveClaudeOAuthCredentials({
                  backendConfig: hydrated,
                  profilesRootDir,
                });
                if (cred.mode !== "oauth") {
                  return {
                    ok: false,
                    source: "none",
                    snapshot: null,
                    tierName: null,
                    error: cred.notice,
                  };
                }
                const res = await fetchClaudeOAuthQuota({
                  accessToken: cred.accessToken,
                  profileSlug: backendId,
                  subscriptionType: cred.subscriptionType,
                  rateLimitTier: cred.rateLimitTier,
                  fetchImpl,
                });
                return { ...res, source: "claude-oauth" };
              })()
            : await fetchProviderOfficialQuota({
                backendConfig: hydrated,
                profilesRootDir,
                fetchImpl,
              });

        if (fetched.tierName) {
          this.ctx.claudeQuotaTierByBackend.set(backendId, fetched.tierName);
        }

        if (fetched.rateLimited) {
          const until =
            Date.now() +
            (fetched.retryAfterMs ??
              (probe.source === "claude-oauth"
                ? CLAUDE_QUOTA_CACHE_TTL_MS
                : DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS));
          this.ctx.claudeQuotaCooldownByBackend.set(backendId, until);
          return {
            ok: false,
            snapshot: memCached,
            cooldownUntil: until,
            error: fetched.error,
          };
        }

        if (!fetched.ok || !fetched.snapshot) {
          return {
            ok: false,
            snapshot: memCached,
            error: fetched.error ?? `未能获取 ${targetBackend.label} 官方额度。`,
          };
        }

        this.ctx.officialQuotaByBackend.set(backendId, fetched.snapshot);
        const nextPersisted = {
          ...(cfg.cachedBackendOfficialQuotas ?? {}),
          [backendId]: fetched.snapshot,
        };
        void this.ctx.updateConfig({ cachedBackendOfficialQuotas: nextPersisted }).catch(() => {});
        this.ctx.logger?.log(
          "acp",
          "info",
          `Fetched ${fetched.source} quota for backend=${backendId} (${fetched.snapshot.groups.length} groups)`,
        );
        return { ok: true, snapshot: fetched.snapshot, cached: false };
      } catch (err) {
        return {
          ok: false,
          snapshot: memCached,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        this.ctx.officialQuotaInFlight.delete(inflightKey);
      }
    })();

    this.ctx.officialQuotaInFlight.set(inflightKey, task);
    return await task;
  }

  private async queryQuotaSummaryForBackend(backendId: string): Promise<QuotaSummaryStats | null> {
    const normalized = backendId.trim() || "antigravity";
    const hostSummary = await this.ctx.host
      .call("stats.quotaSummary", { backendId: normalized })
      .catch(() => null);
    if (hostSummary && hostSummary.scopedBackendId === normalized) {
      return hostSummary;
    }
    const sqliteScoped = await queryQuotaSummaryFromSqliteFallback(
      this.ctx.userDataDir,
      normalized,
    );
    if (sqliteScoped) {
      return sqliteScoped;
    }
    if (normalized === "antigravity") {
      return hostSummary;
    }
    return emptyQuotaSummary(normalized);
  }

  async getQuotaStatus(options?: { backendId?: string }): Promise<QuotaStatus> {
    const checkedAt = Date.now();
    const targetBackendId = options?.backendId?.trim() || "antigravity";
    try {
      const cfg = await this.ctx.getConfig().catch(() => null);

      if (targetBackendId !== "antigravity" && cfg) {
        const targetBackend = this.ctx.resolveBackendById(targetBackendId, cfg);
        if (targetBackend.kind !== "antigravity") {
          const hydrated = this.ctx.hydrateBackendEnv(targetBackend);
          const profilesRootDir = path.join(this.ctx.userDataDir, "backend-profiles");
          const [quotaSummary, probe] = await Promise.all([
            this.queryQuotaSummaryForBackend(targetBackend.id),
            this.probeBackendQuotaCapability(hydrated, profilesRootDir),
          ]);
          const authMeta = this.ctx.backendAuthMeta.get(targetBackend.id);
          const rateLimitedModels = this.getActiveRateLimitedModels(targetBackend.id);
          const persistedQuota = cfg?.cachedBackendOfficialQuotas?.[targetBackend.id] ?? null;
          const officialQuota =
            probe.authMode === "api-key" || probe.authMode === "unsupported"
              ? null
              : (this.ctx.officialQuotaByBackend.get(targetBackend.id) ?? persistedQuota);
          const cooldownUntil = this.ctx.claudeQuotaCooldownByBackend.get(targetBackend.id) ?? 0;
          const tierName =
            probe.tierName ?? this.ctx.claudeQuotaTierByBackend.get(targetBackend.id) ?? null;

          const isUnauth =
            authMeta?.authState === "auth_required" &&
            probe.authMode !== "oauth" &&
            probe.authMode !== "api-key";
          const cooldownNotice =
            cooldownUntil > checkedAt
              ? `${targetBackend.label} 额度接口冷却中（约 ${Math.max(1, Math.ceil((cooldownUntil - checkedAt) / 60_000))} 分钟后可重试）。`
              : null;
          const officialQuotaNotice = probe.supportsOfficialQuota ? cooldownNotice : probe.notice;

          return {
            state: isUnauth
              ? "unauthenticated"
              : rateLimitedModels.length > 0 || probe.authMode === "expired"
                ? "degraded"
                : "available",
            authMethod: probe.authMode === "api-key" ? "gemini-api-key" : "oauth-personal",
            profileName: targetBackend.label,
            credentialSource: probe.credentialSource,
            summary:
              probe.authMode === "api-key"
                ? `${targetBackend.label} · API Key 按量计费`
                : tierName
                  ? `${tierName} · ${targetBackend.label}`
                  : probe.supportsOfficialQuota
                    ? `${targetBackend.label} · 官方额度可用`
                    : `${targetBackend.label} · 本地用量统计`,
            details:
              officialQuotaNotice ??
              `支持直查 ${targetBackend.label} 官方剩余额度及该实例本地 SQLite 5h/24h/7d Token 统计。`,
            checkedAt,
            backendId: targetBackend.id,
            backendKind: targetBackend.kind,
            backendLabel: targetBackend.label,
            supportsOfficialQuota: probe.supportsOfficialQuota,
            officialQuotaSource: probe.source,
            officialQuotaNotice,
            tierName,
            tierId: null,
            tierMultiple: null,
            tierUpgradeUri: null,
            window5h: quotaSummary?.window5h,
            window24h: quotaSummary?.window24h,
            window7d: quotaSummary?.window7d,
            byModelGroup: quotaSummary?.byModelGroup ?? [],
            rateLimitedModels,
            officialQuota,
          };
        }
      }

      const [status, quotaSummary] = await Promise.all([
        this.ctx.getAuthStatus(),
        this.queryQuotaSummaryForBackend("antigravity"),
      ]);

      const cachedTier =
        cfg?.cachedAccountTier &&
        (!cfg.cachedAccountTier.profileSlug ||
          cfg.cachedAccountTier.profileSlug === status.activeProfileSlug)
          ? cfg.cachedAccountTier
          : null;
      const tier = this.ctx.accountTierByProfile.get(status.activeProfileSlug) ?? cachedTier;
      const cachedOfficial =
        cfg?.cachedOfficialQuota &&
        (!cfg.cachedOfficialQuota.profileSlug ||
          cfg.cachedOfficialQuota.profileSlug === status.activeProfileSlug)
          ? cfg.cachedOfficialQuota
          : null;
      const officialQuota =
        this.ctx.officialQuotaByProfile.get(status.activeProfileSlug) ?? cachedOfficial;
      const rateLimitedModels = this.getActiveRateLimitedModels("antigravity");

      const sharedStats = {
        backendId: "antigravity",
        backendKind: "antigravity" as const,
        backendLabel: "Antigravity (agy)",
        supportsOfficialQuota: isOAuthPlanAuthMethod(status.method),
        officialQuotaSource: isOAuthPlanAuthMethod(status.method)
          ? ("agy-cli" as const)
          : ("none" as const),
        officialQuotaNotice: null,
        tierName: tier?.name ?? null,
        tierId: tier?.id ?? null,
        tierMultiple: tier?.multiple ?? resolveAccountTierMultiple(tier) ?? null,
        tierUpgradeUri: tier?.upgradeUri ?? null,
        window5h: quotaSummary?.window5h,
        window24h: quotaSummary?.window24h,
        window7d: quotaSummary?.window7d,
        byModelGroup: quotaSummary?.byModelGroup ?? [],
        rateLimitedModels,
        officialQuota,
      };

      if (!status.authenticated) {
        return {
          state: "unauthenticated",
          authMethod: status.method,
          profileName: status.activeProfileName,
          credentialSource: "none",
          summary: "Not signed in",
          details:
            "Configure OAuth, Gemini API Key, or Vertex AI on the active profile to enable quota and model requests.",
          checkedAt,
          ...sharedStats,
          tierName: null,
          tierId: null,
          tierMultiple: null,
          tierUpgradeUri: null,
        };
      }

      if (status.method === "agent-platform") {
        const credPath = status.vertexCredentialsPath?.trim();
        if (credPath && !fs.existsSync(credPath)) {
          return {
            state: "degraded",
            authMethod: status.method,
            profileName: status.activeProfileName,
            credentialSource: credPath,
            summary: "Vertex credentials file missing",
            details: `Configured credentials file does not exist on disk: ${credPath}`,
            checkedAt,
            ...sharedStats,
          };
        }
        return {
          state: "available",
          authMethod: status.method,
          profileName: status.activeProfileName,
          credentialSource: credPath ? `Service Account (${path.basename(credPath)})` : "ADC",
          summary: `Vertex AI (${status.vertexProject} / ${status.vertexLocation})`,
          details:
            "Billing and quota limits are governed by your Google Cloud Vertex AI project quotas.",
          checkedAt,
          ...sharedStats,
        };
      }

      if (status.method === "gemini-api-key") {
        return {
          state: "available",
          authMethod: status.method,
          profileName: status.activeProfileName,
          credentialSource: `safeStorage (${status.activeProfileSlug})`,
          summary: tier?.name ? `${tier.name} · Gemini API Key` : "Gemini API Key active",
          details:
            "Requests authenticate with your encrypted API key; rate limits follow Google AI Studio tier quotas.",
          checkedAt,
          ...sharedStats,
        };
      }

      const oauthBase =
        status.method === "oauth-business"
          ? "Google Workspace / Enterprise OAuth"
          : "Personal Google OAuth";
      return {
        state: rateLimitedModels.length > 0 ? "degraded" : "available",
        authMethod: status.method,
        profileName: status.activeProfileName,
        credentialSource: `OAuth token (${status.activeProfileSlug})`,
        summary: tier?.name ? `${tier.name} · ${oauthBase}` : `${oauthBase} active`,
        details:
          "Official ACP subscription tier + local SQLite 5h/24h/7d usage tracking. Use official CLI /usage for server-side remaining %.",
        checkedAt,
        ...sharedStats,
      };
    } catch (err) {
      return {
        state: "degraded",
        authMethod: "oauth-personal",
        profileName: "Default",
        credentialSource: "unknown",
        summary: "Quota status check degraded",
        details: err instanceof Error ? err.message : String(err),
        checkedAt,
      };
    }
  }
}
