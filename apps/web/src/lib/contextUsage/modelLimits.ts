import { isCustomOrchestratorModel } from "@agy-desktop/shared";

export function inferContextWindowForModel(
  modelId: string | null | undefined,
  orchestratorModels?: {
    plannerModelId?: string | null;
    executorModelId?: string | null;
  },
): {
  tokens: number;
  estimated: boolean;
} {
  if (isCustomOrchestratorModel(modelId)) {
    const candidates = [
      orchestratorModels?.plannerModelId,
      orchestratorModels?.executorModelId,
    ].filter((id): id is string => Boolean(id?.trim()));
    if (candidates.length > 0) {
      const minTokens = Math.min(...candidates.map((id) => inferContextWindowForModel(id).tokens));
      return { tokens: minTokens, estimated: true };
    }
    return { tokens: 1_000_000, estimated: true };
  }
  const id = (modelId ?? "").toLowerCase();
  if (
    !id ||
    id.includes("gemini") ||
    id.includes("neon") ||
    id.includes("hydrogen") ||
    id.includes("carbon") ||
    id.includes("argon") ||
    id.includes("orchestrator") ||
    id.includes("antigravity")
  ) {
    return { tokens: 1_000_000, estimated: true };
  }
  if (id.includes("claude")) {
    return { tokens: 200_000, estimated: true };
  }
  if (id.includes("gpt-4.1") || id.includes("gpt-5")) {
    return { tokens: 1_000_000, estimated: true };
  }
  return { tokens: 200_000, estimated: true };
}

export function formatCost(amount?: number, currency?: string, estimated = false): string {
  if (amount === undefined || !Number.isFinite(amount) || amount <= 0) return "—";
  const sym = !currency || currency.toUpperCase() === "USD" ? "$" : `${currency} `;
  const formatted = amount < 0.1 ? `${sym}${amount.toFixed(4)}` : `${sym}${amount.toFixed(2)}`;
  return estimated ? `≈ ${formatted}` : formatted;
}

/**
 * Detects whether a provider's reported `outputTokens` already includes `thinkingTokens`
 * by comparing `(input + output + cachedRead)` vs `(input + output + thinking + cachedRead)`
 * against the provider's authoritative `turnTotalTokens`.
 */
export function isThinkingIncludedInOutput(
  inputTokens: number,
  outputTokens: number,
  thinkingTokens: number,
  cachedReadTokens?: number,
  turnTotalTokens?: number,
): boolean {
  if (thinkingTokens <= 0 || outputTokens < thinkingTokens) return false;
  if (turnTotalTokens === undefined || turnTotalTokens <= 0) return false;
  const withoutThinking = inputTokens + outputTokens + (cachedReadTokens ?? 0);
  const withThinking = withoutThinking + thinkingTokens;
  const diffWithout = Math.abs(withoutThinking - turnTotalTokens);
  const diffWith = Math.abs(withThinking - turnTotalTokens);
  const tolerance = Math.max(16, Math.round(turnTotalTokens * 0.01));
  return diffWithout < diffWith && diffWithout <= tolerance;
}

/**
 * Estimates equivalent API cost in USD when ACP does not report explicit billing cost
 * (e.g., Google AI Ultra / Pro OAuth subscription accounts).
 */
export function estimateApiCostUsd(
  modelId: string | null | undefined,
  inputTokens: number,
  outputTokens: number,
  thinkingTokens: number,
  cachedReadTokens = 0,
  thinkingIncludedInOutput = false,
): number {
  const lower = (modelId ?? "").toLowerCase();
  let inPerM = 1.25;
  let cachePerM = 0.125;
  let outPerM = 10.0;

  if (lower.includes("opus")) {
    inPerM = 15.0;
    cachePerM = 1.5;
    outPerM = 75.0;
  } else if (lower.includes("haiku")) {
    inPerM = 0.8;
    cachePerM = 0.08;
    outPerM = 4.0;
  } else if (lower.includes("claude") || lower.includes("sonnet")) {
    inPerM = 3.0;
    cachePerM = 0.3;
    outPerM = 15.0;
  } else if (lower.includes("flash-lite") || lower.includes("lite") || lower.includes("hydrogen")) {
    inPerM = 0.1;
    cachePerM = 0.025;
    outPerM = 0.4;
  } else if (lower.includes("flash") || lower.includes("argon")) {
    inPerM = 0.3;
    cachePerM = 0.075;
    outPerM = 2.5;
  } else if (lower.includes("gpt") || lower.includes("openai")) {
    inPerM = 2.5;
    cachePerM = 0.25;
    outPerM = 10.0;
  }

  const inCost = (Math.max(0, inputTokens) / 1_000_000) * inPerM;
  const cacheCost = (Math.max(0, cachedReadTokens) / 1_000_000) * cachePerM;
  const billableThinking = thinkingIncludedInOutput ? 0 : Math.max(0, thinkingTokens);
  const outCost = ((Math.max(0, outputTokens) + billableThinking) / 1_000_000) * outPerM;
  return inCost + cacheCost + outCost;
}
