import type {
  AppConfig,
  DistillSkillFromSessionInput,
  DistillSkillFromSessionResult,
  SkillEntry,
  TranscriptBlock,
} from "@agy-desktop/shared";
import type { AgentBridge } from "../agentBridge.ts";
import type { RustHostClient } from "../hostClient.ts";
import {
  redactSensitiveMemoryText,
  stripInjectedMemoryBlocks,
  stripInvisibleControlChars,
} from "../memory/sanitizeMemoryText.ts";

export interface SkillDistillerDeps {
  host: RustHostClient;
  agent: Pick<AgentBridge, "getConfig" | "updateConfig" | "runEphemeralPrompt">;
  extensions: {
    listSkills: (projectPath?: string | null) => Promise<SkillEntry[]>;
    createSkill: (input: {
      scope: "global" | "project";
      projectPath?: string | null;
      name: string;
      description: string;
      body: string;
    }) => Promise<SkillEntry>;
  };
}

interface ParsedDistilledSkill {
  name: string;
  description: string;
  body: string;
}

function slugifySkillName(raw: string): string {
  const ascii = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return ascii || `skill-${Date.now().toString(36).slice(-5)}`;
}

function extractTranscriptSummary(blocks: readonly TranscriptBlock[]): {
  userGoals: string[];
  assistantConclusions: string[];
  toolNames: string[];
  conversationText: string;
} {
  const userGoals: string[] = [];
  const assistantConclusions: string[] = [];
  const toolSet = new Set<string>();
  const lines: string[] = [];

  for (const block of blocks) {
    const payload =
      block.payload && typeof block.payload === "object"
        ? (block.payload as Record<string, unknown>)
        : {};

    if (block.kind === "text") {
      const rawText = typeof payload.text === "string" ? payload.text : "";
      const cleaned = redactSensitiveMemoryText(
        stripInvisibleControlChars(stripInjectedMemoryBlocks(rawText)),
      ).trim();
      if (!cleaned) continue;

      if (block.role === "user") {
        userGoals.push(cleaned);
        lines.push(`User: ${cleaned.slice(0, 1200)}`);
      } else if (block.role === "assistant") {
        assistantConclusions.push(cleaned);
        lines.push(`Assistant: ${cleaned.slice(0, 1800)}`);
      }
    } else if (block.kind === "tool_call") {
      const toolName =
        typeof payload.title === "string"
          ? payload.title
          : typeof payload.toolName === "string"
            ? payload.toolName
            : typeof payload.name === "string"
              ? payload.name
              : "";
      if (toolName.trim()) {
        toolSet.add(toolName.trim().slice(0, 80));
      }
    }
  }

  return {
    userGoals,
    assistantConclusions,
    toolNames: Array.from(toolSet).slice(0, 12),
    conversationText: lines.join("\n\n").slice(0, 14_000),
  };
}

