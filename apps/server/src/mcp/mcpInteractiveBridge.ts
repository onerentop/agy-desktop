import crypto from "node:crypto";
import type {
  McpElicitationRequest,
  McpElicitationResponse,
  McpServerPolicyOverride,
} from "@agy-desktop/shared";

const DEFAULT_ELICITATION_TIMEOUT_MS = 2 * 60 * 1000;
const DEFAULT_MAX_SAMPLING_PER_MINUTE = 20;
const SAMPLING_WINDOW_MS = 60 * 1000;
const DEFAULT_SAMPLING_MAX_TOKENS = 1024;
const MIN_SAMPLING_MAX_TOKENS = 64;
const MAX_SAMPLING_MAX_TOKENS = 4096;

export interface McpSamplingMessage {
  role: string;
  content: string;
}

export interface McpSamplingRequestInput {
  serverId: string;
  messages: McpSamplingMessage[];
  maxTokens?: number;
  policy?: McpServerPolicyOverride;
}

export interface McpSamplingPromptPayload {
  serverId: string;
  messages: McpSamplingMessage[];
  maxTokens: number;
}

export interface McpSamplingPromptOutput {
  content: string;
  model?: string;
  stopReason?: string;
}

export interface McpSamplingResult {
  ok: boolean;
  content?: string;
  model?: string;
  stopReason?: string;
  error?: string;
}

export interface McpInteractiveBridgeDeps {
  emitElicitation: (request: McpElicitationRequest) => void | Promise<void>;
  runEphemeralPrompt?: (input: McpSamplingPromptPayload) => Promise<McpSamplingPromptOutput>;
  defaultElicitationTimeoutMs?: number;
  maxSamplingPerMinute?: number;
  now?: () => number;
}

interface PendingElicitationEntry {
  request: McpElicitationRequest;
  resolve: (response: McpElicitationResponse) => void;
  timer: ReturnType<typeof setTimeout>;
}

function assertSafeElicitationUrl(rawUrl: string | undefined): string {
  const trimmed = rawUrl?.trim() ?? "";
  if (!trimmed) {
    throw new Error("URL elicitation mode requires a non-empty https:// URL");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid elicitation URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error("URL elicitation mode only allows https:// URLs");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Elicitation URL must not include embedded credentials");
  }
  return parsed.toString();
}

export class McpInteractiveBridge {
  private readonly emitElicitation: McpInteractiveBridgeDeps["emitElicitation"];
  private readonly runEphemeralPrompt: McpInteractiveBridgeDeps["runEphemeralPrompt"];
  private readonly defaultElicitationTimeoutMs: number;
  private readonly maxSamplingPerMinute: number;
  private readonly now: () => number;

  private readonly pendingElicitations = new Map<string, PendingElicitationEntry>();
  private readonly samplingTimestampsByServer = new Map<string, number[]>();

  constructor(deps: McpInteractiveBridgeDeps) {
    this.emitElicitation = deps.emitElicitation;
    this.runEphemeralPrompt = deps.runEphemeralPrompt;
    this.defaultElicitationTimeoutMs =
      deps.defaultElicitationTimeoutMs ?? DEFAULT_ELICITATION_TIMEOUT_MS;
    this.maxSamplingPerMinute = deps.maxSamplingPerMinute ?? DEFAULT_MAX_SAMPLING_PER_MINUTE;
    this.now = deps.now ?? (() => Date.now());
  }

