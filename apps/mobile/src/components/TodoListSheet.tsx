import type { SessionTodo } from "@agy-desktop/shared";
import {
  CheckCircle2,
  ChevronRight,
  Circle,
  CircleDot,
  ListChecks,
  Loader2,
  RefreshCw,
  X,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../stores/mobileStore.ts";

interface TodoProgressStripProps {
  todos: SessionTodo[];
  onOpenSheet: () => void;
}

export function TodoProgressStrip({ todos, onOpenSheet }: TodoProgressStripProps) {
  if (!todos || todos.length === 0) return null;

  const total = todos.length;
  const completed = todos.filter((t) => t.status === "completed").length;
  const inProgress = todos.find((t) => t.status === "in_progress");
  const nextPending = todos.find((t) => t.status === "pending");
  const pct = Math.round((completed / total) * 100);

  const summaryLabel = inProgress
    ? `进行中：${inProgress.content}`
    : nextPending
      ? `待办：${nextPending.content}`
      : "全部任务已完成";

  return (
    <button
      type="button"
      data-testid="chat-todo-strip"
      onClick={onOpenSheet}
      className="hairline-b flex min-h-[38px] w-full shrink-0 items-center justify-between gap-2 bg-[var(--bg-surface)]/92 px-3 py-1.5 text-left text-[11.5px] transition active:opacity-80"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <ListChecks className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
        <span className="shrink-0 font-semibold text-[var(--text-primary)]">
          任务进度 {completed}/{total}
        </span>
        <span className="hidden h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-[var(--bg-active)] sm:inline-block">
          <span
            className="block h-full rounded-full bg-[var(--accent-brand)] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </span>
        <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
          · {summaryLabel}
        </span>
      </div>
      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
    </button>
  );
}

interface TodoListSheetProps {
  open: boolean;
  todos: SessionTodo[];
  onClose: () => void;
}

const PRIORITY_META: Record<SessionTodo["priority"], { label: string; cls: string }> = {
  high: {
    label: "高",
    cls: "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]",
  },
  medium: {
    label: "中",
    cls: "bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]",
  },
  low: {
    label: "低",
    cls: "bg-[var(--bg-active)] text-[var(--text-muted)]",
  },
};

export function TodoListSheet({ open, todos, onClose }: TodoListSheetProps) {
  const listSessionTodos = useMobileStore((s) => s.listSessionTodos);
  const canTodos = useMobileStore((s) => Boolean(s.capabilities.todos));
  const [refreshing, setRefreshing] = useState(false);

  useEscapeToClose(open, onClose);
  if (!open) return null;

  const total = todos.length;
  const completed = todos.filter((t) => t.status === "completed").length;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;

  const handleRefresh = async () => {
    if (!canTodos || refreshing) return;
    setRefreshing(true);
    try {
      await listSessionTodos();
    } catch {
      // ignore silent refresh failures
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="任务清单"
        data-testid="todo-list-sheet"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[78vh] w-full max-w-xl flex-col rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pb-[max(20px,env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]/40" />

        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <ListChecks className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="m-0 text-[15px] font-bold text-[var(--text-primary)]">任务清单</h3>
              <p className="m-0 text-[11px] text-[var(--text-muted)]">
                已完成 {completed} / {total} 项（{pct}%）
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {canTodos ? (
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
                aria-label="刷新任务清单"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition active:scale-95 disabled:opacity-45"
              >
                {refreshing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brand)]" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭任务清单"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition active:scale-95"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Overall Progress Bar */}
        <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-active)]">
          <div
            className="h-full rounded-full bg-[var(--accent-brand)] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="flex flex-1 flex-col gap-2 overflow-y-auto pb-1">
          {todos.length === 0 ? (
            <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-8 text-center text-[12.5px] text-[var(--text-muted)]">
              当前会话暂无任务清单条目
            </div>
          ) : (
            todos.map((item) => {
              const prio = PRIORITY_META[item.priority] ?? PRIORITY_META.medium;
              const isDone = item.status === "completed";
              const isCancelled = item.status === "cancelled";
              const isRunning = item.status === "in_progress";
              return (
                <div
                  key={item.id}
                  className={`flex items-start gap-2.5 rounded-[13px] border px-3 py-2.5 ${
                    isRunning
                      ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]/55"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                  }`}
                >
                  <span className="mt-0.5 shrink-0">
                    {isDone ? (
                      <CheckCircle2 className="h-4 w-4 text-[var(--status-success)]" />
                    ) : isRunning ? (
                      <CircleDot className="h-4 w-4 animate-pulse text-[var(--accent-brand)]" />
                    ) : isCancelled ? (
                      <XCircle className="h-4 w-4 text-[var(--text-muted)]" />
                    ) : (
                      <Circle className="h-4 w-4 text-[var(--text-muted)]" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`m-0 text-[13px] leading-[1.45] ${
                        isDone || isCancelled
                          ? "text-[var(--text-muted)] line-through"
                          : "font-medium text-[var(--text-primary)]"
                      }`}
                    >
                      {item.content}
                    </p>
                    <div className="mt-1 flex items-center gap-1.5 text-[10.5px]">
                      <span className={`rounded-full px-1.5 py-px font-semibold ${prio.cls}`}>
                        {prio.label}优先级
                      </span>
                      <span className="text-[var(--text-muted)]">
                        {isDone
                          ? "已完成"
                          : isRunning
                            ? "进行中"
                            : isCancelled
                              ? "已取消"
                              : "待办"}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
