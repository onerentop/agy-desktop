import type {
  PermissionMode,
  ScheduledRun,
  ScheduledTask,
  ScheduleKind,
  SessionMode,
  SessionStrategy,
  TranscriptBlock,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  List,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MarkdownRenderer } from "../../components/MarkdownRenderer.tsx";
import {
  computeScheduleStats,
  formatDateKey,
  projectCalendarMonth,
} from "../../lib/scheduleCalendar.ts";
import { useAppStore } from "../../stores/appStore.ts";

function formatAbsoluteTime(ts: number | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  return d.toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDurationMs(startedAt: number, endedAt: number | null): string {
  if (!endedAt || endedAt <= startedAt) return "—";
  const ms = endedAt - startedAt;
  if (ms < 1000) return `${ms}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

function formatRelativeFuture(ts: number | null, locale: string): string {
  if (!ts) return "";
  const diffMin = Math.round((ts - Date.now()) / 60_000);
  if (diffMin <= 0) return locale === "zh-CN" ? "即将执行" : "due soon";
  if (diffMin < 60) return locale === "zh-CN" ? `${diffMin} 分钟后` : `in ${diffMin}m`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return locale === "zh-CN" ? `${diffHr} 小时后` : `in ${diffHr}h`;
  const diffDay = Math.round(diffHr / 24);
  return locale === "zh-CN" ? `${diffDay} 天后` : `in ${diffDay}d`;
}

function describeSchedule(task: ScheduledTask, t: (k: string) => string): string {
  switch (task.scheduleKind) {
    case "manual":
      return t("schedKindManual");
    case "interval":
      return `${t("schedKindInterval")} · ${task.intervalMinutes ?? 60}m`;
    case "hourly":
      return t("schedKindHourly");
    case "daily":
      return `${t("schedKindDaily")} · ${task.timeOfDay ?? "09:00"}`;
    case "weekly":
      return `${t("schedKindWeekly")} · ${task.timeOfDay ?? "09:00"}`;
    case "cron":
      return `Cron · ${task.cronExpr ?? ""}`;
    default:
      return task.scheduleKind;
  }
}

function RunStatusBadge({ status }: { status: ScheduledRun["status"] | null }) {
  const { t } = useTranslation();
  if (!status) return null;
  if (status === "running") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-running)]">
        <Loader2 className="h-3 w-3 animate-spin" />
        <span>{t("schedStatusRunning")}</span>
      </span>
    );
  }
  if (status === "completed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
        <CheckCircle2 className="h-3 w-3" />
        <span>{t("schedStatusCompleted")}</span>
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)]">
        <AlertTriangle className="h-3 w-3" />
        <span>{t("schedStatusRejected")}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-error)]">
      <XCircle className="h-3 w-3" />
      <span>{t("schedStatusFailed")}</span>
    </span>
  );
}

function ThemedSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current?.contains(ev.target as Node)) return;
      setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={rootRef} className="relative flex flex-col gap-1 text-xs">
      <span className="text-[var(--text-secondary)]">{label}</span>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-left text-xs text-[var(--text-primary)] outline-none hover:border-[var(--border-strong)]"
      >
        <span className="truncate">{current?.label ?? "—"}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
      </button>
      {open && (
        <div
          role="listbox"
          className="absolute top-full left-0 z-40 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          {options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="option"
              aria-selected={opt.value === value}
              onClick={() => {
                onChange(opt.value);
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                opt.value === value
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
  );
}

function InlineRunTranscript({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation();
  const [blocks, setBlocks] = useState<TranscriptBlock[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void window.agyDesktop.sessions
      .getTranscript(sessionId)
      .then((res) => {
        if (active) setBlocks(res.blocks);
      })
      .catch((err) => {
        if (active) {
          setBlocks([]);
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-3 text-xs text-[var(--text-muted)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>{t("schedTranscriptLoading")}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mt-2 rounded-lg border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-2.5 py-1.5 text-xs text-[var(--status-error)]">
        {error}
      </div>
    );
  }

  if (blocks.length === 0) {
    return <div className="py-2 text-xs text-[var(--text-muted)]">{t("schedTranscriptEmpty")}</div>;
  }

  return (
    <div className="mt-2 flex max-h-80 flex-col gap-2 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
      {blocks.map((block) => {
        const payload = block.payload as Record<string, unknown>;
        if (block.role === "user" && block.kind === "text") {
          return (
            <div
              key={block.id}
              className="self-end rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5 text-xs whitespace-pre-wrap text-[var(--text-primary)]"
            >
              {String(payload.text ?? "")}
            </div>
          );
        }
        if (block.kind === "text") {
          const isError = Boolean(payload.isError);
          if (isError) {
            return (
              <div
                key={block.id}
                className="rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2.5 py-1.5 text-xs text-[var(--status-error)]"
              >
                {String(payload.text ?? "")}
              </div>
            );
          }
          return (
            <div key={block.id} className="text-xs">
              <MarkdownRenderer content={String(payload.text ?? "")} />
            </div>
          );
        }
        if (block.kind === "tool_call") {
          return (
            <div
              key={block.id}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-secondary)]"
            >
              [{String(payload.status ?? "done")}] {String(payload.title ?? "Tool")}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

export function ScheduledPage() {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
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

  const [preview, setPreview] = useState<{
    ok: boolean;
    nextRunAt: number | null;
    error?: string;
  }>({ ok: true, nextRunAt: null });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [expandedRunIds, setExpandedRunIds] = useState<Record<string, boolean>>({});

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
        </div>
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
      </div>

      {/* Run Statistics Bar (B8-SCHED-1) */}
      <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-5 py-2.5 sm:grid-cols-4">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
          <div className="text-[10.5px] text-[var(--text-muted)]">{t("schedStatsTotalRuns")}</div>
          <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
            {scheduleStats.totalRuns}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
          <div className="text-[10.5px] text-[var(--text-muted)]">{t("schedStatsSuccessRate")}</div>
          <div className="font-mono text-sm font-semibold text-[var(--status-success)]">
            {scheduleStats.totalRuns > 0 ? `${scheduleStats.successRatePct}%` : "—"}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
          <div className="text-[10.5px] text-[var(--text-muted)]">{t("schedStatsAvgDuration")}</div>
          <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
            {scheduleStats.avgDurationMs > 0
              ? formatDurationMs(0, scheduleStats.avgDurationMs)
              : "—"}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
          <div className="text-[10.5px] text-[var(--text-muted)]">{t("schedStatsFailedRuns")}</div>
          <div className="font-mono text-sm font-semibold text-[var(--status-error)]">
            {scheduleStats.failedRuns + scheduleStats.rejectedRuns}
          </div>
        </div>
      </div>

      {viewMode === "calendar" ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
          {/* Calendar Month Grid */}
          <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold text-[var(--text-primary)]">
                {new Date(calYear, calMonth, 1).toLocaleDateString(config.locale, {
                  year: "numeric",
                  month: "long",
                })}
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    const d = new Date(calYear, calMonth - 1, 1);
                    setCalYear(d.getFullYear());
                    setCalMonth(d.getMonth());
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>{t("schedCalPrevMonth")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const today = new Date();
                    setCalYear(today.getFullYear());
                    setCalMonth(today.getMonth());
                    setSelectedDateKey(formatDateKey(today));
                  }}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {t("schedCalToday")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const d = new Date(calYear, calMonth + 1, 1);
                    setCalYear(d.getFullYear());
                    setCalMonth(d.getMonth());
                  }}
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
                    onClick={() => setSelectedDateKey(cell.dateKey)}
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
                          onClick={() => {
                            setCreatingNew(false);
                            setSelectedScheduledTaskId(trig.taskId);
                            setViewMode("list");
                          }}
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
                          onClick={() => void handleRunNow(trig.taskId)}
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
                              onClick={() =>
                                void openScheduledConversation(run.taskId, run.sessionId as string)
                              }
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
      ) : (
        /* Main Split Pane (List View) */
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Task List */}
          <aside className="flex w-80 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
            <div className="flex-1 overflow-y-auto p-3">
              {filteredTasks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-5 text-center text-xs text-[var(--text-muted)]">
                  <CalendarClock className="mx-auto mb-2 h-6 w-6 opacity-50" />
                  <p>{t("schedEmpty")}</p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {filteredTasks.map((task) => {
                    const isSelected = !creatingNew && selectedTask?.id === task.id;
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
                            onClick={() => {
                              setCreatingNew(false);
                              setSelectedScheduledTaskId(task.id);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                              {task.name}
                            </div>
                            <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                              {describeSchedule(task, t)}
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              title={t("schedRunNow")}
                              onClick={() => void handleRunNow(task.id)}
                              className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            >
                              <Play className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleTask(task)}
                              aria-label="Toggle task"
                              className={`h-4 w-7 rounded-full p-0.5 transition-colors ${
                                task.enabled
                                  ? "bg-[var(--status-success)]"
                                  : "bg-[var(--border-strong)]"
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
                              ? `${formatRelativeFuture(task.nextRunAt, config.locale)} (${formatAbsoluteTime(task.nextRunAt)})`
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
                {/* Task Form */}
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
                            onClick={() => void handleRunNow(selectedTask.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            <Play className="h-3.5 w-3.5" />
                            <span>{t("schedRunNow")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete()}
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
                          saving ||
                          !name.trim() ||
                          !prompt.trim() ||
                          (scheduleKind === "cron" && !preview.ok)
                        }
                        onClick={() => void handleSave()}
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
                        onChange={(e) => setName(e.target.value)}
                        placeholder={t("schedTaskNamePlaceholder")}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </label>

                    <ThemedSelect
                      label={t("schedProject")}
                      value={projectId}
                      onChange={setProjectId}
                      options={[
                        { value: "", label: t("schedNoProject") },
                        ...allProjects.map((p) => ({
                          value: p.id,
                          label: p.archived ? `${p.name} (${t("archivedTag")})` : p.name,
                        })),
                      ]}
                    />
                  </div>

                  <label className="mt-4 flex flex-col gap-1 text-xs">
                    <span className="text-[var(--text-secondary)]">{t("schedPrompt")}</span>
                    <textarea
                      rows={4}
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      placeholder={t("schedPromptPlaceholder")}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </label>

                  {/* Schedule Frequency Selector */}
                  <div className="mt-4">
                    <div className="mb-1.5 text-xs text-[var(--text-secondary)]">
                      {t("schedKindLabel")}
                    </div>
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
                          onClick={() => setScheduleKind(kind)}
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
                          onChange={(e) => setIntervalMinutes(Number(e.target.value) || 5)}
                          className="w-24 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] outline-none"
                        />
                      </label>
                      {[15, 30, 60, 360].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setIntervalMinutes(m)}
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
                          onChange={(e) => setTimeOfDay(e.target.value)}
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
                                  setWeekdays((prev) =>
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
                        onChange={(e) => setCronExpr(e.target.value)}
                        placeholder="0 9 * * 1-5"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </label>
                  )}

                  {/* Live Next Run Preview */}
                  <div className="mt-3 flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs">
                    <span className="text-[var(--text-secondary)]">{t("schedNextRunPreview")}</span>
                    {!preview.ok ? (
                      <span className="font-mono text-[11px] text-[var(--status-error)]">
                        {preview.error}
                      </span>
                    ) : preview.nextRunAt ? (
                      <span className="font-mono text-[11.5px] text-[var(--text-primary)]">
                        {formatAbsoluteTime(preview.nextRunAt)} (
                        {formatRelativeFuture(preview.nextRunAt, config.locale)})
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
                      onChange={(v) => setSessionMode(v as SessionMode)}
                      options={[
                        { value: "agent", label: t("modeAgent") },
                        { value: "plan", label: t("modePlan") },
                        { value: "goal", label: t("modeGoal") },
                      ]}
                    />

                    <ThemedSelect
                      label={t("defaultPermissionModeLabel")}
                      value={permissionMode}
                      onChange={(v) => setPermissionMode(v as PermissionMode)}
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
                      onChange={setModelId}
                      options={[
                        { value: "", label: t("subagentInherit") },
                        ...models.map((m) => ({ value: m.id, label: m.name })),
                      ]}
                    />

                    <ThemedSelect
                      label={t("schedStrategyLabel")}
                      value={sessionStrategy}
                      onChange={(v) => setSessionStrategy(v as SessionStrategy)}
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

                {/* Run History */}
                {!creatingNew && selectedTask && (
                  <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-5">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                        {t("schedRunHistory")} ({runs.length})
                      </h3>
                      <button
                        type="button"
                        onClick={() => void refreshScheduledRuns(selectedTask.id)}
                        className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {runs.length === 0 ? (
                      <div className="py-4 text-center text-xs text-[var(--text-muted)]">
                        {t("schedNoRuns")}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {runs.map((run) => {
                          const isExpanded = Boolean(expandedRunIds[run.id]);
                          return (
                            <div
                              key={run.id}
                              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <RunStatusBadge status={run.status} />
                                  <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)]">
                                    {run.triggerKind === "manual"
                                      ? t("schedTriggerManual")
                                      : t("schedTriggerSchedule")}
                                  </span>
                                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                                    {formatAbsoluteTime(run.startedAt)}
                                  </span>
                                  <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                                    {formatDurationMs(run.startedAt, run.endedAt)}
                                  </span>
                                </div>

                                {run.sessionId && (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedRunIds((prev) => ({
                                          ...prev,
                                          [run.id]: !prev[run.id],
                                        }))
                                      }
                                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                    >
                                      {isExpanded ? (
                                        <ChevronDown className="h-3 w-3" />
                                      ) : (
                                        <ChevronRight className="h-3 w-3" />
                                      )}
                                      <span>
                                        {isExpanded
                                          ? t("schedHideTranscript")
                                          : t("schedViewTranscript")}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (run.sessionId) {
                                          void openScheduledConversation(
                                            selectedTask.id,
                                            run.sessionId,
                                          );
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                      <span>{t("schedOpenConversation")}</span>
                                    </button>
                                  </div>
                                )}
                              </div>

                              {(run.errorCode || run.errorMessage) && (
                                <div className="mt-2 rounded-md border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-2.5 py-1.5 text-[11.5px] text-[var(--status-error)]">
                                  {run.errorCode && (
                                    <span className="mr-1.5 font-mono font-semibold">
                                      [{run.errorCode}]
                                    </span>
                                  )}
                                  <span>{run.errorMessage}</span>
                                </div>
                              )}

                              {isExpanded && run.sessionId && (
                                <InlineRunTranscript sessionId={run.sessionId} />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
