import type { SessionTreeNode } from "./sessionTreeUtils.ts";

export type TopologyNodeStatus = "running" | "completed" | "failed" | "cancelled" | "idle";

export interface TopologyWorkerItem {
  id: string;
  childSessionId: string | null;
  title: string;
  role: string;
  modelLabel?: string | null;
  status: TopologyNodeStatus;
  stepCount?: number;
  durationLabel?: string | null;
  tokensLabel?: string | null;
  worktreeBranch?: string | null;
  needsApproval?: boolean;
  isActive?: boolean;
  children?: TopologyWorkerItem[];
}

export interface PositionedBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TopologyEdge {
  id: string;
  fromId: string;
  toId: string;
  path: string;
  status: TopologyNodeStatus | "waiting";
}

export interface DelegationFlowLayout {
  width: number;
  height: number;
  parentBox: PositionedBox;
  workerBoxes: Array<PositionedBox & { item: TopologyWorkerItem; depth: number }>;
  barrierBox: PositionedBox;
  edges: TopologyEdge[];
}

export interface ForestNodePlacement {
  node: SessionTreeNode;
  box: PositionedBox;
}

export interface SessionForestLayout {
  width: number;
  height: number;
  placements: ForestNodePlacement[];
  edges: TopologyEdge[];
}

export function buildSmoothCubicPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(24, Math.abs(x2 - x1) * 0.5);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

/**
 * Computes a clean left-to-right Fan-Out -> Parallel Workers (with optional nested children) ->
 * Fan-In Barrier topology layout for inline chat delegation cards.
 */
export function computeDelegationFlowLayout(params: {
  workers: readonly TopologyWorkerItem[];
  parentWidth?: number;
  parentHeight?: number;
  workerWidth?: number;
  workerHeight?: number;
  barrierWidth?: number;
  barrierHeight?: number;
  colGap?: number;
  rowGap?: number;
  padding?: number;
}): DelegationFlowLayout {
  const {
    workers,
    parentWidth = 148,
    parentHeight = 64,
    workerWidth = 216,
    workerHeight = 64,
    barrierWidth = 160,
    barrierHeight = 64,
    colGap = 44,
    rowGap = 14,
    padding = 16,
  } = params;

  // Flatten workers preserving parent-child depth columns (depth 0 = direct child, depth 1 = grandchild)
  const leafSpan = (item: TopologyWorkerItem): number => {
    if (!item.children || item.children.length === 0) return 1;
    return item.children.reduce((sum, c) => sum + leafSpan(c), 0);
  };

  let maxDepth = 0;
  const detectDepth = (list: readonly TopologyWorkerItem[], depth: number) => {
    for (const item of list) {
      if (depth > maxDepth) maxDepth = depth;
      if (item.children && item.children.length > 0) {
        detectDepth(item.children, depth + 1);
      }
    }
  };
  detectDepth(workers, 0);

  const totalSlots = Math.max(
    1,
    workers.reduce((sum, w) => sum + leafSpan(w), 0),
  );
  const slotStep = workerHeight + rowGap;
  const contentHeight = totalSlots * workerHeight + Math.max(0, totalSlots - 1) * rowGap;
  const height = Math.max(parentHeight, barrierHeight, contentHeight) + padding * 2;

  const parentX = padding;
  const parentY = Math.round((height - parentHeight) / 2);
  const parentBox: PositionedBox = {
    id: "__parent__",
    x: parentX,
    y: parentY,
    width: parentWidth,
    height: parentHeight,
  };

  const firstWorkerColX = parentX + parentWidth + colGap;
  const workerColStride = workerWidth + colGap;
  const barrierX = firstWorkerColX + (maxDepth + 1) * workerColStride;
  const barrierY = Math.round((height - barrierHeight) / 2);
  const barrierBox: PositionedBox = {
    id: "__barrier__",
    x: barrierX,
    y: barrierY,
    width: barrierWidth,
    height: barrierHeight,
  };

  const workerBoxes: Array<PositionedBox & { item: TopologyWorkerItem; depth: number }> = [];
  const edges: TopologyEdge[] = [];

  const startY = Math.round((height - contentHeight) / 2);
  let cursorSlot = 0;

  const placeSubtree = (
    item: TopologyWorkerItem,
    depth: number,
    parentAnchor: { id: string; x: number; y: number },
  ): void => {
    const span = leafSpan(item);
    const topSlot = cursorSlot;
    const x = firstWorkerColX + depth * workerColStride;
    const y = Math.round(startY + topSlot * slotStep + ((span - 1) * slotStep) / 2);

    const box = {
      id: item.id,
      x,
      y,
      width: workerWidth,
      height: workerHeight,
      item,
      depth,
    };
    workerBoxes.push(box);

    edges.push({
      id: `${parentAnchor.id}->${item.id}`,
      fromId: parentAnchor.id,
      toId: item.id,
      path: buildSmoothCubicPath(parentAnchor.x, parentAnchor.y, x, y + workerHeight / 2),
      status: item.status,
    });

    if (item.children && item.children.length > 0) {
      for (const child of item.children) {
        placeSubtree(child, depth + 1, {
          id: item.id,
          x: x + workerWidth,
          y: y + workerHeight / 2,
        });
      }
    } else {
      cursorSlot += 1;
      // Connect leaf worker into the Synthesis Barrier node
      edges.push({
        id: `${item.id}->__barrier__`,
        fromId: item.id,
        toId: "__barrier__",
        path: buildSmoothCubicPath(
          x + workerWidth,
          y + workerHeight / 2,
          barrierX,
          barrierY + barrierHeight / 2,
        ),
        status: item.status === "running" ? "waiting" : item.status,
      });
    }
  };

  for (const w of workers) {
    placeSubtree(w, 0, {
      id: "__parent__",
      x: parentX + parentWidth,
      y: parentY + parentHeight / 2,
    });
  }

  return {
    width: barrierX + barrierWidth + padding,
    height,
    parentBox,
    workerBoxes,
    barrierBox,
    edges,
  };
}

