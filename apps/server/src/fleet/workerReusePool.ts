import type { FleetReusableWorkerInfo, PermissionMode, SessionMode } from "@agy-desktop/shared";

export interface WorkerReuseFingerprint {
  parentSessionId: string;
  backendId: string;
  cwd: string;
  subagentSlug: string | null;
  modelId: string | null;
  thoughtLevel: string | null;
  isolation: "shared" | "worktree";
  mode?: SessionMode;
  permissionMode?: PermissionMode;
}

interface PooledWorkerEntry {
  key: string;
  sessionId: string;
  parentSessionId: string;
  title: string;
  backendId: string | null;
  modelId: string | null;
  subagentSlug: string | null;
  cwd: string;
  idleSince: number;
  expiresAt: number;
  reuseCount: number;
  inUse: boolean;
}

const DEFAULT_TTL_MS = 60 * 60 * 1000; // 60 minutes (Prompt Cache hot window)
const MAX_ENTRIES = 64;

export function buildWorkerReuseKey(fp: WorkerReuseFingerprint): string {
  const normCwd = process.platform === "win32" ? fp.cwd.toLowerCase() : fp.cwd;
  return [
    fp.parentSessionId.trim(),
    fp.backendId.trim().toLowerCase(),
    normCwd.trim(),
    (fp.subagentSlug ?? "").trim().toLowerCase(),
    (fp.modelId ?? "").trim().toLowerCase(),
    (fp.thoughtLevel ?? "").trim().toLowerCase(),
    fp.isolation,
    fp.mode ?? "agent",
    fp.permissionMode ?? "ask",
  ].join("|");
}

/**
 * Prompt-cache-aware idle worker reuse pool (modeled after Nomi's `delegate/reuse.go`).
 * Reuses idle delegated child sessions matching the exact execution fingerprint within a
 * configurable TTL (default 60 min) to preserve warm prompt caches and skip cold boot.
 */
export class WorkerReusePool {
  private readonly entriesBySession = new Map<string, PooledWorkerEntry>();
  private readonly onChanged?: () => void;

  constructor(options?: { onChanged?: () => void }) {
    this.onChanged = options?.onChanged;
  }

  /**
   * Attempts to claim an idle, non-expired worker session matching the fingerprint.
   */
  claim(
    fp: WorkerReuseFingerprint,
    now = Date.now(),
  ): { sessionId: string; reuseCount: number } | null {
    this.pruneExpired(now);
    const key = buildWorkerReuseKey(fp);
    let best: PooledWorkerEntry | null = null;
    for (const entry of this.entriesBySession.values()) {
      if (entry.key !== key || entry.inUse || entry.expiresAt <= now) continue;
      if (!best || entry.idleSince > best.idleSince) {
        best = entry;
      }
    }
    if (!best) return null;
    best.inUse = true;
    best.reuseCount += 1;
    this.onChanged?.();
    return { sessionId: best.sessionId, reuseCount: best.reuseCount };
  }

  /**
   * Returns a cleanly finished worker session into the warm reuse pool.
   */
  releaseToPool(input: {
    fp: WorkerReuseFingerprint;
    sessionId: string;
    title: string;
    ttlMs?: number;
    now?: number;
  }): void {
    const now = input.now ?? Date.now();
    const ttlMs = Math.max(60_000, input.ttlMs ?? DEFAULT_TTL_MS);
    const key = buildWorkerReuseKey(input.fp);
    const existing = this.entriesBySession.get(input.sessionId);
    const entry: PooledWorkerEntry = {
      key,
      sessionId: input.sessionId,
      parentSessionId: input.fp.parentSessionId,
      title: input.title,
      backendId: input.fp.backendId || null,
      modelId: input.fp.modelId,
      subagentSlug: input.fp.subagentSlug,
      cwd: input.fp.cwd,
      idleSince: now,
      expiresAt: now + ttlMs,
      reuseCount: existing?.reuseCount ?? 0,
      inUse: false,
    };
    this.entriesBySession.set(input.sessionId, entry);
    this.pruneExpired(now);
    this.enforceMaxSize();
    this.onChanged?.();
  }

  removeSession(sessionId: string): boolean {
    const deleted = this.entriesBySession.delete(sessionId);
    if (deleted) this.onChanged?.();
    return deleted;
  }

  /**
   * Lists idle sessions older than `minIdleMs` (used by Memory Governor during warning pressure).
   */
  listEvictableIdleSessions(minIdleMs: number, now = Date.now()): string[] {
    this.pruneExpired(now);
    const out: PooledWorkerEntry[] = [];
    for (const entry of this.entriesBySession.values()) {
      if (!entry.inUse && now - entry.idleSince >= minIdleMs) {
        out.push(entry);
      }
    }
    out.sort((a, b) => a.idleSince - b.idleSince);
    return out.map((e) => e.sessionId);
  }

  listAvailable(now = Date.now()): FleetReusableWorkerInfo[] {
    this.pruneExpired(now);
    const out: FleetReusableWorkerInfo[] = [];
    for (const entry of this.entriesBySession.values()) {
      if (entry.inUse) continue;
      out.push({
        key: entry.key,
        sessionId: entry.sessionId,
        parentSessionId: entry.parentSessionId,
        title: entry.title,
        backendId: entry.backendId,
        modelId: entry.modelId,
        subagentSlug: entry.subagentSlug,
        cwd: entry.cwd,
        idleSince: entry.idleSince,
        expiresAt: entry.expiresAt,
        reuseCount: entry.reuseCount,
      });
    }
    out.sort((a, b) => b.idleSince - a.idleSince);
    return out;
  }

  getReusableExpiry(sessionId: string, now = Date.now()): number | null {
    const entry = this.entriesBySession.get(sessionId);
    if (!entry || entry.inUse || entry.expiresAt <= now) return null;
    return entry.expiresAt;
  }

  clear(): number {
    const count = this.entriesBySession.size;
    this.entriesBySession.clear();
    if (count > 0) this.onChanged?.();
    return count;
  }

  private pruneExpired(now: number): void {
    let changed = false;
    for (const [sid, entry] of this.entriesBySession.entries()) {
      if (!entry.inUse && entry.expiresAt <= now) {
        this.entriesBySession.delete(sid);
        changed = true;
      }
    }
    if (changed) this.onChanged?.();
  }

  private enforceMaxSize(): void {
    if (this.entriesBySession.size <= MAX_ENTRIES) return;
    const idle = [...this.entriesBySession.values()]
      .filter((e) => !e.inUse)
      .sort((a, b) => a.idleSince - b.idleSince);
    const excess = this.entriesBySession.size - MAX_ENTRIES;
    for (const item of idle.slice(0, excess)) {
      this.entriesBySession.delete(item.sessionId);
    }
  }
}
