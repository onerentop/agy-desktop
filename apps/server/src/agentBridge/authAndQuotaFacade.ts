import fs from "node:fs";
import path from "node:path";
import {
  type AcpAccountTier,
  type AntigravityAuthManager,
  cleanupCliQuotaHome,
  probeAgyBinaryStatus,
  probeSystemKeychainAgyAccount,
  resolveAgyBinary,
  snapshotKeychainTokenToProfile,
} from "@agy-desktop/antigravity-acp";
import type {
  AgyBinaryStatus,
  AppConfig,
  AuthProfile,
  AuthStatus,
  NotificationKind,
  OfficialQuotaSnapshot,
} from "@agy-desktop/shared";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { RustHostClient } from "../hostClient.ts";
import { shell } from "../hostPlatform.ts";
import type { SecretStore } from "../secrets.ts";
import type { BackendConfigVault } from "./backendConfigVault.ts";

export class AuthAndQuotaFacade {
  private readonly notifiedUntrustedHooks = new Set<string>();

  private readonly userDataDir: string;
  private readonly host: RustHostClient;
  private readonly secrets: SecretStore;
  private readonly authManager: AntigravityAuthManager;
  private readonly vault: BackendConfigVault;
  private readonly accountTierByProfile: Map<string, AcpAccountTier>;
  private readonly officialQuotaByProfile: Map<string, OfficialQuotaSnapshot>;
  private readonly logger?: DiagnosticsLogger;
  private readonly onNotify?: (input: {
    kind: NotificationKind;
    title: string;
    body: string;
    sessionId?: string | null;
    alwaysRecord?: boolean;
  }) => void;
  private readonly invalidateRuntimes: (options?: { backendId?: string }) => Promise<void>;
  private readonly prewarm: () => Promise<void>;
  private readonly fetchOfficialQuota: (options?: { force?: boolean }) => Promise<unknown>;

  constructor(options: {
    userDataDir: string;
    host: RustHostClient;
    secrets: SecretStore;
    authManager: AntigravityAuthManager;
    vault: BackendConfigVault;
    accountTierByProfile: Map<string, AcpAccountTier>;
    officialQuotaByProfile: Map<string, OfficialQuotaSnapshot>;
    logger?: DiagnosticsLogger;
    onNotify?: (input: {
      kind: NotificationKind;
      title: string;
      body: string;
      sessionId?: string | null;
      alwaysRecord?: boolean;
    }) => void;
    invalidateRuntimes: (options?: { backendId?: string }) => Promise<void>;
    prewarm: () => Promise<void>;
    fetchOfficialQuota: (options?: { force?: boolean }) => Promise<unknown>;
  }) {
    this.userDataDir = options.userDataDir;
    this.host = options.host;
    this.secrets = options.secrets;
    this.authManager = options.authManager;
    this.vault = options.vault;
    this.accountTierByProfile = options.accountTierByProfile;
    this.officialQuotaByProfile = options.officialQuotaByProfile;
    this.logger = options.logger;
    this.onNotify = options.onNotify;
    this.invalidateRuntimes = options.invalidateRuntimes;
    this.prewarm = options.prewarm;
    this.fetchOfficialQuota = options.fetchOfficialQuota;
  }

  async getBinaryStatus(): Promise<AgyBinaryStatus> {
    const cfg = await this.vault.getConfig();
    return await probeAgyBinaryStatus(cfg.agyBinaryOverride);
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const active = await this.vault.getActiveProfileRecord();
    const profileDir = this.vault.resolveProfileDir(active.slug);
    const hasApiKey = this.secrets.has(this.vault.apiKeySecretName(active.slug));
    const hasOAuth = this.authManager.hasOAuthToken(profileDir);
    const hasVertex = Boolean(active.vertexProject?.trim() && active.vertexLocation?.trim());
    const authenticated =
      active.authMethod === "gemini-api-key"
        ? hasApiKey
        : active.authMethod === "agent-platform"
          ? hasVertex
          : hasOAuth;
    return {
      method: active.authMethod,
      authenticated,
      hasApiKey,
      hasOAuthToken: hasOAuth,
      activeProfileId: active.id,
      activeProfileName: active.name,
      activeProfileSlug: active.slug,
      vertexProject: active.vertexProject,
      vertexLocation: active.vertexLocation,
      vertexCredentialsPath: active.vertexCredentialsPath,
      profileDir: profileDir.geminiHome,
      pendingAuthUrl: this.authManager.pendingAuthUrl,
      loginInProgress: this.authManager.isLoginInProgress,
    };
  }

  private async finalizeOAuthLogin(
    profileSlug: string,
    mode: "oauth-personal" | "oauth-business",
    syncedFromKeychain = false,
  ): Promise<void> {
    this.accountTierByProfile.delete(profileSlug);
    this.officialQuotaByProfile.delete(profileSlug);
    await this.invalidateRuntimes().catch(() => {});
    await this.vault
      .updateConfig({
        authMethod: mode,
        cachedAccountTier: null,
        cachedOfficialQuota: null,
      })
      .catch(() => {});
    this.logger?.log(
      "acp",
      "info",
      `Completed ${mode} login for profile=${profileSlug}${syncedFromKeychain ? " (synced from system keychain)" : ""}`,
    );
    void this.prewarm().catch(() => {});
    void this.fetchOfficialQuota({ force: true }).catch(() => {});
  }

