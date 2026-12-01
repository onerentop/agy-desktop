import type { Session } from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  GitBranch,
  GitMerge,
  List,
  Loader2,
  Maximize2,
  Minus,
  Network,
  Plus,
  Square,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import {
  assignChildSessionsToDelegations,
  computeDelegationFlowLayout,
  computeSessionForestLayout,
  expandDelegationTools,
  formatDurationCompact,
  mergeTimeIntervalsMs,
  type MobileToolEntry,
  parseMobileDelegation,
  resolveEffectiveSubagentStatus,
  type SessionTreeNode,
  type TopologyEdge,
  type TopologyNodeStatus,
  type TopologyWorkerItem,
} from "../utils/topologyLayout.ts";
import { showToast } from "./ToastHost.tsx";

const FLOW_KEYFRAMES = `
@keyframes agyMobileTopologyFlow {
  from { stroke-dashoffset: 24; }
  to { stroke-dashoffset: 0; }
}
`;

const DOT_GRID_STYLE = {
  backgroundImage:
    "radial-gradient(color-mix(in srgb, var(--border-strong) 45%, transparent) 1px, transparent 1px)",
  backgroundSize: "15px 15px",
} as const;

function edgeStrokeColor(status: TopologyEdge["status"]): string {
  if (status === "running") return "var(--accent-brand)";
  if (status === "completed") return "var(--status-success)";
  if (status === "failed") return "var(--status-error)";
  if (status === "waiting") return "var(--border-strong)";
  return "var(--text-muted)";
}

function statusDotClass(status: TopologyNodeStatus): string {
  if (status === "running") return "animate-pulse bg-[var(--accent-brand)]";
  if (status === "completed") return "bg-[var(--status-success)]";
  if (status === "failed") return "bg-[var(--status-error)]";
  if (status === "cancelled") return "bg-[var(--text-muted)]/60";
  return "bg-[var(--text-muted)]/45";
}

function statusBorderClass(status: TopologyNodeStatus, highlighted: boolean): string {
  if (highlighted) return "border-[var(--accent-brand)] ring-2 ring-[var(--accent-brand-soft)]";
  if (status === "running") return "border-[var(--border-accent)]";
  if (status === "failed") return "border-[var(--status-error-border)]";
  if (status === "completed") return "border-[var(--status-success-border)]";
  return "border-[var(--border-subtle)]";
}

function StatusMiniIcon({ status }: { status: TopologyNodeStatus }) {
  if (status === "running") {
    return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-brand)]" />;
  }
  if (status === "completed") {
    return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />;
  }
  if (status === "failed") {
    return <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />;
  }
  return <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />;
}

/**
 * Interactive inline Fan-Out -> Parallel/Nested Subagents -> Fan-In Synthesis Barrier graph.
 * Touch-friendly horizontal scroll canvas with crisp HTML node cards overlaid on smooth SVG Bezier paths.
 */
