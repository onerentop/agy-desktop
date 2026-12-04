import {
  type AgentBackendStatus,
  buildSelectableModelCatalog,
  CUSTOM_ORCHESTRATOR_MODEL_ID,
  filterVisibleProviderModels,
  getSupportedEffortsForModel,
  isAnyOrchestratorModel,
  isCloudOrchestratorModel,
  isCustomOrchestratorModel,
  type ModelOption,
  type resolveEffectiveOrchestratorPair,
  type Session,
  type SessionOrchestratorOverride,
  type ThoughtLevelOption,
} from "@agy-desktop/shared";
import { RefreshCw, Search, Settings, Star } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import {
  getProviderAccentCssVar,
  getProviderShortBadge,
} from "../settings/providers/providerPresets.ts";

export interface ModelPickerPopoverProps {
  session: Session;
  effectiveBackendId: string;
  activeBackend: AgentBackendStatus | null;
  isAgySessionBackend: boolean;
  effectiveSessionModelId: string | null;
  selectableModels: ModelOption[];
  activeModel: ModelOption | null;
  defaultModelChipLabel: string;
  isCustomOrch: boolean;
  isCloudOrch: boolean;
  thoughtLevels: ThoughtLevelOption[];
  activeThought: ThoughtLevelOption | null;
  effectiveOrchPair: ReturnType<typeof resolveEffectiveOrchestratorPair>;
  sessionOrchOverride: SessionOrchestratorOverride | null;
  enabledConfiguredProviders: AgentBackendStatus[];
  resolvedBackendModelsMap: Record<string, ModelOption[]>;
  backendLabels: Record<string, string>;
  isRunning: boolean;
  onClose: () => void;
}

