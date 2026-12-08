import type {
  GitCreatePrResult,
  GitPrStatusResult,
  IssueTriggerRun,
  Project,
  ReviewQueueItem,
  ReviewQueueStatus,
  Session,
  SessionIssueRef,
  WorkingTreeDiffEntry,
  WorkspaceChecksRunResult,
  WorktreeMergeResult,
} from "@agy-desktop/shared";
import type { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import {
  createGitPullRequest,
  formatCheckFailurePrompt,
  getGitPrStatus,
  runWorkspaceChecks,
} from "./gitDeliveryService.ts";
import type { RustHostClient } from "./hostClient.ts";
import { buildPrIssueClosingFooter } from "./issueTrackerService.ts";
import { extractPrNumberFromUrl } from "./issueTriggerService.ts";

export const REVIEW_QUEUE_DISMISSED_CONFIG_KEY = "reviewQueueDismissedIds";
export const REVIEW_QUEUE_PR_META_CONFIG_KEY = "reviewQueuePrMeta";
const SCHEDULED_RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const DIFF_CACHE_TTL_MS = 10_000;
const DIFF_CONCURRENCY = 4;

interface PersistedPrMeta {
  prUrl: string | null;
  prNumber: number | null;
  updatedAt: number;
}

interface DiffSummary {
  changedFilesCount: number;
  insertions: number;
  deletions: number;
}

export type ReviewQueueHostClient = Pick<RustHostClient, "call">;

export interface ReviewQueueServiceOptions {
  host: ReviewQueueHostClient;
  runWorkspaceChecks?: (
    projectPath: string,
    checkIds?: string[] | null,
  ) => Promise<WorkspaceChecksRunResult>;
  createPullRequest?: (options: {
    projectPath: string;
    title: string;
    body: string;
    base?: string | null;
    draft?: boolean;
    originUrl?: string | null;
    currentBranch?: string | null;
  }) => Promise<GitCreatePrResult>;
  getPrStatus?: (options: {
    projectPath: string;
    originUrl?: string | null;
    currentBranch?: string | null;
    baseBranch?: string | null;
  }) => Promise<GitPrStatusResult>;
  sendPromptToSession: (sessionId: string, prompt: string) => Promise<{ turnId?: string }>;
  hasPendingApprovals?: (sessionId: string) => boolean;
  logger?: DiagnosticsLogger;
}

export function encodeReviewQueueItemId(
  sessionId: string | null | undefined,
  runId?: string | null,
): string {
  const cleanSession = sessionId?.trim();
  if (cleanSession) return cleanSession;
  const cleanRun = runId?.trim();
  if (cleanRun) return `run:${cleanRun}`;
  return "";
}

export function parseReviewQueueItemId(
  itemId: string,
): { kind: "run"; runId: string } | { kind: "session"; sessionId: string } {
  if (itemId.startsWith("run:")) {
    return { kind: "run", runId: itemId.slice(4) };
  }
  return { kind: "session", sessionId: itemId };
}

export function summarizeWorkingTreeDiff(entries: WorkingTreeDiffEntry[]): {
  changedFilesCount: number;
  insertions: number;
  deletions: number;
} {
  let insertions = 0;
  let deletions = 0;
  for (const entry of entries) {
    if (!entry.diff) continue;
    for (const line of entry.diff.split(/\r?\n/)) {
      if (line.startsWith("+") && !line.startsWith("+++")) {
        insertions += 1;
      } else if (line.startsWith("-") && !line.startsWith("---")) {
        deletions += 1;
      }
    }
  }
  return {
    changedFilesCount: entries.length,
    insertions,
    deletions,
  };
}

function buildIssueRefFromRun(run: IssueTriggerRun): SessionIssueRef {
  const numMatch = run.provider === "github" ? /^#?(\d+)$/.exec(run.issueKey.trim()) : null;
  const number = numMatch?.[1] ? Number.parseInt(numMatch[1], 10) : undefined;
  return {
    provider: run.provider,
    id: run.provider === "github" && number !== undefined ? `gh-${number}` : run.issueKey,
    ...(number !== undefined ? { number } : {}),
    key: run.issueKey,
    title: run.issueTitle,
    url: run.issueUrl,
  };
}

function mapRunStatusToQueueStatus(run: IssueTriggerRun): ReviewQueueStatus {
  switch (run.status) {
    case "queued":
    case "running":
      return "running";
    case "pr_created":
      return "pr_created";
    case "merged":
      return "merged";
    case "dismissed":
      return "dismissed";
    case "failed":
      return "failed";
    case "ready_for_review":
      return run.checksStatus === "failed" ? "checks_failed" : "ready_for_review";
  }
}

const STATUS_SORT_WEIGHT: Record<ReviewQueueStatus, number> = {
  checks_failed: 0,
  ready_for_review: 1,
  running: 2,
  pr_created: 3,
  failed: 4,
  merged: 5,
  dismissed: 6,
};

interface ResolvedItemContext {
  itemId: string;
  run: IssueTriggerRun | null;
  session: Session | null;
  project: Project | null;
  sessionId: string | null;
  targetPath: string | null;
  worktreePath: string | null;
  branchName: string | null;
  baseBranch: string | null;
  issueRef: SessionIssueRef | null;
}

export class ReviewQueueService {
  private readonly host: ReviewQueueHostClient;
  private readonly runChecksImpl: NonNullable<ReviewQueueServiceOptions["runWorkspaceChecks"]>;
  private readonly createPrImpl: NonNullable<ReviewQueueServiceOptions["createPullRequest"]>;
  private readonly getPrStatusImpl: NonNullable<ReviewQueueServiceOptions["getPrStatus"]>;
  private readonly sendPromptToSession: ReviewQueueServiceOptions["sendPromptToSession"];
  private readonly hasPendingApprovals?: ReviewQueueServiceOptions["hasPendingApprovals"];
  private readonly logger?: DiagnosticsLogger;

  private readonly dismissedIds = new Set<string>();
  private readonly prMetaBySessionId = new Map<string, PersistedPrMeta>();
  private dismissedLoadPromise: Promise<void> | null = null;
  private readonly lastChecksByItemId = new Map<string, WorkspaceChecksRunResult>();
  private readonly diffCache = new Map<string, { summary: DiffSummary; expiresAt: number }>();

  constructor(options: ReviewQueueServiceOptions) {
    this.host = options.host;
    this.runChecksImpl = options.runWorkspaceChecks ?? runWorkspaceChecks;
    this.createPrImpl = options.createPullRequest ?? createGitPullRequest;
    this.getPrStatusImpl = options.getPrStatus ?? getGitPrStatus;
    this.sendPromptToSession = options.sendPromptToSession;
    this.hasPendingApprovals = options.hasPendingApprovals;
    this.logger = options.logger;
  }

  private ensureDismissedLoaded(): Promise<void> {
    if (!this.dismissedLoadPromise) {
      this.dismissedLoadPromise = (async () => {
        const allConfig = await this.host.call("config.getAll", {});
        const raw = allConfig?.[REVIEW_QUEUE_DISMISSED_CONFIG_KEY];
        if (Array.isArray(raw)) {
          for (const entry of raw) {
            if (typeof entry === "string" && entry.trim()) {
              this.dismissedIds.add(entry.trim());
            }
          }
        }
        const rawPrMeta = allConfig?.[REVIEW_QUEUE_PR_META_CONFIG_KEY];
        if (rawPrMeta && typeof rawPrMeta === "object" && !Array.isArray(rawPrMeta)) {
          for (const [key, val] of Object.entries(rawPrMeta as Record<string, unknown>)) {
            if (!val || typeof val !== "object") continue;
            const obj = val as Record<string, unknown>;
            this.prMetaBySessionId.set(key, {
              prUrl: typeof obj.prUrl === "string" ? obj.prUrl : null,
              prNumber: typeof obj.prNumber === "number" ? obj.prNumber : null,
              updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
            });
          }
        }
      })().catch((err) => {
        // Clear cached promise on failure so subsequent calls can retry
        this.dismissedLoadPromise = null;
        this.logger?.log(
          "review-queue",
          "warn",
          `Failed to load review queue persisted metadata: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }
    return this.dismissedLoadPromise;
  }

  private async persistPrMeta(): Promise<void> {
    try {
      const obj: Record<string, PersistedPrMeta> = {};
      for (const [k, v] of this.prMetaBySessionId.entries()) {
        obj[k] = v;
      }
      await this.host.call("config.set", {
        key: REVIEW_QUEUE_PR_META_CONFIG_KEY,
        value: obj,
      });
    } catch (err) {
      this.logger?.log(
        "review-queue",
        "warn",
        `Failed to persist reviewQueuePrMeta: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async persistDismissedIds(): Promise<void> {
    try {
      await this.host.call("config.set", {
        key: REVIEW_QUEUE_DISMISSED_CONFIG_KEY,
        value: Array.from(this.dismissedIds),
      });
    } catch (err) {
      this.logger?.log(
        "review-queue",
        "warn",
        `Failed to persist reviewQueueDismissedIds: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async resolveItemContext(itemId: string): Promise<ResolvedItemContext> {
    const parsed = parseReviewQueueItemId(itemId);
    let run: IssueTriggerRun | null = null;
    let session: Session | null = null;

    if (parsed.kind === "run") {
      run = await this.host.call("issueTrigger.getRun", { id: parsed.runId }).catch(() => null);
      if (run?.sessionId) {
        session = await this.host.call("session.get", { id: run.sessionId }).catch(() => null);
      }
    } else {
      const [foundRun, foundSession] = await Promise.all([
        this.host
          .call("issueTrigger.findRunBySession", { sessionId: parsed.sessionId })
          .catch(() => null),
        this.host.call("session.get", { id: parsed.sessionId }).catch(() => null),
      ]);
      run = foundRun;
      session = foundSession;
    }

    const projectId = run?.projectId ?? session?.projectId ?? null;
    let project: Project | null = null;
    if (projectId) {
      const projects = await this.host
        .call("project.list", { includeArchived: true })
        .catch(() => []);
      project = projects.find((p) => p.id === projectId) ?? null;
    }

    const worktreePath = run?.worktreePath ?? session?.worktreePath ?? null;
    const targetPath = worktreePath || project?.rootPath || null;
    const branchName = run?.branchName ?? session?.worktreeBranch ?? null;
    const baseBranch = session?.worktreeBaseBranch ?? null;
    const issueRef = session?.issueRef ?? (run ? buildIssueRefFromRun(run) : null);

    return {
      itemId,
      run,
      session,
      project,
      sessionId: session?.id ?? run?.sessionId ?? null,
      targetPath,
      worktreePath,
      branchName,
      baseBranch,
      issueRef,
    };
  }

  async count(projectId?: string | null): Promise<{ count: number }> {
    await this.ensureDismissedLoaded();

    const filterProjectId = projectId ?? null;
    const [sessions, runs] = await Promise.all([
      this.host.call("session.list", { projectId: filterProjectId, includeArchived: false }),
      this.host.call("issueTrigger.listRuns", { projectId: filterProjectId, limit: 200 }),
    ]);

    const itemIds = new Set<string>();
    const claimedSessionIds = new Set<string>();
    const now = Date.now();

    for (const run of runs) {
      if (filterProjectId && run.projectId !== filterProjectId) continue;
      if (run.sessionId) {
        claimedSessionIds.add(run.sessionId);
      }
      if (run.status === "dismissed" || run.status === "merged") continue;
      const itemId = encodeReviewQueueItemId(run.sessionId, run.id);
      if (itemId) itemIds.add(itemId);
    }

    for (const session of sessions) {
      if (session.archived || !session.isScheduled) continue;
      if (filterProjectId && session.projectId !== filterProjectId) continue;
      if (claimedSessionIds.has(session.id) || itemIds.has(session.id)) continue;
      if (this.dismissedIds.has(session.id)) {
        claimedSessionIds.add(session.id);
        continue;
      }
      const isRecent = now - session.updatedAt <= SCHEDULED_RECENT_WINDOW_MS;
      const pendingApprovals = Boolean(this.hasPendingApprovals?.(session.id));
      if (!isRecent && !pendingApprovals) continue;
      claimedSessionIds.add(session.id);
      itemIds.add(session.id);
    }

    for (const session of sessions) {
      if (session.archived || !session.worktreePath) continue;
      if (filterProjectId && session.projectId !== filterProjectId) continue;
      if (claimedSessionIds.has(session.id) || itemIds.has(session.id)) continue;
      if (this.dismissedIds.has(session.id)) continue;
      if (session.worktreeStatus === "cleaned" || session.worktreeStatus === "merged") continue;
      itemIds.add(session.id);
    }

    return { count: itemIds.size };
  }

  private async prefetchDiffSummaries(paths: readonly string[]): Promise<Map<string, DiffSummary>> {
    const now = Date.now();
    const result = new Map<string, DiffSummary>();
    const toFetch: string[] = [];

    for (const raw of paths) {
      const cleaned = raw.trim();
      if (!cleaned || result.has(cleaned)) continue;
      const cached = this.diffCache.get(cleaned);
      if (cached && cached.expiresAt > now) {
        result.set(cleaned, cached.summary);
      } else if (!toFetch.includes(cleaned)) {
        toFetch.push(cleaned);
      }
    }

    if (toFetch.length > 0) {
      let cursor = 0;
      const workerCount = Math.min(DIFF_CONCURRENCY, toFetch.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < toFetch.length) {
          const targetPath = toFetch[cursor++]!;
          try {
            const entries = await this.host.call("review.workingTreeDiff", {
              projectPath: targetPath,
            });
            const summary = summarizeWorkingTreeDiff(Array.isArray(entries) ? entries : []);
            this.diffCache.set(targetPath, {
              summary,
              expiresAt: Date.now() + DIFF_CACHE_TTL_MS,
            });
            result.set(targetPath, summary);
          } catch {
            const empty: DiffSummary = { changedFilesCount: 0, insertions: 0, deletions: 0 };
            this.diffCache.set(targetPath, {
              summary: empty,
              expiresAt: Date.now() + DIFF_CACHE_TTL_MS,
            });
            result.set(targetPath, empty);
          }
        }
      });
      await Promise.all(workers);
    }

    return result;
  }

  async list(options?: {
    projectId?: string | null;
    includeDismissed?: boolean;
  }): Promise<ReviewQueueItem[]> {
    await this.ensureDismissedLoaded();

    const includeDismissed = options?.includeDismissed === true;
    const filterProjectId = options?.projectId ?? null;

    const [projects, sessions, runs] = await Promise.all([
      this.host.call("project.list", { includeArchived: true }),
      this.host.call("session.list", { projectId: filterProjectId, includeArchived: false }),
      this.host.call("issueTrigger.listRuns", { projectId: filterProjectId, limit: 200 }),
    ]);

    const projectById = new Map<string, Project>();
    for (const p of projects) {
      projectById.set(p.id, p);
    }
    const sessionById = new Map<string, Session>();
    for (const s of sessions) {
      sessionById.set(s.id, s);
    }

    // Collect all unique candidate workspace paths first and fetch workingTreeDiff with bounded concurrency + TTL cache
    const uniquePaths: string[] = [];
    for (const run of runs) {
      if (filterProjectId && run.projectId !== filterProjectId) continue;
      if (!includeDismissed && (run.status === "dismissed" || run.status === "merged")) continue;
      const session = run.sessionId ? (sessionById.get(run.sessionId) ?? null) : null;
      const project = projectById.get(run.projectId) ?? null;
      const p = run.worktreePath ?? session?.worktreePath ?? project?.rootPath ?? null;
      if (p?.trim()) uniquePaths.push(p.trim());
    }
    for (const session of sessions) {
      if (session.archived) continue;
      if (filterProjectId && session.projectId !== filterProjectId) continue;
      if (session.isScheduled) {
        const project = session.projectId ? (projectById.get(session.projectId) ?? null) : null;
        const p = session.worktreePath || project?.rootPath;
        if (p?.trim()) uniquePaths.push(p.trim());
      } else if (session.worktreePath && session.worktreeStatus !== "cleaned") {
        uniquePaths.push(session.worktreePath.trim());
      }
    }

    const diffMap = await this.prefetchDiffSummaries(uniquePaths);
    const getDiffSummary = (targetPath: string | null | undefined): DiffSummary => {
      const cleaned = targetPath?.trim();
      if (!cleaned) return { changedFilesCount: 0, insertions: 0, deletions: 0 };
      return diffMap.get(cleaned) ?? { changedFilesCount: 0, insertions: 0, deletions: 0 };
    };

    const itemsById = new Map<string, ReviewQueueItem>();
    const claimedSessionIds = new Set<string>();
    const now = Date.now();

    // 1. Highest priority: issue_trigger runs
    for (const run of runs) {
      if (filterProjectId && run.projectId !== filterProjectId) continue;
      if (run.sessionId) {
        claimedSessionIds.add(run.sessionId);
      }

      if (!includeDismissed && (run.status === "dismissed" || run.status === "merged")) {
        continue;
      }

      const itemId = encodeReviewQueueItemId(run.sessionId, run.id);
      if (!itemId || itemsById.has(itemId)) continue;

      const session = run.sessionId ? (sessionById.get(run.sessionId) ?? null) : null;
      const project = projectById.get(run.projectId) ?? null;
      const worktreePath = run.worktreePath ?? session?.worktreePath ?? null;
      const diff = getDiffSummary(worktreePath || project?.rootPath);
      const pendingApprovals = run.sessionId
        ? Boolean(this.hasPendingApprovals?.(run.sessionId))
        : false;

      itemsById.set(itemId, {
        id: itemId,
        source: "issue_trigger",
        sessionId: run.sessionId ?? "",
        projectId: run.projectId,
        projectName: project?.name ?? null,
        title: session?.title || `${run.issueKey}: ${run.issueTitle}`,
        backendId: session?.backendId ?? null,
        status: mapRunStatusToQueueStatus(run),
        triggerId: run.triggerId,
        triggerRunId: run.id,
        issueRef: session?.issueRef ?? buildIssueRefFromRun(run),
        branchName: run.branchName ?? session?.worktreeBranch ?? null,
        worktreePath,
        prUrl: run.prUrl,
        prNumber: run.prNumber,
        checksStatus: run.checksStatus,
        changedFilesCount: diff.changedFilesCount,
        insertions: diff.insertions,
        deletions: diff.deletions,
        hasPendingApprovals: pendingApprovals,
        lastError: run.lastError,
        updatedAt: Math.max(run.updatedAt, session?.updatedAt ?? 0),
      });
    }

    // 2. Second priority: scheduled sessions (not already claimed by issue_trigger)
    for (const session of sessions) {
      if (session.archived || !session.isScheduled) continue;
      if (filterProjectId && session.projectId !== filterProjectId) continue;
      if (claimedSessionIds.has(session.id) || itemsById.has(session.id)) continue;

      const isDismissed = this.dismissedIds.has(session.id);
      if (isDismissed && !includeDismissed) {
        claimedSessionIds.add(session.id);
        continue;
      }

      const project = session.projectId ? (projectById.get(session.projectId) ?? null) : null;
      const diff = getDiffSummary(session.worktreePath || project?.rootPath);
      const isRecent = now - session.updatedAt <= SCHEDULED_RECENT_WINDOW_MS;
      const pendingApprovals = Boolean(this.hasPendingApprovals?.(session.id));

      if (!isRecent && diff.changedFilesCount === 0 && !pendingApprovals) {
        continue;
      }

      claimedSessionIds.add(session.id);
      const prMeta = this.prMetaBySessionId.get(session.id) ?? null;
      const lastChecks = this.lastChecksByItemId.get(session.id);
      const checksStatus = lastChecks
        ? lastChecks.allPassed
          ? "passed"
          : lastChecks.results.length === 0
            ? "skipped"
            : "failed"
        : null;
      const status: ReviewQueueStatus = isDismissed
        ? "dismissed"
        : checksStatus === "failed"
          ? "checks_failed"
          : prMeta?.prUrl
            ? "pr_created"
            : "ready_for_review";

      itemsById.set(session.id, {
        id: session.id,
        source: "scheduled",
        sessionId: session.id,
        projectId: session.projectId,
        projectName: project?.name ?? null,
        title: session.title,
        backendId: session.backendId ?? null,
        status,
        triggerId: null,
        triggerRunId: null,
        issueRef: session.issueRef ?? null,
        branchName: session.worktreeBranch ?? null,
        worktreePath: session.worktreePath ?? null,
        prUrl: prMeta?.prUrl ?? null,
        prNumber: prMeta?.prNumber ?? null,
        checksStatus,
        changedFilesCount: diff.changedFilesCount,
        insertions: diff.insertions,
        deletions: diff.deletions,
        hasPendingApprovals: pendingApprovals,
        lastError: null,
        updatedAt: session.updatedAt,
      });
    }

    // 3. Third priority: worktree sessions (not already claimed)
    for (const session of sessions) {
      if (session.archived || !session.worktreePath) continue;
      if (filterProjectId && session.projectId !== filterProjectId) continue;
      if (claimedSessionIds.has(session.id) || itemsById.has(session.id)) continue;

      if (session.worktreeStatus === "cleaned") continue;

      const isMerged = session.worktreeStatus === "merged";
      const isDismissed = this.dismissedIds.has(session.id);
      if ((isDismissed || isMerged) && !includeDismissed) continue;

      const project = session.projectId ? (projectById.get(session.projectId) ?? null) : null;
      const diff = getDiffSummary(session.worktreePath);
      const pendingApprovals = Boolean(this.hasPendingApprovals?.(session.id));
      const prMeta = this.prMetaBySessionId.get(session.id) ?? null;
      const lastChecks = this.lastChecksByItemId.get(session.id);
      const checksStatus = lastChecks
        ? lastChecks.allPassed
          ? "passed"
          : lastChecks.results.length === 0
            ? "skipped"
            : "failed"
        : null;

      const status: ReviewQueueStatus = isMerged
        ? "merged"
        : isDismissed
          ? "dismissed"
          : checksStatus === "failed"
            ? "checks_failed"
            : prMeta?.prUrl
              ? "pr_created"
              : "ready_for_review";

      itemsById.set(session.id, {
        id: session.id,
        source: "worktree",
        sessionId: session.id,
        projectId: session.projectId,
        projectName: project?.name ?? null,
        title: session.title,
        backendId: session.backendId ?? null,
        status,
        triggerId: null,
        triggerRunId: null,
        issueRef: session.issueRef ?? null,
        branchName: session.worktreeBranch ?? null,
        worktreePath: session.worktreePath,
        prUrl: prMeta?.prUrl ?? null,
        prNumber: prMeta?.prNumber ?? null,
        checksStatus,
        changedFilesCount: diff.changedFilesCount,
        insertions: diff.insertions,
        deletions: diff.deletions,
        hasPendingApprovals: pendingApprovals,
        lastError: null,
        updatedAt: session.updatedAt,
      });
    }

    const items = Array.from(itemsById.values());
    items.sort((a, b) => {
      const weightDiff = STATUS_SORT_WEIGHT[a.status] - STATUS_SORT_WEIGHT[b.status];
      if (weightDiff !== 0) return weightDiff;
      const aSignal =
        a.source === "issue_trigger" || a.changedFilesCount > 0 || a.hasPendingApprovals ? 0 : 1;
      const bSignal =
        b.source === "issue_trigger" || b.changedFilesCount > 0 || b.hasPendingApprovals ? 0 : 1;
      if (aSignal !== bSignal) return aSignal - bSignal;
      return b.updatedAt - a.updatedAt;
    });

    return items;
  }

  async runChecks(itemId: string): Promise<{
    ok: boolean;
    result?: WorkspaceChecksRunResult;
    error?: string;
  }> {
    const ctx = await this.resolveItemContext(itemId);
    if (!ctx.targetPath) {
      return { ok: false, error: "No workspace path found for review queue item." };
    }

    try {
      const result = await this.runChecksImpl(ctx.targetPath);
      this.lastChecksByItemId.set(itemId, result);
      if (ctx.sessionId && ctx.sessionId !== itemId) {
        this.lastChecksByItemId.set(ctx.sessionId, result);
      }

      if (ctx.run) {
        const checksStatus = result.allPassed
          ? "passed"
          : result.results.length === 0
            ? "skipped"
            : "failed";
        await this.host.call("issueTrigger.updateRun", {
          id: ctx.run.id,
          checksStatus,
        });
      }

      return { ok: true, result };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      if (ctx.run) {
        await this.host
          .call("issueTrigger.updateRun", {
            id: ctx.run.id,
            checksStatus: "failed",
            lastError: error,
          })
          .catch(() => {});
      }
      return { ok: false, error };
    }
  }

  private async inferDefaultBranch(
    projectPath: string,
    excludeBranch?: string | null,
  ): Promise<string> {
    const branchInfo = await this.host
      .call("review.listBranches", { projectPath })
      .catch(() => null);
    if (branchInfo) {
      const main = branchInfo.branches.find((b) => b.name === "main" && b.name !== excludeBranch);
      if (main) return main.name;
      const master = branchInfo.branches.find(
        (b) => b.name === "master" && b.name !== excludeBranch,
      );
      if (master) return master.name;
      if (branchInfo.current && branchInfo.current !== excludeBranch) {
        return branchInfo.current;
      }
      const firstOther = branchInfo.branches.find((b) => b.name !== excludeBranch);
      if (firstOther) return firstOther.name;
    }
    return "main";
  }

  async createPr(input: {
    itemId: string;
    title?: string;
    body?: string;
    base?: string | null;
    draft?: boolean;
  }): Promise<GitCreatePrResult> {
    await this.ensureDismissedLoaded();
    const ctx = await this.resolveItemContext(input.itemId);
    if (!ctx.targetPath) {
      return { ok: false, error: "No workspace path found for review queue item." };
    }

    const title = (
      input.title?.trim() ||
      (ctx.run
        ? `${ctx.run.issueKey}: ${ctx.run.issueTitle}`
        : ctx.session?.title || "Review queue changes")
    ).slice(0, 200);

    const footer = buildPrIssueClosingFooter(ctx.issueRef);
    let body = (input.body ?? "").trim();
    if (footer && !body.includes(footer)) {
      body = body ? `${body}\n\n${footer}` : footer;
    }

    const branchInfo = await this.host
      .call("review.listBranches", { projectPath: ctx.targetPath })
      .catch(() => null);
    const originUrl = branchInfo?.originUrl ?? null;
    const currentBranch = ctx.branchName ?? branchInfo?.current ?? null;

    const prResult = await this.createPrImpl({
      projectPath: ctx.targetPath,
      title,
      body,
      base: input.base ?? ctx.baseBranch ?? null,
      draft: input.draft ?? false,
      originUrl,
      currentBranch,
    });

    if (prResult.ok) {
      const prUrl = prResult.url ?? prResult.fallbackCompareUrl ?? null;
      let prNumber = extractPrNumberFromUrl(prResult.url);
      if (prNumber === null && prUrl) {
        try {
          const status = await this.getPrStatusImpl({
            projectPath: ctx.targetPath,
            originUrl,
            currentBranch,
            baseBranch: input.base ?? ctx.baseBranch ?? null,
          });
          prNumber = status.pr?.number ?? null;
        } catch {
          // Optional PR number enrichment
        }
      }

      if (ctx.run) {
        await this.host.call("issueTrigger.updateRun", {
          id: ctx.run.id,
          status: "pr_created",
          prUrl,
          prNumber,
          lastError: null,
        });
      } else {
        const key = ctx.sessionId ?? input.itemId;
        this.prMetaBySessionId.set(key, {
          prUrl,
          prNumber,
          updatedAt: Date.now(),
        });
        await this.persistPrMeta();
      }
    }

    return prResult;
  }

  async mergeWorktree(input: {
    itemId: string;
    previewOnly?: boolean;
  }): Promise<WorktreeMergeResult> {
    const ctx = await this.resolveItemContext(input.itemId);
    if (!ctx.project?.rootPath || !ctx.worktreePath || !ctx.branchName) {
      return {
        ok: false,
        previewOnly: Boolean(input.previewOnly),
        conflicted: false,
        conflictFiles: [],
        commits: [],
        changedFiles: [],
        ahead: 0,
        behind: 0,
        mainDirty: false,
        mainBranch: ctx.baseBranch,
        message: "Review item does not have an associated Git worktree.",
      };
    }

    const baseBranch =
      ctx.baseBranch?.trim() ||
      (await this.inferDefaultBranch(ctx.project.rootPath, ctx.branchName));

    const result = await this.host.call("worktree.merge", {
      projectPath: ctx.project.rootPath,
      worktreePath: ctx.worktreePath,
      branch: ctx.branchName,
      baseBranch,
      previewOnly: input.previewOnly ?? false,
      sessionId: ctx.sessionId,
    });

    if (!input.previewOnly && result.ok && !result.conflicted && ctx.run) {
      await this.host.call("issueTrigger.updateRun", {
        id: ctx.run.id,
        status: "merged",
      });
    }

    return result;
  }

  async fixChecksWithAi(itemId: string): Promise<{
    ok: boolean;
    sessionId?: string;
    turnId?: string;
    error?: string;
  }> {
    const ctx = await this.resolveItemContext(itemId);
    if (!ctx.sessionId) {
      return { ok: false, error: "Review item has no associated session." };
    }

    let checksResult =
      this.lastChecksByItemId.get(itemId) ?? this.lastChecksByItemId.get(ctx.sessionId);
    if (!checksResult || checksResult.allPassed) {
      const fresh = await this.runChecks(itemId);
      if (!fresh.ok || !fresh.result) {
        return {
          ok: false,
          sessionId: ctx.sessionId,
          error: fresh.error ?? "Failed to run workspace checks.",
        };
      }
      checksResult = fresh.result;
    }

    const prompt = formatCheckFailurePrompt(checksResult.results);
    if (!prompt) {
      return {
        ok: false,
        sessionId: ctx.sessionId,
        error: "No failing checks found to fix.",
      };
    }

    try {
      const sent = await this.sendPromptToSession(ctx.sessionId, prompt);
      return {
        ok: true,
        sessionId: ctx.sessionId,
        turnId: sent.turnId,
      };
    } catch (err) {
      return {
        ok: false,
        sessionId: ctx.sessionId,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async dismiss(itemId: string): Promise<{ ok: boolean }> {
    await this.ensureDismissedLoaded();
    const ctx = await this.resolveItemContext(itemId);

    if (ctx.run) {
      await this.host.call("issueTrigger.updateRun", {
        id: ctx.run.id,
        status: "dismissed",
      });
      return { ok: true };
    }

    this.dismissedIds.add(itemId);
    if (ctx.sessionId) {
      this.dismissedIds.add(ctx.sessionId);
    }
    await this.persistDismissedIds();
    return { ok: true };
  }
}