  /**
   * Dispatch an MCP Elicitation request (Form or URL mode) to the UI layer and await the user response.
   * URL mode strictly enforces `https://`. Automatically resolves with `{ action: "cancel" }` on timeout.
   */
  async requestElicitation(
    input: Omit<McpElicitationRequest, "requestId" | "createdAt">,
    timeoutMs?: number,
  ): Promise<McpElicitationResponse> {
    let validatedUrl = input.url;
    if (input.mode === "url") {
      validatedUrl = assertSafeElicitationUrl(input.url);
    }

    const requestId = crypto.randomUUID();
    const request: McpElicitationRequest = {
      ...input,
      url: validatedUrl,
      requestId,
      createdAt: this.now(),
    };

    const effectiveTimeout = Math.max(10, timeoutMs ?? this.defaultElicitationTimeoutMs);

    return new Promise<McpElicitationResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        const entry = this.pendingElicitations.get(requestId);
        if (!entry) return;
        this.pendingElicitations.delete(requestId);
        entry.resolve({ requestId, action: "cancel" });
      }, effectiveTimeout);

      if (typeof timer.unref === "function") {
        timer.unref();
      }

      this.pendingElicitations.set(requestId, { request, resolve, timer });

      Promise.resolve()
        .then(() => this.emitElicitation(request))
        .catch((err) => {
          const entry = this.pendingElicitations.get(requestId);
          if (!entry) return;
          clearTimeout(entry.timer);
          this.pendingElicitations.delete(requestId);
          reject(err instanceof Error ? err : new Error(String(err)));
        });
    });
  }

  /**
   * Resolve a pending elicitation request with the user's response.
   * Returns `true` if a matching pending request was resolved.
   */
  respondElicitation(response: McpElicitationResponse): boolean {
    const entry = this.pendingElicitations.get(response.requestId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pendingElicitations.delete(response.requestId);
    entry.resolve(response);
    return true;
  }

  listPendingElicitations(): McpElicitationRequest[] {
    return Array.from(this.pendingElicitations.values(), (entry) => entry.request);
  }

  dispose(): void {
    for (const [requestId, entry] of this.pendingElicitations) {
      clearTimeout(entry.timer);
      entry.resolve({ requestId, action: "cancel" });
    }
    this.pendingElicitations.clear();
  }

  /**
   * Handle an MCP Sampling request with fail-closed policy enforcement,
   * token cap clamping, and per-server sliding-window rate limiting (20 req/min).
   */
  async handleSamplingRequest(input: McpSamplingRequestInput): Promise<McpSamplingResult> {
    if (input.policy?.allowSampling !== true) {
      return {
        ok: false,
        error: "MCP sampling is disabled by policy (allowSampling must be explicitly enabled).",
      };
    }

    if (!Array.isArray(input.messages) || input.messages.length === 0) {
      return {
        ok: false,
        error: "MCP sampling request must include at least one message.",
      };
    }

    if (!this.runEphemeralPrompt) {
      return {
        ok: false,
        error: "MCP sampling runner is not configured.",
      };
    }

    const now = this.now();
    const cutoff = now - SAMPLING_WINDOW_MS;
    const prevTimestamps = this.samplingTimestampsByServer.get(input.serverId) ?? [];
    const recentTimestamps = prevTimestamps.filter((ts) => ts > cutoff);
    if (recentTimestamps.length >= this.maxSamplingPerMinute) {
      this.samplingTimestampsByServer.set(input.serverId, recentTimestamps);
      return {
        ok: false,
        error: `MCP sampling rate limit exceeded (max ${this.maxSamplingPerMinute} requests/minute).`,
      };
    }

    const policyMaxTokens = Math.max(
      MIN_SAMPLING_MAX_TOKENS,
      Math.min(
        MAX_SAMPLING_MAX_TOKENS,
        input.policy.samplingMaxTokens ?? DEFAULT_SAMPLING_MAX_TOKENS,
      ),
    );
    const requestedTokens =
      typeof input.maxTokens === "number" && Number.isFinite(input.maxTokens) && input.maxTokens > 0
        ? Math.floor(input.maxTokens)
        : policyMaxTokens;
    const clampedMaxTokens = Math.min(requestedTokens, policyMaxTokens);

    recentTimestamps.push(now);
    this.samplingTimestampsByServer.set(input.serverId, recentTimestamps);

    try {
      const output = await this.runEphemeralPrompt({
        serverId: input.serverId,
        messages: input.messages,
        maxTokens: clampedMaxTokens,
      });
      return {
        ok: true,
        content: output.content,
        model: output.model,
        stopReason: output.stopReason,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
