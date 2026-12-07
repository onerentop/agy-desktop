import type {
  WorkflowEdge,
  WorkflowEdgeCondition,
  WorkflowEdgeRelation,
  WorkflowNode,
  WorkflowNodeRunState,
  WorkflowNodeRunStatus,
  WorkflowRunRecord,
} from "@agy-desktop/shared";
import {
  Bot,
  ChevronDown,
  ChevronRight,
  Clock,
  GitBranch,
  History,
  Link2,
  MessageSquare,
  Trash2,
  X,
} from "lucide-react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { formatDurationCompact } from "../../lib/contextUsageMetrics.ts";
import { WorkflowRunTimeline } from "./WorkflowRunTimeline.tsx";

export const NODE_W = 224;
export const NODE_H = 124;
export const MIN_W = 1100;
export const MIN_H = 640;

const RELATIONS: ReadonlyArray<{ value: WorkflowEdgeRelation; zh: string; en: string }> = [
  { value: "handoff", zh: "串联交接", en: "Handoff" },
  { value: "broadcast", zh: "并行分发", en: "Broadcast" },
  { value: "merge", zh: "汇聚归并", en: "Merge" },
  { value: "review_loop", zh: "互审回路", en: "Review Loop" },
];

const CONDITIONS: ReadonlyArray<{ value: WorkflowEdgeCondition; zh: string; en: string }> = [
  { value: "on_success", zh: "成功时", en: "On Success" },
  { value: "on_failure", zh: "失败时", en: "On Failure" },
  { value: "always", zh: "总是", en: "Always" },
];

const MARKERS: ReadonlyArray<{ id: string; fill: string }> = [
  { id: "wf-arrow-default", fill: "var(--border-strong)" },
  { id: "wf-arrow-selected", fill: "var(--status-info)" },
  { id: "wf-arrow-running", fill: "var(--status-running)" },
  { id: "wf-arrow-review", fill: "var(--status-approval)" },
  { id: "wf-arrow-failure", fill: "var(--status-error)" },
  { id: "wf-arrow-always", fill: "var(--status-warning)" },
];

function relationLabel(rel: WorkflowEdgeRelation, isZh: boolean): string {
  for (const r of RELATIONS) {
    if (r.value === rel) return isZh ? r.zh : r.en;
  }
  return rel;
}

function nodeStatusMeta(status: WorkflowNodeRunStatus, isZh: boolean) {
  switch (status) {
    case "queued":
      return {
        label: isZh ? "排队中" : "Queued",
        dot: "bg-[var(--status-warning)]",
        badge: "bg-[var(--status-warning-soft)] text-[var(--status-warning)]",
      };
    case "running":
      return {
        label: isZh ? "运行中" : "Running",
        dot: "bg-[var(--status-running)] animate-pulse",
        badge: "bg-[var(--status-running-soft)] text-[var(--status-running)]",
      };
    case "completed":
      return {
        label: isZh ? "已完成" : "Completed",
        dot: "bg-[var(--status-success)]",
        badge: "bg-[var(--status-success-soft)] text-[var(--status-success)]",
      };
    case "failed":
      return {
        label: isZh ? "失败" : "Failed",
        dot: "bg-[var(--status-error)]",
        badge: "bg-[var(--status-error-soft)] text-[var(--status-error)]",
      };
    case "stopped":
      return {
        label: isZh ? "已停止" : "Stopped",
        dot: "bg-[var(--text-secondary)]",
        badge: "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
      };
    default:
      return {
        label: isZh ? "空闲" : "Idle",
        dot: "bg-[var(--text-muted)]",
        badge: "bg-[var(--bg-hover)] text-[var(--text-muted)]",
      };
  }
}

