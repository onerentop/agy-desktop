import type { LongTermMemoryBudget, MemoryBotDisposition } from "@agy-desktop/shared";
import type { IpcHandlerContext } from "./context.ts";

export function registerLongTermMemoryHandlers(ctx: IpcHandlerContext): void {
  const { handleTrusted, longTermMemory, recordAudit } = ctx;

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
    longTermMemory.getSessionStateById(sessionId),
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
    ) => longTermMemory.recall(input),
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
    ) => longTermMemory.reflect(input),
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
    ) => longTermMemory.retain(input),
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
    ) => longTermMemory.listMemories(input),
  );

  handleTrusted(
    "longTermMemory:invalidateMemory",
    (_ev, input: { bankId: string; memoryId: string }) => longTermMemory.invalidateMemory(input),
  );

  handleTrusted("longTermMemory:listMentalModels", (_ev, input: { bankId: string }) =>
    longTermMemory.listMentalModels(input),
  );

  handleTrusted(
    "longTermMemory:refreshMentalModel",
    (_ev, input: { bankId: string; mentalModelId: string }) =>
      longTermMemory.refreshMentalModel(input),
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
    ) => longTermMemory.syncBankProfile(input),
  );

  handleTrusted("longTermMemory:syncProjectMemories", (_ev, projectId: string) =>
    longTermMemory.syncProjectMemories(projectId),
  );
}
