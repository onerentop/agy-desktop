import { z } from "zod";
import type { CliModelLabel, ModelOption } from "./common.ts";

export const OrchestratorSettingsSchema = z.object({
  plannerBackendId: z.string().nullable().default(null),
  plannerModelId: z.string().nullable().default(null),
  plannerThoughtLevel: z.string().nullable().default(null),
  executorBackendId: z.string().nullable().default(null),
  executorModelId: z.string().nullable().default(null),
  executorThoughtLevel: z.string().nullable().default(null),
});
export type OrchestratorSettings = z.infer<typeof OrchestratorSettingsSchema>;

export const DEFAULT_ORCHESTRATOR_SETTINGS: OrchestratorSettings = {
  plannerBackendId: null,
  plannerModelId: null,
  plannerThoughtLevel: null,
  executorBackendId: null,
  executorModelId: null,
  executorThoughtLevel: null,
};

export const SessionOrchestratorOverrideSchema = z.object({
  plannerBackendId: z.string().nullable().optional(),
  plannerModelId: z.string().nullable().default(null),
  plannerThoughtLevel: z.string().nullable().default(null),
});
export type SessionOrchestratorOverride = z.infer<typeof SessionOrchestratorOverrideSchema>;

export const CUSTOM_ORCHESTRATOR_MODEL_ID = "agy-custom-orchestrator";

const EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"] as const;
const EFFORT_DISPLAY_MAP: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra (XHigh)",
  max: "Max",
};

/**
 * Formats an internal reasoning effort value into the exact capitalized suffix
 * expected by `agy` CLI model labels (notably mapping `xhigh` -> `"XHigh"`).
 */
export function formatAgyEffortLabel(effort: string): string {
  const norm = effort.trim().toLowerCase();
  if (norm === "low") return "Low";
  if (norm === "medium") return "Medium";
  if (norm === "high") return "High";
  if (norm === "xhigh") return "XHigh";
  if (norm === "max") return "Max";
  return norm ? norm.charAt(0).toUpperCase() + norm.slice(1) : "High";
}

/**
 * Parses `agy models` stdout (`<id>\t<label>` lines), ignoring status lines and deduplicating by id.
 */
export function parseAgyModelsOutput(raw: string): CliModelLabel[] {
  const seen = new Set<string>();
  const out: CliModelLabel[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const tabIdx = rawLine.indexOf("\t");
    if (tabIdx <= 0) continue;
    const id = rawLine.slice(0, tabIdx).trim();
    const label = rawLine.slice(tabIdx + 1).trim();
    if (!id || !label || /\s/.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label });
  }
  return out;
}

/**
 * Returns supported reasoning efforts for a base model, preferring probed CLI `<id>-<effort>`
 * labels when available and filtering spurious `xhigh` from models other than Neon/Hydrogen.
 */
