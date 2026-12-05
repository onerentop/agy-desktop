import { AlertTriangle, Check, CheckCircle2, Copy, ExternalLink, Terminal } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

export function CliRuntimeCard({
  binaryOverride,
  setBinaryOverride,
  busy,
  onSaveBinaryPath,
}: {
  binaryOverride: string;
  setBinaryOverride: (v: string) => void;
  busy: boolean;
  onSaveBinaryPath: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const binaryStatus = useAppStore((s) => s.binaryStatus);
  const showToast = useAppStore((s) => s.showToast);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const versionStatus =
    binaryStatus?.versionStatus ?? (binaryStatus?.found ? "compatible" : "missing");
  const showInstallGuide = versionStatus === "missing" || versionStatus === "outdated";

  const handleCopyCommand = async (cmd: string) => {
    await navigator.clipboard.writeText(cmd).catch(() => {});
    setCopiedCmd(cmd);
    showToast(t("binaryCopiedCmd"), "success");
    window.setTimeout(() => setCopiedCmd(null), 1500);
  };

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Terminal className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("cliRuntimeTitle")}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
            {t("binaryVersionReq", {
              min: binaryStatus?.minSupportedVersion ?? "1.5.1",
              rec: binaryStatus?.recommendedVersion ?? "1.5.12",
            })}
          </span>
          {versionStatus === "recommended" || versionStatus === "compatible" ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2.5 py-0.5 text-[11px] text-[var(--status-success)]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                v{binaryStatus?.version ?? "detected"} ·{" "}
                {versionStatus === "recommended"
                  ? t("binaryStatusRecommended")
                  : t("binaryStatusCompatible")}
              </span>
            </span>
          ) : versionStatus === "outdated" ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning)]/15 px-2.5 py-0.5 text-[11px] text-[var(--status-warning)]">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>
                v{binaryStatus?.version ?? "?"} · {t("binaryStatusOutdated")}
              </span>
            </span>
          ) : (
            <span className="rounded-full bg-[var(--status-error)]/15 px-2.5 py-0.5 text-[11px] text-[var(--status-error)]">
              {t("binaryStatusMissing")}
            </span>
          )}
        </div>
      </div>

      {binaryStatus?.path && (
        <p className="selectable-content mt-2 font-mono text-[11.5px] text-[var(--text-secondary)]">
          {t("cliResolvedFrom", { source: binaryStatus.source ?? "auto" })}: {binaryStatus.path}
        </p>
      )}
      {binaryStatus?.warning && (
        <p className="mt-1.5 text-xs text-[var(--status-warning)]">{binaryStatus.warning}</p>
      )}

      <div className="mt-3 flex gap-2">
        <input
          type="text"
          value={binaryOverride}
          onChange={(e) => setBinaryOverride(e.target.value)}
          placeholder={t("cliOverridePlaceholder")}
          className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void onSaveBinaryPath()}
          className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
        >
          {t("saveAndProbe")}
        </button>
      </div>

      {showInstallGuide && (
        <div className="mt-3 rounded-lg border border-[var(--status-warning)]/35 bg-[var(--bg-surface)] p-3 text-xs">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium text-[var(--text-primary)]">
              {t("binaryInstallGuideTitle")}
            </span>
            <button
              type="button"
              onClick={() =>
                void window.agyDesktop.preview.openExternal("https://antigravity.google/docs")
              }
              className="inline-flex items-center gap-1 text-[11px] text-[var(--status-running)] hover:underline"
            >
              <ExternalLink className="h-3 w-3" />
              <span>{t("binaryOpenDocs")}</span>
            </button>
          </div>
          <div className="flex flex-col gap-1.5">
            {["npm i -g @google/antigravity-cli", "agy update"].map((cmd) => (
              <div
                key={cmd}
                className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-[11px]"
              >
                <span className="selectable-content text-[var(--text-primary)]">{cmd}</span>
                <button
                  type="button"
                  onClick={() => void handleCopyCommand(cmd)}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {copiedCmd === cmd ? (
                    <Check className="h-3 w-3 text-[var(--status-success)]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{t("binaryCopyCmd")}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