function parseAiDistilledMarkdown(
  rawOutput: string,
  fallbackName: string,
): ParsedDistilledSkill | null {
  let trimmed = rawOutput.trim();
  if (!trimmed) return null;

  // Strip outer markdown fence if the model wrapped the entire SKILL.md inside ```markdown ... ```
  const fenced = /^```(?:markdown|md|yaml)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(trimmed);
  if (fenced?.[1]) {
    trimmed = fenced[1].trim();
  }

  trimmed = redactSensitiveMemoryText(stripInvisibleControlChars(trimmed)).trim();
  if (trimmed.length < 30) return null;

  let name = fallbackName;
  let description = "";
  let body = trimmed;

  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(trimmed);
  if (fmMatch) {
    const fm = fmMatch[1] ?? "";
    body = (fmMatch[2] ?? "").trim();
    for (const line of fm.split(/\r?\n/)) {
      const m = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
      if (!m) continue;
      const key = (m[1] ?? "").toLowerCase();
      const val = (m[2] ?? "").trim().replace(/^["']|["']$/g, "");
      if (key === "name" && val) name = val;
      if (key === "description" && val) description = val;
    }
  }

  if (!body || body.length < 24) return null;
  if (!description) {
    const firstNonHeading = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 8 && !l.startsWith("#"));
    description = (firstNonHeading ?? `Reusable workflow distilled from ${name}`).slice(0, 180);
  }
  return { name, description, body };
}

function buildLocalFallbackSkill(input: {
  title: string;
  customName?: string;
  userGoals: readonly string[];
  assistantConclusions: readonly string[];
  toolNames: readonly string[];
}): ParsedDistilledSkill {
  const baseName = input.customName?.trim() || input.title.trim() || "distilled-workflow";
  const primaryGoal = (input.userGoals[0] ?? input.title ?? "Reusable workflow")
    .replace(/\s+/g, " ")
    .trim();
  const description =
    primaryGoal.length > 140 ? `${primaryGoal.slice(0, 139).trimEnd()}…` : primaryGoal;

  const finalSolution =
    input.assistantConclusions[input.assistantConclusions.length - 1] ??
    "Summarize findings clearly and verify every step before finishing.";

  const lines: string[] = [
    `# ${baseName}`,
    "",
    "## When to Use",
    `- Use this skill when handling tasks similar to: ${description}`,
    "",
    "## Core Steps",
  ];

  if (input.userGoals.length > 0) {
    lines.push("1. Clarify inputs and constraints based on the user's request:");
    for (const goal of input.userGoals.slice(0, 3)) {
      lines.push(`   - ${goal.replace(/\s+/g, " ").slice(0, 220)}`);
    }
  } else {
    lines.push("1. Confirm the task goal, inputs, and expected output format.");
  }

  if (input.toolNames.length > 0) {
    lines.push("2. Recommended tools / actions used in the verified run:");
    for (const tool of input.toolNames) {
      lines.push(`   - \`${tool}\``);
    }
    lines.push("3. Produce the deliverable following the reference pattern below.");
  } else {
    lines.push(
      "2. Execute the workflow carefully and verify the output against user expectations.",
    );
  }

  lines.push(
    "",
    "## Reference Output Pattern",
    finalSolution.slice(0, 1600),
    "",
    "## Verification Checklist",
    "- Ensure no secrets, tokens, or unrelated local paths leak into outputs.",
    "- Confirm every requested constraint has been satisfied.",
  );

  return {
    name: baseName,
    description: description || "Distilled reusable workflow skill",
    body: lines.join("\n"),
  };
}

/**
 * Distills a completed conversation into a reusable `SKILL.md` saved to global `~/.agents/skills/<slug>/SKILL.md`.
 * Prefers AI distillation via `agent.runEphemeralPrompt` with a deterministic sanitized fallback when offline.
 * When `bindToBot !== false` and the session's Bot uses an explicit `enabledSkills` whitelist,
 * the newly created skill is automatically appended to that Bot's whitelist.
 */
