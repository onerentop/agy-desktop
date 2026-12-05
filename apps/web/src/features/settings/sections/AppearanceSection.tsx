import { isQuietLuxuryPalette, type PrismPalette, type ThemeMode } from "@agy-desktop/shared";
import { Palette, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { ToggleRow } from "./ToggleRow.tsx";

const FONT_SCALE_PRESETS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

export function AppearanceSection() {
  const { t } = useTranslation();

  const config = useAppStore((s) => s.config);
  const plugins = useAppStore((s) => s.plugins);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const setTheme = useAppStore((s) => s.setTheme);
  const setActivePluginTheme = useAppStore((s) => s.setActivePluginTheme);

  const pluginThemes = plugins
    .filter((p) => p.enabled)
    .flatMap((p) =>
      p.manifest.contributes.themes.map((th) => ({
        key: `${p.manifest.id}:${th.id}`,
        name: th.name,
        pluginName: p.manifest.name,
      })),
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">{t("themeLabel")}</div>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ["dark", "themeDark"],
              ["light", "themeLight"],
              ["system", "themeSystem"],
            ] as Array<[ThemeMode, string]>
          ).map(([mode, key]) => (
            <button
              key={mode}
              type="button"
              onClick={() => void setTheme(mode)}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                (config.prismPalette === "default" || isQuietLuxuryPalette(config.prismPalette)) &&
                config.theme === mode
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {t(key)}
            </button>
          ))}
        </div>
      </div>

      {/* Quiet Luxury Minimalist Dual-Mode Palettes (Synced with Mobile) */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
          <Palette className="h-3.5 w-3.5 text-[var(--prism-1)]" />
          <span>{t("quietLuxurySuiteTitle")}</span>
        </div>
        <p className="mb-3 text-[11px] text-[var(--text-muted)]">{t("quietLuxurySuiteDesc")}</p>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              {
                id: "porcelain-air",
                labelKey: "palettePorcelainAir",
                subKey: "palettePorcelainAirSub",
                swatch: "var(--prism-swatch-porcelain-air)",
              },
              {
                id: "linen-ecru",
                labelKey: "paletteLinenEcru",
                subKey: "paletteLinenEcruSub",
                swatch: "var(--prism-swatch-linen-ecru)",
              },
              {
                id: "celadon-sage",
                labelKey: "paletteCeladonSage",
                subKey: "paletteCeladonSageSub",
                swatch: "var(--prism-swatch-celadon-sage)",
              },
              {
                id: "titanium-slate",
                labelKey: "paletteTitaniumSlate",
                subKey: "paletteTitaniumSlateSub",
                swatch: "var(--prism-swatch-titanium-slate)",
              },
            ] as Array<{
              id: PrismPalette;
              labelKey: string;
              subKey: string;
              swatch: string;
            }>
          ).map((preset) => {
            const active = config.prismPalette === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  void updateConfig({
                    prismPalette: active ? "default" : preset.id,
                    activePluginThemeId: null,
                  });
                }}
                className={`prism-spring-btn flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                  active
                    ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                }`}
              >
                <span
                  className="h-4 w-4 shrink-0 rounded-full border border-[var(--border-strong)] shadow-xs"
                  style={{ background: preset.swatch }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">{t(preset.labelKey)}</span>
                  <span className="block truncate text-[10px] text-[var(--text-muted)]">
                    {t(preset.subKey)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Obsidian Prism Optical UI Suite */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
          <Sparkles className="h-3.5 w-3.5 text-[var(--prism-1)]" />
          <span>{t("prismSuiteTitle")}</span>
        </div>
        <p className="mb-3 text-[11px] text-[var(--text-muted)]">{t("prismSuiteDesc")}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(
            [
              {
                id: "default",
                labelKey: "prismPaletteDefault",
                toneKey: "prismToneNeutral",
                swatch: "var(--prism-swatch-default)",
                mode: null,
              },
              {
                id: "deep-obsidian",
                labelKey: "prismPaletteDeepObsidian",
                toneKey: "prismToneDark",
                swatch: "var(--prism-swatch-deep-obsidian)",
                mode: "dark",
              },
              {
                id: "warm-charcoal",
                labelKey: "prismPaletteWarmCharcoal",
                toneKey: "prismToneDark",
                swatch: "var(--prism-swatch-warm-charcoal)",
                mode: "dark",
              },
              {
                id: "light-crystal",
                labelKey: "prismPaletteLightCrystal",
                toneKey: "prismToneLight",
                swatch: "var(--prism-swatch-light-crystal)",
                mode: "light",
              },
              {
                id: "warm-alabaster",
                labelKey: "prismPaletteWarmAlabaster",
                toneKey: "prismToneLight",
                swatch: "var(--prism-swatch-warm-alabaster)",
                mode: "light",
              },
            ] as Array<{
              id: PrismPalette;
              labelKey: string;
              toneKey: string;
              swatch: string;
              mode: "dark" | "light" | null;
            }>
          ).map((preset) => {
            const active = config.prismPalette === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  if (preset.id === "default") {
                    void updateConfig({
                      prismPalette: "default",
                      prismEffects: false,
                      prismContextVial: false,
                      prismMascot: false,
                    });
                    return;
                  }
                  const enteringPrism = config.prismPalette === "default";
                  void updateConfig({
                    prismPalette: preset.id,
                    activePluginThemeId: null,
                    ...(preset.mode ? { theme: preset.mode } : {}),
                    ...(enteringPrism
                      ? {
                          prismEffects: true,
                          prismContextVial: true,
                          prismMascot: true,
                        }
                      : {}),
                  });
                }}
                className={`prism-spring-btn flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                  active
                    ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                }`}
              >
                <span
                  className="h-4 w-4 shrink-0 rounded-full border border-[var(--border-strong)] shadow-xs"
                  style={{ background: preset.swatch }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">{t(preset.labelKey)}</span>
                  <span className="block text-[10px] text-[var(--text-muted)]">
                    {t(preset.toneKey)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-col gap-2">
          <ToggleRow
            label={t("prismEffectsLabel")}
            description={t("prismEffectsDesc")}
            checked={config.prismEffects}
            onChange={(next) => void updateConfig({ prismEffects: next })}
          />
          <ToggleRow
            label={t("prismContextVialLabel")}
            description={t("prismContextVialDesc")}
            checked={config.prismContextVial}
            onChange={(next) => void updateConfig({ prismContextVial: next })}
          />
          <ToggleRow
            label={t("prismMascotLabel")}
            description={t("prismMascotDesc")}
            checked={config.prismMascot}
            onChange={(next) => void updateConfig({ prismMascot: next })}
          />
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
          {t("languageLabel")}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["zh-CN", "简体中文"],
              ["en-US", "English"],
            ] as const
          ).map(([loc, label]) => (
            <button
              key={loc}
              type="button"
              onClick={() => void updateConfig({ locale: loc })}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                config.locale === loc
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex items-center justify-between text-xs font-medium text-[var(--text-primary)]">
          <span>{t("fontScaleLabel")}</span>
          <span className="font-mono text-[var(--text-secondary)]">
            {Math.round(config.fontScale * 100)}%
          </span>
        </div>
        <input
          type="range"
          min={0.8}
          max={1.5}
          step={0.05}
          value={config.fontScale}
          onChange={(e) => void updateConfig({ fontScale: Number(e.target.value) })}
          className="mt-3 w-full accent-[var(--accent-neutral)]"
        />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {FONT_SCALE_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => void updateConfig({ fontScale: preset })}
              className={`rounded-md border px-2 py-1 font-mono text-[11px] ${
                Math.abs(config.fontScale - preset) < 0.01
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {Math.round(preset * 100)}%
            </button>
          ))}
        </div>
      </div>

      <ToggleRow
        label={t("sidebarIndicatorsLabel")}
        description={t("sidebarIndicatorsDesc")}
        checked={config.sidebarRunningIndicators}
        onChange={(next) => void updateConfig({ sidebarRunningIndicators: next })}
      />

      <ToggleRow
        label={t("enableRadialMenuLabel")}
        description={t("enableRadialMenuDesc")}
        checked={config.enableRadialMenu}
        onChange={(next) => void updateConfig({ enableRadialMenu: next })}
      />

      {pluginThemes.length > 0 && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
          <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
            {t("pluginThemeSection")}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void setActivePluginTheme(null)}
              className={`rounded-lg border px-3 py-1.5 text-xs ${
                !config.activePluginThemeId
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              }`}
            >
              {t("pluginThemeDefault")}
            </button>
            {pluginThemes.map((th) => (
              <button
                key={th.key}
                type="button"
                onClick={() => void setActivePluginTheme(th.key)}
                className={`rounded-lg border px-3 py-1.5 text-xs ${
                  config.activePluginThemeId === th.key
                    ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                {th.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
