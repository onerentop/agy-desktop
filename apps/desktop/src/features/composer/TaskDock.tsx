import type {
  BackgroundTaskOutput,
  BackgroundTaskSummary,
  SessionTodo,
  TodoStep,
} from "@agy-desktop/shared";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ListChecks,
  Loader2,
  Play,
  Plus,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

const EMPTY_TODOS: SessionTodo[] = [];
const EMPTY_LIVE_STEPS: TodoStep[] = [];
const EMPTY_BG_TASKS: BackgroundTaskSummary[] = [];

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
  const isSessionRunning = useAppStore((s) => Boolean(s.runningSessions[sessionId]));
  const refreshTodos = useAppStore((s) => s.refreshTodos);
  const refreshBgTasks = useAppStore((s) => s.refreshBgTasks);
  const showToast = useAppStore((s) => s.showToast);

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"todos" | "bg">("todos");
  const [newTodoText, setNewTodoText] = useState("");
  const [newCmd, setNewCmd] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskOutput, setTaskOutput] = useState<BackgroundTaskOutput | null>(null);
  const [busy, setBusy] = useState(false);

  // Clear selected background task output when switching sessions so logs never leak across sessions
  useEffect(() => {
    if (sessionId) {
      setSelectedTaskId(null);
      setTaskOutput(null);
    }
  }, [sessionId]);

  const runningBgCount = bgTasks.filter((task) => task.status === "running").length;

  // Poll running background tasks & selected output while dock is open or tasks are running
  useEffect(() => {
    if (runningBgCount === 0 && !(open && tab === "bg")) return;
    const poll = () => {
      void refreshBgTasks(sessionId);
      if (open && tab === "bg" && selectedTaskId) {
        void window.agyDesktop.bg
          .getOutput(selectedTaskId)
          .then(setTaskOutput)
          .catch(() => setTaskOutput(null));
      }
    };
    poll();
    const id = window.setInterval(poll, 1500);
    return () => window.clearInterval(id);
  }, [sessionId, runningBgCount, open, tab, selectedTaskId, refreshBgTasks]);

  useEffect(() => {
    if (!selectedTaskId || !open || tab !== "bg") return;
    void window.agyDesktop.bg
      .getOutput(selectedTaskId)
      .then(setTaskOutput)
      .catch(() => setTaskOutput(null));
  }, [selectedTaskId, open, tab]);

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

  // Show the prominent dock card while there are open/in-progress todos or running bg tasks;
  // once the turn is idle and all todos are finished, collapse down to the slim trigger row
  // so it does not crowd the bottom of the transcript.
  const showCompactTriggerOnly =
    !open &&
    runningBgCount === 0 &&
    (effectiveTodos.length === 0 || (!isSessionRunning && allTodosSettled)) &&
    bgTasks.length === 0;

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
      setSelectedTaskId(started.id);
      await refreshBgTasks(sessionId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  if (showCompactTriggerOnly) {
    return (
      <div
        style={{ maxWidth }}
        className="mx-auto mb-1 flex w-full items-center justify-end gap-2 px-1 text-[11px] text-[var(--text-muted)]"
      >
        <button
          type="button"
          onClick={() => {
            setTab("todos");
            setOpen(true);
          }}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
        >
          {effectiveTodos.length > 0 && allTodosSettled ? (
            <CheckCircle2 className="h-3 w-3 text-[var(--status-success)]" />
          ) : (
            <ListChecks className="h-3 w-3" />
          )}
          <span>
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
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
        >
          <Terminal className="h-3 w-3" />
          <span>{t("taskDockBgTab")}</span>
        </button>
      </div>
    );
  }

  return (
    <div
      style={{ maxWidth }}
      className="mx-auto mb-2 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)]"
    >
      {/* Collapsed / Expanded Header Bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          )}
          <ListChecks className="h-3.5 w-3.5 shrink-0 text-[var(--text-primary)]" />
          <span className="font-medium text-[var(--text-primary)]">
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
          {runningBgCount > 0 && (
            <span className="shrink-0 rounded-full bg-[var(--status-running)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-running)]">
              {t("bgRunningBadge", { count: runningBgCount })}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setTab("todos");
              setOpen(true);
            }}
            className={`rounded-md px-2 py-0.5 text-[11px] ${
              open && tab === "todos"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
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
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] ${
              open && tab === "bg"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Terminal className="h-3 w-3" />
            <span>
              {t("taskDockBgTab")}
              {bgTasks.length > 0 ? ` (${bgTasks.length})` : ""}
            </span>
          </button>
        </div>
      </div>

      {open && tab === "todos" && (
        <div className="border-t border-[var(--border-subtle)] px-3 py-2">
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
              className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
            />
            <button
              type="button"
              disabled={busy || !newTodoText.trim()}
              onClick={() => void handleAddTodo()}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Plus className="h-3 w-3" />
            </button>
            {persistedTodos.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClearTodos()}
                className="rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--status-error)]"
              >
                {t("todoClearAll")}
              </button>
            )}
          </div>

          {effectiveTodos.length === 0 ? (
            <div className="py-1.5 text-[11.5px] text-[var(--text-muted)]">{t("todoEmpty")}</div>
          ) : (
            <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
              {effectiveTodos.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleToggleTodo(item.id)}
                  className="flex items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs hover:bg-[var(--bg-hover)]"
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
        <div className="border-t border-[var(--border-subtle)] px-3 py-2">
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
              className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
            />
            <button
              type="button"
              disabled={busy || !workspacePath || !newCmd.trim()}
              onClick={() => void handleStartBg()}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Play className="h-3 w-3" />
              <span>{t("bgRunBtn")}</span>
            </button>
          </div>

          {bgTasks.length === 0 ? (
            <div className="py-1.5 text-[11.5px] text-[var(--text-muted)]">{t("bgEmpty")}</div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex max-h-32 flex-col gap-1 overflow-y-auto">
                {bgTasks.map((task) => (
                  <div
                    key={task.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs ${
                      selectedTaskId === task.id
                        ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedTaskId(task.id)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {task.status === "running" ? (
                        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
                      ) : task.status === "completed" ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
                      ) : task.status === "stopped" ? (
                        <Square className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                      ) : (
                        <XCircle className="h-3 w-3 shrink-0 text-[var(--status-error)]" />
                      )}
                      <span className="truncate font-mono text-[11.5px]">{task.command}</span>
                      {task.exitCode !== null && (
                        <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                          {t("bgExitCode", { code: task.exitCode })}
                        </span>
                      )}
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      {task.status === "running" && (
                        <button
                          type="button"
                          onClick={async () => {
                            await window.agyDesktop.bg.stop(task.id);
                            await refreshBgTasks(sessionId);
                          }}
                          title={t("bgStopBtn")}
                          className="rounded px-1.5 py-0.5 text-[10.5px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                        >
                          <Square className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await window.agyDesktop.bg.remove(task.id);
                          if (selectedTaskId === task.id) {
                            setSelectedTaskId(null);
                            setTaskOutput(null);
                          }
                          await refreshBgTasks(sessionId);
                        }}
                        title={t("bgRemoveBtn")}
                        className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--status-error)]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {selectedTaskId && taskOutput && (
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2">
                  {taskOutput.truncated && (
                    <div className="mb-1 text-[10px] text-[var(--status-warning)]">
                      {t("bgTruncatedHint")}
                    </div>
                  )}
                  <pre className="selectable-content max-h-36 overflow-auto font-mono text-[11px] whitespace-pre-wrap text-[var(--text-secondary)]">
                    {taskOutput.output || t("bgOutputEmpty")}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