export function getSupportedEffortsForModel(
  model: ModelOption,
  cliLabels?: readonly CliModelLabel[],
): Array<{ value: string; label: string }> {
  if (cliLabels && cliLabels.length > 0) {
    const prefix = `${model.id.toLowerCase()}-`;
    const matched = new Set<string>();
    for (const item of cliLabels) {
      const lowerId = item.id.toLowerCase();
      if (!lowerId.startsWith(prefix)) continue;
      const suffix = lowerId.slice(prefix.length);
      if ((EFFORT_ORDER as readonly string[]).includes(suffix)) {
        matched.add(suffix);
      }
    }
    if (matched.size > 0) {
      return EFFORT_ORDER.filter((eff) => matched.has(eff)).map((eff) => ({
        value: eff,
        label: EFFORT_DISPLAY_MAP[eff] ?? formatAgyEffortLabel(eff),
      }));
    }
  }

  const allowsXHigh = /(?:^|-)neon(?:$|-)|(?:^|-)hydrogen(?:$|-)/i.test(model.id);
  const filteredLevels = (model.thoughtLevels ?? [])
    .filter((lvl) => {
      const v = lvl.value.trim().toLowerCase();
      if (!v) return false;
      if (v === "xhigh" && !allowsXHigh) return false;
      return true;
    })
    .map((lvl) => {
      const v = lvl.value.trim().toLowerCase();
      return {
        value: v,
        label: EFFORT_DISPLAY_MAP[v] ?? lvl.label,
      };
    });

  if (filteredLevels.length > 0) {
    return filteredLevels;
  }

  return [
    { value: "low", label: "Low" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
  ];
}

/**
 * Resolves a Planner/Executor role selection into the exact CLI model label required
 * by `settings.json`'s `"orchestrator"` block (e.g. `"Claude Opus 5.5 (High)"`).
 */
export function resolveOrchestratorRoleLabel(
  modelId: string | null | undefined,
  thoughtLevel: string | null | undefined,
  models: readonly ModelOption[],
  cliLabels?: readonly CliModelLabel[],
): string | null {
  const trimmed = modelId?.trim() ?? "";
  if (!trimmed) return null;
  if (isAnyOrchestratorModel(trimmed)) return null;

  const matchedModel = models.find((m) => m.id === trimmed);
  if (matchedModel && isAnyOrchestratorModel(matchedModel)) return null;

  if (/\([^)]+\)\s*$/.test(trimmed)) {
    return trimmed;
  }

  const wantedEffort = thoughtLevel?.trim().toLowerCase() || "high";
  const lowerId = trimmed.toLowerCase();

  if (cliLabels && cliLabels.length > 0) {
    const exactId = `${lowerId}-${wantedEffort}`;
    const exact = cliLabels.find((item) => item.id.toLowerCase() === exactId);
    if (exact) return exact.label;

    const prefix = `${lowerId}-`;
    const familyMatches = cliLabels.filter((item) => item.id.toLowerCase().startsWith(prefix));
    if (familyMatches.length > 0) {
      const highFallback = familyMatches.find((item) => item.id.toLowerCase() === `${prefix}high`);
      return (highFallback ?? familyMatches[0])?.label ?? null;
    }
  }

  const fallbackModel: ModelOption = matchedModel ?? {
    id: trimmed,
    name: trimmed,
    thoughtLevels: [],
  };
  const supported = getSupportedEffortsForModel(fallbackModel, cliLabels);
  const chosenEffort = supported.some((e) => e.value === wantedEffort)
    ? wantedEffort
    : (supported.find((e) => e.value === "high")?.value ?? supported[0]?.value ?? "high");
  const baseName = fallbackModel.name.replace(/\s*\([^)]+\)\s*$/, "").trim() || trimmed;
  return `${baseName} (${formatAgyEffortLabel(chosenEffort)})`;
}

/**
 * Builds the `"orchestrator"` object for `agy`'s `settings.json`, omitting unset roles and
 * returning `null` when both Planner and Executor fall back to Antigravity defaults.
 */
export function buildAgyOrchestratorSettingsPayload(
  settings: OrchestratorSettings | null | undefined,
  models: readonly ModelOption[],
  cliLabels?: readonly CliModelLabel[],
): { planner?: string; executor?: string } | null {
  if (!settings) return null;
  const planner = resolveOrchestratorRoleLabel(
    settings.plannerModelId,
    settings.plannerThoughtLevel,
    models,
    cliLabels,
  );
  const executor = resolveOrchestratorRoleLabel(
    settings.executorModelId,
    settings.executorThoughtLevel,
    models,
    cliLabels,
  );
  if (!planner && !executor) return null;
  return {
    ...(planner ? { planner } : {}),
    ...(executor ? { executor } : {}),
  };
}

/**
 * Returns true for Antigravity server-managed cloud orchestrator models
 * (e.g. `gemini-pro-orchestrator-neon`, `gemini-pro-orchestrator`, `gemini-pro-orchestrator-argon`),
 * whose routing and reasoning depth are managed automatically server-side without a `thought_level` option.
 */
export function isCloudOrchestratorModel(
  modelOrId: { id?: string | null; name?: string | null } | string | null | undefined,
): boolean {
  if (!modelOrId) return false;
  if (isCustomOrchestratorModel(modelOrId)) return false;
  if (typeof modelOrId === "string") {
    return /orchestrator/i.test(modelOrId);
  }
  const id = modelOrId.id ?? "";
  const name = modelOrId.name ?? "";
  return /orchestrator/i.test(id) || /^orchestrator\b/i.test(name.trim());
}

