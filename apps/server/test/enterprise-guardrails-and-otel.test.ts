import fs from "node:fs";
import type {
  CommandSandboxConfig,
  CostGuardrailConfig,
  SandboxCapabilityStatus,
  TelemetryConfig,
} from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  probeSandboxCapabilities,
  sanitizeSandboxEnv,
  wrapCommandForSandbox,
} from "../src/security/commandSandbox.ts";
import { CostGuardrailService } from "../src/security/costGuardrailService.ts";
import { OtelGenAiExporter } from "../src/telemetry/otelGenAiExporter.ts";

describe("commandSandbox", () => {
  const createdProfiles: string[] = [];

  afterEach(() => {
    for (const file of createdProfiles.splice(0, createdProfiles.length)) {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    }
  });

  it("probes host capabilities with valid structure", () => {
    const status = probeSandboxCapabilities();
    expect(status.platform).toBe(process.platform);
    expect(status.availableBackends).toContain("restricted-env");
    expect(status.availableBackends).toContain(status.recommendedBackend);
    expect(typeof status.osKernelIsolationAvailable).toBe("boolean");
    expect(typeof status.dockerAvailable).toBe("boolean");
    expect(status.notes.length).toBeGreaterThan(0);
  });

  it("passes through commands unchanged when mode is off", () => {
    const config: CommandSandboxConfig = {
      mode: "off",
      backendPreference: "auto",
      allowNetwork: false,
      extraWritableDirs: [],
      dockerImage: "node:22-slim",
    };
    const result = wrapCommandForSandbox({
      command: "node",
      args: ["-v"],
      cwd: "/repo",
      env: { PATH: "/usr/bin", OPENAI_API_KEY: "sk-keep-when-off" },
      config,
    });

    expect(result.ok).toBe(true);
    expect(result.backend).toBe("off");
    expect(result.command).toBe("node");
    expect(result.args).toEqual(["-v"]);
    expect(result.env.OPENAI_API_KEY).toBe("sk-keep-when-off");
  });

  it("wraps commands with macOS seatbelt profile and network policy", () => {
    const caps: SandboxCapabilityStatus = {
      platform: "darwin",
      availableBackends: ["seatbelt", "restricted-env"],
      recommendedBackend: "seatbelt",
      osKernelIsolationAvailable: true,
      dockerAvailable: false,
      notes: "mock darwin",
    };
    const config: CommandSandboxConfig = {
      mode: "strict",
      backendPreference: "auto",
      allowNetwork: false,
      extraWritableDirs: ["/var/cache/agy"],
      dockerImage: "node:22-slim",
    };

    const result = wrapCommandForSandbox({
      command: "pnpm",
      args: ["test"],
      cwd: "/Users/dev/project",
      env: { PATH: "/usr/bin", GITHUB_TOKEN: "ghp_secret", NODE_ENV: "test" },
      config,
      capabilities: caps,
    });

    expect(result.ok).toBe(true);
    expect(result.backend).toBe("seatbelt");
    expect(result.command).toBe("sandbox-exec");
    expect(result.args[0]).toBe("-f");
    const profilePath = result.args[1];
    expect(profilePath).toBeTruthy();
    if (profilePath) {
      createdProfiles.push(profilePath);
      const sbpl = fs.readFileSync(profilePath, "utf8");
      expect(sbpl).toContain('(subpath "/Users/dev/project")');
      expect(sbpl).toContain('(subpath "/tmp")');
      expect(sbpl).toContain('(subpath "/var/cache/agy")');
      expect(sbpl).toContain("(deny network*)");
    }
    expect(result.args.slice(2)).toEqual(["pnpm", "test"]);
    expect(result.env.GITHUB_TOKEN).toBeUndefined();
    expect(result.env.NODE_ENV).toBe("test");
  });

  it("wraps commands with Linux bwrap including --unshare-net and extraWritableDirs", () => {
    const caps: SandboxCapabilityStatus = {
      platform: "linux",
      availableBackends: ["bwrap", "restricted-env"],
      recommendedBackend: "bwrap",
      osKernelIsolationAvailable: true,
      dockerAvailable: false,
      notes: "mock linux",
    };
    const config: CommandSandboxConfig = {
      mode: "auto",
      backendPreference: "bwrap",
      allowNetwork: false,
      extraWritableDirs: ["/tmp/cache", "/opt/out"],
      dockerImage: "node:22-slim",
    };

    const result = wrapCommandForSandbox({
      command: "ls",
      args: ["-la"],
      cwd: "/srv/app",
      env: { PATH: "/usr/bin", AWS_ACCESS_KEY_ID: "AKIA123" },
      config,
      capabilities: caps,
    });

    expect(result.ok).toBe(true);
    expect(result.backend).toBe("bwrap");
    expect(result.command).toBe("bwrap");
    expect(result.args).toEqual([
      "--ro-bind",
      "/",
      "/",
      "--bind",
      "/srv/app",
      "/srv/app",
      "--dev",
      "/dev",
      "--proc",
      "/proc",
      "--tmpfs",
      "/tmp",
      "--die-with-parent",
      "--unshare-net",
      "--bind",
      "/tmp/cache",
      "/tmp/cache",
      "--bind",
      "/opt/out",
      "/opt/out",
      "--",
      "ls",
      "-la",
    ]);
    expect(result.env.AWS_ACCESS_KEY_ID).toBeUndefined();
  });

  it("wraps commands with Docker container hardening flags", () => {
    const caps: SandboxCapabilityStatus = {
      platform: "win32",
      availableBackends: ["docker", "restricted-env"],
      recommendedBackend: "docker",
      osKernelIsolationAvailable: false,
      dockerAvailable: true,
      notes: "mock docker",
    };
    const config: CommandSandboxConfig = {
      mode: "strict",
      backendPreference: "docker",
      allowNetwork: false,
      extraWritableDirs: ["/data/shared"],
      dockerImage: "node:22-alpine",
    };

    const result = wrapCommandForSandbox({
      command: "npm",
      args: ["run", "build"],
      cwd: "/workspace/demo",
      env: { PATH: "/usr/bin", MY_SECRET: "top-secret" },
      config,
      capabilities: caps,
    });

    expect(result.ok).toBe(true);
    expect(result.backend).toBe("docker");
    expect(result.command).toBe("docker");
    expect(result.args).toEqual([
      "run",
      "--rm",
      "-i",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--workdir",
      "/workspace",
      "-v",
      "/workspace/demo:/workspace",
      "--network",
      "none",
      "-v",
      "/data/shared:/data/shared",
      "node:22-alpine",
      "npm",
      "run",
      "build",
    ]);
    expect(result.env.MY_SECRET).toBeUndefined();
  });

  it("scrubs sensitive env vars in restricted-env and fails closed in strict mode", () => {
    const cleaned = sanitizeSandboxEnv({
      PATH: "/usr/bin",
      HOME: "/home/user",
      OPENAI_API_KEY: "sk-1",
      ANTHROPIC_API_KEY: "ak-1",
      GITHUB_TOKEN: "ghp-1",
      CUSTOM_TOKEN: "tok-1",
      APP_SECRET: "sec-1",
      AWS_SECRET_ACCESS_KEY: "aws-1",
      AWS_REGION: "us-east-1",
      SAFE_FLAG: "true",
    });
    expect(cleaned).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/user",
      SAFE_FLAG: "true",
    });

    const restrictedOnlyCaps: SandboxCapabilityStatus = {
      platform: "win32",
      availableBackends: ["restricted-env"],
      recommendedBackend: "restricted-env",
      osKernelIsolationAvailable: false,
      dockerAvailable: false,
      notes: "no sandbox",
    };

    const autoResult = wrapCommandForSandbox({
      command: "echo",
      args: ["hi"],
      cwd: "C:\\work",
      env: { PATH: "C:\\Windows", GITHUB_TOKEN: "ghp_x" },
      config: {
        mode: "auto",
        backendPreference: "auto",
        allowNetwork: true,
        extraWritableDirs: [],
        dockerImage: "node:22-slim",
      },
      capabilities: restrictedOnlyCaps,
    });
    expect(autoResult.ok).toBe(true);
    expect(autoResult.backend).toBe("restricted-env");
    expect(autoResult.env.GITHUB_TOKEN).toBeUndefined();

    const strictResult = wrapCommandForSandbox({
      command: "echo",
      args: ["hi"],
      cwd: "C:\\work",
      env: { PATH: "C:\\Windows", GITHUB_TOKEN: "ghp_x" },
      config: {
        mode: "strict",
        backendPreference: "auto",
        allowNetwork: true,
        extraWritableDirs: [],
        dockerImage: "node:22-slim",
      },
      capabilities: restrictedOnlyCaps,
    });
    expect(strictResult.ok).toBe(false);
    expect(strictResult.error).toContain("Strict sandbox mode");
  });
});

