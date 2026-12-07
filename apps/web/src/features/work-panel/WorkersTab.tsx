import type { Session } from "@agy-desktop/shared";
import { Bot } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { buildSessionTree } from "../../lib/sessionTreeUtils.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { SessionsHubPanel } from "./SessionsHubPanel.tsx";
import { TeamBoardPanel } from "./TeamBoardPanel.tsx";
import { dedupeSubagentsByScope } from "./workerInspectorUtils.ts";
import { WorkerBatchComposer } from "./workers/WorkerBatchComposer.tsx";
import { WorkerListView } from "./workers/WorkerListView.tsx";
import { WorkerLiveInspector } from "./workers/WorkerLiveInspector.tsx";
import { WorkersControlBar, WorkersModeSwitcherBar } from "./workers/WorkersControlBar.tsx";
import {
  COLLAPSED_HISTORY_LIMIT,
  type DraftWorkerRow,
  type WorkerFilter,
  type WorkersPanelView,
  type WorkersViewMode,
} from "./workers/workerUiHelpers.tsx";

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
  const [panelView, setPanelView] = useState<WorkersPanelView>("workers");
  const [workersViewMode, setWorkersViewMode] = useState<WorkersViewMode>("list");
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
      (w.workerStatus === "completed" ||
        w.workerStatus === "cancelled" ||
        w.workerStatus === "failed"),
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

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <WorkersModeSwitcherBar
        panelView={panelView}
        runningCount={runningCount}
        totalWorkersCount={workers.length}
        onChangePanelView={setPanelView}
      />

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
          <WorkerBatchComposer
            rows={rows}
            setRows={setRows}
            enabledSubagents={enabledSubagents}
            busy={busy}
            validDraftCount={validDraftCount}
            onClose={() => setComposerOpen(false)}
            onAddRow={handleAddRow}
            onLaunch={() => void handleLaunch()}
          />
        ) : inspectedWorker ? (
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
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
            <WorkersControlBar
              isViewingChildSession={isViewingChildSession}
              filter={filter}
              workersViewMode={workersViewMode}
              workersCount={workers.length}
              activeCount={activeWorkers.length}
              doneCount={doneWorkers.length}
              runningCount={runningCount}
              completedCount={completedCount}
              busy={busy}
              summarizeMenuOpen={summarizeMenuOpen}
              summarizeMenuRef={summarizeMenuRef}
              onBackToParent={() => void selectSession(parentSessionId)}
              onChangeFilter={setFilter}
              onChangeViewMode={setWorkersViewMode}
              onToggleSummarizeMenu={() => setSummarizeMenuOpen((v) => !v)}
              onSummarize={(sendPromptToParent) => void handleSummarize(sendPromptToParent)}
              onOpenComposer={() => setComposerOpen(true)}
            />

            <WorkerListView
              parentSessionId={parentSessionId}
              activeSessionId={activeSessionId}
              workers={workers}
              filteredWorkers={filteredWorkers}
              activeWorkers={activeWorkers}
              doneWorkers={doneWorkers}
              visibleDoneWorkers={visibleDoneWorkers}
              workerForestRoots={workerForestRoots}
              nestedChildrenByWorkerId={nestedChildrenByWorkerId}
              runningSessions={runningSessions}
              pendingApprovalCountBySession={pendingApprovalCountBySession}
              workersViewMode={workersViewMode}
              filter={filter}
              completedExpanded={completedExpanded}
              showAllHistory={showAllHistory}
              busy={busy}
              isDoneWorker={isDoneWorker}
              onSelectWorker={setSelectedWorkerId}
              onOpenSession={(sid) => void selectSession(sid)}
              onStopWorker={(workerId) => void handleStopWorker(workerId)}
              onRerunWorker={(workerId) => void handleRerunWorker(workerId)}
              onCancelParentTurn={(sid) => {
                void window.agyDesktop.agent.cancelTurn(sid).catch(() => {});
              }}
              onOpenComposer={() => setComposerOpen(true)}
              onToggleCompletedExpanded={() => setCompletedExpanded((v) => !v)}
              onToggleShowAllHistory={() => setShowAllHistory((v) => !v)}
            />
          </div>
        ))}
    </div>
  );
}