/**
 * Returns true for the AGY Desktop locally coordinated Custom Orchestrator model (`agy-custom-orchestrator`).
 */
export function isCustomOrchestratorModel(
  modelOrId: { id?: string | null; name?: string | null } | string | null | undefined,
): boolean {
  if (!modelOrId) return false;
  if (typeof modelOrId === "string") {
    return modelOrId.trim() === CUSTOM_ORCHESTRATOR_MODEL_ID;
  }
  return (modelOrId.id?.trim() ?? "") === CUSTOM_ORCHESTRATOR_MODEL_ID;
}

/**
 * Returns true for any orchestrator model (either custom local Plan-and-Execute or server-side cloud preset).
 */
export function isAnyOrchestratorModel(
  modelOrId: { id?: string | null; name?: string | null } | string | null | undefined,
): boolean {
  return isCustomOrchestratorModel(modelOrId) || isCloudOrchestratorModel(modelOrId);
}

/**
 * Builds the virtual `ModelOption` representing AGY Desktop's configurable Plan-and-Execute Orchestrator.
 */
export function createCustomOrchestratorModelOption(pairSummary?: string | null): ModelOption {
  return {
    id: CUSTOM_ORCHESTRATOR_MODEL_ID,
    name: "Orchestrator",
    description: pairSummary?.trim() || "Plan-and-Execute (Planner → Executor)",
    thoughtLevels: [],
  };
}

export interface ResolvedOrchestratorRole {
  backendId: string | null;
  modelId: string;
  thoughtLevel: string | null;
  modelName: string;
  label: string;
}

export interface EffectiveOrchestratorPair {
  planner: ResolvedOrchestratorRole;
  executor: ResolvedOrchestratorRole;
  isSingleModelDegenerate: boolean;
  hasCustomPlanner: boolean;
  hasCustomExecutor: boolean;
  hasSessionOverride: boolean;
}

/**
 * Resolves the effective Planner and Executor backends, models & reasoning levels for
 * `agy-custom-orchestrator`, applying per-session Planner override first, then global
 * `orchestratorSettings`, then platform defaults (`Gemini 4 Neon High` / `Gemini 4 Hydrogen Medium`).
 */
