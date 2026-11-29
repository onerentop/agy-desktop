import type { Session, TranscriptBlock, Turn } from "@agy-desktop/shared";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileCode2,
  FileText,
  GitBranch,
  GitMerge,
  Loader2,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Send,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatCompactTokens, formatDurationCompact } from "../../lib/contextUsageMetrics.ts";
import { type LiveToolCall, useAppStore } from "../../stores/appStore.ts";
import { MarkdownRenderer } from "../chat/MarkdownRenderer.tsx";
import type { ToolCategory } from "../chat/turnProcessModel.ts";
import { SessionsHubPanel } from "./SessionsHubPanel.tsx";
import { TeamBoardPanel } from "./TeamBoardPanel.tsx";
import {
  dedupeSubagentsByScope,
  extractWorkerInspectorData,
  formatWorkerDisplayName,
} from "./workerInspectorUtils.ts";

interface DraftWorkerRow {
  id: string;
  role: string;
  task: string;
  subagentId: string;
}

type InspectorTab = "summary" | "trace" | "prompt";
type WorkerFilter = "all" | "active" | "done";

const EMPTY_LIVE_TOOLS: LiveToolCall[] = [];
const COLLAPSED_HISTORY_LIMIT = 6;

function stepCategoryIcon(category: ToolCategory) {
  switch (category) {
    case "read":
      return <FileText className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
    case "search":
      return <Search className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
    case "edit":
      return <Pencil className="h-3 w-3 shrink-0 text-[var(--status-running)]" />;
    case "execute":
      return <Terminal className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
    default:
      return <Wrench className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
  }
}

function WorkerStatusBadge({ status }: { status: Session["workerStatus"] }) {
  const { t } = useTranslation();
  if (status === "running") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-running)]/15 px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-running)]">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
        <span>{t("workersStatusRunning")}</span>
      </span>
    );
  }
  if (status === "completed") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-success)]">
        <CheckCircle2 className="h-2.5 w-2.5" />
        <span>{t("workersStatusCompleted")}</span>
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-error)]">
        <XCircle className="h-2.5 w-2.5" />
        <span>{t("workersStatusFailed")}</span>
      </span>
    );
  }
  if (status === "cancelled") {
    return (
      <span className="shrink-0 rounded-full bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] whitespace-nowrap text-[var(--text-muted)]">
        {t("workersStatusCancelled")}
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-full bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] whitespace-nowrap text-[var(--text-secondary)]">
      {t("workersStatusIdle")}
    </span>
  );
}

