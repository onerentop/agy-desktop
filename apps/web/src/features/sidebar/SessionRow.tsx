import type { Session, WorktreeStatus } from "@agy-desktop/shared";
import {
  Archive,
  ArchiveRestore,
  Bot,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Columns2,
  FileCode,
  FileText,
  FolderOpen,
  GitBranch,
  GitFork,
  GitMerge,
  Image as ImageIcon,
  Link2,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { memo, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import {
  formatRelativeTime,
  MENU_ITEM_CLS,
  MENU_ITEM_DISABLED_CLS,
  type SessionRowUiActions,
} from "./sidebarUtils.ts";

export interface SessionRowProps {
  session: Session;
  menuKey: string;
  depth: number;
  showProjectSub: boolean;
  projectName: string;
  projectRootPath: string | null;
  isSelected: boolean;
  isRunning: boolean;
  pendingCount: number;
  sidebarRunningIndicators: boolean;
  subagentCount: number;
  subagentRunningCount: number;
  hasChildren: boolean;
  expanded: boolean;
  isMenuOpen: boolean;
  isRenaming: boolean;
  confirmDelete: boolean;
  renameDraft: string;
  renameInputRef: RefObject<HTMLInputElement | null>;
  wtStatus: WorktreeStatus | undefined;
  uiActions: SessionRowUiActions;
  children?: ReactNode;
}

export const SessionRow = memo(function SessionRow({
  session: sess,
  menuKey,
  depth,
  showProjectSub,
  projectName,
  projectRootPath,
  isSelected,
  isRunning,
  pendingCount,
  sidebarRunningIndicators,
  subagentCount,
  subagentRunningCount,
  hasChildren,
  expanded,
  isMenuOpen,
  isRenaming,
  confirmDelete,
  renameDraft,
  renameInputRef,
  wtStatus,
  uiActions,
  children,
}: SessionRowProps) {
  const { t, i18n } = useTranslation();
  const isChildNode = depth > 0;
  const isWorktree = Boolean(sess.worktreePath);
  const wtActive = isWorktree && sess.worktreeStatus !== "cleaned";
  const wtHasConflict = Boolean(wtActive && wtStatus && wtStatus.conflictFiles.length > 0);
  const wtMissing = Boolean(wtActive && wtStatus && !wtStatus.exists);
  const wtBehind = wtActive && wtStatus ? wtStatus.behind : 0;
  const hasMetaLine = Boolean(
    showProjectSub ||
      isWorktree ||
      wtBehind > 0 ||
      subagentCount > 0 ||
      sess.archived ||
      (isChildNode && sess.workerRole),
  );

  const handleSyncWorktree = async () => {
    if (!projectRootPath || !sess.worktreePath || !sess.worktreeBaseBranch) return;
    uiActions.closeMenu();
    const store = useAppStore.getState();
    try {
      const res = await window.agyDesktop.worktree.sync(
        projectRootPath,
        sess.worktreePath,
        sess.worktreeBaseBranch,
      );
      await store.refreshWorktreeStatus(sess.id);
      if (res.ok) {
        store.showToast(t("wtSyncedSuccess"), "success");
      } else {
        store.showToast(res.conflicted ? t("wtSyncConflict") : res.message, "error");
      }
    } catch (err) {
      store.showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  return (
    <div className="flex flex-col">
      <div
        className={`group relative flex items-center justify-between gap-1 rounded-xl border px-2 py-1.5 text-[12.5px] transition-colors ${
          isSelected
            ? "border-[var(--border-subtle)] bg-[var(--bg-active)] text-[var(--text-primary)]"
            : "border-transparent text-[var(--text-secondary)] hover:border-[var(--border-subtle)]/70 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        } ${sess.archived ? "opacity-65" : ""}`}
      >
        {isSelected && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-2 bottom-2 left-0.5 w-[2.5px] rounded-full bg-[var(--text-primary)]/75"
          />
        )}

        {isRenaming ? (
          <input
            ref={renameInputRef}
            type="text"
            maxLength={80}
            autoComplete="off"
            aria-label={i18n.language.startsWith("zh") ? "重命名会话" : "Rename session"}
            value={renameDraft}
            onChange={(e) => uiActions.setRenameDraft(e.target.value)}
            onBlur={() => uiActions.commitRename(sess)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") {
                e.preventDefault();
                uiActions.commitRename(sess);
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                uiActions.cancelRename();
              }
            }}
            className="w-full rounded-lg bg-[var(--ds-tile)] px-2 py-0.5 text-[12.5px] text-[var(--text-primary)] outline-none ring-1 ring-[var(--border-strong)]"
          />
        ) : (
          <>
            {hasChildren && (
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={
                  expanded
                    ? t("subagentCollapseChildren")
                    : t("subagentExpandChildren", { count: subagentCount })
                }
                title={
                  expanded
                    ? t("subagentCollapseChildren")
                    : t("subagentExpandChildren", { count: subagentCount })
                }
                onClick={(e) => {
                  e.stopPropagation();
                  uiActions.toggleTreeExpanded(sess.id);
                }}
                className="mt-[3px] -ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                {expanded ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => void useAppStore.getState().selectSession(sess.id)}
              onMouseEnter={(ev) => {
                uiActions.startHover(sess, ev.currentTarget.getBoundingClientRect());
              }}
              onMouseLeave={uiActions.clearHover}
              onContextMenu={(e) => {
                e.preventDefault();
                uiActions.openContextMenu(menuKey);
              }}
              className="flex min-w-0 flex-1 items-start gap-2 pl-0.5 text-left"
            >
              {/* Status Breathing Dot */}
              <span className="mt-[6px] flex h-2 w-2 shrink-0 items-center justify-center">
                {sidebarRunningIndicators && pendingCount > 0 ? (
                  <span
                    title={t("waitingCount", { count: pendingCount })}
                    className="h-1.5 w-1.5 rounded-full bg-[var(--status-approval)] ring-2 ring-[var(--status-approval)]/25"
                  />
                ) : sidebarRunningIndicators && isRunning ? (
                  <span
                    title={t("runningCount", { count: 1 })}
                    className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-running)] ring-2 ring-[var(--status-running)]/25"
                  />
                ) : (
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isSelected ? "bg-[var(--text-primary)]/65" : "bg-[var(--text-muted)]/40"
                    }`}
                  />
                )}
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`truncate leading-snug ${isChildNode ? "text-[11.5px]" : ""} ${
                      isSelected ? "font-medium text-[var(--text-primary)]" : ""
                    }`}
                  >
                    {sess.title === "New Session" ? t("newSession") : sess.title}
                  </span>
                </div>

                {hasMetaLine && (
                  <div className="mt-0.5 flex items-center gap-1.5 overflow-hidden text-[10px] text-[var(--text-muted)]">
                    {isChildNode && sess.workerRole && (
                      <span className="max-w-[100px] shrink-0 truncate rounded bg-[var(--ds-tile)] px-1 py-px text-[9.5px] text-[var(--text-secondary)]">
                        {sess.workerRole}
                      </span>
                    )}
                    {showProjectSub && <span className="truncate">{projectName}</span>}
                    {isWorktree && (
                      <span
                        title={sess.worktreeBranch ?? undefined}
                        className={`inline-flex max-w-[110px] shrink-0 items-center gap-0.5 rounded px-1 py-px font-mono text-[9.5px] font-medium ${
                          wtMissing || wtHasConflict
                            ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                            : sess.worktreeStatus === "merged"
                              ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                              : sess.worktreeStatus === "cleaned"
                                ? "bg-[var(--ds-tile)] text-[var(--text-muted)]"
                                : "bg-[var(--status-running)]/12 text-[var(--status-running)]"
                        }`}
                      >
                        <GitBranch className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">
                          {wtMissing
                            ? t("wtBadgeMissing")
                            : wtHasConflict
                              ? t("wtBadgeConflict")
                              : sess.worktreeStatus === "merged"
                                ? t("wtBadgeMerged")
                                : sess.worktreeStatus === "cleaned"
                                  ? t("wtBadgeCleaned")
                                  : sess.worktreeBranch || t("wtBadgeIsolated")}
                        </span>
                      </span>
                    )}
                    {wtBehind > 0 && !wtMissing && (
                      <span className="shrink-0 rounded bg-[var(--status-warning)]/15 px-1 py-px font-mono text-[9.5px] text-[var(--status-warning)]">
                        ↓{wtBehind}
                      </span>
                    )}
                    {subagentCount > 0 && (
                      <span
                        className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px font-mono text-[9.5px] ${
                          subagentRunningCount > 0
                            ? "bg-[var(--status-running)]/12 font-medium text-[var(--status-running)]"
                            : "bg-[var(--ds-tile)] text-[var(--text-secondary)]"
                        }`}
                      >
                        <Bot className="h-2.5 w-2.5 opacity-80" />
                        <span>
                          {subagentRunningCount > 0
                            ? `${subagentRunningCount}/${subagentCount}`
                            : subagentCount}
                        </span>
                      </span>
                    )}
                    {sess.archived && (
                      <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1 py-px text-[9.5px] text-[var(--text-muted)]">
                        {t("archivedTag")}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-0.5">
              {pendingCount > 0 && sidebarRunningIndicators && (
                <span className="mr-0.5 rounded-full bg-[var(--status-approval)]/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--status-approval)]">
                  {pendingCount}
                </span>
              )}

              {/* Rest state: crisp relative timestamp */}
              <span
                className={`text-[10.5px] tabular-nums text-[var(--text-muted)] transition-opacity ${
                  isMenuOpen ? "opacity-0" : "group-hover:opacity-0 group-focus-within:opacity-0"
                }`}
              >
                {formatRelativeTime(sess.updatedAt, t)}
              </span>

              {/* Hover / Focus Quick Actions: Pin / Copy Ref / More */}
              <div
                className={`absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-0.5 rounded-lg pl-1 transition-opacity ${
                  isSelected
                    ? "bg-[var(--bg-active)]"
                    : "bg-[var(--bg-sidebar)] group-hover:bg-[var(--bg-hover)]"
                } ${
                  isMenuOpen
                    ? "opacity-100 pointer-events-auto"
                    : "opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto"
                }`}
              >
                <button
                  type="button"
                  title={sess.pinned ? t("unpin") : t("pin")}
                  aria-label={sess.pinned ? t("unpin") : t("pin")}
                  onClick={(e) => {
                    e.stopPropagation();
                    void useAppStore
                      .getState()
                      .updateSession({ id: sess.id, pinned: !sess.pinned });
                  }}
                  className={`rounded-md p-1 transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] ${
                    sess.pinned ? "text-[var(--status-warning)]" : "text-[var(--text-muted)]"
                  }`}
                >
                  {sess.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                </button>
                <button
                  type="button"
                  title={t("copySessionRefTooltip")}
                  aria-label={t("copySessionRef")}
                  onClick={(e) => {
                    e.stopPropagation();
                    void useAppStore.getState().copySessionRef(sess.id);
                  }}
                  className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--status-approval)]"
                >
                  <Link2 className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  data-sidebar-menu
                  aria-label="Session actions"
                  aria-expanded={isMenuOpen}
                  aria-haspopup="menu"
                  onClick={(e) => {
                    e.stopPropagation();
                    uiActions.toggleMenu(menuKey, isMenuOpen);
                  }}
                  className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </>
        )}

        {isMenuOpen && (
          <div
            data-sidebar-menu
            role="menu"
            className="absolute top-full right-1 z-40 mt-1 w-44 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => uiActions.startRename(menuKey, sess.title)}
              className={MENU_ITEM_CLS}
            >
              <Pencil className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("rename")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                uiActions.closeMenu();
                void useAppStore.getState().updateSession({ id: sess.id, pinned: !sess.pinned });
              }}
              className={MENU_ITEM_CLS}
            >
              {sess.pinned ? (
                <PinOff className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              ) : (
                <Pin className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              )}
              <span>{sess.pinned ? t("unpin") : t("pin")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={isRunning}
              onClick={() => {
                uiActions.closeMenu();
                void useAppStore.getState().forkSession(sess.id);
              }}
              className={MENU_ITEM_DISABLED_CLS}
            >
              <GitFork className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("createBranch")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={isSelected}
              onClick={() => {
                uiActions.closeMenu();
                useAppStore.getState().openSplitSession(sess.id);
              }}
              className={MENU_ITEM_DISABLED_CLS}
            >
              <Columns2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{i18n.language.startsWith("zh") ? "右侧分屏打开" : "Split Right"}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                uiActions.closeMenu();
                void useAppStore.getState().copySessionRef(sess.id);
              }}
              title={t("copySessionRefTooltip")}
              className={MENU_ITEM_CLS}
            >
              <Link2 className="h-3.5 w-3.5 text-[var(--status-approval)]" />
              <span>{t("copySessionRef")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                uiActions.closeMenu();
                void useAppStore.getState().copySessionContext(sess.id);
              }}
              title={t("copySessionContextTooltip")}
              className={MENU_ITEM_CLS}
            >
              <ClipboardCopy className="h-3.5 w-3.5 text-[var(--status-success)]" />
              <span>{t("copySessionContext")}</span>
            </button>
            {(
              [
                ["markdown", t("exportMarkdown"), FileText, "text-[var(--text-secondary)]"],
                ["json", t("exportJson"), FileCode, "text-[var(--text-secondary)]"],
                ["pdf", t("exportPdf"), FileText, "text-[var(--status-error)]"],
                ["png", t("exportPng"), ImageIcon, "text-[var(--prism-2)]"],
              ] as const
            ).map(([fmt, label, Icon, cls]) => (
              <button
                key={fmt}
                type="button"
                role="menuitem"
                onClick={() => {
                  uiActions.closeMenu();
                  void useAppStore.getState().exportSession(sess.id, fmt);
                }}
                className={MENU_ITEM_CLS}
              >
                <Icon className={`h-3.5 w-3.5 ${cls}`} />
                <span>{label}</span>
              </button>
            ))}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                uiActions.closeMenu();
                void useAppStore
                  .getState()
                  .updateSession({ id: sess.id, archived: !sess.archived });
              }}
              className={MENU_ITEM_CLS}
            >
              {sess.archived ? (
                <ArchiveRestore className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              ) : (
                <Archive className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              )}
              <span>{sess.archived ? t("restore") : t("archive")}</span>
            </button>
            {wtActive && sess.worktreePath && (
              <>
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <button
                  type="button"
                  role="menuitem"
                  disabled={wtMissing}
                  onClick={() => {
                    uiActions.closeMenu();
                    useAppStore.getState().openWorktreeMergeModal(sess.id);
                  }}
                  className={MENU_ITEM_DISABLED_CLS}
                >
                  <GitMerge className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span>{t("wtMergeIntoProject")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={wtMissing}
                  onClick={() => void handleSyncWorktree()}
                  className={MENU_ITEM_DISABLED_CLS}
                >
                  <RefreshCw className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span>{t("wtSyncFromProject")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={wtMissing}
                  onClick={() => {
                    uiActions.closeMenu();
                    if (sess.worktreePath) {
                      void window.agyDesktop.worktree.openFolder(sess.worktreePath);
                    }
                  }}
                  className={MENU_ITEM_DISABLED_CLS}
                >
                  <FolderOpen className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span>{t("wtOpenFolder")}</span>
                </button>
              </>
            )}
            <div className="my-1 h-px bg-[var(--border-subtle)]" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                // Deleting an unmerged active isolated session requires explicit worktree cleanup confirmation
                if (
                  isWorktree &&
                  sess.worktreeStatus !== "merged" &&
                  sess.worktreeStatus !== "cleaned"
                ) {
                  uiActions.closeMenu();
                  uiActions.clearDeleteConfirm();
                  useAppStore.getState().openWorktreeDeleteModal(sess.id);
                  return;
                }
                if (confirmDelete) {
                  uiActions.closeMenu();
                  uiActions.clearDeleteConfirm();
                  void useAppStore.getState().deleteSession(sess.id);
                } else {
                  uiActions.armDeleteConfirm(sess.id);
                }
              }}
              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                confirmDelete
                  ? "bg-[var(--status-error)]/15 font-medium text-[var(--status-error)]"
                  : "text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{confirmDelete ? t("confirmDelete") : t("delete")}</span>
            </button>
          </div>
        )}
      </div>
      {expanded && children}
    </div>
  );
});
