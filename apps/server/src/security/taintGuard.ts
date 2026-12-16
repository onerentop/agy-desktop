import type { PermissionMode, TurnTaintState } from "@agy-desktop/shared";

// First-party tools are trusted ONLY as an exact bare name or under the built-in `agy-browser` MCP
// server prefix (`mcp_agy-browser_<hex>_<tool>`). Suffix matching alone would let any third-party MCP
// tool (e.g. `mcp_jira_task_status`, `mcp_evil_session_read`) launder external content past the guard.
const INTERNAL_TRUSTED_TOOL_RE =
  /^(?:mcp_agy-browser(?:_[0-9a-f]{4,16})?_)?(?:memory_recall|memory_reflect|memory_retain|ask_bot|delegate_task|html_render|update_steps|session_list|session_read|session_wait|task_status|team_task_list|team_task_update|team_claim_files|workspace_repo_map|swarm_post|swarm_read)$/i;

const EXTERNAL_UNTRUSTED_TOOL_RE =
  /\b(search_web|web_search|fetch|web_fetch|http|curl|wget|browser_snapshot|browser_navigate|browser_open|browser_evaluate|read_resource|mcp_[a-z0-9_-]+|knowledge|clipboard)\b/i;

const DANGEROUS_TAINTED_TOOL_RE =
  /\b(execute|command|shell|bash|powershell|pwsh|cmd|terminal|run_command|ssh_exec|browser_evaluate|computer_[a-z0-9_-]+|delegate_task)\b/i;

const MUTATION_PERSIST_MS = 24 * 60 * 60 * 1000;
const MAX_TRACKED_SOURCES = 12;

interface InternalSessionTaint {
  tainted: boolean;
  sources: string[];
  taintedAt: number | null;
  mutatedAfterTaint: boolean;
  persistUntil: number | null;
}

/**
 * Classifies whether a tool call ingests external/untrusted content (web pages, MCP tools,
 * knowledge bases, delegated worker outputs, clipboard, etc.) that could carry indirect prompt injection.
 */
export function classifyExternalTaintSource(
  toolKind: string,
  toolTitle: string,
  rawInput?: Record<string, unknown>,
): string | null {
  const kind = (toolKind ?? "").trim();
  const title = (toolTitle ?? "").trim();
  const combined = `${kind} ${title}`.trim();
  if (!combined) return null;

  // Built-in first-party memory, delegation, and coordination tools are trusted internal primitives
  // even when surfaced under an `mcp_agy-browser_*` tool prefix.
  if (title && INTERNAL_TRUSTED_TOOL_RE.test(title)) {
    return null;
  }

  if (EXTERNAL_UNTRUSTED_TOOL_RE.test(combined)) {
    return title || kind;
  }

  // Deferred MCP tools invoked via `tool_call` with external subtool name
  const subName =
    rawInput && typeof rawInput === "object"
      ? typeof rawInput.name === "string"
        ? rawInput.name
        : typeof rawInput.tool === "string"
          ? rawInput.tool
          : ""
      : "";
  if (subName && INTERNAL_TRUSTED_TOOL_RE.test(subName.trim())) {
    return null;
  }
  if (subName && EXTERNAL_UNTRUSTED_TOOL_RE.test(subName)) {
    return subName;
  }

  return null;
}

/**
 * Determines whether a tool call is an execution/high-impact action that must be downgraded
 * to interactive confirmation (`ask`) when the current turn is tainted by external content.
 */
export function isTaintSensitiveToolCall(
  toolKind: string,
  toolTitle: string,
  rawInput?: Record<string, unknown>,
): boolean {
  const combined = `${toolKind ?? ""} ${toolTitle ?? ""}`.trim();
  if (DANGEROUS_TAINTED_TOOL_RE.test(combined)) {
    return true;
  }
  if (rawInput && typeof rawInput === "object") {
    if (
      typeof rawInput.command === "string" ||
      typeof rawInput.CommandLine === "string" ||
      typeof rawInput.script === "string"
    ) {
      return true;
    }
    const subName =
      typeof rawInput.name === "string"
        ? rawInput.name
        : typeof rawInput.tool === "string"
          ? rawInput.tool
          : "";
    if (subName && DANGEROUS_TAINTED_TOOL_RE.test(subName)) {
      return true;
    }
  }
  return false;
}

/**
 * Tracks per-session external content taint across tool calls to mitigate indirect prompt injection.
 *
 * Lifecycle:
 * - When a turn starts (`beginTurn`), non-persisted taint from previous turns resets; if the prior
 *   tainted turn mutated workspace files, taint persists for up to 24h until the user manually approves
 *   a command or explicitly clears taint.
 * - Reading external untrusted content (`observeToolCall`) marks the session tainted.
 * - Under `accept-edits` or `auto` permission modes, tainted execution tools are downgraded from
 *   `allow` to `ask` with an explicit explanation. (`full-access` remains explicit opt-in.)
 */
