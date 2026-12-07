import crypto from "node:crypto";
import type { TelemetryConfig, TelemetryTestResult } from "@agy-desktop/shared";
import { proxyFetch } from "../networkProxy.ts";

const TRACE_ID_RE = /^[0-9a-f]{32}$/i;
const SPAN_ID_RE = /^[0-9a-f]{16}$/i;
const DEFAULT_FLUSH_INTERVAL_MS = 5_000;
const DEFAULT_MAX_BATCH_SIZE = 20;
const DEFAULT_REQUEST_TIMEOUT_MS = 4_000;
const MAX_QUEUE_SIZE = 200;

export interface GenAiSpanInput {
  name?: string;
  system?: string;
  operationName?: string;
  model?: string;
  sessionId?: string | null;
  botId?: string | null;
  traceId?: string | null;
  spanId?: string | null;
  parentTraceId?: string | null;
  parentSpanId?: string | null;
  startTimeMs: number;
  endTimeMs: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  costUsd?: number | null;
  finishReason?: string | null;
  promptText?: string | null;
  responseText?: string | null;
  error?: string | null;
  attributes?: Record<string, string | number | boolean>;
}

export interface OtelGenAiExporterOptions {
  getConfig: () => Promise<TelemetryConfig>;
  flushIntervalMs?: number;
  maxBatchSize?: number;
  requestTimeoutMs?: number;
  fetchImpl?: typeof proxyFetch;
}

interface OtlpKeyValue {
  key: string;
  value:
    | { stringValue: string }
    | { intValue: string }
    | { doubleValue: number }
    | { boolValue: boolean };
}

interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtlpKeyValue[];
  status: { code: number; message?: string };
}

interface QueuedSpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  input: GenAiSpanInput;
}

export function generateTraceId(): string {
  return crypto.randomBytes(16).toString("hex");
}

export function generateSpanId(): string {
  return crypto.randomBytes(8).toString("hex");
}

