import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  ExternalLink,
  GitBranch,
  Maximize2,
  Minus,
  Network,
  Plus,
  Square,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import {
  computeSessionForestLayout,
  type SessionTreeNode,
  type TopologyNodeStatus,
} from "../utils/topologyLayout.ts";
import {
  DOT_GRID_STYLE,
  edgeStrokeColor,
  FLOW_KEYFRAMES,
  statusBorderClass,
  statusDotClass,
} from "./topologyShared.tsx";

/**
 * Interactive parent -> child -> grandchild session topology canvas for Mobile,
 * featuring zoom controls, live status pulses, approval badges, stop button, and tap-to-open.
 */
export function MobileSessionForestGraph({
  roots,
  runningSessionIds,
  activeSessionId,
  pendingApprovalCountBySession = {},
  onSelectSession,
  onStopSession,
}: {
  roots: readonly SessionTreeNode[];
  runningSessionIds: ReadonlySet<string>;
  activeSessionId?: string | null;
  pendingApprovalCountBySession?: Record<string, number>;
  onSelectSession: (sessionId: string) => void;
  onStopSession?: (sessionId: string) => void;
}) {
  const [zoom, setZoom] = useState(0.95);
  const [selectedId, setSelectedId] = useState<string | null>(activeSessionId ?? null);

  const layout = useMemo(
    () => computeSessionForestLayout({ roots, runningSessionIds }),
    [roots, runningSessionIds],
  );

  if (roots.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-center text-[12.5px] text-[var(--text-muted)]">
        <Bot className="h-6 w-6 opacity-40" />
        <p className="m-0">当前会话暂无多智能体拓扑关系</p>
      </div>
    );
  }

  return (
    <div
      data-testid="mobile-session-forest-graph"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
    >
      <style>{FLOW_KEYFRAMES}</style>

      {/* Floating Zoom Controls */}
      <div className="absolute bottom-2.5 right-2.5 z-20 inline-flex items-center gap-0.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 p-0.5 text-[11px] shadow-[var(--shadow-card)] backdrop-blur-sm">
        <button
          type="button"
          aria-label="缩小拓扑图"
          onClick={() => setZoom((z) => Math.max(0.55, Math.round((z - 0.15) * 100) / 100))}
          className="rounded-[7px] p-2 text-[var(--text-secondary)] active:bg-[var(--bg-hover)] enabled:active:scale-[0.96]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-[40px] text-center font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)]">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          aria-label="放大拓扑图"
          onClick={() => setZoom((z) => Math.min(1.4, Math.round((z + 0.15) * 100) / 100))}
          className="rounded-[7px] p-2 text-[var(--text-secondary)] active:bg-[var(--bg-hover)] enabled:active:scale-[0.96]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="重置缩放"
          onClick={() => setZoom(0.95)}
          className="rounded-[7px] p-2 text-[var(--text-secondary)] active:bg-[var(--bg-hover)] enabled:active:scale-[0.96]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Scrollable Graph Canvas */}
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain p-1" style={DOT_GRID_STYLE}>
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
                  selectedId !== null && (edge.fromId === selectedId || edge.toId === selectedId);
                const isRunning = edge.status === "running";
                return (
                  <path
                    key={edge.id}
                    d={edge.path}
                    fill="none"
                    stroke={edgeStrokeColor(edge.status)}
                    strokeWidth={isHighlighted ? 2.2 : isRunning ? 1.85 : 1.45}
                    strokeOpacity={isHighlighted ? 0.95 : 0.75}
                    strokeDasharray={isRunning || edge.status === "cancelled" ? "5 5" : undefined}
                    style={
                      isRunning
                        ? { animation: "agyMobileTopologyFlow 1.1s linear infinite" }
                        : undefined
                    }
                  />
                );
              })}
            </svg>

            {layout.placements.map(({ node, box }) => {
              const s = node.session;
              const isRunning = runningSessionIds.has(s.id) || s.workerStatus === "running";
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
              const highlighted = selectedId === s.id || isActive;

              return (
                <article
                  key={s.id}
                  aria-label={s.title}
                  style={{
                    left: box.x,
                    top: box.y,
                    width: box.width,
                    height: box.height,
                  }}
                  className={`absolute flex cursor-pointer flex-col justify-center rounded-[12px] border px-2.5 py-1.5 shadow-[var(--shadow-card)] transition-[transform,border-color,box-shadow] active:scale-[0.96] ${
                    isActive
                      ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)]"
                      : `bg-[var(--bg-surface)] ${statusBorderClass(status, highlighted)}`
                  }`}
                >
                  <button
                    type="button"
                    aria-label={`打开会话 ${s.title}`}
                    onClick={() => {
                      setSelectedId(s.id);
                      onSelectSession(s.id);
                    }}
                    className="absolute inset-0 cursor-pointer rounded-[12px]"
                  />
                  <div className="flex items-center gap-1.5">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass(status)}`} />
                    <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--text-primary)]">
                      {s.title}
                    </span>
                    {isRunning && onStopSession ? (
                      <button
                        type="button"
                        aria-label={`停止 ${s.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onStopSession(s.id);
                        }}
                        className="relative z-10 rounded-md bg-[var(--status-error-soft)] p-1.5 text-[var(--status-error)] enabled:active:scale-[0.96]"
                      >
                        <Square className="h-2.5 w-2.5 fill-current" />
                      </button>
                    ) : isActive ? (
                      <span className="shrink-0 rounded-full bg-[var(--accent-brand)] px-1.5 py-px text-[9px] font-bold text-[var(--text-on-ink)]">
                        当前
                      </span>
                    ) : (
                      <ExternalLink className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                    )}
                  </div>

                  <div className="mt-1 flex items-center gap-1.5 overflow-hidden pl-3.5 text-[10px] text-[var(--text-muted)]">
                    {s.workerRole ? (
                      <span className="max-w-[88px] truncate rounded bg-[var(--bg-subtle)] px-1.5 py-px text-[9.5px] font-medium text-[var(--text-secondary)]">
                        {s.workerRole}
                      </span>
                    ) : node.depth === 0 ? (
                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-px text-[9.5px] font-medium text-[var(--text-secondary)]">
                        主会话
                      </span>
                    ) : null}
                    {s.worktreeBranch ? (
                      <span className="inline-flex max-w-[66px] shrink-0 items-center gap-0.5 truncate font-mono text-[9.5px] text-[var(--accent-brand)]">
                        <GitBranch className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{s.worktreeBranch}</span>
                      </span>
                    ) : null}
                    {pendingCount > 0 ? (
                      <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--status-warning-soft)] px-1.5 py-px font-mono text-[9.5px] font-semibold text-[var(--status-warning-fg)]">
                        <AlertTriangle className="h-2.5 w-2.5" />
                        {pendingCount}
                      </span>
                    ) : node.descendantCount > 0 ? (
                      <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--bg-subtle)] px-1.5 py-px font-mono text-[9.5px] text-[var(--text-secondary)]">
                        <Bot className="h-2.5 w-2.5 opacity-75" />
                        {node.descendantCount}
                      </span>
                    ) : null}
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

