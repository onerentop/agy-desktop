import {
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotProfile,
  type PermissionMode,
  type ScheduledTask,
  type ScheduleKind,
  type SessionMode,
  type SessionStrategy,
} from "@agy-desktop/shared";
import { ArrowLeft, Calendar, CalendarClock, ChevronDown, List, Plus, Webhook } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  computeScheduleStats,
  formatDateKey,
  projectCalendarMonth,
} from "../../lib/scheduleCalendar.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { EventTriggersPanel } from "./components/EventTriggersPanel.tsx";
import { ScheduledCalendarView } from "./components/ScheduledCalendarView.tsx";
import { ScheduledRunHistory } from "./components/ScheduledRunHistory.tsx";
import { ScheduledTaskForm, type SchedulePreviewState } from "./components/ScheduledTaskForm.tsx";
import { ScheduledTaskList } from "./components/ScheduledTaskList.tsx";
import { formatDurationMs } from "./components/scheduledUtils.ts";

export function ScheduledPage() {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const ltmBots = useAppStore((s) => s.config.longTermMemory?.bots);
  const projects = useAppStore((s) => s.projects);
  const allProjects = useAppStore((s) => s.allProjects);
  const models = useAppStore((s) => s.models);
  const scheduledTasks = useAppStore((s) => s.scheduledTasks);
  const scheduledRunsByTask = useAppStore((s) => s.scheduledRunsByTask);
  const selectedScheduledTaskId = useAppStore((s) => s.selectedScheduledTaskId);

  const closeScheduled = useAppStore((s) => s.closeScheduled);
  const setSelectedScheduledTaskId = useAppStore((s) => s.setSelectedScheduledTaskId);
  const refreshScheduledTasks = useAppStore((s) => s.refreshScheduledTasks);
  const refreshScheduledRuns = useAppStore((s) => s.refreshScheduledRuns);
  const openScheduledConversation = useAppStore((s) => s.openScheduledConversation);
  const showToast = useAppStore((s) => s.showToast);

  const [pageTab, setPageTab] = useState<"cron" | "events">("cron");
  const [creatingNew, setCreatingNew] = useState(false);
  const [viewMode, setViewMode] = useState<"list" | "calendar">("list");
  const [projectFilter, setProjectFilter] = useState<string>("__all__");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const nowDate = useMemo(() => new Date(), []);
  const [calYear, setCalYear] = useState(nowDate.getFullYear());
  const [calMonth, setCalMonth] = useState(nowDate.getMonth());
  const [selectedDateKey, setSelectedDateKey] = useState(() => formatDateKey(new Date()));

  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState<string>("");
  const [botId, setBotId] = useState<string>("");
  const [prompt, setPrompt] = useState("");
  const [scheduleKind, setScheduleKind] = useState<ScheduleKind>("daily");
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [timeOfDay, setTimeOfDay] = useState("09:00");
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [cronExpr, setCronExpr] = useState("0 9 * * 1-5");
  const [sessionMode, setSessionMode] = useState<SessionMode>("agent");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("auto");
  const [modelId, setModelId] = useState<string>("");
  const [sessionStrategy, setSessionStrategy] = useState<SessionStrategy>("new");
  const [enabled, setEnabled] = useState(true);

  const [preview, setPreview] = useState<SchedulePreviewState>({ ok: true, nextRunAt: null });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    void refreshScheduledTasks();
  }, [refreshScheduledTasks]);

  const preloadedRunTaskIdsRef = useRef<Set<string>>(new Set());

  // Preload recent runs for all tasks so statistics & calendar overlay stay accurate
  useEffect(() => {
    const currentRuns = useAppStore.getState().scheduledRunsByTask;
    for (const task of scheduledTasks) {
      if (preloadedRunTaskIdsRef.current.has(task.id)) continue;
      preloadedRunTaskIdsRef.current.add(task.id);
      if (!currentRuns[task.id]) {
        void refreshScheduledRuns(task.id);
      }
    }
  }, [scheduledTasks, refreshScheduledRuns]);

  useEffect(() => {
    if (!filterMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (filterMenuRef.current?.contains(ev.target as Node)) return;
      setFilterMenuOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setFilterMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [filterMenuOpen]);

  const memoryBots = useMemo<MemoryBotProfile[]>(
    () => (ltmBots && ltmBots.length > 0 ? ltmBots : [DEFAULT_MEMORY_BOT_PROFILE]),
    [ltmBots],
  );

  const filteredTasks = useMemo(
    () =>
      scheduledTasks.filter((tk) => {
        if (projectFilter === "__all__") return true;
        if (projectFilter === "__temp__") return tk.projectId === null;
        return tk.projectId === projectFilter;
      }),
    [scheduledTasks, projectFilter],
  );

  const scheduleStats = useMemo(
    () => computeScheduleStats(scheduledTasks, scheduledRunsByTask, { projectFilter }),
    [scheduledTasks, scheduledRunsByTask, projectFilter],
  );

  const calendarCells = useMemo(
    () =>
      projectCalendarMonth(calYear, calMonth, scheduledTasks, scheduledRunsByTask, {
        projectFilter,
      }),
    [calYear, calMonth, scheduledTasks, scheduledRunsByTask, projectFilter],
  );

  const selectedDayCell = useMemo(
    () => calendarCells.find((c) => c.dateKey === selectedDateKey) ?? calendarCells[0] ?? null,
    [calendarCells, selectedDateKey],
  );

  const projectFilterOptions = useMemo(
    () => [
      { value: "__all__", label: t("schedProjectFilterAll") },
      { value: "__temp__", label: t("schedProjectFilterTemp") },
      ...allProjects.map((p) => ({
        value: p.id,
        label: p.archived ? `${p.name} (${t("archivedTag")})` : p.name,
      })),
    ],
    [allProjects, t],
  );

  const currentProjectFilterLabel =
    projectFilterOptions.find((o) => o.value === projectFilter)?.label ??
    t("schedProjectFilterAll");

  const selectedTask = useMemo(
    () =>
      creatingNew
        ? null
        : (filteredTasks.find((tk) => tk.id === selectedScheduledTaskId) ??
          filteredTasks[0] ??
          null),
    [creatingNew, filteredTasks, selectedScheduledTaskId],
  );

  const loadedTaskIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (creatingNew) {
      loadedTaskIdRef.current = "__new__";
      return;
    }
    const nextId = selectedTask?.id ?? null;
    if (nextId === loadedTaskIdRef.current) return;
    loadedTaskIdRef.current = nextId;
    setConfirmDelete(false);
    if (!selectedTask) return;
    setName(selectedTask.name);
    setProjectId(selectedTask.projectId ?? "");
    setBotId(selectedTask.botId ?? "");
    setPrompt(selectedTask.prompt);
    setScheduleKind(selectedTask.scheduleKind);
    setIntervalMinutes(selectedTask.intervalMinutes ?? 60);
    setTimeOfDay(selectedTask.timeOfDay ?? "09:00");
    setWeekdays(selectedTask.weekdays.length > 0 ? selectedTask.weekdays : [1]);
    setCronExpr(selectedTask.cronExpr ?? "0 9 * * 1-5");
    setSessionMode(selectedTask.sessionMode);
    setPermissionMode(selectedTask.permissionMode);
    setModelId(selectedTask.modelId ?? "");
    setSessionStrategy(selectedTask.sessionStrategy);
    setEnabled(selectedTask.enabled);
  }, [creatingNew, selectedTask]);

  useEffect(() => {
    if (selectedTask?.id) {
      void refreshScheduledRuns(selectedTask.id);
    }
  }, [selectedTask?.id, refreshScheduledRuns]);

  const previewSeqRef = useRef(0);

  // Live preview of next scheduled run & cron validation (250ms debounce + stale-response guard)
  useEffect(() => {
    let active = true;
    const seq = ++previewSeqRef.current;
    const timerId = window.setTimeout(() => {
      void window.agyDesktop.scheduled
        .previewNextRun({
          scheduleKind,
          intervalMinutes,
          timeOfDay,
          weekdays,
          cronExpr,
          enabled,
        })
        .then((res) => {
          if (active && seq === previewSeqRef.current) {
            setPreview(res);
          }
        })
        .catch(() => {});
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timerId);
    };
  }, [scheduleKind, intervalMinutes, timeOfDay, weekdays, cronExpr, enabled]);

  const startNewTask = () => {
    setViewMode("list");
    setCreatingNew(true);
    setConfirmDelete(false);
    setName("");
    setProjectId(projects[0]?.id ?? "");
    setBotId("");
    setPrompt("");
    setScheduleKind("daily");
    setIntervalMinutes(60);
    setTimeOfDay("09:00");
    setWeekdays([1, 2, 3, 4, 5]);
    setCronExpr("0 9 * * 1-5");
    setSessionMode("agent");
    setPermissionMode("auto");
    setModelId(config.defaultModelId ?? "");
    setSessionStrategy("new");
    setEnabled(true);
  };

  const handleSave = async () => {
    if (!name.trim() || !prompt.trim()) return;
    if (scheduleKind === "cron" && !preview.ok) {
      showToast(preview.error ?? "Invalid cron expression", "error");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        projectId: projectId || null,
        botId: botId || null,
        prompt: prompt.trim(),
        scheduleKind,
        intervalMinutes: scheduleKind === "interval" ? intervalMinutes : null,
        timeOfDay: scheduleKind === "daily" || scheduleKind === "weekly" ? timeOfDay : null,
        weekdays: scheduleKind === "weekly" ? weekdays : [],
        cronExpr: scheduleKind === "cron" ? cronExpr.trim() : null,
        sessionMode,
        permissionMode,
        modelId: modelId || null,
        sessionStrategy,
        enabled,
      };
      if (creatingNew || !selectedTask) {
        const created = await window.agyDesktop.scheduled.create(payload);
        setCreatingNew(false);
        loadedTaskIdRef.current = null;
        await refreshScheduledTasks();
        setSelectedScheduledTaskId(created.id);
      } else {
        await window.agyDesktop.scheduled.update({ id: selectedTask.id, ...payload });
        await refreshScheduledTasks();
      }
      showToast(t("schedSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleTask = async (task: ScheduledTask) => {
    try {
      await window.agyDesktop.scheduled.update({ id: task.id, enabled: !task.enabled });
      if (selectedTask?.id === task.id) {
        setEnabled(!task.enabled);
      }
      await refreshScheduledTasks();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleRunNow = async (taskId: string) => {
    try {
      const res = await window.agyDesktop.scheduled.runNow(taskId);
      if (res.ok) {
        showToast(t("schedTriggered"), "success");
      } else {
        showToast(
          t("schedRejectedToast", {
            code: res.errorCode ?? "ERROR",
            message: res.errorMessage ?? "",
          }),
          "error",
        );
      }
      await refreshScheduledTasks();
      await refreshScheduledRuns(taskId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleDelete = async () => {
    if (!selectedTask) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      await window.agyDesktop.scheduled.delete(selectedTask.id);
      setConfirmDelete(false);
      loadedTaskIdRef.current = null;
      await refreshScheduledTasks();
      showToast(t("schedDeleted"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const runs = selectedTask ? (scheduledRunsByTask[selectedTask.id] ?? []) : [];
  const showEditor = creatingNew || selectedTask !== null;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Top Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={closeScheduled}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t("backToChat")}</span>
          </button>
          <div>
            <h1 className="text-sm font-semibold text-[var(--text-primary)]">
              {t("scheduledTitle")}
            </h1>
            <p className="text-[11px] text-[var(--text-muted)]">{t("scheduledSubtitle")}</p>
          </div>
          <div className="ml-2 flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setPageTab("cron")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors ${
                pageTab === "cron"
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <CalendarClock className="h-3.5 w-3.5" />
              <span>Cron 定时</span>
            </button>
            <button
              type="button"
              onClick={() => setPageTab("events")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors ${
                pageTab === "events"
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Webhook className="h-3.5 w-3.5" />
              <span>Webhook / 文件监控</span>
            </button>
          </div>
        </div>
        {pageTab === "cron" && (
          <div className="flex flex-wrap items-center gap-2">
            {/* Custom Project Filter Popover (zero native <select>) */}
            <div ref={filterMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={filterMenuOpen}
                onClick={() => setFilterMenuOpen((v) => !v)}
                className="inline-flex h-8 max-w-[190px] items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              >
                <span className="truncate">{currentProjectFilterLabel}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              </button>
              {filterMenuOpen && (
                <div
                  role="listbox"
                  className="absolute top-full right-0 z-40 mt-1 max-h-60 w-56 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                >
                  {projectFilterOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={opt.value === projectFilter}
                      onClick={() => {
                        setProjectFilter(opt.value);
                        setFilterMenuOpen(false);
                      }}
                      className={`flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                        opt.value === projectFilter
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span className="truncate">{opt.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* List / Calendar View Toggle */}
            <div className="flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                  viewMode === "list"
                    ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>{t("schedViewList")}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("calendar")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                  viewMode === "calendar"
                    ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Calendar className="h-3.5 w-3.5" />
                <span>{t("schedViewCalendar")}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={startNewTask}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t("schedNewTask")}</span>
            </button>
          </div>
        )}
      </div>

      {pageTab === "events" ? (
        <EventTriggersPanel bots={memoryBots} projects={allProjects} />
      ) : (
        <>
          {/* Run Statistics Bar (B8-SCHED-1) */}
          <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-5 py-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <div className="text-[10.5px] text-[var(--text-muted)]">
                {t("schedStatsTotalRuns")}
              </div>
              <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                {scheduleStats.totalRuns}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <div className="text-[10.5px] text-[var(--text-muted)]">
                {t("schedStatsSuccessRate")}
              </div>
              <div className="font-mono text-sm font-semibold text-[var(--status-success)]">
                {scheduleStats.totalRuns > 0 ? `${scheduleStats.successRatePct}%` : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <div className="text-[10.5px] text-[var(--text-muted)]">
                {t("schedStatsAvgDuration")}
              </div>
              <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                {scheduleStats.avgDurationMs > 0
                  ? formatDurationMs(0, scheduleStats.avgDurationMs)
                  : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <div className="text-[10.5px] text-[var(--text-muted)]">
                {t("schedStatsFailedRuns")}
              </div>
              <div className="font-mono text-sm font-semibold text-[var(--status-error)]">
                {scheduleStats.failedRuns + scheduleStats.rejectedRuns}
              </div>
            </div>
          </div>

          {viewMode === "calendar" ? (
            <ScheduledCalendarView
              calYear={calYear}
              calMonth={calMonth}
              locale={config.locale}
              nowDate={nowDate}
              selectedDateKey={selectedDateKey}
              calendarCells={calendarCells}
              selectedDayCell={selectedDayCell}
              onPrevMonth={() => {
                const d = new Date(calYear, calMonth - 1, 1);
                setCalYear(d.getFullYear());
                setCalMonth(d.getMonth());
              }}
              onToday={() => {
                const today = new Date();
                setCalYear(today.getFullYear());
                setCalMonth(today.getMonth());
                setSelectedDateKey(formatDateKey(today));
              }}
              onNextMonth={() => {
                const d = new Date(calYear, calMonth + 1, 1);
                setCalYear(d.getFullYear());
                setCalMonth(d.getMonth());
              }}
              onSelectDateKey={setSelectedDateKey}
              onSelectPlannedTask={(taskId) => {
                setCreatingNew(false);
                setSelectedScheduledTaskId(taskId);
                setViewMode("list");
              }}
              onRunNow={(taskId) => void handleRunNow(taskId)}
              onOpenConversation={(taskId, sessionId) =>
                void openScheduledConversation(taskId, sessionId)
              }
            />
          ) : (
            /* Main Split Pane (List View) */
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <ScheduledTaskList
                tasks={filteredTasks}
                bots={memoryBots}
                creatingNew={creatingNew}
                selectedTaskId={selectedTask?.id ?? null}
                locale={config.locale}
                onSelectTask={(taskId) => {
                  setCreatingNew(false);
                  setSelectedScheduledTaskId(taskId);
                }}
                onRunNow={(taskId) => void handleRunNow(taskId)}
                onToggleTask={(task) => void handleToggleTask(task)}
              />

              {/* Right Detail / Editor + Run History */}
              <div className="min-w-0 flex-1 overflow-y-auto p-6">
                {!showEditor ? (
                  <div className="flex h-full flex-col items-center justify-center text-center text-xs text-[var(--text-muted)]">
                    <CalendarClock className="mb-3 h-8 w-8 opacity-40" />
                    <p>{t("schedEmpty")}</p>
                    <button
                      type="button"
                      onClick={startNewTask}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t("schedNewTask")}</span>
                    </button>
                  </div>
                ) : (
                  <div className="mx-auto flex max-w-3xl flex-col gap-6">
                    <ScheduledTaskForm
                      creatingNew={creatingNew}
                      selectedTask={selectedTask}
                      allProjects={allProjects}
                      bots={memoryBots}
                      models={models}
                      locale={config.locale}
                      name={name}
                      onNameChange={setName}
                      projectId={projectId}
                      onProjectIdChange={setProjectId}
                      botId={botId}
                      onBotIdChange={setBotId}
                      prompt={prompt}
                      onPromptChange={setPrompt}
                      scheduleKind={scheduleKind}
                      onScheduleKindChange={setScheduleKind}
                      intervalMinutes={intervalMinutes}
                      onIntervalMinutesChange={setIntervalMinutes}
                      timeOfDay={timeOfDay}
                      onTimeOfDayChange={setTimeOfDay}
                      weekdays={weekdays}
                      onWeekdaysChange={setWeekdays}
                      cronExpr={cronExpr}
                      onCronExprChange={setCronExpr}
                      sessionMode={sessionMode}
                      onSessionModeChange={setSessionMode}
                      permissionMode={permissionMode}
                      onPermissionModeChange={setPermissionMode}
                      modelId={modelId}
                      onModelIdChange={setModelId}
                      sessionStrategy={sessionStrategy}
                      onSessionStrategyChange={setSessionStrategy}
                      preview={preview}
                      saving={saving}
                      confirmDelete={confirmDelete}
                      onRunNow={(taskId) => void handleRunNow(taskId)}
                      onDelete={() => void handleDelete()}
                      onSave={() => void handleSave()}
                    />

                    {!creatingNew && selectedTask && (
                      <ScheduledRunHistory
                        taskId={selectedTask.id}
                        runs={runs}
                        onRefresh={() => void refreshScheduledRuns(selectedTask.id)}
                        onOpenConversation={(taskId, sessionId) =>
                          void openScheduledConversation(taskId, sessionId)
                        }
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
