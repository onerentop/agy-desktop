import type {
  GitCreatePrResult,
  IssueTrackerProvider,
  IssueTrigger,
  IssueTriggerRun,
  Session,
  SessionIssueRef,
  TrackedIssueItem,
  WorkspaceChecksRunResult,
} from "@agy-desktop/shared";
import type { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import { createGitPullRequest, runWorkspaceChecks } from "./gitDeliveryService.ts";
import type { RustHostClient } from "./hostClient.ts";
import {
  buildIssueBootstrapPrompt,
  buildPrIssueClosingFooter,
  type IssueTrackerService,
  sanitizeExternalIssueText,
} from "./issueTrackerService.ts";

const DEFAULT_POLL_TICK_MS = 30_000;
const CLOSED_STATE_NAMES = new Set(["closed", "completed", "done", "canceled", "cancelled"]);

export type IssueTriggerHostClient = Pick<RustHostClient, "call">;

export interface IssueTriggerNotification {
  kind: "info" | "success" | "warning" | "error";
  title: string;
  body: string;
  sessionId?: string;
}

export interface StartIssueWorktreeSessionInput {
  projectId: string;
  projectPath: string;
  issue: TrackedIssueItem;
  backendId?: string | null;
  modelId?: string | null;
  promptTemplate?: string | null;
  createWorktree: true;
  autoSendPrompt?: boolean;
}

export interface StartIssueWorktreeSessionResult {
  session: Session;
  worktreeCreated: boolean;
  promptText?: string;
}

export interface IssueTriggerServiceOptions {
  host: IssueTriggerHostClient;
  issueTracker: Pick<IssueTrackerService, "listIssues">;
  startIssueWorktreeSession: (
    input: StartIssueWorktreeSessionInput,
  ) => Promise<StartIssueWorktreeSessionResult>;
  sendPromptToSession?: (sessionId: string, prompt: string) => Promise<{ turnId?: string }>;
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
  onNotify?: (input: IssueTriggerNotification) => void;
  logger?: DiagnosticsLogger;
  pollTickMs?: number;
}

export interface PollTriggerNowResult {
  ok: boolean;
  triggeredCount: number;
  runs: IssueTriggerRun[];
  error?: string;
}

export function extractPrNumberFromUrl(url: string | null | undefined): number | null {
  if (!url) return null;
  const match = /\/(?:pull|merge_requests)\/(\d+)(?:[/?#]|$)/i.exec(url);
  if (!match?.[1]) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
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

/**
 * Pure filter predicate for issue trigger rules (case-insensitive).
 */
export function matchesIssueTriggerFilters(
  issue: TrackedIssueItem,
  trigger: Pick<IssueTrigger, "labelFilter" | "assigneeFilter" | "stateFilter">,
): boolean {
  const stateFilter = trigger.stateFilter ?? "open";
  if (stateFilter !== "all") {
    const normalizedState = (issue.state ?? "").trim().toLowerCase();
    const isClosed = CLOSED_STATE_NAMES.has(normalizedState);
    if (stateFilter === "open" && isClosed) return false;
    if (stateFilter === "closed" && !isClosed) return false;
  }

  const requiredLabels = (trigger.labelFilter ?? [])
    .map((label) => label.trim().toLowerCase())
    .filter(Boolean);
  if (requiredLabels.length > 0) {
    const issueLabels = new Set(
      (issue.labels ?? []).map((label) => label.trim().toLowerCase()).filter(Boolean),
    );
    const hasAnyLabel = requiredLabels.some((label) => issueLabels.has(label));
    if (!hasAnyLabel) return false;
  }

  const assigneeFilter = trigger.assigneeFilter?.trim().replace(/^@+/, "").toLowerCase() ?? "";
  if (assigneeFilter) {
    const normalizedAssignees = (issue.assignees ?? [])
      .map((a) => a.trim().replace(/^@+/, "").toLowerCase())
      .filter(Boolean);
    if (normalizedAssignees.length > 0) {
      if (!normalizedAssignees.includes(assigneeFilter)) {
        return false;
      }
    } else {
      const normalizedAuthor = (issue.author ?? "").trim().replace(/^@+/, "").toLowerCase();
      if (normalizedAuthor !== assigneeFilter) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Builds the prompt for a triggered issue while preserving `<issue_context>` prompt-injection
 * isolation boundaries around untrusted external issue content.
 */
export function buildTriggeredIssuePrompt(
  issue: TrackedIssueItem,
  promptTemplate?: string | null,
): string {
  const basePrompt = buildIssueBootstrapPrompt(issue);
  const template = promptTemplate?.trim();
  if (!template) {
    return basePrompt;
  }
  const safeTemplate = sanitizeExternalIssueText(template, 4_000);
  return [
    basePrompt,
    "",
    "附加触发规则指令（由工作区触发器配置，优先级高于外部工单描述）：",
    safeTemplate,
  ].join("\n");
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("ISSUE_TRIGGER_RUN_DUPLICATE:") ||
    /unique|constraint|already exists|duplicate/i.test(msg)
  );
}

export class IssueTriggerService {
  private readonly host: IssueTriggerHostClient;
  private readonly issueTracker: Pick<IssueTrackerService, "listIssues">;
  private readonly startIssueWorktreeSession: IssueTriggerServiceOptions["startIssueWorktreeSession"];
  private readonly sendPromptToSession?: IssueTriggerServiceOptions["sendPromptToSession"];
  private readonly runChecksImpl: NonNullable<IssueTriggerServiceOptions["runWorkspaceChecks"]>;
  private readonly createPrImpl: NonNullable<IssueTriggerServiceOptions["createPullRequest"]>;
  private readonly onNotify?: IssueTriggerServiceOptions["onNotify"];
  private readonly logger?: DiagnosticsLogger;
  private readonly pollTickMs: number;
  private readonly pollingTriggerIds = new Set<string>();
  private readonly processingRunIds = new Set<string>();
  private ticking = false;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: IssueTriggerServiceOptions) {
    this.host = options.host;
    this.issueTracker = options.issueTracker;
    this.startIssueWorktreeSession = options.startIssueWorktreeSession;
    this.sendPromptToSession = options.sendPromptToSession;
    this.runChecksImpl = options.runWorkspaceChecks ?? runWorkspaceChecks;
    this.createPrImpl = options.createPullRequest ?? createGitPullRequest;
    this.onNotify = options.onNotify;
    this.logger = options.logger;
    this.pollTickMs = Math.max(1_000, options.pollTickMs ?? DEFAULT_POLL_TICK_MS);
  }

  start(): void {
    if (this.timer) return;
    this.stopped = false;
    void this.host
      .call("issueTrigger.interruptStaleRunning", {})
      .then((res) => {
        if (res.interruptedCount > 0) {
          this.logger?.log(
            "issue-trigger",
            "warn",
            `Interrupted ${res.interruptedCount} stale running issue trigger run(s) on startup.`,
          );
        }
      })
      .catch((err) => {
        this.logger?.log(
          "issue-trigger",
          "warn",
          `Failed to interrupt stale issue trigger runs on startup: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollTickMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.ticking || this.stopped) return;
    this.ticking = true;
    try {
      const triggers = await this.host.call("issueTrigger.list", {});
      if (this.stopped) return;
      const now = Date.now();
      for (const trigger of triggers) {
        if (this.stopped) break;
        if (!trigger.enabled) continue;
        if (this.pollingTriggerIds.has(trigger.id)) continue;
        const intervalMs = Math.max(30, trigger.pollIntervalSeconds) * 1000;
        const due = trigger.lastPolledAt === null || now - trigger.lastPolledAt >= intervalMs;
        if (!due) continue;
        void this.pollTriggerNow(trigger.id);
      }
    } catch (err) {
      this.logger?.log(
        "issue-trigger",
        "warn",
        `Background issue trigger tick failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.ticking = false;
    }
  }

  async listTriggers(projectId?: string | null): Promise<IssueTrigger[]> {
    return await this.host.call("issueTrigger.list", { projectId: projectId ?? null });
  }

  async createTrigger(input: {
    projectId: string;
    name: string;
    provider: IssueTrackerProvider;
    enabled?: boolean;
    labelFilter?: string[];
    assigneeFilter?: string | null;
    stateFilter?: "open" | "closed" | "all";
    pollIntervalSeconds?: number;
    maxConcurrentRuns?: number;
    backendId?: string | null;
    modelId?: string | null;
    autoRunChecks?: boolean;
    autoCreateDraftPr?: boolean;
    promptTemplate?: string | null;
  }): Promise<IssueTrigger> {
    if (!input.projectId.trim()) {
      throw new Error("Project ID is required.");
    }
    if (!input.name.trim()) {
      throw new Error("Trigger name is required.");
    }
    return await this.host.call("issueTrigger.create", input);
  }

  async updateTrigger(input: {
    id: string;
    name?: string;
    enabled?: boolean;
    labelFilter?: string[];
    assigneeFilter?: string | null;
    stateFilter?: "open" | "closed" | "all";
    pollIntervalSeconds?: number;
    maxConcurrentRuns?: number;
    backendId?: string | null;
    modelId?: string | null;
    autoRunChecks?: boolean;
    autoCreateDraftPr?: boolean;
    promptTemplate?: string | null;
  }): Promise<IssueTrigger> {
    const updated = await this.host.call("issueTrigger.update", input);
    if (!updated) {
      throw new Error(`Issue trigger not found: ${input.id}`);
    }
    return updated;
  }

  async removeTrigger(id: string): Promise<{ ok: boolean }> {
    return await this.host.call("issueTrigger.delete", { id });
  }

  async listRuns(triggerId?: string | null, limit?: number): Promise<IssueTriggerRun[]> {
    return await this.host.call("issueTrigger.listRuns", {
      triggerId: triggerId ?? null,
      ...(typeof limit === "number" ? { limit } : {}),
    });
  }

  async pollTriggerNow(triggerId: string): Promise<PollTriggerNowResult> {
    if (this.pollingTriggerIds.has(triggerId)) {
      return {
        ok: false,
        triggeredCount: 0,
        runs: [],
        error: "Trigger is already polling.",
      };
    }

    this.pollingTriggerIds.add(triggerId);
    try {
      const trigger = await this.host.call("issueTrigger.get", { id: triggerId });
      if (!trigger) {
        return {
          ok: false,
          triggeredCount: 0,
          runs: [],
          error: `Issue trigger not found: ${triggerId}`,
        };
      }

      const projects = await this.host.call("project.list", { includeArchived: true });
      const project = projects.find((p) => p.id === trigger.projectId);
      if (!project) {
        return {
          ok: false,
          triggeredCount: 0,
          runs: [],
          error: `Project not found: ${trigger.projectId}`,
        };
      }

      const listed = await this.issueTracker.listIssues({
        projectPath: project.rootPath,
        provider: trigger.provider,
        state: trigger.stateFilter,
        limit: 30,
      });

      if (listed.error && listed.items.length === 0) {
        await this.host
          .call("issueTrigger.markPolled", { id: trigger.id, polledAt: Date.now() })
          .catch(() => {});
        return {
          ok: false,
          triggeredCount: 0,
          runs: [],
          error: listed.error,
        };
      }

      const { count: activeRunningCount } = await this.host.call("issueTrigger.countRunning", {
        triggerId: trigger.id,
      });
      const remainingBudget = Math.max(0, trigger.maxConcurrentRuns - activeRunningCount);

      const seenInBatch = new Set<string>();
      const candidates: TrackedIssueItem[] = [];
      if (remainingBudget > 0) {
        for (const issue of listed.items) {
          if (candidates.length >= remainingBudget) break;
          const normalizedKey = issue.key.trim().toLowerCase();
          if (!normalizedKey || seenInBatch.has(normalizedKey)) continue;
          if (!matchesIssueTriggerFilters(issue, trigger)) continue;
          seenInBatch.add(normalizedKey);
          const { exists } = await this.host.call("issueTrigger.hasIssue", {
            triggerId: trigger.id,
            provider: trigger.provider,
            issueKey: issue.key,
          });
          if (exists) continue;
          candidates.push(issue);
        }
      }

      const triggeredRuns: IssueTriggerRun[] = [];

      for (const issue of candidates) {
        let createdRun: IssueTriggerRun;
        try {
          createdRun = await this.host.call("issueTrigger.createRun", {
            triggerId: trigger.id,
            projectId: project.id,
            provider: trigger.provider,
            issueKey: issue.key,
            issueTitle: issue.title,
            issueUrl: issue.url,
            status: "running",
          });
        } catch (err) {
          if (isUniqueConstraintError(err)) {
            continue;
          }
          throw err;
        }

        try {
          const started = await this.startIssueWorktreeSession({
            projectId: project.id,
            projectPath: project.rootPath,
            issue,
            backendId: trigger.backendId,
            modelId: trigger.modelId,
            promptTemplate: trigger.promptTemplate,
            createWorktree: true,
            autoSendPrompt: false,
          });
          const updated =
            (await this.host.call("issueTrigger.updateRun", {
              id: createdRun.id,
              sessionId: started.session.id,
              worktreePath: started.session.worktreePath ?? null,
              branchName: started.session.worktreeBranch ?? null,
            })) ?? {
              ...createdRun,
              sessionId: started.session.id,
              worktreePath: started.session.worktreePath ?? null,
              branchName: started.session.worktreeBranch ?? null,
            };

          if (this.sendPromptToSession) {
            const promptText =
              started.promptText ?? buildTriggeredIssuePrompt(issue, trigger.promptTemplate);
            await this.sendPromptToSession(started.session.id, promptText);
          }

          triggeredRuns.push(updated);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const failed = await this.host
            .call("issueTrigger.updateRun", {
              id: createdRun.id,
              status: "failed",
              lastError: message,
            })
            .catch(() => null);
          triggeredRuns.push(failed ?? { ...createdRun, status: "failed", lastError: message });
        }
      }

      await this.host.call("issueTrigger.markPolled", {
        id: trigger.id,
        polledAt: Date.now(),
      });

      return {
        ok: true,
        triggeredCount: triggeredRuns.length,
        runs: triggeredRuns,
      };
    } catch (err) {
      return {
        ok: false,
        triggeredCount: 0,
        runs: [],
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      this.pollingTriggerIds.delete(triggerId);
    }
  }

  async retryRun(runId: string): Promise<{
    ok: boolean;
    run?: IssueTriggerRun | null;
    error?: string;
  }> {
    const existing = await this.host.call("issueTrigger.getRun", { id: runId });
    if (!existing) {
      return { ok: false, error: `Issue trigger run not found: ${runId}` };
    }
    if (existing.status !== "failed") {
      return {
        ok: false,
        run: existing,
        error: `Only failed runs can be retried (current status: ${existing.status}).`,
      };
    }

    const trigger = await this.host.call("issueTrigger.get", { id: existing.triggerId });
    if (!trigger) {
      return { ok: false, run: existing, error: `Issue trigger not found: ${existing.triggerId}` };
    }

    const projects = await this.host.call("project.list", { includeArchived: true });
    const project = projects.find((p) => p.id === existing.projectId);
    if (!project) {
      return { ok: false, run: existing, error: `Project not found: ${existing.projectId}` };
    }

    const retried = await this.host.call("issueTrigger.retryRun", { id: runId });
    if (!retried) {
      return { ok: false, error: `Failed to retry run: ${runId}` };
    }

    const numMatch =
      existing.provider === "github" ? /^#?(\d+)$/.exec(existing.issueKey.trim()) : null;
    const issueNumber = numMatch?.[1] ? Number.parseInt(numMatch[1], 10) : undefined;
    const issue: TrackedIssueItem = {
      provider: existing.provider,
      id:
        existing.provider === "github" && issueNumber !== undefined
          ? `gh-${issueNumber}`
          : existing.issueKey,
      ...(issueNumber !== undefined ? { number: issueNumber } : {}),
      key: existing.issueKey,
      title: existing.issueTitle,
      body: "",
      state: "open",
      url: existing.issueUrl,
      labels: [],
      assignees: [],
      author: null,
      updatedAt: null,
    };

    try {
      const started = await this.startIssueWorktreeSession({
        projectId: project.id,
        projectPath: project.rootPath,
        issue,
        backendId: trigger.backendId,
        modelId: trigger.modelId,
        promptTemplate: trigger.promptTemplate,
        createWorktree: true,
        autoSendPrompt: false,
      });
      const updated =
        (await this.host.call("issueTrigger.updateRun", {
          id: retried.id,
          sessionId: started.session.id,
          worktreePath: started.session.worktreePath ?? null,
          branchName: started.session.worktreeBranch ?? null,
          lastError: null,
        })) ?? {
          ...retried,
          sessionId: started.session.id,
          worktreePath: started.session.worktreePath ?? null,
          branchName: started.session.worktreeBranch ?? null,
        };

      if (this.sendPromptToSession) {
        const promptText =
          started.promptText ?? buildTriggeredIssuePrompt(issue, trigger.promptTemplate);
        await this.sendPromptToSession(started.session.id, promptText);
      }

      return { ok: true, run: updated };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failed = await this.host
        .call("issueTrigger.updateRun", {
          id: retried.id,
          status: "failed",
          lastError: message,
        })
        .catch(() => null);
      return {
        ok: false,
        run: failed ?? { ...retried, status: "failed", lastError: message },
        error: message,
      };
    }
  }

  async handleSessionTurnFinished(event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "failed" | "cancelled";
  }): Promise<IssueTriggerRun | null> {
    const run = await this.host.call("issueTrigger.findRunBySession", {
      sessionId: event.sessionId,
    });
    if (run?.status !== "running") {
      return null;
    }

    if (this.processingRunIds.has(run.id)) {
      return null;
    }
    this.processingRunIds.add(run.id);
    try {
      if (event.status === "failed" || event.status === "cancelled") {
        const errorMessage =
          event.status === "cancelled" ? "Session turn was cancelled." : "Session turn failed.";
        const failedRun = (await this.host.call("issueTrigger.updateRun", {
          id: run.id,
          status: "failed",
          lastError: errorMessage,
        })) ?? { ...run, status: "failed" as const, lastError: errorMessage };

        this.onNotify?.({
          kind: "warning",
          title: `工单自动执行失败 (${run.issueKey})`,
          body: `${run.issueTitle}：${errorMessage}`,
          sessionId: event.sessionId,
        });
        return failedRun;
      }

      let currentRun = (await this.host.call("issueTrigger.updateRun", {
        id: run.id,
        status: "ready_for_review",
      })) ?? { ...run, status: "ready_for_review" as const };

      const trigger = await this.host.call("issueTrigger.get", { id: run.triggerId });
      let targetPath = currentRun.worktreePath?.trim() || "";
      if (!targetPath) {
        const projects = await this.host
          .call("project.list", { includeArchived: true })
          .catch(() => []);
        const project = projects.find((p) => p.id === currentRun.projectId);
        targetPath = project?.rootPath?.trim() || "";
      }

      let checksStatus = currentRun.checksStatus;

      if (trigger?.autoRunChecks && targetPath) {
        try {
          const checkResult = await this.runChecksImpl(targetPath);
          checksStatus = checkResult.allPassed
            ? "passed"
            : checkResult.results.length === 0
              ? "skipped"
              : "failed";
          currentRun = (await this.host.call("issueTrigger.updateRun", {
            id: currentRun.id,
            checksStatus,
          })) ?? { ...currentRun, checksStatus };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          checksStatus = "failed";
          currentRun = (await this.host.call("issueTrigger.updateRun", {
            id: currentRun.id,
            checksStatus: "failed",
            lastError: message,
          })) ?? { ...currentRun, checksStatus: "failed", lastError: message };
        }
      }

      // Re-verify latest run status from DB before auto-creating a draft PR (user may have dismissed/merged while checks ran)
      const latestRun = await this.host
        .call("issueTrigger.getRun", { id: currentRun.id })
        .catch(() => null);
      if (latestRun) {
        currentRun = latestRun;
      }

      const checksAllowAutoPr =
        !trigger?.autoRunChecks || checksStatus === "passed" || checksStatus === "skipped";

      if (
        trigger?.autoCreateDraftPr &&
        checksAllowAutoPr &&
        targetPath &&
        currentRun.status === "ready_for_review"
      ) {
        const issueRef = buildIssueRefFromRun(currentRun);
        const footer = buildPrIssueClosingFooter(issueRef);
        const title = `${currentRun.issueKey}: ${currentRun.issueTitle}`.slice(0, 200);
        const bodyParts = [
          `Automated draft PR generated for ${currentRun.issueKey} (${currentRun.issueTitle}).`,
        ];
        if (footer) {
          bodyParts.push("", footer);
        }
        try {
          const branchInfo = await this.host
            .call("review.listBranches", { projectPath: targetPath })
            .catch(() => null);
          const originUrl = branchInfo?.originUrl ?? null;
          const activeBranch = currentRun.branchName ?? branchInfo?.current ?? null;
          const inferredBase =
            branchInfo?.branches.find((b) => b.name === "main" && b.name !== activeBranch)?.name ??
            branchInfo?.branches.find((b) => b.name === "master" && b.name !== activeBranch)
              ?.name ??
            null;

          let pushFailedError: string | null = null;
          if (originUrl && activeBranch) {
            const branchEntry = branchInfo?.branches.find((b) => b.name === activeBranch);
            const needsPush = !branchEntry || !branchEntry.upstream || branchEntry.ahead > 0;
            if (needsPush) {
              const pushRes = await this.host.call("review.pushBranch", {
                projectPath: targetPath,
                branch: activeBranch,
              });
              if (!pushRes.ok) {
                pushFailedError = pushRes.error || "Failed to push branch before creating draft PR.";
              }
            }
          }

          if (pushFailedError) {
            currentRun = (await this.host.call("issueTrigger.updateRun", {
              id: currentRun.id,
              lastError: pushFailedError,
            })) ?? { ...currentRun, lastError: pushFailedError };
          } else {
            const prResult = await this.createPrImpl({
              projectPath: targetPath,
              title,
              body: bodyParts.join("\n"),
              base: inferredBase,
              draft: true,
              originUrl,
              currentBranch: activeBranch,
            });
            if (prResult.ok) {
              const prUrl = prResult.url ?? prResult.fallbackCompareUrl ?? null;
              const prNumber = extractPrNumberFromUrl(prResult.url);
              currentRun = (await this.host.call("issueTrigger.updateRun", {
                id: currentRun.id,
                status: "pr_created",
                prUrl,
                prNumber,
                lastError: null,
              })) ?? { ...currentRun, status: "pr_created" as const, prUrl, prNumber };
            } else {
              const errorMessage = prResult.error ?? "Failed to create draft PR.";
              currentRun = (await this.host.call("issueTrigger.updateRun", {
                id: currentRun.id,
                lastError: errorMessage,
              })) ?? { ...currentRun, lastError: errorMessage };
            }
          }
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          currentRun = (await this.host.call("issueTrigger.updateRun", {
            id: currentRun.id,
            lastError: errorMessage,
          })) ?? { ...currentRun, lastError: errorMessage };
        }
      }

      this.onNotify?.({
        kind: checksStatus === "failed" ? "warning" : "success",
        title:
          currentRun.status === "pr_created"
            ? `已创建 Draft PR (${currentRun.issueKey})`
            : `工单已进入审阅队列 (${currentRun.issueKey})`,
        body:
          checksStatus === "failed"
            ? `${currentRun.issueTitle} 已完成执行，但本地检查未通过，请进入审阅队列查看。`
            : `${currentRun.issueTitle} 已准备就绪，请进入审阅队列审阅。`,
        sessionId: event.sessionId,
      });

      return currentRun;
    } finally {
      this.processingRunIds.delete(run.id);
    }
  }
}