function runStatusMeta(status: WorkflowRunRecord["status"], isZh: boolean) {
  switch (status) {
    case "running":
      return {
        label: isZh ? "运行中" : "Running",
        cls: "bg-[var(--status-running-soft)] text-[var(--status-running)]",
      };
    case "completed":
      return {
        label: isZh ? "已完成" : "Completed",
        cls: "bg-[var(--status-success-soft)] text-[var(--status-success)]",
      };
    case "failed":
      return {
        label: isZh ? "失败" : "Failed",
        cls: "bg-[var(--status-error-soft)] text-[var(--status-error)]",
      };
    case "stopped":
      return {
        label: isZh ? "已停止" : "Stopped",
        cls: "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
      };
  }
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatElapsed(start: number | null, end: number | null): string {
  return start ? formatDurationCompact(Math.max(0, (end ?? Date.now()) - start)) : "—";
}

function bezierEdge(src: WorkflowNode, tgt: WorkflowNode, curved: boolean) {
  const sx = src.x + NODE_W / 2;
  const sy = src.y + NODE_H / 2;
  const tx = tgt.x + NODE_W / 2;
  const ty = tgt.y + NODE_H / 2;
  const dx = tx - sx;
  const dy = ty - sy;
  const c = curved ? 36 : 0;
  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;
  let c1x: number;
  let c1y: number;
  let c2x: number;
  let c2y: number;

  if (Math.abs(dx) >= Math.abs(dy) * 0.7) {
    const fwd = dx >= 0;
    x1 = fwd ? src.x + NODE_W : src.x;
    y1 = sy + (fwd ? -c * 0.35 : c * 0.35);
    x2 = fwd ? tgt.x : tgt.x + NODE_W;
    y2 = ty + (fwd ? -c * 0.35 : c * 0.35);
    const span = Math.max(72, Math.abs(x2 - x1) * 0.45);
    c1x = x1 + (fwd ? span : -span);
    c1y = y1 + (fwd ? -c : c);
    c2x = x2 + (fwd ? -span : span);
    c2y = y2 + (fwd ? -c : c);
  } else {
    const down = dy >= 0;
    x1 = sx + (down ? -c * 0.35 : c * 0.35);
    y1 = down ? src.y + NODE_H : src.y;
    x2 = tx + (down ? -c * 0.35 : c * 0.35);
    y2 = down ? tgt.y : tgt.y + NODE_H;
    const span = Math.max(64, Math.abs(y2 - y1) * 0.45);
    c1x = x1 + (down ? -c : c);
    c1y = y1 + (down ? span : -span);
    c2x = x2 + (down ? -c : c);
    c2y = y2 + (down ? -span : span);
  }

  return {
    path: `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`,
    lx: 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2,
    ly: 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2,
  };
}

export function autoLayout(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  mode: "horizontal" | "vertical" | "ring",
): WorkflowNode[] {
  if (nodes.length === 0) return nodes;
  if (mode === "ring") {
    const r = Math.max(180, Math.min(340, nodes.length * 52));
    return nodes.map((n, i) => {
      const a = (2 * Math.PI * i) / nodes.length - Math.PI / 2;
      return {
        ...n,
        x: Math.max(24, Math.round(r + 120 + r * Math.cos(a) - NODE_W / 2)),
        y: Math.max(24, Math.round(r + 90 + r * Math.sin(a) - NODE_H / 2)),
      };
    });
  }

  const inDeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    inDeg.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    if (!byId.has(e.sourceId) || !byId.has(e.targetId) || e.sourceId === e.targetId) continue;
    adj.get(e.sourceId)?.push(e.targetId);
    inDeg.set(e.targetId, (inDeg.get(e.targetId) ?? 0) + 1);
  }

  const layers: WorkflowNode[][] = [];
  const seen = new Set<string>();
  let queue = nodes.filter((n) => (inDeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  while (queue.length > 0) {
    const layer: WorkflowNode[] = [];
    const next: string[] = [];
    for (const id of queue) {
      if (seen.has(id)) continue;
      seen.add(id);
      const n = byId.get(id);
      if (n) layer.push(n);
      for (const t of adj.get(id) ?? []) {
        const d = (inDeg.get(t) ?? 1) - 1;
        inDeg.set(t, d);
        if (d <= 0 && !seen.has(t)) next.push(t);
      }
    }
    if (layer.length > 0) layers.push(layer);
    queue = next;
  }
  const rest = nodes.filter((n) => !seen.has(n.id));
  if (rest.length > 0) layers.push(rest);

  const pos = new Map<string, { x: number; y: number }>();
  layers.forEach((layer, li) => {
    if (mode === "horizontal") {
      const startY = Math.max(
        48,
        Math.round((500 - (layer.length * NODE_H + (layer.length - 1) * 44)) / 2),
      );
      for (let ri = 0; ri < layer.length; ri += 1) {
        const n = layer[ri];
        if (n) pos.set(n.id, { x: 64 + li * (NODE_W + 96), y: startY + ri * (NODE_H + 44) });
      }
    } else {
      const startX = Math.max(
        48,
        Math.round((860 - (layer.length * NODE_W + (layer.length - 1) * 56)) / 2),
      );
      for (let ci = 0; ci < layer.length; ci += 1) {
        const n = layer[ci];
        if (n) pos.set(n.id, { x: startX + ci * (NODE_W + 56), y: 48 + li * (NODE_H + 84) });
      }
    }
  });
  return nodes.map((n) => {
    const p = pos.get(n.id);
    return p ? { ...n, x: p.x, y: p.y } : n;
  });
}

export function WorkflowEdgeLayer(props: {
  width: number;
  height: number;
  edges: WorkflowEdge[];
  nodeMap: Map<string, WorkflowNode>;
  selectedEdgeId: string | null;
  nodeStates: Record<string, WorkflowNodeRunState>;
  isRunning: boolean;
  isZh: boolean;
  onSelectEdge: (id: string) => void;
}) {
  const {
    width,
    height,
    edges,
    nodeMap,
    selectedEdgeId,
    nodeStates,
    isRunning,
    isZh,
    onSelectEdge,
  } = props;
  return (
    <svg
      width={width}
      height={height}
      className="pointer-events-none absolute inset-0 overflow-visible"
    >
      <title>{isZh ? "工作流有向连线层" : "Workflow directed edges"}</title>
      <defs>
        {MARKERS.map((m) => (
          <marker
            key={m.id}
            id={m.id}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill={m.fill} />
          </marker>
        ))}
      </defs>
      {edges.map((edge) => {
        const src = nodeMap.get(edge.sourceId);
        const tgt = nodeMap.get(edge.targetId);
        if (!src || !tgt) return null;
        const hasRev = edges.some(
          (o) => o.sourceId === edge.targetId && o.targetId === edge.sourceId,
        );
        const { path, lx, ly } = bezierEdge(src, tgt, hasRev || edge.relation === "review_loop");
        const sel = selectedEdgeId === edge.id;
        const sSt = nodeStates[src.id]?.status;
        const tSt = nodeStates[tgt.id]?.status;
        const flowing =
          isRunning &&
          (sSt === "running" || tSt === "running" || (sSt === "completed" && tSt === "queued"));
        const cond: WorkflowEdgeCondition = edge.condition ?? "on_success";
        const retries = edge.maxRetries ?? 0;
        const stroke = sel
          ? "var(--status-info)"
          : flowing
            ? "var(--status-running)"
            : cond === "on_failure"
              ? "var(--status-error)"
              : cond === "always"
                ? "var(--status-warning)"
                : edge.relation === "review_loop"
                  ? "var(--status-approval)"
                  : "var(--border-strong)";
        const marker = sel
          ? "url(#wf-arrow-selected)"
          : flowing
            ? "url(#wf-arrow-running)"
            : cond === "on_failure"
              ? "url(#wf-arrow-failure)"
              : cond === "always"
                ? "url(#wf-arrow-always)"
                : edge.relation === "review_loop"
                  ? "url(#wf-arrow-review)"
                  : "url(#wf-arrow-default)";
        const relText = relationLabel(edge.relation, isZh);
        const parts: string[] = [
          edge.relation === "review_loop" ? `${relText} ×${edge.maxRounds}` : relText,
        ];
        if (cond === "on_failure") parts.push(isZh ? "失败" : "fail");
        else if (cond === "always") parts.push(isZh ? "总是" : "always");
        if (retries > 0) parts.push(`R${retries}`);
        const pill = parts.join(" · ");
        const pillW = Math.max(88, Math.min(180, pill.length * 9 + 24));
        return (
          // biome-ignore lint/a11y/useSemanticElements: SVG group represents selectable directed edge
          <g
            key={edge.id}
            role="button"
            tabIndex={0}
            aria-label={`${src.label} -> ${tgt.label}: ${pill}`}
            className="pointer-events-auto cursor-pointer outline-none"
            onClick={(e) => {
              e.stopPropagation();
              onSelectEdge(edge.id);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelectEdge(edge.id);
              }
            }}
          >
            <path d={path} fill="none" stroke="transparent" strokeWidth={16} />
            <path
              d={path}
              fill="none"
              stroke={stroke}
              strokeWidth={sel || flowing ? 2.5 : 1.75}
              strokeDasharray={
                flowing
                  ? "6 6"
                  : edge.relation === "review_loop" || cond === "on_failure"
                    ? "5 4"
                    : undefined
              }
              markerEnd={marker}
              className={flowing ? "agy-wf-flowing" : undefined}
            />
            <g transform={`translate(${lx}, ${ly})`}>
              <rect
                x={-pillW / 2}
                y={-11}
                width={pillW}
                height={22}
                rx={11}
                fill="var(--bg-surface)"
                stroke={stroke}
                strokeWidth={sel ? 1.5 : 1}
              />
              <text
                textAnchor="middle"
                dominantBaseline="central"
                fill={
                  sel
                    ? "var(--status-info)"
                    : cond === "on_failure"
                      ? "var(--status-error)"
                      : "var(--text-secondary)"
                }
                fontSize={10.5}
                fontWeight={500}
              >
                {pill}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

export function WorkflowNodeCard(props: {
  node: WorkflowNode;
  runState: WorkflowNodeRunState | undefined;
  connectingFromId: string | null;
  isZh: boolean;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>, node: WorkflowNode) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLDivElement>, node: WorkflowNode) => void;
  onRemove: (id: string) => void;
  onStartConnect: (id: string) => void;
  onFinishConnect: (sourceId: string, targetId: string) => void;
}) {
  const {
    node,
    runState,
    connectingFromId,
    isZh,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onRemove,
    onStartConnect,
    onFinishConnect,
  } = props;
  const status: WorkflowNodeRunStatus = runState?.status ?? "idle";
  const meta = nodeStatusMeta(status, isZh);
  const isSrc = connectingFromId === node.id;
  const isCand = connectingFromId !== null && connectingFromId !== node.id;
  const borderCls = isSrc
    ? "border-[var(--status-info)] ring-2 ring-[var(--status-info-soft)]"
    : isCand
      ? "border-[var(--status-info-border)] hover:border-[var(--status-info)]"
      : status === "running"
        ? "border-[var(--status-running)]"
        : status === "failed"
          ? "border-[var(--status-error-border)]"
          : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]";

  return (
    <div
      data-wf-node="true"
      onPointerDown={(e) => onPointerDown(e, node)}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => onPointerUp(e, node)}
      style={{ left: node.x, top: node.y, width: NODE_W, minHeight: NODE_H }}
      className={`absolute flex select-none flex-col justify-between rounded-xl border bg-[var(--bg-surface)] p-3 shadow-xs transition-colors ${isCand ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"} ${borderCls}`}
    >
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
            {node.kind === "bot" ? (
              <Bot className="h-3 w-3" />
            ) : (
              <MessageSquare className="h-3 w-3" />
            )}
          </span>
          <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
            {node.kind === "bot" ? "Bot" : "Session"}
          </span>
          <span
            className={`inline-block h-2 w-2 shrink-0 rounded-full ${meta.dot}`}
            title={meta.label}
          />
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${meta.badge}`}>
            {meta.label}
          </span>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(node.id);
          }}
          title={isZh ? "删除节点" : "Remove node"}
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--status-error-soft)] hover:text-[var(--status-error)]"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      <div className="my-2 min-w-0">
        <div
          className="truncate text-xs font-semibold text-[var(--text-primary)]"
          title={node.label}
        >
          {node.label}
        </div>
        <p className="mt-1 line-clamp-2 min-h-[28px] text-[11px] leading-snug text-[var(--text-muted)]">
          {runState?.error ??
            runState?.outputPreview ??
            (isZh ? "等待运行输出摘要…" : "Awaiting output…")}
        </p>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
        <span className="font-mono text-[10px] text-[var(--text-muted)]">
          {runState?.startedAt
            ? `${formatElapsed(runState.startedAt, runState.finishedAt)}${runState.roundsExecuted > 1 ? ` · R${runState.roundsExecuted}` : ""}`
            : "—"}
        </span>
        {isCand ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (connectingFromId) onFinishConnect(connectingFromId, node.id);
            }}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--status-info)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-contrast)] hover:opacity-90"
          >
            <Link2 className="h-3 w-3" />
            <span>{isZh ? "连到此节点" : "Connect"}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStartConnect(node.id);
            }}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
              isSrc
                ? "border-[var(--status-info)] bg-[var(--status-info-soft)] text-[var(--status-info)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Link2 className="h-3 w-3" />
            <span>
              {isSrc ? (isZh ? "选择目标…" : "Pick target…") : isZh ? "从此连线" : "Connect"}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

export function WorkflowEdgeInspector(props: {
  edge: WorkflowEdge;
  nodeMap: Map<string, WorkflowNode>;
  isZh: boolean;
  onUpdate: (patch: Partial<WorkflowEdge>) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { edge, nodeMap, isZh, onUpdate, onDelete, onClose } = props;
  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <GitBranch className="h-3.5 w-3.5 text-[var(--status-info)]" />
          <span>{isZh ? "连线配置" : "Edge Settings"}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3.5">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[11px]">
          <div className="truncate font-medium">
            {nodeMap.get(edge.sourceId)?.label ?? edge.sourceId}
          </div>
          <div className="my-0.5 text-[10px] text-[var(--text-muted)]">↓</div>
          <div className="truncate font-medium">
            {nodeMap.get(edge.targetId)?.label ?? edge.targetId}
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
            {isZh ? "协作关系" : "Relation"}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {RELATIONS.map((rel) => (
              <button
                key={rel.value}
                type="button"
                onClick={() => onUpdate({ relation: rel.value })}
                className={`rounded-lg border px-2 py-1.5 text-left text-[11px] font-medium transition-colors ${
                  edge.relation === rel.value
                    ? "border-[var(--status-info)] bg-[var(--status-info-soft)] text-[var(--status-info)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {isZh ? rel.zh : rel.en}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
            {isZh ? "触发条件" : "Trigger Condition"}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {CONDITIONS.map((cond) => {
              const active = (edge.condition ?? "on_success") === cond.value;
              return (
                <button
                  key={cond.value}
                  type="button"
                  onClick={() => onUpdate({ condition: cond.value })}
                  className={`rounded-lg border px-2 py-1.5 text-center text-[11px] font-medium transition-colors ${
                    active
                      ? cond.value === "on_failure"
                        ? "border-[var(--status-error)] bg-[var(--status-error-soft)] text-[var(--status-error)]"
                        : "border-[var(--status-info)] bg-[var(--status-info-soft)] text-[var(--status-info)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {isZh ? cond.zh : cond.en}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="font-medium text-[var(--text-secondary)]">
              {isZh ? "失败重试次数" : "Max Retries"}
            </span>
            <span className="font-mono">{edge.maxRetries ?? 0}</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {([0, 1, 2, 3] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => onUpdate({ maxRetries: r })}
                className={`h-7 rounded-md border text-xs font-medium ${
                  (edge.maxRetries ?? 0) === r
                    ? "border-[var(--status-info)] bg-[var(--status-info-soft)] text-[var(--status-info)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="font-medium text-[var(--text-secondary)]">
              {isZh ? "最大轮次" : "Max Rounds"}
            </span>
            <span className="font-mono">{edge.maxRounds}</span>
          </div>
          <div className="grid grid-cols-6 gap-1">
            {([1, 2, 3, 4, 5, 6] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => onUpdate({ maxRounds: r })}
                className={`h-7 rounded-md border text-xs font-medium ${
                  edge.maxRounds === r
                    ? "border-[var(--status-info)] bg-[var(--status-info-soft)] text-[var(--status-info)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-1 flex-col">
          <label
            htmlFor="wf-edge-instruction"
            className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]"
          >
            {isZh ? "交接指令" : "Handoff Instruction"}
          </label>
          <textarea
            id="wf-edge-instruction"
            rows={5}
            maxLength={4000}
            value={edge.instruction}
            onChange={(e) => onUpdate({ instruction: e.target.value })}
            placeholder={isZh ? "描述下游应如何处理上游产出…" : "Instructions for downstream…"}
            className="w-full resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-xs leading-relaxed outline-none focus:border-[var(--border-strong)]"
          />
        </div>

        <button
          type="button"
          onClick={onDelete}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-xs font-medium text-[var(--status-error)] hover:opacity-90"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>{isZh ? "删除此连线" : "Delete Edge"}</span>
        </button>
      </div>
    </aside>
  );
}

export function WorkflowRunHistoryBar(props: {
  runs: WorkflowRunRecord[];
  displayedRun: WorkflowRunRecord | null;
  open: boolean;
  nodeMap: Map<string, WorkflowNode>;
  isZh: boolean;
  onToggle: () => void;
  onSelectRun: (id: string) => void;
}) {
  const { runs, displayedRun, open, nodeMap, isZh, onToggle, onSelectRun } = props;
  return (
    <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      <button
        type="button"
        onClick={onToggle}
        className="flex h-9 w-full items-center justify-between px-4 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <div className="flex items-center gap-2">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <History className="h-3.5 w-3.5" />
          <span className="font-medium">
            {isZh ? `运行历史 (${runs.length})` : `Run History (${runs.length})`}
          </span>
          {displayedRun && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${runStatusMeta(displayedRun.status, isZh).cls}`}
            >
              {runStatusMeta(displayedRun.status, isZh).label}
            </span>
          )}
        </div>
        {displayedRun && (
          <div className="flex items-center gap-2 truncate text-[11px] text-[var(--text-muted)]">
            <span className="max-w-xs truncate">{displayedRun.goal}</span>
            <span className="font-mono">
              {formatElapsed(displayedRun.startedAt, displayedRun.finishedAt)}
            </span>
          </div>
        )}
      </button>

      {open && (
        <div className="max-h-56 overflow-y-auto border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3">
          {runs.length === 0 ? (
            <div className="py-4 text-center text-xs text-[var(--text-muted)]">
              {isZh ? "暂无运行记录，输入总目标后点击「运行工作流」开始" : "No runs recorded yet"}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {runs.map((run) => {
                const sm = runStatusMeta(run.status, isZh);
                const entries = Object.values(run.nodeStates);
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => onSelectRun(run.id)}
                    className={`w-full rounded-xl border p-3 text-left transition-colors ${
                      displayedRun?.id === run.id
                        ? "border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${sm.cls}`}
                        >
                          {sm.label}
                        </span>
                        <span className="truncate text-xs font-medium">{run.goal}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <Clock className="h-3 w-3" />
                        <span className="font-mono">
                          {formatElapsed(run.startedAt, run.finishedAt)}
                        </span>
                        <span>{new Date(run.startedAt).toLocaleTimeString()}</span>
                      </div>
                    </div>
                    {run.error && (
                      <div className="mt-1.5 text-[11px] text-[var(--status-error)]">
                        {run.error}
                      </div>
                    )}
                    {entries.length > 0 && (
                      <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                        {entries.map((ns) => {
                          const nm = nodeStatusMeta(ns.status, isZh);
                          return (
                            <div
                              key={ns.nodeId}
                              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5"
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <span
                                    className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${nm.dot}`}
                                  />
                                  <span className="truncate text-[11px] font-medium">
                                    {nodeMap.get(ns.nodeId)?.label ?? ns.nodeId}
                                  </span>
                                </div>
                                <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                                  {formatElapsed(ns.startedAt, ns.finishedAt)}
                                </span>
                              </div>
                              {(ns.error || ns.outputPreview) && (
                                <p className="mt-0.5 truncate text-[10.5px] text-[var(--text-muted)]">
                                  {ns.error ?? ns.outputPreview}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {displayedRun?.id === run.id && (
                      <WorkflowRunTimeline timeline={run.timeline} isZh={isZh} />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