/**
 * Full-width mobile bottom sheet displaying the complete parent -> child -> grandchild
 * Session Topology Graph for the active conversation family.
 */
export function SessionTopologySheet({
  open,
  onClose,
  family,
  runningSessionIds,
  activeSessionId,
  pendingApprovalCountBySession,
  onSelectSession,
  onStopSession,
}: {
  open: boolean;
  onClose: () => void;
  family: {
    root: SessionTreeNode;
    rootSessionId: string;
    totalNodes: number;
    runningNodes: number;
    pendingApprovalNodes: number;
    isViewingChild: boolean;
  } | null;
  runningSessionIds: ReadonlySet<string>;
  activeSessionId: string | null;
  pendingApprovalCountBySession: Record<string, number>;
  onSelectSession: (sessionId: string) => void;
  onStopSession: (sessionId: string) => void;
}) {
  useEscapeToClose(Boolean(open && family), onClose);
  if (!open || !family) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭会话拓扑图"
        onClick={onClose}
        className="absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="会话拓扑图"
        className="animate-sheet-up safe-pb safe-px relative z-10 flex h-[74dvh] max-h-[640px] w-full flex-col rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pt-2.5 shadow-[var(--shadow-float)]"
      >
        {/* Drag Handle */}
        <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-[var(--border-strong)]/40" />

        {/* Sheet Header */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Network className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
              <h2 className="m-0 truncate text-[15px] font-bold text-[var(--text-primary)]">
                会话拓扑图
              </h2>
              <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--text-secondary)]">
                {family.totalNodes} 节点
              </span>
              {family.runningNodes > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-brand-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent-brand-text)]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-brand)]" />
                  {family.runningNodes} 运行中
                </span>
              ) : null}
            </div>
            <p className="m-0 mt-0.5 text-[11.5px] text-[var(--text-muted)]">
              点击任意节点即可直接切换进入对应会话查看对话与进度
            </p>
          </div>

          <button
            type="button"
            aria-label="关闭拓扑图"
            onClick={onClose}
            className="porcelain-icon-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full enabled:active:scale-[0.96]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Interactive Forest Canvas */}
        <div className="flex min-h-0 flex-1 flex-col">
          <MobileSessionForestGraph
            roots={[family.root]}
            runningSessionIds={runningSessionIds}
            activeSessionId={activeSessionId}
            pendingApprovalCountBySession={pendingApprovalCountBySession}
            onSelectSession={(sid) => {
              onSelectSession(sid);
              onClose();
            }}
            onStopSession={onStopSession}
          />
        </div>

        {/* Footer quick return to root coordinator when inspecting a child session */}
        {family.isViewingChild ? (
          <div className="mt-3 flex items-center justify-between gap-2 pb-1">
            <span className="truncate text-[11.5px] text-[var(--text-muted)]">
              当前正在查看子智能体会话
            </span>
            <button
              type="button"
              onClick={() => {
                onSelectSession(family.rootSessionId);
                onClose();
              }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent-brand-soft)] px-3 py-1.5 text-[12px] font-semibold text-[var(--accent-brand-text)] enabled:active:scale-[0.96]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回主会话</span>
            </button>
          </div>
        ) : (
          <div className="h-2 shrink-0" />
        )}
      </div>
    </div>
  );
}
