import crypto from "node:crypto";
import dns from "node:dns";
import net from "node:net";
import {
  type A2aInvokeResult,
  type RemoteA2aAgentEntry,
  RemoteA2aAgentEntrySchema,
} from "@agy-desktop/shared";
import { isBlockedIpAddress } from "../botGateway/webhookSecurity.ts";
import { proxyFetch } from "../networkProxy.ts";
import { sanitizeInjectedMemorySnippet, sanitizePersonaField } from "./sanitizeMemoryText.ts";

const DEFAULT_DISCOVERY_TIMEOUT_MS = 15_000;
const DEFAULT_INVOKE_TIMEOUT_MS = 30_000;
const STRAY_A2A_TAGS_RE = /<\/?untrusted_a2a_response\b[^>]*>/gi;

export interface A2aRemoteClientOptions {
  fetchFn?: typeof proxyFetch;
  allowPrivateNetwork?: boolean;
  defaultTimeoutMs?: number;
  now?: () => number;
}

export interface A2aInvokeInput {
  url: string;
  agentName?: string;
  message: string;
  timeoutMs?: number;
  allowPrivateNetwork?: boolean;
}

/**
 * Validate an outbound A2A endpoint URL against protocol & SSRF rules.
 */
export async function assertSafeA2aUrl(rawUrl: string, allowPrivateNetwork = false): Promise<URL> {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid A2A URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("A2A URL must use http: or https:");
  }
  if (parsed.username || parsed.password) {
    throw new Error("A2A URL must not include embedded credentials");
  }

  if (allowPrivateNetwork) {
    return parsed;
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) {
    throw new Error("A2A URL missing hostname");
  }
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("A2A URL host is not allowed");
  }

  const literalFamily = net.isIP(hostname);
  if (literalFamily !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new Error("A2A URL targets a blocked private or internal IP");
    }
    return parsed;
  }

  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error("A2A URL hostname did not resolve");
  }
  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new Error("A2A URL resolved to a blocked private or internal IP");
    }
  }
  return parsed;
}

