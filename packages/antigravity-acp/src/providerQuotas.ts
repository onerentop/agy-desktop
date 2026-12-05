import {
  CLAUDE_QUOTA_429_COOLDOWN_MS,
  CLAUDE_QUOTA_CACHE_TTL_MS,
  fetchClaudeOAuthQuota,
  formatClaudeSubscriptionTierName,
  resolveClaudeOAuthCredentials,
} from "./claudeQuota.ts";
import { fetchCodexWhamQuota, resolveCodexCredentials } from "./providerQuotas/codex.ts";
import { fetchCopilotUserQuota, resolveCopilotCredentials } from "./providerQuotas/copilot.ts";
import { fetchGeminiCliQuota, resolveGeminiCliCredentials } from "./providerQuotas/geminiCli.ts";
import { fetchKiroUsageLimits, resolveKiroCredentials } from "./providerQuotas/kiro.ts";
import { fetchOpenCodeGoQuota, resolveOpenCodeCredentials } from "./providerQuotas/opencode.ts";
import {
  DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
  type OfficialQuotaSourceId,
  type ProviderQuotaCapabilityProbe,
  type ProviderQuotaContext,
  type ProviderQuotaFetchResult,
} from "./providerQuotas/shared.ts";

export {
  CODEX_WHAM_USAGE_URL,
  fetchCodexWhamQuota,
  parseCodexWhamUsagePayload,
  resolveCodexCredentials,
} from "./providerQuotas/codex.ts";
export {
  COPILOT_INTERNAL_TOKEN_URL,
  COPILOT_INTERNAL_USER_URL,
  fetchCopilotUserQuota,
  parseCopilotQuotaPayload,
  resolveCopilotCredentials,
} from "./providerQuotas/copilot.ts";
export {
  fetchGeminiCliQuota,
  GEMINI_CLI_QUOTA_URL,
  parseGeminiCliQuotaPayload,
  resolveGeminiCliCredentials,
} from "./providerQuotas/geminiCli.ts";
export {
  fetchKiroUsageLimits,
  KIRO_EU_CENTRAL_URL,
  KIRO_US_EAST_URL,
  parseKiroUsageLimitsPayload,
  resolveKiroCredentials,
} from "./providerQuotas/kiro.ts";
export type { OpenCodeCredentialResolution } from "./providerQuotas/opencode.ts";
export {
  fetchOpenCodeGoQuota,
  OPENCODE_GO_USAGE_URL,
  parseOpenCodeGoUsagePayload,
  resolveOpenCodeCredentials,
} from "./providerQuotas/opencode.ts";
export type {
  OfficialQuotaSourceId,
  ProviderQuotaCapabilityProbe,
  ProviderQuotaContext,
  ProviderQuotaFetchResult,
} from "./providerQuotas/shared.ts";
export {
  DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS,
  DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
} from "./providerQuotas/shared.ts";

// ---------------------------------------------------------------------------
// Unified Multi-Provider Dispatcher (Zero-network capability probe + Live fetch)
// ---------------------------------------------------------------------------

/**
 * Performs a fast local-only capability & credential probe (zero network calls)
 * for any non-Antigravity ACP backend instance.
 */
