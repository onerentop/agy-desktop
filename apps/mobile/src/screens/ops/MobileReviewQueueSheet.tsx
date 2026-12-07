import type { ReviewQueueItem, ReviewQueueStatus } from "@agy-desktop/shared";
import {
  CheckCircle2,
  GitMerge,
  GitPullRequest,
  ListChecks,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { showToast } from "../../components/ToastHost.tsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.ts";
import {
  createReviewQueuePrRpc,
  dismissReviewQueueItemRpc,
  listReviewQueueRpc,
  mergeReviewQueueWorktreeRpc,
  REMOTE_WRITE_PROTECTED_MESSAGE,
  runReviewQueueChecksRpc,
} from "../../services/mobileOpsApi.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import { mobileRuntime } from "../../stores/slices/runtime.ts";
import { formatRelativeTime } from "../../utils/format.ts";

interface MobileReviewQueueSheetProps {
  open: boolean;
  onClose: () => void;
}

const STATUS_META: Record<ReviewQueueStatus, { label: string; cls: string }> = {
  running: {
    label: "运行中",
    cls: "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]",
  },
  ready_for_review: {
    label: "待审阅",
    cls: "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]",
  },
  pr_created: {
    label: "已建 PR",
    cls: "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]",
  },
  checks_failed: {
    label: "检查失败",
    cls: "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]",
  },
  failed: {
    label: "执行失败",
    cls: "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]",
  },
  merged: {
    label: "已合并",
    cls: "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]",
  },
  dismissed: {
    label: "已忽略",
    cls: "bg-[var(--bg-active)] text-[var(--text-muted)]",
  },
};

export default function MobileReviewQueueSheet({ open, onClose }: MobileReviewQueueSheetProps) {
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);

  const [items, setItems] = useState<ReviewQueueItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [includeDismissed, setIncludeDismissed] = useState(false);

  const loadQueue = useCallback(async () => {
    const client = mobileRuntime.activeApiClient;
    if (!client) {
      setError("当前未连接到任何桌面主机");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await listReviewQueueRpc(client, { includeDismissed });
      setItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "拉取审阅队列失败");
    } finally {
      setLoading(false);
    }
  }, [includeDismissed]);

  useEffect(() => {
    if (!open) return;
    void loadQueue();
  }, [open, loadQueue]);

  useEscapeToClose(open, onClose);
  if (!open) return null;

  const handleRunChecks = async (item: ReviewQueueItem) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`checks:${item.id}`);
    try {
      const res = await runReviewQueueChecksRpc(client, item.id, allowRemoteFullAccess);
      if (!res.ok) {
        throw new Error(res.error ?? "运行检查失败");
      }
      showToast(
        res.result?.allPassed ? "检查全部通过" : "检查执行完成（存在失败项）",
        res.result?.allPassed ? "success" : "error",
      );
      await loadQueue();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "运行检查失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreatePr = async (item: ReviewQueueItem) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`pr:${item.id}`);
    try {
      const res = await createReviewQueuePrRpc(
        client,
        { itemId: item.id, draft: true },
        allowRemoteFullAccess,
      );
      if (!res.ok) {
        throw new Error(res.error ?? "创建 PR 失败");
      }
      showToast(res.url ? `已创建 PR：${res.url}` : "已提交创建 PR", "success");
      await loadQueue();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "创建 PR 失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleMergeWorktree = async (item: ReviewQueueItem) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`merge:${item.id}`);
    try {
      const res = await mergeReviewQueueWorktreeRpc(
        client,
        { itemId: item.id, previewOnly: false },
        allowRemoteFullAccess,
      );
      if (!res.ok) {
        throw new Error(res.message || "合并 Worktree 失败");
      }
      showToast(res.message || "已合并 Worktree 到主分支", "success");
      await loadQueue();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "合并 Worktree 失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleDismiss = async (item: ReviewQueueItem) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`dismiss:${item.id}`);
    try {
      const res = await dismissReviewQueueItemRpc(client, item.id, allowRemoteFullAccess);
      if (!res.ok) {
        throw new Error("忽略失败");
      }
      showToast("已忽略该审阅项", "default");
      await loadQueue();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "忽略失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭审阅队列面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Review Queue 审阅队列"
        className="safe-pb relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[var(--border-subtle)]" />
        <div className="hairline-b flex shrink-0 items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <ListChecks className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate text-[15px] font-bold text-[var(--text-primary)]">
              Review Queue
            </span>
            <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
              {items.length}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIncludeDismissed((v) => !v)}
              className="inline-flex min-h-[40px] items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96]"
            >
              {includeDismissed ? "隐藏已忽略" : "含已忽略"}
            </button>
            <button
              type="button"
              aria-label="刷新审阅队列"
              onClick={() => void loadQueue()}
              disabled={loading}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-transform enabled:active:scale-[0.96] disabled:opacity-45"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-transform enabled:active:scale-[0.96]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="overscroll-contain flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
          {!allowRemoteFullAccess ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-[13px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-3 py-2.5 text-[12px] leading-relaxed text-[var(--status-warning-fg)]"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{REMOTE_WRITE_PROTECTED_MESSAGE}</span>
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              aria-live="assertive"
              className="rounded-[13px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2.5 text-[12px] text-[var(--status-error-fg)]"
            >
              {error}
            </div>
          ) : null}

          {loading && items.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>正在拉取远程审阅队列…</span>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
              <CheckCircle2 className="h-7 w-7 text-[var(--status-success)]" />
              <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                暂无待审阅任务
              </div>
              <div className="text-[12px] text-[var(--text-muted)]">
                后台 Worktree、定时任务或 Issue 触发产出的变更会汇聚于此
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {items.map((item) => {
                const statusMeta = STATUS_META[item.status] ?? {
                  label: item.status,
                  cls: "bg-[var(--bg-active)] text-[var(--text-muted)]",
                };
                const writeDisabled = !allowRemoteFullAccess || busyKey !== null;
                return (
                  <article
                    key={item.id}
                    className="rounded-[15px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                          {item.title}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--text-muted)]">
                          {item.projectName ? <span>{item.projectName}</span> : null}
                          {item.branchName ? (
                            <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                              {item.branchName}
                            </span>
                          ) : null}
                          <span className="font-mono tabular-nums">
                            {item.changedFilesCount} 文件 · +{item.insertions} / -{item.deletions}
                          </span>
                          <span>{formatRelativeTime(item.updatedAt)}</span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${statusMeta.cls}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    {item.lastError ? (
                      <div className="mt-2 rounded-[10px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-2.5 py-1.5 text-[11.5px] text-[var(--status-error-fg)]">
                        {item.lastError}
                      </div>
                    ) : null}

                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={writeDisabled}
                        onClick={() => void handleRunChecks(item)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {busyKey === `checks:${item.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                        )}
                        <span>运行检查</span>
                      </button>

                      <button
                        type="button"
                        disabled={writeDisabled}
                        onClick={() => void handleCreatePr(item)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {busyKey === `pr:${item.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <GitPullRequest className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                        )}
                        <span>创建 PR</span>
                      </button>

                      <button
                        type="button"
                        disabled={writeDisabled || !item.worktreePath}
                        onClick={() => void handleMergeWorktree(item)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] border border-[var(--status-success-border)] bg-[var(--status-success-soft)] px-2.5 text-[12px] font-semibold text-[var(--status-success-fg)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {busyKey === `merge:${item.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <GitMerge className="h-3.5 w-3.5" />
                        )}
                        <span>合并 Worktree</span>
                      </button>

                      <button
                        type="button"
                        disabled={writeDisabled || item.status === "dismissed"}
                        onClick={() => void handleDismiss(item)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-semibold text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {busyKey === `dismiss:${item.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        <span>忽略</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
