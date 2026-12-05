import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  GitBranch,
  GitMerge,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  Square,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { SessionTreeNode } from "./sessionTreeUtils.ts";
import {
  computeDelegationFlowLayout,
  computeSessionForestLayout,
  type TopologyEdge,
  type TopologyNodeStatus,
  type TopologyWorkerItem,
} from "./topologyLayout.ts";

export interface DelegationFlowGraphLabels {
  parentTitle?: string;
  parentSubtitle?: string;
  barrierWaitingTitle?: string;
  barrierReadyTitle?: string;
  barrierProgress?: (settled: number, total: number) => string;
  stepsLabel?: (count: number) => string;
  approvalBadge?: string;
  statusRunning?: string;
  statusCompleted?: string;
  statusFailed?: string;
  statusCancelled?: string;
  statusIdle?: string;
}

export interface SessionForestGraphLabels {
  emptyText?: string;
  childCount?: (count: number) => string;
  openChat?: string;
  stopWorker?: string;
  zoomIn?: string;
  zoomOut?: string;
  zoomReset?: string;
  statusRunning?: string;
  statusCompleted?: string;
  statusFailed?: string;
  statusCancelled?: string;
  statusIdle?: string;
}

function edgeStrokeColor(status: TopologyEdge["status"]): string {
  if (status === "running") return "var(--status-running)";
  if (status === "completed") return "var(--status-success)";
  if (status === "failed") return "var(--status-error)";
  if (status === "waiting") return "var(--border-strong)";
  return "var(--text-muted)";
}

function statusDotClass(status: TopologyNodeStatus): string {
  if (status === "running") return "animate-pulse bg-[var(--status-running)]";
  if (status === "completed") return "bg-[var(--status-success)]";
  if (status === "failed") return "bg-[var(--status-error)]";
  if (status === "cancelled") return "bg-[var(--text-muted)]/60";
  return "bg-[var(--text-muted)]/45";
}

function statusBorderClass(status: TopologyNodeStatus, highlighted: boolean): string {
  if (highlighted) return "border-[var(--border-strong)] ring-1 ring-[var(--status-running)]/35";
  if (status === "running") return "border-[var(--status-running)]/45";
  if (status === "failed") return "border-[var(--status-error)]/45";
  if (status === "completed") return "border-[var(--status-success)]/35";
  return "border-[var(--border-subtle)]";
}

function StatusMiniIcon({ status }: { status: TopologyNodeStatus }) {
  if (status === "running") {
    return <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />;
  }
  if (status === "completed") {
    return <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />;
  }
  if (status === "failed") {
    return <XCircle className="h-3 w-3 shrink-0 text-[var(--status-error)]" />;
  }
  return <Bot className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
}

const FLOW_KEYFRAMES = `
@keyframes agyTopologyFlow {
  from { stroke-dashoffset: 24; }
  to { stroke-dashoffset: 0; }
}
`;

const DOT_GRID_STYLE = {
  backgroundImage:
    "radial-gradient(color-mix(in srgb, var(--border-strong) 42%, transparent) 1px, transparent 1px)",
  backgroundSize: "16px 16px",
} as const;

/**
 * Interactive inline Fan-Out -> Parallel Subagents -> Fan-In Synthesis Barrier graph.
 * Renders crisp HTML cards overlaid on smooth SVG cubic Bezier paths with live pulse animations.
 */
