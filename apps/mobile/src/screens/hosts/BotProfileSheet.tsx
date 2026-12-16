import {
  type BotSandboxPolicy,
  buildAutoBotDraft,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_DISPOSITION,
  DEFAULT_MEMORY_BOT_ID,
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotDisposition,
  type MemoryBotProfile,
  type PermissionMode,
  type PortableBotCard,
  parseStarterPromptsDraft,
  previewBotBankId,
  resolveBotBankId,
} from "@agy-desktop/shared";
import { Bot, Check, Loader2, Sparkles, Trash2, Wand2, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { showToast } from "../../components/ToastHost.tsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import { BotPortabilityBar } from "./BotPortabilityBar.tsx";
import { BotRuntimeSection, parseCsvAllowlist } from "./BotRuntimeSection.tsx";
import {
  type BotPersonaTemplate,
  MOBILE_BOT_PERSONA_TEMPLATES,
  MOBILE_DISPOSITION_PRESETS,
  makeMobileBotId,
} from "./botTemplates.ts";

export interface BotProfileSheetProps {
  target: MemoryBotProfile | "new";
  onClose: () => void;
  onSaved?: (bot: MemoryBotProfile) => void;
}

const DISPOSITION_SLIDERS: ReadonlyArray<{
  key: keyof MemoryBotDisposition;
  label: string;
  low: string;
  high: string;
}> = [
  { key: "skepticism", label: "质疑度", low: "宽容采信", high: "严谨求证" },
  { key: "literalism", label: "字面严谨", low: "灵活引申", high: "紧扣字面" },
  { key: "empathy", label: "共情度", low: "冷静客观", high: "温和体贴" },
];

export default function BotProfileSheet({ target, onClose, onSaved }: BotProfileSheetProps) {
  const ltmConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const updateLongTermMemoryConfig = useMobileStore((s) => s.updateLongTermMemoryConfig);
  const syncLongTermMemoryBankProfile = useMobileStore((s) => s.syncLongTermMemoryBankProfile);
  const generateLongTermMemoryBotDraft = useMobileStore((s) => s.generateLongTermMemoryBotDraft);

  const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
  const prefix = cfg.bankPrefix || "agy";
  const isNew = target === "new";
  const editingBot = isNew ? null : target;
  const canDelete = Boolean(
    editingBot && !editingBot.isDefault && editingBot.id !== DEFAULT_MEMORY_BOT_ID,
  );
  const remoteReady = Boolean(cfg.enabled && cfg.baseUrl.trim().length > 0);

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
  const [backendId, setBackendId] = useState("");
  const [modelId, setModelId] = useState("");
  const [skillsDraft, setSkillsDraft] = useState("");
  const [mcpDraft, setMcpDraft] = useState("");
  const [maxPermissionMode, setMaxPermissionMode] = useState<PermissionMode | null>(null);
  const [sandboxPolicy, setSandboxPolicy] = useState<BotSandboxPolicy>("inherit");
  const [allowBuiltinMcp, setAllowBuiltinMcp] = useState(true);
  const [pinnedNotesDraft, setPinnedNotesDraft] = useState("");
  const [knowledgePathsDraft, setKnowledgePathsDraft] = useState("");
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [syncingBank, setSyncingBank] = useState(false);
  const [generatingDraft, setGeneratingDraft] = useState(false);
  const [autoFilled, setAutoFilled] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [createdBot, setCreatedBot] = useState<MemoryBotProfile | null>(null);

  const promptTouchedRef = useRef(false);
  const missionTouchedRef = useRef(false);
  const startersTouchedRef = useRef(false);
  const dispTouchedRef = useRef(false);
  const genSeqRef = useRef(0);

  const activeBot = editingBot ?? createdBot;

  useEffect(() => {
    genSeqRef.current += 1;
    setGeneratingDraft(false);
    setAutoFilled(false);
    setConfirmDelete(false);
    setActiveTemplateId(null);
    setCreatedBot(null);
    if (isNew) {
      setName("");
      setBankId("");
      setDescription("");
      setSystemPrompt("");
      setMission("");
      setStarterPromptsDraft("");
      setDisposition({ ...DEFAULT_MEMORY_BOT_DISPOSITION });
      setMemoryEnabled(true);
      setPinned(false);
      setBackendId("");
      setModelId("");
      setSkillsDraft("");
      setMcpDraft("");
      setMaxPermissionMode(null);
      setSandboxPolicy("inherit");
      setAllowBuiltinMcp(true);
      setPinnedNotesDraft("");
      setKnowledgePathsDraft("");
      promptTouchedRef.current = false;
      missionTouchedRef.current = false;
      startersTouchedRef.current = false;
      dispTouchedRef.current = false;
    } else if (editingBot) {
      setName(editingBot.name);
      setBankId(editingBot.bankId);
      setDescription(editingBot.description);
      setSystemPrompt(editingBot.systemPrompt);
      setMission(editingBot.mission);
      setStarterPromptsDraft((editingBot.starterPrompts ?? []).join("\n"));
      setDisposition({
        skepticism: editingBot.disposition?.skepticism ?? DEFAULT_MEMORY_BOT_DISPOSITION.skepticism,
        literalism: editingBot.disposition?.literalism ?? DEFAULT_MEMORY_BOT_DISPOSITION.literalism,
        empathy: editingBot.disposition?.empathy ?? DEFAULT_MEMORY_BOT_DISPOSITION.empathy,
      });
      setMemoryEnabled(editingBot.memoryEnabled);
      setPinned(editingBot.pinned);
      setBackendId(editingBot.backendId ?? "");
      setModelId(editingBot.modelId ?? "");
      setSkillsDraft((editingBot.enabledSkills ?? []).join(", "));
      setMcpDraft((editingBot.enabledMcpServers ?? []).join(", "));
      setMaxPermissionMode(editingBot.maxPermissionMode ?? null);
      setSandboxPolicy(editingBot.sandboxPolicy ?? "inherit");
      setAllowBuiltinMcp(editingBot.allowBuiltinMcp ?? true);
      setPinnedNotesDraft((editingBot.pinnedNotes ?? []).join("\n"));
      setKnowledgePathsDraft((editingBot.knowledgePaths ?? []).join("\n"));
      promptTouchedRef.current = true;
      missionTouchedRef.current = true;
      startersTouchedRef.current = true;
      dispTouchedRef.current = true;
    }
  }, [isNew, editingBot]);

  useEscapeToClose(true, onClose);

  const previewBankId = activeBot
    ? resolveBotBankId({ id: activeBot.id, bankId: bankId.trim() }, prefix)
    : previewBotBankId(name, bankId, prefix);

  const syncLocalAutoDraft = (nextName: string, nextDesc: string) => {
    if (!isNew || createdBot) return;
    const trimmed = nextName.trim();
    if (!trimmed) {
      if (!promptTouchedRef.current) setSystemPrompt("");
      if (!missionTouchedRef.current) setMission("");
      if (!startersTouchedRef.current) setStarterPromptsDraft("");
      if (!dispTouchedRef.current) setDisposition({ ...DEFAULT_MEMORY_BOT_DISPOSITION });
      setAutoFilled(false);
      return;
    }
    if (
      promptTouchedRef.current &&
      missionTouchedRef.current &&
      startersTouchedRef.current &&
      dispTouchedRef.current
    ) {
      return;
    }
    const draft = buildAutoBotDraft({
      name: trimmed,
      description: nextDesc,
      locale: "zh-CN",
    });
    if (!promptTouchedRef.current) setSystemPrompt(draft.systemPrompt);
    if (!missionTouchedRef.current) setMission(draft.mission);
    if (!startersTouchedRef.current) setStarterPromptsDraft(draft.starterPrompts.join("\n"));
    if (!dispTouchedRef.current) setDisposition({ ...draft.disposition });
    setAutoFilled(true);
  };

  const handleApplyPersonaTemplate = (tpl: BotPersonaTemplate) => {
    setActiveTemplateId(tpl.id);
    if (isNew || !name.trim()) {
      setName(tpl.name);
    }
    setDescription(tpl.description);
    setSystemPrompt(tpl.systemPrompt);
    setMission(tpl.mission);
    setStarterPromptsDraft(tpl.starterPrompts.join("\n"));
    setDisposition({ ...tpl.disposition });
    promptTouchedRef.current = true;
    missionTouchedRef.current = true;
    startersTouchedRef.current = true;
    dispTouchedRef.current = true;
    setAutoFilled(false);
    showToast(`已套用「${tpl.label}」模板，可继续微调后保存`, "default");
  };

  const handleImportPortableCard = (card: PortableBotCard) => {
    setActiveTemplateId(null);
    setName(card.name);
    setDescription(card.description);
    setSystemPrompt(card.systemPrompt);
    setMission(card.mission);
    setStarterPromptsDraft(card.starterPrompts.join("\n"));
    setDisposition({ ...card.disposition });
    setSkillsDraft((card.enabledSkills ?? []).join(", "));
    setMcpDraft((card.enabledMcpServers ?? []).join(", "));
    setPinnedNotesDraft((card.pinnedNotes ?? []).join("\n"));
    setMemoryEnabled(card.memoryEnabled ?? true);
    promptTouchedRef.current = true;
    missionTouchedRef.current = true;
    startersTouchedRef.current = true;
    dispTouchedRef.current = true;
    setAutoFilled(false);
    showToast(`已导入「${card.name}」，请核对提示词与权限后保存`, "success");
  };

  const draftBotForExport = useMemo<MemoryBotProfile | null>(() => {
    if (isNew || !editingBot) return null;
    return {
      ...editingBot,
      name: name.trim(),
      description: description.trim(),
      systemPrompt: systemPrompt.trim(),
      mission: mission.trim(),
      starterPrompts: parseStarterPromptsDraft(starterPromptsDraft),
      disposition: { ...disposition },
      memoryEnabled,
      bankId: bankId.trim(),
      backendId: backendId.trim() || null,
      modelId: modelId.trim() || null,
      enabledSkills: parseCsvAllowlist(skillsDraft),
      enabledMcpServers: parseCsvAllowlist(mcpDraft),
      pinned,
    };
  }, [
    isNew,
    editingBot,
    name,
    description,
    systemPrompt,
    mission,
    starterPromptsDraft,
    disposition,
    memoryEnabled,
    bankId,
    backendId,
    modelId,
    skillsDraft,
    mcpDraft,
    pinned,
  ]);

  const handleAiGenerateDraft = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      showToast("请先输入 Bot 名称", "warn");
      return;
    }
    if (generatingDraft) return;
    if (!allowRemoteFullAccess) {
      const local = buildAutoBotDraft({
        name: trimmedName,
        description: description.trim(),
        locale: "zh-CN",
      });
      if (!description.trim()) setDescription(local.description);
      setSystemPrompt(local.systemPrompt);
      setMission(local.mission);
      setStarterPromptsDraft(local.starterPrompts.join("\n"));
      setDisposition({ ...local.disposition });
      promptTouchedRef.current = true;
      missionTouchedRef.current = true;
      startersTouchedRef.current = true;
      dispTouchedRef.current = true;
      setAutoFilled(true);
      showToast(`已按角色智能填充「${trimmedName}」提示词（只读模式）`, "default");
      return;
    }
    const seq = ++genSeqRef.current;
    setGeneratingDraft(true);
    try {
      const res = await generateLongTermMemoryBotDraft({
        name: trimmedName,
        description: description.trim() || undefined,
        locale: "zh-CN",
      });
      if (seq !== genSeqRef.current) return;
      if (!description.trim() && res.description) setDescription(res.description);
      setSystemPrompt(res.systemPrompt);
      setMission(res.mission);
      setStarterPromptsDraft(res.starterPrompts.join("\n"));
      setDisposition({ ...res.disposition });
      promptTouchedRef.current = true;
      missionTouchedRef.current = true;
      startersTouchedRef.current = true;
      dispTouchedRef.current = true;
      setAutoFilled(true);
      showToast(
        res.source === "ai"
          ? `AI 已生成「${trimmedName}」专属提示词与开场白`
          : `已按角色智能填充「${trimmedName}」提示词（AI 暂不可用）`,
        res.source === "ai" ? "success" : "default",
      );
    } catch {
      if (seq !== genSeqRef.current) return;
      const fallback = buildAutoBotDraft({
        name: trimmedName,
        description: description.trim(),
        locale: "zh-CN",
      });
      if (!description.trim()) setDescription(fallback.description);
      setSystemPrompt(fallback.systemPrompt);
      setMission(fallback.mission);
      setStarterPromptsDraft(fallback.starterPrompts.join("\n"));
      setDisposition({ ...fallback.disposition });
      setAutoFilled(true);
      showToast(`已按角色智能填充「${trimmedName}」提示词（AI 暂不可用）`, "default");
    } finally {
      if (seq === genSeqRef.current) {
        setGeneratingDraft(false);
      }
    }
  };

  const handleDispositionSlider = (key: keyof MemoryBotDisposition, raw: number) => {
    dispTouchedRef.current = true;
    const val = Math.max(1, Math.min(5, Math.round(raw)));
    setDisposition((prev) => ({ ...prev, [key]: val }));
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
    }
  };

  const persistBotDraft = async (): Promise<MemoryBotProfile | null> => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return null;
    }
    const trimmedName = name.trim();
    if (!trimmedName) {
      showToast("请先填写 Bot 名称", "warn");
      return null;
    }

    const now = Date.now();
    const latestCfg =
      useMobileStore.getState().longTermMemoryConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    const existing = latestCfg.bots.length > 0 ? latestCfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];
    let savedBot: MemoryBotProfile;
    let nextBots: MemoryBotProfile[];

    if (!activeBot) {
      const fallbackDraft = buildAutoBotDraft({
        name: trimmedName,
        description: description.trim(),
        locale: "zh-CN",
      });
      const parsedStarters = parseStarterPromptsDraft(starterPromptsDraft);
      const resolvedBackendId = backendId.trim() || null;
      const resolvedModelId = modelId.trim() || null;
      const resolvedSkills = parseCsvAllowlist(skillsDraft);
      const resolvedMcp = parseCsvAllowlist(mcpDraft);
      const resolvedPinnedNotes = pinnedNotesDraft
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12);
      const resolvedKnowledgePaths = knowledgePathsDraft
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 16);
      savedBot = {
        id: makeMobileBotId(trimmedName),
        name: trimmedName,
        description: description.trim() || fallbackDraft.description,
        avatar: "bot",
        systemPrompt: systemPrompt.trim() || fallbackDraft.systemPrompt,
        mission: mission.trim() || fallbackDraft.mission,
        starterPrompts: parsedStarters.length > 0 ? parsedStarters : fallbackDraft.starterPrompts,
        disposition: { ...disposition },
        memoryEnabled,
        bankId: bankId.trim(),
        backendId: resolvedBackendId,
        modelId: resolvedModelId,
        enabledSkills: resolvedSkills,
        enabledMcpServers: resolvedMcp,
        maxPermissionMode,
        allowBuiltinMcp,
        sandboxPolicy,
        pinnedNotes: resolvedPinnedNotes,
        knowledgePaths: resolvedKnowledgePaths,
        roleTitle: "",
        reportsToBotId: null,
        monthlyBudgetUsd: null,
        paused: false,
        pinned,
        isDefault: false,
        createdAt: now,
        updatedAt: now,
      };
      nextBots = [...existing, savedBot];
    } else {
      const resolvedBackendId = backendId.trim() || null;
      const resolvedModelId = modelId.trim() || null;
      const resolvedSkills = parseCsvAllowlist(skillsDraft);
      const resolvedMcp = parseCsvAllowlist(mcpDraft);
      const resolvedPinnedNotes = pinnedNotesDraft
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12);
      const resolvedKnowledgePaths = knowledgePathsDraft
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 16);
      savedBot = {
        ...activeBot,
        name: trimmedName,
        description: description.trim(),
        systemPrompt: systemPrompt.trim(),
        mission: mission.trim(),
        starterPrompts: parseStarterPromptsDraft(starterPromptsDraft),
        disposition: { ...disposition },
        memoryEnabled,
        bankId: bankId.trim(),
        backendId: resolvedBackendId,
        modelId: resolvedModelId,
        enabledSkills: resolvedSkills,
        enabledMcpServers: resolvedMcp,
        maxPermissionMode,
        allowBuiltinMcp,
        sandboxPolicy,
        pinnedNotes: resolvedPinnedNotes,
        knowledgePaths: resolvedKnowledgePaths,
        pinned,
        updatedAt: now,
      };
      const found = existing.some((b) => b.id === activeBot.id);
      nextBots = found
        ? existing.map((b) => (b.id === activeBot.id ? savedBot : b))
        : [...existing, savedBot];
    }

    await updateLongTermMemoryConfig({ bots: nextBots });
    if (isNew) {
      setCreatedBot(savedBot);
    }
    return savedBot;
  };

  const handleSave = async () => {
    setSaving(true);
    const creatingFirstTime = isNew && !createdBot;
    try {
      const saved = await persistBotDraft();
      if (!saved) return;
      showToast(
        creatingFirstTime ? `已创建 Bot「${saved.name}」` : `已保存「${saved.name}」人设`,
        "success",
      );
      onSaved?.(saved);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSyncBankProfile = async () => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    setSyncingBank(true);
    try {
      const saved = await persistBotDraft();
      if (!saved) return;
      const resolvedBank = resolveBotBankId(saved, prefix);
      const res = await syncLongTermMemoryBankProfile({
        bankId: resolvedBank,
        mission: saved.mission,
        disposition: saved.disposition,
      });
      if (res.ok) {
        showToast(`已同步 Mission 与性格至远端 Bank：${resolvedBank}`, "success");
      } else {
        showToast(res.error || "同步失败，请检查 Hindsight 连接", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSyncingBank(false);
    }
  };

  const handleDelete = async () => {
    if (!editingBot || !canDelete) return;
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      const latestCfg =
        useMobileStore.getState().longTermMemoryConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
      const remaining = latestCfg.bots.filter((b) => b.id !== editingBot.id);
      await updateLongTermMemoryConfig({
        bots: remaining.length > 0 ? remaining : [DEFAULT_MEMORY_BOT_PROFILE],
      });
      showToast(`已删除 Bot「${editingBot.name}」`, "default");
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const sheet = (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭 Bot 人设编辑面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isNew ? "新建 Bot 助理" : `编辑 Bot · ${editingBot?.name ?? ""}`}
        className="relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[var(--border-subtle)]" />

        {/* Header */}
        <div className="hairline-b flex shrink-0 items-start justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <Bot className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-[15.5px] font-bold text-[var(--text-primary)]">
                {isNew ? "新建 Bot 助理" : `编辑 Bot · ${editingBot?.name ?? ""}`}
              </div>
              <div className="truncate text-[11.5px] text-[var(--text-muted)]">
                套用人设模板或自定义提示词、Mission 与性格权重
              </div>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Edit-mode Portable Export Bar */}
        {draftBotForExport ? (
          <div className="hairline-b shrink-0 bg-[var(--bg-surface)] px-4 py-2.5">
            <BotPortabilityBar mode="edit" bot={draftBotForExport} />
          </div>
        ) : null}

        {/* Scrollable Form Body */}
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-3.5">
          {/* Quick Persona Templates */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                <span>一键套用人设模板</span>
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">点击填充，可随时微调</span>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {MOBILE_BOT_PERSONA_TEMPLATES.map((tpl) => {
                const selected = activeTemplateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleApplyPersonaTemplate(tpl)}
                    className={`flex min-w-[144px] shrink-0 flex-col items-start gap-1 rounded-[14px] border px-3 py-2.5 text-left transition-colors enabled:active:scale-[0.96] ${
                      selected
                        ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                        {tpl.label}
                      </span>
                      {selected ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                      ) : null}
                    </div>
                    <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--text-secondary)]">
                      {tpl.badge}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* New-mode Portable Import Bar */}
          {isNew ? <BotPortabilityBar mode="new" onImportCard={handleImportPortableCard} /> : null}

          {/* Identity Fields */}
          <section className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="mobile-bot-name"
                  className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  Bot 名称
                </label>
                <input
                  id="mobile-bot-name"
                  type="text"
                  value={name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setName(nextName);
                    setActiveTemplateId(null);
                    syncLocalAutoDraft(nextName, description);
                  }}
                  onKeyDown={handleInputKeyDown}
                  placeholder="例如：技术架构师 / 雅思口语考官"
                  className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] focus:bg-[var(--bg-surface)]"
                />
              </div>

              <div>
                <label
                  htmlFor="mobile-bot-bank"
                  className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  自定义 Bank ID（可选）
                </label>
                <input
                  id="mobile-bot-bank"
                  type="text"
                  value={bankId}
                  onChange={(e) => setBankId(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={`留空默认 ${prefix}-bot-...`}
                  className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 font-mono text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] focus:bg-[var(--bg-surface)]"
                />
                <div className="mt-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                  生效库名：{bankId.trim() ? previewBankId : `${previewBankId}（自动）`}
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="mobile-bot-desc"
                className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]"
              >
                简介说明
              </label>
              <input
                id="mobile-bot-desc"
                type="text"
                value={description}
                onChange={(e) => {
                  const nextDesc = e.target.value;
                  setDescription(nextDesc);
                  syncLocalAutoDraft(name, nextDesc);
                }}
                onKeyDown={handleInputKeyDown}
                placeholder="一句话概括该 Bot 的角色定位与擅长场景"
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] focus:bg-[var(--bg-surface)]"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <label
                    htmlFor="mobile-bot-prompt"
                    className="truncate text-[12px] font-medium text-[var(--text-secondary)]"
                  >
                    人设系统提示词
                  </label>
                  {autoFilled ? (
                    <span className="shrink-0 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-brand-text)]">
                      已自动填充
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  disabled={!name.trim() || generatingDraft}
                  onClick={() => void handleAiGenerateDraft()}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-3 py-1 text-[12px] font-medium text-[var(--accent-brand-text)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                >
                  {generatingDraft ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  <span>{generatingDraft ? "生成中…" : "AI 生成"}</span>
                </button>
              </div>
              <textarea
                id="mobile-bot-prompt"
                rows={4}
                value={systemPrompt}
                onChange={(e) => {
                  promptTouchedRef.current = true;
                  setAutoFilled(false);
                  setSystemPrompt(e.target.value);
                }}
                placeholder="输入 Bot 名称后将自动生成提示词，也可随时手动微调…"
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[16px] leading-relaxed text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] focus:bg-[var(--bg-surface)]"
              />
            </div>

            <div>
              <label
                htmlFor="mobile-bot-mission"
                className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]"
              >
                Hindsight Bank Mission（记忆与反思目标）
              </label>
              <textarea
                id="mobile-bot-mission"
                rows={3}
                value={mission}
                onChange={(e) => {
                  missionTouchedRef.current = true;
                  setMission(e.target.value);
                }}
                placeholder="描述该 Bot 应长期沉淀哪些事实、习惯或决策，供 Hindsight Reflect 聚焦…"
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[16px] leading-relaxed text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] focus:bg-[var(--bg-surface)]"
              />
            </div>

            <div>
              <label
                htmlFor="mobile-bot-starters"
                className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]"
              >
                自定义开场白（可选，每行一条，最多 6 条）
              </label>
              <textarea
                id="mobile-bot-starters"
                rows={3}
                value={starterPromptsDraft}
                onChange={(e) => {
                  startersTouchedRef.current = true;
                  setStarterPromptsDraft(e.target.value);
                }}
                placeholder={
                  "留空将按角色自动推荐开场白，例如：\n帮我评审一段架构方案的风险\n总结你记住的我的偏好与习惯"
                }
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[16px] leading-relaxed text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] focus:bg-[var(--bg-surface)]"
              />
            </div>
          </section>

          {/* Disposition Presets & Sliders */}
          <section className="space-y-2.5 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                性格特征（Disposition）
              </span>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {disposition.skepticism}/{disposition.literalism}/{disposition.empathy}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {MOBILE_DISPOSITION_PRESETS.map((preset) => {
                const isActive =
                  disposition.skepticism === preset.disposition.skepticism &&
                  disposition.literalism === preset.disposition.literalism &&
                  disposition.empathy === preset.disposition.empathy;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isActive}
                    title={preset.desc}
                    onClick={() => {
                      dispTouchedRef.current = true;
                      setDisposition({ ...preset.disposition });
                    }}
                    className={`min-h-[34px] rounded-full border px-3 text-[11.5px] font-medium transition-colors enabled:active:scale-[0.96] ${
                      isActive
                        ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="space-y-2">
              {DISPOSITION_SLIDERS.map(({ key, label, low, high }) => {
                const value = disposition[key];
                const sliderId = `mobile-bot-disp-${key}`;
                return (
                  <div
                    key={key}
                    className="rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label
                        htmlFor={sliderId}
                        className="text-[12px] font-medium text-[var(--text-primary)]"
                      >
                        {label}
                      </label>
                      <span className="font-mono text-[11.5px] font-semibold tabular-nums text-[var(--accent-brand)]">
                        {value}/5
                      </span>
                    </div>
                    <input
                      id={sliderId}
                      type="range"
                      min={1}
                      max={5}
                      step={1}
                      value={value}
                      onChange={(e) => handleDispositionSlider(key, Number(e.target.value))}
                      className="h-2 w-full cursor-pointer accent-[var(--accent-brand)]"
                    />
                    <div className="mt-1 flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
                      <span>{low}</span>
                      <span>{high}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Dedicated Engine, Model & Tool Scope */}
          <BotRuntimeSection
            backendId={backendId}
            modelId={modelId}
            skillsDraft={skillsDraft}
            mcpDraft={mcpDraft}
            maxPermissionMode={maxPermissionMode}
            sandboxPolicy={sandboxPolicy}
            allowBuiltinMcp={allowBuiltinMcp}
            pinnedNotesDraft={pinnedNotesDraft}
            knowledgePathsDraft={knowledgePathsDraft}
            onChangeBackendId={setBackendId}
            onChangeModelId={setModelId}
            onChangeSkillsDraft={setSkillsDraft}
            onChangeMcpDraft={setMcpDraft}
            onChangeMaxPermissionMode={setMaxPermissionMode}
            onChangeSandboxPolicy={setSandboxPolicy}
            onChangeAllowBuiltinMcp={setAllowBuiltinMcp}
            onChangePinnedNotesDraft={setPinnedNotesDraft}
            onChangeKnowledgePathsDraft={setKnowledgePathsDraft}
            onInputKeyDown={handleInputKeyDown}
          />

          {/* Switches */}
          <section className="space-y-2">
            <button
              type="button"
              aria-pressed={memoryEnabled}
              onClick={() => setMemoryEnabled((v) => !v)}
              className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-left transition-colors enabled:active:scale-[0.98]"
            >
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  开启此 Bot 长期记忆
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  在全局开关开启时读写该 Bot 独立 Hindsight Bank
                </div>
              </div>
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  memoryEnabled
                    ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                    : "bg-[var(--bg-active)] text-[var(--text-muted)]"
                }`}
              >
                {memoryEnabled ? "已开启" : "已关闭"}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={pinned}
              onClick={() => setPinned((v) => !v)}
              className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-left transition-colors enabled:active:scale-[0.98]"
            >
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  在侧边栏 Bots 区置顶
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  优先排在抽屉 Bots 列表前排，方便一键切入
                </div>
              </div>
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  pinned
                    ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                    : "bg-[var(--bg-active)] text-[var(--text-muted)]"
                }`}
              >
                {pinned ? "已置顶" : "普通"}
              </span>
            </button>
          </section>
        </div>

        {/* Footer Action Bar */}
        <div className="safe-pb hairline-t flex shrink-0 items-center justify-between gap-2 bg-[var(--bg-surface)] px-4 py-3">
          <div className="flex items-center gap-1.5">
            {remoteReady ? (
              <button
                type="button"
                disabled={saving || syncingBank || !name.trim() || !allowRemoteFullAccess}
                onClick={() => void handleSyncBankProfile()}
                className="inline-flex h-10 items-center gap-1.5 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
              >
                {syncingBank ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                )}
                <span>同步远端</span>
              </button>
            ) : null}

            {canDelete ? (
              <button
                type="button"
                disabled={saving || !allowRemoteFullAccess}
                onClick={() => void handleDelete()}
                aria-label={confirmDelete ? "再次点击确认删除此 Bot" : "删除此 Bot"}
                className={`inline-flex h-10 items-center gap-1 rounded-[11px] border px-3 text-[12px] font-semibold transition-colors enabled:active:scale-[0.96] disabled:opacity-45 ${
                  confirmDelete
                    ? "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{confirmDelete ? "确认删除" : "删除"}</span>
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 items-center justify-center rounded-[11px] px-3.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving || !name.trim() || !allowRemoteFullAccess}
              onClick={() => void handleSave()}
              className="inline-flex h-10 min-w-[76px] items-center justify-center gap-1.5 rounded-[11px] bg-[var(--accent-cta-bg)] px-4 text-[13px] font-semibold text-[var(--accent-cta-fg)] transition-opacity enabled:active:scale-[0.96] disabled:opacity-45"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>保存</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(sheet, document.body);
  }
  return sheet;
}
