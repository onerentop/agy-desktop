import type { Project, Session, WorktreeProbeResult } from "@agy-desktop/shared";
import {
  Archive,
  BookOpen,
  Brain,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderCog,
  FolderGit2,
  FolderOpen,
  GitBranch,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Server,
  Star,
} from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { PAGE_LIMIT } from "./sidebarUtils.ts";

export interface ProjectSectionItemProps {
  project: Project;
  isCollapsed: boolean;
  projSessions: Session[];
  showAll: boolean;
  runningCount: number;
  waitingCount: number;
  sidebarRunningIndicators: boolean;
  remoteHostName: string | undefined;
  isProjMenuOpen: boolean;
  isRenamingProj: boolean;
  projectNameDraft: string;
  projectRenameInputRef: RefObject<HTMLInputElement | null>;
  worktreeProbe: WorktreeProbeResult | undefined;
  onToggleCollapsed: (projectId: string) => void;
  onOpenContextMenu: (projectId: string) => void;
  onToggleMenu: (projectId: string, isCurrentlyOpen: boolean) => void;
  onCloseMenu: () => void;
  onStartRename: (projectId: string, name: string) => void;
  onProjectNameDraftChange: (value: string) => void;
  onCommitRename: (proj: Project) => void;
  onCancelRename: () => void;
  onExpandLimit: (projectId: string) => void;
  renderSessionRow: (sess: Session) => ReactNode;
}

