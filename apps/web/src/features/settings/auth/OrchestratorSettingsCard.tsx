import {
  type AgentBackendStatus,
  formatAgyEffortLabel,
  getSupportedEffortsForModel,
  type ModelOption,
  type resolveEffectiveOrchestratorPair,
} from "@agy-desktop/shared";
import { Check, ChevronDown, RefreshCw, RotateCcw, Workflow } from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

type EffectiveOrchestratorPair = NonNullable<ReturnType<typeof resolveEffectiveOrchestratorPair>>;

export function OrchestratorSettingsCard({
  orchSectionRef,
  effectivePair,
  standardModels,
  enabledBackends,
  backendLabels,
  resolvedBackendModelsMap,
}: {
  orchSectionRef: RefObject<HTMLDivElement | null>;
  effectivePair: EffectiveOrchestratorPair;
  standardModels: ModelOption[];
  enabledBackends: AgentBackendStatus[];
  backendLabels: Record<string, string>;
  resolvedBackendModelsMap: Record<string, ModelOption[]>;
}) {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const refreshBackendModels = useAppStore((s) => s.refreshBackendModels);
  const showToast = useAppStore((s) => s.showToast);

  const [orchPopoverRole, setOrchPopoverRole] = useState<"planner" | "executor" | null>(null);
  const [orchCustomModelDraft, setOrchCustomModelDraft] = useState("");
  const [orchSyncingBackend, setOrchSyncingBackend] = useState(false);

  useEffect(() => {
    if (!orchPopoverRole) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-orch-popover]")) {
        setOrchPopoverRole(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOrchPopoverRole(null);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [orchPopoverRole]);

  const handleSelectOrchBackend = async (
    role: "planner" | "executor",
    backendId: string | null,
  ) => {
    const normalized = backendId?.trim() || null;
    const isSwitchingToNonAgy = Boolean(normalized && normalized !== "antigravity");
    const nextSettings =
      role === "planner"
        ? {
            ...config.orchestratorSettings,
            plannerBackendId: normalized,
            ...(isSwitchingToNonAgy ? { plannerModelId: null, plannerThoughtLevel: null } : {}),
          }
        : {
            ...config.orchestratorSettings,
            executorBackendId: normalized,
            ...(isSwitchingToNonAgy ? { executorModelId: null, executorThoughtLevel: null } : {}),
          };
    setOrchCustomModelDraft("");
    await updateConfig({ orchestratorSettings: nextSettings });
    showToast(t("orchestratorSavedToast"), "success");
  };

  const handleSelectOrchRole = async (
    role: "planner" | "executor",
    modelId: string,
    thoughtLevel?: string | null,
  ) => {
    const normalizedModel = modelId.trim();
    const targetModel = normalizedModel
      ? standardModels.find((m) => m.id === normalizedModel)
      : undefined;
    const supported = targetModel
      ? getSupportedEffortsForModel(targetModel, config.cachedCliModelLabels)
      : [];
    const currentThought =
      role === "planner"
        ? (config.orchestratorSettings.plannerThoughtLevel ?? effectivePair.planner.thoughtLevel)
        : (config.orchestratorSettings.executorThoughtLevel ?? effectivePair.executor.thoughtLevel);
    const fallbackDefault = role === "planner" ? "high" : "medium";
    const resolvedThought = thoughtLevel
      ? thoughtLevel
      : targetModel
        ? currentThought && supported.some((e) => e.value === currentThought)
          ? currentThought
          : supported.some((e) => e.value === fallbackDefault)
            ? fallbackDefault
            : (supported[0]?.value ?? null)
        : null;

    const nextSettings =
      role === "planner"
        ? {
            ...config.orchestratorSettings,
            plannerModelId: normalizedModel || null,
            plannerThoughtLevel: normalizedModel ? resolvedThought : null,
          }
        : {
            ...config.orchestratorSettings,
            executorModelId: normalizedModel || null,
            executorThoughtLevel: normalizedModel ? resolvedThought : null,
          };
    await updateConfig({ orchestratorSettings: nextSettings });
    showToast(t("orchestratorSavedToast"), "success");
  };

  const handleResetOrchDefaults = async () => {
    setOrchPopoverRole(null);
    await updateConfig({
      orchestratorSettings: {
        plannerBackendId: null,
        plannerModelId: null,
        plannerThoughtLevel: null,
        executorBackendId: null,
        executorModelId: null,
        executorThoughtLevel: null,
      },
    });
    showToast(t("orchestratorSavedToast"), "success");
  };

  return (
    <div
      ref={orchSectionRef}
      className="mt-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Workflow className="h-3.5 w-3.5 text-[var(--accent-neutral)]" />
            <span>{t("orchestratorSettingsTitle")}</span>
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
            {t("orchestratorSettingsSubtitle")}
          </p>
        </div>
        {(effectivePair.hasCustomPlanner || effectivePair.hasCustomExecutor) && (
          <button
            type="button"
            onClick={() => void handleResetOrchDefaults()}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{t("orchestratorResetDefault")}</span>
          </button>
        )}
      </div>

      <div className="mt-2.5 divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        {(
          [
            {
              role: "planner" as const,
              titleKey: "orchestratorModelRowTitle",
              descKey: "orchestratorModelRowDesc",
              info: effectivePair.planner,
            },
            {
              role: "executor" as const,
              titleKey: "executorModelRowTitle",
              descKey: "executorModelRowDesc",
              info: effectivePair.executor,
            },
          ] as const
        ).map((row) => {
          const activeRoleModel =
            standardModels.find((m) => m.id === row.info.modelId) ?? standardModels[0] ?? null;
          const supportedEfforts = activeRoleModel
            ? getSupportedEffortsForModel(activeRoleModel, config.cachedCliModelLabels)
            : [];
          const isOpen = orchPopoverRole === row.role;
          const roleBackendId = row.info.backendId ?? null;
          const isNonAgyBackend = Boolean(roleBackendId && roleBackendId !== "antigravity");
          const roleBackendLabel = roleBackendId
            ? (backendLabels[roleBackendId] ?? roleBackendId)
            : null;
          return (
            <div
              key={row.role}
              className="flex flex-col gap-2.5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1 pr-2">
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  {t(row.titleKey)}
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                  {t(row.descKey)}
                </p>
              </div>

              <div className="relative shrink-0 self-start sm:self-center" data-orch-popover>
                <button
                  type="button"
                  onClick={() => {
                    setOrchCustomModelDraft(isNonAgyBackend ? row.info.modelId : "");
                    setOrchPopoverRole(isOpen ? null : row.role);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors ${
                    isOpen
                      ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  {roleBackendLabel && (
                    <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                      {roleBackendLabel}
                    </span>
                  )}
                  <span className="font-medium">{row.info.modelName}</span>
                  {row.info.thoughtLevel && (
                    <span className="text-[var(--text-muted)]">
                      {formatAgyEffortLabel(row.info.thoughtLevel)}
                    </span>
                  )}
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                </button>

                {isOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-40 mt-1.5 w-76 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-2 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                  >
                    {enabledBackends.length > 0 && (
                      <div className="mb-2 border-b border-[var(--border-subtle)] pb-2">
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          运行后端 (Backend)
                        </div>
                        <div className="flex flex-wrap gap-1">
                          <button
                            type="button"
                            onClick={() => void handleSelectOrchBackend(row.role, null)}
                            className={`rounded-full border px-2 py-0.5 text-[10.5px] transition-colors ${
                              !roleBackendId
                                ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            跟随会话
                          </button>
                          {enabledBackends.map((b) => {
                            const activeB = roleBackendId === b.id;
                            return (
                              <button
                                key={b.id}
                                type="button"
                                onClick={() => void handleSelectOrchBackend(row.role, b.id)}
                                className={`rounded-full border px-2 py-0.5 text-[10.5px] transition-colors ${
                                  activeB
                                    ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                }`}
                              >
                                {b.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {isNonAgyBackend && roleBackendId ? (
                      (() => {
                        const roleModels = resolvedBackendModelsMap[roleBackendId] ?? [];
                        const selectedNonAgyModel = roleModels.find(
                          (m) => m.id === row.info.modelId,
                        );
                        const nonAgyEfforts = selectedNonAgyModel?.thoughtLevels.length
                          ? selectedNonAgyModel.thoughtLevels
                          : (roleModels.find((m) => m.thoughtLevels.length > 0)?.thoughtLevels ??
                            []);
                        return (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2 px-1">
                              <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                                {roleBackendLabel}
                              </span>
                              <button
                                type="button"
                                disabled={orchSyncingBackend}
                                onClick={() => {
                                  setOrchSyncingBackend(true);
                                  void refreshBackendModels(roleBackendId)
                                    .then((res) => {
                                      if (!res.ok) {
                                        showToast(res.error ?? "同步模型失败", "error");
                                      } else if (res.count > 0) {
                                        showToast(
                                          t("backendModelsSyncedToast", {
                                            backend: roleBackendLabel ?? roleBackendId,
                                            count: res.count,
                                          }),
                                          "success",
                                        );
                                      } else {
                                        showToast(
                                          t("backendModelsPresetToast", {
                                            backend: roleBackendLabel ?? roleBackendId,
                                          }),
                                          "info",
                                        );
                                      }
                                    })
                                    .finally(() => setOrchSyncingBackend(false));
                                }}
                                className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`h-3 w-3 ${orchSyncingBackend ? "animate-spin" : ""}`}
                                />
                                <span>
                                  {orchSyncingBackend
                                    ? t("syncingBackendModels")
                                    : t("syncBackendModels")}
                                </span>
                              </button>
                            </div>
                            <div className="max-h-40 space-y-0.5 overflow-y-auto">
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  void handleSelectOrchRole(row.role, "", null);
                                  setOrchPopoverRole(null);
                                }}
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                  !row.info.modelId
                                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                }`}
                              >
                                <span>使用后端默认模型 (Default)</span>
                                {!row.info.modelId && <Check className="h-3.5 w-3.5 shrink-0" />}
                              </button>
                              {roleModels.map((m) => {
                                const picked = m.id === row.info.modelId;
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      const defaultEff =
                                        m.thoughtLevels.length > 0
                                          ? (m.thoughtLevels.find(
                                              (e) =>
                                                e.value ===
                                                (row.role === "planner" ? "high" : "medium"),
                                            )?.value ??
                                            m.thoughtLevels[0]?.value ??
                                            null)
                                          : null;
                                      void handleSelectOrchRole(row.role, m.id, defaultEff);
                                    }}
                                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                      picked
                                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                    }`}
                                  >
                                    <span className="truncate">{m.name}</span>
                                    {picked && <Check className="h-3.5 w-3.5 shrink-0" />}
                                  </button>
                                );
                              })}
                            </div>
                            {nonAgyEfforts.length > 0 && (
                              <div className="border-t border-[var(--border-subtle)] pt-2">
                                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                                  {t("reasoningLevel")}
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void handleSelectOrchRole(row.role, row.info.modelId, null);
                                    }}
                                    className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                      !row.info.thoughtLevel
                                        ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                        : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                    }`}
                                  >
                                    {t("defaultEffortLabel")}
                                  </button>
                                  {nonAgyEfforts.map((eff) => {
                                    const effSelected = row.info.thoughtLevel === eff.value;
                                    return (
                                      <button
                                        key={eff.value}
                                        type="button"
                                        onClick={() => {
                                          void handleSelectOrchRole(
                                            row.role,
                                            row.info.modelId,
                                            eff.value,
                                          );
                                          setOrchPopoverRole(null);
                                        }}
                                        className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                          effSelected
                                            ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                            : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                        }`}
                                      >
                                        {eff.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                            <div className="flex items-center gap-1.5 border-t border-[var(--border-subtle)] px-1 pt-2">
                              <input
                                type="text"
                                value={orchCustomModelDraft}
                                onChange={(ev) => setOrchCustomModelDraft(ev.target.value)}
                                onKeyDown={(ev) => {
                                  if (ev.key === "Enter") {
                                    ev.preventDefault();
                                    void handleSelectOrchRole(row.role, orchCustomModelDraft, null);
                                    setOrchPopoverRole(null);
                                  }
                                }}
                                placeholder="可选模型 ID（如 gpt-5.4 / claude-opus-4-6）"
                                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-neutral)]"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  void handleSelectOrchRole(row.role, orchCustomModelDraft, null);
                                  setOrchPopoverRole(null);
                                }}
                                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                              >
                                应用
                              </button>
                            </div>
                          </div>
                        );
                      })()
                    ) : (
                      <>
                        <div className="max-h-48 space-y-0.5 overflow-y-auto">
                          {standardModels.map((m) => {
                            const picked = m.id === row.info.modelId;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                role="menuitem"
                                onClick={() => void handleSelectOrchRole(row.role, m.id)}
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                  picked
                                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                }`}
                              >
                                <span className="truncate">{m.name}</span>
                                {picked && <Check className="h-3.5 w-3.5 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                        {supportedEfforts.length > 0 && activeRoleModel && (
                          <div className="mt-2 border-t border-[var(--border-subtle)] pt-2">
                            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                              {t("reasoningLevel")}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {supportedEfforts.map((eff) => {
                                const effSelected = row.info.thoughtLevel === eff.value;
                                return (
                                  <button
                                    key={eff.value}
                                    type="button"
                                    onClick={() => {
                                      void handleSelectOrchRole(
                                        row.role,
                                        activeRoleModel.id,
                                        eff.value,
                                      );
                                      setOrchPopoverRole(null);
                                    }}
                                    className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                      effSelected
                                        ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                        : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                    }`}
                                  >
                                    {eff.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {effectivePair.isSingleModelDegenerate && (
        <p className="mt-2 rounded-lg bg-[var(--bg-hover)]/60 px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
          {t("orchestratorSameModelHint")}
        </p>
      )}
    </div>
  );
}
