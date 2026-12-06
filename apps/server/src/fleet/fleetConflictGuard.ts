import crypto from "node:crypto";
import path from "node:path";
import {
  FLEET_PRIORITY_WEIGHT,
  type FleetFileConflictEvent,
  type FleetTaskPriority,
} from "@agy-desktop/shared";
import {
  normalizeClaimFilePath,
  type TeamCoordinationService,
} from "../teamCoordinationService.ts";

const WRITE_TOOL_RE =
  /\b(edit|write|patch|replace|create_file|multi_replace|apply_patch|save_file|delete_file)\b/i;
const READ_ONLY_TOOL_RE = /\b(read|view|list|search|grep|glob|find|inspect|stat|cat)\b/i;

const MAX_RECENT_CONFLICTS = 40;
const STEER_COOLDOWN_MS = 15_000;

export interface ActiveFileTouchSessionMeta {
  sessionId: string;
  title: string;
  projectId: string | null;
  projectRoot: string | null;
  priority: FleetTaskPriority;
  startedAt: number;
}

/**
 * Extracts target file path(s) from normalized ACP `tool_call` rawInput/changedPaths.
 */
export function extractWriteToolTargetPaths(input: {
  title: string;
  kind: string;
  rawInput?: Record<string, unknown>;
  changedPaths?: string[];
  projectRoot?: string | null;
}): string[] {
  const lowerKind = input.kind.trim().toLowerCase();
  const isExplicitReadOnly =
    lowerKind === "read" ||
    lowerKind === "search" ||
    lowerKind === "fetch" ||
    (READ_ONLY_TOOL_RE.test(input.title) && !WRITE_TOOL_RE.test(input.title));
  if (isExplicitReadOnly) return [];

  const isWriteTool =
    lowerKind === "edit" ||
    lowerKind === "write" ||
    lowerKind === "delete" ||
    WRITE_TOOL_RE.test(input.title) ||
    WRITE_TOOL_RE.test(input.kind);
  if (!isWriteTool) return [];

  const collected = new Set<string>();
  const addPath = (raw: unknown) => {
    if (typeof raw !== "string" || !raw.trim()) return;
    let candidate = raw.trim();
    if (input.projectRoot && path.isAbsolute(candidate)) {
      const rel = path.relative(input.projectRoot, candidate);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        candidate = rel;
      }
    }
    const norm = normalizeClaimFilePath(candidate);
    if (norm) collected.add(norm);
  };

  if (Array.isArray(input.changedPaths)) {
    for (const p of input.changedPaths) addPath(p);
  }
  const raw = input.rawInput;
  if (raw && typeof raw === "object") {
    for (const key of [
      "Path",
      "path",
      "filePath",
      "file_path",
      "TargetFile",
      "targetFile",
      "target_file",
      "filename",
    ]) {
      addPath(raw[key]);
    }
    if (Array.isArray(raw.files)) {
      for (const f of raw.files) addPath(f);
    }
    if (Array.isArray(raw.paths)) {
      for (const f of raw.paths) addPath(f);
    }
  }
  return [...collected];
}

/**
 * Live file-conflict arbiter & auto-steer guard (modeled after Nomi's `delegate/claims.go`).
 * - Passively observes ACP `tool_call` write events and claims files in `TeamCoordinationService`
 * - Resolves collisions by task priority (`urgent > high > medium > low > first-come`)
 * - Automatically injects a `steer` yield directive into the losing session
 * - Tracks per-session touched files so final Diff summaries can filter out foreign concurrent edits
 */
export class FleetConflictGuard {
  private readonly team: TeamCoordinationService;
  private readonly steerSession: (sessionId: string, message: string) => Promise<void>;
  private readonly sessionMeta = new Map<string, ActiveFileTouchSessionMeta>();
  private readonly touchedFilesBySession = new Map<string, Set<string>>();
  private readonly lastSteerBySession = new Map<string, { message: string; at: number }>();
  private readonly steerCooldownByPair = new Map<string, number>();
  private readonly recentConflicts: FleetFileConflictEvent[] = [];
  private readonly onChanged?: () => void;

  constructor(options: {
    team: TeamCoordinationService;
    steerSession: (sessionId: string, message: string) => Promise<void>;
    onChanged?: () => void;
  }) {
    this.team = options.team;
    this.steerSession = options.steerSession;
    this.onChanged = options.onChanged;
  }

  registerActiveSession(meta: ActiveFileTouchSessionMeta): void {
    this.sessionMeta.set(meta.sessionId, meta);
    if (!this.touchedFilesBySession.has(meta.sessionId)) {
      this.touchedFilesBySession.set(meta.sessionId, new Set());
    }
  }

  unregisterActiveSession(sessionId: string): void {
    this.sessionMeta.delete(sessionId);
    this.team.releaseFiles({ sessionId });
  }

  getClaimedFilesForSession(sessionId: string): string[] {
    return [...(this.touchedFilesBySession.get(sessionId) ?? [])];
  }

  getLastSteerMessage(sessionId: string): string | null {
    return this.lastSteerBySession.get(sessionId)?.message ?? null;
  }

  getRecentConflicts(): FleetFileConflictEvent[] {
    return [...this.recentConflicts];
  }

