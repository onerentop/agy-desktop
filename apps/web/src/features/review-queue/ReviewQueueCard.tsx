import type { ReviewQueueItem } from "@agy-desktop/shared";
import {
  Bot,
  ExternalLink,
  FileDiff,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Loader2,
  Play,
  ShieldCheck,
  Wand2,
  X,
} from "lucide-react";
import { ChecksStatusBadge, QueueStatusBadge, SourceBadge } from "./ReviewQueueBadges.tsx";
import type { ToastFn } from "./reviewQueueUtils.ts";
import { formatRelativeTime, openExternal } from "./reviewQueueUtils.ts";

export interface ReviewQueueCardProps {
  item: ReviewQueueItem;
  backendLabel: string;
  busyActionKey: string | null;
  showToast: ToastFn;
  onOpenSession: (sessionId: string) => void;
  onInspectDiff: (sessionId: string) => void;
  onRunChecks: (item: ReviewQueueItem) => void;
  onCreatePr: (item: ReviewQueueItem, draft: boolean) => void;
  onMergeWorktree: (item: ReviewQueueItem) => void;
  onFixChecksWithAi: (item: ReviewQueueItem) => void;
  onDismiss: (item: ReviewQueueItem) => void;
}

export function ReviewQueueCard({
  item,
  backendLabel,
  busyActionKey,
  showToast,
  onOpenSession,
  onInspectDiff,
  onRunChecks,
  onCreatePr,
  onMergeWorktree,
  onFixChecksWithAi,
  onDismiss,
}: ReviewQueueCardProps) {
  const isChecksFailed = item.status === "checks_failed" || item.checksStatus === "failed";
  const showBackendBadge = Boolean(item.backendId) && item.backendId !== "antigravity";
  const issueKey =
    item.issueRef?.key ?? (item.issueRef?.number ? `#${item.issueRef.number}` : null);
  const isItemBusy = busyActionKey?.endsWith(`:${item.id}`) ?? false;

  return (
    <div
      className={`rounded-xl border bg-[var(--ds-tile)] p-4 transition-colors ${
        isChecksFailed
          ? "border-[var(--status-error)]/40"
          : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
      }`}
    >
      {/* Row 1: Badges + Title + Timestamp */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <SourceBadge source={item.source} />
          <QueueStatusBadge status={item.status} />
          <ChecksStatusBadge status={item.checksStatus} />
          {showBackendBadge && (
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
              <Bot className="h-3 w-3" />
              <span>{backendLabel}</span>
            </span>
          )}
          {item.hasPendingApprovals && (
            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--status-warning)]/15 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)]">
              <ShieldCheck className="h-3 w-3" />
              <span>等待审批</span>
            </span>
          )}
        </div>
        <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
          {formatRelativeTime(item.updatedAt)}
        </span>
      </div>

      {/* Row 2: Title & Issue Link */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!item.sessionId}
          onClick={() => onOpenSession(item.sessionId)}
          className="truncate text-left text-sm font-medium text-[var(--text-primary)] hover:underline disabled:cursor-not-allowed disabled:opacity-60 disabled:no-underline"
        >
          {item.title}
        </button>
        {item.issueRef && issueKey && (
          <button
            type="button"
            onClick={() => {
              if (item.issueRef?.url) openExternal(item.issueRef.url, showToast);
            }}
            title={item.issueRef.title}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <span>{issueKey}</span>
            <ExternalLink className="h-3 w-3" />
          </button>
        )}
        {item.prUrl && (
          <button
            type="button"
            onClick={() => {
              if (item.prUrl) openExternal(item.prUrl, showToast);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--status-success)]/30 bg-[var(--status-success)]/10 px-2 py-0.5 font-mono text-[11px] text-[var(--status-success)] hover:opacity-90"
          >
            <GitPullRequest className="h-3 w-3" />
            <span>{item.prNumber ? `PR #${item.prNumber}` : "查看 PR"}</span>
            <ExternalLink className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Row 3: Meta (Project + Branch + Diff Stats) */}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--text-secondary)]">
        {item.projectName && (
          <span className="truncate font-medium text-[var(--text-secondary)]">
            {item.projectName}
          </span>
        )}
        {item.branchName && (
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--text-muted)]">
            <GitBranch className="h-3 w-3" />
            <span>{item.branchName}</span>
          </span>
        )}
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
          <span className="text-[var(--status-success)]">+{item.insertions}</span>
          <span className="text-[var(--text-muted)]">/</span>
          <span className="text-[var(--status-error)]">-{item.deletions}</span>
          <span className="text-[var(--text-muted)]">· {item.changedFilesCount} files</span>
        </span>
      </div>

      {/* Row 4: Error Summary */}
      {item.lastError && (
        <div className="mt-2.5 rounded-lg border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-3 py-2 text-[11.5px] leading-relaxed text-[var(--status-error)]">
          {item.lastError}
        </div>
      )}

      {/* Row 5: Quick Actions */}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)]/70 pt-3">
        <button
          type="button"
          disabled={!item.sessionId}
          onClick={() => onInspectDiff(item.sessionId)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
        >
          <FileDiff className="h-3.5 w-3.5" />
          <span>查看 Diff</span>
        </button>

        <button
          type="button"
          disabled={isItemBusy}
          onClick={() => onRunChecks(item)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
        >
          {busyActionKey === `checks:${item.id}` ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
          <span>跑检查</span>
        </button>

        {!item.prUrl && (
          <>
            <button
              type="button"
              disabled={isItemBusy}
              onClick={() => onCreatePr(item, false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              {busyActionKey === `pr:ready:${item.id}` ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitPullRequest className="h-3.5 w-3.5" />
              )}
              <span>创建 PR</span>
            </button>
            <button
              type="button"
              disabled={isItemBusy}
              onClick={() => onCreatePr(item, true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              {busyActionKey === `pr:draft:${item.id}` ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitPullRequest className="h-3.5 w-3.5" />
              )}
              <span>Draft PR</span>
            </button>
          </>
        )}

        {item.worktreePath && item.status !== "merged" && (
          <button
            type="button"
            disabled={isItemBusy}
            onClick={() => onMergeWorktree(item)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            {busyActionKey === `merge:${item.id}` ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <GitMerge className="h-3.5 w-3.5" />
            )}
            <span>合并分支</span>
          </button>
        )}

        {isChecksFailed && (
          <button
            type="button"
            disabled={isItemBusy}
            onClick={() => onFixChecksWithAi(item)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--status-error)] px-2.5 py-1.5 text-xs font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            {busyActionKey === `fix:${item.id}` ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Wand2 className="h-3.5 w-3.5" />
            )}
            <span>AI 修检查</span>
          </button>
        )}

        <div className="flex-1" />

        <button
          type="button"
          disabled={isItemBusy}
          onClick={() => onDismiss(item)}
          className="inline-flex items-center gap-1 rounded-lg border border-transparent px-2 py-1.5 text-xs text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
        >
          {busyActionKey === `dismiss:${item.id}` ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <X className="h-3.5 w-3.5" />
          )}
          <span>驳回</span>
        </button>
      </div>
    </div>
  );
}
