import fs from "node:fs";
import path from "node:path";
import type { ModelPricingEntry, ModelPricingSyncState } from "@agy-desktop/shared";

const MODELS_DEV_API_URL = "https://models.dev/api.json";
const DEFAULT_FETCH_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const MAX_RATES_RESULT = 200;
const ONE_MILLION = 1_000_000;

export const BUILTIN_MODEL_PRICING: readonly ModelPricingEntry[] = [
  // Anthropic Claude
  {
    modelId: "claude-sonnet-4-5",
    providerId: "anthropic",
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cacheReadPerMillionUsd: 0.3,
    cacheWritePerMillionUsd: 3.75,
  },
  {
    modelId: "claude-sonnet-4",
    providerId: "anthropic",
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cacheReadPerMillionUsd: 0.3,
    cacheWritePerMillionUsd: 3.75,
  },
  {
    modelId: "claude-3-7-sonnet",
    providerId: "anthropic",
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cacheReadPerMillionUsd: 0.3,
    cacheWritePerMillionUsd: 3.75,
  },
  {
    modelId: "claude-opus-4-1",
    providerId: "anthropic",
    inputPerMillionUsd: 15,
    outputPerMillionUsd: 75,
    cacheReadPerMillionUsd: 1.5,
    cacheWritePerMillionUsd: 18.75,
  },
  {
    modelId: "claude-opus-4",
    providerId: "anthropic",
    inputPerMillionUsd: 15,
    outputPerMillionUsd: 75,
    cacheReadPerMillionUsd: 1.5,
    cacheWritePerMillionUsd: 18.75,
  },
  {
    modelId: "claude-3-5-haiku",
    providerId: "anthropic",
    inputPerMillionUsd: 0.8,
    outputPerMillionUsd: 4,
    cacheReadPerMillionUsd: 0.08,
    cacheWritePerMillionUsd: 1,
  },
  // OpenAI GPT / o3 / Codex
  {
    modelId: "gpt-4o",
    providerId: "openai",
    inputPerMillionUsd: 2.5,
    outputPerMillionUsd: 10,
    cacheReadPerMillionUsd: 1.25,
  },
  {
    modelId: "gpt-4o-mini",
    providerId: "openai",
    inputPerMillionUsd: 0.15,
    outputPerMillionUsd: 0.6,
    cacheReadPerMillionUsd: 0.075,
  },
  {
    modelId: "o3",
    providerId: "openai",
    inputPerMillionUsd: 2,
    outputPerMillionUsd: 8,
    cacheReadPerMillionUsd: 0.5,
  },
  {
    modelId: "o3-mini",
    providerId: "openai",
    inputPerMillionUsd: 1.1,
    outputPerMillionUsd: 4.4,
    cacheReadPerMillionUsd: 0.55,
  },
  {
    modelId: "codex-mini-latest",
    providerId: "openai",
    inputPerMillionUsd: 1.5,
    outputPerMillionUsd: 6,
    cacheReadPerMillionUsd: 0.375,
  },
  {
    modelId: "gpt-5-codex",
    providerId: "openai",
    inputPerMillionUsd: 1.25,
    outputPerMillionUsd: 10,
    cacheReadPerMillionUsd: 0.125,
  },
  // Google Gemini
  {
    modelId: "gemini-2.5-pro",
    providerId: "google",
    inputPerMillionUsd: 1.25,
    outputPerMillionUsd: 10,
    cacheReadPerMillionUsd: 0.3125,
  },
  {
    modelId: "gemini-2.5-flash",
    providerId: "google",
    inputPerMillionUsd: 0.15,
    outputPerMillionUsd: 0.6,
    cacheReadPerMillionUsd: 0.0375,
  },
  // DeepSeek
  {
    modelId: "deepseek-chat",
    providerId: "deepseek",
    inputPerMillionUsd: 0.27,
    outputPerMillionUsd: 1.1,
    cacheReadPerMillionUsd: 0.07,
  },
  {
    modelId: "deepseek-v3",
    providerId: "deepseek",
    inputPerMillionUsd: 0.27,
    outputPerMillionUsd: 1.1,
    cacheReadPerMillionUsd: 0.07,
  },
  {
    modelId: "deepseek-reasoner",
    providerId: "deepseek",
    inputPerMillionUsd: 0.55,
    outputPerMillionUsd: 2.19,
    cacheReadPerMillionUsd: 0.14,
  },
  {
    modelId: "deepseek-r1",
    providerId: "deepseek",
    inputPerMillionUsd: 0.55,
    outputPerMillionUsd: 2.19,
    cacheReadPerMillionUsd: 0.14,
  },
];

