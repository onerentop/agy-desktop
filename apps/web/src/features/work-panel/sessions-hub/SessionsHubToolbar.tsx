import { CheckSquare, ListTree, Network, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { SessionsHubScope, SessionsHubViewMode } from "./sessionsHubTypes.ts";

export function SessionsHubToolbar({
  query,
  viewMode,
  scope,
  hasCandidates,
  isBroadcastMode,
  onChangeQuery,
  onChangeViewMode,
  onChangeScope,
  onSelectAllVisible,
}: {
  query: string;
  viewMode: SessionsHubViewMode;
  scope: SessionsHubScope;
  hasCandidates: boolean;
  isBroadcastMode: boolean;
  onChangeQuery: (next: string) => void;
  onChangeViewMode: (next: SessionsHubViewMode) => void;
  onChangeScope: (next: SessionsHubScope) => void;
  onSelectAllVisible: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1">
        <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        <input
          type="text"
          value={query}
          onChange={(e) => onChangeQuery(e.target.value)}
          placeholder={t("sessionsHubSearchPlaceholder")}
          className="min-w-0 flex-1 bg-transparent text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => onChangeQuery("")}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
        <button
          type="button"
          onClick={() => onChangeViewMode("tree")}
          title={t("sessionsHubTreeView")}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
            viewMode === "tree"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <ListTree className="h-3 w-3" />
          <span>{t("sessionsHubTreeView")}</span>
        </button>
        <button
          type="button"
          onClick={() => onChangeViewMode("graph")}
          title={t("sessionsHubGraphView")}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
            viewMode === "graph"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Network className="h-3 w-3" />
          <span>{t("sessionsHubGraphView")}</span>
        </button>
      </div>

      <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
        <button
          type="button"
          onClick={() => onChangeScope("project")}
          className={`rounded px-1.5 py-0.5 transition-colors ${
            scope === "project"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          {t("sessionsHubScopeProject")}
        </button>
        <button
          type="button"
          onClick={() => onChangeScope("all")}
          className={`rounded px-1.5 py-0.5 transition-colors ${
            scope === "all"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          {t("sessionsHubScopeAll")}
        </button>
      </div>

      {hasCandidates && (
        <button
          type="button"
          onClick={onSelectAllVisible}
          title={t("sessionsHubSelectAll")}
          className={`shrink-0 rounded-md border p-1 transition-colors ${
            isBroadcastMode
              ? "border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] text-[var(--status-approval)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <CheckSquare className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