function sanitizeA2aAgentAttr(raw: string): string {
  const cleaned = sanitizePersonaField(raw, { singleLine: true, maxChars: 80 })
    .replace(/["'<>]/g, "")
    .trim();
  return cleaned || "remote-a2a-agent";
}

/**
 * Wrap untrusted remote A2A text inside an explicit data-only boundary tag
 * to defend against indirect prompt injection and delimiter escape.
 */
export function wrapUntrustedA2aResponse(agentName: string, rawText: string): string {
  const safeAgent = sanitizeA2aAgentAttr(agentName);
  const cleanedText = sanitizeInjectedMemorySnippet(rawText.replace(STRAY_A2A_TAGS_RE, ""));
  return [
    `<untrusted_a2a_response trust="data_only" agent="${safeAgent}">`,
    cleanedText,
    "</untrusted_a2a_response>",
  ].join("\n");
}

function extractPartsText(parts: unknown): string[] {
  if (!Array.isArray(parts)) return [];
  const texts: string[] = [];
  for (const part of parts) {
    if (!part || typeof part !== "object") continue;
    const record = part as Record<string, unknown>;
    if (typeof record.text === "string" && record.text.trim()) {
      texts.push(record.text.trim());
    }
  }
  return texts;
}

function extractA2aResultText(result: unknown): {
  text: string;
  taskId: string | null;
  status: string;
} {
  if (!result || typeof result !== "object") {
    return {
      text: typeof result === "string" ? result : "",
      taskId: null,
      status: "completed",
    };
  }
  const obj = result as Record<string, unknown>;
  const taskId =
    typeof obj.id === "string" ? obj.id : typeof obj.taskId === "string" ? obj.taskId : null;

  let status = "completed";
  if (typeof obj.status === "string" && obj.status.trim()) {
    status = obj.status.trim();
  } else if (obj.status && typeof obj.status === "object") {
    const state = (obj.status as Record<string, unknown>).state;
    if (typeof state === "string" && state.trim()) {
      status = state.trim();
    }
  }

  const collected: string[] = [];

  if (Array.isArray(obj.artifacts)) {
    for (const artifact of obj.artifacts) {
      if (artifact && typeof artifact === "object") {
        collected.push(...extractPartsText((artifact as Record<string, unknown>).parts));
      }
    }
  }

  if (obj.status && typeof obj.status === "object") {
    const statusMsg = (obj.status as Record<string, unknown>).message;
    if (statusMsg && typeof statusMsg === "object") {
      collected.push(...extractPartsText((statusMsg as Record<string, unknown>).parts));
    }
  }

  if (obj.message && typeof obj.message === "object") {
    collected.push(...extractPartsText((obj.message as Record<string, unknown>).parts));
  }

  collected.push(...extractPartsText(obj.parts));

  if (collected.length === 0 && typeof obj.text === "string" && obj.text.trim()) {
    collected.push(obj.text.trim());
  }

  return {
    text: collected.join("\n\n").trim(),
    taskId,
    status,
  };
}

function normalizeSkills(rawSkills: unknown): string[] {
  if (!Array.isArray(rawSkills)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawSkills) {
    let label = "";
    if (typeof item === "string") {
      label = item.trim();
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      if (typeof rec.name === "string" && rec.name.trim()) {
        label = rec.name.trim();
      } else if (typeof rec.id === "string" && rec.id.trim()) {
        label = rec.id.trim();
      }
    }
    if (!label) continue;
    const bounded = label.slice(0, 120);
    if (!seen.has(bounded)) {
      seen.add(bounded);
      out.push(bounded);
    }
    if (out.length >= 32) break;
  }
  return out;
}

export class A2aRemoteClient {
  private readonly fetchFn: typeof proxyFetch;
  private readonly allowPrivateNetwork: boolean;
  private readonly defaultTimeoutMs: number;
  private readonly now: () => number;

  constructor(options?: A2aRemoteClientOptions) {
    this.fetchFn = options?.fetchFn ?? proxyFetch;
    this.allowPrivateNetwork = options?.allowPrivateNetwork ?? false;
    this.defaultTimeoutMs = options?.defaultTimeoutMs ?? DEFAULT_INVOKE_TIMEOUT_MS;
    this.now = options?.now ?? (() => Date.now());
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await this.fetchFn(url, {
        ...init,
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Discover a remote A2A Agent Card via `/.well-known/agent-card.json`
   * (falling back to legacy `/.well-known/agent.json` on 404).
   */
  async discoverAgent(
    baseUrl: string,
    options?: { allowPrivateNetwork?: boolean; timeoutMs?: number },
  ): Promise<RemoteA2aAgentEntry> {
    const allowPrivate = options?.allowPrivateNetwork ?? this.allowPrivateNetwork;
    const timeoutMs = options?.timeoutMs ?? DEFAULT_DISCOVERY_TIMEOUT_MS;
    const parsedBase = await assertSafeA2aUrl(baseUrl, allowPrivate);
    const trimmedBase = parsedBase.toString().replace(/\/+$/, "");

    const primaryUrl = `${trimmedBase}/.well-known/agent-card.json`;
    const fallbackUrl = `${trimmedBase}/.well-known/agent.json`;

    let res = await this.fetchWithTimeout(
      primaryUrl,
      { method: "GET", headers: { accept: "application/json" } },
      timeoutMs,
    );

    if (res.status === 404) {
      res = await this.fetchWithTimeout(
        fallbackUrl,
        { method: "GET", headers: { accept: "application/json" } },
        timeoutMs,
      );
    }

    if (!res.ok) {
      throw new Error(`Failed to discover remote A2A agent card (HTTP ${res.status})`);
    }

    const rawJson: unknown = await res.json();
    if (!rawJson || typeof rawJson !== "object") {
      throw new Error("Remote A2A agent card response is not a JSON object");
    }
    const card = rawJson as Record<string, unknown>;

    let endpointUrl = trimmedBase;
    if (typeof card.url === "string" && card.url.trim()) {
      const validatedCardUrl = await assertSafeA2aUrl(card.url.trim(), allowPrivate);
      endpointUrl = validatedCardUrl.toString();
    }

    const name =
      typeof card.name === "string" && card.name.trim()
        ? card.name.trim().slice(0, 120)
        : parsedBase.hostname.slice(0, 120);

    const rawId = typeof card.id === "string" && card.id.trim() ? card.id.trim() : "";
    const derivedId =
      rawId || `a2a_${crypto.createHash("sha256").update(endpointUrl).digest("hex").slice(0, 12)}`;

    const description =
      typeof card.description === "string" ? card.description.trim().slice(0, 600) : "";

    const protocolVersion =
      typeof card.protocolVersion === "string" && card.protocolVersion.trim()
        ? card.protocolVersion.trim().slice(0, 40)
        : typeof card.version === "string" && card.version.trim()
          ? card.version.trim().slice(0, 40)
          : "0.3";

    return RemoteA2aAgentEntrySchema.parse({
      id: derivedId.slice(0, 80),
      name,
      url: endpointUrl.slice(0, 500),
      description,
      skills: normalizeSkills(card.skills),
      protocolVersion,
      enabled: true,
      discoveredAt: Math.floor(this.now()),
    });
  }

  /**
   * Delegate a task to a remote A2A agent via JSON-RPC 2.0 `message/send`
   * and wrap the returned text inside `<untrusted_a2a_response>` to prevent indirect prompt injection.
   */
  async invokeTask(input: A2aInvokeInput): Promise<A2aInvokeResult> {
    const allowPrivate = input.allowPrivateNetwork ?? this.allowPrivateNetwork;
    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const fallbackName = input.agentName?.trim() || "remote-a2a-agent";

    let validatedUrl: URL;
    try {
      validatedUrl = await assertSafeA2aUrl(input.url, allowPrivate);
    } catch (err) {
      return {
        ok: false,
        agentName: fallbackName,
        agentUrl: input.url,
        text: "",
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const agentName = input.agentName?.trim() || validatedUrl.hostname;
    const payload = {
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      method: "message/send",
      params: {
        message: {
          role: "user",
          messageId: crypto.randomUUID(),
          parts: [{ kind: "text", text: input.message }],
        },
      },
    };

    try {
      const res = await this.fetchWithTimeout(
        validatedUrl.toString(),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify(payload),
        },
        timeoutMs,
      );

      if (!res.ok) {
        return {
          ok: false,
          agentName,
          agentUrl: validatedUrl.toString(),
          text: "",
          error: `Remote A2A agent returned HTTP ${res.status}`,
        };
      }

      const body = (await res.json()) as {
        result?: unknown;
        error?: { code?: number; message?: string };
      };

      if (body.error) {
        return {
          ok: false,
          agentName,
          agentUrl: validatedUrl.toString(),
          text: "",
          error: body.error.message || `A2A JSON-RPC error (${body.error.code ?? "unknown"})`,
        };
      }

      const extracted = extractA2aResultText(body.result);
      const wrappedText = wrapUntrustedA2aResponse(agentName, extracted.text);

      return {
        ok: true,
        agentName,
        agentUrl: validatedUrl.toString(),
        taskId: extracted.taskId,
        status: extracted.status,
        text: wrappedText,
      };
    } catch (err) {
      return {
        ok: false,
        agentName,
        agentUrl: validatedUrl.toString(),
        text: "",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
