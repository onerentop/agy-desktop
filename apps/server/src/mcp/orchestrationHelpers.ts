import crypto from "node:crypto";
import type {
  AcpNormalizedEvent,
  AppConfig,
  CustomSubagent,
  PermissionMode,
  Project,
  RepoMapResult,
  Session,
  SessionMode,
  TeamTaskStatus,
  TranscriptBlock,
} from "@agy-desktop/shared";
import type { FleetGovernorService } from "../fleet/fleetGovernorService.ts";
import type { TeamCoordinationService } from "../teamCoordinationService.ts";

export const DEFAULT_WAIT_TIMEOUT_MS = 30_000;
export const MAX_WAIT_TIMEOUT_MS = 170_000;
// Keep below upstream ACP MCP HTTP tool-call timeout (~180s) so long-running subagents
// return a clean `waitTimedOut: true` slice instead of a transport deadline error.
export const DEFAULT_DELEGATE_WAIT_TIMEOUT_MS = 150_000;
export const MAX_DELEGATE_WAIT_TIMEOUT_MS = 170_000;
export const DEFAULT_BARRIER_MAX_WAIT_MS = 600_000;
export const MAX_BATCH_DELEGATE_TASKS = 12;
export const DEFAULT_READ_LIMIT = 12;
export const MAX_READ_LIMIT = 50;
export const DEFAULT_MAX_CHARS_PER_MSG = 2_000;
export const MAX_READ_TOTAL_BYTES = 24_000;
export const MAX_DELEGATION_DEPTH = 2;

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
    cloneIgnoredDeps?: boolean;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
    backendId?: string | null;
    parentSessionId?: string | null;
    workerRole?: string | null;
    workerTask?: string | null;
  }) => Promise<{ session: Session; isDirty?: boolean }>;
  fleetGovernor?: FleetGovernorService;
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
  buildRepoMap?: (input: {
    projectPath: string;
    focusFiles?: string[];
    maxTokens?: number;
  }) => Promise<RepoMapResult>;
  emitEvent: (event: AcpNormalizedEvent) => void;
}

export interface DelegatedTaskRecord {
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

export function stripInternalHtmlComments(text: string): string {
  return text
    .replace(
      /[ \t]*<!--\s*(?:FOLLOW_UPS|GOAL_COMPLETE|GOAL_DONE|GOAL_BLOCKED|GOAL_FAILED|STEP_COMPLETE|TASK_COMPLETE)(?:\s*:[\s\S]*?)?\s*-->[ \t]*/gi,
      "",
    )
    .trim();
}

export function extractLatestAssistantReply(blocks: TranscriptBlock[]): string | null {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const b = blocks[i];
    if (b && b.role === "assistant" && b.kind === "text" && typeof b.payload.text === "string") {
      const cleaned = stripInternalHtmlComments(b.payload.text);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

export function extractEmptyReplyDiagnostics(blocks: TranscriptBlock[]): string | null {
  const failedTools: string[] = [];
  let lastSystemError: string | null = null;
  for (const b of blocks) {
    if (!b?.payload || typeof b.payload !== "object") continue;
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

export function clampTimeout(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_WAIT_TIMEOUT_MS;
  return Math.max(500, Math.min(MAX_WAIT_TIMEOUT_MS, Math.round(raw)));
}

export function clampDelegateTimeout(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_DELEGATE_WAIT_TIMEOUT_MS;
  return Math.max(500, Math.min(MAX_DELEGATE_WAIT_TIMEOUT_MS, Math.round(raw)));
}

export function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

export function asNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

export function asBoolean(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

export function asPermissionMode(v: unknown): PermissionMode | undefined {
  if (v === "ask" || v === "accept-edits" || v === "auto" || v === "full-access") return v;
  return undefined;
}

export function asSessionMode(v: unknown): SessionMode | undefined {
  if (v === "agent" || v === "plan" || v === "goal") return v;
  return undefined;
}

export function asStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string");
}

export function asTeamTaskStatus(raw: unknown): TeamTaskStatus | undefined {
  if (raw === "open" || raw === "in_progress" || raw === "completed" || raw === "blocked") {
    return raw;
  }
  return undefined;
}

export function formatTaskRecord(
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
    ...(record.finishedAt ? { durationMs: Math.max(0, record.finishedAt - record.startedAt) } : {}),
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