function normalizeTraceId(candidate?: string | null): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim().toLowerCase();
  if (!TRACE_ID_RE.test(trimmed) || /^0+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function normalizeSpanId(candidate?: string | null): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim().toLowerCase();
  if (!SPAN_ID_RE.test(trimmed) || /^0+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function msToUnixNano(ms: number): string {
  const safeMs = Number.isFinite(ms) && ms > 0 ? Math.round(ms) : Date.now();
  return (BigInt(safeMs) * 1_000_000n).toString();
}

function normalizeOtlpTracesUrl(
  rawEndpoint: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawEndpoint.trim();
  if (!trimmed) {
    return { ok: false, error: "OTLP endpoint is empty." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "OTLP endpoint is not a valid URL." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: `Unsupported OTLP protocol "${parsed.protocol}"; only http:// and https:// are allowed.`,
    };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  if (!normalizedPath.endsWith("/v1/traces")) {
    parsed.pathname = `${normalizedPath}/v1/traces`;
  }
  return { ok: true, url: parsed.toString() };
}

function toAttribute(key: string, value: string | number | boolean): OtlpKeyValue {
  if (typeof value === "boolean") {
    return { key, value: { boolValue: value } };
  }
  if (typeof value === "number") {
    if (Number.isInteger(value)) {
      return { key, value: { intValue: String(value) } };
    }
    return { key, value: { doubleValue: value } };
  }
  return { key, value: { stringValue: value } };
}

function buildOtlpSpan(record: QueuedSpanRecord, capturePrompts: boolean): OtlpSpan {
  const { input } = record;
  const attributes: OtlpKeyValue[] = [
    toAttribute("gen_ai.system", input.system?.trim() || "antigravity"),
    toAttribute("gen_ai.operation.name", input.operationName?.trim() || "chat"),
  ];

  if (input.model?.trim()) {
    attributes.push(toAttribute("gen_ai.request.model", input.model.trim()));
  }
  if (typeof input.inputTokens === "number" && Number.isFinite(input.inputTokens)) {
    attributes.push(
      toAttribute("gen_ai.usage.input_tokens", Math.max(0, Math.trunc(input.inputTokens))),
    );
  }
  if (typeof input.outputTokens === "number" && Number.isFinite(input.outputTokens)) {
    attributes.push(
      toAttribute("gen_ai.usage.output_tokens", Math.max(0, Math.trunc(input.outputTokens))),
    );
  }
  if (typeof input.costUsd === "number" && Number.isFinite(input.costUsd)) {
    attributes.push(toAttribute("agy.usage.cost_usd", input.costUsd));
  }
  if (input.finishReason?.trim()) {
    attributes.push(toAttribute("gen_ai.response.finish_reasons", input.finishReason.trim()));
  }
  if (input.sessionId?.trim()) {
    attributes.push(toAttribute("agy.session.id", input.sessionId.trim()));
  }
  if (input.botId?.trim()) {
    attributes.push(toAttribute("agy.bot.id", input.botId.trim()));
  }

  // Strictly enforce privacy boundary: never emit prompt/response bodies when capturePrompts is false.
  if (capturePrompts) {
    if (typeof input.promptText === "string" && input.promptText.length > 0) {
      attributes.push(toAttribute("gen_ai.prompt", input.promptText));
    }
    if (typeof input.responseText === "string" && input.responseText.length > 0) {
      attributes.push(toAttribute("gen_ai.completion", input.responseText));
    }
  }

  if (input.attributes) {
    for (const [k, v] of Object.entries(input.attributes)) {
      if (!capturePrompts && (k === "gen_ai.prompt" || k === "gen_ai.completion")) {
        continue;
      }
      attributes.push(toAttribute(k, v));
    }
  }

  const startMs = input.startTimeMs;
  const endMs = Math.max(input.startTimeMs, input.endTimeMs);

  const span: OtlpSpan = {
    traceId: record.traceId,
    spanId: record.spanId,
    name:
      input.name?.trim() ||
      `${input.operationName?.trim() || "chat"} ${input.model?.trim() || "gen_ai"}`,
    kind: 3, // SPAN_KIND_CLIENT
    startTimeUnixNano: msToUnixNano(startMs),
    endTimeUnixNano: msToUnixNano(endMs),
    attributes,
    status: input.error ? { code: 2, message: input.error } : { code: 1 },
  };

  if (record.parentSpanId) {
    span.parentSpanId = record.parentSpanId;
  }

  return span;
}

/**
 * Zero-dependency OpenTelemetry OTLP/HTTP JSON (`v1/traces`) GenAI span batch exporter.
 */
export class OtelGenAiExporter {
  private readonly getConfig: () => Promise<TelemetryConfig>;
  private readonly flushIntervalMs: number;
  private readonly maxBatchSize: number;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: typeof proxyFetch;

  private queue: QueuedSpanRecord[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushingPromise: Promise<void> | null = null;

  constructor(options: OtelGenAiExporterOptions) {
    this.getConfig = options.getConfig;
    this.flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.maxBatchSize = Math.max(1, options.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE);
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? proxyFetch;
  }

  recordSpan(input: GenAiSpanInput): { traceId: string; spanId: string } {
    const traceId =
      normalizeTraceId(input.parentTraceId) ?? normalizeTraceId(input.traceId) ?? generateTraceId();
    const spanId = normalizeSpanId(input.spanId) ?? generateSpanId();
    const parentSpanId = normalizeSpanId(input.parentSpanId) ?? undefined;

    this.queue.push({ traceId, spanId, parentSpanId, input });
    if (this.queue.length > MAX_QUEUE_SIZE) {
      this.queue.splice(0, this.queue.length - MAX_QUEUE_SIZE);
    }

    if (this.queue.length >= this.maxBatchSize) {
      this.clearTimer();
      void this.flush();
    } else {
      this.scheduleFlush();
    }

    return { traceId, spanId };
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, this.flushIntervalMs);
    this.flushTimer.unref?.();
  }

  private clearTimer(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  async flush(): Promise<void> {
    if (this.flushingPromise) {
      await this.flushingPromise;
      if (this.queue.length === 0) return;
    }

    const run = this.flushInternal();
    this.flushingPromise = run;
    try {
      await run;
    } finally {
      if (this.flushingPromise === run) {
        this.flushingPromise = null;
      }
    }
  }

  private async flushInternal(): Promise<void> {
    this.clearTimer();
    if (this.queue.length === 0) return;

    const batch = this.queue.splice(0, this.queue.length);

    let config: TelemetryConfig;
    try {
      config = await this.getConfig();
    } catch {
      return;
    }

    if (!config.enabled) {
      return;
    }

    const endpointCheck = normalizeOtlpTracesUrl(config.otlpEndpoint);
    if (!endpointCheck.ok) {
      return;
    }

    const spans = batch.map((record) => buildOtlpSpan(record, config.capturePrompts));
    const payload = {
      resourceSpans: [
        {
          resource: {
            attributes: [toAttribute("service.name", config.serviceName.trim() || "agy-desktop")],
          },
          scopeSpans: [
            {
              scope: {
                name: "@agy-desktop/server.otel-genai",
                version: "1.0.0",
              },
              spans,
            },
          ],
        },
      ],
    };

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.requestTimeoutMs);
    try {
      await this.fetchImpl(endpointCheck.url, {
        method: "POST",
        headers: {
          ...config.headers,
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
    } catch {
      // Silently degrade on telemetry export failures so agent turns are never impacted.
    } finally {
      clearTimeout(timer);
    }
  }

  async testEndpoint(override?: Partial<TelemetryConfig>): Promise<TelemetryTestResult> {
    const started = Date.now();
    let baseConfig: TelemetryConfig;
    try {
      baseConfig = await this.getConfig();
    } catch (err) {
      return {
        ok: false,
        status: null,
        latencyMs: Date.now() - started,
        endpoint: override?.otlpEndpoint ?? "",
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const merged: TelemetryConfig = {
      ...baseConfig,
      ...override,
      headers: {
        ...baseConfig.headers,
        ...(override?.headers ?? {}),
      },
    };

    const endpointCheck = normalizeOtlpTracesUrl(merged.otlpEndpoint);
    if (!endpointCheck.ok) {
      return {
        ok: false,
        status: null,
        latencyMs: Date.now() - started,
        endpoint: merged.otlpEndpoint.trim(),
        error: endpointCheck.error,
      };
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.requestTimeoutMs);
    try {
      const res = await this.fetchImpl(endpointCheck.url, {
        method: "POST",
        headers: {
          ...merged.headers,
          "content-type": "application/json",
        },
        body: JSON.stringify({ resourceSpans: [] }),
        signal: ctrl.signal,
      });
      return {
        ok: res.ok,
        status: res.status,
        latencyMs: Date.now() - started,
        endpoint: endpointCheck.url,
        ...(res.ok ? {} : { error: `OTLP endpoint responded with HTTP ${res.status}` }),
      };
    } catch (err) {
      return {
        ok: false,
        status: null,
        latencyMs: Date.now() - started,
        endpoint: endpointCheck.url,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async shutdown(): Promise<void> {
    this.clearTimer();
    await this.flush();
  }
}
