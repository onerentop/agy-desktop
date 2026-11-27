import fs from "node:fs";
import path from "node:path";
import type {
  CustomMode,
  CustomSubagent,
  ModeRun,
  ProjectMemory,
  SessionMode,
  SkillEntry,
} from "@agy-desktop/shared";

export type ModeRunGateDecision =
  | { action: "reject"; reason: string }
  | { action: "resume"; runId: string }
  | { action: "continue"; runId: string }
  | { action: "start_new" };

/**
 * Evaluates whether a new turn in Goal or Custom Mode should reject (budget exhausted),
 * explicitly resume a paused run, continue an active run, or start a fresh run.
 */
export function evaluateModeRunGate(existingRun: ModeRun | null): ModeRunGateDecision {
  if (!existingRun) {
    return { action: "start_new" };
  }
  if (existingRun.state === "budget_exhausted") {
    return {
      action: "reject",
      reason: `Mode run budget exhausted (${existingRun.roundsCompleted}/${existingRun.maxTurns} rounds, ${existingRun.tokensUsed.toLocaleString()}/${existingRun.maxTokens.toLocaleString()} tokens). Increase the budget or stop the current run in the status bar before continuing.`,
    };
  }
  if (existingRun.state === "paused") {
    return { action: "resume", runId: existingRun.id };
  }
  if (existingRun.state === "running" || existingRun.state === "waiting_user") {
    return { action: "continue", runId: existingRun.id };
  }
  return { action: "start_new" };
}

export const DEFAULT_MAX_MEMORY_CHARS = 4000;
const MAX_SKILL_CONTENT_CHARS = 6000;
const MAX_REF_SNIPPET_CHARS = 8000;
const IGNORED_REF_DIRS = new Set([".git", "node_modules", "target", "dist", "out", ".next"]);

/**
 * Derive a clean, concise session title from the first user prompt.
 * Strips leading slash commands (`/goal`, `/plan`, `/skill:foo`), markdown noise,
 * and normalizes whitespace/newlines cleanly up to 56 chars.
 */
