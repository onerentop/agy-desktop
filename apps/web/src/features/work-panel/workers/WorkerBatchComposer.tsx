import type { CustomSubagent } from "@agy-desktop/shared";
import { ArrowLeft, Play, Plus, Trash2 } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import type { DraftWorkerRow } from "./workerUiHelpers.tsx";

export function WorkerBatchComposer({
  rows,
  setRows,
  enabledSubagents,
  busy,
  validDraftCount,
  onClose,
  onAddRow,
  onLaunch,
}: {
  rows: DraftWorkerRow[];
  setRows: Dispatch<SetStateAction<DraftWorkerRow[]>>;
  enabledSubagents: CustomSubagent[];
  busy: boolean;
  validDraftCount: number;
  onClose: () => void;
  onAddRow: () => void;
  onLaunch: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{t("workersTabSubagents")}</span>
        </button>
        <span className="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
          {t("workersTitle")}
        </span>
        <button
          type="button"
          onClick={onAddRow}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Plus className="h-3 w-3" />
          <span>{t("workersAddRow")}</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <div className="flex flex-col gap-2.5">
          {rows.map((row, idx) => (
            <div
              key={row.id}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
            >
              <div className="flex items-center gap-1.5">
                <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                  #{idx + 1}
                </span>
                <input
                  type="text"
                  value={row.role}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, role: e.target.value } : r)),
                    )
                  }
                  placeholder={t("workersRolePlaceholder")}
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
                />
                {rows.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                    className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {enabledSubagents.length > 0 && (
                <div className="mt-2">
                  <select
                    value={row.subagentId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const chosen = enabledSubagents.find((sa) => sa.id === nextId);
                      setRows((prev) =>
                        prev.map((r) =>
                          r.id === row.id
                            ? {
                                ...r,
                                subagentId: nextId,
                                role: chosen ? r.role || chosen.name : r.role,
                              }
                            : r,
                        ),
                      );
                    }}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] outline-none focus:border-[var(--border-strong)] focus:text-[var(--text-primary)]"
                  >
                    <option value="">{t("workersSubagentNone")}</option>
                    {enabledSubagents.map((sa) => (
                      <option key={sa.slug} value={sa.id}>
                        @{sa.slug} — {sa.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <textarea
                rows={3}
                value={row.task}
                onChange={(e) =>
                  setRows((prev) =>
                    prev.map((r) => (r.id === row.id ? { ...r, task: e.target.value } : r)),
                  )
                }
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    onLaunch();
                  }
                }}
                placeholder={t("workersTaskPlaceholder")}
                className="mt-2 w-full resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
              />
            </div>
          ))}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {t("cancel")}
        </button>
        <button
          type="button"
          disabled={busy || validDraftCount === 0}
          onClick={onLaunch}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
        >
          <Play className="h-3 w-3" />
          <span>{t("workersSpawnBtn")}</span>
          {validDraftCount > 1 && (
            <span className="rounded-full bg-[var(--accent-contrast)]/15 px-1.5 font-mono text-[10px]">
              {validDraftCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
