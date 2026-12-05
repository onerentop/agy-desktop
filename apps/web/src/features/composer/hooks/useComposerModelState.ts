import {
  buildSelectableModelCatalog,
  formatAgyEffortLabel,
  isAnyOrchestratorModel,
  isCloudOrchestratorModel,
  isConfiguredProviderInstance,
  isCustomOrchestratorModel,
  resolveBackendModelCatalog,
  resolveEffectiveOrchestratorPair,
  type Session,
} from "@agy-desktop/shared";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { buildCompactPlannerBadge } from "../composerUtils.ts";

export function useComposerModelState(session: Session) {
  const { t } = useTranslation();
  const defaultBackendId = useAppStore((s) => s.config.defaultBackendId);
  const agentBackends = useAppStore((s) => s.config.agentBackends);
  const sessionOrchOverride = useAppStore(
    (s) => s.config.sessionOrchestratorOverrides?.[session.id] ?? null,
  );
  const learnedBackendModelOptions = useAppStore((s) => s.config.learnedBackendModelOptions);
  const orchestratorSettings = useAppStore((s) => s.config.orchestratorSettings);
  const cachedCliModelLabels = useAppStore((s) => s.config.cachedCliModelLabels);
  const defaultModelId = useAppStore((s) => s.config.defaultModelId);
  const defaultThoughtLevel = useAppStore((s) => s.config.defaultThoughtLevel);
  const models = useAppStore((s) => s.models);
  const backendModels = useAppStore((s) => s.backendModels);
  const backends = useAppStore((s) => s.backends);

  const effectiveBackendId = session.backendId ?? defaultBackendId ?? "antigravity";

  const persistedBackendIds = useMemo(
    () => new Set((agentBackends ?? []).map((b) => b.id)),
    [agentBackends],
  );

  const enabledConfiguredProviders = useMemo(
    () => backends.filter((b) => isConfiguredProviderInstance(b, persistedBackendIds) && b.enabled),
    [backends, persistedBackendIds],
  );

  const availableBackends = useMemo(
    () => enabledConfiguredProviders.filter((b) => b.available),
    [enabledConfiguredProviders],
  );

  const activeBackend = useMemo(
    () => backends.find((b) => b.id === effectiveBackendId) ?? null,
    [backends, effectiveBackendId],
  );

  const showBackendChip =
    enabledConfiguredProviders.length >= 2 || effectiveBackendId !== "antigravity";

  const backendLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const b of backends) {
      map[b.id] = b.label;
    }
    return map;
  }, [backends]);

  const isAgySessionBackend = effectiveBackendId === "antigravity";

  const resolvedBackendModelsMap = useMemo(() => {
    const map: Record<string, typeof models> = {};
    for (const b of backends) {
      map[b.id] = resolveBackendModelCatalog({
        backendId: b.id,
        backendKind: b.kind,
        agyModels: models,
        cachedBackendModels: backendModels,
        customModels: b.customModels,
        learnedOptions: learnedBackendModelOptions?.[b.id],
      });
    }
    if (!map[effectiveBackendId]) {
      map[effectiveBackendId] = resolveBackendModelCatalog({
        backendId: effectiveBackendId,
        backendKind: activeBackend?.kind ?? null,
        agyModels: models,
        cachedBackendModels: backendModels,
        customModels: activeBackend?.customModels,
        learnedOptions: learnedBackendModelOptions?.[effectiveBackendId],
      });
    }
    return map;
  }, [
    backends,
    models,
    backendModels,
    effectiveBackendId,
    activeBackend?.kind,
    activeBackend?.customModels,
    learnedBackendModelOptions,
  ]);

  const currentBackendModels = resolvedBackendModelsMap[effectiveBackendId] ?? [];

  const agyOnlyModelIdSet = useMemo(
    () => new Set(models.filter((m) => !isCustomOrchestratorModel(m)).map((m) => m.id)),
    [models],
  );

  const effectiveSessionModelId =
    !isAgySessionBackend &&
    session.modelId &&
    !isCustomOrchestratorModel(session.modelId) &&
    !currentBackendModels.some((m) => m.id === session.modelId) &&
    (isCloudOrchestratorModel(session.modelId) || agyOnlyModelIdSet.has(session.modelId))
      ? null
      : session.modelId;

  const selectableModels = useMemo(() => {
    const fullCatalog = buildSelectableModelCatalog(
      models,
      orchestratorSettings,
      sessionOrchOverride,
      cachedCliModelLabels,
      {
        sessionBackendId: effectiveBackendId,
        backendLabels,
      },
    );
    if (isAgySessionBackend) {
      return fullCatalog;
    }
    const orchItems = fullCatalog.filter((m) => isCustomOrchestratorModel(m));
    const nonAgyCatalog = [...orchItems, ...currentBackendModels];
    if (
      effectiveSessionModelId &&
      !isCustomOrchestratorModel(effectiveSessionModelId) &&
      !nonAgyCatalog.some((m) => m.id === effectiveSessionModelId)
    ) {
      nonAgyCatalog.push({
        id: effectiveSessionModelId,
        name: effectiveSessionModelId,
        thoughtLevels: [],
      });
    }
    return nonAgyCatalog;
  }, [
    models,
    currentBackendModels,
    orchestratorSettings,
    sessionOrchOverride,
    cachedCliModelLabels,
    effectiveBackendId,
    backendLabels,
    isAgySessionBackend,
    effectiveSessionModelId,
  ]);

  const activeModel = useMemo(() => {
    if (isAgySessionBackend) {
      return (
        selectableModels.find((m) => m.id === (effectiveSessionModelId ?? defaultModelId)) ??
        selectableModels[0] ??
        null
      );
    }
    const targetId =
      effectiveSessionModelId ??
      (isCustomOrchestratorModel(defaultModelId) ? defaultModelId : null);
    return targetId ? (selectableModels.find((m) => m.id === targetId) ?? null) : null;
  }, [isAgySessionBackend, selectableModels, effectiveSessionModelId, defaultModelId]);

  const defaultModelChipLabel = isAgySessionBackend
    ? t("defaultModelLabel")
    : t("backendDefaultModelLabel");

  const isCustomOrch = isCustomOrchestratorModel(activeModel);
  const isCloudOrch = isCloudOrchestratorModel(activeModel);
  const isOrchestratorModel = isAnyOrchestratorModel(activeModel);

  const defaultBackendThoughtLevels = useMemo(
    () => currentBackendModels.find((m) => m.thoughtLevels.length > 0)?.thoughtLevels ?? [],
    [currentBackendModels],
  );

  const thoughtLevels = isOrchestratorModel
    ? []
    : isAgySessionBackend
      ? (activeModel?.thoughtLevels ?? [])
      : activeModel
        ? activeModel.thoughtLevels
        : defaultBackendThoughtLevels;

  const activeThought = isAgySessionBackend
    ? (thoughtLevels.find((l) => l.value === (session.thoughtLevel ?? defaultThoughtLevel)) ??
      thoughtLevels[0] ??
      null)
    : session.thoughtLevel
      ? (thoughtLevels.find((l) => l.value === session.thoughtLevel) ?? {
          value: session.thoughtLevel,
          label: formatAgyEffortLabel(session.thoughtLevel),
        })
      : null;

  const effectiveOrchPair = useMemo(
    () =>
      resolveEffectiveOrchestratorPair({
        models,
        settings: orchestratorSettings,
        sessionOverride: sessionOrchOverride,
        cliLabels: cachedCliModelLabels,
        sessionBackendId: effectiveBackendId,
        backendLabels,
        backendModels: resolvedBackendModelsMap,
      }),
    [
      models,
      orchestratorSettings,
      sessionOrchOverride,
      cachedCliModelLabels,
      effectiveBackendId,
      backendLabels,
      resolvedBackendModelsMap,
    ],
  );

  const plannerModelId = effectiveOrchPair?.planner.modelId;
  const executorModelId = effectiveOrchPair?.executor.modelId;
  const orchestratorModels = useMemo(
    () =>
      isCustomOrch && plannerModelId && executorModelId
        ? {
            plannerModelId,
            executorModelId,
          }
        : undefined,
    [isCustomOrch, plannerModelId, executorModelId],
  );

  const compactPlannerBadge = useMemo(
    () => buildCompactPlannerBadge(effectiveOrchPair, t("orchestratorCustomBadge")),
    [effectiveOrchPair, t],
  );

  return {
    models,
    backends,
    sessionOrchOverride,
    effectiveBackendId,
    enabledConfiguredProviders,
    availableBackends,
    activeBackend,
    showBackendChip,
    backendLabels,
    isAgySessionBackend,
    resolvedBackendModelsMap,
    effectiveSessionModelId,
    selectableModels,
    activeModel,
    defaultModelChipLabel,
    isCustomOrch,
    isCloudOrch,
    thoughtLevels,
    activeThought,
    effectiveOrchPair,
    orchestratorModels,
    compactPlannerBadge,
  };
}
