import type { ProjectRoot } from "@agy-desktop/shared";
import {
  Bot,
  FolderTree,
  GitCompareArrows,
  Globe,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Plus,
  Puzzle,
  RefreshCw,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore, type WorkPanelTab } from "../../stores/appStore.ts";
import { SandboxedPluginFrame } from "../extensions/SandboxedPluginFrame.tsx";
import { FilesTab } from "./FilesTab.tsx";
import { PreviewTab } from "./PreviewTab.tsx";
import { ReviewTab } from "./ReviewTab.tsx";
import { SideChatTab } from "./SideChatTab.tsx";
import { WorkersTab } from "./WorkersTab.tsx";

const CORE_TABS = [
  { id: "review", icon: GitCompareArrows },
  { id: "files", icon: FolderTree },
  { id: "preview", icon: Globe },
  { id: "workers", icon: Bot },
  { id: "side-chat", icon: MessageSquareText },
] as const;

export function WorkPanel() {
  const { t } = useTranslation();
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);
  const workPanelTab = useAppStore((s) => s.workPanelTab);
  const workPanelWidth = useAppStore((s) => s.workPanelWidth);
  const workPanelMaximized = useAppStore((s) => s.workPanelMaximized);
  const commandPaletteOpen = useAppStore((s) => s.commandPaletteOpen);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const projectEditorTarget = useAppStore((s) => s.projectEditorTarget);
  const instructionsModalProjectId = useAppStore((s) => s.instructionsModalProjectId);
  const memoryModalProjectId = useAppStore((s) => s.memoryModalProjectId);
  const worktreeMergeModalSessionId = useAppStore((s) => s.worktreeMergeModalSessionId);
  const worktreeDeleteModalSessionId = useAppStore((s) => s.worktreeDeleteModalSessionId);
  const closeModalOpen = useAppStore((s) => s.closeModalOpen);
  const notificationsOpen = useAppStore((s) => s.notificationsOpen);
  const lightboxOpen = useAppStore((s) => s.lightboxOpen);
  const cloneModalOpen = useAppStore((s) => s.cloneModalOpen);
  const onboardingOpen = useAppStore((s) => s.onboardingOpen);
  const releaseNotesOpen = useAppStore((s) => s.releaseNotesOpen);
  const liveVoiceOpen = useAppStore((s) => s.liveVoiceOpen);
  const openFloatingWidgets = useAppStore((s) => s.openFloatingWidgets);
  const mainView = useAppStore((s) => s.mainView);
  const plugins = useAppStore((s) => s.plugins);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);
  const reviewStatus = useAppStore((s) => s.reviewStatus);
  const workersByParent = useAppStore((s) => s.workersByParent);

  const setWorkPanelTab = useAppStore((s) => s.setWorkPanelTab);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const setWorkPanelWidth = useAppStore((s) => s.setWorkPanelWidth);
  const resetWorkPanelWidth = useAppStore((s) => s.resetWorkPanelWidth);
  const setWorkPanelMaximized = useAppStore((s) => s.setWorkPanelMaximized);

  const dragging = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [tabMenu, setTabMenu] = useState<{ tab: WorkPanelTab; x: number; y: number } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    if (!workPanelOpen) {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    }
  }, [workPanelOpen]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!tabMenu) return;
    const close = () => setTabMenu(null);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setTabMenu(null);
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [tabMenu]);

  const pluginViews = useMemo(() => {
    const out: Array<{ tabId: `plugin:${string}`; title: string; html: string }> = [];
    for (const p of plugins) {
      if (!p.enabled) continue;
      for (const v of p.resolvedViews) {
        out.push({ tabId: `plugin:${v.id}`, title: v.title, html: v.html });
      }
    }
    return out;
  }, [plugins]);

  if (!workPanelOpen) return null;

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeProject = activeSession?.projectId
    ? (allProjects.find((p) => p.id === activeSession.projectId) ?? null)
    : null;
  const mainProjectPath = activeProject?.rootPath ?? null;
  const effectiveProjectPath = activeSession?.worktreePath ?? mainProjectPath;
  const effectiveRoots: ProjectRoot[] = activeSession?.worktreePath
    ? [
        {
          id: "worktree-root",
          projectId: activeProject?.id ?? "worktree",
          path: activeSession.worktreePath,
          isPrimary: true,
          sortOrder: 0,
          createdAt: activeSession.createdAt,
        },
      ]
    : (activeProject?.roots ?? []);

  const anyModalOverlayOpen =
    commandPaletteOpen ||
    settingsOpen ||
    projectEditorTarget !== null ||
    instructionsModalProjectId !== undefined ||
    memoryModalProjectId !== null ||
    worktreeMergeModalSessionId !== null ||
    worktreeDeleteModalSessionId !== null ||
    closeModalOpen ||
    notificationsOpen ||
    lightboxOpen ||
    cloneModalOpen ||
    onboardingOpen ||
    releaseNotesOpen ||
    liveVoiceOpen ||
    tabMenu !== null ||
    isResizing ||
    Object.values(openFloatingWidgets).some(Boolean) ||
    mainView !== "chat";

  const activePluginView = pluginViews.find((v) => v.tabId === workPanelTab) ?? null;
  const effectiveWorkerParentId = activeSession?.parentSessionId ?? activeSessionId;
  const workerCount = effectiveWorkerParentId
    ? (workersByParent[effectiveWorkerParentId]?.length ?? 0)
    : 0;

  const onMouseDownResize = (ev: React.MouseEvent) => {
    if (workPanelMaximized) return;
    ev.preventDefault();
    dragCleanupRef.current?.();
    dragging.current = true;
    setIsResizing(true);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (moveEv: MouseEvent) => {
      if (!dragging.current) return;
      setWorkPanelWidth(window.innerWidth - moveEv.clientX);
    };
    const cleanup = () => {
      dragging.current = false;
      setIsResizing(false);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
      window.removeEventListener("blur", cleanup);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
    window.addEventListener("blur", cleanup);
  };

  return (
    <aside
      style={workPanelMaximized ? undefined : { width: workPanelWidth }}
      className={`relative flex flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-canvas)] ${
        workPanelMaximized ? "min-w-0 flex-1" : "shrink-0"
      }`}
    >
      {/* Full-height resize handle extending slightly left so native WebContentsView never steals hover/drag */}
      {!workPanelMaximized && (
        <hr
          aria-orientation="vertical"
          onMouseDown={onMouseDownResize}
          onDoubleClick={resetWorkPanelWidth}
          className={`absolute top-0 -left-2 z-30 m-0 h-full w-3 cursor-col-resize border-0 bg-transparent select-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-[2px] after:-translate-x-1/2 after:transition-colors after:content-[''] ${
            isResizing
              ? "after:bg-[var(--accent-neutral)]"
              : "after:bg-transparent hover:after:bg-[var(--border-strong)]"
          }`}
        />
      )}

      {/* Option A Unified Minimal Top Navigation Bar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2">
        <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
          {CORE_TABS.map(({ id: tab, icon: Icon }) => {
            const active = workPanelTab === tab;
            const badgeCount =
              tab === "review"
                ? (reviewStatus?.dirtyCount ?? 0)
                : tab === "workers"
                  ? workerCount
                  : 0;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setWorkPanelTab(tab)}
                onContextMenu={(ev) => {
                  ev.preventDefault();
                  setTabMenu({ tab, x: ev.clientX, y: ev.clientY });
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] font-medium transition-colors ${
                  active
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    active ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"
                  }`}
                />
                <span>
                  {tab === "side-chat" ? (t("sideChatTab") === "sideChatTab" ? "侧边追问" : t("sideChatTab")) : t(tab)}
                </span>
                {badgeCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0 font-mono text-[9.5px] leading-4 ${
                      active
                        ? "bg-indigo-500/20 text-indigo-300"
                        : "bg-[var(--ds-tile)] text-[var(--text-muted)]"
                    }`}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
          {pluginViews.map((pv) => {
            const active = workPanelTab === pv.tabId;
            return (
              <button
                key={pv.tabId}
                type="button"
                onClick={() => setWorkPanelTab(pv.tabId)}
                onContextMenu={(ev) => {
                  ev.preventDefault();
                  setTabMenu({ tab: pv.tabId, x: ev.clientX, y: ev.clientY });
                }}
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium transition-colors ${
                  active
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Puzzle className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                <span>{pv.title}</span>
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => setWorkPanelMaximized(!workPanelMaximized)}
            title={workPanelMaximized ? t("restorePanel") : t("maximizePanel")}
            className="rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {workPanelMaximized ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setWorkPanelOpen(false)}
            title={t("close")}
            className="rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {workPanelTab === "review" && (
          <ReviewTab
            key={`review-${refreshNonce}`}
            session={activeSession}
            projectPath={effectiveProjectPath}
            mainProjectPath={mainProjectPath}
          />
        )}
        {workPanelTab === "files" && (
          <FilesTab
            key={`files-${refreshNonce}`}
            projectPath={effectiveProjectPath}
            roots={effectiveRoots}
          />
        )}
        {workPanelTab === "preview" && <PreviewTab suspended={anyModalOverlayOpen} />}
        {workPanelTab === "workers" && (
          <WorkersTab key={`workers-${refreshNonce}`} parentSessionId={effectiveWorkerParentId} />
        )}
        {workPanelTab === "side-chat" && (
          <SideChatTab
            key={`side-chat-${activeSession?.id ?? "none"}-${refreshNonce}`}
            session={activeSession}
          />
        )}
        {activePluginView && (
          <SandboxedPluginFrame
            key={`${activePluginView.tabId}-${refreshNonce}`}
            pluginKey={activePluginView.tabId.replace(/^plugin:/, "")}
            title={activePluginView.title}
            html={activePluginView.html}
            className="h-full w-full border-0 bg-[var(--bg-sidebar)]"
          />
        )}
      </div>

      {/* Work Panel Tab Right-Click Context Menu */}
      {tabMenu && (
        <div
          role="menu"
          onMouseDown={(ev) => ev.stopPropagation()}
          style={{
            top: Math.min(tabMenu.y, window.innerHeight - 190),
            left: Math.min(tabMenu.x, window.innerWidth - 200),
          }}
          className="fixed z-50 w-48 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWorkPanelTab(tabMenu.tab);
              setTabMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <span>{t("workPanelMenuActivate")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWorkPanelTab(tabMenu.tab);
              if (tabMenu.tab === "preview") {
                void window.agyDesktop.preview.reload();
              } else {
                setRefreshNonce((n) => n + 1);
              }
              setTabMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>{t("workPanelMenuRefresh")}</span>
          </button>
          {tabMenu.tab === "preview" && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setWorkPanelTab("preview");
                void window.agyDesktop.preview.createTab("about:blank");
                setTabMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Plus className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("workPanelMenuNewPreviewTab")}</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWorkPanelMaximized(!workPanelMaximized);
              setTabMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            {workPanelMaximized ? (
              <Minimize2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            )}
            <span>
              {workPanelMaximized ? t("workPanelMenuRestore") : t("workPanelMenuMaximize")}
            </span>
          </button>
          <div className="my-1 h-px bg-[var(--border-subtle)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWorkPanelOpen(false);
              setTabMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
          >
            <X className="h-3.5 w-3.5" />
            <span>{t("workPanelMenuClosePanel")}</span>
          </button>
        </div>
      )}
    </aside>
  );
}