export function MobileDelegationFlowGraph({
  workers,
  parentTitle,
  onSelectWorker,
}: {
  workers: readonly TopologyWorkerItem[];
  parentTitle?: string;
  onSelectWorker?: (worker: TopologyWorkerItem) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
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

  const resolvedParentTitle = parentTitle || "主协调器";
  const resolvedParentSub = `${workers.length} 条分支`;
  const barrierTitle = counts.allSettled
    ? counts.failed > 0
      ? "已汇合 · 含异常"
      : "全部就绪 · 已汇总"
    : "等待子智能体返回";
  const barrierSub = `已返回 ${counts.settled}/${counts.total}`;

  return (
    <div
      data-testid="mobile-delegation-topology-graph"
      className="relative w-full overflow-x-auto bg-[var(--bg-canvas)]/70"
      style={DOT_GRID_STYLE}
    >
      <style>{FLOW_KEYFRAMES}</style>
      <div className="relative mx-auto" style={{ width: layout.width, height: layout.height }}>
        <svg
          width={layout.width}
          height={layout.height}
          className="pointer-events-none absolute inset-0 overflow-visible"
          aria-hidden="true"
        >
          {layout.edges.map((edge) => {
            const isHighlighted =
              selectedId !== null && (edge.fromId === selectedId || edge.toId === selectedId);
            const isAnimated = edge.status === "running";
            const isDashed =
              edge.status === "running" || edge.status === "waiting" || edge.status === "cancelled";
            return (
              <path
                key={edge.id}
                d={edge.path}
                fill="none"
                stroke={edgeStrokeColor(edge.status)}
                strokeWidth={isHighlighted ? 2.2 : isAnimated ? 1.85 : 1.45}
                strokeOpacity={isHighlighted ? 0.95 : edge.status === "waiting" ? 0.45 : 0.78}
                strokeDasharray={isDashed ? "5 5" : undefined}
                style={
                  isAnimated
                    ? { animation: "agyMobileTopologyFlow 1.1s linear infinite" }
                    : undefined
                }
              />
            );
          })}
        </svg>

        {/* Left Node: Parent Coordinator */}
        <article
          aria-label={resolvedParentTitle}
          onClick={() => setSelectedId((prev) => (prev === "__parent__" ? null : "__parent__"))}
          style={{
            left: layout.parentBox.x,
            top: layout.parentBox.y,
            width: layout.parentBox.width,
            height: layout.parentBox.height,
          }}
          className="absolute flex flex-col justify-center rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 shadow-[var(--shadow-card)]"
        >
          <div className="flex items-center gap-1.5">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                counts.running > 0
                  ? "animate-pulse bg-[var(--accent-brand)]"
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
          const highlighted = selectedId === item.id;
          const clickable = Boolean(onSelectWorker && item.childSessionId);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSelectedId(item.id);
                if (clickable) onSelectWorker?.(item);
              }}
              style={{ left: x, top: y, width, height }}
              className={`absolute flex flex-col justify-center rounded-[12px] border bg-[var(--bg-surface)] px-2.5 py-1.5 text-left shadow-[var(--shadow-card)] transition active:scale-[0.98] ${statusBorderClass(
                item.status,
                highlighted,
              )} ${clickable ? "cursor-pointer" : "cursor-default"}`}
            >
              <div className="flex items-center gap-1.5">
                <StatusMiniIcon status={item.status} />
                <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
                  {item.title}
                </span>
                {item.needsApproval ? (
                  <span
                    title="待审批"
                    className="inline-flex shrink-0 items-center rounded bg-[var(--status-warning-soft)] p-0.5 text-[var(--status-warning)]"
                  >
                    <AlertTriangle className="h-2.5 w-2.5" />
                  </span>
                ) : clickable ? (
                  <ExternalLink className="h-2.5 w-2.5 shrink-0 text-[var(--text-muted)]" />
                ) : null}
              </div>

              <div className="mt-1 flex items-center gap-1.5 overflow-hidden text-[10px] text-[var(--text-muted)]">
                <span className="max-w-[92px] truncate rounded bg-[var(--bg-subtle)] px-1.5 py-px text-[9.5px] font-medium text-[var(--text-secondary)]">
                  {item.role}
                </span>
                {item.worktreeBranch ? (
                  <span
                    title={item.worktreeBranch}
                    className="inline-flex max-w-[60px] shrink-0 items-center gap-0.5 truncate font-mono text-[9.5px] text-[var(--accent-brand)]"
                  >
                    <GitBranch className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate">{item.worktreeBranch}</span>
                  </span>
                ) : null}
                {item.durationLabel ? (
                  <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 font-mono text-[9.5px] tabular-nums">
                    <Clock className="h-2.5 w-2.5 opacity-70" />
                    {item.durationLabel}
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}

        {/* Right Node: Fan-In Synthesis Barrier */}
        <article
          aria-label={barrierTitle}
          onClick={() => setSelectedId((prev) => (prev === "__barrier__" ? null : "__barrier__"))}
          style={{
            left: layout.barrierBox.x,
            top: layout.barrierBox.y,
            width: layout.barrierBox.width,
            height: layout.barrierBox.height,
          }}
          className={`absolute flex items-center gap-2 rounded-[12px] border px-2.5 py-2 shadow-[var(--shadow-card)] transition-colors ${
            counts.allSettled
              ? counts.failed > 0
                ? "border-[var(--status-error-border)] bg-[var(--status-error-soft)]"
                : "border-[var(--status-success-border)] bg-[var(--status-success-soft)]"
              : "border-[var(--border-accent)] bg-[var(--bg-surface)]"
          }`}
        >
          <div className="relative flex h-6 w-6 shrink-0 items-center justify-center">
            {counts.allSettled ? (
              <GitMerge
                className={`h-4 w-4 ${
                  counts.failed > 0 ? "text-[var(--status-error)]" : "text-[var(--status-success)]"
                }`}
              />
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
                  stroke="var(--accent-brand)"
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
            <div className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
              {barrierSub}
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}

/**
 * Inline delegation group card for Mobile chat turns (aligned with Desktop's SubagentGroupCard).
 * Supports instant Graph / List view switching, live duration timer, stop action, and jump-to-child.
 */
export function MobileSubagentGroupCard({
  tools,
  onSelectSession,
}: {
  tools: MobileToolEntry[];
  onSelectSession?: (sessionId: string) => void;
}) {
  const sessions = useMobileStore((s) => s.sessions);
  const models = useMobileStore((s) => s.models);
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const transcriptRunning = useMobileStore((s) => s.transcript.isRunning);
  const approvals = useMobileStore((s) => s.approvals);
  const cancelTurn = useMobileStore((s) => s.cancelTurn);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [open, setOpen] = useState(true);
  const [expandedRowIds, setExpandedRowIds] = useState<Record<string, boolean>>({});
  const [stoppingId, setStoppingId] = useState<string | null>(null);

  const expandedTools = useMemo(() => expandDelegationTools(tools), [tools]);
  const [viewMode, setViewMode] = useState<"graph" | "list">("graph");

  const runningSessionIds = useMemo(() => {
    const set = new Set<string>();
    if (activeSessionId && transcriptRunning) set.add(activeSessionId);
    for (const s of sessions) {
      if (s.workerStatus === "running") set.add(s.id);
    }
    return set;
  }, [sessions, activeSessionId, transcriptRunning]);

  const pendingApprovalCountBySession = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of approvals.permissions) {
      map[p.sessionId] = (map[p.sessionId] ?? 0) + 1;
    }
    for (const a of approvals.asks) {
      map[a.sessionId] = (map[a.sessionId] ?? 0) + 1;
    }
    for (const pl of approvals.plans) {
      if (pl.status === "pending") {
        map[pl.sessionId] = (map[pl.sessionId] ?? 0) + 1;
      }
    }
    return map;
  }, [approvals.permissions, approvals.asks, approvals.plans]);

  const assignedByToolId = useMemo(
    () =>
      assignChildSessionsToDelegations(
        expandedTools,
        sessions,
        activeSessionId,
        runningSessionIds,
      ),
    [expandedTools, sessions, activeSessionId, runningSessionIds],
  );

  const activeParentTitle = useMemo(() => {
    const active = activeSessionId ? sessions.find((s) => s.id === activeSessionId) : null;
    return active?.title || "主会话";
  }, [sessions, activeSessionId]);

  const { stats, topologyWorkers } = useMemo(() => {
    const childrenByParent = new Map<string, Session[]>();
    for (const s of sessions) {
      if (s.parentSessionId && !s.isScheduled) {
        const list = childrenByParent.get(s.parentSessionId);
        if (list) list.push(s);
        else childrenByParent.set(s.parentSessionId, [s]);
      }
    }

    const buildNestedChildren = (parentId: string, visited: Set<string>): TopologyWorkerItem[] => {
      const kids = childrenByParent.get(parentId) ?? [];
      const out: TopologyWorkerItem[] = [];
      for (const kid of kids) {
        if (visited.has(kid.id)) continue;
        visited.add(kid.id);
        const kidRunning = runningSessionIds.has(kid.id) || kid.workerStatus === "running";
        const kidStatus: TopologyNodeStatus = kidRunning
          ? "running"
          : kid.workerStatus === "completed"
            ? "completed"
            : kid.workerStatus === "failed"
              ? "failed"
              : kid.workerStatus === "cancelled"
                ? "cancelled"
                : "idle";
        const kidDurMs = kidRunning
          ? Math.max(0, nowMs - kid.createdAt)
          : Math.max(0, kid.updatedAt - kid.createdAt);
        const kidModel = kid.modelId
          ? (models.find((m) => m.id === kid.modelId)?.name ?? kid.modelId)
          : null;
        out.push({
          id: kid.id,
          childSessionId: kid.id,
          title: kid.title,
          role: kid.workerRole ?? "子智能体",
          modelLabel: kidModel,
          status: kidStatus,
          durationLabel: kidDurMs > 0 ? formatDurationCompact(kidDurMs) : null,
          worktreeBranch: kid.worktreeBranch,
          needsApproval: (pendingApprovalCountBySession[kid.id] ?? 0) > 0,
          summary: kid.workerSummary ?? null,
          task: kid.workerTask ?? null,
          children: buildNestedChildren(kid.id, visited),
        });
      }
      return out;
    };

    let runningCount = 0;
    let completedCount = 0;
    let failedCount = 0;
    let cancelledCount = 0;
    const intervals: Array<[number, number]> = [];
    let fallbackDurationMs = 0;
    const nodes: TopologyWorkerItem[] = [];

    for (const tool of expandedTools) {
      const assigned = assignedByToolId.get(tool.toolCallId);
      const parsed = assigned?.parsed ?? parseMobileDelegation(tool);
      const childSession = assigned?.childSession ?? null;
      const childId = parsed.childSessionId ?? childSession?.id ?? null;
      const childRunning = childId ? runningSessionIds.has(childId) : false;
      const status = resolveEffectiveSubagentStatus({
        toolStatus: tool.status,
        parsed,
        childSession,
        childRunning,
      });

      if (status === "running") runningCount += 1;
      else if (status === "completed") completedCount += 1;
      else if (status === "failed") failedCount += 1;
      else if (status === "cancelled") cancelledCount += 1;

      const start = parsed.startedAt ?? childSession?.createdAt ?? null;
      const end =
        status === "running"
          ? nowMs
          : (parsed.finishedAt ??
            (start && parsed.durationMs ? start + parsed.durationMs : null) ??
            (childSession && childSession.updatedAt > childSession.createdAt
              ? childSession.updatedAt
              : null));
      const itemDurMs =
        start && end && end > start ? end - start : (parsed.durationMs ?? 0);
      if (start && end && end > start) {
        intervals.push([start, end]);
      } else {
        fallbackDurationMs = Math.max(fallbackDurationMs, itemDurMs);
      }

      const resolvedModelId = parsed.modelId ?? childSession?.modelId ?? null;
      const modelLabel = resolvedModelId
        ? (models.find((m) => m.id === resolvedModelId)?.name ?? resolvedModelId)
        : null;
      const needsApproval = childId ? (pendingApprovalCountBySession[childId] ?? 0) > 0 : false;
      const nestedChildren = childId ? buildNestedChildren(childId, new Set([childId])) : [];

      nodes.push({
        id: tool.toolCallId,
        childSessionId: childId,
        title: parsed.title,
        role: parsed.subagentName ?? parsed.role ?? parsed.subagentSlug ?? "Subagent",
        modelLabel,
        status,
        durationLabel: itemDurMs > 0 ? formatDurationCompact(itemDurMs) : null,
        worktreeBranch: childSession?.worktreeBranch ?? null,
        needsApproval,
        summary: childSession?.workerSummary ?? parsed.summary ?? null,
        error: parsed.error ?? null,
        task: parsed.task || childSession?.workerTask || null,
        children: nestedChildren,
      });
    }

    const wallDurationMs =
      intervals.length > 0 ? mergeTimeIntervalsMs(intervals) : fallbackDurationMs;

    return {
      stats: {
        total: expandedTools.length,
        runningCount,
        completedCount,
        failedCount,
        cancelledCount,
        wallDurationMs,
      },
      topologyWorkers: nodes,
    };
  }, [
    expandedTools,
    assignedByToolId,
    sessions,
    models,
    runningSessionIds,
    pendingApprovalCountBySession,
    nowMs,
  ]);

  useEffect(() => {
    if (stats.runningCount === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [stats.runningCount]);

  if (expandedTools.length === 0) return null;

  const allCancelled =
    stats.runningCount === 0 &&
    stats.failedCount === 0 &&
    stats.completedCount === 0 &&
    stats.cancelledCount > 0;

  const headerText =
    stats.runningCount > 0
      ? `并行执行中 (${stats.runningCount}/${stats.total})`
      : stats.failedCount > 0
        ? `子任务含异常 (${stats.failedCount}/${stats.total})`
        : allCancelled
          ? `已取消 (${stats.cancelledCount}/${stats.total})`
          : stats.total > 1
            ? `已完成 ${stats.completedCount}/${stats.total} 个子任务`
            : `子智能体 · ${topologyWorkers[0]?.title ?? "已完成"}`;

  const handleStopWorker = async (childSessionId: string) => {
    if (stoppingId) return;
    setStoppingId(childSessionId);
    try {
      await cancelTurn(childSessionId);
      showToast("已发送停止子智能体信号", "default");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setStoppingId(null);
    }
  };

  return (
    <div
      data-testid="mobile-subagent-group-card"
      className="my-1 overflow-hidden rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)]"
    >
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-2 bg-[var(--bg-subtle)]/75 px-3 py-2 text-[12px]">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          {stats.runningCount > 0 ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-brand)]" />
          ) : stats.failedCount > 0 ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
          ) : allCancelled ? (
            <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
          )}
          <span className="truncate font-semibold text-[var(--text-primary)]">{headerText}</span>
          {stats.wallDurationMs > 0 ? (
            <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
              · {formatDurationCompact(stats.wallDurationMs)}
            </span>
          ) : null}
        </button>

        {/* Inline Graph / List Toggle + Collapse */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="inline-flex items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => {
                setViewMode("graph");
                setOpen(true);
              }}
              aria-label="切换拓扑视图"
              className={`inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 transition ${
                viewMode === "graph"
                  ? "bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand-text)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              <Network className="h-3 w-3" />
              <span>拓扑</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode("list");
                setOpen(true);
              }}
              aria-label="切换列表视图"
              className={`inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 transition ${
                viewMode === "list"
                  ? "bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand-text)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              <List className="h-3 w-3" />
              <span>列表</span>
            </button>
          </div>

          <button
            type="button"
            aria-label={open ? "收起委派卡片" : "展开委派卡片"}
            onClick={() => setOpen((v) => !v)}
            className="rounded p-0.5 text-[var(--text-muted)]"
          >
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Body: Interactive Topology Graph or Compact List */}
      {open ? (
        viewMode === "graph" ? (
          <div className="border-t border-[var(--border-hairline)]">
            <MobileDelegationFlowGraph
              workers={topologyWorkers}
              parentTitle={activeParentTitle}
              onSelectWorker={(worker) => {
                if (worker.childSessionId && onSelectSession) {
                  onSelectSession(worker.childSessionId);
                }
              }}
            />
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
            {topologyWorkers.map((worker) => {
              const rowExpanded = Boolean(expandedRowIds[worker.id]);
              const hasDetail = Boolean(worker.summary || worker.error || worker.task);
              return (
                <div key={worker.id} className="px-3 py-2 text-[12px]">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        hasDetail &&
                        setExpandedRowIds((prev) => ({
                          ...prev,
                          [worker.id]: !prev[worker.id],
                        }))
                      }
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      <StatusMiniIcon status={worker.status} />
                      <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                        {worker.role}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">
                        {worker.title}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {worker.durationLabel ? (
                        <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                          {worker.durationLabel}
                        </span>
                      ) : null}
                      {worker.needsApproval ? (
                        <span className="rounded-full bg-[var(--status-warning-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-warning-fg)]">
                          待审批
                        </span>
                      ) : null}
                      {worker.status === "running" && worker.childSessionId ? (
                        <button
                          type="button"
                          disabled={stoppingId === worker.childSessionId}
                          aria-label="停止子智能体"
                          onClick={() => void handleStopWorker(worker.childSessionId!)}
                          className="rounded-md bg-[var(--status-error-soft)] p-1 text-[var(--status-error)] active:scale-95 disabled:opacity-40"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                        </button>
                      ) : null}
                      {worker.childSessionId && onSelectSession ? (
                        <button
                          type="button"
                          aria-label={`进入子会话 ${worker.title}`}
                          onClick={() => onSelectSession(worker.childSessionId!)}
                          className="inline-flex items-center gap-0.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] active:scale-95"
                        >
                          <span>进入</span>
                          <ExternalLink className="h-2.5 w-2.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {rowExpanded && hasDetail ? (
                    <div className="mt-2 space-y-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                      {worker.error ? (
                        <div className="whitespace-pre-wrap text-[var(--status-error-fg)]">
                          {worker.error}
                        </div>
                      ) : null}
                      {worker.summary ? (
                        <div className="max-h-36 overflow-y-auto whitespace-pre-wrap text-[var(--text-primary)]">
                          {worker.summary}
                        </div>
                      ) : worker.task ? (
                        <div className="max-h-28 overflow-y-auto whitespace-pre-wrap">
                          {worker.task}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )
      ) : null}
    </div>
  );
}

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
          className="rounded-[7px] p-1.5 text-[var(--text-secondary)] active:bg-[var(--bg-hover)]"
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
          className="rounded-[7px] p-1.5 text-[var(--text-secondary)] active:bg-[var(--bg-hover)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="重置缩放"
          onClick={() => setZoom(0.95)}
          className="rounded-[7px] p-1.5 text-[var(--text-secondary)] active:bg-[var(--bg-hover)]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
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
                  onClick={() => {
                    setSelectedId(s.id);
                    onSelectSession(s.id);
                  }}
                  style={{
                    left: box.x,
                    top: box.y,
                    width: box.width,
                    height: box.height,
                  }}
                  className={`absolute flex cursor-pointer flex-col justify-center rounded-[12px] border px-2.5 py-1.5 shadow-[var(--shadow-card)] transition active:scale-[0.98] ${
                    isActive
                      ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)]"
                      : `bg-[var(--bg-surface)] ${statusBorderClass(status, highlighted)}`
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass(status)}`}
                    />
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
                        className="rounded-md bg-[var(--status-error-soft)] p-1 text-[var(--status-error)] active:scale-95"
                      >
                        <Square className="h-2.5 w-2.5 fill-current" />
                      </button>
                    ) : isActive ? (
                      <span className="shrink-0 rounded-full bg-[var(--accent-brand)] px-1.5 py-px text-[9px] font-bold text-white">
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
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="会话拓扑图"
        onClick={(e) => e.stopPropagation()}
        className="safe-pb flex h-[74vh] max-h-[640px] w-full flex-col rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pt-2.5 shadow-[var(--shadow-float)]"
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
            className="porcelain-icon-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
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
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent-brand-soft)] px-3 py-1.5 text-[12px] font-semibold text-[var(--accent-brand-text)] active:scale-95"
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
