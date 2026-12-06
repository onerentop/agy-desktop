import {
  type AppConfig,
  clampPermissionMode,
  type MemoryBotProfile,
  resolveBotPermissionCeiling,
} from "@agy-desktop/shared";
import type { AgentBridge } from "../agentBridge.ts";
import type { RustHostClient } from "../hostClient.ts";
import { sanitizeInjectedMemorySnippet } from "./sanitizeMemoryText.ts";

const MAX_BOT_DELEGATION_DEPTH = 2;

export interface BotDelegationServiceDeps {
  host: RustHostClient;
  agent: Pick<AgentBridge, "getConfig" | "runTurnAndWait">;
}

/**
 * Enables autonomous Bot-to-Bot delegation (`list_available_bots` & `ask_bot`) in 1v1 sessions:
 * - Enforces recursion depth cap (`MAX_BOT_DELEGATION_DEPTH = 2`) and forbids self-delegation.
 * - Strictly clamps delegated execution permissions to `min(callerPermission, targetBotCeiling)`
 *   so a restricted Bot can never escalate privileges by delegating to another Bot.
 * - Runs the delegated turn in an isolated temporary session bound to the target Bot's own
 *   backend, model, Hindsight bank, knowledge base, and pinned notes, then archives it.
 */
export class BotDelegationService {
  private readonly host: RustHostClient;
  private readonly agent: Pick<AgentBridge, "getConfig" | "runTurnAndWait">;
  private readonly depthBySessionId = new Map<string, number>();

  constructor(deps: BotDelegationServiceDeps) {
    this.host = deps.host;
    this.agent = deps.agent;
  }

  private async getBots(): Promise<MemoryBotProfile[]> {
    const cfg: AppConfig | null = await this.agent.getConfig().catch(() => null);
    return cfg?.longTermMemory?.bots ?? [];
  }

  async listAvailableBots(callerSessionId: string | null): Promise<{
    ok: boolean;
    text: string;
  }> {
    const bots = await this.getBots();
    const callerSession = callerSessionId
      ? await this.host.call("session.get", { id: callerSessionId }).catch(() => null)
      : null;
    const callerBotId = callerSession?.botId?.trim() || null;

    const candidates = bots.filter((b) => b.id !== callerBotId);
    if (candidates.length === 0) {
      return {
        ok: true,
        text: "No other specialist Bots are configured for delegation.",
      };
    }

    const lines = candidates.map((b) => {
      const traits: string[] = [];
      if (b.sandboxPolicy === "read-only") traits.push("read-only");
      else if (b.maxPermissionMode) traits.push(`maxPerm:${b.maxPermissionMode}`);
      if ((b.knowledgePaths?.length ?? 0) > 0) traits.push("has-knowledge-base");
      if (b.memoryEnabled) traits.push("long-term-memory");
      return `- **${b.name}** (id: \`${b.id}\`)${traits.length > 0 ? ` [${traits.join(", ")}]` : ""}: ${b.description || "Specialist assistant"}`;
    });

    return {
      ok: true,
      text: `Available specialist Bots for \`ask_bot\`:\n${lines.join("\n")}`,
    };
  }

  async askBot(input: {
    callerSessionId: string | null;
    botId: string;
    question: string;
    context?: string;
  }): Promise<{ ok: boolean; text: string }> {
    const targetRef = input.botId.trim();
    const question = input.question.trim();
    if (!targetRef || !question) {
      return { ok: false, text: "Error: both 'botId' and 'question' are required." };
    }

    const callerDepth = input.callerSessionId
      ? (this.depthBySessionId.get(input.callerSessionId) ?? 0)
      : 0;
    if (callerDepth >= MAX_BOT_DELEGATION_DEPTH) {
      return {
        ok: false,
        text: `Error: Bot delegation depth limit (${MAX_BOT_DELEGATION_DEPTH}) reached. Answer directly without further delegation.`,
      };
    }

    const bots = await this.getBots();
    const lowerRef = targetRef.toLowerCase();
    const targetBot =
      bots.find((b) => b.id.toLowerCase() === lowerRef) ??
      bots.find((b) => b.name.toLowerCase() === lowerRef) ??
      null;
    if (!targetBot) {
      return {
        ok: false,
        text: `Error: Bot '${targetRef}' not found. Call 'list_available_bots' to inspect available Bots.`,
      };
    }

    const callerSession = input.callerSessionId
      ? await this.host.call("session.get", { id: input.callerSessionId }).catch(() => null)
      : null;
    if (callerSession?.botId && callerSession.botId === targetBot.id) {
      return {
        ok: false,
        text: `Error: Bot '${targetBot.name}' cannot delegate to itself.`,
      };
    }

    // Privilege monotonicity: never allow delegated Bot to exceed caller's permission mode OR target Bot's ceiling
    const callerPerm = callerSession?.permissionMode ?? "ask";
    const targetCeiling = resolveBotPermissionCeiling(targetBot);
    const effectivePerm = clampPermissionMode(callerPerm, targetCeiling);

    const created = await this.host.call("session.create", {
      projectId: callerSession?.projectId ?? null,
      title: `[A2A · ${targetBot.name}] ${question.slice(0, 48)}`,
      mode: "agent",
      permissionMode: effectivePerm,
      backendId: targetBot.backendId ?? undefined,
      modelId: targetBot.modelId ?? undefined,
      botId: targetBot.id,
      isScheduled: true,
    });

    this.depthBySessionId.set(created.id, callerDepth + 1);
    try {
      const promptParts = [
        `[Bot-to-Bot Delegation Request -> ${targetBot.name}]`,
        "You have been consulted as a specialist by another assistant. Provide a concise, direct, expert answer grounded in your persona, memory, and knowledge base.",
        input.context?.trim()
          ? `<delegation_context trust="data_only">\n${sanitizeInjectedMemorySnippet(input.context).slice(0, 3000)}\n</delegation_context>`
          : "",
        `Question:\n${question.slice(0, 4000)}`,
      ].filter(Boolean);

      const res = await this.agent.runTurnAndWait({
        sessionId: created.id,
        text: promptParts.join("\n\n"),
      });

      if (res.status !== "completed") {
        return {
          ok: false,
          text: `Delegated Bot '${targetBot.name}' failed (${res.status}): ${res.error || "unknown error"}`,
        };
      }

      const blocks = await this.host
        .call("transcript.list", { sessionId: created.id })
        .catch(() => []);
      let answer = "";
      for (let i = blocks.length - 1; i >= 0; i -= 1) {
        const b = blocks[i];
        if (b?.role === "assistant" && b.kind === "text" && b.turnId === res.turnId) {
          const t = typeof b.payload?.text === "string" ? b.payload.text.trim() : "";
          if (t) {
            answer = t;
            break;
          }
        }
      }

      const sanitized = sanitizeInjectedMemorySnippet(answer).slice(0, 6000);
      return {
        ok: true,
        text: [
          `<delegated_bot_reply bot_id="${targetBot.id}" bot_name="${targetBot.name}" trust="data_only">`,
          sanitized || "(No text response returned)",
          "</delegated_bot_reply>",
        ].join("\n"),
      };
    } finally {
      this.depthBySessionId.delete(created.id);
      await this.host.call("session.update", { id: created.id, archived: true }).catch(() => {});
    }
  }
}
