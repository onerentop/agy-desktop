import {
  PI_DEFAULT_SYSTEM_PROMPT,
  PI_DEFAULT_SYSTEM_PROMPT_ZH,
  type SystemPromptPolicy,
  type SystemPromptPreset,
} from "@agy-desktop/shared";
import { Copy, Info, RotateCcw, Save, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

const PRESET_OPTIONS: ReadonlyArray<{
  id: SystemPromptPreset;
  labelKey: string;
  descKey: string;
}> = [
  {
    id: "antigravity-native",
    labelKey: "sysPromptPresetNative",
    descKey: "sysPromptPresetNativeDesc",
  },
  {
    id: "pi-default",
    labelKey: "sysPromptPresetPi",
    descKey: "sysPromptPresetPiDesc",
  },
  {
    id: "custom",
    labelKey: "sysPromptPresetCustom",
    descKey: "sysPromptPresetCustomDesc",
  },
];

function PolicyToggleRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3 ${
        disabled ? "opacity-50" : ""
      }`}
    >
      <div className="min-w-0">
        <div className="text-xs font-medium text-[var(--text-primary)]">{label}</div>
        <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
          {description}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
          checked ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
            checked
              ? "translate-x-4 bg-[var(--accent-contrast)]"
              : "translate-x-0 bg-[var(--bg-surface)]"
          }`}
        />
      </button>
    </div>
  );
}

export function SystemPromptSection() {
  const { t, i18n } = useTranslation();
  const policy = useAppStore((s) => s.config.systemPrompt);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const [draftPrompt, setDraftPrompt] = useState(policy.customPrompt);
  const lastSyncedPromptRef = useRef(policy.customPrompt);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const incoming = policy.customPrompt;
    if (incoming === lastSyncedPromptRef.current) return;
    const prevSynced = lastSyncedPromptRef.current;
    lastSyncedPromptRef.current = incoming;
    setDraftPrompt((prev) => (prev === prevSynced ? incoming : prev));
  }, [policy.customPrompt]);

  const isZh = i18n.language.toLowerCase().startsWith("zh");
  const defaultTemplate = isZh ? PI_DEFAULT_SYSTEM_PROMPT_ZH : PI_DEFAULT_SYSTEM_PROMPT;
  const isCustomDirty = draftPrompt !== policy.customPrompt;

  const patchPolicy = async (
    patch: Partial<SystemPromptPolicy>,
    toastKey = "sysPromptSavedToast",
  ) => {
    setSaving(true);
    try {
      const latest = useAppStore.getState().config.systemPrompt ?? policy;
      await updateConfig({
        systemPrompt: {
          ...latest,
          ...patch,
        },
      });
      if (patch.customPrompt !== undefined) {
        lastSyncedPromptRef.current = patch.customPrompt;
      }
      showToast(t(toastKey), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleForkToCustom = () => {
    setDraftPrompt(defaultTemplate);
    void patchPolicy({
      preset: "custom",
      customPrompt: defaultTemplate,
    });
  };

  const handleResetCustom = () => {
    setDraftPrompt(defaultTemplate);
    void patchPolicy(
      {
        customPrompt: defaultTemplate,
      },
      "sysPromptResetToast",
    );
  };

  const handleSaveCustom = () => {
    void patchPolicy({
      customPrompt: draftPrompt,
    });
  };

  return (
    <div className="flex flex-col gap-3.5">
      <div>
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Sparkles className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("sysPromptTitle")}</span>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
          {t("sysPromptSubtitle")}
        </p>
      </div>

      {/* Preset Selector */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {PRESET_OPTIONS.map((opt) => {
          const active = policy.preset === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              disabled={saving}
              onClick={() => {
                if (!active) void patchPolicy({ preset: opt.id });
              }}
              className={`flex flex-col items-start rounded-xl border p-3 text-left transition-colors disabled:opacity-50 ${
                active
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                  : "border-[var(--border-subtle)] bg-[var(--ds-tile)] hover:border-[var(--border-strong)]"
              }`}
            >
              <span className="text-xs font-medium text-[var(--text-primary)]">
                {t(opt.labelKey)}
              </span>
              <span className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                {t(opt.descKey)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Concise Workflow Read-Only Preview */}
      {policy.preset === "pi-default" && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-primary)]">
              {t("sysPromptPiPreviewLabel")}
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={handleForkToCustom}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <Copy className="h-3 w-3" />
              <span>{t("sysPromptForkToCustom")}</span>
            </button>
          </div>
          <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
            {defaultTemplate}
          </pre>
        </div>
      )}

      {/* Custom Prompt Editor */}
      {policy.preset === "custom" && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="sys-prompt-custom-editor"
              className="text-xs font-medium text-[var(--text-primary)]"
            >
              {t("sysPromptCustomEditorLabel")}
            </label>
            <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
              {t("instructionsChars", { count: draftPrompt.length })}
            </span>
          </div>
          <textarea
            id="sys-prompt-custom-editor"
            rows={6}
            value={draftPrompt}
            onChange={(e) => setDraftPrompt(e.target.value)}
            placeholder={t("sysPromptPlaceholder")}
            className="w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors focus:border-[var(--border-strong)]"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleResetCustom}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t("sysPromptResetPi")}</span>
            </button>
            <button
              type="button"
              disabled={saving || !isCustomDirty}
              onClick={handleSaveCustom}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{t("sysPromptSaveApply")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Policy Switches */}
      <div className="flex flex-col gap-2.5">
        <PolicyToggleRow
          label={t("sysPromptDedupeRulesLabel")}
          description={t("sysPromptDedupeRulesDesc")}
          checked={policy.dedupeWorkspaceRules}
          disabled={saving}
          onChange={(next) => void patchPolicy({ dedupeWorkspaceRules: next })}
        />
        <PolicyToggleRow
          label={t("sysPromptFirstTurnOnlyLabel")}
          description={t("sysPromptFirstTurnOnlyDesc")}
          checked={policy.injectContextFirstTurnOnly}
          disabled={saving}
          onChange={(next) => void patchPolicy({ injectContextFirstTurnOnly: next })}
        />
        <PolicyToggleRow
          label={t("sysPromptStripDefaultsLabel")}
          description={t("sysPromptStripDefaultsDesc")}
          checked={policy.stripDefaultCustomizations}
          disabled={saving}
          onChange={(next) => void patchPolicy({ stripDefaultCustomizations: next })}
        />
        <PolicyToggleRow
          label={t("sysPromptPiFilesLabel")}
          description={t("sysPromptPiFilesDesc")}
          checked={policy.respectPiSystemFiles}
          disabled={saving}
          onChange={(next) => void patchPolicy({ respectPiSystemFiles: next })}
        />
      </div>

      {/* ACP Additive Note */}
      <div className="flex items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3.5 py-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        <span>{t("sysPromptAcpNote")}</span>
      </div>
    </div>
  );
}
