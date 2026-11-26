import { ArrowLeft, ArrowRight, GitBranch, PanelLeft, PanelRight, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function Titlebar() {
  const { t } = useTranslation();
  const isMac = window.agyDesktop.platform === "darwin";
  const destination = useAppStore((s) => s.destination);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const reviewStatus = useAppStore((s) => s.reviewStatus);
  const navIndex = useAppStore((s) => s.navIndex);
  const navHistory = useAppStore((s) => s.navHistory);
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);
  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed);
  const navigateBack = useAppStore((s) => s.navigateBack);
  const navigateForward = useAppStore((s) => s.navigateForward);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);

  const activeSession = sessions.find((s) => s.id === activeSessionId);
  const titleText =
    destination === "settings" ? t("settings") : (activeSession?.title ?? "AGY Desktop");

  return (
    <header
      className={`titlebar-drag flex h-[46px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 ${
        isMac ? "pl-[80px]" : "pr-[144px]"
      }`}
    >
      <div className="titlebar-no-drag flex items-center gap-1.5 min-w-0">
        <button
          type="button"
          onClick={toggleSidebarCollapsed}
          title="Toggle Sidebar"
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={navigateBack}
          disabled={navIndex <= 0}
          title="Back (Ctrl+[)"
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={navigateForward}
          disabled={navIndex >= navHistory.length - 1}
          title="Forward (Ctrl+])"
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </button>

        <span className="ml-2 truncate text-[13px] font-medium text-[var(--text-primary)]">
          {titleText}
        </span>

        {destination === "chat" && reviewStatus?.isGitRepo && reviewStatus.branch && (
          <span className="ml-1 inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
            <GitBranch className="h-3 w-3" />
            <span>{reviewStatus.branch}</span>
            {reviewStatus.dirtyCount > 0 && (
              <span className="text-[var(--status-warning)]">*{reviewStatus.dirtyCount}</span>
            )}
          </span>
        )}
      </div>

      <div className="titlebar-no-drag flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <Search className="h-3.5 w-3.5" />
          <span>{t("search")}</span>
          <kbd className="rounded bg-[var(--bg-elevated)] px-1 text-[10px] text-[var(--text-muted)]">
            Ctrl+K
          </kbd>
        </button>

        {destination === "chat" && (
          <button
            type="button"
            onClick={() => setWorkPanelOpen(!workPanelOpen)}
            title={`${t("workPanel")} (Ctrl+J)`}
            className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-xs transition-colors ${
              workPanelOpen
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <PanelRight className="h-4 w-4" />
            <span className="hidden sm:inline">{t("workPanel")}</span>
          </button>
        )}
      </div>
    </header>
  );
}
