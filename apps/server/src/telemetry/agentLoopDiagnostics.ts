import crypto from "node:crypto";

const STALL_WARNING_THRESHOLD = 3;
const CIRCUIT_BREAKER_DENY_THRESHOLD = 4;

const PURE_ACK_TOOL_RE =
  /\b(?:update_steps|todo|write_file|edit_file|team_release_files|html_render|browser_click|browser_type)\b/i;

export interface TurnLoopDiagnosticsSummary {
  toolCallCount: number;
  failedToolCount: number;
  silentFailureCount: number;
  loopStalled: boolean;
  maxIdenticalRepeats: number;
  stalledToolTitle: string | null;
}

interface SessionLoopTrackerState {
  settledCallIds: Set<string>;
  toolCallCount: number;
  failedToolCount: number;
  silentFailureCount: number;
  lastFingerprint: string | null;
  consecutiveIdenticalCount: number;
  consecutiveUnproductiveCount: number;
  maxIdenticalRepeats: number;
  stalledToolTitle: string | null;
}

function stableNormalizeValue(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value ?? null;
  if (Array.isArray(value)) {
    return value.map((item) => stableNormalizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      sorted[key] = stableNormalizeValue(obj[key], depth + 1);
    }
    return sorted;
  }
  return value;
}

export function computeToolCallFingerprint(
  toolKind: string,
  toolTitle: string,
  rawInput?: Record<string, unknown>,
): string {
  const normalized = JSON.stringify({
    k: (toolKind ?? "").trim().toLowerCase(),
    t: (toolTitle ?? "").trim().toLowerCase(),
    i: stableNormalizeValue(rawInput ?? {}),
  });
  return crypto.createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 24);
}

/**
 * Detects "HTTP 200 OK" style silent tool failures where a query/inspection tool returned an empty
 * payload or an embedded `{"ok": false}` / `{"isError": true}` / `{"error": "..."}` envelope.
 */
