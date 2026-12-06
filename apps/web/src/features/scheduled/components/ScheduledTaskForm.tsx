import type {
  MemoryBotProfile,
  ModelOption,
  PermissionMode,
  Project,
  ScheduledTask,
  ScheduleKind,
  SessionMode,
  SessionStrategy,
} from "@agy-desktop/shared";
import { AlertTriangle, Bot, Play, Save, Trash2 } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import { ThemedSelect } from "./ScheduledShared.tsx";
import { formatAbsoluteTime, formatRelativeFuture } from "./scheduledUtils.ts";

export interface SchedulePreviewState {
  ok: boolean;
  nextRunAt: number | null;
  error?: string;
}

export interface ScheduledTaskFormProps {
  creatingNew: boolean;
  selectedTask: ScheduledTask | null;
  allProjects: Project[];
  bots: MemoryBotProfile[];
  models: ModelOption[];
  locale: string;
  name: string;
  onNameChange: (v: string) => void;
  projectId: string;
  onProjectIdChange: (v: string) => void;
  botId: string;
  onBotIdChange: (v: string) => void;
  prompt: string;
  onPromptChange: (v: string) => void;
  scheduleKind: ScheduleKind;
  onScheduleKindChange: (v: ScheduleKind) => void;
  intervalMinutes: number;
  onIntervalMinutesChange: (v: number) => void;
  timeOfDay: string;
  onTimeOfDayChange: (v: string) => void;
  weekdays: number[];
  onWeekdaysChange: Dispatch<SetStateAction<number[]>>;
  cronExpr: string;
  onCronExprChange: (v: string) => void;
  sessionMode: SessionMode;
  onSessionModeChange: (v: SessionMode) => void;
  permissionMode: PermissionMode;
  onPermissionModeChange: (v: PermissionMode) => void;
  modelId: string;
  onModelIdChange: (v: string) => void;
  sessionStrategy: SessionStrategy;
  onSessionStrategyChange: (v: SessionStrategy) => void;
  preview: SchedulePreviewState;
  saving: boolean;
  confirmDelete: boolean;
  onRunNow: (taskId: string) => void;
  onDelete: () => void;
  onSave: () => void;
}

