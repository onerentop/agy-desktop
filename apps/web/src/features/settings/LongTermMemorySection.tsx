import {
  buildAutoBotDraft,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_DISPOSITION,
  DEFAULT_MEMORY_BOT_ID,
  DEFAULT_MEMORY_BOT_PROFILE,
  generateMemoryBotId,
  type LongTermMemoryBudget,
  type LongTermMemoryConfig,
  type LongTermMemoryTestResult,
  MEMORY_BOT_DISPOSITION_PRESETS,
  MEMORY_BOT_PERSONA_TEMPLATES,
  type MemoryBotDisposition,
  type MemoryBotPersonaTemplate,
  type MemoryBotProfile,
  type PortableBotCard,
  parseStarterPromptsDraft,
  resolveBotBankId,
} from "@agy-desktop/shared";
import {
  Bot,
  Brain,
  Check,
  CheckCircle2,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import {
  BotCapabilitiesFields,
  BotCardExportButtons,
  BotImportModal,
  BotListPortabilityButtons,
  type BotSecurityDraft,
  DEFAULT_BOT_SECURITY_DRAFT,
  portableCardToMemoryBot,
} from "../projects/index.ts";
import { RemoteA2aAgentsCard } from "./RemoteA2aAgentsCard.tsx";

export function LongTermMemorySection() {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");
  const ltmConfig = useAppStore((s) => s.config.longTermMemory);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const openBotMemoryModal = useAppStore((s) => s.openBotMemoryModal);
  const showToast = useAppStore((s) => s.showToast);

  const cfg: LongTermMemoryConfig = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;

  const [baseUrlDraft, setBaseUrlDraft] = useState(cfg.baseUrl);
  const [bankPrefixDraft, setBankPrefixDraft] = useState(cfg.bankPrefix);
  const [timeoutDraft, setTimeoutDraft] = useState(String(cfg.recallTimeoutMs));
  const [maxTokensDraft, setMaxTokensDraft] = useState(String(cfg.recallMaxTokens));
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<LongTermMemoryTestResult | null>(null);
  const [savingKey, setSavingKey] = useState(false);

  // Bot editor state
  const [editingBot, setEditingBot] = useState<MemoryBotProfile | "new" | null>(null);
  const [botName, setBotName] = useState("");
  const [botDesc, setBotDesc] = useState("");
  const [botPrompt, setBotPrompt] = useState("");
  const [botMission, setBotMission] = useState("");
  const [botStarterPromptsDraft, setBotStarterPromptsDraft] = useState("");
  const [botBankId, setBotBankId] = useState("");
  const [botDisposition, setBotDisposition] = useState<MemoryBotDisposition>({
    ...DEFAULT_MEMORY_BOT_DISPOSITION,
  });
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [botMemoryEnabled, setBotMemoryEnabled] = useState(true);
  const [botPinned, setBotPinned] = useState(false);
  const [botBackendId, setBotBackendId] = useState<string | null>(null);
  const [botModelId, setBotModelId] = useState<string | null>(null);
  const [botEnabledMcpServers, setBotEnabledMcpServers] = useState<string[] | null>(null);
  const [botEnabledSkills, setBotEnabledSkills] = useState<string[] | null>(null);
  const [botSecurity, setBotSecurity] = useState<BotSecurityDraft>({
    ...DEFAULT_BOT_SECURITY_DRAFT,
  });
  const [syncingBotId, setSyncingBotId] = useState<string | null>(null);
  const [generatingBotDraft, setGeneratingBotDraft] = useState(false);
  const [botAutoFilled, setBotAutoFilled] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);

  const botPromptTouchedRef = useRef(false);
  const botMissionTouchedRef = useRef(false);
  const botStartersTouchedRef = useRef(false);
  const botDispTouchedRef = useRef(false);
  const botGenSeqRef = useRef(0);

  useEffect(() => {
    setBaseUrlDraft(cfg.baseUrl);
    setBankPrefixDraft(cfg.bankPrefix);
    setTimeoutDraft(String(cfg.recallTimeoutMs));
    setMaxTokensDraft(String(cfg.recallMaxTokens));
  }, [cfg.baseUrl, cfg.bankPrefix, cfg.recallTimeoutMs, cfg.recallMaxTokens]);

  useEffect(() => {
    let active = true;
    void window.agyDesktop.longTermMemory
      .getSecretState()
      .then((res) => {
        if (active) setHasApiKey(Boolean(res?.hasApiKey));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const getLatestLtmConfig = (): LongTermMemoryConfig =>
    useAppStore.getState().config.longTermMemory ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;

  const patchLtm = (patch: Partial<LongTermMemoryConfig>) => {
    const latest = getLatestLtmConfig();
    void updateConfig({
      longTermMemory: {
        ...latest,
        ...patch,
      },
    });
  };

  const commitTimeoutDraft = () => {
    const v = Number.parseInt(timeoutDraft, 10);
    if (Number.isFinite(v)) {
      const clamped = Math.max(300, Math.min(30000, v));
      setTimeoutDraft(String(clamped));
      if (clamped !== cfg.recallTimeoutMs) {
        patchLtm({ recallTimeoutMs: clamped });
      }
    } else {
      setTimeoutDraft(String(cfg.recallTimeoutMs));
    }
  };

  const commitMaxTokensDraft = () => {
    const v = Number.parseInt(maxTokensDraft, 10);
    if (Number.isFinite(v)) {
      const clamped = Math.max(256, Math.min(8192, v));
      setMaxTokensDraft(String(clamped));
      if (clamped !== cfg.recallMaxTokens) {
        patchLtm({ recallMaxTokens: clamped });
      }
    } else {
      setMaxTokensDraft(String(cfg.recallMaxTokens));
    }
  };

  const handleSaveEndpoint = () => {
    patchLtm({
      baseUrl: baseUrlDraft.trim(),
      bankPrefix: bankPrefixDraft.trim() || "agy",
    });
    showToast(t("ltmSavedToast"), "success");
  };

  const handleSaveApiKey = async () => {
    if (!apiKeyInput.trim()) return;
    setSavingKey(true);
    try {
      const res = await window.agyDesktop.longTermMemory.saveApiKey(apiKeyInput.trim());
      setHasApiKey(res.hasApiKey);
      setApiKeyInput("");
      showToast(t("ltmApiKeySaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingKey(false);
    }
  };

  const handleClearApiKey = async () => {
    setSavingKey(true);
    try {
      const res = await window.agyDesktop.longTermMemory.clearApiKey();
      setHasApiKey(res.hasApiKey);
      showToast(t("ltmApiKeyCleared"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingKey(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await window.agyDesktop.longTermMemory.testConnection({
        baseUrl: baseUrlDraft.trim() || cfg.baseUrl,
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        status: null,
        latencyMs: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const openBotEditor = (target: MemoryBotProfile | "new") => {
    setEditingBot(target);
    botGenSeqRef.current += 1;
    setGeneratingBotDraft(false);
    setBotAutoFilled(false);
    setSelectedTemplateId(null);
    if (target === "new") {
      setBotName("");
      setBotDesc("");
      setBotPrompt("");
      setBotMission("");
      setBotStarterPromptsDraft("");
      setBotBankId("");
      setBotDisposition({ ...DEFAULT_MEMORY_BOT_DISPOSITION });
      setBotMemoryEnabled(true);
      setBotPinned(false);
      setBotBackendId(null);
      setBotModelId(null);
      setBotEnabledMcpServers(null);
      setBotEnabledSkills(null);
      setBotSecurity({ ...DEFAULT_BOT_SECURITY_DRAFT });
      botPromptTouchedRef.current = false;
      botMissionTouchedRef.current = false;
      botStartersTouchedRef.current = false;
      botDispTouchedRef.current = false;
    } else {
      setBotName(target.name);
      setBotDesc(target.description);
      setBotPrompt(target.systemPrompt);
      setBotMission(target.mission);
      setBotStarterPromptsDraft((target.starterPrompts ?? []).join("\n"));
      setBotBankId(target.bankId);
      setBotDisposition({
        skepticism: target.disposition?.skepticism ?? DEFAULT_MEMORY_BOT_DISPOSITION.skepticism,
        literalism: target.disposition?.literalism ?? DEFAULT_MEMORY_BOT_DISPOSITION.literalism,
        empathy: target.disposition?.empathy ?? DEFAULT_MEMORY_BOT_DISPOSITION.empathy,
      });
      setBotMemoryEnabled(target.memoryEnabled);
      setBotPinned(target.pinned);
      setBotBackendId(target.backendId ?? null);
      setBotModelId(target.modelId ?? null);
      setBotEnabledMcpServers(target.enabledMcpServers ? [...target.enabledMcpServers] : null);
      setBotEnabledSkills(target.enabledSkills ? [...target.enabledSkills] : null);
      setBotSecurity({
        maxPermissionMode: target.maxPermissionMode ?? null,
        allowBuiltinMcp: target.allowBuiltinMcp ?? true,
        sandboxPolicy: target.sandboxPolicy ?? "inherit",
        pinnedNotes: [...(target.pinnedNotes ?? [])],
        knowledgePaths: [...(target.knowledgePaths ?? [])],
      });
      botPromptTouchedRef.current = true;
      botMissionTouchedRef.current = true;
      botStartersTouchedRef.current = true;
      botDispTouchedRef.current = true;
    }
  };

  const botLocaleTag = isZh ? "zh-CN" : "en-US";

  const syncBotLocalAutoDraft = (nextName: string, nextDesc: string) => {
    if (editingBot !== "new") return;
    const trimmed = nextName.trim();
    if (!trimmed) {
      if (!botPromptTouchedRef.current) setBotPrompt("");
      if (!botMissionTouchedRef.current) setBotMission("");
      if (!botStartersTouchedRef.current) setBotStarterPromptsDraft("");
      if (!botDispTouchedRef.current) setBotDisposition({ ...DEFAULT_MEMORY_BOT_DISPOSITION });
      setBotAutoFilled(false);
      return;
    }
    if (
      botPromptTouchedRef.current &&
      botMissionTouchedRef.current &&
      botStartersTouchedRef.current &&
      botDispTouchedRef.current
    ) {
      return;
    }
    const draft = buildAutoBotDraft({
      name: trimmed,
      description: nextDesc,
      locale: botLocaleTag,
    });
    if (!botPromptTouchedRef.current) setBotPrompt(draft.systemPrompt);
    if (!botMissionTouchedRef.current) setBotMission(draft.mission);
    if (!botStartersTouchedRef.current) setBotStarterPromptsDraft(draft.starterPrompts.join("\n"));
    if (!botDispTouchedRef.current) setBotDisposition({ ...draft.disposition });
    setBotAutoFilled(true);
  };

  const handleApplyPersonaTemplate = (tpl: MemoryBotPersonaTemplate) => {
    const copy = isZh ? tpl.zh : tpl.en;
    setSelectedTemplateId(tpl.id);
    if (editingBot === "new" || !botName.trim()) {
      setBotName(copy.name);
    }
    setBotDesc(copy.description);
    setBotPrompt(copy.systemPrompt);
    setBotMission(copy.mission);
    setBotStarterPromptsDraft(copy.starterPrompts.join("\n"));
    setBotDisposition({ ...tpl.disposition });
    botPromptTouchedRef.current = true;
    botMissionTouchedRef.current = true;
    botStartersTouchedRef.current = true;
    botDispTouchedRef.current = true;
    setBotAutoFilled(false);
    showToast(t("ltmBotTemplateApplied", { name: copy.label }), "info");
  };

  const handleGenerateBotDraft = async () => {
    const trimmedName = botName.trim();
    if (!trimmedName || generatingBotDraft) {
      if (!trimmedName) showToast(t("ltmBotAiGenerateNeedName"), "info");
      return;
    }
    const seq = ++botGenSeqRef.current;
    setGeneratingBotDraft(true);
    try {
      const res = await window.agyDesktop.longTermMemory.generateBotDraft({
        name: trimmedName,
        description: botDesc.trim() || undefined,
        locale: botLocaleTag,
      });
      if (seq !== botGenSeqRef.current) return;
      if (!botDesc.trim() && res.description) setBotDesc(res.description);
      setBotPrompt(res.systemPrompt);
      setBotMission(res.mission);
      setBotStarterPromptsDraft(res.starterPrompts.join("\n"));
      setBotDisposition({ ...res.disposition });
      botPromptTouchedRef.current = true;
      botMissionTouchedRef.current = true;
      botStartersTouchedRef.current = true;
      botDispTouchedRef.current = true;
      setBotAutoFilled(true);
      showToast(
        res.source === "ai"
          ? t("ltmBotAiGeneratedSuccess", { name: trimmedName })
          : t("ltmBotAiGeneratedFallback", { name: trimmedName }),
        res.source === "ai" ? "success" : "info",
      );
    } catch {
      if (seq !== botGenSeqRef.current) return;
      const fallback = buildAutoBotDraft({
        name: trimmedName,
        description: botDesc.trim(),
        locale: botLocaleTag,
      });
      if (!botDesc.trim()) setBotDesc(fallback.description);
      setBotPrompt(fallback.systemPrompt);
      setBotMission(fallback.mission);
      setBotStarterPromptsDraft(fallback.starterPrompts.join("\n"));
      setBotDisposition({ ...fallback.disposition });
      setBotAutoFilled(true);
      showToast(t("ltmBotAiGeneratedFallback", { name: trimmedName }), "info");
    } finally {
      if (seq === botGenSeqRef.current) {
        setGeneratingBotDraft(false);
      }
    }
  };

  const handleSaveBot = () => {
    const trimmedName = botName.trim();
    if (!trimmedName) return;
    const now = Date.now();
    const latest = getLatestLtmConfig();
    const existing = latest.bots.length > 0 ? latest.bots : [DEFAULT_MEMORY_BOT_PROFILE];

    if (editingBot === "new") {
      const fallbackDraft = buildAutoBotDraft({
        name: trimmedName,
        description: botDesc.trim(),
        locale: botLocaleTag,
      });
      const parsedStarters = parseStarterPromptsDraft(botStarterPromptsDraft);
      const nextBot: MemoryBotProfile = {
        id: generateMemoryBotId(trimmedName),
        name: trimmedName,
        description: botDesc.trim() || fallbackDraft.description,
        avatar: "bot",
        systemPrompt: botPrompt.trim() || fallbackDraft.systemPrompt,
        mission: botMission.trim() || fallbackDraft.mission,
        starterPrompts: parsedStarters.length > 0 ? parsedStarters : fallbackDraft.starterPrompts,
        disposition: { ...botDisposition },
        memoryEnabled: botMemoryEnabled,
        bankId: botBankId.trim(),
        backendId: botBackendId,
        modelId: botModelId,
        enabledSkills: botEnabledSkills,
        enabledMcpServers: botEnabledMcpServers,
        ...botSecurity,
        roleTitle: "",
        reportsToBotId: null,
        monthlyBudgetUsd: null,
        paused: false,
        pinned: botPinned,
        isDefault: false,
        createdAt: now,
        updatedAt: now,
      };
      patchLtm({ bots: [...existing, nextBot] });
    } else if (editingBot) {
      const updated = existing.map((b) =>
        b.id === editingBot.id
          ? {
              ...b,
              name: trimmedName,
              description: botDesc.trim(),
              systemPrompt: botPrompt.trim(),
              mission: botMission.trim(),
              starterPrompts: parseStarterPromptsDraft(botStarterPromptsDraft),
              disposition: { ...botDisposition },
              bankId: botBankId.trim(),
              backendId: botBackendId,
              modelId: botModelId,
              enabledSkills: botEnabledSkills,
              enabledMcpServers: botEnabledMcpServers,
              ...botSecurity,
              memoryEnabled: botMemoryEnabled,
              pinned: botPinned,
              updatedAt: now,
            }
          : b,
      );
      patchLtm({ bots: updated });
    }
    setEditingBot(null);
    showToast(t("ltmBotSaved"), "success");
  };

  const handleToggleBotMemory = (bot: MemoryBotProfile) => {
    const latest = getLatestLtmConfig();
    const existing = latest.bots.length > 0 ? latest.bots : [DEFAULT_MEMORY_BOT_PROFILE];
    patchLtm({
      bots: existing.map((b) =>
        b.id === bot.id ? { ...b, memoryEnabled: !b.memoryEnabled, updatedAt: Date.now() } : b,
      ),
    });
  };

  const handleDeleteBot = (bot: MemoryBotProfile) => {
    if (bot.isDefault || bot.id === DEFAULT_MEMORY_BOT_ID) return;
    const latest = getLatestLtmConfig();
    const existing = latest.bots.filter((b) => b.id !== bot.id);
    patchLtm({
      bots: existing.length > 0 ? existing : [DEFAULT_MEMORY_BOT_PROFILE],
    });
    showToast(t("ltmBotDeleted"), "info");
  };

  const handleSyncBotMission = async (bot: MemoryBotProfile) => {
    const resolvedBank = resolveBotBankId(bot, cfg.bankPrefix);
    setSyncingBotId(bot.id);
    try {
      const res = await window.agyDesktop.longTermMemory.syncBankProfile({
        bankId: resolvedBank,
        mission: bot.mission,
        disposition: bot.disposition,
      });
      if (res.ok) {
        showToast(t("ltmBotMissionSynced", { bank: resolvedBank }), "success");
      } else {
        showToast(res.error || t("ltmSyncFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSyncingBotId(null);
    }
  };

  const handleImportBots = (cards: PortableBotCard[]) => {
    if (cards.length === 0) return;
    const now = Date.now();
    const latest = getLatestLtmConfig();
    const existing = latest.bots.length > 0 ? latest.bots : [DEFAULT_MEMORY_BOT_PROFILE];
    const imported = cards.map((card, i) => portableCardToMemoryBot(card, now + i));
    patchLtm({ bots: [...existing, ...imported] });
    showToast(t("ltmBotImportedToast", { count: imported.length }), "success");
  };

  const bots = cfg.bots.length > 0 ? cfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];

  return (
    <div className="flex flex-col gap-6">
      {/* Header & L0 Master Switch */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]">
              <Brain className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-[var(--text-primary)]">
                {t("ltmTitle")}
              </div>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{t("ltmSubtitle")}</p>
            </div>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={cfg.enabled}
              onChange={(e) => patchLtm({ enabled: e.target.checked })}
              className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--status-accent)]"
            />
            <span>{cfg.enabled ? t("enabled") : t("disabled")}</span>
          </label>
        </div>
      </div>

      {/* Remote Hindsight Endpoint & Encrypted API Key */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t("ltmRemoteSection")}
          </div>
          <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
            Hindsight REST · /v1/default/banks
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label
              htmlFor="ltm-base-url"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              {t("ltmBaseUrlLabel")}
            </label>
            <input
              id="ltm-base-url"
              type="url"
              value={baseUrlDraft}
              onChange={(e) => setBaseUrlDraft(e.target.value)}
              onBlur={handleSaveEndpoint}
              placeholder="https://hindsight.your-server.com"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-strong)]"
            />
          </div>
          <div>
            <label
              htmlFor="ltm-bank-prefix"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              {t("ltmBankPrefixLabel")}
            </label>
            <input
              id="ltm-bank-prefix"
              type="text"
              value={bankPrefixDraft}
              onChange={(e) => setBankPrefixDraft(e.target.value)}
              onBlur={handleSaveEndpoint}
              placeholder="agy"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-strong)]"
            />
          </div>
        </div>

        {/* Encrypted API Key */}
        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="ltm-api-key"
              className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{t("ltmApiKeyLabel")}</span>
            </label>
            <span
              className={`inline-flex items-center gap-1 text-[11px] ${
                hasApiKey ? "text-[var(--status-success)]" : "text-[var(--text-muted)]"
              }`}
            >
              <ShieldCheck className="h-3 w-3" />
              {hasApiKey ? t("ltmApiKeyConfigured") : t("ltmApiKeyOptional")}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="ltm-api-key"
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={hasApiKey ? "••••••••••••••••" : "hsk_..."}
              className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-strong)]"
            />
            <button
              type="button"
              disabled={savingKey || !apiKeyInput.trim()}
              onClick={() => void handleSaveApiKey()}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              {t("save")}
            </button>
            {hasApiKey && (
              <button
                type="button"
                disabled={savingKey}
                onClick={() => void handleClearApiKey()}
                className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
              >
                {t("clear")}
              </button>
            )}
          </div>
        </div>

        {/* Save & Test Connection Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveEndpoint}
              className="rounded-xl bg-[var(--bg-active)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              {t("ltmSaveEndpoint")}
            </button>
            <button
              type="button"
              disabled={testing || !(baseUrlDraft.trim() || cfg.baseUrl.trim())}
              onClick={() => void handleTestConnection()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${testing ? "animate-spin" : ""}`} />
              <span>{t("ltmTestConnection")}</span>
            </button>
          </div>

          {testResult && (
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs ${
                testResult.ok
                  ? "bg-[var(--status-success-soft)] text-[var(--status-success)]"
                  : "bg-[var(--status-danger-soft)] text-[var(--status-danger)]"
              }`}
            >
              {testResult.ok ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    {t("ltmTestOk", {
                      ms: testResult.latencyMs,
                      version: testResult.version ?? "ok",
                    })}
                  </span>
                </>
              ) : (
                <>
                  <XCircle className="h-3.5 w-3.5" />
                  <span className="max-w-xs truncate">{testResult.error}</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Sync, Prompt Cache & Budget Policies */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
        <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t("ltmPolicySection")}
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(
            [
              ["autoRecall", "ltmAutoRecallLabel", "ltmAutoRecallDesc"],
              ["autoRetain", "ltmAutoRetainLabel", "ltmAutoRetainDesc"],
              ["retainScheduledTurns", "ltmRetainScheduledLabel", "ltmRetainScheduledDesc"],
              ["mcpToolsEnabled", "ltmMcpToolsLabel", "ltmMcpToolsDesc"],
              ["injectMentalModels", "ltmMentalModelsLabel", "ltmMentalModelsDesc"],
            ] as const
          ).map(([field, labelKey, descKey]) => (
            <label
              key={field}
              className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 transition-colors hover:border-[var(--border-strong)]"
            >
              <input
                type="checkbox"
                checked={cfg[field]}
                onChange={(e) => patchLtm({ [field]: e.target.checked })}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border-strong)] accent-[var(--status-accent)]"
              />
              <div className="min-w-0">
                <div className="text-xs font-medium text-[var(--text-primary)]">{t(labelKey)}</div>
                <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">{t(descKey)}</div>
              </div>
            </label>
          ))}
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-3">
          <div>
            <label
              htmlFor="ltm-timeout"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              {t("ltmRecallTimeoutLabel")}
            </label>
            <input
              id="ltm-timeout"
              type="number"
              min={300}
              max={30000}
              step={500}
              value={timeoutDraft}
              onChange={(e) => setTimeoutDraft(e.target.value)}
              onBlur={commitTimeoutDraft}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  commitTimeoutDraft();
                }
              }}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label
              htmlFor="ltm-max-tokens"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              {t("ltmRecallMaxTokensLabel")}
            </label>
            <input
              id="ltm-max-tokens"
              type="number"
              min={256}
              max={8192}
              step={128}
              value={maxTokensDraft}
              onChange={(e) => setMaxTokensDraft(e.target.value)}
              onBlur={commitMaxTokensDraft}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  commitMaxTokensDraft();
                }
              }}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label
              htmlFor="ltm-budget"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              {t("ltmRecallBudgetLabel")}
            </label>
            <select
              id="ltm-budget"
              value={cfg.recallBudget}
              onChange={(e) => patchLtm({ recallBudget: e.target.value as LongTermMemoryBudget })}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="low">low</option>
              <option value="mid">mid</option>
              <option value="high">high</option>
            </select>
          </div>
        </div>
      </div>

      {/* Multi-Bot Space Manager */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <Bot className="h-3.5 w-3.5" />
              <span>{t("ltmBotsSection")}</span>
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
              {t("ltmBotsSubtitle")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <BotListPortabilityButtons bots={bots} onOpenImport={() => setImportModalOpen(true)} />
            <button
              type="button"
              onClick={() => openBotEditor("new")}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t("ltmAddBot")}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          {bots.map((bot) => {
            const effectiveBank = resolveBotBankId(bot, cfg.bankPrefix);
            return (
              <div
                key={bot.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {bot.name}
                    </span>
                    {bot.isDefault && (
                      <span className="rounded-full bg-[var(--status-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--status-accent)]">
                        {t("defaultLabel")}
                      </span>
                    )}
                    <span className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                      {effectiveBank}
                    </span>
                  </div>
                  {bot.description && (
                    <div className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]">
                      {bot.description}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={bot.memoryEnabled}
                      onChange={() => handleToggleBotMemory(bot)}
                      className="h-3.5 w-3.5 rounded accent-[var(--status-accent)]"
                    />
                    <span>{t("ltmMemorySwitch")}</span>
                  </label>
                  {cfg.enabled && cfg.baseUrl.trim() && bot.mission.trim() && (
                    <button
                      type="button"
                      disabled={syncingBotId === bot.id}
                      onClick={() => void handleSyncBotMission(bot)}
                      title={t("ltmSyncMissionTitle")}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>{t("ltmSyncMissionBtn")}</span>
                    </button>
                  )}
                  <BotCardExportButtons bot={bot} />
                  <button
                    type="button"
                    onClick={() => {
                      closeSettings();
                      openBotMemoryModal(bot.id);
                    }}
                    title={t("ltmOpenBotMemoryTitle", { name: bot.name })}
                    aria-label={t("ltmOpenBotMemoryTitle", { name: bot.name })}
                    className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Brain className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openBotEditor(bot)}
                    aria-label={t("edit")}
                    className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  {!bot.isDefault && bot.id !== DEFAULT_MEMORY_BOT_ID && (
                    <button
                      type="button"
                      onClick={() => handleDeleteBot(bot)}
                      aria-label={t("delete")}
                      className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Inline Bot Editor */}
        {editingBot && (
          <div className="mt-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3.5">
            <div className="mb-3 text-xs font-semibold text-[var(--text-primary)]">
              {editingBot === "new" ? t("ltmNewBotTitle") : t("ltmEditBotTitle")}
            </div>

            {/* 5 Preset Persona Templates */}
            <div className="mb-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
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
                      onClick={() => handleApplyPersonaTemplate(tpl)}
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
                  htmlFor="ltm-bot-name"
                  className="mb-1 block text-[11px] text-[var(--text-secondary)]"
                >
                  {t("ltmBotNameLabel")}
                </label>
                <input
                  id="ltm-bot-name"
                  type="text"
                  value={botName}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setBotName(nextName);
                    setSelectedTemplateId(null);
                    syncBotLocalAutoDraft(nextName, botDesc);
                  }}
                  placeholder={t("ltmBotNamePlaceholder")}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label
                  htmlFor="ltm-bot-bank"
                  className="mb-1 block text-[11px] text-[var(--text-secondary)]"
                >
                  {t("ltmBotBankLabel")}
                </label>
                <input
                  id="ltm-bot-bank"
                  type="text"
                  value={botBankId}
                  onChange={(e) => setBotBankId(e.target.value)}
                  placeholder={t("ltmBotBankPlaceholder")}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                />
              </div>
            </div>
            <div className="mt-2.5">
              <label
                htmlFor="ltm-bot-desc"
                className="mb-1 block text-[11px] text-[var(--text-secondary)]"
              >
                {t("ltmBotDescLabel")}
              </label>
              <input
                id="ltm-bot-desc"
                type="text"
                value={botDesc}
                onChange={(e) => {
                  const nextDesc = e.target.value;
                  setBotDesc(nextDesc);
                  syncBotLocalAutoDraft(botName, nextDesc);
                }}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>
            <div className="mt-2.5">
              <div className="mb-1 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="ltm-bot-prompt"
                    className="text-[11px] text-[var(--text-secondary)]"
                  >
                    {t("ltmBotPromptLabel")}
                  </label>
                  {botAutoFilled ? (
                    <span className="rounded-full border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-1.5 py-px text-[10px] font-medium text-[var(--status-accent)]">
                      {t("ltmBotAutoFilledBadge")}
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  disabled={!botName.trim() || generatingBotDraft}
                  onClick={() => void handleGenerateBotDraft()}
                  title={!botName.trim() ? t("ltmBotAiGenerateNeedName") : t("ltmBotAiGenerateBtn")}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--status-accent)] transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {generatingBotDraft ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Wand2 className="h-3 w-3" />
                  )}
                  <span>
                    {generatingBotDraft ? t("ltmBotAiGeneratingBtn") : t("ltmBotAiGenerateBtn")}
                  </span>
                </button>
              </div>
              <textarea
                id="ltm-bot-prompt"
                rows={4}
                value={botPrompt}
                onChange={(e) => {
                  botPromptTouchedRef.current = true;
                  setBotAutoFilled(false);
                  setBotPrompt(e.target.value);
                }}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>
            <div className="mt-2.5">
              <label
                htmlFor="ltm-bot-mission"
                className="mb-1 block text-[11px] text-[var(--text-secondary)]"
              >
                {t("ltmBotMissionLabel")}
              </label>
              <textarea
                id="ltm-bot-mission"
                rows={2}
                value={botMission}
                onChange={(e) => {
                  botMissionTouchedRef.current = true;
                  setBotMission(e.target.value);
                }}
                placeholder={t("ltmBotMissionPlaceholder")}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>
            <div className="mt-2.5">
              <label
                htmlFor="ltm-bot-starters"
                className="mb-1 block text-[11px] text-[var(--text-secondary)]"
              >
                {t("ltmBotStarterPromptsLabel")}
              </label>
              <textarea
                id="ltm-bot-starters"
                rows={3}
                value={botStarterPromptsDraft}
                onChange={(e) => {
                  botStartersTouchedRef.current = true;
                  setBotStarterPromptsDraft(e.target.value);
                }}
                placeholder={t("ltmBotStarterPromptsPlaceholder")}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>

            {/* Disposition Quick Presets */}
            <div className="mt-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {t("ltmDispositionTitle")}
                </span>
                <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                  {botDisposition.skepticism}/{botDisposition.literalism}/{botDisposition.empathy}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {MEMORY_BOT_DISPOSITION_PRESETS.map((preset) => {
                  const copy = isZh ? preset.zh : preset.en;
                  const isActive =
                    botDisposition.skepticism === preset.disposition.skepticism &&
                    botDisposition.literalism === preset.disposition.literalism &&
                    botDisposition.empathy === preset.disposition.empathy;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={isActive}
                      title={`${copy.desc} (${preset.disposition.skepticism}/${preset.disposition.literalism}/${preset.disposition.empathy})`}
                      onClick={() => {
                        botDispTouchedRef.current = true;
                        setBotDisposition({ ...preset.disposition });
                      }}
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

            <div className="mt-2.5">
              <BotCapabilitiesFields
                idPrefix="ltm-bot"
                backendId={botBackendId}
                onBackendIdChange={setBotBackendId}
                modelId={botModelId}
                onModelIdChange={setBotModelId}
                enabledMcpServers={botEnabledMcpServers}
                onEnabledMcpServersChange={setBotEnabledMcpServers}
                enabledSkills={botEnabledSkills}
                onEnabledSkillsChange={setBotEnabledSkills}
                security={botSecurity}
                onSecurityChange={setBotSecurity}
              />
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-4">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={botMemoryEnabled}
                    onChange={(e) => setBotMemoryEnabled(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[var(--status-accent)]"
                  />
                  <span>{t("ltmBotEnableMemory")}</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={botPinned}
                    onChange={(e) => setBotPinned(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[var(--status-accent)]"
                  />
                  <span>{t("ltmBotPinSidebar")}</span>
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingBot(null)}
                  className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={!botName.trim()}
                  onClick={handleSaveBot}
                  className="rounded-lg bg-[var(--bg-active)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  {t("save")}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <RemoteA2aAgentsCard />
      <BotImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onImportBots={handleImportBots}
      />
    </div>
  );
}