export function ProjectSectionItem({
  project: proj,
  isCollapsed,
  projSessions,
  showAll,
  runningCount,
  waitingCount,
  sidebarRunningIndicators,
  remoteHostName,
  isProjMenuOpen,
  isRenamingProj,
  projectNameDraft,
  projectRenameInputRef,
  worktreeProbe,
  onToggleCollapsed,
  onOpenContextMenu,
  onToggleMenu,
  onCloseMenu,
  onStartRename,
  onProjectNameDraftChange,
  onCommitRename,
  onCancelRename,
  onExpandLimit,
  renderSessionRow,
}: ProjectSectionItemProps) {
  const { t, i18n } = useTranslation();
  const localApps = useAppStore((s) => s.localApps);

  const visibleSessions = showAll ? projSessions : projSessions.slice(0, PAGE_LIMIT);
  const hiddenCount = projSessions.length - visibleSessions.length;

  return (
    <div>
      <div className="group relative flex items-center justify-between gap-1 rounded-lg px-1.5 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]">
        {isRenamingProj ? (
          <input
            ref={projectRenameInputRef}
            type="text"
            maxLength={80}
            autoComplete="off"
            aria-label={i18n.language.startsWith("zh") ? "重命名项目" : "Rename project"}
            value={projectNameDraft}
            onChange={(e) => onProjectNameDraftChange(e.target.value)}
            onBlur={() => void onCommitRename(proj)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") {
                e.preventDefault();
                void onCommitRename(proj);
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                onCancelRename();
              }
            }}
            className="w-full rounded-lg bg-[var(--ds-tile)] px-2 py-0.5 text-xs text-[var(--text-primary)] outline-none ring-1 ring-[var(--border-strong)]"
          />
        ) : (
          <>
            <button
              type="button"
              onClick={() => onToggleCollapsed(proj.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                onOpenContextMenu(proj.id);
              }}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              {isCollapsed ? (
                <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
              ) : (
                <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
              )}
              {proj.pinned ? (
                <Star className="h-3.5 w-3.5 shrink-0 fill-current text-[var(--status-warning)]" />
              ) : proj.remoteHostId ? (
                <Server className="h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />
              ) : (
                <FolderGit2 className="h-3.5 w-3.5 shrink-0 opacity-65" />
              )}
              <span className="truncate text-[var(--text-primary)]">{proj.name}</span>
              {proj.remoteHostId && (
                <span
                  title={proj.remotePath ?? undefined}
                  className="inline-flex shrink-0 items-center rounded bg-[var(--status-running)]/12 px-1 py-px text-[9.5px] font-medium text-[var(--status-running)]"
                >
                  {remoteHostName || t("sshBadgePrefix")}
                </span>
              )}
              {proj.roots.length > 1 && (
                <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1 py-px font-mono text-[9.5px] text-[var(--text-muted)]">
                  +{proj.roots.length - 1}
                </span>
              )}
            </button>

            {/* Project-level Running / Waiting Pills (visible even when collapsed) */}
            {sidebarRunningIndicators && (runningCount > 0 || waitingCount > 0) && (
              <div className="flex shrink-0 items-center gap-1">
                {runningCount > 0 && (
                  <span
                    title={t("runningCount", { count: runningCount })}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--status-running)]/12 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--status-running)]"
                  >
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-running)]" />
                    {runningCount}
                  </span>
                )}
                {waitingCount > 0 && (
                  <span
                    title={t("waitingCount", { count: waitingCount })}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--status-approval)]/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--status-approval)]"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-approval)]" />
                    {waitingCount}
                  </span>
                )}
              </div>
            )}

            <div
              className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                isProjMenuOpen
                  ? "opacity-100"
                  : "opacity-0 focus-within:opacity-100 group-hover:opacity-100"
              }`}
            >
              <button
                type="button"
                title={t("newSession")}
                onClick={() =>
                  void useAppStore.getState().createSession(proj.id, { reuseEmpty: true })
                }
                className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-sidebar-menu
                aria-label="Project actions"
                aria-expanded={isProjMenuOpen}
                aria-haspopup="menu"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMenu(proj.id, isProjMenuOpen);
                }}
                className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>
          </>
        )}

        {isProjMenuOpen && (
          <div
            data-sidebar-menu
            role="menu"
            className="absolute top-full right-1 z-40 mt-1 w-56 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
          >
            {(() => {
              const disabled = worktreeProbe ? !worktreeProbe.canCreate : false;
              return (
                <button
                  type="button"
                  role="menuitem"
                  disabled={disabled}
                  title={worktreeProbe?.reason ?? undefined}
                  onClick={() => {
                    onCloseMenu();
                    void useAppStore.getState().createIsolatedSession(proj.id);
                  }}
                  className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
                >
                  <span className="flex items-center gap-2">
                    <GitBranch className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>{t("wtNewIsolated")}</span>
                  </span>
                  {worktreeProbe?.reason && (
                    <span className="mt-0.5 pl-5 text-[10px] text-[var(--text-muted)]">
                      {worktreeProbe.reason}
                    </span>
                  )}
                </button>
              );
            })()}
            <div className="my-1 h-px bg-[var(--border-subtle)]" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMenu();
                useAppStore.getState().openProjectEditor({ mode: "edit", projectId: proj.id });
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <FolderCog className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("editProject")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMenu();
                useAppStore.getState().openInstructionsModal(proj.id);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <BookOpen className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("projectInstructionsMenu")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMenu();
                useAppStore.getState().openMemoryModal(proj.id);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Brain className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("projectMemoryMenu")}</span>
            </button>
            <div className="my-1 h-px bg-[var(--border-subtle)]" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMenu();
                void useAppStore.getState().revealProjectInFolder(proj.rootPath);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("openInExplorer")}</span>
            </button>
            {localApps
              .filter((a) => a.supportsWorkspace && a.id !== "file-explorer")
              .slice(0, 4)
              .map((app) => (
                <button
                  key={app.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseMenu();
                    void window.agyDesktop.localApps
                      .openWorkspace(app.id, proj.rootPath)
                      .then(() =>
                        useAppStore
                          .getState()
                          .showToast(t("openInAppOpened", { app: app.name }), "success"),
                      )
                      .catch((err: unknown) =>
                        useAppStore
                          .getState()
                          .showToast(err instanceof Error ? err.message : String(err), "error"),
                      );
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="truncate">{app.name}</span>
                </button>
              ))}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMenu();
                onStartRename(proj.id, proj.name);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Pencil className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("rename")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMenu();
                void useAppStore.getState().updateProject({ id: proj.id, pinned: !proj.pinned });
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {proj.pinned ? (
                <PinOff className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              ) : (
                <Pin className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              )}
              <span>{proj.pinned ? t("unpin") : t("pin")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={async () => {
                onCloseMenu();
                const store = useAppStore.getState();
                await store.updateProject({ id: proj.id, archived: true });
                store.showToast(t("projectArchived"), "info");
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Archive className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("archive")}</span>
            </button>
          </div>
        )}
      </div>

      {!isCollapsed && (
        <div className="ml-3 mt-0.5 flex flex-col gap-0.5 border-l border-[var(--border-subtle)]/70 pl-2">
          {visibleSessions.map((sess) => renderSessionRow(sess))}
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => onExpandLimit(proj.id)}
              className="rounded-lg px-2 py-1 text-left text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {t("loadMore", { count: hiddenCount })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
