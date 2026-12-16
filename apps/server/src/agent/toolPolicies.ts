import path from "node:path";
import type {
  AcpNormalizedEvent,
  CustomSubagent,
  PermissionMode,
  SessionTodo,
  TodoInput,
} from "@agy-desktop/shared";
import { isTrustedWorkspaceScript } from "../workspaceTrustService.ts";
import { MACOS_OPEN_USAGE_APPLESCRIPT } from "./constants.ts";
import type { TurnUsageAccumulatorTarget } from "./types.ts";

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

const SAFE_READ_ONLY_APPROVAL_REASONS = new Set([
  "read-only tool",
  "read-only inspection command",
  "read-only inspection command in plan mode",
]);

export function isSafeReadOnlyApproval(res: { decision: string; reason: string }): boolean {
  return res.decision === "allow" && SAFE_READ_ONLY_APPROVAL_REASONS.has(res.reason);
}

/**
 * Applies an explicit per-turn permission override (Bot ceiling / subagent / custom mode) on top of
 * the Rust host-core decision. Plain sessions without an override (`turnOverride === null`) are left
 * untouched so host-core stays the single authority for `ask` escalations, and declarative rule
 * matches (`matchedRuleId`) are never re-approved.
 */
export function applyTurnPermissionOverride<
  T extends { decision: "allow" | "deny" | "ask"; reason: string; matchedRuleId?: string },
>(
  res: T,
  turnOverride: PermissionMode | null | undefined,
  tool: { toolKind: string; toolTitle: string; rawInput?: Record<string, unknown> },
): T {
  const hasExplicitRuleMatch = Boolean(res.matchedRuleId);
  if (turnOverride === "ask" && res.decision === "allow" && !isSafeReadOnlyApproval(res)) {
    return { ...res, decision: "ask", reason: "Active subagent/mode requires ask permission" };
  }
  if (hasExplicitRuleMatch || res.decision !== "ask") return res;
  if (turnOverride === "accept-edits") {
    return isAcceptEditsAllowedToolCall(tool.toolKind, tool.toolTitle, tool.rawInput)
      ? { ...res, decision: "allow", reason: "Active subagent/mode accept-edits policy" }
      : res;
  }
  if (turnOverride === "auto") {
    return isDangerousAutoToolCall(tool.toolKind, tool.toolTitle, tool.rawInput)
      ? res
      : { ...res, decision: "allow", reason: "Auto mode approved non-destructive tool" };
  }
  if (turnOverride === "full-access") {
    return { ...res, decision: "allow", reason: "Active subagent/mode full-access policy" };
  }
  return res;
}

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

  const isTurnUsageReport = event.contextUsed === undefined || event.turnTotalTokens !== undefined;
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
