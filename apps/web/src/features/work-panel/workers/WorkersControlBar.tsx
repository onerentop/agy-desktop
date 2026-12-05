import { ArrowLeft, GitMerge, List, Network, Plus, Send } from "lucide-react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { WorkerFilter, WorkersPanelView, WorkersViewMode } from "./workerUiHelpers.tsx";

export function WorkersModeSwitcherBar({
  panelView,
  runningCount,
  totalWorkersCount,
  onChangePanelView,
}: {
  panelView: WorkersPanelView;
  runningCount: number;
  totalWorkersCount: number;
  onChangePanelView: (view: WorkersPanelView) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5">
      <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
        <button
          type="button"
          onClick={() => onChangePanelView("workers")}
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
            panelView === "workers"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span>{t("workersTabSubagents")}</span>
          {runningCount > 0 ? (
            <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] font-medium text-[var(--status-running)]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-running)]" />
              {runningCount}
            </span>
          ) : (
            totalWorkersCount > 0 && (
              <span className="font-mono text-[9.5px] text-[var(--text-muted)]">
                {totalWorkersCount}
              </span>
            )
          )}
        </button>
        <button
          type="button"
          onClick={() => onChangePanelView("hub")}
          className={`rounded px-2 py-0.5 transition-colors ${
            panelView === "hub"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          {t("workersTabSessionsHub")}
        </button>
        <button
          type="button"
          onClick={() => onChangePanelView("team")}
          className={`rounded px-2 py-0.5 transition-colors ${
            panelView === "team"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          {t("workersTabTeamBoard")}
        </button>
      </div>
    </div>
  );
}

export function WorkersControlBar({
  isViewingChildSession,
  filter,
  workersViewMode,
  workersCount,
  activeCount,
  doneCount,
  runningCount,
  completedCount,
  busy,
  summarizeMenuOpen,
  summarizeMenuRef,
  onBackToParent,
  onChangeFilter,
  onChangeViewMode,
  onToggleSummarizeMenu,
  onSummarize,
  onOpenComposer,
}: {
  isViewingChildSession: boolean;
  filter: WorkerFilter;
  workersViewMode: WorkersViewMode;
  workersCount: number;
  activeCount: number;
  doneCount: number;
  runningCount: number;
  completedCount: number;
  busy: boolean;
  summarizeMenuOpen: boolean;
  summarizeMenuRef: RefObject<HTMLDivElement | null>;
  onBackToParent: () => void;
  onChangeFilter: (next: WorkerFilter) => void;
  onChangeViewMode: (next: WorkersViewMode) => void;
  onToggleSummarizeMenu: () => void;
  onSummarize: (sendPromptToParent: boolean) => void;
  onOpenComposer: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
      <div className="flex min-w-0 items-center gap-1.5">
        {isViewingChildSession && (
          <button
            type="button"
            title={t("workersBackToParent")}
            onClick={onBackToParent}
            className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
        )}
        <div className="inline-flex min-w-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
          {(
            [
              { id: "all", label: t("workersFilterAll"), count: workersCount },
              {
                id: "active",
                label: t("workersFilterActive"),
                count: activeCount,
              },
              { id: "done", label: t("workersFilterDone"), count: doneCount },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeFilter(item.id)}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 whitespace-nowrap transition-colors ${
                filter === item.id
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>{item.label}</span>
              {item.count > 0 && (
                <span
                  className={`font-mono text-[9.5px] ${
                    item.id === "active" && runningCount > 0
                      ? "font-medium text-[var(--status-running)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div ref={summarizeMenuRef} className="relative flex shrink-0 items-center gap-1">
        {workersCount > 0 && (
          <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => onChangeViewMode("list")}
              title={t("workersViewList")}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                workersViewMode === "list"
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <List className="h-3 w-3" />
              <span className="hidden sm:inline">{t("workersViewList")}</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeViewMode("graph")}
              title={t("workersViewGraph")}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                workersViewMode === "graph"
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Network className="h-3 w-3" />
              <span className="hidden sm:inline">{t("workersViewGraph")}</span>
            </button>
          </div>
        )}
        {completedCount > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={onToggleSummarizeMenu}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <GitMerge className="h-3 w-3" />
            <span>{t("workersSummarizeMenu")}</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenComposer}
          className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium whitespace-nowrap text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
        >
          <Plus className="h-3 w-3" />
          <span>{t("workersDispatchBtn")}</span>
        </button>

        {summarizeMenuOpen && (
          <div className="absolute top-8 right-0 z-30 w-48 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-[11.5px] shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
            <button
              type="button"
              onClick={() => onSummarize(false)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <GitMerge className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("workersSummarizeBtn")}</span>
            </button>
            <button
              type="button"
              onClick={() => onSummarize(true)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Send className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("workersSummarizeAndSend")}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