export function resolveEffectiveOrchestratorPair(input: {
  settings?: OrchestratorSettings | null;
  sessionOverride?: SessionOrchestratorOverride | null;
  models: readonly ModelOption[];
  cliLabels?: readonly CliModelLabel[];
  sessionBackendId?: string | null;
  backendLabels?: Readonly<Record<string, string>>;
  backendModels?: Readonly<Record<string, readonly ModelOption[]>>;
}): EffectiveOrchestratorPair | null {
  const normalizeBackendId = (val: string | null | undefined): string | null => {
    const trimmed = val?.trim();
    return trimmed ? trimmed : null;
  };
  const sessionBackend = normalizeBackendId(input.sessionBackendId) ?? "antigravity";
  const overridePlannerBackendId = normalizeBackendId(input.sessionOverride?.plannerBackendId);
  const customPlannerBackendId = normalizeBackendId(input.settings?.plannerBackendId);
  const customExecutorBackendId = normalizeBackendId(input.settings?.executorBackendId);

  const plannerBackendId = overridePlannerBackendId ?? customPlannerBackendId;
  const executorBackendId = customExecutorBackendId;
  const effPlannerBackend = plannerBackendId ?? sessionBackend;
  const effExecutorBackend = executorBackendId ?? sessionBackend;

  const standardModels = input.models.filter((m) => !isAnyOrchestratorModel(m));
  if (
    standardModels.length === 0 &&
    effPlannerBackend === "antigravity" &&
    effExecutorBackend === "antigravity"
  ) {
    return null;
  }

  const findPreferred = (preferredIds: readonly string[]): ModelOption | null => {
    for (const id of preferredIds) {
      const hit = standardModels.find((m) => m.id === id);
      if (hit) return hit;
    }
    return standardModels[0] ?? null;
  };

  const defaultPlannerModel = findPreferred([
    "gemini-4-neon",
    "gemini-4-carbon",
    "claude-opus-5-5",
  ]);
  const defaultExecutorModel = findPreferred(["gemini-4-hydrogen", "claude-sonnet-5-5"]);

  const overridePlannerModelId = input.sessionOverride?.plannerModelId?.trim() || null;
  const customPlannerModelId = input.settings?.plannerModelId?.trim() || null;
  const customExecutorModelId = input.settings?.executorModelId?.trim() || null;

  const hasSessionOverride = Boolean(overridePlannerBackendId || overridePlannerModelId);
  const hasCustomPlanner = Boolean(customPlannerBackendId || customPlannerModelId);
  const hasCustomExecutor = Boolean(customExecutorBackendId || customExecutorModelId);

  const pickEffort = (
    model: ModelOption | null,
    wanted: string | null | undefined,
    fallback: string,
  ): string | null => {
    if (!model) {
      const req = wanted?.trim().toLowerCase();
      return req || null;
    }
    const supported = getSupportedEffortsForModel(model, input.cliLabels);
    if (supported.length === 0) return null;
    const req = wanted?.trim().toLowerCase() ?? "";
    if (req && supported.some((s) => s.value === req)) return req;
    if (supported.some((s) => s.value === fallback)) return fallback;
    if (supported.some((s) => s.value === "high")) return "high";
    return supported[0]?.value ?? null;
  };

  const resolveRole = (role: {
    effectiveBackend: string;
    configuredBackendId: string | null;
    explicitModelId: string | null;
    fallbackModel: ModelOption | null;
    wantedEffort: string | null | undefined;
    fallbackEffort: string;
  }): ResolvedOrchestratorRole | null => {
    const backendDisplayName =
      input.backendLabels?.[role.effectiveBackend]?.trim() || role.effectiveBackend;
    if (role.effectiveBackend !== "antigravity") {
      const backendCatalog = input.backendModels?.[role.effectiveBackend] ?? [];
      const explicit = role.explicitModelId?.trim() || "";
      const matched = explicit ? backendCatalog.find((m) => m.id === explicit) : undefined;
      const modelId = explicit;
      const modelName = matched?.name ?? (explicit || "Default");
      const reqEffort = role.wantedEffort?.trim().toLowerCase() || null;
      let thoughtLevel: string | null = null;
      if (matched && matched.thoughtLevels.length > 0) {
        if (
          reqEffort &&
          matched.thoughtLevels.some((lvl) => lvl.value.toLowerCase() === reqEffort)
        ) {
          thoughtLevel = reqEffort;
        } else if (reqEffort) {
          thoughtLevel = reqEffort;
        } else if (explicit) {
          const fallbackMatch = matched.thoughtLevels.find(
            (lvl) => lvl.value.toLowerCase() === role.fallbackEffort.toLowerCase(),
          );
          thoughtLevel = fallbackMatch?.value ?? matched.thoughtLevels[0]?.value ?? null;
        }
      } else if (reqEffort) {
        thoughtLevel = reqEffort;
      }
      const modelSuffix = thoughtLevel
        ? `${modelName} (${formatAgyEffortLabel(thoughtLevel)})`
        : modelName;
      const label = `${backendDisplayName} · ${modelSuffix}`;
      return {
        backendId: role.configuredBackendId,
        modelId,
        thoughtLevel,
        modelName,
        label,
      };
    }

    const matched = role.explicitModelId
      ? standardModels.find((m) => m.id === role.explicitModelId)
      : undefined;
    const model = matched ?? role.fallbackModel;
    if (!model) return null;
    const thoughtLevel = pickEffort(model, role.wantedEffort, role.fallbackEffort);
    const label = thoughtLevel
      ? `${model.name} (${formatAgyEffortLabel(thoughtLevel)})`
      : model.name;
    return {
      backendId: role.configuredBackendId,
      modelId: model.id,
      thoughtLevel,
      modelName: model.name,
      label,
    };
  };

  const plannerExplicitModel =
    overridePlannerModelId ?? (overridePlannerBackendId ? null : customPlannerModelId);
  const rawPlannerEffort = hasSessionOverride
    ? input.sessionOverride?.plannerThoughtLevel
    : input.settings?.plannerThoughtLevel;

  const planner = resolveRole({
    effectiveBackend: effPlannerBackend,
    configuredBackendId: plannerBackendId,
    explicitModelId: plannerExplicitModel,
    fallbackModel: defaultPlannerModel,
    wantedEffort: rawPlannerEffort,
    fallbackEffort: "high",
  });
  const executor = resolveRole({
    effectiveBackend: effExecutorBackend,
    configuredBackendId: executorBackendId,
    explicitModelId: customExecutorModelId,
    fallbackModel: defaultExecutorModel,
    wantedEffort: input.settings?.executorThoughtLevel,
    fallbackEffort: "medium",
  });

  if (!planner || !executor) {
    return null;
  }

  const isSingleModelDegenerate =
    effPlannerBackend === effExecutorBackend &&
    planner.modelId === executor.modelId &&
    (planner.thoughtLevel ?? "") === (executor.thoughtLevel ?? "");

  return {
    planner,
    executor,
    isSingleModelDegenerate,
    hasCustomPlanner,
    hasCustomExecutor,
    hasSessionOverride,
  };
}