  /**
   * Filters a workspace's dirty file list down to files owned/touched by `sessionId`,
   * excluding files actively modified by other concurrent sessions in the same repo.
   */
  filterOwnedChangedFiles(sessionId: string, allChangedPaths: readonly string[]): string[] {
    const owned = this.touchedFilesBySession.get(sessionId);
    const foreign = new Set<string>();
    for (const [sid, paths] of this.touchedFilesBySession.entries()) {
      if (sid === sessionId) continue;
      for (const p of paths) {
        foreign.add(p.toLowerCase());
      }
    }
    return allChangedPaths.filter((raw) => {
      const norm = normalizeClaimFilePath(raw).toLowerCase();
      if (!norm) return false;
      if (owned && [...owned].some((p) => p.toLowerCase() === norm)) return true;
      return !foreign.has(norm);
    });
  }

  async observeToolCall(input: {
    sessionId: string;
    title: string;
    kind: string;
    rawInput?: Record<string, unknown>;
    changedPaths?: string[];
    autoSteerEnabled: boolean;
  }): Promise<FleetFileConflictEvent[]> {
    const meta = this.sessionMeta.get(input.sessionId);
    if (!meta) return [];

    const paths = extractWriteToolTargetPaths({
      title: input.title,
      kind: input.kind,
      rawInput: input.rawInput,
      changedPaths: input.changedPaths,
      projectRoot: meta.projectRoot,
    });
    if (paths.length === 0) return [];

    const createdConflicts: FleetFileConflictEvent[] = [];

    for (const filePath of paths) {
      const res = this.team.claimFiles({
        projectId: meta.projectId,
        sessionId: meta.sessionId,
        sessionTitle: meta.title,
        files: [filePath],
        reason: `Auto-claimed on ${input.title}`,
        force: false,
      });

      if (res.ok) {
        this.touchedFilesBySession.get(meta.sessionId)?.add(filePath);
        continue;
      }

      const firstConflict = res.conflicts[0];
      if (!firstConflict) continue;

      const existingMeta = this.sessionMeta.get(firstConflict.ownerSessionId);
      const existingPriority: FleetTaskPriority = existingMeta?.priority ?? "medium";
      const callerWeight = FLEET_PRIORITY_WEIGHT[meta.priority];
      const existingWeight = FLEET_PRIORITY_WEIGHT[existingPriority];

      // Higher priority wins; on tie, earlier claim owner keeps ownership
      const callerWins = callerWeight > existingWeight;
      const winner: ActiveFileTouchSessionMeta = callerWins
        ? meta
        : (existingMeta ?? {
            sessionId: firstConflict.ownerSessionId,
            title: firstConflict.ownerSessionTitle,
            projectId: meta.projectId,
            projectRoot: meta.projectRoot,
            priority: existingPriority,
            startedAt: 0,
          });
      const loser: ActiveFileTouchSessionMeta = callerWins
        ? (existingMeta ?? {
            sessionId: firstConflict.ownerSessionId,
            title: firstConflict.ownerSessionTitle,
            projectId: meta.projectId,
            projectRoot: meta.projectRoot,
            priority: existingPriority,
            startedAt: 0,
          })
        : meta;

      if (callerWins) {
        this.team.claimFiles({
          projectId: meta.projectId,
          sessionId: meta.sessionId,
          sessionTitle: meta.title,
          files: [filePath],
          reason: `Priority preemption (${meta.priority} > ${existingPriority})`,
          force: true,
        });
        this.touchedFilesBySession.get(meta.sessionId)?.add(filePath);
      }

      const steerMessage = `[Fleet Conflict Guard] File "${filePath}" is currently owned by higher-priority task "${winner.title}" (${winner.priority}). Stop editing "${filePath}" immediately, preserve any valid changes you already made elsewhere, and report the remaining edits needed for "${filePath}" in your final summary instead of overwriting it.`;

      let steered = false;
      const pairKey = `${loser.sessionId}|${filePath.toLowerCase()}`;
      const lastSteeredAt = this.steerCooldownByPair.get(pairKey) ?? 0;
      const now = Date.now();
      if (input.autoSteerEnabled && now - lastSteeredAt >= STEER_COOLDOWN_MS) {
        this.steerCooldownByPair.set(pairKey, now);
        try {
          await this.steerSession(loser.sessionId, steerMessage);
          steered = true;
          this.lastSteerBySession.set(loser.sessionId, { message: steerMessage, at: now });
        } catch {
          steered = false;
        }
      }

      const conflictEvent: FleetFileConflictEvent = {
        id: crypto.randomUUID(),
        path: filePath,
        winnerSessionId: winner.sessionId,
        winnerTitle: winner.title,
        winnerPriority: winner.priority,
        loserSessionId: loser.sessionId,
        loserTitle: loser.title,
        loserPriority: loser.priority,
        steered,
        createdAt: now,
      };
      this.recentConflicts.unshift(conflictEvent);
      if (this.recentConflicts.length > MAX_RECENT_CONFLICTS) {
        this.recentConflicts.length = MAX_RECENT_CONFLICTS;
      }
      createdConflicts.push(conflictEvent);
      this.onChanged?.();
    }

    return createdConflicts;
  }
}
