import type { StorageInfo } from "@agy-desktop/shared";
import { FolderInput, FolderOpen, HardDrive, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function StorageSection() {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);

  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingRestartReason, setPendingRestartReason] = useState<"migrated" | "reset" | null>(
    null,
  );

  const load = useCallback(async () => {
    const res = await window.agyDesktop.storage.getInfo().catch(() => null);
    setInfo(res);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleMigrate = async () => {
    const picked = await window.agyDesktop.storage.pickTargetDir();
    if (!picked) return;
    setBusy(true);
    try {
      const res = await window.agyDesktop.storage.relocate(picked);
      if (res.requiresRestart) {
        setPendingRestartReason("migrated");
      }
      showToast(t("storageMigratedToast"), "success");
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.storage.resetToDefault();
      if (res.requiresRestart) {
        setPendingRestartReason("reset");
      }
      showToast(t("storageResetToast"), "info");
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <HardDrive className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{t("storageTitle")}</span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{t("storageSubtitle")}</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--ds-tile-hover)]"
        >
          <RefreshCw className="h-3 w-3" />
          <span>{t("refresh")}</span>
        </button>
      </div>

      {/* Directory Path Info */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-[var(--text-secondary)]">{t("storageCurrentDir")}</span>
          {info?.isRelocated && (
            <span className="rounded bg-[var(--status-running)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-running)]">
              {t("storageRelocatedBadge")}
            </span>
          )}
        </div>
        <div className="selectable-content break-all rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-[11px] text-[var(--text-primary)]">
          {info?.dataDir ?? "—"}
        </div>
        {info?.isRelocated && (
          <div className="text-[11px] text-[var(--text-muted)]">
            {t("storageDefaultDir")}: <span className="font-mono">{info.defaultDataDir}</span>
          </div>
        )}
      </div>

      {/* Disk Usage Breakdown */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {(
          [
            ["storageDbSize", info?.dbSizeBytes ?? 0],
            ["storagePluginsSize", info?.pluginsSizeBytes ?? 0],
            ["storageLogsSize", info?.logsSizeBytes ?? 0],
            ["storageTotalSize", info?.totalSizeBytes ?? 0],
          ] as Array<[string, number]>
        ).map(([labelKey, bytes]) => (
          <div
            key={labelKey}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3"
          >
            <div className="text-[10.5px] text-[var(--text-muted)]">{t(labelKey)}</div>
            <div className="mt-1 font-mono text-sm font-semibold text-[var(--text-primary)]">
              {formatBytes(bytes)}
            </div>
          </div>
        ))}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void window.agyDesktop.storage.openDataDir()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span>{t("storageOpenFolder")}</span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleMigrate()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FolderInput className="h-3.5 w-3.5" />
          )}
          <span>{t("storageChooseAndMigrate")}</span>
        </button>

        {info?.isRelocated && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t("storageResetDefault")}</span>
          </button>
        )}
      </div>

      {pendingRestartReason && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 px-4 py-3 text-xs">
          <span className="text-[var(--text-primary)]">
            {pendingRestartReason === "reset" ? t("storageResetToast") : t("storageMigratedToast")}
          </span>
          <button
            type="button"
            onClick={() => void window.agyDesktop.storage.relaunch()}
            className="shrink-0 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
          >
            {t("storageRelaunchBtn")}
          </button>
        </div>
      )}
    </div>
  );
}
