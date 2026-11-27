import type { LanWebUiStatus } from "@agy-desktop/shared";
import { Copy, Laptop, Power, RefreshCw, ShieldOff, Smartphone, Wifi } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function LanWebUiSection() {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const showToast = useAppStore((s) => s.showToast);

  const [status, setStatus] = useState<LanWebUiStatus | null>(null);
  const [portDraft, setPortDraft] = useState(String(config.lanWebUi?.port ?? 39393));
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    const next = await window.agyDesktop.lanWebUi.getStatus().catch(() => null);
    if (next) {
      setStatus(next);
      setPortDraft(String(next.port));
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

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

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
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

      {/* Active Server QR Code, URLs & 6-Digit Pairing Code */}
      {status?.running && (
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4 sm:grid-cols-[176px_1fr]">
          <div className="flex flex-col items-center gap-2">
            {qrDataUrl && (
              <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-white p-2">
                <img src={qrDataUrl} alt="LAN Pairing QR Code" className="h-36 w-36" />
              </div>
            )}
            <span className="text-center text-[10.5px] leading-tight text-[var(--text-muted)]">
              {t("lanQrHint")}
            </span>
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <div>
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                {t("lanPairingCodeLabel")}
              </div>
              <div className="mt-1.5 flex items-center gap-2">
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
                  onClick={() => void handleRefreshCode()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
                {status.urls.map((u) => (
                  <div
                    key={u}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  >
                    <span className="selectable-content truncate font-mono text-[var(--text-primary)]">
                      {u}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(u);
                        showToast(t("copied"), "success");
                      }}
                      className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {t("copy")}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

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
              return (
                <div
                  key={dev.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {isMobile ? (
                      <Smartphone className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                    ) : (
                      <Laptop className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--text-primary)]">
                        {dev.label}
                      </div>
                      <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                        {new Date(dev.pairedAt).toLocaleString()}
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
