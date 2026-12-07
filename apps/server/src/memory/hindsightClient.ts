import type {
  LongTermMemoryBudget,
  LongTermMemoryListResult,
  LongTermMemoryMentalModel,
  LongTermMemoryRecallItem,
  LongTermMemoryReflectResult,
  LongTermMemoryTestResult,
  MemoryBotDisposition,
  MentalModelTrigger,
} from "@agy-desktop/shared";
import { proxyFetch } from "../networkProxy.ts";

export interface HindsightConnectionConfig {
  baseUrl: string;
  apiKey?: string | null;
}

export interface HindsightRetainItem {
  content: string;
  context?: string;
  timestamp?: string;
  documentId?: string;
  tags?: string[];
  metadata?: Record<string, string>;
}

const DEFAULT_CIRCUIT_FAILURE_THRESHOLD = 3;
const DEFAULT_CIRCUIT_COOLDOWN_MS = 30_000;

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.filter((item): item is string => typeof item === "string");
  return out.length > 0 ? out : undefined;
}

function parseMentalModelTrigger(value: unknown): MentalModelTrigger | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const mode = rec.mode === "delta" || rec.mode === "full" ? rec.mode : undefined;
  const refreshAfterConsolidation =
    typeof rec.refresh_after_consolidation === "boolean"
      ? rec.refresh_after_consolidation
      : typeof rec.refreshAfterConsolidation === "boolean"
        ? rec.refreshAfterConsolidation
        : undefined;
  const refreshCron = asString(rec.refresh_cron) ?? asString(rec.refreshCron) ?? null;
  const excludeMentalModels =
    typeof rec.exclude_mental_models === "boolean"
      ? rec.exclude_mental_models
      : typeof rec.excludeMentalModels === "boolean"
        ? rec.excludeMentalModels
        : undefined;
  if (
    mode === undefined &&
    refreshAfterConsolidation === undefined &&
    refreshCron === null &&
    excludeMentalModels === undefined
  ) {
    return null;
  }
  return {
    ...(mode ? { mode } : {}),
    ...(refreshAfterConsolidation !== undefined ? { refreshAfterConsolidation } : {}),
    ...(refreshCron ? { refreshCron } : {}),
    ...(excludeMentalModels !== undefined ? { excludeMentalModels } : {}),
  };
}

/**
 * Hindsight creates memory banks lazily on first write (`retain` or `PATCH /config`).
 * A newly enabled project or Bot bank therefore legitimately returns HTTP 404
 * (`Bank '<id>' not found`) on read-only queries (`listMemories`, `recall`, `listMentalModels`).
 * Distinguish this from generic proxy/path 404s so real URL misconfigurations still fail loudly.
 */
function isUninitializedBankNotFound(res: { status: number; error?: string }): boolean {
  return res.status === 404 && Boolean(res.error && /\bbank\b.*not found/i.test(res.error));
}

/**
 * Lightweight, proxy-aware REST client for self-hosted / remote Hindsight API.
 * Aligns strictly with `/v1/default/banks/{bank_id}/...` endpoints and includes a
 * sliding circuit breaker so remote instability never stalls desktop conversations.
 */
export class HindsightClient {
  private consecutiveFailures = 0;
  private circuitOpenUntil = 0;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor(options?: { failureThreshold?: number; cooldownMs?: number }) {
    this.failureThreshold = options?.failureThreshold ?? DEFAULT_CIRCUIT_FAILURE_THRESHOLD;
    this.cooldownMs = options?.cooldownMs ?? DEFAULT_CIRCUIT_COOLDOWN_MS;
  }

  isCircuitOpen(now = Date.now()): boolean {
    return now < this.circuitOpenUntil;
  }

  resetCircuit(): void {
    this.consecutiveFailures = 0;
    this.circuitOpenUntil = 0;
  }

