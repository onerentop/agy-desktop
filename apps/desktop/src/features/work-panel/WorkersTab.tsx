import type { Session, TranscriptBlock, Turn } from "@agy-desktop/shared";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileCode2,
  FileText,
  GitBranch,
  GitMerge,
  List,
  Loader2,
  Network,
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
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatCompactTokens, formatDurationCompact } from "../../lib/contextUsageMetrics.ts";
import { type LiveToolCall, useAppStore } from "../../stores/appStore.ts";
import { MarkdownRenderer } from "../chat/MarkdownRenderer.tsx";
import type { ToolCategory } from "../chat/turnProcessModel.ts";
import { SessionForestGraph } from "../subagents/AgentTopologyGraph.tsx";
import { buildSessionTree } from "../subagents/sessionTreeUtils.ts";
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

function workerStatusMeta(
  status: Session["workerStatus"],
  isRunning: boolean,
  t: ReturnType<typeof useTranslation>["t"],
) {
  const effective = isRunning ? "running" : status;
  if (effective === "running") {
    return {
      label: t("workersStatusRunning"),
      dotCls: "bg-[var(--status-running)] animate-pulse",
      badgeCls: "bg-[var(--status-running)]/15 text-[var(--status-running)]",
    };
  }
  if (effective === "completed") {
    return {
      label: t("workersStatusCompleted"),
      dotCls: "bg-[var(--status-success)]",
      badgeCls: "bg-[var(--status-success)]/15 text-[var(--status-success)]",
    };
  }
  if (effective === "failed") {
    return {
      label: t("workersStatusFailed"),
      dotCls: "bg-[var(--status-error)]",
      badgeCls: "bg-[var(--status-error)]/15 text-[var(--status-error)]",
    };
  }
  if (effective === "cancelled") {
    return {
      label: t("workersStatusCancelled"),
      dotCls: "bg-[var(--text-muted)]/50",
      badgeCls: "bg-[var(--ds-tile)] text-[var(--text-muted)]",
    };
  }
  return {
    label: t("workersStatusIdle"),
    dotCls: "bg-[var(--text-muted)]/50",
    badgeCls: "bg-[var(--ds-tile)] text-[var(--text-secondary)]",
  };
}

function WorkerStatusBadge({
  status,
  isRunning = false,
}: {
  status: Session["workerStatus"];
  isRunning?: boolean;
}) {
  const { t } = useTranslation();
  const effective = isRunning ? "running" : status;
  if (effective === "running") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-running)]">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
        <span>{t("workersStatusRunning")}</span>
      </span>
    );
  }
  if (effective === "completed") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-success)]">
        <CheckCircle2 className="h-2.5 w-2.5" />
        <span>{t("workersStatusCompleted")}</span>
      </span>
    );
  }
  if (effective === "failed") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-error)]">
        <XCircle className="h-2.5 w-2.5" />
        <span>{t("workersStatusFailed")}</span>
      </span>
    );
  }
  if (effective === "cancelled") {
    return (
      <span className="shrink-0 rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[10px] whitespace-nowrap text-[var(--text-muted)]">
        {t("workersStatusCancelled")}
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[10px] whitespace-nowrap text-[var(--text-secondary)]">
      {t("workersStatusIdle")}
    </span>
  );
}

