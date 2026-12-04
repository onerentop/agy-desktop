import type {
  BackgroundTaskOutput,
  BackgroundTaskSummary,
  Session,
  SessionTodo,
  TodoStep,
} from "@agy-desktop/shared";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ExternalLink,
  FileText,
  ListChecks,
  Loader2,
  Play,
  Plus,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { type LiveToolCall, useAppStore } from "../../stores/appStore.ts";
import { PlanHistoryPanel } from "../approvals/ApprovalCards.tsx";
import { buildUnifiedBackgroundTasks, type UnifiedBackgroundTask } from "./backgroundTaskModel.ts";

const EMPTY_TODOS: SessionTodo[] = [];
const EMPTY_LIVE_STEPS: TodoStep[] = [];
const EMPTY_BG_TASKS: BackgroundTaskSummary[] = [];
const EMPTY_STREAMING_TOOLS: LiveToolCall[] = [];
const EMPTY_WORKERS: Session[] = [];

export function TaskDock({
  sessionId,
  workspacePath,
  maxWidth,
}: {
  sessionId: string;
  workspacePath: string | null;
  maxWidth: number;
}) {
  const { t } = useTranslation();
  const persistedTodos = useAppStore((s) => s.todosBySession[sessionId]) ?? EMPTY_TODOS;
  const liveSteps = useAppStore((s) => s.todoStepsBySession[sessionId]) ?? EMPTY_LIVE_STEPS;
  const bgTasks = useAppStore((s) => s.bgTasksBySession[sessionId]) ?? EMPTY_BG_TASKS;
  const streamingTools =
    useAppStore((s) => s.streamingToolsBySession[sessionId]) ?? EMPTY_STREAMING_TOOLS;
  const workers = useAppStore((s) => s.workersByParent[sessionId]) ?? EMPTY_WORKERS;
  const planApprovals = useAppStore((s) => s.planApprovals);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const isSessionRunning = Boolean(runningSessions[sessionId]);
  const refreshTodos = useAppStore((s) => s.refreshTodos);
  const refreshBgTasks = useAppStore((s) => s.refreshBgTasks);
  const inspectWorkerInPanel = useAppStore((s) => s.inspectWorkerInPanel);
  const showToast = useAppStore((s) => s.showToast);

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"todos" | "bg" | "plans">("todos");
  const [newTodoText, setNewTodoText] = useState("");
  const [newCmd, setNewCmd] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [manualTaskOutput, setManualTaskOutput] = useState<BackgroundTaskOutput | null>(null);
  const [busy, setBusy] = useState(false);

  // Clear selected background task output when switching sessions so logs never leak across sessions
  useEffect(() => {
    if (sessionId) {
      setSelectedTaskId(null);
      setManualTaskOutput(null);
      setOpen(false);
      setTab("todos");
    }
  }, [sessionId]);

  const unifiedTasks = useMemo(
    () =>
      buildUnifiedBackgroundTasks({
        manualTasks: bgTasks,
        streamingTools,
        workers,
        runningSessions,
      }),
    [bgTasks, streamingTools, workers, runningSessions],
  );

  const runningManualCount = bgTasks.filter((task) => task.status === "running").length;
  const runningUnifiedCount = unifiedTasks.length;

  const selectedTask: UnifiedBackgroundTask | null = useMemo(
    () => unifiedTasks.find((item) => item.id === selectedTaskId) ?? null,
    [unifiedTasks, selectedTaskId],
  );

  // Auto-select the top task when opening the Background Tasks tab so logs show immediately
  useEffect(() => {
    if (!open || tab !== "bg") return;
    if (selectedTask) return;
    const first = unifiedTasks[0];
    if (first) setSelectedTaskId(first.id);
  }, [open, tab, selectedTask, unifiedTasks]);

  const selectedManualId =
    selectedTask?.source === "manual" ? (selectedTask.manualTask?.id ?? null) : null;

  // Poll running manual background tasks & selected manual output while dock is open or tasks are running
  useEffect(() => {
    if (runningManualCount === 0 && !(open && tab === "bg")) return;
    const poll = () => {
      void refreshBgTasks(sessionId);
      if (open && tab === "bg" && selectedManualId) {
        void window.agyDesktop.bg
          .getOutput(selectedManualId)
          .then(setManualTaskOutput)
          .catch(() => setManualTaskOutput(null));
      }
    };
    poll();
    const id = window.setInterval(poll, 1500);
    return () => window.clearInterval(id);
  }, [sessionId, runningManualCount, open, tab, selectedManualId, refreshBgTasks]);

  useEffect(() => {
    if (!selectedManualId || !open || tab !== "bg") {
      setManualTaskOutput(null);
      return;
    }
    void window.agyDesktop.bg
      .getOutput(selectedManualId)
      .then(setManualTaskOutput)
      .catch(() => setManualTaskOutput(null));
  }, [selectedManualId, open, tab]);

  const effectiveTodos =
    persistedTodos.length > 0
      ? persistedTodos
      : liveSteps.map((s, idx) => ({
          id: `live-${idx}`,
          sessionId,
          content: s.title,
          status:
            s.status === "done"
              ? ("completed" as const)
              : s.status === "skipped" || s.status === "failed"
                ? ("cancelled" as const)
                : s.status === "in_progress"
                  ? ("in_progress" as const)
                  : ("pending" as const),
          priority: "medium" as const,
          sortOrder: idx,
          updatedAt: 0,
        }));

  const doneCount = effectiveTodos.filter((item) => item.status === "completed").length;
  const activeTodo = effectiveTodos.find((item) => item.status === "in_progress");
  const allTodosSettled =
    effectiveTodos.length > 0 &&
    effectiveTodos.every((item) => item.status === "completed" || item.status === "cancelled");

  // Keep the dock compact when idle and all todos/running processes have settled so it never crowds chat.
  const showCompactTriggerOnly =
    !open &&
    runningUnifiedCount === 0 &&
    (effectiveTodos.length === 0 || (!isSessionRunning && allTodosSettled));

  const handleAddTodo = async () => {
    const trimmed = newTodoText.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const next = [
        ...persistedTodos.map((item) => ({
          id: item.id,
          content: item.content,
          status: item.status,
          priority: item.priority,
        })),
        { content: trimmed, status: "pending" as const, priority: "medium" as const },
      ];
      await window.agyDesktop.todos.replace(sessionId, next);
      await refreshTodos(sessionId);
      setNewTodoText("");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTodo = async (todoId: string) => {
    if (todoId.startsWith("live-")) return;
    try {
      await window.agyDesktop.todos.toggle(sessionId, todoId);
      await refreshTodos(sessionId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleClearTodos = async () => {
    try {
      await window.agyDesktop.todos.clear(sessionId);
      await refreshTodos(sessionId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleStartBg = async () => {
    const cmd = newCmd.trim();
    if (!cmd) return;
    if (!workspacePath) {
      showToast(t("bgNoWorkspace"), "error");
      return;
    }
    setBusy(true);
    try {
      const started = await window.agyDesktop.bg.start({
        sessionId,
        cwd: workspacePath,
        command: cmd,
      });
      setNewCmd("");
      setSelectedTaskId(`manual:${started.id}`);
      await refreshBgTasks(sessionId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const renderSourceBadge = (source: UnifiedBackgroundTask["source"]) => {
    if (source === "agent") {
      return (
        <span className="shrink-0 rounded-full border border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] px-1.5 py-px text-[9.5px] font-medium text-[var(--status-approval)]">
          {t("bgSourceAgent")}
        </span>
      );
    }
    if (source === "worker") {
      return (
        <span className="shrink-0 rounded-full border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-1.5 py-px text-[9.5px] font-medium text-[var(--status-warning)]">
          {t("bgSourceWorker")}
        </span>
      );
    }
    return (
      <span className="shrink-0 rounded-full border border-[var(--status-success-border)] bg-[var(--status-success-soft)] px-1.5 py-px text-[9.5px] font-medium text-[var(--status-success)]">
        {t("bgSourceManual")}
      </span>
    );
  };

  if (showCompactTriggerOnly) {
    return (
      <div
        style={{ maxWidth }}
        className="mx-auto mb-1.5 flex w-full items-center justify-end gap-1.5 px-1 text-[11px] text-[var(--text-muted)]"
      >
        {planApprovals.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setTab("plans");
              setOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-2.5 py-0.5 transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FileText className="h-3 w-3 opacity-80" />
            <span className="tabular-nums">
              {t("planHistoryTitle", { count: planApprovals.length })}
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setTab("todos");
            setOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-2.5 py-0.5 transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {effectiveTodos.length > 0 && allTodosSettled ? (
            <CheckCircle2 className="h-3 w-3 text-[var(--status-success)]" />
          ) : (
            <ListChecks className="h-3 w-3 opacity-80" />
          )}
          <span className="tabular-nums">
            {t("taskDockTodosTab")}
            {effectiveTodos.length > 0 ? ` (${doneCount}/${effectiveTodos.length})` : ""}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("bg");
            setOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-2.5 py-0.5 transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Terminal className="h-3 w-3 opacity-80" />
          <span className="tabular-nums">
            {t("taskDockBgTab")}
            {unifiedTasks.length > 0 ? ` (${unifiedTasks.length})` : ""}
          </span>
        </button>
      </div>
    );
  }

  const activeLogOutput =
    selectedTask?.source === "manual"
      ? (manualTaskOutput?.output ?? "")
      : (selectedTask?.output ?? "");

  const hasActiveRun = runningUnifiedCount > 0 || (Boolean(activeTodo) && isSessionRunning);

  return (
    <div
      style={{ maxWidth }}
      className={`mx-auto mb-2 w-full border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/95 backdrop-blur-sm transition-colors ${
        open ? "rounded-xl shadow-sm" : "rounded-full shadow-xs hover:border-[var(--border-strong)]"
      }`}
    >
      {/* Collapsed / Expanded Header Bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
        >
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          )}
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              hasActiveRun
                ? "animate-pulse bg-[var(--status-running)]"
                : allTodosSettled
                  ? "bg-[var(--status-success)]"
                  : "bg-[var(--text-muted)]/60"
            }`}
          />
          <ListChecks className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
          <span className="shrink-0 font-medium tabular-nums text-[var(--text-primary)]">
            {t("taskDockTodosTab")} ({doneCount}/{effectiveTodos.length})
          </span>
          {!open && activeTodo && isSessionRunning && (
            <span className="inline-flex min-w-0 items-center gap-1 truncate text-[11px] text-[var(--status-running)]">
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
              <span className="truncate">{activeTodo.content}</span>
            </span>
          )}
          {!open && activeTodo && !isSessionRunning && (
            <span className="inline-flex min-w-0 items-center gap-1 truncate text-[11px] text-[var(--text-muted)]">
              <Circle className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">{activeTodo.content}</span>
            </span>
          )}
          {runningUnifiedCount > 0 && (
            <span className="shrink-0 rounded-full border border-[var(--status-running)]/30 bg-[var(--status-running)]/10 px-2 py-0.5 text-[10px] font-medium text-[var(--status-running)]">
              {t("bgRunningBadge", { count: runningUnifiedCount })}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-subtle)]/80 bg-[var(--bg-surface)]/80 p-0.5">
          {planApprovals.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setTab("plans");
                setOpen(true);
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition-colors ${
                open && tab === "plans"
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <FileText className="h-3 w-3" />
              <span className="tabular-nums">
                {t("planHistoryTitle", { count: planApprovals.length })}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setTab("todos");
              setOpen(true);
            }}
            className={`rounded-full px-2 py-0.5 text-[11px] transition-colors ${
              open && tab === "todos"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t("taskDockTodosTab")}
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("bg");
              setOpen(true);
            }}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition-colors ${
              open && tab === "bg"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Terminal className="h-3 w-3" />
            <span className="tabular-nums">
              {t("taskDockBgTab")}
              {unifiedTasks.length > 0 ? ` (${unifiedTasks.length})` : ""}
            </span>
          </button>
        </div>
      </div>

      {open && tab === "todos" && (
        <div className="border-t border-[var(--border-subtle)] px-3 py-2.5">
          <div className="mb-2 flex items-center gap-1.5">
            <input
              type="text"
              value={newTodoText}
              onChange={(e) => setNewTodoText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAddTodo();
                }
              }}
              placeholder={t("todoAddPlaceholder")}
              className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors focus:border-[var(--border-strong)]"
            />
            <button
              type="button"
              disabled={busy || !newTodoText.trim()}
              onClick={() => void handleAddTodo()}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            {persistedTodos.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClearTodos()}
                className="h-7 rounded-lg px-2 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
              >
                {t("todoClearAll")}
              </button>
            )}
          </div>

          {effectiveTodos.length === 0 ? (
            <div className="py-2 text-center text-[11.5px] text-[var(--text-muted)]">
              {t("todoEmpty")}
            </div>
          ) : (
            <div className="flex max-h-40 flex-col gap-0.5 overflow-y-auto">
              {effectiveTodos.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleToggleTodo(item.id)}
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-hover)]"
                >
                  {item.status === "completed" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
                  ) : item.status === "in_progress" && isSessionRunning ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
                  ) : item.status === "cancelled" ? (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  ) : (
                    <Circle className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <span
                    className={`min-w-0 flex-1 truncate ${
                      item.status === "completed"
                        ? "text-[var(--text-muted)] line-through"
                        : "text-[var(--text-primary)]"
                    }`}
                  >
                    {item.content}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {open && tab === "bg" && (
        <div className="border-t border-[var(--border-subtle)] px-3 py-2.5">
          <div className="mb-2 flex items-center gap-1.5">
            <input
              type="text"
              value={newCmd}
              onChange={(e) => setNewCmd(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleStartBg();
                }
              }}
              placeholder={workspacePath ? t("bgCmdPlaceholder") : t("bgNoWorkspace")}
              disabled={!workspacePath}
              className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors focus:border-[var(--border-strong)] disabled:opacity-50"
            />
            <button
              type="button"
              disabled={busy || !workspacePath || !newCmd.trim()}
              onClick={() => void handleStartBg()}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Play className="h-3 w-3" />
              <span>{t("bgRunBtn")}</span>
            </button>
          </div>

          {unifiedTasks.length === 0 ? (
            <div className="py-2 text-center text-[11.5px] text-[var(--text-muted)]">
              {t("bgEmpty")}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex max-h-36 flex-col gap-1 overflow-y-auto">
                {unifiedTasks.map((task) => (
                  <div
                    key={task.id}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                      selectedTaskId === task.id
                        ? "border-[var(--border-strong)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "border-transparent bg-[var(--bg-surface)]/80 text-[var(--text-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (task.source === "worker" && task.workerSessionId) {
                          inspectWorkerInPanel(task.workerSessionId);
                        } else {
                          setSelectedTaskId(task.id);
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
                      {renderSourceBadge(task.source)}
                      <span className="truncate font-mono text-[11.5px]" title={task.command}>
                        {task.command}
                      </span>
                      {task.subtitle && (
                        <span className="hidden shrink-0 truncate text-[10.5px] text-[var(--text-muted)] sm:inline">
                          · {task.subtitle}
                        </span>
                      )}
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {task.source === "manual" && task.manualTask && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!task.manualTask) return;
                              await window.agyDesktop.bg.stop(task.manualTask.id);
                              await refreshBgTasks(sessionId);
                            }}
                            title={t("bgStopBtn")}
                            className="rounded-md p-1 text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/12"
                          >
                            <Square className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!task.manualTask) return;
                              await window.agyDesktop.bg.remove(task.manualTask.id);
                              if (selectedTaskId === task.id) {
                                setSelectedTaskId(null);
                                setManualTaskOutput(null);
                              }
                              await refreshBgTasks(sessionId);
                            }}
                            title={t("bgRemoveBtn")}
                            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </>
                      )}

                      {task.source === "agent" && (
                        <button
                          type="button"
                          onClick={() => void window.agyDesktop.agent.cancelTurn(sessionId)}
                          title={t("bgCancelTurn")}
                          className="rounded-md p-1 text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/12"
                        >
                          <Square className="h-3 w-3" />
                        </button>
                      )}

                      {task.source === "worker" && task.workerSessionId && (
                        <button
                          type="button"
                          onClick={() => {
                            if (task.workerSessionId) inspectWorkerInPanel(task.workerSessionId);
                          }}
                          title={t("bgInspectWorker")}
                          className="rounded-md p-1 text-[var(--status-approval)] transition-colors hover:bg-[var(--status-approval-soft)]"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {selectedTask && selectedTask.source !== "worker" && (
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 p-2.5">
                  {selectedTask.source === "manual" && manualTaskOutput?.truncated && (
                    <div className="mb-1.5 text-[10px] font-medium text-[var(--status-warning)]">
                      {t("bgTruncatedHint")}
                    </div>
                  )}
                  <pre className="selectable-content max-h-40 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                    {activeLogOutput ||
                      (selectedTask.status === "running"
                        ? t("bgRunningOutputHint")
                        : t("bgOutputEmpty"))}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {open && tab === "plans" && planApprovals.length > 0 && (
        <div className="border-t border-[var(--border-subtle)] px-3 py-2.5">
          <PlanHistoryPanel approvals={planApprovals} />
        </div>
      )}
    </div>
  );
}
