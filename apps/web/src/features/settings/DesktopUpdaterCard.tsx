import type { AppUpdateStatus } from "@agy-desktop/shared";
import { ArrowDownToLine, CheckCircle2, Loader2, RefreshCw, Sparkles, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function DesktopUpdaterCard() {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const showToast = useAppStore((s) => s.showToast);

  const [status, setStatus] = useState<AppUpdateStatus | null>(null);
  const [busyAction, setBusyAction] = useState<"check" | "install" | null>(null);

  const loadStatus = useCallback(async () => {
    const res = await window.agyDesktop.updater?.getStatus().catch(() => null);
    if (res) setStatus(res);
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (status?.state !== "downloading") return;
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 600);
    return () => window.clearInterval(timer);
  }, [status?.state, loadStatus]);

  const handleCheckNow = async () => {
    if (!window.agyDesktop.updater) {
      showToast(isZh ? "当前浏览器模式不支持桌面自动更新" : "Auto-updater unavailable", "info");
      return;
    }
    setBusyAction("check");
    try {
      const next = await window.agyDesktop.updater.checkNow();
      setStatus(next);
      if (next.state === "available") {
        showToast(
          isZh ? `发现新版本 v${next.latestVersion}` : `Update available: v${next.latestVersion}`,
          "success",
        );
      } else if (next.state === "up-to-date") {
        showToast(isZh ? "当前已是最新版本" : "You are up to date", "info");
      } else if (next.state === "error" && next.error) {
        showToast(next.error, "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadAndInstall = async () => {
    if (!window.agyDesktop.updater) return;
    setBusyAction("install");
    try {
      const next = await window.agyDesktop.updater.downloadAndInstall();
      setStatus(next);
      if (next.state === "downloaded") {
        showToast(
          isZh ? "更新包已下载，正在启动安装程序" : "Update downloaded, launching installer",
          "success",
        );
      } else if (next.state === "error" && next.error) {
        showToast(next.error, "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const progress =
    status?.downloadProgress != null
      ? Math.max(0, Math.min(100, Math.round(status.downloadProgress)))
      : null;

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--status-info)]" />
            <span>{isZh ? "桌面客户端自动更新" : "Desktop Auto-Updater"}</span>
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {isZh
              ? "从 GitHub Releases 检查最新版本并下载当前平台安装包。"
              : "Check GitHub Releases for new versions and download platform installers."}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busyAction !== null || !window.agyDesktop.updater}
            onClick={() => void handleCheckNow()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            {busyAction === "check" || status?.state === "checking" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>{isZh ? "检查更新" : "Check Now"}</span>
          </button>
          {(status?.state === "available" || status?.state === "downloaded") && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleDownloadAndInstall()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              {busyAction === "install" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ArrowDownToLine className="h-3.5 w-3.5" />
              )}
              <span>
                {status.state === "downloaded"
                  ? isZh
                    ? "打开安装包"
                    : "Open Installer"
                  : isZh
                    ? "下载并安装"
                    : "Download & Install"}
              </span>
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11.5px] sm:grid-cols-3">
        <div>
          <span className="text-[var(--text-muted)]">{isZh ? "当前版本" : "Current"}</span>
          <div className="mt-0.5 font-mono font-medium text-[var(--text-primary)]">
            v{status?.currentVersion ?? "0.1.0"}
          </div>
        </div>
        <div>
          <span className="text-[var(--text-muted)]">{isZh ? "最新版本" : "Latest"}</span>
          <div className="mt-0.5 font-mono font-medium text-[var(--text-primary)]">
            {status?.latestVersion ? `v${status.latestVersion}` : "—"}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1">
          <span className="text-[var(--text-muted)]">{isZh ? "状态" : "State"}</span>
          <div className="mt-0.5 flex items-center gap-1 text-[11px] font-medium">
            {status?.state === "available" ? (
              <span className="text-[var(--status-info)]">
                {isZh ? "有可用更新" : "Update Available"}
              </span>
            ) : status?.state === "up-to-date" ? (
              <span className="inline-flex items-center gap-1 text-[var(--status-success)]">
                <CheckCircle2 className="h-3 w-3" />
                {isZh ? "已是最新" : "Up to date"}
              </span>
            ) : status?.state === "downloading" ? (
              <span className="text-[var(--status-running)]">
                {isZh ? `下载中 ${progress ?? 0}%` : `Downloading ${progress ?? 0}%`}
              </span>
            ) : status?.state === "downloaded" ? (
              <span className="text-[var(--status-success)]">
                {isZh ? "下载完成" : "Downloaded"}
              </span>
            ) : status?.state === "error" ? (
              <span className="inline-flex items-center gap-1 text-[var(--status-error)]">
                <XCircle className="h-3 w-3" />
                {isZh ? "检查失败" : "Error"}
              </span>
            ) : (
              <span className="text-[var(--text-muted)]">{isZh ? "未检查" : "Idle"}</span>
            )}
          </div>
        </div>
      </div>

      {status?.state === "downloading" && progress != null && (
        <div className="mt-2.5">
          <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
            <span className="truncate font-mono">{status.assetName ?? "installer"}</span>
            <span className="font-mono">{progress}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-hover)]">
            <div
              style={{ width: `${progress}%` }}
              className="h-full rounded-full bg-[var(--status-running)] transition-all"
            />
          </div>
        </div>
      )}

      {status?.error && (
        <div className="mt-2 rounded-lg border border-[var(--status-error)]/30 bg-[var(--status-error-soft)] px-2.5 py-1.5 text-[11px] text-[var(--status-error)]">
          {status.error}
        </div>
      )}

      {status?.releaseNotes && (
        <div className="mt-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
          <div className="mb-1 text-[10.5px] font-medium text-[var(--text-muted)]">
            {isZh ? "版本说明 (Release Notes)" : "Release Notes"}
          </div>
          <pre className="selectable-content max-h-32 overflow-y-auto whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-[var(--text-secondary)]">
            {status.releaseNotes}
          </pre>
        </div>
      )}
    </div>
  );
}
