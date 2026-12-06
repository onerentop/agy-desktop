import type { MemoryBotProfile } from "./memory.ts";

/**
 * Standard Google Agent2Agent (A2A) Protocol Agent Card (`/.well-known/agent-card.json`).
 * Strictly sanitized: never exposes system prompts, secrets, local knowledge paths, or private Bank IDs.
 */
export interface A2aAgentSkill {
  id: string;
  name: string;
  description: string;
  tags: string[];
  examples?: string[];
}

export interface A2aAgentCard {
  protocolVersion: "0.2.5";
  name: string;
  description: string;
  url: string;
  version: string;
  provider: {
    organization: string;
    url: string;
  };
  capabilities: {
    streaming: boolean;
    pushNotifications: boolean;
    stateTransitionHistory: boolean;
  };
  authentication: {
    schemes: string[];
  };
  defaultInputModes: string[];
  defaultOutputModes: string[];
  skills: A2aAgentSkill[];
  "x-agy-bot": {
    botId: string;
    memoryEnabled: boolean;
    sandboxPolicy: "inherit" | "read-only" | "worktree";
    maxPermissionMode: string | null;
    hasKnowledgeBase: boolean;
  };
}

export interface A2aAgentCatalog {
  protocolVersion: "0.2.5";
  generatedAt: string;
  agents: A2aAgentCard[];
}

function slugifySegment(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "agent"
  );
}

/**
 * Build a sanitized Google A2A-compliant Agent Card for a Bot profile.
 */
export function buildA2aAgentCard(
  bot: MemoryBotProfile,
  options?: { baseUrl?: string | null; version?: string },
): A2aAgentCard {
  const cleanBase = (options?.baseUrl ?? "").trim().replace(/\/+$/, "");
  const cardUrl = cleanBase
    ? `${cleanBase}/.well-known/agent-card.json?botId=${encodeURIComponent(bot.id)}`
    : `agy://bots/${encodeURIComponent(bot.id)}`;

  const skills: A2aAgentSkill[] = [];

  // Primary capability derived from Bot name, description, and starter prompts
  skills.push({
    id: `${slugifySegment(bot.id)}-primary`,
    name: bot.name,
    description:
      bot.description.trim() || `Persistent specialist assistant (${bot.name}) powered by AGY.`,
    tags: [
      "agy-bot",
      ...(bot.memoryEnabled ? ["long-term-memory"] : []),
      ...(bot.sandboxPolicy === "read-only" ? ["read-only"] : []),
      ...((bot.knowledgePaths?.length ?? 0) > 0 ? ["knowledge-base"] : []),
    ],
    ...(bot.starterPrompts.length > 0 ? { examples: bot.starterPrompts.slice(0, 4) } : {}),
  });

  // Expose explicitly allowlisted skill names as discrete A2A skill descriptors
  for (const sk of (bot.enabledSkills ?? []).slice(0, 12)) {
    const trimmed = sk.trim();
    if (!trimmed) continue;
    skills.push({
      id: `${slugifySegment(bot.id)}-skill-${slugifySegment(trimmed)}`,
      name: trimmed,
      description: `Enabled specialist skill "${trimmed}" for ${bot.name}.`,
      tags: ["skill", slugifySegment(trimmed)],
    });
  }

  return {
    protocolVersion: "0.2.5",
    name: bot.name,
    description: bot.description.trim() || `AGY Desktop persistent assistant (${bot.name}).`,
    url: cardUrl,
    version: options?.version ?? "1.0.0",
    provider: {
      organization: "AGY Desktop",
      url: "https://github.com/onerentop/agy-desktop",
    },
    capabilities: {
      streaming: true,
      pushNotifications: true,
      stateTransitionHistory: true,
    },
    authentication: {
      schemes: ["Bearer"],
    },
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain", "text/markdown"],
    skills,
    "x-agy-bot": {
      botId: bot.id,
      memoryEnabled: Boolean(bot.memoryEnabled),
      sandboxPolicy: bot.sandboxPolicy ?? "inherit",
      maxPermissionMode: bot.maxPermissionMode ?? null,
      hasKnowledgeBase: (bot.knowledgePaths?.length ?? 0) > 0,
    },
  };
}

export function buildA2aAgentCatalog(
  bots: readonly MemoryBotProfile[],
  options?: { baseUrl?: string | null; version?: string },
): A2aAgentCatalog {
  return {
    protocolVersion: "0.2.5",
    generatedAt: new Date().toISOString(),
    agents: bots.slice(0, 50).map((b) => buildA2aAgentCard(b, options)),
  };
}

export function serializeBotToA2aCardJson(
  bot: MemoryBotProfile,
  options?: { baseUrl?: string | null; version?: string },
): string {
  return `${JSON.stringify(buildA2aAgentCard(bot, options), null, 2)}\n`;
}
