import type { TeamBoardSnapshot, TeamTaskItem, TeamTaskStatus } from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  FileCode2,
  FileLock2,
  Hand,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { SwarmBoardPanel } from "./SwarmBoardPanel.tsx";

type TeamBoardTab = "tasks" | "claims" | "idle" | "swarm";

function formatRemainingTtl(expiresAt: number): string {
  const diffSec = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.ceil(diffSec / 60);
  return `${min}m`;
}

function splitFileList(raw: string): string[] {
  return raw
    .split(/[\n,，]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * T3-Code-inspired Minimal Inbox + Slide-in Detail Drawer for the Shared Team Task Board,
 * Cooperative File Ownership Claims, and `notify_when_idle` Peer Subscriptions.
 */
export function TeamBoardPanel() {
  const { t } = useTranslation();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const selectSession = useAppStore((s) => s.selectSession);
  const showToast = useAppStore((s) => s.showToast);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const projectId = activeSession?.projectId ?? null;

  const [snapshot, setSnapshot] = useState<TeamBoardSnapshot | null>(null);
  const [loading, setLoading] = useState(false);

  // Navigation & UI state
  const [activeTab, setActiveTab] = useState<TeamBoardTab>("tasks");
  const [inspectedTaskId, setInspectedTaskId] = useState<string | null>(null);
  const [completedExpanded, setCompletedExpanded] = useState(false);

  // New task slide-in panel state
  const [showNewTask, setShowNewTask] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDesc, setTaskDesc] = useState("");
  const [taskFiles, setTaskFiles] = useState("");
  const [taskBlockedBy, setTaskBlockedBy] = useState<string[]>([]);

  // Quick file claim form (collapsed by default)
  const [showClaimForm, setShowClaimForm] = useState(false);
  const [claimPaths, setClaimPaths] = useState("");
  const [claimReason, setClaimReason] = useState("");

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await window.agyDesktop.team.getSnapshot(projectId);
      setSnapshot(snap);
    } catch {
      // ignore transient refresh failure
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadSnapshot();
    const unsub = window.agyDesktop.agent.onEvent((event) => {
      if (event.type === "sessions_updated") {
        void loadSnapshot();
      }
    });
    return () => unsub();
  }, [loadSnapshot]);

  const handleCreateTask = async () => {
    if (!taskTitle.trim()) return;
    try {
      await window.agyDesktop.team.createTask({
        projectId,
        title: taskTitle.trim(),
        description: taskDesc.trim(),
        files: splitFileList(taskFiles),
        blockedBy: taskBlockedBy,
      });
      setTaskTitle("");
      setTaskDesc("");
      setTaskFiles("");
      setTaskBlockedBy([]);
      setShowNewTask(false);
      await loadSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleClaimTask = async (task: TeamTaskItem) => {
    if (!activeSessionId) return;
    try {
      const res = await window.agyDesktop.team.claimTask({
        taskId: task.id,
        sessionId: activeSessionId,
        claimFiles: true,
      });
      if (!res.ok) {
        const conflictDetail =
          res.conflicts && res.conflicts.length > 0
            ? res.conflicts.map((c) => `${c.requestedPath} (${c.ownerSessionTitle})`).join("; ")
            : (res.error ?? "Claim failed");
        showToast(t("teamBoardClaimConflictToast", { detail: conflictDetail }), "error");
        return;
      }
      await loadSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleSetTaskStatus = async (taskId: string, status: TeamTaskStatus) => {
    try {
      await window.agyDesktop.team.updateTask({ taskId, status });
      await loadSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    try {
      await window.agyDesktop.team.deleteTask(taskId);
      if (inspectedTaskId === taskId) {
        setInspectedTaskId(null);
      }
      await loadSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleClaimFiles = async () => {
    if (!activeSessionId) return;
    const files = splitFileList(claimPaths);
    if (files.length === 0) return;
    try {
      const res = await window.agyDesktop.team.claimFiles({
        projectId,
        sessionId: activeSessionId,
        files,
        reason: claimReason.trim(),
      });
      if (!res.ok) {
        const detail = res.conflicts
          .map((c) => `${c.requestedPath} ↔ ${c.conflictingPath} (${c.ownerSessionTitle})`)
          .join("; ");
        showToast(t("teamBoardClaimConflictToast", { detail }), "error");
        return;
      }
      setClaimPaths("");
      setClaimReason("");
      setShowClaimForm(false);
      showToast(t("teamBoardClaimSuccessToast", { count: res.claimed.length }), "success");
      await loadSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleReleaseClaim = async (claimId: string) => {
    try {
      await window.agyDesktop.team.releaseFiles({ claimId });
      await loadSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleUnsubscribeIdle = async (subId: string) => {
    try {
      await window.agyDesktop.team.unsubscribeIdle(subId);
      await loadSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const tasks = snapshot?.tasks ?? [];
  const fileClaims = snapshot?.fileClaims ?? [];
  const idleSubs = snapshot?.idleSubscriptions ?? [];

  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const activeTasks = useMemo(() => tasks.filter((task) => task.status !== "completed"), [tasks]);
  const completedTasks = useMemo(
    () => tasks.filter((task) => task.status === "completed"),
    [tasks],
  );
  const inspectedTask = useMemo(
    () => (inspectedTaskId ? (taskById.get(inspectedTaskId) ?? null) : null),
    [inspectedTaskId, taskById],
  );

  const countUnresolvedDeps = useCallback(
    (task: TeamTaskItem) => {
      if (!task.blockedBy || task.blockedBy.length === 0) return 0;
      let count = 0;
      for (const depId of task.blockedBy) {
        const dep = taskById.get(depId);
        if (dep?.status !== "completed") count += 1;
      }
      return count;
    },
    [taskById],
  );

  const statusMeta = (status: TeamTaskStatus) => {
    switch (status) {
      case "in_progress":
        return {
          label: t("teamBoardStatusInProgress"),
          dotCls: "animate-pulse bg-[var(--status-running)]",
          badgeCls: "bg-[var(--status-running)]/15 text-[var(--status-running)]",
        };
      case "completed":
        return {
          label: t("teamBoardStatusCompleted"),
          dotCls: "bg-[var(--status-success)]",
          badgeCls: "bg-[var(--status-success)]/15 text-[var(--status-success)]",
        };
      case "blocked":
        return {
          label: t("teamBoardStatusBlocked"),
          dotCls: "bg-[var(--status-warning)]",
          badgeCls: "bg-[var(--status-error)]/15 text-[var(--status-error)]",
        };
      default:
        return {
          label: t("teamBoardStatusOpen"),
          dotCls: "bg-[var(--text-muted)]/50",
          badgeCls: "bg-[var(--ds-tile)] text-[var(--text-secondary)]",
        };
    }
  };

  // Slide-in New Task Panel
  if (showNewTask) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
        {/* Panel Header Bar */}
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
          <button
            type="button"
            onClick={() => setShowNewTask(false)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t("teamBoardBackToList")}</span>
          </button>
          <span className="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
            {t("teamBoardNewTaskBtn")}
          </span>
        </div>

        {/* Form Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="flex flex-col gap-2.5">
            <input
              type="text"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleCreateTask();
                }
              }}
              placeholder={t("teamBoardTaskTitlePlaceholder")}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
            />
            <textarea
              rows={3}
              value={taskDesc}
              onChange={(e) => setTaskDesc(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleCreateTask();
                }
              }}
              placeholder={t("teamBoardTaskDescPlaceholder")}
              className="w-full resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
            />
            <input
              type="text"
              value={taskFiles}
              onChange={(e) => setTaskFiles(e.target.value)}
              placeholder={t("teamBoardTaskFilesPlaceholder")}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
            />
            {activeTasks.length > 0 && (
              <div className="flex flex-col gap-1.5 pt-0.5">
                <span className="text-[10.5px] font-medium text-[var(--text-muted)]">
                  {t("teamBoardTaskDepsLabel")}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {activeTasks.map((dep) => {
                    const selected = taskBlockedBy.includes(dep.id);
                    return (
                      <button
                        key={dep.id}
                        type="button"
                        onClick={() =>
                          setTaskBlockedBy((prev) =>
                            prev.includes(dep.id)
                              ? prev.filter((id) => id !== dep.id)
                              : [...prev, dep.id],
                          )
                        }
                        className={`inline-flex max-w-[180px] items-center gap-1 truncate rounded-md border px-2 py-1 text-[10.5px] transition-colors ${
                          selected
                            ? "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] font-medium text-[var(--status-warning)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <Lock className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{dep.title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Action Bar */}
        <div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5">
          <button
            type="button"
            onClick={() => setShowNewTask(false)}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            disabled={!taskTitle.trim()}
            onClick={() => void handleCreateTask()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("teamBoardCreateTaskSubmit")}</span>
          </button>
        </div>
      </div>
    );
  }

  // Slide-in Task Detail Drawer (full-height)
  if (inspectedTask) {
    const meta = statusMeta(inspectedTask.status);
    const unresolvedCount = countUnresolvedDeps(inspectedTask);
    const canClaim =
      inspectedTask.status === "open" && Boolean(activeSessionId) && unresolvedCount === 0;

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
        {/* Drawer Header Bar */}
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
          <button
            type="button"
            onClick={() => setInspectedTaskId(null)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t("teamBoardBackToList")}</span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              title={t("refresh")}
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteTask(inspectedTask.id)}
              title={t("delete")}
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Task Meta Header */}
        <div className="shrink-0 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-sidebar)]/40 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium ${meta.badgeCls}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${meta.dotCls}`} />
              <span>{meta.label}</span>
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">
              {t("teamBoardDetailAssignee")}:
            </span>
            {inspectedTask.ownerSessionId ? (
              <button
                type="button"
                onClick={() => {
                  if (inspectedTask.ownerSessionId) {
                    void selectSession(inspectedTask.ownerSessionId);
                  }
                }}
                className="inline-flex min-w-0 items-center gap-1 truncate text-[11px] font-medium text-[var(--status-approval)] hover:underline"
              >
                <span className="truncate">
                  @{inspectedTask.ownerTitle ?? inspectedTask.ownerSessionId.slice(0, 10)}
                </span>
                <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-75" />
              </button>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)]">
                {t("teamBoardDetailUnassigned")}
              </span>
            )}
          </div>
          <h3 className="mt-1.5 break-words text-[13px] font-semibold leading-snug text-[var(--text-primary)]">
            {inspectedTask.title}
          </h3>
        </div>

        {/* Scrollable Detail Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="flex flex-col gap-3">
            {inspectedTask.description && (
              <div className="flex flex-col gap-1">
                <span className="text-[10.5px] font-medium text-[var(--text-muted)]">
                  {t("teamBoardDetailDescription")}
                </span>
                <p className="whitespace-pre-wrap break-words rounded-xl border border-[var(--border-subtle)]/70 bg-[var(--bg-surface)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--text-primary)]">
                  {inspectedTask.description}
                </p>
              </div>
            )}

            {inspectedTask.notes && (
              <div className="flex flex-col gap-1">
                <span className="text-[10.5px] font-medium text-[var(--text-muted)]">
                  {t("teamBoardDetailNotes")}
                </span>
                <p className="whitespace-pre-wrap break-words rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                  {inspectedTask.notes}
                </p>
              </div>
            )}

            {inspectedTask.files.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[10.5px] font-medium text-[var(--text-muted)]">
                  {t("teamBoardDetailFiles")} ({inspectedTask.files.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {inspectedTask.files.map((fp) => (
                    <span
                      key={fp}
                      className="inline-flex max-w-full items-center gap-1 break-all rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)]"
                    >
                      <FileCode2 className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                      <span>{fp}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {inspectedTask.blockedBy && inspectedTask.blockedBy.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[10.5px] font-medium text-[var(--text-muted)]">
                  {t("teamBoardBlockedByLabel")} ({inspectedTask.blockedBy.length})
                </span>
                <div className="flex flex-col gap-1">
                  {inspectedTask.blockedBy.map((depId) => {
                    const dep = taskById.get(depId);
                    const depDone = dep?.status === "completed";
                    return (
                      <button
                        key={depId}
                        type="button"
                        disabled={!dep}
                        onClick={() => {
                          if (dep) setInspectedTaskId(dep.id);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11.5px] transition-colors disabled:cursor-default ${
                          depDone
                            ? "border-[var(--status-success)]/35 bg-[var(--status-success)]/10 text-[var(--status-success)] hover:bg-[var(--status-success)]/15"
                            : "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--status-warning)] hover:bg-[var(--status-warning)]/20"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          {depDone ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <Lock className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span className={`truncate ${depDone ? "line-through" : "font-medium"}`}>
                            {dep?.title ?? depId}
                          </span>
                        </div>
                        {dep && <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Drawer Bottom Action Bar */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5">
          {inspectedTask.status === "open" && unresolvedCount > 0 && (
            <div className="flex w-full items-center gap-1.5 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2.5 py-1.5 text-[11px] text-[var(--status-warning)]">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>{t("teamBoardBlockedHint", { count: unresolvedCount })}</span>
            </div>
          )}

          {canClaim && (
            <button
              type="button"
              onClick={() => void handleClaimTask(inspectedTask)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
            >
              <Hand className="h-3.5 w-3.5" />
              <span>{t("teamBoardClaimSelf")}</span>
            </button>
          )}

          {inspectedTask.status === "in_progress" && (
            <>
              <button
                type="button"
                onClick={() => void handleSetTaskStatus(inspectedTask.id, "completed")}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--status-success)]/45 bg-[var(--status-success)]/15 px-3 py-1.5 text-[11.5px] font-medium text-[var(--status-success)] hover:bg-[var(--status-success)]/25"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{t("teamBoardMarkDone")}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSetTaskStatus(inspectedTask.id, "blocked")}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>{t("teamBoardMarkBlocked")}</span>
              </button>
            </>
          )}

          {(inspectedTask.status === "blocked" || inspectedTask.status === "completed") && (
            <button
              type="button"
              onClick={() => void handleSetTaskStatus(inspectedTask.id, "open")}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t("teamBoardReopen")}</span>
            </button>
          )}

          {inspectedTask.status === "blocked" && (
            <button
              type="button"
              onClick={() => void handleSetTaskStatus(inspectedTask.id, "completed")}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--status-success)]/40 bg-[var(--status-success)]/10 px-3 py-1.5 text-[11.5px] text-[var(--status-success)] hover:bg-[var(--status-success)]/20"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{t("teamBoardMarkDone")}</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const renderTaskRow = (task: TeamTaskItem) => {
    const meta = statusMeta(task.status);
    const unresolvedCount = countUnresolvedDeps(task);
    const isCompleted = task.status === "completed";
    const isOwnedByCurrent = Boolean(activeSessionId && task.ownerSessionId === activeSessionId);

    return (
      <div
        key={task.id}
        className="group flex w-full items-center gap-2 rounded-xl border border-transparent px-2.5 py-2 transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
      >
        <button
          type="button"
          onClick={() => setInspectedTaskId(task.id)}
          className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
        >
          <div className="flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotCls}`} />
            <span
              className={`truncate text-[12px] font-medium ${
                isCompleted ? "text-[var(--text-muted)] line-through" : "text-[var(--text-primary)]"
              }`}
            >
              {task.title}
            </span>
          </div>
          <div className="flex items-center gap-1.5 truncate pl-3 text-[10.5px] text-[var(--text-muted)]">
            {task.ownerSessionId ? (
              <span className="truncate font-medium text-[var(--status-approval)]">
                @{task.ownerTitle ?? task.ownerSessionId.slice(0, 10)}
              </span>
            ) : (
              <span>{meta.label}</span>
            )}
            {task.files.length > 0 && (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--ds-tile)] px-1 py-px font-mono text-[9.5px] text-[var(--text-secondary)]">
                <FileCode2 className="h-2.5 w-2.5 opacity-75" />
                <span>{task.files.length}</span>
              </span>
            )}
            {unresolvedCount > 0 && (
              <span
                title={t("teamBoardBlockedHint", { count: unresolvedCount })}
                className="inline-flex shrink-0 items-center gap-0.5 text-[var(--status-warning)]"
              >
                <Lock className="h-2.5 w-2.5" />
                <span className="font-mono text-[9.5px]">{unresolvedCount}</span>
              </span>
            )}
          </div>
        </button>

        {/* Hover Quick Actions — Zero Clutter at Rest */}
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {task.status === "open" && activeSessionId && unresolvedCount === 0 && (
            <button
              type="button"
              onClick={() => void handleClaimTask(task)}
              title={t("teamBoardClaimSelf")}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--status-approval)] hover:bg-[var(--status-approval-soft)]"
            >
              <Hand className="h-3 w-3" />
            </button>
          )}
          {task.status !== "completed" && (isOwnedByCurrent || task.status === "in_progress") && (
            <button
              type="button"
              onClick={() => void handleSetTaskStatus(task.id, "completed")}
              title={t("teamBoardMarkDone")}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--status-success)] hover:bg-[var(--status-success)]/15"
            >
              <CheckCircle2 className="h-3 w-3" />
            </button>
          )}
          {(task.status === "completed" || task.status === "blocked") && (
            <button
              type="button"
              onClick={() => void handleSetTaskStatus(task.id, "open")}
              title={t("teamBoardReopen")}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDeleteTask(task.id)}
            title={t("delete")}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-muted)] hover:text-[var(--status-error)]"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  };

  const handleToolbarAdd = () => {
    if (activeTab === "tasks") {
      setShowNewTask(true);
    } else if (activeTab === "claims") {
      setShowClaimForm((v) => !v);
    }
  };

  const showAddButton =
    activeTab === "tasks" || (activeTab === "claims" && Boolean(activeSessionId));

  // Main T3-Code-Style Minimal Inbox View
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Compact Single-Row Toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        {/* Segmented Tab Switcher */}
        <div className="inline-flex min-w-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => setActiveTab("tasks")}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
              activeTab === "tasks"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>{t("teamBoardTabTasks")}</span>
            {activeTasks.length > 0 && (
              <span className="font-mono text-[9.5px] text-[var(--text-muted)]">
                {activeTasks.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("claims")}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
              activeTab === "claims"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>{t("teamBoardTabClaims")}</span>
            {fileClaims.length > 0 && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] font-medium text-[var(--status-warning)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-warning)]" />
                {fileClaims.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("idle")}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
              activeTab === "idle"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>{t("teamBoardTabIdle")}</span>
            {idleSubs.length > 0 && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] font-medium text-[var(--status-success)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-success)]" />
                {idleSubs.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("swarm")}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
              activeTab === "swarm"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>蜂群消息</span>
          </button>
        </div>

        {/* Compact Right Icon Actions */}
        <div className="flex shrink-0 items-center gap-1">
          {showAddButton && (
            <button
              type="button"
              onClick={handleToolbarAdd}
              title={activeTab === "tasks" ? t("teamBoardNewTaskBtn") : t("teamBoardClaimBtn")}
              className={`rounded-md border p-1 transition-colors ${
                activeTab === "claims" && showClaimForm
                  ? "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--status-warning)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            title={t("refresh")}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      {activeTab === "swarm" ? (
        <SwarmBoardPanel projectId={projectId} activeSessionId={activeSessionId} compact />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {/* Tab 1: Shared Tasks Inbox + Settled Section */}
          {activeTab === "tasks" &&
            (tasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-center">
                <ClipboardList className="h-6 w-6 text-[var(--text-muted)]/50" />
                <p className="max-w-[240px] text-xs text-[var(--text-muted)]">
                  {t("teamBoardEmptyTasks")}
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewTask(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
                >
                  <Plus className="h-3 w-3" />
                  <span>{t("teamBoardNewTaskBtn")}</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col">
                {activeTasks.length === 0 ? (
                  <div className="py-5 text-center text-xs text-[var(--text-muted)]">
                    {t("teamBoardNoActiveTasks")}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1">{activeTasks.map(renderTaskRow)}</div>
                )}

                {completedTasks.length > 0 && (
                  <div
                    className={
                      activeTasks.length > 0
                        ? "mt-2.5 border-t border-[var(--border-subtle)]/70 pt-2"
                        : "pt-1"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => setCompletedExpanded((v) => !v)}
                      className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {completedExpanded ? (
                        <ChevronDown className="h-3 w-3 shrink-0" />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0" />
                      )}
                      <span>
                        {t("teamBoardCompletedSection", { count: completedTasks.length })}
                      </span>
                    </button>
                    {completedExpanded && (
                      <div className="mt-1 flex flex-col gap-1">
                        {completedTasks.map(renderTaskRow)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

          {/* Tab 2: Cooperative File Ownership Claims */}
          {activeTab === "claims" && (
            <div className="flex flex-col gap-2">
              {showClaimForm && activeSessionId && (
                <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--status-warning-border)] bg-[var(--bg-sidebar)] p-2.5">
                  <input
                    type="text"
                    value={claimPaths}
                    onChange={(e) => setClaimPaths(e.target.value)}
                    placeholder={t("teamBoardClaimFilesPlaceholder")}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--status-warning-border)]"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={claimReason}
                      onChange={(e) => setClaimReason(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleClaimFiles();
                        }
                      }}
                      placeholder={t("teamBoardClaimReasonPlaceholder")}
                      className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--status-warning-border)]"
                    />
                    <button
                      type="button"
                      disabled={!claimPaths.trim()}
                      onClick={() => void handleClaimFiles()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--status-warning-soft)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--status-warning)] hover:bg-[var(--status-warning)]/25 disabled:opacity-40"
                    >
                      <Lock className="h-3 w-3" />
                      <span>{t("teamBoardClaimBtn")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowClaimForm(false)}
                      title={t("cancel")}
                      className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {fileClaims.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-center">
                  <FileLock2 className="h-6 w-6 text-[var(--text-muted)]/50" />
                  <p className="max-w-[240px] text-xs text-[var(--text-muted)]">
                    {t("teamBoardEmptyClaims")}
                  </p>
                  {activeSessionId && !showClaimForm && (
                    <button
                      type="button"
                      onClick={() => setShowClaimForm(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--status-warning)] hover:bg-[var(--status-warning)]/25"
                    >
                      <Lock className="h-3 w-3" />
                      <span>{t("teamBoardClaimBtn")}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {fileClaims.map((claim) => (
                    <div
                      key={claim.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2.5 py-2 text-[11.5px]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono font-medium text-[var(--text-primary)]">
                          {claim.filePath}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 truncate text-[10.5px] text-[var(--text-muted)]">
                          <button
                            type="button"
                            onClick={() => void selectSession(claim.sessionId)}
                            className="shrink-0 font-medium text-[var(--status-warning)] hover:underline"
                          >
                            {claim.sessionTitle}
                          </button>
                          {claim.reason && <span className="truncate">· {claim.reason}</span>}
                          <span className="shrink-0 font-mono">
                            · TTL {formatRemainingTtl(claim.expiresAt)}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleReleaseClaim(claim.id)}
                        title={t("teamBoardReleaseBtn")}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Unlock className="h-3 w-3" />
                        <span>{t("teamBoardReleaseBtn")}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: notify_when_idle Subscriptions */}
          {activeTab === "idle" &&
            (idleSubs.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-center">
                <BellRing className="h-6 w-6 text-[var(--text-muted)]/50" />
                <p className="max-w-[240px] text-xs text-[var(--text-muted)]">
                  {t("teamBoardEmptyIdle")}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {idleSubs.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-soft)] px-2.5 py-2 text-[11.5px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1 text-[var(--text-primary)]">
                        <button
                          type="button"
                          onClick={() => void selectSession(sub.targetSessionId)}
                          className="max-w-[120px] truncate font-medium text-[var(--status-success)] hover:underline"
                        >
                          {sub.targetTitle}
                        </button>
                        <ArrowRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                        <button
                          type="button"
                          onClick={() => void selectSession(sub.subscriberSessionId)}
                          className="max-w-[120px] truncate font-medium text-[var(--status-approval)] hover:underline"
                        >
                          {sub.subscriberTitle}
                        </button>
                      </div>
                      {(sub.note || (sub.notifyMode === "all" && sub.batchId)) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                          {sub.notifyMode === "all" && sub.batchId && (
                            <span className="shrink-0 rounded bg-[var(--status-approval-soft)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--status-approval)]">
                              {t("teamBoardIdleBatchTag")} · {sub.batchId.slice(-4)}
                            </span>
                          )}
                          {sub.note && <span className="truncate">{sub.note}</span>}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleUnsubscribeIdle(sub.id)}
                      title={t("cancel")}
                      className="shrink-0 rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
