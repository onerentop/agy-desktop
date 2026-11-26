import type { PermissionMode, SessionMode, ThemeMode } from "@agy-desktop/shared";
import { CheckCircle2, KeyRound, LogIn, LogOut, RefreshCw, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import { useAppStore } from "../../stores/appStore.ts";

export function SettingsPage() {
  const config = useAppStore((s) => s.config);
  const binaryStatus = useAppStore((s) => s.binaryStatus);
  const authStatus = useAppStore((s) => s.authStatus);
  const models = useAppStore((s) => s.models);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const setTheme = useAppStore((s) => s.setTheme);
  const refreshAuthAndBinary = useAppStore((s) => s.refreshAuthAndBinary);
  const showToast = useAppStore((s) => s.showToast);

  const [binaryOverride, setBinaryOverride] = useState(config.agyBinaryOverride);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [oauthUrl, setOauthUrl] = useState<string | null>(authStatus?.pendingAuthUrl ?? null);
  const [oauthCode, setOauthCode] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void refreshAuthAndBinary();
  }, [refreshAuthAndBinary]);

  const handleSaveBinaryPath = async () => {
    setBusy(true);
    try {
      await updateConfig({ agyBinaryOverride: binaryOverride.trim() });
      await refreshAuthAndBinary();
      showToast("Binary path updated", "success");
    } finally {
      setBusy(false);
    }
  };

  const handleStartOAuth = async () => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.auth.startOAuthLogin();
      setOauthUrl(res.authUrl);
      await refreshAuthAndBinary();
      showToast("Browser opened for Google sign-in. Paste the code below.", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitOAuthCode = async () => {
    if (!oauthCode.trim()) return;
    setBusy(true);
    try {
      const res = await window.agyDesktop.auth.submitOAuthCode(oauthCode.trim());
      if (res.ok) {
        setOauthCode("");
        setOauthUrl(null);
        await refreshAuthAndBinary();
        showToast("Signed in to Antigravity!", "success");
      } else {
        showToast(res.error ?? "Login failed", "error");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveApiKey = async () => {
    if (!apiKeyInput.trim()) return;
    setBusy(true);
    try {
      await window.agyDesktop.auth.saveApiKey(apiKeyInput.trim());
      setApiKeyInput("");
      await refreshAuthAndBinary();
      showToast("Gemini API key saved securely", "success");
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshModels = async () => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.auth.refreshModels();
      await updateConfig({ cachedModels: res.models });
      showToast(`Loaded ${res.models.length} available models`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    try {
      await window.agyDesktop.auth.logout();
      setOauthUrl(null);
      await refreshAuthAndBinary();
      showToast("Signed out and cleared isolated credentials", "info");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[var(--bg-canvas)] px-8 py-8">
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6">
        <div>
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">Settings</h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Configure Antigravity ACP runtime, authentication, and workspace preferences.
          </p>
        </div>

        {/* 1. Antigravity Binary */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Terminal className="h-4 w-4 text-[var(--text-secondary)]" />
              <span>Antigravity CLI Runtime (`agy`)</span>
            </div>
            {binaryStatus?.found ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2.5 py-0.5 text-xs text-[var(--status-success)]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>v{binaryStatus.version ?? "detected"}</span>
              </span>
            ) : (
              <span className="rounded-full bg-[var(--status-warning)]/15 px-2.5 py-0.5 text-xs text-[var(--status-warning)]">
                Not found
              </span>
            )}
          </div>

          {binaryStatus?.path && (
            <p className="selectable-content mt-2 font-mono text-xs text-[var(--text-secondary)]">
              Resolved ({binaryStatus.source}): {binaryStatus.path}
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
              placeholder="Optional custom path to agy executable (leave blank for auto-detect)"
              className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveBinaryPath()}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
            >
              Save &amp; Probe
            </button>
          </div>
        </section>

        {/* 2. Authentication & Models */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium">Authentication &amp; Models</div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRefreshModels()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                <span>Refresh Models ({models.length})</span>
              </button>
              {authStatus?.authenticated && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLogout()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/30 px-2.5 py-1 text-xs text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </button>
              )}
            </div>
          </div>

          <p className="selectable-content mt-1.5 font-mono text-[11px] text-[var(--text-muted)]">
            Isolated profile: {authStatus?.profileDir ?? "default"}
          </p>

          {/* Personal Google OAuth */}
          <div className="mt-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  Personal Google Account (`oauth-personal`)
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                  Runs `agy acp --login` in isolated profile storage.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStartOAuth()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>{authStatus?.hasOAuthToken ? "Re-sign in" : "Sign in with Google"}</span>
              </button>
            </div>

            {oauthUrl && (
              <div className="mt-3 flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-3">
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Complete sign-in in your browser, then paste the authorization code or callback
                  URL:
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={oauthCode}
                    onChange={(e) => setOauthCode(e.target.value)}
                    placeholder="Paste code or callback URL..."
                    className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy || !oauthCode.trim()}
                    onClick={() => void handleSubmitOAuthCode()}
                    className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
                  >
                    Submit Code
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Gemini API Key */}
          <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-4">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
              <KeyRound className="h-3.5 w-3.5" />
              <span>Gemini API Key (`gemini-api-key`)</span>
              {authStatus?.hasApiKey && (
                <span className="ml-1 rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] text-[var(--status-success)]">
                  Saved
                </span>
              )}
            </div>
            <div className="mt-2 flex gap-2">
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="AIza... (stored encrypted via OS safeStorage)"
                className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
              />
              <button
                type="button"
                disabled={busy || !apiKeyInput.trim()}
                onClick={() => void handleSaveApiKey()}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] disabled:opacity-40"
              >
                Save Key
              </button>
            </div>
          </div>
        </section>

        {/* 3. Appearance & Defaults */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="text-sm font-medium">Appearance &amp; Session Defaults</div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
              <span>Theme</span>
              <select
                value={config.theme}
                onChange={(e) => void setTheme(e.target.value as ThemeMode)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              >
                <option value="dark">Dark (#181818)</option>
                <option value="light">Light</option>
                <option value="system">System</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
              <span>Language</span>
              <select
                value={config.locale}
                onChange={(e) => void updateConfig({ locale: e.target.value as "zh-CN" | "en-US" })}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              >
                <option value="zh-CN">简体中文</option>
                <option value="en-US">English</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
              <span>Default Session Mode</span>
              <select
                value={config.defaultSessionMode}
                onChange={(e) =>
                  void updateConfig({ defaultSessionMode: e.target.value as SessionMode })
                }
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              >
                <option value="agent">Agent</option>
                <option value="plan">Plan</option>
                <option value="goal">Goal</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
              <span>Default Permission Policy</span>
              <select
                value={config.defaultPermissionMode}
                onChange={(e) =>
                  void updateConfig({ defaultPermissionMode: e.target.value as PermissionMode })
                }
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              >
                <option value="ask">Ask</option>
                <option value="accept-edits">Auto-accept edits</option>
                <option value="auto">Auto</option>
                <option value="full-access">Full access</option>
              </select>
            </label>
          </div>
        </section>
      </div>
    </div>
  );
}
