import type {
  AutostartStatus,
  CloseBehavior,
  DaemonStatus,
  HostPingResult,
} from "@agy-desktop/shared";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { DesktopUpdaterCard } from "../DesktopUpdaterCard.tsx";
import { DiagnosticsSection } from "../DiagnosticsSection.tsx";
import { ToggleRow } from "./ToggleRow.tsx";

export interface SystemInfoSectionProps {
  hostPing: HostPingResult | null;
  onRefreshDiagnostics: () => Promise<void>;
}

export function SystemInfoSection({ hostPing, onRefreshDiagnostics }: SystemInfoSectionProps) {
  const { t } = useTranslation();

  const config = useAppStore((s) => s.config);
  const authStatus = useAppStore((s) => s.authStatus);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const setReleaseNotesOpen = useAppStore((s) => s.setReleaseNotesOpen);

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="text-xs font-medium text-[var(--text-primary)]">
          {t("closeBehaviorLabel")}
        </div>
        <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
          {t("closeBehaviorDesc")}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(
            [
              ["ask", t("closeBehaviorAsk")],
              ["tray", t("closeBehaviorTray")],
              ["daemon", "无窗后台守护"],
              ["quit", t("closeBehaviorQuit")],
            ] as Array<[CloseBehavior, string]>
          ).map(([behavior, labelText]) => (
            <button
              key={behavior}
              type="button"
              onClick={() => void updateConfig({ closeBehavior: behavior })}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                config.closeBehavior === behavior
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {labelText}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-secondary)]">
          <span>
            无窗后台守护会销毁主窗口与预览视图释放内存，保持 Relay / 局域网 / IM 机器人与定时任务
            24/7 运行。
          </span>
          <button
            type="button"
            onClick={() => void window.agyDesktop.daemon.enterDaemonMode()}
            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            立即转入后台守护
          </button>
        </div>
      </div>

      <DaemonAutostartCard />

      <ToggleRow
        label={t("keepAwakeLabel")}
        description={t("keepAwakeDesc")}
        checked={config.keepAwake}
        onChange={(next) => void updateConfig({ keepAwake: next })}
      />

      <ToggleRow
        label={t("preventScreenSleepLabel")}
        description={t("preventScreenSleepDesc")}
        checked={config.preventScreenSleep}
        onChange={(next) => void updateConfig({ preventScreenSleep: next })}
      />

      <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {t("onboardingReopenBtn")}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {t("onboardingReopenDesc")}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            closeSettings();
            setOnboardingOpen(true);
          }}
          className="shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          {t("onboardingReopenBtn")}
        </button>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {t("releaseNotesTitle")}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {t("releaseNotesSubtitle")}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            closeSettings();
            setReleaseNotesOpen(true);
          }}
          className="shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          {t("releaseNotesOpenBtn")}
        </button>
      </div>

      <DesktopUpdaterCard />

      <div className="flex items-center justify-between pt-1">
        <div className="text-xs font-medium text-[var(--text-secondary)]">
          {t("systemInfoTitle")}
        </div>
        <button
          type="button"
          onClick={() => void onRefreshDiagnostics()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--ds-tile-hover)]"
        >
          <RefreshCw className="h-3 w-3" />
          <span>{t("refresh")}</span>
        </button>
      </div>

      <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] text-xs">
        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-[var(--text-secondary)]">{t("systemAppVersion")}</span>
          <span className="font-mono text-[var(--text-primary)]">
            v{hostPing?.version ?? "0.1.0"}
          </span>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-[var(--text-secondary)]">{t("systemHostStatus")}</span>
          <span
            className={`inline-flex items-center gap-1.5 font-medium ${
              hostPing?.ok ? "text-[var(--status-success)]" : "text-[var(--status-error)]"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                hostPing?.ok ? "bg-[var(--status-success)]" : "bg-[var(--status-error)]"
              }`}
            />
            {hostPing?.ok ? t("systemOnline") : t("systemOffline")}
          </span>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-[var(--text-secondary)]">{t("systemHostPid")}</span>
          <span className="font-mono text-[var(--text-primary)]">{hostPing?.pid ?? "—"}</span>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-[var(--text-secondary)]">{t("systemProtocolVersion")}</span>
          <span className="font-mono text-[var(--text-primary)]">
            v{hostPing?.protocolVersion ?? 1}
          </span>
        </div>
        <div className="flex flex-col gap-1 px-4 py-3">
          <span className="text-[var(--text-secondary)]">{t("systemDbPath")}</span>
          <span className="selectable-content break-all font-mono text-[11px] text-[var(--text-primary)]">
            {hostPing?.dbPath ?? "—"}
          </span>
        </div>
        <div className="flex flex-col gap-1 px-4 py-3">
          <span className="text-[var(--text-secondary)]">{t("systemProfilePath")}</span>
          <span className="selectable-content break-all font-mono text-[11px] text-[var(--text-primary)]">
            {authStatus?.profileDir ?? "—"}
          </span>
        </div>
      </div>

      {/* Categorized Runtime Logs, Crash Dumps & Diagnostics Bundle (B8-DIAG-1) */}
      <DiagnosticsSection />
    </div>
  );
}

