import type {
  ComputerCaptureSource,
  ComputerCdpStatus,
  ComputerDisplayMetrics,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Copy,
  Globe,
  Monitor,
  OctagonAlert,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function ComputerUseSection() {
  const { t } = useTranslation();
  const computerPolicy = useAppStore((s) => s.computerPolicy);
  const refreshComputerPolicy = useAppStore((s) => s.refreshComputerPolicy);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const showToast = useAppStore((s) => s.showToast);

  const [maxStepsDraft, setMaxStepsDraft] = useState("20");
  const [ttlDraft, setTtlDraft] = useState("300");
  const [customBlockedDraft, setCustomBlockedDraft] = useState("");
  const [cdpPortDraft, setCdpPortDraft] = useState("9222");
  const [cdpStatus, setCdpStatus] = useState<ComputerCdpStatus | null>(null);
  const [cdpBusy, setCdpBusy] = useState(false);
  const [sources, setSources] = useState<ComputerCaptureSource[]>([]);
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);
  const [nativeInfo, setNativeInfo] = useState<ComputerDisplayMetrics | null>(null);
  const [permissionsBusy, setPermissionsBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  const isMac = window.agyDesktop.platform === "darwin";

  const refreshNativeInfo = useCallback(async () => {
    if (!isMac) return;
    setPermissionsBusy(true);
    try {
      const info = await window.agyDesktop.computer.getDisplayMetrics();
      setNativeInfo(info);
    } catch {
      // Ignore probe error in non-electron/fallback environments
    } finally {
      setPermissionsBusy(false);
    }
  }, [isMac]);

  const refreshCdpStatus = useCallback(async (port?: number) => {
    try {
      const status = await window.agyDesktop.computer.getCdpStatus(port);
      setCdpStatus(status);
    } catch {
      // Ignore probe error in non-electron/fallback environments
    }
  }, []);

  const syncFromPolicy = useCallback(async () => {
    await refreshComputerPolicy();
    await refreshCdpStatus();
    await refreshNativeInfo();
  }, [refreshComputerPolicy, refreshCdpStatus, refreshNativeInfo]);

  useEffect(() => {
    void syncFromPolicy();
  }, [syncFromPolicy]);

  useEffect(() => {
    if (!computerPolicy) return;
    setMaxStepsDraft(String(computerPolicy.defaultMaxSteps));
    setTtlDraft(String(computerPolicy.defaultTtlSeconds));
    setCustomBlockedDraft(computerPolicy.customBlockedProcesses.join("\n"));
    setCdpPortDraft(String(computerPolicy.cdpPort ?? 9222));
  }, [computerPolicy]);

  const parseDraftCdpPort = () => {
    const parsed = Number.parseInt(cdpPortDraft, 10);
    if (Number.isFinite(parsed) && parsed >= 1024 && parsed <= 65535) return parsed;
    return 9222;
  };

  const handleToggleEnabled = async () => {
    if (!computerPolicy) return;
    setBusy(true);
    try {
      await window.agyDesktop.computer.updateSettings({ enabled: !computerPolicy.enabled });
      await refreshComputerPolicy();
      await refreshCdpStatus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCdpEnabled = async () => {
    if (!computerPolicy?.enabled) return;
    setCdpBusy(true);
    try {
      const nextEnabled = !(computerPolicy.cdpEnabled ?? false);
      const port = parseDraftCdpPort();
      await window.agyDesktop.computer.updateSettings({
        cdpEnabled: nextEnabled,
        cdpPort: port,
      });
      await refreshComputerPolicy();
      await refreshCdpStatus(port);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCdpBusy(false);
    }
  };

  const handleCheckCdp = async () => {
    setCdpBusy(true);
    try {
      const port = parseDraftCdpPort();
      if (computerPolicy && (computerPolicy.cdpPort ?? 9222) !== port) {
        await window.agyDesktop.computer.updateSettings({ cdpPort: port });
        await refreshComputerPolicy();
      }
      const status = await window.agyDesktop.computer.getCdpStatus(port);
      setCdpStatus(status);
      if (status.connected) {
        showToast(
          t("computerCdpStatusConnected", { port: status.port, count: status.tabCount }),
          "success",
        );
      } else if (status.cdpEnabled) {
        showToast(t("computerCdpStatusDisconnected", { port: status.port }), "info");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCdpBusy(false);
    }
  };

  const handleLaunchCdpBrowser = async () => {
    if (!computerPolicy?.enabled) return;
    setCdpBusy(true);
    try {
      const port = parseDraftCdpPort();
      await window.agyDesktop.computer.updateSettings({ cdpEnabled: true, cdpPort: port });
      const res = await window.agyDesktop.computer.launchCdpBrowser(port);
      setCdpStatus(res.status);
      await refreshComputerPolicy();
      showToast(res.message, res.ok ? "success" : "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCdpBusy(false);
    }
  };

  const handleCopyCdpCommand = async () => {
    const port = parseDraftCdpPort();
    const cmd =
      cdpStatus?.launchCommand ??
      `chrome.exe --remote-debugging-port=${port} --user-data-dir="%TEMP%\\agy-chrome-cdp-${port}"`;
    try {
      await navigator.clipboard.writeText(cmd);
      showToast(t("computerCdpCopiedToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleSavePolicy = async () => {
    setBusy(true);
    try {
      const steps = Math.max(1, Math.min(200, Number.parseInt(maxStepsDraft, 10) || 20));
      const ttl = Math.max(15, Math.min(3600, Number.parseInt(ttlDraft, 10) || 300));
      const port = parseDraftCdpPort();
      const list = customBlockedDraft
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await window.agyDesktop.computer.updateSettings({
        defaultMaxSteps: steps,
        defaultTtlSeconds: ttl,
        customBlockedProcesses: list,
        cdpPort: port,
      });
      await refreshComputerPolicy();
      await refreshCdpStatus(port);
      showToast(t("saved", { defaultValue: "Saved" }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRequestGrant = async () => {
    setBusy(true);
    try {
      const grant = await window.agyDesktop.computer.requestGrant({ sessionId: activeSessionId });
      await refreshComputerPolicy();
      showToast(
        t("computerGrantActive", { used: grant.stepsUsed, max: grant.maxSteps }),
        "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleEmergencyStop = async () => {
    setBusy(true);
    try {
      await window.agyDesktop.computer.emergencyStop();
      await refreshComputerPolicy();
      showToast(t("computerEmergencyStoppedToast"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshSources = async () => {
    setBusy(true);
    try {
      const list = await window.agyDesktop.computer.listCaptureSources();
      setSources(list);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleTestScreenshot = async () => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.computer.executeAction({
        kind: "screenshot",
        sessionId: activeSessionId,
      });
      await refreshComputerPolicy();
      if (res.ok && res.capturedDataUrl) {
        setCapturedPreview(res.capturedDataUrl);
        showToast(res.message, "success");
      } else {
        showToast(res.message, "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const grant = computerPolicy?.activeGrant ?? null;
  const computerEnabled = Boolean(computerPolicy?.enabled);
  const cdpEnabled = computerEnabled && Boolean(computerPolicy?.cdpEnabled ?? false);
  const effectiveCdpPort = cdpStatus?.port ?? computerPolicy?.cdpPort ?? 9222;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Monitor className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("computerTitle")}</span>
        </div>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">{t("computerSubtitle")}</p>
      </div>

      {/* Enable Switch */}
      <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {t("computerEnableLabel")}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {t("computerEnableDesc")}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          disabled={busy || !computerPolicy}
          aria-label={t("computerEnableLabel")}
          aria-checked={Boolean(computerPolicy?.enabled)}
          onClick={() => void handleToggleEnabled()}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
            computerPolicy?.enabled ? "bg-[var(--status-warning)]" : "bg-[var(--border-strong)]"
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[var(--status-contrast)] transition-transform ${
              computerPolicy?.enabled ? "translate-x-4" : "translate-x-0"
            }`}
          />
        </button>
      </div>

      {/* macOS Computer Use Permissions Guidance */}
      {isMac && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
              <ShieldAlert className="h-4 w-4 text-[var(--status-warning)]" />
              <span>macOS 桌面控制权限状态</span>
            </div>
            <button
              type="button"
              disabled={permissionsBusy}
              onClick={() => void refreshNativeInfo()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <RefreshCw className={`h-3 w-3 ${permissionsBusy ? "animate-spin" : ""}`} />
              <span>重新检测</span>
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs">
              <span className="text-[var(--text-primary)]">屏幕录制 (Screen Recording)</span>
              {nativeInfo?.permissions?.screenRecording ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>已授权</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)]">
                  <AlertTriangle className="h-3 w-3" />
                  <span>未授权</span>
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs">
              <span className="text-[var(--text-primary)]">辅助功能 (Accessibility)</span>
              {nativeInfo?.permissions?.accessibility ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>已授权</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)]">
                  <AlertTriangle className="h-3 w-3" />
                  <span>未授权</span>
                </span>
              )}
            </div>
          </div>

          <p className="mt-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            请前往{" "}
            <span className="font-medium text-[var(--text-primary)]">
              系统设置 → 隐私与安全性 → 屏幕录制 / 辅助功能
            </span>{" "}
            勾选本应用以启用截图与键鼠操控；修改权限后若未生效请重启应用。
          </p>
        </div>
      )}

      {/* Active Lease Grant & Emergency Stop */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            {grant ? (
              <ShieldAlert className="h-4 w-4 text-[var(--status-warning)]" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-[var(--status-success)]" />
            )}
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                {t("computerGrantTitle")}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                {grant
                  ? t("computerGrantActive", { used: grant.stepsUsed, max: grant.maxSteps })
                  : t("computerGrantNone")}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy || !computerPolicy?.enabled}
              onClick={() => void handleRequestGrant()}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              {t("computerGrantBtn")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleEmergencyStop()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--status-error)] px-3 py-1.5 text-xs font-semibold text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <OctagonAlert className="h-3.5 w-3.5" />
              <span>{t("computerEmergencyStopBtn")}</span>
            </button>
          </div>
        </div>
      </div>

      {/* External Browser CDP Direct Bridge */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
              <Globe className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("computerCdpTitle")}</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  !cdpEnabled
                    ? "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                    : cdpStatus?.connected
                      ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    !cdpEnabled
                      ? "bg-[var(--text-muted)]"
                      : cdpStatus?.connected
                        ? "bg-[var(--status-success)]"
                        : "bg-[var(--text-muted)]"
                  }`}
                />
                {!cdpEnabled
                  ? t("computerCdpStatusDisabled")
                  : cdpStatus?.connected
                    ? t("computerCdpStatusConnected", {
                        port: cdpStatus.port,
                        count: cdpStatus.tabCount,
                      })
                    : t("computerCdpStatusDisconnected", { port: effectiveCdpPort })}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {t("computerCdpDesc")}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            disabled={cdpBusy || !computerEnabled}
            aria-label={t("computerCdpTitle")}
            aria-checked={cdpEnabled}
            onClick={() => void handleToggleCdpEnabled()}
            className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors ${
              cdpEnabled ? "bg-[var(--status-success)]" : "bg-[var(--border-strong)]"
            } disabled:opacity-40`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[var(--status-contrast)] transition-transform ${
                cdpEnabled ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="flex w-36 flex-col gap-1 text-xs">
            <span className="text-[11px] text-[var(--text-secondary)]">
              {t("computerCdpPortLabel")}
            </span>
            <input
              type="number"
              min={1024}
              max={65535}
              value={cdpPortDraft}
              onChange={(e) => setCdpPortDraft(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>

          <button
            type="button"
            disabled={cdpBusy || !computerEnabled}
            onClick={() => void handleLaunchCdpBrowser()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            <Play className="h-3 w-3" />
            <span>{cdpBusy ? t("computerCdpLaunchingBtn") : t("computerCdpLaunchBtn")}</span>
          </button>

          <button
            type="button"
            disabled={cdpBusy || !computerEnabled}
            onClick={() => void handleCheckCdp()}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <RefreshCw className={`h-3 w-3 ${cdpBusy ? "animate-spin" : ""}`} />
            <span>{t("computerCdpCheckBtn")}</span>
          </button>

          <button
            type="button"
            disabled={cdpBusy}
            onClick={() => void handleCopyCdpCommand()}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <Copy className="h-3 w-3" />
            <span>{t("computerCdpCopyCmdBtn")}</span>
          </button>
        </div>

        {cdpEnabled && cdpStatus?.connected && cdpStatus.tabs.length > 0 && (
          <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
            <div className="flex items-center justify-between text-[10.5px] font-medium text-[var(--text-secondary)]">
              <span>{t("computerCdpTabsTitle")}</span>
              {cdpStatus.browser && (
                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                  {cdpStatus.browser}
                </span>
              )}
            </div>
            <div className="mt-1.5 flex flex-col gap-1">
              {cdpStatus.tabs.slice(0, 4).map((tab) => (
                <div key={tab.id} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate text-[var(--text-primary)]">
                    {tab.title || tab.url}
                  </span>
                  <span className="max-w-[45%] shrink-0 truncate font-mono text-[10px] text-[var(--text-muted)]">
                    {tab.url}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {cdpEnabled && !cdpStatus?.connected && cdpStatus?.launchCommand && (
          <div className="mt-2.5 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
            {cdpStatus.launchCommand}
          </div>
        )}
      </div>

      {/* Budget & Custom Process Blacklist */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("computerMaxStepsLabel")}</span>
            <input
              type="number"
              min={1}
              max={200}
              value={maxStepsDraft}
              onChange={(e) => setMaxStepsDraft(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("computerTtlLabel")}</span>
            <input
              type="number"
              min={15}
              max={3600}
              value={ttlDraft}
              onChange={(e) => setTtlDraft(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
        </div>

        <div className="mt-3">
          <div className="text-[11px] font-medium text-[var(--text-secondary)]">
            {t("computerCapabilitiesTitle")}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
            {t("computerCapabilitiesDesc")}
          </p>
        </div>

        <div className="mt-3">
          <div className="text-[11px] font-medium text-[var(--text-secondary)]">
            {t("computerHardBlockedTitle")}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {(computerPolicy?.hardBlockedProcesses ?? []).map((proc) => (
              <span
                key={proc}
                className="rounded-md border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-2 py-0.5 font-mono text-[10.5px] text-[var(--status-error)]"
              >
                {proc}
              </span>
            ))}
          </div>
        </div>

        <label className="mt-3 flex flex-col gap-1 text-xs">
          <span className="text-[var(--text-secondary)]">{t("computerCustomBlockedLabel")}</span>
          <textarea
            rows={2}
            value={customBlockedDraft}
            onChange={(e) => setCustomBlockedDraft(e.target.value)}
            placeholder={t("computerCustomBlockedPlaceholder")}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </label>

        <div className="mt-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSavePolicy()}
            className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            {t("save")}
          </button>
        </div>
      </div>

      {/* Live Screen/Window Capture Sources & Guarded Screenshot Test */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {t("computerSourcesTitle")}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRefreshSources()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className="h-3 w-3" />
              <span>{t("computerRefreshSourcesBtn")}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTestScreenshot()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Camera className="h-3 w-3" />
              <span>{t("computerTestShotBtn")}</span>
            </button>
          </div>
        </div>

        {capturedPreview && (
          <div className="mb-3 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
            <img
              src={capturedPreview}
              alt="Guarded screenshot preview"
              className="max-h-44 w-full rounded object-contain"
            />
          </div>
        )}

        {sources.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {sources.slice(0, 9).map((src) => (
              <div
                key={src.id}
                className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5"
              >
                <img
                  src={src.thumbnailDataUrl}
                  alt={src.name}
                  className="h-20 w-full rounded object-cover"
                />
                <div className="mt-1 truncate text-[10.5px] text-[var(--text-secondary)]">
                  {src.name}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
