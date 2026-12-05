import type { LanWebUiStatus, RemoteAccessEndpointKind } from "@agy-desktop/shared";
import { Clock, Copy, Link2, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

function formatCountdown(expiresAt: number | null, nowMs: number): string {
  if (!expiresAt) return "00:00";
  const remainSec = Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
  const m = Math.floor(remainSec / 60);
  const s = remainSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export interface LanPairingCardProps {
  status: LanWebUiStatus;
  nowMs: number;
  busy: boolean;
  onSelectQrTarget: (url: string) => Promise<void>;
  onRefreshCode: () => Promise<void>;
  onCopyText: (text: string) => void;
}

export function LanPairingCard({
  status,
  nowMs,
  busy,
  onSelectQrTarget,
  onRefreshCode,
  onCopyText,
}: LanPairingCardProps) {
  const { t } = useTranslation();

  const qrDataUrl = status.qrSvg
    ? `data:image/svg+xml;utf8,${encodeURIComponent(status.qrSvg)}`
    : null;

  const endpoints = status.endpoints ?? [];
  const selectedQrUrl = status.selectedQrUrl ?? status.primaryUrl ?? null;
  const activeKind: RemoteAccessEndpointKind =
    endpoints.find((ep) => ep.url === selectedQrUrl)?.kind ?? "lan";

  const firstByKind = (kind: RemoteAccessEndpointKind) =>
    endpoints.find((ep) => ep.kind === kind) ?? null;

  const lanEndpoint = firstByKind("lan");
  const tailscaleEndpoint = firstByKind("tailscale");
  const tunnelEndpoint = firstByKind("tunnel");

  const fullPairLink =
    selectedQrUrl && status.pairingCode ? `${selectedQrUrl}/#code=${status.pairingCode}` : null;

  return (
    <div className="grid grid-cols-1 gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4 sm:grid-cols-[196px_1fr]">
      <div className="flex flex-col items-center gap-2.5">
        {/* QR Channel Selector */}
        <div className="grid w-full grid-cols-3 gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[10.5px]">
          <button
            type="button"
            disabled={!lanEndpoint || busy}
            onClick={() => lanEndpoint && void onSelectQrTarget(lanEndpoint.url)}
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
            onClick={() => tailscaleEndpoint && void onSelectQrTarget(tailscaleEndpoint.url)}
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
            onClick={() => tunnelEndpoint && void onSelectQrTarget(tunnelEndpoint.url)}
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
            onClick={() => onCopyText(fullPairLink)}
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
                  onCopyText(status.pairingCode);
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
              onClick={() => void onRefreshCode()}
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
                    onClick={() => void onSelectQrTarget(ep.url)}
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
                    onClick={() => onCopyText(ep.url)}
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
  );
}
