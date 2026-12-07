import {
  getRecommendedMentalModelTemplates,
  type LongTermMemoryBankHealth,
  type LongTermMemoryMentalModel,
  type LongTermMemoryRecallItem,
  type LongTermMemoryReflectResult,
  type MentalModelRefreshMode,
  type MentalModelTrigger,
  normalizePinnedMemoryText,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  BookmarkPlus,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

interface HindsightBankWorkbenchProps {
  bankId: string;
  globalReady: boolean;
  scope: "bot" | "project";
  scopeTag?: string;
  reflectPlaceholder?: string;
  pinnedLocalContents?: ReadonlySet<string>;
  onPinToLocal?: (input: { text: string; titleHint?: string }) => Promise<void> | void;
  onOpenSettings: () => void;
}

/**
 * Reusable remote Hindsight Bank workbench for both Project Memory and Bot Memory modals:
 * - Browse / Semantic Recall / Manual Retain / Invalidate single item
 * - Reflect (agentic synthesis with supporting evidence)
 * - Mental Models list & async refresh
 */
export function HindsightBankWorkbench({
  bankId,
  globalReady,
  scope,
  scopeTag,
  reflectPlaceholder,
  pinnedLocalContents,
  onPinToLocal,
  onOpenSettings,
}: HindsightBankWorkbenchProps) {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");
  const showToast = useAppStore((s) => s.showToast);

  const [query, setQuery] = useState("");
  const [subTab, setSubTab] = useState<"browse" | "reflect" | "models">("browse");
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<LongTermMemoryRecallItem[]>([]);
  const [bankHealth, setBankHealth] = useState<LongTermMemoryBankHealth | null>(null);
  const [reflectQuery, setReflectQuery] = useState("");
  const [reflectResult, setReflectResult] = useState<LongTermMemoryReflectResult | null>(null);
  const [models, setModels] = useState<LongTermMemoryMentalModel[]>([]);
  const [refreshingModelId, setRefreshingModelId] = useState<string | null>(null);
  const [expandedModelIds, setExpandedModelIds] = useState<Record<string, boolean>>({});
  const [addingModel, setAddingModel] = useState(false);
  const [newModelName, setNewModelName] = useState("");
  const [newModelQuery, setNewModelQuery] = useState("");
  const [newModelPolicy, setNewModelPolicy] = useState<"consolidation" | "daily" | "manual">(
    "consolidation",
  );
  const [newModelMode, setNewModelMode] = useState<MentalModelRefreshMode>("delta");
  const [savingModel, setSavingModel] = useState(false);
  const [initializingPresets, setInitializingPresets] = useState(false);
  const [confirmDeleteModelId, setConfirmDeleteModelId] = useState<string | null>(null);
  const [deletingModelId, setDeletingModelId] = useState<string | null>(null);
  const [pinningKey, setPinningKey] = useState<string | null>(null);

  // Manual Retain form state
  const [addingMemory, setAddingMemory] = useState(false);
  const [newMemoryContent, setNewMemoryContent] = useState("");
  const [newMemoryContext, setNewMemoryContext] = useState("");
  const [savingRetain, setSavingRetain] = useState(false);

  const memoriesReqSeqRef = useRef(0);
  const modelsReqSeqRef = useRef(0);
  const reflectReqSeqRef = useRef(0);
  const prevBankIdRef = useRef(bankId);

  useEffect(() => {
    if (prevBankIdRef.current === bankId) return;
    prevBankIdRef.current = bankId;
    memoriesReqSeqRef.current += 1;
    modelsReqSeqRef.current += 1;
    reflectReqSeqRef.current += 1;
    setQuery("");
    setItems([]);
    setModels([]);
    setExpandedModelIds({});
    setAddingModel(false);
    setConfirmDeleteModelId(null);
    setReflectResult(null);
    setBankHealth(null);
    setLoading(false);
  }, [bankId]);

  const loadBankHealth = useCallback(async () => {
    if (!globalReady || !bankId) return;
    const res = await window.agyDesktop.longTermMemory.getBankHealth({ bankId }).catch(() => null);
    if (res && res.bankId === bankId) {
      setBankHealth(res);
    }
  }, [globalReady, bankId]);

  const loadMemories = useCallback(
    async (searchText: string) => {
      if (!globalReady || !bankId) return;
      const seq = ++memoriesReqSeqRef.current;
      const trimmed = searchText.trim();
      setLoading(true);
      try {
        if (trimmed) {
          const res = await window.agyDesktop.longTermMemory.recall({
            bankId,
            query: trimmed,
          });
          if (seq !== memoriesReqSeqRef.current) return;
          setItems(res.items);
        } else {
          const res = await window.agyDesktop.longTermMemory.listMemories({
            bankId,
            limit: 40,
          });
          if (seq !== memoriesReqSeqRef.current) return;
          setItems(res.items);
        }
      } catch (err) {
        if (seq !== memoriesReqSeqRef.current) return;
        showToast(err instanceof Error ? err.message : String(err), "error");
      } finally {
        if (seq === memoriesReqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [globalReady, bankId, showToast],
  );

  const loadMentalModels = useCallback(async () => {
    if (!globalReady || !bankId) return;
    const seq = ++modelsReqSeqRef.current;
    setLoading(true);
    try {
      const res = await window.agyDesktop.longTermMemory.listMentalModels({ bankId });
      if (seq !== modelsReqSeqRef.current) return;
      setModels(res.items);
    } catch (err) {
      if (seq !== modelsReqSeqRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (seq === modelsReqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [globalReady, bankId, showToast]);

  useEffect(() => {
    if (!globalReady || !bankId) return;
    void loadBankHealth();
    if (subTab === "browse") {
      void loadMemories("");
    } else if (subTab === "models") {
      void loadMentalModels();
    }
  }, [globalReady, bankId, subTab, loadBankHealth, loadMemories, loadMentalModels]);

  const handleManualRetain = async () => {
    const content = newMemoryContent.trim();
    if (!content) return;
    setSavingRetain(true);
    try {
      const tags = [`scope:${scope}`, "source:manual_ui", ...(scopeTag ? [scopeTag] : [])];
      const res = await window.agyDesktop.longTermMemory.retain({
        bankId,
        content,
        context: newMemoryContext.trim() || `Manual ${scope} memory note`,
        documentId: `manual:${scope}:${Date.now()}`,
        tags,
        async: true,
      });
      if (res.ok) {
        setNewMemoryContent("");
        setNewMemoryContext("");
        setAddingMemory(false);
        showToast(t("ltmManualRetainQueued"), "success");
        void loadMemories(query);
      } else {
        showToast(res.error || t("ltmSyncFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingRetain(false);
    }
  };

  const handleReflect = async () => {
    if (!reflectQuery.trim()) return;
    const seq = ++reflectReqSeqRef.current;
    setLoading(true);
    try {
      const res = await window.agyDesktop.longTermMemory.reflect({
        bankId,
        query: reflectQuery.trim(),
      });
      if (seq !== reflectReqSeqRef.current) return;
      setReflectResult(res);
    } catch (err) {
      if (seq !== reflectReqSeqRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (seq === reflectReqSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const handleInvalidate = async (memoryId: string) => {
    try {
      const res = await window.agyDesktop.longTermMemory.invalidateMemory({
        bankId,
        memoryId,
      });
      if (res.ok) {
        setItems((prev) => prev.filter((item) => item.id !== memoryId));
        showToast(t("ltmInvalidatedToast"), "info");
      } else {
        showToast(res.error || t("ltmSyncFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handlePinToLocal = async (key: string, input: { text: string; titleHint?: string }) => {
    if (!onPinToLocal) return;
    setPinningKey(key);
    try {
      await onPinToLocal(input);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setPinningKey((prev) => (prev === key ? null : prev));
    }
  };

  const handleRefreshModel = async (modelId: string) => {
    setRefreshingModelId(modelId);
    try {
      const res = await window.agyDesktop.longTermMemory.refreshMentalModel({
        bankId,
        mentalModelId: modelId,
      });
      if (res.ok) {
        showToast(t("ltmModelRefreshQueued"), "success");
      } else {
        showToast(res.error || t("ltmSyncFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRefreshingModelId(null);
    }
  };

  const buildSelectedTrigger = (): MentalModelTrigger => ({
    mode: newModelMode,
    refreshAfterConsolidation: newModelPolicy === "consolidation",
    refreshCron: newModelPolicy === "daily" ? "0 3 * * *" : null,
    excludeMentalModels: true,
  });

  const handleCreateMentalModel = async () => {
    const name = newModelName.trim();
    const sourceQuery = newModelQuery.trim();
    if (!name || !sourceQuery) return;
    setSavingModel(true);
    try {
      const res = await window.agyDesktop.longTermMemory.createMentalModel({
        bankId,
        name,
        sourceQuery,
        tags: [`scope:${scope}`, ...(scopeTag ? [scopeTag] : [])],
        trigger: buildSelectedTrigger(),
      });
      if (res.ok) {
        setNewModelName("");
        setNewModelQuery("");
        setAddingModel(false);
        showToast(t("ltmModelCreatedToast"), "success");
        void loadMentalModels();
      } else {
        showToast(res.error || t("ltmSyncFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingModel(false);
    }
  };

  const handleInitPresetModels = async () => {
    const presets = getRecommendedMentalModelTemplates(scope, isZh ? "zh-CN" : "en");
    const existingNames = new Set(models.map((m) => m.name.trim().toLowerCase()));
    const toCreate = presets.filter((p) => !existingNames.has(p.name.trim().toLowerCase()));
    if (toCreate.length === 0) {
      showToast(t("ltmModelPresetsAlreadyExistToast"), "info");
      return;
    }
    setInitializingPresets(true);
    try {
      let created = 0;
      let firstError: string | null = null;
      for (const preset of toCreate) {
        const res = await window.agyDesktop.longTermMemory.createMentalModel({
          bankId,
          name: preset.name,
          sourceQuery: preset.sourceQuery,
          tags: [`scope:${scope}`, "source:preset", ...(scopeTag ? [scopeTag] : [])],
          trigger: preset.trigger,
        });
        if (res.ok) {
          created += 1;
        } else if (!firstError) {
          firstError = res.error ?? null;
        }
      }
      if (created > 0) {
        showToast(t("ltmModelPresetsCreatedToast", { count: created }), "success");
        void loadMentalModels();
      } else {
        showToast(firstError || t("ltmSyncFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setInitializingPresets(false);
    }
  };

  const handleDeleteMentalModel = async (modelId: string) => {
    setDeletingModelId(modelId);
    try {
      const res = await window.agyDesktop.longTermMemory.deleteMentalModel({
        bankId,
        mentalModelId: modelId,
      });
      if (res.ok) {
        setModels((prev) => prev.filter((item) => item.id !== modelId));
        setConfirmDeleteModelId((prev) => (prev === modelId ? null : prev));
        showToast(t("ltmModelDeletedToast"), "info");
      } else {
        showToast(res.error || t("ltmSyncFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDeletingModelId(null);
    }
  };

  const handlePromoteReflectToModel = () => {
    const q = reflectQuery.trim();
    if (!q) return;
    const cleanedTitle = q
      .replace(/[？?。！!]+$/g, "")
      .replace(/\s+/g, " ")
      .slice(0, 36);
    setNewModelName(cleanedTitle);
    setNewModelQuery(q);
    setAddingModel(true);
    setSubTab("models");
  };

  const formatTriggerBadges = (trigger?: MentalModelTrigger | null): string[] => {
    if (!trigger) return [];
    const badges: string[] = [];
    if (trigger.mode === "delta") badges.push(t("ltmModelBadgeDelta"));
    else if (trigger.mode === "full") badges.push(t("ltmModelBadgeFull"));
    if (trigger.refreshCron) {
      badges.push(t("ltmModelBadgeCron", { cron: trigger.refreshCron }));
    } else if (trigger.refreshAfterConsolidation) {
      badges.push(t("ltmModelBadgeAuto"));
    } else {
      badges.push(t("ltmModelBadgeManual"));
    }
    return badges;
  };

  if (!globalReady) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center">
        <Brain className="h-6 w-6 text-[var(--text-muted)]" />
        <div className="text-xs font-medium text-[var(--text-primary)]">
          {t("ltmGlobalNotReadyTitle")}
        </div>
        <p className="max-w-sm text-[11.5px] text-[var(--text-muted)]">
          {t("ltmGlobalNotReadyDesc")}
        </p>
        <button
          type="button"
          onClick={onOpenSettings}
          className="mt-1 inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
        >
          <Settings className="h-3.5 w-3.5" />
          <span>{t("ltmOpenSettingsBtn")}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Remote Bank Health / Extraction Failure Backlog Banner */}
      {bankHealth && (bankHealth.failedCount > 0 || bankHealth.lastRetainError) && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] px-3 py-2 text-[11.5px] text-[var(--status-danger)]"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">
              {isZh
                ? `记忆抽取异常：远端失败 ${bankHealth.failedCount} 条${bankHealth.pendingCount > 0 ? `，排队中 ${bankHealth.pendingCount} 条` : ""}`
                : `Memory extraction degraded: ${bankHealth.failedCount} failed${bankHealth.pendingCount > 0 ? `, ${bankHealth.pendingCount} pending` : ""}`}
            </div>
            {(bankHealth.recentError || bankHealth.lastRetainError) && (
              <div className="mt-0.5 break-all font-mono text-[10.5px] opacity-90">
                {bankHealth.recentError || bankHealth.lastRetainError}
              </div>
            )}
          </div>
        </div>
      )}
      {bankHealth &&
        bankHealth.failedCount === 0 &&
        !bankHealth.lastRetainError &&
        bankHealth.pendingCount > 0 && (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
            <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--status-accent)]" />
            <span>
              {isZh
                ? `Hindsight 后台正在异步抽取 ${bankHealth.pendingCount} 条记忆…`
                : `Hindsight is asynchronously extracting ${bankHealth.pendingCount} memory batch(es)…`}
            </span>
          </div>
        )}

      {/* Sub-tabs: Browse/Recall | Reflect | Mental Models */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
        <div className="flex items-center gap-1">
          {(
            [
              ["browse", t("ltmTabBrowse")],
              ["reflect", t("ltmTabReflect")],
              ["models", t("ltmTabMentalModels")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                subTab === id
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {subTab === "browse" && (
          <button
            type="button"
            onClick={() => setAddingMemory((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("ltmManualRetainBtn")}</span>
          </button>
        )}

        {subTab === "models" && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadMentalModels()}
              title={t("refresh")}
              aria-label={t("refresh")}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => setAddingModel((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t("ltmModelCreateBtn")}</span>
            </button>
          </div>
        )}
      </div>

      {subTab === "browse" && (
        <div className="flex flex-col gap-2.5">
          {addingMemory && (
            <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3">
              <label
                htmlFor={`ltm-manual-content-${scope}`}
                className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
              >
                {t("ltmManualRetainContentLabel")}
              </label>
              <textarea
                id={`ltm-manual-content-${scope}`}
                rows={3}
                value={newMemoryContent}
                onChange={(e) => setNewMemoryContent(e.target.value)}
                placeholder={t("ltmManualRetainPlaceholder")}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newMemoryContext}
                  onChange={(e) => setNewMemoryContext(e.target.value)}
                  placeholder={t("ltmManualRetainContextPlaceholder")}
                  aria-label={t("ltmManualRetainContextPlaceholder")}
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={() => setAddingMemory(false)}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={savingRetain || !newMemoryContent.trim()}
                  onClick={() => void handleManualRetain()}
                  className="rounded-lg bg-[var(--bg-active)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  {t("ltmManualRetainSubmit")}
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    void loadMemories(query);
                  }
                }}
                placeholder={t("ltmRecallPlaceholder")}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-1.5 pl-8 pr-2.5 text-xs text-[var(--text-primary)]"
              />
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadMemories(query)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{query.trim() ? t("ltmRecallBtn") : t("refresh")}</span>
            </button>
          </div>

          {items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
              {loading ? t("loading") : t("ltmNoMemories")}
            </div>
          ) : (
            <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto pr-1">
              {items.map((item) => {
                const isPinned =
                  pinnedLocalContents?.has(normalizePinnedMemoryText(item.text)) ?? false;
                const isPinning = pinningKey === item.id;
                return (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-[var(--text-primary)]">{item.text}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                        <span>{item.type}</span>
                        {item.occurredStart && <span>· {item.occurredStart.slice(0, 10)}</span>}
                        {item.score != null && <span>· {item.score.toFixed(2)}</span>}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {onPinToLocal && (
                        <button
                          type="button"
                          disabled={isPinned || isPinning}
                          onClick={() => void handlePinToLocal(item.id, { text: item.text })}
                          title={isPinned ? t("ltmPinnedToLocalBtn") : t("ltmPinToLocalTitle")}
                          aria-label={isPinned ? t("ltmPinnedToLocalBtn") : t("ltmPinToLocalTitle")}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-medium transition-colors ${
                            isPinned
                              ? "bg-[var(--status-success)]/12 text-[var(--status-success)]"
                              : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-45"
                          }`}
                        >
                          {isPinning ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : isPinned ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Pin className="h-3 w-3" />
                          )}
                          <span>{isPinned ? t("ltmPinnedToLocalBtn") : t("ltmPinToLocalBtn")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleInvalidate(item.id)}
                        title={t("ltmInvalidateTitle")}
                        aria-label={t("ltmInvalidateTitle")}
                        className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === "reflect" && (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={reflectQuery}
              onChange={(e) => setReflectQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  void handleReflect();
                }
              }}
              placeholder={reflectPlaceholder || t("ltmReflectPlaceholder")}
              className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
            />
            <button
              type="button"
              disabled={loading || !reflectQuery.trim()}
              onClick={() => void handleReflect()}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-active)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t("ltmReflectBtn")}</span>
            </button>
          </div>
          {reflectResult && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-primary)]">
              {(onPinToLocal || reflectQuery.trim()) && reflectResult.text.trim() && (
                <div className="mb-2 flex flex-wrap items-center justify-end gap-1.5">
                  {reflectQuery.trim() && (
                    <button
                      type="button"
                      onClick={handlePromoteReflectToModel}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <BookmarkPlus className="h-3 w-3" />
                      <span>{t("ltmModelSaveFromReflectBtn")}</span>
                    </button>
                  )}
                  {onPinToLocal &&
                    (() => {
                      const reflectPinned =
                        pinnedLocalContents?.has(normalizePinnedMemoryText(reflectResult.text)) ??
                        false;
                      const reflectPinning = pinningKey === "reflect";
                      return (
                        <button
                          type="button"
                          disabled={reflectPinned || reflectPinning}
                          onClick={() =>
                            void handlePinToLocal("reflect", {
                              text: reflectResult.text,
                              titleHint: reflectQuery.trim() || undefined,
                            })
                          }
                          title={reflectPinned ? t("ltmPinnedToLocalBtn") : t("ltmPinToLocalTitle")}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-medium transition-colors ${
                            reflectPinned
                              ? "bg-[var(--status-success)]/12 text-[var(--status-success)]"
                              : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-45"
                          }`}
                        >
                          {reflectPinning ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : reflectPinned ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Pin className="h-3 w-3" />
                          )}
                          <span>
                            {reflectPinned ? t("ltmPinnedToLocalBtn") : t("ltmPinToLocalBtn")}
                          </span>
                        </button>
                      );
                    })()}
                </div>
              )}
              <div className="whitespace-pre-wrap leading-relaxed">{reflectResult.text}</div>
              {reflectResult.basedOn.length > 0 && (
                <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-2">
                  <div className="mb-1 text-[10.5px] font-semibold text-[var(--text-muted)]">
                    {t("ltmReflectEvidence", { count: reflectResult.basedOn.length })}
                  </div>
                  <ul className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                    {reflectResult.basedOn.slice(0, 5).map((ev, idx) => (
                      <li key={ev.id ?? idx} className="truncate">
                        • {ev.text}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {subTab === "models" && (
        <div className="flex flex-col gap-2.5">
          {addingModel && (
            <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3">
              <div>
                <label
                  htmlFor={`ltm-model-name-${scope}`}
                  className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {t("ltmModelNameLabel")}
                </label>
                <input
                  id={`ltm-model-name-${scope}`}
                  type="text"
                  value={newModelName}
                  onChange={(e) => setNewModelName(e.target.value)}
                  placeholder={t("ltmModelNamePlaceholder")}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label
                  htmlFor={`ltm-model-query-${scope}`}
                  className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {t("ltmModelQueryLabel")}
                </label>
                <textarea
                  id={`ltm-model-query-${scope}`}
                  rows={3}
                  value={newModelQuery}
                  onChange={(e) => setNewModelQuery(e.target.value)}
                  placeholder={t("ltmModelQueryPlaceholder")}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor={`ltm-model-policy-${scope}`}
                    className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    {t("ltmModelPolicyLabel")}
                  </label>
                  <select
                    id={`ltm-model-policy-${scope}`}
                    value={newModelPolicy}
                    onChange={(e) =>
                      setNewModelPolicy(e.target.value as "consolidation" | "daily" | "manual")
                    }
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="consolidation">{t("ltmModelPolicyConsolidation")}</option>
                    <option value="daily">{t("ltmModelPolicyDaily")}</option>
                    <option value="manual">{t("ltmModelPolicyManual")}</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor={`ltm-model-mode-${scope}`}
                    className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    {t("ltmModelModeLabel")}
                  </label>
                  <select
                    id={`ltm-model-mode-${scope}`}
                    value={newModelMode}
                    onChange={(e) => setNewModelMode(e.target.value as MentalModelRefreshMode)}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="delta">{t("ltmModelModeDelta")}</option>
                    <option value="full">{t("ltmModelModeFull")}</option>
                  </select>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => setAddingModel(false)}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={savingModel || !newModelName.trim() || !newModelQuery.trim()}
                  onClick={() => void handleCreateMentalModel()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-active)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  {savingModel ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>{t("ltmModelCreateSubmit")}</span>
                </button>
              </div>
            </div>
          )}

          {models.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-subtle)] px-4 py-6 text-center">
              <div className="text-xs font-medium text-[var(--text-primary)]">
                {loading ? t("loading") : t("ltmNoMentalModels")}
              </div>
              {!loading && (
                <>
                  <p className="max-w-md text-[11px] leading-relaxed text-[var(--text-muted)]">
                    {t("ltmModelEmptyHint")}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={initializingPresets}
                      onClick={() => void handleInitPresetModels()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-active)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-45"
                    >
                      {initializingPresets ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {initializingPresets
                          ? t("ltmModelInitPresetsCreating")
                          : t("ltmModelInitPresetsBtn")}
                      </span>
                    </button>
                    {!addingModel && (
                      <button
                        type="button"
                        onClick={() => setAddingModel(true)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{t("ltmModelCreateBtn")}</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
              {models.map((m) => {
                const expanded = Boolean(expandedModelIds[m.id]);
                const badges = formatTriggerBadges(m.trigger);
                const confirmingDelete = confirmDeleteModelId === m.id;
                const deleting = deletingModelId === m.id;
                return (
                  <div
                    key={m.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedModelIds((prev) => ({
                            ...prev,
                            [m.id]: !prev[m.id],
                          }))
                        }
                        className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
                      >
                        {expanded ? (
                          <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        ) : (
                          <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-[var(--text-primary)]">
                              {m.name}
                            </span>
                            {badges.map((badge) => (
                              <span
                                key={badge}
                                className="rounded bg-[var(--bg-surface)] px-1.5 py-px font-mono text-[10px] text-[var(--text-muted)]"
                              >
                                {badge}
                              </span>
                            ))}
                            {m.updatedAt && (
                              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                · {m.updatedAt.slice(0, 10)}
                              </span>
                            )}
                          </div>
                          {m.sourceQuery && (
                            <div className="mt-0.5 line-clamp-1 text-[10.5px] text-[var(--text-muted)]">
                              {m.sourceQuery}
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={refreshingModelId === m.id}
                          onClick={() => void handleRefreshModel(m.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-45"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${refreshingModelId === m.id ? "animate-spin" : ""}`}
                          />
                          <span>{t("refresh")}</span>
                        </button>
                        {confirmingDelete ? (
                          <button
                            type="button"
                            disabled={deleting}
                            onClick={() => void handleDeleteMentalModel(m.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-danger)] transition-colors disabled:opacity-45"
                          >
                            {deleting ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                            <span>{t("ltmModelDeleteConfirm")}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteModelId(m.id)}
                            title={t("ltmModelDeleteTitle")}
                            aria-label={t("ltmModelDeleteTitle")}
                            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div
                      className={`mt-2 whitespace-pre-wrap text-[11.5px] leading-relaxed ${
                        m.content
                          ? `text-[var(--text-secondary)] ${expanded ? "" : "line-clamp-4"}`
                          : "italic text-[var(--text-muted)]"
                      }`}
                    >
                      {m.content || t("ltmModelGeneratingPlaceholder")}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