export function deriveCleanAutoTitle(rawPrompt: string, maxLen = 56): string {
  let text = rawPrompt.trim();
  if (!text) return "New Session";
  // Strip leading slash command prefix if followed by content
  const strippedCmd = text.replace(/^\/[a-zA-Z0-9_:-]+(?:\s+|$)/, "").trim();
  if (strippedCmd.length > 0) {
    text = strippedCmd;
  }
  // Take first non-empty line or collapse whitespace
  const firstLine =
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? text;
  const cleaned = firstLine
    .replace(/^#+\s*/, "")
    .replace(/[`*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "New Session";
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function isInsideWorkspace(workspaceReal: string, targetReal: string): boolean {
  const rel = path.relative(workspaceReal, targetReal);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function listShallowDirTree(
  dirPath: string,
  relPrefix: string,
  depth: number,
  maxEntries: number,
  out: string[],
): void {
  if (depth > 2 || out.length >= maxEntries) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  for (const entry of entries) {
    if (out.length >= maxEntries) break;
    if (IGNORED_REF_DIRS.has(entry.name)) continue;
    const childRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(`${childRel}/`);
      listShallowDirTree(path.join(dirPath, entry.name), childRel, depth + 1, maxEntries, out);
    } else {
      out.push(childRel);
    }
  }
}

/**
 * Parses `@rel/path:L10-L25`, `@rel/path:L10`, and `@dir/path/` references in user text,
 * strictly verifying jailed workspace boundaries (rejecting `..`, absolute paths, and symlink escapes).
 */
export function resolveFileLineReferences(
  text: string,
  workspaceRoot: string | null,
  opts?: { maxTotalChars?: number; maxDirEntries?: number },
): string {
  if (!workspaceRoot || !text.includes("@")) return "";
  let rootReal: string;
  try {
    rootReal = fs.realpathSync(workspaceRoot);
  } catch {
    return "";
  }

  const maxTotalChars = opts?.maxTotalChars ?? MAX_REF_SNIPPET_CHARS;
  const maxDirEntries = opts?.maxDirEntries ?? 40;
  const snippets: string[] = [];
  const seen = new Set<string>();
  let usedChars = 0;

  // 1. File line-range references: @path/to/file.ts:L10-L25 or @path/to/file.ts:L10
  const lineRefRegex = /(?:^|[\s([{"'])@([^\s@:]+?):L(\d+)(?:-L?(\d+))?(?=$|[\s)\]}"',.;!?])/g;
  for (const match of text.matchAll(lineRefRegex)) {
    if (usedChars >= maxTotalChars) break;
    const rawRel = match[1]?.trim();
    const startLine = Number.parseInt(match[2] ?? "1", 10);
    const endLine = match[3] ? Number.parseInt(match[3], 10) : startLine;
    if (!rawRel || rawRel.startsWith("agent:") || Number.isNaN(startLine)) continue;
    if (path.isAbsolute(rawRel) || rawRel.split(/[/\\]/).includes("..")) continue;

    const lo = Math.max(1, Math.min(startLine, endLine));
    const hi = Math.max(lo, Math.max(startLine, endLine));
    const key = `file:${rawRel}:${lo}-${hi}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const candidate = path.resolve(rootReal, rawRel);
    let targetReal: string;
    try {
      targetReal = fs.realpathSync(candidate);
    } catch {
      continue;
    }
    if (!isInsideWorkspace(rootReal, targetReal)) continue;

    try {
      const stat = fs.statSync(targetReal);
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;
      const lines = fs.readFileSync(targetReal, "utf8").split(/\r?\n/);
      const clampedLo = Math.min(lo, Math.max(1, lines.length));
      const clampedHi = Math.min(hi, lines.length);
      const slice = lines
        .slice(clampedLo - 1, clampedHi)
        .map((line, idx) => `${clampedLo + idx}: ${line}`)
        .join("\n");
      const header = `### @${rawRel.replace(/\\/g, "/")}:L${clampedLo}${clampedHi > clampedLo ? `-L${clampedHi}` : ""}`;
      let block = `${header}\n\`\`\`\n${slice}\n\`\`\``;
      if (usedChars + block.length > maxTotalChars) {
        const avail = maxTotalChars - usedChars;
        if (avail < 80) break;
        block = `${block.slice(0, avail - 20)}\n... [truncated]\n\`\`\``;
      }
      snippets.push(block);
      usedChars += block.length + 2;
    } catch {
      // ignore unreadable file
    }
  }

  // 2. Folder references: @dir/sub/
  const dirRefRegex = /(?:^|[\s([{"'])@([^\s@:]+?\/)(?=$|[\s)\]}"',.;!?])/g;
  for (const match of text.matchAll(dirRefRegex)) {
    if (usedChars >= maxTotalChars) break;
    const rawDir = match[1]?.trim();
    if (!rawDir || rawDir.startsWith("agent:")) continue;
    const normalized = rawDir.replace(/\/+$/, "");
    if (!normalized || path.isAbsolute(normalized) || normalized.split(/[/\\]/).includes("..")) {
      continue;
    }
    const key = `dir:${normalized}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const candidate = path.resolve(rootReal, normalized);
    let targetReal: string;
    try {
      targetReal = fs.realpathSync(candidate);
    } catch {
      continue;
    }
    if (!isInsideWorkspace(rootReal, targetReal)) continue;

    try {
      if (!fs.statSync(targetReal).isDirectory()) continue;
      const entries: string[] = [];
      listShallowDirTree(targetReal, normalized.replace(/\\/g, "/"), 0, maxDirEntries, entries);
      if (entries.length === 0) continue;
      const block = `### @${normalized.replace(/\\/g, "/")}/\n${entries.map((e) => `- ${e}`).join("\n")}`;
      if (usedChars + block.length > maxTotalChars) continue;
      snippets.push(block);
      usedChars += block.length + 2;
    } catch {
      // ignore unreadable dir
    }
  }

  return snippets.join("\n\n");
}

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
  activeCustomMode?: CustomMode | null;
  referencedSnippets?: string;
  fastMode?: boolean;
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

  if (input.activeCustomMode) {
    sections.push(
      `[CUSTOM EXECUTION MODE: ${input.activeCustomMode.name} (${input.activeCustomMode.slug})]\n${
        input.activeCustomMode.description ? `${input.activeCustomMode.description}\n` : ""
      }${input.activeCustomMode.systemPrompt}`,
    );
  }

  const snippets = input.referencedSnippets?.trim();
  if (snippets) {
    sections.push(`[REFERENCED WORKSPACE SNIPPETS]\n${snippets}`);
  }

  if (input.fastMode) {
    sections.push(
      `[FAST MODE]\nBe concise, direct, and prioritize quick execution over lengthy deliberation.`,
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
