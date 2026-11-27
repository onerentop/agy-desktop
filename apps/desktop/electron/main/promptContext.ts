import type { CustomSubagent, ProjectMemory, SessionMode, SkillEntry } from "@agy-desktop/shared";

export const DEFAULT_MAX_MEMORY_CHARS = 4000;
const MAX_SKILL_CONTENT_CHARS = 6000;

export function parseInvokedSkill(text: string): { skillName: string; restText: string } | null {
  const match = /^\/skill:([^\s]+)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match?.[1]) return null;
  return {
    skillName: match[1].trim(),
    restText: (match[2] ?? "").trim(),
  };
}

export function parseInvokedSubagent(text: string): { slug: string; cleanedText: string } | null {
  const match = /(?:^|\s)@agent:([a-zA-Z0-9_-]+)/i.exec(text);
  if (!match?.[1]) return null;
  const slug = match[1].toLowerCase();
  const cleanedText = text.replace(new RegExp(`@agent:${match[1]}\\b`, "i"), "").trim();
  return { slug, cleanedText };
}

export function formatMemoriesWithBudget(
  memories: ProjectMemory[],
  maxChars = DEFAULT_MAX_MEMORY_CHARS,
): string {
  const enabled = memories.filter((m) => m.enabled && (m.title.trim() || m.content.trim()));
  if (enabled.length === 0 || maxChars <= 0) return "";

  const lines: string[] = [];
  let used = 0;
  let truncated = false;

  for (const mem of enabled) {
    const entry = `- **${mem.title.trim()}**: ${mem.content.trim()}`;
    if (used + entry.length + 1 <= maxChars) {
      lines.push(entry);
      used += entry.length + 1;
    } else {
      const remaining = maxChars - used;
      if (remaining > 40) {
        lines.push(`${entry.slice(0, remaining - 3)}...`);
      }
      truncated = true;
      break;
    }
  }

  if (lines.length === 0) return "";
  if (truncated) {
    lines.push("... [truncated to stay within project memory budget]");
  }
  return lines.join("\n");
}

export interface BuildEffectivePromptInput {
  userText: string;
  sessionMode: SessionMode;
  globalInstructions?: string;
  projectInstructions?: string;
  instructionsEnabled?: boolean;
  memories?: ProjectMemory[];
  maxMemoryChars?: number;
  activeSkill?: SkillEntry | null;
  activeSubagent?: CustomSubagent | null;
  compactionSummary?: string | null;
}

export function buildEffectivePrompt(input: BuildEffectivePromptInput): string {
  const sections: string[] = [];

  const compactInst = input.compactionSummary?.trim();
  if (compactInst) {
    sections.push(
      `[CONVERSATION COMPACTION SUMMARY]\nThe earlier conversation history was compacted to preserve context budget. Continue seamlessly from this checkpoint:\n${compactInst}`,
    );
  }

  const globalInst = input.globalInstructions?.trim();
  if (globalInst) {
    sections.push(`[GLOBAL INSTRUCTIONS]\n${globalInst}`);
  }

  const projectInst = input.instructionsEnabled !== false ? input.projectInstructions?.trim() : "";
  if (projectInst) {
    sections.push(`[PROJECT INSTRUCTIONS]\n${projectInst}`);
  }

  const memoryBlock = formatMemoriesWithBudget(
    input.memories ?? [],
    input.maxMemoryChars ?? DEFAULT_MAX_MEMORY_CHARS,
  );
  if (memoryBlock) {
    sections.push(`[PROJECT MEMORY]\n${memoryBlock}`);
  }

  if (input.activeSkill?.enabled) {
    const skillBody =
      input.activeSkill.content.length > MAX_SKILL_CONTENT_CHARS
        ? `${input.activeSkill.content.slice(0, MAX_SKILL_CONTENT_CHARS)}\n... [skill truncated]`
        : input.activeSkill.content;
    sections.push(
      `[ACTIVE SKILL: ${input.activeSkill.name}]\nSkill file: ${input.activeSkill.filePath}\nFollow the instructions in this skill carefully:\n${skillBody}`,
    );
  }

  if (input.activeSubagent?.enabled) {
    sections.push(
      `[CUSTOM SUBAGENT PERSONA: ${input.activeSubagent.name} (@agent:${input.activeSubagent.slug})]\n${
        input.activeSubagent.description ? `Role: ${input.activeSubagent.description}\n` : ""
      }${input.activeSubagent.systemPrompt}`,
    );
  }

  const contextPrefix = sections.length > 0 ? `${sections.join("\n\n")}\n\n---\n\n` : "";

  if (input.sessionMode === "plan") {
    return `${contextPrefix}[PLAN MODE] Inspect the workspace and produce a clear, concrete implementation plan in Markdown. Do NOT edit files or execute destructive commands until the user approves the plan.\n\nUser request:\n${input.userText}`;
  }

  if (input.sessionMode === "goal") {
    const stripped = input.userText.trimStart().replace(/^\/goal(?:\s+|$)/i, "");
    if (!contextPrefix) {
      return stripped ? `/goal ${stripped}` : "/goal";
    }
    return `/goal ${contextPrefix}${stripped}`;
  }

  return `${contextPrefix}${input.userText}`;
}
