import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_DISPOSITION,
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotDisposition,
  type MemoryBotProfile,
  resolveBotBankId,
} from "@agy-desktop/shared";
import { Bot, Settings, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../hooks/useFocusTrap.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { HindsightBankWorkbench } from "./HindsightBankWorkbench.tsx";

const DISPOSITION_PRESETS: ReadonlyArray<{
  id: string;
  labelKey: string;
  descKey: string;
  disposition: MemoryBotDisposition;
}> = [
  {
    id: "balanced",
    labelKey: "ltmDispPresetBalanced",
    descKey: "ltmDispPresetBalancedDesc",
    disposition: { skepticism: 3, literalism: 3, empathy: 3 },
  },
  {
    id: "rigorous",
    labelKey: "ltmDispPresetRigorous",
    descKey: "ltmDispPresetRigorousDesc",
    disposition: { skepticism: 5, literalism: 5, empathy: 1 },
  },
  {
    id: "warm",
    labelKey: "ltmDispPresetWarm",
    descKey: "ltmDispPresetWarmDesc",
    disposition: { skepticism: 2, literalism: 2, empathy: 5 },
  },
  {
    id: "coach",
    labelKey: "ltmDispPresetCoach",
    descKey: "ltmDispPresetCoachDesc",
    disposition: { skepticism: 5, literalism: 3, empathy: 2 },
  },
  {
    id: "creative",
    labelKey: "ltmDispPresetCreative",
    descKey: "ltmDispPresetCreativeDesc",
    disposition: { skepticism: 2, literalism: 1, empathy: 4 },
  },
];

export function BotMemoryModal() {
  const { t } = useTranslation();
  const botId = useAppStore((s) => s.botMemoryModalBotId);
  const ltmConfig = useAppStore((s) => s.config.longTermMemory);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const openBotMemoryModal = useAppStore((s) => s.openBotMemoryModal);
  const openSettings = useAppStore((s) => s.openSettings);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, {
    active: botId !== null,
    onEscape: () => openBotMemoryModal(null),
  });

  const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
  const bots = cfg.bots.length > 0 ? cfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];

  const bot = useMemo<MemoryBotProfile | null>(() => {
    if (!botId) return null;
    return bots.find((b) => b.id === botId) ?? null;
  }, [botId, bots]);

  const [bankDraft, setBankDraft] = useState("");
  const [missionDraft, setMissionDraft] = useState("");
  const [dispositionDraft, setDispositionDraft] = useState<MemoryBotDisposition>({
    ...DEFAULT_MEMORY_BOT_DISPOSITION,
  });
  const [syncingMission, setSyncingMission] = useState(false);
  const initializedBotIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!botId || !bot) {
      initializedBotIdRef.current = null;
      return;
    }
    if (initializedBotIdRef.current === bot.id) return;
    initializedBotIdRef.current = bot.id;
    setBankDraft(bot.bankId);
    setMissionDraft(bot.mission);
    setDispositionDraft({
      skepticism: bot.disposition?.skepticism ?? DEFAULT_MEMORY_BOT_DISPOSITION.skepticism,
      literalism: bot.disposition?.literalism ?? DEFAULT_MEMORY_BOT_DISPOSITION.literalism,
      empathy: bot.disposition?.empathy ?? DEFAULT_MEMORY_BOT_DISPOSITION.empathy,
    });
  }, [botId, bot]);

  if (!botId || !bot) return null;

  const globalReady = cfg.enabled && cfg.provider === "hindsight" && cfg.baseUrl.trim().length > 0;
  const effectiveBankId = resolveBotBankId(bot, cfg.bankPrefix || "agy");

  const patchBot = (patch: Partial<MemoryBotProfile>) => {
    const now = Date.now();
    const latestCfg =
      useAppStore.getState().config.longTermMemory ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    const latestBots = latestCfg.bots.length > 0 ? latestCfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];
    return updateConfig({
      longTermMemory: {
        ...latestCfg,
        bots: latestBots.map((b) => (b.id === bot.id ? { ...b, ...patch, updatedAt: now } : b)),
      },
    });
  };

  const handleSaveBankAndMission = () => {
    void patchBot({
      bankId: bankDraft.trim(),
      mission: missionDraft.trim(),
      disposition: dispositionDraft,
    });
    showToast(t("ltmBotSaved"), "success");
  };

  const handleDispositionChange = (key: keyof MemoryBotDisposition, value: number) => {
    const clamped = Math.max(1, Math.min(5, Math.round(value)));
    const next: MemoryBotDisposition = {
      ...dispositionDraft,
      [key]: clamped,
    };
    setDispositionDraft(next);
    void patchBot({ disposition: next });
  };

  const handleApplyDispositionPreset = (preset: MemoryBotDisposition) => {
    const next: MemoryBotDisposition = { ...preset };
    setDispositionDraft(next);
    void patchBot({ disposition: next });
  };

  const handleSyncMission = async () => {
    const trimmedMission = missionDraft.trim();
    const trimmedBank = bankDraft.trim();
    const targetBank = resolveBotBankId(
      { id: bot.id, bankId: trimmedBank },
      cfg.bankPrefix || "agy",
    );
    setSyncingMission(true);
    try {
      await patchBot({
        bankId: trimmedBank,
        mission: trimmedMission,
        disposition: dispositionDraft,
      });
      const res = await window.agyDesktop.longTermMemory.syncBankProfile({
        bankId: targetBank,
        mission: trimmedMission,
        disposition: dispositionDraft,
      });
      if (res.ok) {
        showToast(t("ltmBotProfileSynced", { bank: targetBank }), "success");
      } else {
        showToast(res.error || t("ltmSyncFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSyncingMission(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("ltmBotMemoryModalTitle", { name: bot.name })}
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => openBotMemoryModal(null)}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        ref={dialogRef}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]"
      >
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Bot className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            <span className="truncate">{t("ltmBotMemoryModalTitle", { name: bot.name })}</span>
            {globalReady && bot.memoryEnabled && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-success)]" />
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                openBotMemoryModal(null);
                openSettings("long-term-memory");
              }}
              title={t("ltmManageBotsTitle")}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>{t("ltmBotEditPersonaBtn")}</span>
            </button>
            <button
              type="button"
              onClick={() => openBotMemoryModal(null)}
              aria-label={t("close")}
              className="rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-5">
          {/* L1 Bot Memory Switch & Bank / Mission Control */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={bot.memoryEnabled}
                  onChange={(e) => patchBot({ memoryEnabled: e.target.checked })}
                  className="h-4 w-4 rounded accent-[var(--status-accent)]"
                />
                <span>{t("ltmBotEnableMemory")}</span>
              </label>
              <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                Bank: {effectiveBankId}
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={bankDraft}
                onChange={(e) => setBankDraft(e.target.value)}
                placeholder={t("ltmProjectBankPlaceholder", { fallback: effectiveBankId })}
                aria-label={t("ltmBotBankLabel")}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
              />
              <button
                type="button"
                onClick={handleSaveBankAndMission}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                {t("save")}
              </button>
            </div>

            <div className="mt-2.5">
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  htmlFor="ltm-bot-modal-mission"
                  className="text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {t("ltmBotMissionLabel")}
                </label>
                {globalReady && (
                  <button
                    type="button"
                    disabled={syncingMission}
                    onClick={() => void handleSyncMission()}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>{t("ltmSyncMissionBtn")}</span>
                  </button>
                )}
              </div>
              <textarea
                id="ltm-bot-modal-mission"
                rows={2}
                value={missionDraft}
                onChange={(e) => setMissionDraft(e.target.value)}
                placeholder={t("ltmBotMissionPlaceholder")}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>

            {/* Hindsight Disposition Sliders (1-5) */}
            <div className="mt-3 border-t border-[var(--border-subtle)] pt-2.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {t("ltmDispositionTitle")}
                </span>
                <span className="text-[10.5px] text-[var(--text-muted)]">
                  {t("ltmDispositionHint")}
                </span>
              </div>
              <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                {DISPOSITION_PRESETS.map((preset) => {
                  const isActive =
                    dispositionDraft.skepticism === preset.disposition.skepticism &&
                    dispositionDraft.literalism === preset.disposition.literalism &&
                    dispositionDraft.empathy === preset.disposition.empathy;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={isActive}
                      title={`${t(preset.descKey)} (${preset.disposition.skepticism}/${preset.disposition.literalism}/${preset.disposition.empathy})`}
                      onClick={() => handleApplyDispositionPreset(preset.disposition)}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        isActive
                          ? "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] text-[var(--status-accent)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {t(preset.labelKey)}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {(
                  [
                    [
                      "skepticism",
                      "ltmDispSkepticism",
                      "ltmDispSkepticismLow",
                      "ltmDispSkepticismHigh",
                    ],
                    [
                      "literalism",
                      "ltmDispLiteralism",
                      "ltmDispLiteralismLow",
                      "ltmDispLiteralismHigh",
                    ],
                    ["empathy", "ltmDispEmpathy", "ltmDispEmpathyLow", "ltmDispEmpathyHigh"],
                  ] as const
                ).map(([key, labelKey, lowKey, highKey]) => {
                  const val = dispositionDraft[key];
                  const sliderId = `ltm-disp-${key}`;
                  return (
                    <div
                      key={key}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2"
                    >
                      <div className="mb-1 flex items-center justify-between gap-1">
                        <label
                          htmlFor={sliderId}
                          className="text-[11px] font-medium text-[var(--text-primary)]"
                        >
                          {t(labelKey)}
                        </label>
                        <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--status-accent)]">
                          {val}/5
                        </span>
                      </div>
                      <input
                        id={sliderId}
                        type="range"
                        min={1}
                        max={5}
                        step={1}
                        value={val}
                        onChange={(e) => handleDispositionChange(key, Number(e.target.value))}
                        className="h-1.5 w-full cursor-pointer accent-[var(--status-accent)]"
                      />
                      <div className="mt-1 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                        <span>{t(lowKey)}</span>
                        <span>{t(highKey)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Shared Hindsight Bank Workbench */}
          <HindsightBankWorkbench
            key={effectiveBankId}
            bankId={effectiveBankId}
            globalReady={globalReady}
            scope="bot"
            scopeTag={`bot:${bot.id}`}
            reflectPlaceholder={t("ltmBotReflectPlaceholder")}
            onOpenSettings={() => {
              openBotMemoryModal(null);
              openSettings("long-term-memory");
            }}
          />
        </div>
      </div>
    </div>
  );
}