/**
 * Computes a non-overlapping left-to-right forest layout for parent->child->grandchild
 * session hierarchies inside WorkersTab and SessionsHubPanel.
 */
export function computeSessionForestLayout(params: {
  roots: readonly SessionTreeNode[];
  runningSessions: Record<string, boolean>;
  nodeWidth?: number;
  nodeHeight?: number;
  colGap?: number;
  rowGap?: number;
  treeGap?: number;
  padding?: number;
}): SessionForestLayout {
  const {
    roots,
    runningSessions,
    nodeWidth = 212,
    nodeHeight = 62,
    colGap = 44,
    rowGap = 12,
    treeGap = 20,
    padding = 16,
  } = params;

  const placements: ForestNodePlacement[] = [];
  const edges: TopologyEdge[] = [];

  if (roots.length === 0) {
    return { width: padding * 2, height: padding * 2, placements, edges };
  }

  const measureLeafSlots = (node: SessionTreeNode): number => {
    if (node.children.length === 0) return 1;
    return node.children.reduce((sum, child) => sum + measureLeafSlots(child), 0);
  };

  const resolveStatus = (node: SessionTreeNode): TopologyNodeStatus => {
    const s = node.session;
    if (runningSessions[s.id] === true || s.workerStatus === "running") return "running";
    if (s.workerStatus === "completed") return "completed";
    if (s.workerStatus === "failed") return "failed";
    if (s.workerStatus === "cancelled") return "cancelled";
    return "idle";
  };

  const slotStride = nodeHeight + rowGap;
  let currentTreeTop = padding;
  let maxX = padding;

  for (const root of roots) {
    const totalLeafSlots = measureLeafSlots(root);
    let leafCursor = 0;

    const placeNode = (
      node: SessionTreeNode,
      parentAnchor: { id: string; x: number; y: number } | null,
    ) => {
      const span = measureLeafSlots(node);
      const startSlot = leafCursor;
      const x = padding + node.depth * (nodeWidth + colGap);
      const y = Math.round(currentTreeTop + startSlot * slotStride + ((span - 1) * slotStride) / 2);
      const box: PositionedBox = {
        id: node.session.id,
        x,
        y,
        width: nodeWidth,
        height: nodeHeight,
      };
      placements.push({ node, box });
      if (x + nodeWidth > maxX) maxX = x + nodeWidth;

      if (parentAnchor) {
        edges.push({
          id: `${parentAnchor.id}->${node.session.id}`,
          fromId: parentAnchor.id,
          toId: node.session.id,
          path: buildSmoothCubicPath(parentAnchor.x, parentAnchor.y, x, y + nodeHeight / 2),
          status: resolveStatus(node),
        });
      }

      if (node.children.length === 0) {
        leafCursor += 1;
      } else {
        for (const child of node.children) {
          placeNode(child, {
            id: node.session.id,
            x: x + nodeWidth,
            y: y + nodeHeight / 2,
          });
        }
      }
    };

    placeNode(root, null);
    const treeHeight = totalLeafSlots * nodeHeight + Math.max(0, totalLeafSlots - 1) * rowGap;
    currentTreeTop += treeHeight + treeGap;
  }

  return {
    width: maxX + padding,
    height: Math.max(padding * 2, currentTreeTop - treeGap + padding),
    placements,
    edges,
  };
}