describe("CostGuardrailService", () => {
  it("allows everything when disabled", async () => {
    const service = new CostGuardrailService({
      getConfig: async () => ({
        enabled: false,
        dailyBudgetUsd: 0.01,
        sessionBudgetUsd: 0.01,
        perBotDailyBudgetUsd: 0.01,
        maxTurnsPerAutoRun: 1,
        action: "block",
      }),
    });

    service.recordUsage({ sessionId: "s1", botId: "b1", costUsd: 100 });
    const decision = await service.evaluateBeforeTurn({
      sessionId: "s1",
      botId: "b1",
      autoStepCount: 99,
    });
    expect(decision).toEqual({ allowed: true, warning: null, blockedReason: null });
  });

  it("enforces daily, session, bot, and auto_turns limits in block and warn modes", async () => {
    let config: CostGuardrailConfig = {
      enabled: true,
      dailyBudgetUsd: 10,
      sessionBudgetUsd: 3,
      perBotDailyBudgetUsd: 5,
      maxTurnsPerAutoRun: 4,
      action: "block",
    };
    const service = new CostGuardrailService({ getConfig: async () => config });

    // Under all limits
    service.recordUsage({ sessionId: "s1", botId: "bot-a", costUsd: 2 });
    const okDecision = await service.evaluateBeforeTurn({
      sessionId: "s1",
      botId: "bot-a",
      autoStepCount: 3,
    });
    expect(okDecision.allowed).toBe(true);

    // Auto turns exceeded
    const turnBlocked = await service.evaluateBeforeTurn({
      sessionId: "s1",
      botId: "bot-a",
      autoStepCount: 4,
    });
    expect(turnBlocked.allowed).toBe(false);
    expect(turnBlocked.scope).toBe("auto_turns");
    expect(turnBlocked.blockedReason).toBeTruthy();

    // Session budget exceeded
    service.recordUsage({ sessionId: "s1", botId: "bot-a", costUsd: 1.5 });
    const sessionBlocked = await service.evaluateBeforeTurn({
      sessionId: "s1",
      botId: "bot-a",
    });
    expect(sessionBlocked.allowed).toBe(false);
    expect(sessionBlocked.scope).toBe("session");

    // Bot daily budget exceeded on a fresh session
    service.recordUsage({ sessionId: "s2", botId: "bot-a", costUsd: 2 });
    const botBlocked = await service.evaluateBeforeTurn({
      sessionId: "s3",
      botId: "bot-a",
    });
    expect(botBlocked.allowed).toBe(false);
    expect(botBlocked.scope).toBe("bot");

    // Daily budget exceeded on a fresh bot & session
    service.recordUsage({ sessionId: "s4", botId: "bot-b", costUsd: 5 });
    const dailyBlocked = await service.evaluateBeforeTurn({
      sessionId: "s5",
      botId: "bot-c",
    });
    expect(dailyBlocked.allowed).toBe(false);
    expect(dailyBlocked.scope).toBe("daily");

    // Switch to warn mode -> allowed: true with warning string
    config = { ...config, action: "warn" };
    const dailyWarn = await service.evaluateBeforeTurn({
      sessionId: "s5",
      botId: "bot-c",
    });
    expect(dailyWarn.allowed).toBe(true);
    expect(dailyWarn.warning).toBeTruthy();
    expect(dailyWarn.blockedReason).toBeNull();
    expect(dailyWarn.scope).toBe("daily");
  });

  it("rolls over daily and per-bot ledgers on UTC day change and caps recentTrips at 30", async () => {
    let fakeNow = Date.parse("2026-12-06T23:59:00.000Z");
    const service = new CostGuardrailService({
      getConfig: async () => ({
        enabled: true,
        dailyBudgetUsd: 1,
        sessionBudgetUsd: 10,
        perBotDailyBudgetUsd: 1,
        maxTurnsPerAutoRun: 5,
        action: "block",
      }),
      now: () => fakeNow,
    });

    service.recordUsage({ sessionId: "s1", botId: "bot-1", costUsd: 1.2 });
    service.recordUsage({ sessionId: "s1", botId: "bot-1", costUsd: -5 }); // ignored
    service.recordUsage({ sessionId: "s1", botId: "bot-1", costUsd: Number.NaN }); // ignored

    for (let i = 0; i < 35; i += 1) {
      await service.evaluateBeforeTurn({ sessionId: "s1", botId: "bot-1" });
    }

    const beforeRollover = await service.getStatus();
    expect(beforeRollover.dailySpentUsd).toBe(1.2);
    expect(beforeRollover.botSpentTodayUsd["bot-1"]).toBe(1.2);
    expect(beforeRollover.dailyPercent).toBe(120);
    expect(beforeRollover.recentTrips).toHaveLength(30);

    // Advance clock to next UTC day
    fakeNow = Date.parse("2026-12-07T00:00:01.000Z");
    const afterRollover = await service.getStatus();
    expect(afterRollover.dailySpentUsd).toBe(0);
    expect(afterRollover.botSpentTodayUsd).toEqual({});
    expect(afterRollover.dailyPercent).toBe(0);

    service.resetForTests();
    const afterReset = await service.getStatus();
    expect(afterReset.recentTrips).toHaveLength(0);
  });
});

