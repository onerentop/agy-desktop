import { formatSessionContextUri } from "@agy-desktop/shared";
import {
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  ExternalLink,
  GitBranch,
  Link2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { SessionTreeNode } from "../../../lib/sessionTreeUtils.ts";
import { formatRelativeShort, type SessionsHubScope } from "./sessionsHubTypes.ts";

export function SessionTreeList({
  roots,
  activeSessionId,
  checkedSet,
  runningSessions,
  projectNameById,
  query,
  scope,
  activeAncestors,
  collapsedTreeIds,
  onToggleCollapse,
  onToggleChecked,
  onSelectSession,
  onInspectSession,
  onQuoteSession,
  onCopySessionContext,
}: {
  roots: SessionTreeNode[];
  activeSessionId: string | null;
  checkedSet: Set<string>;
  runningSessions: Record<string, boolean>;
  projectNameById: Map<string, string>;
  query: string;
  scope: SessionsHubScope;
  activeAncestors: Set<string>;
  collapsedTreeIds: Record<string, boolean>;
  onToggleCollapse: (sessionId: string, nextCollapsed: boolean) => void;
  onToggleChecked: (sessionId: string) => void;
  onSelectSession: (sessionId: string) => void;
  onInspectSession: (sessionId: string) => void;
  onQuoteSession: (sessionId: string, title: string, uri: string) => void;
  onCopySessionContext: (sessionId: string) => void;
}) {
  const { t } = useTranslation();

  if (roots.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-[var(--text-muted)]">
        {t("sessionsHubEmpty")}
      </div>
    );
  }

  const renderTreeNode = (node: SessionTreeNode) => {
    const sess = node.session;
    const isSelf = sess.id === activeSessionId;
    const isChecked = !isSelf && checkedSet.has(sess.id);
    const isRunning = runningSessions[sess.id] === true || sess.workerStatus === "running";
    const projName = sess.projectId ? projectNameById.get(sess.projectId) : null;
    const hasChildren = node.children.length > 0;
    const isCollapsed =
      !query.trim() &&
      !activeAncestors.has(sess.id) &&
      node.runningDescendantCount === 0 &&
      Boolean(collapsedTreeIds[sess.id]);

    return (
      <div key={sess.id} className="flex flex-col">
        <div
          className={`group flex w-full items-center gap-1.5 rounded-xl border px-2 py-1.5 transition-colors ${
            isSelf
              ? "border-[var(--border-subtle)] bg-[var(--bg-surface)]/80"
              : isChecked
                ? "border-[var(--status-approval-border)] bg-[var(--status-approval-soft)]"
                : "border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
          }`}
        >
          {hasChildren ? (
            <button
              type="button"
              aria-expanded={!isCollapsed}
              aria-label={
                isCollapsed
                  ? t("subagentExpandChildren", { count: node.descendantCount })
                  : t("subagentCollapseChildren")
              }
              onClick={() => onToggleCollapse(sess.id, !isCollapsed)}
              title={
                isCollapsed
                  ? t("subagentExpandChildren", { count: node.descendantCount })
                  : t("subagentCollapseChildren")
              }
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            >
              {isCollapsed ? (
                <ChevronRight className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          ) : (
            <span className="w-4 shrink-0" aria-hidden="true" />
          )}

          {!isSelf ? (
            <input
              type="checkbox"
              checked={isChecked}
              aria-label={sess.title}
              onChange={() => onToggleChecked(sess.id)}
              className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[var(--status-approval)]"
            />
          ) : (
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-running)]/70"
              aria-hidden="true"
            />
          )}

          <button
            type="button"
            onClick={() => (isSelf ? onSelectSession(sess.id) : onInspectSession(sess.id))}
            title={t("sessionsHubClickToInspectHint")}
            className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
          >
            <div className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  isRunning
                    ? "animate-pulse bg-[var(--status-running)]"
                    : sess.workerStatus === "completed"
                      ? "bg-[var(--status-success)]"
                      : sess.workerStatus === "failed"
                        ? "bg-[var(--status-error)]"
                        : "bg-[var(--text-muted)]/50"
                }`}
              />
              <span className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                {sess.title}
              </span>
              {hasChildren && (
                <span
                  className={`shrink-0 rounded px-1 py-px font-mono text-[9.5px] ${
                    node.runningDescendantCount > 0
                      ? "bg-[var(--status-running)]/12 font-medium text-[var(--status-running)]"
                      : "bg-[var(--ds-tile)] text-[var(--text-muted)]"
                  }`}
                >
                  {node.runningDescendantCount > 0
                    ? `${node.runningDescendantCount}/${node.descendantCount}`
                    : node.descendantCount}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 truncate pl-3 text-[10.5px] text-[var(--text-muted)]">
              {isRunning ? (
                <span className="font-medium text-[var(--status-running)]">
                  {t("sessionsHubRunning")}
                </span>
              ) : (
                <span>{formatRelativeShort(sess.updatedAt)}</span>
              )}
              {sess.workerRole && (
                <span className="max-w-[110px] truncate rounded bg-[var(--ds-tile)] px-1 py-px text-[9.5px] text-[var(--text-secondary)]">
                  {sess.workerRole}
                </span>
              )}
              {sess.modelId && <span className="truncate">· {sess.modelId}</span>}
              {scope === "all" && projName && <span className="truncate">· {projName}</span>}
              {sess.worktreeBranch && (
                <span className="inline-flex shrink-0 items-center gap-0.5 font-mono">
                  · <GitBranch className="h-2.5 w-2.5" />
                  {sess.worktreeBranch}
                </span>
              )}
            </div>
          </button>

          {/* Hover Quick Actions — Zero Clutter at Rest */}
          {!isSelf && (
            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
              <button
                type="button"
                onClick={() =>
                  onQuoteSession(sess.id, sess.title, formatSessionContextUri(sess.id))
                }
                title={t("sessionsHubQuoteToCurrent")}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--status-approval)] hover:bg-[var(--status-approval-soft)]"
              >
                <Link2 className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => onCopySessionContext(sess.id)}
                title={t("copySessionContextTooltip")}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ClipboardCopy className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => onSelectSession(sess.id)}
                title={t("sessionsHubOpenSession")}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        {hasChildren && !isCollapsed && (
          <div className="mt-0.5 ml-4 flex flex-col gap-0.5 border-l border-[var(--border-subtle)]/80 pl-2">
            {node.children.map((child) => renderTreeNode(child))}
          </div>
        )}
      </div>
    );
  };

  return <div className="flex flex-col gap-1">{roots.map((root) => renderTreeNode(root))}</div>;
}
