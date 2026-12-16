import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  IdleNotifyMode,
  IdleNotifySubscription,
  TeamBoardSnapshot,
  TeamFileClaim,
  TeamFileClaimConflict,
  TeamTaskItem,
  TeamTaskStatus,
  TeamTaskVerificationResult,
} from "@agy-desktop/shared";
import {
  loadPersistedTeamStateFromFile,
  type PersistedTeamState,
} from "./team/teamPersistenceHelpers.ts";

export interface IdleBatchSettledEntry {
  sessionId: string;
  title: string;
  turnId: string;
  status: "completed" | "cancelled" | "error";
  replyPreview: string;
  error?: string;
  note: string;
  settledAt: number;
}

export type IdleWakeupDelivery =
  | {
      kind: "single";
      subscriberSessionId: string;
      subscriberTitle: string;
      entry: IdleBatchSettledEntry;
    }
  | {
      kind: "batch";
      batchId: string;
      subscriberSessionId: string;
      subscriberTitle: string;
      entries: IdleBatchSettledEntry[];
    };

const DEFAULT_CLAIM_TTL_MS = 30 * 60 * 1000;
const MIN_CLAIM_TTL_MS = 60 * 1000;
const MAX_CLAIM_TTL_MS = 4 * 60 * 60 * 1000;
const IDLE_SUBSCRIPTION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_IDLE_SUBSCRIPTIONS = 200;
const MAX_TASKS_PER_PROJECT = 200;

export function normalizeClaimFilePath(raw: string): string {
  const replaced = raw.trim().replace(/\\/g, "/");
  if (!replaced) return "";
  const normalized = path.posix
    .normalize(replaced)
    .replace(/^\.\/+/, "")
    .replace(/\/$/, "");
  if (!normalized || normalized === ".") return "";
  return normalized;
}

