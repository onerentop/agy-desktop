import type {
  IssueTriggerRun,
  ReviewQueueItem,
  ReviewQueueSource,
  ReviewQueueStatus,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Inbox,
  Loader2,
  XCircle,
  Zap,
} from "lucide-react";

export function SourceBadge({ source }: { source: ReviewQueueSource }) {
  if (source === "issue_trigger") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
        <Zap className="h-3 w-3 text-[var(--status-warning)]" />
        <span>Issue 自动任务</span>
      </span>
    );
  }
  if (source === "scheduled") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
        <CalendarClock className="h-3 w-3 text-[var(--status-running)]" />
        <span>定时任务</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
      <GitBranch className="h-3 w-3 text-[var(--text-muted)]" />
      <span>Worktree</span>
    </span>
  );
}

export function QueueStatusBadge({ status }: { status: ReviewQueueStatus }) {
  switch (status) {
    case "running":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-running)]">
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>运行中</span>
        </span>
      );
    case "ready_for_review":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)]">
          <Inbox className="h-3 w-3" />
          <span>待审阅</span>
        </span>
      );
    case "pr_created":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
          <GitPullRequest className="h-3 w-3" />
          <span>已建 PR</span>
        </span>
      );
    case "checks_failed":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-error)]">
          <AlertTriangle className="h-3 w-3" />
          <span>检查失败</span>
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-error)]">
          <XCircle className="h-3 w-3" />
          <span>执行失败</span>
        </span>
      );
    case "merged":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
          <GitMerge className="h-3 w-3" />
          <span>已合并</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-muted)]">
          <span>已驳回</span>
        </span>
      );
  }
}

export function ChecksStatusBadge({
  status,
}: {
  status: ReviewQueueItem["checksStatus"] | IssueTriggerRun["checksStatus"];
}) {
  if (!status) return null;
  if (status === "passed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--status-success)]/12 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
        <CheckCircle2 className="h-3 w-3" />
        <span>Checks 通过</span>
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--status-error)]/12 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-error)]">
        <XCircle className="h-3 w-3" />
        <span>Checks 失败</span>
      </span>
    );
  }
  if (status === "running") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--status-running)]/12 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-running)]">
        <Loader2 className="h-3 w-3 animate-spin" />
        <span>Checks 运行中</span>
      </span>
    );
  }
  if (status === "pending") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)]">
        <Clock className="h-3 w-3" />
        <span>Checks 待运行</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)]">
      <span>Checks 已跳过</span>
    </span>
  );
}
