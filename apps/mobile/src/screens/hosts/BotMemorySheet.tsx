import {
  buildPinnedMemoryDraftFromL2,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  type LongTermMemoryBankHealth,
  type LongTermMemoryBudget,
  type LongTermMemoryMentalModel,
  type LongTermMemoryRecallItem,
  type LongTermMemoryReflectResult,
  type MemoryBotProfile,
  normalizePinnedMemoryText,
  type Project,
  resolveBotBankId,
  resolveProjectBankId,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  Lock,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { showToast } from "../../components/ToastHost.tsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";

export type BotMemorySheetProps =
  | { bot: MemoryBotProfile; project?: never; onClose: () => void }
  | { project: Project; bot?: never; onClose: () => void };

export default function BotMemorySheet(props: BotMemorySheetProps) {
  const { onClose } = props;
  const bot = "bot" in props ? props.bot : undefined;
  const projectProp = "project" in props ? props.project : undefined;

  const ltmConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const projects = useMobileStore((s) => s.projects);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const updateProjectMemorySettings = useMobileStore((s) => s.updateProjectMemorySettings);
  const listLongTermMemories = useMobileStore((s) => s.listLongTermMemories);
  const recallLongTermMemories = useMobileStore((s) => s.recallLongTermMemories);
  const reflectLongTermMemory = useMobileStore((s) => s.reflectLongTermMemory);
  const retainLongTermMemory = useMobileStore((s) => s.retainLongTermMemory);
  const invalidateLongTermMemory = useMobileStore((s) => s.invalidateLongTermMemory);
  const listLongTermMentalModels = useMobileStore((s) => s.listLongTermMentalModels);
  const refreshLongTermMentalModel = useMobileStore((s) => s.refreshLongTermMentalModel);
  const listProjectMemories = useMobileStore((s) => s.listProjectMemories);
  const createProjectMemory = useMobileStore((s) => s.createProjectMemory);
  const getLongTermMemoryBankHealth = useMobileStore((s) => s.getLongTermMemoryBankHealth);

  const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
  const prefix = cfg.bankPrefix || "agy";
  const liveProject = projectProp
    ? (projects.find((p) => p.id === projectProp.id) ?? projectProp)
    : null;
  const scope: "bot" | "project" = liveProject ? "project" : "bot";
  const entityName = liveProject ? liveProject.name : (bot?.name ?? "Bot");
  const entityId = liveProject ? liveProject.id : (bot?.id ?? "default");
  const bankId = liveProject
    ? resolveProjectBankId(liveProject, prefix)
    : resolveBotBankId(bot ?? { id: "default", bankId: "" }, prefix);
  const memoryEnabled = liveProject
    ? Boolean(liveProject.longTermMemoryEnabled)
    : Boolean(bot?.memoryEnabled);
  const globalReady = Boolean(
    cfg.enabled && cfg.provider === "hindsight" && cfg.baseUrl.trim().length > 0,
  );
  const [updatingProjectSwitch, setUpdatingProjectSwitch] = useState(false);
  const [bankDraft, setBankDraft] = useState(() => liveProject?.longTermMemoryBankId ?? "");

  useEffect(() => {
    setBankDraft(liveProject?.longTermMemoryBankId ?? "");
  }, [liveProject?.longTermMemoryBankId]);

  const [tab, setTab] = useState<"memories" | "reflect" | "models">("memories");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"list" | "recall">("list");
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<LongTermMemoryRecallItem[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmInvalidateId, setConfirmInvalidateId] = useState<string | null>(null);
  const [invalidatingId, setInvalidatingId] = useState<string | null>(null);
  const [pinnedLocalContents, setPinnedLocalContents] = useState<Set<string>>(() => new Set());
  const [pinningKey, setPinningKey] = useState<string | null>(null);
  const [bankHealth, setBankHealth] = useState<LongTermMemoryBankHealth | null>(null);

  // Reflect tab state
  const [reflectQuery, setReflectQuery] = useState("");
  const [reflectBudget, setReflectBudget] = useState<LongTermMemoryBudget>(cfg.recallBudget);
  const [reflecting, setReflecting] = useState(false);
  const [reflectResult, setReflectResult] = useState<LongTermMemoryReflectResult | null>(null);
  const [evidenceExpanded, setEvidenceExpanded] = useState(false);

  // Manual retain drawer state
  const [addingNote, setAddingNote] = useState(false);
  const [noteContent, setNoteContent] = useState("");
  const [noteContext, setNoteContext] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  // Mental models state
  const [models, setModels] = useState<LongTermMemoryMentalModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [expandedModelIds, setExpandedModelIds] = useState<Record<string, boolean>>({});
  const [refreshingModelId, setRefreshingModelId] = useState<string | null>(null);

  const memoriesReqSeqRef = useRef(0);
  const modelsReqSeqRef = useRef(0);
  const reflectReqSeqRef = useRef(0);
  const prevBankIdRef = useRef(bankId);

  useEscapeToClose(true, onClose);

  // Reset transient query/results when switching target bankId
  useEffect(() => {
    if (prevBankIdRef.current === bankId) return;
    prevBankIdRef.current = bankId;
    memoriesReqSeqRef.current += 1;
    modelsReqSeqRef.current += 1;
    reflectReqSeqRef.current += 1;
    setQuery("");
    setMode("list");
    setItems([]);
    setTotalCount(null);
    setModels([]);
    setReflectResult(null);
    setErrorMsg(null);
    setConfirmInvalidateId(null);
    setLoading(false);
    setLoadingModels(false);
    setReflecting(false);
  }, [bankId]);

  const loadMemories = useCallback(
    async (searchText: string) => {
      if (!globalReady) return;
      const seq = ++memoriesReqSeqRef.current;
      const trimmed = searchText.trim();
      setLoading(true);
      setErrorMsg(null);
      setConfirmInvalidateId(null);
      try {
        if (trimmed) {
          setMode("recall");
          const res = await recallLongTermMemories({
            bankId,
            query: trimmed,
          });
          if (seq !== memoriesReqSeqRef.current) return;
          setItems(res.items);
          setTotalCount(res.items.length);
        } else {
          setMode("list");
          const res = await listLongTermMemories({
            bankId,
            limit: 30,
          });
          if (seq !== memoriesReqSeqRef.current) return;
          setItems(res.items);
          setTotalCount(res.total);
        }
      } catch (err) {
        if (seq !== memoriesReqSeqRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
      } finally {
        if (seq === memoriesReqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [globalReady, bankId, listLongTermMemories, recallLongTermMemories],
  );

  const loadModels = useCallback(async () => {
    if (!globalReady) return;
    const seq = ++modelsReqSeqRef.current;
    setLoadingModels(true);
    setErrorMsg(null);
    try {
      const res = await listLongTermMentalModels({ bankId });
      if (seq !== modelsReqSeqRef.current) return;
      setModels(res.items);
    } catch (err) {
      if (seq !== modelsReqSeqRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === modelsReqSeqRef.current) {
        setLoadingModels(false);
      }
    }
  }, [globalReady, bankId, listLongTermMentalModels]);

  useEffect(() => {
    const projectId = liveProject?.id;
    if (!projectId) {
      setPinnedLocalContents(new Set());
      return;
    }
    let cancelled = false;
    void listProjectMemories(projectId)
      .then((list) => {
        if (cancelled) return;
        setPinnedLocalContents(new Set(list.map((m) => normalizePinnedMemoryText(m.content))));
      })
      .catch(() => {
        // Non-fatal: pinning still works even if initial L1 listing fails
      });
    return () => {
      cancelled = true;
    };
  }, [liveProject?.id, listProjectMemories]);

  const handlePinToL1 = async (key: string, input: { text: string; titleHint?: string }) => {
    if (!liveProject) return;
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    const draft = buildPinnedMemoryDraftFromL2(input);
    if (!draft) return;
    const normalized = normalizePinnedMemoryText(draft.content);
    if (pinnedLocalContents.has(normalized)) {
      showToast("该记忆已存在于本地置顶记忆 (L1)");
      return;
    }
    setPinningKey(key);
    try {
      await createProjectMemory({
        projectId: liveProject.id,
        title: draft.title,
        content: draft.content,
        enabled: true,
      });
      setPinnedLocalContents((prev) => {
        const next = new Set(prev);
        next.add(normalized);
        return next;
      });
      showToast("已置顶到本地记忆 (L1)", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setPinningKey((prev) => (prev === key ? null : prev));
    }
  };

  useEffect(() => {
    if (!globalReady) return;
    let cancelled = false;
    void getLongTermMemoryBankHealth(bankId)
      .then((h) => {
        if (!cancelled && h.bankId === bankId) setBankHealth(h);
      })
      .catch(() => {});
    if (tab === "memories") {
      void loadMemories("");
    } else if (tab === "models") {
      void loadModels();
    }
    return () => {
      cancelled = true;
    };
  }, [globalReady, bankId, tab, getLongTermMemoryBankHealth, loadMemories, loadModels]);

  const handleReflect = async () => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    const q = reflectQuery.trim();
    if (!q) {
      showToast("请输入需要深度反思的问题", "warn");
      return;
    }
    const seq = ++reflectReqSeqRef.current;
    setReflecting(true);
    setErrorMsg(null);
    setEvidenceExpanded(false);
    try {
      const res = await reflectLongTermMemory({
        bankId,
        query: q,
        budget: reflectBudget,
      });
      if (seq !== reflectReqSeqRef.current) return;
      setReflectResult(res);
    } catch (err) {
      if (seq !== reflectReqSeqRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      showToast(msg, "error");
    } finally {
      if (seq === reflectReqSeqRef.current) {
        setReflecting(false);
      }
    }
  };

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void loadMemories(query);
    }
  };

  const handleInvalidate = async (memoryId: string) => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    if (confirmInvalidateId !== memoryId) {
      setConfirmInvalidateId(memoryId);
      return;
    }
    setInvalidatingId(memoryId);
    try {
      const res = await invalidateLongTermMemory({ bankId, memoryId });
      if (res.ok) {
        setItems((prev) => prev.filter((item) => item.id !== memoryId));
        setTotalCount((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
        setConfirmInvalidateId(null);
        showToast("已将该条记忆标记为失效", "success");
      } else {
        showToast(res.error || "作废失败（衍生观察记录不可直接作废）", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setInvalidatingId(null);
    }
  };

  const handleManualRetain = async () => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    const content = noteContent.trim();
    if (!content) {
      showToast("请输入要记住的事实或偏好", "warn");
      return;
    }
    setSavingNote(true);
    try {
      const res = await retainLongTermMemory({
        bankId,
        content,
        context: noteContext.trim() || `Manual mobile ${scope} memory note`,
        documentId: `manual:${scope}:${entityId}:${Date.now()}`,
        tags: [`scope:${scope}`, "source:mobile_ui", `${scope}:${entityId}`],
        async: true,
      });
      if (res.ok) {
        setNoteContent("");
        setNoteContext("");
        setAddingNote(false);
        showToast("已异步提交到 Hindsight 长期记忆", "success");
        void loadMemories(query);
      } else {
        showToast(res.error || "提交失败，请检查 Hindsight 连接", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingNote(false);
    }
  };

  const handleRefreshModel = async (modelId: string) => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    setRefreshingModelId(modelId);
    try {
      const res = await refreshLongTermMentalModel({ bankId, mentalModelId: modelId });
      if (res.ok) {
        showToast("已触发远端心智模型异步刷新", "success");
      } else {
        showToast(res.error || "刷新失败", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRefreshingModelId(null);
    }
  };

  const handlePatchProject = async (
    patch: {
      longTermMemoryEnabled?: boolean;
      longTermMemoryBankId?: string | null;
      shareBotMemory?: boolean;
    },
    successMsg?: string,
  ) => {
    if (!liveProject) return;
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    setUpdatingProjectSwitch(true);
    try {
      await updateProjectMemorySettings(liveProject.id, patch);
      showToast(successMsg ?? `已更新「${liveProject.name}」长期记忆设置`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setUpdatingProjectSwitch(false);
    }
  };

  const handleSaveProjectBankId = async () => {
    if (!liveProject) return;
    const trimmed = bankDraft.trim();
    const nextBank = trimmed.length > 0 ? trimmed : null;
    await handlePatchProject(
      { longTermMemoryBankId: nextBank },
      nextBank ? `已绑定自定义 Bank：${nextBank}` : "已恢复项目默认 Bank ID",
    );
  };

  const handleBankKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void handleSaveProjectBankId();
    }
  };

  const sheet = (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭长期记忆面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${scope === "project" ? "项目" : "Bot"}记忆管理 · ${entityName}`}
        className="safe-pb relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[var(--border-subtle)]" />

        {/* Header */}
        <div className="hairline-b flex shrink-0 items-start justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <Brain className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[15.5px] font-bold text-[var(--text-primary)]">
                  {entityName} · 记忆库
                </span>
                {globalReady && memoryEnabled ? (
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-success)]" />
                ) : null}
              </div>
              <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                Bank: {bankId}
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

        {/* Project-level L2 Memory Switches & Custom Bank ID */}
        {liveProject ? (
          <div className="hairline-b shrink-0 space-y-2 bg-[var(--bg-subtle)] px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!allowRemoteFullAccess || updatingProjectSwitch}
                aria-pressed={memoryEnabled}
                onClick={() => void handlePatchProject({ longTermMemoryEnabled: !memoryEnabled })}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-semibold transition-colors enabled:active:scale-[0.96] disabled:opacity-50 ${
                  memoryEnabled
                    ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                }`}
              >
                <span>本项目长期记忆：{memoryEnabled ? "已开启" : "已关闭"}</span>
              </button>
              {memoryEnabled ? (
                <button
                  type="button"
                  disabled={!allowRemoteFullAccess || updatingProjectSwitch}
                  aria-pressed={Boolean(liveProject.shareBotMemory)}
                  onClick={() =>
                    void handlePatchProject({ shareBotMemory: !liveProject.shareBotMemory })
                  }
                  className={`inline-flex min-h-[36px] items-center gap-1 rounded-full border px-3 text-[11.5px] font-medium transition-colors enabled:active:scale-[0.96] disabled:opacity-50 ${
                    liveProject.shareBotMemory
                      ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                  }`}
                >
                  <span>
                    只读共享默认 Bot 偏好：{liveProject.shareBotMemory ? "已开启" : "未开启"}
                  </span>
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                aria-label="项目自定义 Bank ID"
                disabled={!allowRemoteFullAccess || updatingProjectSwitch}
                value={bankDraft}
                onChange={(e) => setBankDraft(e.target.value)}
                onKeyDown={handleBankKeyDown}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={`自定义 Bank ID（留空默认 ${resolveProjectBankId({ id: liveProject.id, longTermMemoryBankId: null }, prefix)}）`}
                className="h-10 min-w-0 flex-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 font-mono text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] disabled:opacity-55"
              />
              <button
                type="button"
                disabled={
                  !allowRemoteFullAccess ||
                  updatingProjectSwitch ||
                  bankDraft.trim() === (liveProject.longTermMemoryBankId ?? "").trim()
                }
                onClick={() => void handleSaveProjectBankId()}
                className="inline-flex h-10 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent-cta-bg)] px-3.5 text-[12px] font-semibold text-[var(--accent-cta-fg)] transition-opacity enabled:active:scale-[0.96] disabled:opacity-40"
              >
                保存库名
              </button>
            </div>
          </div>
        ) : null}

        {!globalReady ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <Brain className="h-8 w-8 text-[var(--text-muted)]" />
            <div className="text-[14px] font-semibold text-[var(--text-primary)]">
              尚未启用远程 Hindsight 服务
            </div>
            <p className="max-w-xs text-[12px] leading-relaxed text-[var(--text-muted)]">
              请先在桌面端「设置 → 长期记忆」中配置远程服务地址并开启总开关。
            </p>
          </div>
        ) : (
          <>
            {/* Sub-tabs & Manual Retain toggle */}
            <div className="hairline-b flex shrink-0 items-center justify-between gap-2 px-4 py-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={tab === "memories"}
                  onClick={() => setTab("memories")}
                  className={`min-h-[36px] rounded-full px-3 text-[12px] font-semibold transition-colors enabled:active:scale-[0.96] ${
                    tab === "memories"
                      ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  检索 / 作废
                </button>
                <button
                  type="button"
                  aria-pressed={tab === "reflect"}
                  onClick={() => setTab("reflect")}
                  className={`min-h-[36px] rounded-full px-3 text-[12px] font-semibold transition-colors enabled:active:scale-[0.96] ${
                    tab === "reflect"
                      ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  深度反思
                </button>
                <button
                  type="button"
                  aria-pressed={tab === "models"}
                  onClick={() => setTab("models")}
                  className={`min-h-[36px] rounded-full px-3 text-[12px] font-semibold transition-colors enabled:active:scale-[0.96] ${
                    tab === "models"
                      ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  心智模型
                </button>
              </div>

              {tab === "memories" ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!allowRemoteFullAccess) {
                      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
                      return;
                    }
                    setAddingNote((v) => !v);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96]"
                >
                  <Plus className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                  <span>手动记住</span>
                </button>
              ) : tab === "models" ? (
                <button
                  type="button"
                  disabled={loadingModels}
                  onClick={() => void loadModels()}
                  aria-label="刷新心智模型列表"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingModels ? "animate-spin" : ""}`} />
                </button>
              ) : null}
            </div>

            {!allowRemoteFullAccess ? (
              <div className="mx-4 mt-2.5 flex shrink-0 items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[11.5px] text-[var(--text-muted)]">
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>只读模式：可浏览和语义检索记忆；作废或新增需在桌面端开启远程完整控制。</span>
              </div>
            ) : null}

            {/* Scrollable Content */}
            <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3">
              {bankHealth && (bankHealth.failedCount > 0 || bankHealth.lastRetainError) ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-[11.5px] text-[var(--status-error-fg)]"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">
                      记忆抽取异常：远端失败 {bankHealth.failedCount} 条
                      {bankHealth.pendingCount > 0 ? `，排队中 ${bankHealth.pendingCount} 条` : ""}
                    </div>
                    {bankHealth.recentError || bankHealth.lastRetainError ? (
                      <div className="mt-0.5 break-all font-mono text-[10.5px] opacity-90">
                        {bankHealth.recentError || bankHealth.lastRetainError}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : bankHealth && bankHealth.pendingCount > 0 ? (
                <div className="flex items-center gap-2 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[11.5px] text-[var(--text-secondary)]">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                  <span>Hindsight 后台正在异步抽取 {bankHealth.pendingCount} 条记忆…</span>
                </div>
              ) : null}

              {errorMsg ? (
                <div
                  role="alert"
                  className="rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-[12px] text-[var(--status-error-fg)]"
                >
                  {errorMsg}
                </div>
              ) : null}

              {tab === "memories" ? (
                <>
                  {/* Manual Retain Form */}
                  {addingNote ? (
                    <div className="space-y-2.5 rounded-[14px] border border-[var(--border-accent)] bg-[var(--bg-subtle)] p-3">
                      <div>
                        <label
                          htmlFor="mobile-ltm-note-content"
                          className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
                        >
                          要记住的事实或偏好
                        </label>
                        <textarea
                          id="mobile-ltm-note-content"
                          rows={3}
                          value={noteContent}
                          onChange={(e) => setNoteContent(e.target.value)}
                          placeholder="例如：回复请结论先行、简洁直白；默认使用 pnpm。"
                          className="w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-accent)]"
                        />
                      </div>
                      <input
                        type="text"
                        aria-label="可选上下文标签"
                        value={noteContext}
                        onChange={(e) => setNoteContext(e.target.value)}
                        placeholder="可选上下文标签（如：个人偏好 / 运维备忘）"
                        className="w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none focus:border-[var(--border-accent)]"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setAddingNote(false)}
                          className="inline-flex h-10 items-center rounded-[10px] px-3 text-[12.5px] font-medium text-[var(--text-secondary)] enabled:active:scale-[0.96]"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={savingNote || !noteContent.trim()}
                          onClick={() => void handleManualRetain()}
                          className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-[var(--accent-cta-bg)] px-4 text-[12.5px] font-semibold text-[var(--accent-cta-fg)] enabled:active:scale-[0.96] disabled:opacity-45"
                        >
                          {savingNote ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                          <span>写入 Hindsight</span>
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {/* Semantic Search Bar */}
                  <div className="flex items-center gap-2">
                    <div className="relative min-w-0 flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                      <input
                        type="search"
                        aria-label="搜索长期记忆"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={handleSearchKeyDown}
                        placeholder="输入关键词语义召回，留空浏览最近…"
                        className="h-11 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] pr-9 pl-9 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] focus:bg-[var(--bg-surface)]"
                      />
                      {query ? (
                        <button
                          type="button"
                          aria-label="清空搜索"
                          onClick={() => {
                            setQuery("");
                            void loadMemories("");
                          }}
                          className="absolute top-1/2 right-1.5 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[var(--text-muted)]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void loadMemories(query)}
                      className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-[12px] bg-[var(--accent-cta-bg)] px-4 text-[13px] font-semibold text-[var(--accent-cta-fg)] transition-opacity enabled:active:scale-[0.96] disabled:opacity-50"
                    >
                      {loading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <span>{query.trim() ? "召回" : "刷新"}</span>
                      )}
                    </button>
                  </div>

                  {/* Summary Strip */}
                  <div
                    aria-live="polite"
                    className="flex items-center justify-between text-[11.5px] text-[var(--text-muted)]"
                  >
                    <span>
                      {mode === "recall"
                        ? `语义召回命中 ${items.length} 条`
                        : totalCount !== null
                          ? `最近 ${items.length} 条（库内共 ${totalCount.toLocaleString()} 条）`
                          : `显示 ${items.length} 条`}
                    </span>
                    {loading ? <span>正在向 Hindsight 检索…</span> : null}
                  </div>

                  {/* Memory Cards */}
                  {loading && items.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-[var(--text-muted)]">
                      <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
                      <span>正在加载记忆…</span>
                    </div>
                  ) : items.length === 0 ? (
                    <div className="rounded-[14px] border border-dashed border-[var(--border-subtle)] px-4 py-8 text-center text-[12.5px] text-[var(--text-muted)]">
                      {mode === "recall"
                        ? "未召回到相关记忆，试试换个关键词"
                        : "当前 Bank 暂无记忆记录"}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {items.map((item) => {
                        const isConfirming = confirmInvalidateId === item.id;
                        const isDeleting = invalidatingId === item.id;
                        const isPinned =
                          Boolean(liveProject) &&
                          pinnedLocalContents.has(normalizePinnedMemoryText(item.text));
                        const isPinning = pinningKey === item.id;
                        const dateStr = item.occurredStart ? item.occurredStart.slice(0, 10) : null;
                        return (
                          <div
                            key={item.id}
                            className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
                          >
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--text-secondary)]">
                                  {item.type}
                                </span>
                                {dateStr ? (
                                  <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                                    {dateStr}
                                  </span>
                                ) : null}
                                {typeof item.score === "number" ? (
                                  <span className="font-mono text-[10px] text-[var(--accent-brand)]">
                                    {(item.score * 100).toFixed(0)}%
                                  </span>
                                ) : null}
                              </div>

                              <div className="flex shrink-0 items-center gap-1.5">
                                {liveProject ? (
                                  <button
                                    type="button"
                                    disabled={isPinned || isPinning}
                                    aria-label={isPinned ? "已置顶到本地 L1" : "一键置顶到本地 L1"}
                                    onClick={() => void handlePinToL1(item.id, { text: item.text })}
                                    className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-[9px] border px-2.5 text-[11px] font-medium transition-colors enabled:active:scale-[0.96] disabled:opacity-65 ${
                                      isPinned
                                        ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                                        : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                                    }`}
                                  >
                                    {isPinning ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : isPinned ? (
                                      <Check className="h-3.5 w-3.5" />
                                    ) : (
                                      <Pin className="h-3.5 w-3.5" />
                                    )}
                                    <span>{isPinned ? "已置顶" : "置顶 L1"}</span>
                                  </button>
                                ) : null}

                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  aria-label={isConfirming ? "确认作废该条记忆" : "作废该条记忆"}
                                  onClick={() => void handleInvalidate(item.id)}
                                  className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-[9px] border px-2.5 text-[11px] font-medium transition-colors enabled:active:scale-[0.96] disabled:opacity-45 ${
                                    isConfirming
                                      ? "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
                                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                                  }`}
                                >
                                  {isDeleting ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-3.5 w-3.5" />
                                  )}
                                  <span>{isConfirming ? "确认作废" : "作废"}</span>
                                </button>
                              </div>
                            </div>

                            <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--text-primary)]">
                              {item.text}
                            </p>

                            {item.context ? (
                              <div className="mt-1.5 truncate text-[11px] text-[var(--text-muted)]">
                                上下文：{item.context}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : tab === "reflect" ? (
                <div className="space-y-3">
                  <div className="space-y-2.5 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
                    <div>
                      <label
                        htmlFor="mobile-ltm-reflect-query"
                        className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]"
                      >
                        向 Hindsight 提问（Agentic Reflect）
                      </label>
                      <textarea
                        id="mobile-ltm-reflect-query"
                        rows={3}
                        disabled={!allowRemoteFullAccess || reflecting}
                        value={reflectQuery}
                        onChange={(e) => setReflectQuery(e.target.value)}
                        placeholder={
                          scope === "project"
                            ? "例如：总结本项目最常踩的坑、核心架构取舍与待优化清单…"
                            : "例如：综合总结我最近的工作偏好、关键决策与长期目标…"
                        }
                        className="w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] leading-relaxed text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] disabled:opacity-55"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <span className="mr-1 text-[11px] text-[var(--text-muted)]">深度</span>
                        {(["low", "mid", "high"] as const).map((level) => (
                          <button
                            key={level}
                            type="button"
                            disabled={reflecting}
                            aria-pressed={reflectBudget === level}
                            onClick={() => setReflectBudget(level)}
                            className={`min-h-[34px] rounded-full border px-2.5 font-mono text-[11px] font-medium transition-colors enabled:active:scale-[0.96] disabled:opacity-45 ${
                              reflectBudget === level
                                ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                            }`}
                          >
                            {level}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        disabled={!allowRemoteFullAccess || reflecting || !reflectQuery.trim()}
                        onClick={() => void handleReflect()}
                        className="inline-flex h-10 items-center gap-1.5 rounded-[11px] bg-[var(--accent-cta-bg)] px-4 text-[12.5px] font-semibold text-[var(--accent-cta-fg)] transition-opacity enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {reflecting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        <span>{reflecting ? "反思中…" : "开始反思"}</span>
                      </button>
                    </div>
                  </div>

                  {reflecting ? (
                    <div
                      aria-live="polite"
                      className="flex items-center justify-center gap-2 py-8 text-[12.5px] text-[var(--text-muted)]"
                    >
                      <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
                      <span>正在跨记忆库检索并综合推理，大库可能需要 10–30 秒…</span>
                    </div>
                  ) : reflectResult ? (
                    <div className="space-y-2.5">
                      <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--accent-brand-text)]">
                            <Sparkles className="h-3.5 w-3.5" />
                            <span>反思结论</span>
                          </div>
                          {liveProject && reflectResult.text.trim()
                            ? (() => {
                                const reflectPinned = pinnedLocalContents.has(
                                  normalizePinnedMemoryText(reflectResult.text),
                                );
                                const reflectPinning = pinningKey === "reflect";
                                return (
                                  <button
                                    type="button"
                                    disabled={reflectPinned || reflectPinning}
                                    onClick={() =>
                                      void handlePinToL1("reflect", {
                                        text: reflectResult.text,
                                        titleHint: reflectQuery.trim() || undefined,
                                      })
                                    }
                                    className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-[9px] border px-2.5 text-[11px] font-medium transition-colors enabled:active:scale-[0.96] disabled:opacity-65 ${
                                      reflectPinned
                                        ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                                        : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                                    }`}
                                  >
                                    {reflectPinning ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : reflectPinned ? (
                                      <Check className="h-3.5 w-3.5" />
                                    ) : (
                                      <Pin className="h-3.5 w-3.5" />
                                    )}
                                    <span>{reflectPinned ? "已置顶" : "置顶 L1"}</span>
                                  </button>
                                );
                              })()
                            : null}
                        </div>
                        <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[var(--text-primary)]">
                          {reflectResult.text || "（未返回正文结论）"}
                        </div>
                      </div>

                      {reflectResult.basedOn.length > 0 ? (
                        <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
                          <button
                            type="button"
                            onClick={() => setEvidenceExpanded((v) => !v)}
                            className="flex min-h-[36px] w-full items-center justify-between gap-2 text-left text-[12px] font-semibold text-[var(--text-secondary)]"
                          >
                            <span>引用证据（{reflectResult.basedOn.length} 条）</span>
                            {evidenceExpanded ? (
                              <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                            ) : (
                              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                            )}
                          </button>
                          {evidenceExpanded ? (
                            <div className="mt-2 space-y-1.5 border-t border-[var(--border-hairline)] pt-2">
                              {reflectResult.basedOn.map((ev, idx) => (
                                <div
                                  key={ev.id ?? `ev-${idx}`}
                                  className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--text-secondary)]"
                                >
                                  {ev.type ? (
                                    <span className="mr-1.5 inline-block rounded bg-[var(--bg-subtle)] px-1.5 py-px font-mono text-[10px] text-[var(--text-muted)]">
                                      {ev.type}
                                    </span>
                                  ) : null}
                                  <span>{ev.text}</span>
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="rounded-[14px] border border-dashed border-[var(--border-subtle)] px-4 py-8 text-center text-[12.5px] leading-relaxed text-[var(--text-muted)]">
                      基于当前 Bank
                      的长期事实与心智模型进行综合推演，适合项目复盘、架构总结与偏好梳理。
                    </div>
                  )}
                </div>
              ) : loadingModels && models.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-[var(--text-muted)]">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
                  <span>正在加载心智模型…</span>
                </div>
              ) : models.length === 0 ? (
                <div className="rounded-[14px] border border-dashed border-[var(--border-subtle)] px-4 py-8 text-center text-[12.5px] text-[var(--text-muted)]">
                  当前 Bank 尚未生成心智模型（Mental Models）
                </div>
              ) : (
                <div className="space-y-2.5">
                  {models.map((mm) => {
                    const expanded = Boolean(expandedModelIds[mm.id]);
                    const refreshing = refreshingModelId === mm.id;
                    return (
                      <div
                        key={mm.id}
                        className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedModelIds((prev) => ({
                                ...prev,
                                [mm.id]: !prev[mm.id],
                              }))
                            }
                            className="flex min-h-[40px] min-w-0 flex-1 items-center gap-1.5 text-left"
                          >
                            {expanded ? (
                              <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                            ) : (
                              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                            )}
                            <div className="min-w-0">
                              <div className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                                {mm.name}
                              </div>
                              <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                                {mm.content.length.toLocaleString()} 字
                                {mm.updatedAt ? ` · ${mm.updatedAt.slice(0, 10)}` : ""}
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            disabled={refreshing}
                            onClick={() => void handleRefreshModel(mm.id)}
                            aria-label={`刷新 ${mm.name}`}
                            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                          >
                            {refreshing ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                            )}
                            <span>刷新</span>
                          </button>
                        </div>
                        {expanded ? (
                          <div className="mt-2.5 max-h-[42dvh] overflow-y-auto whitespace-pre-wrap break-words rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[12.5px] leading-relaxed text-[var(--text-primary)]">
                            {mm.content || "（暂无正文内容）"}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(sheet, document.body);
  }
  return sheet;
}