export function doClaimPathsOverlap(pathA: string, pathB: string): boolean {
  const a = normalizeClaimFilePath(pathA).toLowerCase();
  const b = normalizeClaimFilePath(pathB).toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export function resolveTeamProjectKey(projectId?: string | null): string {
  const clean = projectId?.trim();
  return clean ? clean : "global";
}

/**
 * Claude-Code-Agent-Teams-inspired local coordination engine:
 *   1. Project-scoped Shared Task Board (create, self-claim with collision guard, update, delete)
 *   2. Cooperative File Ownership Claims with exact + parent/child overlap detection & TTL expiry
 *   3. Event-driven `notify_when_idle` cross-session completion subscriptions (zero polling)
 */
export class TeamCoordinationService {
  private readonly persistPath: string | null;
  private tasks: TeamTaskItem[] = [];
  private fileClaims: TeamFileClaim[] = [];
  private readonly idleSubscriptions = new Map<string, IdleNotifySubscription>();
  private readonly settledBatchBuffers = new Map<
    string,
    {
      batchId: string;
      subscriberSessionId: string;
      subscriberTitle: string;
      entries: IdleBatchSettledEntry[];
      updatedAt: number;
    }
  >();
  private readonly onChanged?: (projectKey: string) => void;
  private taskWakeupHandler?: (tasks: TeamTaskItem[], trigger: "assigned" | "unlocked") => void;

  constructor(options?: {
    persistPath?: string | null;
    onChanged?: (projectKey: string) => void;
  }) {
    this.persistPath = options?.persistPath ?? null;
    this.onChanged = options?.onChanged;
    this.loadFromDisk();
  }

  /**
   * Registers an event-driven Wake-on-Assignment handler invoked whenever a ticket with an
   * `assigneeBotId` and `autoWakeOnAssign !== false` enters the ready `open` state (on creation,
   * reassignment, or when all `blockedBy` dependencies complete).
   */
  setTaskWakeupHandler(
    handler: ((tasks: TeamTaskItem[], trigger: "assigned" | "unlocked") => void) | undefined,
  ): void {
    this.taskWakeupHandler = handler;
  }

  /**
   * Traces the Goal Ancestry chain (`parentGoalId` ancestors + completed `blockedBy` outputs)
   * so awakened Bots inherit the exact mission context and never drift from the top-level goal.
   */
  buildGoalAncestryChain(taskId: string): {
    ancestors: Array<{ id: string; title: string; goalSummary: string }>;
    completedDependencies: Array<{ id: string; title: string; notes: string }>;
  } {
    const current = this.tasks.find((t) => t.id === taskId.trim());
    if (!current) return { ancestors: [], completedDependencies: [] };

    const ancestors: Array<{ id: string; title: string; goalSummary: string }> = [];
    const visited = new Set<string>([current.id]);
    let cursor = current.parentGoalId?.trim() || null;
    while (cursor && ancestors.length < 8) {
      if (visited.has(cursor)) break;
      visited.add(cursor);
      const parent = this.tasks.find((t) => t.id === cursor && t.projectKey === current.projectKey);
      if (!parent) break;
      ancestors.unshift({
        id: parent.id,
        title: parent.title,
        goalSummary: parent.goalSummary?.trim() || parent.description || parent.title,
      });
      cursor = parent.parentGoalId?.trim() || null;
    }

    const completedDependencies: Array<{ id: string; title: string; notes: string }> = [];
    for (const depId of current.blockedBy) {
      const dep = this.tasks.find((t) => t.id === depId && t.projectKey === current.projectKey);
      if (dep && dep.status === "completed") {
        completedDependencies.push({
          id: dep.id,
          title: dep.title,
          notes: dep.notes || dep.description || "",
        });
      }
    }
    return { ancestors, completedDependencies };
  }

  recordTaskWakeResult(
    taskId: string,
    result: { ok: boolean; error?: string | null; at?: number },
  ): TeamTaskItem | null {
    const task = this.tasks.find((t) => t.id === taskId.trim());
    if (!task) return null;
    task.lastWakeAt = result.at ?? Date.now();
    task.lastWakeError = result.ok ? null : (result.error?.trim().slice(0, 400) ?? "Wake failed");
    task.updatedAt = Date.now();
    this.notifyChange(task.projectKey);
    return task;
  }

  getTask(taskId: string): TeamTaskItem | null {
    return this.tasks.find((t) => t.id === taskId.trim()) ?? null;
  }

  recordTaskVerificationResult(
    taskId: string,
    result: TeamTaskVerificationResult,
  ): TeamTaskItem | null {
    const task = this.tasks.find((t) => t.id === taskId.trim());
    if (!task) return null;
    task.verificationResult = result;
    task.updatedAt = Date.now();
    this.notifyChange(task.projectKey);
    return task;
  }

  private loadFromDisk(): void {
    const loaded = loadPersistedTeamStateFromFile(this.persistPath, normalizeClaimFilePath);
    this.tasks = loaded.tasks;
    this.fileClaims = loaded.fileClaims;
    this.pruneExpiredClaims();
  }

  private saveToDisk(): void {
    if (!this.persistPath) return;
    try {
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      const payload: PersistedTeamState = {
        version: 1,
        tasks: this.tasks,
        fileClaims: this.fileClaims,
      };
      fs.writeFileSync(this.persistPath, JSON.stringify(payload, null, 2), "utf8");
    } catch {
      // Non-fatal persistence error
    }
  }

  private pruneExpiredClaims(now = Date.now()): boolean {
    const before = this.fileClaims.length;
    this.fileClaims = this.fileClaims.filter((c) => c.expiresAt > now);
    return this.fileClaims.length !== before;
  }

  private pruneExpiredSubscriptions(now = Date.now()): boolean {
    let removed = false;
    for (const [id, sub] of this.idleSubscriptions.entries()) {
      if (now - sub.createdAt > IDLE_SUBSCRIPTION_TTL_MS) {
        this.idleSubscriptions.delete(id);
        removed = true;
      }
    }
    for (const [key, buf] of this.settledBatchBuffers.entries()) {
      if (now - buf.updatedAt > IDLE_SUBSCRIPTION_TTL_MS) {
        this.settledBatchBuffers.delete(key);
        removed = true;
      }
    }
    return removed;
  }

  private getBatchBufferKey(subscriberSessionId: string, batchId: string): string {
    return `${subscriberSessionId}::${batchId}`;
  }

  private hasPendingBatchSubscriptions(subscriberSessionId: string, batchId: string): boolean {
    for (const sub of this.idleSubscriptions.values()) {
      if (sub.subscriberSessionId === subscriberSessionId && sub.batchId === batchId) {
        return true;
      }
    }
    return false;
  }

  private validateAndNormalizeBlockedBy(
    projectKey: string,
    selfTaskId: string | null,
    rawIds?: string[],
  ): string[] {
    if (!Array.isArray(rawIds) || rawIds.length === 0) return [];
    const byId = new Map<string, TeamTaskItem>();
    for (const t of this.tasks) {
      if (t.projectKey === projectKey) {
        byId.set(t.id, t);
      }
    }
    const normalized: string[] = [];
    const seen = new Set<string>();
    for (const raw of rawIds) {
      if (typeof raw !== "string") continue;
      const depId = raw.trim();
      if (!depId || seen.has(depId)) continue;
      if (selfTaskId && depId === selfTaskId) {
        throw new Error("A task cannot depend on itself.");
      }
      if (!byId.has(depId)) continue;
      seen.add(depId);
      normalized.push(depId);
      if (normalized.length >= 20) break;
    }

    // DFS cycle guard when updating an existing task's dependencies
    if (selfTaskId && normalized.length > 0) {
      const reachesSelf = (startId: string): boolean => {
        const stack = [startId];
        const visited = new Set<string>();
        while (stack.length > 0) {
          const cur = stack.pop();
          if (!cur || visited.has(cur)) continue;
          if (cur === selfTaskId) return true;
          visited.add(cur);
          const node = byId.get(cur);
          if (node) {
            for (const nextDep of node.blockedBy) {
              stack.push(nextDep);
            }
          }
        }
        return false;
      };
      for (const depId of normalized) {
        if (reachesSelf(depId)) {
          throw new Error(`Circular task dependency detected involving "${depId}".`);
        }
      }
    }
    return normalized;
  }

  getUnresolvedBlockers(task: TeamTaskItem): TeamTaskItem[] {
    if (!task.blockedBy || task.blockedBy.length === 0) return [];
    const unresolved: TeamTaskItem[] = [];
    for (const depId of task.blockedBy) {
      const dep = this.tasks.find((t) => t.id === depId && t.projectKey === task.projectKey);
      if (dep && dep.status !== "completed") {
        unresolved.push(dep);
      }
    }
    return unresolved;
  }

  private unlockReadyDependents(
    projectKey: string,
    candidateIds: Set<string>,
    now: number,
  ): TeamTaskItem[] {
    const unlocked: TeamTaskItem[] = [];
    for (const task of this.tasks) {
      if (task.projectKey !== projectKey) continue;
      if (!candidateIds.has(task.id)) continue;
      if (task.status !== "blocked") continue;
      if (this.getUnresolvedBlockers(task).length === 0) {
        task.status = "open";
        task.updatedAt = now;
        unlocked.push(task);
      }
    }
    return unlocked;
  }

  private notifyChange(projectKey: string, persist = true): void {
    if (persist) {
      this.saveToDisk();
    }
    this.onChanged?.(projectKey);
  }

  getSnapshot(projectId?: string | null, now = Date.now()): TeamBoardSnapshot {
    const projectKey = resolveTeamProjectKey(projectId);
    if (this.pruneExpiredClaims(now)) {
      this.saveToDisk();
    }
    this.pruneExpiredSubscriptions(now);
    const tasks = this.tasks
      .filter((t) => t.projectKey === projectKey)
      .sort((a, b) => {
        const order: Record<TeamTaskStatus, number> = {
          in_progress: 0,
          blocked: 1,
          open: 2,
          completed: 3,
        };
        const diff = order[a.status] - order[b.status];
        return diff !== 0 ? diff : b.updatedAt - a.updatedAt;
      });
    const fileClaims = this.fileClaims
      .filter((c) => c.projectKey === projectKey)
      .sort((a, b) => b.claimedAt - a.claimedAt);
    const idleSubscriptions = [...this.idleSubscriptions.values()].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
    return { projectKey, tasks, fileClaims, idleSubscriptions };
  }

  createTask(input: {
    projectId?: string | null;
    title: string;
    description?: string;
    files?: string[];
    blockedBy?: string[];
    createdBySessionId?: string | null;
    ownerSessionId?: string | null;
    ownerTitle?: string | null;
    goalSummary?: string;
    parentGoalId?: string | null;
    assigneeBotId?: string | null;
    autoWakeOnAssign?: boolean;
    verificationCommand?: string;
  }): TeamTaskItem {
    const title = input.title.trim();
    if (!title) throw new Error("Task title is required.");
    const projectKey = resolveTeamProjectKey(input.projectId);
    const now = Date.now();
    const files = [
      ...new Set((input.files ?? []).map(normalizeClaimFilePath).filter(Boolean)),
    ].slice(0, 20);
    const blockedBy = this.validateAndNormalizeBlockedBy(projectKey, null, input.blockedBy);
    const hasUnresolvedBlockers = blockedBy.some((depId) => {
      const dep = this.tasks.find((t) => t.id === depId && t.projectKey === projectKey);
      return Boolean(dep && dep.status !== "completed");
    });

    const assigneeBotId = input.assigneeBotId?.trim() || null;
    const autoWakeOnAssign = Boolean(
      assigneeBotId && (input.autoWakeOnAssign ?? Boolean(assigneeBotId)),
    );
    const parentGoalId = input.parentGoalId?.trim() || null;

    const item: TeamTaskItem = {
      id: `tt_${crypto.randomBytes(4).toString("hex")}`,
      projectKey,
      title: title.slice(0, 160),
      description: (input.description ?? "").trim().slice(0, 2000),
      status: hasUnresolvedBlockers ? "blocked" : input.ownerSessionId ? "in_progress" : "open",
      ownerSessionId: hasUnresolvedBlockers ? null : input.ownerSessionId?.trim() || null,
      ownerTitle: hasUnresolvedBlockers ? null : input.ownerTitle?.trim() || null,
      files,
      blockedBy,
      notes: "",
      createdBySessionId: input.createdBySessionId?.trim() || null,
      goalSummary: (input.goalSummary ?? "").trim().slice(0, 600),
      parentGoalId,
      assigneeBotId,
      autoWakeOnAssign,
      lastWakeAt: null,
      lastWakeError: null,
      verificationCommand: (input.verificationCommand ?? "").trim().slice(0, 512),
      verificationResult: null,
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.push(item);

    // Keep per-project task ledger bounded by pruning oldest completed items first, then oldest open
    const projTasks = this.tasks.filter((t) => t.projectKey === projectKey);
    if (projTasks.length > MAX_TASKS_PER_PROJECT) {
      const oldest =
        projTasks
          .filter((t) => t.status === "completed")
          .sort((a, b) => a.updatedAt - b.updatedAt)[0] ??
        projTasks.sort((a, b) => a.updatedAt - b.updatedAt)[0];
      if (oldest && oldest.id !== item.id) {
        this.tasks = this.tasks.filter((t) => t.id !== oldest.id);
      }
    }

    this.notifyChange(projectKey);
    if (item.status === "open" && item.assigneeBotId && item.autoWakeOnAssign) {
      this.taskWakeupHandler?.([item], "assigned");
    }
    return item;
  }

  claimTask(input: {
    taskId: string;
    sessionId: string;
    sessionTitle: string;
    expectedProjectKey?: string | null;
    force?: boolean;
    claimFiles?: boolean;
  }): {
    ok: boolean;
    task?: TeamTaskItem;
    conflicts?: TeamFileClaimConflict[];
    error?: string;
  } {
    const task = this.tasks.find((t) => t.id === input.taskId.trim());
    if (!task) {
      return { ok: false, error: `Team task not found: ${input.taskId}` };
    }
    if (input.expectedProjectKey && task.projectKey !== input.expectedProjectKey) {
      return {
        ok: false,
        error: `Task "${task.id}" belongs to another workspace and cannot be claimed from this session.`,
      };
    }
    if (task.status === "completed" && !input.force) {
      return { ok: false, task, error: `Task "${task.title}" is already completed.` };
    }
    const unresolvedBlockers = this.getUnresolvedBlockers(task);
    if (unresolvedBlockers.length > 0 && !input.force) {
      const names = unresolvedBlockers.map((b) => `${b.title} (${b.id})`).join(", ");
      return {
        ok: false,
        task,
        error: `Task "${task.title}" is blocked by unfinished prerequisite task(s): ${names}.`,
      };
    }
    if (
      task.ownerSessionId &&
      task.ownerSessionId !== input.sessionId &&
      task.status === "in_progress" &&
      !input.force
    ) {
      return {
        ok: false,
        task,
        error: `Task "${task.title}" is already claimed by "${task.ownerTitle ?? task.ownerSessionId}".`,
      };
    }

    // Atomically claim associated files before assigning the task
    if (input.claimFiles !== false && task.files.length > 0) {
      const claimRes = this.claimFiles({
        projectId: task.projectKey === "global" ? null : task.projectKey,
        sessionId: input.sessionId,
        sessionTitle: input.sessionTitle,
        files: task.files,
        reason: `Task: ${task.title}`,
        force: input.force,
      });
      if (!claimRes.ok) {
        return {
          ok: false,
          task,
          conflicts: claimRes.conflicts,
          error: `File ownership conflict while claiming "${task.title}".`,
        };
      }
    }

    task.ownerSessionId = input.sessionId;
    task.ownerTitle = input.sessionTitle;
    task.status = "in_progress";
    task.updatedAt = Date.now();
    this.notifyChange(task.projectKey);
    return { ok: true, task };
  }

  updateTaskWithEffects(input: {
    taskId: string;
    expectedProjectKey?: string | null;
    status?: TeamTaskStatus;
    notes?: string;
    title?: string;
    description?: string;
    files?: string[];
    blockedBy?: string[];
    ownerSessionId?: string | null;
    ownerTitle?: string | null;
    goalSummary?: string;
    parentGoalId?: string | null;
    assigneeBotId?: string | null;
    autoWakeOnAssign?: boolean;
    verificationCommand?: string;
    releaseFilesOnComplete?: boolean;
  }): { task: TeamTaskItem; unlockedTasks: TeamTaskItem[] } {
    const task = this.tasks.find((t) => t.id === input.taskId.trim());
    if (!task) {
      throw new Error(`Team task not found: ${input.taskId}`);
    }
    if (input.expectedProjectKey && task.projectKey !== input.expectedProjectKey) {
      throw new Error(
        `Task "${task.id}" belongs to another workspace and cannot be modified from this session.`,
      );
    }

    const prevOwnerSessionId = task.ownerSessionId;
    const prevAssigneeBotId = task.assigneeBotId ?? null;
    const prevFiles = [...task.files];
    const now = Date.now();

    const nextTitle = input.title?.trim();
    if (nextTitle) {
      task.title = nextTitle.slice(0, 160);
    }
    if (input.description !== undefined) {
      task.description = input.description.trim().slice(0, 2000);
    }
    if (input.notes !== undefined) {
      task.notes = input.notes.trim().slice(0, 2000);
    }
    if (input.goalSummary !== undefined) {
      task.goalSummary = input.goalSummary.trim().slice(0, 600);
    }
    if (input.parentGoalId !== undefined) {
      const cleanParent = input.parentGoalId?.trim() || null;
      if (cleanParent !== task.id) {
        task.parentGoalId = cleanParent;
      }
    }
    if (input.assigneeBotId !== undefined) {
      task.assigneeBotId = input.assigneeBotId?.trim() || null;
    }
    if (input.autoWakeOnAssign !== undefined) {
      task.autoWakeOnAssign = input.autoWakeOnAssign;
    }
    if (input.verificationCommand !== undefined) {
      task.verificationCommand = input.verificationCommand.trim().slice(0, 512);
    }
    if (input.files !== undefined) {
      task.files = [...new Set(input.files.map(normalizeClaimFilePath).filter(Boolean))].slice(
        0,
        20,
      );
    }
    const unlockedTasks: TeamTaskItem[] = [];
    if (input.blockedBy !== undefined) {
      task.blockedBy = this.validateAndNormalizeBlockedBy(
        task.projectKey,
        task.id,
        input.blockedBy,
      );
      if (input.status === undefined && task.status !== "completed") {
        const hasBlockers = this.getUnresolvedBlockers(task).length > 0;
        if (hasBlockers) {
          task.status = "blocked";
        } else if (task.status === "blocked") {
          // All prerequisites were removed/resolved by this edit: unlock and let Wake-on-Assignment fire.
          task.status = "open";
          unlockedTasks.push(task);
        }
      }
    }
    if (input.ownerSessionId !== undefined) {
      task.ownerSessionId = input.ownerSessionId?.trim() || null;
      task.ownerTitle = input.ownerTitle?.trim() || null;
    }

    if (input.status !== undefined) {
      task.status = input.status;
      if (input.status === "open") {
        // Release previous owner's locks on this task's files so another peer can cleanly claim it
        if (prevOwnerSessionId && prevFiles.length > 0) {
          this.releaseFiles({
            projectId: task.projectKey === "global" ? null : task.projectKey,
            sessionId: prevOwnerSessionId,
            files: prevFiles,
          });
        }
        task.ownerSessionId = null;
        task.ownerTitle = null;
      }
      if (
        input.status === "completed" &&
        input.releaseFilesOnComplete !== false &&
        (task.ownerSessionId ?? prevOwnerSessionId) &&
        task.files.length > 0
      ) {
        this.releaseFiles({
          projectId: task.projectKey === "global" ? null : task.projectKey,
          sessionId: task.ownerSessionId ?? prevOwnerSessionId,
          files: task.files,
        });
      }
      if (input.status === "completed") {
        const dependentIds = new Set(
          this.tasks
            .filter((t) => t.projectKey === task.projectKey && t.blockedBy.includes(task.id))
            .map((t) => t.id),
        );
        unlockedTasks.push(...this.unlockReadyDependents(task.projectKey, dependentIds, now));
      }
    }
    task.updatedAt = now;
    this.notifyChange(task.projectKey);

    const reassignedToReady =
      task.status === "open" &&
      Boolean(task.assigneeBotId) &&
      task.autoWakeOnAssign !== false &&
      (task.assigneeBotId !== prevAssigneeBotId || input.autoWakeOnAssign === true);
    if (reassignedToReady) {
      this.taskWakeupHandler?.([task], "assigned");
    }
    const wakeableUnlocked = unlockedTasks.filter(
      (t) =>
        t.status === "open" &&
        Boolean(t.assigneeBotId) &&
        t.autoWakeOnAssign !== false &&
        // Already woken above as "assigned" in this same update — never wake the same ticket twice.
        !(reassignedToReady && t.id === task.id),
    );
    if (wakeableUnlocked.length > 0) {
      this.taskWakeupHandler?.(wakeableUnlocked, "unlocked");
    }
    return { task, unlockedTasks };
  }

  updateTask(input: {
    taskId: string;
    expectedProjectKey?: string | null;
    status?: TeamTaskStatus;
    notes?: string;
    title?: string;
    description?: string;
    files?: string[];
    blockedBy?: string[];
    ownerSessionId?: string | null;
    ownerTitle?: string | null;
    goalSummary?: string;
    parentGoalId?: string | null;
    assigneeBotId?: string | null;
    autoWakeOnAssign?: boolean;
    verificationCommand?: string;
    releaseFilesOnComplete?: boolean;
  }): TeamTaskItem {
    return this.updateTaskWithEffects(input).task;
  }

  deleteTask(taskId: string): boolean {
    const idx = this.tasks.findIndex((t) => t.id === taskId.trim());
    if (idx < 0) return false;
    const removed = this.tasks[idx];
    this.tasks.splice(idx, 1);
    if (removed) {
      if (removed.ownerSessionId && removed.files.length > 0) {
        this.releaseFiles({
          projectId: removed.projectKey === "global" ? null : removed.projectKey,
          sessionId: removed.ownerSessionId,
          files: removed.files,
        });
      }
      // Remove dangling blocker references and auto-unlock tasks that were only waiting on this task
      let unlockedByDelete: TeamTaskItem[] = [];
      const affectedDependents = new Set<string>();
      for (const t of this.tasks) {
        if (t.projectKey !== removed.projectKey) continue;
        if (t.blockedBy.includes(removed.id)) {
          t.blockedBy = t.blockedBy.filter((depId) => depId !== removed.id);
          affectedDependents.add(t.id);
        }
      }
      if (affectedDependents.size > 0) {
        unlockedByDelete = this.unlockReadyDependents(
          removed.projectKey,
          affectedDependents,
          Date.now(),
        );
      }
      this.notifyChange(removed.projectKey);
      const wakeableUnlocked = unlockedByDelete.filter(
        (t) => t.status === "open" && Boolean(t.assigneeBotId) && t.autoWakeOnAssign !== false,
      );
      if (wakeableUnlocked.length > 0) {
        this.taskWakeupHandler?.(wakeableUnlocked, "unlocked");
      }
    }
    return true;
  }

  claimFiles(input: {
    projectId?: string | null;
    sessionId: string;
    sessionTitle: string;
    files: string[];
    reason?: string;
    ttlMs?: number;
    force?: boolean;
    now?: number;
  }): {
    ok: boolean;
    claimed: TeamFileClaim[];
    conflicts: TeamFileClaimConflict[];
  } {
    const now = input.now ?? Date.now();
    this.pruneExpiredClaims(now);
    const projectKey = resolveTeamProjectKey(input.projectId);
    const normalizedFiles = [...new Set(input.files.map(normalizeClaimFilePath).filter(Boolean))];
    if (normalizedFiles.length === 0) {
      return { ok: true, claimed: [], conflicts: [] };
    }

    const conflicts: TeamFileClaimConflict[] = [];
    for (const reqPath of normalizedFiles) {
      for (const existing of this.fileClaims) {
        if (existing.projectKey !== projectKey) continue;
        if (existing.sessionId === input.sessionId) continue;
        if (doClaimPathsOverlap(reqPath, existing.filePath)) {
          conflicts.push({
            requestedPath: reqPath,
            conflictingPath: existing.filePath,
            ownerSessionId: existing.sessionId,
            ownerSessionTitle: existing.sessionTitle,
            reason: existing.reason,
            expiresAt: existing.expiresAt,
          });
        }
      }
    }

    if (conflicts.length > 0 && !input.force) {
      return { ok: false, claimed: [], conflicts };
    }

    if (conflicts.length > 0 && input.force) {
      this.fileClaims = this.fileClaims.filter((existing) => {
        if (existing.projectKey !== projectKey || existing.sessionId === input.sessionId) {
          return true;
        }
        return !normalizedFiles.some((reqPath) => doClaimPathsOverlap(reqPath, existing.filePath));
      });
    }

    const ttl = Math.max(
      MIN_CLAIM_TTL_MS,
      Math.min(MAX_CLAIM_TTL_MS, Math.round(input.ttlMs ?? DEFAULT_CLAIM_TTL_MS)),
    );
    const reason = (input.reason ?? "").trim().slice(0, 240);
    const claimed: TeamFileClaim[] = [];

    for (const filePath of normalizedFiles) {
      const existingOwn = this.fileClaims.find(
        (c) =>
          c.projectKey === projectKey &&
          c.sessionId === input.sessionId &&
          c.filePath.toLowerCase() === filePath.toLowerCase(),
      );
      if (existingOwn) {
        existingOwn.sessionTitle = input.sessionTitle;
        if (reason) existingOwn.reason = reason;
        existingOwn.claimedAt = now;
        existingOwn.expiresAt = now + ttl;
        claimed.push(existingOwn);
      } else {
        const entry: TeamFileClaim = {
          id: `fc_${crypto.randomBytes(4).toString("hex")}`,
          projectKey,
          filePath,
          sessionId: input.sessionId,
          sessionTitle: input.sessionTitle,
          reason,
          claimedAt: now,
          expiresAt: now + ttl,
        };
        this.fileClaims.push(entry);
        claimed.push(entry);
      }
    }

    this.notifyChange(projectKey);
    return { ok: true, claimed, conflicts: [] };
  }

  releaseFiles(input: {
    projectId?: string | null;
    sessionId?: string | null;
    claimId?: string | null;
    files?: string[];
  }): { releasedCount: number } {
    const before = this.fileClaims.length;
    const affectedProjects = new Set<string>();

    // Exact single-claim release by claimId (never touches other claims)
    if (input.claimId) {
      const targetClaimId = input.claimId.trim();
      this.fileClaims = this.fileClaims.filter((c) => {
        if (c.id === targetClaimId) {
          affectedProjects.add(c.projectKey);
          return false;
        }
        return true;
      });
    } else {
      const hasProjectFilter = input.projectId !== undefined;
      const projectKey = hasProjectFilter ? resolveTeamProjectKey(input.projectId) : null;
      const targetFiles = input.files
        ? new Set(input.files.map((f) => normalizeClaimFilePath(f).toLowerCase()).filter(Boolean))
        : null;
      if (!input.sessionId && !targetFiles) {
        return { releasedCount: 0 };
      }
      this.fileClaims = this.fileClaims.filter((c) => {
        if (projectKey && c.projectKey !== projectKey) return true;
        if (input.sessionId && c.sessionId !== input.sessionId) return true;
        if (targetFiles && !targetFiles.has(c.filePath.toLowerCase())) return true;
        affectedProjects.add(c.projectKey);
        return false;
      });
    }

    const releasedCount = before - this.fileClaims.length;
    if (releasedCount > 0) {
      for (const pk of affectedProjects) {
        this.notifyChange(pk);
      }
    }
    return { releasedCount };
  }

  releaseAllForSession(sessionId: string): {
    releasedClaims: number;
    removedSubscriptions: number;
  } {
    const { releasedCount } = this.releaseFiles({ sessionId });
    let removedSubscriptions = 0;
    const affectedBatches = new Set<string>();
    for (const [id, sub] of this.idleSubscriptions.entries()) {
      if (sub.subscriberSessionId === sessionId || sub.targetSessionId === sessionId) {
        this.idleSubscriptions.delete(id);
        removedSubscriptions += 1;
        if (sub.batchId) {
          affectedBatches.add(this.getBatchBufferKey(sub.subscriberSessionId, sub.batchId));
        }
      }
    }
    // Drop orphaned batch buffers owned by this session or whose pending peers are gone
    for (const [key, buf] of this.settledBatchBuffers.entries()) {
      if (
        buf.subscriberSessionId === sessionId ||
        (affectedBatches.has(key) &&
          !this.hasPendingBatchSubscriptions(buf.subscriberSessionId, buf.batchId))
      ) {
        this.settledBatchBuffers.delete(key);
      }
    }
    if (removedSubscriptions > 0) {
      this.notifyChange("global", false);
    }
    return { releasedClaims: releasedCount, removedSubscriptions };
  }

  subscribeWhenIdle(input: {
    subscriberSessionId: string;
    subscriberTitle: string;
    targetSessionId: string;
    targetTitle: string;
    note?: string;
    batchId?: string | null;
    notifyMode?: IdleNotifyMode;
    now?: number;
  }): IdleNotifySubscription {
    if (input.subscriberSessionId === input.targetSessionId) {
      throw new Error("A session cannot subscribe to its own idle notification.");
    }
    const now = input.now ?? Date.now();
    this.pruneExpiredSubscriptions(now);
    const batchId = input.batchId?.trim() || null;
    const notifyMode: IdleNotifyMode = input.notifyMode === "all" && batchId ? "all" : "each";

    for (const existing of this.idleSubscriptions.values()) {
      if (
        existing.subscriberSessionId === input.subscriberSessionId &&
        existing.targetSessionId === input.targetSessionId
      ) {
        existing.note = (input.note ?? existing.note).trim().slice(0, 240);
        existing.batchId = batchId;
        existing.notifyMode = notifyMode;
        existing.createdAt = now;
        this.notifyChange("global", false);
        return existing;
      }
    }

    if (this.idleSubscriptions.size >= MAX_IDLE_SUBSCRIPTIONS) {
      const oldest = [...this.idleSubscriptions.values()].sort(
        (a, b) => a.createdAt - b.createdAt,
      )[0];
      if (oldest) this.idleSubscriptions.delete(oldest.id);
    }

    const sub: IdleNotifySubscription = {
      id: `idle_${crypto.randomBytes(4).toString("hex")}`,
      subscriberSessionId: input.subscriberSessionId,
      subscriberTitle: input.subscriberTitle,
      targetSessionId: input.targetSessionId,
      targetTitle: input.targetTitle,
      note: (input.note ?? "").trim().slice(0, 240),
      ...(batchId ? { batchId } : {}),
      notifyMode,
      createdAt: now,
    };
    this.idleSubscriptions.set(sub.id, sub);
    this.notifyChange("global", false);
    return sub;
  }

  unsubscribeIdle(subscriptionId: string): boolean {
    const existing = this.idleSubscriptions.get(subscriptionId);
    const deleted = this.idleSubscriptions.delete(subscriptionId);
    if (deleted) {
      if (
        existing?.batchId &&
        !this.hasPendingBatchSubscriptions(existing.subscriberSessionId, existing.batchId)
      ) {
        this.settledBatchBuffers.delete(
          this.getBatchBufferKey(existing.subscriberSessionId, existing.batchId),
        );
      }
      this.notifyChange("global", false);
    }
    return deleted;
  }

  /**
   * Atomically pops and returns all one-shot `notify_when_idle` subscriptions watching `targetSessionId`.
   */
  consumeIdleSubscriptionsForTarget(
    targetSessionId: string,
    now = Date.now(),
  ): IdleNotifySubscription[] {
    this.pruneExpiredSubscriptions(now);
    const matched: IdleNotifySubscription[] = [];
    for (const [id, sub] of this.idleSubscriptions.entries()) {
      if (sub.targetSessionId === targetSessionId) {
        matched.push(sub);
        this.idleSubscriptions.delete(id);
      }
    }
    if (matched.length > 0) {
      this.notifyChange("global", false);
    }
    return matched;
  }

  /**
   * Fan-In Coalescing resolver: pops subscriptions watching `event.targetSessionId`
   * (optionally skipping subscribers currently holding a synchronous `session_wait`),
   * buffers `notifyMode === "all"` batch peers until every peer in the same broadcast batch
   * has settled, and returns the exact wakeup deliveries to dispatch now.
   */
  recordAndResolveIdleSettlement(
    event: {
      targetSessionId: string;
      targetTitle: string;
      turnId: string;
      status: "completed" | "cancelled" | "error";
      replyPreview: string;
      error?: string;
    },
    options?: {
      skipSubscribers?: Set<string>;
      now?: number;
    },
  ): IdleWakeupDelivery[] {
    const now = options?.now ?? Date.now();
    this.pruneExpiredSubscriptions(now);
    const matched: IdleNotifySubscription[] = [];
    for (const [id, sub] of this.idleSubscriptions.entries()) {
      if (sub.targetSessionId !== event.targetSessionId) continue;
      if (options?.skipSubscribers?.has(sub.subscriberSessionId)) continue;
      matched.push(sub);
      this.idleSubscriptions.delete(id);
    }
    if (matched.length === 0) return [];

    const deliveries: IdleWakeupDelivery[] = [];
    for (const sub of matched) {
      const entry: IdleBatchSettledEntry = {
        sessionId: event.targetSessionId,
        title: event.targetTitle,
        turnId: event.turnId,
        status: event.status,
        replyPreview: event.replyPreview,
        error: event.error,
        note: sub.note,
        settledAt: now,
      };
      if (sub.notifyMode === "all" && sub.batchId) {
        const key = this.getBatchBufferKey(sub.subscriberSessionId, sub.batchId);
        let buf = this.settledBatchBuffers.get(key);
        if (!buf) {
          buf = {
            batchId: sub.batchId,
            subscriberSessionId: sub.subscriberSessionId,
            subscriberTitle: sub.subscriberTitle,
            entries: [],
            updatedAt: now,
          };
          this.settledBatchBuffers.set(key, buf);
        }
        buf.entries = buf.entries.filter((e) => e.sessionId !== entry.sessionId);
        buf.entries.push(entry);
        buf.updatedAt = now;

        if (!this.hasPendingBatchSubscriptions(sub.subscriberSessionId, sub.batchId)) {
          this.settledBatchBuffers.delete(key);
          deliveries.push({
            kind: "batch",
            batchId: sub.batchId,
            subscriberSessionId: sub.subscriberSessionId,
            subscriberTitle: sub.subscriberTitle,
            entries: buf.entries,
          });
        }
      } else {
        deliveries.push({
          kind: "single",
          subscriberSessionId: sub.subscriberSessionId,
          subscriberTitle: sub.subscriberTitle,
          entry,
        });
      }
    }

    this.notifyChange("global", false);
    return deliveries;
  }

  /**
   * Deduplicates `notify_when_idle` after a subscriber explicitly consumes settled target(s)
   * via `session_wait`. Removes matching pending subscriptions and buffered batch entries;
   * if removing them unblocks a batch that still holds OTHER unread settled peers, returns
   * those remaining peers as a flushed batch delivery so nothing is silently lost.
   */
  cancelIdleSubscriptionsForSubscriber(
    subscriberSessionId: string,
    settledTargetIds: string[],
  ): { cancelledCount: number; flushedDeliveries: IdleWakeupDelivery[] } {
    const targetSet = new Set(settledTargetIds.map((id) => id.trim()).filter(Boolean));
    if (targetSet.size === 0) {
      return { cancelledCount: 0, flushedDeliveries: [] };
    }

    let cancelledCount = 0;
    const touchedBatchIds = new Set<string>();
    for (const [id, sub] of this.idleSubscriptions.entries()) {
      if (sub.subscriberSessionId !== subscriberSessionId) continue;
      if (!targetSet.has(sub.targetSessionId)) continue;
      this.idleSubscriptions.delete(id);
      cancelledCount += 1;
      if (sub.batchId) touchedBatchIds.add(sub.batchId);
    }

    // Also prune already-buffered entries for targets that session_wait just delivered directly
    for (const [key, buf] of this.settledBatchBuffers.entries()) {
      if (buf.subscriberSessionId !== subscriberSessionId) continue;
      const before = buf.entries.length;
      buf.entries = buf.entries.filter((e) => !targetSet.has(e.sessionId));
      if (buf.entries.length !== before) {
        touchedBatchIds.add(buf.batchId);
        if (buf.entries.length === 0) {
          this.settledBatchBuffers.delete(key);
        }
      }
    }

    const flushedDeliveries: IdleWakeupDelivery[] = [];
    for (const batchId of touchedBatchIds) {
      const key = this.getBatchBufferKey(subscriberSessionId, batchId);
      const buf = this.settledBatchBuffers.get(key);
      if (!buf) continue;
      if (!this.hasPendingBatchSubscriptions(subscriberSessionId, batchId)) {
        this.settledBatchBuffers.delete(key);
        if (buf.entries.length > 0) {
          flushedDeliveries.push({
            kind: "batch",
            batchId,
            subscriberSessionId: buf.subscriberSessionId,
            subscriberTitle: buf.subscriberTitle,
            entries: buf.entries,
          });
        }
      }
    }

    if (cancelledCount > 0 || flushedDeliveries.length > 0) {
      this.notifyChange("global", false);
    }
    return { cancelledCount, flushedDeliveries };
  }
}
