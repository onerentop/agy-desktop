import type { IssueTrigger, IssueTriggerRun } from "@agy-desktop/shared";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitPullRequest,
  Loader2,
  Pencil,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { ChecksStatusBadge } from "./ReviewQueueBadges.tsx";
import type { ToastFn, TriggerPollFeedback } from "./reviewQueueUtils.ts";
import { formatRelativeTime, openExternal } from "./reviewQueueUtils.ts";

export interface IssueTriggerCardProps {
  trigger: IssueTrigger;
  projectName: string;
  backendLabel: string;
  isBusy: boolean;
  isConfirmDelete: boolean;
  pollFeedback: TriggerPollFeedback | undefined;
  runsExpanded: boolean;
  runs: IssueTriggerRun[];
  runsLoading: boolean;
  retryingRunId: string | null;
  showToast: ToastFn;
  onToggleEnabled: (trigger: IssueTrigger) => void;
  onPollNow: (trigger: IssueTrigger) => void;
  onEdit: (trigger: IssueTrigger) => void;
  onRequestDelete: (triggerId: string) => void;
  onConfirmDelete: (triggerId: string) => void;
  onCancelDelete: () => void;
  onToggleRuns: (triggerId: string) => void;
  onRetryRun: (triggerId: string, run: IssueTriggerRun) => void;
  onOpenSession: (sessionId: string) => void;
}

