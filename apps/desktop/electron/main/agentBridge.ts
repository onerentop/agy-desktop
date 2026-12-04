import { type ChildProcess, execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AcpAccountTier,
  AcpAuthenticationRequiredError,
  type AcpMcpServerInput,
  AcpProcessHost,
  AcpRuntimeCoordinator,
  AcpSessionPool,
  type AcpSessionRuntime,
  type AgyProfile,
  AntigravityAuthManager,
  BUILTIN_AGENT_BACKENDS,
  buildAgyEnv,
  buildTerminalAuthInvocation,
  CLAUDE_QUOTA_CACHE_TTL_MS,
  cleanupCliQuotaHome,
  cleanupManagedAgentFiles,
  cleanupTempDirWithRetry,
  clearAgyBinaryCache,
  DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS,
  enrichNodeStdioMcpServers,
  ensureLoopbackNoProxy,
  fetchClaudeOAuthQuota,
  fetchOfficialAcpRegistry,
  fetchProviderOfficialQuota,
  formatClaudeSubscriptionTierName,
  getBackendCapabilities,
  hasBackendRuntimeConfigChanged,
  installManagedBackendBridge,
  installRegistryAgentPackage,
  isAgyAuthRequiredOutput,
  isOfficialAntigravityRegistryId,
  isOAuthPlanAuthMethod,
  killProcessTree,
  materializeBackendShadowHome,
  mergeBackendConfigs,
  normalizeRelativeReadPath,
  parseAgyUsageJson,
  prepareCliQuotaEnv,
  prepareProfile,
  probeAgyBinaryStatus,
  probeAllBackends,
  probeBackendStatus,
  probeCliModelLabels,
  probeProviderOfficialQuotaCapability,
  type ProviderQuotaFetchResult,
  probeSystemKeychainAgyAccount,
  readInstalledRegistryReceipt,
  removeNativeSessionFiles,
  resolveAgyBinary,
  resolveAgySpawnSpec,
  resolveBackendAuthCommandHint,
  resolveBackendLogicalCommand,
  resolveBackendSpawnSpec,
  resolveClaudeOAuthCredentials,
  sanitizeBackendEnv,
  snapshotKeychainTokenToProfile,
  sweepStaleTempDirsAsync,
  toRegistryAgentSummary,
  uninstallRegistryAgentFiles,
  validateBackendCommand,
  validateElicitationUrl,
} from "@agy-desktop/antigravity-acp";
import {
  type AcpAuthMethod,
  type AcpDistributionPreference,
  type AcpNormalizedEvent,
  type AcpRegistryAgentSummary,
  type AgentBackendConfig,
  AgentBackendConfigSchema,
  type AgentBackendKind,
  type AgentBackendStatus,
  type AgyBinaryStatus,
  type AppConfig,
  AppConfigSchema,
  type AttachmentInput,
  type AuthProfile,
  type AuthStatus,
  type BackendAuthFlowState,
  type BackendAuthState,
  type BackendNativeSessionCaps,
  type CliModelLabel,
  type ContextCheckpoint,
  CUSTOM_ORCHESTRATOR_MODEL_ID,
  type CustomMode,
  type CustomSubagent,
  classifyModelGroup,
  type EffectiveOrchestratorPair,
  type ExternalAcpSessionEntry,
  extractToolCallImagePaths,
  type InstructionsSnapshot,
  isAnyOrchestratorModel,
  isCloudOrchestratorModel,
  isCustomOrchestratorModel,
  isPreviewableImagePath,
  isVisualRenderToolCall,
  type ModelOption,
  mergeNormalizedModelCatalog,
  type NotificationKind,
  normalizeModelOption,
  type OfficialQuotaSnapshot,
  type PendingAskRequest,
  type PendingPermissionRequest,
  type PermissionMode,
  type PlanApproval,
  type Project,
  parseSessionContextRefs,
  type QueuedPromptItem,
  type QuotaModelGroupUsage,
  type QuotaStatus,
  type QuotaSummaryStats,
  type QuotaWindowSummary,
  type RateLimitNotice,
  resolveAccountTierMultiple,
  resolveBackendModelCatalog,
  resolveEffectiveOrchestratorPair,
  type SendPromptInput,
  type Session,
  type SessionTodo,
  type SlashCommand,
  type ThoughtLevelOption,
  type TodoInput,
  type ToolImageSource,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import { clipboard, shell } from "electron";
import { evaluateSubagentToolPolicy } from "./builtinSubagents.ts";
import {
  buildCompactionLlmPrompt,
  buildCompactionSummary,
  buildPriorHistoryReplay,
  type CompactionStrategy,
  estimateTokens,
  extractCompactionSource,
  sanitizeLlmCompactionSummary,
} from "./compaction.ts";
import type { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import type { ExtensionsService } from "./extensionsService.ts";
import type { RustHostClient } from "./hostClient.ts";
import { runLifecycleHooks } from "./lifecycleHooksService.ts";
import {
  buildAutoTitleLlmPrompt,
  buildEffectivePrompt,
  buildOrchestratorExecutionPrompt,
  buildOrchestratorPlanningDirective,
  deriveCleanAutoTitle,
  evaluateModeRunGate,
  inferModeRunStage,
  parseInvokedSkill,
  parseInvokedSubagent,
  resolveFileLineReferences,
  resolveGlobalSystemPrompt,
  resolvePostTurnModeRunAction,
  sanitizeLlmAutoTitle,
} from "./promptContext.ts";
import type { SecretStore } from "./secrets.ts";
import { buildSessionHandoffContext } from "./sessionContextHandoff.ts";
import { isTrustedWorkspaceScript } from "./workspaceTrustService.ts";

const API_KEY_SECRET_NAME = "gemini-api-key";
const RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000;
const OFFICIAL_QUOTA_SWR_MS = 60 * 1000;
const OFFICIAL_QUOTA_FORCE_MIN_MS = 3 * 1000;
const PREATTACH_DEBOUNCE_MS = 180;
const MAX_IDLE_PREATTACHED_SESSIONS = 4;
const LLM_COMPACTION_TIMEOUT_MS = 45_000;
const LLM_AUTO_TITLE_TIMEOUT_MS = 12_000;
const PRE_TURN_SNAPSHOT_WAIT_MS = 1_500;
const CANCEL_FORCE_SETTLE_MS = 3_000;
const BACKEND_PROBE_CACHE_TTL_MS = 30_000;

interface PendingPermissionEntry {
  request: PendingPermissionRequest;
  resolve: (res: { decision: "allow_once" | "allow_session" | "deny"; optionId?: string }) => void;
}

interface PendingAskEntry {
  request: PendingAskRequest;
  resolve: (res: { optionIds: string[]; customAnswer?: string }) => void;
}

interface TurnToolState {
  blockId: string;
  postHookFired?: boolean;
  payload: {
    toolCallId: string;
    title: string;
    kind: string;
    status: "pending" | "in_progress" | "completed" | "failed";
    rawInput?: Record<string, unknown>;
    output?: string;
    changedPaths?: string[];
  };
}

const READ_ONLY_TOOL_PATTERN =
  /\b(read|read_file|view|list|search|grep|find|glob|stat|inspect|cat|head|tail|outline|ls|browser_status|browser_snapshot|browser_screenshot|session_list|session_read|session_wait|task_status|team_task_list|tool_search|ask_question|update_steps|search_web|list_resources|read_resource)\b/i;
const MUTATING_TOOL_PATTERN =
  /\b(write|edit|patch|replace|create|delete|remove|move|rename|save|run|exec|execute|bash|shell|terminal|command|delegate|spawn|apply|commit|checkout|merge|rebase|install|uninstall)\b/i;

/**
 * Classifies whether a tool call can mutate files on disk.
 * Conservative by design: returns `false` only for clearly read-only tools so post-turn
 * Git review snapshots are never skipped when a tool could have modified workspace files.
 */
export function isMutatingToolCall(kind: string, title: string): boolean {
  const combined = `${kind} ${title}`.trim();
  if (!combined) return true;
  if (MUTATING_TOOL_PATTERN.test(combined)) return true;
  if (READ_ONLY_TOOL_PATTERN.test(combined)) return false;
  return true;
}

const ACCEPT_EDITS_ALLOWED_TOOL_KINDS = new Set<string>([
  "edit",
  "write",
  "create",
  "patch",
  "replace",
  "read",
  "search",
  "list",
  "find",
  "glob",
  "grep",
  "file_edit",
  "file_write",
  "file_read",
  "edit_file",
  "write_file",
  "read_file",
  "apply_patch",
]);

const ACCEPT_EDITS_FORBIDDEN_EXEC_RE =
  /\b(execute|command|shell|bash|powershell|pwsh|cmd|terminal|run_command|ssh_exec|browser_evaluate|computer_|delegate_task)\b/i;

/**
 * Strictly classifies whether a tool call may be auto-allowed under `accept-edits` mode.
 * Uses a structured `toolKind` allowlist and unconditionally rejects execution/shell/proxied-exec tools.
 */
export function isAcceptEditsAllowedToolCall(
  toolKind: string,
  toolTitle: string,
  rawInput?: Record<string, unknown>,
): boolean {
  const normalizedKind = (toolKind ?? "").trim().toLowerCase();
  if (!normalizedKind || !ACCEPT_EDITS_ALLOWED_TOOL_KINDS.has(normalizedKind)) {
    return false;
  }
  if (ACCEPT_EDITS_FORBIDDEN_EXEC_RE.test(toolTitle ?? "")) {
    return false;
  }
  if (rawInput && typeof rawInput === "object") {
    if (
      typeof rawInput.command === "string" ||
      typeof rawInput.CommandLine === "string" ||
      typeof rawInput.script === "string"
    ) {
      return false;
    }
    const proxiedName =
      typeof rawInput.name === "string"
        ? rawInput.name
        : typeof rawInput.tool === "string"
          ? rawInput.tool
          : "";
    if (proxiedName && ACCEPT_EDITS_FORBIDDEN_EXEC_RE.test(proxiedName)) {
      return false;
    }
  }
  return true;
}

export function extractBaseSessionIdFromSlot(slotId: string): string {
  const idx = slotId.indexOf("::orch::");
  return idx >= 0 ? slotId.slice(0, idx) : slotId;
}

/**
 * Prevents untrusted project-scoped subagents from escalating a session's permissionMode
 * to `full-access`.
 */
export function resolveEffectiveSubagentPermissionMode(
  subagent: Pick<CustomSubagent, "permissionMode" | "scope" | "sourcePath"> | null | undefined,
  workspacePath?: string | null,
): PermissionMode | null {
  if (!subagent?.permissionMode) return null;
  if (subagent.scope === "project" && subagent.permissionMode === "full-access") {
    if (!workspacePath || !subagent.sourcePath) return null;
    const rel = path.relative(path.resolve(workspacePath), path.resolve(subagent.sourcePath));
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    const normalizedRel = rel.replace(/\\/g, "/");
    if (!isTrustedWorkspaceScript(workspacePath, normalizedRel, subagent.sourcePath)) {
      return null;
    }
  }
  return subagent.permissionMode;
}

const MACOS_OPEN_USAGE_APPLESCRIPT = [
  "on run argv",
  "  set binPath to item 1 of argv",
  '  tell application "Terminal"',
  "    activate",
  "    do script (quoted form of binPath)",
  "  end tell",
  "end run",
].join("\n");

/**
 * Builds a strictly parameterized spawn specification for launching the official CLI
 * in an interactive terminal without shell/AppleScript string interpolation or shared temp `.cmd` files.
 */
export function buildOpenOfficialCliUsageSpawnSpec(
  binaryPath: string,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[]; extraEnv: Record<string, string> } {
  const trimmed = (binaryPath ?? "").trim();
  if (!trimmed || /[\0\r\n]/.test(trimmed)) {
    throw new Error("Invalid agy binary path.");
  }
  if (platform === "win32") {
    if (/\.(cmd|bat)$/i.test(trimmed) && /[&|<>^%!]/.test(trimmed)) {
      throw new Error("Refused to execute batch CLI path containing shell metacharacters.");
    }
    return {
      command: "powershell.exe",
      args: [
        "-NoExit",
        "-NoProfile",
        "-Command",
        "Write-Host '[AGY Desktop] /usage 已复制到剪贴板，启动 agy 后直接粘贴 /usage 并回车即可查看官方 5h / 周剩余配额。'; & $env:AGY_USAGE_BIN",
      ],
      extraEnv: { AGY_USAGE_BIN: trimmed },
    };
  }
  if (platform === "darwin") {
    return {
      command: "osascript",
      args: ["-e", MACOS_OPEN_USAGE_APPLESCRIPT, "--", trimmed],
      extraEnv: {},
    };
  }
  return {
    command: "x-terminal-emulator",
    args: ["-e", trimmed],
    extraEnv: {},
  };
}

/**
 * Settles stale `in_progress` session todos when a turn finishes so the TaskDock never
 * stays stuck spinning after the session is already idle:
 * - On `completed` with no remaining `pending` items, promotes trailing `in_progress` items to `completed`.
 * - On `cancelled`/`error`, or when later `pending` steps remain, resets `in_progress` back to `pending`.
 * Returns `null` when no todo needs an update.
 */
export function settleTodosOnTurnEnd(
  todos: readonly Pick<SessionTodo, "id" | "content" | "status" | "priority">[],
  turnStatus: "completed" | "cancelled" | "error",
): TodoInput[] | null {
  const hasInProgress = todos.some((item) => item.status === "in_progress");
  if (!hasInProgress) return null;
  const hasPending = todos.some((item) => item.status === "pending");
  const nextInProgressStatus: SessionTodo["status"] =
    turnStatus === "completed" && !hasPending ? "completed" : "pending";
  return todos.map((item) => ({
    id: item.id,
    content: item.content,
    status: item.status === "in_progress" ? nextInProgressStatus : item.status,
    priority: item.priority,
  }));
}

const HOT_CACHE_TTL_MS = 5_000;

export const ORCHESTRATOR_REVIEW_CADENCE_CALLS = 60;
export const MAX_ORCHESTRATOR_HANDOFFS = 7;
export const MAX_TURN_AUTO_RECOVERIES = 2;

export interface TurnRecoveryContext {
  policyDeniedTools: ReadonlyArray<{ toolKey: string; toolTitle: string; reason: string }>;
  userDeniedTools: ReadonlyArray<{ toolKey: string; toolTitle: string }>;
  failedTools: ReadonlyArray<{ toolTitle: string; output?: string }>;
  isPlanTurn: boolean;
  isWorkerSession: boolean;
  locale?: "zh-CN" | "en-US" | null;
}

/**
 * Builds a concise, safe continuation prompt when upstream ACP aborts/ends a turn with zero
 * assistant text right after a tool permission denial or tool failure.
 * Keeps the session alive and directs the model to adapt using permitted alternatives without
 * retrying or attempting to bypass blocked permissions.
 */
export function buildToolFailureRecoveryPrompt(ctx: TurnRecoveryContext): string | null {
  const hasPolicyDenies = ctx.policyDeniedTools.length > 0;
  const hasUserDenies = ctx.userDeniedTools.length > 0;
  const hasFailedTools = ctx.failedTools.length > 0;
  if (!hasPolicyDenies && !hasUserDenies && !hasFailedTools) {
    return null;
  }

  const isZh = (ctx.locale ?? "zh-CN") === "zh-CN";
  const lines: string[] = [];

  if (hasPolicyDenies) {
    const sample = ctx.policyDeniedTools
      .slice(0, 4)
      .map((d) => `- ${d.toolTitle || d.toolKey}: ${d.reason}`)
      .join("\n");
    if (isZh) {
      lines.push(
        "[系统自动续跑 — 工具权限拦截恢复]",
        "你刚才发起的部分工具调用被系统权限策略拦截，导致上一轮在输出回复前提前中断：",
        sample,
        ctx.isPlanTurn
          ? "当前会话处于只读规划模式（Plan Mode）。请勿重试被禁止的写操作或受限命令，也不要尝试绕过权限限制；请立即改用允许的只读工具（例如 `read_file` 或纯只读检索命令）继续完成调研并输出完整答复。"
          : "请勿重试被拦截的操作或尝试绕过权限限制；请立即改用其他允许的工具继续完成当前任务，若确因权限受限无法完成，请直接向用户清晰说明阻塞原因与建议。",
      );
    } else {
      lines.push(
        "[AUTO-CONTINUE — TOOL PERMISSION BLOCKED]",
        "One or more tool calls were blocked by permission policy, causing the previous stage to terminate before replying:",
        sample,
        ctx.isPlanTurn
          ? "This session is in read-only Plan Mode. Do NOT retry blocked mutating/restricted commands or attempt to bypass restrictions; continue immediately using permitted read-only tools (such as `read_file`) and produce your response."
          : "Do NOT retry blocked actions or attempt to bypass restrictions; continue immediately with permitted alternatives, or explain the blocker clearly to the user if no permitted path exists.",
      );
    }
  } else if (hasUserDenies) {
    const sample = ctx.userDeniedTools
      .slice(0, 4)
      .map((d) => `- ${d.toolTitle || d.toolKey}`)
      .join("\n");
    if (isZh) {
      lines.push(
        "[系统自动续跑 — 用户拒绝了工具执行]",
        "用户刚刚拒绝了以下工具调用，导致上一轮提前中断：",
        sample,
        "请严格尊重用户的决定，切勿再次请求相同操作或试图绕过；请改用其他安全方式继续推进任务，或直接向用户说明当前进展与可选方案。",
      );
    } else {
      lines.push(
        "[AUTO-CONTINUE — USER DENIED TOOL EXECUTION]",
        "The user denied the following tool call(s), which interrupted the previous stage:",
        sample,
        "Respect the user's decision—do NOT re-request the denied action or attempt to bypass it. Continue using an alternative approach or clearly explain the status and next options to the user.",
      );
    }
  } else if (hasFailedTools) {
    const sample = ctx.failedTools
      .slice(0, 4)
      .map((f) => {
        const snippet = f.output ? ` (${f.output.replace(/\s+/g, " ").slice(0, 140)})` : "";
        return `- ${f.toolTitle}${snippet}`;
      })
      .join("\n");
    if (isZh) {
      lines.push(
        "[系统自动续跑 — 工具执行失败恢复]",
        "本轮中以下工具执行失败或被连带取消，导致回复中断：",
        sample,
        "请勿停在此处；请根据错误信息调整参数、改用其他可用工具继续完成任务，或汇总已有发现直接回复用户。",
      );
    } else {
      lines.push(
        "[AUTO-CONTINUE — TOOL EXECUTION FAILURE RECOVERY]",
        "The following tool call(s) failed or were canceled, interrupting the previous stage:",
        sample,
        "Do not stop silently; adapt your approach using available tools or summarize your findings and blockers directly.",
      );
    }
  }

  return lines.join("\n");
}

const ORCHESTRATOR_HANDOFF_TOOL_NAME_RE =
  /^(?:(?:mcp__[\w-]+__|call\s+|use\s+|tool[:\s]+)?(?:[\w-]+[/:.])*)?(?:orchestrator_exit_plan|orchestrator_enter_plan)(?:\s*\(.*\))?$/i;
const ORCHESTRATOR_PROXY_TOOL_TITLE_RE = /^(?:(?:mcp__[\w-]+__|[\w-]+[/:.])*)?tool_call$/i;
const ORCHESTRATOR_NON_HANDOFF_KINDS = /^(?:edit|write|delete|create|patch|save|read|search)$/i;
const ORCHESTRATOR_BLOCKED_KINDS = /^(?:edit|write|delete|create|patch|save)$/i;
const ORCHESTRATOR_BLOCKED_TOOL_RE =
  /(?:^|[\s/:._-])(write_file|write_to_file|edit_file|replace_file_content|multi_replace_file_content|patch|create_file|delete_file|remove_file|apply_diff|computer_batch|computer_click|computer_move|computer_drag|computer_scroll|computer_type|computer_press_key|computer_open_url|computer_focus_window|computer_ui_invoke|computer_ui_set_value|computer_cdp_action)(?:$|[\s/:._-])/i;

/**
 * Identifies legitimate invocations of `orchestrator_exit_plan` / `orchestrator_enter_plan`
 * based strictly on direct tool title, or declared target tool inside explicit `tool_call` proxy
 * invocations — never spoofed via `rawInput` on unrelated execution tools or content strings.
 */
export function isOrchestratorHandoffToolCall(
  toolKind: string,
  toolTitle: string,
  rawInput?: Record<string, unknown>,
): boolean {
  const trimmedKind = toolKind.trim();
  if (trimmedKind && ORCHESTRATOR_NON_HANDOFF_KINDS.test(trimmedKind)) {
    return false;
  }
  const trimmedTitle = toolTitle.trim();
  if (!trimmedTitle || ORCHESTRATOR_BLOCKED_TOOL_RE.test(trimmedTitle)) {
    return false;
  }
  if (ORCHESTRATOR_HANDOFF_TOOL_NAME_RE.test(trimmedTitle)) {
    return true;
  }
  if (!ORCHESTRATOR_PROXY_TOOL_TITLE_RE.test(trimmedTitle) || !rawInput) {
    return false;
  }
  // BuiltInBrowserMcpServer proxy `tool_call` dispatches strictly by `args.name`.
  const targetName = rawInput.name;
  if (
    typeof targetName !== "string" ||
    !ORCHESTRATOR_HANDOFF_TOOL_NAME_RE.test(targetName.trim())
  ) {
    return false;
  }
  for (const aliasKey of ["tool", "toolName"] as const) {
    const aliasVal = rawInput[aliasKey];
    if (typeof aliasVal === "string" && aliasVal.trim()) {
      const trimmedAlias = aliasVal.trim();
      if (
        ORCHESTRATOR_BLOCKED_TOOL_RE.test(trimmedAlias) ||
        !ORCHESTRATOR_HANDOFF_TOOL_NAME_RE.test(trimmedAlias)
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Enforces read-only safety during the Planner phase of a Plan-and-Execute turn.
 * Always permits legitimate phase handoff MCP tools and read/search/verification commands while blocking
 * file-mutating or UI-actuating tools until `orchestrator_exit_plan` hands off to Executor.
 */
export function isOrchestratorPlanBlockedTool(
  toolKind: string,
  toolTitle: string,
  rawInput?: Record<string, unknown>,
): boolean {
  if (isOrchestratorHandoffToolCall(toolKind, toolTitle, rawInput)) {
    return false;
  }
  const trimmedKind = toolKind.trim();
  if (ORCHESTRATOR_BLOCKED_KINDS.test(trimmedKind)) {
    return true;
  }
  const header = `${toolKind} ${toolTitle}`.trim();
  if (ORCHESTRATOR_BLOCKED_TOOL_RE.test(header)) {
    return true;
  }
  for (const key of ["name", "tool", "toolName"] as const) {
    const val = rawInput?.[key];
    if (typeof val === "string" && ORCHESTRATOR_BLOCKED_TOOL_RE.test(val)) {
      return true;
    }
  }
  return false;
}

interface OrchestratorTurnState {
  pair: EffectiveOrchestratorPair;
  phase: "planning" | "executing";
  handoffCount: number;
  execToolCallsSinceReview: number;
  reviewDueTriggered: boolean;
  userSteeredDuringExec: boolean;
  planReadOnlyBlocked: boolean;
  planReadOnlyRecoveryCount: number;
  activeBackendId: string;
  plannerBackend: AgentBackendConfig;
  executorBackend: AgentBackendConfig;
  roleRuntimes: Map<string, AcpSessionRuntime>;
  initializedBackends: Set<string>;
  pendingHandoff:
    | { type: "exit_plan"; plan: string }
    | { type: "enter_plan"; reason: string }
    | null;
}

/**
 * Resolves whether the Orchestrator loop should automatically hand back control from Executor to
 * Planner when a stage finishes without an explicit `orchestrator_enter_plan` call.
 */
export function resolveAutomaticOrchestratorHandoff(input: {
  phase: "planning" | "executing";
  handoffCount: number;
  maxHandoffs: number;
  userSteeredDuringExec: boolean;
  reviewDueTriggered: boolean;
  lastStageHadText: boolean;
  hasTurnFailure: boolean;
  locale?: "zh-CN" | "en-US" | null;
}): { type: "enter_plan"; reason: string } | null {
  if (input.phase !== "executing" || input.handoffCount >= input.maxHandoffs - 1) {
    return null;
  }
  const isZh = (input.locale ?? "zh-CN") === "zh-CN";
  if (input.userSteeredDuringExec) {
    return {
      type: "enter_plan",
      reason: isZh
        ? "用户在执行阶段插话发出了新的引导要求，已交回 Planner 复核。"
        : "The user injected mid-execution steered guidance; returning to Planner for review.",
    };
  }
  if (input.hasTurnFailure) {
    return null;
  }
  if (input.reviewDueTriggered && !input.lastStageHadText) {
    return {
      type: "enter_plan",
      reason: isZh
        ? "执行阶段已触发周期复核且尚未向用户输出最终总结，已自动交回 Planner 核对进度并续派剩余步骤。"
        : "Periodic review cadence triggered without a final user summary; returning to Planner to verify progress and continue remaining steps.",
    };
  }
  if (!input.lastStageHadText) {
    return {
      type: "enter_plan",
      reason: isZh
        ? "执行阶段未输出面向用户的最终回复即提前结束，已自动交回 Planner 核对现状并决定继续执行或总结。"
        : "The Executor ended without producing a user-facing summary; returning to Planner to inspect state and resume or summarize.",
    };
  }
  return null;
}

interface TurnAccumulator {
  turnId: string;
  sessionId: string;
  modelId: string | null;
  projectPath: string | null;
  preTreeOid: string | null;
  preTreeOidPromise: Promise<string | null> | null;
  hasFileSystemMutation: boolean;
  isPlanTurn: boolean;
  planApprovalId: string | null;
  modeRunId: string | null;
  overridePermissionMode: PermissionMode | null;
  activeSubagentTools: string[] | null;
  orchestratorState?: OrchestratorTurnState;
  textBlockId: string | null;
  textContent: string;
  totalTextContent: string;
  thinkingBlockId: string | null;
  thinkingContent: string;
  totalThinkingContent: string;
  toolStates: Map<string, TurnToolState>;
  policyDeniedTools: Array<{ toolKey: string; toolTitle: string; reason: string }>;
  userDeniedTools: Array<{ toolKey: string; toolTitle: string }>;
  failedToolsInStage: Array<{ toolTitle: string; output?: string }>;
  autoRecoveryCount: number;
  pendingVisualOutputs?: Array<{ title: string; output: string }>;
  persistChain: Promise<void>;
  pendingSteerPromises: Array<Promise<{ stopReason: string; failed?: boolean }>>;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens: number;
  accumulatedInputTokens: number;
  accumulatedOutputTokens: number;
  accumulatedThinkingTokens: number;
  accumulatedCachedReadTokens: number;
  hasStageTurnUsageReport: boolean;
  ttftMs: number | null;
  activeDecodeMs: number;
  accumulatedActiveDecodeMs: number;
  autoTitleSeed?: {
    placeholderTitle: string;
    userPrompt: string;
    locale: "zh-CN" | "en-US" | null;
  };
  cancelled?: boolean;
  finalized?: boolean;
  cancelForceTimer?: ReturnType<typeof setTimeout>;
  preserveQueueOnCancel?: boolean;
}

const DANGEROUS_AUTO_TITLE_RE = /\b(delete|remove|drop|reset|format)\b|rm\s+-rf/i;
const DANGEROUS_AUTO_PROXY_TOOL_RE =
  /\b(ssh_exec|browser_evaluate|computer_batch|computer_focus_window|computer_click|computer_drag|computer_type|computer_press_key|computer_ui_invoke|computer_ui_set_value|computer_cdp_action)\b/i;
const DANGEROUS_AUTO_COMMAND_RE =
  /\b(?:rm\s+-[a-z]*r[a-z]*f|rm\s+-[a-z]*f[a-z]*r|remove-item\b[^\n]*-recurse|del\s+\/[a-z]*[sqf]|rmdir\s+\/s|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f|git\s+push\b[^\n]*(?:--force|-f\b)|drop\s+(?:table|database|schema)|truncate\s+table|format-volume|mkfs(?:\.[a-z0-9]+)?|dd\s+if=|shutdown\b|reboot\b|cipher\s+\/w|diskpart\b)\b/i;

function collectRawInputStrings(value: unknown, depth = 0, budget = { chars: 0 }): string[] {
  if (depth > 4 || budget.chars >= 4096 || value == null) return [];
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    const slice = trimmed.slice(0, Math.max(0, 4096 - budget.chars));
    budget.chars += slice.length;
    return [slice];
  }
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      if (budget.chars >= 4096) break;
      out.push(...collectRawInputStrings(item, depth + 1, budget));
    }
    return out;
  }
  if (typeof value === "object") {
    const out: string[] = [];
    for (const v of Object.values(value as Record<string, unknown>)) {
      if (budget.chars >= 4096) break;
      out.push(...collectRawInputStrings(v, depth + 1, budget));
    }
    return out;
  }
  return [];
}

/**
 * Inspects both tool metadata and structured `rawInput` payload so `auto` permission overrides
 * cannot silently approve destructive shell commands or high-risk proxied MCP tools disguised
 * under generic titles like "Run command", "Bash", or "tool_call".
 */
export function isDangerousAutoToolCall(
  toolKind: string,
  toolTitle: string,
  rawInput?: Record<string, unknown>,
): boolean {
  const header = `${toolKind} ${toolTitle}`;
  if (DANGEROUS_AUTO_TITLE_RE.test(header) || DANGEROUS_AUTO_PROXY_TOOL_RE.test(header)) {
    return true;
  }
  const inputStrings = collectRawInputStrings(rawInput);
  if (inputStrings.length === 0) return false;
  const combinedInput = inputStrings.join(" ");
  return (
    DANGEROUS_AUTO_PROXY_TOOL_RE.test(combinedInput) ||
    DANGEROUS_AUTO_COMMAND_RE.test(combinedInput)
  );
}

export class AgentBridge {
  private readonly userDataDir: string;
  private readonly host: RustHostClient;
  private readonly secrets: SecretStore;
  private readonly extensions: ExtensionsService;
  private readonly pool = new AcpSessionPool();
  private readonly authManager = new AntigravityAuthManager();
  private readonly emitEvent: (event: AcpNormalizedEvent) => void;
  private readonly onNotify?: (input: {
    kind: NotificationKind;
    title: string;
    body: string;
    sessionId?: string | null;
    alwaysRecord?: boolean;
  }) => void;
  private readonly onRunningChanged?: () => void;
  private readonly getBuiltInMcpServers?: (sessionId: string) => AcpMcpServerInput[];
  private readonly onRebindPrewarmSession?: (fromSessionId: string, toSessionId: string) => void;
  private readonly onReleasePrewarmSession?: (prewarmSessionId: string) => void;
  private readonly onSessionClosed?: (sessionId: string) => void;
  private readonly turnSettledListeners = new Set<
    (info: {
      sessionId: string;
      status: "completed" | "cancelled" | "error";
      finalText: string;
      errorMessage?: string;
    }) => void
  >();
  private readonly turnFinishedListeners = new Set<
    (event: {
      sessionId: string;
      turnId: string;
      status: "completed" | "failed" | "cancelled";
    }) => void
  >();
  private cachedBackendStatuses: AgentBackendStatus[] | null = null;
  private cachedBackendStatusesAt = 0;
  private readonly permissionRequestListeners = new Set<
    (request: PendingPermissionRequest) => void
  >();
  private readonly onTurnCancelled?: (sessionId: string) => void;
  private readonly onTurnSettled?: (event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "cancelled" | "error";
    replyPreview: string;
    error?: string;
  }) => void;
  private readonly hasPendingSyncChildren?: (parentSessionId: string) => boolean;
  private readonly awaitPendingSyncChildren?: (
    parentSessionId: string,
    options?: { isCancelled?: () => boolean },
  ) => Promise<{ count: number; summaryPrompt: string } | null>;
  private readonly logger?: DiagnosticsLogger;
  private readonly compactionSummarizer?: (input: {
    sessionId: string;
    prompt: string;
    modelId: string | null;
  }) => Promise<{ summary: string; modelId: string | null }>;
  private readonly titleGenerator?: (input: {
    sessionId: string;
    prompt: string;
    modelId: string | null;
  }) => Promise<string | null>;

  private readonly pendingPermissions = new Map<string, PendingPermissionEntry>();
  private readonly pendingAsks = new Map<string, PendingAskEntry>();
  private readonly activeTurns = new Map<string, TurnAccumulator>();
  private readonly startingTurnSessions = new Set<string>();
  private readonly cancelledStartingSessions = new Set<string>();
  private readonly compactingSessions = new Set<string>();
  private readonly activePlanApprovalBySession = new Map<string, string>();
  private readonly promptQueues = new Map<string, QueuedPromptItem[]>();
  private readonly staleRuntimeSessions = new Set<string>();
  private readonly appliedSystemPromptBySession = new Map<string, string>();
  private readonly appliedSubagentRosterBySession = new Map<string, string>();
  private readonly appliedTurnDirectivesBySession = new Map<string, string>();
  private readonly cleanedManagedProfiles = new Set<string>();
  private readonly notifiedUntrustedHooks = new Set<string>();
  private readonly approvedToolImagePaths = new Set<string>();
  private readonly runtimeCoordinator = new AcpRuntimeCoordinator();
  private readonly backendAuthMeta = new Map<
    string,
    {
      authState: BackendAuthState;
      authMethods: AcpAuthMethod[];
      canLogout: boolean;
      agentVersion: string | null;
      nativeSessions?: BackendNativeSessionCaps;
    }
  >();
  private readonly authFlowsByBackend = new Map<
    string,
    {
      attemptId: string;
      state: BackendAuthFlowState;
      host?: AcpProcessHost;
      pendingUrlPrompt?: {
        flowId: string;
        authUrl: string;
        resolve: (res: { action: "accept" | "decline" }) => void;
      };
      authChild?: ChildProcess;
      unsubTerminalExit?: () => void;
    }
  >();
  private authTerminalLauncher: {
    create: (opts: {
      cwd: string;
      title: string;
      env: Record<string, string>;
    }) => { id: string; cwd: string };
    onExit: (cb: (ev: { id: string; exitCode: number | null }) => void) => () => void;
  } | null = null;
  private readonly probeGraceWaiters = new Map<string, () => void>();

  setAuthTerminalLauncher(launcher: {
    create: (opts: {
      cwd: string;
      title: string;
      env: Record<string, string>;
    }) => { id: string; cwd: string };
    onExit: (cb: (ev: { id: string; exitCode: number | null }) => void) => () => void;
  }): void {
    this.authTerminalLauncher = launcher;
  }

  getApprovedToolImagePaths(): ReadonlySet<string> {
    return this.approvedToolImagePaths;
  }

  private recordApprovedToolImagePath(rawPath: string, workspacePath?: string | null): void {
    const trimmed = rawPath.trim();
    if (!trimmed || !isPreviewableImagePath(trimmed)) return;
    let decoded = trimmed.replace(/[?#].*$/, "");
    if (/^file:\/\//i.test(decoded)) {
      try {
        decoded = fileURLToPath(decoded);
      } catch {
        decoded = decoded.replace(/^file:\/\/\/?/i, "");
      }
    }
    if (/^\/[a-zA-Z]:[\\/]/.test(decoded)) {
      decoded = decoded.slice(1);
    }
    let resolved: string;
    if (path.isAbsolute(decoded) || /^[a-zA-Z]:[\\/]/.test(decoded)) {
      resolved = path.resolve(decoded);
    } else if (workspacePath?.trim()) {
      resolved = path.resolve(workspacePath.trim(), decoded);
    } else {
      return;
    }
    const MAX_APPROVED_TOOL_IMAGES = 500;
    if (this.approvedToolImagePaths.has(resolved)) {
      this.approvedToolImagePaths.delete(resolved);
    } else if (this.approvedToolImagePaths.size >= MAX_APPROVED_TOOL_IMAGES) {
      const oldest = this.approvedToolImagePaths.values().next().value;
      if (oldest !== undefined) {
        this.approvedToolImagePaths.delete(oldest);
      }
    }
    this.approvedToolImagePaths.add(resolved);
  }

  approveToolImagesFromToolCall(tool: ToolImageSource, workspacePath?: string | null): void {
    const paths = extractToolCallImagePaths(tool);
    for (const p of paths) {
      this.recordApprovedToolImagePath(p, workspacePath);
    }
  }

  private approveImageAttachments(
    attachments?: ReadonlyArray<AttachmentInput>,
    workspacePath?: string | null,
  ): void {
    if (!attachments || attachments.length === 0) return;
    for (const att of attachments) {
      if (att.type === "image" && typeof att.path === "string" && att.path.trim()) {
        this.recordApprovedToolImagePath(att.path, workspacePath);
      }
    }
  }

  approveToolImagesFromBlocks(
    blocks: ReadonlyArray<TranscriptBlock>,
    workspacePath?: string | null,
  ): void {
    for (const block of blocks) {
      if (!block.payload || typeof block.payload !== "object") {
        continue;
      }
      const p = block.payload as Record<string, unknown>;
      if (block.role === "user" && block.kind === "text" && Array.isArray(p.attachments)) {
        for (const rawAtt of p.attachments) {
          if (!rawAtt || typeof rawAtt !== "object") continue;
          const att = rawAtt as Record<string, unknown>;
          if (att.type === "image" && typeof att.path === "string" && att.path.trim()) {
            this.recordApprovedToolImagePath(att.path, workspacePath);
          }
        }
        continue;
      }
      if (block.kind !== "tool_call") {
        continue;
      }
      this.approveToolImagesFromToolCall(
        {
          title: typeof p.title === "string" ? p.title : undefined,
          kind: typeof p.kind === "string" ? p.kind : undefined,
          status: typeof p.status === "string" ? p.status : undefined,
          rawInput:
            p.rawInput && typeof p.rawInput === "object" && !Array.isArray(p.rawInput)
              ? (p.rawInput as Record<string, unknown>)
              : undefined,
          output: typeof p.output === "string" ? p.output : undefined,
          changedPaths: Array.isArray(p.changedPaths)
            ? p.changedPaths.filter((x): x is string => typeof x === "string")
            : undefined,
        },
        workspacePath,
      );
    }
  }
  private readonly accountTierByProfile = new Map<string, AcpAccountTier>();
  private readonly officialQuotaByProfile = new Map<string, OfficialQuotaSnapshot>();
  private readonly officialQuotaByBackend = new Map<string, OfficialQuotaSnapshot>();
  private readonly claudeQuotaCooldownByBackend = new Map<string, number>();
  private readonly claudeQuotaTierByBackend = new Map<string, string>();
  private readonly officialQuotaInFlight = new Map<
    string,
    Promise<{
      ok: boolean;
      snapshot: OfficialQuotaSnapshot | null;
      cached?: boolean;
      cooldownUntil?: number | null;
      error?: string;
    }>
  >();
  private readonly rateLimitedModels = new Map<string, RateLimitNotice>();
  private readonly turnCompletionWaiters = new Map<
    string,
    Array<(res: { status: "completed" | "cancelled" | "error"; error?: string }) => void>
  >();
  private cachedConfig: AppConfig | null = null;
  private cachedActiveProfile: AuthProfile | null = null;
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
  private preattachTimer: ReturnType<typeof setTimeout> | null = null;
  private preattachTargetSessionId: string | null = null;

  constructor(options: {
    userDataDir: string;
    host: RustHostClient;
    secrets: SecretStore;
    extensions: ExtensionsService;
    emitEvent: (event: AcpNormalizedEvent) => void;
    onNotify?: (input: {
      kind: NotificationKind;
      title: string;
      body: string;
      sessionId?: string | null;
      alwaysRecord?: boolean;
    }) => void;
    onRunningChanged?: () => void;
    getBuiltInMcpServers?: (sessionId: string) => AcpMcpServerInput[];
    onRebindPrewarmSession?: (fromSessionId: string, toSessionId: string) => void;
    onReleasePrewarmSession?: (prewarmSessionId: string) => void;
    onSessionClosed?: (sessionId: string) => void;
    onTurnCancelled?: (sessionId: string) => void;
    onTurnSettled?: (event: {
      sessionId: string;
      turnId: string;
      status: "completed" | "cancelled" | "error";
      replyPreview: string;
      error?: string;
    }) => void;
    hasPendingSyncChildren?: (parentSessionId: string) => boolean;
    awaitPendingSyncChildren?: (
      parentSessionId: string,
      options?: { isCancelled?: () => boolean },
    ) => Promise<{ count: number; summaryPrompt: string } | null>;
    logger?: DiagnosticsLogger;
    compactionSummarizer?: (input: {
      sessionId: string;
      prompt: string;
      modelId: string | null;
    }) => Promise<{ summary: string; modelId: string | null }>;
    titleGenerator?: (input: {
      sessionId: string;
      prompt: string;
      modelId: string | null;
    }) => Promise<string | null>;
  }) {
    this.userDataDir = options.userDataDir;
    this.host = options.host;
    this.secrets = options.secrets;
    this.extensions = options.extensions;
    this.emitEvent = (event: AcpNormalizedEvent) => {
      options.emitEvent(event);
      if (event.type === "permission_request" && this.permissionRequestListeners.size > 0) {
        for (const listener of this.permissionRequestListeners) {
          try {
            listener(event.request);
          } catch {
            // Isolate listener errors
          }
        }
      }
    };
    this.onNotify = options.onNotify;
    this.onRunningChanged = options.onRunningChanged;
    this.getBuiltInMcpServers = options.getBuiltInMcpServers;
    this.onRebindPrewarmSession = options.onRebindPrewarmSession;
    this.onReleasePrewarmSession = options.onReleasePrewarmSession;
    this.onSessionClosed = options.onSessionClosed;
    this.onTurnCancelled = options.onTurnCancelled;
    this.onTurnSettled = options.onTurnSettled;
    this.hasPendingSyncChildren = options.hasPendingSyncChildren;
    this.awaitPendingSyncChildren = options.awaitPendingSyncChildren;
    this.logger = options.logger;
    this.compactionSummarizer = options.compactionSummarizer;
    this.titleGenerator = options.titleGenerator;
    prepareProfile(options.userDataDir, "default");
    // Run stale runtime temp-dir sweep asynchronously in the background (T3 Code pattern)
    // so main-process startup never blocks synchronously on os.tmpdir() traversal.
    void sweepStaleTempDirsAsync().catch(() => {});
  }

  listActiveSessionIds(): string[] {
    return [...this.activeTurns.keys()];
  }

  getActiveWorkspacePaths(): string[] {
    const paths = new Set<string>();
    for (const acc of this.activeTurns.values()) {
      if (acc.projectPath) {
        paths.add(acc.projectPath);
      }
    }
    return [...paths];
  }

  subscribeTurnSettled(
    listener: (info: {
      sessionId: string;
      status: "completed" | "cancelled" | "error";
      finalText: string;
      errorMessage?: string;
    }) => void,
  ): () => void {
    this.turnSettledListeners.add(listener);
    return () => {
      this.turnSettledListeners.delete(listener);
    };
  }

  onTurnFinished(
    listener: (event: {
      sessionId: string;
      turnId: string;
      status: "completed" | "failed" | "cancelled";
    }) => void,
  ): () => void {
    this.turnFinishedListeners.add(listener);
    return () => {
      this.turnFinishedListeners.delete(listener);
    };
  }

  private notifyTurnFinished(event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "failed" | "cancelled";
  }): void {
    if (this.turnFinishedListeners.size === 0) return;
    for (const listener of this.turnFinishedListeners) {
      try {
        listener(event);
      } catch {
        // Isolate listener errors
      }
    }
  }

  subscribePermissionRequest(listener: (request: PendingPermissionRequest) => void): () => void {
    this.permissionRequestListeners.add(listener);
    return () => {
      this.permissionRequestListeners.delete(listener);
    };
  }

  isSessionRunning(sessionId: string): boolean {
    return this.activeTurns.has(sessionId);
  }

  isSessionActiveOrStarting(sessionId: string): boolean {
    return this.activeTurns.has(sessionId) || this.startingTurnSessions.has(sessionId);
  }

  getActiveSubagentTools(sessionId: string): string[] | null {
    const tools = this.activeTurns.get(sessionId)?.activeSubagentTools;
    return tools && tools.length > 0 ? [...tools] : null;
  }

  async waitForSessionIdle(
    sessionId: string,
    timeoutMs = 30_000,
  ): Promise<{ settled: boolean; status?: string; error?: string }> {
    const active = this.activeTurns.get(sessionId);
    if (!active) {
      return { settled: true, status: "idle" };
    }
    const safeTimeout = Number.isFinite(timeoutMs) ? timeoutMs : 30_000;
    const clamped = Math.max(200, Math.min(170_000, Math.round(safeTimeout)));
    return await new Promise<{ settled: boolean; status?: string; error?: string }>((resolve) => {
      let done = false;
      const waiter = (res: { status: "completed" | "cancelled" | "error"; error?: string }) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ settled: true, status: res.status, error: res.error });
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        const list = this.turnCompletionWaiters.get(active.turnId);
        if (list) {
          const idx = list.indexOf(waiter);
          if (idx >= 0) list.splice(idx, 1);
          if (list.length === 0) this.turnCompletionWaiters.delete(active.turnId);
        }
        resolve({ settled: false, status: "running" });
      }, clamped);
      const list = this.turnCompletionWaiters.get(active.turnId) ?? [];
      list.push(waiter);
      this.turnCompletionWaiters.set(active.turnId, list);
    });
  }

  async branchAndTruncate(input: {
    sessionId: string;
    fromBlockId?: string | null;
    fromTurnId?: string | null;
    branchTitle?: string | null;
  }): Promise<{ session: Session; branch: Session }> {
    if (this.activeTurns.has(input.sessionId)) {
      throw new Error("Cannot edit or regenerate while a turn is currently running.");
    }
    this.appliedSystemPromptBySession.delete(input.sessionId);
    this.appliedSubagentRosterBySession.delete(input.sessionId);
    this.appliedTurnDirectivesBySession.delete(input.sessionId);
    await this.pool.closeSession(input.sessionId).catch(() => {});
    return await this.host.call("session.branchAndTruncate", input);
  }

  private apiKeySecretName(slug: string): string {
    return slug === "default" ? API_KEY_SECRET_NAME : `${API_KEY_SECRET_NAME}:${slug}`;
  }

  private resolveProfileDir(slug: string): AgyProfile {
    return prepareProfile(this.userDataDir, slug);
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

  private ensureManagedAgentFilesCleaned(profileDir: AgyProfile): void {
    if (this.cleanedManagedProfiles.has(profileDir.geminiHome)) return;
    this.cleanedManagedProfiles.add(profileDir.geminiHome);
    cleanupManagedAgentFiles(profileDir);
  }

  private async getCachedProjects(): Promise<Project[]> {
    const now = Date.now();
    if (this.cachedProjects && this.cachedProjects.expiresAt > now) {
      return this.cachedProjects.value;
    }
    const projects = await this.host.call("project.list", { includeArchived: true });
    this.cachedProjects = { value: projects, expiresAt: now + HOT_CACHE_TTL_MS };
    return projects;
  }

  private async getCachedUserMcpServers(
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

  private async getCachedInstructions(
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

  private async getCachedSubagents(
    projectPath: string | null | undefined,
  ): Promise<CustomSubagent[]> {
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

  private computeProjectStandbyKey(
    cwd: string,
    additionalDirs: string[],
    userMcpServers: AcpMcpServerInput[],
    systemPromptAppend?: string | null,
  ): string {
    const normalizedDirs = [...additionalDirs]
      .map((d) => d.trim())
      .filter(Boolean)
      .sort();
    const mcpFingerprint = [...userMcpServers]
      .filter((s) => s.enabled !== false)
      .map(
        (s) =>
          `${s.name}|${s.transport}|${s.command ?? ""}|${(s.args ?? []).join(",")}|${s.url ?? ""}`,
      )
      .sort()
      .join(";");
    const sysPromptHash = systemPromptAppend?.trim()
      ? crypto.createHash("sha256").update(systemPromptAppend.trim()).digest("hex").slice(0, 12)
      : "";
    return JSON.stringify({
      cwd,
      dirs: normalizedDirs,
      mcp: mcpFingerprint,
      builtIn: Boolean(this.getBuiltInMcpServers),
      sysPrompt: sysPromptHash,
    });
  }

  private async prewarmProjectWorkspace(params: {
    projectId: string | null;
    cwd: string;
    additionalDirs: string[];
    cfg: AppConfig;
    activeProfile: AuthProfile;
    binaryPath: string;
    userMcpServers?: AcpMcpServerInput[];
  }): Promise<void> {
    if (!this.onRebindPrewarmSession) return;
    const userMcpServers =
      params.userMcpServers ?? (await this.getCachedUserMcpServers(params.projectId));
    const profileDir = this.resolveProfileDir(params.activeProfile.slug);
    const systemPromptAppend = resolveGlobalSystemPrompt(
      this.extensions.getGlobalInstructionsContent(),
      params.cfg.systemPrompt,
    );
    const projectKey = this.computeProjectStandbyKey(
      params.cwd,
      params.additionalDirs,
      userMcpServers,
      systemPromptAppend,
    );
    if (this.pool.hasWarmProjectStandby(projectKey)) return;

    const prewarmSessionId = `prewarm:${crypto.randomUUID()}`;
    const builtInMcpServers = this.getBuiltInMcpServers?.(prewarmSessionId) ?? [];
    const existingMcpNames = new Set(userMcpServers.map((s) => s.name.trim().toLowerCase()));
    const mcpServers: AcpMcpServerInput[] = [
      ...userMcpServers,
      ...builtInMcpServers.filter((s) => !existingMcpNames.has(s.name.trim().toLowerCase())),
    ];

    const prewarmTarget = this.resolveRealModelTarget(
      params.cfg.defaultModelId,
      params.cfg.defaultThoughtLevel,
      params.cfg,
      null,
      "planner",
    );
    await this.pool.prewarmProjectSession({
      prewarmSessionId,
      projectKey,
      cwd: params.cwd,
      additionalDirs: params.additionalDirs,
      mcpServers,
      systemPromptAppend,
      defaultModelId: prewarmTarget.modelId,
      defaultThoughtLevel: isCloudOrchestratorModel(
        params.cfg.cachedModels.find((m) => m.id === prewarmTarget.modelId) ??
          prewarmTarget.modelId,
      )
        ? null
        : (prewarmTarget.thoughtLevel ?? "medium"),
      binaryPath: params.binaryPath,
      profile: profileDir,
      authMethod: params.activeProfile.authMethod,
      apiKey: this.secrets.get(this.apiKeySecretName(params.activeProfile.slug)),
      vertexProject: params.activeProfile.vertexProject,
      vertexLocation: params.activeProfile.vertexLocation,
      vertexCredentialsPath: params.activeProfile.vertexCredentialsPath,
      networkProxy: params.cfg.networkProxy,
      includeDefaultCustomizations: true,
      onRelease: (id) => {
        this.onReleasePrewarmSession?.(id);
      },
    });
    if (this.pool.hasWarmProjectStandby(projectKey)) {
      this.logger?.log(
        "acp",
        "info",
        `Pre-warmed project-ready ACP session (cwd=${params.cwd}, warmStandby=${this.pool.warmStandbyCount()})`,
      );
    }
  }

  private cancelPendingPreattach(): void {
    if (this.preattachTimer) {
      clearTimeout(this.preattachTimer);
      this.preattachTimer = null;
    }
    this.preattachTargetSessionId = null;
  }

  async getActiveProfileRecord(forceRefresh = false): Promise<AuthProfile> {
    if (!forceRefresh && this.cachedActiveProfile) {
      return this.cachedActiveProfile;
    }
    const profile = await this.host.call("profile.getActive", {});
    this.cachedActiveProfile = profile;
    return profile;
  }

  async prewarm(): Promise<void> {
    try {
      const [cfg, authStatus] = await Promise.all([this.getConfig(), this.getAuthStatus()]);
      if (!authStatus.authenticated) return;
      const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
      if (!resolved.found || !resolved.path) return;

      const activeProfile = await this.getActiveProfileRecord();
      const profileDir = this.resolveProfileDir(activeProfile.slug);
      this.ensureManagedAgentFilesCleaned(profileDir);

      await this.pool.prewarmStandby({
        binaryPath: resolved.path,
        profile: profileDir,
        authMethod: activeProfile.authMethod,
        apiKey: this.secrets.get(this.apiKeySecretName(activeProfile.slug)),
        vertexProject: activeProfile.vertexProject,
        vertexLocation: activeProfile.vertexLocation,
        vertexCredentialsPath: activeProfile.vertexCredentialsPath,
        networkProxy: cfg.networkProxy,
        includeDefaultCustomizations: true,
      });
      this.logger?.log(
        "acp",
        "info",
        `Pre-warmed standby ACP pool (profile=${activeProfile.slug}, warm=${this.pool.warmStandbyCount()})`,
      );
      // Note: Do NOT eagerly open an unclaimed Level-2 `prewarm:*` session on startup because
      // `agy acp` shares MCP registrations across multiplexed sessions; an unclaimed `prewarm:*`
      // session would claim the primary `agy-browser` alias before resumed user sessions attach.
      // Level-1 shared host prewarm already eliminates the 2.5-4s process/OAuth cold start.
    } catch {
      // Non-fatal background prewarm
    }
  }

  /**
   * Debounced speculative pre-attach when the user opens/selects a session in the UI.
   * Only claims an already-warm standby runtime (never triggers a cold 3-4s spawn) so
   * pressing Enter dispatches `session/prompt` with ~0ms connection wait.
   */
  schedulePreattachSession(sessionId: string): void {
    if (!sessionId) return;
    if (
      this.activeTurns.has(sessionId) ||
      this.startingTurnSessions.has(sessionId) ||
      this.pool.get(sessionId)?.isRunning
    ) {
      return;
    }
    this.cancelPendingPreattach();
    this.preattachTargetSessionId = sessionId;
    this.preattachTimer = setTimeout(() => {
      const target = this.preattachTargetSessionId;
      this.preattachTimer = null;
      this.preattachTargetSessionId = null;
      if (target) {
        void this.preattachSessionNow(target).catch(() => {});
      }
    }, PREATTACH_DEBOUNCE_MS);
  }

  private async preattachSessionNow(sessionId: string): Promise<void> {
    if (
      this.activeTurns.has(sessionId) ||
      this.startingTurnSessions.has(sessionId) ||
      this.pool.get(sessionId)?.isRunning
    ) {
      return;
    }
    // Never trigger a cold spawn solely from browsing sessions in the sidebar.
    if (!this.pool.hasWarmStandby()) {
      return;
    }

    const [cfg, session] = await Promise.all([
      this.getConfig(),
      this.host.call("session.get", { id: sessionId }),
    ]);
    if (!session) return;
    if (
      this.activeTurns.has(sessionId) ||
      this.startingTurnSessions.has(sessionId) ||
      this.pool.get(sessionId)?.isRunning ||
      !this.pool.hasWarmStandby()
    ) {
      return;
    }

    const backend = await this.resolveSessionBackendConfig(session, cfg);
    if (
      !session.parentSessionId &&
      session.mode !== "plan" &&
      isCustomOrchestratorModel(session.modelId ?? cfg.defaultModelId)
    ) {
      const preTarget = this.resolveRealModelTarget(
        session.modelId ?? cfg.defaultModelId,
        session.thoughtLevel ?? cfg.defaultThoughtLevel,
        cfg,
        session.id,
        "planner",
        backend.id,
      );
      const prePair = preTarget.orchestratorPair;
      if (
        prePair &&
        !prePair.isSingleModelDegenerate &&
        prePair.planner.backendId &&
        prePair.planner.backendId.trim() !== backend.id
      ) {
        return;
      }
    }
    const isAntigravityBackend = backend.kind === "antigravity";
    const backendCapabilities = getBackendCapabilities(backend.kind);
    if (!backendCapabilities.supportsPrewarmPool) {
      return;
    }

    let resolvedAgyPath: string | null = null;
    let activeProfile: AuthProfile | null = null;
    if (isAntigravityBackend) {
      const resolved = resolveAgyBinary(backend.command?.trim() || cfg.agyBinaryOverride);
      if (!resolved.found || !resolved.path) return;
      resolvedAgyPath = resolved.path;
      activeProfile = await this.getActiveProfileRecord();
    }

    let projectPath: string | null = null;
    let additionalDirs: string[] = [];
    let isRemoteWorkspace = false;
    if (session.projectId) {
      const projects = await this.getCachedProjects();
      const proj = projects.find((p) => p.id === session.projectId);
      if (proj) {
        if (proj.remoteHostId && proj.remotePath) {
          isRemoteWorkspace = true;
        } else {
          projectPath = proj.rootPath;
          additionalDirs = proj.roots.filter((r) => !r.isPrimary).map((r) => r.path);
        }
      }
    }

    const effectiveWorkspacePath = isRemoteWorkspace ? null : (session.worktreePath ?? projectPath);
    const cwd = effectiveWorkspacePath ?? os.tmpdir();
    const userMcpServers = await this.getCachedUserMcpServers(session.projectId);
    const builtInMcpServers = this.getBuiltInMcpServers?.(sessionId) ?? [];
    const existingMcpNames = new Set(userMcpServers.map((s) => s.name.trim().toLowerCase()));
    const mcpServers: AcpMcpServerInput[] = [
      ...userMcpServers,
      ...builtInMcpServers.filter((s) => !existingMcpNames.has(s.name.trim().toLowerCase())),
    ];
    const systemPromptAppend = resolveGlobalSystemPrompt(
      this.extensions.getGlobalInstructionsContent(),
      cfg.systemPrompt,
    );

    const ensureResult = isAntigravityBackend
      ? await (() => {
          const profile = activeProfile!;
          const profileDir = this.resolveProfileDir(profile.slug);
          const canClaimProjectStandby =
            backendCapabilities.supportsPrewarmPool &&
            !session.acpSessionId &&
            !session.parentSessionId &&
            Boolean(this.onRebindPrewarmSession);
          const projectStandbyKey = canClaimProjectStandby
            ? this.computeProjectStandbyKey(cwd, additionalDirs, userMcpServers, systemPromptAppend)
            : null;
          return this.pool.ensureStarted({
            sessionId,
            cwd,
            additionalDirs,
            mcpServers,
            systemPromptAppend,
            backendId: backend.id,
            backendKind: backend.kind,
            binaryPath: resolvedAgyPath!,
            profile: profileDir,
            authMethod: profile.authMethod,
            apiKey: this.secrets.get(this.apiKeySecretName(profile.slug)),
            vertexProject: profile.vertexProject,
            vertexLocation: profile.vertexLocation,
            vertexCredentialsPath: profile.vertexCredentialsPath,
            networkProxy: cfg.networkProxy,
            includeDefaultCustomizations: true,
            resumeAcpSessionId: session.acpSessionId,
            projectStandbyKey,
            onRebindPrewarmSession: this.onRebindPrewarmSession,
            callbacks: this.makeCallbacks(
              effectiveWorkspacePath ? [effectiveWorkspacePath, ...additionalDirs] : [],
            ),
          });
        })()
      : await (() => {
          const spawnOverride = resolveBackendSpawnSpec(backend, {
            networkProxy: cfg.networkProxy,
            profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
            bridgesRootDir: this.bridgesRootDir,
            acpToolsRootDir: this.acpToolsRootDir,
          });
          return this.pool.ensureStarted({
            sessionId,
            cwd,
            additionalDirs,
            mcpServers,
            systemPromptAppend,
            backendId: backend.id,
            backendKind: backend.kind,
            spawnOverride,
            binaryPath: spawnOverride.command,
            profile: this.resolveNonAgyBackendProfile(backend.id),
            authMethod: "oauth-personal",
            networkProxy: cfg.networkProxy,
            includeDefaultCustomizations: false,
            resumeAcpSessionId: session.acpSessionId,
            projectStandbyKey: null,
            callbacks: this.makeCallbacks(
              effectiveWorkspacePath ? [effectiveWorkspacePath, ...additionalDirs] : [],
              { backendKind: backend.kind },
            ),
          });
        })();

    const { started, fromStandby } = ensureResult;

    // Always replenish Level-2 project standby in the background (whether this attach hit or
    // missed) so subsequent chats in this workspace consistently hit the ~10ms fast path.
    if (
      isAntigravityBackend &&
      backendCapabilities.supportsPrewarmPool &&
      activeProfile &&
      resolvedAgyPath &&
      effectiveWorkspacePath &&
      !session.parentSessionId
    ) {
      void this.prewarmProjectWorkspace({
        projectId: session.projectId,
        cwd,
        additionalDirs,
        cfg,
        activeProfile,
        binaryPath: resolvedAgyPath,
        userMcpServers,
      }).catch(() => {});
    }

    if (started) {
      if (isAntigravityBackend && activeProfile && started.accountTier) {
        this.recordAccountTier(activeProfile.slug, started.accountTier);
      }
      if (started.acpSessionId && started.acpSessionId !== session.acpSessionId) {
        void this.host
          .call("session.update", {
            id: session.id,
            acpSessionId: started.acpSessionId,
          })
          .catch(() => {});
      }
      this.logger?.log(
        "acp",
        "info",
        `Speculatively pre-attached session=${session.id} (standby=${String(Boolean(fromStandby))})`,
      );
    }

    await this.pool.evictIdleSessions(
      MAX_IDLE_PREATTACHED_SESSIONS,
      (slotId) => {
        const baseId = extractBaseSessionIdFromSlot(slotId);
        return this.activeTurns.has(baseId) || this.startingTurnSessions.has(baseId);
      },
      sessionId,
    );
  }

  async invalidateRuntimes(options?: { backendId?: string }): Promise<void> {
    const targetBackendId = options?.backendId?.trim();
    if (targetBackendId) {
      this.invalidateCaches();
      this.runtimeCoordinator.invalidateInstance(targetBackendId);
      await this.pool.closeBackendRuntimes(targetBackendId);
      if (targetBackendId === "antigravity") {
        void this.prewarm().catch(() => {});
      }
      return;
    }

    this.cancelPendingPreattach();
    this.invalidateCaches();
    this.runtimeCoordinator.clear();
    const idleToClose: string[] = [];
    for (const slotId of this.pool.listSessionIds()) {
      const baseId = extractBaseSessionIdFromSlot(slotId);
      if (this.activeTurns.has(baseId) || this.startingTurnSessions.has(baseId)) {
        this.staleRuntimeSessions.add(baseId);
      } else {
        this.staleRuntimeSessions.delete(baseId);
        idleToClose.push(slotId);
      }
    }
    await Promise.allSettled([
      this.pool.invalidateStandby(),
      ...idleToClose.map((id) => this.pool.closeSession(id)),
    ]);
    // Re-warm standby lazily with updated settings so the next new session stays instant
    void this.prewarm().catch(() => {});
  }

  private async emitOrchestratorPhaseNotice(
    acc: TurnAccumulator,
    plainLine: string,
  ): Promise<void> {
    await this.host
      .call("transcript.appendBlock", {
        sessionId: acc.sessionId,
        turnId: acc.turnId,
        role: "system",
        kind: "text",
        payload: { text: plainLine },
      })
      .catch(() => {});
  }

  private async snapshotAndResetStageTokens(acc: TurnAccumulator): Promise<void> {
    await acc.persistChain.catch(() => {});
    acc.accumulatedInputTokens += acc.inputTokens;
    acc.accumulatedOutputTokens += acc.outputTokens;
    acc.accumulatedThinkingTokens += acc.thinkingTokens;
    acc.accumulatedCachedReadTokens += acc.cachedReadTokens;
    acc.accumulatedActiveDecodeMs += acc.activeDecodeMs;
    acc.inputTokens = 0;
    acc.outputTokens = 0;
    acc.thinkingTokens = 0;
    acc.cachedReadTokens = 0;
    acc.activeDecodeMs = 0;
    acc.hasStageTurnUsageReport = false;
  }

  private async dispatchPromptAndWaitWithSteers<
    TFailure = unknown,
    TResult extends { stopReason: string; turnFailure?: TFailure | null } = {
      stopReason: string;
      turnFailure?: TFailure | null;
    },
  >(
    acc: TurnAccumulator,
    runtime: {
      sendPrompt(turnId: string, text: string, attachments?: AttachmentInput[]): Promise<TResult>;
    },
    turnId: string,
    promptText: string,
    attachments: AttachmentInput[] = [],
  ): Promise<TResult> {
    let res = await runtime.sendPrompt(turnId, promptText, attachments);
    while (acc.pendingSteerPromises.length > 0 && !acc.cancelled && !acc.finalized) {
      const batch = acc.pendingSteerPromises.splice(0, acc.pendingSteerPromises.length);
      const steerResults = await Promise.all(batch);
      const lastSteer = steerResults[steerResults.length - 1];
      if (lastSteer && !lastSteer.failed && lastSteer.stopReason) {
        res = {
          ...res,
          stopReason: lastSteer.stopReason,
        };
      }
    }
    return res;
  }

  private buildBackendModelsMap(cfg: AppConfig | null | undefined): Record<string, ModelOption[]> {
    const mergedBackends = mergeBackendConfigs(cfg?.agentBackends);
    const map: Record<string, ModelOption[]> = {};
    for (const backend of mergedBackends) {
      map[backend.id] = resolveBackendModelCatalog({
        backendId: backend.id,
        backendKind: backend.kind,
        agyModels: cfg?.cachedModels ?? [],
        cachedBackendModels: cfg?.cachedBackendModels,
        customModels: backend.customModels,
        learnedOptions: cfg?.learnedBackendModelOptions?.[backend.id],
      });
    }
    return map;
  }

  private recordLearnedBackendModelOptions(
    backendId: string,
    modelId: string | null | undefined,
    thoughtLevels: readonly ThoughtLevelOption[],
  ): void {
    const trimmedBackend = backendId.trim();
    const trimmedModel = typeof modelId === "string" ? modelId.trim() : "";
    if (!trimmedBackend || trimmedBackend === "antigravity" || !trimmedModel) return;
    if (thoughtLevels.length === 0) return;

    const currentLearned = this.cachedConfig?.learnedBackendModelOptions ?? {};
    const backendLearned = currentLearned[trimmedBackend] ?? {};
    const prevLevels = backendLearned[trimmedModel] ?? [];
    const prevSig = prevLevels.map((l) => `${l.value}:${l.label}`).join(",");
    const nextSig = thoughtLevels.map((l) => `${l.value}:${l.label}`).join(",");
    if (prevSig === nextSig) return;

    void this.updateConfig({
      learnedBackendModelOptions: {
        ...currentLearned,
        [trimmedBackend]: {
          ...backendLearned,
          [trimmedModel]: thoughtLevels.map((l) => ({ ...l })),
        },
      },
    }).catch(() => {});
  }

  private sanitizeSessionModelForBackend(
    rawModelId: string | null | undefined,
    sessionBackend: Pick<AgentBackendConfig, "id" | "kind"> | null | undefined,
    cfg: AppConfig | null | undefined,
  ): string | null {
    const trimmed = typeof rawModelId === "string" ? rawModelId.trim() : "";
    if (!trimmed) return null;
    const isAntigravityBackend = !sessionBackend || sessionBackend.kind === "antigravity";
    if (isAntigravityBackend || isCustomOrchestratorModel(trimmed)) {
      return trimmed;
    }
    const ownCatalog = resolveBackendModelCatalog({
      backendId: sessionBackend.id,
      backendKind: sessionBackend.kind,
      agyModels: cfg?.cachedModels ?? [],
      cachedBackendModels: cfg?.cachedBackendModels,
      customModels: (sessionBackend as AgentBackendConfig).customModels,
      learnedOptions: cfg?.learnedBackendModelOptions?.[sessionBackend.id],
    });
    if (ownCatalog.some((m) => m.id === trimmed)) {
      return trimmed;
    }
    if (
      isCloudOrchestratorModel(trimmed) ||
      Boolean(cfg?.cachedModels?.some((m) => m.id === trimmed))
    ) {
      return null;
    }
    return trimmed;
  }

  private resolveRealModelTarget(
    desiredModelId: string | null | undefined,
    desiredThoughtLevel: string | null | undefined,
    cfg: AppConfig,
    sessionId?: string | null,
    roleForBackground: "planner" | "executor" = "planner",
    sessionBackendId?: string | null,
  ): {
    modelId: string | null;
    thoughtLevel: string | null;
    isCustomOrch: boolean;
    orchestratorPair: EffectiveOrchestratorPair | null;
  } {
    if (!isCustomOrchestratorModel(desiredModelId)) {
      return {
        modelId: desiredModelId ?? null,
        thoughtLevel: desiredThoughtLevel ?? null,
        isCustomOrch: false,
        orchestratorPair: null,
      };
    }
    const sessionOverride = sessionId
      ? (cfg.sessionOrchestratorOverrides?.[sessionId] ?? null)
      : null;
    const mergedBackends = mergeBackendConfigs(cfg.agentBackends);
    const backendLabels: Record<string, string> = {};
    for (const item of mergedBackends) {
      backendLabels[item.id] = item.label;
    }
    const backendModels = this.buildBackendModelsMap(cfg);
    const pair = resolveEffectiveOrchestratorPair({
      settings: cfg.orchestratorSettings,
      sessionOverride,
      models: cfg.cachedModels,
      cliLabels: cfg.cachedCliModelLabels,
      sessionBackendId,
      backendLabels,
      backendModels,
    });
    if (!pair) {
      const fallbackStd = cfg.cachedModels.find((m) => !isAnyOrchestratorModel(m)) ?? null;
      return {
        modelId: fallbackStd?.id ?? null,
        thoughtLevel: roleForBackground === "executor" ? "low" : (desiredThoughtLevel ?? "high"),
        isCustomOrch: true,
        orchestratorPair: null,
      };
    }
    if (roleForBackground === "executor") {
      return {
        modelId: pair.executor.modelId,
        thoughtLevel: "low",
        isCustomOrch: true,
        orchestratorPair: pair,
      };
    }
    return {
      modelId: pair.planner.modelId,
      thoughtLevel: pair.planner.thoughtLevel,
      isCustomOrch: true,
      orchestratorPair: pair,
    };
  }

  handleOrchestratorHandoff(input: {
    sessionId: string;
    type: "exit_plan" | "enter_plan";
    payload: string;
  }): { ok: boolean; message: string } {
    const acc = this.activeTurns.get(input.sessionId);
    if (!acc?.orchestratorState) {
      return {
        ok: false,
        message:
          "Orchestrator handoff rejected: this session is not currently in an active Plan-and-Execute turn.",
      };
    }
    const st = acc.orchestratorState;
    if (input.type === "exit_plan") {
      if (st.phase !== "planning") {
        return {
          ok: false,
          message: "orchestrator_exit_plan can only be called during the Planner phase.",
        };
      }
      if (st.handoffCount >= MAX_ORCHESTRATOR_HANDOFFS) {
        return {
          ok: false,
          message:
            "Maximum Plan-and-Execute handoffs reached for this turn. Present your final response directly to the user.",
        };
      }
      st.pendingHandoff = { type: "exit_plan", plan: input.payload };
      return {
        ok: true,
        message:
          "Plan accepted. Stop immediately (call no more tools) so control hands off to the Executor model now.",
      };
    }
    if (st.phase !== "executing") {
      return {
        ok: false,
        message: "orchestrator_enter_plan can only be called during the Executor phase.",
      };
    }
    if (st.handoffCount >= MAX_ORCHESTRATOR_HANDOFFS - 1) {
      return {
        ok: false,
        message:
          "Maximum Plan-and-Execute handoffs reached for this turn. Summarize what is complete and any remaining blockers directly to the user.",
      };
    }
    st.pendingHandoff = { type: "enter_plan", reason: input.payload };
    return {
      ok: true,
      message:
        "Handback requested. Stop immediately (call no more tools) so control returns to the Planner model now.",
    };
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
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) {
        await this.host.call("config.set", { key, value });
      }
    }
    this.cachedConfig = null;
    if (patch.agyBinaryOverride !== undefined) {
      clearAgyBinaryCache();
    }
    if (patch.agyBinaryOverride !== undefined || patch.agentBackends !== undefined) {
      this.cachedBackendStatuses = null;
      this.cachedBackendStatusesAt = 0;
    }
    return await this.getConfig(true);
  }

  private get bridgesRootDir(): string {
    return path.join(this.userDataDir, "backend-bridges");
  }

  private get acpToolsRootDir(): string {
    return path.join(this.userDataDir, "acp-tools");
  }

  private resolveNonAgyBackendProfile(backendId: string): AgyProfile {
    const safeId = backendId.replace(/[^a-zA-Z0-9._-]/g, "_") || "custom";
    const base = path.join(this.userDataDir, "backends", safeId);
    return {
      geminiHome: base,
      acpDir: path.join(base, "acp"),
      tokenPath: path.join(base, "token.json"),
    };
  }

  private static readonly BACKEND_SECRET_MASK = "••••••••";
  private static readonly SENSITIVE_BACKEND_ENV_KEY_RE =
    /(key|token|secret|password|auth|credential)/i;

  private backendEnvSecretName(backendId: string, envKey: string): string {
    return `backend-env-${backendId}-${envKey}`;
  }

  private hydrateBackendEnv(backend: AgentBackendConfig): AgentBackendConfig {
    const rawEnv = backend.env ?? {};
    const hydrated: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawEnv)) {
      if (AgentBridge.SENSITIVE_BACKEND_ENV_KEY_RE.test(k)) {
        const stored = this.secrets.get(this.backendEnvSecretName(backend.id, k));
        if (stored !== null && stored !== "") {
          hydrated[k] = stored;
        } else if (v && v !== AgentBridge.BACKEND_SECRET_MASK) {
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

  private maskBackendEnv(env?: Record<string, string> | null): Record<string, string> {
    if (!env) return {};
    const masked: Record<string, string> = {};
    for (const [k, v] of Object.entries(env)) {
      if (AgentBridge.SENSITIVE_BACKEND_ENV_KEY_RE.test(k) && v) {
        masked[k] = AgentBridge.BACKEND_SECRET_MASK;
      } else {
        masked[k] = v;
      }
    }
    return masked;
  }

  private maskBackendStatus(status: AgentBackendStatus): AgentBackendStatus {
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

  private resolveBackendById(backendId: string, cfg: AppConfig): AgentBackendConfig {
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

  private getActiveTurnRuntime(sessionId: string): AcpSessionRuntime | undefined {
    const active = this.activeTurns.get(sessionId);
    const orch = active?.orchestratorState;
    if (orch) {
      const slotRuntime = orch.roleRuntimes.get(orch.activeBackendId);
      if (slotRuntime) return slotRuntime;
    }
    return this.pool.get(sessionId);
  }

  private async ensureOrchestratorRoleRuntime(params: {
    sessionId: string;
    sessionBackendId: string;
    targetBackend: AgentBackendConfig;
    cwd: string;
    additionalDirs: string[];
    mcpServers: AcpMcpServerInput[];
    systemPromptAppend: string | null;
    cfg: AppConfig;
    activeProfile: AuthProfile | null;
    resolvedAgyPath: string | null;
    effectiveWorkspacePath: string | null;
  }): Promise<AcpSessionRuntime> {
    const {
      sessionId,
      sessionBackendId,
      targetBackend,
      cwd,
      additionalDirs,
      mcpServers,
      systemPromptAppend,
      cfg,
      activeProfile,
      resolvedAgyPath,
      effectiveWorkspacePath,
    } = params;
    const isPrimary = targetBackend.id === sessionBackendId;
    const runtimeSlotId = isPrimary ? sessionId : `${sessionId}::orch::${targetBackend.id}`;
    const allowedRoots = effectiveWorkspacePath
      ? [effectiveWorkspacePath, ...additionalDirs]
      : [];

    if (targetBackend.kind === "antigravity") {
      const effectiveProfile = activeProfile ?? (await this.getActiveProfileRecord());
      if (!effectiveProfile) {
        throw new Error("Antigravity 后端需要有效的账号配置");
      }
      const effectiveAgyPath =
        resolvedAgyPath ??
        (() => {
          const resolved = resolveAgyBinary(targetBackend.command?.trim() || cfg.agyBinaryOverride);
          if (!resolved.found || !resolved.path) {
            throw new Error("未找到 agy 可执行文件，请先在 Settings 中配置 Antigravity CLI 路径。");
          }
          return resolved.path;
        })();
      const profileDir = this.resolveProfileDir(effectiveProfile.slug);
      this.ensureManagedAgentFilesCleaned(profileDir);
      const started = await this.pool.ensureStarted({
        sessionId,
        runtimeSlotId,
        cwd,
        additionalDirs,
        mcpServers,
        systemPromptAppend,
        backendId: targetBackend.id,
        backendKind: targetBackend.kind,
        binaryPath: effectiveAgyPath,
        profile: profileDir,
        authMethod: effectiveProfile.authMethod,
        apiKey: this.secrets.get(this.apiKeySecretName(effectiveProfile.slug)),
        vertexProject: effectiveProfile.vertexProject,
        vertexLocation: effectiveProfile.vertexLocation,
        vertexCredentialsPath: effectiveProfile.vertexCredentialsPath,
        networkProxy: cfg.networkProxy,
        includeDefaultCustomizations: true,
        resumeAcpSessionId: null,
        projectStandbyKey: null,
        callbacks: this.makeCallbacks(allowedRoots, {
          backendId: targetBackend.id,
          backendKind: targetBackend.kind,
          isAuxiliarySlot: !isPrimary,
        }),
      });
      return started.runtime;
    }

    const spawnOverride = resolveBackendSpawnSpec(targetBackend, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
    });
    const started = await this.runtimeCoordinator.withForegroundStartup(targetBackend.id, () =>
      this.pool.ensureStarted({
        sessionId,
        runtimeSlotId,
        cwd,
        additionalDirs,
        mcpServers,
        systemPromptAppend,
        backendId: targetBackend.id,
        backendKind: targetBackend.kind,
        spawnOverride,
        binaryPath: spawnOverride.command,
        profile: this.resolveNonAgyBackendProfile(targetBackend.id),
        authMethod: "oauth-personal",
        networkProxy: cfg.networkProxy,
        includeDefaultCustomizations: false,
        resumeAcpSessionId: null,
        projectStandbyKey: null,
        callbacks: this.makeCallbacks(allowedRoots, {
          backendId: targetBackend.id,
          backendKind: targetBackend.kind,
          isAuxiliarySlot: !isPrimary,
        }),
      }),
    );
    return started.runtime;
  }

  async resolveSessionBackendConfig(
    session?: Pick<Session, "backendId"> | null,
    cfgOverride?: AppConfig,
  ): Promise<AgentBackendConfig> {
    const cfg = cfgOverride ?? (await this.getConfig());
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const targetId = session?.backendId?.trim() || cfg.defaultBackendId?.trim() || "antigravity";
    const selected =
      merged.find((item) => item.id === targetId) ??
      merged.find((item) => item.id === "antigravity") ?? {
        ...BUILTIN_AGENT_BACKENDS[0]!,
      };
    return this.hydrateBackendEnv(selected);
  }

  async listBackends(): Promise<AgentBackendStatus[]> {
    if (
      this.cachedBackendStatuses &&
      Date.now() - this.cachedBackendStatusesAt < BACKEND_PROBE_CACHE_TTL_MS
    ) {
      return this.cachedBackendStatuses.map((item) => this.maskBackendStatus(item));
    }
    const cfg = await this.getConfig();
    const hydratedBackends = Array.isArray(cfg.agentBackends)
      ? cfg.agentBackends.map((b) => this.hydrateBackendEnv(b))
      : cfg.agentBackends;
    const statuses = (
      await probeAllBackends(hydratedBackends, {
        agyBinaryOverride: cfg.agyBinaryOverride,
        bridgesRootDir: this.bridgesRootDir,
        acpToolsRootDir: this.acpToolsRootDir,
        networkProxy: cfg.networkProxy,
      })
    ).map((item) => this.maskBackendStatus(item));
    this.cachedBackendStatuses = statuses;
    this.cachedBackendStatusesAt = Date.now();
    return statuses.map((item) => this.maskBackendStatus(item));
  }

  async probeBackends(id?: string): Promise<AgentBackendStatus[]> {
    const cfg = await this.getConfig();
    const hydratedBackends = Array.isArray(cfg.agentBackends)
      ? cfg.agentBackends.map((b) => this.hydrateBackendEnv(b))
      : cfg.agentBackends;
    const targetId = id?.trim();
    if (!targetId) {
      const statuses = (
        await probeAllBackends(hydratedBackends, {
          agyBinaryOverride: cfg.agyBinaryOverride,
          bridgesRootDir: this.bridgesRootDir,
          acpToolsRootDir: this.acpToolsRootDir,
          networkProxy: cfg.networkProxy,
          forceSpawn: true,
        })
      ).map((item) => this.maskBackendStatus(item));
      this.cachedBackendStatuses = statuses;
      this.cachedBackendStatusesAt = Date.now();
      return statuses.map((item) => this.maskBackendStatus(item));
    }

    const merged = mergeBackendConfigs(hydratedBackends);
    const target = merged.find((item) => item.id === targetId);
    if (!target) {
      const statuses = (
        await probeAllBackends(hydratedBackends, {
          agyBinaryOverride: cfg.agyBinaryOverride,
          bridgesRootDir: this.bridgesRootDir,
          acpToolsRootDir: this.acpToolsRootDir,
          networkProxy: cfg.networkProxy,
          forceSpawn: true,
        })
      ).map((item) => this.maskBackendStatus(item));
      this.cachedBackendStatuses = statuses;
      this.cachedBackendStatusesAt = Date.now();
      return statuses.map((item) => this.maskBackendStatus(item));
    }

    const singleStatus = this.maskBackendStatus(
      await probeBackendStatus(target, {
        agyBinaryOverride: cfg.agyBinaryOverride,
        bridgesRootDir: this.bridgesRootDir,
        acpToolsRootDir: this.acpToolsRootDir,
        networkProxy: cfg.networkProxy,
        forceSpawn: true,
      }),
    );

    if (this.cachedBackendStatuses && this.cachedBackendStatuses.length > 0) {
      const next = this.cachedBackendStatuses.map((item) =>
        item.id === targetId ? singleStatus : item,
      );
      if (!next.some((item) => item.id === targetId)) {
        next.push(singleStatus);
      }
      this.cachedBackendStatuses = next;
      this.cachedBackendStatusesAt = Date.now();
      return next.map((item) => this.maskBackendStatus(item));
    }

    const all = (
      await probeAllBackends(hydratedBackends, {
        agyBinaryOverride: cfg.agyBinaryOverride,
        bridgesRootDir: this.bridgesRootDir,
        acpToolsRootDir: this.acpToolsRootDir,
        networkProxy: cfg.networkProxy,
      })
    ).map((item) => this.maskBackendStatus(item));
    const next = all.map((item) => (item.id === targetId ? singleStatus : item));
    this.cachedBackendStatuses = next;
    this.cachedBackendStatusesAt = Date.now();
    return next.map((item) => this.maskBackendStatus(item));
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

    const cfg = await this.getConfig();
    const existing = Array.isArray(cfg.agentBackends) ? [...cfg.agentBackends] : [];
    const prevBackend = existing.find((item) => item.id === trimmedId) ?? builtinPreset;

    const persistedEnv: Record<string, string> = {};
    const nextSensitiveKeys = new Set<string>();
    let hasNewOrUpdatedSecret = false;
    for (const [k, v] of Object.entries(sanitizedEnv)) {
      if (AgentBridge.SENSITIVE_BACKEND_ENV_KEY_RE.test(k)) {
        nextSensitiveKeys.add(k);
        const secretKey = this.backendEnvSecretName(trimmedId, k);
        if (v === AgentBridge.BACKEND_SECRET_MASK) {
          // Preserve existing secret in SecretStore when renderer sends back mask placeholder
          if (this.secrets.has(secretKey)) {
            persistedEnv[k] = AgentBridge.BACKEND_SECRET_MASK;
          }
        } else if (v.trim()) {
          this.secrets.set(secretKey, v, { preserveWhitespace: true });
          persistedEnv[k] = AgentBridge.BACKEND_SECRET_MASK;
          hasNewOrUpdatedSecret = true;
        } else {
          this.secrets.delete(secretKey);
          hasNewOrUpdatedSecret = true;
        }
      } else {
        persistedEnv[k] = v;
      }
    }

    // Delete secrets for sensitive env keys that were removed from this backend
    if (prevBackend?.env) {
      for (const prevKey of Object.keys(prevBackend.env)) {
        if (AgentBridge.SENSITIVE_BACKEND_ENV_KEY_RE.test(prevKey) && !nextSensitiveKeys.has(prevKey)) {
          this.secrets.delete(this.backendEnvSecretName(trimmedId, prevKey));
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
            customModels: config.customModels
              .map((m) => String(m).trim())
              .filter(Boolean),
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

    const prevCachedStatuses = this.cachedBackendStatuses;
    const prevCachedStatusesAt = this.cachedBackendStatusesAt;
    const updatedCfg = await this.updateConfig({ agentBackends: existing });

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
          this.cachedBackendStatuses = prevCachedStatuses.map((b) =>
            b.id === parsed.id ? liveUpdated : b,
          );
          this.cachedBackendStatusesAt = prevCachedStatusesAt;
          return this.maskBackendStatus(liveUpdated);
        }
      }
      const effective =
        mergeBackendConfigs(updatedCfg.agentBackends).find((b) => b.id === parsed.id) ?? parsed;
      const probed = await probeBackendStatus(this.hydrateBackendEnv(effective), {
        agyBinaryOverride: updatedCfg.agyBinaryOverride,
        bridgesRootDir: this.bridgesRootDir,
        acpToolsRootDir: this.acpToolsRootDir,
        networkProxy: updatedCfg.networkProxy,
      });
      return this.maskBackendStatus(probed);
    }

    this.cachedBackendStatuses = null;
    if (parsed.id === "antigravity" || parsed.kind === "antigravity") {
      clearAgyBinaryCache();
    }
    await this.invalidateRuntimes({ backendId: parsed.id });

    const effective = mergeBackendConfigs(updatedCfg.agentBackends).find((b) => b.id === parsed.id) ?? parsed;
    const probed = await probeBackendStatus(this.hydrateBackendEnv(effective), {
      agyBinaryOverride: updatedCfg.agyBinaryOverride,
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
      networkProxy: updatedCfg.networkProxy,
    });
    return this.maskBackendStatus(probed);
  }

  async installBackendBridge(backendId: string): Promise<{
    status: AgentBackendStatus;
    installedPath: string;
  }> {
    const targetId = typeof backendId === "string" ? backendId.trim() : "";
    if (!targetId) {
      throw new Error("Backend id is required.");
    }
    const cfg = await this.getConfig();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const rawTarget = merged.find((item) => item.id === targetId);
    if (!rawTarget) {
      throw new Error(`未找到目标 ACP 后端: ${targetId}`);
    }
    const target = this.hydrateBackendEnv(rawTarget);
    const { installedPath } = await installManagedBackendBridge(
      target.kind,
      this.bridgesRootDir,
      { networkProxy: cfg.networkProxy },
    );
    this.cachedBackendStatuses = null;
    await this.invalidateRuntimes({ backendId: targetId });
    const probed = await probeBackendStatus(target, {
      agyBinaryOverride: cfg.agyBinaryOverride,
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
      networkProxy: cfg.networkProxy,
      forceSpawn: true,
    });
    return {
      status: this.maskBackendStatus(probed),
      installedPath,
    };
  }

  async searchAcpRegistry(query?: string): Promise<{
    agents: AcpRegistryAgentSummary[];
    registryVersion: string | null;
  }> {
    const catalog = await fetchOfficialAcpRegistry({
      toolsRootDir: this.acpToolsRootDir,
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
      const receipt = readInstalledRegistryReceipt(agent.id, this.acpToolsRootDir);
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
      toolsRootDir: this.acpToolsRootDir,
    });
    const entry = catalog.agents.find((a) => a.id === input.agentId?.trim());
    if (!entry) {
      throw new Error(`未在官方 ACP Registry 中找到 Agent: ${String(input.agentId)}`);
    }
    const cfg = await this.getConfig();
    if (isOfficialAntigravityRegistryId(entry.id)) {
      const nativeAgy = resolveAgyBinary(cfg.agyBinaryOverride);
      const mergedBackends = mergeBackendConfigs(cfg.agentBackends);
      const builtinAntigravity =
        mergedBackends.find((b) => b.id === "antigravity") ??
        BUILTIN_AGENT_BACKENDS.find((b) => b.id === "antigravity")!;

      if (nativeAgy.found && nativeAgy.path) {
        const probedBuiltin = await probeBackendStatus(
          this.hydrateBackendEnv(builtinAntigravity),
          {
            agyBinaryOverride: cfg.agyBinaryOverride,
            bridgesRootDir: this.bridgesRootDir,
            acpToolsRootDir: this.acpToolsRootDir,
            networkProxy: cfg.networkProxy,
          },
        );
        this.emitEvent({ type: "backends_updated" });
        return {
          status: this.maskBackendStatus(probedBuiltin),
          installedPath: nativeAgy.path,
        };
      }

      const receipt = await installRegistryAgentPackage({
        agent: entry,
        preference: input.distribution ?? "auto",
        toolsRootDir: this.acpToolsRootDir,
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
      this.emitEvent({ type: "backends_updated" });
      return {
        status,
        installedPath: receipt.executablePath,
      };
    }

    const receipt = await installRegistryAgentPackage({
      agent: entry,
      preference: input.distribution ?? "auto",
      toolsRootDir: this.acpToolsRootDir,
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
    this.emitEvent({ type: "backends_updated" });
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
    const cfg = await this.getConfig();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const target = merged.find((b) => b.id === targetId);
    const registryAgentId = target?.registryAgentId?.trim() || targetId;
    try {
      uninstallRegistryAgentFiles(registryAgentId, this.acpToolsRootDir);
    } catch {
      // ignore if not a valid registry agent id
    }
    if (target && !target.builtin) {
      await this.removeBackend(targetId);
    } else {
      this.cachedBackendStatuses = null;
      await this.invalidateRuntimes();
    }
    this.emitEvent({ type: "backends_updated" });
    return { ok: true };
  }

  private emitBackendAuthFlow(
    state: Omit<BackendAuthFlowState, "commandHint" | "availableMethods" | "acceptsAuthCode"> & {
      commandHint?: string | null;
      availableMethods?: AcpAuthMethod[];
      acceptsAuthCode?: boolean;
    },
    attemptId?: string,
  ): BackendAuthFlowState {
    const normalized: BackendAuthFlowState = {
      ...state,
      commandHint: state.commandHint ?? null,
      acceptsAuthCode: state.acceptsAuthCode ?? false,
      availableMethods:
        state.availableMethods ?? this.backendAuthMeta.get(state.backendId)?.authMethods ?? [],
    };
    const existing = this.authFlowsByBackend.get(state.backendId);
    if (existing) {
      if (attemptId) {
        existing.attemptId = attemptId;
      }
      existing.state = normalized;
    } else {
      this.authFlowsByBackend.set(state.backendId, {
        attemptId: attemptId ?? crypto.randomUUID(),
        state: normalized,
      });
    }
    this.emitEvent({ type: "backend_auth_updated", state: normalized });
    return normalized;
  }

  private async cleanupBackendAuthFlow(backendId: string): Promise<void> {
    const active = this.authFlowsByBackend.get(backendId);
    if (!active) return;
    active.unsubTerminalExit?.();
    active.unsubTerminalExit = undefined;
    if (active.pendingUrlPrompt) {
      active.pendingUrlPrompt.resolve({ action: "decline" });
      active.pendingUrlPrompt = undefined;
    }
    if (active.authChild) {
      const child = active.authChild;
      active.authChild = undefined;
      if (child.pid) {
        await killProcessTree(child.pid).catch(() => {});
      }
    }
    if (active.host) {
      await active.host.stop().catch(() => {});
      active.host = undefined;
    }
  }

  private augmentBuiltinEnvAuthMethods(
    kind: AgentBackendKind,
    methods: AcpAuthMethod[],
  ): AcpAuthMethod[] {
    if (methods.some((m) => m.type === "env_var")) {
      return methods;
    }
    const envVarName =
      kind === "claude-code"
        ? "ANTHROPIC_API_KEY"
        : kind === "codex"
          ? "OPENAI_API_KEY"
          : kind === "gemini-cli"
            ? "GEMINI_API_KEY"
            : null;
    if (!envVarName) {
      return methods;
    }
    return [
      ...methods,
      {
        id: "__agy_env_api_key__",
        name: "API Key 密钥配置",
        description: `直接配置加密存储的 ${envVarName} 环境变量`,
        type: "env_var",
        envVarNames: [envVarName],
        link:
          kind === "claude-code"
            ? "https://console.anthropic.com/settings/keys"
            : kind === "codex"
              ? "https://platform.openai.com/api-keys"
              : "https://aistudio.google.com/app/apikey",
      },
    ];
  }

  private isBackgroundCliBrowserOAuthMethod(method?: AcpAuthMethod | null): boolean {
    if (!method || method.type !== "terminal" || !Array.isArray(method.args)) {
      return false;
    }
    const lowerArgs = method.args.map((a) => a.trim().toLowerCase());
    return lowerArgs.includes("auth") && lowerArgs.includes("login");
  }

  private buildCleanAuthChildEnv(extraEnv: Record<string, string>): Record<string, string> {
    const childEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue;
      const upper = k.toUpperCase();
      if (
        upper === "ELECTRON_RUN_AS_NODE" ||
        upper === "CHROME_CRASHPAD_PIPE_NAME" ||
        upper === "NO_BROWSER" ||
        upper === "SSH_CONNECTION" ||
        upper === "SSH_CLIENT" ||
        upper === "SSH_TTY" ||
        upper === "CLAUDE_CODE_REMOTE" ||
        upper === "CLAUDECODE" ||
        upper === "CLAUDE_CODE_ENTRYPOINT"
      ) {
        continue;
      }
      childEnv[k] = v;
    }
    for (const [k, v] of Object.entries(extraEnv)) {
      childEnv[k] = v;
    }
    return childEnv;
  }

  private launchBackgroundCliOAuthProcess(opts: {
    backendId: string;
    attemptId: string;
    cwd: string;
    env: Record<string, string>;
    command: string;
    args: string[];
    displayCommand: string;
    methodId: string;
    availableMethods: AcpAuthMethod[];
    link: string | null;
  }): { started: boolean; pid?: number } {
    const childEnv = this.buildCleanAuthChildEnv(opts.env);
    const spawnSpec = resolveAgySpawnSpec(opts.command, opts.args);
    const child = spawn(spawnSpec.command, spawnSpec.args, {
      cwd: opts.cwd,
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: Boolean(spawnSpec.windowsVerbatimArguments),
    });

    const entry = this.authFlowsByBackend.get(opts.backendId);
    if (entry && entry.attemptId === opts.attemptId) {
      entry.authChild = child;
    }

    let outputTail = "";
    let lastCapturedUrl: string | null = null;
    const handleOutputChunk = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (!text) return;
      outputTail = (outputTail + text).slice(-8192);
      const active = this.authFlowsByBackend.get(opts.backendId);
      if (!active || active.attemptId !== opts.attemptId || active.state.phase === "cancelled") {
        return;
      }
      const urls = text.match(/https?:\/\/[^\s"'<>)\]`]+/g) ?? [];
      let nextUrl = lastCapturedUrl;
      for (const candidate of urls) {
        const cleaned = candidate.replace(/[.,;!?]+$/, "");
        const validated = validateElicitationUrl(cleaned);
        if (validated) {
          nextUrl = validated;
        }
      }
      const mentionsCodePrompt = /paste\s+code/i.test(text);
      if ((nextUrl && nextUrl !== lastCapturedUrl) || (mentionsCodePrompt && !active.state.acceptsAuthCode)) {
        lastCapturedUrl = nextUrl;
        this.emitBackendAuthFlow({
          ...active.state,
          phase: "waiting",
          flowId: opts.methodId,
          methodId: opts.methodId,
          authUrl: nextUrl,
          acceptsAuthCode: true,
          commandHint: opts.displayCommand,
          availableMethods: opts.availableMethods,
          link: opts.link,
          message:
            "已在系统浏览器打开授权页面；若未自动跳转可点击「打开浏览器」，或粘贴授权码完成登录。",
        });
      }
    };

    child.stdout?.on("data", handleOutputChunk);
    child.stderr?.on("data", handleOutputChunk);

    child.once("error", (err) => {
      const active = this.authFlowsByBackend.get(opts.backendId);
      if (active?.authChild === child) {
        active.authChild = undefined;
      }
      if (!active || active.attemptId !== opts.attemptId || active.state.phase === "cancelled") {
        return;
      }
      this.emitBackendAuthFlow({
        backendId: opts.backendId,
        phase: "failed",
        flowId: opts.methodId,
        methodId: opts.methodId,
        authUrl: null,
        terminalId: null,
        commandHint: opts.displayCommand,
        acceptsAuthCode: false,
        requiredEnvVars: [],
        availableMethods: opts.availableMethods,
        link: opts.link,
        message: `启动后台 OAuth 登录失败: ${err.message}`,
      });
    });

    child.once("exit", (code) => {
      const active = this.authFlowsByBackend.get(opts.backendId);
      if (active?.authChild === child) {
        active.authChild = undefined;
      }
      if (!active || active.attemptId !== opts.attemptId || active.state.phase === "cancelled") {
        return;
      }
      if (code === 0) {
        void this.verifyBackendAuth(opts.backendId).catch(() => {});
        return;
      }
      const tailSummary = outputTail
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-3)
        .join(" | ");
      this.emitBackendAuthFlow({
        backendId: opts.backendId,
        phase: "failed",
        flowId: opts.methodId,
        methodId: opts.methodId,
        authUrl: lastCapturedUrl,
        terminalId: null,
        commandHint: opts.displayCommand,
        acceptsAuthCode: false,
        requiredEnvVars: [],
        availableMethods: opts.availableMethods,
        link: opts.link,
        message: tailSummary
          ? `CLI 登录退出 (code=${String(code)}): ${tailSummary}`
          : `CLI 登录退出 (code=${String(code)})，可尝试点击「打开终端登录」。`,
      });
    });

    return { started: true, pid: child.pid };
  }

  private launchExternalAuthCommandWindow(opts: {
    backendId: string;
    attemptId: string;
    label: string;
    cwd: string;
    env: Record<string, string>;
    command: string;
    args: string[];
    displayCommand: string;
  }): { started: boolean; pid?: number } {
    const childEnv = this.buildCleanAuthChildEnv(opts.env);

    if (process.platform === "win32") {
      childEnv.AGY_AUTH_EXE = opts.command;
      childEnv.AGY_AUTH_ARGS_JSON = JSON.stringify(opts.args);
      childEnv.AGY_AUTH_DISPLAY = opts.displayCommand;
      childEnv.AGY_AUTH_TITLE = opts.label;
      childEnv.AGY_AUTH_CWD = opts.cwd;
      const innerPsScript = [
        "$OutputEncoding = [System.Text.Encoding]::UTF8",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
        "try { $Host.UI.RawUI.WindowTitle = \"AGY Auth - $env:AGY_AUTH_TITLE\" } catch {}",
        "Write-Host \"=== AGY Desktop Auth: $env:AGY_AUTH_TITLE ===\" -ForegroundColor Cyan",
        "Write-Host \"> $env:AGY_AUTH_DISPLAY\" -ForegroundColor Yellow",
        "Write-Host \"Loading interactive login (may take a few seconds)...\" -ForegroundColor DarkGray",
        "$cmdArgs = @()",
        "if ($env:AGY_AUTH_ARGS_JSON) { $parsed = $env:AGY_AUTH_ARGS_JSON | ConvertFrom-Json; if ($parsed -is [System.Array]) { $cmdArgs = $parsed } elseif ($null -ne $parsed) { $cmdArgs = @($parsed) } }",
        "$code = 1",
        "try {",
        "  & $env:AGY_AUTH_EXE @cmdArgs",
        "  $code = if ($null -eq $LASTEXITCODE) { 0 } else { [int]$LASTEXITCODE }",
        "} catch {",
        "  Write-Host $_ -ForegroundColor Red",
        "  $code = 1",
        "}",
        "if ($code -ne 0) {",
        "  Write-Host \"`n[Auth exited with code $code] Press Enter to close...\" -ForegroundColor Red",
        "  Read-Host | Out-Null",
        "}",
        "exit $code",
      ].join("\n");
      childEnv.AGY_AUTH_INNER_B64 = Buffer.from(innerPsScript, "utf16le").toString("base64");
      const outerPsScript = [
        "$p = Start-Process -FilePath \"powershell.exe\" -ArgumentList @(\"-NoLogo\", \"-NoProfile\", \"-EncodedCommand\", $env:AGY_AUTH_INNER_B64) -WorkingDirectory $env:AGY_AUTH_CWD -WindowStyle Normal -Wait -PassThru",
        "if ($null -eq $p) { exit 1 }",
        "exit $p.ExitCode",
      ].join("\n");
      const outerEncoded = Buffer.from(outerPsScript, "utf16le").toString("base64");
      const child = spawn(
        "powershell.exe",
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-EncodedCommand",
          outerEncoded,
        ],
        {
          cwd: opts.cwd,
          env: childEnv,
          detached: false,
          stdio: "ignore",
          windowsHide: true,
        },
      );
      const entry = this.authFlowsByBackend.get(opts.backendId);
      if (entry && entry.attemptId === opts.attemptId) {
        entry.authChild = child;
      }
      child.once("error", () => {
        const active = this.authFlowsByBackend.get(opts.backendId);
        if (active?.authChild === child) {
          active.authChild = undefined;
        }
      });
      child.once("exit", (code) => {
        const active = this.authFlowsByBackend.get(opts.backendId);
        if (active?.authChild === child) {
          active.authChild = undefined;
        }
        if (!active || active.attemptId !== opts.attemptId || active.state.phase === "cancelled") {
          return;
        }
        if (code === 0) {
          void this.verifyBackendAuth(opts.backendId).catch(() => {});
        }
      });
      return { started: true, pid: child.pid };
    }

    if (process.platform === "darwin") {
      const esc = (val: string) => `'${val.replace(/'/g, "'\\''")}'`;
      const scriptPath = path.join(
        os.tmpdir(),
        `agy-auth-${crypto.randomBytes(6).toString("hex")}.command`,
      );
      const cmdLine = [opts.command, ...opts.args].map(esc).join(" ");
      const script = [
        "#!/bin/sh",
        `cd ${esc(opts.cwd)} || exit 1`,
        `printf '%s\\n' ${esc(`=== AGY Desktop Auth: ${opts.label} ===`)}`,
        `printf '%s\\n' ${esc(`> ${opts.displayCommand}`)}`,
        cmdLine,
        "code=$?",
        'if [ "$code" -ne 0 ]; then printf "\\n[Auth exited with code %s] Press Enter to close...\\n" "$code"; read _; fi',
        "exit $code",
      ].join("\n");
      fs.writeFileSync(scriptPath, `${script}\n`, { mode: 0o700 });
      const child = spawn("/usr/bin/open", ["-W", scriptPath], {
        cwd: opts.cwd,
        env: childEnv,
        stdio: "ignore",
      });
      const entry = this.authFlowsByBackend.get(opts.backendId);
      if (entry && entry.attemptId === opts.attemptId) {
        entry.authChild = child;
      }
      child.once("error", () => {
        const active = this.authFlowsByBackend.get(opts.backendId);
        if (active?.authChild === child) {
          active.authChild = undefined;
        }
      });
      child.once("exit", () => {
        const active = this.authFlowsByBackend.get(opts.backendId);
        if (active?.authChild === child) {
          active.authChild = undefined;
        }
        try {
          fs.unlinkSync(scriptPath);
        } catch {
          // ignore
        }
        if (!active || active.attemptId !== opts.attemptId || active.state.phase === "cancelled") {
          return;
        }
        void this.verifyBackendAuth(opts.backendId).catch(() => {});
      });
      return { started: true, pid: child.pid };
    }

    return { started: false };
  }

  async startBackendAuth(input: {
    backendId: string;
    methodId?: string | null;
    discoverOnly?: boolean;
    preferExternalTerminal?: boolean;
  }): Promise<BackendAuthFlowState> {
    const backendId = input.backendId?.trim();
    if (!backendId) {
      throw new Error("Backend id is required.");
    }
    await this.cleanupBackendAuthFlow(backendId);
    const attemptId = crypto.randomUUID();
    const startingState: BackendAuthFlowState = {
      backendId,
      phase: "starting",
      flowId: null,
      methodId: input.methodId ?? null,
      authUrl: null,
      terminalId: null,
      commandHint: null,
      acceptsAuthCode: false,
      requiredEnvVars: [],
      availableMethods: this.backendAuthMeta.get(backendId)?.authMethods ?? [],
      link: null,
      message: "正在初始化 ACP 鉴权能力探测...",
    };
    this.emitBackendAuthFlow(startingState, attemptId);

    const cfg = await this.getConfig();
    const target = this.resolveBackendById(backendId, cfg);
    const spawnOverride = resolveBackendSpawnSpec(target, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
    });

    const host = new AcpProcessHost({
      binaryPath: spawnOverride.command,
      profile: this.resolveNonAgyBackendProfile(target.id),
      authMethod: "oauth-personal",
      backendId: target.id,
      backendKind: target.kind,
      spawnOverride,
      skipInitialAuth: true,
      networkProxy: cfg.networkProxy,
      includeDefaultCustomizations: false,
      onUrlElicitation: async (req) => {
        const flowId = req.elicitationId || crypto.randomUUID();
        return await new Promise<{ action: "accept" | "decline" }>((resolve) => {
          const entry = this.authFlowsByBackend.get(backendId);
          if (!entry || entry.attemptId !== attemptId || entry.state.phase === "cancelled") {
            resolve({ action: "decline" });
            return;
          }
          entry.pendingUrlPrompt = { flowId, authUrl: req.url, resolve };
          this.emitBackendAuthFlow({
            backendId,
            phase: "waiting",
            flowId,
            methodId: entry.state.methodId,
            authUrl: req.url,
            terminalId: null,
            commandHint: null,
            requiredEnvVars: [],
            availableMethods: this.backendAuthMeta.get(backendId)?.authMethods ?? [],
            link: null,
            message: req.message || "请在浏览器中打开下方授权链接完成登录",
          });
        });
      },
    });

    const initialFlowEntry = this.authFlowsByBackend.get(backendId);
    if (initialFlowEntry && initialFlowEntry.attemptId === attemptId) {
      initialFlowEntry.host = host;
    }

    let readyTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const readyPromise = host.ensureReady();
      readyPromise.catch(() => {});
      await Promise.race([
        readyPromise,
        new Promise<never>((_, reject) => {
          readyTimer = setTimeout(
            () =>
              reject(
                new Error(
                  "ACP 鉴权初始化超时 (45s)，请检查 CLI 可执行文件、代理配置或单文件自解压冷启动耗时。",
                ),
              ),
            45_000,
          );
        }),
      ]);
    } catch (err) {
      await host.stop().catch(() => {});
      const cur = this.authFlowsByBackend.get(backendId);
      if (cur?.host === host) cur.host = undefined;
      if (cur && cur.attemptId === attemptId && cur.state.phase === "cancelled") {
        return cur.state;
      }
      return this.emitBackendAuthFlow({
        backendId,
        phase: "failed",
        flowId: null,
        methodId: null,
        authUrl: null,
        terminalId: null,
        commandHint: null,
        requiredEnvVars: [],
        link: null,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (readyTimer) clearTimeout(readyTimer);
    }

    const curAfterReady = this.authFlowsByBackend.get(backendId);
    if (!curAfterReady || curAfterReady.attemptId !== attemptId || curAfterReady.state.phase === "cancelled") {
      await host.stop().catch(() => {});
      return (
        curAfterReady?.state ?? {
          backendId,
          phase: "cancelled",
          flowId: null,
          methodId: null,
          authUrl: null,
          terminalId: null,
          commandHint: null,
          acceptsAuthCode: false,
          requiredEnvVars: [],
          availableMethods: [],
          link: null,
          message: "已取消鉴权",
        }
      );
    }

    const methods = this.augmentBuiltinEnvAuthMethods(target.kind, host.authMethods);
    this.backendAuthMeta.set(backendId, {
      authState: this.backendAuthMeta.get(backendId)?.authState ?? "unverified",
      authMethods: methods,
      canLogout: host.supportsLogout,
      agentVersion: host.agentVersion,
      nativeSessions: {
        canList: host.supportsListSessions,
        canLoad: host.supportsLoadSession,
        canResume: host.supportsResumeSession,
        canDelete: host.supportsDeleteSession,
      },
    });
    this.emitEvent({ type: "backends_updated" });

    const preferredId = input.methodId?.trim() || target.authMethodId?.trim() || null;
    const chosen =
      (preferredId ? methods.find((m) => m.id === preferredId) : undefined) ??
      methods.find((m) => m.type === "agent") ??
      methods.find((m) => m.type === "terminal") ??
      methods.find((m) => m.type === "env_var") ??
      methods[0];

    let logicalCmd: ReturnType<typeof resolveBackendLogicalCommand> | null = null;
    try {
      logicalCmd = resolveBackendLogicalCommand(target, {
        networkProxy: cfg.networkProxy,
        profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
        bridgesRootDir: this.bridgesRootDir,
        acpToolsRootDir: this.acpToolsRootDir,
      });
    } catch {
      logicalCmd = null;
    }

    const computeTerminalInvocation = (method?: AcpAuthMethod, fallbackHint?: string) => {
      if (!logicalCmd) return null;
      return buildTerminalAuthInvocation(
        logicalCmd,
        method?.args,
        method?.commandHint || fallbackHint || null,
      );
    };

    if (input.discoverOnly) {
      await host.stop().catch(() => {});
      if (chosen?.type === "env_var") {
        const requiredVars =
          chosen.envVarNames && chosen.envVarNames.length > 0 ? chosen.envVarNames : ["API_KEY"];
        return this.emitBackendAuthFlow({
          backendId,
          phase: "waiting",
          flowId: chosen.id,
          methodId: chosen.id,
          authUrl: null,
          terminalId: null,
          commandHint: null,
          requiredEnvVars: requiredVars,
          availableMethods: methods,
          link: chosen.link ?? null,
          message: chosen.description || "请填写并保存以下鉴权环境变量（将加密保存）",
        });
      }
      const authEnv = await this.prepareBackendAuthEnv(backendId);
      const previewInvocation =
        chosen?.type === "terminal" ? computeTerminalInvocation(chosen, authEnv.commandHint) : null;
      return this.emitBackendAuthFlow({
        backendId,
        phase: "idle",
        flowId: null,
        methodId: chosen?.id ?? null,
        authUrl: null,
        terminalId: null,
        commandHint: previewInvocation?.displayCommand ?? null,
        requiredEnvVars: [],
        availableMethods: methods,
        link: chosen?.link ?? null,
        message:
          chosen?.type === "terminal"
            ? "请选择鉴权方式，或点击下方「打开系统终端执行登录」完成登录。"
            : "请选择下方任一鉴权方式开始登录。",
      });
    }

    if (!chosen || chosen.type === "terminal") {
      await host.stop().catch(() => {});
      const authEnv = await this.prepareBackendAuthEnv(backendId);
      const invocation = computeTerminalInvocation(chosen, authEnv.commandHint);
      const mergedEnv = {
        ...(logicalCmd?.env ?? {}),
        ...authEnv.envOverrides,
        ...(chosen?.env ?? {}),
      };
      if (this.authTerminalLauncher) {
        const term = this.authTerminalLauncher.create({
          cwd: authEnv.cwd,
          title: `Auth: ${authEnv.label}`,
          env: mergedEnv,
        });
        const unsub = this.authTerminalLauncher.onExit((ev) => {
          if (ev.id !== term.id) return;
          unsub();
          const active = this.authFlowsByBackend.get(backendId);
          if (active) {
            active.unsubTerminalExit = undefined;
          }
          if (
            ev.exitCode === 0 &&
            active &&
            active.attemptId === attemptId &&
            active.state.phase !== "cancelled"
          ) {
            void this.verifyBackendAuth(backendId).catch(() => {});
          }
        });
        const entry = this.authFlowsByBackend.get(backendId);
        if (entry && entry.attemptId === attemptId) {
          entry.unsubTerminalExit = unsub;
        } else {
          unsub();
        }
        const cmdHint = invocation?.displayCommand ?? (authEnv.commandHint || null);
        return this.emitBackendAuthFlow({
          backendId,
          phase: "waiting",
          flowId: term.id,
          methodId: chosen?.id ?? "terminal",
          authUrl: null,
          terminalId: term.id,
          commandHint: cmdHint,
          requiredEnvVars: [],
          availableMethods: methods,
          link: chosen?.link ?? null,
          message: cmdHint
            ? `请在终端运行登录命令（${cmdHint}），完成后将自动验证或点击「立即验证」。`
            : "请在打开的终端中完成登录，完成后点击「立即验证」。",
        });
      }

      if (!invocation) {
        return this.emitBackendAuthFlow({
          backendId,
          phase: "failed",
          flowId: null,
          methodId: chosen?.id ?? "terminal",
          authUrl: null,
          terminalId: null,
          commandHint: null,
          requiredEnvVars: [],
          availableMethods: methods,
          link: chosen?.link ?? null,
          message: "未解析到可执行登录命令，请改用 API Key 密钥配置或在设置中指定 CLI 路径。",
        });
      }

      if (!input.preferExternalTerminal && this.isBackgroundCliBrowserOAuthMethod(chosen)) {
        const bgLaunch = this.launchBackgroundCliOAuthProcess({
          backendId,
          attemptId,
          cwd: authEnv.cwd,
          env: mergedEnv,
          command: invocation.command,
          args: invocation.args,
          displayCommand: invocation.displayCommand,
          methodId: chosen?.id ?? "terminal",
          availableMethods: methods,
          link: chosen?.link ?? null,
        });
        if (bgLaunch.started) {
          return this.emitBackendAuthFlow({
            backendId,
            phase: "waiting",
            flowId: chosen?.id ?? "terminal",
            methodId: chosen?.id ?? "terminal",
            authUrl: null,
            terminalId: null,
            commandHint: invocation.displayCommand,
            acceptsAuthCode: true,
            requiredEnvVars: [],
            availableMethods: methods,
            link: chosen?.link ?? null,
            message: "正在唤起系统浏览器进行账号授权...",
          });
        }
      }

      const externalLaunch = this.launchExternalAuthCommandWindow({
        backendId,
        attemptId,
        label: authEnv.label,
        cwd: authEnv.cwd,
        env: mergedEnv,
        command: invocation.command,
        args: invocation.args,
        displayCommand: invocation.displayCommand,
      });

      if (!externalLaunch.started) {
        return this.emitBackendAuthFlow({
          backendId,
          phase: "waiting",
          flowId: chosen?.id ?? "terminal",
          methodId: chosen?.id ?? "terminal",
          authUrl: null,
          terminalId: null,
          commandHint: invocation.displayCommand,
          requiredEnvVars: [],
          availableMethods: methods,
          link: chosen?.link ?? null,
          message: `请在系统终端执行：${invocation.displayCommand}，完成后点击「立即验证并同步模型」。`,
        });
      }

      return this.emitBackendAuthFlow({
        backendId,
        phase: "waiting",
        flowId: chosen?.id ?? "terminal",
        methodId: chosen?.id ?? "terminal",
        authUrl: null,
        terminalId: null,
        commandHint: invocation.displayCommand,
        requiredEnvVars: [],
        availableMethods: methods,
        link: chosen?.link ?? null,
        message: "已在系统终端窗口启动交互式登录，完成登录并关闭窗口后将自动验证并同步模型。",
      });
    }

    if (chosen.type === "env_var") {
      await host.stop().catch(() => {});
      const requiredVars =
        chosen.envVarNames && chosen.envVarNames.length > 0
          ? chosen.envVarNames
          : [
              target.kind === "claude-code"
                ? "ANTHROPIC_API_KEY"
                : target.kind === "codex"
                  ? "OPENAI_API_KEY"
                  : target.kind === "gemini-cli"
                    ? "GEMINI_API_KEY"
                    : "API_KEY",
            ];
      return this.emitBackendAuthFlow({
        backendId,
        phase: "waiting",
        flowId: chosen.id,
        methodId: chosen.id,
        authUrl: null,
        terminalId: null,
        commandHint: null,
        requiredEnvVars: requiredVars,
        availableMethods: methods,
        link: chosen.link ?? null,
        message: chosen.description || "请填写并保存以下鉴权环境变量（将加密保存）",
      });
    }

    // type === "agent"
    const flowEntry = this.authFlowsByBackend.get(backendId);
    if (flowEntry && flowEntry.attemptId === attemptId) {
      flowEntry.host = host;
    }
    this.emitBackendAuthFlow({
      backendId,
      phase: "waiting",
      flowId: chosen.id,
      methodId: chosen.id,
      authUrl: null,
      terminalId: null,
      commandHint: null,
      requiredEnvVars: [],
      availableMethods: methods,
      link: chosen.link ?? null,
      message: `正在执行 ACP 鉴权 (${chosen.name})...`,
    });

    void host
      .authenticate(chosen.id)
      .then(async () => {
        await host.stop().catch(() => {});
        const cur = this.authFlowsByBackend.get(backendId);
        if (cur?.host === host) cur.host = undefined;
        if (!cur || cur.attemptId !== attemptId || cur.state.phase === "cancelled") {
          return;
        }
        await this.verifyBackendAuth(backendId);
      })
      .catch(async (err) => {
        await host.stop().catch(() => {});
        const cur = this.authFlowsByBackend.get(backendId);
        if (cur?.host === host) cur.host = undefined;
        if (!cur || cur.attemptId !== attemptId || cur.state.phase === "cancelled") {
          return;
        }
        this.emitBackendAuthFlow({
          backendId,
          phase: "failed",
          flowId: chosen.id,
          methodId: chosen.id,
          authUrl: null,
          terminalId: null,
          commandHint: null,
          requiredEnvVars: [],
          availableMethods: methods,
          link: chosen.link ?? null,
          message: err instanceof Error ? err.message : String(err),
        });
      });

    return (
      this.authFlowsByBackend.get(backendId)?.state ?? {
        backendId,
        phase: "waiting",
        flowId: chosen.id,
        methodId: chosen.id,
        authUrl: null,
        terminalId: null,
        commandHint: null,
        acceptsAuthCode: false,
        requiredEnvVars: [],
        availableMethods: methods,
        link: chosen.link ?? null,
        message: `正在执行 ACP 鉴权 (${chosen.name})...`,
      }
    );
  }

  async respondBackendUrlAuth(input: {
    backendId: string;
    flowId: string;
    accept: boolean;
  }): Promise<BackendAuthFlowState> {
    const backendId = input.backendId.trim();
    const active = this.authFlowsByBackend.get(backendId);
    const pending = active?.pendingUrlPrompt;
    if (!active || !pending || pending.flowId !== input.flowId) {
      if (active?.state.authUrl) {
        if (!input.accept) {
          await this.cancelBackendAuth(backendId);
          return (
            this.authFlowsByBackend.get(backendId)?.state ?? {
              backendId,
              phase: "cancelled",
              flowId: null,
              methodId: null,
              authUrl: null,
              terminalId: null,
              commandHint: null,
              acceptsAuthCode: false,
              requiredEnvVars: [],
              availableMethods: [],
              link: null,
              message: "已取消浏览器授权",
            }
          );
        }
        const safeUrl = validateElicitationUrl(active.state.authUrl);
        if (safeUrl) {
          await shell.openExternal(safeUrl).catch(() => {});
        }
        return this.emitBackendAuthFlow({
          ...active.state,
          phase: "waiting",
          message: "已在浏览器打开授权页面，完成授权后将自动验证并同步模型。",
        });
      }
      return (
        active?.state ?? {
          backendId,
          phase: "idle",
          flowId: null,
          methodId: null,
          authUrl: null,
          terminalId: null,
          commandHint: null,
          acceptsAuthCode: false,
          requiredEnvVars: [],
          availableMethods: [],
          link: null,
          message: null,
        }
      );
    }
    if (input.accept) {
      const safeUrl = validateElicitationUrl(pending.authUrl);
      if (safeUrl) {
        await shell.openExternal(safeUrl).catch(() => {});
      }
    }
    active.pendingUrlPrompt = undefined;
    pending.resolve({ action: input.accept ? "accept" : "decline" });
    return this.emitBackendAuthFlow({
      ...active.state,
      phase: input.accept ? "verifying" : "cancelled",
      authUrl: null,
      message: input.accept ? "已打开浏览器授权，正在等待 Agent 验证完成..." : "已取消浏览器授权",
    });
  }

  async submitBackendAuthCode(input: {
    backendId: string;
    code: string;
  }): Promise<BackendAuthFlowState> {
    const backendId = input.backendId.trim();
    const cleanCode = input.code.replace(/[\r\n]+/g, "").trim();
    if (!cleanCode) {
      throw new Error("请输入有效的授权码。");
    }
    const active = this.authFlowsByBackend.get(backendId);
    if (!active?.authChild?.stdin || active.authChild.stdin.destroyed) {
      throw new Error("当前没有正在等待授权码的后台登录进程。");
    }
    await new Promise<void>((resolve, reject) => {
      active.authChild!.stdin!.write(`${cleanCode}\n`, "utf8", (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    return this.emitBackendAuthFlow({
      ...active.state,
      phase: "verifying",
      message: "已提交授权码，正在等待 CLI 完成令牌交换与验证...",
    });
  }

  async saveBackendAuthCredentials(input: {
    backendId: string;
    values: Record<string, string>;
  }): Promise<BackendAuthFlowState> {
    const backendId = input.backendId.trim();
    const cfg = await this.getConfig();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const target = merged.find((b) => b.id === backendId);
    if (!target) {
      throw new Error(`未找到目标 ACP 后端: ${backendId}`);
    }
    const nextEnv = { ...(target.env ?? {}) };
    for (const [k, v] of Object.entries(input.values ?? {})) {
      const key = k.trim();
      if (!key) continue;
      if (v.trim()) {
        nextEnv[key] = v.trim();
      }
    }
    await this.saveBackend({
      ...target,
      env: nextEnv,
    });
    return await this.verifyBackendAuth(backendId);
  }

  async verifyBackendAuth(backendId: string): Promise<BackendAuthFlowState> {
    const trimmed = backendId.trim();
    this.emitBackendAuthFlow({
      backendId: trimmed,
      phase: "verifying",
      flowId: null,
      methodId: null,
      authUrl: null,
      terminalId: null,
      requiredEnvVars: [],
      link: null,
      message: "正在验证会话连接并同步可用模型...",
    });
    try {
      await this.invalidateRuntimes({ backendId: trimmed });
      const res = await this.refreshBackendModels(trimmed, { force: true });
      const prevMeta = this.backendAuthMeta.get(trimmed);
      this.backendAuthMeta.set(trimmed, {
        authState: "ready",
        authMethods: prevMeta?.authMethods ?? [],
        canLogout: prevMeta?.canLogout ?? false,
        agentVersion: prevMeta?.agentVersion ?? null,
        nativeSessions: prevMeta?.nativeSessions,
      });
      this.emitEvent({ type: "backends_updated" });
      return this.emitBackendAuthFlow({
        backendId: trimmed,
        phase: "succeeded",
        flowId: null,
        methodId: null,
        authUrl: null,
        terminalId: null,
        requiredEnvVars: [],
        link: null,
        message:
          res.models.length > 0
            ? `鉴权验证成功，已同步 ${res.models.length} 个模型`
            : "鉴权验证成功",
      });
    } catch (err) {
      if (err instanceof AcpAuthenticationRequiredError) {
        const cfg = await this.getConfig().catch(() => null);
        const targetKind = cfg
          ? (mergeBackendConfigs(cfg.agentBackends).find((b) => b.id === trimmed)?.kind ?? "custom-acp")
          : "custom-acp";
        const prevMeta = this.backendAuthMeta.get(trimmed);
        this.backendAuthMeta.set(trimmed, {
          authState: "auth_required",
          authMethods: this.augmentBuiltinEnvAuthMethods(targetKind, err.authMethods),
          canLogout: prevMeta?.canLogout ?? false,
          agentVersion: prevMeta?.agentVersion ?? null,
          nativeSessions: prevMeta?.nativeSessions,
        });
        this.emitEvent({ type: "backends_updated" });
      }
      return this.emitBackendAuthFlow({
        backendId: trimmed,
        phase: "failed",
        flowId: null,
        methodId: null,
        authUrl: null,
        terminalId: null,
        requiredEnvVars: [],
        link: null,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async cancelBackendAuth(backendId: string): Promise<void> {
    const trimmed = backendId.trim();
    this.emitBackendAuthFlow({
      backendId: trimmed,
      phase: "cancelled",
      flowId: null,
      methodId: null,
      authUrl: null,
      terminalId: null,
      commandHint: null,
      requiredEnvVars: [],
      link: null,
      message: "已取消鉴权",
    });
    await this.cleanupBackendAuthFlow(trimmed);
  }

  async logoutBackend(backendId: string): Promise<{ ok: boolean; error?: string }> {
    const trimmed = backendId.trim();
    const cfg = await this.getConfig();
    const target = this.resolveBackendById(trimmed, cfg);
    const spawnOverride = resolveBackendSpawnSpec(target, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
    });
    const host = new AcpProcessHost({
      binaryPath: spawnOverride.command,
      profile: this.resolveNonAgyBackendProfile(target.id),
      authMethod: "oauth-personal",
      backendId: target.id,
      backendKind: target.kind,
      spawnOverride,
      skipInitialAuth: true,
      networkProxy: cfg.networkProxy,
      includeDefaultCustomizations: false,
    });
    try {
      await host.ensureReady();
      let ok = await host.logout();
      if (!ok && target.kind === "claude-code") {
        try {
          const logicalCmd = resolveBackendLogicalCommand(target, {
            networkProxy: cfg.networkProxy,
            profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
            bridgesRootDir: this.bridgesRootDir,
            acpToolsRootDir: this.acpToolsRootDir,
          });
          const logoutSpec = buildTerminalAuthInvocation(
            logicalCmd,
            ["--cli", "auth", "logout"],
            null,
          );
          if (logoutSpec) {
            const logoutSpawnSpec = resolveAgySpawnSpec(logoutSpec.command, logoutSpec.args);
            await new Promise<void>((resolve, reject) => {
              execFile(
                logoutSpawnSpec.command,
                logoutSpawnSpec.args,
                {
                  timeout: 10_000,
                  windowsHide: true,
                  windowsVerbatimArguments: Boolean(logoutSpawnSpec.windowsVerbatimArguments),
                  env: logicalCmd.env,
                },
                (err) => {
                  if (err) reject(err);
                  else resolve();
                },
              );
            });
            ok = true;
          }
        } catch {
          // ignore CLI fallback logout errors
        }
      }
      if (ok) {
        await this.invalidateRuntimes({ backendId: trimmed });
        this.cachedBackendStatuses = null;
        await this.cleanupBackendAuthFlow(trimmed);
        this.authFlowsByBackend.delete(trimmed);
      }
      const prevMeta = this.backendAuthMeta.get(trimmed);
      this.backendAuthMeta.set(trimmed, {
        authState: ok ? "auth_required" : (prevMeta?.authState ?? "unverified"),
        authMethods:
          host.authMethods.length > 0
            ? this.augmentBuiltinEnvAuthMethods(target.kind, host.authMethods)
            : (prevMeta?.authMethods ?? []),
        canLogout: host.supportsLogout,
        agentVersion: host.agentVersion,
        nativeSessions: {
          canList: host.supportsListSessions,
          canLoad: host.supportsLoadSession,
          canResume: host.supportsResumeSession,
          canDelete: host.supportsDeleteSession,
        },
      });
      if (ok) {
        this.officialQuotaByBackend.delete(backendId);
        this.claudeQuotaCooldownByBackend.delete(backendId);
        this.claudeQuotaTierByBackend.delete(backendId);
        if (cfg.cachedBackendOfficialQuotas && backendId in cfg.cachedBackendOfficialQuotas) {
          const nextQuotas = { ...cfg.cachedBackendOfficialQuotas };
          delete nextQuotas[backendId];
          void this.updateConfig({ cachedBackendOfficialQuotas: nextQuotas }).catch(() => {});
        }
      }
      this.emitEvent({ type: "backends_updated" });
      return ok ? { ok: true } : { ok: false, error: "当前后端不支持自动退出登录，请在其 CLI 终端内退出。" };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      await host.stop().catch(() => {});
    }
  }

  async removeBackend(id: string): Promise<{ ok: boolean }> {
    const targetId = typeof id === "string" ? id.trim() : "";
    if (!targetId) {
      throw new Error("Backend id is required.");
    }
    if (targetId === "antigravity") {
      throw new Error("Built-in antigravity backend cannot be removed.");
    }

    const cfg = await this.getConfig();
    const existing = Array.isArray(cfg.agentBackends) ? cfg.agentBackends : [];
    const targetBackend = existing.find((item) => item.id === targetId);
    if (targetBackend?.env) {
      for (const envKey of Object.keys(targetBackend.env)) {
        if (AgentBridge.SENSITIVE_BACKEND_ENV_KEY_RE.test(envKey)) {
          this.secrets.delete(this.backendEnvSecretName(targetId, envKey));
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
    await this.cleanupBackendAuthFlow(targetId);
    this.authFlowsByBackend.delete(targetId);
    this.backendAuthMeta.delete(targetId);
    this.officialQuotaByBackend.delete(targetId);
    this.claudeQuotaCooldownByBackend.delete(targetId);
    this.claudeQuotaTierByBackend.delete(targetId);
    await this.updateConfig(patch);
    this.cachedBackendStatuses = null;
    await this.invalidateRuntimes({ backendId: targetId });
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
    const cfg = await this.getConfig();
    const target = this.resolveBackendById(backendId, cfg);
    if (target.kind === "antigravity") {
      return { sessions: [], nextCursor: null };
    }
    const spawnOverride = resolveBackendSpawnSpec(target, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
    });
    const host = new AcpProcessHost({
      binaryPath: spawnOverride.command,
      profile: this.resolveNonAgyBackendProfile(target.id),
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
      this.backendAuthMeta.set(target.id, {
        authState: this.backendAuthMeta.get(target.id)?.authState ?? "ready",
        authMethods:
          host.authMethods.length > 0
            ? host.authMethods
            : (this.backendAuthMeta.get(target.id)?.authMethods ?? []),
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
      const localSessions = await this.host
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
    const existingList = await this.host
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
      const proj = await this.host
        .call("project.openOrCreate", { rootPath: input.cwd.trim() })
        .catch(() => null);
      if (proj) resolvedProjectId = proj.id;
    }
    const created = await this.host.call("session.create", {
      projectId: resolvedProjectId,
      title: input.title?.trim() || `Imported (${backendId})`,
      backendId,
    });
    const updated = await this.host.call("session.update", {
      id: created.id,
      acpSessionId: externalSessionId,
      titleSource: "user",
    });
    this.emitEvent({ type: "sessions_updated", sessionId: updated.id });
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
    const cfg = await this.getConfig();
    const target = this.resolveBackendById(backendId, cfg);
    if (target.kind === "antigravity") {
      return { ok: false, error: "Antigravity built-in sessions are managed locally." };
    }
    const spawnOverride = resolveBackendSpawnSpec(target, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
    });
    const host = new AcpProcessHost({
      binaryPath: spawnOverride.command,
      profile: this.resolveNonAgyBackendProfile(target.id),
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
    const cfg = await this.getConfig();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    if (!merged.some((item) => item.id === targetId)) {
      throw new Error(`Unknown ACP backend: ${targetId}`);
    }
    return await this.updateConfig({ defaultBackendId: targetId });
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
    if (this.isSessionRunning(sessionId) || this.startingTurnSessions.has(sessionId)) {
      throw new Error("当前会话正在运行中，请先停止当前轮次再切换后端");
    }

    const [session, cfg] = await Promise.all([
      this.host.call("session.get", { id: sessionId }),
      this.getConfig(),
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

    const currentEffective = await this.resolveSessionBackendConfig(session, cfg);
    if (currentEffective.id === target.id) {
      if (session.backendId === target.id) {
        return session;
      }
      const pinned = await this.host.call("session.update", {
        id: sessionId,
        backendId: target.id,
      });
      this.emitEvent({ type: "sessions_updated", sessionId });
      return pinned;
    }

    await this.pool.closeSession(sessionId);
    await this.pool.closeSessionSlotsByPrefix(`${sessionId}::orch::`).catch(() => {});
    this.staleRuntimeSessions.delete(sessionId);
    this.appliedSystemPromptBySession.delete(sessionId);
    this.appliedSubagentRosterBySession.delete(sessionId);
    this.appliedTurnDirectivesBySession.delete(sessionId);

    const updated = await this.host.call("session.update", {
      id: sessionId,
      backendId: target.id,
      acpSessionId: null,
      modelId: null,
      thoughtLevel: null,
    });
    this.emitEvent({ type: "sessions_updated", sessionId });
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
    const cfg = await this.getConfig();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const rawTarget = merged.find((item) => item.id === targetId);
    if (!rawTarget) {
      throw new Error(`Unknown ACP backend: ${targetId}`);
    }
    const target = this.hydrateBackendEnv(rawTarget);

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

    if (target.isolationMode === "shadow" || Boolean(target.shadowHomeDir?.trim())) {
      const shadow = materializeBackendShadowHome({
        backendId: target.id,
        kind: target.kind,
        baseProfilesRoot: path.join(this.userDataDir, "backend-profiles"),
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

  async getBinaryStatus(): Promise<AgyBinaryStatus> {
    const cfg = await this.getConfig();
    return await probeAgyBinaryStatus(cfg.agyBinaryOverride);
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const active = await this.getActiveProfileRecord();
    const profileDir = this.resolveProfileDir(active.slug);
    const hasApiKey = this.secrets.has(this.apiKeySecretName(active.slug));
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

  private recordAccountTier(profileSlug: string, tier: AcpAccountTier | null | undefined): void {
    if (!tier?.name.trim()) return;
    const multiple = tier.multiple ?? resolveAccountTierMultiple(tier);
    const normalizedTier: AcpAccountTier = { ...tier, multiple };
    const prev = this.accountTierByProfile.get(profileSlug);
    this.accountTierByProfile.set(profileSlug, normalizedTier);
    if (
      !prev ||
      prev.name !== normalizedTier.name ||
      prev.id !== normalizedTier.id ||
      (prev.multiple ?? null) !== (normalizedTier.multiple ?? null)
    ) {
      void this.updateConfig({
        cachedAccountTier: {
          name: normalizedTier.name,
          id: normalizedTier.id,
          multiple: normalizedTier.multiple ?? null,
          upgradeUri: normalizedTier.upgradeUri,
          profileSlug,
          updatedAt: Date.now(),
        },
      }).catch(() => {});
    }
  }

  private recordRateLimitHit(
    modelId: string | null | undefined,
    retryAttempt: number,
    message?: string,
    backendId = "antigravity",
  ): void {
    const normalizedModel = modelId?.trim() || "default";
    const normalizedBackend = backendId.trim() || "antigravity";
    const key = `${normalizedBackend}::${normalizedModel}`;
    const now = Date.now();
    this.rateLimitedModels.set(key, {
      modelId: normalizedModel,
      modelGroup: classifyModelGroup(normalizedModel),
      hitAt: now,
      expiresAt: now + RATE_LIMIT_COOLDOWN_MS,
      retryAttempt,
      message,
      backendId: normalizedBackend,
    });
  }

  private clearRateLimitForModel(modelId: string | null | undefined, backendId?: string): void {
    const normalizedModel = modelId?.trim() || "default";
    if (backendId?.trim()) {
      this.rateLimitedModels.delete(`${backendId.trim()}::${normalizedModel}`);
      return;
    }
    for (const key of Array.from(this.rateLimitedModels.keys())) {
      if (key === normalizedModel || key.endsWith(`::${normalizedModel}`)) {
        this.rateLimitedModels.delete(key);
      }
    }
  }

  private getActiveRateLimitedModels(backendId?: string): RateLimitNotice[] {
    const now = Date.now();
    const filterBackend = backendId?.trim() || null;
    const active: RateLimitNotice[] = [];
    for (const [key, notice] of this.rateLimitedModels.entries()) {
      if (notice.expiresAt <= now) {
        this.rateLimitedModels.delete(key);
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
      const cfg = await this.getConfig();
      const targetBackend = this.resolveBackendById(requestedBackendId, cfg);
      if (targetBackend.kind !== "antigravity") {
        return await this.fetchProviderBackendOfficialQuota(targetBackend, cfg, force);
      }
    }

    const [cfg, active, authStatus] = await Promise.all([
      this.getConfig(),
      this.getActiveProfileRecord(),
      this.getAuthStatus(),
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
    const existingInFlight = this.officialQuotaInFlight.get(slug);
    if (existingInFlight) {
      return await existingInFlight;
    }

    // Hydrate memory cache from persisted config so cold-start opens stay instant
    let memCached = this.officialQuotaByProfile.get(slug) ?? null;
    if (
      !memCached &&
      cfg.cachedOfficialQuota &&
      (!cfg.cachedOfficialQuota.profileSlug || cfg.cachedOfficialQuota.profileSlug === slug)
    ) {
      memCached = cfg.cachedOfficialQuota;
      this.officialQuotaByProfile.set(slug, memCached);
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

        const profileDir = this.resolveProfileDir(slug);
        const baseEnv = buildAgyEnv({
          profile: profileDir,
          tempDir: os.tmpdir(),
          authMethod: active.authMethod,
          apiKey: this.secrets.get(this.apiKeySecretName(slug)),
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

        this.officialQuotaByProfile.set(slug, snapshot);
        void this.updateConfig({ cachedOfficialQuota: snapshot }).catch(() => {});
        this.logger?.log(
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
        this.officialQuotaInFlight.delete(slug);
      }
    })();

    this.officialQuotaInFlight.set(slug, task);
    return await task;
  }

  async openOfficialCliUsage(): Promise<{ ok: boolean; command: string; error?: string }> {
    try {
      const [cfg, active] = await Promise.all([this.getConfig(), this.getActiveProfileRecord()]);
      const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
      if (!resolved.found || !resolved.path) {
        return {
          ok: false,
          command: "agy",
          error: "未找到 agy 可执行文件，请先在 Settings 中配置路径。",
        };
      }
      const profileDir = this.resolveProfileDir(active.slug);
      const baseEnv = buildAgyEnv({
        profile: profileDir,
        tempDir: os.tmpdir(),
        authMethod: active.authMethod,
        apiKey: this.secrets.get(this.apiKeySecretName(active.slug)),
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

  private async probeBackendQuotaCapability(
    hydrated: AgentBackendConfig,
    profilesRootDir: string,
  ) {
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
    const existingInFlight = this.officialQuotaInFlight.get(inflightKey);
    if (existingInFlight) {
      return await existingInFlight;
    }

    let memCached =
      this.officialQuotaByBackend.get(backendId) ??
      cfg.cachedBackendOfficialQuotas?.[backendId] ??
      null;
    if (memCached && !this.officialQuotaByBackend.has(backendId)) {
      this.officialQuotaByBackend.set(backendId, memCached);
    }

    const hydrated = this.hydrateBackendEnv(targetBackend);
    const profilesRootDir = path.join(this.userDataDir, "backend-profiles");
    const probe = await this.probeBackendQuotaCapability(hydrated, profilesRootDir);

    if (!probe.supportsOfficialQuota) {
      return {
        ok: false,
        snapshot: probe.authMode === "api-key" || probe.authMode === "unsupported" ? null : memCached,
        error:
          probe.notice ??
          `当前后端 (${targetBackend.label}) 暂不提供官方账号剩余百分比接口，以下展示本地 Token 统计。`,
      };
    }

    const now = Date.now();
    const cooldownUntil = this.claudeQuotaCooldownByBackend.get(backendId) ?? 0;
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
          this.claudeQuotaTierByBackend.set(backendId, fetched.tierName);
        }

        if (fetched.rateLimited) {
          const until =
            Date.now() +
            (fetched.retryAfterMs ??
              (probe.source === "claude-oauth"
                ? CLAUDE_QUOTA_CACHE_TTL_MS
                : DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS));
          this.claudeQuotaCooldownByBackend.set(backendId, until);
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

        this.officialQuotaByBackend.set(backendId, fetched.snapshot);
        const nextPersisted = {
          ...(cfg.cachedBackendOfficialQuotas ?? {}),
          [backendId]: fetched.snapshot,
        };
        void this.updateConfig({ cachedBackendOfficialQuotas: nextPersisted }).catch(() => {});
        this.logger?.log(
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
        this.officialQuotaInFlight.delete(inflightKey);
      }
    })();

    this.officialQuotaInFlight.set(inflightKey, task);
    return await task;
  }

  private emptyQuotaSummary(backendId: string): QuotaSummaryStats {
    const emptyWindow = (windowHours: number): QuotaWindowSummary => ({
      windowHours,
      inputTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      totalTokens: 0,
      turns: 0,
      estimatedCostUsd: 0,
      oldestTurnAt: null,
    });
    return {
      window5h: emptyWindow(5),
      window24h: emptyWindow(24),
      window7d: emptyWindow(168),
      byModelGroup: [],
      scopedBackendId: backendId,
    };
  }

  private async queryQuotaSummaryFromSqliteFallback(
    backendId: string,
  ): Promise<QuotaSummaryStats | null> {
    const dbPath = path.join(this.userDataDir, "data", "agy-desktop.sqlite");
    if (!fs.existsSync(dbPath)) {
      return null;
    }
    let db: {
      prepare: (sql: string) => { all: (...params: unknown[]) => Array<Record<string, unknown>> };
      close: () => void;
    } | null = null;
    try {
      const sqlite = (await import("node:sqlite")) as unknown as {
        DatabaseSync: new (
          filename: string,
          options?: { readOnly?: boolean; timeout?: number },
        ) => {
          prepare: (sql: string) => { all: (...params: unknown[]) => Array<Record<string, unknown>> };
          close: () => void;
        };
      };
      db = new sqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 1000 });
      const now = Date.now();
      const cutoff5h = now - 5 * 60 * 60 * 1000;
      const cutoff24h = now - 24 * 60 * 60 * 1000;
      const cutoff7d = now - 7 * 24 * 60 * 60 * 1000;

      const rows = db
        .prepare(
          `SELECT t.started_at AS startedAt,
                  t.input_tokens AS inputTokens,
                  t.output_tokens AS outputTokens,
                  t.thinking_tokens AS thinkingTokens,
                  COALESCE(s.model_id, 'default') AS modelId
           FROM turns t
           INNER JOIN sessions s ON s.id = t.session_id
           WHERE t.started_at >= ?
             AND COALESCE(NULLIF(TRIM(s.backend_id), ''), 'antigravity') = ?
           ORDER BY t.started_at ASC`,
        )
        .all(cutoff7d, backendId);

      const result = this.emptyQuotaSummary(backendId);
      const groupMap = new Map<string, QuotaModelGroupUsage>();
      const groupLabels: Record<string, string> = {
        gemini: "Gemini",
        claude: "Claude",
        gpt: "GPT / Codex",
        other: "Other",
      };

      const addToWindow = (
        win: QuotaWindowSummary,
        startedAt: number,
        inp: number,
        out: number,
        think: number,
      ) => {
        win.inputTokens += inp;
        win.outputTokens += out;
        win.thinkingTokens += think;
        win.totalTokens += inp + out + think;
        win.turns += 1;
        if (win.oldestTurnAt === null || startedAt < win.oldestTurnAt) {
          win.oldestTurnAt = startedAt;
        }
      };

      for (const row of rows) {
        const startedAt = Number(row.startedAt ?? 0);
        const inp = Number(row.inputTokens ?? 0);
        const out = Number(row.outputTokens ?? 0);
        const think = Number(row.thinkingTokens ?? 0);
        const modelId = typeof row.modelId === "string" ? row.modelId : "default";
        const tokens = inp + out + think;

        addToWindow(result.window7d, startedAt, inp, out, think);
        if (startedAt >= cutoff24h) addToWindow(result.window24h, startedAt, inp, out, think);
        if (startedAt >= cutoff5h) addToWindow(result.window5h, startedAt, inp, out, think);

        const group = classifyModelGroup(modelId);
        let entry = groupMap.get(group);
        if (!entry) {
          entry = {
            group,
            label: groupLabels[group] ?? "Other",
            tokens5h: 0,
            turns5h: 0,
            tokens24h: 0,
            turns24h: 0,
            tokens7d: 0,
            turns7d: 0,
            estimatedCost7dUsd: 0,
            lastUsedAt: null,
          };
          groupMap.set(group, entry);
        }
        entry.tokens7d += tokens;
        entry.turns7d += 1;
        if (startedAt >= cutoff24h) {
          entry.tokens24h += tokens;
          entry.turns24h += 1;
        }
        if (startedAt >= cutoff5h) {
          entry.tokens5h += tokens;
          entry.turns5h += 1;
        }
        if (entry.lastUsedAt === null || startedAt > entry.lastUsedAt) {
          entry.lastUsedAt = startedAt;
        }
      }

      result.byModelGroup = Array.from(groupMap.values()).sort(
        (a, b) => b.tokens5h - a.tokens5h || b.tokens7d - a.tokens7d,
      );
      return result;
    } catch {
      return null;
    } finally {
      try {
        db?.close();
      } catch {
        // ignore close error
      }
    }
  }

  private async queryQuotaSummaryForBackend(backendId: string): Promise<QuotaSummaryStats | null> {
    const normalized = backendId.trim() || "antigravity";
    const hostSummary = await this.host
      .call("stats.quotaSummary", { backendId: normalized })
      .catch(() => null);
    if (hostSummary && hostSummary.scopedBackendId === normalized) {
      return hostSummary;
    }
    const sqliteScoped = await this.queryQuotaSummaryFromSqliteFallback(normalized);
    if (sqliteScoped) {
      return sqliteScoped;
    }
    if (normalized === "antigravity") {
      return hostSummary;
    }
    return this.emptyQuotaSummary(normalized);
  }

  async getQuotaStatus(options?: { backendId?: string }): Promise<QuotaStatus> {
    const checkedAt = Date.now();
    const targetBackendId = options?.backendId?.trim() || "antigravity";
    try {
      const cfg = await this.getConfig().catch(() => null);

      if (targetBackendId !== "antigravity" && cfg) {
        const targetBackend = this.resolveBackendById(targetBackendId, cfg);
        if (targetBackend.kind !== "antigravity") {
          const hydrated = this.hydrateBackendEnv(targetBackend);
          const profilesRootDir = path.join(this.userDataDir, "backend-profiles");
          const [quotaSummary, probe] = await Promise.all([
            this.queryQuotaSummaryForBackend(targetBackend.id),
            this.probeBackendQuotaCapability(hydrated, profilesRootDir),
          ]);
          const authMeta = this.backendAuthMeta.get(targetBackend.id);
          const rateLimitedModels = this.getActiveRateLimitedModels(targetBackend.id);
          const persistedQuota = cfg?.cachedBackendOfficialQuotas?.[targetBackend.id] ?? null;
          const officialQuota =
            probe.authMode === "api-key" || probe.authMode === "unsupported"
              ? null
              : (this.officialQuotaByBackend.get(targetBackend.id) ?? persistedQuota);
          const cooldownUntil = this.claudeQuotaCooldownByBackend.get(targetBackend.id) ?? 0;
          const tierName =
            probe.tierName ?? this.claudeQuotaTierByBackend.get(targetBackend.id) ?? null;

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
        this.getAuthStatus(),
        this.queryQuotaSummaryForBackend("antigravity"),
      ]);

      const cachedTier =
        cfg?.cachedAccountTier &&
        (!cfg.cachedAccountTier.profileSlug ||
          cfg.cachedAccountTier.profileSlug === status.activeProfileSlug)
          ? cfg.cachedAccountTier
          : null;
      const tier = this.accountTierByProfile.get(status.activeProfileSlug) ?? cachedTier;
      const cachedOfficial =
        cfg?.cachedOfficialQuota &&
        (!cfg.cachedOfficialQuota.profileSlug ||
          cfg.cachedOfficialQuota.profileSlug === status.activeProfileSlug)
          ? cfg.cachedOfficialQuota
          : null;
      const officialQuota =
        this.officialQuotaByProfile.get(status.activeProfileSlug) ?? cachedOfficial;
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

  private async finalizeOAuthLogin(
    profileSlug: string,
    mode: "oauth-personal" | "oauth-business",
    syncedFromKeychain = false,
  ): Promise<void> {
    this.accountTierByProfile.delete(profileSlug);
    this.officialQuotaByProfile.delete(profileSlug);
    await this.invalidateRuntimes().catch(() => {});
    await this.updateConfig({
      authMethod: mode,
      cachedAccountTier: null,
      cachedOfficialQuota: null,
    }).catch(() => {});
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
    const cfg = await this.getConfig();
    const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
    if (!resolved.found || !resolved.path) {
      throw new Error("未找到 agy 可执行文件，请在设置中配置路径或先安装 Antigravity CLI。");
    }
    const active = await this.getActiveProfileRecord();
    await this.host.call("profile.update", { id: active.id, authMethod: mode });
    this.cachedActiveProfile = null;
    const profileDir = this.resolveProfileDir(active.slug);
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
    const active = await this.getActiveProfileRecord();
    const { encrypted } = this.secrets.set(this.apiKeySecretName(active.slug), apiKey);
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
    const active = await this.getActiveProfileRecord();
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

  private notifyUntrustedProjectHooks(
    sessionId: string,
    info: { projectPath: string; filePath: string; sha256: string },
  ): void {
    const dedupeKey = `${info.projectPath}::${info.sha256}`;
    if (this.notifiedUntrustedHooks.has(dedupeKey)) return;
    this.notifiedUntrustedHooks.add(dedupeKey);
    const isZh = (this.cachedConfig?.locale ?? "zh-CN") === "zh-CN";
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
    const active = await this.getActiveProfileRecord();
    const profileDir = this.resolveProfileDir(active.slug);
    this.accountTierByProfile.delete(active.slug);
    this.officialQuotaByProfile.delete(active.slug);
    await this.invalidateRuntimes();
    await this.authManager.logout(profileDir);
    cleanupCliQuotaHome(profileDir);
    this.secrets.delete(this.apiKeySecretName(active.slug));
    void this.updateConfig({ cachedAccountTier: null, cachedOfficialQuota: null }).catch(() => {});
    if (active.vertexProject || active.vertexLocation || active.vertexCredentialsPath) {
      await this.host.call("profile.update", {
        id: active.id,
        vertexProject: null,
        vertexLocation: null,
        vertexCredentialsPath: null,
      });
      this.cachedActiveProfile = null;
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
    this.cachedActiveProfile = null;
    if (target?.slug) {
      this.secrets.delete(this.apiKeySecretName(target.slug));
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
        const profileDir = this.resolveProfileDir(createdProfile.slug);
        const res = await snapshotKeychainTokenToProfile(profileDir);
        if (!res.ok) {
          await this.deleteProfile(createdProfile.id).catch(() => {});
          return { ok: false, email: res.email, error: res.error };
        }
        targetProfile = await this.host.call("profile.activate", { id: createdProfile.id });
        this.cachedActiveProfile = null;

        this.accountTierByProfile.delete(targetProfile.slug);
        this.officialQuotaByProfile.delete(targetProfile.slug);
        await this.invalidateRuntimes();
        void this.updateConfig({
          authMethod: "oauth-personal",
          cachedAccountTier: null,
          cachedOfficialQuota: null,
        }).catch(() => {});
        return { ok: true, email: res.email, profileId: targetProfile.id };
      }

      targetProfile = await this.getActiveProfileRecord();
      const profileDir = this.resolveProfileDir(targetProfile.slug);
      const res = await snapshotKeychainTokenToProfile(profileDir);
      if (!res.ok) {
        return { ok: false, email: res.email, error: res.error };
      }

      if (targetProfile.authMethod !== "oauth-personal") {
        targetProfile = await this.host.call("profile.update", {
          id: targetProfile.id,
          authMethod: "oauth-personal",
        });
        this.cachedActiveProfile = null;
      }

      this.accountTierByProfile.delete(targetProfile.slug);
      this.officialQuotaByProfile.delete(targetProfile.slug);
      await this.invalidateRuntimes();
      void this.updateConfig({
        authMethod: "oauth-personal",
        cachedAccountTier: null,
        cachedOfficialQuota: null,
      }).catch(() => {});
      return { ok: true, email: res.email, profileId: targetProfile.id };
    } catch (err) {
      return {
        ok: false,
        email: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async askSideChat(input: {
    sessionId: string;
    question: string;
    quote?: string | null;
    history?: Array<{ role: "user" | "assistant"; text: string }>;
    modelId?: string | null;
  }): Promise<{ ok: boolean; answer: string; modelId: string | null; error?: string }> {
    const question = input.question.trim();
    if (!question) {
      return { ok: false, answer: "", modelId: null, error: "追问内容不能为空。" };
    }
    try {
      const [session, cfg, blocks] = await Promise.all([
        this.host.call("session.get", { id: input.sessionId }).catch(() => null),
        this.getConfig().catch(() => null),
        this.host.call("transcript.list", { sessionId: input.sessionId }).catch(() => []),
      ]);
      const textBlocks = blocks
        .filter((b) => b.kind === "text" && (b.role === "user" || b.role === "assistant"))
        .slice(-12);
      const contextLines: string[] = [];
      let totalChars = 0;
      for (const b of textBlocks) {
        const raw =
          typeof (b.payload as Record<string, unknown>)?.text === "string"
            ? ((b.payload as Record<string, unknown>).text as string)
            : "";
        const cleaned = raw.trim().slice(0, 1200);
        if (!cleaned) continue;
        const line = `[${b.role === "user" ? "User" : "Assistant"}]: ${cleaned}`;
        if (totalChars + line.length > 10_000) break;
        contextLines.push(line);
        totalChars += line.length;
      }

      const historyLines = (input.history ?? [])
        .slice(-6)
        .filter((h) => h.text.trim().length > 0)
        .map(
          (h) =>
            `[Side-${h.role === "user" ? "User" : "Assistant"}]: ${h.text.trim().slice(0, 1000)}`,
        );

      const isZh = (cfg?.locale ?? "zh-CN") === "zh-CN";
      const promptParts = [
        isZh
          ? "你正在协助用户在「侧边追问（Side-Chat）」窗口解答临时疑问。请严格基于下方主会话上下文背景简洁、直接地回答用户问题；不要修改文件或尝试调用任何工具。"
          : "You are answering a quick side-chat question alongside the main session. Answer concisely and directly based on the main session context below without calling tools or modifying files.",
        session?.title ? `Session: ${session.title}` : "",
        contextLines.length > 0
          ? `<main_session_context>\n${contextLines.join("\n\n")}\n</main_session_context>`
          : "",
        historyLines.length > 0
          ? `<side_chat_history>\n${historyLines.join("\n")}\n</side_chat_history>`
          : "",
        input.quote?.trim()
          ? `<quoted_excerpt>\n${input.quote.trim().slice(0, 2000)}\n</quoted_excerpt>`
          : "",
        `<side_question>\n${question}\n</side_question>`,
      ].filter(Boolean);

      const sessionBackend = cfg
        ? await this.resolveSessionBackendConfig(session, cfg)
        : null;
      const isNonAgySession = Boolean(
        sessionBackend ? sessionBackend.kind !== "antigravity" : session?.backendId && session.backendId !== "antigravity",
      );
      const sanitizedSessionModelId = this.sanitizeSessionModelForBackend(
        session?.modelId,
        sessionBackend,
        cfg,
      );
      const res = await this.summarizeContextWithLlm({
        sessionId: input.sessionId,
        prompt: promptParts.join("\n\n"),
        desiredModelId:
          input.modelId ??
          sanitizedSessionModelId ??
          (isNonAgySession ? null : (cfg?.defaultModelId ?? null)),
        timeoutMs: 60_000,
        sessionPrefix: "__sidechat__",
        skipCustomHook: true,
      });

      return {
        ok: true,
        answer: res.summary.trim(),
        modelId: res.modelId,
      };
    } catch (err) {
      return {
        ok: false,
        answer: "",
        modelId: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async summarizeContextWithLlm(input: {
    sessionId: string;
    prompt: string;
    desiredModelId: string | null;
    timeoutMs?: number;
    sessionPrefix?: string;
    skipCustomHook?: boolean;
  }): Promise<{ summary: string; modelId: string | null }> {
    if (this.compactionSummarizer && !input.skipCustomHook) {
      return await this.compactionSummarizer({
        sessionId: input.sessionId,
        prompt: input.prompt,
        modelId: input.desiredModelId,
      });
    }

    const [cfg, session] = await Promise.all([
      this.getConfig(),
      this.host.call("session.get", { id: input.sessionId }).catch(() => null),
    ]);
    const sessionBackend = await this.resolveSessionBackendConfig(session, cfg);
    const sanitizedDesiredModel = this.sanitizeSessionModelForBackend(
      input.desiredModelId,
      sessionBackend,
      cfg,
    );
    const rawDesiredModelId =
      sanitizedDesiredModel ??
      (sessionBackend.kind === "antigravity" ? (cfg.defaultModelId ?? null) : null);
    const resolvedCompactionTarget = this.resolveRealModelTarget(
      rawDesiredModelId,
      "low",
      cfg,
      input.sessionId,
      "executor",
      sessionBackend.id,
    );

    let targetBackend = sessionBackend;
    const executorBackendId = resolvedCompactionTarget.orchestratorPair?.executor.backendId?.trim();
    if (executorBackendId && executorBackendId !== sessionBackend.id) {
      try {
        targetBackend = this.resolveBackendById(executorBackendId, cfg);
      } catch {
        targetBackend = sessionBackend;
      }
    }

    const prefix = input.sessionPrefix ?? "__compact__";
    const timeoutMs = input.timeoutMs ?? LLM_COMPACTION_TIMEOUT_MS;
    const compactSessionId = `${prefix}-${input.sessionId.slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}`;
    let compactAcpSessionId: string | null = null;
    let agProfileDir: AgyProfile | null = null;
    const textChunks: string[] = [];

    const compactionCallbacks = {
      onEvent: (event: AcpNormalizedEvent) => {
        if (event.type === "text_delta" && event.delta) {
          textChunks.push(event.delta);
        }
      },
      evaluatePermission: async () => ({
        decision: "deny" as const,
        toolKey: "compaction",
        reason: "Tools are disabled during context compaction",
      }),
      awaitUserPermission: async () => ({ decision: "deny" as const }),
      awaitUserAsk: async () => ({ optionIds: [] }),
      readWorkspaceTextFile: async () => {
        throw new Error("File access is disabled during context compaction");
      },
    };

    try {
      const { runtime, started } =
        targetBackend.kind === "antigravity"
          ? await (async () => {
              const active = await this.getActiveProfileRecord();
              const profileDir = this.resolveProfileDir(active.slug);
              agProfileDir = profileDir;
              const resolved = resolveAgyBinary(
                targetBackend.command?.trim() || cfg.agyBinaryOverride,
              );
              if (!resolved.found || !resolved.path) {
                throw new Error("agy binary not found for LLM compaction.");
              }
              return await this.pool.ensureStarted({
                sessionId: compactSessionId,
                cwd: os.tmpdir(),
                additionalDirs: [],
                mcpServers: [],
                backendId: targetBackend.id,
                backendKind: targetBackend.kind,
                binaryPath: resolved.path,
                profile: profileDir,
                authMethod: active.authMethod,
                apiKey: this.secrets.get(this.apiKeySecretName(active.slug)),
                vertexProject: active.vertexProject,
                vertexLocation: active.vertexLocation,
                vertexCredentialsPath: active.vertexCredentialsPath,
                networkProxy: cfg.networkProxy,
                // Match shared AcpProcessHost hostKey so compaction reuses the warm process (~50ms attach, 0 extra RAM)
                includeDefaultCustomizations: true,
                callbacks: compactionCallbacks,
              });
            })()
          : await (async () => {
              const spawnOverride = resolveBackendSpawnSpec(targetBackend, {
                networkProxy: cfg.networkProxy,
                profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
                bridgesRootDir: this.bridgesRootDir,
                acpToolsRootDir: this.acpToolsRootDir,
              });
              return await this.pool.ensureStarted({
                sessionId: compactSessionId,
                cwd: os.tmpdir(),
                additionalDirs: [],
                mcpServers: [],
                backendId: targetBackend.id,
                backendKind: targetBackend.kind,
                spawnOverride,
                binaryPath: spawnOverride.command,
                profile: this.resolveNonAgyBackendProfile(targetBackend.id),
                authMethod: "oauth-personal",
                networkProxy: cfg.networkProxy,
                includeDefaultCustomizations: false,
                callbacks: compactionCallbacks,
              });
            })();
      compactAcpSessionId = started?.acpSessionId ?? runtime.nativeSessionId ?? null;

      const targetModel = resolvedCompactionTarget.modelId;
      if (targetModel && targetModel !== runtime.currentModel) {
        await runtime.setModel(targetModel).catch(() => {});
      }

      const discoveredModels =
        runtime.availableModels.length > 0 ? runtime.availableModels : (started?.models ?? []);
      if (targetBackend.kind === "antigravity") {
        const modelCatalog =
          discoveredModels.length > 0
            ? mergeNormalizedModelCatalog(discoveredModels, cfg.cachedModels)
            : cfg.cachedModels.map(normalizeModelOption);
        const activeModelObj = modelCatalog.find(
          (m) => m.id === (runtime.currentModel ?? targetModel),
        );
        const isActiveOrch = isCloudOrchestratorModel(
          activeModelObj ?? runtime.currentModel ?? targetModel,
        );
        const fastThought = isActiveOrch
          ? null
          : (activeModelObj?.thoughtLevels.find((lvl) => /low|minimal|none|off/i.test(lvl.value))
              ?.value ??
            activeModelObj?.thoughtLevels[0]?.value ??
            "low");
        if (!isActiveOrch && fastThought && fastThought !== runtime.currentThought) {
          await runtime.setThoughtLevel(fastThought).catch(() => {});
        }
      } else if (discoveredModels.length > 0) {
        const activeModelObj = discoveredModels.find(
          (m) => m.id === (runtime.currentModel ?? targetModel),
        );
        if (activeModelObj && activeModelObj.thoughtLevels.length > 0) {
          const fastThought =
            activeModelObj.thoughtLevels.find((lvl) => /low|minimal|none|off/i.test(lvl.value))
              ?.value ?? activeModelObj.thoughtLevels[0]?.value;
          if (fastThought && fastThought !== runtime.currentThought) {
            await runtime.setThoughtLevel(fastThought).catch(() => {});
          }
        }
      }

      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          void runtime.cancel().catch(() => {});
          reject(new Error(`Isolated LLM prompt (${prefix}) timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      });

      const promptRes = await Promise.race([
        runtime.sendPrompt(`${prefix}-${crypto.randomUUID().slice(0, 8)}`, input.prompt, []),
        timeoutPromise,
      ]).finally(() => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      });

      if (promptRes.turnFailure) {
        throw new Error(promptRes.turnFailure.message || "LLM compaction turn failed");
      }

      return {
        summary: textChunks.join(""),
        modelId: runtime.currentModel ?? targetModel,
      };
    } finally {
      await this.pool.closeSession(compactSessionId).catch(() => {});
      if (agProfileDir && compactAcpSessionId) {
        await removeNativeSessionFiles(agProfileDir, compactAcpSessionId).catch(() => {});
      }
    }
  }

  private async refineAutoTitleAsync(acc: TurnAccumulator): Promise<void> {
    const seed = acc.autoTitleSeed;
    if (!seed) return;
    // Skip very short greetings or trivial 1-word messages where the rule title is already ideal
    if (seed.userPrompt.trim().length < 8 && acc.textContent.trim().length < 40) return;

    const currentSession = await this.host
      .call("session.get", { id: acc.sessionId })
      .catch(() => null);
    if (
      !currentSession ||
      currentSession.titleSource === "user" ||
      currentSession.title !== seed.placeholderTitle
    ) {
      return;
    }

    const prompt = buildAutoTitleLlmPrompt({
      userPrompt: seed.userPrompt,
      assistantPreview: acc.textContent,
      locale: seed.locale,
    });

    let rawTitle: string | null = null;
    if (this.titleGenerator) {
      rawTitle = await this.titleGenerator({
        sessionId: acc.sessionId,
        prompt,
        modelId: acc.modelId,
      });
    } else {
      const res = await this.summarizeContextWithLlm({
        sessionId: acc.sessionId,
        prompt,
        desiredModelId: acc.modelId,
        timeoutMs: LLM_AUTO_TITLE_TIMEOUT_MS,
        sessionPrefix: "__title__",
        skipCustomHook: true,
      });
      rawTitle = res.summary;
    }

    const refined = rawTitle ? sanitizeLlmAutoTitle(rawTitle) : null;
    if (!refined || refined === seed.placeholderTitle) return;

    // Re-verify the user did not manually rename the session while the title call was in flight
    const latest = await this.host.call("session.get", { id: acc.sessionId }).catch(() => null);
    if (!latest || latest.titleSource === "user" || latest.title !== seed.placeholderTitle) {
      return;
    }

    await this.host.call("session.update", {
      id: acc.sessionId,
      title: refined,
      titleSource: "auto",
    });
    this.emitEvent({ type: "sessions_updated", sessionId: acc.sessionId });
  }

  async compactSession(
    sessionId: string,
    options?: { focus?: string },
  ): Promise<{
    checkpoint: ContextCheckpoint;
    block: TranscriptBlock;
    strategy: CompactionStrategy;
    modelId: string | null;
    fallbackReason: string | null;
  }> {
    if (this.activeTurns.has(sessionId) || this.startingTurnSessions.has(sessionId)) {
      throw new Error("Cannot compact context while a turn is currently running.");
    }
    if (this.compactingSessions.has(sessionId)) {
      throw new Error("Context compaction is already in progress for this session.");
    }

    this.compactingSessions.add(sessionId);
    try {
      const [session, cfg, blocks, existingCheckpoints] = await Promise.all([
        this.host.call("session.get", { id: sessionId }).catch(() => null),
        this.getConfig().catch(() => null),
        this.host.call("transcript.list", { sessionId }),
        this.host.call("context.listCheckpoints", { sessionId }),
      ]);

      const priorSummary = existingCheckpoints[0]?.summary ?? null;
      const source = extractCompactionSource(blocks, priorSummary);
      const fallbackResult = buildCompactionSummary(blocks, priorSummary);

      let finalSummary = fallbackResult.summary;
      let strategy: CompactionStrategy = "fallback";
      let usedModelId: string | null = null;
      let fallbackReason: string | null = null;

      if (source.activeBlocks.length > 0) {
        const llmPrompt = buildCompactionLlmPrompt({
          activeBlocks: source.activeBlocks,
          priorCheckpointSummary: priorSummary,
          locale: cfg?.locale ?? null,
          focusInstruction: options?.focus ?? null,
        });
        const startedAt = Date.now();
        try {
          const sessionBackend = cfg
            ? await this.resolveSessionBackendConfig(session, cfg)
            : null;
          const isNonAgySession = Boolean(
            sessionBackend ? sessionBackend.kind !== "antigravity" : session?.backendId && session.backendId !== "antigravity",
          );
          const sanitizedSessionModelId = this.sanitizeSessionModelForBackend(
            session?.modelId,
            sessionBackend,
            cfg,
          );
          const llmRes = await this.summarizeContextWithLlm({
            sessionId,
            prompt: llmPrompt,
            desiredModelId:
              sanitizedSessionModelId ?? (isNonAgySession ? null : (cfg?.defaultModelId ?? null)),
          });
          const sanitized = sanitizeLlmCompactionSummary(llmRes.summary);
          if (sanitized) {
            finalSummary = sanitized;
            strategy = "llm";
            usedModelId = llmRes.modelId;
            this.logger?.log(
              "acp",
              "info",
              `LLM context compaction succeeded for session=${sessionId} model=${usedModelId ?? "default"} blocks=${source.activeBlocks.length} elapsedMs=${Date.now() - startedAt}`,
            );
          } else {
            fallbackReason = "LLM returned an empty or unusable summary";
            this.logger?.log(
              "acp",
              "warn",
              `LLM compaction output rejected for session=${sessionId}; falling back to deterministic summary`,
            );
          }
        } catch (err) {
          fallbackReason = err instanceof Error ? err.message : String(err);
          this.logger?.log(
            "acp",
            "warn",
            `LLM compaction failed for session=${sessionId} (${fallbackReason}); falling back to deterministic summary`,
          );
        }
      } else {
        fallbackReason = "No new messages since the last checkpoint";
      }

      const estimatedTokensAfter = estimateTokens(finalSummary);
      const checkpoint = await this.host.call("context.createCheckpoint", {
        sessionId,
        summary: finalSummary,
        compactedBlockCount: source.activeBlocks.length,
        estimatedTokensBefore: source.estimatedTokensBefore,
        estimatedTokensAfter,
      });

      const block = await this.host.call("transcript.appendBlock", {
        sessionId,
        turnId: null,
        role: "system",
        kind: "compaction",
        payload: {
          checkpointId: checkpoint.id,
          summary: checkpoint.summary,
          compactedBlockCount: checkpoint.compactedBlockCount,
          estimatedTokensBefore: checkpoint.estimatedTokensBefore,
          estimatedTokensAfter: checkpoint.estimatedTokensAfter,
          strategy,
          modelId: usedModelId,
          ...(fallbackReason ? { fallbackReason } : {}),
        },
      });

      // Reset remote ACP session ID and tear down old runtime ONLY AFTER checkpoint succeeds
      this.appliedSystemPromptBySession.delete(sessionId);
      this.appliedSubagentRosterBySession.delete(sessionId);
      this.appliedTurnDirectivesBySession.delete(sessionId);
      await this.host.call("session.update", { id: sessionId, acpSessionId: null });
      await this.pool.closeSession(sessionId);
    await this.pool.closeSessionSlotsByPrefix(`${sessionId}::orch::`).catch(() => {});

      return {
        checkpoint,
        block,
        strategy,
        modelId: usedModelId,
        fallbackReason,
      };
    } finally {
      this.compactingSessions.delete(sessionId);
    }
  }

  async refreshModels(): Promise<{ models: ModelOption[]; commands: SlashCommand[] }> {
    const cfg = await this.getConfig();
    const active = await this.getActiveProfileRecord();
    const profileDir = this.resolveProfileDir(active.slug);
    const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
    if (!resolved.found || !resolved.path) {
      throw new Error("未找到 agy 可执行文件。");
    }
    const probeSessionId = `__model-probe__-${crypto.randomUUID().slice(0, 8)}`;
    const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-probe-"));
    let probedAcpSessionId: string | null = null;
    try {
      const apiKey = this.secrets.get(this.apiKeySecretName(active.slug));
      const baseEnv = buildAgyEnv({
        profile: profileDir,
        tempDir: os.tmpdir(),
        authMethod: active.authMethod,
        apiKey,
        vertexProject: active.vertexProject,
        vertexLocation: active.vertexLocation,
        vertexCredentialsPath: active.vertexCredentialsPath,
        networkProxy: cfg.networkProxy,
      });
      const [{ started }, cliLabels] = await Promise.all([
        this.pool.ensureStarted({
          sessionId: probeSessionId,
          cwd: tempCwd,
          binaryPath: resolved.path,
          profile: profileDir,
          authMethod: active.authMethod,
          apiKey,
          vertexProject: active.vertexProject,
          vertexLocation: active.vertexLocation,
          vertexCredentialsPath: active.vertexCredentialsPath,
          networkProxy: cfg.networkProxy,
          includeDefaultCustomizations: true,
          callbacks: this.makeCallbacks(),
        }),
        probeCliModelLabels({
          binaryPath: resolved.path,
          profile: profileDir,
          env: baseEnv,
        }).catch(() => []),
      ]);
      probedAcpSessionId = started?.acpSessionId ?? null;
      const models = mergeNormalizedModelCatalog(started?.models ?? [], cfg.cachedModels);
      const commands = started?.commands ?? [];
      if (started?.accountTier) {
        this.recordAccountTier(active.slug, started.accountTier);
      }
      this.logger?.log(
        "acp",
        "info",
        `Refreshed ACP models (${models.length} models, ${cliLabels.length} CLI labels, ${commands.length} commands)`,
      );
      if (models.length > 0) {
        const nextDefaultModelId =
          cfg.defaultModelId ?? started?.currentModelId ?? models[0]?.id ?? null;
        const nextDefaultModelObj =
          models.find((m) => m.id === nextDefaultModelId) ?? nextDefaultModelId;
        const isDefaultOrch =
          isCloudOrchestratorModel(nextDefaultModelObj) ||
          isCustomOrchestratorModel(nextDefaultModelId);
        await this.updateConfig({
          cachedModels: models,
          ...(cliLabels.length > 0 ? { cachedCliModelLabels: cliLabels } : {}),
          ...(cfg.defaultModelId ? {} : { defaultModelId: nextDefaultModelId }),
          ...(isDefaultOrch
            ? cfg.defaultThoughtLevel !== null
              ? { defaultThoughtLevel: null }
              : {}
            : cfg.defaultThoughtLevel
              ? {}
              : { defaultThoughtLevel: started?.currentThoughtLevel ?? null }),
        });
      } else if (cliLabels.length > 0) {
        await this.updateConfig({ cachedCliModelLabels: cliLabels });
      }
      return { models, commands };
    } finally {
      await this.pool.closeSession(probeSessionId);
      await removeNativeSessionFiles(profileDir, probedAcpSessionId).catch(() => {});
      void cleanupTempDirWithRetry(tempCwd).catch(() => {});
    }
  }

  async refreshBackendModels(
    backendId: string,
    options?: { force?: boolean; background?: boolean },
  ): Promise<{
    models: ModelOption[];
    commands: SlashCommand[];
    currentModelId: string | null;
    currentThoughtLevel: string | null;
  }> {
    const targetId = typeof backendId === "string" ? backendId.trim() : "";
    if (!targetId || targetId === "antigravity") {
      const res = await this.refreshModels();
      return {
        ...res,
        currentModelId: null,
        currentThoughtLevel: null,
      };
    }

    const cfg = await this.getConfig();
    const targetBackend = this.resolveBackendById(targetId, cfg);
    if (targetBackend.kind === "antigravity") {
      const res = await this.refreshModels();
      return {
        ...res,
        currentModelId: null,
        currentThoughtLevel: null,
      };
    }

    if (!options?.force) {
      const cached = this.runtimeCoordinator.getCachedEnrichment(targetBackend.id, targetBackend);
      if (cached) {
        return {
          models: cached.models,
          commands: cached.commands,
          currentModelId: cached.currentModelId,
          currentThoughtLevel: cached.currentThoughtLevel,
        };
      }
    }

    const probeTask = async (signal?: AbortSignal) => {
      if (signal?.aborted) {
        return {
          models: cfg.cachedBackendModels?.[targetBackend.id] ?? [],
          commands: [],
          currentModelId: null,
          currentThoughtLevel: null,
        };
      }
      const revision = this.runtimeCoordinator.getRevision(targetBackend.id);
      const probeSessionId = `__backend-model-probe__-${crypto.randomUUID().slice(0, 8)}`;
      const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-backend-probe-"));
      let probeRuntime: AcpSessionRuntime | null = null;
      try {
        const spawnOverride = resolveBackendSpawnSpec(targetBackend, {
          networkProxy: cfg.networkProxy,
          profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
          bridgesRootDir: this.bridgesRootDir,
          acpToolsRootDir: this.acpToolsRootDir,
        });
        const { runtime, started } = await this.pool.ensureStarted({
          sessionId: probeSessionId,
          cwd: tempCwd,
          additionalDirs: [],
          mcpServers: [],
          backendId: targetBackend.id,
          backendKind: targetBackend.kind,
          spawnOverride,
          binaryPath: spawnOverride.command,
          profile: this.resolveNonAgyBackendProfile(targetBackend.id),
          authMethod: "oauth-personal",
          networkProxy: cfg.networkProxy,
          includeDefaultCustomizations: false,
          callbacks: this.makeCallbacks([], {
            backendId: targetBackend.id,
            backendKind: targetBackend.kind,
          }),
        });
        probeRuntime = runtime;

        let discovered =
          started?.models && started.models.length > 0 ? started.models : runtime.availableModels;

        // Grace window for async-loading ACP agents (e.g. OpenCode) that push full model catalogs
        // via `session/update` (`config_options_update`) shortly after `session/new` returns.
        if (discovered.length <= 1 && !signal?.aborted) {
          await new Promise<void>((resolve) => {
            const finish = () => {
              clearTimeout(timer);
              signal?.removeEventListener("abort", finish);
              this.probeGraceWaiters.delete(probeSessionId);
              resolve();
            };
            const timer = setTimeout(finish, 2_500);
            signal?.addEventListener("abort", finish, { once: true });
            this.probeGraceWaiters.set(probeSessionId, finish);
          });
          if (runtime.availableModels.length > discovered.length) {
            discovered = runtime.availableModels;
          }
        }

        if (signal?.aborted) {
          return {
            models: cfg.cachedBackendModels?.[targetBackend.id] ?? [],
            commands: [],
            currentModelId: null,
            currentThoughtLevel: null,
          };
        }

        const prevModels = cfg.cachedBackendModels?.[targetBackend.id] ?? [];
        const mergedModels =
          discovered.length > 0 ? mergeNormalizedModelCatalog(discovered, prevModels) : [];
        const commands = started?.commands ?? runtime.availableCommands ?? [];
        const currentModelId = started?.currentModelId ?? runtime.currentModel ?? null;
        const currentThoughtLevel = started?.currentThoughtLevel ?? runtime.currentThought ?? null;

        if (signal?.aborted || this.runtimeCoordinator.getRevision(targetBackend.id) !== revision) {
          return {
            models: mergedModels,
            commands,
            currentModelId,
            currentThoughtLevel,
          };
        }

        const prevMeta = this.backendAuthMeta.get(targetBackend.id);
        this.backendAuthMeta.set(targetBackend.id, {
          authState: "ready",
          authMethods: prevMeta?.authMethods ?? [],
          canLogout: prevMeta?.canLogout ?? false,
          agentVersion: started?.agentVersion ?? prevMeta?.agentVersion ?? null,
          nativeSessions: prevMeta?.nativeSessions,
        });

        this.runtimeCoordinator.setCachedEnrichment(
          targetBackend.id,
          targetBackend,
          {
            models: mergedModels,
            commands,
            currentModelId,
            currentThoughtLevel,
            authState: "ready",
            authMethods: prevMeta?.authMethods ?? [],
            canLogout: prevMeta?.canLogout ?? false,
            nativeSessions: prevMeta?.nativeSessions,
            agentVersion: started?.agentVersion ?? prevMeta?.agentVersion ?? null,
          },
          revision,
        );

        if (mergedModels.length > 0 && !signal?.aborted) {
          const latestCfg = await this.getConfig().catch(() => cfg);
          if (!signal?.aborted && this.runtimeCoordinator.getRevision(targetBackend.id) === revision) {
            await this.updateConfig({
              cachedBackendModels: {
                ...(latestCfg.cachedBackendModels ?? {}),
                [targetBackend.id]: mergedModels,
              },
            });
          }
          const activeModel = mergedModels.find((m) => m.id === currentModelId);
          if (activeModel && activeModel.thoughtLevels.length > 0) {
            this.recordLearnedBackendModelOptions(
              targetBackend.id,
              activeModel.id,
              activeModel.thoughtLevels,
            );
          }
          this.emitEvent({
            type: "config_options_updated",
            sessionId: probeSessionId,
            backendId: targetBackend.id,
            models: mergedModels,
            currentModelId,
            currentThoughtLevel,
          });
        }

        return {
          models: mergedModels,
          commands,
          currentModelId,
          currentThoughtLevel,
        };
      } catch (err) {
        if (err instanceof AcpAuthenticationRequiredError && !signal?.aborted) {
          const prevMeta = this.backendAuthMeta.get(targetBackend.id);
          this.backendAuthMeta.set(targetBackend.id, {
            authState: "auth_required",
            authMethods: this.augmentBuiltinEnvAuthMethods(targetBackend.kind, err.authMethods),
            canLogout: prevMeta?.canLogout ?? false,
            agentVersion: prevMeta?.agentVersion ?? null,
            nativeSessions: prevMeta?.nativeSessions,
          });
          this.emitEvent({ type: "backends_updated" });
        }
        throw err;
      } finally {
        this.probeGraceWaiters.delete(probeSessionId);
        if (probeRuntime) {
          await probeRuntime.deleteSession().catch(() => {});
        }
        await this.pool.closeSession(probeSessionId).catch(() => {});
        void cleanupTempDirWithRetry(tempCwd).catch(() => {});
      }
    };

    if (options?.background) {
      const res = await this.runtimeCoordinator.runBackgroundProbe(targetBackend.id, probeTask);
      if (res) return res;
      return {
        models: cfg.cachedBackendModels?.[targetBackend.id] ?? [],
        commands: [],
        currentModelId: null,
        currentThoughtLevel: null,
      };
    }

    return await probeTask();
  }

  getPendingPermissionsForSession(sessionId: string): PendingPermissionRequest[] {
    return [...this.pendingPermissions.values()]
      .filter((e) => e.request.sessionId === sessionId)
      .map((e) => e.request);
  }

  getPendingAsksForSession(sessionId: string): PendingAskRequest[] {
    return [...this.pendingAsks.values()]
      .filter((e) => e.request.sessionId === sessionId)
      .map((e) => e.request);
  }

  getQueuedPromptsForSession(sessionId: string): QueuedPromptItem[] {
    return [...(this.promptQueues.get(sessionId) ?? [])];
  }

  removeQueuedPrompt(sessionId: string, queueItemId: string): void {
    const prev = this.promptQueues.get(sessionId);
    if (!prev) return;
    const next = prev.filter((item) => item.id !== queueItemId);
    if (next.length === 0) {
      this.promptQueues.delete(sessionId);
    } else {
      this.promptQueues.set(sessionId, next);
    }
    this.emitEvent({ type: "queue_updated", sessionId, queue: next });
  }

  /**
   * Atomically promotes an already-queued prompt to immediately steer the active turn
   * (or starts it directly if the session just became idle). Preserves the item in-place
   * if live steering is temporarily unavailable, and rolls back on unexpected error.
   */
  async steerQueuedPrompt(
    sessionId: string,
    queueItemId: string,
  ): Promise<{ ok: boolean; turnId?: string; queued?: boolean; reason?: string }> {
    const prev = this.promptQueues.get(sessionId);
    if (!prev || prev.length === 0) {
      return { ok: false, reason: "not_found" };
    }
    const idx = prev.findIndex((item) => item.id === queueItemId);
    if (idx < 0) {
      return { ok: false, reason: "not_found" };
    }
    const item = prev[idx];
    if (!item) {
      return { ok: false, reason: "not_found" };
    }

    const isSessionBusy =
      this.activeTurns.has(sessionId) || this.startingTurnSessions.has(sessionId);
    if (isSessionBusy) {
      const existingRuntime = this.getActiveTurnRuntime(sessionId);
      if (!existingRuntime?.isRunning || !existingRuntime.canSteer) {
        return { ok: false, queued: true, reason: "steer_unavailable" };
      }
    }

    // Atomically dequeue before sending so concurrent turn-drain can never double-send it.
    const next = [...prev.slice(0, idx), ...prev.slice(idx + 1)];
    if (next.length === 0) {
      this.promptQueues.delete(sessionId);
    } else {
      this.promptQueues.set(sessionId, next);
    }
    this.emitEvent({ type: "queue_updated", sessionId, queue: next });

    try {
      const res = await this.sendPrompt({
        sessionId,
        text: item.text,
        attachments: item.attachments,
        steer: true,
      });
      if (res.queued) {
        return { ok: false, turnId: res.turnId, queued: true, reason: "steer_unavailable" };
      }
      return { ok: true, turnId: res.turnId };
    } catch (err) {
      // Restore item at its original position so a transient error never drops user input.
      const current = this.promptQueues.get(sessionId) ?? [];
      if (!current.some((q) => q.id === item.id)) {
        const restored = [
          ...current.slice(0, Math.min(idx, current.length)),
          item,
          ...current.slice(Math.min(idx, current.length)),
        ];
        this.promptQueues.set(sessionId, restored);
        this.emitEvent({ type: "queue_updated", sessionId, queue: restored });
      }
      throw err;
    }
  }

  async respondPermission(input: {
    requestId: string;
    decision: "allow_once" | "allow_session" | "deny";
    optionId?: string;
  }): Promise<void> {
    const entry = this.pendingPermissions.get(input.requestId);
    if (!entry) return;
    this.pendingPermissions.delete(input.requestId);

    if (input.decision === "allow_session") {
      await this.host.call("permission.recordGrant", {
        sessionId: entry.request.sessionId,
        scope: "session",
        toolKey: entry.request.toolKey,
        decision: "allow",
      });
    }

    await this.host.call("transcript.appendBlock", {
      sessionId: entry.request.sessionId,
      turnId: this.activeTurns.get(entry.request.sessionId)?.turnId ?? null,
      role: "system",
      kind: "permission",
      payload: {
        toolTitle: entry.request.toolTitle,
        toolKind: entry.request.toolKind,
        toolKey: entry.request.toolKey,
        decision: input.decision,
      },
    });

    if (input.decision === "deny") {
      const activeAcc = this.activeTurns.get(entry.request.sessionId);
      if (activeAcc && activeAcc.userDeniedTools.length < 8) {
        activeAcc.userDeniedTools.push({
          toolKey: entry.request.toolKey,
          toolTitle: entry.request.toolTitle,
        });
      }
    }

    entry.resolve({ decision: input.decision, optionId: input.optionId });
  }

  async respondAsk(input: {
    requestId: string;
    optionIds: string[];
    customAnswer?: string;
  }): Promise<void> {
    const entry = this.pendingAsks.get(input.requestId);
    if (!entry) return;
    this.pendingAsks.delete(input.requestId);

    const trimmedCustom = input.customAnswer?.trim();
    const selectedLabels = input.optionIds
      .map((id) => entry.request.options.find((o) => o.optionId === id)?.label)
      .filter((label): label is string => Boolean(label));

    await this.host.call("transcript.appendBlock", {
      sessionId: entry.request.sessionId,
      turnId: this.activeTurns.get(entry.request.sessionId)?.turnId ?? null,
      role: "user",
      kind: "ask",
      payload: {
        title: entry.request.title,
        prompt: entry.request.prompt,
        selectedOptionIds: input.optionIds,
        ...(selectedLabels.length > 0 ? { selectedLabels } : {}),
        ...(trimmedCustom ? { customAnswer: trimmedCustom } : {}),
        declined: input.optionIds.length === 0 && !trimmedCustom,
      },
    });

    entry.resolve({ optionIds: input.optionIds, customAnswer: trimmedCustom });

    // For legacy permission-based `interaction_*` asks (which cannot carry free-text directly),
    // follow up with a steer/queued prompt so the agent receives the custom text.
    // Standard ACP `elicitation/create` delivers `customAnswer` directly inside its JSON-RPC response.
    if (entry.request.source !== "elicitation" && trimmedCustom && input.optionIds.length === 0) {
      const activeAcc = this.activeTurns.get(entry.request.sessionId);
      if (activeAcc) {
        activeAcc.preserveQueueOnCancel = true;
      }
      void this.sendPrompt({
        sessionId: entry.request.sessionId,
        text: trimmedCustom,
        steer: true,
      }).catch(() => {});
    }
  }

  async resolvePlan(input: {
    approvalId: string;
    decision: "approved" | "rejected";
    permissionMode?: PermissionMode;
  }): Promise<PlanApproval> {
    const resolved = await this.host.call("plan.resolve", {
      id: input.approvalId,
      status: input.decision,
      approvedPermissionMode: input.permissionMode ?? null,
    });

    if (input.decision === "approved") {
      this.activePlanApprovalBySession.set(resolved.sessionId, resolved.id);
      this.emitEvent({ type: "plan_updated", sessionId: resolved.sessionId });
      // Automatically trigger execution turn now that the session switched to Agent mode.
      void this.sendPrompt({
        sessionId: resolved.sessionId,
        text: `The plan "${resolved.title}" (v${resolved.version}) has been approved. Please proceed with implementing it now.`,
      });
    } else {
      this.emitEvent({ type: "plan_updated", sessionId: resolved.sessionId });
    }

    return resolved;
  }

  async sendPrompt(input: SendPromptInput): Promise<{ turnId: string; queued?: boolean }> {
    const session = await this.host.call("session.get", { id: input.sessionId });
    if (!session) {
      throw new Error(`Session not found: ${input.sessionId}`);
    }

    // If a turn is already active on this session, steer when explicitly requested (Alt+Enter),
    // otherwise enqueue into the visible prompt queue.
    const existingRuntime = this.getActiveTurnRuntime(input.sessionId);
    if (this.activeTurns.has(input.sessionId) || this.startingTurnSessions.has(input.sessionId)) {
      if (input.steer && existingRuntime?.isRunning && existingRuntime.canSteer) {
        const activeAcc = this.activeTurns.get(input.sessionId);
        const turnId = activeAcc?.turnId ?? null;
        const appendSteerBlock = async () => {
          if (activeAcc) {
            await this.sealActiveTextSegment(activeAcc);
            await this.sealActiveThinkingSegment(activeAcc);
          }
          await this.host.call("transcript.appendBlock", {
            sessionId: input.sessionId,
            turnId,
            role: "user",
            kind: "text",
            payload: { text: input.text, attachments: input.attachments ?? [], steered: true },
          });
          this.approveImageAttachments(input.attachments, session.worktreePath ?? null);
        };
        if (activeAcc) {
          if (activeAcc.orchestratorState?.phase === "executing") {
            activeAcc.orchestratorState.userSteeredDuringExec = true;
          }
          // Serialize pre-steer flush + steer user block behind in-flight stream writes so
          // chronological order stays: [pre-steer output] -> [steered guidance] -> [post-steer output].
          const writeOp = activeAcc.persistChain.then(appendSteerBlock, appendSteerBlock);
          activeAcc.persistChain = writeOp.catch(() => {});
          await writeOp;
        } else {
          await appendSteerBlock();
        }
        // Emit turn_steered BEFORE sending the prompt to ACP so the renderer resets its live
        // overlay and elapsed timer at the exact segment boundary without ever wiping post-steer thinking.
        this.emitEvent({
          type: "turn_steered",
          sessionId: input.sessionId,
          turnId: turnId ?? "steer",
          startedAt: Date.now(),
        });
        const cfg = await this.getConfig().catch(() => null);
        const isZh = (cfg?.locale ?? "zh-CN") === "zh-CN";
        const steerDirective = isZh
          ? "[插队引导 — 保持与当前会话一致]\n请先用简体中文思考分析新的引导要求（必要时调用工具/检索），思考完成后再输出结构化最终结果；不要跳过思考直接回答。\n\n---\n\n"
          : "[STEERED GUIDANCE — KEEP CONSISTENT WITH CURRENT TURN]\nThink through this new guidance first (calling tools if needed) before writing the final response; do not skip reasoning.\n\n---\n\n";
        const effectiveSteerText = `${steerDirective}${input.text}`;
        const steerPromise = existingRuntime
          .sendPrompt(turnId ?? "steer", effectiveSteerText, input.attachments, { isSteer: true })
          .then((r) => ({ stopReason: r.stopReason, failed: false }))
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            this.emitEvent({
              type: "error",
              sessionId: input.sessionId,
              message: `Steer failed: ${message}`,
              code: "steer_failed",
            });
            return { stopReason: "error", failed: true };
          });
        if (activeAcc) {
          activeAcc.pendingSteerPromises.push(steerPromise);
        }
        return { turnId: turnId ?? "steer" };
      }

      const queue = this.promptQueues.get(input.sessionId) ?? [];
      const item: QueuedPromptItem = {
        id: crypto.randomUUID(),
        text: input.text,
        attachments: input.attachments ?? [],
        createdAt: Date.now(),
      };
      const nextQueue = [...queue, item];
      this.promptQueues.set(input.sessionId, nextQueue);
      this.emitEvent({ type: "queue_updated", sessionId: input.sessionId, queue: nextQueue });
      return { turnId: item.id, queued: true };
    }

    return await this.executeTurn(input, undefined, undefined, session);
  }

  async runTurnAndWait(
    input: SendPromptInput,
    opts?: { overrideSubagent?: CustomSubagent | null },
  ): Promise<{
    turnId: string;
    status: "completed" | "cancelled" | "error";
    error?: string;
  }> {
    if (this.activeTurns.has(input.sessionId)) {
      throw new Error(
        `Session ${input.sessionId} already has an active running turn; skipping unattended run.`,
      );
    }
    let resolveCompletion!: (res: {
      status: "completed" | "cancelled" | "error";
      error?: string;
    }) => void;
    const completionPromise = new Promise<{
      status: "completed" | "cancelled" | "error";
      error?: string;
    }>((resolve) => {
      resolveCompletion = resolve;
    });
    const { turnId } = await this.executeTurn(input, resolveCompletion, opts);
    const completion = await completionPromise;
    return { turnId, ...completion };
  }

  private async executeTurn(
    input: SendPromptInput,
    onComplete?: (res: { status: "completed" | "cancelled" | "error"; error?: string }) => void,
    opts?: { overrideSubagent?: CustomSubagent | null },
    prefetchedSession?: Session,
  ): Promise<{ turnId: string }> {
    if (this.activeTurns.has(input.sessionId) || this.startingTurnSessions.has(input.sessionId)) {
      throw new Error(`Session ${input.sessionId} already has an active running turn.`);
    }
    if (this.compactingSessions.has(input.sessionId)) {
      throw new Error("Cannot send a prompt while context compaction is in progress.");
    }
    if (this.preattachTargetSessionId === input.sessionId) {
      this.cancelPendingPreattach();
    }
    this.startingTurnSessions.add(input.sessionId);
    this.cancelledStartingSessions.delete(input.sessionId);
    let turnEnteredActive = false;
    try {
      const [cfg, session] = await Promise.all([
        this.getConfig(),
        prefetchedSession
          ? Promise.resolve(prefetchedSession)
          : this.host.call("session.get", { id: input.sessionId }),
      ]);
      if (!session) throw new Error("Session not found");

      const sessionBackend = await this.resolveSessionBackendConfig(session, cfg);
      const isAntigravityBackend = sessionBackend.kind === "antigravity";
      const backendCapabilities = getBackendCapabilities(sessionBackend.kind);
      const skillMatch = parseInvokedSkill(input.text);
      const subMatch = !opts?.overrideSubagent ? parseInvokedSubagent(input.text) : null;
      const sanitizedSessionModelId = this.sanitizeSessionModelForBackend(
        session.modelId,
        sessionBackend,
        cfg,
      );
      const allowGlobalDefaultModel =
        isAntigravityBackend || isCustomOrchestratorModel(cfg.defaultModelId);
      const effectiveFallbackRawModel =
        sanitizedSessionModelId ?? (allowGlobalDefaultModel ? cfg.defaultModelId : null);

      const preIsCustomOrchTurn =
        !subMatch &&
        !opts?.overrideSubagent &&
        !session.parentSessionId &&
        session.mode !== "plan" &&
        isCustomOrchestratorModel(effectiveFallbackRawModel);
      const preOrchTarget = preIsCustomOrchTurn
        ? this.resolveRealModelTarget(
            effectiveFallbackRawModel,
            session.thoughtLevel ?? (isAntigravityBackend ? cfg.defaultThoughtLevel : null),
            cfg,
            session.id,
            "planner",
            sessionBackend.id,
          )
        : null;
      const preOrchPair =
        preOrchTarget?.orchestratorPair && !preOrchTarget.orchestratorPair.isSingleModelDegenerate
          ? preOrchTarget.orchestratorPair
          : null;
      const initialPlannerBackend = preOrchPair?.planner.backendId
        ? this.resolveBackendById(preOrchPair.planner.backendId, cfg)
        : sessionBackend;
      const isCrossBackendInitialStage = Boolean(
        preOrchPair && initialPlannerBackend.id !== sessionBackend.id,
      );
      const initialEffectiveBackend = isCrossBackendInitialStage
        ? initialPlannerBackend
        : sessionBackend;
      const needsInitialAntigravity = initialEffectiveBackend.kind === "antigravity";

      let resolvedAgyPath: string | null = null;
      if (needsInitialAntigravity) {
        const resolved = resolveAgyBinary(
          initialEffectiveBackend.command?.trim() || cfg.agyBinaryOverride,
        );
        if (!resolved.found || !resolved.path) {
          throw new Error("未找到 agy 可执行文件，请先在 Settings 中配置 Antigravity CLI 路径。");
        }
        resolvedAgyPath = resolved.path;
      }

      const [projects, allModes] = await Promise.all([
        session.projectId ? this.getCachedProjects() : Promise.resolve([]),
        session.customModeId
          ? this.host.call("modes.list", {}).catch(() => [])
          : Promise.resolve([]),
      ]);

      let projectPath: string | null = null;
      let additionalDirs: string[] = [];
      let projectInstructionsEnabled = true;
      let remoteWorkspace: { hostId: string; remotePath: string; label?: string } | null = null;
      if (session.projectId) {
        const proj = projects.find((p) => p.id === session.projectId);
        if (proj) {
          projectInstructionsEnabled = proj.instructionsEnabled;
          if (proj.remoteHostId && proj.remotePath) {
            remoteWorkspace = {
              hostId: proj.remoteHostId,
              remotePath: proj.remotePath,
              label: proj.name,
            };
            // Do not pass synthetic "ssh://..." URI as a local filesystem cwd to child processes.
            projectPath = null;
            additionalDirs = [];
          } else {
            projectPath = proj.rootPath;
            additionalDirs = proj.roots.filter((r) => !r.isPrimary).map((r) => r.path);
          }
        }
      }
      // Isolated worktree sessions strictly operate inside session.worktreePath, never touching main rootPath.
      const effectiveWorkspacePath = remoteWorkspace ? null : (session.worktreePath ?? projectPath);
      const cwd = effectiveWorkspacePath ?? os.tmpdir();
      const effectiveAdditionalDirs = additionalDirs;

      // 1. Check ModeRun budget gate BEFORE starting a turn so budget_exhausted never creates orphan turns or resets counts
      const activeCustomMode: CustomMode | null = session.customModeId
        ? (allModes.find((m) => m.id === session.customModeId) ?? null)
        : null;

      let modeRunId: string | null = null;
      if (session.mode === "goal" || activeCustomMode) {
        const existingRun = await this.host
          .call("modeRun.get", { sessionId: session.id })
          .catch(() => null);
        const gate = evaluateModeRunGate(existingRun);
        if (gate.action === "reject") {
          this.emitEvent({ type: "mode_run_updated", sessionId: session.id });
          throw new Error(gate.reason);
        }
        if (gate.action === "resume") {
          const resumed = await this.host.call("modeRun.resume", { id: gate.runId });
          modeRunId = resumed.id;
          this.emitEvent({ type: "mode_run_updated", sessionId: session.id });
        } else if (gate.action === "continue") {
          modeRunId = gate.runId;
        } else {
          const startedRun = await this.host.call("modeRun.start", {
            sessionId: session.id,
            modeId: activeCustomMode ? activeCustomMode.slug : "goal",
            input: input.text.slice(0, 500),
            maxTurns: activeCustomMode?.defaultMaxTurns ?? 12,
            maxTokens: activeCustomMode?.defaultMaxTokens ?? 250_000,
          });
          modeRunId = startedRun.id;
          this.emitEvent({ type: "mode_run_updated", sessionId: session.id });
        }
      }

      if (this.cancelledStartingSessions.delete(input.sessionId)) {
        const cancelledTurnId = `cancelled_${crypto.randomUUID().slice(0, 8)}`;
        onComplete?.({ status: "cancelled" });
        this.notifyTurnFinished({
          sessionId: input.sessionId,
          turnId: cancelledTurnId,
          status: "cancelled",
        });
        return { turnId: cancelledTurnId };
      }

      // 2. Start turn & persist user message block in a single atomic SQLite transaction RPC
      //    (falls back to legacy two-step RPC only if running against an older host-core/mock).
      const userPayload = {
        text: input.text,
        attachments: input.attachments ?? [],
      };
      const turn = await this.host
        .call("turn.startWithUserMessage", {
          sessionId: input.sessionId,
          preTreeOid: null,
          payload: userPayload,
        })
        .then((res) => res.turn)
        .catch(async () => {
          const fallbackTurn = await this.host.call("turn.start", {
            sessionId: input.sessionId,
            preTreeOid: null,
          });
          await this.host.call("transcript.appendBlock", {
            sessionId: input.sessionId,
            turnId: fallbackTurn.id,
            role: "user",
            kind: "text",
            payload: userPayload,
          });
          return fallbackTurn;
        });
      this.approveImageAttachments(input.attachments, effectiveWorkspacePath);

      // Auto-title first turn (instant placeholder + asynchronous semantic LLM refinement on completion)
      let autoTitleSeed: TurnAccumulator["autoTitleSeed"];
      if (session.titleSource !== "user" && session.title === "New Session" && input.text.trim()) {
        const autoTitle = deriveCleanAutoTitle(input.text);
        autoTitleSeed = {
          placeholderTitle: autoTitle,
          userPrompt: input.text,
          locale: cfg.locale ?? null,
        };
        void this.host
          .call("session.update", {
            id: session.id,
            title: autoTitle,
            titleSource: "auto",
          })
          .catch(() => {});
      }

      // Track queued plan approval execution transition -> running
      let planApprovalId: string | null = null;
      if (this.activePlanApprovalBySession.has(session.id)) {
        planApprovalId = this.activePlanApprovalBySession.get(session.id) ?? null;
        this.activePlanApprovalBySession.delete(session.id);
        if (planApprovalId) {
          await this.host
            .call("plan.updateExecutionState", { id: planApprovalId, executionState: "running" })
            .catch(() => {});
          this.emitEvent({ type: "plan_updated", sessionId: session.id });
        }
      }

      const acc: TurnAccumulator = {
        turnId: turn.id,
        sessionId: input.sessionId,
        modelId:
          sanitizedSessionModelId ?? (allowGlobalDefaultModel ? (cfg.defaultModelId ?? null) : null),
        projectPath: effectiveWorkspacePath,
        preTreeOid: null,
        preTreeOidPromise: null,
        hasFileSystemMutation: false,
        isPlanTurn: session.mode === "plan",
        planApprovalId,
        modeRunId,
        overridePermissionMode:
          opts?.overrideSubagent?.permissionMode ?? activeCustomMode?.permissionMode ?? null,
        activeSubagentTools: opts?.overrideSubagent?.tools
          ? [...opts.overrideSubagent.tools]
          : null,
        textBlockId: null,
        textContent: "",
        totalTextContent: "",
        thinkingBlockId: null,
        thinkingContent: "",
        totalThinkingContent: "",
        toolStates: new Map(),
        policyDeniedTools: [],
        userDeniedTools: [],
        failedToolsInStage: [],
        autoRecoveryCount: 0,
        persistChain: Promise.resolve(),
        pendingSteerPromises: [],
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        cachedReadTokens: 0,
        accumulatedInputTokens: 0,
        accumulatedOutputTokens: 0,
        accumulatedThinkingTokens: 0,
        accumulatedCachedReadTokens: 0,
        hasStageTurnUsageReport: false,
        ttftMs: null,
        activeDecodeMs: 0,
        accumulatedActiveDecodeMs: 0,
        autoTitleSeed,
      };
      if (onComplete) {
        const list = this.turnCompletionWaiters.get(turn.id) ?? [];
        list.push(onComplete);
        this.turnCompletionWaiters.set(turn.id, list);
      }
      if (this.cancelledStartingSessions.delete(input.sessionId)) {
        acc.cancelled = true;
      }
      this.activeTurns.set(input.sessionId, acc);
      turnEnteredActive = true;
      this.onRunningChanged?.();

      // Emit immediate turn_started & preparing stage so UI updates at 0ms
      this.emitEvent({
        type: "turn_started",
        sessionId: input.sessionId,
        turnId: turn.id,
        startedAt: turn.startedAt || Date.now(),
      });

      // Short-circuit immediately if cancelTurn arrived during the pre-activeTurns setup window
      // so we never enter pool.ensureStarted without a 3s force-cancel timer.
      if (acc.cancelled) {
        await this.finalizeTurn(acc, "cancelled", undefined, "cancelled");
        return { turnId: turn.id };
      }

      this.emitEvent({
        type: "runtime_status",
        sessionId: input.sessionId,
        status: "preparing",
      });

      // 3. Run pre-turn Git snapshot, ACP startup, and prompt asynchronously so IPC returns immediately
      void (async () => {
        const dispatchStartedAt = Date.now();
        try {
          const instPromise = this.getCachedInstructions(session.projectId);
          const memoriesPromise = session.projectId
            ? this.host.call("memory.list", { projectId: session.projectId }).catch(() => [])
            : Promise.resolve([]);
          const checkpointsPromise =
            !session.acpSessionId || isCrossBackendInitialStage
              ? this.host.call("context.listCheckpoints", { sessionId: session.id }).catch(() => [])
              : Promise.resolve([]);
          const priorBlocksPromise =
            !session.acpSessionId || isCrossBackendInitialStage
              ? this.host.call("transcript.list", { sessionId: session.id }).catch(() => [])
              : Promise.resolve([]);
          const skillsPromise = skillMatch
            ? this.extensions.listSkills(effectiveWorkspacePath).catch(() => [])
            : Promise.resolve([]);
          const subagentsPromise = !opts?.overrideSubagent
            ? this.getCachedSubagents(effectiveWorkspacePath)
            : Promise.resolve([]);

          const [userMcpServers, activeProfile] = await Promise.all([
            this.getCachedUserMcpServers(session.projectId),
            needsInitialAntigravity ? this.getActiveProfileRecord() : Promise.resolve(null),
          ]);
          const builtInMcpServers = this.getBuiltInMcpServers?.(input.sessionId) ?? [];
          const existingMcpNames = new Set(userMcpServers.map((s) => s.name.trim().toLowerCase()));
          const mcpServers: AcpMcpServerInput[] = [
            ...userMcpServers,
            ...builtInMcpServers.filter((s) => !existingMcpNames.has(s.name.trim().toLowerCase())),
          ];

          const systemPromptAppend = resolveGlobalSystemPrompt(
            this.extensions.getGlobalInstructionsContent(),
            cfg.systemPrompt,
          );

          let ensureStartedPromise: Promise<{
            runtime: AcpSessionRuntime;
            started?: Awaited<ReturnType<AcpSessionPool["ensureStarted"]>>["started"] | null;
            fromStandby?: boolean;
            fromProjectStandby?: boolean;
          }>;
          if (isCrossBackendInitialStage) {
            ensureStartedPromise = this.ensureOrchestratorRoleRuntime({
              sessionId: session.id,
              sessionBackendId: sessionBackend.id,
              targetBackend: initialPlannerBackend,
              cwd,
              additionalDirs: effectiveAdditionalDirs,
              mcpServers,
              systemPromptAppend,
              cfg,
              activeProfile,
              resolvedAgyPath,
              effectiveWorkspacePath,
            }).then((rt) => ({
              runtime: rt,
              started: null,
              fromStandby: false,
              fromProjectStandby: false,
            }));
          } else if (isAntigravityBackend) {
            const profile = activeProfile!;
            const profileDir = this.resolveProfileDir(profile.slug);
            // Clean up any legacy managed agent manifests once per profile (avoids sync fs I/O on every turn).
            this.ensureManagedAgentFilesCleaned(profileDir);

            const canClaimProjectStandby =
              backendCapabilities.supportsPrewarmPool &&
              !session.acpSessionId &&
              !session.parentSessionId &&
              !opts?.overrideSubagent &&
              Boolean(this.onRebindPrewarmSession);
            const projectStandbyKey = canClaimProjectStandby
              ? this.computeProjectStandbyKey(
                  cwd,
                  effectiveAdditionalDirs,
                  userMcpServers,
                  systemPromptAppend,
                )
              : null;

            ensureStartedPromise = this.pool.ensureStarted({
              sessionId: input.sessionId,
              cwd,
              additionalDirs: effectiveAdditionalDirs,
              mcpServers,
              systemPromptAppend,
              backendId: sessionBackend.id,
              backendKind: sessionBackend.kind,
              binaryPath: resolvedAgyPath ?? "agy",
              profile: profileDir,
              authMethod: profile.authMethod,
              apiKey: this.secrets.get(this.apiKeySecretName(profile.slug)),
              vertexProject: profile.vertexProject,
              vertexLocation: profile.vertexLocation,
              vertexCredentialsPath: profile.vertexCredentialsPath,
              networkProxy: cfg.networkProxy,
              includeDefaultCustomizations: true,
              resumeAcpSessionId: session.acpSessionId,
              projectStandbyKey,
              onRebindPrewarmSession: this.onRebindPrewarmSession,
              callbacks: this.makeCallbacks(
                effectiveWorkspacePath ? [effectiveWorkspacePath, ...effectiveAdditionalDirs] : [],
              ),
            });
          } else {
            const spawnOverride = resolveBackendSpawnSpec(sessionBackend, {
              networkProxy: cfg.networkProxy,
              profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
              bridgesRootDir: this.bridgesRootDir,
              acpToolsRootDir: this.acpToolsRootDir,
            });
            ensureStartedPromise = this.runtimeCoordinator.withForegroundStartup(
              sessionBackend.id,
              () =>
                this.pool.ensureStarted({
                  sessionId: input.sessionId,
                  cwd,
                  additionalDirs: effectiveAdditionalDirs,
                  mcpServers,
                  systemPromptAppend,
                  backendId: sessionBackend.id,
                  backendKind: sessionBackend.kind,
                  spawnOverride,
                  binaryPath: spawnOverride.command,
                  profile: this.resolveNonAgyBackendProfile(sessionBackend.id),
                  authMethod: "oauth-personal",
                  networkProxy: cfg.networkProxy,
                  includeDefaultCustomizations: false,
                  resumeAcpSessionId: session.acpSessionId,
                  projectStandbyKey: null,
                  callbacks: this.makeCallbacks(
                    effectiveWorkspacePath
                      ? [effectiveWorkspacePath, ...effectiveAdditionalDirs]
                      : [],
                    { backendId: sessionBackend.id, backendKind: sessionBackend.kind },
                  ),
                }),
            );
          }

          const [
            { runtime: primaryRuntime, started, fromStandby, fromProjectStandby },
            instSnap,
            memories,
            checkpoints,
            priorBlocks,
            allSkills,
            allSubs,
          ] = await Promise.all([
            ensureStartedPromise,
            instPromise,
            memoriesPromise,
            checkpointsPromise,
            priorBlocksPromise,
            skillsPromise,
            subagentsPromise,
          ]);

          // Start pre-turn Git snapshot NOW (after SQLite context queries have settled, BEFORE
          // dispatching `session/prompt`) so it runs in parallel with model/thought selection and
          // captures a clean pre-turn tree without racing the agent's first file edit.
          if (effectiveWorkspacePath) {
            const preTurnPromise = this.host
              .call("review.capturePreTurn", { projectPath: effectiveWorkspacePath })
              .then((snap) => snap.treeOid)
              .catch(() => null);
            acc.preTreeOidPromise = preTurnPromise;
            void preTurnPromise.then((oid) => {
              acc.preTreeOid = oid;
            });
          }

          if (started) {
            if (isAntigravityBackend && activeProfile && started.accountTier) {
              this.recordAccountTier(activeProfile.slug, started.accountTier);
            }
            this.logger?.log(
              "acp",
              "info",
              `ACP runtime started for session=${session.id} backend=${sessionBackend.id} (${sessionBackend.kind}) acpSessionId=${started.acpSessionId} (version=${started.agentVersion ?? "unknown"}, standby=${String(Boolean(fromStandby))}, projectStandby=${String(Boolean(fromProjectStandby))}, prePromptMs=${Date.now() - dispatchStartedAt})`,
            );
            // Replenish Level-2 project-ready standby in the background whenever the workspace slot
            // is vacant (not only on hits) so follow-up new chats avoid cold `session/new` waits.
            if (
              isAntigravityBackend &&
              backendCapabilities.supportsPrewarmPool &&
              activeProfile &&
              effectiveWorkspacePath &&
              !session.parentSessionId
            ) {
              void this.prewarmProjectWorkspace({
                projectId: session.projectId,
                cwd,
                additionalDirs: effectiveAdditionalDirs,
                cfg,
                activeProfile,
                binaryPath: resolvedAgyPath ?? "agy",
                userMcpServers,
              }).catch(() => {});
            }
            // Persist ACP session ID & updated model catalog without blocking session/prompt dispatch
            void this.host
              .call("session.update", {
                id: session.id,
                acpSessionId: started.acpSessionId,
              })
              .catch(() => {});
            if (isAntigravityBackend && started.models.length > 0) {
              const mergedModels = mergeNormalizedModelCatalog(started.models, cfg.cachedModels);
              const prevSig = cfg.cachedModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              const nextSig = mergedModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              if (prevSig !== nextSig) {
                void this.updateConfig({ cachedModels: mergedModels }).catch(() => {});
              }
            } else if (!isAntigravityBackend && started.models.length > 0) {
              const prevBackendModels = cfg.cachedBackendModels?.[sessionBackend.id] ?? [];
              const mergedModels = mergeNormalizedModelCatalog(started.models, prevBackendModels);
              const prevSig = prevBackendModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              const nextSig = mergedModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              if (prevSig !== nextSig) {
                void this.updateConfig({
                  cachedBackendModels: {
                    ...(cfg.cachedBackendModels ?? {}),
                    [sessionBackend.id]: mergedModels,
                  },
                }).catch(() => {});
              }
              this.emitEvent({
                type: "config_options_updated",
                sessionId: session.id,
                backendId: sessionBackend.id,
                models: mergedModels,
                currentModelId: started.currentModelId ?? null,
                currentThoughtLevel: started.currentThoughtLevel ?? null,
              });
            }
          }

          let workingText = input.text;
          let activeSkill = null;
          if (skillMatch) {
            activeSkill =
              allSkills.find(
                (s) => s.enabled && s.name.toLowerCase() === skillMatch.skillName.toLowerCase(),
              ) ?? null;
            if (activeSkill && skillMatch.restText) {
              workingText = skillMatch.restText;
            }
          }

          let activeSubagent: CustomSubagent | null = opts?.overrideSubagent ?? null;
          if (!activeSubagent && subMatch) {
            const scopeRank = (scope?: CustomSubagent["scope"]) =>
              scope === "project" ? 3 : scope === "global" ? 2 : 1;
            const matchingSubs = allSubs
              .filter((a) => a.enabled && a.slug.toLowerCase() === subMatch.slug)
              .sort((a, b) => scopeRank(b.scope) - scopeRank(a.scope));
            activeSubagent = matchingSubs[0] ?? null;
            if (activeSubagent && subMatch.cleanedText) {
              workingText = subMatch.cleanedText;
            }
          }
          if (activeSubagent?.permissionMode) {
            const effectiveSubagentPerm = resolveEffectiveSubagentPermissionMode(
              activeSubagent,
              cwd,
            );
            if (effectiveSubagentPerm) {
              acc.overridePermissionMode = effectiveSubagentPerm;
            }
          }
          if (activeSubagent?.tools && activeSubagent.tools.length > 0) {
            acc.activeSubagentTools = [...activeSubagent.tools];
          }

          // Apply model / thought level ONLY when different from the runtime's active selection
          // Honors inline `@agent:<slug>` subagent model override when specified (scoped to compatible backend).
          const subagentModelCompatible = Boolean(
            activeSubagent?.model &&
              (isAntigravityBackend ||
                Boolean(opts?.overrideSubagent) ||
                activeSubagent.backendId === sessionBackend.id),
          );
          const desiredRawModel = subagentModelCompatible
            ? activeSubagent!.model
            : effectiveFallbackRawModel;
          const isCustomOrchSessionTurn =
            !activeSubagent &&
            !session.parentSessionId &&
            session.mode !== "plan" &&
            isCustomOrchestratorModel(desiredRawModel);
          const realModelTarget = this.resolveRealModelTarget(
            desiredRawModel,
            session.thoughtLevel ?? (isAntigravityBackend ? cfg.defaultThoughtLevel : null),
            cfg,
            session.id,
            "planner",
            sessionBackend.id,
          );
          const orchPair = isCustomOrchSessionTurn ? realModelTarget.orchestratorPair : null;
          const orchestratorModeEnabled = Boolean(orchPair && !orchPair.isSingleModelDegenerate);
          let runtime = primaryRuntime;

          if (orchestratorModeEnabled && orchPair) {
            const plannerBackend = orchPair.planner.backendId
              ? this.resolveBackendById(orchPair.planner.backendId, cfg)
              : sessionBackend;
            const executorBackend = orchPair.executor.backendId
              ? this.resolveBackendById(orchPair.executor.backendId, cfg)
              : sessionBackend;
            const roleRuntimes = new Map<string, AcpSessionRuntime>(
              isCrossBackendInitialStage
                ? [[initialPlannerBackend.id, primaryRuntime]]
                : [[sessionBackend.id, primaryRuntime]],
            );
            if (plannerBackend.id !== sessionBackend.id && !roleRuntimes.has(plannerBackend.id)) {
              runtime = await this.ensureOrchestratorRoleRuntime({
                sessionId: session.id,
                sessionBackendId: sessionBackend.id,
                targetBackend: plannerBackend,
                cwd,
                additionalDirs: effectiveAdditionalDirs,
                mcpServers,
                systemPromptAppend,
                cfg,
                activeProfile,
                resolvedAgyPath,
                effectiveWorkspacePath,
              });
              roleRuntimes.set(plannerBackend.id, runtime);
            }
            acc.orchestratorState = {
              pair: orchPair,
              phase: "planning",
              handoffCount: 0,
              execToolCallsSinceReview: 0,
              reviewDueTriggered: false,
              userSteeredDuringExec: false,
              planReadOnlyBlocked: false,
              planReadOnlyRecoveryCount: 0,
              activeBackendId: plannerBackend.id,
              plannerBackend,
              executorBackend,
              roleRuntimes,
              initializedBackends: new Set<string>([plannerBackend.id]),
              pendingHandoff: null,
            };
          }

          const isActiveStageAgy =
            orchestratorModeEnabled && orchPair
              ? acc.orchestratorState?.plannerBackend.kind === "antigravity"
              : isAntigravityBackend;

          const desiredModel =
            orchestratorModeEnabled && orchPair
              ? orchPair.planner.modelId
              : realModelTarget.modelId;

          if (
            desiredModel &&
            desiredModel.trim().length > 0 &&
            desiredModel !== runtime.currentModel
          ) {
            await runtime.setModel(desiredModel).catch(() => {});
          }
          acc.modelId = runtime.currentModel ?? (desiredModel || acc.modelId);
          const discoveredModels =
            runtime.availableModels.length > 0 ? runtime.availableModels : (started?.models ?? []);
          const modelCatalog = isActiveStageAgy
            ? discoveredModels.length > 0
              ? mergeNormalizedModelCatalog(discoveredModels, cfg.cachedModels)
              : cfg.cachedModels.map(normalizeModelOption)
            : discoveredModels.map(normalizeModelOption);
          const activeModelObj = modelCatalog.find(
            (m) => m.id === (runtime.currentModel ?? desiredModel),
          );
          const isActiveOrch = isCloudOrchestratorModel(
            activeModelObj ?? runtime.currentModel ?? desiredModel,
          );
          const fastThought =
            activeModelObj?.thoughtLevels.find((lvl) => /low|minimal|none|off/i.test(lvl.value))
              ?.value ??
            activeModelObj?.thoughtLevels[0]?.value ??
            "low";
          const resolveModelThought = (wanted: string | null | undefined): string | null => {
            const norm = wanted?.trim();
            if (!norm) return null;
            if (!activeModelObj || activeModelObj.thoughtLevels.length === 0) return norm;
            const exact = activeModelObj.thoughtLevels.find(
              (lvl) => lvl.value.toLowerCase() === norm.toLowerCase(),
            );
            if (exact) return exact.value;
            if (norm.toLowerCase() === "low") return fastThought;
            return activeModelObj.thoughtLevels[0]?.value ?? norm;
          };
          const balancedDefaultThought = resolveModelThought("medium");
          const desiredThought =
            orchestratorModeEnabled && orchPair
              ? orchPair.planner.thoughtLevel
              : realModelTarget.isCustomOrch
                ? realModelTarget.thoughtLevel
                : isActiveOrch
                  ? null
                  : isActiveStageAgy
                    ? (resolveModelThought(activeSubagent?.thoughtLevel) ??
                      resolveModelThought(session.thoughtLevel) ??
                      resolveModelThought(cfg.defaultThoughtLevel) ??
                      balancedDefaultThought)
                    : (resolveModelThought(activeSubagent?.thoughtLevel) ??
                      resolveModelThought(session.thoughtLevel));
          if (!isActiveOrch && desiredThought && desiredThought !== runtime.currentThought) {
            await runtime.setThoughtLevel(desiredThought).catch(() => {});
            // Persist settled default thought level back to SQLite when not temporarily overridden
            // so resumed/subsequent turns don't repeat redundant `setThoughtLevel` RPC round-trips.
            if (
              !activeSubagent &&
              !isCustomOrchestratorModel(desiredRawModel) &&
              runtime.currentThought === desiredThought &&
              session.thoughtLevel !== desiredThought
            ) {
              void this.host
                .call("session.update", {
                  id: session.id,
                  thoughtLevel: desiredThought,
                })
                .catch(() => {});
            }
          }

          const referencedSnippets = resolveFileLineReferences(workingText, effectiveWorkspacePath);

          // T3-Code-inspired automatic cross-session context resolution (`agy-context://v1/session/...` or `@session:<id>`)
          let referencedSessionContexts = "";
          const crossSessionRefs = parseSessionContextRefs(workingText).filter(
            (ref) => ref.sessionId !== session.id,
          );
          if (crossSessionRefs.length > 0) {
            const perRefBudget = Math.max(2_500, Math.floor(14_000 / crossSessionRefs.length));
            const allProjects = await this.getCachedProjects().catch(() => []);
            const resolvedBlocks = await Promise.all(
              crossSessionRefs.map(async (ref) => {
                try {
                  const targetSess = await this.host.call("session.get", { id: ref.sessionId });
                  if (!targetSess) return null;
                  const targetBlocks = await this.host.call("transcript.list", {
                    sessionId: ref.sessionId,
                  });
                  const targetProj = targetSess.projectId
                    ? (allProjects.find((p) => p.id === targetSess.projectId) ?? null)
                    : null;
                  return buildSessionHandoffContext({
                    session: targetSess,
                    blocks: targetBlocks,
                    project: targetProj,
                    focusBlockId: ref.blockId ?? null,
                    isRunning: this.isSessionRunning(targetSess.id),
                    maxTotalChars: perRefBudget,
                    locale: cfg.locale,
                  }).promptBlock;
                } catch {
                  return null;
                }
              }),
            );
            referencedSessionContexts = resolvedBlocks
              .filter((item): item is string => Boolean(item))
              .join("\n\n---\n\n");
          }

          const resumedExistingSession = Boolean(
            !isCrossBackendInitialStage &&
              session.acpSessionId &&
              (!started || started.acpSessionId === session.acpSessionId),
          );
          const isSubsequentTurn = resumedExistingSession;
          // Always inject static context on first turn only and deduplicate workspace AGENTS.md
          // (Antigravity auto-discovers root AGENTS.md natively into <user_rules>).
          const skipStaticContext = isSubsequentTurn;
          const skipProjectInstructions = instSnap?.projectFile === "AGENTS.md";

          const desiredSysPrompt = systemPromptAppend?.trim() ?? "";
          const carriedNativelyByAcp =
            Boolean(desiredSysPrompt) && runtime.nativeSystemPromptApplied === desiredSysPrompt;
          const shouldInjectSystemPrompt =
            Boolean(desiredSysPrompt) &&
            !carriedNativelyByAcp &&
            (!isSubsequentTurn ||
              this.appliedSystemPromptBySession.get(session.id) !== desiredSysPrompt);
          if (desiredSysPrompt) {
            this.appliedSystemPromptBySession.set(session.id, desiredSysPrompt);
          } else {
            this.appliedSystemPromptBySession.delete(session.id);
          }

          const autoDelegateSubagents = cfg.autoDelegateSubagents !== false;
          const isWorkerSession = Boolean(session.parentSessionId);
          const rosterFingerprint =
            !activeSubagent && !isWorkerSession
              ? `${autoDelegateSubagents ? "auto" : "manual"}:${allSubs
                  .filter((s) => s.enabled)
                  .map((s) => `${s.slug}:${s.scope ?? ""}:${s.name}:${s.description}`)
                  .sort()
                  .join("|")}`
              : "";
          const forceSubagentRoster =
            Boolean(rosterFingerprint) &&
            this.appliedSubagentRosterBySession.get(session.id) !== rosterFingerprint;
          if (rosterFingerprint) {
            this.appliedSubagentRosterBySession.set(session.id, rosterFingerprint);
          } else {
            this.appliedSubagentRosterBySession.delete(session.id);
          }

          const directiveFingerprint = `${cfg.locale ?? ""}:${Boolean(cfg.showFollowUpSuggestions)}`;
          const compactSubsequentTurn =
            isSubsequentTurn &&
            this.appliedTurnDirectivesBySession.get(session.id) === directiveFingerprint;
          this.appliedTurnDirectivesBySession.set(session.id, directiveFingerprint);

          let effectiveCompactionSummary: string | null = !resumedExistingSession
            ? (checkpoints[0]?.summary ?? null)
            : null;
          let priorHistoryReplay: string | null = null;

          if (!resumedExistingSession && priorBlocks.length > 0) {
            const historyPlan = buildPriorHistoryReplay(priorBlocks, { excludeTurnId: turn.id });
            if (historyPlan.mode === "replay" && historyPlan.replayText) {
              priorHistoryReplay = historyPlan.replayText;
            } else if (historyPlan.mode === "needs_summary") {
              // Long forked / imported / restored session: synthesize a handoff checkpoint via LLM
              // with deterministic fallback so the model never wakes up amnesic.
              let restoredSummary = buildCompactionSummary(
                historyPlan.eligibleBlocks,
                effectiveCompactionSummary,
              ).summary;
              try {
                const handoffPrompt = buildCompactionLlmPrompt({
                  activeBlocks: historyPlan.eligibleBlocks,
                  priorCheckpointSummary: effectiveCompactionSummary,
                  locale: cfg.locale ?? null,
                });
                const llmRes = await this.summarizeContextWithLlm({
                  sessionId: session.id,
                  prompt: handoffPrompt,
                  desiredModelId: acc.modelId ?? cfg.defaultModelId ?? null,
                });
                const sanitized = sanitizeLlmCompactionSummary(llmRes.summary);
                if (sanitized) {
                  restoredSummary = sanitized;
                }
              } catch (err) {
                this.logger?.log(
                  "acp",
                  "warn",
                  `Auto history handoff summary fell back to deterministic mode for session=${session.id}: ${err instanceof Error ? err.message : String(err)}`,
                );
              }
              effectiveCompactionSummary = restoredSummary;
              void this.host
                .call("context.createCheckpoint", {
                  sessionId: session.id,
                  summary: restoredSummary,
                  compactedBlockCount: historyPlan.eligibleBlocks.length,
                  estimatedTokensBefore: historyPlan.estimatedTokens,
                  estimatedTokensAfter: estimateTokens(restoredSummary),
                })
                .catch(() => {});
            }
          }

          const effectivePrompt = buildEffectivePrompt({
            userText: workingText,
            sessionMode: session.mode,
            systemPrompt: shouldInjectSystemPrompt ? desiredSysPrompt : null,
            // Global instructions are unified onto ACP systemPrompt.append (with single-copy fallback above)
            globalInstructions: undefined,
            projectInstructions: instSnap?.projectContent,
            instructionsEnabled: projectInstructionsEnabled,
            skipStaticContext,
            skipProjectInstructions,
            memories,
            activeSkill,
            activeSubagent,
            availableSubagents: allSubs,
            autoDelegateSubagents,
            isWorkerSession,
            forceSubagentRoster,
            activeCustomMode,
            referencedSnippets,
            referencedSessionContexts,
            preferredLocale: cfg.locale,
            showFollowUpSuggestions: Boolean(cfg.showFollowUpSuggestions),
            compactSubsequentTurn,
            compactionSummary: effectiveCompactionSummary,
            priorHistoryReplay,
            remoteWorkspace,
          });

          if (acc.cancelled) {
            await this.finalizeTurn(acc, "cancelled", undefined, "cancelled");
            return;
          }

          // Do NOT block `session/prompt` dispatch waiting on `review.capturePreTurn` (~1.3s on
          // Windows). The snapshot runs concurrently during LLM TTFT (2-4s) and is awaited lazily
          // right before the first mutating tool call in `evaluatePermission` (or on turn settle),
          // saving ~1.3s on every read-only/Q&A turn with zero loss of rollback safety.

          if (acc.cancelled || acc.finalized) {
            await this.finalizeTurn(acc, "cancelled", undefined, "cancelled");
            return;
          }

          const isZhLocale = (cfg.locale ?? "zh-CN") === "zh-CN";
          const initialPromptToSend = acc.orchestratorState
            ? `${buildOrchestratorPlanningDirective({
                plannerLabel: acc.orchestratorState.pair.planner.label,
                executorLabel: acc.orchestratorState.pair.executor.label,
                locale: cfg.locale,
                isReview: false,
              })}\n\n---\n\n${effectivePrompt}`
            : effectivePrompt;

          this.emitEvent({
            type: "runtime_status",
            sessionId: input.sessionId,
            status: "waiting_model",
            ...(acc.orchestratorState
              ? {
                  message: isZhLocale
                    ? `规划阶段 · ${acc.orchestratorState.pair.planner.label}`
                    : `Planning · ${acc.orchestratorState.pair.planner.label}`,
                }
              : {}),
          });

          let textLenBeforeStage = acc.totalTextContent.length;
          let res = await this.dispatchPromptAndWaitWithSteers(
            acc,
            runtime,
            turn.id,
            initialPromptToSend,
            input.attachments,
          );
          if (acc.finalized) {
            return;
          }
          await acc.persistChain.catch(() => {});
          let lastStageHadText =
            acc.totalTextContent.length > textLenBeforeStage || acc.textContent.trim().length > 0;

          // Unified Plan-and-Execute + Fan-In Barrier loop inside the same turn & context
          const MAX_SYNC_BARRIER_PASSES = 3;
          let barrierPass = 0;
          while (!acc.cancelled && !acc.finalized) {
            if (
              res.turnFailure &&
              !acc.cancelled &&
              (!lastStageHadText || res.turnFailure.kind === "quota_exhausted")
            ) {
              break;
            }

            // Branch A: Orchestrator Planner <-> Executor handoffs
            if (acc.orchestratorState) {
              const st = acc.orchestratorState;
              let pending = st.pendingHandoff;
              st.pendingHandoff = null;

              if (!pending) {
                pending = resolveAutomaticOrchestratorHandoff({
                  phase: st.phase,
                  handoffCount: st.handoffCount,
                  maxHandoffs: MAX_ORCHESTRATOR_HANDOFFS,
                  userSteeredDuringExec: st.userSteeredDuringExec,
                  reviewDueTriggered: st.reviewDueTriggered,
                  lastStageHadText,
                  hasTurnFailure: Boolean(res.turnFailure),
                  locale: cfg.locale,
                });
              }

              if (
                !pending &&
                st.phase === "planning" &&
                st.planReadOnlyBlocked &&
                !lastStageHadText &&
                !res.turnFailure &&
                st.planReadOnlyRecoveryCount < 1
              ) {
                st.planReadOnlyBlocked = false;
                st.planReadOnlyRecoveryCount += 1;
                const recoveryPrompt = isZhLocale
                  ? "[规划阶段只读锁恢复]\n你刚才调用的写入/编辑/桌面操作工具因规划阶段只读锁被系统拦截。请勿在规划阶段直接修改文件，请立即调用 `orchestrator_exit_plan({ plan })` 将具体修改方案移交 Executor 执行（若纯属无需改动的问答，请直接回复用户）。"
                  : "[PLANNER READ-ONLY RECOVERY]\nYour previous mutating tool call was blocked by the Planner read-only lock. Do not edit files in the Planner phase; call `orchestrator_exit_plan({ plan })` now to hand off edits to the Executor (or answer the user directly if no edits are needed).";
                textLenBeforeStage = acc.totalTextContent.length;
                res = await this.dispatchPromptAndWaitWithSteers(
                  acc,
                  runtime,
                  turn.id,
                  recoveryPrompt,
                  [],
                );
                if (acc.finalized) {
                  return;
                }
                await acc.persistChain.catch(() => {});
                lastStageHadText =
                  acc.totalTextContent.length > textLenBeforeStage ||
                  acc.textContent.trim().length > 0;
                continue;
              }

              if (pending && st.handoffCount < MAX_ORCHESTRATOR_HANDOFFS) {
                st.handoffCount += 1;
                await this.snapshotAndResetStageTokens(acc);
                await this.sealActiveThinkingSegment(acc);
                await this.sealActiveTextSegment(acc);

                let nextPromptText = "";
                if (pending.type === "exit_plan") {
                  const noticeText = isZhLocale
                    ? `⚡ 规划完成，交棒执行：${st.pair.planner.label} → ${st.pair.executor.label}`
                    : `⚡ Plan ready — handing off to Executor: ${st.pair.planner.label} → ${st.pair.executor.label}`;
                  await this.emitOrchestratorPhaseNotice(acc, noticeText);

                  if (st.executorBackend.id !== st.activeBackendId) {
                    let nextRuntime = st.roleRuntimes.get(st.executorBackend.id);
                    if (!nextRuntime || !nextRuntime.isRunning) {
                      nextRuntime = await this.ensureOrchestratorRoleRuntime({
                        sessionId: session.id,
                        sessionBackendId: sessionBackend.id,
                        targetBackend: st.executorBackend,
                        cwd,
                        additionalDirs: effectiveAdditionalDirs,
                        mcpServers,
                        systemPromptAppend,
                        cfg,
                        activeProfile,
                        resolvedAgyPath,
                        effectiveWorkspacePath,
                      });
                      st.roleRuntimes.set(st.executorBackend.id, nextRuntime);
                    }
                    runtime = nextRuntime;
                    st.activeBackendId = st.executorBackend.id;
                  }

                  if (
                    st.pair.executor.modelId &&
                    st.pair.executor.modelId.trim().length > 0 &&
                    st.pair.executor.modelId !== runtime.currentModel
                  ) {
                    await runtime.setModel(st.pair.executor.modelId).catch(() => {});
                  }
                  if (
                    st.pair.executor.thoughtLevel &&
                    st.pair.executor.thoughtLevel !== runtime.currentThought
                  ) {
                    await runtime.setThoughtLevel(st.pair.executor.thoughtLevel).catch(() => {});
                  }
                  st.phase = "executing";
                  st.execToolCallsSinceReview = 0;
                  st.reviewDueTriggered = false;
                  st.userSteeredDuringExec = false;
                  st.planReadOnlyBlocked = false;
                  acc.modelId =
                    runtime.currentModel ??
                    (st.pair.executor.modelId || st.executorBackend.label);

                  this.emitEvent({
                    type: "runtime_status",
                    sessionId: input.sessionId,
                    status: "waiting_model",
                    message: isZhLocale
                      ? `执行阶段 · ${st.pair.executor.label}`
                      : `Executing · ${st.pair.executor.label}`,
                  });
                  nextPromptText = buildOrchestratorExecutionPrompt({
                    plan: pending.plan,
                    plannerLabel: st.pair.planner.label,
                    executorLabel: st.pair.executor.label,
                    locale: cfg.locale,
                    reviewCadenceCalls: ORCHESTRATOR_REVIEW_CADENCE_CALLS,
                  });
                  if (!st.initializedBackends.has(st.executorBackend.id)) {
                    st.initializedBackends.add(st.executorBackend.id);
                    const contextHeader = isZhLocale
                      ? `[跨后端上下文接力]\n用户原始请求：${workingText}${
                          effectiveCompactionSummary
                            ? `\n前序会话摘要：${effectiveCompactionSummary.slice(0, 1500)}`
                            : ""
                        }\n\n---\n\n`
                      : `[CROSS-BACKEND HANDOFF CONTEXT]\nOriginal user request: ${workingText}${
                          effectiveCompactionSummary
                            ? `\nPrior session summary: ${effectiveCompactionSummary.slice(0, 1500)}`
                            : ""
                        }\n\n---\n\n`;
                    nextPromptText = `${contextHeader}${nextPromptText}`;
                  }
                } else {
                  const noticeText = isZhLocale
                    ? `🔄 交回规划复核：${st.pair.executor.label} → ${st.pair.planner.label}`
                    : `🔄 Returning to Planner for review: ${st.pair.executor.label} → ${st.pair.planner.label}`;
                  await this.emitOrchestratorPhaseNotice(acc, noticeText);

                  if (st.plannerBackend.id !== st.activeBackendId) {
                    let nextRuntime = st.roleRuntimes.get(st.plannerBackend.id);
                    if (!nextRuntime || !nextRuntime.isRunning) {
                      nextRuntime = await this.ensureOrchestratorRoleRuntime({
                        sessionId: session.id,
                        sessionBackendId: sessionBackend.id,
                        targetBackend: st.plannerBackend,
                        cwd,
                        additionalDirs: effectiveAdditionalDirs,
                        mcpServers,
                        systemPromptAppend,
                        cfg,
                        activeProfile,
                        resolvedAgyPath,
                        effectiveWorkspacePath,
                      });
                      st.roleRuntimes.set(st.plannerBackend.id, nextRuntime);
                    }
                    runtime = nextRuntime;
                    st.activeBackendId = st.plannerBackend.id;
                  }

                  if (
                    st.pair.planner.modelId &&
                    st.pair.planner.modelId.trim().length > 0 &&
                    st.pair.planner.modelId !== runtime.currentModel
                  ) {
                    await runtime.setModel(st.pair.planner.modelId).catch(() => {});
                  }
                  if (
                    st.pair.planner.thoughtLevel &&
                    st.pair.planner.thoughtLevel !== runtime.currentThought
                  ) {
                    await runtime.setThoughtLevel(st.pair.planner.thoughtLevel).catch(() => {});
                  }
                  const hadUserSteer = st.userSteeredDuringExec;
                  st.phase = "planning";
                  st.execToolCallsSinceReview = 0;
                  st.reviewDueTriggered = false;
                  st.userSteeredDuringExec = false;
                  st.planReadOnlyBlocked = false;
                  acc.modelId =
                    runtime.currentModel ??
                    (st.pair.planner.modelId || st.plannerBackend.label);

                  this.emitEvent({
                    type: "runtime_status",
                    sessionId: input.sessionId,
                    status: "waiting_model",
                    message: isZhLocale
                      ? `复核规划 · ${st.pair.planner.label}`
                      : `Plan Review · ${st.pair.planner.label}`,
                  });
                  nextPromptText = buildOrchestratorPlanningDirective({
                    plannerLabel: st.pair.planner.label,
                    executorLabel: st.pair.executor.label,
                    locale: cfg.locale,
                    isReview: true,
                    reviewReason: pending.reason,
                    userSteered: hadUserSteer,
                  });
                  if (!st.initializedBackends.has(st.plannerBackend.id)) {
                    st.initializedBackends.add(st.plannerBackend.id);
                    const contextHeader = isZhLocale
                      ? `[跨后端上下文接力]\n用户原始请求：${workingText}${
                          effectiveCompactionSummary
                            ? `\n前序会话摘要：${effectiveCompactionSummary.slice(0, 1500)}`
                            : ""
                        }\n\n---\n\n`
                      : `[CROSS-BACKEND HANDOFF CONTEXT]\nOriginal user request: ${workingText}${
                          effectiveCompactionSummary
                            ? `\nPrior session summary: ${effectiveCompactionSummary.slice(0, 1500)}`
                            : ""
                        }\n\n---\n\n`;
                    nextPromptText = `${contextHeader}${nextPromptText}`;
                  }
                }

                if (acc.cancelled || acc.finalized) break;
                textLenBeforeStage = acc.totalTextContent.length;
                res = await this.dispatchPromptAndWaitWithSteers(
                  acc,
                  runtime,
                  turn.id,
                  nextPromptText,
                  [],
                );
                if (acc.finalized) {
                  return;
                }
                await acc.persistChain.catch(() => {});
                lastStageHadText =
                  acc.totalTextContent.length > textLenBeforeStage ||
                  acc.textContent.trim().length > 0;
                continue;
              }
            }

            // Branch A2: Universal recovery when upstream ACP terminates a stage without any
            // assistant text right after a policy denial, user denial, or tool execution failure.
            // Prevents turns (normal, plan mode, and delegated subagents) from silently halting.
            if (
              !res.turnFailure &&
              !lastStageHadText &&
              acc.autoRecoveryCount < MAX_TURN_AUTO_RECOVERIES &&
              (acc.policyDeniedTools.length > 0 ||
                acc.userDeniedTools.length > 0 ||
                acc.failedToolsInStage.length > 0)
            ) {
              const recoveryPrompt = buildToolFailureRecoveryPrompt({
                policyDeniedTools: acc.policyDeniedTools.splice(0),
                userDeniedTools: acc.userDeniedTools.splice(0),
                failedTools: acc.failedToolsInStage.splice(0),
                isPlanTurn: acc.isPlanTurn,
                isWorkerSession: Boolean(session.parentSessionId),
                locale: cfg.locale,
              });
              if (recoveryPrompt) {
                acc.autoRecoveryCount += 1;
                await this.snapshotAndResetStageTokens(acc);
                await this.sealActiveThinkingSegment(acc);
                await this.sealActiveTextSegment(acc);
                this.logger?.log(
                  "acp",
                  "info",
                  `Auto-recovering turn=${turn.id} session=${session.id} after tool denial/failure without assistant reply (attempt=${acc.autoRecoveryCount}/${MAX_TURN_AUTO_RECOVERIES}, prevStopReason=${res.stopReason})`,
                );
                this.emitEvent({
                  type: "runtime_status",
                  sessionId: input.sessionId,
                  status: "waiting_model",
                  message: isZhLocale
                    ? "部分工具执行受限或失败，正在自动切换方案继续..."
                    : "Tool execution was blocked or failed; automatically continuing with fallback...",
                });
                textLenBeforeStage = acc.totalTextContent.length;
                res = await this.dispatchPromptAndWaitWithSteers(
                  acc,
                  runtime,
                  turn.id,
                  recoveryPrompt,
                  [],
                );
                if (acc.finalized) {
                  return;
                }
                await acc.persistChain.catch(() => {});
                lastStageHadText =
                  acc.totalTextContent.length > textLenBeforeStage ||
                  acc.textContent.trim().length > 0;
                continue;
              }
            }

            // Branch B: Engine-level Fan-In Barrier Gate for synchronous delegated children
            if (
              barrierPass < MAX_SYNC_BARRIER_PASSES &&
              this.awaitPendingSyncChildren &&
              res.stopReason === "end_turn"
            ) {
              if (this.hasPendingSyncChildren?.(acc.sessionId)) {
                this.emitEvent({
                  type: "runtime_status",
                  sessionId: input.sessionId,
                  status: "waiting_model",
                  message: "正在等待全部子智能体执行完成并统一汇总...",
                });
              }
              const barrier = await this.awaitPendingSyncChildren(acc.sessionId, {
                isCancelled: () => Boolean(acc.cancelled || acc.finalized),
              });
              if (!barrier || acc.cancelled || acc.finalized) {
                break;
              }
              barrierPass += 1;
              await this.snapshotAndResetStageTokens(acc);
              await this.sealActiveThinkingSegment(acc);
              await this.sealActiveTextSegment(acc);
              this.emitEvent({
                type: "runtime_status",
                sessionId: input.sessionId,
                status: "waiting_model",
                message: `全部 ${barrier.count} 个子智能体已返回，正在综合生成最终结论...`,
              });
              textLenBeforeStage = acc.totalTextContent.length;
              res = await this.dispatchPromptAndWaitWithSteers(
                acc,
                runtime,
                turn.id,
                barrier.summaryPrompt,
                [],
              );
              if (acc.finalized) {
                return;
              }
              await acc.persistChain.catch(() => {});
              lastStageHadText =
                acc.totalTextContent.length > textLenBeforeStage ||
                acc.textContent.trim().length > 0;
              continue;
            }

            break;
          }

          this.logger?.log(
            "acp",
            "info",
            `Turn ${turn.id} finished for session=${session.id} (stopReason=${res.stopReason}${res.turnFailure ? `, nativeFailure=${res.turnFailure.kind}` : ""})`,
          );
          if (
            res.turnFailure &&
            !acc.cancelled &&
            (!lastStageHadText || res.turnFailure.kind === "quota_exhausted")
          ) {
            const failure = res.turnFailure;
            if (failure.kind === "quota_exhausted" && acc.modelId) {
              this.recordRateLimitHit(
                acc.modelId,
                1,
                failure.message,
                session.backendId?.trim() || "antigravity",
              );
            }
            this.emitEvent({
              type: "error",
              sessionId: input.sessionId,
              message: failure.message,
            });
            await this.host.call("transcript.appendBlock", {
              sessionId: input.sessionId,
              turnId: turn.id,
              role: "system",
              kind: "text",
              payload: { text: failure.message, isError: true, failureKind: failure.kind },
            });
            await this.finalizeTurn(acc, "error", failure.message, "error");
            return;
          }
          await this.finalizeTurn(
            acc,
            res.stopReason === "cancelled" || acc.cancelled ? "cancelled" : "completed",
            undefined,
            res.stopReason,
          );
        } catch (err) {
          if (acc.finalized) {
            return;
          }
          const message = err instanceof Error ? err.message : String(err);
          this.logger?.log(
            "acp",
            "error",
            `Turn ${turn.id} error (session=${session.id}): ${message}`,
          );
          this.emitEvent({
            type: "error",
            sessionId: input.sessionId,
            message,
          });
          await this.host.call("transcript.appendBlock", {
            sessionId: input.sessionId,
            turnId: turn.id,
            role: "system",
            kind: "text",
            payload: { text: `Error: ${message}`, isError: true },
          });
          await this.finalizeTurn(acc, "error", message, "error");
        }
      })();

      return { turnId: turn.id };
    } catch (err) {
      if (!turnEnteredActive) {
        this.notifyTurnFinished({
          sessionId: input.sessionId,
          turnId: `setup_failed_${crypto.randomUUID().slice(0, 8)}`,
          status: "failed",
        });
      }
      throw err;
    } finally {
      this.startingTurnSessions.delete(input.sessionId);
      this.cancelledStartingSessions.delete(input.sessionId);
    }
  }

  private async finalizeTurn(
    acc: TurnAccumulator,
    status: "completed" | "cancelled" | "error",
    errorMessage?: string,
    stopReason = status === "completed" ? "end_turn" : status,
  ): Promise<void> {
    if (acc.finalized) return;
    acc.finalized = true;
    if (acc.cancelForceTimer) {
      clearTimeout(acc.cancelForceTimer);
      acc.cancelForceTimer = undefined;
    }

    // Wait for all queued streaming writes to settle before finalizing blocks & turn status
    await acc.persistChain.catch(() => {});

    this.activeTurns.delete(acc.sessionId);
    this.clearPendingInteractionsForSession(acc.sessionId);
    const hadOrchState = Boolean(acc.orchestratorState);
    acc.orchestratorState = undefined;
    if (hadOrchState) {
      await this.pool.closeSessionSlotsByPrefix(`${acc.sessionId}::orch::`).catch(() => {});
    }
    if (status === "completed") {
      this.clearRateLimitForModel(acc.modelId);
    }
    this.onRunningChanged?.();

    // Settle any tool_call blocks that never received a terminal status update
    const terminalToolStatus = status === "completed" ? "completed" : "failed";
    for (const entry of acc.toolStates.values()) {
      if (entry.payload.status === "in_progress" || entry.payload.status === "pending") {
        entry.payload.status = terminalToolStatus;
        await this.host
          .call("transcript.updateBlock", {
            id: entry.blockId,
            payload: entry.payload,
          })
          .catch(() => {});
      }
    }

    // Flush final text/thinking blocks
    if (acc.textBlockId && acc.textContent) {
      await this.host
        .call("transcript.updateBlock", {
          id: acc.textBlockId,
          payload: { text: acc.textContent },
        })
        .catch(() => {});
    }
    await this.sealActiveThinkingSegment(acc);

    // Post-turn Git review snapshot optimization (P0-1):
    // 1. Pure Q&A / read-only turns (`!acc.hasFileSystemMutation`) cannot have modified workspace
    //    files, so skip `review.capturePostTurn` entirely and reuse `preTreeOid` (saves ~1.0-1.3s/turn).
    // 2. Mutating turns commit `turn.finish` and unlock the UI immediately via `turn_completed`,
    //    then capture Git diff snapshots asynchronously in the background and emit `artifacts_updated`.
    const postTreeOid: string | null = !acc.hasFileSystemMutation ? acc.preTreeOid : null;

    const estimateFallbackTokens = (text: string): number => {
      if (!text) return 0;
      let cjk = 0;
      for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (
          (code >= 0x4e00 && code <= 0x9fff) ||
          (code >= 0x3400 && code <= 0x4dbf) ||
          (code >= 0x3000 && code <= 0x303f) ||
          (code >= 0xff00 && code <= 0xffef)
        ) {
          cjk += 1;
        }
      }
      return Math.max(1, Math.ceil(cjk / 1.5 + (text.length - cjk) / 3.8));
    };

    const totalInputTokens = acc.accumulatedInputTokens + acc.inputTokens;
    const totalRawOutputTokens = acc.accumulatedOutputTokens + acc.outputTokens;
    const totalRawThinkingTokens = acc.accumulatedThinkingTokens + acc.thinkingTokens;
    const totalCachedReadTokens = acc.accumulatedCachedReadTokens + acc.cachedReadTokens;
    const totalActiveDecodeMs = acc.accumulatedActiveDecodeMs + acc.activeDecodeMs;

    const finalOutputTokens =
      totalRawOutputTokens > 0
        ? totalRawOutputTokens
        : estimateFallbackTokens(acc.totalTextContent || acc.textContent);
    const finalThinkingTokens =
      totalRawThinkingTokens > 0
        ? totalRawThinkingTokens
        : estimateFallbackTokens(acc.totalThinkingContent || acc.thinkingContent);

    await this.host
      .call("turn.finish", {
        turnId: acc.turnId,
        status,
        postTreeOid,
        inputTokens: totalInputTokens,
        outputTokens: finalOutputTokens,
        thinkingTokens: finalThinkingTokens,
        cachedReadTokens: totalCachedReadTokens,
        ttftMs: acc.ttftMs,
        activeDecodeMs: totalActiveDecodeMs > 0 ? totalActiveDecodeMs : null,
      })
      .catch(() => {});

    // Emit turn_completed STRICTLY AFTER all blocks and turn.finish are committed to SQLite
    // so renderer refreshActiveTranscript() never observes a stale status="running" turn.
    this.emitEvent({
      type: "turn_completed",
      sessionId: acc.sessionId,
      turnId: acc.turnId,
      stopReason,
      status,
      error: errorMessage,
      ttftMs: acc.ttftMs,
      activeDecodeMs: totalActiveDecodeMs > 0 ? totalActiveDecodeMs : undefined,
    });

    if (this.turnSettledListeners.size > 0) {
      const settledInfo = {
        sessionId: acc.sessionId,
        status,
        finalText: (acc.totalTextContent || acc.textContent || "").trim(),
        errorMessage,
      };
      for (const listener of this.turnSettledListeners) {
        try {
          listener(settledInfo);
        } catch {
          // Isolate listener errors
        }
      }
    }

    this.notifyTurnFinished({
      sessionId: acc.sessionId,
      turnId: acc.turnId,
      status: (status === "error" ? "failed" : status) as "completed" | "failed" | "cancelled",
    });

    // Fire deterministic Stop lifecycle hooks asynchronously after turn settlement
    void runLifecycleHooks(
      {
        event: "Stop",
        sessionId: acc.sessionId,
        projectPath: acc.projectPath,
        status,
        stopReason,
      },
      {
        onUntrustedSkipped: (info) => this.notifyUntrustedProjectHooks(acc.sessionId, info),
        onLog: (level, message) => this.logger?.log("main", level, message),
      },
    ).catch(() => {});

    // Asynchronously refine first-turn placeholder title via lightweight isolated LLM call
    if (
      status === "completed" &&
      acc.autoTitleSeed &&
      (acc.totalTextContent || acc.textContent).trim().length > 0
    ) {
      void this.refineAutoTitleAsync(acc).catch(() => {});
    }

    // Settle any lingering `in_progress` session todos in the background so TaskDock never stays spinning after idle
    void this.host
      .call("todo.list", { sessionId: acc.sessionId })
      .then(async (existingTodos) => {
        const settled = settleTodosOnTurnEnd(existingTodos, status);
        if (!settled) return;
        await this.host.call("todo.replace", { sessionId: acc.sessionId, todos: settled });
        this.emitEvent({ type: "todos_updated", sessionId: acc.sessionId });
      })
      .catch(() => {});

    if (acc.hasFileSystemMutation && acc.projectPath) {
      const capturedProjectPath = acc.projectPath;
      void (async () => {
        try {
          const resolvedPreTreeOid =
            acc.preTreeOid ??
            (acc.preTreeOidPromise ? await acc.preTreeOidPromise.catch(() => null) : null);
          if (!resolvedPreTreeOid) return;
          const res = await this.host.call("review.capturePostTurn", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            projectPath: capturedProjectPath,
            preTreeOid: resolvedPreTreeOid,
          });
          if (res.snapshots.length > 0) {
            this.emitEvent({ type: "artifacts_updated", sessionId: acc.sessionId });
          }
        } catch {
          // non-fatal background review snapshot
        }
      })();
    }

    // Update Plan execution state if this turn executed an approved plan
    if (acc.planApprovalId) {
      const nextExec = status === "completed" ? "completed" : "interrupted";
      await this.host
        .call("plan.updateExecutionState", { id: acc.planApprovalId, executionState: nextExec })
        .catch(() => {});
      this.emitEvent({ type: "plan_updated", sessionId: acc.sessionId });
    }

    // Record structured ModeRun round & budget accounting, then transition out of "running"
    // so finished or idle turns never leave the Goal status bar stuck ticking as "执行中".
    if (acc.modeRunId) {
      const existingModeRun = await this.host
        .call("modeRun.get", { sessionId: acc.sessionId })
        .catch(() => null);
      const isAlreadyTerminalOrUserPaused =
        existingModeRun?.state === "completed" ||
        existingModeRun?.state === "stopped" ||
        existingModeRun?.state === "failed" ||
        (status === "cancelled" && existingModeRun?.state === "paused");

      if (!isAlreadyTerminalOrUserPaused) {
        const deltaTokens = totalInputTokens + finalOutputTokens + finalThinkingTokens;
        const toolEntries = [...acc.toolStates.values()];
        const nextStageId = inferModeRunStage({
          toolTitles: toolEntries.map((t) => t.payload.title),
          toolKinds: toolEntries.map((t) => t.payload.kind),
          status,
          assistantText: acc.textContent || acc.totalTextContent,
        });
        const recorded = await this.host
          .call("modeRun.recordRound", { id: acc.modeRunId, deltaTokens, stageId: nextStageId })
          .catch(() => null);
        const nextAction = resolvePostTurnModeRunAction({
          status,
          assistantText: acc.textContent || acc.totalTextContent,
          currentState: recorded?.state ?? existingModeRun?.state,
        });
        if (nextAction === "finish") {
          await this.host
            .call("modeRun.finish", {
              id: acc.modeRunId,
              completionReport: {
                summary: `Completed after ${recorded?.roundsCompleted ?? 1} round(s), ${(recorded?.tokensUsed ?? deltaTokens).toLocaleString()} tokens.`,
                roundsCompleted: recorded?.roundsCompleted ?? 1,
                tokensUsed: recorded?.tokensUsed ?? deltaTokens,
              },
            })
            .catch(() => {});
        } else if (nextAction === "stop") {
          await this.host.call("modeRun.stop", { id: acc.modeRunId }).catch(() => {});
        } else if (nextAction === "pause") {
          await this.host
            .call("modeRun.pause", {
              id: acc.modeRunId,
              waitReason: status === "error" ? "turn_error" : "waiting_user",
            })
            .catch(() => {});
        }
      }
      this.emitEvent({ type: "mode_run_updated", sessionId: acc.sessionId });
    }

    // If this was a Plan mode turn that produced a plan, create a pending PlanApproval
    if (acc.isPlanTurn && status === "completed" && acc.textContent.trim().length > 0) {
      await this.host
        .call("plan.createPending", {
          sessionId: acc.sessionId,
          turnId: acc.turnId,
          title: "Implementation Plan",
          planMarkdown: acc.textContent,
        })
        .catch(() => {});
      this.emitEvent({ type: "plan_updated", sessionId: acc.sessionId });
    }

    // Notify any background waiters (e.g., SchedulerService) that this turn has finalized
    const waiters = this.turnCompletionWaiters.get(acc.turnId);
    if (waiters) {
      this.turnCompletionWaiters.delete(acc.turnId);
      for (const resolve of waiters) {
        resolve({ status, error: errorMessage });
      }
    }

    if (this.onNotify && (status === "completed" || status === "error")) {
      const [sess, cfg] = await Promise.all([
        this.host.call("session.get", { id: acc.sessionId }).catch(() => null),
        this.getConfig().catch(() => null),
      ]);
      const isZh = (cfg?.locale ?? this.cachedConfig?.locale ?? "zh-CN") === "zh-CN";
      const sessTitle = sess?.title ?? (isZh ? "AGY 会话" : "AGY Session");
      if (status === "error") {
        this.onNotify({
          kind: "turn_error",
          title: isZh ? `执行失败 · ${sessTitle}` : `Turn failed · ${sessTitle}`,
          body: (
            errorMessage ??
            (isZh ? "智能体执行过程中发生错误。" : "An error occurred during agent execution.")
          ).slice(0, 180),
          sessionId: acc.sessionId,
          alwaysRecord: true,
        });
      } else {
        const preview = (acc.totalTextContent || acc.textContent).trim();
        this.onNotify({
          kind: "turn_completed",
          title: isZh ? `已完成 · ${sessTitle}` : `Completed · ${sessTitle}`,
          body: preview || (isZh ? "本轮回复已完成。" : "Agent turn finished."),
          sessionId: acc.sessionId,
          alwaysRecord: Boolean(sess?.isScheduled || sess?.parentSessionId),
        });
      }
    }

    // If config/MCP/plugins/roots changed mid-turn, tear down the old runtime now
    // so the next turn (including any queued prompt below) spawns with fresh settings.
    if (this.staleRuntimeSessions.delete(acc.sessionId)) {
      await this.pool.closeSession(acc.sessionId).catch(() => {});
      await this.pool.closeSessionSlotsByPrefix(`${acc.sessionId}::orch::`).catch(() => {});
    }

    // Drain queued prompts for this session; only fire `notify_when_idle` once the session
    // genuinely settles to idle (no remaining queued turn immediately starting).
    const queue = this.promptQueues.get(acc.sessionId);
    if (queue && queue.length > 0 && (status !== "cancelled" || acc.preserveQueueOnCancel)) {
      const [next, ...rest] = queue;
      if (rest.length === 0) {
        this.promptQueues.delete(acc.sessionId);
      } else {
        this.promptQueues.set(acc.sessionId, rest);
      }
      this.emitEvent({ type: "queue_updated", sessionId: acc.sessionId, queue: rest });
      if (next) {
        void this.executeTurn({
          sessionId: acc.sessionId,
          text: next.text,
          attachments: next.attachments,
        });
        return;
      }
    }

    this.onTurnSettled?.({
      sessionId: acc.sessionId,
      turnId: acc.turnId,
      status,
      replyPreview: (acc.totalTextContent || acc.textContent).trim(),
      error: errorMessage,
    });
  }

  private clearPendingInteractionsForSession(sessionId: string): void {
    for (const [reqId, entry] of this.pendingPermissions) {
      if (entry.request.sessionId === sessionId) {
        this.pendingPermissions.delete(reqId);
        entry.resolve({ decision: "deny" });
      }
    }
    for (const [reqId, entry] of this.pendingAsks) {
      if (entry.request.sessionId === sessionId) {
        this.pendingAsks.delete(reqId);
        entry.resolve({ optionIds: [] });
      }
    }
  }

  async cancelTurn(sessionId: string): Promise<void> {
    if (this.startingTurnSessions.has(sessionId)) {
      this.cancelledStartingSessions.add(sessionId);
    }
    const active = this.activeTurns.get(sessionId);
    if (active) {
      active.cancelled = true;
      if (!active.finalized && !active.cancelForceTimer) {
        const timer = setTimeout(() => {
          active.cancelForceTimer = undefined;
          if (active.finalized || this.activeTurns.get(sessionId) !== active) return;
          this.logger?.log(
            "acp",
            "warn",
            `Turn ${active.turnId} did not settle within ${CANCEL_FORCE_SETTLE_MS}ms after cancel (session=${sessionId}); force-closing ACP session handle and finalizing as cancelled.`,
          );
          void this.pool.closeSession(sessionId).catch(() => {});
          void this.pool.closeSessionSlotsByPrefix(`${sessionId}::orch::`).catch(() => {});
          void this.finalizeTurn(active, "cancelled", undefined, "cancelled").catch(() => {});
        }, CANCEL_FORCE_SETTLE_MS);
        timer.unref?.();
        active.cancelForceTimer = timer;
      }
    }
    this.onTurnCancelled?.(sessionId);
    if (this.promptQueues.has(sessionId)) {
      this.promptQueues.delete(sessionId);
      this.emitEvent({ type: "queue_updated", sessionId, queue: [] });
    }
    // Reject pending permissions/asks for this session so the runtime unblocks cleanly
    this.clearPendingInteractionsForSession(sessionId);
    const runtime = this.getActiveTurnRuntime(sessionId);
    if (runtime) {
      let cancelTimeout: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          runtime.cancel().catch(() => {}),
          new Promise<void>((resolve) => {
            cancelTimeout = setTimeout(resolve, CANCEL_FORCE_SETTLE_MS + 500);
            cancelTimeout.unref?.();
          }),
        ]);
      } finally {
        if (cancelTimeout) clearTimeout(cancelTimeout);
      }
    }
  }

  async closeSession(sessionId: string): Promise<void> {
    this.staleRuntimeSessions.delete(sessionId);
    this.appliedSystemPromptBySession.delete(sessionId);
    this.appliedSubagentRosterBySession.delete(sessionId);
    this.appliedTurnDirectivesBySession.delete(sessionId);
    this.onSessionClosed?.(sessionId);
    await this.cancelTurn(sessionId);
    await this.pool.closeSession(sessionId);
    await this.pool.closeSessionSlotsByPrefix(`${sessionId}::orch::`).catch(() => {});
  }

  async shutdown(): Promise<void> {
    this.cancelPendingPreattach();
    await this.authManager.cancelLogin();
    const activeAuthBackendIds = [...this.authFlowsByBackend.keys()];
    await Promise.allSettled(activeAuthBackendIds.map((id) => this.cleanupBackendAuthFlow(id)));
    this.authFlowsByBackend.clear();
    await this.pool.stopAll();
  }

  /**
   * Backfills the compact `{ ok: true, visualRender }` output onto the active turn's `html_render`
   * tool call block and emits a live `tool_call` update so Desktop, Mobile, and LAN WebUI render
   * the inline visual card immediately even when upstream ACP runtimes omit MCP tool outputs.
   */
  recordRenderedVisual(
    sessionId: string,
    visualRender: { visualId: string; title: string; height: number },
  ): void {
    const acc = this.activeTurns.get(sessionId);
    if (!acc || acc.finalized) return;
    const outputJson = JSON.stringify({ ok: true, visualRender });

    const applyToExisting = async (): Promise<boolean> => {
      const candidates = [...acc.toolStates.values()].reverse();
      const target =
        candidates.find(
          (entry) =>
            !entry.payload.output &&
            isVisualRenderToolCall({
              toolCallId: entry.payload.toolCallId,
              title: entry.payload.title,
              kind: entry.payload.kind,
              rawInput: entry.payload.rawInput,
            }),
        ) ??
        candidates.find(
          (entry) =>
            !entry.payload.output &&
            typeof entry.payload.rawInput?.title === "string" &&
            entry.payload.rawInput.title.trim() === visualRender.title.trim(),
        );
      if (!target) return false;
      target.payload = {
        ...target.payload,
        status: "completed",
        output: outputJson,
      };
      await this.host
        .call("transcript.updateBlock", { id: target.blockId, payload: target.payload })
        .catch(() => {});
      this.emitEvent({
        type: "tool_call",
        sessionId: acc.sessionId,
        turnId: acc.turnId,
        toolCallId: target.payload.toolCallId,
        title: target.payload.title,
        kind: target.payload.kind,
        status: "completed",
        rawInput: target.payload.rawInput,
        output: outputJson,
        changedPaths: target.payload.changedPaths,
      });
      return true;
    };

    acc.persistChain = acc.persistChain
      .then(async () => {
        const applied = await applyToExisting();
        if (!applied) {
          if (!acc.pendingVisualOutputs) acc.pendingVisualOutputs = [];
          acc.pendingVisualOutputs.push({ title: visualRender.title, output: outputJson });
        }
      })
      .catch(() => {});
  }

  private makeCallbacks(
    allowedRoots: string[] = [],
    options?: { backendId?: string; backendKind?: AgentBackendKind; isAuxiliarySlot?: boolean },
  ) {
    const backendKind = options?.backendKind ?? "antigravity";
    const backendId = options?.backendId?.trim() || (backendKind === "antigravity" ? "antigravity" : "");
    const isAuxiliarySlot = Boolean(options?.isAuxiliarySlot);
    return {
      onEvent: (event: AcpNormalizedEvent) => {
        // Hold `turn_completed` until finalizeTurn() finishes flushing blocks & `turn.finish` to SQLite,
        // but capture protocol-measured TTFT / activeDecodeMs even if the backend omitted PromptResponse.usage.
        if (event.type === "turn_completed") {
          const acc = this.activeTurns.get(event.sessionId);
          if (acc) {
            if (acc.ttftMs === null && typeof event.ttftMs === "number" && event.ttftMs >= 0) {
              acc.ttftMs = Math.round(event.ttftMs);
            }
            if (typeof event.activeDecodeMs === "number" && event.activeDecodeMs >= 0) {
              acc.activeDecodeMs = Math.max(acc.activeDecodeMs, Math.round(event.activeDecodeMs));
            }
          }
          return;
        }
        if (event.type === "config_options_updated") {
          if (isAuxiliarySlot) {
            return;
          }
          if (backendKind !== "antigravity" && !backendId) {
            return;
          }
        }
        if (event.type === "available_commands_updated" && isAuxiliarySlot) {
          return;
        }
        let outgoingEvent: AcpNormalizedEvent = event;
        if (event.type === "config_options_updated" && event.models.length > 0) {
          if (backendKind === "antigravity") {
            const mergedModels = mergeNormalizedModelCatalog(
              event.models,
              this.cachedConfig?.cachedModels ?? [],
            );
            const activeModelObj =
              mergedModels.find((m) => m.id === event.currentModelId) ?? event.currentModelId;
            outgoingEvent = {
              ...event,
              backendId: "antigravity",
              models: mergedModels,
              currentThoughtLevel: isCloudOrchestratorModel(activeModelObj)
                ? null
                : event.currentThoughtLevel,
            };
          } else {
            const prevBackendModels = this.cachedConfig?.cachedBackendModels?.[backendId] ?? [];
            const mergedModels = mergeNormalizedModelCatalog(event.models, prevBackendModels);
            const prevSig = prevBackendModels
              .map((m) => `${m.id}:${m.thoughtLevels.length}`)
              .join(",");
            const nextSig = mergedModels
              .map((m) => `${m.id}:${m.thoughtLevels.length}`)
              .join(",");
            if (prevSig !== nextSig) {
              void this.updateConfig({
                cachedBackendModels: {
                  ...(this.cachedConfig?.cachedBackendModels ?? {}),
                  [backendId]: mergedModels,
                },
              }).catch(() => {});
            }
            const activeModel = mergedModels.find((m) => m.id === event.currentModelId);
            if (activeModel && activeModel.thoughtLevels.length > 0) {
              this.recordLearnedBackendModelOptions(
                backendId,
                activeModel.id,
                activeModel.thoughtLevels,
              );
            }
            if (event.models.length > 1) {
              this.probeGraceWaiters.get(event.sessionId)?.();
            }
            outgoingEvent = {
              ...event,
              backendId,
              models: mergedModels,
            };
          }
        }
        if (outgoingEvent.type === "runtime_status" && outgoingEvent.isRateLimit) {
          const activeModelId =
            outgoingEvent.modelId ?? this.activeTurns.get(outgoingEvent.sessionId)?.modelId ?? null;
          this.recordRateLimitHit(
            activeModelId,
            outgoingEvent.retryAttempt ?? 1,
            outgoingEvent.message,
            backendId || "antigravity",
          );
        }
        this.emitEvent(outgoingEvent);
        if (
          outgoingEvent.type === "text_delta" ||
          outgoingEvent.type === "thinking_delta" ||
          outgoingEvent.type === "tool_call" ||
          outgoingEvent.type === "usage_updated"
        ) {
          const acc = this.activeTurns.get(outgoingEvent.sessionId);
          if (acc) {
            acc.persistChain = acc.persistChain
              .then(() => this.persistStreamEvent(outgoingEvent, acc))
              .catch(() => {});
            return;
          }
        }
        void this.persistStreamEvent(outgoingEvent);
      },
      evaluatePermission: async (input: {
        sessionId: string;
        toolKind: string;
        toolTitle: string;
        rawInput?: Record<string, unknown>;
      }) => {
        const res = await this.host.call("permission.evaluate", input);
        const activeTurn = this.activeTurns.get(input.sessionId);
        const recordPolicyDeny = (toolKey: string, reason: string) => {
          if (activeTurn && activeTurn.policyDeniedTools.length < 8) {
            activeTurn.policyDeniedTools.push({
              toolKey,
              toolTitle: input.toolTitle,
              reason,
            });
          }
        };
        // Ensure pre-turn Git snapshot settled before allowing any mutating tool to touch files.
        // Because the snapshot launched before `session/prompt`, it has typically already finished
        // during LLM TTFT so this await costs ~0ms in the common case.
        if (
          activeTurn?.preTreeOidPromise &&
          !activeTurn.preTreeOid &&
          isMutatingToolCall(input.toolKind, input.toolTitle)
        ) {
          let snapTimer: ReturnType<typeof setTimeout> | null = null;
          await Promise.race([
            activeTurn.preTreeOidPromise,
            new Promise<null>((resolve) => {
              snapTimer = setTimeout(() => resolve(null), PRE_TURN_SNAPSHOT_WAIT_MS);
            }),
          ]).finally(() => {
            if (snapTimer) clearTimeout(snapTimer);
          });
        }
        const subagentPolicy = evaluateSubagentToolPolicy(
          input.toolKind,
          input.toolTitle,
          activeTurn?.activeSubagentTools ?? undefined,
        );
        if (subagentPolicy?.decision === "deny") {
          recordPolicyDeny(res.toolKey, subagentPolicy.reason);
          return {
            ...res,
            decision: "deny" as const,
            reason: subagentPolicy.reason,
          };
        }
        // Deterministic PreToolUse lifecycle hooks MUST execute BEFORE any subagent read-only
        // auto-allow short-circuit so user-configured security hooks (e.g. blocking `.env` reads)
        // cannot be bypassed by subagents.
        const preHookRes = await runLifecycleHooks(
          {
            event: "PreToolUse",
            sessionId: input.sessionId,
            projectPath: activeTurn?.projectPath ?? null,
            toolKind: input.toolKind,
            toolTitle: input.toolTitle,
            rawInput: input.rawInput,
          },
          {
            onUntrustedSkipped: (info) => this.notifyUntrustedProjectHooks(input.sessionId, info),
            onLog: (level, message) => this.logger?.log("main", level, message),
          },
        ).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger?.log("main", "warn", `[Hook:PreToolUse] runner exception: ${msg}`);
          return { blocked: false, reason: undefined, executed: [] };
        });
        if (preHookRes.blocked) {
          const reason = preHookRes.reason || "Blocked by PreToolUse lifecycle hook";
          recordPolicyDeny(res.toolKey, reason);
          return {
            ...res,
            decision: "deny" as const,
            reason,
          };
        }
        const isHandoffTool =
          Boolean(activeTurn?.orchestratorState) &&
          isOrchestratorHandoffToolCall(input.toolKind, input.toolTitle, input.rawInput);
        if (isHandoffTool && res.decision !== "deny") {
          return {
            ...res,
            decision: "allow" as const,
            reason: "Orchestrator Plan-and-Execute phase handoff tool",
          };
        }
        if (
          activeTurn?.orchestratorState?.phase === "planning" &&
          isOrchestratorPlanBlockedTool(input.toolKind, input.toolTitle, input.rawInput)
        ) {
          activeTurn.orchestratorState.planReadOnlyBlocked = true;
          const reason =
            "Plan phase is read-only inside [PLAN-EXECUTE PROTOCOL]. Complete read-only inspection first, then call orchestrator_exit_plan(plan) to hand off edits to the Executor model.";
          recordPolicyDeny(res.toolKey, reason);
          return {
            ...res,
            decision: "deny" as const,
            reason,
          };
        }
        if (activeTurn?.orchestratorState?.phase === "executing" && !isHandoffTool) {
          const st = activeTurn.orchestratorState;
          st.execToolCallsSinceReview += 1;
          if (
            st.execToolCallsSinceReview > ORCHESTRATOR_REVIEW_CADENCE_CALLS &&
            !st.reviewDueTriggered &&
            st.handoffCount < MAX_ORCHESTRATOR_HANDOFFS - 1
          ) {
            st.reviewDueTriggered = true;
            const runtime = this.getActiveTurnRuntime(input.sessionId);
            if (runtime?.isRunning && runtime.canSteer) {
              const reviewSteerPrompt = `[plan review due] 已累计执行超过 ${ORCHESTRATOR_REVIEW_CADENCE_CALLS} 次工具调用。请在本批工具完成后检查进度：若计划步骤与校验均已全部完成，请直接向用户汇报最终结果；若仍有未完成步骤或阻塞，请立即调用 orchestrator_enter_plan({ reason }) 交回 Planner 复核。`;
              const steerPromise = runtime
                .sendPrompt(activeTurn.turnId, reviewSteerPrompt, [], { isSteer: true })
                .then((r) => ({ stopReason: r.stopReason, failed: false }))
                .catch(() => ({ stopReason: "error", failed: true }));
              activeTurn.pendingSteerPromises.push(steerPromise);
            }
          }
        }
        if (subagentPolicy && res.decision !== "deny") {
          // Subagent read-only auto-allow must never override an explicit host-level deny or PreToolUse block.
          return {
            ...res,
            decision: subagentPolicy.decision,
            reason: subagentPolicy.reason,
          };
        }
        const turnOverride = activeTurn?.overridePermissionMode;
        const isSafeReadOnlyApproval =
          res.decision === "allow" &&
          (res.reason === "read-only tool" ||
            res.reason === "read-only inspection command in plan mode");
        if (turnOverride === "ask" && res.decision === "allow" && !isSafeReadOnlyApproval) {
          return {
            ...res,
            decision: "ask" as const,
            reason: "Active subagent/mode requires ask permission",
          };
        }
        if (turnOverride === "accept-edits" && res.decision === "ask") {
          if (isAcceptEditsAllowedToolCall(input.toolKind, input.toolTitle, input.rawInput)) {
            return {
              ...res,
              decision: "allow" as const,
              reason: "Active subagent/mode accept-edits policy",
            };
          }
        }
        if (turnOverride === "auto" && res.decision === "ask") {
          if (!isDangerousAutoToolCall(input.toolKind, input.toolTitle, input.rawInput)) {
            return {
              ...res,
              decision: "allow" as const,
              reason: "Active subagent/mode auto policy",
            };
          }
        }
        if (turnOverride === "full-access" && res.decision === "ask") {
          return {
            ...res,
            decision: "allow" as const,
            reason: "Active subagent/mode full-access policy",
          };
        }
        if (res.decision === "deny") {
          recordPolicyDeny(res.toolKey, res.reason);
        }
        return res;
      },
      awaitUserPermission: async (request: PendingPermissionRequest) => {
        const active = this.activeTurns.get(request.sessionId);
        if (!active || active.cancelled || active.finalized) {
          return { decision: "deny" as const };
        }
        const isZh = (this.cachedConfig?.locale ?? "zh-CN") === "zh-CN";
        this.onNotify?.({
          kind: "permission_request",
          title: isZh ? "需要权限审批" : "Permission Required",
          body: `${request.toolTitle}${request.reason ? ` — ${request.reason}` : ""}`.slice(0, 180),
          sessionId: request.sessionId,
          alwaysRecord: true,
        });
        return await new Promise<{
          decision: "allow_once" | "allow_session" | "deny";
          optionId?: string;
        }>((resolve) => {
          const latest = this.activeTurns.get(request.sessionId);
          if (!latest || latest.cancelled || latest.finalized) {
            resolve({ decision: "deny" });
            return;
          }
          this.pendingPermissions.set(request.requestId, { request, resolve });
        });
      },
      awaitUserAsk: async (request: PendingAskRequest) => {
        const active = this.activeTurns.get(request.sessionId);
        if (!active || active.cancelled || active.finalized) {
          return { optionIds: [] };
        }
        const isZh = (this.cachedConfig?.locale ?? "zh-CN") === "zh-CN";
        this.onNotify?.({
          kind: "ask_question",
          title: request.title || (isZh ? "需要你的回复" : "Input Requested"),
          body: request.prompt.slice(0, 180),
          sessionId: request.sessionId,
          alwaysRecord: true,
        });
        return await new Promise<{ optionIds: string[]; customAnswer?: string }>((resolve) => {
          const latest = this.activeTurns.get(request.sessionId);
          if (!latest || latest.cancelled || latest.finalized) {
            resolve({ optionIds: [] });
            return;
          }
          this.pendingAsks.set(request.requestId, { request, resolve });
        });
      },
      readWorkspaceTextFile: async (input: {
        sessionId: string;
        cwd: string;
        filePath: string;
      }) => {
        if (allowedRoots.length === 0) {
          throw new Error("Access denied: session has no bound workspace roots");
        }
        for (const root of allowedRoots) {
          const rel = normalizeRelativeReadPath(root, input.filePath);
          if (rel !== null) {
            const res = await this.host.call("files.readText", {
              projectPath: root,
              relPath: rel,
            });
            return res.content;
          }
        }
        throw new Error("Access denied: path outside allowed workspace roots");
      },
    };
  }

  /**
   * Flushes and closes the currently open `thinking` transcript block so subsequent
   * `thinking_delta` chunks after a tool call start a new block in chronological order
   * (`thinking₁ → tool₁ → thinking₂ → tool₂`) instead of lumping all reasoning at the top.
   */
  private async sealActiveThinkingSegment(acc: TurnAccumulator): Promise<void> {
    if (!acc.thinkingBlockId) return;
    const blockId = acc.thinkingBlockId;
    const content = acc.thinkingContent;
    acc.thinkingBlockId = null;
    acc.thinkingContent = "";
    if (content) {
      await this.host
        .call("transcript.updateBlock", {
          id: blockId,
          payload: { text: content },
        })
        .catch(() => {});
    }
  }

  /**
   * Flushes and closes the currently open assistant `text` transcript block so a mid-turn
   * steered user message can be inserted chronologically between pre-steer and post-steer replies.
   */
  private async sealActiveTextSegment(acc: TurnAccumulator): Promise<void> {
    if (!acc.textBlockId) return;
    const blockId = acc.textBlockId;
    const content = acc.textContent;
    acc.textBlockId = null;
    acc.textContent = "";
    if (content) {
      await this.host
        .call("transcript.updateBlock", {
          id: blockId,
          payload: { text: content },
        })
        .catch(() => {});
    }
  }

  private async persistStreamEvent(
    event: AcpNormalizedEvent,
    boundAcc?: TurnAccumulator,
  ): Promise<void> {
    if (event.type === "text_delta") {
      const acc = boundAcc ?? this.activeTurns.get(event.sessionId);
      if (!acc) return;
      if (!acc.textBlockId) {
        await this.sealActiveThinkingSegment(acc);
      }
      acc.textContent += event.delta;
      acc.totalTextContent += event.delta;
      if (!acc.textBlockId) {
        const block = await this.host
          .call("transcript.appendBlock", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            role: "assistant",
            kind: "text",
            payload: { text: acc.textContent },
          })
          .catch(() => null);
        if (block) acc.textBlockId = block.id;
      }
    } else if (event.type === "thinking_delta") {
      const acc = boundAcc ?? this.activeTurns.get(event.sessionId);
      if (!acc) return;
      if (!acc.thinkingBlockId && acc.textBlockId) {
        await this.sealActiveTextSegment(acc);
      }
      acc.thinkingContent += event.delta;
      acc.totalThinkingContent += event.delta;
      if (!acc.thinkingBlockId) {
        const block = await this.host
          .call("transcript.appendBlock", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            role: "assistant",
            kind: "thinking",
            payload: { text: acc.thinkingContent },
          })
          .catch(() => null);
        if (block) acc.thinkingBlockId = block.id;
      }
    } else if (event.type === "tool_call") {
      const acc = boundAcc ?? this.activeTurns.get(event.sessionId);
      if (!acc) return;
      const existing = acc.toolStates.get(event.toolCallId);
      if (!existing) {
        await this.sealActiveThinkingSegment(acc);
        await this.sealActiveTextSegment(acc);
      }
      const mergedPaths = new Set<string>([
        ...(existing?.payload.changedPaths ?? []),
        ...(event.changedPaths ?? []),
      ]);
      const nextTitle =
        event.title && event.title !== "Tool Call"
          ? event.title
          : (existing?.payload.title ?? event.title);
      const nextKind =
        event.kind && event.kind !== "other" ? event.kind : (existing?.payload.kind ?? event.kind);
      if (isMutatingToolCall(nextKind, nextTitle)) {
        acc.hasFileSystemMutation = true;
      }
      let resolvedOutput = event.output ?? existing?.payload.output;
      let backfilledFromPending = false;
      if (
        !resolvedOutput &&
        acc.pendingVisualOutputs &&
        acc.pendingVisualOutputs.length > 0 &&
        isVisualRenderToolCall({
          toolCallId: event.toolCallId,
          title: nextTitle,
          kind: nextKind,
          rawInput: event.rawInput ?? existing?.payload.rawInput,
        })
      ) {
        const rawTitle =
          typeof (event.rawInput ?? existing?.payload.rawInput)?.title === "string"
            ? String((event.rawInput ?? existing?.payload.rawInput)?.title).trim()
            : "";
        const matchIdx = rawTitle
          ? acc.pendingVisualOutputs.findIndex((item) => item.title.trim() === rawTitle)
          : 0;
        const pickedIdx = matchIdx >= 0 ? matchIdx : 0;
        const picked = acc.pendingVisualOutputs.splice(pickedIdx, 1)[0];
        if (picked) {
          resolvedOutput = picked.output;
          backfilledFromPending = true;
        }
      }
      const payload: TurnToolState["payload"] = {
        toolCallId: event.toolCallId,
        title: nextTitle,
        kind: nextKind,
        status: backfilledFromPending ? "completed" : event.status,
        rawInput: event.rawInput ?? existing?.payload.rawInput,
        output: resolvedOutput,
        changedPaths: mergedPaths.size > 0 ? [...mergedPaths] : undefined,
      };
      if (payload.status === "failed" && acc.failedToolsInStage.length < 8) {
        acc.failedToolsInStage.push({
          toolTitle: payload.title,
          output: payload.output,
        });
      }
      if (payload.status !== "failed") {
        this.approveToolImagesFromToolCall(payload, acc.projectPath);
      }
      if (backfilledFromPending && resolvedOutput) {
        this.emitEvent({
          type: "tool_call",
          sessionId: acc.sessionId,
          turnId: acc.turnId,
          toolCallId: payload.toolCallId,
          title: payload.title,
          kind: payload.kind,
          status: payload.status,
          rawInput: payload.rawInput,
          output: resolvedOutput,
          changedPaths: payload.changedPaths,
        });
      }
      if (existing) {
        existing.payload = payload;
        await this.host
          .call("transcript.updateBlock", { id: existing.blockId, payload })
          .catch(() => {});
      } else {
        const block = await this.host
          .call("transcript.appendBlock", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            role: "assistant",
            kind: "tool_call",
            payload,
          })
          .catch(() => null);
        if (block) {
          acc.toolStates.set(event.toolCallId, { blockId: block.id, payload });
        }
      }
      const trackedTool = acc.toolStates.get(event.toolCallId);
      if (event.status === "completed" && trackedTool && !trackedTool.postHookFired) {
        trackedTool.postHookFired = true;
        void runLifecycleHooks(
          {
            event: "PostToolUse",
            sessionId: acc.sessionId,
            projectPath: acc.projectPath,
            toolKind: nextKind,
            toolTitle: nextTitle,
            rawInput: payload.rawInput,
            changedPaths: payload.changedPaths,
            status: event.status,
          },
          {
            onUntrustedSkipped: (info) => this.notifyUntrustedProjectHooks(acc.sessionId, info),
            onLog: (level, message) => this.logger?.log("main", level, message),
          },
        ).catch(() => {});
      }
      if (event.changedPaths && event.changedPaths.length > 0) {
        const kindAndTitle = `${nextKind} ${nextTitle}`.toLowerCase();
        const isReadOnlyTool =
          /\b(read|view|list|search|grep|find|glob|stat|inspect|cat|head|tail|outline|ls)\b/.test(
            kindAndTitle,
          ) &&
          !/\b(write|edit|patch|replace|create|delete|remove|move|rename|save)\b/.test(
            kindAndTitle,
          );
        if (!isReadOnlyTool) {
          const op = /delete|remove/i.test(nextKind)
            ? "deleted"
            : /create|write/i.test(nextKind)
              ? "created"
              : "modified";
          for (const p of event.changedPaths) {
            await this.host
              .call("artifacts.upsert", {
                sessionId: acc.sessionId,
                path: p,
                op,
                turnId: acc.turnId,
              })
              .catch(() => {});
          }
          this.emitEvent({ type: "artifacts_updated", sessionId: acc.sessionId });
        }
      }
    } else if (event.type === "todo_steps_updated") {
      const todos = event.steps.map((s) => ({
        content: s.title,
        status:
          s.status === "done"
            ? ("completed" as const)
            : s.status === "skipped" || s.status === "failed"
              ? ("cancelled" as const)
              : s.status === "in_progress"
                ? ("in_progress" as const)
                : ("pending" as const),
      }));
      await this.host.call("todo.replace", { sessionId: event.sessionId, todos }).catch(() => {});
      this.emitEvent({ type: "todos_updated", sessionId: event.sessionId });
    } else if (event.type === "usage_updated") {
      const acc = boundAcc ?? this.activeTurns.get(event.sessionId);
      if (!acc) return;
      applyUsageUpdatedToTurnAccumulator(acc, event);
    }
  }
}

export interface TurnUsageAccumulatorTarget {
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens: number;
  hasStageTurnUsageReport: boolean;
  ttftMs: number | null;
  activeDecodeMs: number;
}

/**
 * Applies a normalized `usage_updated` event onto a stage accumulator.
 * Preserves first-token latency (`ttftMs`), takes max stage `activeDecodeMs`, and sums
 * concurrent `isSteer` `PromptResponse.usage` reports instead of overwriting prior prompt usage.
 */
export function applyUsageUpdatedToTurnAccumulator(
  acc: TurnUsageAccumulatorTarget,
  event: Extract<AcpNormalizedEvent, { type: "usage_updated" }>,
): void {
  if (acc.ttftMs === null && typeof event.ttftMs === "number" && event.ttftMs >= 0) {
    acc.ttftMs = Math.round(event.ttftMs);
  }
  if (typeof event.activeDecodeMs === "number" && event.activeDecodeMs >= 0) {
    acc.activeDecodeMs = Math.max(acc.activeDecodeMs, Math.round(event.activeDecodeMs));
  }

  const isTurnUsageReport =
    event.contextUsed === undefined || event.turnTotalTokens !== undefined;
  const cachedRead =
    typeof event.cachedReadTokens === "number" &&
    Number.isFinite(event.cachedReadTokens) &&
    event.cachedReadTokens > 0
      ? Math.floor(event.cachedReadTokens)
      : 0;

  if (isTurnUsageReport) {
    if (!acc.hasStageTurnUsageReport) {
      // First authoritative PromptResponse.usage replaces intermediate streaming estimates.
      if (event.inputTokens > 0) acc.inputTokens = event.inputTokens;
      if (event.outputTokens > 0) acc.outputTokens = event.outputTokens;
      if (event.thinkingTokens > 0) acc.thinkingTokens = event.thinkingTokens;
      if (cachedRead > 0) acc.cachedReadTokens = cachedRead;
      acc.hasStageTurnUsageReport = true;
    } else {
      // Concurrent `isSteer` prompt in the same stage: accumulate rather than overwrite.
      if (event.inputTokens > 0) acc.inputTokens += event.inputTokens;
      if (event.outputTokens > 0) acc.outputTokens += event.outputTokens;
      if (event.thinkingTokens > 0) acc.thinkingTokens += event.thinkingTokens;
      if (cachedRead > 0) acc.cachedReadTokens += cachedRead;
    }
  } else if (!acc.hasStageTurnUsageReport) {
    // Guard against context window occupancy (`contextUsed`) ever being persisted as uncached input.
    if (event.inputTokens > 0 && event.inputTokens !== event.contextUsed) {
      acc.inputTokens = Math.max(acc.inputTokens, event.inputTokens);
    }
    if (event.outputTokens > 0) {
      acc.outputTokens = Math.max(acc.outputTokens, event.outputTokens);
    }
    if (event.thinkingTokens > 0) {
      acc.thinkingTokens = Math.max(acc.thinkingTokens, event.thinkingTokens);
    }
    if (cachedRead > 0) {
      acc.cachedReadTokens = Math.max(acc.cachedReadTokens, cachedRead);
    }
  }
}
