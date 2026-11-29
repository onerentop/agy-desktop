import type { LanWebUiStatus, RemoteAccessEndpointKind } from "@agy-desktop/shared";
import {
  Clock,
  Copy,
  Globe,
  Laptop,
  Link2,
  Power,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Wifi,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

function formatCountdown(expiresAt: number | null, nowMs: number): string {
  if (!expiresAt) return "00:00";
  const remainSec = Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
  const m = Math.floor(remainSec / 60);
  const s = remainSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function LanWebUiSection() {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const showToast = useAppStore((s) => s.showToast);

  const [status, setStatus] = useState<LanWebUiStatus | null>(null);
  const [portDraft, setPortDraft] = useState(String(config.lanWebUi?.port ?? 39393));
  const [busy, setBusy] = useState(false);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const portInitializedRef = useRef(false);
  const statusInFlightRef = useRef(false);
  const expiredRefreshRef = useRef<number | null>(null);

  const loadStatus = useCallback(async (syncPort = false) => {
    if (statusInFlightRef.current) return;
    statusInFlightRef.current = true;
    try {
      const next = await window.agyDesktop.lanWebUi.getStatus().catch(() => null);
      if (next) {
        setStatus(next);
        if (syncPort || !portInitializedRef.current || next.running) {
          portInitializedRef.current = true;
          setPortDraft(String(next.port));
        }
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

  const handleStartTunnel = async () => {
    setTunnelBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.startTunnel();
      setStatus(next);
      if (next.tunnel?.status === "running" && next.tunnel.publicUrl) {
        showToast(t("lanTunnelStartedToast", { url: next.tunnel.publicUrl }), "success");
      } else if (next.tunnel?.error) {
        showToast(next.tunnel.error, "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleStopTunnel = async () => {
    setTunnelBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.stopTunnel();
      setStatus(next);
      showToast(t("lanTunnelStoppedToast"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setTunnelBusy(false);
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

  const handleRevoke = async (deviceId: string) => {
    setBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.revokeDevice(deviceId);
      setStatus(next);
      showToast(t("lanRevokedToast"), "info");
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

  const qrDataUrl = status?.qrSvg
    ? `data:image/svg+xml;utf8,${encodeURIComponent(status.qrSvg)}`
    : null;

  const endpoints = status?.endpoints ?? [];
  const selectedQrUrl = status?.selectedQrUrl ?? status?.primaryUrl ?? null;
  const activeKind: RemoteAccessEndpointKind =
    endpoints.find((ep) => ep.url === selectedQrUrl)?.kind ?? "lan";

  const firstByKind = (kind: RemoteAccessEndpointKind) =>
    endpoints.find((ep) => ep.kind === kind) ?? null;

  const lanEndpoint = firstByKind("lan");
  const tailscaleEndpoint = firstByKind("tailscale");
  const tunnelEndpoint = firstByKind("tunnel");

  const fullPairLink =
    selectedQrUrl && status?.pairingCode ? `${selectedQrUrl}/#code=${status.pairingCode}` : null;

  const tunnelState = status?.tunnel;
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
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4 sm:grid-cols-[196px_1fr]">
          <div className="flex flex-col items-center gap-2.5">
            {/* QR Channel Selector */}
            <div className="grid w-full grid-cols-3 gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[10.5px]">
              <button
                type="button"
                disabled={!lanEndpoint || busy}
                onClick={() => lanEndpoint && void handleSelectQrTarget(lanEndpoint.url)}
                className={`rounded-md px-1.5 py-1 font-medium transition ${
                  activeKind === "lan"
                    ? "bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                } disabled:opacity-40`}
              >
                {t("lanChannelLan")}
              </button>
              <button
                type="button"
                disabled={!tailscaleEndpoint || busy}
                title={tailscaleEndpoint ? tailscaleEndpoint.label : t("lanTailscaleNotConnected")}
                onClick={() =>
                  tailscaleEndpoint && void handleSelectQrTarget(tailscaleEndpoint.url)
                }
                className={`rounded-md px-1.5 py-1 font-medium transition ${
                  activeKind === "tailscale"
                    ? "bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                } disabled:opacity-40`}
              >
                {t("lanChannelTailscale")}
              </button>
              <button
                type="button"
                disabled={!tunnelEndpoint || busy}
                onClick={() => tunnelEndpoint && void handleSelectQrTarget(tunnelEndpoint.url)}
                className={`rounded-md px-1.5 py-1 font-medium transition ${
                  activeKind === "tunnel"
                    ? "bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                } disabled:opacity-40`}
              >
                {t("lanChannelTunnel")}
              </button>
            </div>

            {qrDataUrl && (
              <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-white p-2">
                <img src={qrDataUrl} alt="LAN Pairing QR Code" className="h-36 w-36" />
              </div>
            )}

            {fullPairLink && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(fullPairLink);
                  showToast(t("copied"), "success");
                }}
                className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Link2 className="h-3 w-3" />
                <span>{t("lanCopyPairLinkBtn")}</span>
              </button>
            )}

            <span className="text-center text-[10.5px] leading-tight text-[var(--text-muted)]">
              {t("lanQrHint")}
            </span>
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <div>
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--text-secondary)]">
                <span>{t("lanPairingCodeLabel")}</span>
                {status.pairingExpiresAt && (
                  <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[var(--text-muted)]">
                    <Clock className="h-3 w-3" />
                    {t("lanCodeExpiresIn", {
                      time: formatCountdown(status.pairingExpiresAt, nowMs),
                    })}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <span className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-lg font-bold tracking-[0.28em] text-[var(--text-primary)]">
                  {status.pairingCode ?? "------"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (status.pairingCode) {
                      void navigator.clipboard.writeText(status.pairingCode);
                      showToast(t("copied"), "success");
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{t("copy")}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRefreshCode()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{t("lanRefreshCodeBtn")}</span>
                </button>
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                {t("lanUrlsLabel")}
              </div>
              <div className="mt-1.5 flex flex-col gap-1.5">
                {endpoints.map((ep) => {
                  const isSelected = ep.url === selectedQrUrl;
                  return (
                    <div
                      key={ep.url}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                        isSelected
                          ? "border-[var(--border-strong)] bg-[var(--bg-surface)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/70"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleSelectQrTarget(ep.url)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                            ep.kind === "tunnel"
                              ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                              : ep.kind === "tailscale"
                                ? "bg-sky-500/15 text-sky-400"
                                : "bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {ep.kind}
                        </span>
                        <span className="selectable-content truncate font-mono text-[var(--text-primary)]">
                          {ep.url}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(ep.url);
                          showToast(t("copied"), "success");
                        }}
                        className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        {t("copy")}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Optional Cloudflare Quick Tunnel */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
            <Globe className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{t("lanTunnelTitle")}</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                tunnelState?.status === "running"
                  ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                  : tunnelState?.status === "unavailable"
                    ? "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                    : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              }`}
            >
              {tunnelState?.status === "running"
                ? t("lanTunnelStatusRunning")
                : tunnelState?.status === "starting"
                  ? t("lanTunnelStatusStarting")
                  : tunnelState?.status === "unavailable"
                    ? t("lanTunnelStatusUnavailable")
                    : t("lanTunnelStatusReady")}
            </span>
          </div>

          {tunnelState?.status === "running" ? (
            <button
              type="button"
              disabled={tunnelBusy}
              onClick={() => void handleStopTunnel()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2.5 py-1 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/20 disabled:opacity-50"
            >
              {t("lanTunnelStopBtn")}
            </button>
          ) : (
            <button
              type="button"
              disabled={tunnelBusy || !status?.running || tunnelState?.status === "unavailable"}
              onClick={() => void handleStartTunnel()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40"
            >
              {t("lanTunnelStartBtn")}
            </button>
          )}
        </div>

        {tunnelState?.status === "running" && tunnelState.publicUrl ? (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-[var(--status-success)]/30 bg-[var(--status-success)]/5 px-2.5 py-1.5 text-xs">
            <span className="selectable-content truncate font-mono text-[var(--text-primary)]">
              {tunnelState.publicUrl}
            </span>
            <button
              type="button"
              onClick={() => {
                if (tunnelState.publicUrl) {
                  void navigator.clipboard.writeText(tunnelState.publicUrl);
                  showToast(t("copied"), "success");
                }
              }}
              className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-[var(--status-success)] hover:bg-[var(--bg-hover)]"
            >
              {t("copy")}
            </button>
          </div>
        ) : tunnelState?.status === "unavailable" ? (
          <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
            {t("lanTunnelUnavailableHint")}
          </p>
        ) : !status?.running ? (
          <p className="mt-2 text-[11px] text-[var(--text-muted)]">
            {t("lanTunnelNeedServerHint")}
          </p>
        ) : tunnelState?.error ? (
          <p className="mt-2 text-[11px] text-[var(--status-error)]">{tunnelState.error}</p>
        ) : null}
      </div>

      {/* Remote Security Policy */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-2 flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
          {allowRemoteFullAccess ? (
            <ShieldAlert className="h-4 w-4 text-amber-400" />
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

      {/* Paired Devices Registry */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {t("lanPairedDevicesTitle", { count: status?.pairedDevices.length ?? 0 })}
          </div>
          {(status?.pairedDevices.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => void handleRevokeAll()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/40 px-2.5 py-1 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
            >
              <ShieldOff className="h-3 w-3" />
              <span>{t("lanRevokeAllBtn")}</span>
            </button>
          )}
        </div>

        {(status?.pairedDevices.length ?? 0) === 0 ? (
          <div className="py-3 text-center text-xs text-[var(--text-muted)]">
            {t("lanNoPairedDevices")}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {status?.pairedDevices.map((dev) => {
              const isMobile = /mobile|iphone|android|ipad/i.test(dev.userAgent);
              const isOnline = Boolean(dev.online);
              const connCount = dev.connectedCount ?? 0;
              return (
                <div
                  key={dev.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="relative shrink-0">
                      {isMobile ? (
                        <Smartphone className="h-4 w-4 text-[var(--text-secondary)]" />
                      ) : (
                        <Laptop className="h-4 w-4 text-[var(--text-secondary)]" />
                      )}
                      <span
                        className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-surface)] ${
                          isOnline ? "bg-[var(--status-success)]" : "bg-[var(--text-muted)]/60"
                        }`}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {dev.label}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.2 text-[10px] ${
                            isOnline
                              ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                              : "bg-[var(--bg-hover)] text-[var(--text-muted)]"
                          }`}
                        >
                          {isOnline
                            ? t("lanDeviceOnline", { count: connCount })
                            : t("lanDeviceOffline")}
                        </span>
                      </div>
                      <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                        {dev.lastIp ? `${dev.lastIp} · ` : ""}
                        {t("lanDeviceLastSeen", {
                          time: new Date(dev.lastSeenAt || dev.pairedAt).toLocaleString(),
                        })}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRevoke(dev.id)}
                    className="shrink-0 rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                  >
                    {t("lanRevokeBtn")}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
