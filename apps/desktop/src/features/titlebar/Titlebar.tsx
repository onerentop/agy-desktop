import { ArrowLeft, ArrowRight, GitBranch, PanelLeft, PanelRight, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function Titlebar() {
  const { t } = useTranslation();
  const isMac = window.agyDesktop.platform === "darwin";
  const modLabel = isMac ? "⌘" : "Ctrl+";

  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);
  const reviewStatus = useAppStore((s) => s.reviewStatus);
  const navIndex = useAppStore((s) => s.navIndex);
  const navHistory = useAppStore((s) => s.navHistory);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);

  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed);
  const navigateBack = useAppStore((s) => s.navigateBack);
  const navigateForward = useAppStore((s) => s.navigateForward);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const updateSession = useAppStore((s) => s.updateSession);
  const showToast = useAppStore((s) => s.showToast);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeProject = activeSession?.projectId
    ? (allProjects.find((p) => p.id === activeSession.projectId) ?? null)
    : null;

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (activeSessionId !== undefined) {
      setEditingTitle(false);
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (editingTitle) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingTitle]);

  const startEditingTitle = () => {
    if (!activeSession) return;
    setTitleDraft(activeSession.title);
    setEditingTitle(true);
  };

  const commitTitle = async () => {
    if (!activeSession) {
      setEditingTitle(false);
      return;
    }
    const trimmed = titleDraft.trim().slice(0, 80);
    setEditingTitle(false);
    if (!trimmed || trimmed === activeSession.title) return;
    await updateSession({ id: activeSession.id, title: trimmed });
    showToast(t("sessionRenamed"), "success");
  };

  return (
    <header
      className={`titlebar-drag flex h-[46px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 ${
        isMac ? "pl-[80px]" : "pr-[144px]"
      }`}
    >
      <div className="titlebar-no-drag flex min-w-0 items-center gap-1.5">
        {sidebarCollapsed && (
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            title={`${t("toggleSidebar")} (${modLabel}B)`}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
        )}

        <button
          type="button"
          onClick={navigateBack}
          disabled={navIndex <= 0}
          title={`${t("back")} (${modLabel}[)`}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={navigateForward}
          disabled={navIndex >= navHistory.length - 1}
          title={`${t("forward")} (${modLabel}])`}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </button>

        {/* Project breadcrumb / Inline editable session title */}
        <div className="ml-1.5 flex min-w-0 items-center gap-1.5 text-[13px]">
          {activeSession ? (
            <>
              {activeProject && (
                <>
                  <span
                    title={activeProject.rootPath}
                    className="max-w-[160px] shrink-0 truncate text-[var(--text-secondary)]"
                  >
                    {activeProject.name}
                  </span>
                  <span className="shrink-0 text-[var(--text-muted)]">/</span>
                </>
              )}

              {editingTitle ? (
                <input
                  ref={inputRef}
                  type="text"
                  value={titleDraft}
                  maxLength={80}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => void commitTitle()}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void commitTitle();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setEditingTitle(false);
                    }
                  }}
                  className="w-60 min-w-[120px] rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[13px] font-medium text-[var(--text-primary)] outline-none ring-1 ring-[var(--border-strong)]"
                />
              ) : (
                <button
                  type="button"
                  onClick={startEditingTitle}
                  title={t("rename")}
                  className="truncate rounded px-1.5 py-0.5 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  {activeSession.title}
                </button>
              )}
            </>
          ) : (
            <span className="truncate font-medium text-[var(--text-primary)]">{t("appName")}</span>
          )}
        </div>

        {reviewStatus?.isGitRepo && reviewStatus.branch && (
          <button
            type="button"
            onClick={() => setWorkPanelOpen(true, "review")}
            className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <GitBranch className="h-3 w-3" />
            <span className="max-w-[120px] truncate">{reviewStatus.branch}</span>
            {reviewStatus.dirtyCount > 0 && (
              <span className="text-[var(--status-running)]">*{reviewStatus.dirtyCount}</span>
            )}
          </button>
        )}
      </div>

      <div className="titlebar-no-drag flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <Search className="h-3.5 w-3.5" />
          <span>{t("search")}</span>
          <kbd className="rounded bg-[var(--bg-elevated)] px-1 text-[10px] text-[var(--text-muted)]">
            {modLabel}K
          </kbd>
        </button>

        <button
          type="button"
          onClick={() => setWorkPanelOpen(!workPanelOpen)}
          title={`${t("workPanel")} (${modLabel}J)`}
          className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-xs transition-colors ${
            workPanelOpen
              ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <PanelRight className="h-4 w-4" />
          <span className="hidden sm:inline">{t("workPanel")}</span>
        </button>
      </div>
    </header>
  );
}
