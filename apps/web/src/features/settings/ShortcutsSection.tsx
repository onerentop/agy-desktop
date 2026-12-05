import type { LauncherStatus } from "@agy-desktop/shared";
import { RotateCcw, Slash } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  findKeybindingConflict,
  formatKeybindingDisplay,
  getDefaultKeybinding,
  KEYBINDING_ACTIONS,
  type KeybindingActionId,
  keyboardEventToCombo,
  resolveKeybinding,
  toElectronAccelerator,
} from "../../lib/keybindings.ts";
import { useAppStore } from "../../stores/appStore.ts";

export function ShortcutsSection() {
  const { t } = useTranslation();
  const platform = window.agyDesktop.platform;
  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const [recordingId, setRecordingId] = useState<KeybindingActionId | null>(null);
  const [launcherStatus, setLauncherStatus] = useState<LauncherStatus | null>(null);

  const refreshLauncher = useCallback(async () => {
    const st = await window.agyDesktop.native.getLauncherStatus().catch(() => null);
    setLauncherStatus(st);
  }, []);

  useEffect(() => {
    void refreshLauncher();
  }, [refreshLauncher]);

  const saveBinding = useCallback(
    async (actionId: KeybindingActionId, combo: string) => {
      const storedValue =
        actionId === "launcher" && combo ? toElectronAccelerator(combo, platform) : combo;
      const nextMap = { ...(config.keybindings ?? {}), [actionId]: storedValue };
      await updateConfig({ keybindings: nextMap });
      if (actionId === "launcher") {
        await refreshLauncher();
      }
    },
    [config.keybindings, platform, updateConfig, refreshLauncher],
  );

  useEffect(() => {
    if (!recordingId) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      ev.preventDefault();
      ev.stopPropagation();

      if (ev.key === "Escape" && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey) {
        setRecordingId(null);
        return;
      }

      const combo = keyboardEventToCombo(ev, platform);
      if (!combo) return;

      const conflictId = findKeybindingConflict(recordingId, combo, config.keybindings, platform);
      if (conflictId) {
        const conflictDef = KEYBINDING_ACTIONS.find((a) => a.id === conflictId);
        showToast(
          t("shortcutsConflictToast", {
            action: conflictDef ? t(conflictDef.labelKey) : conflictId,
          }),
          "error",
        );
        return;
      }

      setRecordingId(null);
      void saveBinding(recordingId, combo);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingId, platform, config.keybindings, saveBinding, showToast, t]);

  const handleResetOne = async (actionId: KeybindingActionId) => {
    const nextMap = { ...(config.keybindings ?? {}) };
    delete nextMap[actionId];
    await updateConfig({ keybindings: nextMap });
    if (actionId === "launcher") {
      await refreshLauncher();
    }
  };

  const handleResetAll = async () => {
    setRecordingId(null);
    await updateConfig({ keybindings: {} });
    await refreshLauncher();
  };

  const groups: Array<{ key: "navigation" | "session" | "global"; title: string }> = [
    { key: "navigation", title: t("settingsGroupPreferences") },
    { key: "session", title: t("settingsGroupAgent") },
    { key: "global", title: t("settingsGroupSystem") },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          {launcherStatus && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                launcherStatus.registered
                  ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                  : launcherStatus.accelerator
                    ? "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
                    : "bg-[var(--ds-tile)] text-[var(--text-muted)]"
              }`}
            >
              {launcherStatus.registered
                ? `${t("launcherStatusRegistered")}: ${launcherStatus.accelerator}`
                : launcherStatus.accelerator
                  ? `${t("launcherStatusConflict")}: ${launcherStatus.accelerator}`
                  : t("launcherStatusUnbound")}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleResetAll()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <RotateCcw className="h-3 w-3" />
          <span>{t("shortcutsResetAll")}</span>
        </button>
      </div>

      {groups.map((grp) => {
        const rows = KEYBINDING_ACTIONS.filter((a) => a.group === grp.key);
        return (
          <div
            key={grp.key}
            className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)]"
          >
            <div className="border-b border-[var(--border-subtle)] px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
              {grp.title}
            </div>
            <div className="divide-y divide-[var(--border-subtle)]">
              {rows.map((action) => {
                const current = resolveKeybinding(action.id, config.keybindings, platform);
                const defVal = getDefaultKeybinding(action.id, platform);
                const isCustom = Object.hasOwn(config.keybindings ?? {}, action.id);
                const isRecording = recordingId === action.id;
                const display = formatKeybindingDisplay(current, platform);

                return (
                  <div
                    key={action.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[var(--text-primary)]">{t(action.labelKey)}</span>
                      {action.isGlobal && (
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                          {t("shortcutsGlobalBadge")}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRecordingId(isRecording ? null : action.id)}
                        className={`min-w-[96px] rounded-md border px-2.5 py-1 text-center font-mono text-[11px] transition-colors ${
                          isRecording
                            ? "border-[var(--status-running)] bg-[var(--status-running)]/15 text-[var(--status-running)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {isRecording ? t("shortcutsPressKeys") : display || t("shortcutsUnbound")}
                      </button>

                      {current && (
                        <button
                          type="button"
                          title={t("shortcutsUnbind")}
                          onClick={() => void saveBinding(action.id, "")}
                          className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <Slash className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {(isCustom || current !== defVal) && (
                        <button
                          type="button"
                          title={t("shortcutsResetOne")}
                          onClick={() => void handleResetOne(action.id)}
                          className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