  private recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.circuitOpenUntil = 0;
  }

  private recordFailure(now = Date.now()): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.circuitOpenUntil = now + this.cooldownMs;
    }
  }

  private buildHeaders(apiKey?: string | null, hasJsonBody = false): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (hasJsonBody) {
      headers["Content-Type"] = "application/json";
    }
    const token = apiKey?.trim();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  private async requestJson(
    conn: HindsightConnectionConfig,
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    options?: {
      body?: unknown;
      timeoutMs?: number;
      bypassCircuit?: boolean;
      ignoreCircuitFailure?: boolean;
    },
  ): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
    const base = normalizeBaseUrl(conn.baseUrl);
    if (!base) {
      return { ok: false, status: 0, data: null, error: "Hindsight baseUrl is not configured" };
    }
    try {
      const parsedUrl = new URL(base);
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        return {
          ok: false,
          status: 0,
          data: null,
          error: "Hindsight baseUrl must use http:// or https://",
        };
      }
    } catch {
      return { ok: false, status: 0, data: null, error: "Invalid Hindsight baseUrl" };
    }
    if (!options?.bypassCircuit && this.isCircuitOpen()) {
      return {
        ok: false,
        status: 503,
        data: null,
        error: "Hindsight circuit breaker open (remote temporarily unavailable)",
      };
    }

    const url = `${base}${path}`;
    const timeoutMs = options?.timeoutMs ?? 5000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const hasBody = options?.body !== undefined;
      const res = await proxyFetch(url, {
        method,
        headers: this.buildHeaders(conn.apiKey, hasBody),
        body: hasBody ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
        redirect: "error",
      });

      const rawText = await res.text().catch(() => "");
      let parsed: unknown = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = rawText;
        }
      }

      if (!res.ok) {
        if (
          !options?.ignoreCircuitFailure &&
          (res.status >= 500 || res.status === 408 || res.status === 429)
        ) {
          this.recordFailure();
        }
        const rec = asRecord(parsed);
        const detail =
          asString(rec?.detail) ??
          asString(rec?.error) ??
          asString(rec?.message) ??
          `HTTP ${res.status}`;
        return { ok: false, status: res.status, data: parsed, error: detail };
      }

      if (!options?.ignoreCircuitFailure) {
        this.recordSuccess();
      }
      return { ok: true, status: res.status, data: parsed };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      const causeMsg = err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
      const isRedirectError =
        err instanceof Error && (/redirect/i.test(err.message) || /redirect/i.test(causeMsg));
      // Client-side per-request timeout on a large bank should degrade gracefully
      // without tripping the global 30s circuit breaker reserved for unreachable hosts.
      if (!isAbort && !options?.ignoreCircuitFailure) {
        this.recordFailure();
      }
      const message =
        err instanceof Error
          ? isAbort
            ? `Request timed out after ${timeoutMs}ms`
            : isRedirectError
              ? "Hindsight request blocked: HTTP redirects are not permitted"
              : err.message
          : String(err);
      return { ok: false, status: 0, data: null, error: message };
    } finally {
      clearTimeout(timer);
    }
  }

  async testConnection(
    conn: HindsightConnectionConfig,
    timeoutMs = 5000,
  ): Promise<LongTermMemoryTestResult> {
    const startedAt = Date.now();
    // Always bypass circuit when user explicitly clicks Test Connection
    const res = await this.requestJson(conn, "GET", "/health", {
      timeoutMs,
      bypassCircuit: true,
    });
    const latencyMs = Date.now() - startedAt;

    if (res.ok) {
      const rec = asRecord(res.data);
      const version = asString(rec?.version) ?? asString(rec?.status) ?? "ok";
      return {
        ok: true,
        status: res.status,
        latencyMs,
        version,
        circuitOpen: false,
      };
    }

    // Fallback: some reverse proxies expose `/v1/default/banks` but not `/health`
    if (res.status === 404) {
      const fallbackStarted = Date.now();
      const banksRes = await this.requestJson(conn, "GET", "/v1/default/banks", {
        timeoutMs,
        bypassCircuit: true,
      });
      if (banksRes.ok) {
        return {
          ok: true,
          status: banksRes.status,
          latencyMs: Date.now() - fallbackStarted,
          version: "ok",
          circuitOpen: false,
        };
      }
    }

    return {
      ok: false,
      status: res.status || null,
      latencyMs,
      circuitOpen: this.isCircuitOpen(),
      error: res.error ?? "Failed to connect to Hindsight",
    };
  }

  async retain(
    conn: HindsightConnectionConfig,
    bankId: string,
    items: HindsightRetainItem[],
    options?: { async?: boolean; timeoutMs?: number },
  ): Promise<{ ok: boolean; async?: boolean; operationId?: string | null; error?: string }> {
    if (items.length === 0) return { ok: true };
    const encodedBank = encodeURIComponent(bankId);
    const payload = {
      items: items.map((item) => ({
        content: item.content,
        ...(item.context ? { context: item.context } : {}),
        ...(item.timestamp ? { timestamp: item.timestamp } : {}),
        ...(item.documentId ? { document_id: item.documentId } : {}),
        ...(item.tags && item.tags.length > 0 ? { tags: item.tags } : {}),
        ...(item.metadata ? { metadata: item.metadata } : {}),
      })),
      ...(options?.async !== undefined ? { async: options.async } : {}),
    };

    const res = await this.requestJson(conn, "POST", `/v1/default/banks/${encodedBank}/memories`, {
      body: payload,
      timeoutMs: options?.timeoutMs ?? 8000,
    });
    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    const rec = asRecord(res.data);
    return {
      ok: true,
      async: Boolean(rec?.async ?? options?.async),
      operationId: asString(rec?.operation_id) ?? asString(rec?.operationId) ?? null,
    };
  }

  async recall(
    conn: HindsightConnectionConfig,
    bankId: string,
    input: {
      query: string;
      budget?: LongTermMemoryBudget;
      maxTokens?: number;
      tags?: string[];
      types?: string[];
      timeoutMs?: number;
      source?: "bot" | "project";
    },
  ): Promise<{ ok: boolean; items: LongTermMemoryRecallItem[]; error?: string }> {
    const encodedBank = encodeURIComponent(bankId);
    const payload: Record<string, unknown> = {
      query: input.query,
      ...(input.budget ? { budget: input.budget } : {}),
      ...(input.maxTokens ? { max_tokens: input.maxTokens } : {}),
      ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
      ...(input.types && input.types.length > 0 ? { types: input.types } : {}),
    };

    const res = await this.requestJson(
      conn,
      "POST",
      `/v1/default/banks/${encodedBank}/memories/recall`,
      {
        body: payload,
        timeoutMs: input.timeoutMs ?? 2000,
      },
    );
    if (!res.ok) {
      if (isUninitializedBankNotFound(res)) {
        return { ok: true, items: [] };
      }
      return { ok: false, items: [], error: res.error };
    }

    const rec = asRecord(res.data);
    const rawList = Array.isArray(rec?.results)
      ? rec.results
      : Array.isArray(rec?.items)
        ? rec.items
        : Array.isArray(res.data)
          ? res.data
          : [];

    const items: LongTermMemoryRecallItem[] = [];
    for (let i = 0; i < rawList.length; i += 1) {
      const entry = asRecord(rawList[i]);
      if (!entry) continue;
      const text = asString(entry.text) ?? asString(entry.content) ?? "";
      if (!text) continue;
      items.push({
        id: asString(entry.id) ?? `${bankId}-${i}`,
        text,
        type: asString(entry.type) ?? asString(entry.fact_type) ?? "fact",
        bankId,
        source: input.source,
        score: asNumber(entry.score) ?? asNumber(entry.relevance),
        documentId: asString(entry.document_id) ?? asString(entry.documentId),
        occurredStart: asString(entry.occurred_start) ?? asString(entry.occurredStart),
        context: asString(entry.context),
        tags: asStringArray(entry.tags),
      });
    }

    return { ok: true, items };
  }

  async reflect(
    conn: HindsightConnectionConfig,
    bankId: string,
    input: {
      query: string;
      budget?: LongTermMemoryBudget;
      context?: string;
      timeoutMs?: number;
    },
  ): Promise<{ ok: boolean; result?: LongTermMemoryReflectResult; error?: string }> {
    const encodedBank = encodeURIComponent(bankId);
    const payload: Record<string, unknown> = {
      query: input.query,
      ...(input.budget ? { budget: input.budget } : {}),
      ...(input.context ? { context: input.context } : {}),
    };

    const res = await this.requestJson(conn, "POST", `/v1/default/banks/${encodedBank}/reflect`, {
      body: payload,
      timeoutMs: input.timeoutMs ?? 25_000,
    });
    if (!res.ok) {
      return { ok: false, error: res.error };
    }

    const rec = asRecord(res.data);
    const text = asString(rec?.text) ?? asString(rec?.answer) ?? asString(rec?.response) ?? "";
    const rawBasedOn = Array.isArray(rec?.based_on)
      ? rec.based_on
      : Array.isArray(rec?.basedOn)
        ? rec.basedOn
        : [];
    const basedOn: Array<{ id?: string; text: string; type?: string }> = [];
    for (const item of rawBasedOn) {
      const entry = asRecord(item);
      if (!entry) continue;
      const entryText = asString(entry.text) ?? asString(entry.content);
      if (!entryText) continue;
      basedOn.push({
        id: asString(entry.id) ?? undefined,
        text: entryText,
        type: asString(entry.type) ?? undefined,
      });
    }

    return {
      ok: true,
      result: {
        bankId,
        text,
        basedOn,
      },
    };
  }

  async listMemories(
    conn: HindsightConnectionConfig,
    bankId: string,
    input?: { q?: string; type?: string; limit?: number; timeoutMs?: number },
  ): Promise<{ ok: boolean; result: LongTermMemoryListResult; error?: string }> {
    const encodedBank = encodeURIComponent(bankId);
    const params = new URLSearchParams();
    if (input?.q?.trim()) params.set("q", input.q.trim());
    if (input?.type?.trim()) params.set("type", input.type.trim());
    if (input?.limit) params.set("limit", String(input.limit));
    const qs = params.toString();
    const path = `/v1/default/banks/${encodedBank}/memories/list${qs ? `?${qs}` : ""}`;

    const res = await this.requestJson(conn, "GET", path, {
      timeoutMs: input?.timeoutMs ?? 8000,
    });
    if (!res.ok) {
      if (isUninitializedBankNotFound(res)) {
        return { ok: true, result: { bankId, items: [], total: 0 } };
      }
      return { ok: false, result: { bankId, items: [], total: 0 }, error: res.error };
    }

    const rec = asRecord(res.data);
    const rawList = Array.isArray(rec?.items)
      ? rec.items
      : Array.isArray(rec?.memories)
        ? rec.memories
        : Array.isArray(res.data)
          ? res.data
          : [];
    const items: LongTermMemoryRecallItem[] = [];
    for (let i = 0; i < rawList.length; i += 1) {
      const entry = asRecord(rawList[i]);
      if (!entry) continue;
      const text = asString(entry.text) ?? asString(entry.content) ?? "";
      if (!text) continue;
      items.push({
        id: asString(entry.id) ?? `${bankId}-list-${i}`,
        text,
        type: asString(entry.type) ?? asString(entry.fact_type) ?? "fact",
        bankId,
        documentId: asString(entry.document_id) ?? asString(entry.documentId),
        occurredStart:
          asString(entry.occurred_start) ??
          asString(entry.occurredStart) ??
          asString(entry.mentioned_at) ??
          asString(entry.date) ??
          asString(entry.created_at),
        context: asString(entry.context),
        tags: asStringArray(entry.tags),
      });
    }

    const total = asNumber(rec?.total) ?? items.length;
    return {
      ok: true,
      result: { bankId, items, total },
    };
  }

  async invalidateMemory(
    conn: HindsightConnectionConfig,
    bankId: string,
    memoryId: string,
    timeoutMs = 8000,
  ): Promise<{ ok: boolean; error?: string }> {
    const encodedBank = encodeURIComponent(bankId);
    const encodedId = encodeURIComponent(memoryId);
    const res = await this.requestJson(
      conn,
      "PATCH",
      `/v1/default/banks/${encodedBank}/memories/${encodedId}`,
      {
        body: { state: "invalidated" },
        timeoutMs,
      },
    );
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  }

  async listMentalModels(
    conn: HindsightConnectionConfig,
    bankId: string,
    timeoutMs = 6000,
  ): Promise<{ ok: boolean; items: LongTermMemoryMentalModel[]; error?: string }> {
    const encodedBank = encodeURIComponent(bankId);
    const res = await this.requestJson(
      conn,
      "GET",
      `/v1/default/banks/${encodedBank}/mental-models`,
      { timeoutMs },
    );
    if (!res.ok) {
      if (isUninitializedBankNotFound(res)) {
        return { ok: true, items: [] };
      }
      return { ok: false, items: [], error: res.error };
    }
    const rec = asRecord(res.data);
    const rawList = Array.isArray(rec?.items)
      ? rec.items
      : Array.isArray(rec?.mental_models)
        ? rec.mental_models
        : Array.isArray(res.data)
          ? res.data
          : [];
    const items: LongTermMemoryMentalModel[] = [];
    for (let i = 0; i < rawList.length; i += 1) {
      const entry = asRecord(rawList[i]);
      if (!entry) continue;
      const reflectResp = asRecord(entry.reflect_response);
      const content =
        asString(entry.content) ?? asString(entry.text) ?? asString(reflectResp?.text) ?? "";
      const name = asString(entry.name) ?? asString(entry.title) ?? `Mental Model ${i + 1}`;
      items.push({
        id: asString(entry.id) ?? `${bankId}-mm-${i}`,
        name,
        content,
        sourceQuery: asString(entry.source_query) ?? asString(entry.sourceQuery),
        tags: asStringArray(entry.tags),
        updatedAt: asString(entry.last_refreshed_at) ?? asString(entry.updated_at),
        trigger: parseMentalModelTrigger(entry.trigger),
      });
    }

    // Modern Hindsight omits `content` on list responses for knowledge-page models (`is_page: true`).
    // Hydrate up to 5 empty-content models via single-model GET in parallel.
    const emptyIndices: number[] = [];
    for (let i = 0; i < items.length && emptyIndices.length < 5; i += 1) {
      const model = items[i];
      if (model && !model.content && !model.id.startsWith(`${bankId}-mm-`)) {
        emptyIndices.push(i);
      }
    }
    if (emptyIndices.length > 0) {
      await Promise.all(
        emptyIndices.map(async (idx) => {
          const target = items[idx];
          if (!target) return;
          const detail = await this.requestJson(
            conn,
            "GET",
            `/v1/default/banks/${encodedBank}/mental-models/${encodeURIComponent(target.id)}`,
            { timeoutMs, ignoreCircuitFailure: true },
          );
          if (!detail.ok) return;
          const dRec = asRecord(detail.data);
          const dReflect = asRecord(dRec?.reflect_response);
          const hydrated =
            asString(dRec?.content) ?? asString(dRec?.text) ?? asString(dReflect?.text) ?? "";
          const hydratedTrigger = target.trigger ?? parseMentalModelTrigger(dRec?.trigger);
          if (hydrated || hydratedTrigger !== target.trigger) {
            items[idx] = {
              ...target,
              content: hydrated || target.content,
              sourceQuery: target.sourceQuery ?? asString(dRec?.source_query),
              trigger: hydratedTrigger,
            };
          }
        }),
      );
    }

    return { ok: true, items };
  }

  async createMentalModel(
    conn: HindsightConnectionConfig,
    bankId: string,
    input: {
      name: string;
      sourceQuery: string;
      tags?: string[];
      maxTokens?: number;
      trigger?: MentalModelTrigger;
    },
    timeoutMs = 10_000,
  ): Promise<{
    ok: boolean;
    mentalModelId?: string | null;
    operationId?: string | null;
    error?: string;
  }> {
    const encodedBank = encodeURIComponent(bankId);
    const refreshCron = input.trigger?.refreshCron?.trim() || null;
    // Hindsight enforces mutual exclusivity between `refresh_cron` and `refresh_after_consolidation`.
    const refreshAfterConsolidation = refreshCron
      ? false
      : Boolean(input.trigger?.refreshAfterConsolidation);
    const triggerPayload: Record<string, unknown> = {
      mode: input.trigger?.mode ?? "delta",
      refresh_after_consolidation: refreshAfterConsolidation,
      ...(refreshCron ? { refresh_cron: refreshCron } : {}),
      exclude_mental_models: input.trigger?.excludeMentalModels ?? true,
    };

    const payload: Record<string, unknown> = {
      name: input.name,
      source_query: input.sourceQuery,
      ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
      ...(input.maxTokens ? { max_tokens: input.maxTokens } : {}),
      trigger: triggerPayload,
    };

    let res = await this.requestJson(
      conn,
      "POST",
      `/v1/default/banks/${encodedBank}/mental-models`,
      {
        body: payload,
        timeoutMs,
      },
    );

    // Graceful fallback for older self-hosted Hindsight versions that do not accept
    // `mode`, `refresh_cron`, or `exclude_mental_models` inside `trigger`.
    if (!res.ok && res.status === 422) {
      const legacyPayload: Record<string, unknown> = {
        name: input.name,
        source_query: input.sourceQuery,
        ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
        ...(input.maxTokens ? { max_tokens: input.maxTokens } : {}),
        trigger: { refresh_after_consolidation: refreshAfterConsolidation },
      };
      res = await this.requestJson(conn, "POST", `/v1/default/banks/${encodedBank}/mental-models`, {
        body: legacyPayload,
        timeoutMs,
      });
    }

    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    const rec = asRecord(res.data);
    return {
      ok: true,
      mentalModelId:
        asString(rec?.mental_model_id) ?? asString(rec?.mentalModelId) ?? asString(rec?.id) ?? null,
      operationId: asString(rec?.operation_id) ?? asString(rec?.operationId) ?? null,
    };
  }

  async deleteMentalModel(
    conn: HindsightConnectionConfig,
    bankId: string,
    mentalModelId: string,
    timeoutMs = 8000,
  ): Promise<{ ok: boolean; error?: string }> {
    const encodedBank = encodeURIComponent(bankId);
    const encodedId = encodeURIComponent(mentalModelId);
    const res = await this.requestJson(
      conn,
      "DELETE",
      `/v1/default/banks/${encodedBank}/mental-models/${encodedId}`,
      { timeoutMs },
    );
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  }

  async refreshMentalModel(
    conn: HindsightConnectionConfig,
    bankId: string,
    mentalModelId: string,
    timeoutMs = 8000,
  ): Promise<{ ok: boolean; operationId?: string | null; error?: string }> {
    const encodedBank = encodeURIComponent(bankId);
    const encodedId = encodeURIComponent(mentalModelId);
    const res = await this.requestJson(
      conn,
      "POST",
      `/v1/default/banks/${encodedBank}/mental-models/${encodedId}/refresh`,
      {
        body: {},
        timeoutMs,
      },
    );
    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    const rec = asRecord(res.data);
    return {
      ok: true,
      operationId: asString(rec?.operation_id) ?? asString(rec?.operationId) ?? null,
    };
  }

  async syncBankConfig(
    conn: HindsightConnectionConfig,
    bankId: string,
    input: { mission?: string; disposition?: MemoryBotDisposition },
    timeoutMs = 8000,
  ): Promise<{ ok: boolean; error?: string }> {
    const encodedBank = encodeURIComponent(bankId);
    const updates: Record<string, unknown> = {};
    if (input.mission !== undefined) {
      updates.reflect_mission = input.mission;
    }
    if (input.disposition) {
      updates.disposition_skepticism = input.disposition.skepticism;
      updates.disposition_literalism = input.disposition.literalism;
      updates.disposition_empathy = input.disposition.empathy;
    }
    if (Object.keys(updates).length === 0) return { ok: true };

    // Modern Hindsight OpenAPI (`BankConfigUpdate`): PATCH /v1/default/banks/{bank_id}/config { updates: {...} }
    const res = await this.requestJson(conn, "PATCH", `/v1/default/banks/${encodedBank}/config`, {
      body: { updates },
      timeoutMs,
    });
    if (res.ok) return { ok: true };
    // Fall back to legacy `/profile` PUT only for older self-hosted Hindsight versions
    if (res.status === 404 || res.status === 405) {
      const profileRes = await this.requestJson(
        conn,
        "PUT",
        `/v1/default/banks/${encodedBank}/profile`,
        {
          body: {
            ...(input.mission !== undefined ? { background: input.mission } : {}),
            ...(input.disposition ? { disposition: input.disposition } : {}),
          },
          timeoutMs,
        },
      );
      return profileRes.ok ? { ok: true } : { ok: false, error: profileRes.error };
    }
    return { ok: false, error: res.error };
  }

  /**
   * Probe async operation backlog & failure status for a Bank (Hindsight `/operations`).
   * Gracefully degrades to zero backlog when the bank is uninitialized (404) or endpoint unsupported.
   */
  async getBankOperationsSummary(
    conn: HindsightConnectionConfig,
    bankId: string,
    timeoutMs = 4500,
  ): Promise<{
    ok: boolean;
    failedCount: number;
    pendingCount: number;
    recentError: string | null;
    error?: string;
  }> {
    const encodedBank = encodeURIComponent(bankId);
    const res = await this.requestJson(
      conn,
      "GET",
      `/v1/default/banks/${encodedBank}/operations?limit=50`,
      { timeoutMs },
    );
    if (!res.ok) {
      if (isUninitializedBankNotFound(res) || res.status === 404 || res.status === 405) {
        return { ok: true, failedCount: 0, pendingCount: 0, recentError: null };
      }
      return {
        ok: false,
        failedCount: 0,
        pendingCount: 0,
        recentError: res.error ?? null,
        error: res.error,
      };
    }

    const rec = asRecord(res.data);
    const rawList = Array.isArray(rec?.operations)
      ? rec.operations
      : Array.isArray(rec?.items)
        ? rec.items
        : Array.isArray(res.data)
          ? res.data
          : [];

    let failedCount = 0;
    let pendingCount = 0;
    let recentError: string | null = null;
    for (const item of rawList) {
      const entry = asRecord(item);
      if (!entry) continue;
      const status = (asString(entry.status) ?? "").toLowerCase();
      if (status === "failed" || status === "error") {
        failedCount += 1;
        if (!recentError) {
          recentError =
            asString(entry.error_message) ??
            asString(entry.error) ??
            asString(entry.message) ??
            "Remote extraction operation failed";
        }
      } else if (status === "pending" || status === "running" || status === "queued") {
        pendingCount += 1;
      }
    }
    return {
      ok: true,
      failedCount,
      pendingCount,
      recentError: recentError ? recentError.slice(0, 240) : null,
    };
  }
}
