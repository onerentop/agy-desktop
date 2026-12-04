import crypto from "node:crypto";
import { mergeBackendConfigs } from "@agy-desktop/antigravity-acp";
import type {
  AcpNormalizedEvent,
  AppConfig,
  CustomSubagent,
  PermissionMode,
  Project,
  Session,
  SessionMode,
  TeamTaskStatus,
  TranscriptBlock,
} from "@agy-desktop/shared";
import { resolveSubagentExecutionSpec } from "./builtinSubagents.ts";
import { checkConcurrencyBudget } from "./orchestratorService.ts";
import {
  type IdleWakeupDelivery,
  resolveTeamProjectKey,
  type TeamCoordinationService,
} from "./teamCoordinationService.ts";

const DEFAULT_WAIT_TIMEOUT_MS = 30_000;
const MAX_WAIT_TIMEOUT_MS = 170_000;
// Keep below upstream ACP MCP HTTP tool-call timeout (~180s) so long-running subagents
// return a clean `waitTimedOut: true` slice instead of a transport deadline error.
const DEFAULT_DELEGATE_WAIT_TIMEOUT_MS = 150_000;
const MAX_DELEGATE_WAIT_TIMEOUT_MS = 170_000;
const DEFAULT_BARRIER_MAX_WAIT_MS = 600_000;
const MAX_BATCH_DELEGATE_TASKS = 12;
const DEFAULT_READ_LIMIT = 12;
const MAX_READ_LIMIT = 50;
const DEFAULT_MAX_CHARS_PER_MSG = 2_000;
const MAX_READ_TOTAL_BYTES = 24_000;
const MAX_DELEGATION_DEPTH = 2;

export const PERMISSION_MODE_RANK: Record<PermissionMode, number> = {
  ask: 0,
  "accept-edits": 1,
  auto: 2,
  "full-access": 3,
};

export const SESSION_MODE_WRITE_RANK: Record<SessionMode, number> = {
  plan: 0,
  agent: 1,
  goal: 1,
};

export const RUNNING_DELEGATED_TASK_NEXT =
  "Completion will automatically wake this session once delegated tasks settle. Do not sleep or poll; continue other work or end your turn.";

/**
 * Enforces T3 Code's permission-ceiling rule: a caller session cannot command, steer,
 * or delegate to a target session running with broader permission or write modes than itself.
 */
export function assertTargetWithinCallerLimits(
  caller: Pick<Session, "id" | "permissionMode" | "mode">,
  target: Pick<Session, "id" | "permissionMode" | "mode">,
): void {
  if (PERMISSION_MODE_RANK[target.permissionMode] > PERMISSION_MODE_RANK[caller.permissionMode]) {
    throw new Error(
      `Permission ceiling exceeded: target session "${target.id}" runs in "${target.permissionMode}", above caller's "${caller.permissionMode}" limit.`,
    );
  }
  if (SESSION_MODE_WRITE_RANK[target.mode] > SESSION_MODE_WRITE_RANK[caller.mode]) {
    throw new Error(
      `Mode ceiling exceeded: target session "${target.id}" runs in "${target.mode}", above caller's read-only "${caller.mode}" mode.`,
    );
  }
}

export function resolveDelegatedModes(
  caller: Pick<Session, "id" | "permissionMode" | "mode">,
  requested?: { permissionMode?: PermissionMode; mode?: SessionMode },
): { permissionMode: PermissionMode; mode: SessionMode } {
  const permissionMode = requested?.permissionMode ?? caller.permissionMode;
  const mode: SessionMode = requested?.mode ?? (caller.mode === "plan" ? "plan" : "agent");
  assertTargetWithinCallerLimits(caller, { id: "new-child", permissionMode, mode });
  return { permissionMode, mode };
}

/**
 * Per-session Bearer token registry modeled after T3 Code's McpSessionRegistry.
 * Maps a hashed random Bearer token back to the owning desktop `sessionId` so the
 * MCP server knows the caller's exact identity without trusting model-supplied IDs.
 */
export class McpSessionTokenRegistry {
  private readonly tokenHashToSession = new Map<string, string>();
  private readonly sessionToRawToken = new Map<string, string>();

  private hash(rawToken: string): string {
    return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
  }

  issueForSession(sessionId: string): string {
    const existing = this.sessionToRawToken.get(sessionId);
    if (existing) return existing;
    const rawToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = this.hash(rawToken);
    this.tokenHashToSession.set(tokenHash, sessionId);
    this.sessionToRawToken.set(sessionId, rawToken);
    return rawToken;
  }

  resolveSessionId(rawToken: string): string | null {
    if (!rawToken) return null;
    const tokenHash = this.hash(rawToken);
    return this.tokenHashToSession.get(tokenHash) ?? null;
  }

  revokeSession(sessionId: string): void {
    const raw = this.sessionToRawToken.get(sessionId);
    if (!raw) return;
    this.sessionToRawToken.delete(sessionId);
    this.tokenHashToSession.delete(this.hash(raw));
  }

  /**
   * Atomically re-maps an existing per-session Bearer token issued for a placeholder
   * prewarm session to the concrete desktop `toSessionId` when a project-ready standby is claimed.
   */
  rebindSession(fromSessionId: string, toSessionId: string): boolean {
    if (!fromSessionId || !toSessionId || fromSessionId === toSessionId) return false;
    const raw = this.sessionToRawToken.get(fromSessionId);
    if (!raw) return false;
    const existingTarget = this.sessionToRawToken.get(toSessionId);
    if (existingTarget && existingTarget !== raw) {
      this.tokenHashToSession.delete(this.hash(existingTarget));
    }
    this.sessionToRawToken.delete(fromSessionId);
    this.sessionToRawToken.set(toSessionId, raw);
    this.tokenHashToSession.set(this.hash(raw), toSessionId);
    return true;
  }

  clear(): void {
    this.tokenHashToSession.clear();
    this.sessionToRawToken.clear();
  }
}

export interface SessionOrchestrationDeps {
  getConfig: () => Promise<AppConfig>;
  getSession: (id: string) => Promise<Session | null>;
  listSessions: (input: {
    projectId?: string | null;
    includeArchived?: boolean;
  }) => Promise<Session[]>;
  createSession: (input: {
    projectId: string | null;
    title?: string;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
  }) => Promise<Session>;
  spawnWorkerSession: (input: {
    parentSessionId: string;
    role: string;
    task: string;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
    backendId?: string | null;
  }) => Promise<Session>;
  updateWorkerStatus: (input: {
    sessionId: string;
    status: "idle" | "running" | "completed" | "failed" | "cancelled";
    summary?: string | null;
  }) => Promise<unknown>;
  updateSessionTitle?: (sessionId: string, title: string) => Promise<unknown>;
  listProjects: () => Promise<Project[]>;
  createWorktreeSession?: (input: {
    projectId: string;
    projectPath: string;
    sessionTitle?: string;
    baseBranch?: string | null;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
    backendId?: string | null;
    parentSessionId?: string | null;
    workerRole?: string | null;
    workerTask?: string | null;
  }) => Promise<{ session: Session; isDirty?: boolean }>;
  listTranscript: (sessionId: string) => Promise<TranscriptBlock[]>;
  sendPrompt: (input: {
    sessionId: string;
    text: string;
    steer?: boolean;
  }) => Promise<{ turnId: string; queued?: boolean }>;
  listSubagents?: (projectPath?: string | null) => Promise<CustomSubagent[]>;
  runTurnAndWait: (
    input: {
      sessionId: string;
      text: string;
    },
    opts?: { overrideSubagent?: CustomSubagent | null },
  ) => Promise<{ turnId: string; status: "completed" | "cancelled" | "error"; error?: string }>;
  cancelTurn: (sessionId: string) => Promise<void>;
  isSessionRunning: (sessionId: string) => boolean;
  waitForSessionIdle: (
    sessionId: string,
    timeoutMs: number,
  ) => Promise<{ settled: boolean; status?: string; error?: string }>;
  teamCoordination?: TeamCoordinationService;
  emitEvent: (event: AcpNormalizedEvent) => void;
}

interface DelegatedTaskRecord {
  taskId: string;
  parentSessionId: string;
  childSessionId: string;
  subagentSlug: string | null;
  subagentName: string | null;
  subagentTools: string[];
  modelId: string | null;
  role: string;
  title: string;
  task: string;
  isolation: "shared" | "worktree";
  waitMode: "wait" | "async";
  worktreePath: string | null;
  status: "running" | "completed" | "failed" | "cancelled";
  summary: string | null;
  error: string | null;
  deliveredToParent: boolean;
  startedAt: number;
  finishedAt: number | null;
  completionPromise: Promise<void>;
}

function stripInternalHtmlComments(text: string): string {
  return text
    .replace(
      /[ \t]*<!--\s*(?:FOLLOW_UPS|GOAL_COMPLETE|GOAL_DONE|GOAL_BLOCKED|GOAL_FAILED|STEP_COMPLETE|TASK_COMPLETE)(?:\s*:[\s\S]*?)?\s*-->[ \t]*/gi,
      "",
    )
    .trim();
}