function WorkerLiveInspector({
  worker,
  projectPath,
  busy,
  onBack,
  onOpenChat,
  onStop,
  onRerun,
}: {
  worker: Session;
  projectPath: string | null;
  busy: boolean;
  onBack: () => void;
  onOpenChat: (workerId: string) => void;
  onStop: (workerId: string) => void;
  onRerun: (workerId: string) => void;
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
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Slide-in Drawer Top Bar */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t("workersTabSubagents")}</span>
          </button>
          {roleBadge && (
            <span className="max-w-[110px] shrink-0 truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
              {roleBadge}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isRunning ? (
            <button
              type="button"
              disabled={busy}
              title={t("workersStop")}
              onClick={() => onStop(worker.id)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/10 disabled:opacity-40"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              title={t("workersRerun")}
              onClick={() => onRerun(worker.id)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            title={t("workersOpenChat")}
            onClick={() => onOpenChat(worker.id)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ExternalLink className="h-3 w-3" />
            <span>{t("workersOpenChat")}</span>
          </button>
        </div>
      </div>

      {/* Worker Meta Header */}
      <div className="shrink-0 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-sidebar)]/40 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <WorkerStatusBadge status={worker.workerStatus} isRunning={isRunning} />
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
          </div>
        </div>
        <h3
          className="mt-1.5 break-words text-[13px] font-semibold leading-snug text-[var(--text-primary)]"
          title={displayLabel}
        >
          {displayLabel}
        </h3>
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
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/25 px-3 py-1.5 text-[11px]">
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
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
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

      {/* Full-Height Tab Body */}
      <div ref={traceScrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {activeTab === "summary" && (
          <div className="flex flex-col gap-3">
            {inspectorData.changedFiles.length > 0 && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <div className="mb-1.5 text-[10.5px] font-medium text-[var(--text-muted)]">
                  {t("workersChangedFiles", { count: inspectorData.changedFiles.length })}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {inspectorData.changedFiles.map((relPath) => (
                    <button
                      key={relPath}
                      type="button"
                      title={relPath}
                      onClick={() => openFileInWorkPanel(relPath)}
                      className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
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
              <div className="flex items-center gap-2 rounded-xl border border-[var(--status-running)]/30 bg-[var(--status-running)]/8 px-3 py-2.5 text-xs text-[var(--text-primary)]">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
                <span className="truncate font-mono text-[11px]">{latestLiveStep.label}</span>
              </div>
            ) : (
              <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                {isRunning ? t("workersNoSummaryYet") : t("workersNoTrace")}
              </div>
            )}
          </div>
        )}

        {activeTab === "trace" &&
          (inspectorData.steps.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              {t("workersNoTrace")}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {inspectorData.steps.map((step) => (
                <div
                  key={step.id}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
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
            <pre className="selectable-content rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
              {inspectorData.taskPrompt}
            </pre>
          ) : (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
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
  const [workersViewMode, setWorkersViewMode] = useState<"list" | "graph">("list");
  const [filter, setFilter] = useState<WorkerFilter>("all");
  const [completedExpanded, setCompletedExpanded] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const summarizeMenuRef = useRef<HTMLDivElement | null>(null);

  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);

  const isViewingChildSession = Boolean(parentSessionId && activeSessionId !== parentSessionId);
  const workers = parentSessionId ? (workersByParent[parentSessionId] ?? []) : [];

  // Deduplicate enabled subagents by slug using project > global > builtin precedence
  const enabledSubagents = useMemo(() => dedupeSubagentsByScope(subagents), [subagents]);

  const parentSession = useMemo(
    () => (parentSessionId ? (sessions.find((s) => s.id === parentSessionId) ?? null) : null),
    [sessions, parentSessionId],
  );
  const pendingApprovalCountBySession = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [sid, list] of Object.entries(pendingPermissionsBySession)) {
      if (list.length > 0) out[sid] = (out[sid] ?? 0) + list.length;
    }
    for (const [sid, list] of Object.entries(pendingAsksBySession)) {
      if (list.length > 0) out[sid] = (out[sid] ?? 0) + list.length;
    }
    return out;
  }, [pendingPermissionsBySession, pendingAsksBySession]);

  // Build full parent -> child -> grandchild forest for the active parent session
  const workerForestRoots = useMemo(() => {
    if (!parentSessionId) return [];
    const byId = new Map<string, Session>();
    if (parentSession) byId.set(parentSession.id, parentSession);
    for (const w of workers) byId.set(w.id, w);
    // Include any nested grandchild sessions from global sessions store
    let added = true;
    while (added) {
      added = false;
      for (const s of sessions) {
        if (!byId.has(s.id) && s.parentSessionId && byId.has(s.parentSessionId)) {
          byId.set(s.id, s);
          added = true;
        }
      }
    }
    return buildSessionTree({
      sessions: [...byId.values()],
      runningSessions,
      pendingApprovalCountBySession,
    });
  }, [
    parentSessionId,
    parentSession,
    workers,
    sessions,
    runningSessions,
    pendingApprovalCountBySession,
  ]);

  const nestedChildrenByWorkerId = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const s of sessions) {
      if (s.parentSessionId && s.parentSessionId !== parentSessionId) {
        const list = map.get(s.parentSessionId);
        if (list) list.push(s);
        else map.set(s.parentSessionId, [s]);
      }
    }
    return map;
  }, [sessions, parentSessionId]);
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

  useEffect(() => {
    if (!summarizeMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (summarizeMenuRef.current && !summarizeMenuRef.current.contains(e.target as Node)) {
        setSummarizeMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSummarizeMenuOpen(false);
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [summarizeMenuOpen]);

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

  const isDoneWorker = useCallback(
    (w: Session) =>
      !(w.workerStatus === "running" || runningSessions[w.id] === true) &&
      (w.workerStatus === "completed" || w.workerStatus === "cancelled"),
    [runningSessions],
  );

  const activeWorkers = useMemo(
    () => sortedWorkers.filter((w) => !isDoneWorker(w)),
    [sortedWorkers, isDoneWorker],
  );
  const doneWorkers = useMemo(
    () => sortedWorkers.filter((w) => isDoneWorker(w)),
    [sortedWorkers, isDoneWorker],
  );

  const filteredWorkers = useMemo(() => {
    if (filter === "active") return activeWorkers;
    if (filter === "done") return doneWorkers;
    return sortedWorkers;
  }, [sortedWorkers, activeWorkers, doneWorkers, filter]);

  const visibleDoneWorkers =
    showAllHistory || doneWorkers.length <= COLLAPSED_HISTORY_LIMIT
      ? doneWorkers
      : doneWorkers.slice(0, COLLAPSED_HISTORY_LIMIT);

  // Slide-in inspector drawer opens when any direct worker or nested grandchild worker is selected
  const inspectedWorker = useMemo(() => {
    if (!selectedWorkerId) return null;
    const direct = workers.find((w) => w.id === selectedWorkerId);
    if (direct) return direct;
    const nested = sessions.find((s) => s.id === selectedWorkerId && Boolean(s.parentSessionId));
    return nested ?? null;
  }, [workers, sessions, selectedWorkerId]);

  const validDraftCount = useMemo(
    () => rows.filter((r) => r.task.trim().length > 0).length,
    [rows],
  );

  const modeSwitcherBar = (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5">
      <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
        <button
          type="button"
          onClick={() => setPanelView("workers")}
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
            panelView === "workers"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span>{t("workersTabSubagents")}</span>
          {runningCount > 0 ? (
            <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] font-medium text-[var(--status-running)]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-running)]" />
              {runningCount}
            </span>
          ) : (
            workers.length > 0 && (
              <span className="font-mono text-[9.5px] text-[var(--text-muted)]">
                {workers.length}
              </span>
            )
          )}
        </button>
        <button
          type="button"
          onClick={() => setPanelView("hub")}
          className={`rounded px-2 py-0.5 transition-colors ${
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
          className={`rounded px-2 py-0.5 transition-colors ${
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
      if (created.length === 1 && created[0]) {
        setSelectedWorkerId(created[0].id);
      } else {
        setSelectedWorkerId(null);
      }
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

  const renderWorkerRow = (w: Session, depth = 0) => {
    const isRunning = w.workerStatus === "running" || runningSessions[w.id] === true;
    const isDone = isDoneWorker(w);
    const { label, roleBadge } = formatWorkerDisplayName(w);
    const meta = workerStatusMeta(w.workerStatus, isRunning, t);
    const nestedChildren = depth < 3 ? (nestedChildrenByWorkerId.get(w.id) ?? []) : [];

    return (
      <div key={w.id} className="flex flex-col">
        <div className="group flex w-full items-center gap-2 rounded-xl border border-transparent px-2.5 py-2 transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]">
          <button
            type="button"
            onClick={() => setSelectedWorkerId(w.id)}
            onDoubleClick={() => void selectSession(w.id)}
            className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 text-left"
          >
            {/* Line 1: Status dot + Worker display title + Worktree indicator */}
            <div className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotCls}`} />
              <span
                className={`min-w-0 flex-1 truncate text-[12px] font-medium ${
                  isDone ? "text-[var(--text-secondary)]" : "text-[var(--text-primary)]"
                }`}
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
            </div>

            {/* Line 2: Status label + Role badge + Worktree branch */}
            <div className="flex items-center gap-1.5 truncate pl-3 text-[10.5px] text-[var(--text-muted)]">
              <span
                className={
                  isRunning
                    ? "font-medium text-[var(--status-running)]"
                    : w.workerStatus === "failed"
                      ? "font-medium text-[var(--status-error)]"
                      : ""
                }
              >
                {meta.label}
              </span>
              {roleBadge && (
                <span className="max-w-[120px] shrink-0 truncate rounded bg-[var(--ds-tile)] px-1.5 py-px text-[9.5px] text-[var(--text-secondary)]">
                  {roleBadge}
                </span>
              )}
              {w.worktreeBranch && (
                <span className="truncate font-mono text-[9.5px] opacity-80">
                  {w.worktreeBranch}
                </span>
              )}
            </div>
          </button>

          {/* Hover Quick Actions — Zero Clutter at Rest */}
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            {isRunning ? (
              <button
                type="button"
                disabled={busy}
                title={t("workersStop")}
                onClick={() => void handleStopWorker(w.id)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--status-error)] hover:bg-[var(--status-error)]/10 disabled:opacity-40"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                title={t("workersRerun")}
                onClick={() => void handleRerunWorker(w.id)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              title={t("workersOpenChat")}
              onClick={() => void selectSession(w.id)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        </div>
        {nestedChildren.length > 0 && (
          <div className="ml-4 flex flex-col gap-0.5 border-l border-[var(--border-subtle)]/80 pl-2">
            {nestedChildren.map((child) => renderWorkerRow(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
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
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[var(--text-muted)]">
            <Bot className="h-6 w-6 opacity-35" />
            <p className="max-w-[220px]">{t("workersEmpty")}</p>
          </div>
        ) : composerOpen ? (
          /* Slide-in Batch Dispatch Panel */
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
            <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{t("workersTabSubagents")}</span>
              </button>
              <span className="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
                {t("workersTitle")}
              </span>
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Plus className="h-3 w-3" />
                <span>{t("workersAddRow")}</span>
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              <div className="flex flex-col gap-2.5">
                {rows.map((row, idx) => (
                  <div
                    key={row.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                        #{idx + 1}
                      </span>
                      <input
                        type="text"
                        value={row.role}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, role: e.target.value } : r)),
                          )
                        }
                        placeholder={t("workersRolePlaceholder")}
                        className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
                      />
                      {rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                          className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {enabledSubagents.length > 0 && (
                      <div className="mt-2">
                        <select
                          value={row.subagentId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            const chosen = enabledSubagents.find((sa) => sa.id === nextId);
                            setRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id
                                  ? {
                                      ...r,
                                      subagentId: nextId,
                                      role: chosen ? r.role || chosen.name : r.role,
                                    }
                                  : r,
                              ),
                            );
                          }}
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] outline-none focus:border-[var(--border-strong)] focus:text-[var(--text-primary)]"
                        >
                          <option value="">{t("workersSubagentNone")}</option>
                          {enabledSubagents.map((sa) => (
                            <option key={sa.slug} value={sa.id}>
                              @{sa.slug} — {sa.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <textarea
                      rows={3}
                      value={row.task}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((r) => (r.id === row.id ? { ...r, task: e.target.value } : r)),
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                          e.preventDefault();
                          void handleLaunch();
                        }
                      }}
                      placeholder={t("workersTaskPlaceholder")}
                      className="mt-2 w-full resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                disabled={busy || validDraftCount === 0}
                onClick={() => void handleLaunch()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                <Play className="h-3 w-3" />
                <span>{t("workersSpawnBtn")}</span>
                {validDraftCount > 1 && (
                  <span className="rounded-full bg-[var(--accent-contrast)]/15 px-1.5 font-mono text-[10px]">
                    {validDraftCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        ) : inspectedWorker ? (
          /* Slide-in Full-Height Worker Live Inspector Drawer */
          <WorkerLiveInspector
            worker={inspectedWorker}
            projectPath={projectPath}
            busy={busy}
            onBack={() => setSelectedWorkerId(null)}
            onOpenChat={(workerId) => void selectSession(workerId)}
            onStop={(workerId) => void handleStopWorker(workerId)}
            onRerun={(workerId) => void handleRerunWorker(workerId)}
          />
        ) : (
          /* Main T3-Code-Style Minimal Inbox View */
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
            {/* Compact Single-Row Toolbar */}
            <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {isViewingChildSession && (
                  <button
                    type="button"
                    title={t("workersBackToParent")}
                    onClick={() => void selectSession(parentSessionId)}
                    className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </button>
                )}
                <div className="inline-flex min-w-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                  {(
                    [
                      { id: "all", label: t("workersFilterAll"), count: workers.length },
                      {
                        id: "active",
                        label: t("workersFilterActive"),
                        count: activeWorkers.length,
                      },
                      { id: "done", label: t("workersFilterDone"), count: doneWorkers.length },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFilter(item.id)}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 whitespace-nowrap transition-colors ${
                        filter === item.id
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span>{item.label}</span>
                      {item.count > 0 && (
                        <span
                          className={`font-mono text-[9.5px] ${
                            item.id === "active" && runningCount > 0
                              ? "font-medium text-[var(--status-running)]"
                              : "text-[var(--text-muted)]"
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              <div ref={summarizeMenuRef} className="relative flex shrink-0 items-center gap-1">
                {workers.length > 0 && (
                  <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                    <button
                      type="button"
                      onClick={() => setWorkersViewMode("list")}
                      title={t("workersViewList")}
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                        workersViewMode === "list"
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <List className="h-3 w-3" />
                      <span className="hidden sm:inline">{t("workersViewList")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setWorkersViewMode("graph")}
                      title={t("workersViewGraph")}
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                        workersViewMode === "graph"
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Network className="h-3 w-3" />
                      <span className="hidden sm:inline">{t("workersViewGraph")}</span>
                    </button>
                  </div>
                )}
                {completedCount > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setSummarizeMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <GitMerge className="h-3 w-3" />
                    <span>{t("workersSummarizeMenu")}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setComposerOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium whitespace-nowrap text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
                >
                  <Plus className="h-3 w-3" />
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

            {/* Minimal Inbox List or Interactive Topology Graph Body */}
            {workersViewMode === "graph" && workers.length > 0 ? (
              <SessionForestGraph
                roots={workerForestRoots}
                runningSessions={runningSessions}
                activeSessionId={activeSessionId}
                pendingApprovalCountBySession={pendingApprovalCountBySession}
                onSelectSession={(sid) => void selectSession(sid)}
                onInspectSession={(sid) => {
                  if (sid === parentSessionId) {
                    void selectSession(sid);
                  } else {
                    setSelectedWorkerId(sid);
                  }
                }}
                onStopSession={(sid) => {
                  if (sid === parentSessionId) {
                    void window.agyDesktop.agent.cancelTurn(sid).catch(() => {});
                  } else {
                    void handleStopWorker(sid);
                  }
                }}
                labels={{
                  emptyText: t("workersEmpty"),
                  openChat: t("workersOpenChat"),
                  stopWorker: t("workersStop"),
                  zoomIn: t("topologyZoomIn"),
                  zoomOut: t("topologyZoomOut"),
                  zoomReset: t("topologyZoomReset"),
                }}
              />
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
                {filteredWorkers.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2.5 py-12 text-center text-xs text-[var(--text-muted)]">
                    <Bot className="h-6 w-6 opacity-35" />
                    <p className="max-w-[230px] leading-relaxed">{t("workersEmpty")}</p>
                    <button
                      type="button"
                      onClick={() => setComposerOpen(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t("workersDispatchBtn")}</span>
                    </button>
                  </div>
                ) : filter === "all" ? (
                  <div className="flex flex-col gap-1">
                    {/* Active / Running / Failed Workers */}
                    {activeWorkers.map((w) => renderWorkerRow(w))}

                    {/* Collapsible Completed / Historical Workers */}
                    {doneWorkers.length > 0 && (
                      <div
                        className={
                          activeWorkers.length > 0
                            ? "mt-2 border-t border-[var(--border-subtle)]/70 pt-2"
                            : ""
                        }
                      >
                        <button
                          type="button"
                          onClick={() => setCompletedExpanded((v) => !v)}
                          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          {completedExpanded || activeWorkers.length === 0 ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>{t("workersFilterDone")}</span>
                          <span className="font-mono text-[10px] opacity-75">
                            {doneWorkers.length}
                          </span>
                        </button>

                        {(completedExpanded || activeWorkers.length === 0) && (
                          <div className="mt-0.5 flex flex-col gap-0.5">
                            {visibleDoneWorkers.map((w) => renderWorkerRow(w))}

                            {doneWorkers.length > COLLAPSED_HISTORY_LIMIT && (
                              <button
                                type="button"
                                onClick={() => setShowAllHistory((v) => !v)}
                                className="mt-1 flex w-full items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                              >
                                <span>
                                  {showAllHistory
                                    ? t("workersCollapseHistory")
                                    : t("workersShowAllHistory", { count: doneWorkers.length })}
                                </span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {(filter === "done" ? visibleDoneWorkers : activeWorkers).map((w) =>
                      renderWorkerRow(w),
                    )}
                    {filter === "done" && doneWorkers.length > COLLAPSED_HISTORY_LIMIT && (
                      <button
                        type="button"
                        onClick={() => setShowAllHistory((v) => !v)}
                        className="mt-1 flex w-full items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <span>
                          {showAllHistory
                            ? t("workersCollapseHistory")
                            : t("workersShowAllHistory", { count: doneWorkers.length })}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
    </div>
  );
}
