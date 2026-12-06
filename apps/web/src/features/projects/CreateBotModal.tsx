import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_DISPOSITION,
  DEFAULT_MEMORY_BOT_PROFILE,
  MEMORY_BOT_DISPOSITION_PRESETS,
  MEMORY_BOT_PERSONA_TEMPLATES,
  type MemoryBotDisposition,
  type MemoryBotPersonaTemplate,
  type MemoryBotProfile,
  parseStarterPromptsDraft,
  resolveBotBankId,
} from "@agy-desktop/shared";
import { Bot, Check, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../hooks/useFocusTrap.ts";
import { useAppStore } from "../../stores/appStore.ts";

function makeBotId(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base || "bot"}-${suffix}`;
}

export function CreateBotModal() {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");

  const open = useAppStore((s) => s.createBotModalOpen);
  const ltmConfig = useAppStore((s) => s.config.longTermMemory);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const createSession = useAppStore((s) => s.createSession);
  const openCreateBotModal = useAppStore((s) => s.openCreateBotModal);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, {
    active: open,
    onEscape: () => openCreateBotModal(false),
  });

  const [name, setName] = useState("");
  const [bankId, setBankId] = useState("");
  const [description, setDescription] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [mission, setMission] = useState("");
  const [starterPromptsDraft, setStarterPromptsDraft] = useState("");
  const [disposition, setDisposition] = useState<MemoryBotDisposition>({
    ...DEFAULT_MEMORY_BOT_DISPOSITION,
  });
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [pinned, setPinned] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName("");
    setBankId("");
    setDescription("");
    setSystemPrompt("");
    setMission("");
    setStarterPromptsDraft("");
    setDisposition({ ...DEFAULT_MEMORY_BOT_DISPOSITION });
    setMemoryEnabled(true);
    setPinned(false);
    setSelectedTemplateId(null);
  }, [open]);

  if (!open) return null;

  const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
  const prefix = cfg.bankPrefix || "agy";
  const slugBase =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "bot";
  const previewBank = bankId.trim()
    ? resolveBotBankId({ id: slugBase, bankId: bankId.trim() }, prefix)
    : `${resolveBotBankId({ id: slugBase, bankId: "" }, prefix)}-xxxx`;

  const handleApplyTemplate = (tpl: MemoryBotPersonaTemplate) => {
    const copy = isZh ? tpl.zh : tpl.en;
    setSelectedTemplateId(tpl.id);
    setName(copy.name);
    setDescription(copy.description);
    setSystemPrompt(copy.systemPrompt);
    setMission(copy.mission);
    setDisposition({ ...tpl.disposition });
    showToast(t("ltmBotTemplateApplied", { name: copy.label }), "info");
  };

  const handleCreate = async () => {
    const trimmedName = name.trim();
    if (!trimmedName || creating) return;
    setCreating(true);
    try {
      const now = Date.now();
      const latestCfg =
        useAppStore.getState().config.longTermMemory ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
      const existing = latestCfg.bots.length > 0 ? latestCfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];
      const nextBot: MemoryBotProfile = {
        id: makeBotId(trimmedName),
        name: trimmedName,
        description: description.trim(),
        avatar: "bot",
        systemPrompt: systemPrompt.trim(),
        mission: mission.trim(),
        starterPrompts: parseStarterPromptsDraft(starterPromptsDraft),
        disposition: { ...disposition },
        memoryEnabled,
        bankId: bankId.trim(),
        backendId: null,
        modelId: null,
        pinned,
        isDefault: false,
        createdAt: now,
        updatedAt: now,
      };
      await updateConfig({
        longTermMemory: {
          ...latestCfg,
          bots: [...existing, nextBot],
        },
      });
      openCreateBotModal(false);
      await createSession(null, {
        reuseEmpty: true,
        botId: nextBot.id,
        title: nextBot.name,
      });
      showToast(t("ltmBotSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("ltmNewBotTitle")}
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => openCreateBotModal(false)}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        ref={dialogRef}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]"
      >
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Bot className="h-4 w-4 shrink-0 text-[var(--status-accent)]" />
            <span className="truncate">{t("ltmNewBotTitle")}</span>
          </div>
          <button
            type="button"
            onClick={() => openCreateBotModal(false)}
            aria-label={t("close")}
            className="rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-5">
          {/* 5 Persona Templates */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--status-accent)]" />
                <span>{t("ltmBotTemplatesTitle")}</span>
              </span>
              <span className="text-[10.5px] text-[var(--text-muted)]">
                {t("ltmBotTemplatesHint")}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {MEMORY_BOT_PERSONA_TEMPLATES.map((tpl) => {
                const copy = isZh ? tpl.zh : tpl.en;
                const active = selectedTemplateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleApplyTemplate(tpl)}
                    className={`flex flex-col items-start gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span className="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
                        {copy.label}
                      </span>
                      {active ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-accent)]" />
                      ) : (
                        <span className="shrink-0 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-px font-mono text-[9.5px] text-[var(--text-muted)]">
                          {copy.badge}
                        </span>
                      )}
                    </div>
                    <span className="line-clamp-2 text-[10.5px] leading-snug text-[var(--text-secondary)]">
                      {copy.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="create-bot-name"
                className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
              >
                {t("ltmBotNameLabel")}
              </label>
              <input
                id="create-bot-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("ltmBotNamePlaceholder")}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </div>
            <div>
              <label
                htmlFor="create-bot-bank"
                className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
              >
                {t("ltmBotBankLabel")}
              </label>
              <input
                id="create-bot-bank"
                type="text"
                value={bankId}
                onChange={(e) => setBankId(e.target.value)}
                placeholder={previewBank}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="create-bot-desc"
              className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {t("ltmBotDescLabel")}
            </label>
            <input
              id="create-bot-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </div>

          <div>
            <label
              htmlFor="create-bot-prompt"
              className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {t("ltmBotPromptLabel")}
            </label>
            <textarea
              id="create-bot-prompt"
              rows={3}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </div>

          <div>
            <label
              htmlFor="create-bot-mission"
              className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {t("ltmBotMissionLabel")}
            </label>
            <textarea
              id="create-bot-mission"
              rows={2}
              value={mission}
              onChange={(e) => setMission(e.target.value)}
              placeholder={t("ltmBotMissionPlaceholder")}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </div>

          <div>
            <label
              htmlFor="create-bot-starters"
              className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {t("ltmBotStarterPromptsLabel")}
            </label>
            <textarea
              id="create-bot-starters"
              rows={3}
              value={starterPromptsDraft}
              onChange={(e) => setStarterPromptsDraft(e.target.value)}
              placeholder={t("ltmBotStarterPromptsPlaceholder")}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </div>

          {/* Disposition Quick Presets */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                {t("ltmDispositionTitle")}
              </span>
              <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                {disposition.skepticism}/{disposition.literalism}/{disposition.empathy}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {MEMORY_BOT_DISPOSITION_PRESETS.map((preset) => {
                const copy = isZh ? preset.zh : preset.en;
                const isActive =
                  disposition.skepticism === preset.disposition.skepticism &&
                  disposition.literalism === preset.disposition.literalism &&
                  disposition.empathy === preset.disposition.empathy;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isActive}
                    title={`${copy.desc} (${preset.disposition.skepticism}/${preset.disposition.literalism}/${preset.disposition.empathy})`}
                    onClick={() => setDisposition({ ...preset.disposition })}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                      isActive
                        ? "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] text-[var(--status-accent)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {copy.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={memoryEnabled}
                onChange={(e) => setMemoryEnabled(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[var(--status-accent)]"
              />
              <span>{t("ltmBotEnableMemory")}</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPinned(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[var(--status-accent)]"
              />
              <span>{t("ltmBotPinSidebar")}</span>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={() => openCreateBotModal(false)}
            className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            disabled={!name.trim() || creating}
            onClick={() => void handleCreate()}
            className="rounded-lg bg-[var(--bg-active)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            {t("ltmCreateAndChatBtn")}
          </button>
        </div>
      </div>
    </div>
  );
}
