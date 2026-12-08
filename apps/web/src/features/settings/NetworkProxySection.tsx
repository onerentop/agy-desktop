import type { NetworkProxyMode, ProxyTestResult } from "@agy-desktop/shared";
import { AlertTriangle, CheckCircle2, Globe, Loader2, Plug, Save, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function NetworkProxySection() {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const [mode, setMode] = useState<NetworkProxyMode>(config.networkProxy.mode);
  const [url, setUrl] = useState(config.networkProxy.url);
  const [bypass, setBypass] = useState(config.networkProxy.bypass);
  const [allowInsecure, setAllowInsecure] = useState(config.allowInsecureEndpoints);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setMode(config.networkProxy.mode);
    setUrl(config.networkProxy.url);
    setBypass(config.networkProxy.bypass);
    setAllowInsecure(config.allowInsecureEndpoints);
  }, [config.networkProxy, config.allowInsecureEndpoints]);

  const handleTest = async () => {
    setTesting(true);
    setErrorMsg(null);
    try {
      const res = await window.agyDesktop.network.testProxy({ mode, url, bypass });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const updated = await window.agyDesktop.network.applyProxy(
        { mode, url, bypass },
        allowInsecure,
      );
      await updateConfig({
        networkProxy: updated.networkProxy,
        allowInsecureEndpoints: updated.allowInsecureEndpoints,
      });
      showToast(t("proxySavedToast"), "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      showToast(msg, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Globe className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("proxyTitle")}</span>
        </div>
        <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{t("proxySubtitle")}</p>
      </div>

      {/* Mode Selector */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
          {t("proxyModeLabel")}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ["system", "proxyModeSystem"],
              ["direct", "proxyModeDirect"],
              ["custom", "proxyModeCustom"],
            ] as Array<[NetworkProxyMode, string]>
          ).map(([m, labelKey]) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setErrorMsg(null);
                setTestResult(null);
              }}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                mode === m
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {t(labelKey)}
            </button>
          ))}
        </div>

        {mode === "custom" && (
          <div className="mt-4 flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("proxyUrlLabel")}</span>
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={t("proxyUrlPlaceholder")}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("proxyBypassLabel")}</span>
              <input
                type="text"
                value={bypass}
                onChange={(e) => setBypass(e.target.value)}
                placeholder={t("proxyBypassPlaceholder")}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
          </div>
        )}
      </div>

      {/* Allow Insecure Endpoints Toggle */}
      <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--status-warning)]/35 bg-[var(--ds-tile)] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <AlertTriangle className="h-3.5 w-3.5 text-[var(--status-warning)]" />
            <span>{t("proxyAllowInsecureLabel")}</span>
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {t("proxyAllowInsecureDesc")}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={allowInsecure}
          onClick={() => setAllowInsecure((v) => !v)}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
            allowInsecure ? "bg-[var(--status-warning)]" : "bg-[var(--border-strong)]"
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
              allowInsecure
                ? "translate-x-4 bg-[var(--overlay-fg)]"
                : "translate-x-0 bg-[var(--bg-surface)]"
            }`}
          />
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-3.5 py-2.5 text-xs text-[var(--status-error)]">
          {errorMsg}
        </div>
      )}

      {testResult && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            testResult.ok
              ? "border-[var(--status-success)]/40 bg-[var(--status-success)]/10 text-[var(--status-success)]"
              : "border-[var(--status-error)]/40 bg-[var(--status-error)]/10 text-[var(--status-error)]"
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" />
          )}
          <span className="truncate">
            {testResult.latencyMs}ms · {testResult.message}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={testing || saving}
          onClick={() => void handleTest()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
        >
          {testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plug className="h-3.5 w-3.5" />
          )}
          <span>{testing ? t("proxyTesting") : t("proxyTestBtn")}</span>
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          <span>{t("proxySaveBtn")}</span>
        </button>
      </div>
    </div>
  );
}