/**
 * Returns the UI-selectable model catalog including AGY Desktop's configurable `Orchestrator`
 * option before any server-managed cloud presets, without mutating `cachedModels`.
 */
export function buildSelectableModelCatalog(
  models: readonly ModelOption[],
  orchestratorSettings?: OrchestratorSettings | null,
  sessionOverride?: SessionOrchestratorOverride | null,
  cliLabels?: readonly CliModelLabel[],
  options?: {
    sessionBackendId?: string | null;
    backendLabels?: Readonly<Record<string, string>>;
  },
): ModelOption[] {
  const withoutCustom = models.filter((m) => m.id !== CUSTOM_ORCHESTRATOR_MODEL_ID);
  const standardModels = withoutCustom.filter((m) => !isAnyOrchestratorModel(m));

  const pair = resolveEffectiveOrchestratorPair({
    settings: orchestratorSettings,
    sessionOverride,
    models: withoutCustom,
    cliLabels,
    sessionBackendId: options?.sessionBackendId,
    backendLabels: options?.backendLabels,
  });

  if (standardModels.length === 0 && !pair) {
    return [...withoutCustom];
  }

  const summary = pair ? `${pair.planner.label} → ${pair.executor.label}` : null;
  const customOpt = createCustomOrchestratorModelOption(summary);
  const firstCloudIdx = withoutCustom.findIndex((m) => isCloudOrchestratorModel(m));
  if (firstCloudIdx < 0) {
    return [customOpt, ...withoutCustom];
  }
  return [
    ...withoutCustom.slice(0, firstCloudIdx),
    customOpt,
    ...withoutCustom.slice(firstCloudIdx),
  ];
}

/**
 * Normalizes a ModelOption so cloud orchestrator models never inherit stale/misapplied `thoughtLevels`.
 */
export function normalizeModelOption(model: ModelOption): ModelOption {
  if (isAnyOrchestratorModel(model)) {
    return Array.isArray(model.thoughtLevels) && model.thoughtLevels.length > 0
      ? { ...model, thoughtLevels: [] }
      : model;
  }
  return model;
}

/**
 * Merges freshly discovered ACP models with previously cached models:
 * - Cloud orchestrator models always have `thoughtLevels: []`;
 * - Standard models preserve previously known `thoughtLevels` if the current ACP session
 *   was on an orchestrator model (which omits `thought_level` from configOptions).
 */
export function mergeNormalizedModelCatalog(
  incoming: ModelOption[],
  previous: ModelOption[] = [],
): ModelOption[] {
  const prevById = new Map(previous.map((m) => [m.id, m]));
  return incoming.map((raw) => {
    const normalized = normalizeModelOption(raw);
    if (isAnyOrchestratorModel(normalized)) {
      return normalized;
    }
    if (normalized.thoughtLevels.length === 0) {
      const prevLevels = prevById.get(normalized.id)?.thoughtLevels ?? [];
      if (prevLevels.length > 0) {
        return { ...normalized, thoughtLevels: [...prevLevels] };
      }
    }
    return normalized;
  });
}
