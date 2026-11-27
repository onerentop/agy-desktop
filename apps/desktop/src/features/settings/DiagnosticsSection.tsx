import type { DiagnosticsSnapshot, LogChannel } from "@agy-desktop/shared";
import { Download, FileWarning, FolderOpen, RefreshCw, Search, Terminal } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

const CHANNELS: Array<{ id: LogChannel; labelKey: string }> = [
  { id: "main", labelKey: "diagChannelMain" },
  { id: "host", labelKey: "diagChannelHost" },
  { id: "acp", labelKey: "diagChannelAcp" },
  { id: "scheduler", labelKey: "diagChannelScheduler" },
];

export function DiagnosticsSection() {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);

  const [channel, setChannel] = useState<LogChannel>("main");
  const [rawLog, setRawLog] = useState("");
  const [filterQuery, setFilterQuery] = useState("");
  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null);

  const load = useCallback(async () => {
    const [snap, text] = await Promise.all([
      window.agyDesktop.diagnostics.getSnapshot().catch(() => null),
      window.agyDesktop.diagnostics.readLogChannel(channel, 400).catch(() => ""),
    ]);
    setSnapshot(snap);
    setRawLog(text);
  }, [channel]);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredLog = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return rawLog;
    return rawLog
      .split("\n")
      .filter((line) => line.toLowerCase().includes(q))
      .join("\n");
  }, [rawLog, filterQuery]);

  const handleExportBundle = async () => {
    try {
      const res = await window.agyDesktop.diagnostics.exportBundle();
      if (res.ok && res.filePath) {
        showToast(t("diagBundleExportedToast", { path: res.filePath }), "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Terminal className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("diagLogsTitle")}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void window.agyDesktop.diagnostics.openLogsDir()}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <FolderOpen className="h-3 w-3" />
            <span>{t("diagOpenLogsDir")}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportBundle()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
          >
            <Download className="h-3 w-3" />
            <span>{t("diagExportBundleBtn")}</span>
          </button>
        </div>
      </div>

      {/* 4-Channel Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {CHANNELS.map((ch) => (
          <button
            key={ch.id}
            type="button"
            onClick={() => setChannel(ch.id)}
            className={`rounded-lg border px-2.5 py-1 text-[11px] transition-colors ${
              channel === ch.id
                ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
            }`}
          >
            {t(ch.labelKey)}
          </button>
        ))}
        <button
          type="button"
          onClick={() => void load()}
          title={t("refresh")}
          className="ml-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3 w-3" />
        </button>
      </div>

      {/* Filter Input */}
      <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1">
        <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        <input
          type="text"
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
          placeholder={t("diagSearchPlaceholder")}
          className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
        />
      </div>

      {/* Log Output */}
      <pre className="selectable-content m-0 max-h-56 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
        {filteredLog || t("diagEmptyLog")}
      </pre>

      {/* Crash Dumps */}
      <div className="border-t border-[var(--border-subtle)] pt-3">
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
          <FileWarning className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          <span>
            {t("diagCrashDumpsTitle")} ({snapshot?.crashDumps.length ?? 0})
          </span>
        </div>
        {!snapshot || snapshot.crashDumps.length === 0 ? (
          <div className="text-[11px] text-[var(--text-muted)]">{t("diagNoCrashDumps")}</div>
        ) : (
          <div className="flex flex-col gap-1">
            {snapshot.crashDumps.map((dmp) => (
              <div
                key={dmp.path}
                className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px]"
              >
                <span className="truncate text-[var(--text-primary)]">{dmp.name}</span>
                <span className="shrink-0 text-[var(--text-muted)]">
                  {(dmp.sizeBytes / 1024).toFixed(1)} KB ·{" "}
                  {new Date(dmp.modifiedAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
