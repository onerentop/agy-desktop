import {
  CreateMentalModelInputSchema,
  DeleteMentalModelInputSchema,
  GenerateBotDraftInputSchema,
  type LongTermMemoryBudget,
  type MemoryBotDisposition,
} from "@agy-desktop/shared";
import { generateBotDraftWithFallback } from "../memory/botDraftGenerator.ts";
import type { IpcHandlerContext } from "./context.ts";

function assertBankId(raw: unknown): string {
  const bankId = typeof raw === "string" ? raw.trim() : "";
  if (!bankId || bankId.length > 128) {
    throw new Error("Invalid bankId: must be a non-empty string up to 128 characters.");
  }
  return bankId;
}

function clampString(raw: unknown, maxLen: number): string {
  const str = typeof raw === "string" ? raw.trim() : "";
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function clampBudget(raw: unknown): LongTermMemoryBudget | undefined {
  return raw === "low" || raw === "mid" || raw === "high" ? raw : undefined;
}

function clampLimit(raw: unknown, fallback = 30): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  return Math.max(1, Math.min(100, Math.round(raw)));
}

export function registerLongTermMemoryHandlers(ctx: IpcHandlerContext): void {
  const { handleTrusted, longTermMemory, agent, recordAudit } = ctx;

  handleTrusted("longTermMemory:getSecretState", () => longTermMemory.getSecretState());

  handleTrusted("longTermMemory:saveApiKey", async (_ev, apiKey: string) => {
    const res = await longTermMemory.saveApiKey(String(apiKey ?? ""));
    recordAudit(
      "memory",
      "long_term_memory.save_api_key",
      res.hasApiKey ? "Saved Hindsight API key" : "Cleared Hindsight API key",
      { hasApiKey: res.hasApiKey },
      "info",
    );
    return res;
  });

  handleTrusted("longTermMemory:clearApiKey", async () => {
    const res = await longTermMemory.clearApiKey();
    recordAudit(
      "memory",
      "long_term_memory.clear_api_key",
      "Cleared Hindsight API key",
      { hasApiKey: false },
      "info",
    );
    return res;
  });

  handleTrusted(
    "longTermMemory:testConnection",
    (_ev, override?: { baseUrl?: string; apiKey?: string }) =>
      longTermMemory.testConnection(override),
  );

  handleTrusted("longTermMemory:getSessionState", (_ev, sessionId: string) =>
    longTermMemory.getSessionStateById(clampString(sessionId, 160)),
  );

  handleTrusted("longTermMemory:getBankHealth", (_ev, input: { bankId: string }) =>
    longTermMemory.getBankHealth(assertBankId(input?.bankId)),
  );

  handleTrusted(
    "longTermMemory:recall",
    (
      _ev,
      input: {
        bankId: string;
        query: string;
        maxTokens?: number;
        budget?: LongTermMemoryBudget;
        tags?: string[];
      },
    ) =>
      longTermMemory.recall({
        bankId: assertBankId(input?.bankId),
        query: clampString(input?.query, 4000),
        maxTokens:
          typeof input?.maxTokens === "number" && Number.isFinite(input.maxTokens)
            ? Math.max(256, Math.min(8192, Math.round(input.maxTokens)))
            : undefined,
        budget: clampBudget(input?.budget),
        tags: Array.isArray(input?.tags)
          ? input.tags
              .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
              .slice(0, 16)
          : undefined,
      }),
  );

  handleTrusted(
    "longTermMemory:reflect",
    (
      _ev,
      input: {
        bankId: string;
        query: string;
        budget?: LongTermMemoryBudget;
        context?: string;
      },
    ) =>
      longTermMemory.reflect({
        bankId: assertBankId(input?.bankId),
        query: clampString(input?.query, 4000),
        budget: clampBudget(input?.budget),
        context: input?.context ? clampString(input.context, 500) : undefined,
      }),
  );

  handleTrusted(
    "longTermMemory:retain",
    (
      _ev,
      input: {
        bankId: string;
        content: string;
        context?: string;
        documentId?: string;
        tags?: string[];
        async?: boolean;
      },
    ) =>
      longTermMemory.retain({
        bankId: assertBankId(input?.bankId),
        content: clampString(input?.content, 16_000),
        context: input?.context ? clampString(input.context, 500) : undefined,
        documentId: input?.documentId ? clampString(input.documentId, 160) : undefined,
        tags: Array.isArray(input?.tags)
          ? input.tags
              .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
              .slice(0, 16)
          : undefined,
        async: input?.async,
      }),
  );

  handleTrusted(
    "longTermMemory:listMemories",
    (
      _ev,
      input: {
        bankId: string;
        q?: string;
        type?: string;
        limit?: number;
      },
    ) =>
      longTermMemory.listMemories({
        bankId: assertBankId(input?.bankId),
        q: input?.q ? clampString(input.q, 500) : undefined,
        type: input?.type ? clampString(input.type, 64) : undefined,
        limit: clampLimit(input?.limit, 30),
      }),
  );

  handleTrusted(
    "longTermMemory:invalidateMemory",
    (_ev, input: { bankId: string; memoryId: string }) =>
      longTermMemory.invalidateMemory({
        bankId: assertBankId(input?.bankId),
        memoryId: clampString(input?.memoryId, 160),
      }),
  );

  handleTrusted("longTermMemory:listMentalModels", (_ev, input: { bankId: string }) =>
    longTermMemory.listMentalModels({ bankId: assertBankId(input?.bankId) }),
  );

  handleTrusted("longTermMemory:createMentalModel", async (_ev, rawInput: unknown) => {
    const parsed = CreateMentalModelInputSchema.parse(rawInput);
    const res = await longTermMemory.createMentalModel(parsed);
    if (res.ok) {
      recordAudit(
        "memory",
        "long_term_memory.create_mental_model",
        `Created mental model "${parsed.name}" in bank ${parsed.bankId}`,
        { bankId: parsed.bankId, mentalModelId: res.mentalModelId ?? null },
        "info",
      );
    }
    return res;
  });

  handleTrusted("longTermMemory:deleteMentalModel", async (_ev, rawInput: unknown) => {
    const parsed = DeleteMentalModelInputSchema.parse(rawInput);
    const res = await longTermMemory.deleteMentalModel(parsed);
    if (res.ok) {
      recordAudit(
        "memory",
        "long_term_memory.delete_mental_model",
        `Deleted mental model "${parsed.mentalModelId}" from bank ${parsed.bankId}`,
        { bankId: parsed.bankId, mentalModelId: parsed.mentalModelId },
        "info",
      );
    }
    return res;
  });

  handleTrusted(
    "longTermMemory:refreshMentalModel",
    (_ev, input: { bankId: string; mentalModelId: string }) =>
      longTermMemory.refreshMentalModel({
        bankId: assertBankId(input?.bankId),
        mentalModelId: clampString(input?.mentalModelId, 160),
      }),
  );

  handleTrusted(
    "longTermMemory:syncBankProfile",
    (
      _ev,
      input: {
        bankId: string;
        mission?: string;
        disposition?: MemoryBotDisposition;
      },
    ) =>
      longTermMemory.syncBankProfile({
        bankId: assertBankId(input?.bankId),
        mission: input?.mission !== undefined ? clampString(input.mission, 2000) : undefined,
        disposition: input?.disposition,
      }),
  );

  handleTrusted("longTermMemory:syncProjectMemories", (_ev, projectId: string) =>
    longTermMemory.syncProjectMemories(clampString(projectId, 160)),
  );

  handleTrusted("longTermMemory:generateBotDraft", async (_ev, rawInput: unknown) => {
    const parsed = GenerateBotDraftInputSchema.parse(rawInput);
    const runner =
      typeof agent?.runEphemeralPrompt === "function"
        ? (opts: { prompt: string; timeoutMs?: number; sessionPrefix?: string }) =>
            agent.runEphemeralPrompt(opts)
        : null;
    return generateBotDraftWithFallback(parsed, runner);
  });
}
