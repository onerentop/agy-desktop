import { describe, expect, it } from "vitest";
import {
  AppConfigSchema,
  CommandSandboxConfigSchema,
  CostGuardrailConfigSchema,
  evaluateRemoteRpcAccess,
  inferPromptDifficulty,
  RemoteA2aAgentEntrySchema,
  TelemetryConfigSchema,
  WorkflowEdgeSchema,
} from "../src/index.ts";

describe("Enterprise capabilities & guardrails contracts", () => {
  it("parses AppConfig defaults for sandbox, cost guardrails, telemetry, A2A, and MCP policies", () => {
    const cfg = AppConfigSchema.parse({});
    expect(cfg.commandSandbox.mode).toBe("off");
    expect(cfg.commandSandbox.allowNetwork).toBe(true);
    expect(cfg.costGuardrails.enabled).toBe(false);
    expect(cfg.costGuardrails.action).toBe("block");
    expect(cfg.costGuardrails.maxTurnsPerAutoRun).toBe(12);
    expect(cfg.telemetry.enabled).toBe(false);
    expect(cfg.telemetry.capturePrompts).toBe(false);
    expect(cfg.remoteA2aAgents).toEqual([]);
    expect(cfg.mcpServerPolicies).toEqual({});
  });

  it("validates sandbox, cost guardrail, telemetry, A2A, and workflow conditional edge schemas", () => {
    const sandbox = CommandSandboxConfigSchema.parse({
      mode: "strict",
      backendPreference: "docker",
      allowNetwork: false,
      extraWritableDirs: ["/tmp/work"],
      dockerImage: "node:22-alpine",
    });
    expect(sandbox.mode).toBe("strict");
    expect(sandbox.allowNetwork).toBe(false);

    const guardrail = CostGuardrailConfigSchema.parse({
      enabled: true,
      dailyBudgetUsd: 15,
      sessionBudgetUsd: 3.5,
      perBotDailyBudgetUsd: 5,
      maxTurnsPerAutoRun: 8,
      action: "warn",
    });
    expect(guardrail.dailyBudgetUsd).toBe(15);
    expect(guardrail.action).toBe("warn");

    const telemetry = TelemetryConfigSchema.parse({
      enabled: true,
      otlpEndpoint: "http://127.0.0.1:4318/v1/traces",
      serviceName: "agy-prod",
    });
    expect(telemetry.capturePrompts).toBe(false);

    const a2a = RemoteA2aAgentEntrySchema.parse({
      id: "agent-1",
      name: "Remote Reviewer",
      url: "https://agent.example.com",
      skills: ["code-review"],
      discoveredAt: 1700000000000,
    });
    expect(a2a.enabled).toBe(true);

    const edge = WorkflowEdgeSchema.parse({
      id: "e-1",
      sourceId: "n-1",
      targetId: "n-2",
      condition: "on_failure",
      maxRetries: 2,
    });
    expect(edge.condition).toBe("on_failure");
    expect(edge.maxRetries).toBe(2);
  });

  it("classifies main-turn prompt difficulty deterministically", () => {
    expect(inferPromptDifficulty("你好")).toBe("fast");
    expect(inferPromptDifficulty("hi")).toBe("fast");
    expect(inferPromptDifficulty("帮我把按钮颜色改成次强调色")).toBe("fast");
    expect(inferPromptDifficulty("请帮我排查这个并发死锁的根因并给出重构架构方案")).toBe("deep");
    expect(inferPromptDifficulty("A".repeat(700))).toBe("deep");
    expect(
      inferPromptDifficulty(
        "请在设置面板中新增一个常规配置项，保存后同步更新当前界面文案和默认展示状态，同时保留原有按钮位置。",
      ),
    ).toBe("balanced");
  });

  it("enforces read-only vs full-access remote RPC gates for new methods", () => {
    expect(evaluateRemoteRpcAccess("security:getSandboxStatus", false).allowed).toBe(true);
    expect(evaluateRemoteRpcAccess("security:getCostGuardrailStatus", false).allowed).toBe(true);
    expect(evaluateRemoteRpcAccess("mcp:getOAuthStatus", false).allowed).toBe(true);
    expect(evaluateRemoteRpcAccess("updater:getStatus", false).allowed).toBe(true);

    expect(evaluateRemoteRpcAccess("mcp:startOAuth", false).allowed).toBe(false);
    expect(evaluateRemoteRpcAccess("mcp:startOAuth", true).allowed).toBe(true);
    expect(evaluateRemoteRpcAccess("a2a:invoke", false).allowed).toBe(false);
    expect(evaluateRemoteRpcAccess("a2a:invoke", true).allowed).toBe(true);
    expect(evaluateRemoteRpcAccess("remoteHosts:writeFile", false).allowed).toBe(false);
    expect(evaluateRemoteRpcAccess("remoteHosts:writeFile", true).allowed).toBe(true);
  });
});
