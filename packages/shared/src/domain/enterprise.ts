import { z } from "zod";
import type { ModelDifficultyTier } from "./fleet.ts";

// ============================================================================
// 1. OS-Level Command Sandbox (OWASP ASI05)
// ============================================================================

export const CommandSandboxModeSchema = z.enum(["off", "auto", "strict"]);
export type CommandSandboxMode = z.infer<typeof CommandSandboxModeSchema>;

export const CommandSandboxBackendSchema = z.enum([
  "auto",
  "seatbelt",
  "bwrap",
  "docker",
  "restricted-env",
]);
export type CommandSandboxBackend = z.infer<typeof CommandSandboxBackendSchema>;

export const CommandSandboxConfigSchema = z.object({
  mode: CommandSandboxModeSchema.default("off"),
  backendPreference: CommandSandboxBackendSchema.default("auto"),
  allowNetwork: z.boolean().default(true),
  extraWritableDirs: z.array(z.string().trim().min(1).max(500)).max(32).default([]),
  dockerImage: z.string().trim().min(1).max(160).default("node:22-slim"),
});
export type CommandSandboxConfig = z.infer<typeof CommandSandboxConfigSchema>;

export const DEFAULT_COMMAND_SANDBOX_CONFIG: CommandSandboxConfig = {
  mode: "off",
  backendPreference: "auto",
  allowNetwork: true,
  extraWritableDirs: [],
  dockerImage: "node:22-slim",
};

export interface SandboxCapabilityStatus {
  platform: string;
  availableBackends: Array<Exclude<CommandSandboxBackend, "auto">>;
  recommendedBackend: Exclude<CommandSandboxBackend, "auto">;
  osKernelIsolationAvailable: boolean;
  dockerAvailable: boolean;
  notes: string;
}

// ============================================================================
// 2. LLM Financial / Step Circuit Breaker (OWASP LLM06)
// ============================================================================

export const CostGuardrailActionSchema = z.enum(["warn", "block"]);
export type CostGuardrailAction = z.infer<typeof CostGuardrailActionSchema>;

export const CostGuardrailConfigSchema = z.object({
  enabled: z.boolean().default(false),
  dailyBudgetUsd: z.number().min(0.01).max(10_000).nullable().default(null),
  sessionBudgetUsd: z.number().min(0.01).max(1_000).nullable().default(null),
  perBotDailyBudgetUsd: z.number().min(0.01).max(1_000).nullable().default(null),
  maxTurnsPerAutoRun: z.number().int().min(1).max(100).default(12),
  action: CostGuardrailActionSchema.default("block"),
});
export type CostGuardrailConfig = z.infer<typeof CostGuardrailConfigSchema>;

export const DEFAULT_COST_GUARDRAIL_CONFIG: CostGuardrailConfig = {
  enabled: false,
  dailyBudgetUsd: null,
  sessionBudgetUsd: null,
  perBotDailyBudgetUsd: null,
  maxTurnsPerAutoRun: 12,
  action: "block",
};

export interface CostGuardrailStatus {
  enabled: boolean;
  action: CostGuardrailAction;
  dailySpentUsd: number;
  dailyBudgetUsd: number | null;
  dailyPercent: number | null;
  sessionBudgetUsd: number | null;
  perBotDailyBudgetUsd: number | null;
  maxTurnsPerAutoRun: number;
  botSpentTodayUsd: Record<string, number>;
  recentTrips: Array<{
    at: number;
    scope: "daily" | "session" | "bot" | "auto_turns";
    spent: number;
    limit: number;
    sessionId: string | null;
    botId: string | null;
    blocked: boolean;
  }>;
}

export interface CostGuardrailDecision {
  allowed: boolean;
  warning: string | null;
  blockedReason: string | null;
  scope?: "daily" | "session" | "bot" | "auto_turns";
  spent?: number;
  limit?: number;
}

// ============================================================================
// 3. OpenTelemetry GenAI (OTLP/HTTP JSON)
// ============================================================================

export const TelemetryConfigSchema = z.object({
  enabled: z.boolean().default(false),
  otlpEndpoint: z.string().trim().max(500).default(""),
  serviceName: z.string().trim().min(1).max(80).default("agy-desktop"),
  headers: z.record(z.string(), z.string()).default({}),
  capturePrompts: z.boolean().default(false),
});
export type TelemetryConfig = z.infer<typeof TelemetryConfigSchema>;

export const DEFAULT_TELEMETRY_CONFIG: TelemetryConfig = {
  enabled: false,
  otlpEndpoint: "",
  serviceName: "agy-desktop",
  headers: {},
  capturePrompts: false,
};

export interface TelemetryTestResult {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  endpoint: string;
  error?: string;
}

