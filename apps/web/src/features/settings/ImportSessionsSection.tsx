import type { ImportSourceKind, ScannedExternalSession } from "@agy-desktop/shared";
import { Check, Download, FileUp, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

const SOURCES: Array<{ id: ImportSourceKind; label: string }> = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "opencode", label: "OpenCode" },
  { id: "pi", label: "Pi" },
  { id: "antigravity-cli", label: "Antigravity CLI" },
];

export function ImportSessionsSection() {
  const { t } = useTranslation();
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const showToast = useAppStore((s) => s.showToast);

  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [scanned, setScanned] = useState<ScannedExternalSession[]>([]);
  const [sourceFilter, setSourceFilter] = useState<ImportSourceKind | "all">("all");
  const [selectedPaths, setSelectedPaths] = useState<Record<string, boolean>>({});

  const runScan = useCallback(async () => {
    setScanning(true);
    try {
      const list = await window.agyDesktop.sessions.scanImportSources();
      setScanned(list);
      const nextSel: Record<string, boolean> = {};
      for (const item of list) {
        if (!item.alreadyImported) {
          nextSel[item.filePath] = false;
        }
      }
      setSelectedPaths(nextSel);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setScanning(false);
    }
  }, [showToast]);

  useEffect(() => {
    void runScan();
  }, [runScan]);

  const filtered = useMemo(
    () =>
      sourceFilter === "all" ? scanned : scanned.filter((item) => item.source === sourceFilter),
    [scanned, sourceFilter],
  );

  const selectedItems = useMemo(
    () => filtered.filter((item) => !item.alreadyImported && selectedPaths[item.filePath]),
    [filtered, selectedPaths],
  );

  const handleImportSelected = async () => {
    if (selectedItems.length === 0) return;
    setImporting(true);
    try {
      const res = await window.agyDesktop.sessions.importSessions(
        selectedItems.map((item) => ({
          source: item.source,
          filePath: item.filePath,
          externalId: item.externalId,
        })),
      );
      await refreshProjectsAndSessions();
      await runScan();
      showToast(
        t("importResultToast", { imported: res.importedCount, skipped: res.skippedCount }),
        res.failedCount > 0 ? "info" : "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setImporting(false);
    }
  };

  const handleImportManualFile = async () => {
    setImporting(true);
    try {
      const res = await window.agyDesktop.sessions.importFile(
        sourceFilter === "all" ? "auto" : sourceFilter,
      );
      if (!res) return;
      await refreshProjectsAndSessions();
      await runScan();
      showToast(
        t("importResultToast", { imported: res.importedCount, skipped: res.skippedCount }),
        res.failedCount > 0 && res.importedCount === 0 ? "error" : "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              {t("importSessionsTitle")}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              {t("importSessionsSubtitle")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={scanning || importing}
              onClick={() => void runScan()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} />
              <span>{scanning ? t("importScanning") : t("importScanBtn")}</span>
            </button>
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleImportManualFile()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <FileUp className="h-3.5 w-3.5" />
              <span>{t("importFileBtn")}</span>
            </button>
            <button
              type="button"
              disabled={importing || selectedItems.length === 0}
              onClick={() => void handleImportSelected()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              {importing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>{t("importSelectedBtn", { count: selectedItems.length })}</span>
            </button>
          </div>
        </div>

        {/* Source filter pills (zero native <select>) */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSourceFilter("all")}
            className={`rounded-md border px-2 py-1 text-[11px] ${
              sourceFilter === "all"
                ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
            }`}
          >
            {t("importAllSources")} ({scanned.length})
          </button>
          {SOURCES.map((src) => {
            const count = scanned.filter((s) => s.source === src.id).length;
            return (
              <button
                key={src.id}
                type="button"
                onClick={() => setSourceFilter(src.id)}
                className={`rounded-md border px-2 py-1 text-[11px] ${
                  sourceFilter === src.id
                    ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                {src.label} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
          {t("importEmpty")}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {filtered.map((item) => {
            const checked = Boolean(selectedPaths[item.filePath]);
            return (
              <label
                key={`${item.source}:${item.filePath}`}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3.5 py-2.5 text-xs ${
                  item.alreadyImported ? "opacity-60" : "hover:border-[var(--border-strong)]"
                }`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <input
                    type="checkbox"
                    disabled={item.alreadyImported}
                    checked={item.alreadyImported ? true : checked}
                    onChange={(e) =>
                      setSelectedPaths((prev) => ({
                        ...prev,
                        [item.filePath]: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent-neutral)]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {item.title}
                      </span>
                      <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                        {item.source}
                      </span>
                      {item.alreadyImported && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] text-[var(--status-success)]">
                          <Check className="h-2.5 w-2.5" />
                          <span>{t("importAlreadyImported")}</span>
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                      {item.cwd ?? item.filePath}
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono text-[10.5px] text-[var(--text-muted)]">
                  <div>{t("importMessagesCount", { count: item.messageCount })}</div>
                  <div>{new Date(item.createdAt).toLocaleDateString()}</div>
                </div>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