function DaemonAutostartCard() {
  const showToast = useAppStore((s) => s.showToast);
  const [status, setStatus] = useState<AutostartStatus | null>(null);
  const [daemonStatus, setDaemonStatus] = useState<DaemonStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      window.agyDesktop.daemon.getAutostart().catch(() => null),
      window.agyDesktop.daemon.getStatus().catch(() => null),
    ]).then(([autoRes, daemonRes]) => {
      if (!active) return;
      if (autoRes) setStatus(autoRes);
      if (daemonRes) setDaemonStatus(daemonRes);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleUpdate = async (patch: { enabled: boolean; headless?: boolean }) => {
    setBusy(true);
    try {
      const next = await window.agyDesktop.daemon.setAutostart(patch);
      setStatus(next);
      showToast(next.enabled ? "已开启开机自启" : "已关闭开机自启", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-medium text-[var(--text-primary)]">
            开机自启与静默守护 (--headless)
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {status?.reason ||
              "登录系统后自动在后台启动 AGY Desktop 守护进程，电脑重启后手机远程与 IM 机器人自动恢复在线。"}
          </div>
        </div>
        <button
          type="button"
          disabled={busy || !status?.supported}
          onClick={() =>
            void handleUpdate({
              enabled: !(status?.enabled ?? false),
              headless: status?.headless ?? true,
            })
          }
          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${
            status?.enabled
              ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
          }`}
        >
          {status?.enabled ? "已开启" : "开启自启"}
        </button>
      </div>
      {status?.supported && (
        <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[11px] text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={status.headless}
            disabled={busy}
            onChange={(e) =>
              void handleUpdate({
                enabled: status.enabled,
                headless: e.target.checked,
              })
            }
            className="h-3.5 w-3.5 rounded accent-[var(--accent-neutral)]"
          />
          <span>以无窗低内存守护模式启动（不弹出主窗口，需要时从托盘唤醒）</span>
        </label>
      )}
      {status?.unitPath && status.enabled && (
        <div className="mt-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--text-muted)]">
          systemd unit: {status.unitPath}
        </div>
      )}
      {daemonStatus && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-[11px] text-[var(--text-secondary)]">
          <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono">
            运行时长 {Math.floor(daemonStatus.uptimeSec / 60)}m {daemonStatus.uptimeSec % 60}s
          </span>
          <span
            className={`rounded px-2 py-0.5 ${
              daemonStatus.relayConnected
                ? "bg-[var(--status-success-soft)] text-[var(--status-success)]"
                : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
            }`}
          >
            Relay: {daemonStatus.relayConnected ? "在线" : "未连"}
          </span>
          <span
            className={`rounded px-2 py-0.5 ${
              daemonStatus.lanRunning
                ? "bg-[var(--status-success-soft)] text-[var(--status-success)]"
                : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
            }`}
          >
            LAN: {daemonStatus.lanRunning ? "运行中" : "未启动"}
          </span>
          <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono">
            活跃会话 {daemonStatus.activeSessions}
          </span>
        </div>
      )}
    </div>
  );
}
