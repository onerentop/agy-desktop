import { FolderPlus, Plus, Search, Settings } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { buildFooterNavItems, useBoardBadgeCount } from "./sidebarUtils.ts";

export function CollapsedSidebar() {
  const { t, i18n } = useTranslation();
  const showScheduledNav = useAppStore((s) => s.config.showScheduledNav);
  const mainView = useAppStore((s) => s.mainView);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const reviewQueueCount = useAppStore((s) => s.reviewQueueCount);
  const boardBadgeCount = useBoardBadgeCount();

  const footerNavItems = buildFooterNavItems({
    mainView,
    showScheduledNav,
    boardBadgeCount,
    reviewQueueCount,
    isZh: i18n.language.startsWith("zh"),
    t,
  });

  return (
    <aside className="prism-sidebar flex w-[48px] shrink-0 flex-col items-center justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] py-2.5">
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => void useAppStore.getState().createSession(null, { reuseEmpty: true })}
          title={t("newSession")}
          aria-label={t("newSession")}
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => useAppStore.getState().setCommandPaletteOpen(true)}
          title={t("search")}
          aria-label={t("search")}
          className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Search className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => void useAppStore.getState().openProjectDialog()}
          title={t("addProject")}
          aria-label={t("addProject")}
          className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <FolderPlus className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-col items-center gap-1.5">
        {footerNavItems.map(({ key, active, title, onClick, Icon, badge, collapsedBadgeCls }) => (
          <button
            key={key}
            type="button"
            onClick={onClick}
            title={title}
            aria-label={title}
            className={`relative flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
              active
                ? "border border-transparent bg-[var(--bg-active)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Icon className="h-4 w-4" />
            {badge > 0 && (
              <span
                className={`absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full ${collapsedBadgeCls} px-1 text-[9px] font-semibold text-[var(--status-contrast)]`}
              >
                {badge > 9 ? "9+" : badge}
              </span>
            )}
          </button>
        ))}
        <button
          type="button"
          onClick={() => useAppStore.getState().openSettings()}
          title={t("settings")}
          aria-label={t("settings")}
          className={`relative flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
            settingsOpen
              ? "border border-transparent bg-[var(--bg-active)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </aside>
  );
}
