import type { Session } from "@agy-desktop/shared";
import type { MobileProcessEntry } from "./turnProcessModel.ts";

export type TopologyNodeStatus = "running" | "completed" | "failed" | "cancelled" | "idle";

export interface TopologyWorkerItem {
  id: string;
  childSessionId: string | null;
  title: string;
  role: string;
  modelLabel?: string | null;
  status: TopologyNodeStatus;
  durationLabel?: string | null;
  worktreeBranch?: string | null;
  needsApproval?: boolean;
  summary?: string | null;
  error?: string | null;
  task?: string | null;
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

export interface SessionTreeNode {
  session: Session;
  depth: number;
  children: SessionTreeNode[];
  descendantCount: number;
  runningDescendantCount: number;
  pendingApprovalDescendantCount: number;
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

export type MobileToolEntry = Extract<MobileProcessEntry, { kind: "tool" }>;

export interface ParsedMobileDelegation {
  taskId: string | null;
  childSessionId: string | null;
  subagentSlug: string | null;
  subagentName: string | null;
  modelId: string | null;
  role: string | null;
  title: string;
  task: string;
  status: "running" | "completed" | "failed" | "cancelled";
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  summary: string | null;
  error: string | null;
}

export function buildSmoothCubicPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(20, Math.abs(x2 - x1) * 0.5);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

export function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

export function mergeTimeIntervalsMs(intervals: Array<[number, number]>): number {
  const valid = intervals.filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s);
  if (valid.length === 0) return 0;
  valid.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [curStart, curEnd] = valid[0]!;
  for (let i = 1; i < valid.length; i += 1) {
    const [nextStart, nextEnd] = valid[i]!;
    if (nextStart <= curEnd) {
      if (nextEnd > curEnd) curEnd = nextEnd;
    } else {
      total += curEnd - curStart;
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  total += curEnd - curStart;
  return total;
}

function tryParseJsonObject(raw?: string): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function isSubagentDelegationTool(tool: {
  rawTitle?: string;
  title: string;
  rawInput?: Record<string, unknown>;
}): boolean {
  const title = (tool.rawTitle || tool.title).toLowerCase();
  if (title.includes("delegate_task") || title.includes("invoke_subagent")) return true;
  const rawIn = tool.rawInput;
  if (rawIn && Array.isArray(rawIn.tasks) && rawIn.tasks.length > 0) {
    return true;
  }
  if (
    rawIn &&
    typeof rawIn.task === "string" &&
    (typeof rawIn.subagent === "string" ||
      typeof rawIn.isolation === "string" ||
      typeof rawIn.role === "string")
  ) {
    return true;
  }
  return false;
}

export function isSubagentPlumbingTool(tool: { rawTitle?: string; title: string }): boolean {
  const title = (tool.rawTitle || tool.title).toLowerCase();
  return (
    title.includes("session_wait") ||
    title.includes("task_status") ||
    title.includes("session_list") ||
    title.includes("session_read")
  );
}

/**
 * Expands batched `delegate_task({ tasks: [...] })` tool calls into per-subagent virtual
 * entries so both in-flight and settled parallel batches render as multi-branch topology graphs.
 */
export function expandDelegationTools(tools: MobileToolEntry[]): MobileToolEntry[] {
  const expanded: MobileToolEntry[] = [];
  for (const tool of tools) {
    const rawIn = tool.rawInput ?? {};
    const inputTasks = Array.isArray(rawIn.tasks)
      ? rawIn.tasks.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object" && !Array.isArray(item),
        )
      : [];
    const outObj = tryParseJsonObject(tool.output);
    const outResults =
      outObj?.batch === true && Array.isArray(outObj.results)
        ? outObj.results.filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === "object" && !Array.isArray(item),
          )
        : [];

    const count = Math.max(inputTasks.length, outResults.length);
    if (count === 0) {
      expanded.push(tool);
      continue;
    }

    const inheritedInput: Record<string, unknown> = {};
    if (typeof rawIn.permissionMode === "string")
      inheritedInput.permissionMode = rawIn.permissionMode;
    if (typeof rawIn.isolation === "string") inheritedInput.isolation = rawIn.isolation;
    if (typeof rawIn.mode === "string") inheritedInput.mode = rawIn.mode;

    for (let i = 0; i < count; i += 1) {
      const itemIn = inputTasks[i] ?? {};
      const itemOut = outResults[i] ?? null;
      const itemOutStatus = typeof itemOut?.status === "string" ? itemOut.status : null;
      let itemStatus: MobileToolEntry["status"] = tool.status;
      if (itemOutStatus === "failed") {
        itemStatus = "failed";
      } else if (itemOutStatus === "completed" || itemOutStatus === "cancelled") {
        itemStatus = "completed";
      } else if (itemOutStatus === "running") {
        itemStatus = "in_progress";
      }

      const itemTitle =
        (typeof itemOut?.title === "string" && itemOut.title) ||
        (typeof itemIn.title === "string" && itemIn.title) ||
        tool.rawTitle ||
        tool.title;

      expanded.push({
        ...tool,
        id: `${tool.id}#${i}`,
        toolCallId: `${tool.toolCallId}#${i}`,
        title: itemTitle,
        rawTitle: itemTitle,
        status: itemStatus,
        rawInput: {
          ...inheritedInput,
          ...itemIn,
        },
        output: itemOut ? JSON.stringify(itemOut) : undefined,
      });
    }
  }
  return expanded;
}

export function parseMobileDelegation(tool: MobileToolEntry): ParsedMobileDelegation {
  const rawIn = tool.rawInput ?? {};
  const outObj = tryParseJsonObject(tool.output);
  const plainOutput = !outObj && typeof tool.output === "string" ? tool.output.trim() : "";

  const rawSlug =
    (typeof outObj?.subagentSlug === "string" && outObj.subagentSlug) ||
    (typeof rawIn.subagent === "string" && rawIn.subagent) ||
    (typeof rawIn.TypeName === "string" && rawIn.TypeName) ||
    null;
  const subagentSlug = rawSlug ? rawSlug.trim().toLowerCase() : null;

  const subagentName = (typeof outObj?.subagentName === "string" && outObj.subagentName) || null;

  const role =
    (typeof outObj?.role === "string" && outObj.role) ||
    (typeof rawIn.role === "string" && rawIn.role) ||
    (typeof rawIn.Role === "string" && rawIn.Role) ||
    null;

  const task =
    (typeof rawIn.task === "string" && rawIn.task) ||
    (typeof rawIn.Prompt === "string" && rawIn.Prompt) ||
    "";

  const title =
    (typeof outObj?.title === "string" && outObj.title) ||
    (typeof rawIn.title === "string" && rawIn.title) ||
    subagentName ||
    role ||
    "子智能体任务";

  const modelId =
    (typeof outObj?.modelId === "string" && outObj.modelId) ||
    (typeof rawIn.modelId === "string" && rawIn.modelId) ||
    null;

  const outStatus = typeof outObj?.status === "string" ? outObj.status : null;
  let status: ParsedMobileDelegation["status"] = "running";
  if (tool.status === "failed" || outStatus === "failed") {
    status = "failed";
  } else if (outStatus === "cancelled") {
    status = "cancelled";
  } else if (outStatus === "completed") {
    status = "completed";
  } else if (
    outStatus === "running" ||
    tool.status === "in_progress" ||
    tool.status === "pending"
  ) {
    status = "running";
  } else if (tool.status === "completed") {
    status = "completed";
  }

  const parsedSummary = typeof outObj?.summary === "string" ? outObj.summary : null;
  const parsedError = typeof outObj?.error === "string" ? outObj.error : null;
  const startedAt = typeof outObj?.startedAt === "number" ? outObj.startedAt : null;
  const finishedAt = typeof outObj?.finishedAt === "number" ? outObj.finishedAt : null;
  const durationMs =
    typeof outObj?.durationMs === "number"
      ? outObj.durationMs
      : startedAt && finishedAt && finishedAt > startedAt
        ? finishedAt - startedAt
        : null;

  return {
    taskId: typeof outObj?.taskId === "string" ? outObj.taskId : null,
    childSessionId: typeof outObj?.childSessionId === "string" ? outObj.childSessionId : null,
    subagentSlug,
    subagentName,
    modelId,
    role,
    title,
    task,
    status,
    startedAt,
    finishedAt,
    durationMs,
    summary: parsedSummary ?? (status !== "failed" && plainOutput ? plainOutput : null),
    error: parsedError ?? (status === "failed" && plainOutput ? plainOutput : null),
  };
}

export function resolveEffectiveSubagentStatus(params: {
  toolStatus: MobileToolEntry["status"];
  parsed: Pick<ParsedMobileDelegation, "childSessionId" | "status" | "error">;
  childSession: Pick<Session, "workerStatus" | "archived"> | null;
  childRunning: boolean;
}): "running" | "completed" | "failed" | "cancelled" {
  const { toolStatus, parsed, childSession, childRunning } = params;
  if (childRunning) return "running";
  if (childSession?.workerStatus === "completed") return "completed";
  if (childSession?.workerStatus === "failed") return "failed";
  if (childSession?.workerStatus === "cancelled") return "cancelled";
  if (childSession?.workerStatus === "running") {
    if (childSession.archived) {
      return parsed.error ? "failed" : "completed";
    }
    return "running";
  }
  if (
    parsed.status === "running" &&
    parsed.childSessionId &&
    toolStatus === "completed" &&
    (!childSession ||
      childSession.archived ||
      childSession.workerStatus === "idle" ||
      childSession.workerStatus == null)
  ) {
    return parsed.error ? "failed" : "completed";
  }
  return parsed.status;
}

export function assignChildSessionsToDelegations(
  tools: MobileToolEntry[],
  sessions: readonly Session[],
  activeSessionId: string | null,
  runningSessionIds: ReadonlySet<string>,
): Map<string, { parsed: ParsedMobileDelegation; childSession: Session | null }> {
  const parsedEntries = tools.map((tool) => ({
    tool,
    parsed: parseMobileDelegation(tool),
  }));
  const byId = new Map<string, Session>();
  const directChildren: Session[] = [];
  for (const s of sessions) {
    byId.set(s.id, s);
    if (activeSessionId && s.parentSessionId === activeSessionId) {
      directChildren.push(s);
    }
  }

  const result = new Map<
    string,
    { parsed: ParsedMobileDelegation; childSession: Session | null }
  >();
  const consumedIds = new Set<string>();

  for (const entry of parsedEntries) {
    if (!entry.parsed.childSessionId) continue;
    const matched = byId.get(entry.parsed.childSessionId) ?? null;
    if (matched) consumedIds.add(matched.id);
    result.set(entry.tool.toolCallId, { parsed: entry.parsed, childSession: matched });
  }

  for (const entry of parsedEntries) {
    if (result.has(entry.tool.toolCallId)) continue;
    const available = directChildren.filter((c) => !consumedIds.has(c.id));
    let matched: Session | null = null;
    const normTask = entry.parsed.task.trim();
    const normTitle = entry.parsed.title.trim();
    const normRole = (entry.parsed.role ?? entry.parsed.subagentName ?? "").trim();

    if (normTask) {
      matched =
        available.find(
          (w) =>
            (w.workerStatus === "running" || runningSessionIds.has(w.id)) &&
            (w.workerTask ?? "").trim() === normTask,
        ) ??
        available.find((w) => (w.workerTask ?? "").trim() === normTask) ??
        null;
    }
    if (!matched && normTitle) {
      matched =
        available.find(
          (w) =>
            (w.workerStatus === "running" || runningSessionIds.has(w.id)) &&
            w.title.trim() === normTitle,
        ) ??
        available.find((w) => w.title.trim() === normTitle) ??
        null;
    }
    if (!matched && normRole) {
      matched =
        available.find(
          (w) =>
            (w.workerStatus === "running" || runningSessionIds.has(w.id)) &&
            (w.workerRole ?? "").trim() === normRole,
        ) ?? null;
    }

    if (matched) consumedIds.add(matched.id);
    result.set(entry.tool.toolCallId, { parsed: entry.parsed, childSession: matched });
  }

  return result;
}

/**
 * Computes a clean left-to-right Fan-Out -> Parallel Workers (with optional nested children) ->
 * Fan-In Barrier topology layout for inline mobile chat delegation cards.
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
    parentWidth = 132,
    parentHeight = 60,
    workerWidth = 196,
    workerHeight = 62,
    barrierWidth = 148,
    barrierHeight = 60,
    colGap = 36,
    rowGap = 12,
    padding = 14,
  } = params;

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

    workerBoxes.push({
      id: item.id,
      x,
      y,
      width: workerWidth,
      height: workerHeight,
      item,
      depth,
    });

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
 * Walks upward from `sessionId` to find the root coordinator session in its family.
 */
export function findRootSessionId(
  sessions: readonly Session[],
  sessionId: string | null,
): string | null {
  if (!sessionId) return null;
  const byId = new Map<string, Session>();
  for (const s of sessions) byId.set(s.id, s);
  let cur = byId.get(sessionId);
  if (!cur) return sessionId;
  const visited = new Set<string>([cur.id]);
  while (cur.parentSessionId && !visited.has(cur.parentSessionId)) {
    const parent = byId.get(cur.parentSessionId);
    if (!parent) break;
    visited.add(parent.id);
    cur = parent;
  }
  return cur.id;
}

/**
 * Builds the full parent -> child -> grandchild tree for the active session's family.
 * Returns `null` when the session has neither parent nor child sessions.
 */
export function buildSessionFamilyTree(params: {
  sessions: readonly Session[];
  activeSessionId: string | null;
  runningSessionIds: ReadonlySet<string>;
  pendingApprovalCountBySession?: Record<string, number>;
}): {
  root: SessionTreeNode;
  rootSessionId: string;
  totalNodes: number;
  runningNodes: number;
  pendingApprovalNodes: number;
  isViewingChild: boolean;
} | null {
  const {
    sessions,
    activeSessionId,
    runningSessionIds,
    pendingApprovalCountBySession = {},
  } = params;
  if (!activeSessionId) return null;

  const byId = new Map<string, Session>();
  const childrenMap = new Map<string, Session[]>();
  for (const s of sessions) {
    if (s.isScheduled) continue;
    byId.set(s.id, s);
  }
  for (const s of byId.values()) {
    if (s.parentSessionId && s.parentSessionId !== s.id && byId.has(s.parentSessionId)) {
      const list = childrenMap.get(s.parentSessionId);
      if (list) list.push(s);
      else childrenMap.set(s.parentSessionId, [s]);
    }
  }

  const rootId = findRootSessionId([...byId.values()], activeSessionId);
  if (!rootId) return null;
  const rootSession = byId.get(rootId);
  if (!rootSession) return null;

  const isSessionRunning = (s: Session) =>
    runningSessionIds.has(s.id) || s.workerStatus === "running";

  const buildNode = (session: Session, depth: number, visited: Set<string>): SessionTreeNode => {
    const rawKids = childrenMap.get(session.id) ?? [];
    const sortedKids = [...rawKids].sort((a, b) => a.createdAt - b.createdAt);
    const children: SessionTreeNode[] = [];
    let descendantCount = 0;
    let runningDescendantCount = 0;
    let pendingApprovalDescendantCount = 0;

    for (const kid of sortedKids) {
      if (visited.has(kid.id)) continue;
      visited.add(kid.id);
      const childNode = buildNode(kid, depth + 1, visited);
      visited.delete(kid.id);
      children.push(childNode);
      descendantCount += 1 + childNode.descendantCount;
      runningDescendantCount += (isSessionRunning(kid) ? 1 : 0) + childNode.runningDescendantCount;
      pendingApprovalDescendantCount +=
        (pendingApprovalCountBySession[kid.id] ?? 0) + childNode.pendingApprovalDescendantCount;
    }

    return {
      session,
      depth,
      children,
      descendantCount,
      runningDescendantCount,
      pendingApprovalDescendantCount,
    };
  };

  const root = buildNode(rootSession, 0, new Set([rootSession.id]));
  if (root.descendantCount === 0) return null;

  const totalNodes = 1 + root.descendantCount;
  const runningNodes = (isSessionRunning(rootSession) ? 1 : 0) + root.runningDescendantCount;
  const pendingApprovalNodes =
    (pendingApprovalCountBySession[rootSession.id] ?? 0) + root.pendingApprovalDescendantCount;

  return {
    root,
    rootSessionId: rootSession.id,
    totalNodes,
    runningNodes,
    pendingApprovalNodes,
    isViewingChild: activeSessionId !== rootSession.id,
  };
}

/**
 * Computes a non-overlapping left-to-right forest layout for parent -> child -> grandchild
 * session trees inside mobile's SessionTopologySheet.
 */
export function computeSessionForestLayout(params: {
  roots: readonly SessionTreeNode[];
  runningSessionIds: ReadonlySet<string>;
  nodeWidth?: number;
  nodeHeight?: number;
  colGap?: number;
  rowGap?: number;
  treeGap?: number;
  padding?: number;
}): SessionForestLayout {
  const {
    roots,
    runningSessionIds,
    nodeWidth = 200,
    nodeHeight = 62,
    colGap = 36,
    rowGap = 12,
    treeGap = 18,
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
    if (runningSessionIds.has(s.id) || s.workerStatus === "running") return "running";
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