  async startOAuthLogin(
    mode: "oauth-personal" | "oauth-business" = "oauth-personal",
  ): Promise<{ authUrl: string }> {
    const cfg = await this.vault.getConfig();
    const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
    if (!resolved.found || !resolved.path) {
      throw new Error("未找到 agy 可执行文件，请在设置中配置路径或先安装 Antigravity CLI。");
    }
    const active = await this.vault.getActiveProfileRecord();
    await this.host.call("profile.update", { id: active.id, authMethod: mode });
    this.vault.cachedActiveProfile = null;
    const profileDir = this.vault.resolveProfileDir(active.slug);
    const res = await this.authManager.startOAuthLogin({
      binaryPath: resolved.path,
      profile: profileDir,
      authMethod: mode,
      networkProxy: cfg.networkProxy,
      onLoginComplete: async ({ ok, authMethod, syncedFromKeychain }) => {
        if (!ok) return;
        await this.finalizeOAuthLogin(active.slug, authMethod, syncedFromKeychain);
      },
    });
    this.logger?.log("acp", "info", `Started ${mode} login flow for profile=${active.slug}`);
    void this.host
      .call("audit.record", {
        category: "auth",
        action: "oauth.start",
        summary: `Started ${mode} login for profile ${active.name}`,
        detail: { profileId: active.id, mode },
      })
      .catch(() => {});
    let parsedAuthUrl: URL;
    try {
      parsedAuthUrl = new URL(res.authUrl);
    } catch {
      throw new Error("Refusing to open invalid OAuth authorization URL");
    }
    if (parsedAuthUrl.protocol !== "https:") {
      throw new Error(
        `Refusing to open non-HTTPS OAuth authorization URL: ${parsedAuthUrl.protocol}`,
      );
    }
    void shell.openExternal(parsedAuthUrl.href);
    return res;
  }

  async submitOAuthCode(codeOrUrl: string): Promise<{ ok: boolean; error?: string }> {
    const res = await this.authManager.submitOAuthCode(codeOrUrl);
    return res;
  }

  async cancelOAuthLogin(): Promise<void> {
    await this.authManager.cancelLogin();
  }

  async saveApiKey(apiKey: string): Promise<{ ok: true; encrypted: boolean }> {
    const active = await this.vault.getActiveProfileRecord();
    const { encrypted } = this.secrets.set(this.vault.apiKeySecretName(active.slug), apiKey);
    await this.host.call("profile.update", { id: active.id, authMethod: "gemini-api-key" });
    await this.invalidateRuntimes();
    if (!encrypted) {
      this.logger?.log(
        "main",
        "warn",
        `OS safeStorage encryption is unavailable; Gemini API key for profile ${active.name} was stored using plaintext fallback.`,
      );
    }
    void this.host
      .call("audit.record", {
        category: "auth",
        action: "api_key.save",
        summary: encrypted
          ? `Saved encrypted Gemini API key for profile ${active.name}`
          : `Saved Gemini API key using plaintext fallback (OS encryption unavailable) for profile ${active.name}`,
        detail: { profileId: active.id, encrypted },
        severity: encrypted ? "info" : "warn",
      })
      .catch(() => {});
    return { ok: true, encrypted };
  }

  async saveVertexConfig(input: {
    vertexProject: string;
    vertexLocation: string;
    vertexCredentialsPath?: string | null;
  }): Promise<AuthProfile> {
    if (!input.vertexProject.trim() || !input.vertexLocation.trim()) {
      throw new Error("Vertex AI requires both Project ID and Location.");
    }
    const active = await this.vault.getActiveProfileRecord();
    const updated = await this.host.call("profile.update", {
      id: active.id,
      authMethod: "agent-platform",
      vertexProject: input.vertexProject.trim(),
      vertexLocation: input.vertexLocation.trim(),
      vertexCredentialsPath: input.vertexCredentialsPath?.trim() || null,
    });
    await this.invalidateRuntimes();
    void this.host
      .call("audit.record", {
        category: "auth",
        action: "vertex.save",
        summary: `Updated Vertex AI config (${updated.vertexProject ?? ""}/${updated.vertexLocation ?? ""}) for profile ${active.name}`,
        detail: { profileId: active.id, vertexProject: updated.vertexProject },
      })
      .catch(() => {});
    return updated;
  }

  notifyUntrustedProjectHooks(
    sessionId: string,
    info: { projectPath: string; filePath: string; sha256: string },
    cachedConfig: AppConfig | null,
  ): void {
    const dedupeKey = `${info.projectPath}::${info.sha256}`;
    if (this.notifiedUntrustedHooks.has(dedupeKey)) return;
    this.notifiedUntrustedHooks.add(dedupeKey);
    const isZh = (cachedConfig?.locale ?? "zh-CN") === "zh-CN";
    const logMsg = `Skipped untrusted repository hooks in ${info.projectPath}/.agy/hooks.json (SHA-256 ${info.sha256.slice(0, 12)}). Trust this workspace script explicitly to enable repo-defined hooks.`;
    this.logger?.log("main", "warn", logMsg);
    this.onNotify?.({
      kind: "permission_request",
      title: isZh ? "已拦截未信任的工作区钩子" : "Untrusted Workspace Hooks Blocked",
      body: isZh
        ? `已跳过未信任的仓库钩子 .agy/hooks.json（SHA-256 ${info.sha256.slice(0, 12)}），需显式信任后才会生效。`
        : logMsg.slice(0, 220),
      sessionId,
      alwaysRecord: true,
    });
  }

