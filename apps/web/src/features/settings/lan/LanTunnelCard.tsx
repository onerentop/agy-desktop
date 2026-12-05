import type { LanWebUiStatus } from "@agy-desktop/shared";
import { Globe } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export interface LanTunnelCardProps {
  serverRunning: boolean;
  tunnelState: LanWebUiStatus["tunnel"];
  onStatusChange: (next: LanWebUiStatus) => void;
  onCopyText: (text: string) => void;
  showToast: (msg: string, type?: "info" | "success" | "error") => void;
}

export function LanTunnelCard({
  serverRunning,
  tunnelState,
  onStatusChange,
  onCopyText,
  showToast,
}: LanTunnelCardProps) {
  const { t } = useTranslation();
  const [tunnelBusy, setTunnelBusy] = useState(false);

  const handleStartTunnel = async () => {
    setTunnelBusy(true);
    try {
      const next = await window.agyDesktop.lanWebUi.startTunnel();
      onStatusChange(next);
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
      onStatusChange(next);
      showToast(t("lanTunnelStoppedToast"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setTunnelBusy(false);
    }
  };

  return (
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
            disabled={tunnelBusy || !serverRunning || tunnelState?.status === "unavailable"}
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
                onCopyText(tunnelState.publicUrl);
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
      ) : !serverRunning ? (
        <p className="mt-2 text-[11px] text-[var(--text-muted)]">{t("lanTunnelNeedServerHint")}</p>
      ) : tunnelState?.error ? (
        <p className="mt-2 text-[11px] text-[var(--status-error)]">{tunnelState.error}</p>
      ) : null}
    </div>
  );
}