export function DelegationFlowGraph({
  workers,
  parentTitle,
  onSelectWorker,
  labels,
}: {
  workers: readonly TopologyWorkerItem[];
  parentTitle?: string;
  onSelectWorker?: (worker: TopologyWorkerItem) => void;
  labels?: DelegationFlowGraphLabels;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const layout = useMemo(() => computeDelegationFlowLayout({ workers }), [workers]);

  const counts = useMemo(() => {
    let total = 0;
    let settled = 0;
    let running = 0;
    let failed = 0;
    const visit = (list: readonly TopologyWorkerItem[]) => {
      for (const w of list) {
        total += 1;
        if (w.status === "running") running += 1;
        else {
          settled += 1;
          if (w.status === "failed") failed += 1;
        }
        if (w.children && w.children.length > 0) visit(w.children);
      }
    };
    visit(workers);
    return { total, settled, running, failed, allSettled: total > 0 && running === 0 };
  }, [workers]);

  const progressRatio = counts.total > 0 ? counts.settled / counts.total : 1;
  const ringRadius = 9;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - progressRatio);

  const resolvedParentTitle = parentTitle || labels?.parentTitle || "Coordinator";
  const resolvedParentSub = labels?.parentSubtitle || `${workers.length} branch(es)`;
  const barrierTitle = counts.allSettled
    ? (labels?.barrierReadyTitle ?? "All Settled · Synthesized")
    : (labels?.barrierWaitingTitle ?? "Awaiting All Subagents");
  const barrierSub = labels?.barrierProgress
    ? labels.barrierProgress(counts.settled, counts.total)
    : `${counts.settled}/${counts.total} returned`;

  return (
    <div
      className="relative w-full overflow-x-auto bg-[var(--bg-canvas)]/60"
      style={DOT_GRID_STYLE}
    >
      <style>{FLOW_KEYFRAMES}</style>
      <div className="relative mx-auto" style={{ width: layout.width, height: layout.height }}>
        {/* SVG Edges Layer */}
        <svg
          width={layout.width}
          height={layout.height}
          className="pointer-events-none absolute inset-0 overflow-visible"
          aria-hidden="true"
        >
          {layout.edges.map((edge) => {
            const isHighlighted =
              hoveredId !== null && (edge.fromId === hoveredId || edge.toId === hoveredId);
            const isAnimated = edge.status === "running";
            const isDashed =
              edge.status === "running" || edge.status === "waiting" || edge.status === "cancelled";
            return (
              <path
                key={edge.id}
                d={edge.path}
                fill="none"
                stroke={edgeStrokeColor(edge.status)}
                strokeWidth={isHighlighted ? 2.2 : isAnimated ? 1.8 : 1.4}
                strokeOpacity={isHighlighted ? 0.95 : edge.status === "waiting" ? 0.45 : 0.72}
                strokeDasharray={isDashed ? "5 5" : undefined}
                style={
                  isAnimated ? { animation: "agyTopologyFlow 1.1s linear infinite" } : undefined
                }
              />
            );
          })}
        </svg>

        {/* Left Node: Parent Coordinator */}
        <article
          aria-label={resolvedParentTitle}
          onMouseEnter={() => setHoveredId("__parent__")}
          onMouseLeave={() => setHoveredId(null)}
          style={{
            left: layout.parentBox.x,
            top: layout.parentBox.y,
            width: layout.parentBox.width,
            height: layout.parentBox.height,
          }}
          className="absolute flex flex-col justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 shadow-sm"
        >
          <div className="flex items-center gap-1.5">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                counts.running > 0
                  ? "animate-pulse bg-[var(--status-running)]"
                  : "bg-[var(--status-success)]"
              }`}
            />
            <span className="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
              {resolvedParentTitle}
            </span>
          </div>
          <div className="mt-1 truncate pl-3.5 text-[10px] text-[var(--text-muted)]">
            {resolvedParentSub}
          </div>
        </article>

        {/* Middle Columns: Parallel / Nested Subagent Nodes */}
        {layout.workerBoxes.map(({ item, x, y, width, height }) => {
          const highlighted = hoveredId === item.id;
          const clickable = Boolean(onSelectWorker && item.childSessionId);
          return (
            <button
              key={item.id}
              type="button"
              disabled={!clickable}
              onClick={() => onSelectWorker?.(item)}
              onMouseEnter={() => setHoveredId(item.id)}
              onMouseLeave={() => setHoveredId(null)}
              style={{ left: x, top: y, width, height }}
              className={`absolute flex flex-col justify-center rounded-xl border bg-[var(--bg-surface)] px-2.5 py-1.5 text-left transition-all ${statusBorderClass(
                item.status,
                highlighted,
              )} ${
                clickable
                  ? "cursor-pointer hover:bg-[var(--bg-hover)] hover:shadow-sm"
                  : "cursor-default"
              }`}
            >
              <div className="flex items-center gap-1.5">
                <StatusMiniIcon status={item.status} />
                <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-[var(--text-primary)]">
                  {item.title}
                </span>
                {item.needsApproval && (
                  <span
                    title={labels?.approvalBadge ?? "Pending approval"}
                    className="inline-flex shrink-0 items-center rounded bg-[var(--status-approval)]/15 p-0.5 text-[var(--status-approval)]"
                  >
                    <AlertTriangle className="h-2.5 w-2.5" />
                  </span>
                )}
              </div>

              <div className="mt-1 flex items-center gap-1.5 overflow-hidden text-[10px] text-[var(--text-muted)]">
                <span className="max-w-[90px] truncate rounded bg-[var(--ds-tile)] px-1 py-px text-[9.5px] text-[var(--text-secondary)]">
                  {item.role}
                </span>
                {item.worktreeBranch && (
                  <span
                    title={item.worktreeBranch}
                    className="inline-flex max-w-[68px] shrink-0 items-center gap-0.5 truncate font-mono text-[9.5px] text-[var(--status-running)]"
                  >
                    <GitBranch className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate">{item.worktreeBranch}</span>
                  </span>
                )}
                <span className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-[9.5px] tabular-nums">
                  {(item.stepCount ?? 0) > 0 && (
                    <span className="inline-flex items-center gap-0.5">
                      <Layers className="h-2.5 w-2.5 opacity-70" />
                      {item.stepCount}
                    </span>
                  )}
                  {item.durationLabel && (
                    <span className="inline-flex items-center gap-0.5">
                      <Clock className="h-2.5 w-2.5 opacity-70" />
                      {item.durationLabel}
                    </span>
                  )}
                </span>
              </div>
            </button>
          );
        })}

        {/* Right Node: Fan-In Synthesis Barrier */}
        <article
          aria-label={barrierTitle}
          onMouseEnter={() => setHoveredId("__barrier__")}
          onMouseLeave={() => setHoveredId(null)}
          style={{
            left: layout.barrierBox.x,
            top: layout.barrierBox.y,
            width: layout.barrierBox.width,
            height: layout.barrierBox.height,
          }}
          className={`absolute flex items-center gap-2.5 rounded-xl border px-3 py-2 transition-colors ${
            counts.allSettled
              ? "border-[var(--status-success)]/45 bg-[var(--status-success)]/8"
              : "border-[var(--status-running)]/35 bg-[var(--bg-surface)]"
          }`}
        >
          <div className="relative flex h-6 w-6 shrink-0 items-center justify-center">
            {counts.allSettled ? (
              <GitMerge className="h-4 w-4 text-[var(--status-success)]" />
            ) : (
              <svg width="24" height="24" className="-rotate-90" aria-hidden="true">
                <circle
                  cx="12"
                  cy="12"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--border-subtle)"
                  strokeWidth="2.2"
                />
                <circle
                  cx="12"
                  cy="12"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--status-running)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                />
              </svg>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[11px] font-semibold text-[var(--text-primary)]">
              {barrierTitle}
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
              {barrierSub}
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}

/**
 * Interactive parent -> child -> grandchild session topology canvas for WorkersTab
 * and SessionsHubPanel, with zoom controls, live status pulses, and quick actions.
 */
export function SessionForestGraph({
  roots,
  runningSessions,
  activeSessionId,
  pendingApprovalCountBySession = {},
  onSelectSession,
  onInspectSession,
  onStopSession,
  labels,
}: {
  roots: readonly SessionTreeNode[];
  runningSessions: Record<string, boolean>;
  activeSessionId?: string | null;
  pendingApprovalCountBySession?: Record<string, number>;
  onSelectSession: (sessionId: string) => void;
  onInspectSession?: (sessionId: string) => void;
  onStopSession?: (sessionId: string) => void;
  labels?: SessionForestGraphLabels;
}) {
  const [zoom, setZoom] = useState(1);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const layout = useMemo(
    () => computeSessionForestLayout({ roots, runningSessions }),
    [roots, runningSessions],
  );

  if (roots.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-center text-xs text-[var(--text-muted)]">
        <Bot className="h-6 w-6 opacity-35" />
        <p>{labels?.emptyText ?? "No sessions to visualize."}</p>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <style>{FLOW_KEYFRAMES}</style>

      {/* Compact Floating Zoom Controls */}
      <div className="absolute right-2.5 bottom-2.5 z-20 inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 p-0.5 text-[10.5px] shadow-sm backdrop-blur-sm">
        <button
          type="button"
          title={labels?.zoomOut ?? "Zoom out"}
          aria-label={labels?.zoomOut ?? "Zoom out"}
          onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Minus className="h-3 w-3" />
        </button>
        <span className="min-w-[38px] text-center font-mono text-[10px] text-[var(--text-secondary)] tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          title={labels?.zoomIn ?? "Zoom in"}
          aria-label={labels?.zoomIn ?? "Zoom in"}
          onClick={() => setZoom((z) => Math.min(1.45, Math.round((z + 0.15) * 100) / 100))}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Plus className="h-3 w-3" />
        </button>
        <button
          type="button"
          title={labels?.zoomReset ?? "Reset zoom"}
          aria-label={labels?.zoomReset ?? "Reset zoom"}
          onClick={() => setZoom(1)}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Maximize2 className="h-3 w-3" />
        </button>
      </div>

      {/* Scrollable Graph Canvas */}
      <div className="min-h-0 flex-1 overflow-auto p-1" style={DOT_GRID_STYLE}>
        <div
          style={{
            width: Math.ceil(layout.width * zoom),
            height: Math.ceil(layout.height * zoom),
          }}
          className="relative"
        >
          <div
            style={{
              width: layout.width,
              height: layout.height,
              transform: `scale(${zoom})`,
              transformOrigin: "top left",
            }}
            className="relative"
          >
            <svg
              width={layout.width}
              height={layout.height}
              className="pointer-events-none absolute inset-0 overflow-visible"
              aria-hidden="true"
            >
              {layout.edges.map((edge) => {
                const isHighlighted =
                  hoveredId !== null && (edge.fromId === hoveredId || edge.toId === hoveredId);
                const isRunning = edge.status === "running";
                return (
                  <path
                    key={edge.id}
                    d={edge.path}
                    fill="none"
                    stroke={edgeStrokeColor(edge.status)}
                    strokeWidth={isHighlighted ? 2.2 : isRunning ? 1.8 : 1.4}
                    strokeOpacity={isHighlighted ? 0.95 : 0.72}
                    strokeDasharray={isRunning || edge.status === "cancelled" ? "5 5" : undefined}
                    style={
                      isRunning ? { animation: "agyTopologyFlow 1.1s linear infinite" } : undefined
                    }
                  />
                );
              })}
            </svg>

            {layout.placements.map(({ node, box }) => {
              const s = node.session;
              const isRunning = runningSessions[s.id] === true || s.workerStatus === "running";
              const status: TopologyNodeStatus = isRunning
                ? "running"
                : s.workerStatus === "completed"
                  ? "completed"
                  : s.workerStatus === "failed"
                    ? "failed"
                    : s.workerStatus === "cancelled"
                      ? "cancelled"
                      : "idle";
              const isActive = activeSessionId === s.id;
              const pendingCount = pendingApprovalCountBySession[s.id] ?? 0;
              const highlighted = hoveredId === s.id;

              return (
                <article
                  key={s.id}
                  aria-label={s.title}
                  onMouseEnter={() => setHoveredId(s.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    left: box.x,
                    top: box.y,
                    width: box.width,
                    height: box.height,
                  }}
                  className={`group absolute flex flex-col justify-center rounded-xl border px-2.5 py-1.5 transition-all ${
                    isActive
                      ? "border-[var(--border-strong)] bg-[var(--bg-active)] shadow-sm"
                      : `bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] ${statusBorderClass(status, highlighted)}`
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(status)}`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onInspectSession ? onInspectSession(s.id) : onSelectSession(s.id)
                      }
                      onDoubleClick={() => onSelectSession(s.id)}
                      className="min-w-0 flex-1 truncate text-left text-[11.5px] font-medium text-[var(--text-primary)]"
                      title={s.title}
                    >
                      {s.title}
                    </button>

                    {/* Hover Quick Actions */}
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                      {isRunning && onStopSession && (
                        <button
                          type="button"
                          title={labels?.stopWorker ?? "Stop"}
                          onClick={(e) => {
                            e.stopPropagation();
                            onStopSession(s.id);
                          }}
                          className="rounded p-0.5 text-[var(--status-error)] hover:bg-[var(--status-error)]/12"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                        </button>
                      )}
                      <button
                        type="button"
                        title={labels?.openChat ?? "Open session"}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectSession(s.id);
                        }}
                        className="rounded p-0.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                      >
                        <ExternalLink className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-1 flex items-center gap-1.5 overflow-hidden pl-3 text-[10px] text-[var(--text-muted)]">
                    {s.workerRole && (
                      <span className="max-w-[92px] truncate rounded bg-[var(--ds-tile)] px-1 py-px text-[9.5px] text-[var(--text-secondary)]">
                        {s.workerRole}
                      </span>
                    )}
                    {s.worktreeBranch && (
                      <span className="inline-flex max-w-[74px] shrink-0 items-center gap-0.5 truncate font-mono text-[9.5px] text-[var(--status-running)]">
                        <GitBranch className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{s.worktreeBranch}</span>
                      </span>
                    )}
                    {!s.workerRole && s.modelId && (
                      <span className="truncate text-[9.5px]">{s.modelId}</span>
                    )}
                    {pendingCount > 0 && (
                      <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--status-approval)]/15 px-1.5 py-px font-mono text-[9.5px] text-[var(--status-approval)]">
                        <AlertTriangle className="h-2.5 w-2.5" />
                        {pendingCount}
                      </span>
                    )}
                    {pendingCount === 0 && node.descendantCount > 0 && (
                      <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--ds-tile)] px-1 py-px font-mono text-[9.5px] text-[var(--text-secondary)]">
                        <Bot className="h-2.5 w-2.5 opacity-75" />
                        {node.descendantCount}
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