// ============================================================================
// 4. Desktop Auto-Updater (GitHub Releases)
// ============================================================================

export type AppUpdateState =
  | "idle"
  | "checking"
  | "available"
  | "up-to-date"
  | "downloading"
  | "downloaded"
  | "error";

export interface AppUpdateStatus {
  state: AppUpdateState;
  currentVersion: string;
  latestVersion: string | null;
  releaseUrl: string | null;
  assetName: string | null;
  assetDownloadUrl: string | null;
  releaseNotes: string | null;
  publishedAt: string | null;
  downloadProgress: number | null;
  downloadedFilePath: string | null;
  checkedAt: number | null;
  error: string | null;
}

// ============================================================================
// 5. MCP 2026 Extensions (OAuth 2.1 PKCE / Elicitation / Sampling)
// ============================================================================

export const McpServerPolicyOverrideSchema = z.object({
  allowSampling: z.boolean().default(false),
  samplingMaxTokens: z.number().int().min(64).max(4096).default(1024),
  oauthClientId: z.string().trim().max(200).optional(),
  oauthScopes: z.array(z.string().trim().min(1).max(100)).max(24).optional(),
});
export type McpServerPolicyOverride = z.infer<typeof McpServerPolicyOverrideSchema>;

export interface McpOAuthStatus {
  serverId: string;
  authorized: boolean;
  expiresAt: number | null;
  scope: string | null;
  authorizationServer: string | null;
  tokenEndpoint: string | null;
  error?: string;
}

export interface McpElicitationRequest {
  requestId: string;
  serverId: string;
  serverName: string;
  mode: "form" | "url";
  message: string;
  url?: string;
  schema?: Record<string, unknown>;
  createdAt: number;
}

export interface McpElicitationResponse {
  requestId: string;
  action: "accept" | "decline" | "cancel";
  content?: Record<string, unknown>;
}

// ============================================================================
// 6. Remote A2A Discovery & Delegation Client
// ============================================================================

export const RemoteA2aAgentEntrySchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  url: z.string().trim().min(1).max(500),
  description: z.string().max(600).default(""),
  skills: z.array(z.string().max(120)).max(32).default([]),
  protocolVersion: z.string().max(40).default("0.3"),
  enabled: z.boolean().default(true),
  discoveredAt: z.number().int(),
});
export type RemoteA2aAgentEntry = z.infer<typeof RemoteA2aAgentEntrySchema>;

export interface A2aInvokeResult {
  ok: boolean;
  agentName: string;
  agentUrl: string;
  taskId?: string | null;
  status?: string;
  text: string;
  error?: string;
}

// ============================================================================
// 7. Rust Native PTY RPC Contracts
// ============================================================================

export interface PtyCreateParams {
  id: string;
  shell?: string | null;
  args?: string[];
  cwd: string;
  cols?: number;
  rows?: number;
  env?: Record<string, string>;
}

export interface PtyCreateResult {
  id: string;
  shell: string;
  pid: number | null;
  cols: number;
  rows: number;
  isPty: boolean;
}

export interface PtyReadResult {
  id: string;
  chunk: string;
  running: boolean;
  exitCode: number | null;
}

export interface PtyWriteParams {
  id: string;
  data: string;
}

export interface PtyResizeParams {
  id: string;
  cols: number;
  rows: number;
}

// ============================================================================
// 8. Main-Turn Prompt Difficulty Classifier
// ============================================================================

const DEEP_KEYWORDS_RE =
  /(架构|重构|排查|根因|调试|优化性能|安全审计|死锁|并发|迁移|全栈|设计方案|architecture|refactor|root\s*cause|debug|security\s*audit|deadlock|migration|benchmark)/i;
const FAST_GREETING_RE =
  /^(hi|hello|hey|ping|thanks|thank\s+you|ok|okay|yes|no|你好|您好|谢谢|好的|收到|测试|在吗)[\s!！。.?？]*$/i;

/**
 * Lightweight deterministic difficulty classifier for main-turn auto model routing.
 */
export function inferPromptDifficulty(promptText: string): ModelDifficultyTier {
  const trimmed = promptText.trim();
  if (!trimmed) return "balanced";
  if (FAST_GREETING_RE.test(trimmed)) return "fast";
  const lineCount = trimmed.split(/\r?\n/).length;
  const hasCodeFence = trimmed.includes("```");
  if (trimmed.length >= 600 || lineCount >= 12 || (hasCodeFence && trimmed.length >= 220)) {
    return "deep";
  }
  if (DEEP_KEYWORDS_RE.test(trimmed)) {
    return "deep";
  }
  if (trimmed.length <= 42 && lineCount === 1 && !hasCodeFence) {
    return "fast";
  }
  return "balanced";
}
