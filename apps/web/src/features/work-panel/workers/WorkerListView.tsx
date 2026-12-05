import type { Session } from "@agy-desktop/shared";
import {
  Bot,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitBranch,
  Plus,
  RotateCcw,
  Square,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { SessionTreeNode } from "../../../lib/sessionTreeUtils.ts";
import { SessionForestGraph } from "../../subagents/index.ts";
import { formatWorkerDisplayName } from "../workerInspectorUtils.ts";
import {
  COLLAPSED_HISTORY_LIMIT,
  type WorkerFilter,
  type WorkersViewMode,
  workerStatusMeta,
} from "./workerUiHelpers.tsx";

export function WorkerListView({
  parentSessionId,
  activeSessionId,
  workers,
  filteredWorkers,
  activeWorkers,
  doneWorkers,
  visibleDoneWorkers,
  workerForestRoots,
  nestedChildrenByWorkerId,
  runningSessions,
  pendingApprovalCountBySession,
  workersViewMode,
  filter,
  completedExpanded,
  showAllHistory,
  busy,
  isDoneWorker,
  onSelectWorker,
  onOpenSession,
  onStopWorker,
  onRerunWorker,
  onCancelParentTurn,
  onOpenComposer,
  onToggleCompletedExpanded,
  onToggleShowAllHistory,
}: {
  parentSessionId: string;
  activeSessionId: string | null;
  workers: Session[];
  filteredWorkers: Session[];
  activeWorkers: Session[];
  doneWorkers: Session[];
  visibleDoneWorkers: Session[];
  workerForestRoots: SessionTreeNode[];
  nestedChildrenByWorkerId: Map<string, Session[]>;
  runningSessions: Record<string, boolean>;
  pendingApprovalCountBySession: Record<string, number>;
  workersViewMode: WorkersViewMode;
  filter: WorkerFilter;
  completedExpanded: boolean;
  showAllHistory: boolean;
  busy: boolean;
  isDoneWorker: (w: Session) => boolean;
  onSelectWorker: (workerId: string) => void;
  onOpenSession: (sessionId: string) => void;
  onStopWorker: (workerId: string) => void;
  onRerunWorker: (workerId: string) => void;
  onCancelParentTurn: (sessionId: string) => void;
  onOpenComposer: () => void;
  onToggleCompletedExpanded: () => void;
  onToggleShowAllHistory: () => void;
}) {
  const { t } = useTranslation();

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
            onClick={() => onSelectWorker(w.id)}
            onDoubleClick={() => onOpenSession(w.id)}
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
                onClick={() => onStopWorker(w.id)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--status-error)] hover:bg-[var(--status-error)]/10 disabled:opacity-40"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                title={t("workersRerun")}
                onClick={() => onRerunWorker(w.id)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              title={t("workersOpenChat")}
              onClick={() => onOpenSession(w.id)}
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

  if (workersViewMode === "graph" && workers.length > 0) {
    return (
      <SessionForestGraph
        roots={workerForestRoots}
        runningSessions={runningSessions}
        activeSessionId={activeSessionId}
        pendingApprovalCountBySession={pendingApprovalCountBySession}
        onSelectSession={onOpenSession}
        onInspectSession={(sid) => {
          if (sid === parentSessionId) {
            onOpenSession(sid);
          } else {
            onSelectWorker(sid);
          }
        }}
        onStopSession={(sid) => {
          if (sid === parentSessionId) {
            onCancelParentTurn(sid);
          } else {
            onStopWorker(sid);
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
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
      {filteredWorkers.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2.5 py-12 text-center text-xs text-[var(--text-muted)]">
          <Bot className="h-6 w-6 opacity-35" />
          <p className="max-w-[230px] leading-relaxed">{t("workersEmpty")}</p>
          <button
            type="button"
            onClick={onOpenComposer}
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
                onClick={onToggleCompletedExpanded}
                className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {completedExpanded || activeWorkers.length === 0 ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{t("workersFilterDone")}</span>
                <span className="font-mono text-[10px] opacity-75">{doneWorkers.length}</span>
              </button>

              {(completedExpanded || activeWorkers.length === 0) && (
                <div className="mt-0.5 flex flex-col gap-0.5">
                  {visibleDoneWorkers.map((w) => renderWorkerRow(w))}

                  {doneWorkers.length > COLLAPSED_HISTORY_LIMIT && (
                    <button
                      type="button"
                      onClick={onToggleShowAllHistory}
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
          {(filter === "done" ? visibleDoneWorkers : activeWorkers).map((w) => renderWorkerRow(w))}
          {filter === "done" && doneWorkers.length > COLLAPSED_HISTORY_LIMIT && (
            <button
              type="button"
              onClick={onToggleShowAllHistory}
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
  );
}
