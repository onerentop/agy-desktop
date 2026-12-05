import type { AuditLogEntry } from "@agy-desktop/shared";
import { Cpu, Download, RefreshCw, Save, Search, Shield, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

const AUDIT_CATEGORIES: Array<{ id: string; labelKey: string }> = [
  { id: "all", labelKey: "auditCategoryAll" },
  { id: "auth", labelKey: "auditCategoryAuth" },
  { id: "permission", labelKey: "auditCategoryPermission" },
  { id: "network", labelKey: "auditCategoryNetwork" },
  { id: "sync", labelKey: "auditCategorySync" },
  { id: "storage", labelKey: "auditCategoryStorage" },
  { id: "plugin", labelKey: "auditCategoryPlugin" },
  { id: "worktree", labelKey: "auditCategoryWorktree" },
  { id: "session", labelKey: "auditCategorySession" },
  { id: "background", labelKey: "auditCategoryBackground" },
  { id: "lan", labelKey: "auditCategoryLan" },
  { id: "remote", labelKey: "auditCategoryRemote" },
  { id: "computer_use", labelKey: "auditCategoryComputer" },
];

export function AuditBudgetsSection() {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const [maxWorkers, setMaxWorkers] = useState(config.maxConcurrentWorkers);
  const [maxBgTasks, setMaxBgTasks] = useState(config.maxConcurrentBgTasks);
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);

  useEffect(() => {
    setMaxWorkers(config.maxConcurrentWorkers);
    setMaxBgTasks(config.maxConcurrentBgTasks);
  }, [config.maxConcurrentWorkers, config.maxConcurrentBgTasks]);

  const loadAudit = useCallback(async () => {
    const rows = await window.agyDesktop.audit
      .list({
        category: category === "all" ? undefined : category,
        query: query.trim() || undefined,
        limit: 200,
      })
      .catch(() => []);
    setEntries(rows);
  }, [category, query]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const handleSaveBudgets = async () => {
    const w = Math.max(1, Math.min(16, Math.round(maxWorkers)));
    const b = Math.max(1, Math.min(16, Math.round(maxBgTasks)));
    setMaxWorkers(w);
    setMaxBgTasks(b);
    await updateConfig({ maxConcurrentWorkers: w, maxConcurrentBgTasks: b });
    showToast(t("budgetSavedToast"), "success");
  };

  const handleExport = async () => {
    const res = await window.agyDesktop.audit.exportJson();
    if (res.ok && res.filePath) {
      showToast(t("auditExportedToast", { path: res.filePath }), "success");
    }
  };

  const handleClear = async () => {
    const res = await window.agyDesktop.audit.clear();
    showToast(t("auditClearedToast", { count: res.removedCount }), "info");
    await loadAudit();
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Shield className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("auditTitle")}</span>
        </div>
        <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{t("auditSubtitle")}</p>
      </div>

      {/* Concurrency Budgets */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Cpu className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>{t("budgetConcurrencyTitle")}</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            {t("budgetConcurrencyDesc")}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("budgetWorkersLabel")}</span>
            <input
              type="number"
              min={1}
              max={16}
              value={maxWorkers}
              onChange={(e) => setMaxWorkers(Number(e.target.value) || 1)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("budgetBgTasksLabel")}</span>
            <input
              type="number"
              min={1}
              max={16}
              value={maxBgTasks}
              onChange={(e) => setMaxBgTasks(Number(e.target.value) || 1)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
        </div>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={() => void handleSaveBudgets()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{t("save")}</span>
          </button>
        </div>
      </div>

      {/* Audit Log Filters & Actions */}
      <div className="flex flex-wrap items-center gap-1.5">
        {AUDIT_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setCategory(cat.id)}
            className={`rounded-lg border px-2 py-1 text-[11px] transition-colors ${
              category === cat.id
                ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "border-[var(--border-subtle)] bg-[var(--ds-tile)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
            }`}
          >
            {t(cat.labelKey)}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5">
          <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("auditSearchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => void loadAudit()}
          title={t("refresh")}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void handleExport()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{t("auditExportBtn")}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleClear()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/35 px-2.5 py-1.5 text-xs text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>{t("auditClearBtn")}</span>
        </button>
      </div>

      {/* Audit Entries List */}
      <div className="max-h-[340px] overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)]">
        {entries.length === 0 ? (
          <div className="p-6 text-center text-xs text-[var(--text-muted)]">{t("auditEmpty")}</div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {entries.map((item) => (
              <div key={item.id} className="flex flex-col gap-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        item.severity === "error"
                          ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                          : item.severity === "warn"
                            ? "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
                            : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {(() => {
                        const matched = AUDIT_CATEGORIES.find((c) => c.id === item.category);
                        return matched ? t(matched.labelKey) : item.category;
                      })()}
                    </span>
                    <span className="font-mono text-[11px] font-medium text-[var(--text-primary)]">
                      {item.action}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">
                    {new Date(item.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="selectable-content text-[11.5px] text-[var(--text-secondary)]">
                  {item.summary}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
