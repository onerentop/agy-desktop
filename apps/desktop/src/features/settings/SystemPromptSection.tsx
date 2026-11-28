import {
  PI_DEFAULT_SYSTEM_PROMPT,
  PI_DEFAULT_SYSTEM_PROMPT_ZH,
  type SystemPromptPolicy,
  type SystemPromptPreset,
} from "@agy-desktop/shared";
import { Check, Info, RotateCcw, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { estimateTextTokens } from "../../lib/contextUsageMetrics.ts";
import { useAppStore } from "../../stores/appStore.ts";

const DEFAULT_POLICY: SystemPromptPolicy = {
  preset: "antigravity-native",
  customPrompt: PI_DEFAULT_SYSTEM_PROMPT,
  stripDefaultCustomizations: false,
  dedupeWorkspaceRules: true,
  injectContextFirstTurnOnly: true,
  respectPiSystemFiles: false,
};

export function SystemPromptSection() {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const defaultPiPrompt =
    config.locale === "zh-CN" ? PI_DEFAULT_SYSTEM_PROMPT_ZH : PI_DEFAULT_SYSTEM_PROMPT;

  const policy: SystemPromptPolicy = {
    ...DEFAULT_POLICY,
    ...(config.systemPrompt ?? {}),
  };

  const persistedText =
    policy.preset === "pi-default" ? defaultPiPrompt : policy.customPrompt || defaultPiPrompt;

  const [draft, setDraft] = useState(persistedText);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(
      policy.preset === "pi-default" ? defaultPiPrompt : policy.customPrompt || defaultPiPrompt,
    );
  }, [policy.preset, policy.customPrompt, defaultPiPrompt]);

  const patchPolicy = async (patch: Partial<SystemPromptPolicy>, toastMsg?: string) => {
    setSaving(true);
    try {
      await updateConfig({
        systemPrompt: {
          ...policy,
          ...patch,
        },
      });
      if (toastMsg) showToast(toastMsg, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const presets: Array<{ id: SystemPromptPreset; titleKey: string; descKey: string }> = [
    {
      id: "antigravity-native",
      titleKey: "sysPromptPresetNative",
      descKey: "sysPromptPresetNativeDesc",
    },
    {
      id: "pi-default",
      titleKey: "sysPromptPresetPi",
      descKey: "sysPromptPresetPiDesc",
    },
    {
      id: "custom",
      titleKey: "sysPromptPresetCustom",
      descKey: "sysPromptPresetCustomDesc",
    },
  ];

  const displayedPrompt = policy.preset === "antigravity-native" ? "" : draft;
  const estTokens = displayedPrompt ? estimateTextTokens(displayedPrompt) : 0;
  const isDirty = policy.preset !== "antigravity-native" && draft.trim() !== persistedText.trim();

  return (
    <div className="mb-5 flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--status-running)]" />
            <span>{t("sysPromptTitle")}</span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{t("sysPromptSubtitle")}</p>
        </div>
        {displayedPrompt && (
          <span className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
            ~{estTokens} tokens
          </span>
        )}
      </div>

      {/* 3-card Preset Selector */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {presets.map((p) => {
          const active = policy.preset === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                if (p.id === "pi-default") {
                  setDraft(defaultPiPrompt);
                  void patchPolicy(
                    {
                      preset: "pi-default",
                    },
                    t("sysPromptSavedToast"),
                  );
                } else if (p.id === "custom") {
                  void patchPolicy(
                    {
                      preset: "custom",
                      customPrompt: draft.trim() ? draft : defaultPiPrompt,
                    },
                    t("sysPromptSavedToast"),
                  );
                } else {
                  void patchPolicy({ preset: "antigravity-native" }, t("sysPromptSavedToast"));
                }
              }}
              className={`flex flex-col items-start rounded-lg border p-2.5 text-left transition-colors ${
                active
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
              }`}
            >
              <div className="flex w-full items-center justify-between gap-1">
                <span className="text-xs font-medium text-[var(--text-primary)]">
                  {t(p.titleKey)}
                </span>
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />}
              </div>
              <span className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
                {t(p.descKey)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Always-Editable Prompt Editor (editing while on pi-default saves cleanly as custom) */}
      {policy.preset !== "antigravity-native" && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              {t("sysPromptCustomEditorLabel")}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setDraft(defaultPiPrompt);
                  void patchPolicy(
                    { preset: "pi-default", customPrompt: defaultPiPrompt },
                    t("sysPromptResetToast"),
                  );
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{t("sysPromptResetPi")}</span>
              </button>
              <button
                type="button"
                disabled={saving || !isDirty}
                onClick={() =>
                  void patchPolicy(
                    {
                      preset:
                        draft.trim() === defaultPiPrompt.trim() ||
                        draft.trim() === PI_DEFAULT_SYSTEM_PROMPT.trim()
                          ? "pi-default"
                          : "custom",
                      customPrompt: draft,
                    },
                    t("sysPromptSavedToast"),
                  )
                }
                className="rounded-md bg-[var(--accent-neutral)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                {t("sysPromptSaveApply")}
              </button>
            </div>
          </div>

          <textarea
            rows={8}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t("sysPromptPlaceholder")}
            className="w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[11.5px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </div>
      )}

      {/* Cleansing Switches */}
      <div className="grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-2">
        {(
          [
            [
              "stripDefaultCustomizations",
              "sysPromptStripDefaultsLabel",
              "sysPromptStripDefaultsDesc",
            ],
            ["dedupeWorkspaceRules", "sysPromptDedupeRulesLabel", "sysPromptDedupeRulesDesc"],
            [
              "injectContextFirstTurnOnly",
              "sysPromptFirstTurnOnlyLabel",
              "sysPromptFirstTurnOnlyDesc",
            ],
            ["respectPiSystemFiles", "sysPromptPiFilesLabel", "sysPromptPiFilesDesc"],
          ] as Array<[keyof SystemPromptPolicy, string, string]>
        ).map(([field, labelKey, descKey]) => {
          const checked = Boolean(policy[field]);
          const disabledInNative =
            field === "respectPiSystemFiles" && policy.preset === "antigravity-native";
          return (
            <button
              key={field}
              type="button"
              disabled={disabledInNative}
              onClick={() => void patchPolicy({ [field]: !checked }, t("sysPromptSavedToast"))}
              className={`flex items-start justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-left transition-colors ${
                disabledInNative
                  ? "cursor-not-allowed opacity-50"
                  : "hover:border-[var(--border-strong)]"
              }`}
            >
              <div className="min-w-0">
                <div className="text-[11.5px] font-medium text-[var(--text-primary)]">
                  {t(labelKey)}
                </div>
                <div className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">{t(descKey)}</div>
              </div>
              <span
                className={`mt-0.5 inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  checked ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
                }`}
              >
                <span
                  className={`h-3 w-3 rounded-full bg-[var(--accent-contrast)] transition-transform ${
                    checked ? "translate-x-3" : "translate-x-0"
                  }`}
                />
              </span>
            </button>
          );
        })}
      </div>

      {/* Honest ACP Boundary Info Note */}
      <div className="flex items-start gap-2 rounded-lg bg-[var(--bg-surface)]/70 px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" />
        <span>{t("sysPromptAcpNote")}</span>
      </div>
    </div>
  );
}
