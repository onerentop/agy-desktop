import type { ComputerCaptureSource } from "@agy-desktop/shared";
import { Camera, Monitor, OctagonAlert, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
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
  const [sources, setSources] = useState<ComputerCaptureSource[]>([]);
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const syncFromPolicy = useCallback(async () => {
    await refreshComputerPolicy();
  }, [refreshComputerPolicy]);

  useEffect(() => {
    void syncFromPolicy();
  }, [syncFromPolicy]);

  useEffect(() => {
    if (!computerPolicy) return;
    setMaxStepsDraft(String(computerPolicy.defaultMaxSteps));
    setTtlDraft(String(computerPolicy.defaultTtlSeconds));
    setCustomBlockedDraft(computerPolicy.customBlockedProcesses.join("\n"));
  }, [computerPolicy]);

  const handleToggleEnabled = async () => {
    if (!computerPolicy) return;
    setBusy(true);
    try {
      await window.agyDesktop.computer.updateSettings({ enabled: !computerPolicy.enabled });
      await refreshComputerPolicy();
    } finally {
      setBusy(false);
    }
  };

  const handleSavePolicy = async () => {
    setBusy(true);
    try {
      const steps = Math.max(1, Math.min(200, Number.parseInt(maxStepsDraft, 10) || 20));
      const ttl = Math.max(15, Math.min(3600, Number.parseInt(ttlDraft, 10) || 300));
      const list = customBlockedDraft
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await window.agyDesktop.computer.updateSettings({
        defaultMaxSteps: steps,
        defaultTtlSeconds: ttl,
        customBlockedProcesses: list,
      });
      await refreshComputerPolicy();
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
          aria-checked={Boolean(computerPolicy?.enabled)}
          onClick={() => void handleToggleEnabled()}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
            computerPolicy?.enabled ? "bg-[var(--status-warning)]" : "bg-[var(--border-strong)]"
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
              computerPolicy?.enabled ? "translate-x-4" : "translate-x-0"
            }`}
          />
        </button>
      </div>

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
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--status-error)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40"
            >
              <OctagonAlert className="h-3.5 w-3.5" />
              <span>{t("computerEmergencyStopBtn")}</span>
            </button>
          </div>
        </div>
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
