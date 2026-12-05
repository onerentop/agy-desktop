import type { BackgroundTaskSummary, FileTreeNode } from "@agy-desktop/shared";

export interface PendingPreviewPort {
  port: number;
  label: string;
}

export const FOCUS_RING_CLS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/40";

export function mergeChildrenIntoTree(
  nodes: FileTreeNode[],
  targetRelPath: string,
  children: FileTreeNode[],
): FileTreeNode[] {
  return nodes.map((node) => {
    if (node.relPath === targetRelPath) {
      return { ...node, children };
    }
    if (node.children && node.children.length > 0) {
      return {
        ...node,
        children: mergeChildrenIntoTree(node.children, targetRelPath, children),
      };
    }
    return node;
  });
}

export function filterFileTree(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  if (!query) return nodes;
  const out: FileTreeNode[] = [];
  for (const node of nodes) {
    const selfMatch =
      node.name.toLowerCase().includes(query) || node.relPath.toLowerCase().includes(query);
    const filteredKids = node.children ? filterFileTree(node.children, query) : [];
    if (selfMatch || filteredKids.length > 0) {
      out.push({
        ...node,
        ...(node.isDir
          ? { children: selfMatch ? (node.children ?? filteredKids) : filteredKids }
          : {}),
      });
    }
  }
  return out;
}

export function bgStatusBadge(status: BackgroundTaskSummary["status"]): {
  label: string;
  cls: string;
} {
  switch (status) {
    case "running":
      return {
        label: "运行中",
        cls: "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]",
      };
    case "completed":
      return {
        label: "已完成",
        cls: "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]",
      };
    case "stopped":
      return {
        label: "已停止",
        cls: "bg-[var(--bg-active)] text-[var(--text-muted)]",
      };
    default:
      return {
        label: "失败",
        cls: "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]",
      };
  }
}
