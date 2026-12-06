import path from "node:path";
import type { FleetIsolationMode, SessionMode } from "@agy-desktop/shared";

const READ_ONLY_SUBAGENT_SLUGS = new Set(["explorer", "code-reviewer", "research", "reviewer"]);

function normalizeRepoKey(repoRoot: string): string {
  const resolved = path.resolve(repoRoot);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export interface AdaptiveIsolationDecision {
  resolvedIsolation: "shared" | "worktree";
  upgradedFromAuto: boolean;
  reason: string;
  releaseInPlaceClaim: () => void;
}

/**
 * Tracks active in-place write tasks per repository root (modeled after Nomi's `adaptive_worktree.go`).
 * - Read-only tasks (`plan` mode or `explorer`/`code-reviewer` subagents) always stay `shared`.
 * - First writable task on a repo runs in-place (`shared`) with zero Worktree overhead.
 * - Any concurrent writable task targeting the same repo automatically upgrades to an isolated
 *   Git Worktree (when Git worktrees are available) so parallel edits never stomp each other.
 */
export class AdaptiveIsolationTracker {
  private readonly activeWritersByRepo = new Map<string, Set<string>>();

  isReadOnlyTask(input: { mode?: SessionMode; subagentSlug?: string | null }): boolean {
    if (input.mode === "plan") return true;
    const slug = input.subagentSlug?.trim().toLowerCase();
    return Boolean(slug && READ_ONLY_SUBAGENT_SLUGS.has(slug));
  }

  getActiveWriterCount(repoRoot: string): number {
    const key = normalizeRepoKey(repoRoot);
    return this.activeWritersByRepo.get(key)?.size ?? 0;
  }

  decide(input: {
    taskId: string;
    repoRoot: string | null;
    requestedIsolation: FleetIsolationMode;
    canCreateWorktree: boolean;
    mode?: SessionMode;
    subagentSlug?: string | null;
  }): AdaptiveIsolationDecision {
    const noop = () => {};

    if (input.requestedIsolation === "worktree") {
      return {
        resolvedIsolation: input.canCreateWorktree ? "worktree" : "shared",
        upgradedFromAuto: false,
        reason: input.canCreateWorktree
          ? "Explicit worktree isolation requested"
          : "Worktree unavailable; fell back to shared workspace",
        releaseInPlaceClaim: noop,
      };
    }

    if (input.requestedIsolation === "shared" || !input.repoRoot) {
      if (input.repoRoot && !this.isReadOnlyTask(input)) {
        const release = this.registerWriter(input.repoRoot, input.taskId);
        return {
          resolvedIsolation: "shared",
          upgradedFromAuto: false,
          reason: "Explicit shared workspace requested",
          releaseInPlaceClaim: release,
        };
      }
      return {
        resolvedIsolation: "shared",
        upgradedFromAuto: false,
        reason: "Shared workspace (read-only or no project root)",
        releaseInPlaceClaim: noop,
      };
    }

    // Auto mode
    if (this.isReadOnlyTask(input)) {
      return {
        resolvedIsolation: "shared",
        upgradedFromAuto: false,
        reason: "Read-only specialist stays in-place with zero worktree overhead",
        releaseInPlaceClaim: noop,
      };
    }

    const activeCount = this.getActiveWriterCount(input.repoRoot);
    if (activeCount === 0) {
      const release = this.registerWriter(input.repoRoot, input.taskId);
      return {
        resolvedIsolation: "shared",
        upgradedFromAuto: false,
        reason: "Sole active writer on repository; running in-place",
        releaseInPlaceClaim: release,
      };
    }

    if (input.canCreateWorktree) {
      return {
        resolvedIsolation: "worktree",
        upgradedFromAuto: true,
        reason: `Detected ${activeCount} concurrent writer(s) on repo; auto-upgraded to isolated Git worktree`,
        releaseInPlaceClaim: noop,
      };
    }

    const release = this.registerWriter(input.repoRoot, input.taskId);
    return {
      resolvedIsolation: "shared",
      upgradedFromAuto: false,
      reason:
        "Concurrent writer detected on non-Git workspace; sharing workspace with conflict-steer guard",
      releaseInPlaceClaim: release,
    };
  }

  private registerWriter(repoRoot: string, taskId: string): () => void {
    const key = normalizeRepoKey(repoRoot);
    let set = this.activeWritersByRepo.get(key);
    if (!set) {
      set = new Set<string>();
      this.activeWritersByRepo.set(key, set);
    }
    set.add(taskId);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = this.activeWritersByRepo.get(key);
      if (!current) return;
      current.delete(taskId);
      if (current.size === 0) {
        this.activeWritersByRepo.delete(key);
      }
    };
  }
}
