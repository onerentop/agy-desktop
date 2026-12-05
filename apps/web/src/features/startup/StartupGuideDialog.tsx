import {
  CheckCircle2,
  FolderPlus,
  GitBranch,
  Keyboard,
  RefreshCw,
  Settings,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  formatKeybindingDisplay,
  matchesKeybinding,
  resolveKeybinding,
} from "../../lib/keybindings.ts";
import { useAppStore } from "../../stores/appStore.ts";

export function StartupGuideDialog() {
  const { t } = useTranslation();
  const open = useAppStore((s) => s.onboardingOpen);
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const config = useAppStore((s) => s.config);
  const binaryStatus = useAppStore((s) => s.binaryStatus);
  const authStatus = useAppStore((s) => s.authStatus);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const refreshAuthAndBinary = useAppStore((s) => s.refreshAuthAndBinary);
  const openSettings = useAppStore((s) => s.openSettings);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const setCloneModalOpen = useAppStore((s) => s.setCloneModalOpen);

  const [step, setStep] = useState(0);
  const [hotkeyLit, setHotkeyLit] = useState(false);
  const [rechecking, setRechecking] = useState(false);

  const platform = window.agyDesktop.platform;
  const launcherSpec = resolveKeybinding("launcher", config.keybindings, platform);
  const launcherDisplay = formatKeybindingDisplay(launcherSpec, platform) || "Alt+Space";

  const finishOnboarding = useCallback(async () => {
    setOnboardingOpen(false);
    if (!config.onboardingCompleted) {
      await updateConfig({ onboardingCompleted: true });
    }
  }, [setOnboardingOpen, config.onboardingCompleted, updateConfig]);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setHotkeyLit(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        void finishOnboarding();
        return;
      }
      if (step === 1 && matchesKeybinding(ev, launcherSpec, platform)) {
        ev.preventDefault();
        setHotkeyLit(true);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, step, launcherSpec, platform, finishOnboarding]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("onboardingTitle")}
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => void finishOnboarding()}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div className="relative z-10 w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
        {/* Progress Bar */}
        <div className="h-1 w-full bg-[var(--border-subtle)]">
          <div
            style={{ width: `${((step + 1) / 3) * 100}%` }}
            className="h-full bg-[var(--accent-neutral)] transition-all duration-300"
          />
        </div>

        <div className="p-6">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[var(--status-running)]" />
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                {t("onboardingTitle")}
              </span>
              <span className="rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                {t("onboardingStepOf", { current: step + 1, total: 3 })}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void finishOnboarding()}
              className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Step 1: CLI & Auth */}
          {step === 0 && (
            <div className="flex flex-col gap-3">
              <h3 className="text-sm font-medium text-[var(--text-primary)]">
                {t("onboardingStep1Title")}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">{t("onboardingStep1Desc")}</p>

              <div className="mt-1 flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-secondary)]">{t("cliRuntimeTitle")}</span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {binaryStatus?.found ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-success)]" />
                        <span className="text-[var(--status-success)]">
                          {binaryStatus.version ? `v${binaryStatus.version}` : t("systemOnline")}
                        </span>
                      </>
                    ) : (
                      <>
                        <XCircle className="h-3.5 w-3.5 text-[var(--status-warning)]" />
                        <span className="text-[var(--status-warning)]">{t("cliNotFound")}</span>
                      </>
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-secondary)]">{t("authModelsTitle")}</span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {authStatus?.authenticated ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-success)]" />
                        <span className="text-[var(--status-success)]">{t("connected")}</span>
                      </>
                    ) : (
                      <>
                        <XCircle className="h-3.5 w-3.5 text-[var(--status-warning)]" />
                        <span className="text-[var(--status-warning)]">{t("disconnected")}</span>
                      </>
                    )}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={rechecking}
                  onClick={async () => {
                    setRechecking(true);
                    try {
                      await refreshAuthAndBinary();
                    } finally {
                      setRechecking(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${rechecking ? "animate-spin" : ""}`} />
                  <span>{t("onboardingStep1Recheck")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOnboardingOpen(false);
                    openSettings("models-auth");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>{t("onboardingStep1OpenAuth")}</span>
                </button>
              </div>
            </div>
          )}

          {/* Step 2: Interactive Global Launcher Hotkey Test */}
          {step === 1 && (
            <div className="flex flex-col gap-3">
              <h3 className="text-sm font-medium text-[var(--text-primary)]">
                {t("onboardingStep2Title")}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">{t("onboardingStep2Desc")}</p>

              <div
                className={`mt-2 flex flex-col items-center justify-center gap-2.5 rounded-2xl border p-6 transition-all ${
                  hotkeyLit
                    ? "border-[var(--status-success)] bg-[var(--status-success)]/12"
                    : "border-[var(--border-strong)] bg-[var(--ds-tile)]"
                }`}
              >
                <Keyboard
                  className={`h-7 w-7 ${
                    hotkeyLit ? "text-[var(--status-success)]" : "text-[var(--text-secondary)]"
                  }`}
                />
                <kbd className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 font-mono text-base font-semibold text-[var(--text-primary)] shadow-sm">
                  {launcherDisplay}
                </kbd>
                <span
                  className={`text-xs font-medium ${
                    hotkeyLit ? "text-[var(--status-success)]" : "text-[var(--text-muted)]"
                  }`}
                >
                  {hotkeyLit ? t("onboardingStep2Pressed") : t("onboardingStep2Waiting")}
                </span>
              </div>
            </div>
          )}

          {/* Step 3: Open or Clone First Project */}
          {step === 2 && (
            <div className="flex flex-col gap-3">
              <h3 className="text-sm font-medium text-[var(--text-primary)]">
                {t("onboardingStep3Title")}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">{t("onboardingStep3Desc")}</p>

              <div className="mt-2 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    await finishOnboarding();
                    await openProjectDialog();
                  }}
                  className="flex flex-col items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-5 text-center transition-colors hover:bg-[var(--ds-tile-hover)]"
                >
                  <FolderPlus className="h-6 w-6 text-[var(--status-running)]" />
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {t("addProject")}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await finishOnboarding();
                    setCloneModalOpen(true);
                  }}
                  className="flex flex-col items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-5 text-center transition-colors hover:bg-[var(--ds-tile-hover)]"
                >
                  <GitBranch className="h-6 w-6 text-[var(--status-running)]" />
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {t("cloneRepoBtn")}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Footer Controls */}
          <div className="mt-6 flex items-center justify-between border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              onClick={() => void finishOnboarding()}
              className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {t("onboardingSkip")}
            </button>
            <div className="flex items-center gap-2">
              {step > 0 && (
                <button
                  type="button"
                  onClick={() => setStep((s) => Math.max(0, s - 1))}
                  className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {t("onboardingBack")}
                </button>
              )}
              {step < 2 ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => Math.min(2, s + 1))}
                  className="rounded-lg bg-[var(--accent-neutral)] px-4 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                >
                  {t("onboardingNext")}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void finishOnboarding()}
                  className="rounded-lg bg-[var(--accent-neutral)] px-4 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                >
                  {t("onboardingFinish")}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