export function ScheduledTaskForm({
  creatingNew,
  selectedTask,
  allProjects,
  bots,
  models,
  locale,
  name,
  onNameChange,
  projectId,
  onProjectIdChange,
  botId,
  onBotIdChange,
  prompt,
  onPromptChange,
  scheduleKind,
  onScheduleKindChange,
  intervalMinutes,
  onIntervalMinutesChange,
  timeOfDay,
  onTimeOfDayChange,
  weekdays,
  onWeekdaysChange,
  cronExpr,
  onCronExprChange,
  sessionMode,
  onSessionModeChange,
  permissionMode,
  onPermissionModeChange,
  modelId,
  onModelIdChange,
  sessionStrategy,
  onSessionStrategyChange,
  preview,
  saving,
  confirmDelete,
  onRunNow,
  onDelete,
  onSave,
}: ScheduledTaskFormProps) {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-5">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">
          {creatingNew ? t("schedNewTask") : selectedTask?.name}
        </h2>
        <div className="flex items-center gap-2">
          {!creatingNew && selectedTask && (
            <>
              <button
                type="button"
                onClick={() => onRunNow(selectedTask.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{t("schedRunNow")}</span>
              </button>
              <button
                type="button"
                onClick={onDelete}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs ${
                  confirmDelete
                    ? "bg-[var(--status-error)] font-medium text-[var(--status-contrast)]"
                    : "border border-[var(--status-error)]/40 text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{confirmDelete ? t("confirmDelete") : t("delete")}</span>
              </button>
            </>
          )}
          <button
            type="button"
            disabled={
              saving || !name.trim() || !prompt.trim() || (scheduleKind === "cron" && !preview.ok)
            }
            onClick={onSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{t("save")}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[var(--text-secondary)]">{t("schedTaskName")}</span>
          <input
            type="text"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder={t("schedTaskNamePlaceholder")}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </label>

        <ThemedSelect
          label={t("schedProject")}
          value={projectId}
          onChange={onProjectIdChange}
          options={[
            { value: "", label: t("schedNoProject") },
            ...allProjects.map((p) => ({
              value: p.id,
              label: p.archived ? `${p.name} (${t("archivedTag")})` : p.name,
            })),
          ]}
        />
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
        <ThemedSelect
          label={isZh ? "绑定 Bot（可选）" : "Bind Bot (Optional)"}
          value={botId}
          onChange={onBotIdChange}
          options={[
            { value: "", label: isZh ? "不绑定（普通定时任务）" : "None (General Routine)" },
            ...bots.map((b) => ({
              value: b.id,
              label: b.name,
            })),
          ]}
        />
        {botId && !projectId && (
          <div className="flex items-end">
            <div className="inline-flex w-full items-center gap-1.5 rounded-lg border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-3 py-1.5 text-[11px] text-[var(--status-accent)]">
              <Bot className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {isZh
                  ? "纯 Bot Routine：无需项目即可定时运行"
                  : "Pure Bot Routine: runs without a project"}
              </span>
            </div>
          </div>
        )}
      </div>

      <label className="mt-4 flex flex-col gap-1 text-xs">
        <span className="text-[var(--text-secondary)]">{t("schedPrompt")}</span>
        <textarea
          rows={4}
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          placeholder={t("schedPromptPlaceholder")}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
        />
      </label>

      {/* Schedule Frequency Selector */}
      <div className="mt-4">
        <div className="mb-1.5 text-xs text-[var(--text-secondary)]">{t("schedKindLabel")}</div>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["manual", "schedKindManual"],
              ["interval", "schedKindInterval"],
              ["hourly", "schedKindHourly"],
              ["daily", "schedKindDaily"],
              ["weekly", "schedKindWeekly"],
              ["cron", "schedKindCron"],
            ] as Array<[ScheduleKind, string]>
          ).map(([kind, key]) => (
            <button
              key={kind}
              type="button"
              onClick={() => onScheduleKindChange(kind)}
              className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                scheduleKind === kind
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {t(key)}
            </button>
          ))}
        </div>
      </div>

      {/* Frequency-Specific Controls */}
      {scheduleKind === "interval" && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span>{t("schedIntervalMinutes")}</span>
            <input
              type="number"
              min={5}
              max={1440}
              value={intervalMinutes}
              onChange={(e) => onIntervalMinutesChange(Number(e.target.value) || 5)}
              className="w-24 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          {[15, 30, 60, 360].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onIntervalMinutesChange(m)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {m}m
            </button>
          ))}
        </div>
      )}

      {(scheduleKind === "daily" || scheduleKind === "weekly") && (
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span>{t("schedTimeOfDay")}</span>
            <input
              type="time"
              value={timeOfDay}
              onChange={(e) => onTimeOfDayChange(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          {scheduleKind === "weekly" && (
            <div className="flex items-center gap-1">
              {[0, 1, 2, 3, 4, 5, 6].map((day) => {
                const active = weekdays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() =>
                      onWeekdaysChange((prev) =>
                        prev.includes(day)
                          ? prev.length > 1
                            ? prev.filter((d) => d !== day)
                            : prev
                          : [...prev, day].sort(),
                      )
                    }
                    className={`h-7 w-7 rounded-md border text-[11px] font-medium ${
                      active
                        ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {t(`weekdayShort${day}`)}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {scheduleKind === "cron" && (
        <label className="mt-3 flex flex-col gap-1 text-xs">
          <span className="text-[var(--text-secondary)]">{t("schedCronExpr")}</span>
          <input
            type="text"
            value={cronExpr}
            onChange={(e) => onCronExprChange(e.target.value)}
            placeholder="0 9 * * 1-5"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </label>
      )}

      {/* Live Next Run Preview */}
      <div className="mt-3 flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs">
        <span className="text-[var(--text-secondary)]">{t("schedNextRunPreview")}</span>
        {!preview.ok ? (
          <span className="font-mono text-[11px] text-[var(--status-error)]">{preview.error}</span>
        ) : preview.nextRunAt ? (
          <span className="font-mono text-[11.5px] text-[var(--text-primary)]">
            {formatAbsoluteTime(preview.nextRunAt)} (
            {formatRelativeFuture(preview.nextRunAt, locale)})
          </span>
        ) : (
          <span className="text-[var(--text-muted)]">{t("schedNextRunNone")}</span>
        )}
      </div>

      {/* Mode, Permission, Model, Strategy */}
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <ThemedSelect
          label={t("schedModeLabel")}
          value={sessionMode}
          onChange={(v) => onSessionModeChange(v as SessionMode)}
          options={[
            { value: "agent", label: t("modeAgent") },
            { value: "plan", label: t("modePlan") },
            { value: "goal", label: t("modeGoal") },
          ]}
        />

        <ThemedSelect
          label={t("defaultPermissionModeLabel")}
          value={permissionMode}
          onChange={(v) => onPermissionModeChange(v as PermissionMode)}
          options={[
            { value: "ask", label: t("permAsk") },
            { value: "accept-edits", label: t("permAcceptEdits") },
            { value: "auto", label: t("permAuto") },
            { value: "full-access", label: t("permFullAccess") },
          ]}
        />

        <ThemedSelect
          label={t("subagentModel")}
          value={modelId}
          onChange={onModelIdChange}
          options={[
            { value: "", label: t("subagentInherit") },
            ...models.map((m) => ({ value: m.id, label: m.name })),
          ]}
        />

        <ThemedSelect
          label={t("schedStrategyLabel")}
          value={sessionStrategy}
          onChange={(v) => onSessionStrategyChange(v as SessionStrategy)}
          options={[
            { value: "new", label: t("schedStrategyNew") },
            { value: "reuse", label: t("schedStrategyReuse") },
          ]}
        />
      </div>

      {/* Explicit Plan/Goal Unattended Warning */}
      {(sessionMode === "plan" || sessionMode === "goal") && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 p-3 text-xs text-[var(--status-warning)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{t("schedPlanWarning")}</span>
        </div>
      )}
    </section>
  );
}