export function isSilentToolFailure(
  toolKind: string,
  toolTitle: string,
  status: string,
  output: unknown,
): boolean {
  if (status !== "completed") return false;
  if (PURE_ACK_TOOL_RE.test(`${toolKind} ${toolTitle}`)) {
    return false;
  }
  if (output === null || output === undefined) {
    return true;
  }
  if (typeof output === "string") {
    const trimmed = output.trim();
    if (!trimmed || trimmed === "null" || trimmed === "{}") {
      return true;
    }
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        if (
          parsed.isError === true ||
          parsed.ok === false ||
          (typeof parsed.error === "string" && parsed.error.trim().length > 0)
        ) {
          return true;
        }
      } catch {
        // Plain text output
      }
    }
    return false;
  }
  if (typeof output === "object" && !Array.isArray(output)) {
    const obj = output as Record<string, unknown>;
    if (Object.keys(obj).length === 0) return true;
    if (
      obj.isError === true ||
      obj.ok === false ||
      (typeof obj.error === "string" && obj.error.trim().length > 0)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Tracks per-turn tool execution health aligned with OpenTelemetry GenAI / Arize Phoenix / Langfuse
 * best practices:
 *   1. Flags silent tool failures (empty/error payloads masked as completed calls).
 *   2. Detects identical-argument tool call loops and trips a pre-tool circuit breaker after 4
 *      consecutive unproductive repeats so runaway agents self-correct instead of burning budget.
 */
export class AgentLoopDiagnosticsTracker {
  private readonly states = new Map<string, SessionLoopTrackerState>();

  beginTurn(sessionId: string): void {
    this.states.set(sessionId, {
      settledCallIds: new Set<string>(),
      toolCallCount: 0,
      failedToolCount: 0,
      silentFailureCount: 0,
      lastFingerprint: null,
      consecutiveIdenticalCount: 0,
      consecutiveUnproductiveCount: 0,
      maxIdenticalRepeats: 0,
      stalledToolTitle: null,
    });
  }

  observeSettledToolCall(input: {
    sessionId: string;
    toolCallId: string;
    toolKind: string;
    toolTitle: string;
    status: "pending" | "in_progress" | "completed" | "failed";
    rawInput?: Record<string, unknown>;
    output?: unknown;
  }): void {
    if (input.status !== "completed" && input.status !== "failed") {
      return;
    }
    let state = this.states.get(input.sessionId);
    if (!state) {
      this.beginTurn(input.sessionId);
      state = this.states.get(input.sessionId);
      if (!state) return;
    }
    if (state.settledCallIds.has(input.toolCallId)) {
      return;
    }
    state.settledCallIds.add(input.toolCallId);
    state.toolCallCount += 1;

    const failed = input.status === "failed";
    const silentFail = isSilentToolFailure(
      input.toolKind,
      input.toolTitle,
      input.status,
      input.output,
    );
    if (failed) state.failedToolCount += 1;
    if (silentFail) state.silentFailureCount += 1;

    const fp = computeToolCallFingerprint(input.toolKind, input.toolTitle, input.rawInput);
    if (state.lastFingerprint === fp) {
      state.consecutiveIdenticalCount += 1;
      if (failed || silentFail) {
        state.consecutiveUnproductiveCount += 1;
      } else {
        // Even identical successful read calls repeated 3+ times in a row signal an attention loop
        state.consecutiveUnproductiveCount += 1;
      }
    } else {
      state.lastFingerprint = fp;
      state.consecutiveIdenticalCount = 1;
      state.consecutiveUnproductiveCount = failed || silentFail ? 1 : 0;
    }

    if (state.consecutiveIdenticalCount > state.maxIdenticalRepeats) {
      state.maxIdenticalRepeats = state.consecutiveIdenticalCount;
    }
    if (state.consecutiveIdenticalCount >= STALL_WARNING_THRESHOLD && !state.stalledToolTitle) {
      state.stalledToolTitle = input.toolTitle || input.toolKind || "tool_call";
    }
  }

  evaluatePreToolCircuitBreaker(input: {
    sessionId: string;
    toolKind: string;
    toolTitle: string;
    rawInput?: Record<string, unknown>;
  }): { trip: boolean; reason?: string; repeatCount: number } {
    const state = this.states.get(input.sessionId);
    if (!state?.lastFingerprint) {
      return { trip: false, repeatCount: 0 };
    }
    const fp = computeToolCallFingerprint(input.toolKind, input.toolTitle, input.rawInput);
    if (
      fp === state.lastFingerprint &&
      state.consecutiveIdenticalCount >= CIRCUIT_BREAKER_DENY_THRESHOLD &&
      state.consecutiveUnproductiveCount >= STALL_WARNING_THRESHOLD
    ) {
      const label = input.toolTitle || input.toolKind || "tool";
      return {
        trip: true,
        repeatCount: state.consecutiveIdenticalCount + 1,
        reason: `[Loop Circuit Breaker] Tool "${label}" was invoked ${state.consecutiveIdenticalCount} consecutive times with identical arguments without progress. Do not repeat the exact same call—adjust parameters, inspect root cause, or switch strategy.`,
      };
    }
    return { trip: false, repeatCount: state.consecutiveIdenticalCount };
  }

  getSummary(sessionId: string): TurnLoopDiagnosticsSummary {
    const state = this.states.get(sessionId);
    if (!state) {
      return {
        toolCallCount: 0,
        failedToolCount: 0,
        silentFailureCount: 0,
        loopStalled: false,
        maxIdenticalRepeats: 0,
        stalledToolTitle: null,
      };
    }
    return {
      toolCallCount: state.toolCallCount,
      failedToolCount: state.failedToolCount,
      silentFailureCount: state.silentFailureCount,
      loopStalled: state.maxIdenticalRepeats >= STALL_WARNING_THRESHOLD,
      maxIdenticalRepeats: state.maxIdenticalRepeats,
      stalledToolTitle: state.stalledToolTitle,
    };
  }

  consumeTurnSummary(sessionId: string): TurnLoopDiagnosticsSummary {
    const summary = this.getSummary(sessionId);
    this.states.delete(sessionId);
    return summary;
  }
}

export const sharedAgentLoopDiagnostics = new AgentLoopDiagnosticsTracker();
