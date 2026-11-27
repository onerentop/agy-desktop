import type { S3SyncConfig, VaultPreviewSummary } from "@agy-desktop/shared";
import {
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Download,
  KeyRound,
  Loader2,
  Plug,
  Save,
  ShieldCheck,
  Upload,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function BackupSyncSection() {
  const { t } = useTranslation();
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const refreshCustomModes = useAppStore((s) => s.refreshCustomModes);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const showToast = useAppStore((s) => s.showToast);

  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{
    filePath: string;
    preview: VaultPreviewSummary;
  } | null>(null);

  const [s3Config, setS3Config] = useState<S3SyncConfig>({
    endpoint: "",
    region: "us-east-1",
    bucket: "",
    prefix: "agy-desktop/",
    accessKeyId: "",
    forcePathStyle: true,
  });
  const [secretInput, setSecretInput] = useState("");
  const [hasSecret, setHasSecret] = useState(false);
  const [s3TestRes, setS3TestRes] = useState<{
    ok: boolean;
    latencyMs: number;
    message: string;
  } | null>(null);

  useEffect(() => {
    void window.agyDesktop.vaultSync
      .getS3State()
      .then((res) => {
        setS3Config(res.config);
        setHasSecret(res.hasSecretAccessKey);
      })
      .catch(() => {});
  }, []);

  const refreshAfterRestore = async () => {
    await Promise.all([bootstrap(), refreshExtensions(), refreshCustomModes()]);
  };

  const handleExportLocal = async () => {
    if (passphrase.trim().length < 6) {
      showToast(t("vaultPassphraseLabel"), "error");
      return;
    }
    setBusy(true);
    try {
      const res = await window.agyDesktop.vaultSync.exportLocal(passphrase);
      if (res.ok && res.filePath) {
        showToast(t("vaultExportedToast", { path: res.filePath }), "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleInspectLocal = async () => {
    if (!passphrase.trim()) {
      showToast(t("vaultPassphraseLabel"), "error");
      return;
    }
    setBusy(true);
    try {
      const res = await window.agyDesktop.vaultSync.inspectLocal(passphrase);
      if (res.ok && res.filePath && res.preview) {
        setPendingRestore({ filePath: res.filePath, preview: res.preview });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRestoreLocal = async () => {
    if (!pendingRestore) return;
    setBusy(true);
    try {
      await window.agyDesktop.vaultSync.restoreLocal(pendingRestore.filePath, passphrase);
      setPendingRestore(null);
      await refreshAfterRestore();
      showToast(t("vaultRestoredToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveS3 = async () => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.vaultSync.saveS3Config({
        config: s3Config,
        ...(secretInput.trim() ? { secretAccessKey: secretInput.trim() } : {}),
      });
      setS3Config(res.config);
      setHasSecret(res.hasSecretAccessKey);
      setSecretInput("");
      showToast(t("s3SavedToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleClearS3Secret = async () => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.vaultSync.saveS3Config({
        config: s3Config,
        clearSecret: true,
      });
      setS3Config(res.config);
      setHasSecret(res.hasSecretAccessKey);
      setSecretInput("");
      showToast(t("s3SecretClearedToast"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleTestS3 = async () => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.vaultSync.testS3();
      setS3TestRes(res);
    } catch (err) {
      setS3TestRes({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePushS3 = async () => {
    if (passphrase.trim().length < 6) {
      showToast(t("vaultPassphraseLabel"), "error");
      return;
    }
    setBusy(true);
    try {
      const res = await window.agyDesktop.vaultSync.pushS3(passphrase);
      showToast(t("s3PushedToast", { key: res.objectKey }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePullS3 = async () => {
    if (!passphrase.trim()) {
      showToast(t("vaultPassphraseLabel"), "error");
      return;
    }
    setBusy(true);
    try {
      await window.agyDesktop.vaultSync.pullS3(passphrase);
      await refreshAfterRestore();
      showToast(t("s3PulledToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <ShieldCheck className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("vaultTitle")}</span>
        </div>
        <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{t("vaultSubtitle")}</p>
      </div>

      {/* Shared Vault Passphrase */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <label className="flex flex-col gap-1.5 text-xs">
          <span className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
            <KeyRound className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>{t("vaultPassphraseLabel")}</span>
          </span>
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder={t("vaultPassphrasePlaceholder")}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </label>

        <div className="mt-4 border-t border-[var(--border-subtle)] pt-3">
          <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
            {t("vaultLocalTitle")}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || passphrase.trim().length < 6}
              onClick={() => void handleExportLocal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t("vaultExportBtn")}</span>
            </button>
            <button
              type="button"
              disabled={busy || !passphrase.trim()}
              onClick={() => void handleInspectLocal()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{t("vaultInspectBtn")}</span>
            </button>
          </div>
        </div>

        {pendingRestore && (
          <div className="mt-3 rounded-xl border border-[var(--status-success)]/40 bg-[var(--status-success)]/10 p-3 text-xs">
            <div className="font-semibold text-[var(--text-primary)]">
              {t("vaultPreviewTitle")} (v{pendingRestore.preview.appVersion})
            </div>
            <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
              {t("vaultPreviewSummary", {
                mcp: pendingRestore.preview.mcpCount,
                sub: pendingRestore.preview.subagentCount,
                modes: pendingRestore.preview.customModeCount,
                kb: pendingRestore.preview.keybindingCount,
                profiles: pendingRestore.preview.profileCount,
              })}
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmRestoreLocal()}
                className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1 text-xs font-medium text-[var(--accent-contrast)]"
              >
                {t("vaultRestoreConfirmBtn")}
              </button>
              <button
                type="button"
                onClick={() => setPendingRestore(null)}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1 text-xs text-[var(--text-secondary)]"
              >
                {t("cancel")}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* S3-Compatible Cloud Sync */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-3 text-xs font-semibold text-[var(--text-primary)]">{t("s3Title")}</div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs sm:col-span-2">
            <span className="text-[var(--text-secondary)]">{t("s3EndpointLabel")}</span>
            <input
              type="text"
              value={s3Config.endpoint}
              onChange={(e) => setS3Config((c) => ({ ...c, endpoint: e.target.value }))}
              placeholder={t("s3EndpointPlaceholder")}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("s3BucketLabel")}</span>
            <input
              type="text"
              value={s3Config.bucket}
              onChange={(e) => setS3Config((c) => ({ ...c, bucket: e.target.value }))}
              placeholder="my-agy-vaults"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("s3RegionLabel")}</span>
            <input
              type="text"
              value={s3Config.region}
              onChange={(e) => setS3Config((c) => ({ ...c, region: e.target.value }))}
              placeholder="us-east-1"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("s3PrefixLabel")}</span>
            <input
              type="text"
              value={s3Config.prefix}
              onChange={(e) => setS3Config((c) => ({ ...c, prefix: e.target.value }))}
              placeholder="agy-desktop/"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("s3AccessKeyLabel")}</span>
            <input
              type="text"
              value={s3Config.accessKeyId}
              onChange={(e) => setS3Config((c) => ({ ...c, accessKeyId: e.target.value }))}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs sm:col-span-2">
            <span className="flex items-center justify-between gap-2 text-[var(--text-secondary)]">
              <span className="flex items-center gap-2">
                <span>{t("s3SecretKeyLabel")}</span>
                {hasSecret && (
                  <span className="rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-success)]">
                    {t("s3SecretSavedBadge")}
                  </span>
                )}
              </span>
              {hasSecret && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleClearS3Secret()}
                  className="text-[11px] text-[var(--status-error)] hover:underline disabled:opacity-45"
                >
                  {t("s3ClearSecretBtn")}
                </button>
              )}
            </span>
            <input
              type="password"
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              placeholder={hasSecret ? "••••••••••••••••" : t("s3SecretKeyPlaceholder")}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
        </div>

        <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={s3Config.forcePathStyle}
            onChange={(e) => setS3Config((c) => ({ ...c, forcePathStyle: e.target.checked }))}
            className="accent-[var(--accent-neutral)]"
          />
          <span>{t("s3ForcePathStyleLabel")}</span>
        </label>

        {s3TestRes && (
          <div
            className={`mt-3 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              s3TestRes.ok
                ? "border-[var(--status-success)]/40 bg-[var(--status-success)]/10 text-[var(--status-success)]"
                : "border-[var(--status-error)]/40 bg-[var(--status-error)]/10 text-[var(--status-error)]"
            }`}
          >
            {s3TestRes.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">
              {s3TestRes.latencyMs}ms · {s3TestRes.message}
            </span>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveS3()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{t("s3SaveBtn")}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTestS3()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plug className="h-3.5 w-3.5" />
              )}
              <span>{t("s3TestBtn")}</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || passphrase.trim().length < 6}
              onClick={() => void handlePushS3()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
            >
              <CloudUpload className="h-3.5 w-3.5" />
              <span>{t("s3PushBtn")}</span>
            </button>
            <button
              type="button"
              disabled={busy || !passphrase.trim()}
              onClick={() => void handlePullS3()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <CloudDownload className="h-3.5 w-3.5" />
              <span>{t("s3PullBtn")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