function WorkerLiveInspector({
  worker,
  projectPath,
  onOpenChat,
}: {
  worker: Session;
  projectPath: string | null;
  onOpenChat: (workerId: string) => void;
}) {
  const { t } = useTranslation();
  const isRunning = useAppStore(
    (s) => s.runningSessions[worker.id] === true || worker.workerStatus === "running",
  );
  const streamText = useAppStore((s) => s.streamingTextBySession[worker.id] ?? "");
  const streamTools = useAppStore((s) => s.streamingToolsBySession[worker.id] ?? EMPTY_LIVE_TOOLS);
  const openFileInWorkPanel = useAppStore((s) => s.openFileInWorkPanel);
  const openWorktreeMergeModal = useAppStore((s) => s.openWorktreeMergeModal);
  const openWorktreeDeleteModal = useAppStore((s) => s.openWorktreeDeleteModal);

  const [activeTab, setActiveTab] = useState<InspectorTab>("summary");
  const [blocks, setBlocks] = useState<TranscriptBlock[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loadedForId, setLoadedForId] = useState<string | null>(null);
  const traceScrollRef = useRef<HTMLDivElement | null>(null);

  const { label: displayLabel, roleBadge } = formatWorkerDisplayName(worker);

  const refreshTick = `${worker.id}:${worker.workerStatus ?? ""}:${worker.updatedAt}:${isRunning ? "1" : "0"}`;
  useEffect(() => {
    if (!refreshTick) return;
    let active = true;
    void window.agyDesktop.sessions
      .getTranscript(worker.id)
      .then((res) => {
        if (active) {
          setBlocks(res.blocks);
          setTurns(res.turns);
          setLoadedForId(worker.id);
        }
      })
      .catch(() => {
        if (active) setLoadedForId(worker.id);
      });
    return () => {
      active = false;
    };
  }, [worker.id, refreshTick]);

  const currentBlocks = loadedForId === worker.id ? blocks : [];
  const currentTurns = loadedForId === worker.id ? turns : [];

  const inspectorData = useMemo(
    () =>
      extractWorkerInspectorData({
        worker,
        blocks: currentBlocks,
        turns: currentTurns,
        liveTools: streamTools,
        streamText,
        isRunning,
        projectPath,
      }),
    [worker, currentBlocks, currentTurns, streamTools, streamText, isRunning, projectPath],
  );

  const stepCount = inspectorData.steps.length;
  useEffect(() => {
    if (activeTab !== "trace" || !isRunning || stepCount === 0) return;
    const el = traceScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [activeTab, isRunning, stepCount]);

  const latestLiveStep =
    inspectorData.steps.length > 0 ? inspectorData.steps[inspectorData.steps.length - 1] : null;
  const hasWorktree = Boolean(worker.worktreePath);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
      {/* Inspector Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/55 px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium text-[var(--text-primary)]" title={displayLabel}>
            {displayLabel}
          </span>
          {roleBadge && (
            <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[9.5px] whitespace-nowrap text-[var(--text-muted)]">
              {roleBadge}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] whitespace-nowrap text-[var(--text-muted)] tabular-nums">
          {inspectorData.durationMs > 0 && (
            <span className="inline-flex items-center gap-0.5">
              <Clock className="h-2.5 w-2.5 opacity-70" />
              {formatDurationCompact(inspectorData.durationMs)}
            </span>
          )}
          {inspectorData.totalTokens > 0 && (
            <span>{formatCompactTokens(inspectorData.totalTokens)} tok</span>
          )}
          <button
            type="button"
            title={t("workersOpenChat")}
            onClick={() => onOpenChat(worker.id)}
            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Worktree Quick Review & Merge Bar (when worker runs in isolated worktree) */}
      {hasWorktree && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-3 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
            <GitBranch className="h-3 w-3 shrink-0 text-[var(--status-running)]" />
            <span className="truncate font-mono text-[10.5px]">
              {worker.worktreeBranch ?? "worktree"}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => openWorktreeMergeModal(worker.id)}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-[var(--accent-contrast)] hover:opacity-90"
            >
              <GitMerge className="h-2.5 w-2.5" />
              <span>{t("workersMergeWorktree")}</span>
            </button>
            <button
              type="button"
              title={t("workersDiscardWorktree")}
              onClick={() => openWorktreeDeleteModal(worker.id)}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Structured 3-Tab Switcher: Summary / Trace / Prompt */}
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] px-2.5 py-1 text-[11px]">
        {(
          [
            {
              id: "summary",
              label: t("workersTabSummary"),
              badge:
                inspectorData.changedFiles.length > 0 ? inspectorData.changedFiles.length : null,
            },
            {
              id: "trace",
              label: t("workersTabTrace"),
              badge: stepCount > 0 ? stepCount : null,
            },
            { id: "prompt", label: t("workersTabPrompt"), badge: null },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition-colors ${
              activeTab === tab.id
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge !== null && (
              <span className="rounded-full bg-[var(--ds-tile)] px-1.5 font-mono text-[9.5px] text-[var(--text-muted)]">
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Tab Body */}
      <div ref={traceScrollRef} className="flex-1 overflow-y-auto p-3">
        {activeTab === "summary" && (
          <div className="flex flex-col gap-2.5">
            {inspectorData.changedFiles.length > 0 && (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
                <div className="mb-1.5 text-[10.5px] font-medium text-[var(--text-muted)]">
                  {t("workersChangedFiles", { count: inspectorData.changedFiles.length })}
                </div>
                <div className="flex flex-wrap gap-1">
                  {inspectorData.changedFiles.map((relPath) => (
                    <button
                      key={relPath}
                      type="button"
                      title={relPath}
                      onClick={() => openFileInWorkPanel(relPath)}
                      className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                      <FileCode2 className="h-3 w-3 shrink-0 text-[var(--status-running)]" />
                      <span className="truncate">{relPath}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {inspectorData.summaryText ? (
              <div className="selectable-content text-xs">
                <MarkdownRenderer content={inspectorData.summaryText} streaming={isRunning} />
              </div>
            ) : isRunning && latestLiveStep ? (
              <div className="flex items-center gap-2 rounded-lg border border-[var(--status-running)]/30 bg-[var(--status-running)]/8 px-2.5 py-2 text-xs text-[var(--text-primary)]">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
                <span className="truncate font-mono text-[11px]">{latestLiveStep.label}</span>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                {isRunning ? t("workersNoSummaryYet") : t("workersNoTrace")}
              </div>
            )}
          </div>
        )}

        {activeTab === "trace" &&
          (inspectorData.steps.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">
              {t("workersNoTrace")}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {inspectorData.steps.map((step) => (
                <div
                  key={step.id}
                  className={`flex items-center gap-2 rounded-md border px-2 py-1 text-[11px] ${
                    step.status === "in_progress" || step.status === "pending"
                      ? "border-[var(--status-running)]/35 bg-[var(--status-running)]/8"
                      : "border-[var(--border-subtle)]/70 bg-[var(--bg-surface)]/75"
                  }`}
                >
                  {step.status === "completed" ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
                  ) : step.status === "failed" ? (
                    <XCircle className="h-3 w-3 shrink-0 text-[var(--status-error)]" />
                  ) : (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
                  )}
                  {stepCategoryIcon(step.category)}
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--text-primary)]"
                    title={step.label}
                  >
                    {step.label}
                  </span>
                  {projectPath &&
                    (step.category === "read" || step.category === "edit") &&
                    step.relativePaths[0] && (
                      <button
                        type="button"
                        title={step.relativePaths[0]}
                        onClick={() => {
                          if (step.relativePaths[0]) openFileInWorkPanel(step.relativePaths[0]);
                        }}
                        className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <FileCode2 className="h-3 w-3" />
                      </button>
                    )}
                </div>
              ))}
            </div>
          ))}

        {activeTab === "prompt" &&
          (inspectorData.taskPrompt ? (
            <pre className="selectable-content rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
              {inspectorData.taskPrompt}
            </pre>
          ) : (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">
              {t("workersNoTrace")}
            </div>
          ))}
      </div>
    </div>
  );
}

export function WorkersTab({ parentSessionId }: { parentSessionId: string | null }) {
  const { t } = useTranslation();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const workersByParent = useAppStore((s) => s.workersByParent);
  const subagents = useAppStore((s) => s.subagents);
  const sessions = useAppStore((s) => s.sessions);
  const projects = useAppStore((s) => s.projects);
  const selectedWorkerId = useAppStore((s) => s.selectedWorkerId);
  const setSelectedWorkerId = useAppStore((s) => s.setSelectedWorkerId);
  const refreshWorkers = useAppStore((s) => s.refreshWorkers);
  const selectSession = useAppStore((s) => s.selectSession);
  const refreshActiveTranscript = useAppStore((s) => s.refreshActiveTranscript);
  const showToast = useAppStore((s) => s.showToast);

  const [rows, setRows] = useState<DraftWorkerRow[]>([
    { id: "row-1", role: "", task: "", subagentId: "" },
  ]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [summarizeMenuOpen, setSummarizeMenuOpen] = useState(false);
  const [panelView, setPanelView] = useState<"workers" | "hub" | "team">("workers");
  const [filter, setFilter] = useState<WorkerFilter>("all");
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [busy, setBusy] = useState(false);

  const isViewingChildSession = Boolean(parentSessionId && activeSessionId !== parentSessionId);
  const workers = parentSessionId ? (workersByParent[parentSessionId] ?? []) : [];

  // Deduplicate enabled subagents by slug using project > global > builtin precedence
  const enabledSubagents = useMemo(() => dedupeSubagentsByScope(subagents), [subagents]);

  const parentSession = useMemo(
    () => (parentSessionId ? (sessions.find((s) => s.id === parentSessionId) ?? null) : null),
    [sessions, parentSessionId],
  );
  const projectPath = useMemo(() => {
    if (!parentSession) return null;
    if (parentSession.worktreePath) return parentSession.worktreePath;
    if (!parentSession.projectId) return null;
    return projects.find((p) => p.id === parentSession.projectId)?.rootPath ?? null;
  }, [parentSession, projects]);

  useEffect(() => {
    if (parentSessionId) {
      void refreshWorkers(parentSessionId);
    }
  }, [parentSessionId, refreshWorkers]);

  const sortedWorkers = useMemo(() => {
    const rank = (w: Session) => {
      if (w.workerStatus === "running" || runningSessions[w.id] === true) return 0;
      if (w.workerStatus === "failed") return 1;
      return 2;
    };
    return [...workers].sort((a, b) => {
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      return b.updatedAt - a.updatedAt;
    });
  }, [workers, runningSessions]);

  const runningCount = useMemo(
    () =>
      workers.filter((w) => w.workerStatus === "running" || runningSessions[w.id] === true).length,
    [workers, runningSessions],
  );
  const completedCount = useMemo(
    () => workers.filter((w) => w.workerStatus === "completed").length,
    [workers],
  );

  const filteredWorkers = useMemo(() => {
    if (filter === "active") {
      return sortedWorkers.filter(
        (w) =>
          w.workerStatus === "running" ||
          runningSessions[w.id] === true ||
          w.workerStatus === "failed",
      );
    }
    if (filter === "done") {
      return sortedWorkers.filter(
        (w) => w.workerStatus === "completed" || w.workerStatus === "cancelled",
      );
    }
    return sortedWorkers;
  }, [sortedWorkers, filter, runningSessions]);

  const visibleWorkers =
    showAllHistory || filteredWorkers.length <= COLLAPSED_HISTORY_LIMIT
      ? filteredWorkers
      : filteredWorkers.slice(0, COLLAPSED_HISTORY_LIMIT);

  const selectedWorker =
    workers.find((w) => w.id === selectedWorkerId) ??
    (isViewingChildSession ? workers.find((w) => w.id === activeSessionId) : undefined) ??
    sortedWorkers[0] ??
    null;

  const modeSwitcherBar = (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5">
      <div className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
        <button
          type="button"
          onClick={() => setPanelView("workers")}
          className={`rounded-md px-2 py-0.5 transition-colors ${
            panelView === "workers"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          {t("workersTabSubagents")}
          {workers.length > 0 && (
            <span className="ml-1 font-mono text-[10px] opacity-75">{workers.length}</span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setPanelView("hub")}
          className={`rounded-md px-2 py-0.5 transition-colors ${
            panelView === "hub"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          {t("workersTabSessionsHub")}
        </button>
        <button
          type="button"
          onClick={() => setPanelView("team")}
          className={`rounded-md px-2 py-0.5 transition-colors ${
            panelView === "team"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          {t("workersTabTeamBoard")}
        </button>
      </div>
    </div>
  );

  const handleAddRow = () => {
    setRows((prev) => [
      ...prev,
      { id: `row-${Date.now()}-${prev.length}`, role: "", task: "", subagentId: "" },
    ]);
  };

  const handleLaunch = async () => {
    if (!parentSessionId) return;
    const valid = rows.filter((r) => r.task.trim().length > 0);
    if (valid.length === 0) return;
    setBusy(true);
    try {
      const created = await window.agyDesktop.orchestrator.spawnWorkers({
        parentSessionId,
        workers: valid.map((r) => ({
          role: r.role.trim() || "Worker",
          task: r.task.trim(),
          subagentId: r.subagentId || null,
        })),
      });
      setRows([{ id: `row-${Date.now()}`, role: "", task: "", subagentId: "" }]);
      setComposerOpen(false);
      if (created[0]) setSelectedWorkerId(created[0].id);
      await refreshWorkers(parentSessionId);
      showToast(t("workersSpawnedToast", { count: created.length }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSummarize = async (sendPromptToParent: boolean) => {
    if (!parentSessionId) return;
    setSummarizeMenuOpen(false);
    setBusy(true);
    try {
      const res = await window.agyDesktop.orchestrator.summarizeToParent({
        parentSessionId,
        sendPromptToParent,
      });
      await refreshActiveTranscript();
      showToast(t("workersSummarizedToast", { count: res.workerCount }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleStopWorker = async (workerId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await window.agyDesktop.orchestrator.stopWorker(workerId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRerunWorker = async (workerId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await window.agyDesktop.orchestrator.rerunWorker(workerId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {modeSwitcherBar}

      {/* Keep Hub & TeamBoard mounted via CSS hidden so broadcast receipts & multi-selections survive tab switches */}
      <div
        className={panelView === "hub" ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "hidden"}
      >
        <SessionsHubPanel />
      </div>
      <div
        className={panelView === "team" ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "hidden"}
      >
        <TeamBoardPanel />
      </div>

      {panelView === "workers" &&
        (!parentSessionId ? (
          <div className="p-4 text-xs text-[var(--text-muted)]">{t("workersEmpty")}</div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Compact Header Toolbar — Launcher Drawer Collapsed by Default */}
            <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  {isViewingChildSession && (
                    <button
                      type="button"
                      title={t("workersBackToParent")}
                      onClick={() => void selectSession(parentSessionId)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                  )}
                  <div className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                    {(
                      [
                        { id: "all", label: t("workersFilterAll"), count: workers.length },
                        { id: "active", label: t("workersFilterActive"), count: runningCount },
                        { id: "done", label: t("workersFilterDone"), count: completedCount },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setFilter(item.id)}
                        className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 whitespace-nowrap transition-colors ${
                          filter === item.id
                            ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <span>{item.label}</span>
                        {item.count > 0 && (
                          <span className="font-mono text-[9.5px] opacity-75">{item.count}</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="relative flex shrink-0 items-center gap-1">
                  {completedCount > 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setSummarizeMenuOpen((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] whitespace-nowrap text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      <GitMerge className="h-3 w-3" />
                      <span>{t("workersSummarizeMenu")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setComposerOpen((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      composerOpen
                        ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "bg-[var(--accent-neutral)] text-[var(--accent-contrast)] hover:opacity-90"
                    }`}
                  >
                    {composerOpen ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                    <span>{t("workersDispatchBtn")}</span>
                  </button>

                  {summarizeMenuOpen && (
                    <div className="absolute top-8 right-0 z-30 w-48 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-[11.5px] shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
                      <button
                        type="button"
                        onClick={() => void handleSummarize(false)}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        <GitMerge className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                        <span>{t("workersSummarizeBtn")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSummarize(true)}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        <Send className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                        <span>{t("workersSummarizeAndSend")}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Collapsible Parallel Worker Dispatch Drawer */}
              {composerOpen && (
                <div className="mt-2 border-t border-[var(--border-subtle)] pt-2">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                      <Bot className="h-3 w-3 text-[var(--status-running)]" />
                      <span>{t("workersTitle")}</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleAddRow}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Plus className="h-2.5 w-2.5" />
                      <span>{t("workersAddRow")}</span>
                    </button>
                  </div>

                  <div className="flex max-h-48 flex-col gap-2 overflow-y-auto">
                    {rows.map((row) => (
                      <div
                        key={row.id}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2"
                      >
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={row.role}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id ? { ...r, role: e.target.value } : r,
                                ),
                              )
                            }
                            placeholder={t("workersRolePlaceholder")}
                            className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                          />
                          {rows.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>

                        {enabledSubagents.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setRows((prev) =>
                                  prev.map((r) => (r.id === row.id ? { ...r, subagentId: "" } : r)),
                                )
                              }
                              className={`rounded px-1.5 py-0.5 text-[10px] ${
                                !row.subagentId
                                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                  : "bg-[var(--ds-tile)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              {t("workersSubagentNone")}
                            </button>
                            {enabledSubagents.map((sa) => (
                              <button
                                key={sa.slug}
                                type="button"
                                onClick={() =>
                                  setRows((prev) =>
                                    prev.map((r) =>
                                      r.id === row.id
                                        ? { ...r, subagentId: sa.id, role: r.role || sa.name }
                                        : r,
                                    ),
                                  )
                                }
                                className={`rounded px-1.5 py-0.5 text-[10px] ${
                                  row.subagentId === sa.id
                                    ? "bg-[var(--accent-neutral)] font-medium text-[var(--accent-contrast)]"
                                    : "bg-[var(--ds-tile)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                }`}
                              >
                                @{sa.slug}
                              </button>
                            ))}
                          </div>
                        )}

                        <textarea
                          rows={2}
                          value={row.task}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id ? { ...r, task: e.target.value } : r,
                              ),
                            )
                          }
                          placeholder={t("workersTaskPlaceholder")}
                          className="mt-1.5 w-full resize-none rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="mt-2 flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setComposerOpen(false)}
                      className="rounded-lg px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      {t("cancel")}
                    </button>
                    <button
                      type="button"
                      disabled={busy || rows.every((r) => !r.task.trim())}
                      onClick={() => void handleLaunch()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                    >
                      <Play className="h-3 w-3" />
                      <span>{t("workersSpawnBtn")}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Compact Worker List — Always Front & Center */}
            <div className="max-h-[42%] shrink-0 overflow-y-auto p-2">
              {filteredWorkers.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-6 text-center text-xs text-[var(--text-muted)]">
                  <Bot className="h-5 w-5 opacity-40" />
                  <p className="max-w-[240px]">{t("workersEmpty")}</p>
                  {!composerOpen && (
                    <button
                      type="button"
                      onClick={() => setComposerOpen(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{t("workersDispatchBtn")}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  {visibleWorkers.map((w) => {
                    const isSelected = selectedWorker?.id === w.id;
                    const isRunning =
                      w.workerStatus === "running" || runningSessions[w.id] === true;
                    const { label, roleBadge } = formatWorkerDisplayName(w);
                    return (
                      <div
                        key={w.id}
                        className={`group flex items-center gap-1.5 rounded-lg border px-2 py-1.5 transition-colors ${
                          isSelected
                            ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                            : "border-[var(--border-subtle)] bg-[var(--ds-tile)]/80 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]/50"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedWorkerId(w.id)}
                          onDoubleClick={() => void selectSession(w.id)}
                          className="min-w-0 flex-1 cursor-pointer text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--text-primary)]"
                              title={label}
                            >
                              {label}
                            </span>
                            {w.worktreePath && (
                              <GitBranch
                                className="h-3 w-3 shrink-0 text-[var(--status-running)]"
                                aria-label={w.worktreeBranch ?? "worktree"}
                              />
                            )}
                            {roleBadge && (
                              <span className="hidden max-w-[76px] shrink-0 truncate rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9.5px] text-[var(--text-muted)] sm:inline">
                                {roleBadge}
                              </span>
                            )}
                            <WorkerStatusBadge status={isRunning ? "running" : w.workerStatus} />
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
                          {isRunning ? (
                            <button
                              type="button"
                              title={t("workersStop")}
                              onClick={() => void handleStopWorker(w.id)}
                              className="rounded p-1 text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                            >
                              <Square className="h-3 w-3 fill-current" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              title={t("workersRerun")}
                              onClick={() => void handleRerunWorker(w.id)}
                              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            >
                              <RotateCcw className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            title={t("workersOpenChat")}
                            onClick={() => void selectSession(w.id)}
                            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {filteredWorkers.length > COLLAPSED_HISTORY_LIMIT && (
                    <button
                      type="button"
                      onClick={() => setShowAllHistory((v) => !v)}
                      className="mt-0.5 flex w-full items-center justify-center gap-1 rounded-md py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {showAllHistory ? (
                        <>
                          <ChevronUp className="h-3 w-3" />
                          <span>{t("workersCollapseHistory")}</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3 w-3" />
                          <span>
                            {t("workersShowAllHistory", { count: filteredWorkers.length })}
                          </span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Structured 3-Tab Worker Inspector */}
            {selectedWorker && (
              <WorkerLiveInspector
                worker={selectedWorker}
                projectPath={projectPath}
                onOpenChat={(workerId) => void selectSession(workerId)}
              />
            )}
          </div>
        ))}
    </div>
  );
}