  async logout(): Promise<{ ok: true }> {
    const active = await this.vault.getActiveProfileRecord();
    const profileDir = this.vault.resolveProfileDir(active.slug);
    this.accountTierByProfile.delete(active.slug);
    this.officialQuotaByProfile.delete(active.slug);
    await this.invalidateRuntimes();
    await this.authManager.logout(profileDir);
    cleanupCliQuotaHome(profileDir);
    this.secrets.delete(this.vault.apiKeySecretName(active.slug));
    void this.vault
      .updateConfig({ cachedAccountTier: null, cachedOfficialQuota: null })
      .catch(() => {});
    if (active.vertexProject || active.vertexLocation || active.vertexCredentialsPath) {
      await this.host.call("profile.update", {
        id: active.id,
        vertexProject: null,
        vertexLocation: null,
        vertexCredentialsPath: null,
      });
      this.vault.cachedActiveProfile = null;
    }
    void this.host
      .call("audit.record", {
        category: "auth",
        action: "auth.logout",
        summary: `Signed out and cleared credentials for profile ${active.name}`,
        detail: { profileId: active.id },
        severity: "warn",
      })
      .catch(() => {});
    return { ok: true };
  }

  async deleteProfile(id: string): Promise<void> {
    const profiles = await this.host.call("profile.list", {});
    const target = profiles.find((p) => p.id === id);
    await this.host.call("profile.delete", { id });
    this.vault.cachedActiveProfile = null;
    if (target?.slug) {
      this.secrets.delete(this.vault.apiKeySecretName(target.slug));
      const profileDir = path.join(this.userDataDir, "profiles", target.slug);
      try {
        fs.rmSync(profileDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of isolated directory
      }
    }
  }

  async probeSystemKeychainAccount(): Promise<{
    available: boolean;
    email: string | null;
    expired: boolean;
  }> {
    return await probeSystemKeychainAgyAccount();
  }

  async importSystemKeychainAccount(options?: {
    createProfileName?: string | null;
  }): Promise<{ ok: boolean; email: string | null; profileId?: string; error?: string }> {
    try {
      const probe = await probeSystemKeychainAgyAccount();
      if (!probe.available) {
        return {
          ok: false,
          email: probe.email,
          error: probe.expired
            ? "系统钥匙串中的登录凭证已过期，请重新登录。"
            : "未在当前系统的钥匙串中探测到 Antigravity 登录凭证。",
        };
      }

      const requestedName = options?.createProfileName?.trim();
      let targetProfile: AuthProfile;
      if (requestedName) {
        const createdProfile = await this.host.call("profile.create", {
          name: requestedName,
          authMethod: "oauth-personal",
        });
        const profileDir = this.vault.resolveProfileDir(createdProfile.slug);
        const res = await snapshotKeychainTokenToProfile(profileDir);
        if (!res.ok) {
          await this.deleteProfile(createdProfile.id).catch(() => {});
          return { ok: false, email: res.email, error: res.error };
        }
        targetProfile = await this.host.call("profile.activate", { id: createdProfile.id });
        this.vault.cachedActiveProfile = null;

        this.accountTierByProfile.delete(targetProfile.slug);
        this.officialQuotaByProfile.delete(targetProfile.slug);
        await this.invalidateRuntimes();
        void this.vault
          .updateConfig({
            authMethod: "oauth-personal",
            cachedAccountTier: null,
            cachedOfficialQuota: null,
          })
          .catch(() => {});
        return { ok: true, email: res.email, profileId: targetProfile.id };
      }

      targetProfile = await this.vault.getActiveProfileRecord();
      const profileDir = this.vault.resolveProfileDir(targetProfile.slug);
      const res = await snapshotKeychainTokenToProfile(profileDir);
      if (!res.ok) {
        return { ok: false, email: res.email, error: res.error };
      }

      if (targetProfile.authMethod !== "oauth-personal") {
        targetProfile = await this.host.call("profile.update", {
          id: targetProfile.id,
          authMethod: "oauth-personal",
        });
        this.vault.cachedActiveProfile = null;
      }

      this.accountTierByProfile.delete(targetProfile.slug);
      this.officialQuotaByProfile.delete(targetProfile.slug);
      await this.invalidateRuntimes();
      void this.vault
        .updateConfig({
          authMethod: "oauth-personal",
          cachedAccountTier: null,
          cachedOfficialQuota: null,
        })
        .catch(() => {});
      return { ok: true, email: res.email, profileId: targetProfile.id };
    } catch (err) {
      return {
        ok: false,
        email: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
