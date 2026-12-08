import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLAUDE_OAUTH_BETA_HEADER,
  CLAUDE_OAUTH_USAGE_URL,
  CLAUDE_QUOTA_429_COOLDOWN_MS,
  fetchClaudeOAuthQuota,
  formatClaudeSubscriptionTierName,
  parseClaudeOAuthUsagePayload,
  resolveClaudeOAuthCredentials,
} from "../src/claudeQuota.ts";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore transient Windows cleanup lock
    }
  }
});

describe("Claude Code OAuth 5h/7d quota adapter", () => {
  it("resolves API Key mode, shadow-home OAuth credentials, expired tokens, and missing files", async () => {
    const homeDir = createTempDir("claude-home-");
    const profilesRoot = createTempDir("claude-profiles-");

    // 1. API Key mode bypasses OAuth quota
    const apiKeyRes = await resolveClaudeOAuthCredentials({
      backendConfig: {
        id: "claude-api",
        kind: "claude-code",
        label: "Claude API",
        enabled: true,
        env: { ANTHROPIC_API_KEY: "sk-ant-test-key" },
      },
      homeDir,
      profilesRootDir: profilesRoot,
      baseEnv: {},
    });
    expect(apiKeyRes.mode).toBe("api-key");

    // 2. Shadow-home isolated credentials file
    const shadowDir = path.join(profilesRoot, "claude-work");
    fs.mkdirSync(shadowDir, { recursive: true });
    const futureMs = Date.now() + 3_600_000;
    fs.writeFileSync(
      path.join(shadowDir, ".credentials.json"),
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "oauth-token-shadow-123",
          expiresAt: futureMs,
          subscriptionType: "max",
          rateLimitTier: "default_claude_max_20x",
        },
      }),
      "utf8",
    );

    const shadowRes = await resolveClaudeOAuthCredentials({
      backendConfig: {
        id: "claude-work",
        kind: "claude-code",
        label: "Claude Work",
        enabled: true,
        isolationMode: "shadow",
        env: {},
      },
      homeDir,
      profilesRootDir: profilesRoot,
      baseEnv: {},
    });
    expect(shadowRes.mode).toBe("oauth");
    if (shadowRes.mode === "oauth") {
      expect(shadowRes.accessToken).toBe("oauth-token-shadow-123");
      expect(shadowRes.subscriptionType).toBe("max");
      expect(
        formatClaudeSubscriptionTierName(shadowRes.subscriptionType, shadowRes.rateLimitTier),
      ).toBe("Claude Max 20x");
    }

    // 3. Expired OAuth token
    const claudeDir = path.join(homeDir, ".claude");
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(
      path.join(claudeDir, ".credentials.json"),
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "expired-tok",
          expiresAt: Date.now() - 120_000,
          subscriptionType: "pro",
        },
      }),
      "utf8",
    );
    const expiredRes = await resolveClaudeOAuthCredentials({
      backendConfig: {
        id: "claude-code",
        kind: "claude-code",
        label: "Claude Code",
        enabled: true,
        env: {},
      },
      homeDir,
      profilesRootDir: profilesRoot,
      baseEnv: {},
      platform: "win32",
    });
    expect(expiredRes.mode).toBe("oauth-expired");

    // 4. Missing credentials file
    const emptyHome = createTempDir("claude-empty-");
    const missingRes = await resolveClaudeOAuthCredentials({
      backendConfig: {
        id: "claude-code",
        kind: "claude-code",
        label: "Claude Code",
        enabled: true,
        env: {},
      },
      homeDir: emptyHome,
      profilesRootDir: profilesRoot,
      baseEnv: {},
      platform: "win32",
    });
    expect(missingRes.mode).toBe("missing");
  });

  it("parses Anthropic /api/oauth/usage percentage utilization accurately including 1% edge case", () => {
    const fetchedAt = 1_796_371_000_000;
    const snap = parseClaudeOAuthUsagePayload(
      {
        five_hour: { utilization: 1.0, resets_at: "2026-12-04T05:00:00Z" },
        seven_day: { utilization: 24.5, resets_at: "2026-12-10T00:00:00Z" },
        seven_day_opus: { utilization: 100, resets_at: "2026-12-10T00:00:00Z" },
        seven_day_sonnet: { utilization: 12.0, resets_at: "2026-12-10T00:00:00Z" },
        extra_usage: { is_enabled: true, utilization: 30 },
      },
      { fetchedAt, profileSlug: "claude-code", tierName: "Claude Max" },
    );
    expect(snap).not.toBeNull();
    expect(snap?.description).toBe("Claude OAuth Usage");
    expect(snap?.groups).toHaveLength(3);

    // 1.0% utilization must yield 0.99 remaining (NOT 0.0!)
    expect(snap?.groups[0]?.buckets[0]).toMatchObject({
      id: "claude-5h",
      window: "5h",
      remainingFraction: 0.99,
      resetTime: "2026-12-04T05:00:00Z",
    });
    expect(snap?.groups[0]?.buckets[1]).toMatchObject({
      id: "claude-7d",
      window: "weekly",
      remainingFraction: 0.755,
      resetTime: "2026-12-10T00:00:00Z",
    });
    expect(snap?.groups[1]?.buckets).toHaveLength(2);
    expect(snap?.groups[1]?.buckets[0]?.remainingFraction).toBe(0);
    expect(snap?.groups[1]?.buckets[1]?.remainingFraction).toBe(0.88);
    expect(snap?.groups[2]?.buckets[0]?.remainingFraction).toBe(0.7);
  });

  it("fetches Claude OAuth usage with required headers and handles HTTP 429 cooldown & 401 expiry", async () => {
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      expect(String(input)).toBe(CLAUDE_OAUTH_USAGE_URL);
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer tok-ok");
      expect(headers["anthropic-beta"]).toBe(CLAUDE_OAUTH_BETA_HEADER);
      return new Response(
        JSON.stringify({
          five_hour: { utilization: 18, resets_at: "2026-12-04T06:00:00Z" },
          seven_day: { utilization: 9, resets_at: "2026-12-10T00:00:00Z" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const okRes = await fetchClaudeOAuthQuota({
      accessToken: "tok-ok",
      profileSlug: "claude-code",
      subscriptionType: "max",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.tierName).toBe("Claude Max");
    expect(okRes.snapshot?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.82);
    expect(okRes.snapshot?.groups[0]?.buckets[1]?.remainingFraction).toBe(0.91);

    // HTTP 429 triggers >= 15m cooldown
    const res429 = await fetchClaudeOAuthQuota({
      accessToken: "tok-ok",
      fetchImpl: (async () =>
        new Response("rate limited", {
          status: 429,
          headers: { "Retry-After": "1200" },
        })) as unknown as typeof fetch,
    });
    expect(res429.ok).toBe(false);
    expect(res429.rateLimited).toBe(true);
    expect(res429.retryAfterMs).toBeGreaterThanOrEqual(CLAUDE_QUOTA_429_COOLDOWN_MS);
    expect(res429.retryAfterMs).toBe(1_200_000);

    // HTTP 401 signals authExpired
    const res401 = await fetchClaudeOAuthQuota({
      accessToken: "tok-bad",
      fetchImpl: (async () =>
        new Response("unauthorized", { status: 401 })) as unknown as typeof fetch,
    });
    expect(res401.ok).toBe(false);
    expect(res401.authExpired).toBe(true);
  });
});