function extractLatestAssistantReply(blocks: TranscriptBlock[]): string | null {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const b = blocks[i];
    if (b && b.role === "assistant" && b.kind === "text" && typeof b.payload.text === "string") {
      const cleaned = stripInternalHtmlComments(b.payload.text);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

function extractEmptyReplyDiagnostics(blocks: TranscriptBlock[]): string | null {
  const failedTools: string[] = [];
  let lastSystemError: string | null = null;
  for (const b of blocks) {
    if (!b || !b.payload || typeof b.payload !== "object") continue;
    if (b.kind === "tool_call" && b.payload.status === "failed") {
      const title =
        typeof b.payload.title === "string" && b.payload.title.trim()
          ? b.payload.title.trim()
          : "tool_call";
      const out =
        typeof b.payload.output === "string" && b.payload.output.trim()
          ? b.payload.output.trim().replace(/\s+/g, " ").slice(0, 140)
          : "";
      failedTools.push(out ? `${title}: ${out}` : title);
    } else if (b.role === "system" && b.kind === "text" && b.payload.isError) {
      const text = typeof b.payload.text === "string" ? b.payload.text.trim() : "";
      if (text) lastSystemError = text.slice(0, 220);
    }
  }
  if (lastSystemError) return lastSystemError;
  if (failedTools.length > 0) {
    const sample = failedTools.slice(-3).join(" | ");
    return `Child subagent ended without a reply after tool failure(s): ${sample}`;
  }
  return null;
}

function clampTimeout(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_WAIT_TIMEOUT_MS;
  return Math.max(500, Math.min(MAX_WAIT_TIMEOUT_MS, Math.round(raw)));
}

function clampDelegateTimeout(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_DELEGATE_WAIT_TIMEOUT_MS;
  return Math.max(500, Math.min(MAX_DELEGATE_WAIT_TIMEOUT_MS, Math.round(raw)));
}

export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const SESSION_ORCHESTRATION_MCP_TOOLS: McpToolSpec[] = [
  {
    name: "delegate_task",
    description:
      "Proactively delegate focused subtask(s) to specialized child subagent sessions (visible as live cards and an interactive topology graph in chat and in the Workers panel) without waiting for the user to ask, whenever the task matches an enabled subagent in [AVAILABLE SUBAGENTS] (e.g. 'explorer', 'code-reviewer', 'test-runner', 'ui-designer', 'debugger', 'fixer', or custom subagents) or when 2+ independent subtasks can run in parallel. IMPORTANT FOR PARALLELISM: When delegating 2 or more independent subtasks, ALWAYS pass them together in ONE call using the `tasks: [...]` array so all child subagents launch simultaneously in true parallel (multiple separate delegate_task tool calls are executed serially by the upstream ACP runner). For a single subtask, pass `task` directly. No parent history is copied; pass self-contained briefs. Defaults to mode='wait': blocks until all delegated children complete and returns their full results together. Pass mode='async' only when the user explicitly requests background fire-and-forget execution. Set isolation='worktree' for an isolated Git branch/checkout.",
    inputSchema: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          description:
            "PREFERRED FOR 2+ PARALLEL SUBTASKS (up to 12): Launch multiple child subagents concurrently in a single call and wait for all of them together. Each item has its own task/subagent/title/role and inherits top-level mode/timeoutMs/permissionMode/isolation unless overridden.",
          items: {
            type: "object",
            required: ["task"],
            properties: {
              subagent: {
                type: "string",
                description:
                  "Enabled subagent slug from [AVAILABLE SUBAGENTS] (e.g. 'explorer', 'code-reviewer', 'test-runner', 'ui-designer', 'debugger', 'fixer', or custom slug).",
              },
              task: {
                type: "string",
                description: "Self-contained instructions for this child session.",
              },
              title: {
                type: "string",
                description: "Short, descriptive display name for this child session.",
              },
              role: {
                type: "string",
                description: "Short distinct role tag for this child session.",
              },
              modelId: {
                type: "string",
                description: "Optional model ID override for this child session.",
              },
              backendId: {
                type: "string",
                description:
                  "Optional ACP backend ID override (e.g. 'codex', 'claude-code', 'antigravity', 'gemini-cli', 'opencode', 'copilot', 'cursor', 'kiro') to run this child subagent on a different coding agent backend.",
              },
              permissionMode: {
                type: "string",
                enum: ["ask", "accept-edits", "auto", "full-access"],
                description:
                  "Optional permission mode (cannot exceed the caller session's permission mode).",
              },
              isolation: {
                type: "string",
                enum: ["shared", "worktree"],
                description:
                  "'shared' (default) uses parent workspace; 'worktree' creates an isolated Git worktree.",
              },
            },
            additionalProperties: false,
          },
        },
        subagent: {
          type: "string",
          description:
            "Recommended (single-task mode): enabled subagent slug from [AVAILABLE SUBAGENTS] (e.g. 'explorer', 'code-reviewer', 'test-runner', 'ui-designer', 'debugger', 'fixer', or custom slug). Always set this to the best-matching specialist so its system prompt, configured model, and tool allowlist apply automatically.",
        },
        task: {
          type: "string",
          description:
            "Self-contained instructions for a single child session (omit when using `tasks` array for parallel fan-out).",
        },
        title: {
          type: "string",
          description:
            "Short, descriptive display name for this child session (shown in the Workers panel), e.g. '前端目录结构分析' or 'Rust 后端模块梳理'. Always provide a distinct, meaningful title.",
        },
        role: {
          type: "string",
          description:
            "Short role tag matching the specific focus, e.g. '前端分析', '后端审计', '测试验证', 'frontend', 'backend'. Avoid repeating a generic role like 'research' for different workers.",
        },
        modelId: {
          type: "string",
          description: "Optional model ID override for the child session.",
        },
        backendId: {
          type: "string",
          description:
            "Optional ACP backend ID override (e.g. 'codex', 'claude-code', 'antigravity', 'gemini-cli', 'opencode', 'copilot', 'cursor', 'kiro') to run this child subagent on a different coding agent backend.",
        },
        permissionMode: {
          type: "string",
          enum: ["ask", "accept-edits", "auto", "full-access"],
          description:
            "Optional permission mode (cannot exceed the caller session's permission mode).",
        },
        isolation: {
          type: "string",
          enum: ["shared", "worktree"],
          description:
            "'shared' (default) uses parent workspace; 'worktree' creates an isolated Git worktree.",
        },
        mode: {
          type: "string",
          enum: ["wait", "async"],
          description:
            "Default 'wait' (blocks until all child subagent(s) finish and returns their results before the parent continues). Use 'async' only for explicit background fire-and-forget tasks.",
        },
        timeoutMs: {
          type: "number",
          description:
            "For mode='wait' only (500..170000 ms, default 150000 = 2.5 min, safely below upstream 3m MCP deadline). If waitTimedOut=true, call session_wait to keep waiting until completion.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "task_status",
    description:
      "Inspect a delegated task by taskId (or childSessionId). Avoid polling running async tasks — completion automatically wakes the parent session. Reading a finished task marks its result delivered.",
    inputSchema: {
      type: "object",
      required: ["taskId"],
      properties: {
        taskId: { type: "string", description: "taskId returned by delegate_task." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "task_cancel",
    description: "Stop a running delegated child task by taskId.",
    inputSchema: {
      type: "object",
      required: ["taskId"],
      properties: {
        taskId: { type: "string", description: "taskId returned by delegate_task." },
        reason: { type: "string", description: "Optional cancellation reason." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_list",
    description:
      "List desktop sessions newest-first (current project by default, or allProjects=true). Returns sessionId, title, running/idle state, mode, permissionMode, and worker metadata.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Optional projectId filter." },
        allProjects: {
          type: "boolean",
          description: "Set true to list sessions across all projects.",
        },
        includeWorkers: {
          type: "boolean",
          description: "Include child worker sessions (default true).",
        },
        includeArchived: {
          type: "boolean",
          description: "Include archived sessions (default false).",
        },
        limit: { type: "number", description: "Max sessions to return (default 20, max 100)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_read",
    description:
      "Read recent conversation messages from any desktop session by sessionId (bounded for context safety).",
    inputSchema: {
      type: "object",
      required: ["sessionId"],
      properties: {
        sessionId: { type: "string", description: "Target desktop session ID." },
        limit: {
          type: "number",
          description: "Max messages to return from the end (default 12, max 50).",
        },
        maxCharsPerMessage: {
          type: "number",
          description: "Max characters per message (default 2000, max 12000).",
        },
        includeTools: {
          type: "boolean",
          description:
            "Include tool_call summaries in addition to user/assistant text (default false).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_send",
    description:
      "Send a prompt/instruction to one or multiple existing desktop sessions in parallel (pass `sessionId` for a single target or `sessionIds` to broadcast to up to 12 targets at once). Target sessions cannot run with broader permissions or write mode than the caller. mode='auto' (default) starts an idle session, steers a running one if supported, or queues; 'queue' enqueues a new turn; 'steer' sends mid-turn guidance; 'restart' cancels the active turn and starts fresh.",
    inputSchema: {
      type: "object",
      required: ["message"],
      properties: {
        sessionId: { type: "string", description: "Single target desktop session ID." },
        sessionIds: {
          type: "array",
          items: { type: "string" },
          description:
            "Multiple target desktop session IDs to broadcast the same message concurrently.",
        },
        message: {
          type: "string",
          description: "Instruction or prompt to send to the target session(s).",
        },
        mode: {
          type: "string",
          enum: ["auto", "queue", "steer", "restart"],
          description: "Dispatch behavior (default 'auto').",
        },
        notifyWhenIdle: {
          type: "boolean",
          description:
            "Claude Code Agent Teams `notify_when_idle`: automatically push a completion receipt back to this calling session once the target session finishes its turn (zero polling).",
        },
        notifyMode: {
          type: "string",
          enum: ["all", "each"],
          description:
            "When broadcasting to multiple `sessionIds` with `notifyWhenIdle=true`: 'all' (default for multi-target) coalesces all peers in this broadcast into a single Fan-In wakeup once all finish; 'each' pushes an individual notification per peer.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_wait",
    description:
      "Wait for one or more target sessions to finish their current running turn (up to 170s per call). Pass sessionIds=[...] to wait for multiple parallel subagents in one call. Idle sessions return immediately along with their latest assistant reply, and settled delegated child tasks are marked delivered so they will not trigger duplicate wake-ups.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "Single target session ID to wait for." },
        sessionIds: {
          type: "array",
          items: { type: "string" },
          description: "Multiple target session IDs to wait for concurrently in a single call.",
        },
        timeoutMs: {
          type: "number",
          description: "Wait timeout in milliseconds (500..170000, default 30000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_launch",
    description:
      "Create a new top-level desktop session in the sidebar (optionally with its own Git worktree) and optionally start it immediately with an initial message.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Title for the new session." },
        message: { type: "string", description: "Optional first prompt to send immediately." },
        projectId: {
          type: "string",
          description: "Optional projectId (defaults to caller's project).",
        },
        modelId: { type: "string", description: "Optional model ID." },
        permissionMode: {
          type: "string",
          enum: ["ask", "accept-edits", "auto", "full-access"],
          description: "Optional permission mode (cannot exceed caller's permission mode).",
        },
        mode: {
          type: "string",
          enum: ["agent", "plan", "goal"],
          description: "Optional session mode (cannot exceed caller's write mode).",
        },
        worktree: {
          type: "boolean",
          description: "Set true to create an isolated Git worktree for the new session.",
        },
        baseBranch: {
          type: "string",
          description: "Optional base branch when worktree=true.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_interrupt",
    description: "Interrupt/cancel a running turn in another desktop session.",
    inputSchema: {
      type: "object",
      required: ["sessionId"],
      properties: {
        sessionId: { type: "string", description: "Target desktop session ID to interrupt." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_task_create",
    description:
      "Create a shared task on the project's Agent Teams board so parallel peer sessions can discover, self-claim, and coordinate work without duplicate effort.",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string", description: "Concise task title." },
        description: {
          type: "string",
          description: "Detailed scope, acceptance criteria, or notes.",
        },
        files: {
          type: "array",
          items: { type: "string" },
          description: "Optional relative file/folder paths owned by this task.",
        },
        blockedBy: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional prerequisite task IDs (DAG dependencies). While any prerequisite is not completed, this task stays `blocked` and automatically unlocks to `open` once all prerequisites finish.",
        },
        claimForSelf: {
          type: "boolean",
          description: "Set true to immediately claim the task for the calling session.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_task_list",
    description:
      "Inspect the project's Shared Team Task Board, active cooperative file ownership claims, and pending `notify_when_idle` peer subscriptions.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["open", "in_progress", "completed", "blocked"],
          description: "Optional task status filter.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_task_claim",
    description:
      "Atomically self-claim an open task from the shared team board for the calling session (and claim its declared files to prevent parallel edit collisions).",
    inputSchema: {
      type: "object",
      required: ["taskId"],
      properties: {
        taskId: { type: "string", description: "Task ID from `team_task_list`." },
        force: {
          type: "boolean",
          description: "Optional override if reassigning from another session.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_task_update",
    description:
      "Update a shared team task's status (`open`, `in_progress`, `completed`, `blocked`) and progress notes. Completing a task automatically releases its claimed files.",
    inputSchema: {
      type: "object",
      required: ["taskId"],
      properties: {
        taskId: { type: "string", description: "Task ID to update." },
        status: {
          type: "string",
          enum: ["open", "in_progress", "completed", "blocked"],
        },
        notes: {
          type: "string",
          description: "Progress summary, handoff note, or blocker reason.",
        },
        files: {
          type: "array",
          items: { type: "string" },
          description: "Optional updated list of owned files.",
        },
        blockedBy: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional updated list of prerequisite task IDs (validated against circular dependencies).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_claim_files",
    description:
      "Declare cooperative file/directory ownership locks for the calling session before editing in parallel multi-session workflows. Detects exact and parent/child path overlaps with other active sessions.",
    inputSchema: {
      type: "object",
      required: ["files"],
      properties: {
        files: {
          type: "array",
          items: { type: "string" },
          description: "Relative file or directory paths to claim (e.g. ['src/api/auth.ts']).",
        },
        reason: { type: "string", description: "Short note explaining what edits you are making." },
        ttlMinutes: {
          type: "number",
          description: "Optional lock TTL in minutes (default 30, range 1..240).",
        },
        force: {
          type: "boolean",
          description: "Set true only when explicitly taking over a stale lock.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_release_files",
    description:
      "Release specific file ownership locks (or all locks held by the calling session when `files` is omitted) after finishing edits.",
    inputSchema: {
      type: "object",
      properties: {
        files: {
          type: "array",
          items: { type: "string" },
          description: "Optional subset of paths to release; omit to release all own claims.",
        },
      },
      additionalProperties: false,
    },
  },
];

function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function asNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function asBoolean(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

function asPermissionMode(v: unknown): PermissionMode | undefined {
  if (v === "ask" || v === "accept-edits" || v === "auto" || v === "full-access") return v;
  return undefined;
}

function asSessionMode(v: unknown): SessionMode | undefined {
  if (v === "agent" || v === "plan" || v === "goal") return v;
  return undefined;
}

/**
 * T3-Code-inspired cross-session orchestration service exposed through AGY Desktop's
 * built-in Streamable HTTP MCP server. Supports both:
 *   1. Parent-child task delegation (`delegate_task`, `task_status`, `task_cancel`) with
 *      automatic parent wake-up when async delegated tasks finish.
 *   2. Peer cross-session control (`session_list`, `session_read`, `session_send`,
 *      `session_wait`, `session_launch`, `session_interrupt`) with strict permission-ceiling checks.
 */
export class SessionOrchestrationMcpService {
  private readonly deps: SessionOrchestrationDeps;
  private readonly tasksById = new Map<string, DelegatedTaskRecord>();
  private readonly taskIdByChildSession = new Map<string, string>();
  private readonly delegationDepthBySession = new Map<string, number>();
  private readonly cancelledTaskIds = new Set<string>();
  private readonly syncWaitTaskIds = new Set<string>();
  private readonly activeSyncIdleWaitPairs = new Map<string, number>();
  private readonly pendingSyncReservationsByParent = new Map<string, number>();
  private readonly parentCancelEpoch = new Map<string, number>();
  private pendingReservations = 0;
  private readonly activeTaskCount = () =>
    [...this.tasksById.values()].filter((t) => t.status === "running").length +
    this.pendingReservations;

  private getParentCancelEpoch(parentSessionId: string): number {
    return this.parentCancelEpoch.get(parentSessionId) ?? 0;
  }

  private bumpParentCancelEpoch(parentSessionId: string): void {
    this.parentCancelEpoch.set(parentSessionId, this.getParentCancelEpoch(parentSessionId) + 1);
  }

  private adjustPendingSyncReservation(parentSessionId: string, delta: number): void {
    const next = Math.max(
      0,
      (this.pendingSyncReservationsByParent.get(parentSessionId) ?? 0) + delta,
    );
    if (next === 0) {
      this.pendingSyncReservationsByParent.delete(parentSessionId);
    } else {
      this.pendingSyncReservationsByParent.set(parentSessionId, next);
    }
  }

  constructor(deps: SessionOrchestrationDeps) {
    this.deps = deps;
  }

  private pruneOldCompletedTasks(): void {
    const MAX_RETAINED_TASKS = 200;
    if (this.tasksById.size <= MAX_RETAINED_TASKS) return;
    const completed = [...this.tasksById.values()]
      .filter((t) => t.status !== "running" && t.deliveredToParent)
      .sort((a, b) => (a.finishedAt ?? a.startedAt) - (b.finishedAt ?? b.startedAt));
    const excess = this.tasksById.size - MAX_RETAINED_TASKS;
    for (const item of completed.slice(0, excess)) {
      this.tasksById.delete(item.taskId);
      this.taskIdByChildSession.delete(item.childSessionId);
      this.cancelledTaskIds.delete(item.taskId);
    }
  }

  async assertCallerCanExecRemote(callerSessionId: string): Promise<void> {
    const caller = await this.requireLiveCaller(callerSessionId);
    if (caller.mode === "plan" || caller.permissionMode === "ask") {
      throw new Error(
        `Session "${caller.title}" is in ${caller.mode}/${caller.permissionMode} mode and cannot execute remote shell commands via ssh_exec.`,
      );
    }
  }

  isOrchestrationTool(name: string): boolean {
    return SESSION_ORCHESTRATION_MCP_TOOLS.some((t) => t.name === name);
  }

  private async requireLiveCaller(callerSessionId: string | null): Promise<Session> {
    if (!callerSessionId) {
      throw new Error("Cross-session tools require a session-scoped MCP credential.");
    }
    const caller = await this.deps.getSession(callerSessionId);
    if (!caller) {
      throw new Error(`Calling session not found: ${callerSessionId}`);
    }
    if (caller.archived) {
      throw new Error("Archived sessions cannot orchestrate other sessions.");
    }
    return caller;
  }

  private async computeDelegationDepth(session: Session): Promise<number> {
    const tracked = this.delegationDepthBySession.get(session.id) ?? 0;
    let depth = 0;
    let current: Session | null = session;
    const visited = new Set<string>([session.id]);
    while (current?.parentSessionId && depth < MAX_DELEGATION_DEPTH + 2) {
      if (visited.has(current.parentSessionId)) break;
      visited.add(current.parentSessionId);
      depth += 1;
      current = await this.deps.getSession(current.parentSessionId);
    }
    return Math.max(depth, tracked);
  }

  isChildTaskRunning(childSessionId: string): boolean {
    const taskId = this.taskIdByChildSession.get(childSessionId);
    if (!taskId) return false;
    const record = this.tasksById.get(taskId);
    return record?.status === "running";
  }

  hasPendingSyncChildrenForParent(parentSessionId: string): boolean {
    if ((this.pendingSyncReservationsByParent.get(parentSessionId) ?? 0) > 0) {
      return true;
    }
    for (const t of this.tasksById.values()) {
      if (
        t.parentSessionId === parentSessionId &&
        t.waitMode === "wait" &&
        (t.status === "running" || !t.deliveredToParent)
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Engine-level Fan-In Barrier: waits until ALL synchronous (`mode="wait"`) delegated children
   * of `parentSessionId` have settled, marks them delivered so no post-hoc wakeups ever fire,
   * and returns a consolidated prompt for the parent session to synthesize the final conclusion
   * inside the exact same turn.
   */
  async awaitPendingSyncChildrenForParent(
    parentSessionId: string,
    options?: { isCancelled?: () => boolean; maxWaitMs?: number },
  ): Promise<{ count: number; summaryPrompt: string; timedOut?: boolean } | null> {
    const isCancelled = () => Boolean(options?.isCancelled?.());
    const maxWaitMs =
      typeof options?.maxWaitMs === "number" &&
      Number.isFinite(options.maxWaitMs) &&
      options.maxWaitMs > 0
        ? Math.round(options.maxWaitMs)
        : DEFAULT_BARRIER_MAX_WAIT_MS;
    const deadline = Date.now() + maxWaitMs;

    const collectPending = () =>
      [...this.tasksById.values()].filter(
        (t) =>
          t.parentSessionId === parentSessionId &&
          t.waitMode === "wait" &&
          (t.status === "running" || !t.deliveredToParent),
      );

    const hasInFlightReservations = () =>
      (this.pendingSyncReservationsByParent.get(parentSessionId) ?? 0) > 0;

    if (collectPending().length === 0 && !hasInFlightReservations()) return null;

    let timedOut = false;

    // Wait in a loop until every `mode="wait"` child (including any in-flight reservations
    // currently creating child sessions) has reached a terminal state, parent is cancelled,
    // or the overall safety deadline expires.
    for (;;) {
      if (isCancelled()) {
        await this.cancelWaitingTasksForParent(parentSessionId, {
          includeAsync: false,
          reason: "Cancelled because parent session was stopped",
        });
        return null;
      }
      const running = collectPending().filter((t) => t.status === "running");
      const inFlight = hasInFlightReservations();
      if (running.length === 0 && !inFlight) break;

      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        timedOut = true;
        break;
      }

      let pollTimer: ReturnType<typeof setInterval> | null = null;
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
      const cancelPromise = new Promise<"cancelled">((resolve) => {
        pollTimer = setInterval(() => {
          if (isCancelled()) resolve("cancelled");
        }, 250);
        pollTimer.unref?.();
      });
      const timeoutPromise = new Promise<"timeout">((resolve) => {
        timeoutTimer = setTimeout(() => resolve("timeout"), Math.min(remainingMs, 60_000));
        timeoutTimer.unref?.();
      });

      const workPromise: Promise<"done"> =
        running.length > 0
          ? Promise.allSettled(running.map((t) => t.completionPromise)).then(() => "done" as const)
          : new Promise<"done">((resolve) => {
              const t = setTimeout(() => resolve("done"), 50);
              t.unref?.();
            });

      const winner = await Promise.race([workPromise, cancelPromise, timeoutPromise]).finally(
        () => {
          if (pollTimer) clearInterval(pollTimer);
          if (timeoutTimer) clearTimeout(timeoutTimer);
        },
      );

      if (winner === "cancelled" || isCancelled()) {
        await this.cancelWaitingTasksForParent(parentSessionId, {
          includeAsync: false,
          reason: "Cancelled because parent session was stopped",
        });
        return null;
      }
      if (winner === "timeout" && Date.now() >= deadline) {
        timedOut = true;
        break;
      }
    }

    const undelivered = [...this.tasksById.values()].filter(
      (t) => t.parentSessionId === parentSessionId && t.waitMode === "wait" && !t.deliveredToParent,
    );
    if (undelivered.length === 0) return null;

    const settledItems = undelivered.filter((item) => item.status !== "running");
    const stillRunningItems = undelivered.filter((item) => item.status === "running");

    for (const item of settledItems) {
      item.deliveredToParent = true;
    }
    this.pruneOldCompletedTasks();

    if (
      stillRunningItems.length === 0 &&
      settledItems.every((item) => item.status === "cancelled")
    ) {
      return null;
    }

    const lines: string[] = [
      stillRunningItems.length > 0
        ? `[DELEGATED SUBAGENTS BARRIER TIMEOUT — ${settledItems.length} settled, ${stillRunningItems.length} still running]`
        : `[ALL DELEGATED SUBAGENTS SETTLED — ${settledItems.length} completed]`,
      stillRunningItems.length > 0
        ? "The safety barrier wait limit expired while some child subagents were still running. Summarize the completed results below and explicitly note which child subagents are still running or timed out:"
        : "All synchronous child subagents you delegated have now finished. Synthesize their full results below into one complete, coherent final conclusion without repeating earlier interim text:",
      "",
    ];
    for (const item of undelivered) {
      const body =
        item.status === "running"
          ? "(still running when safety barrier wait timed out)"
          : (item.summary ?? item.error ?? "(no output)");
      const capped = body.length > 4_000 ? `${body.slice(0, 4_000)}\n...[truncated]` : body;
      lines.push(
        `### ${item.role} (${item.title}) — status: ${item.status} [taskId=${item.taskId}, sessionId=${item.childSessionId}]`,
      );
      if (item.worktreePath) {
        lines.push(`Worktree: ${item.worktreePath}`);
      }
      lines.push(capped, "");
    }

    return {
      count: undelivered.length,
      summaryPrompt: lines.join("\n").trim(),
      ...(timedOut ? { timedOut: true } : {}),
    };
  }

  /**
   * Synchronizes orchestration memory state when a delegated child session is stopped
   * externally (e.g. Workers panel Stop button, `session_interrupt`, or direct `cancelTurn`).
   * Marks the record cancelled + delivered so it never lingers in concurrency quotas or
   * triggers a spurious `[DELEGATED TASKS SETTLED]` wakeup on an already-idle parent.
   */
  markChildSessionCancelled(
    childSessionId: string,
    reason = "Cancelled",
  ): { parentSessionId: string; taskId: string } | null {
    const taskId = this.taskIdByChildSession.get(childSessionId);
    if (!taskId) return null;
    const record = this.tasksById.get(taskId);
    if (record?.status !== "running") return null;

    this.cancelledTaskIds.add(record.taskId);
    this.syncWaitTaskIds.delete(record.taskId);
    record.deliveredToParent = true;
    record.status = "cancelled";
    record.summary = reason;
    record.finishedAt = record.finishedAt ?? Date.now();
    this.pruneOldCompletedTasks();
    void this.deps
      .updateWorkerStatus({
        sessionId: record.childSessionId,
        status: "cancelled",
        summary: record.summary,
      })
      .catch(() => {});
    this.deps.emitEvent({ type: "workers_updated", parentSessionId: record.parentSessionId });
    this.deps.emitEvent({ type: "sessions_updated", sessionId: record.childSessionId });
    return { parentSessionId: record.parentSessionId, taskId: record.taskId };
  }

  private maybeAutoWakeParent(parentSessionId: string): void {
    // Only explicit `mode="async"` delegated tasks are permitted to auto-wake a parent
    // session across turns. Synchronous `mode="wait"` tasks deliver results inline via
    // `delegate_task` or `session_wait`, and are cancelled when the parent turn settles.
    const asyncSiblings = [...this.tasksById.values()].filter(
      (t) => t.parentSessionId === parentSessionId && t.waitMode === "async",
    );
    const stillRunning = asyncSiblings.some((t) => t.status === "running");
    if (stillRunning) return;

    const undelivered = asyncSiblings.filter(
      (t) => !t.deliveredToParent && !this.syncWaitTaskIds.has(t.taskId),
    );
    if (undelivered.length === 0) return;

    for (const item of undelivered) {
      item.deliveredToParent = true;
    }
    this.pruneOldCompletedTasks();

    // If every undelivered async child was cancelled (e.g. externally interrupted), do not
    // wake an idle parent session with a spurious completion turn.
    if (undelivered.every((item) => item.status === "cancelled")) {
      return;
    }

    const lines: string[] = [
      `[DELEGATED TASKS SETTLED — ${undelivered.length} completed]`,
      "The delegated child session(s) you launched have finished. Review their results below and synthesize or continue:",
      "",
    ];
    for (const item of undelivered) {
      const body = item.summary ?? item.error ?? "(no output)";
      const capped = body.length > 4_000 ? `${body.slice(0, 4_000)}\n...[truncated]` : body;
      lines.push(
        `### ${item.role} (${item.title}) — status: ${item.status} [taskId=${item.taskId}, sessionId=${item.childSessionId}]`,
      );
      if (item.worktreePath) {
        lines.push(`Worktree: ${item.worktreePath}`);
      }
      lines.push(capped, "");
    }

    void this.deps
      .sendPrompt({
        sessionId: parentSessionId,
        text: lines.join("\n").trim(),
      })
      .catch(() => {
        // Parent may have been deleted or archived before wake
      });
  }

  private async cancelSingleTask(record: DelegatedTaskRecord, reason: string): Promise<void> {
    this.cancelledTaskIds.add(record.taskId);
    this.syncWaitTaskIds.delete(record.taskId);
    record.deliveredToParent = true;
    record.status = "cancelled";
    record.summary = reason;
    record.finishedAt = Date.now();
    // Persist cancelled workerStatus BEFORE awaiting runtime cancellation so a slow/wedged
    // child ACP process can never leave the DB/UI stuck in "running".
    await this.deps
      .updateWorkerStatus({
        sessionId: record.childSessionId,
        status: "cancelled",
        summary: record.summary,
      })
      .catch(() => {});
    this.deps.emitEvent({ type: "sessions_updated", sessionId: record.childSessionId });
    let cancelTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        this.deps.cancelTurn(record.childSessionId).catch(() => {}),
        new Promise<void>((resolve) => {
          cancelTimer = setTimeout(resolve, 4_000);
          cancelTimer.unref?.();
        }),
      ]);
    } finally {
      if (cancelTimer) clearTimeout(cancelTimer);
    }
  }

  async cancelWaitingTasksForParent(
    parentSessionId: string,
    options?: { includeAsync?: boolean; reason?: string },
  ): Promise<void> {
    // Bump parent cancel epoch immediately so any in-flight `spawnWorkerSession` or
    // `createWorktreeSession` calls that have not yet registered into `tasksById` abort
    // instead of escaping as orphaned running workers.
    this.bumpParentCancelEpoch(parentSessionId);
    const includeAsync = options?.includeAsync === true;
    const reason = options?.reason ?? "Cancelled because parent session was stopped";

    const matchingTasks = [...this.tasksById.values()].filter(
      (t) =>
        t.parentSessionId === parentSessionId &&
        (includeAsync || t.waitMode === "wait" || this.syncWaitTaskIds.has(t.taskId)),
    );

    const runningChildren: DelegatedTaskRecord[] = [];
    for (const record of matchingTasks) {
      if (record.status === "running") {
        runningChildren.push(record);
      } else if (!record.deliveredToParent) {
        // Seal any already-finished undelivered sync children so they never trigger a ghost wakeup
        record.deliveredToParent = true;
      }
    }

    await Promise.all(runningChildren.map((record) => this.cancelSingleTask(record, reason)));
    if (runningChildren.length > 0) {
      this.deps.emitEvent({ type: "workers_updated", parentSessionId });
    }
    this.pruneOldCompletedTasks();
  }

  async handleToolCall(
    name: string,
    args: Record<string, unknown>,
    callerSessionId: string | null,
    signal?: AbortSignal,
  ): Promise<{
    content: Array<{ type: "text"; text: string }>;
    isError?: boolean;
  }> {
    try {
      switch (name) {
        case "delegate_task":
          return this.ok(await this.delegateTask(callerSessionId, args, signal));
        case "task_status":
          return this.ok(await this.taskStatus(callerSessionId, args));
        case "task_cancel":
          return this.ok(await this.taskCancel(callerSessionId, args));
        case "session_list":
          return this.ok(await this.sessionList(callerSessionId, args));
        case "session_read":
          return this.ok(await this.sessionRead(callerSessionId, args));
        case "session_send":
          return this.ok(await this.sessionSend(callerSessionId, args));
        case "session_wait":
          return this.ok(await this.sessionWait(callerSessionId, args));
        case "session_launch":
          return this.ok(await this.sessionLaunch(callerSessionId, args));
        case "session_interrupt":
          return this.ok(await this.sessionInterrupt(callerSessionId, args));
        case "team_task_create":
          return this.ok(await this.teamTaskCreate(callerSessionId, args));
        case "team_task_list":
          return this.ok(await this.teamTaskList(callerSessionId, args));
        case "team_task_claim":
          return this.ok(await this.teamTaskClaim(callerSessionId, args));
        case "team_task_update":
          return this.ok(await this.teamTaskUpdate(callerSessionId, args));
        case "team_claim_files":
          return this.ok(await this.teamClaimFiles(callerSessionId, args));
        case "team_release_files":
          return this.ok(await this.teamReleaseFiles(callerSessionId, args));
        default:
          return {
            content: [{ type: "text", text: `Unknown orchestration tool: ${name}` }],
            isError: true,
          };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: "text", text: `Orchestration tool "${name}" error: ${message}` }],
        isError: true,
      };
    }
  }

  private ok(payload: unknown): { content: Array<{ type: "text"; text: string }> } {
    return {
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    };
  }

  private async launchSingleDelegatedTask(params: {
    caller: Session;
    depth: number;
    cfg: AppConfig;
    callerProject: Project | null;
    allSubagents: CustomSubagent[];
    waitMode: "wait" | "async";
    itemArgs: Record<string, unknown>;
    defaultPermissionMode?: PermissionMode;
    defaultIsolation?: "shared" | "worktree";
    releaseOneReservation: () => void;
    emitOpenWorkPanel?: boolean;
    signal?: AbortSignal;
    startCancelEpoch?: number;
  }): Promise<DelegatedTaskRecord> {
    const {
      caller,
      depth,
      cfg,
      callerProject,
      allSubagents,
      waitMode,
      itemArgs,
      defaultPermissionMode,
      defaultIsolation,
      releaseOneReservation,
      emitOpenWorkPanel = true,
      signal,
      startCancelEpoch,
    } = params;

    const isLaunchCancelled = () =>
      Boolean(signal?.aborted) ||
      (waitMode === "wait" &&
        startCancelEpoch !== undefined &&
        this.getParentCancelEpoch(caller.id) !== startCancelEpoch);

    const task = asString(itemArgs.task)?.trim();
    if (!task) {
      releaseOneReservation();
      throw new Error("'task' is required and must be non-empty.");
    }

    if (isLaunchCancelled()) {
      releaseOneReservation();
      throw new Error("Cancelled before child session creation");
    }

    let matchedSubagent: CustomSubagent | null = null;
    let permissionMode: PermissionMode;
    let mode: SessionMode;
    let role: string;
    let title: string;
    let modelId: string | null;
    let effectiveSubagentOverride: CustomSubagent | null;
    let isolation: "shared" | "worktree";
    let childSession: Session;
    let worktreePath: string | null = null;
    let isWorkerRecord = false;
    const requestedSubagent = asString(itemArgs.subagent)?.trim();

    try {
      if (requestedSubagent && allSubagents.length > 0) {
        const needle = requestedSubagent.toLowerCase();
        const scopeRank = (scope?: CustomSubagent["scope"]) =>
          scope === "project" ? 3 : scope === "global" ? 2 : 1;
        const matches = allSubagents
          .filter(
            (s) =>
              s.enabled &&
              (s.slug.toLowerCase() === needle ||
                s.id.toLowerCase() === needle ||
                s.name.toLowerCase() === needle),
          )
          .sort((a, b) => scopeRank(b.scope) - scopeRank(a.scope));
        matchedSubagent = matches[0] ?? null;
      }

      const explicitPerm = asPermissionMode(itemArgs.permissionMode) ?? defaultPermissionMode;
      const subagentClampedPerm =
        !explicitPerm && matchedSubagent?.permissionMode
          ? PERMISSION_MODE_RANK[matchedSubagent.permissionMode] <=
            PERMISSION_MODE_RANK[caller.permissionMode]
            ? matchedSubagent.permissionMode
            : caller.permissionMode
          : undefined;

      const resolvedModes = resolveDelegatedModes(caller, {
        permissionMode: explicitPerm ?? subagentClampedPerm,
      });
      permissionMode = resolvedModes.permissionMode;
      mode = resolvedModes.mode;

      role =
        asString(itemArgs.role)?.trim() ||
        (matchedSubagent ? `${matchedSubagent.name} (${matchedSubagent.slug})` : "Worker");
      const explicitTitle = asString(itemArgs.title)?.trim();
      const derivedTaskTitle =
        task
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => l.length > 0)
          ?.replace(/^#+\s*/, "")
          .replace(/[`*_~]+/g, "")
          .slice(0, 36)
          .trim() || role;
      title =
        explicitTitle ||
        (matchedSubagent ? `${matchedSubagent.name} · ${derivedTaskTitle}` : derivedTaskTitle);
      const executionSpec = resolveSubagentExecutionSpec({
        explicitModelId: asString(itemArgs.modelId)?.trim() || null,
        subagent: matchedSubagent,
        catalogModels: cfg.cachedModels,
        fallbackModelId: caller.modelId,
        fallbackThoughtLevel: caller.thoughtLevel ?? cfg.defaultThoughtLevel,
      });
      const mergedBackends = mergeBackendConfigs(cfg.agentBackends);
      const requestedBackendId =
        asString(itemArgs.backendId)?.trim() ||
        asString(itemArgs.__defaultBackendId)?.trim() ||
        matchedSubagent?.backendId?.trim() ||
        null;
      let resolvedBackendId: string | null = null;
      if (requestedBackendId) {
        const foundBackend = mergedBackends.find((b) => b.id === requestedBackendId);
        if (!foundBackend) {
          throw new Error(`Unknown ACP backend '${requestedBackendId}' for delegated worker.`);
        }
        if (foundBackend.enabled === false) {
          throw new Error(
            `ACP backend '${foundBackend.label}' (${foundBackend.id}) is currently disabled.`,
          );
        }
        resolvedBackendId = foundBackend.id;
      }
      const callerEffectiveBackend =
        caller.backendId?.trim() || cfg.defaultBackendId?.trim() || "antigravity";
      const effectiveWorkerBackendId = resolvedBackendId ?? callerEffectiveBackend;
      const targetBackendCfg = mergedBackends.find((b) => b.id === effectiveWorkerBackendId);
      const isTargetNonAgy = targetBackendCfg
        ? targetBackendCfg.kind !== "antigravity"
        : effectiveWorkerBackendId !== "antigravity";
      const hasExplicitCompatibleModel = Boolean(
        asString(itemArgs.modelId)?.trim() ||
          (matchedSubagent?.model?.trim() &&
            (!isTargetNonAgy || Boolean(matchedSubagent.backendId?.trim()))),
      );
      modelId =
        isTargetNonAgy && !hasExplicitCompatibleModel ? null : executionSpec.modelId;
      const effectiveThoughtLevel =
        isTargetNonAgy && !hasExplicitCompatibleModel
          ? null
          : (executionSpec.thoughtLevel ?? matchedSubagent?.thoughtLevel ?? null);
      effectiveSubagentOverride = matchedSubagent
        ? {
            ...matchedSubagent,
            model: modelId,
            thoughtLevel: effectiveThoughtLevel,
            backendId: effectiveWorkerBackendId,
          }
        : null;
      isolation =
        itemArgs.isolation === "worktree"
          ? "worktree"
          : itemArgs.isolation === "shared"
            ? "shared"
            : (defaultIsolation ?? "shared");

      if (isLaunchCancelled()) {
        throw new Error("Cancelled before child session creation");
      }

      if (isolation === "worktree") {
        if (!caller.projectId || !this.deps.createWorktreeSession) {
          throw new Error(
            "Worktree isolation requires the caller session to belong to a Git project.",
          );
        }
        const proj = callerProject;
        if (!proj) {
          throw new Error(`Project not found for worktree isolation: ${caller.projectId}`);
        }
        const createdWt = await this.deps.createWorktreeSession({
          projectId: proj.id,
          projectPath: proj.rootPath,
          sessionTitle: title,
          mode,
          permissionMode,
          modelId,
          thoughtLevel: effectiveThoughtLevel,
          backendId: effectiveWorkerBackendId,
          parentSessionId: caller.id,
          workerRole: role,
          workerTask: task,
        });
        childSession = createdWt.session;
        worktreePath = createdWt.session.worktreePath;
        isWorkerRecord = true;
      } else {
        childSession = await this.deps.spawnWorkerSession({
          parentSessionId: caller.id,
          role,
          task,
          mode,
          permissionMode,
          modelId,
          thoughtLevel: effectiveThoughtLevel ?? undefined,
          backendId: effectiveWorkerBackendId,
        });
        if (this.deps.updateSessionTitle && title) {
          await this.deps.updateSessionTitle(childSession.id, title).catch(() => {});
          childSession = { ...childSession, title };
        }
        isWorkerRecord = true;
      }
    } catch (err) {
      releaseOneReservation();
      throw err;
    }

    const taskId = `task_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();

    // Window-A guard: if parent was stopped or MCP HTTP signal aborted while the child session
    // was being created asynchronously, seal the record as cancelled and NEVER start runTurnAndWait.
    if (isLaunchCancelled()) {
      const cancelReason = "Cancelled because parent session was stopped during child creation";
      const cancelledRecord: DelegatedTaskRecord = {
        taskId,
        parentSessionId: caller.id,
        childSessionId: childSession.id,
        subagentSlug: matchedSubagent?.slug ?? requestedSubagent?.toLowerCase() ?? null,
        subagentName: matchedSubagent?.name ?? null,
        subagentTools: matchedSubagent?.tools ? [...matchedSubagent.tools] : [],
        modelId,
        role,
        title: childSession.title || title,
        task,
        isolation,
        waitMode,
        worktreePath,
        status: "cancelled",
        summary: cancelReason,
        error: null,
        deliveredToParent: true,
        startedAt: now,
        finishedAt: now,
        completionPromise: Promise.resolve(),
      };
      this.cancelledTaskIds.add(taskId);
      this.tasksById.set(taskId, cancelledRecord);
      this.taskIdByChildSession.set(childSession.id, taskId);
      this.delegationDepthBySession.set(childSession.id, depth + 1);
      releaseOneReservation();
      if (isWorkerRecord) {
        await this.deps
          .updateWorkerStatus({
            sessionId: childSession.id,
            status: "cancelled",
            summary: cancelReason,
          })
          .catch(() => {});
      }
      this.deps.emitEvent({ type: "sessions_updated", sessionId: childSession.id });
      this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
      this.pruneOldCompletedTasks();
      return cancelledRecord;
    }

    const record: DelegatedTaskRecord = {
      taskId,
      parentSessionId: caller.id,
      childSessionId: childSession.id,
      subagentSlug: matchedSubagent?.slug ?? requestedSubagent?.toLowerCase() ?? null,
      subagentName: matchedSubagent?.name ?? null,
      subagentTools: matchedSubagent?.tools ? [...matchedSubagent.tools] : [],
      modelId,
      role,
      title: childSession.title || title,
      task,
      isolation,
      waitMode,
      worktreePath,
      status: "running",
      summary: null,
      error: null,
      deliveredToParent: false,
      startedAt: now,
      finishedAt: null,
      completionPromise: Promise.resolve(),
    };

    this.tasksById.set(taskId, record);
    this.taskIdByChildSession.set(childSession.id, taskId);
    this.delegationDepthBySession.set(childSession.id, depth + 1);
    releaseOneReservation();

    if (waitMode === "wait") {
      this.syncWaitTaskIds.add(taskId);
    }

    this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
    this.deps.emitEvent({ type: "sessions_updated", sessionId: childSession.id });
    if (isWorkerRecord && emitOpenWorkPanel) {
      this.deps.emitEvent({ type: "open_work_panel", tab: "workers" });
    }

    record.completionPromise = (async () => {
      try {
        if (this.cancelledTaskIds.has(taskId)) {
          return;
        }
        if (isWorkerRecord) {
          await this.deps
            .updateWorkerStatus({ sessionId: childSession.id, status: "running" })
            .catch(() => {});
        }
        if (this.cancelledTaskIds.has(taskId)) {
          if (isWorkerRecord) {
            await this.deps
              .updateWorkerStatus({
                sessionId: childSession.id,
                status: "cancelled",
                summary: record.summary,
              })
              .catch(() => {});
          }
          return;
        }
        const res = await this.deps.runTurnAndWait(
          {
            sessionId: childSession.id,
            text: task,
          },
          effectiveSubagentOverride ? { overrideSubagent: effectiveSubagentOverride } : undefined,
        );
        if (!this.cancelledTaskIds.has(taskId)) {
          const blocks = await this.deps.listTranscript(childSession.id).catch(() => []);
          const summary = extractLatestAssistantReply(blocks);
          const emptyDiag = !summary ? extractEmptyReplyDiagnostics(blocks) : null;
          if (res.status === "completed" && !summary && emptyDiag) {
            record.summary = emptyDiag;
            record.error = emptyDiag;
            record.status = "failed";
          } else {
            record.summary = summary ?? res.error ?? emptyDiag ?? null;
            record.error = res.status === "error" ? (res.error ?? emptyDiag ?? "Child turn failed") : null;
            record.status =
              res.status === "completed"
                ? "completed"
                : res.status === "cancelled"
                  ? "cancelled"
                  : "failed";
          }
        }
      } catch (err) {
        if (!this.cancelledTaskIds.has(taskId)) {
          const msg = err instanceof Error ? err.message : String(err);
          record.status = "failed";
          record.error = msg;
          record.summary = msg;
        }
      } finally {
        record.finishedAt = record.finishedAt ?? Date.now();
        if (isWorkerRecord && !this.cancelledTaskIds.has(taskId)) {
          await this.deps
            .updateWorkerStatus({
              sessionId: childSession.id,
              status: record.status,
              summary: record.summary,
            })
            .catch(() => {});
        }
        this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
        this.deps.emitEvent({ type: "sessions_updated", sessionId: childSession.id });
        if (!this.syncWaitTaskIds.has(taskId)) {
          this.maybeAutoWakeParent(caller.id);
        }
      }
    })();

    return record;
  }

  private async delegateTask(
    callerSessionId: string | null,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const rawBatch = Array.isArray(args.tasks) ? args.tasks : null;
    if (rawBatch !== null) {
      return await this.delegateTaskBatch(caller, rawBatch, args, signal);
    }

    const task = asString(args.task)?.trim();
    if (!task) {
      throw new Error("'task' (or a non-empty 'tasks' array) is required.");
    }

    const depth = await this.computeDelegationDepth(caller);
    if (depth >= MAX_DELEGATION_DEPTH) {
      throw new Error(
        `Delegation depth limit (${MAX_DELEGATION_DEPTH}) reached. Complete this task directly instead of spawning deeper child sessions.`,
      );
    }

    const waitMode: "wait" | "async" = args.mode === "async" ? "async" : "wait";
    const timeoutMs = clampDelegateTimeout(asNumber(args.timeoutMs));
    const startCancelEpoch = this.getParentCancelEpoch(caller.id);

    const cfg = await this.deps.getConfig();
    const budget = checkConcurrencyBudget({
      activeCount: this.activeTaskCount(),
      requestedCount: 1,
      maxAllowed: cfg.maxConcurrentWorkers,
      resourceLabel: "Delegated worker",
    });
    if (!budget.ok) {
      throw new Error(budget.error);
    }

    // Synchronously reserve a slot before any async/throwing validation to eliminate TOCTOU races
    // and track pending synchronous reservations per parent for the Fan-In Barrier.
    this.pendingReservations += 1;
    if (waitMode === "wait") {
      this.adjustPendingSyncReservation(caller.id, 1);
    }
    let reservationReleased = false;
    const releaseReservation = () => {
      if (!reservationReleased) {
        reservationReleased = true;
        this.pendingReservations = Math.max(0, this.pendingReservations - 1);
        if (waitMode === "wait") {
          this.adjustPendingSyncReservation(caller.id, -1);
        }
      }
    };

    let callerProject: Project | null = null;
    let allSubagents: CustomSubagent[] = [];
    try {
      const projects = caller.projectId ? await this.deps.listProjects().catch(() => []) : [];
      callerProject = caller.projectId
        ? (projects.find((p) => p.id === caller.projectId) ?? null)
        : null;
      const effectiveProjectPath = caller.worktreePath ?? callerProject?.rootPath ?? null;
      if (asString(args.subagent)?.trim() && this.deps.listSubagents) {
        allSubagents = await this.deps.listSubagents(effectiveProjectPath).catch(() => []);
      }
    } catch (err) {
      releaseReservation();
      throw err;
    }

    const record = await this.launchSingleDelegatedTask({
      caller,
      depth,
      cfg,
      callerProject,
      allSubagents,
      waitMode,
      itemArgs: args,
      releaseOneReservation: releaseReservation,
      emitOpenWorkPanel: true,
      signal,
      startCancelEpoch,
    });

    let waitTimedOut = false;
    if (waitMode === "wait" && record.status === "running") {
      let waitTimer: NodeJS.Timeout | null = null;
      let onAbort: (() => void) | null = null;
      const races: Array<Promise<"done" | "timeout" | "aborted">> = [
        record.completionPromise.then(() => "done" as const),
        new Promise<"timeout">((resolve) => {
          waitTimer = setTimeout(() => resolve("timeout"), timeoutMs);
        }),
      ];
      if (signal) {
        races.push(
          new Promise<"aborted">((resolve) => {
            if (signal.aborted) {
              resolve("aborted");
              return;
            }
            onAbort = () => resolve("aborted");
            signal.addEventListener("abort", onAbort, { once: true });
          }),
        );
      }
      const winner = await Promise.race(races).finally(() => {
        if (waitTimer) clearTimeout(waitTimer);
        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      });
      this.syncWaitTaskIds.delete(record.taskId);
      if (winner === "done") {
        record.deliveredToParent = true;
        this.pruneOldCompletedTasks();
      } else if (winner === "aborted") {
        if (record.status === "running") {
          await this.cancelSingleTask(record, "Cancelled because caller tool call was aborted");
          this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
        }
        this.pruneOldCompletedTasks();
      } else {
        waitTimedOut = winner === "timeout";
        if (record.status !== "running" && !record.deliveredToParent) {
          this.maybeAutoWakeParent(caller.id);
        }
      }
    }

    return this.formatTaskRecord(record, waitTimedOut);
  }

  private async delegateTaskBatch(
    caller: Session,
    rawBatch: unknown[],
    topArgs: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (rawBatch.length === 0) {
      throw new Error("'tasks' must be a non-empty array.");
    }
    if (rawBatch.length > MAX_BATCH_DELEGATE_TASKS) {
      throw new Error(
        `Too many parallel tasks (${rawBatch.length}). At most ${MAX_BATCH_DELEGATE_TASKS} tasks can be delegated in a single batch.`,
      );
    }

    const items: Record<string, unknown>[] = rawBatch.map((entry, idx) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new Error(`tasks[${idx}] must be an object with a non-empty 'task' string.`);
      }
      const obj = entry as Record<string, unknown>;
      const text = asString(obj.task)?.trim();
      if (!text) {
        throw new Error(`tasks[${idx}].task is required and must be non-empty.`);
      }
      return obj;
    });

    const depth = await this.computeDelegationDepth(caller);
    if (depth >= MAX_DELEGATION_DEPTH) {
      throw new Error(
        `Delegation depth limit (${MAX_DELEGATION_DEPTH}) reached. Complete this task directly instead of spawning deeper child sessions.`,
      );
    }

    const waitMode: "wait" | "async" = topArgs.mode === "async" ? "async" : "wait";
    const timeoutMs = clampDelegateTimeout(asNumber(topArgs.timeoutMs));
    const startCancelEpoch = this.getParentCancelEpoch(caller.id);
    const defaultPermissionMode = asPermissionMode(topArgs.permissionMode);
    const defaultBackendId = asString(topArgs.backendId)?.trim() || undefined;
    const defaultIsolation: "shared" | "worktree" | undefined =
      topArgs.isolation === "worktree"
        ? "worktree"
        : topArgs.isolation === "shared"
          ? "shared"
          : undefined;

    const cfg = await this.deps.getConfig();
    const budget = checkConcurrencyBudget({
      activeCount: this.activeTaskCount(),
      requestedCount: items.length,
      maxAllowed: cfg.maxConcurrentWorkers,
      resourceLabel: "Delegated worker",
    });
    if (!budget.ok) {
      throw new Error(budget.error);
    }

    // Reserve all slots synchronously up front so concurrent callers respect maxConcurrentWorkers
    // and the Fan-In Barrier sees all in-flight synchronous launches.
    this.pendingReservations += items.length;
    if (waitMode === "wait") {
      this.adjustPendingSyncReservation(caller.id, items.length);
    }
    const releasedFlags = new Array<boolean>(items.length).fill(false);
    const releaseSlot = (index: number) => {
      if (!releasedFlags[index]) {
        releasedFlags[index] = true;
        this.pendingReservations = Math.max(0, this.pendingReservations - 1);
        if (waitMode === "wait") {
          this.adjustPendingSyncReservation(caller.id, -1);
        }
      }
    };
    const releaseAllRemaining = () => {
      for (let i = 0; i < items.length; i += 1) {
        releaseSlot(i);
      }
    };

    const isBatchCancelled = () =>
      Boolean(signal?.aborted) ||
      (waitMode === "wait" && this.getParentCancelEpoch(caller.id) !== startCancelEpoch);

    let callerProject: Project | null = null;
    let allSubagents: CustomSubagent[] = [];
    try {
      const projects = caller.projectId ? await this.deps.listProjects().catch(() => []) : [];
      callerProject = caller.projectId
        ? (projects.find((p) => p.id === caller.projectId) ?? null)
        : null;
      const effectiveProjectPath = caller.worktreePath ?? callerProject?.rootPath ?? null;
      const needsSubagents = items.some((it) => Boolean(asString(it.subagent)?.trim()));
      if (needsSubagents && this.deps.listSubagents) {
        allSubagents = await this.deps.listSubagents(effectiveProjectPath).catch(() => []);
      }
    } catch (err) {
      releaseAllRemaining();
      throw err;
    }

    if (isBatchCancelled()) {
      releaseAllRemaining();
      const cancelledResults = items.map((item, idx) => ({
        taskId: null,
        childSessionId: null,
        parentSessionId: caller.id,
        ...(asString(item.subagent)?.trim()
          ? { subagentSlug: asString(item.subagent)?.trim()?.toLowerCase() }
          : {}),
        role: asString(item.role)?.trim() || "Worker",
        title: asString(item.title)?.trim() || `Subtask ${idx + 1}`,
        status: "cancelled",
        workState: "result_available",
        summary: "Cancelled before child sessions were created",
        error: null,
        waitTimedOut: false,
      }));
      return {
        batch: true,
        mode: waitMode,
        totalCount: cancelledResults.length,
        completedCount: 0,
        runningCount: 0,
        failedCount: 0,
        cancelledCount: cancelledResults.length,
        waitTimedOut: false,
        runningSessionIds: [],
        results: cancelledResults,
      };
    }

    // Launch ALL child subagents concurrently in parallel via Promise.allSettled.
    // Pass `signal` & `startCancelEpoch` so any sibling still in async spawn/worktree creation
    // aborts cleanly if parent is stopped or HTTP connection drops mid-launch.
    const launchResults = await Promise.allSettled(
      items.map((itemArgs, idx) =>
        this.launchSingleDelegatedTask({
          caller,
          depth,
          cfg,
          callerProject,
          allSubagents,
          waitMode,
          itemArgs: defaultBackendId
            ? { ...itemArgs, __defaultBackendId: defaultBackendId }
            : itemArgs,
          defaultPermissionMode,
          defaultIsolation,
          releaseOneReservation: () => releaseSlot(idx),
          emitOpenWorkPanel: idx === 0,
          signal,
          startCancelEpoch,
        }),
      ),
    );
    releaseAllRemaining();

    const launchedRecords: DelegatedTaskRecord[] = [];
    for (const r of launchResults) {
      if (r.status === "fulfilled") {
        launchedRecords.push(r.value);
      }
    }

    // If cancellation occurred during parallel launch, immediately cancel any siblings
    // that finished spawning right before the epoch bump / signal abort.
    if (isBatchCancelled()) {
      const stillRunning = launchedRecords.filter((r) => r.status === "running");
      if (stillRunning.length > 0) {
        await Promise.allSettled(
          stillRunning.map((r) =>
            this.cancelSingleTask(r, "Cancelled because parent session was stopped during launch"),
          ),
        );
        this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
      }
    }

    let waitTimedOut = false;
    const runningToAwait = launchedRecords.filter((r) => r.status === "running");
    if (waitMode === "wait" && runningToAwait.length > 0) {
      let waitTimer: NodeJS.Timeout | null = null;
      let onAbort: (() => void) | null = null;
      const races: Array<Promise<"done" | "timeout" | "aborted">> = [
        Promise.allSettled(runningToAwait.map((r) => r.completionPromise)).then(
          () => "done" as const,
        ),
        new Promise<"timeout">((resolve) => {
          waitTimer = setTimeout(() => resolve("timeout"), timeoutMs);
        }),
      ];
      if (signal) {
        races.push(
          new Promise<"aborted">((resolve) => {
            if (signal.aborted) {
              resolve("aborted");
              return;
            }
            onAbort = () => resolve("aborted");
            signal.addEventListener("abort", onAbort, { once: true });
          }),
        );
      }
      const winner = await Promise.race(races).finally(() => {
        if (waitTimer) clearTimeout(waitTimer);
        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      });

      for (const rec of launchedRecords) {
        this.syncWaitTaskIds.delete(rec.taskId);
      }

      if (winner === "done") {
        for (const rec of launchedRecords) {
          rec.deliveredToParent = true;
        }
        this.pruneOldCompletedTasks();
      } else if (winner === "timeout") {
        waitTimedOut = launchedRecords.some((r) => r.status === "running");
        for (const rec of launchedRecords) {
          if (rec.status !== "running") {
            rec.deliveredToParent = true;
          }
        }
        this.pruneOldCompletedTasks();
      } else if (winner === "aborted") {
        // Cancel still-running sync tasks from this aborted batch and refresh UI immediately.
        const toCancel = launchedRecords.filter((r) => r.status === "running");
        await Promise.allSettled(
          toCancel.map((r) =>
            this.cancelSingleTask(r, "Cancelled because caller tool call was aborted"),
          ),
        );
        if (toCancel.length > 0) {
          this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
        }
        this.pruneOldCompletedTasks();
      }
    }

    const results: Array<Record<string, unknown>> = launchResults.map((settled, idx) => {
      if (settled.status === "fulfilled") {
        const rec = settled.value;
        return this.formatTaskRecord(rec, waitTimedOut && rec.status === "running");
      }
      const item = items[idx] ?? {};
      const msg = settled.reason instanceof Error ? settled.reason.message : String(settled.reason);
      return {
        taskId: null,
        childSessionId: null,
        parentSessionId: caller.id,
        ...(asString(item.subagent)?.trim()
          ? { subagentSlug: asString(item.subagent)?.trim()?.toLowerCase() }
          : {}),
        role: asString(item.role)?.trim() || "Worker",
        title: asString(item.title)?.trim() || `Subtask ${idx + 1}`,
        status: "failed",
        workState: "result_available",
        summary: null,
        error: msg,
        waitTimedOut: false,
      };
    });

    const completedCount = results.filter((r) => r.status === "completed").length;
    const runningSessionIds = launchedRecords
      .filter((r) => r.status === "running")
      .map((r) => r.childSessionId);
    const failedCount = results.filter((r) => r.status === "failed").length;
    const cancelledCount = results.filter((r) => r.status === "cancelled").length;

    return {
      batch: true,
      mode: waitMode,
      totalCount: results.length,
      completedCount,
      runningCount: runningSessionIds.length,
      failedCount,
      cancelledCount,
      waitTimedOut,
      runningSessionIds,
      results,
      ...(runningSessionIds.length > 0 && waitTimedOut
        ? {
            next: `Some parallel child subagents are still running after the wait slice. Do NOT conclude yet — call session_wait(sessionIds=${JSON.stringify(runningSessionIds)}, timeoutMs=150000) to wait for the remaining subagents to settle.`,
          }
        : {}),
    };
  }

  private formatTaskRecord(
    record: DelegatedTaskRecord,
    waitTimedOut = false,
  ): Record<string, unknown> {
    const running = record.status === "running";
    return {
      taskId: record.taskId,
      childSessionId: record.childSessionId,
      parentSessionId: record.parentSessionId,
      ...(record.subagentSlug ? { subagentSlug: record.subagentSlug } : {}),
      ...(record.subagentName ? { subagentName: record.subagentName } : {}),
      ...(record.subagentTools.length > 0 ? { subagentTools: record.subagentTools } : {}),
      ...(record.modelId ? { modelId: record.modelId } : {}),
      role: record.role,
      title: record.title,
      isolation: record.isolation,
      ...(record.worktreePath ? { worktreePath: record.worktreePath } : {}),
      status: record.status,
      workState: running ? "working" : "result_available",
      startedAt: record.startedAt,
      ...(record.finishedAt ? { finishedAt: record.finishedAt } : {}),
      ...(record.finishedAt
        ? { durationMs: Math.max(0, record.finishedAt - record.startedAt) }
        : {}),
      summary: record.summary,
      error: record.error,
      waitTimedOut,
      ...(running
        ? {
            next: waitTimedOut
              ? `Child subagent is still running after the wait slice. Do NOT proceed as if it finished — call session_wait(sessionIds=[...], timeoutMs=150000) (batching all still-running childSessionIds together, including "${record.childSessionId}") to keep waiting until they settle.`
              : RUNNING_DELEGATED_TASK_NEXT,
          }
        : {}),
    };
  }

  private async taskStatus(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const id = asString(args.taskId)?.trim();
    if (!id) throw new Error("'taskId' is required.");

    const record =
      this.tasksById.get(id) ??
      (() => {
        const mapped = this.taskIdByChildSession.get(id);
        return mapped ? this.tasksById.get(mapped) : undefined;
      })();

    if (!record) {
      throw new Error(`Delegated task not found: ${id}`);
    }
    if (record.parentSessionId !== caller.id) {
      throw new Error(`Task "${id}" does not belong to the calling session.`);
    }
    if (record.status !== "running") {
      record.deliveredToParent = true;
    }
    return this.formatTaskRecord(record, false);
  }

  private async taskCancel(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const id = asString(args.taskId)?.trim();
    if (!id) throw new Error("'taskId' is required.");

    const record =
      this.tasksById.get(id) ??
      (() => {
        const mapped = this.taskIdByChildSession.get(id);
        return mapped ? this.tasksById.get(mapped) : undefined;
      })();
    if (!record) {
      throw new Error(`Delegated task not found: ${id}`);
    }
    if (record.parentSessionId !== caller.id) {
      throw new Error(`Task "${id}" does not belong to the calling session.`);
    }
    if (record.status !== "running") {
      return { taskId: record.taskId, status: record.status };
    }

    this.cancelledTaskIds.add(record.taskId);
    record.deliveredToParent = true;
    record.status = "cancelled";
    record.summary = asString(args.reason)?.trim() || "Cancelled by parent session";
    record.finishedAt = Date.now();
    await this.deps.cancelTurn(record.childSessionId);
    await this.deps
      .updateWorkerStatus({
        sessionId: record.childSessionId,
        status: "cancelled",
        summary: record.summary,
      })
      .catch(() => {});
    this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
    return { taskId: record.taskId, status: "cancelled" };
  }

  private async sessionList(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const allProjects = asBoolean(args.allProjects) ?? false;
    const includeWorkers = asBoolean(args.includeWorkers) ?? true;
    const includeArchived = asBoolean(args.includeArchived) ?? false;
    const limit = Math.max(1, Math.min(100, Math.round(asNumber(args.limit) ?? 20)));
    const projectId = allProjects
      ? undefined
      : (asString(args.projectId)?.trim() ?? caller.projectId ?? undefined);

    const all = await this.deps.listSessions({
      projectId,
      includeArchived,
    });

    const filtered = all
      .filter((s) => (includeWorkers ? true : !s.parentSessionId))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);

    return {
      currentSessionId: caller.id,
      totalMatched: all.length,
      sessions: filtered.map((s) => ({
        sessionId: s.id,
        title: s.title,
        projectId: s.projectId,
        mode: s.mode,
        permissionMode: s.permissionMode,
        modelId: s.modelId,
        status: this.deps.isSessionRunning(s.id) ? "running" : "idle",
        isCurrent: s.id === caller.id,
        parentSessionId: s.parentSessionId,
        workerRole: s.workerRole,
        workerStatus: s.workerStatus,
        worktreeBranch: s.worktreeBranch,
        updatedAt: s.updatedAt,
      })),
    };
  }

  private async sessionRead(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const sessionId = asString(args.sessionId)?.trim();
    if (!sessionId) throw new Error("'sessionId' is required.");

    const target = await this.deps.getSession(sessionId);
    if (!target) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    const isSameProject = caller.projectId !== null && caller.projectId === target.projectId;
    const isRelated =
      target.id === caller.id ||
      target.parentSessionId === caller.id ||
      caller.parentSessionId === target.id;
    if (
      (caller.mode === "plan" || caller.permissionMode === "ask") &&
      !isSameProject &&
      !isRelated
    ) {
      throw new Error(
        `Session "${caller.title}" (${caller.mode}/${caller.permissionMode}) cannot read sessions from another workspace.`,
      );
    }

    const limit = Math.max(
      1,
      Math.min(MAX_READ_LIMIT, Math.round(asNumber(args.limit) ?? DEFAULT_READ_LIMIT)),
    );
    const maxChars = Math.max(
      200,
      Math.min(12_000, Math.round(asNumber(args.maxCharsPerMessage) ?? DEFAULT_MAX_CHARS_PER_MSG)),
    );
    const includeTools = asBoolean(args.includeTools) ?? false;

    const blocks = await this.deps.listTranscript(sessionId);
    const relevant = blocks.filter((b) => {
      if (b.kind === "text") return true;
      if (includeTools && b.kind === "tool_call") return true;
      return false;
    });

    const tail = relevant.slice(-limit);
    const messages: Array<Record<string, unknown>> = [];
    let totalBytes = 0;
    let truncatedByBudget = false;

    // Collect from newest to oldest under byte budget, then reverse to chronological order
    for (let i = tail.length - 1; i >= 0; i -= 1) {
      const block = tail[i];
      if (!block) continue;
      let text = "";
      if (block.kind === "text" && typeof block.payload.text === "string") {
        text = stripInternalHtmlComments(block.payload.text);
      } else if (block.kind === "tool_call") {
        const title = typeof block.payload.title === "string" ? block.payload.title : "tool";
        const status = typeof block.payload.status === "string" ? block.payload.status : "";
        const out = typeof block.payload.output === "string" ? block.payload.output : "";
        text = `[tool:${title} (${status})] ${out}`.trim();
      }
      if (!text) continue;
      const clipped = text.length > maxChars ? `${text.slice(0, maxChars)}...[truncated]` : text;
      const bytes = Buffer.byteLength(clipped, "utf8");
      if (totalBytes + bytes > MAX_READ_TOTAL_BYTES && messages.length > 0) {
        truncatedByBudget = true;
        break;
      }
      totalBytes += bytes;
      messages.push({
        id: block.id,
        role: block.role,
        kind: block.kind,
        text: clipped,
        createdAt: block.createdAt,
      });
    }
    messages.reverse();

    // Mark delegated task delivered if caller read a finished child session directly
    const mappedTaskId = this.taskIdByChildSession.get(sessionId);
    if (mappedTaskId) {
      const rec = this.tasksById.get(mappedTaskId);
      if (rec && rec.parentSessionId === callerSessionId && rec.status !== "running") {
        rec.deliveredToParent = true;
      }
    }

    return {
      sessionId: target.id,
      title: target.title,
      mode: target.mode,
      permissionMode: target.permissionMode,
      modelId: target.modelId,
      isRunning: this.deps.isSessionRunning(target.id),
      totalBlocks: relevant.length,
      truncatedByBudget,
      messages,
    };
  }

  private async sessionSend(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const message = asString(args.message)?.trim();
    if (!message) throw new Error("'message' is required and must be non-empty.");

    const dispatchMode =
      args.mode === "queue" || args.mode === "steer" || args.mode === "restart"
        ? args.mode
        : "auto";
    const notifyWhenIdle = asBoolean(args.notifyWhenIdle) ?? false;

    const batchIds = new Set<string>();
    const singleId = asString(args.sessionId)?.trim();
    if (singleId) batchIds.add(singleId);
    if (Array.isArray(args.sessionIds)) {
      for (const raw of args.sessionIds) {
        if (typeof raw === "string" && raw.trim()) {
          batchIds.add(raw.trim());
          if (batchIds.size >= 12) break;
        }
      }
    }

    if (batchIds.size === 0) {
      throw new Error("Provide 'sessionId' or 'sessionIds' to session_send.");
    }

    const isMultiTarget = batchIds.size > 1 || Array.isArray(args.sessionIds);
    const effectiveNotifyMode: "all" | "each" =
      args.notifyMode === "each" || args.notifyMode === "all"
        ? args.notifyMode
        : batchIds.size > 1
          ? "all"
          : "each";
    const broadcastBatchId =
      notifyWhenIdle && effectiveNotifyMode === "all" && batchIds.size > 1
        ? `batch_${crypto.randomBytes(4).toString("hex")}`
        : null;

    const sendSingle = async (targetSessionId: string): Promise<Record<string, unknown>> => {
      if (targetSessionId === caller.id) {
        throw new Error("Cannot send a message to the calling session itself.");
      }
      const target = await this.deps.getSession(targetSessionId);
      if (!target) {
        throw new Error(`Target session not found: ${targetSessionId}`);
      }
      if (target.archived) {
        throw new Error(
          `Target session "${targetSessionId}" is archived and cannot receive messages.`,
        );
      }

      assertTargetWithinCallerLimits(caller, target);

      const running = this.deps.isSessionRunning(targetSessionId);
      if (dispatchMode === "steer" && !running) {
        throw new Error(
          `Session "${targetSessionId}" is idle and has no active turn to steer. Use mode="auto" or mode="queue" instead.`,
        );
      }
      if (dispatchMode === "restart" && running) {
        await this.deps.cancelTurn(targetSessionId);
        await this.deps.waitForSessionIdle(targetSessionId, 5_000);
      }

      let idleSubscriptionId: string | undefined;
      if (notifyWhenIdle && this.deps.teamCoordination) {
        const sub = this.deps.teamCoordination.subscribeWhenIdle({
          subscriberSessionId: caller.id,
          subscriberTitle: caller.title,
          targetSessionId: target.id,
          targetTitle: target.title,
          note: message.slice(0, 120),
          batchId: broadcastBatchId,
          notifyMode: broadcastBatchId ? "all" : "each",
        });
        idleSubscriptionId = sub.id;
      }

      let res: { turnId: string; queued?: boolean };
      try {
        res = await this.deps.sendPrompt({
          sessionId: targetSessionId,
          text: message,
          steer: dispatchMode === "steer" || (dispatchMode === "auto" && running),
        });
      } catch (err) {
        if (idleSubscriptionId) {
          this.deps.teamCoordination?.unsubscribeIdle(idleSubscriptionId);
        }
        throw err;
      }

      this.deps.emitEvent({ type: "sessions_updated", sessionId: targetSessionId });

      return {
        sessionId: target.id,
        title: target.title,
        turnId: res.turnId,
        queued: Boolean(res.queued),
        dispatchedMode: dispatchMode,
        status: res.queued ? "queued" : "running",
        ...(idleSubscriptionId
          ? {
              notifyWhenIdle: true,
              notifyMode: broadcastBatchId ? "all" : "each",
              subscriptionId: idleSubscriptionId,
              ...(broadcastBatchId ? { batchId: broadcastBatchId } : {}),
            }
          : {}),
      };
    };

    // Preserve exact single-target return payload when only `sessionId` is supplied
    if (!isMultiTarget) {
      const onlyId = [...batchIds][0];
      if (!onlyId) throw new Error("'sessionId' is required.");
      return await sendSingle(onlyId);
    }

    const results = await Promise.all(
      [...batchIds].map(async (tid) => {
        try {
          return { ok: true, ...(await sendSingle(tid)) };
        } catch (err) {
          return {
            ok: false,
            sessionId: tid,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }),
    );

    const succeeded = results.filter((r) => r.ok).length;
    return {
      broadcast: true,
      dispatchedMode: dispatchMode,
      ...(broadcastBatchId ? { batchId: broadcastBatchId, notifyMode: effectiveNotifyMode } : {}),
      total: results.length,
      succeeded,
      failed: results.length - succeeded,
      results,
    };
  }

  private async sessionWait(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const ids = new Set<string>();
    const single = asString(args.sessionId)?.trim();
    if (single) ids.add(single);
    if (Array.isArray(args.sessionIds)) {
      for (const item of args.sessionIds) {
        if (typeof item === "string" && item.trim()) {
          ids.add(item.trim());
        }
      }
    }
    if (ids.size === 0) {
      throw new Error("Provide 'sessionId' or 'sessionIds' to session_wait.");
    }
    if (ids.has(caller.id)) {
      throw new Error("Cannot wait on the calling session itself (would deadlock).");
    }

    const timeoutMs = clampTimeout(asNumber(args.timeoutMs));
    const targetList = [...ids];

    // Hold caller-owned delegated tasks in syncWaitTaskIds AND mark (caller, target) pairs
    // in activeSyncIdleWaitPairs so neither maybeAutoWakeParent nor notify_when_idle races
    // ahead with duplicate wakeups while session_wait is actively waiting.
    const heldSyncTaskIds: string[] = [];
    const heldIdleWaitKeys: string[] = [];
    for (const id of targetList) {
      const pairKey = `${caller.id}::${id}`;
      this.activeSyncIdleWaitPairs.set(
        pairKey,
        (this.activeSyncIdleWaitPairs.get(pairKey) ?? 0) + 1,
      );
      heldIdleWaitKeys.push(pairKey);

      const mappedTaskId = this.taskIdByChildSession.get(id);
      if (!mappedTaskId) continue;
      const rec = this.tasksById.get(mappedTaskId);
      if (rec && rec.parentSessionId === caller.id && !this.syncWaitTaskIds.has(mappedTaskId)) {
        this.syncWaitTaskIds.add(mappedTaskId);
        heldSyncTaskIds.push(mappedTaskId);
      }
    }

    let results: Array<Record<string, unknown>> = [];
    try {
      results = await Promise.all(
        targetList.map(async (id) => {
          const sess = await this.deps.getSession(id);
          if (!sess) {
            return {
              sessionId: id,
              found: false,
              settled: true,
              isRunning: false,
              error: "Session not found",
            };
          }
          const waitRes = await this.deps.waitForSessionIdle(id, timeoutMs);
          const mappedTaskId = this.taskIdByChildSession.get(id);
          const mappedRecord = mappedTaskId ? this.tasksById.get(mappedTaskId) : undefined;
          // If the child session settled during this wait, allow its completionPromise finalizer
          // a microtask tick to populate record.summary/status, and mark it delivered to parent.
          if (waitRes.settled && mappedRecord && mappedRecord.parentSessionId === caller.id) {
            if (mappedRecord.status === "running") {
              await Promise.race([
                mappedRecord.completionPromise,
                new Promise((resolve) => setTimeout(resolve, 100)),
              ]);
            }
            mappedRecord.deliveredToParent = true;
          }

          const blocks = await this.deps.listTranscript(id).catch(() => []);
          const latestReply =
            extractLatestAssistantReply(blocks) ??
            (waitRes.settled && mappedRecord?.summary ? mappedRecord.summary : null);
          const clippedReply =
            latestReply && latestReply.length > 4_000
              ? `${latestReply.slice(0, 4_000)}...[truncated]`
              : latestReply;

          return {
            sessionId: sess.id,
            title: sess.title,
            found: true,
            settled: waitRes.settled,
            isRunning: this.deps.isSessionRunning(id),
            status: waitRes.status ?? (this.deps.isSessionRunning(id) ? "running" : "idle"),
            latestReply: clippedReply,
            ...(mappedRecord ? { taskId: mappedRecord.taskId } : {}),
            ...(waitRes.error ? { error: waitRes.error } : {}),
          };
        }),
      );
    } finally {
      // Deduplicate notify_when_idle subscriptions for every target that settled during this wait
      const settledTargetIds = results
        .filter((r) => Boolean(r.settled) && typeof r.sessionId === "string")
        .map((r) => r.sessionId as string);
      let flushedDeliveries: IdleWakeupDelivery[] = [];
      if (settledTargetIds.length > 0 && this.deps.teamCoordination) {
        const res = this.deps.teamCoordination.cancelIdleSubscriptionsForSubscriber(
          caller.id,
          settledTargetIds,
        );
        flushedDeliveries = res.flushedDeliveries;
      }

      for (const pairKey of heldIdleWaitKeys) {
        const nextCount = (this.activeSyncIdleWaitPairs.get(pairKey) ?? 1) - 1;
        if (nextCount <= 0) {
          this.activeSyncIdleWaitPairs.delete(pairKey);
        } else {
          this.activeSyncIdleWaitPairs.set(pairKey, nextCount);
        }
      }

      if (flushedDeliveries.length > 0) {
        void this.dispatchIdleWakeupDeliveries(flushedDeliveries);
      }

      let hasUndeliveredSettled = false;
      for (const taskId of heldSyncTaskIds) {
        this.syncWaitTaskIds.delete(taskId);
        const rec = this.tasksById.get(taskId);
        if (rec && rec.status !== "running" && !rec.deliveredToParent) {
          hasUndeliveredSettled = true;
        }
      }
      if (hasUndeliveredSettled) {
        this.maybeAutoWakeParent(caller.id);
      }
      this.pruneOldCompletedTasks();
    }

    const allSettled = results.every((r) => Boolean(r.settled));
    return {
      settled: allSettled,
      timedOut: !allSettled,
      sessions: results,
    };
  }

  private async sessionLaunch(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const { permissionMode, mode } = resolveDelegatedModes(caller, {
      permissionMode: asPermissionMode(args.permissionMode),
      mode: asSessionMode(args.mode),
    });

    const projectId = asString(args.projectId)?.trim() ?? caller.projectId ?? null;
    const title = asString(args.title)?.trim() || "New Session";
    const modelId = asString(args.modelId)?.trim() || caller.modelId || null;
    const initialMessage = asString(args.message)?.trim();
    const useWorktree = asBoolean(args.worktree) ?? false;

    let session: Session;
    let worktreePath: string | null = null;
    let branch: string | null = null;

    if (useWorktree) {
      if (!projectId || !this.deps.createWorktreeSession) {
        throw new Error("worktree=true requires a valid Git project.");
      }
      const projects = await this.deps.listProjects();
      const proj = projects.find((p) => p.id === projectId);
      if (!proj) {
        throw new Error(`Project not found: ${projectId}`);
      }
      const created = await this.deps.createWorktreeSession({
        projectId: proj.id,
        projectPath: proj.rootPath,
        sessionTitle: title,
        baseBranch: asString(args.baseBranch)?.trim() || null,
        mode,
        permissionMode,
        modelId,
      });
      session = created.session;
      worktreePath = created.session.worktreePath;
      branch = created.session.worktreeBranch;
    } else {
      session = await this.deps.createSession({
        projectId,
        title,
        mode,
        permissionMode,
        modelId,
      });
    }

    let turnId: string | null = null;
    if (initialMessage) {
      const sent = await this.deps.sendPrompt({
        sessionId: session.id,
        text: initialMessage,
      });
      turnId = sent.turnId;
    }

    this.deps.emitEvent({ type: "sessions_updated", sessionId: session.id });

    return {
      sessionId: session.id,
      title: session.title,
      projectId: session.projectId,
      mode: session.mode,
      permissionMode: session.permissionMode,
      modelId: session.modelId,
      ...(worktreePath ? { worktreePath, branch } : {}),
      status: turnId ? "running" : "idle",
      turnId,
    };
  }

  private async sessionInterrupt(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const sessionId = asString(args.sessionId)?.trim();
    if (!sessionId) throw new Error("'sessionId' is required.");
    if (sessionId === caller.id) {
      throw new Error("Cannot interrupt the calling session itself.");
    }
    const target = await this.deps.getSession(sessionId);
    if (!target) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    assertTargetWithinCallerLimits(caller, target);

    const wasRunning = this.deps.isSessionRunning(sessionId);
    const cancelledDelegation = this.markChildSessionCancelled(
      sessionId,
      "Interrupted via session_interrupt",
    );
    if (wasRunning || cancelledDelegation) {
      await this.deps.cancelTurn(sessionId);
      if (cancelledDelegation) {
        await this.deps
          .updateWorkerStatus({
            sessionId,
            status: "cancelled",
            summary: "Interrupted via session_interrupt",
          })
          .catch(() => {});
      }
    }
    return {
      sessionId: target.id,
      interrupted: wasRunning || Boolean(cancelledDelegation),
      status: "idle",
    };
  }

  private requireTeamService(): TeamCoordinationService {
    if (!this.deps.teamCoordination) {
      throw new Error("Team coordination service is not initialized.");
    }
    return this.deps.teamCoordination;
  }

  private asStringArray(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return raw.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  }

  private asTeamTaskStatus(raw: unknown): TeamTaskStatus | undefined {
    if (raw === "open" || raw === "in_progress" || raw === "completed" || raw === "blocked") {
      return raw;
    }
    return undefined;
  }

  private async teamTaskCreate(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const team = this.requireTeamService();
    const title = asString(args.title)?.trim();
    if (!title) throw new Error("'title' is required.");
    const claimForSelf = asBoolean(args.claimForSelf) ?? false;
    const files = this.asStringArray(args.files);
    const blockedBy = this.asStringArray(args.blockedBy);

    const task = team.createTask({
      projectId: caller.projectId,
      title,
      description: asString(args.description) ?? "",
      files,
      blockedBy,
      createdBySessionId: caller.id,
      ownerSessionId: null,
      ownerTitle: null,
    });

    if (claimForSelf) {
      const claimRes = team.claimTask({
        taskId: task.id,
        sessionId: caller.id,
        sessionTitle: caller.title,
        expectedProjectKey: resolveTeamProjectKey(caller.projectId),
        claimFiles: true,
      });
      return {
        task: claimRes.task ?? task,
        claimed: claimRes.ok,
        ...(claimRes.conflicts ? { conflicts: claimRes.conflicts } : {}),
        ...(claimRes.error ? { warning: claimRes.error } : {}),
      };
    }

    return { task };
  }

  private async teamTaskList(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const team = this.requireTeamService();
    const snap = team.getSnapshot(caller.projectId);
    const statusFilter = this.asTeamTaskStatus(args.status);
    const tasks = statusFilter ? snap.tasks.filter((t) => t.status === statusFilter) : snap.tasks;
    return {
      projectKey: snap.projectKey,
      currentSessionId: caller.id,
      tasks,
      fileClaims: snap.fileClaims,
      idleSubscriptions: snap.idleSubscriptions,
    };
  }

  private async teamTaskClaim(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const team = this.requireTeamService();
    const taskId = asString(args.taskId)?.trim();
    if (!taskId) throw new Error("'taskId' is required.");
    return team.claimTask({
      taskId,
      sessionId: caller.id,
      sessionTitle: caller.title,
      expectedProjectKey: resolveTeamProjectKey(caller.projectId),
      force: asBoolean(args.force) ?? false,
      claimFiles: true,
    });
  }

  private async teamTaskUpdate(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const team = this.requireTeamService();
    const taskId = asString(args.taskId)?.trim();
    if (!taskId) throw new Error("'taskId' is required.");
    const status = this.asTeamTaskStatus(args.status);
    const files = args.files !== undefined ? this.asStringArray(args.files) : undefined;
    const blockedBy = args.blockedBy !== undefined ? this.asStringArray(args.blockedBy) : undefined;
    const { task, unlockedTasks } = team.updateTaskWithEffects({
      taskId,
      expectedProjectKey: resolveTeamProjectKey(caller.projectId),
      status,
      notes: asString(args.notes),
      files,
      blockedBy,
      ownerSessionId: status === "in_progress" ? caller.id : undefined,
      ownerTitle: status === "in_progress" ? caller.title : undefined,
      releaseFilesOnComplete: true,
    });
    return {
      task,
      ...(unlockedTasks.length > 0
        ? {
            unlockedTasks: unlockedTasks.map((t) => ({
              id: t.id,
              title: t.title,
              status: t.status,
              files: t.files,
            })),
          }
        : {}),
    };
  }

  private async teamClaimFiles(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const team = this.requireTeamService();
    const files = this.asStringArray(args.files);
    if (files.length === 0) throw new Error("'files' must be a non-empty array of relative paths.");
    const ttlMinutes = asNumber(args.ttlMinutes);
    return team.claimFiles({
      projectId: caller.projectId,
      sessionId: caller.id,
      sessionTitle: caller.title,
      files,
      reason: asString(args.reason) ?? "",
      ttlMs: ttlMinutes ? ttlMinutes * 60 * 1000 : undefined,
      force: asBoolean(args.force) ?? false,
    });
  }

  private async teamReleaseFiles(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const team = this.requireTeamService();
    const files = args.files !== undefined ? this.asStringArray(args.files) : undefined;
    return team.releaseFiles({
      projectId: caller.projectId,
      sessionId: caller.id,
      files,
    });
  }

  private async dispatchIdleWakeupDeliveries(deliveries: IdleWakeupDelivery[]): Promise<void> {
    for (const delivery of deliveries) {
      const subscriber = await this.deps.getSession(delivery.subscriberSessionId).catch(() => null);
      if (!subscriber || subscriber.archived) continue;

      let text = "";
      if (delivery.kind === "single") {
        const { entry } = delivery;
        const cleanedPreview = stripInternalHtmlComments(entry.replyPreview);
        const clipped =
          cleanedPreview.length > 2_000
            ? `${cleanedPreview.slice(0, 2_000)}\n...[truncated]`
            : cleanedPreview;
        text = [
          `[PEER SESSION IDLE NOTIFICATION — "${entry.title}"]`,
          `agy-context://v1/session/${entry.sessionId}`,
          `- Peer Session ID: \`${entry.sessionId}\``,
          `- Turn Status: \`${entry.status}\``,
          ...(entry.note ? [`- Watched Context: ${entry.note}`] : []),
          "",
          entry.status === "error"
            ? `Error: ${entry.error ?? "Unknown error"}`
            : clipped || "(Peer session finished without text output.)",
          "",
          `Use \`session_read(sessionId="${entry.sessionId}")\` if you need full details, or continue coordinating.`,
        ].join("\n");
      } else {
        const lines: string[] = [
          `[PEER BROADCAST BATCH SETTLED — ${delivery.entries.length} session(s) finished]`,
          `- Batch ID: \`${delivery.batchId}\``,
          "All peer sessions in this broadcast batch have settled. Review their consolidated results below:",
          "",
        ];
        for (const entry of delivery.entries) {
          const cleaned = stripInternalHtmlComments(entry.replyPreview);
          const clipped =
            cleaned.length > 1_400 ? `${cleaned.slice(0, 1_400)}\n...[truncated]` : cleaned;
          lines.push(`### "${entry.title}" (\`${entry.sessionId}\` · \`${entry.status}\`)`);
          lines.push(`agy-context://v1/session/${entry.sessionId}`);
          lines.push(
            entry.status === "error"
              ? `Error: ${entry.error ?? "Unknown error"}`
              : clipped || "(Peer session finished without text output.)",
          );
          lines.push("");
        }
        lines.push(
          "Use `session_read(sessionId=...)` if you need fuller details from any peer, or synthesize and continue.",
        );
        text = lines.join("\n");
      }

      void this.deps
        .sendPrompt({
          sessionId: delivery.subscriberSessionId,
          text,
        })
        .catch(() => {});
    }
  }

  /**
   * Event-driven settlement handler called by AgentBridge whenever a session's turn genuinely
   * settles to idle:
   *   1. Cancels any orphaned synchronous (`mode="wait"`) delegated child tasks owned by this
   *      parent session (e.g. a child that exceeded the 150s wait slice while the parent went on
   *      to finish its turn without calling `session_wait`). Explicit `mode="async"` children
   *      are preserved and will auto-wake the parent once settled.
   *   2. Dispatches `notify_when_idle` peer subscriptions (with Fan-In coalescing for broadcast
   *      batches) while skipping subscribers actively waiting via `session_wait`.
   */
  async handleSessionTurnSettled(event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "cancelled" | "error";
    replyPreview: string;
    error?: string;
  }): Promise<void> {
    // 1. Reap orphaned synchronous (`mode="wait"`) children once their parent turn has settled.
    const orphanReason =
      event.status === "cancelled"
        ? "Cancelled because parent session was stopped"
        : event.status === "error"
          ? "Cancelled because parent turn ended with an error"
          : "Cancelled because parent turn finished without waiting";
    await this.cancelWaitingTasksForParent(event.sessionId, {
      includeAsync: false,
      reason: orphanReason,
    });

    const team = this.deps.teamCoordination;
    if (!team) return;

    const skipSubscribers = new Set<string>();
    const suffix = `::${event.sessionId}`;
    for (const [pairKey, count] of this.activeSyncIdleWaitPairs.entries()) {
      if (count > 0 && pairKey.endsWith(suffix)) {
        skipSubscribers.add(pairKey.slice(0, pairKey.length - suffix.length));
      }
    }

    const target = await this.deps.getSession(event.sessionId).catch(() => null);
    const targetTitle = target?.title ?? event.sessionId;
    const deliveries = team.recordAndResolveIdleSettlement(
      {
        targetSessionId: event.sessionId,
        targetTitle,
        turnId: event.turnId,
        status: event.status,
        replyPreview: event.replyPreview,
        error: event.error,
      },
      { skipSubscribers },
    );
    if (deliveries.length === 0) return;

    await this.dispatchIdleWakeupDeliveries(deliveries);
  }
}