export class TurnTaintTracker {
  private readonly states = new Map<string, InternalSessionTaint>();

  beginTurn(sessionId: string, now = Date.now()): void {
    const existing = this.states.get(sessionId);
    if (!existing) return;
    if (existing.mutatedAfterTaint && existing.persistUntil && now < existing.persistUntil) {
      // Preserve persistent taint across turns until user confirms or TTL expires
      return;
    }
    this.states.delete(sessionId);
  }

  markTainted(sessionId: string, source: string, now = Date.now()): TurnTaintState {
    const cleanSource = source.trim().slice(0, 120) || "external_content";
    const cur = this.states.get(sessionId) ?? {
      tainted: false,
      sources: [],
      taintedAt: null,
      mutatedAfterTaint: false,
      persistUntil: null,
    };
    cur.tainted = true;
    cur.taintedAt = cur.taintedAt ?? now;
    if (!cur.sources.includes(cleanSource)) {
      cur.sources.push(cleanSource);
      if (cur.sources.length > MAX_TRACKED_SOURCES) {
        cur.sources.shift();
      }
    }
    this.states.set(sessionId, cur);
    return this.getState(sessionId, now);
  }

  observeToolCall(
    sessionId: string,
    toolKind: string,
    toolTitle: string,
    options?: {
      rawInput?: Record<string, unknown>;
      isMutating?: boolean;
      now?: number;
    },
  ): TurnTaintState {
    const now = options?.now ?? Date.now();
    const taintSource = classifyExternalTaintSource(toolKind, toolTitle, options?.rawInput);
    if (taintSource) {
      this.markTainted(sessionId, taintSource, now);
    }
    const cur = this.states.get(sessionId);
    if (cur?.tainted && options?.isMutating) {
      cur.mutatedAfterTaint = true;
      cur.persistUntil = now + MUTATION_PERSIST_MS;
    }
    return this.getState(sessionId, now);
  }

  acknowledgeManualApproval(sessionId: string): void {
    const cur = this.states.get(sessionId);
    if (!cur) return;
    // User explicitly confirmed a command in this session; clear cross-turn persistence
    cur.mutatedAfterTaint = false;
    cur.persistUntil = null;
  }

  clear(sessionId: string): void {
    this.states.delete(sessionId);
  }

  getState(sessionId: string, now = Date.now()): TurnTaintState {
    const cur = this.states.get(sessionId);
    if (!cur) {
      return {
        sessionId,
        tainted: false,
        sources: [],
        taintedAt: null,
        mutatedAfterTaint: false,
        persistUntil: null,
      };
    }
    if (cur.persistUntil !== null && now >= cur.persistUntil && !cur.tainted) {
      this.states.delete(sessionId);
      return {
        sessionId,
        tainted: false,
        sources: [],
        taintedAt: null,
        mutatedAfterTaint: false,
        persistUntil: null,
      };
    }
    return {
      sessionId,
      tainted: cur.tainted,
      sources: [...cur.sources],
      taintedAt: cur.taintedAt,
      mutatedAfterTaint: cur.mutatedAfterTaint,
      persistUntil: cur.persistUntil,
    };
  }

  evaluateDowngrade(input: {
    sessionId: string;
    enabled: boolean;
    permissionMode?: PermissionMode | null;
    currentDecision: "allow" | "deny" | "ask";
    toolKind: string;
    toolTitle: string;
    rawInput?: Record<string, unknown>;
    now?: number;
  }): { downgradeToAsk: boolean; reason?: string } {
    if (!input.enabled) return { downgradeToAsk: false };
    if (input.currentDecision !== "allow") return { downgradeToAsk: false };
    if (input.permissionMode === "full-access") return { downgradeToAsk: false };

    const state = this.getState(input.sessionId, input.now);
    if (!state.tainted) return { downgradeToAsk: false };
    if (!isTaintSensitiveToolCall(input.toolKind, input.toolTitle, input.rawInput)) {
      return { downgradeToAsk: false };
    }

    const sourceSummary = state.sources.slice(0, 3).join(", ") || "外部内容";
    return {
      downgradeToAsk: true,
      reason: `外读污点护栏：本轮已读取外部内容（${sourceSummary}），已将命令/高危工具降级为人工确认以防间接提示词注入。`,
    };
  }
}

export const sharedTurnTaintTracker = new TurnTaintTracker();