export async function probeProviderOfficialQuotaCapability(
  ctx: ProviderQuotaContext,
): Promise<ProviderQuotaCapabilityProbe> {
  const kind = ctx.backendConfig.kind;

  if (kind === "claude-code") {
    const cred = await resolveClaudeOAuthCredentials(ctx);
    const tierName =
      cred.mode === "oauth"
        ? formatClaudeSubscriptionTierName(cred.subscriptionType, cred.rateLimitTier)
        : cred.mode === "oauth-expired"
          ? formatClaudeSubscriptionTierName(cred.subscriptionType, null)
          : null;
    return {
      supportsOfficialQuota: cred.mode === "oauth",
      source: cred.mode === "oauth" ? "claude-oauth" : "none",
      credentialSource: cred.credentialSource,
      tierName,
      authMode:
        cred.mode === "oauth"
          ? "oauth"
          : cred.mode === "api-key"
            ? "api-key"
            : cred.mode === "oauth-expired"
              ? "expired"
              : "missing",
      notice: cred.mode === "oauth" ? null : cred.notice,
      cacheTtlMs: CLAUDE_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: 60_000,
    };
  }

  if (kind === "codex") {
    const cred = resolveCodexCredentials(ctx);
    return {
      supportsOfficialQuota: cred.mode === "oauth",
      source: cred.mode === "oauth" ? "codex-oauth" : "none",
      credentialSource: cred.credentialSource,
      tierName: null,
      authMode: cred.mode,
      notice: cred.notice ?? null,
      cacheTtlMs: DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: 30_000,
    };
  }

  if (kind === "gemini-cli") {
    const cred = resolveGeminiCliCredentials(ctx);
    return {
      supportsOfficialQuota: cred.mode === "oauth",
      source: cred.mode === "oauth" ? "gemini-oauth" : "none",
      credentialSource: cred.credentialSource,
      tierName: cred.mode === "oauth" ? "Gemini Code Assist" : null,
      authMode: cred.mode,
      notice: cred.notice ?? null,
      cacheTtlMs: DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: 30_000,
    };
  }

  if (kind === "copilot") {
    const cred = resolveCopilotCredentials(ctx);
    return {
      supportsOfficialQuota: cred.mode === "oauth",
      source: cred.mode === "oauth" ? "copilot-oauth" : "none",
      credentialSource: cred.credentialSource,
      tierName: null,
      authMode: cred.mode,
      notice: cred.notice ?? null,
      cacheTtlMs: DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: 30_000,
    };
  }

  if (kind === "opencode") {
    const cred = resolveOpenCodeCredentials(ctx);
    const source: OfficialQuotaSourceId =
      cred.mode === "opencode-go"
        ? "opencode-go"
        : cred.mode === "upstream-claude"
          ? "claude-oauth"
          : cred.mode === "upstream-codex"
            ? "codex-oauth"
            : cred.mode === "upstream-copilot"
              ? "copilot-oauth"
              : "none";
    return {
      supportsOfficialQuota: cred.mode !== "missing",
      source,
      credentialSource: cred.credentialSource,
      tierName: cred.mode === "opencode-go" ? "OpenCode Go" : null,
      authMode: cred.mode === "missing" ? "missing" : "oauth",
      notice: cred.mode === "missing" ? cred.notice : null,
      cacheTtlMs:
        cred.mode === "upstream-claude"
          ? CLAUDE_QUOTA_CACHE_TTL_MS
          : DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: cred.mode === "upstream-claude" ? 60_000 : 30_000,
    };
  }

  if (kind === "kiro") {
    const cred = await resolveKiroCredentials(ctx);
    return {
      supportsOfficialQuota: cred.mode === "oauth",
      source: cred.mode === "oauth" ? "kiro-aws" : "none",
      credentialSource: cred.credentialSource,
      tierName: null,
      authMode: cred.mode,
      notice: cred.notice ?? null,
      cacheTtlMs: DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: 30_000,
    };
  }

  return {
    supportsOfficialQuota: false,
    source: "none",
    credentialSource: kind,
    tierName: null,
    authMode: "unsupported",
    notice:
      kind === "cursor"
        ? "Cursor 账号额度接口依赖浏览器登录态 Cookie，暂不提供独立 CLI Token 直查，以下展示本地 Token 统计。"
        : `当前 ACP 后端 (${ctx.backendConfig.label}) 暂不提供官方账号剩余百分比接口，以下展示本地 5h/24h/7d Token 统计。`,
    cacheTtlMs: DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
    minForceRefreshMs: 30_000,
  };
}

/**
 * Fetches live official quota percentage snapshot for any supported non-Antigravity
 * ACP backend (`claude-code`, `codex`, `gemini-cli`, `copilot`, `opencode`, `kiro`).
 */
