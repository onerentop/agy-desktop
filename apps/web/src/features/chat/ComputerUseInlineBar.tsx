import type { ComputerGrantNeededEvent } from "@agy-desktop/shared";
import { Monitor, OctagonAlert, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

interface Props {
  sessionId: string;
}

export function ComputerUseInlineBar({ sessionId }: Props) {
  const { t } = useTranslation();
  const computerPolicy = useAppStore((s) => s.computerPolicy);
  const setComputerPolicy = useAppStore((s) => s.setComputerPolicy);
  const refreshComputerPolicy = useAppStore((s) => s.refreshComputerPolicy);
  const showToast = useAppStore((s) => s.showToast);

  const [grantPrompt, setGrantPrompt] = useState<ComputerGrantNeededEvent | null>(null);
  const [lastActionLabel, setLastActionLabel] = useState<string | null>(null);
  const [shortcutLabel, setShortcutLabel] = useState<string>("Ctrl+Shift+F12");
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const sessionIdRef = useRef(sessionId);
  const actionSeqRef = useRef(0);

  useEffect(() => {
    sessionIdRef.current = sessionId;
    actionSeqRef.current += 1;
    setBusy(false);
    // Drop stale grant prompt if it belongs to a different session
    setGrantPrompt((prev) =>
      prev && prev.sessionId && prev.sessionId !== sessionId ? null : prev,
    );
  }, [sessionId]);

  useEffect(() => {
    const api = window.agyDesktop?.computer;
    if (!api) return;

    const unsubPolicy =
      typeof api.onPolicyChanged === "function"
        ? api.onPolicyChanged((ev) => {
            setComputerPolicy(ev.policy);
            setNowMs(Date.now());
            if (ev.lastActionLabel !== undefined) {
              setLastActionLabel(ev.lastActionLabel ?? null);
            }
            if (ev.emergencyShortcut) {
              setShortcutLabel(ev.emergencyShortcut);
            }
            const g = ev.policy.activeGrant;
            if (
              ev.policy.enabled &&
              g &&
              !g.revoked &&
              g.expiresAt > Date.now() &&
              g.stepsUsed < g.maxSteps
            ) {
              setGrantPrompt(null);
            }
          })
        : undefined;

    const unsubGrant =
      typeof api.onGrantNeeded === "function"
        ? api.onGrantNeeded((ev) => {
            if (!ev.sessionId || ev.sessionId === sessionIdRef.current) {
              setGrantPrompt(ev);
            }
          })
        : undefined;

    return () => {
      unsubPolicy?.();
      unsubGrant?.();
    };
  }, [setComputerPolicy]);

  const activeGrant = computerPolicy?.activeGrant ?? null;
  const grantBoundToOther = Boolean(
    activeGrant?.sessionId && activeGrant.sessionId !== sessionId,
  );
  const isGrantActive = Boolean(
    computerPolicy?.enabled &&
      activeGrant &&
      !activeGrant.revoked &&
      activeGrant.expiresAt > nowMs &&
      activeGrant.stepsUsed < activeGrant.maxSteps,
  );

  useEffect(() => {
    if (!isGrantActive) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isGrantActive]);

  const handleGrantNow = async () => {
    const seq = ++actionSeqRef.current;
    const targetSession = sessionIdRef.current;
    setBusy(true);
    try {
      if (!computerPolicy?.enabled) {
        await window.agyDesktop.computer.updateSettings({ enabled: true });
      }
      const grant = await window.agyDesktop.computer.requestGrant({ sessionId: targetSession });
      await refreshComputerPolicy();
      if (seq !== actionSeqRef.current || sessionIdRef.current !== targetSession) return;
      setGrantPrompt(null);
      setNowMs(Date.now());
      showToast(
        t("computerGrantActive", { used: grant.stepsUsed, max: grant.maxSteps }),
        "success",
      );
    } catch (err) {
      if (seq === actionSeqRef.current) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      if (seq === actionSeqRef.current) {
        setBusy(false);
      }
    }
  };

  const handleEmergencyStop = async () => {
    const seq = ++actionSeqRef.current;
    setBusy(true);
    try {
      await window.agyDesktop.computer.emergencyStop();
      await refreshComputerPolicy();
      if (seq === actionSeqRef.current) {
        setLastActionLabel(null);
        showToast(t("computerEmergencyStoppedToast"), "info");
      }
    } catch (err) {
      if (seq === actionSeqRef.current) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      if (seq === actionSeqRef.current) {
        setBusy(false);
      }
    }
  };

  if (isGrantActive && activeGrant) {
    const remainingSteps = Math.max(0, activeGrant.maxSteps - activeGrant.stepsUsed);
    const remainingSecs = Math.max(0, Math.ceil((activeGrant.expiresAt - nowMs) / 1000));
    const mins = Math.floor(remainingSecs / 60);
    const secs = remainingSecs % 60;
    const countdown = `${mins}:${String(secs).padStart(2, "0")}`;

    return (
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--status-error)]/30 bg-[var(--status-error)]/8 px-4 py-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-2 text-[var(--text-primary)]">
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--status-error)]" />
          <Monitor className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
          <span className="font-medium">{t("computerInlineActiveTitle")}</span>
          <span className="font-mono text-[11px] text-[var(--text-secondary)]">
            {remainingSteps}/{activeGrant.maxSteps} · {countdown}
          </span>
          {lastActionLabel && (
            <span className="hidden truncate rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] sm:inline">
              {lastActionLabel}
            </span>
          )}
          {grantBoundToOther && (
            <span className="rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 text-[10.5px] text-[var(--status-warning)]">
              {t("computerInlineOtherSessionHint")}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden text-[10.5px] text-[var(--text-muted)] md:inline">
            {t("computerInlineKillSwitchHint", { shortcut: shortcutLabel })}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleEmergencyStop()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--status-error)] px-2.5 py-1 text-[11px] font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-50"
          >
            <OctagonAlert className="h-3 w-3" />
            <span>{t("computerEmergencyStopBtn")}</span>
          </button>
        </div>
      </div>
    );
  }

  if (grantPrompt) {
    return (
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--status-warning)]/35 bg-[var(--status-warning)]/10 px-4 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <Monitor className="h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" />
          <div className="min-w-0">
            <div className="font-medium text-[var(--text-primary)]">
              {t("computerInlinePromptTitle")}
            </div>
            <div className="truncate text-[11px] text-[var(--text-secondary)]">
              {grantPrompt.reason}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGrantNow()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>
              {t("computerInlineGrantBtn", {
                steps: computerPolicy?.defaultMaxSteps ?? 20,
                minutes: Math.max(1, Math.round((computerPolicy?.defaultTtlSeconds ?? 300) / 60)),
              })}
            </span>
          </button>
          <button
            type="button"
            aria-label={t("close")}
            onClick={() => setGrantPrompt(null)}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return null;
}
