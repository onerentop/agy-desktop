import type { MemoryBotProfile, ScheduledTask } from "@agy-desktop/shared";
import { Bot, CalendarClock, Clock, Play } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { RunStatusBadge } from "./ScheduledShared.tsx";
import { describeSchedule, formatAbsoluteTime, formatRelativeFuture } from "./scheduledUtils.ts";

export interface ScheduledTaskListProps {
  tasks: ScheduledTask[];
  bots: MemoryBotProfile[];
  creatingNew: boolean;
  selectedTaskId: string | null;
  locale: string;
  onSelectTask: (taskId: string) => void;
  onRunNow: (taskId: string) => void;
  onToggleTask: (task: ScheduledTask) => void;
}

export function ScheduledTaskList({
  tasks,
  bots,
  creatingNew,
  selectedTaskId,
  locale,
  onSelectTask,
  onRunNow,
  onToggleTask,
}: ScheduledTaskListProps) {
  const { t } = useTranslation();
  const botNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of bots) map.set(b.id, b.name);
    return map;
  }, [bots]);

  return (
    <aside className="flex w-80 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
      <div className="flex-1 overflow-y-auto p-3">
        {tasks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-5 text-center text-xs text-[var(--text-muted)]">
            <CalendarClock className="mx-auto mb-2 h-6 w-6 opacity-50" />
            <p>{t("schedEmpty")}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {tasks.map((task) => {
              const isSelected = !creatingNew && selectedTaskId === task.id;
              return (
                <div
                  key={task.id}
                  className={`rounded-xl border p-3 transition-colors ${
                    isSelected
                      ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectTask(task.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                          {task.name}
                        </span>
                        {task.botId && (
                          <span className="inline-flex max-w-[110px] shrink-0 items-center gap-1 rounded-full border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-1.5 py-px text-[10px] font-medium text-[var(--status-accent)]">
                            <Bot className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">
                              {botNameById.get(task.botId) ?? task.botId}
                            </span>
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                        {describeSchedule(task, t)}
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        title={t("schedRunNow")}
                        onClick={() => onRunNow(task.id)}
                        className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleTask(task)}
                        aria-label="Toggle task"
                        className={`h-4 w-7 rounded-full p-0.5 transition-colors ${
                          task.enabled ? "bg-[var(--status-success)]" : "bg-[var(--border-strong)]"
                        }`}
                      >
                        <span
                          className={`block h-3 w-3 rounded-full bg-[var(--bg-surface)] transition-transform ${
                            task.enabled ? "translate-x-3" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {task.enabled && task.nextRunAt
                        ? `${formatRelativeFuture(task.nextRunAt, locale)} (${formatAbsoluteTime(task.nextRunAt)})`
                        : t("schedNextRunNone")}
                    </span>
                    <RunStatusBadge status={task.lastStatus} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