export function IssueTriggerCard({
  trigger,
  projectName,
  backendLabel,
  isBusy,
  isConfirmDelete,
  pollFeedback,
  runsExpanded,
  runs,
  runsLoading,
  retryingRunId,
  showToast,
  onToggleEnabled,
  onPollNow,
  onEdit,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
  onToggleRuns,
  onRetryRun,
  onOpenSession,
}: IssueTriggerCardProps) {
  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-[var(--text-primary)]">{trigger.name}</span>
            <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] uppercase text-[var(--text-secondary)]">
              {trigger.provider === "github" ? "GitHub" : "Linear"}
            </span>
            <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
              {projectName}
            </span>
            {!trigger.enabled && (
              <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                已停用
              </span>
            )}
          </div>

          {/* Meta Grid */}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--text-secondary)]">
            <span>
              标签:{" "}
              {trigger.labelFilter.length > 0 ? (
                <span className="font-mono text-[var(--text-primary)]">
                  {trigger.labelFilter.join(", ")}
                </span>
              ) : (
                <span className="text-[var(--text-muted)]">全部</span>
              )}
            </span>
            {trigger.assigneeFilter && (
              <span>
                指派人:{" "}
                <span className="font-mono text-[var(--text-primary)]">
                  {trigger.assigneeFilter}
                </span>
              </span>
            )}
            <span>
              并发上限:{" "}
              <span className="font-mono text-[var(--text-primary)]">
                {trigger.maxConcurrentRuns}
              </span>
            </span>
            <span>
              间隔:{" "}
              <span className="font-mono text-[var(--text-primary)]">
                {trigger.pollIntervalSeconds}s
              </span>
            </span>
            <span>
              后端: <span className="font-mono text-[var(--text-primary)]">{backendLabel}</span>
            </span>
            <span>
              上次扫描:{" "}
              <span className="text-[var(--text-primary)]">
                {formatRelativeTime(trigger.lastPolledAt)}
              </span>
            </span>
          </div>

          {/* Flags */}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 ${
                trigger.autoRunChecks
                  ? "bg-[var(--status-success)]/12 text-[var(--status-success)]"
                  : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
              }`}
            >
              <CheckCircle2 className="h-3 w-3" />
              <span>自动跑 Checks: {trigger.autoRunChecks ? "开" : "关"}</span>
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 ${
                trigger.autoCreateDraftPr
                  ? "bg-[var(--status-warning)]/12 text-[var(--status-warning)]"
                  : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
              }`}
            >
              <GitPullRequest className="h-3 w-3" />
              <span>自动提 Draft PR: {trigger.autoCreateDraftPr ? "开" : "关"}</span>
            </span>
          </div>
        </div>

        {/* Enable Switch + Actions */}
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            role="switch"
            disabled={isBusy}
            aria-label={
              trigger.enabled ? `停用触发器 ${trigger.name}` : `启用触发器 ${trigger.name}`
            }
            aria-checked={trigger.enabled}
            title={trigger.enabled ? "点击停用" : "点击启用"}
            onClick={() => onToggleEnabled(trigger)}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
              trigger.enabled ? "bg-[var(--status-success)]" : "bg-[var(--border-strong)]"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[var(--status-contrast)] transition-transform ${
                trigger.enabled ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onPollNow(trigger)}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            {isBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            <span>立即扫描</span>
          </button>

          <button
            type="button"
            onClick={() => onEdit(trigger)}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <Pencil className="h-3 w-3" />
            <span>编辑</span>
          </button>

          {isConfirmDelete ? (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onConfirmDelete(trigger.id)}
                className="rounded-lg bg-[var(--status-error)] px-2 py-1 text-xs font-medium text-[var(--status-contrast)] hover:opacity-90"
              >
                确认删除
              </button>
              <button
                type="button"
                onClick={onCancelDelete}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-secondary)]"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onRequestDelete(trigger.id)}
              className="inline-flex items-center gap-1 rounded-lg border border-transparent px-2 py-1 text-xs text-[var(--text-muted)] hover:border-[var(--status-error)]/30 hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>删除</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Poll Feedback */}
      {pollFeedback && (
        <div
          className={`mt-2.5 flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-[11.5px] ${
            pollFeedback.ok
              ? "border-[var(--status-success)]/30 bg-[var(--status-success)]/10 text-[var(--status-success)]"
              : "border-[var(--status-error)]/30 bg-[var(--status-error)]/10 text-[var(--status-error)]"
          }`}
        >
          <span>
            {pollFeedback.ok
              ? `本次扫描触发 ${pollFeedback.triggeredCount} 个任务`
              : `扫描失败：${pollFeedback.error || "未知错误"}`}
          </span>
          <span className="text-[10.5px] opacity-80">{formatRelativeTime(pollFeedback.at)}</span>
        </div>
      )}

      {/* Expandable Recent Runs */}
      <div className="mt-3 border-t border-[var(--border-subtle)]/70 pt-2.5">
        <button
          type="button"
          onClick={() => onToggleRuns(trigger.id)}
          className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          {runsExpanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <span>最近运行记录</span>
        </button>

        {runsExpanded && (
          <div className="mt-2 flex flex-col gap-1.5">
            {runsLoading ? (
              <div className="flex items-center gap-1.5 py-2 text-xs text-[var(--text-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>加载运行记录…</span>
              </div>
            ) : runs.length === 0 ? (
              <div className="py-2 text-xs text-[var(--text-muted)]">暂无运行记录</div>
            ) : (
              runs.map((run) => (
                <div
                  key={run.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openExternal(run.issueUrl, showToast)}
                      className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[var(--text-primary)] hover:underline"
                    >
                      <span>{run.issueKey}</span>
                      <ExternalLink className="h-3 w-3 text-[var(--text-muted)]" />
                    </button>
                    <span className="truncate text-[var(--text-secondary)]">{run.issueTitle}</span>
                    <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                      {run.status}
                    </span>
                    <ChecksStatusBadge status={run.checksStatus} />
                    {run.lastError && (
                      <span className="truncate text-[11px] text-[var(--status-error)]">
                        {run.lastError}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {run.status === "failed" && (
                      <button
                        type="button"
                        disabled={retryingRunId === run.id}
                        onClick={() => onRetryRun(trigger.id, run)}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--status-warning)] hover:bg-[var(--status-warning)]/20 disabled:opacity-40"
                      >
                        {retryingRunId === run.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        <span>重试</span>
                      </button>
                    )}
                    {run.prUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          if (run.prUrl) openExternal(run.prUrl, showToast);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--status-success)] hover:underline"
                      >
                        <GitPullRequest className="h-3 w-3" />
                        <span>{run.prNumber ? `#${run.prNumber}` : "PR"}</span>
                      </button>
                    )}
                    {run.sessionId && (
                      <button
                        type="button"
                        onClick={() => {
                          if (run.sessionId) onOpenSession(run.sessionId);
                        }}
                        className="rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      >
                        打开会话
                      </button>
                    )}
                    <span className="text-[10.5px] text-[var(--text-muted)]">
                      {formatRelativeTime(run.updatedAt)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