export async function fetchProviderOfficialQuota(
  ctx: ProviderQuotaContext,
): Promise<ProviderQuotaFetchResult> {
  const { backendConfig } = ctx;
  const kind = backendConfig.kind;
  const profileSlug = backendConfig.id;

  if (kind === "claude-code") {
    const cred = await resolveClaudeOAuthCredentials(ctx);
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
      profileSlug,
      subscriptionType: cred.subscriptionType,
      rateLimitTier: cred.rateLimitTier,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      nowMs: ctx.nowMs,
    });
    return {
      ...res,
      source: "claude-oauth",
      ...(res.rateLimited
        ? { retryAfterMs: res.retryAfterMs ?? CLAUDE_QUOTA_429_COOLDOWN_MS }
        : {}),
    };
  }

  if (kind === "codex") {
    const cred = resolveCodexCredentials(ctx);
    if (cred.mode !== "oauth" || !cred.accessToken) {
      return {
        ok: false,
        source: "none",
        snapshot: null,
        tierName: null,
        error: cred.notice ?? "未找到 Codex OAuth 凭据。",
      };
    }
    return await fetchCodexWhamQuota({
      accessToken: cred.accessToken,
      accountId: cred.accountId,
      profileSlug,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      nowMs: ctx.nowMs,
    });
  }

  if (kind === "gemini-cli") {
    const cred = resolveGeminiCliCredentials(ctx);
    if (cred.mode !== "oauth" || !cred.accessToken) {
      return {
        ok: false,
        source: "none",
        snapshot: null,
        tierName: null,
        error: cred.notice ?? "未找到 Gemini CLI OAuth 凭据。",
      };
    }
    return await fetchGeminiCliQuota({
      accessToken: cred.accessToken,
      project: cred.project,
      profileSlug,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      nowMs: ctx.nowMs,
    });
  }

  if (kind === "copilot") {
    const cred = resolveCopilotCredentials(ctx);
    if (cred.mode !== "oauth" || !cred.oauthToken) {
      return {
        ok: false,
        source: "none",
        snapshot: null,
        tierName: null,
        error: cred.notice ?? "未找到 GitHub Copilot OAuth 凭据。",
      };
    }
    return await fetchCopilotUserQuota({
      oauthToken: cred.oauthToken,
      oauthTokens: cred.oauthTokens,
      profileSlug,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      nowMs: ctx.nowMs,
    });
  }

  if (kind === "opencode") {
    const cred = resolveOpenCodeCredentials(ctx);
    if (cred.mode === "opencode-go") {
      return await fetchOpenCodeGoQuota({
        apiKey: cred.apiKey,
        profileSlug,
        fetchImpl: ctx.fetchImpl,
        timeoutMs: ctx.timeoutMs,
        nowMs: ctx.nowMs,
      });
    }
    if (cred.mode === "upstream-claude") {
      const res = await fetchClaudeOAuthQuota({
        accessToken: cred.accessToken,
        profileSlug,
        fetchImpl: ctx.fetchImpl,
        timeoutMs: ctx.timeoutMs,
        nowMs: ctx.nowMs,
      });
      return { ...res, source: "claude-oauth" };
    }
    if (cred.mode === "upstream-codex") {
      return await fetchCodexWhamQuota({
        accessToken: cred.accessToken,
        accountId: cred.accountId,
        profileSlug,
        fetchImpl: ctx.fetchImpl,
        timeoutMs: ctx.timeoutMs,
        nowMs: ctx.nowMs,
      });
    }
    if (cred.mode === "upstream-copilot") {
      return await fetchCopilotUserQuota({
        oauthToken: cred.oauthToken,
        profileSlug,
        fetchImpl: ctx.fetchImpl,
        timeoutMs: ctx.timeoutMs,
        nowMs: ctx.nowMs,
      });
    }
    return {
      ok: false,
      source: "none",
      snapshot: null,
      tierName: null,
      error: cred.notice,
    };
  }

  if (kind === "kiro") {
    const cred = await resolveKiroCredentials(ctx);
    if (cred.mode !== "oauth" || !cred.accessToken) {
      return {
        ok: false,
        source: "none",
        snapshot: null,
        tierName: null,
        error: cred.notice ?? "未找到 Kiro CLI 凭据。",
      };
    }
    return await fetchKiroUsageLimits({
      accessToken: cred.accessToken,
      profileArn: cred.profileArn,
      profileSlug,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      nowMs: ctx.nowMs,
    });
  }

  return {
    ok: false,
    source: "none",
    snapshot: null,
    tierName: null,
    error: `当前后端 (${backendConfig.label}) 暂不提供官方账号剩余百分比接口，以下展示本地 Token 统计。`,
  };
}
