import type {
  LanWebUiStatus,
  RelayClientState,
  RemoteAccessEndpointKind,
  RemotePushConfig,
} from "@agy-desktop/shared";
import {
  Bell,
  Clock,
  Cloud,
  Copy,
  Globe,
  Laptop,
  Link2,
  LogOut,
  Power,
  RefreshCw,
  Send,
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
  const [relayState, setRelayState] = useState<RelayClientState | null>(null);
  const [relayUrlDraft, setRelayUrlDraft] = useState(
    () => window.localStorage?.getItem("agy_relay_last_url") ?? "",
  );
  const [relayUsernameDraft, setRelayUsernameDraft] = useState(
    () => window.localStorage?.getItem("agy_relay_last_user") ?? "",
  );
  const [relayPasswordDraft, setRelayPasswordDraft] = useState("");
  const [relayHostNameDraft, setRelayHostNameDraft] = useState("");
  const [relayRegisterMode, setRelayRegisterMode] = useState(false);
  const [relayBusy, setRelayBusy] = useState(false);
  const [relayActionError, setRelayActionError] = useState<string | null>(null);
  const [portDraft, setPortDraft] = useState(String(config.lanWebUi?.port ?? 39393));
  const [busy, setBusy] = useState(false);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [pushDraft, setPushDraft] = useState<RemotePushConfig>(() => ({
    barkEnabled: Boolean(config.lanWebUi?.push?.barkEnabled),
    barkUrl: config.lanWebUi?.push?.barkUrl ?? "",
    webhookEnabled: Boolean(config.lanWebUi?.push?.webhookEnabled),
    webhookUrl: config.lanWebUi?.push?.webhookUrl ?? "",
    webhookType: config.lanWebUi?.push?.webhookType ?? "generic",
    webhookSecret: config.lanWebUi?.push?.webhookSecret ?? "",
    onApproval: config.lanWebUi?.push?.onApproval ?? true,
    onComplete: config.lanWebUi?.push?.onComplete ?? true,
    onError: config.lanWebUi?.push?.onError ?? true,
    onlyWhenOffline: Boolean(config.lanWebUi?.push?.onlyWhenOffline),
  }));
  const [pushSaving, setPushSaving] = useState(false);
  const [pushTesting, setPushTesting] = useState(false);
  const pushInitializedRef = useRef(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const portInitializedRef = useRef(false);
  const relayInitializedRef = useRef(false);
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
        if (next.pushConfig && !pushInitializedRef.current) {
          pushInitializedRef.current = true;
          setPushDraft(next.pushConfig);
        }
      }
      if (nextRelay) {
        setRelayState(nextRelay);
        if (!relayInitializedRef.current) {
          relayInitializedRef.current = true;
          if (nextRelay.relayUrl) setRelayUrlDraft(nextRelay.relayUrl);
          if (nextRelay.username) setRelayUsernameDraft(nextRelay.username);
          if (nextRelay.hostName) setRelayHostNameDraft(nextRelay.hostName);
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

  const handleRelayLogin = async () => {
    setRelayActionError(null);
    if (!window.agyDesktop.relay) {
      const msg = "桌面端主进程尚未加载云端中继模块，请完全退出并重启 AGY Desktop 后重试。";
      setRelayActionError(msg);
      showToast(msg, "error");
      return;
    }
    const cleanUrl = relayUrlDraft.trim();
    const cleanUser = relayUsernameDraft.trim();
    if (!cleanUrl) {
      const msg = "请先手动输入中继服务器地址（例如 https://relay.example.com）";
      setRelayActionError(msg);
      showToast(msg, "error");
      return;
    }
    if (!cleanUser || !relayPasswordDraft) {
      const msg = "请填写完整的账号用户名和密码";
      setRelayActionError(msg);
      showToast(msg, "error");
      return;
    }
    setRelayBusy(true);
    try {
      window.localStorage?.setItem("agy_relay_last_url", cleanUrl);
      window.localStorage?.setItem("agy_relay_last_user", cleanUser);
      const next = await window.agyDesktop.relay.loginAndConnect({
        relayUrl: cleanUrl,
        username: cleanUser,
        password: relayPasswordDraft,
        hostName: relayHostNameDraft || undefined,
        register: relayRegisterMode,
        autoConnect: true,
      });
      setRelayState(next);
      setRelayPasswordDraft("");
      setRelayActionError(null);
      showToast("已连接云端中继，手机端登录后即可直连本机", "success");
      void loadStatus(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRelayActionError(msg);
      showToast(msg, "error");
    } finally {
      setRelayBusy(false);
    }
  };

  const handleRelayConnect = async () => {
    if (!window.agyDesktop.relay) return;
    setRelayBusy(true);
    try {
      const next = await window.agyDesktop.relay.connect();
      setRelayState(next);
      showToast("已重连云端中继", "success");
      void loadStatus(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRelayBusy(false);
    }
  };

  const handleRelayDisconnect = async () => {
    if (!window.agyDesktop.relay) return;
    setRelayBusy(true);
    try {
      const next = await window.agyDesktop.relay.disconnect();
      setRelayState(next);
      showToast("已断开云端中继连接", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRelayBusy(false);
    }
  };

  const handleRelayLogout = async () => {
    if (!window.agyDesktop.relay) return;
    setRelayBusy(true);
    try {
      const next = await window.agyDesktop.relay.logout();
      setRelayState(next);
      setRelayPasswordDraft("");
      showToast("已退出云端中继账号", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRelayBusy(false);
    }
  };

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

  const handleSavePush = async () => {
    setPushSaving(true);
    try {
      const next = await window.agyDesktop.lanWebUi.updateSettings({
        push: pushDraft,
      });
      setStatus(next);
      if (next.pushConfig) {
        setPushDraft(next.pushConfig);
      }
      showToast(t("lanPushSavedToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setPushSaving(false);
    }
  };

  const handleTestPush = async (channel: "bark" | "webhook" = "bark") => {
    setPushTesting(true);
    try {
      const res =
        channel === "webhook"
          ? await window.agyDesktop.lanWebUi.testPush({
              webhookUrl: (pushDraft.webhookUrl ?? "").trim() || undefined,
              webhookType: pushDraft.webhookType ?? "generic",
              webhookSecret: (pushDraft.webhookSecret ?? "").trim() || undefined,
            })
          : await window.agyDesktop.lanWebUi.testPush({
              barkUrl: pushDraft.barkUrl.trim() || undefined,
            });
      if (res.ok) {
        showToast(t("lanPushTestSuccessToast"), "success");
      } else {
        showToast(res.error || t("lanPushTestFailedToast"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setPushTesting(false);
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
  const relayOnlineClientCount = (status?.pairedDevices ?? []).filter(
    (d) => d.channel === "relay" && d.online,
  ).length;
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
              <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--overlay-fg)] p-2">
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
                                ? "bg-[var(--status-info-soft)] text-[var(--status-info)]"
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

      {/* Self-hosted Cloud Relay (Login & Direct Connect) */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
            <Cloud className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>云端中继（Relay 登录直连）</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                relayState?.status === "connected"
                  ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                  : relayState?.status === "error"
                    ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                    : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              }`}
            >
              {relayState?.status === "connected"
                ? "已连接云端"
                : relayState?.status === "connecting" || relayState?.status === "reconnecting"
                  ? "连接中…"
                  : relayState?.status === "error"
                    ? "连接异常"
                    : "未连接"}
            </span>
            {relayOnlineClientCount > 0 && (
              <span className="rounded-full bg-[var(--status-info-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-info)]">
                {t("lanRelayOnlineClientsBadge", { count: relayOnlineClientCount })}
              </span>
            )}
          </div>

          {relayState?.loggedIn ? (
            <div className="flex items-center gap-1.5">
              {relayState.status === "connected" ? (
                <button
                  type="button"
                  disabled={relayBusy}
                  onClick={() => void handleRelayDisconnect()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2.5 py-1 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/20 disabled:opacity-50"
                >
                  断开中继
                </button>
              ) : (
                <button
                  type="button"
                  disabled={relayBusy}
                  onClick={() => void handleRelayConnect()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
                >
                  重新连接
                </button>
              )}
              <button
                type="button"
                disabled={relayBusy}
                onClick={() => void handleRelayLogout()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                <LogOut className="h-3 w-3" />
                <span>退出</span>
              </button>
            </div>
          ) : null}
        </div>

        <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
          连接你自建的 AGY Relay 中继（支持自有域名 HTTPS）后，手机端无需 VPN / 局域网 / 配对码，登录同一账号即可直接发现并控制本机。
        </p>

        {relayState?.loggedIn ? (
          <div className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs sm:grid-cols-3">
            <div className="min-w-0">
              <div className="text-[10.5px] text-[var(--text-muted)]">中继服务器</div>
              <div className="mt-0.5 truncate font-mono text-[var(--text-primary)]">
                {relayState.relayUrl}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10.5px] text-[var(--text-muted)]">当前账号</div>
              <div className="mt-0.5 truncate font-medium text-[var(--text-primary)]">
                {relayState.username}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10.5px] text-[var(--text-muted)]">本机名称 / ID</div>
              <div className="mt-0.5 truncate font-mono text-[var(--text-primary)]">
                {relayState.hostName} ({relayState.hostId.slice(0, 12)})
              </div>
            </div>
            <div className="col-span-full flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
              <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                <span className="rounded bg-[var(--status-success-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--status-success)]">
                  E2EE P-256
                </span>
                <span>
                  安全指纹：
                  <strong className="font-mono text-[var(--text-primary)]">
                    {relayState.e2eeFingerprint || "初始化中…"}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={Boolean(relayState.requireE2ee)}
                    disabled={relayBusy}
                    onChange={async (e) => {
                      setRelayBusy(true);
                      try {
                        const next = await window.agyDesktop.relay.setRequireE2ee(e.target.checked);
                        setRelayState(next);
                        showToast(
                          e.target.checked ? "已强制云端中继仅接受 E2EE 密文请求" : "已关闭强制 E2EE",
                          "success",
                        );
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : String(err), "error");
                      } finally {
                        setRelayBusy(false);
                      }
                    }}
                    className="h-3.5 w-3.5 rounded accent-[var(--accent-neutral)]"
                  />
                  <span>强制仅密文</span>
                </label>
                <button
                  type="button"
                  disabled={relayBusy}
                  onClick={async () => {
                    setRelayBusy(true);
                    try {
                      const next = await window.agyDesktop.relay.rotateE2eeKey();
                      setRelayState(next);
                      showToast(`已轮换 E2EE 密钥（新指纹：${next.e2eeFingerprint ?? ""}）`, "success");
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : String(err), "error");
                    } finally {
                      setRelayBusy(false);
                    }
                  }}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
                >
                  轮换密钥
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-[11px]">
              <span className="text-[var(--text-secondary)]">中继服务器地址</span>
              <input
                type="url"
                value={relayUrlDraft}
                onChange={(e) => {
                  setRelayUrlDraft(e.target.value);
                  if (relayActionError) setRelayActionError(null);
                }}
                placeholder="例如 https://relay.example.com"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]/60 focus:border-[var(--border-strong)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px]">
              <span className="text-[var(--text-secondary)]">本机名称（手机端展示）</span>
              <input
                type="text"
                value={relayHostNameDraft}
                onChange={(e) => setRelayHostNameDraft(e.target.value)}
                placeholder="家里 Win-PC / 公司 Mac"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px]">
              <span className="text-[var(--text-secondary)]">账号用户名</span>
              <input
                type="text"
                value={relayUsernameDraft}
                onChange={(e) => setRelayUsernameDraft(e.target.value)}
                placeholder="ren"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px]">
              <span className="text-[var(--text-secondary)]">密码</span>
              <input
                type="password"
                value={relayPasswordDraft}
                onChange={(e) => setRelayPasswordDraft(e.target.value)}
                placeholder="至少 6 位密码"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={relayRegisterMode}
                  onChange={(e) => setRelayRegisterMode(e.target.checked)}
                  className="accent-[var(--accent-neutral)]"
                />
                <span>首次使用，注册新账号</span>
              </label>
              <button
                type="button"
                disabled={relayBusy}
                onClick={() => void handleRelayLogin()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                <Cloud className="h-3.5 w-3.5" />
                <span>
                  {relayBusy
                    ? "正在连接云端…"
                    : relayRegisterMode
                      ? "注册并连接云端"
                      : "登录并连接云端"}
                </span>
              </button>
            </div>
          </div>
        )}

        {relayActionError || relayState?.lastError ? (
          <p className="mt-2 text-[11px] text-[var(--status-error)]">
            {relayActionError ?? relayState?.lastError}
          </p>
        ) : null}
      </div>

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

      {/* Background Push Notification (Bark) */}
      <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
              <Bell className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("lanPushTitle")}</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {t("lanPushDesc")}
            </p>
          </div>
          <input
            type="checkbox"
            aria-label={t("lanPushTitle")}
            checked={pushDraft.barkEnabled}
            onChange={(e) =>
              setPushDraft((prev) => ({ ...prev, barkEnabled: e.target.checked }))
            }
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent-neutral)]"
          />
        </div>

        <label className="block space-y-1">
          <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
            {t("lanPushBarkUrlLabel")}
          </span>
          <input
            type="url"
            value={pushDraft.barkUrl}
            onChange={(e) => setPushDraft((prev) => ({ ...prev, barkUrl: e.target.value }))}
            placeholder="https://api.day.app/你的Key"
            className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-accent)]"
          />
        </label>

        {/* Multi-channel Webhook Push (Generic / DingTalk / WeCom) */}
        <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11.5px] font-medium text-[var(--text-primary)]">
                多通道 Webhook 推送（通用 / 钉钉 / 企业微信）
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">
                仅允许安全的公网 HTTPS 地址；钉钉支持 HMAC-SHA256 加签，通用通道支持 X-AGY-Signature-256。
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="启用多通道 Webhook 推送"
              checked={Boolean(pushDraft.webhookEnabled)}
              onChange={(e) =>
                setPushDraft((prev) => ({ ...prev, webhookEnabled: e.target.checked }))
              }
              className="h-4 w-4 shrink-0 accent-[var(--accent-neutral)]"
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <select
              value={pushDraft.webhookType ?? "generic"}
              onChange={(e) =>
                setPushDraft((prev) => ({
                  ...prev,
                  webhookType: e.target.value as "generic" | "dingtalk" | "wecom",
                }))
              }
              className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)] outline-none"
            >
              <option value="generic">通用 JSON Webhook</option>
              <option value="dingtalk">钉钉自定义机器人</option>
              <option value="wecom">企业微信群机器人</option>
            </select>
            <input
              type="url"
              value={pushDraft.webhookUrl ?? ""}
              onChange={(e) => setPushDraft((prev) => ({ ...prev, webhookUrl: e.target.value }))}
              placeholder="https://oapi.dingtalk.com/robot/send?access_token=..."
              className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] sm:col-span-2"
            />
          </div>

          <div className="flex items-center gap-2">
            <input
              type="password"
              value={pushDraft.webhookSecret ?? ""}
              onChange={(e) =>
                setPushDraft((prev) => ({ ...prev, webhookSecret: e.target.value }))
              }
              placeholder="可选加签密钥（钉钉 SEC... 或通用 HMAC Secret）"
              className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
            <button
              type="button"
              disabled={pushTesting || !(pushDraft.webhookUrl ?? "").trim()}
              onClick={() => void handleTestPush("webhook")}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              <Send className="h-3 w-3" />
              <span>测试 Webhook</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(
            [
              { key: "onApproval", label: t("lanPushOnApproval") },
              { key: "onComplete", label: t("lanPushOnComplete") },
              { key: "onError", label: t("lanPushOnError") },
              { key: "onlyWhenOffline", label: t("lanPushOnlyOffline") },
            ] as const
          ).map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)]"
            >
              <input
                type="checkbox"
                checked={pushDraft[item.key]}
                onChange={(e) =>
                  setPushDraft((prev) => ({ ...prev, [item.key]: e.target.checked }))
                }
                className="h-3.5 w-3.5 shrink-0 accent-[var(--accent-neutral)]"
              />
              <span className="truncate">{item.label}</span>
            </label>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={pushTesting || !pushDraft.barkUrl.trim()}
            onClick={() => void handleTestPush("bark")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            <Send className="h-3 w-3" />
            <span>{pushTesting ? t("lanPushTestingBtn") : t("lanPushTestBtn")}</span>
          </button>
          <button
            type="button"
            disabled={pushSaving}
            onClick={() => void handleSavePush()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 text-xs font-semibold text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
          >
            <span>{pushSaving ? t("lanPushSavingBtn") : t("lanPushSaveBtn")}</span>
          </button>
        </div>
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
              const isRelay = dev.channel === "relay";
              const isMobile =
                /mobile|iphone|android|ipad|okhttp|dalvik|cfnetwork|agy/i.test(dev.userAgent) ||
                /iphone|android|ipad|mobile/i.test(dev.label);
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
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {dev.label}
                        </span>
                        {isRelay && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-info-soft)] px-1.5 py-0.2 text-[10px] font-medium text-[var(--status-info)]">
                            <Cloud className="h-2.5 w-2.5" />
                            <span>{t("lanDeviceChannelRelay")}</span>
                          </span>
                        )}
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
                        {dev.lastIp
                          ? `${dev.lastIp} · `
                          : isRelay
                            ? `${t("lanDeviceChannelRelay")} · `
                            : ""}
                        {t("lanDeviceLastSeen", {
                          time: new Date(dev.lastSeenAt || dev.pairedAt).toLocaleString(),
                        })}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRevoke(dev.id, isRelay)}
                    className="shrink-0 rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                  >
                    {isRelay ? t("lanDisconnectBtn") : t("lanRevokeBtn")}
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
