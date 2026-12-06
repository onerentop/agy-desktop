import {
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotProfile,
  type ScheduledRun,
  type ScheduledTask,
} from "@agy-desktop/shared";
import {
  Bot,
  CalendarClock,
  Clock,
  ExternalLink,
  Inbox,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../hooks/useFocusTrap.ts";
import { useAppStore } from "../../stores/appStore.ts";
import {
  describeSchedule,
  formatAbsoluteTime,
  formatDurationMs,
  formatRelativeFuture,
  RunStatusBadge,
} from "../scheduled/index.ts";

export interface BotActivityInboxModalProps {
  open: boolean;
  onClose: () => void;
}

interface RecentRunEntry {
  task: ScheduledTask;
  run: ScheduledRun;
}

export function BotActivityInboxModal({ open, onClose }: BotActivityInboxModalProps) {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");

  const ltmBots = useAppStore((s) => s.config.longTermMemory?.bots);
  const locale = useAppStore((s) => s.config.locale);
  const selectSession = useAppStore((s) => s.selectSession);
  const openScheduled = useAppStore((s) => s.openScheduled);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, {
    active: open,
    onEscape: onClose,
  });

  const bots = useMemo<MemoryBotProfile[]>(
    () => (ltmBots && ltmBots.length > 0 ? ltmBots : [DEFAULT_MEMORY_BOT_PROFILE]),
    [ltmBots],
  );
  const botNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of bots) map.set(b.id, b.name);
    return map;
  }, [bots]);

  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [runsByTask, setRunsByTask] = useState<Record<string, ScheduledRun[]>>({});
  const [loading, setLoading] = useState(false);
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const list = await window.agyDesktop.scheduled.list();
      if (seq !== loadSeqRef.current) return;
      setTasks(list);
      const prioritized = [
        ...list.filter((tk) => Boolean(tk.botId)),
        ...list.filter((tk) => !tk.botId),
      ].slice(0, 15);
      const runPairs = await Promise.all(
        prioritized.map(async (tk) => {
          const runs = await window.agyDesktop.scheduled.listRuns(tk.id, 8).catch(() => []);
          return [tk.id, runs] as const;
        }),
      );
      if (seq !== loadSeqRef.current) return;
      const nextMap: Record<string, ScheduledRun[]> = {};
      for (const [id, runs] of runPairs) {
        nextMap[id] = runs;
      }
      setRunsByTask(nextMap);
    } catch (err) {
      if (seq === loadSeqRef.current) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [showToast]);

  useEffect(() => {
    if (!open) return;
    void loadData();
  }, [open, loadData]);

  const botRoutines = useMemo(() => tasks.filter((tk) => Boolean(tk.botId)), [tasks]);

  const recentRuns = useMemo<RecentRunEntry[]>(() => {
    const items: RecentRunEntry[] = [];
    for (const task of tasks) {
      const runs = runsByTask[task.id];
      if (!runs) continue;
      for (const run of runs) {
        items.push({ task, run });
      }
    }
    items.sort((a, b) => b.run.startedAt - a.run.startedAt);
    return items.slice(0, 30);
  }, [tasks, runsByTask]);

  if (!open) return null;

  const handleRunNow = async (taskId: string) => {
    if (runningTaskId) return;
    setRunningTaskId(taskId);
    try {
      const res = await window.agyDesktop.scheduled.runNow(taskId);
      if (res.ok) {
        showToast(t("schedTriggered"), "success");
      } else {
        showToast(res.errorMessage ?? res.errorCode ?? "Failed to trigger", "error");
      }
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRunningTaskId(null);
    }
  };

  const handleOpenSession = async (sessionId: string) => {
    onClose();
    await selectSession(sessionId);
  };

  const handleGoScheduled = (taskId: string | null) => {
    onClose();
    openScheduled(taskId);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? "Bot 动态收件箱" : "Bot Activity Inbox"}
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={onClose}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        ref={dialogRef}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]"
      >
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Inbox className="h-4 w-4 shrink-0 text-[var(--status-accent)]" />
            <span className="truncate">{isZh ? "Bot 动态收件箱" : "Bot Activity Inbox"}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              title={isZh ? "刷新" : "Refresh"}
              className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => handleGoScheduled(null)}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
            >
              <Plus className="h-3 w-3" />
              <span>{isZh ? "新建定时 Routine" : "New Routine"}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("close")}
              className="rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
          {loading && tasks.length === 0 ? (
            <div className="flex items-center justify-center py-12 text-xs text-[var(--text-muted)]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              <span>{isZh ? "加载 Bot 动态…" : "Loading Bot activity…"}</span>
            </div>
          ) : (
            <>
              {/* Highlighted Bot Routines */}
              <section>
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    <Bot className="h-3.5 w-3.5 text-[var(--status-accent)]" />
                    <span>{isZh ? "Bot 定时 Routines" : "Bot Routines"}</span>
                    <span className="rounded-full bg-[var(--bg-elevated)] px-1.5 py-px font-mono text-[10px]">
                      {botRoutines.length}
                    </span>
                  </div>
                </div>

                {botRoutines.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-4 text-center text-xs text-[var(--text-muted)]">
                    <p>
                      {isZh
                        ? "暂无绑定 Bot 的定时 Routine。点击右上角即可创建一个定时自主工作的 Bot 任务。"
                        : "No Bot Routines yet. Create a scheduled routine bound to a Bot."}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {botRoutines.map((task) => {
                      const taskRuns = runsByTask[task.id] ?? [];
                      const latestRunWithSession = taskRuns.find((r) => Boolean(r.sessionId));
                      const targetSessionId =
                        task.boundSessionId ?? latestRunWithSession?.sessionId ?? null;
                      const botLabel = task.botId
                        ? (botNameById.get(task.botId) ?? task.botId)
                        : null;
                      return (
                        <div
                          key={task.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)]/45 px-3.5 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleGoScheduled(task.id)}
                                className="truncate text-xs font-semibold text-[var(--text-primary)] hover:underline"
                              >
                                {task.name}
                              </button>
                              {botLabel && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-accent-border)] bg-[var(--bg-surface)] px-2 py-px text-[10px] font-medium text-[var(--status-accent)]">
                                  <Bot className="h-2.5 w-2.5 shrink-0" />
                                  <span>{botLabel}</span>
                                </span>
                              )}
                              <RunStatusBadge status={task.lastStatus} />
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                              <span>{describeSchedule(task, t)}</span>
                              <span className="text-[var(--text-muted)]">·</span>
                              <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                                <Clock className="h-3 w-3" />
                                {task.enabled && task.nextRunAt
                                  ? formatRelativeFuture(task.nextRunAt, locale)
                                  : t("schedNextRunNone")}
                              </span>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              disabled={runningTaskId === task.id}
                              onClick={() => void handleRunNow(task.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                            >
                              {runningTaskId === task.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Play className="h-3 w-3" />
                              )}
                              <span>{isZh ? "立即运行" : "Run Now"}</span>
                            </button>
                            {targetSessionId && (
                              <button
                                type="button"
                                onClick={() => void handleOpenSession(targetSessionId)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>{isZh ? "查看会话" : "View Session"}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Recent Runs Feed */}
              <section>
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <CalendarClock className="h-3.5 w-3.5" />
                  <span>{isZh ? "最近执行记录" : "Recent Execution History"}</span>
                </div>

                {recentRuns.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-5 text-center text-xs text-[var(--text-muted)]">
                    {isZh ? "暂无最近执行记录" : "No recent runs yet"}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {recentRuns.map(({ task, run }) => {
                      const botLabel = task.botId
                        ? (botNameById.get(task.botId) ?? task.botId)
                        : null;
                      const sessionId = run.sessionId ?? task.boundSessionId;
                      return (
                        <div
                          key={run.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate font-medium text-[var(--text-primary)]">
                                {task.name}
                              </span>
                              {botLabel && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-1.5 py-px text-[10px] font-medium text-[var(--status-accent)]">
                                  <Bot className="h-2.5 w-2.5 shrink-0" />
                                  <span>{botLabel}</span>
                                </span>
                              )}
                              <RunStatusBadge status={run.status} />
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
                              <span className="font-mono">{formatAbsoluteTime(run.startedAt)}</span>
                              {run.endedAt && (
                                <span>{formatDurationMs(run.startedAt, run.endedAt)}</span>
                              )}
                              {run.errorMessage && (
                                <span className="truncate text-[var(--status-error)]">
                                  {run.errorMessage}
                                </span>
                              )}
                            </div>
                          </div>
                          {sessionId && (
                            <button
                              type="button"
                              onClick={() => void handleOpenSession(sessionId)}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>{isZh ? "查看会话" : "View Session"}</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
