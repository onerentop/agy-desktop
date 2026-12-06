import {
  type LongTermMemoryBankHealth,
  type LongTermMemoryMentalModel,
  type LongTermMemoryRecallItem,
  type LongTermMemoryReflectResult,
  normalizePinnedMemoryText,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  Brain,
  Check,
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
              {onPinToLocal && reflectResult.text.trim() && (
                <div className="mb-2 flex justify-end">
                  {(() => {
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
        <div className="flex flex-col gap-2">
          {models.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
              {loading ? t("loading") : t("ltmNoMentalModels")}
            </div>
          ) : (
            <div className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-1">
              {models.map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {m.name}
                    </span>
                    <button
                      type="button"
                      disabled={refreshingModelId === m.id}
                      onClick={() => void handleRefreshModel(m.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${refreshingModelId === m.id ? "animate-spin" : ""}`}
                      />
                      <span>{t("refresh")}</span>
                    </button>
                  </div>
                  <div className="mt-1.5 line-clamp-4 whitespace-pre-wrap text-[11.5px] text-[var(--text-secondary)]">
                    {m.content}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
