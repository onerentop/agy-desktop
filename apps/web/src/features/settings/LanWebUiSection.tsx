import type { LanWebUiStatus, RelayClientState } from "@agy-desktop/shared";
import { Power, RefreshCw, ShieldAlert, ShieldCheck, Wifi } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { LanPairedDevicesCard } from "./lan/LanPairedDevicesCard.tsx";
import { LanPairingCard } from "./lan/LanPairingCard.tsx";
import { LanPushCard } from "./lan/LanPushCard.tsx";
import { LanRelayCard } from "./lan/LanRelayCard.tsx";
import { LanTunnelCard } from "./lan/LanTunnelCard.tsx";

const EMPTY_DEVICES: LanWebUiStatus["pairedDevices"] = [];

export function LanWebUiSection() {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const showToast = useAppStore((s) => s.showToast);

  const [status, setStatus] = useState<LanWebUiStatus | null>(null);
  const [relayState, setRelayState] = useState<RelayClientState | null>(null);
  const [portDraft, setPortDraft] = useState(String(config.lanWebUi?.port ?? 39393));
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const portInitializedRef = useRef(false);
  const statusInFlightRef = useRef(false);
  const expiredRefreshRef = useRef<number | null>(null);

  const loadStatus = useCallback(async (syncPort = false) => {
    if (statusInFlightRef.current) return;
    statusInFlightRef.current = true;
    try {
      const [next, nextRelay] = await Promise.all([
        window.agyDesktop.lanWebUi.getStatus().catch(() => null),
        window.agyDesktop.relay?.getStatus().catch(() => null),
      ]);
      if (next) {
        setStatus(next);
        if (syncPort || !portInitializedRef.current || next.running) {
          portInitializedRef.current = true;
          setPortDraft(String(next.port));
        }
      }
      if (nextRelay) {
        setRelayState(nextRelay);
      }
    } finally {
      statusInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    void loadStatus(true);
  }, [loadStatus]);

  // Poll live status every 5 seconds while panel is open to track device presence & connections
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadStatus(false);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [loadStatus]);

  // 1-second ticker for pairing code countdown
  useEffect(() => {
    if (!status?.running || !status.pairingExpiresAt) return;
    const expiresAt = status.pairingExpiresAt;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= expiresAt && expiredRefreshRef.current !== expiresAt) {
        expiredRefreshRef.current = expiresAt;
        void loadStatus(false);
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [status?.running, status?.pairingExpiresAt, loadStatus]);

  const handleCopyText = useCallback(
    (text: string) => {
      void navigator.clipboard.writeText(text);
      showToast(t("copied"), "success");
    },
    [showToast, t],
  );

  const handleStart = async () => {
    const parsedPort = Math.max(1024, Math.min(65535, Number.parseInt(portDraft, 10) || 39393));
    setBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.start(parsedPort);
      setStatus(next);
      setPortDraft(String(next.port));
      showToast(t("lanStartedToast", { port: next.port }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.stop();
      setStatus(next);
      showToast(t("lanStoppedToast"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshCode = async () => {
    setBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.refreshPairingCode();
      setStatus(next);
      setNowMs(Date.now());
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSelectQrTarget = async (url: string) => {
    setBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.setQrTarget(url);
      setStatus(next);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAllowFullAccess = async (checked: boolean) => {
    setBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.updateSettings({
        allowRemoteFullAccess: checked,
      });
      setStatus(next);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (deviceId: string, isRelay = false) => {
    setBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.revokeDevice(deviceId);
      setStatus(next);
      showToast(t(isRelay ? "lanDisconnectedToast" : "lanRevokedToast"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeAll = async () => {
    setBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.revokeAll();
      setStatus(next);
      showToast(t("lanRevokedToast"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const pairedDevices = status?.pairedDevices ?? EMPTY_DEVICES;
  const relayOnlineClientCount = pairedDevices.filter(
    (d) => d.channel === "relay" && d.online,
  ).length;
  const allowRemoteFullAccess = Boolean(
    status?.allowRemoteFullAccess ?? config.lanWebUi?.allowRemoteFullAccess ?? false,
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Wifi className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("lanTitle")}</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
              status?.running
                ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
            }`}
          >
            {status?.running ? t("lanStatusRunning") : t("lanStatusStopped")}
          </span>
          {status?.running && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  (status.activeConnections ?? 0) > 0
                    ? "bg-[var(--status-success)]"
                    : "bg-[var(--text-muted)]"
                }`}
              />
              {t("lanActiveConnections", { count: status.activeConnections ?? 0 })}
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">{t("lanSubtitle")}</p>
      </div>

      {/* Port & Start/Stop */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[var(--text-secondary)]">{t("lanPortLabel")}</span>
          <input
            type="number"
            min={1024}
            max={65535}
            disabled={status?.running || busy}
            value={portDraft}
            onChange={(e) => setPortDraft(e.target.value)}
            className="w-32 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
          />
        </label>

        {status?.running ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleStop()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-3 py-1.5 text-xs font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/20 disabled:opacity-50"
          >
            <Power className="h-3.5 w-3.5" />
            <span>{t("lanStopBtn")}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleStart()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
          >
            <Power className="h-3.5 w-3.5" />
            <span>{t("lanStartBtn")}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => void loadStatus()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>{t("refresh")}</span>
        </button>
      </div>

      {/* Active Server Multi-Channel QR Code, Countdown & Access Endpoints */}
      {status?.running && (
        <LanPairingCard
          status={status}
          nowMs={nowMs}
          busy={busy}
          onSelectQrTarget={handleSelectQrTarget}
          onRefreshCode={handleRefreshCode}
          onCopyText={handleCopyText}
        />
      )}

      {/* Self-hosted Cloud Relay (Login & Direct Connect) */}
      <LanRelayCard
        relayState={relayState}
        relayOnlineClientCount={relayOnlineClientCount}
        onRelayStateChange={setRelayState}
        onRefreshStatus={() => void loadStatus(false)}
        showToast={showToast}
      />

      {/* Optional Cloudflare Quick Tunnel */}
      <LanTunnelCard
        serverRunning={Boolean(status?.running)}
        tunnelState={status?.tunnel}
        onStatusChange={setStatus}
        onCopyText={handleCopyText}
        showToast={showToast}
      />

      {/* Remote Security Policy */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-2 flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
          {allowRemoteFullAccess ? (
            <ShieldAlert className="h-4 w-4 text-[var(--status-warning)]" />
          ) : (
            <ShieldCheck className="h-4 w-4 text-[var(--status-success)]" />
          )}
          <span>{t("lanSecurityTitle")}</span>
        </div>
        <label className="flex cursor-pointer items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-[var(--text-primary)]">
              {t("lanAllowFullAccessLabel")}
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
              {t("lanAllowFullAccessDesc")}
            </p>
          </div>
          <input
            type="checkbox"
            disabled={busy}
            checked={allowRemoteFullAccess}
            onChange={(e) => void handleToggleAllowFullAccess(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent-neutral)]"
          />
        </label>
      </div>

      {/* Background Push Notification (Bark & Multi-channel Webhook) */}
      <LanPushCard
        initialPushConfig={config.lanWebUi?.push}
        statusPushConfig={status?.pushConfig}
        onStatusChange={setStatus}
        showToast={showToast}
      />

      {/* Paired Devices Registry */}
      <LanPairedDevicesCard
        pairedDevices={pairedDevices}
        onRevoke={handleRevoke}
        onRevokeAll={handleRevokeAll}
      />
    </div>
  );
}
