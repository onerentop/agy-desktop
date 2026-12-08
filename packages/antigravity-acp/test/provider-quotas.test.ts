import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CODEX_WHAM_USAGE_URL,
  COPILOT_INTERNAL_TOKEN_URL,
  COPILOT_INTERNAL_USER_URL,
  fetchProviderOfficialQuota,
  GEMINI_CLI_QUOTA_URL,
  KIRO_EU_CENTRAL_URL,
  OPENCODE_GO_USAGE_URL,
  parseCodexWhamUsagePayload,
  parseCopilotQuotaPayload,
  parseGeminiCliQuotaPayload,
  parseKiroUsageLimitsPayload,
  parseOpenCodeGoUsagePayload,
  probeProviderOfficialQuotaCapability,
} from "../src/providerQuotas.ts";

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

describe("Multi-provider direct official quota adapters", () => {
  it("parses and fetches OpenAI Codex wham/usage with ChatGPT-Account-Id header", async () => {
    const homeDir = createTempDir("codex-home-");
    const codexDir = path.join(homeDir, ".codex");
    fs.mkdirSync(codexDir, { recursive: true });
    fs.writeFileSync(
      path.join(codexDir, "auth.json"),
      JSON.stringify({
        tokens: { access_token: "codex-tok-1", account_id: "acct-99" },
      }),
      "utf8",
    );

    const parsed = parseCodexWhamUsagePayload({
      plan_type: "pro",
      rate_limit: {
        primary_window: {
          used_percent: 14.5,
          limit_window_seconds: 18000,
          reset_at: 1796380000,
        },
        secondary_window: {
          used_percent: 6.2,
          limit_window_seconds: 604800,
          reset_at: 1796900000,
        },
      },
      additional_rate_limits: [
        {
          title: "Codex Spark",
          primary_window: {
            used_percent: 25,
            limit_window_seconds: 18000,
            reset_after_seconds: 3600,
          },
        },
      ],
    });
    expect(parsed.tierName).toBe("ChatGPT Pro");
    expect(parsed.snapshot?.groups).toHaveLength(2);
    expect(parsed.snapshot?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.855);
    expect(parsed.snapshot?.groups[0]?.buckets[1]?.remainingFraction).toBe(0.938);
    expect(parsed.snapshot?.groups[1]?.buckets[0]?.remainingFraction).toBe(0.75);

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toBe(CODEX_WHAM_USAGE_URL);
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer codex-tok-1");
      expect(headers["ChatGPT-Account-Id"]).toBe("acct-99");
      return new Response(
        JSON.stringify({
          plan_type: "plus",
          rate_limit: {
            primary_window: {
              used_percent: 20,
              limit_window_seconds: 18000,
              reset_after_seconds: 7200,
            },
          },
        }),
        { status: 200 },
      );
    });

    const probe = await probeProviderOfficialQuotaCapability({
      backendConfig: { id: "codex", kind: "codex", label: "Codex", enabled: true, env: {} },
      homeDir,
      baseEnv: {},
    });
    expect(probe.supportsOfficialQuota).toBe(true);
    expect(probe.source).toBe("codex-oauth");

    const live = await fetchProviderOfficialQuota({
      backendConfig: { id: "codex", kind: "codex", label: "Codex", enabled: true, env: {} },
      homeDir,
      baseEnv: {},
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(live.ok).toBe(true);
    expect(live.tierName).toBe("ChatGPT Plus");
    expect(live.snapshot?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.8);
  });

  it("parses and fetches Gemini CLI retrieveUserQuota for both flat buckets and grouped responses", async () => {
    const homeDir = createTempDir("gemini-home-");
    const geminiDir = path.join(homeDir, ".gemini");
    fs.mkdirSync(geminiDir, { recursive: true });
    fs.writeFileSync(
      path.join(geminiDir, "oauth_creds.json"),
      JSON.stringify({
        access_token: "gem-oauth-1",
        expiry_date: Date.now() + 3_600_000,
      }),
      "utf8",
    );

    const flatSnap = parseGeminiCliQuotaPayload({
      buckets: [
        { modelId: "gemini-2.5-pro", remainingFraction: 0.72, resetTime: "2026-12-05T00:00:00Z" },
        { modelId: "gemini-2.5-flash", remainingFraction: 0.96, resetTime: "2026-12-05T00:00:00Z" },
      ],
    });
    expect(flatSnap?.groups.map((g) => g.name)).toEqual(["Gemini Pro", "Gemini Flash"]);
    expect(flatSnap?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.72);

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toBe(GEMINI_CLI_QUOTA_URL);
      expect(init?.method).toBe("POST");
      return new Response(
        JSON.stringify({
          buckets: [{ modelId: "gemini-2.5-pro", remainingFraction: 0.88 }],
        }),
        { status: 200 },
      );
    });

    const live = await fetchProviderOfficialQuota({
      backendConfig: {
        id: "gemini-cli",
        kind: "gemini-cli",
        label: "Gemini CLI",
        enabled: true,
        env: {},
      },
      homeDir,
      baseEnv: {},
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(live.ok).toBe(true);
    expect(live.source).toBe("gemini-oauth");
    expect(live.snapshot?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.88);
  });

  it("fetches GitHub Copilot quota with automatic v2 token exchange fallback on 401", async () => {
    const localAppData = createTempDir("copilot-local-");
    const ghDir = path.join(localAppData, "github-copilot");
    fs.mkdirSync(ghDir, { recursive: true });
    fs.writeFileSync(
      path.join(ghDir, "apps.json"),
      JSON.stringify({ "github.com:Iv1.abc": { oauth_token: "ghu_initial_token" } }),
      "utf8",
    );

    const parsed = parseCopilotQuotaPayload({
      copilot_plan: "individual_pro",
      quota_reset_date_utc: "2027-01-01T00:00:00Z",
      quota_snapshots: {
        premium_interactions: { entitlement: 300, remaining: 275, percent_remaining: 91.6 },
        chat: { unlimited: true },
      },
    });
    expect(parsed.tierName).toBe("Copilot Individual Pro");
    expect(parsed.snapshot?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.916);

    // 0/0 empty premium bucket (e.g. Free tier) must be skipped instead of showing false 0% alert
    const freeParsed = parseCopilotQuotaPayload({
      copilot_plan: "individual",
      quota_snapshots: {
        premium_interactions: { entitlement: 0, remaining: 0, percent_remaining: 0 },
        chat: { entitlement: 200, remaining: 200, percent_remaining: 100 },
      },
    });
    expect(freeParsed.snapshot?.groups[0]?.buckets.map((b) => b.window)).toEqual(["chat"]);

    let callNum = 0;
    const fetchMock = vi.fn(async (url: string | URL) => {
      callNum += 1;
      if (callNum === 1) {
        expect(String(url)).toBe(COPILOT_INTERNAL_USER_URL);
        return new Response("unauthorized", { status: 401 });
      }
      if (callNum === 2) {
        expect(String(url)).toBe(COPILOT_INTERNAL_TOKEN_URL);
        return new Response(JSON.stringify({ token: "tid=scoped-copilot-token" }), { status: 200 });
      }
      expect(String(url)).toBe(COPILOT_INTERNAL_USER_URL);
      return new Response(
        JSON.stringify({
          copilot_plan: "pro",
          quota_snapshots: {
            premium_interactions: { entitlement: 300, remaining: 150, percent_remaining: 50 },
          },
        }),
        { status: 200 },
      );
    });

    const live = await fetchProviderOfficialQuota({
      backendConfig: { id: "copilot", kind: "copilot", label: "Copilot", enabled: true, env: {} },
      homeDir: localAppData,
      baseEnv: { LOCALAPPDATA: localAppData },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(live.ok).toBe(true);
    expect(live.source).toBe("copilot-oauth");
    expect(live.snapshot?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.5);
    expect(callNum).toBe(3);
  });

  it("fetches OpenCode Go usage from ~/.local/share/opencode/auth.json", async () => {
    const homeDir = createTempDir("opencode-home-");
    const ocDir = path.join(homeDir, ".local", "share", "opencode");
    fs.mkdirSync(ocDir, { recursive: true });
    fs.writeFileSync(
      path.join(ocDir, "auth.json"),
      JSON.stringify({
        "opencode-go": { type: "api", key: "oc-go-key-123" },
      }),
      "utf8",
    );

    const parsed = parseOpenCodeGoUsagePayload({
      usage: {
        rolling: { status: "active", percent: 38, resetsAt: 1796380000 },
        weekly: { status: "active", percent: 12, resetsAt: 1796800000 },
        monthly: { status: "active", percent: 44, resetsAt: 1797500000 },
      },
    });
    expect(parsed?.groups[0]?.buckets).toHaveLength(3);
    expect(parsed?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.62);
    expect(parsed?.groups[0]?.buckets[1]?.remainingFraction).toBe(0.88);
    expect(parsed?.groups[0]?.buckets[2]?.remainingFraction).toBe(0.56);

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toBe(OPENCODE_GO_USAGE_URL);
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer oc-go-key-123");
      return new Response(
        JSON.stringify({
          usage: {
            rolling: { percent: 15, resetsAt: 1796380000 },
            weekly: { percent: 5, resetsAt: 1796800000 },
          },
        }),
        { status: 200 },
      );
    });

    const live = await fetchProviderOfficialQuota({
      backendConfig: {
        id: "opencode",
        kind: "opencode",
        label: "OpenCode",
        enabled: true,
        env: {},
      },
      homeDir,
      baseEnv: {},
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(live.ok).toBe(true);
    expect(live.source).toBe("opencode-go");
    expect(live.snapshot?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.85);
  });

  it("reads Kiro CLI sqlite credentials and calls regional GetUsageLimits endpoint", async () => {
    const localAppData = createTempDir("kiro-local-");
    const kiroDir = path.join(localAppData, "kiro-cli");
    fs.mkdirSync(kiroDir, { recursive: true });
    const dbPath = path.join(kiroDir, "data.sqlite3");

    const sqlite = await import("node:sqlite");
    const db = new sqlite.DatabaseSync(dbPath);
    db.exec("CREATE TABLE auth_kv (key TEXT PRIMARY KEY, value TEXT);");
    db.exec("CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT);");
    db.prepare("INSERT INTO auth_kv (key, value) VALUES (?, ?)").run(
      "kirocli:odic:token",
      JSON.stringify({ access_token: "kiro-tok-eu" }),
    );
    db.prepare("INSERT INTO state (key, value) VALUES (?, ?)").run(
      "api.codewhisperer.profile",
      JSON.stringify({ arn: "arn:aws:codewhisperer:eu-central-1:123456:profile/abc" }),
    );
    db.close();

    const parsed = parseKiroUsageLimitsPayload({
      nextDateReset: "2027-01-01T00:00:00Z",
      subscriptionInfo: { subscriptionTitle: "KIRO POWER" },
      usageBreakdownList: [
        {
          displayNamePlural: "Credits",
          currentUsageWithPrecision: 2500,
          usageLimitWithPrecision: 10000,
        },
      ],
    });
    expect(parsed.tierName).toBe("KIRO POWER");
    expect(parsed.snapshot?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.75);

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toBe(KIRO_EU_CENTRAL_URL);
      const headers = init?.headers as Record<string, string>;
      expect(headers["X-Amz-Target"]).toBe("AmazonCodeWhispererService.GetUsageLimits");
      return new Response(
        JSON.stringify({
          subscriptionInfo: { subscriptionTitle: "KIRO PRO" },
          usageBreakdownList: [
            {
              displayNamePlural: "Credits",
              currentUsageWithPrecision: 200,
              usageLimitWithPrecision: 1000,
            },
          ],
        }),
        { status: 200 },
      );
    });

    const live = await fetchProviderOfficialQuota({
      backendConfig: { id: "kiro", kind: "kiro", label: "Kiro", enabled: true, env: {} },
      homeDir: localAppData,
      baseEnv: { LOCALAPPDATA: localAppData },
      platform: "win32",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(live.ok).toBe(true);
    expect(live.source).toBe("kiro-aws");
    expect(live.tierName).toBe("KIRO PRO");
    expect(live.snapshot?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.8);

    // Cursor remains honest local-only fallback
    const cursorProbe = await probeProviderOfficialQuotaCapability({
      backendConfig: { id: "cursor", kind: "cursor", label: "Cursor", enabled: true, env: {} },
      homeDir: localAppData,
      baseEnv: {},
    });
    expect(cursorProbe.supportsOfficialQuota).toBe(false);
    expect(cursorProbe.authMode).toBe("unsupported");
  });
});
