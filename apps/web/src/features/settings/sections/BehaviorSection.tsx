import type { PermissionMode, SessionMode } from "@agy-desktop/shared";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

export function BehaviorSection() {
  const { t } = useTranslation();

  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
          {t("defaultSessionModeLabel")}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ["agent", "modeAgent", "modeAgentDesc"],
              ["plan", "modePlan", "modePlanDesc"],
              ["goal", "modeGoal", "modeGoalDesc"],
            ] as Array<[SessionMode, string, string]>
          ).map(([mode, titleKey, descKey]) => (
            <button
              key={mode}
              type="button"
              onClick={() => void updateConfig({ defaultSessionMode: mode })}
              className={`flex flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                config.defaultSessionMode === mode
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
              }`}
            >
              <span className="text-xs font-medium text-[var(--text-primary)]">{t(titleKey)}</span>
              <span className="mt-1 text-[11px] text-[var(--text-secondary)]">{t(descKey)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
          {t("defaultPermissionModeLabel")}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["ask", "permAsk"],
              ["accept-edits", "permAcceptEdits"],
              ["auto", "permAuto"],
              ["full-access", "permFullAccess"],
            ] as Array<[PermissionMode, string]>
          ).map(([perm, labelKey]) => (
            <button
              key={perm}
              type="button"
              onClick={() => void updateConfig({ defaultPermissionMode: perm })}
              className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                config.defaultPermissionMode === perm
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {t(labelKey)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div>
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {t("showScheduledNavLabel")}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {t("showScheduledNavDesc")}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(config.showScheduledNav)}
          aria-label={t("showScheduledNavLabel")}
          onClick={() => void updateConfig({ showScheduledNav: !config.showScheduledNav })}
          className={`h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors ${
            config.showScheduledNav ? "bg-[var(--status-success)]" : "bg-[var(--border-strong)]"
          }`}
        >
          <span
            className={`block h-4 w-4 rounded-full bg-[var(--overlay-fg)] transition-transform ${
              config.showScheduledNav ? "translate-x-4" : "translate-x-0"
            }`}
          />
        </button>
      </div>
    </div>
  );
}
