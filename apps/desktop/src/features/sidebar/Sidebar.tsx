import {
  ChevronDown,
  ChevronRight,
  FolderGit2,
  FolderPlus,
  MessageSquare,
  Pin,
  Plus,
  Search,
  Settings,
  Trash2,
} from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function Sidebar() {
  const { t } = useTranslation();
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const projects = useAppStore((s) => s.projects);
  const sessions = useAppStore((s) => s.sessions);
  const collapsedProjects = useAppStore((s) => s.collapsedProjects);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const destination = useAppStore((s) => s.destination);
  const authStatus = useAppStore((s) => s.authStatus);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);

  const selectSession = useAppStore((s) => s.selectSession);
  const createSession = useAppStore((s) => s.createSession);
  const deleteSession = useAppStore((s) => s.deleteSession);
  const updateSession = useAppStore((s) => s.updateSession);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const toggleProjectCollapsed = useAppStore((s) => s.toggleProjectCollapsed);
  const setDestination = useAppStore((s) => s.setDestination);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);

  const dragging = useRef(false);

  const onMouseDownResize = () => {
    dragging.current = true;
    const onMove = (ev: MouseEvent) => {
      if (!dragging.current) return;
      setSidebarWidth(ev.clientX);
    };
    const onUp = () => {
      dragging.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (sidebarCollapsed) {
    return (
      <aside className="flex w-[52px] shrink-0 flex-col items-center justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] py-3">
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => void createSession(projects[0]?.id ?? null)}
            title={t("newSession")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            title={t("search")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => void openProjectDialog()}
            title={t("addProject")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FolderPlus className="h-4 w-4" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => setDestination("settings")}
          title={t("settings")}
          className={`flex h-8 w-8 items-center justify-center rounded-lg ${
            destination === "settings"
              ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          }`}
        >
          <Settings className="h-4 w-4" />
        </button>
      </aside>
    );
  }

  const tempSessions = sessions.filter((s) => s.projectId === null);

  const renderSessionRow = (sess: (typeof sessions)[number]) => {
    const isActive = destination === "chat" && activeSessionId === sess.id;
    const isRunning = runningSessions[sess.id] === true;
    const pendingCount =
      (pendingPermissionsBySession[sess.id]?.length ?? 0) +
      (pendingAsksBySession[sess.id]?.length ?? 0);

    return (
      <div
        key={sess.id}
        className={`group flex items-center justify-between rounded-lg px-2 py-1 text-[13px] transition-colors ${
          isActive
            ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        }`}
      >
        <button
          type="button"
          onClick={() => void selectSession(sess.id)}
          className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left"
        >
          {pendingCount > 0 ? (
            <span
              title="Approval waiting"
              className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-warning)]"
            />
          ) : isRunning ? (
            <span
              title="Running"
              className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--status-success)]"
            />
          ) : (
            <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" />
          )}
          <span className="truncate">{sess.title}</span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
          {pendingCount > 0 && (
            <span className="mr-1 rounded bg-[var(--status-warning)]/20 px-1 text-[10px] font-medium text-[var(--status-warning)]">
              {pendingCount}
            </span>
          )}
          <button
            type="button"
            title="Pin"
            onClick={() => void updateSession({ id: sess.id, pinned: !sess.pinned })}
            className={`rounded p-1 hover:bg-[var(--bg-elevated)] ${
              sess.pinned ? "text-[var(--text-primary)] opacity-100" : ""
            }`}
          >
            <Pin className="h-3 w-3" />
          </button>
          <button
            type="button"
            title="Delete"
            onClick={() => void deleteSession(sess.id)}
            className="rounded p-1 hover:bg-[var(--bg-elevated)] hover:text-[var(--status-error)]"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside
      style={{ width: sidebarWidth }}
      className="relative flex shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]"
    >
      {/* Top Actions */}
      <div className="flex flex-col gap-1 p-2.5">
        <button
          type="button"
          onClick={() => void createSession(projects[0]?.id ?? null)}
          className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
        >
          <Plus className="h-4 w-4" />
          <span>{t("newSession")}</span>
        </button>
      </div>

      {/* Scrollable Projects & Temporary Sessions */}
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        <div className="mt-1 flex items-center justify-between px-2 py-1 text-[11px] font-medium text-[var(--text-muted)]">
          <span>{t("projects")}</span>
          <button
            type="button"
            onClick={() => void openProjectDialog()}
            title={t("addProject")}
            className="rounded p-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>

        {projects.length === 0 ? (
          <button
            type="button"
            onClick={() => void openProjectDialog()}
            className="mx-1 mt-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] px-3 py-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>{t("addProject")}</span>
          </button>
        ) : (
          <div className="flex flex-col gap-1">
            {projects.map((proj) => {
              const isCollapsed = Boolean(collapsedProjects[proj.id]);
              const projSessions = sessions.filter((s) => s.projectId === proj.id);
              return (
                <div key={proj.id} className="mt-0.5">
                  <div className="group flex items-center justify-between rounded-md px-1.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
                    <button
                      type="button"
                      onClick={() => toggleProjectCollapsed(proj.id)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <FolderGit2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      <span className="truncate text-[var(--text-primary)]">{proj.name}</span>
                    </button>
                    <button
                      type="button"
                      title={t("newSession")}
                      onClick={() => void createSession(proj.id)}
                      className="rounded p-0.5 opacity-0 hover:bg-[var(--bg-elevated)] group-hover:opacity-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {!isCollapsed && (
                    <div className="ml-2 mt-0.5 flex flex-col gap-0.5 border-l border-[var(--border-subtle)] pl-2">
                      {projSessions.map(renderSessionRow)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Temporary Sessions */}
        <div className="mt-4 flex items-center justify-between px-2 py-1 text-[11px] font-medium text-[var(--text-muted)]">
          <span>{t("temporary")}</span>
          <button
            type="button"
            onClick={() => void createSession(null)}
            title={t("newSession")}
            className="rounded p-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="flex flex-col gap-0.5">{tempSessions.map(renderSessionRow)}</div>
      </div>

      {/* Footer: Antigravity status + Settings */}
      <div className="border-t border-[var(--border-subtle)] p-2">
        <button
          type="button"
          onClick={() => setDestination("settings")}
          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13px] transition-colors ${
            destination === "settings"
              ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span className="flex items-center gap-2">
            <Settings className="h-4 w-4" />
            <span>{t("settings")}</span>
          </span>
          <span className="flex items-center gap-1.5 text-[11px]">
            <span
              className={`h-2 w-2 rounded-full ${
                authStatus?.authenticated
                  ? "bg-[var(--status-success)]"
                  : "bg-[var(--status-warning)]"
              }`}
            />
            <span className="text-[var(--text-muted)]">
              {authStatus?.authenticated ? "AGY" : "Login"}
            </span>
          </span>
        </button>
      </div>

      {/* Resize handle */}
      <hr
        aria-orientation="vertical"
        onMouseDown={onMouseDownResize}
        className="absolute top-0 right-0 m-0 h-full w-1 cursor-col-resize border-0 bg-transparent hover:bg-[var(--border-strong)]"
      />
    </aside>
  );
}
