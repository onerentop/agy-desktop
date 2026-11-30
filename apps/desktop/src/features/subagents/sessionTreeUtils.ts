import type { Session } from "@agy-desktop/shared";

export interface SessionTreeNode {
  session: Session;
  depth: number;
  children: SessionTreeNode[];
  descendantCount: number;
  runningDescendantCount: number;
  pendingApprovalDescendantCount: number;
}

export interface BuildSessionTreeParams {
  sessions: readonly Session[];
  runningSessions: Record<string, boolean>;
  pendingApprovalCountBySession?: Record<string, number>;
  sortRoots?: (a: Session, b: Session) => number;
  sortChildren?: (a: Session, b: Session) => number;
}

const defaultNewestFirst = (a: Session, b: Session) => b.updatedAt - a.updatedAt;
const defaultOldestFirst = (a: Session, b: Session) => a.createdAt - b.createdAt;

function isSessionActive(s: Session, runningSessions: Record<string, boolean>): boolean {
  return runningSessions[s.id] === true || s.workerStatus === "running";
}

/**
 * Builds an arbitrary-depth parent-child session forest from a flat list of sessions.
 * - Guards against missing parents (orphans degrade gracefully to root nodes) and cycles.
 * - Aggregates descendant counts, active-running descendants, and pending approval counts
 *   bottom-up so parent headers/badges stay accurate even when collapsed.
 */
export function buildSessionTree(params: BuildSessionTreeParams): SessionTreeNode[] {
  const {
    sessions,
    runningSessions,
    pendingApprovalCountBySession = {},
    sortRoots = defaultNewestFirst,
    sortChildren = defaultOldestFirst,
  } = params;

  const byId = new Map<string, Session>();
  for (const s of sessions) {
    byId.set(s.id, s);
  }

  const childrenMap = new Map<string, Session[]>();
  const rootSessions: Session[] = [];

  // Detect cycles via ancestor walking before parenting
  const hasCycleToSelf = (start: Session): boolean => {
    const visited = new Set<string>([start.id]);
    let cur = start.parentSessionId;
    while (cur) {
      if (visited.has(cur)) return true;
      visited.add(cur);
      const next = byId.get(cur);
      if (!next) return false;
      cur = next.parentSessionId;
    }
    return false;
  };

  for (const s of sessions) {
    const pid = s.parentSessionId;
    if (pid && pid !== s.id && byId.has(pid) && !hasCycleToSelf(s)) {
      const list = childrenMap.get(pid);
      if (list) list.push(s);
      else childrenMap.set(pid, [s]);
    } else {
      rootSessions.push(s);
    }
  }

  const buildNode = (session: Session, depth: number, pathIds: Set<string>): SessionTreeNode => {
    const rawChildren = childrenMap.get(session.id) ?? [];
    const sortedChildren = [...rawChildren].sort(sortChildren);
    const childNodes: SessionTreeNode[] = [];
    let descendantCount = 0;
    let runningDescendantCount = 0;
    let pendingApprovalDescendantCount = 0;

    for (const child of sortedChildren) {
      if (pathIds.has(child.id)) continue;
      pathIds.add(child.id);
      const node = buildNode(child, depth + 1, pathIds);
      pathIds.delete(child.id);
      childNodes.push(node);
      descendantCount += 1 + node.descendantCount;
      runningDescendantCount +=
        (isSessionActive(child, runningSessions) ? 1 : 0) + node.runningDescendantCount;
      pendingApprovalDescendantCount +=
        (pendingApprovalCountBySession[child.id] ?? 0) + node.pendingApprovalDescendantCount;
    }

    return {
      session,
      depth,
      children: childNodes,
      descendantCount,
      runningDescendantCount,
      pendingApprovalDescendantCount,
    };
  };

  const sortedRoots = [...rootSessions].sort(sortRoots);
  return sortedRoots.map((root) => buildNode(root, 0, new Set([root.id])));
}

/**
 * Returns all ancestor session IDs for `sessionId` (excluding `sessionId` itself),
 * used to auto-expand parent rows when a nested child session is selected or active.
 */
export function collectAncestorIds(
  sessions: readonly Session[],
  sessionId: string | null,
): Set<string> {
  const ancestors = new Set<string>();
  if (!sessionId) return ancestors;
  const byId = new Map<string, Session>();
  for (const s of sessions) byId.set(s.id, s);

  const visited = new Set<string>([sessionId]);
  let cur = byId.get(sessionId)?.parentSessionId ?? null;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    if (byId.has(cur)) {
      ancestors.add(cur);
      cur = byId.get(cur)?.parentSessionId ?? null;
    } else {
      break;
    }
  }
  return ancestors;
}

/**
 * Filters a session forest while preserving the full ancestor chain whenever any
 * descendant matches `predicate`.
 */
export function filterSessionTree(
  nodes: readonly SessionTreeNode[],
  predicate: (session: Session) => boolean,
): SessionTreeNode[] {
  const out: SessionTreeNode[] = [];
  for (const node of nodes) {
    const filteredChildren = filterSessionTree(node.children, predicate);
    if (predicate(node.session) || filteredChildren.length > 0) {
      out.push({
        ...node,
        children: filteredChildren,
      });
    }
  }
  return out;
}

/**
 * Flattens a tree into ordered render items, skipping children of collapsed nodes.
 */
export function flattenVisibleSessionTree(
  nodes: readonly SessionTreeNode[],
  expandedIds: ReadonlySet<string>,
): SessionTreeNode[] {
  const result: SessionTreeNode[] = [];
  const walk = (list: readonly SessionTreeNode[]) => {
    for (const node of list) {
      result.push(node);
      if (node.children.length > 0 && expandedIds.has(node.session.id)) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return result;
}