export const ModelPickerPopover = memo(function ModelPickerPopover({
  session,
  effectiveBackendId,
  activeBackend,
  isAgySessionBackend,
  effectiveSessionModelId,
  selectableModels,
  activeModel,
  defaultModelChipLabel,
  isCustomOrch,
  isCloudOrch,
  thoughtLevels,
  activeThought,
  effectiveOrchPair,
  sessionOrchOverride,
  enabledConfiguredProviders,
  resolvedBackendModelsMap,
  backendLabels,
  isRunning,
  onClose,
}: ModelPickerPopoverProps) {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const models = useAppStore((s) => s.models);
  const backends = useAppStore((s) => s.backends);
  const updateSession = useAppStore((s) => s.updateSession);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const switchSessionBackend = useAppStore((s) => s.switchSessionBackend);
  const refreshBackendModels = useAppStore((s) => s.refreshBackendModels);
  const toggleFavoriteBackendModel = useAppStore((s) => s.toggleFavoriteBackendModel);
  const openSettings = useAppStore((s) => s.openSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [pickerProviderTab, setPickerProviderTab] = useState<string>(effectiveBackendId);
  const [modelSearch, setModelSearch] = useState("");
  const [customModelDraft, setCustomModelDraft] = useState(() =>
    effectiveSessionModelId && !isCustomOrchestratorModel(effectiveSessionModelId)
      ? effectiveSessionModelId
      : "",
  );
  const [syncingBackendModels, setSyncingBackendModels] = useState(false);
  const modelSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    modelSearchInputRef.current?.focus();
  }, []);

  const agyFullCatalog = useMemo(
    () =>
      buildSelectableModelCatalog(
        models,
        config.orchestratorSettings,
        sessionOrchOverride,
        config.cachedCliModelLabels,
        {
          sessionBackendId: "antigravity",
          backendLabels,
        },
      ),
    [
      models,
      config.orchestratorSettings,
      sessionOrchOverride,
      config.cachedCliModelLabels,
      backendLabels,
    ],
  );

  const effectivePlannerBackendId =
    sessionOrchOverride?.plannerBackendId ??
    config.orchestratorSettings.plannerBackendId ??
    effectiveBackendId;
  const isEffectivePlannerAgy = effectivePlannerBackendId === "antigravity";

  const plannerOverrideOptions = useMemo(() => {
    const opts: Array<{
      key: string;
      modelId: string;
      thoughtLevel: string | null;
      label: string;
    }> = [];
    const sourceModels =
      effectivePlannerBackendId === "antigravity"
        ? models
        : (resolvedBackendModelsMap[effectivePlannerBackendId] ?? []);
    for (const m of sourceModels) {
      if (isAnyOrchestratorModel(m)) continue;
      const efforts =
        effectivePlannerBackendId === "antigravity"
          ? getSupportedEffortsForModel(m, config.cachedCliModelLabels)
          : m.thoughtLevels.map((lvl) => ({ value: lvl.value, label: lvl.label }));
      if (efforts.length === 0) {
        opts.push({
          key: `${m.id}::`,
          modelId: m.id,
          thoughtLevel: null,
          label: m.name,
        });
      } else {
        for (const eff of efforts) {
          opts.push({
            key: `${m.id}::${eff.value}`,
            modelId: m.id,
            thoughtLevel: eff.value,
            label: `${m.name} (${eff.label})`,
          });
        }
      }
    }
    return opts;
  }, [models, resolvedBackendModelsMap, effectivePlannerBackendId, config.cachedCliModelLabels]);

  const selectedPlannerOverrideKey = sessionOrchOverride?.plannerModelId
    ? `${sessionOrchOverride.plannerModelId}::${sessionOrchOverride.plannerThoughtLevel ?? ""}`
    : "";

  const totalFavorites = enabledConfiguredProviders.reduce(
    (acc, p) => acc + (p.favoriteModels?.length ?? 0),
    0,
  );
  const showProviderRail = enabledConfiguredProviders.length > 1 || totalFavorites > 0;
  const isFavoritesTab = pickerProviderTab === "__favorites__";
  const previewProviderId = isFavoritesTab
    ? effectiveBackendId
    : enabledConfiguredProviders.some((p) => p.id === pickerProviderTab)
      ? pickerProviderTab
      : effectiveBackendId;
  const previewProvider = backends.find((b) => b.id === previewProviderId) ?? activeBackend;
  const isPreviewAgy = previewProviderId === "antigravity";
  const isPreviewCurrent = previewProviderId === effectiveBackendId;

  const previewBaseCatalog: ModelOption[] = isPreviewAgy
    ? isAgySessionBackend
      ? selectableModels
      : agyFullCatalog
    : (resolvedBackendModelsMap[previewProviderId] ?? []);
  const previewVisibleModels = filterVisibleProviderModels(previewBaseCatalog, {
    hiddenModels: previewProvider?.hiddenModels,
    favoriteModels: previewProvider?.favoriteModels,
    activeModelId: isPreviewCurrent ? (effectiveSessionModelId ?? activeModel?.id ?? null) : null,
  });
  const queryLower = modelSearch.trim().toLowerCase();
  const previewFilteredModels = queryLower
    ? previewVisibleModels.filter(
        (m) =>
          m.name.toLowerCase().includes(queryLower) || m.id.toLowerCase().includes(queryLower),
      )
    : previewVisibleModels;

  const favoriteEntries: Array<{
    providerId: string;
    providerLabel: string;
    model: ModelOption;
  }> = [];
  if (isFavoritesTab) {
    for (const prov of enabledConfiguredProviders) {
      const favSet = new Set(prov.favoriteModels ?? []);
      if (favSet.size === 0) continue;
      const catalog =
        prov.id === "antigravity" ? models : (resolvedBackendModelsMap[prov.id] ?? []);
      for (const m of catalog) {
        if (!favSet.has(m.id)) continue;
        if (
          queryLower &&
          !m.name.toLowerCase().includes(queryLower) &&
          !m.id.toLowerCase().includes(queryLower) &&
          !prov.label.toLowerCase().includes(queryLower)
        ) {
          continue;
        }
        favoriteEntries.push({
          providerId: prov.id,
          providerLabel: prov.label,
          model: m,
        });
      }
    }
  }

  const handlePickModelFromProvider = async (targetProviderId: string, m: ModelOption) => {
    const itemIsOrch = isAnyOrchestratorModel(m);
    if (targetProviderId !== effectiveBackendId) {
      if (isRunning) {
        showToast("当前会话正在运行中，请先停止当前轮次再切换 Provider", "error");
        return;
      }
      try {
        await switchSessionBackend(session.id, targetProviderId);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
        return;
      }
    }
    const nextLevels = itemIsOrch ? [] : (m.thoughtLevels ?? []);
    const keepThought =
      targetProviderId === effectiveBackendId &&
      session.thoughtLevel &&
      nextLevels.some((lvl) => lvl.value === session.thoughtLevel);
    void updateSession({
      id: session.id,
      modelId: m.id,
      ...(itemIsOrch
        ? { thoughtLevel: null }
        : session.thoughtLevel && !keepThought
          ? { thoughtLevel: nextLevels[0]?.value ?? null }
          : {}),
    });
    if (targetProviderId !== effectiveBackendId) {
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-label={t("searchModels")}
      className={`absolute right-0 bottom-full z-40 mb-2 flex overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md ${
        showProviderRail ? "w-[380px] max-w-[92vw]" : "w-80"
      }`}
    >
      {showProviderRail && (
        <div className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/70 p-1">
          <button
            type="button"
            title="收藏模型 (Favorites)"
            aria-label="收藏模型 (Favorites)"
            aria-pressed={isFavoritesTab}
            onClick={() => setPickerProviderTab("__favorites__")}
            className={`flex h-8 w-8 items-center justify-center rounded-lg border border-transparent transition-colors focus-visible:ring-1 focus-visible:ring-[var(--border-strong)] ${
              isFavoritesTab
                ? "bg-[var(--bg-active)] text-[var(--status-warning)]"
                : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${isFavoritesTab ? "fill-current" : ""}`} />
          </button>
          <div className="my-0.5 h-px w-6 bg-[var(--border-subtle)]" />
          {enabledConfiguredProviders.map((prov) => {
            const selected = !isFavoritesTab && previewProviderId === prov.id;
            const isSessionActive = prov.id === effectiveBackendId;
            return (
              <button
                key={prov.id}
                type="button"
                title={`${prov.label}${prov.available ? "" : "（未就绪）"}`}
                aria-label={`${prov.label}${prov.available ? "" : "（未就绪）"}`}
                aria-pressed={selected}
                onClick={() => setPickerProviderTab(prov.id)}
                className={`relative flex h-8 w-8 items-center justify-center rounded-lg border border-transparent font-mono text-[10px] font-semibold transition-colors focus-visible:ring-1 focus-visible:ring-[var(--border-strong)] ${
                  selected
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
                style={{
                  boxShadow: selected
                    ? `inset 0 0 0 1px ${getProviderAccentCssVar(prov.accentColor)}`
                    : undefined,
                }}
              >
                <span>{getProviderShortBadge(prov.kind, prov.label)}</span>
                <span
                  className={`absolute right-0.5 bottom-0.5 h-1.5 w-1.5 rounded-full ${
                    !prov.available
                      ? "bg-[var(--status-error)]"
                      : prov.authState === "auth_required"
                        ? "bg-[var(--status-warning)]"
                        : isSessionActive
                          ? "bg-[var(--status-success)]"
                          : "bg-[var(--text-muted)]"
                  }`}
                />
              </button>
            );
          })}
          <div className="mt-auto pt-1">
            <button
              type="button"
              title="管理 Provider 实例"
              aria-label="管理 Provider 实例"
              onClick={() => {
                onClose();
                openSettings("models-auth");
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-1 focus-visible:ring-[var(--border-strong)]"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="min-w-0 flex-1">
        {!isFavoritesTab && !isPreviewAgy && (
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5 py-1.5">
            <span className="truncate text-[10.5px] font-medium text-[var(--text-muted)]">
              {previewProvider?.label ?? previewProviderId}
            </span>
            <button
              type="button"
              disabled={syncingBackendModels}
              onClick={() => {
                setSyncingBackendModels(true);
                void refreshBackendModels(previewProviderId)
                  .then((res) => {
                    if (!res.ok) {
                      showToast(res.error ?? "同步模型失败", "error");
                    } else if (res.count > 0) {
                      showToast(
                        t("backendModelsSyncedToast", {
                          backend: previewProvider?.label ?? previewProviderId,
                          count: res.count,
                        }),
                        "success",
                      );
                    } else {
                      showToast(
                        t("backendModelsPresetToast", {
                          backend: previewProvider?.label ?? previewProviderId,
                        }),
                        "info",
                      );
                    }
                  })
                  .finally(() => setSyncingBackendModels(false));
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${syncingBackendModels ? "animate-spin" : ""}`} />
              <span>
                {syncingBackendModels ? t("syncingBackendModels") : t("syncBackendModels")}
              </span>
            </button>
          </div>
        )}

        {!isFavoritesTab &&
          !isPreviewAgy &&
          previewProvider &&
          (!previewProvider.available || previewProvider.authState === "auth_required") && (
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-hover)] px-2.5 py-2 text-[11px]">
              <span className="min-w-0 flex-1 text-[var(--status-warning)]">
                {!previewProvider.available
                  ? "未检测到 CLI，请先在设置中安装或指定路径"
                  : "尚未完成账号鉴权，请先登录后同步模型"}
              </span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openSettings("models-auth");
                }}
                className="shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
              >
                前往设置
              </button>
            </div>
          )}

        {(isFavoritesTab || previewBaseCatalog.length > 4) && (
          <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
            <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              ref={modelSearchInputRef}
              type="text"
              autoComplete="off"
              aria-label={isFavoritesTab ? "搜索收藏的模型..." : t("searchModels")}
              value={modelSearch}
              onChange={(e) => setModelSearch(e.target.value)}
              placeholder={isFavoritesTab ? "搜索收藏的模型..." : t("searchModels")}
              className="min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-strong)]"
            />
          </div>
        )}

        <div className="max-h-52 overflow-y-auto p-1">
          {isFavoritesTab ? (
            favoriteEntries.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                暂无收藏模型，可点击模型右侧星标收藏
              </div>
            ) : (
              favoriteEntries.map((entry) => {
                const isActiveEntry =
                  entry.providerId === effectiveBackendId &&
                  (effectiveSessionModelId ?? activeModel?.id) === entry.model.id;
                return (
                  <div
                    key={`${entry.providerId}:${entry.model.id}`}
                    className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition-colors ${
                      isActiveEntry
                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <button
                      type="button"
                      aria-current={isActiveEntry ? "true" : undefined}
                      onClick={() => void handlePickModelFromProvider(entry.providerId, entry.model)}
                      className="flex min-w-0 flex-1 flex-col items-start text-left"
                    >
                      <span className="truncate">{entry.model.name}</span>
                      <span className="truncate text-[10px] text-[var(--text-muted)]">
                        {entry.providerLabel}
                      </span>
                    </button>
                    <button
                      type="button"
                      title="取消收藏"
                      aria-label="取消收藏"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        void toggleFavoriteBackendModel(entry.providerId, entry.model.id);
                      }}
                      className="shrink-0 rounded p-1 text-[var(--status-warning)] hover:bg-[var(--bg-surface)]"
                    >
                      <Star className="h-3 w-3 fill-current" />
                    </button>
                  </div>
                );
              })
            )
          ) : (
            <>
              {!isPreviewAgy && isPreviewCurrent && (
                <button
                  type="button"
                  aria-current={!activeModel ? "true" : undefined}
                  onClick={() => {
                    setCustomModelDraft("");
                    void updateSession({
                      id: session.id,
                      modelId: null,
                      thoughtLevel: null,
                    });
                  }}
                  className={`flex w-full flex-col items-start rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                    !activeModel
                      ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="truncate">{t("backendDefaultModelLabel")}</span>
                  <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                    {t("backendDefaultModelDesc", {
                      backend: previewProvider?.label ?? previewProviderId,
                    })}
                  </span>
                </button>
              )}
              {previewFilteredModels.length === 0 ? (
                isPreviewAgy ? (
                  <div className="px-3 py-2 text-xs text-[var(--text-muted)]">
                    {previewBaseCatalog.length === 0 ? defaultModelChipLabel : t("noResults")}
                  </div>
                ) : null
              ) : (
                previewFilteredModels.map((m) => {
                  const itemIsCustomOrch = isCustomOrchestratorModel(m);
                  const itemIsCloudOrch = isCloudOrchestratorModel(m);
                  const itemIsOrch = isAnyOrchestratorModel(m);
                  const isFav = (previewProvider?.favoriteModels ?? []).includes(m.id);
                  const isSelectedRow =
                    isPreviewCurrent && (effectiveSessionModelId ?? activeModel?.id) === m.id;
                  return (
                    <div
                      key={m.id}
                      className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition-colors ${
                        isSelectedRow
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <button
                        type="button"
                        aria-current={isSelectedRow ? "true" : undefined}
                        onClick={() => void handlePickModelFromProvider(previewProviderId, m)}
                        className="flex min-w-0 flex-1 flex-col items-start text-left"
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="truncate">{m.name}</span>
                          {itemIsCustomOrch ? (
                            <span className="shrink-0 rounded bg-[var(--accent-neutral)]/15 px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--accent-neutral)]">
                              {t("orchestratorCustomBadge")}
                            </span>
                          ) : itemIsCloudOrch ? (
                            <span className="shrink-0 rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-muted)]">
                              {t("cloudOrchestratorBadge")}
                            </span>
                          ) : null}
                        </div>
                        {m.description && (
                          <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                            {m.description}
                          </span>
                        )}
                      </button>
                      {!itemIsOrch && (
                        <button
                          type="button"
                          title={isFav ? "取消收藏" : "收藏模型"}
                          aria-label={isFav ? "取消收藏" : "收藏模型"}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            void toggleFavoriteBackendModel(previewProviderId, m.id);
                          }}
                          className={`shrink-0 rounded p-1 transition-colors hover:bg-[var(--bg-surface)] ${
                            isFav
                              ? "text-[var(--status-warning)]"
                              : "text-[var(--text-muted)] opacity-50 hover:opacity-100"
                          }`}
                        >
                          <Star className={`h-3 w-3 ${isFav ? "fill-current" : ""}`} />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>

        {!isFavoritesTab &&
          isPreviewCurrent &&
          (isCustomOrch ? (
            <div className="space-y-2 border-t border-[var(--border-subtle)] px-2.5 py-2.5">
              {effectiveOrchPair && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[var(--text-muted)]">Planner</span>
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {effectiveOrchPair.planner.label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[var(--text-muted)]">Executor</span>
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {effectiveOrchPair.executor.label}
                    </span>
                  </div>
                  {effectiveOrchPair.isSingleModelDegenerate && (
                    <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">
                      {t("orchestratorSameModelHint")}
                    </p>
                  )}
                </div>
              )}
              {isEffectivePlannerAgy && plannerOverrideOptions.length > 0 && (
                <label className="block">
                  <span className="mb-1 block text-[10.5px] font-medium text-[var(--text-muted)]">
                    {t("orchestratorSessionOverrideTitle")}
                  </span>
                  <select
                    aria-label={t("orchestratorSessionOverrideTitle")}
                    value={selectedPlannerOverrideKey}
                    onChange={(e) => {
                      const val = e.target.value;
                      const nextOverrides = {
                        ...(config.sessionOrchestratorOverrides ?? {}),
                      };
                      const keptPlannerBackendId = sessionOrchOverride?.plannerBackendId;
                      if (!val) {
                        if (keptPlannerBackendId) {
                          nextOverrides[session.id] = {
                            plannerBackendId: keptPlannerBackendId,
                            plannerModelId: null,
                            plannerThoughtLevel: null,
                          };
                        } else {
                          delete nextOverrides[session.id];
                        }
                      } else {
                        const hit = plannerOverrideOptions.find((o) => o.key === val);
                        if (!hit) return;
                        nextOverrides[session.id] = {
                          ...(keptPlannerBackendId
                            ? { plannerBackendId: keptPlannerBackendId }
                            : {}),
                          plannerModelId: hit.modelId,
                          plannerThoughtLevel: hit.thoughtLevel,
                        };
                      }
                      void updateConfig({
                        sessionOrchestratorOverrides: nextOverrides,
                      }).then(() => {
                        showToast(t("orchestratorSavedToast"), "success");
                      });
                    }}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] focus-visible:ring-1 focus-visible:ring-[var(--border-strong)]"
                  >
                    <option
                      value=""
                      className="bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    >
                      {t("orchestratorUseGlobalDefault")}
                    </option>
                    {plannerOverrideOptions.map((opt) => (
                      <option
                        key={opt.key}
                        value={opt.key}
                        className="bg-[var(--bg-surface)] text-[var(--text-primary)]"
                      >
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openSettings("models-auth");
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-neutral)] hover:underline"
              >
                <span>{t("configureOrchestratorModels")} →</span>
              </button>
            </div>
          ) : isCloudOrch ? (
            <div className="space-y-1.5 border-t border-[var(--border-subtle)] px-2.5 py-2">
              <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                {t("cloudOrchestratorHint")}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button
                  type="button"
                  onClick={() => {
                    void updateSession({
                      id: session.id,
                      modelId: CUSTOM_ORCHESTRATOR_MODEL_ID,
                      thoughtLevel: null,
                    });
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-neutral)] hover:underline"
                >
                  <span>{t("orchestratorSwitchToCustom")} →</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    openSettings("models-auth");
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:underline"
                >
                  <span>{t("configureOrchestratorModels")} →</span>
                </button>
              </div>
            </div>
          ) : (
            thoughtLevels.length > 0 && (
              <div className="border-t border-[var(--border-subtle)] px-2.5 py-2">
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {t("reasoningLevel")}
                </div>
                <div className="flex flex-wrap gap-1">
                  {!isAgySessionBackend && (
                    <button
                      type="button"
                      onClick={() => {
                        void updateSession({
                          id: session.id,
                          thoughtLevel: null,
                        });
                      }}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                        !session.thoughtLevel
                          ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {t("defaultEffortLabel")}
                    </button>
                  )}
                  {thoughtLevels.map((lvl) => {
                    const isSelected = isAgySessionBackend
                      ? activeThought?.value === lvl.value
                      : session.thoughtLevel === lvl.value;
                    return (
                      <button
                        key={lvl.value}
                        type="button"
                        onClick={() => {
                          void updateSession({
                            id: session.id,
                            thoughtLevel: lvl.value,
                          });
                        }}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                          isSelected
                            ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {lvl.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )
          ))}

        {!isFavoritesTab && !isPreviewAgy && isPreviewCurrent && !isCustomOrch && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const nextModelId = customModelDraft.trim() || null;
              void updateSession({
                id: session.id,
                modelId: nextModelId,
                thoughtLevel: null,
              });
            }}
            className="space-y-1.5 border-t border-[var(--border-subtle)] px-2.5 py-2"
          >
            <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)]">
              {t("customModelIdLabel")}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                autoComplete="off"
                aria-label={t("customModelIdLabel")}
                value={customModelDraft}
                onChange={(e) => setCustomModelDraft(e.target.value)}
                placeholder={t("customModelIdPlaceholder")}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)] focus-visible:ring-1 focus-visible:ring-[var(--border-strong)]"
              />
              <button
                type="submit"
                className="shrink-0 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {t("applyCustomModel")}
              </button>
            </div>
          </form>
        )}

        <div className="border-t border-[var(--border-subtle)] p-1">
          <button
            type="button"
            onClick={() => {
              onClose();
              openSettings("models-auth");
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Settings className="h-3.5 w-3.5" />
            <span>{t("manageModelsInSettings")}</span>
          </button>
        </div>
      </div>
    </div>
  );
});
