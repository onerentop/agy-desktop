import { ChevronLeft, ChevronRight, ExternalLink, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import { type CalendarDayCell, formatDateKey } from "../../../lib/scheduleCalendar.ts";
import { RunStatusBadge } from "./ScheduledShared.tsx";
import { formatAbsoluteTime, formatDurationMs } from "./scheduledUtils.ts";

export interface ScheduledCalendarViewProps {
  calYear: number;
  calMonth: number;
  locale: string;
  nowDate: Date;
  selectedDateKey: string;
  calendarCells: CalendarDayCell[];
  selectedDayCell: CalendarDayCell | null;
  onPrevMonth: () => void;
  onToday: () => void;
  onNextMonth: () => void;
  onSelectDateKey: (dateKey: string) => void;
  onSelectPlannedTask: (taskId: string) => void;
  onRunNow: (taskId: string) => void;
  onOpenConversation: (taskId: string, sessionId: string) => void;
}

export function ScheduledCalendarView({
  calYear,
  calMonth,
  locale,
  nowDate,
  selectedDateKey,
  calendarCells,
  selectedDayCell,
  onPrevMonth,
  onToday,
  onNextMonth,
  onSelectDateKey,
  onSelectPlannedTask,
  onRunNow,
  onOpenConversation,
}: ScheduledCalendarViewProps) {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      {/* Calendar Month Grid */}
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="text-sm font-semibold text-[var(--text-primary)]">
            {new Date(calYear, calMonth, 1).toLocaleDateString(locale, {
              year: "numeric",
              month: "long",
            })}
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={onPrevMonth}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>{t("schedCalPrevMonth")}</span>
            </button>
            <button
              type="button"
              onClick={onToday}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {t("schedCalToday")}
            </button>
            <button
              type="button"
              onClick={onNextMonth}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <span>{t("schedCalNextMonth")}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[11px] font-medium text-[var(--text-muted)]">
          {[0, 1, 2, 3, 4, 5, 6].map((dow) => (
            <div key={dow} className="py-1">
              {t(`weekdayShort${dow}`)}
            </div>
          ))}
        </div>

        <div className="grid flex-1 grid-cols-7 gap-1">
          {calendarCells.map((cell) => {
            const isSelected = cell.dateKey === selectedDateKey;
            const isToday = cell.dateKey === formatDateKey(nowDate);
            return (
              <button
                key={cell.dateKey}
                type="button"
                onClick={() => onSelectDateKey(cell.dateKey)}
                className={`flex min-h-[82px] flex-col items-start rounded-lg border p-1.5 text-left transition-colors ${
                  isSelected
                    ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                } ${cell.inCurrentMonth ? "" : "opacity-45"}`}
              >
                <div className="flex w-full items-center justify-between">
                  <span
                    className={`font-mono text-[11px] ${
                      isToday
                        ? "rounded bg-[var(--accent-neutral)] px-1 font-semibold text-[var(--accent-contrast)]"
                        : "text-[var(--text-primary)]"
                    }`}
                  >
                    {cell.day}
                  </span>
                  {cell.runs.length > 0 && (
                    <div className="flex items-center gap-0.5">
                      {cell.runs.slice(0, 4).map((run) => (
                        <span
                          key={run.id}
                          className={`h-1.5 w-1.5 rounded-full ${
                            run.status === "completed"
                              ? "bg-[var(--status-success)]"
                              : run.status === "failed"
                                ? "bg-[var(--status-error)]"
                                : run.status === "rejected"
                                  ? "bg-[var(--status-warning)]"
                                  : "bg-[var(--status-running)]"
                          }`}
                        />
                      ))}
                    </div>
                  )}
                </div>
                <div className="mt-1 flex w-full flex-col gap-0.5 overflow-hidden">
                  {cell.planned.slice(0, 2).map((trig) => (
                    <div
                      key={`${cell.dateKey}:${trig.taskId}:${trig.timestamp}`}
                      className="truncate rounded bg-[var(--ds-tile)] px-1 py-0.5 text-[10px] text-[var(--text-secondary)]"
                    >
                      <span className="font-mono text-[9.5px] text-[var(--text-muted)]">
                        {trig.timeLabel}
                      </span>{" "}
                      {trig.taskName}
                    </div>
                  ))}
                  {cell.planned.length > 2 && (
                    <div className="px-1 text-[9.5px] text-[var(--text-muted)]">
                      +{cell.planned.length - 2}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Day Detail Panel */}
      <aside className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-4 lg:w-80 lg:border-t-0 lg:border-l">
        <div className="text-xs font-semibold text-[var(--text-primary)]">
          {t("schedCalDayTitle", { date: selectedDayCell?.dateKey ?? selectedDateKey })}
        </div>

        {!selectedDayCell ||
        (selectedDayCell.planned.length === 0 && selectedDayCell.runs.length === 0) ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
            {t("schedCalEmptyDay")}
          </div>
        ) : (
          <>
            {selectedDayCell.planned.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {t("schedCalPlanned")} ({selectedDayCell.planned.length})
                </div>
                {selectedDayCell.planned.map((trig) => (
                  <div
                    key={`p:${selectedDayCell.dateKey}:${trig.taskId}:${trig.timestamp}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectPlannedTask(trig.taskId)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate font-medium text-[var(--text-primary)]">
                        {trig.taskName}
                      </div>
                      <div className="font-mono text-[10.5px] text-[var(--text-muted)]">
                        {trig.timeLabel}
                      </div>
                    </button>
                    <button
                      type="button"
                      title={t("schedRunNow")}
                      onClick={() => onRunNow(trig.taskId)}
                      className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Play className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {selectedDayCell.runs.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {t("schedCalHistory")} ({selectedDayCell.runs.length})
                </div>
                {selectedDayCell.runs.map((run) => (
                  <div
                    key={run.id}
                    className="flex flex-col gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {run.taskName}
                      </span>
                      <RunStatusBadge status={run.status} />
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
                      <span>
                        {formatAbsoluteTime(run.startedAt)} ·{" "}
                        {formatDurationMs(run.startedAt, run.endedAt)}
                      </span>
                      {run.sessionId && (
                        <button
                          type="button"
                          onClick={() => {
                            if (run.sessionId) {
                              onOpenConversation(run.taskId, run.sessionId);
                            }
                          }}
                          className="inline-flex items-center gap-0.5 text-[var(--status-running)] hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