export async function distillSkillFromSession(
  deps: SkillDistillerDeps,
  input: DistillSkillFromSessionInput,
): Promise<DistillSkillFromSessionResult> {
  const sessionId = input.sessionId?.trim();
  if (!sessionId) {
    return { ok: false, error: "sessionId is required." };
  }

  const session = await deps.host.call("session.get", { id: sessionId }).catch(() => null);
  if (!session) {
    return { ok: false, error: `Session not found: ${sessionId}` };
  }

  const blocks = await deps.host.call("transcript.list", { sessionId }).catch(() => []);
  const extracted = extractTranscriptSummary(blocks);
  if (extracted.userGoals.length === 0 && extracted.assistantConclusions.length === 0) {
    return {
      ok: false,
      error: "This session has no dialogue content to distill into a Skill yet.",
    };
  }

  const fallbackTitle = input.customName?.trim() || session.title || "distilled-workflow";
  let parsed: ParsedDistilledSkill | null = null;
  let source: "ai" | "local_fallback" = "local_fallback";

  // 1. Try AI-assisted distillation first (short timeout, never blocks forever)
  try {
    const prompt = [
      "You are distilling a verified user-assistant conversation into a clean, reusable Agent Skill (`SKILL.md`).",
      "Rules:",
      "1. Output ONLY valid Markdown starting with YAML frontmatter containing `name` (short lowercase kebab-case slug) and `description` (concise one-line trigger summary).",
      "2. Include clear sections: `## When to Use`, `## Workflow Steps`, `## Output Format`, and `## Pitfalls & Checks`.",
      "3. Generalize specific one-off filenames/IDs into reusable parameters; NEVER include secrets, API keys, tokens, or personal credentials.",
      input.customName?.trim()
        ? `4. Preferred skill name: ${input.customName.trim()}`
        : `4. Session title hint: ${session.title}`,
      "",
      "<conversation_transcript>",
      extracted.conversationText,
      "</conversation_transcript>",
    ].join("\n");

    const aiRes = await deps.agent.runEphemeralPrompt({
      prompt,
      timeoutMs: 25_000,
      sessionPrefix: "__skill_distill__",
    });
    const candidate = parseAiDistilledMarkdown(aiRes.text, fallbackTitle);
    if (candidate) {
      parsed = candidate;
      source = "ai";
    }
  } catch {
    // Offline / unauthenticated / timed out -> fall back to deterministic template
  }

  if (!parsed) {
    parsed = buildLocalFallbackSkill({
      title: session.title,
      customName: input.customName,
      userGoals: extracted.userGoals,
      assistantConclusions: extracted.assistantConclusions,
      toolNames: extracted.toolNames,
    });
    source = "local_fallback";
  }

  // Ensure slug uniqueness against existing global skills so we don't clobber an unrelated skill
  const desiredSlug = slugifySkillName(input.customName?.trim() || parsed.name);
  const existing = await deps.extensions.listSkills().catch(() => []);
  const existingGlobalSlugs = new Set(
    existing.filter((s) => s.scope === "global").map((s) => s.name.toLowerCase()),
  );
  let finalSlug = desiredSlug;
  if (existingGlobalSlugs.has(finalSlug.toLowerCase())) {
    const suffix = Date.now().toString(36).slice(-4);
    finalSlug = `${desiredSlug.slice(0, 42)}-${suffix}`;
  }

  const created = await deps.extensions.createSkill({
    scope: "global",
    name: finalSlug,
    description: redactSensitiveMemoryText(parsed.description)
      .replace(/[\r\n]+/g, " ")
      .trim(),
    body: redactSensitiveMemoryText(parsed.body),
  });

  // Optionally append to the active Bot's explicit enabledSkills whitelist
  let boundBotId: string | null = null;
  if (input.bindToBot !== false && session.botId?.trim()) {
    try {
      const cfg: AppConfig = await deps.agent.getConfig();
      const bots = cfg.longTermMemory?.bots ?? [];
      const targetBot = bots.find((b) => b.id === session.botId);
      if (targetBot && Array.isArray(targetBot.enabledSkills)) {
        if (!targetBot.enabledSkills.includes(created.name)) {
          const nextBots = bots.map((b) =>
            b.id === targetBot.id
              ? { ...b, enabledSkills: [...(b.enabledSkills ?? []), created.name] }
              : b,
          );
          await deps.agent.updateConfig({
            longTermMemory: {
              ...cfg.longTermMemory,
              bots: nextBots,
            },
          });
        }
        boundBotId = targetBot.id;
      }
    } catch {
      // Non-fatal: skill file is already persisted globally
    }
  }

  return {
    ok: true,
    skillName: created.name,
    slug: created.name,
    filePath: created.filePath,
    description: created.description,
    content: created.content,
    source,
    boundBotId,
  };
}