describe("OtelGenAiExporter", () => {
  it("generates valid IDs, links parent spans, and strictly omits prompts when capturePrompts is false", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(input), init });
      return new Response("{}", { status: 200 });
    });

    let config: TelemetryConfig = {
      enabled: true,
      otlpEndpoint: "https://otel.example.com",
      serviceName: "agy-test-service",
      headers: { Authorization: "Bearer test-token" },
      capturePrompts: false,
    };

    const exporter = new OtelGenAiExporter({
      getConfig: async () => config,
      maxBatchSize: 10,
      flushIntervalMs: 60_000,
      fetchImpl: fetchMock,
    });

    const parent = exporter.recordSpan({
      system: "anthropic",
      model: "claude-sonnet-4",
      sessionId: "sess-1",
      botId: "bot-root",
      startTimeMs: 1_700_000_000_000,
      endTimeMs: 1_700_000_001_500,
      inputTokens: 120,
      outputTokens: 80,
      costUsd: 0.012,
      promptText: "SECRET_USER_PROMPT_DO_NOT_LEAK",
      responseText: "SECRET_MODEL_RESPONSE_DO_NOT_LEAK",
    });

    expect(parent.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(parent.spanId).toMatch(/^[0-9a-f]{16}$/);

    const child = exporter.recordSpan({
      system: "google_gemini",
      model: "gemini-2.5-pro",
      sessionId: "sess-1",
      botId: "bot-sub",
      parentTraceId: parent.traceId,
      parentSpanId: parent.spanId,
      startTimeMs: 1_700_000_000_200,
      endTimeMs: 1_700_000_001_000,
      inputTokens: 50,
      outputTokens: 30,
    });

    expect(child.traceId).toBe(parent.traceId);
    expect(child.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(child.spanId).not.toBe(parent.spanId);

    await exporter.flush();

    expect(requests).toHaveLength(1);
    const req = requests[0];
    expect(req?.url).toBe("https://otel.example.com/v1/traces");
    const rawBody = String(req?.init?.body ?? "");
    expect(rawBody).not.toContain("SECRET_USER_PROMPT_DO_NOT_LEAK");
    expect(rawBody).not.toContain("SECRET_MODEL_RESPONSE_DO_NOT_LEAK");

    const parsed = JSON.parse(rawBody) as {
      resourceSpans: Array<{
        resource: { attributes: Array<{ key: string; value: Record<string, unknown> }> };
        scopeSpans: Array<{
          spans: Array<{
            traceId: string;
            spanId: string;
            parentSpanId?: string;
            attributes: Array<{ key: string; value: Record<string, unknown> }>;
          }>;
        }>;
      }>;
    };

    const spans = parsed.resourceSpans[0]?.scopeSpans[0]?.spans ?? [];
    expect(spans).toHaveLength(2);
    expect(spans[0]?.traceId).toBe(parent.traceId);
    expect(spans[1]?.traceId).toBe(parent.traceId);
    expect(spans[1]?.parentSpanId).toBe(parent.spanId);

    const parentAttrMap = new Map(spans[0]?.attributes.map((a) => [a.key, a.value]));
    expect(parentAttrMap.get("gen_ai.system")).toEqual({ stringValue: "anthropic" });
    expect(parentAttrMap.get("gen_ai.request.model")).toEqual({ stringValue: "claude-sonnet-4" });
    expect(parentAttrMap.get("gen_ai.usage.input_tokens")).toEqual({ intValue: "120" });
    expect(parentAttrMap.get("gen_ai.usage.output_tokens")).toEqual({ intValue: "80" });
    expect(parentAttrMap.get("agy.session.id")).toEqual({ stringValue: "sess-1" });
    expect(parentAttrMap.get("agy.bot.id")).toEqual({ stringValue: "bot-root" });

    // Enable capturePrompts and verify prompts are emitted
    config = { ...config, capturePrompts: true };
    exporter.recordSpan({
      model: "claude-sonnet-4",
      startTimeMs: 1_700_000_002_000,
      endTimeMs: 1_700_000_002_500,
      promptText: "VISIBLE_PROMPT",
      responseText: "VISIBLE_RESPONSE",
    });
    await exporter.flush();

    const secondBody = String(requests[1]?.init?.body ?? "");
    expect(secondBody).toContain("VISIBLE_PROMPT");
    expect(secondBody).toContain("VISIBLE_RESPONSE");
    await exporter.shutdown();
  });

  it("silently degrades on network errors and validates endpoint protocol in testEndpoint", async () => {
    const failingFetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });

    const exporter = new OtelGenAiExporter({
      getConfig: async () => ({
        enabled: true,
        otlpEndpoint: "http://127.0.0.1:4318",
        serviceName: "agy-desktop",
        headers: {},
        capturePrompts: false,
      }),
      maxBatchSize: 1,
      fetchImpl: failingFetch,
    });

    // Should not throw unhandled rejection even when fetch rejects
    exporter.recordSpan({
      model: "gpt-4.1",
      startTimeMs: 1_700_000_000_000,
      endTimeMs: 1_700_000_000_500,
    });
    await expect(exporter.flush()).resolves.toBeUndefined();

    // Protocol validation rejects file:// and ftp://
    const fileResult = await exporter.testEndpoint({ otlpEndpoint: "file:///etc/passwd" });
    expect(fileResult.ok).toBe(false);
    expect(fileResult.status).toBeNull();
    expect(fileResult.error).toContain("http://");

    const ftpResult = await exporter.testEndpoint({
      otlpEndpoint: "ftp://otel.example.com/v1/traces",
    });
    expect(ftpResult.ok).toBe(false);

    // Reachable endpoint returns ok: true with normalized /v1/traces URL
    const okExporter = new OtelGenAiExporter({
      getConfig: async () => ({
        enabled: false,
        otlpEndpoint: "http://127.0.0.1:4318/",
        serviceName: "agy-desktop",
        headers: { "x-api-key": "k1" },
        capturePrompts: false,
      }),
      fetchImpl: async () => new Response("", { status: 200 }),
    });
    const testRes = await okExporter.testEndpoint();
    expect(testRes.ok).toBe(true);
    expect(testRes.status).toBe(200);
    expect(testRes.endpoint).toBe("http://127.0.0.1:4318/v1/traces");
  });
});