interface PersistedPricingCache {
  version: 1;
  syncedAt: number;
  entries: ModelPricingEntry[];
}

export interface ModelPricingSyncServiceOptions {
  userDataDir: string;
  fetchImpl?: typeof fetch;
}

export interface TokenUsageInput {
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens?: number;
}

function isValidRate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseModelsDevPayload(payload: unknown): ModelPricingEntry[] {
  if (!isRecord(payload)) return [];
  const entries: ModelPricingEntry[] = [];
  const seen = new Set<string>();

  for (const [providerKey, providerValue] of Object.entries(payload)) {
    if (!isRecord(providerValue)) continue;
    const providerId =
      typeof providerValue.id === "string" && providerValue.id.trim()
        ? providerValue.id.trim()
        : providerKey.trim();
    if (!providerId) continue;

    const modelsRaw = providerValue.models;
    if (!isRecord(modelsRaw)) continue;

    for (const [modelKey, modelValue] of Object.entries(modelsRaw)) {
      if (!isRecord(modelValue)) continue;
      const modelId =
        typeof modelValue.id === "string" && modelValue.id.trim()
          ? modelValue.id.trim()
          : modelKey.trim();
      if (!modelId) continue;

      const cost = modelValue.cost;
      if (!isRecord(cost)) continue;
      if (!isValidRate(cost.input) || !isValidRate(cost.output)) continue;

      const dedupeKey = `${providerId.toLowerCase()}::${modelId.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const entry: ModelPricingEntry = {
        modelId,
        providerId,
        inputPerMillionUsd: cost.input,
        outputPerMillionUsd: cost.output,
      };
      if (isValidRate(cost.cache_read)) {
        entry.cacheReadPerMillionUsd = cost.cache_read;
      }
      if (isValidRate(cost.cache_write)) {
        entry.cacheWritePerMillionUsd = cost.cache_write;
      }
      entries.push(entry);
    }
  }

  entries.sort((a, b) => a.modelId.localeCompare(b.modelId));
  return entries;
}

function atomicWriteJson(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

/**
 * Syncs and caches model token pricing from models.dev with built-in fallback rates.
 */
export class ModelPricingSyncService {
  private readonly cachePath: string;
  private readonly fetchImpl: typeof fetch;
  private entries: ModelPricingEntry[] = BUILTIN_MODEL_PRICING.map((item) => ({ ...item }));
  private source: "synced" | "builtin" = "builtin";
  private syncedAt: number | null = null;
  private lastError: string | null = null;

  constructor(options: ModelPricingSyncServiceOptions) {
    this.cachePath = path.join(options.userDataDir, "pricing-cache.json");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.loadCacheFromDisk();
  }

  getStatus(): ModelPricingSyncState {
    return {
      source: this.source,
      syncedAt: this.syncedAt,
      modelCount: this.entries.length,
      error: this.lastError,
    };
  }

  async syncNow(): Promise<ModelPricingSyncState> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_FETCH_TIMEOUT_MS);
    timer.unref?.();

    try {
      const response = await this.fetchImpl(MODELS_DEV_API_URL, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
      }
      const data: unknown = await response.json();
      const parsed = parseModelsDevPayload(data);
      if (parsed.length === 0) {
        throw new Error("models.dev response contained no valid model pricing entries");
      }

      const now = Date.now();
      this.entries = parsed;
      this.source = "synced";
      this.syncedAt = now;
      this.lastError = null;
      this.saveCacheToDisk(now, parsed);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }

    return this.getStatus();
  }

  async syncIfStale(maxAgeMs = DEFAULT_MAX_AGE_MS): Promise<ModelPricingSyncState> {
    if (
      this.source === "synced" &&
      this.syncedAt !== null &&
      Date.now() - this.syncedAt < maxAgeMs
    ) {
      return this.getStatus();
    }
    return this.syncNow();
  }

  getRates(query?: string): ModelPricingEntry[] {
    const needle = query?.trim().toLowerCase() ?? "";
    const matched = needle
      ? this.entries.filter(
          (entry) =>
            entry.modelId.toLowerCase().includes(needle) ||
            entry.providerId.toLowerCase().includes(needle),
        )
      : this.entries;
    return matched.slice(0, MAX_RATES_RESULT).map((entry) => ({ ...entry }));
  }

  estimateCostUsd(modelId: string, usage: TokenUsageInput): number | null {
    const entry = this.findEntry(modelId);
    if (!entry) return null;

    const inputTokens =
      Number.isFinite(usage.inputTokens) && usage.inputTokens > 0 ? usage.inputTokens : 0;
    const outputTokens =
      Number.isFinite(usage.outputTokens) && usage.outputTokens > 0 ? usage.outputTokens : 0;
    const rawCached =
      typeof usage.cachedReadTokens === "number" &&
      Number.isFinite(usage.cachedReadTokens) &&
      usage.cachedReadTokens > 0
        ? usage.cachedReadTokens
        : 0;

    let inputCost: number;
    if (rawCached > 0 && isValidRate(entry.cacheReadPerMillionUsd)) {
      const cachedTokens = Math.min(rawCached, inputTokens);
      const uncachedTokens = Math.max(0, inputTokens - cachedTokens);
      inputCost =
        (uncachedTokens * entry.inputPerMillionUsd + cachedTokens * entry.cacheReadPerMillionUsd) /
        ONE_MILLION;
    } else {
      inputCost = (inputTokens * entry.inputPerMillionUsd) / ONE_MILLION;
    }

    const outputCost = (outputTokens * entry.outputPerMillionUsd) / ONE_MILLION;
    return inputCost + outputCost;
  }

  private findEntry(modelId: string): ModelPricingEntry | undefined {
    const normalized = modelId.trim().toLowerCase();
    if (!normalized) return undefined;

    const bare = normalized.includes("/")
      ? normalized.slice(normalized.lastIndexOf("/") + 1) || normalized
      : normalized;

    // 1. Exact match on full modelId or stripped provider/modelId
    for (const entry of this.entries) {
      const id = entry.modelId.toLowerCase();
      if (id === normalized || id === bare) {
        return entry;
      }
    }

    // 2. Prefix/contains match (prefer longest matching modelId)
    let best: ModelPricingEntry | undefined;
    let bestLen = 0;
    for (const entry of this.entries) {
      const id = entry.modelId.toLowerCase();
      if ((bare.startsWith(id) || id.startsWith(bare)) && id.length > bestLen) {
        best = entry;
        bestLen = id.length;
      }
    }
    return best;
  }

  private loadCacheFromDisk(): void {
    if (!fs.existsSync(this.cachePath)) return;
    try {
      const raw = fs.readFileSync(this.cachePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedPricingCache>;
      if (
        !parsed ||
        typeof parsed !== "object" ||
        typeof parsed.syncedAt !== "number" ||
        !Array.isArray(parsed.entries)
      ) {
        return;
      }
      const valid = parsed.entries.filter(
        (item): item is ModelPricingEntry =>
          isRecord(item) &&
          typeof item.modelId === "string" &&
          item.modelId.length > 0 &&
          typeof item.providerId === "string" &&
          item.providerId.length > 0 &&
          isValidRate(item.inputPerMillionUsd) &&
          isValidRate(item.outputPerMillionUsd),
      );
      if (valid.length > 0) {
        this.entries = valid;
        this.source = "synced";
        this.syncedAt = parsed.syncedAt;
      }
    } catch {
      // Ignore corrupt cache and keep built-in fallback
    }
  }

  private saveCacheToDisk(syncedAt: number, entries: ModelPricingEntry[]): void {
    const payload: PersistedPricingCache = {
      version: 1,
      syncedAt,
      entries,
    };
    try {
      atomicWriteJson(this.cachePath, payload);
    } catch {
      // Best-effort cache write
    }
  }
}
