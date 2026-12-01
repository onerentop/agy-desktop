import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type CustomMode,
  type CustomSubagent,
  type ModeRun,
  PI_DEFAULT_SYSTEM_PROMPT,
  PI_DEFAULT_SYSTEM_PROMPT_ZH,
  type ProjectMemory,
  type SessionMode,
  type SkillEntry,
  type SystemPromptPolicy,
} from "@agy-desktop/shared";

const MAX_SYSTEM_PROMPT_BYTES = 64 * 1024;

/**
 * Sanitizes system/context prompt text:
 * - Strips zero-width and Unicode bidirectional override control characters (prevents hidden prompt injection)
 * - Strips HTML comments (`<!-- ... -->`)
 * - Redacts obvious accidentally pasted API keys / private keys
 * - Collapses excessive blank lines
 */
export function sanitizePromptText(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/[\u200B-\u200D\uFEFF\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      "[REDACTED_PRIVATE_KEY]",
    )
    .replace(
      /\b(AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z_-]{20,}|gh[pousr]_[0-9A-Za-z_]{20,})\b/g,
      "[REDACTED_KEY]",
    )
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface PiSystemPromptFiles {
  replace?: string;
  append?: string;
  replacePath?: string;
  appendPath?: string;
}

function readPromptFileSafe(filePath: string): string | undefined {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return undefined;
    const bytesToRead = Math.min(stat.size, MAX_SYSTEM_PROMPT_BYTES);
    const buf = Buffer.alloc(bytesToRead);
    const fd = fs.openSync(filePath, "r");
    let readBytes = 0;
    try {
      readBytes = fs.readSync(fd, buf, 0, bytesToRead, 0);
    } finally {
      fs.closeSync(fd);
    }
    const cleaned = buf
      .subarray(0, readBytes)
      .toString("utf8")
      .replace(/\uFFFD$/, "")
      .trim();
    return cleaned.length > 0 ? cleaned : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Discovers PI-Desktop compatible `SYSTEM.md` and `APPEND_SYSTEM.md` files
 * (project `<workspace>/.pi/` takes precedence over global `~/.pi/agent/`).
 */
export function loadPiSystemPromptFiles(
  workspaceRoot: string | null | undefined,
  overrideDirs?: { project?: string; global?: string },
): PiSystemPromptFiles {
  const dirs: string[] = [];
  if (overrideDirs?.project) dirs.push(overrideDirs.project);
  else if (workspaceRoot?.trim()) dirs.push(path.join(workspaceRoot.trim(), ".pi"));
  dirs.push(overrideDirs?.global ?? path.join(os.homedir(), ".pi", "agent"));

  let replace: string | undefined;
  let replacePath: string | undefined;
  let append: string | undefined;
  let appendPath: string | undefined;

  for (const dir of dirs) {
    if (!replace) {
      const candidate = path.join(dir, "SYSTEM.md");
      const content = readPromptFileSafe(candidate);
      if (content) {
        replace = content;
        replacePath = candidate;
      }
    }
    if (!append) {
      const candidate = path.join(dir, "APPEND_SYSTEM.md");
      const content = readPromptFileSafe(candidate);
      if (content) {
        append = content;
        appendPath = candidate;
      }
    }
  }

  return { replace, append, replacePath, appendPath };
}

export interface ResolvedSystemPromptSpec {
  agentName: string | null;
  includeDefaultCustomizations: boolean;
  systemPromptBody: string | null;
  source: "pi-default" | "custom" | "pi-file" | "antigravity-native";
}

/**
 * Detects legacy persisted default system prompts or third-party harness tags that trigger
 * faux HTTP 429 (`RESOURCE_EXHAUSTED`) responses on Antigravity's Cloud Code gateway.
 */
const LEGACY_BLOCKED_HARNESS_PATTERN = /running inside pi,\s*a coding agent harness/gi;
const BLOCKED_SYSTEM_CONVENTIONS_TAG = /<\/?system-conventions>/gi;

function sanitizeGatewayTriggerPatterns(text: string): string {
  return text
    .replace(LEGACY_BLOCKED_HARNESS_PATTERN, "running inside AGY Desktop")
    .replace(BLOCKED_SYSTEM_CONVENTIONS_TAG, "");
}

/**
 * Resolves the unified global system prompt passed to ACP `_meta.antigravity.systemPrompt.append`.
 *
 * Single source of truth:
 * 1. Non-empty global `instructions.md` content (sanitized & stripped of known 429-triggering tags).
 * 2. Backward-compatibility fallback for users who previously saved a custom prompt in
 *    `config.systemPrompt.customPrompt` while leaving `instructions.md` empty.
 * 3. `null` when empty (pure Antigravity Native default, lowest token footprint).
 */
export function resolveGlobalSystemPrompt(
  globalInstructions: string | null | undefined,
  legacyPolicy?: SystemPromptPolicy,
): string | null {
  const fromFile = sanitizePromptText(sanitizeGatewayTriggerPatterns(globalInstructions ?? ""));
  if (fromFile) {
    return fromFile;
  }
  if (legacyPolicy?.preset === "custom") {
    const legacyCustom = sanitizePromptText(
      sanitizeGatewayTriggerPatterns(legacyPolicy.customPrompt ?? ""),
    );
    if (legacyCustom) {
      return legacyCustom;
    }
  }
  return null;
}

export function resolveEffectiveSystemPrompt(
  policy: SystemPromptPolicy | undefined,
  workspaceRoot: string | null | undefined,
  overrideDirs?: { project?: string; global?: string },
  preferredLocale?: "zh-CN" | "en-US" | null,
): ResolvedSystemPromptSpec {
  const localizedDefault =
    preferredLocale === "zh-CN" ? PI_DEFAULT_SYSTEM_PROMPT_ZH : PI_DEFAULT_SYSTEM_PROMPT;

  const effectivePolicy: SystemPromptPolicy = policy ?? {
    preset: "antigravity-native",
    customPrompt: localizedDefault,
    stripDefaultCustomizations: false,
    dedupeWorkspaceRules: true,
    injectContextFirstTurnOnly: true,
    respectPiSystemFiles: false,
  };

  const includeDefaultCustomizations = !effectivePolicy.stripDefaultCustomizations;

  if (effectivePolicy.preset === "antigravity-native") {
    return {
      agentName: null,
      includeDefaultCustomizations,
      systemPromptBody: null,
      source: "antigravity-native",
    };
  }

  const piFiles = effectivePolicy.respectPiSystemFiles
    ? loadPiSystemPromptFiles(workspaceRoot, overrideDirs)
    : {};

  const trimmedCustom = effectivePolicy.customPrompt.trim();
  const migratedCustom =
    trimmedCustom.length > 0 && LEGACY_BLOCKED_HARNESS_PATTERN.test(trimmedCustom)
      ? trimmedCustom.replace(LEGACY_BLOCKED_HARNESS_PATTERN, "running inside AGY Desktop")
      : trimmedCustom;

  let baseBody =
    effectivePolicy.preset === "custom" && migratedCustom.length > 0
      ? migratedCustom
      : localizedDefault;
  let source: ResolvedSystemPromptSpec["source"] =
    effectivePolicy.preset === "custom" ? "custom" : "pi-default";

  if (piFiles.replace) {
    baseBody = piFiles.replace;
    source = "pi-file";
  }

  const parts = [sanitizePromptText(baseBody)];
  if (piFiles.append) {
    parts.push(sanitizePromptText(piFiles.append));
  }

  const systemPromptBody = parts.filter(Boolean).join("\n\n");
  return {
    agentName: effectivePolicy.preset === "custom" ? "agy-custom" : "pi-default",
    includeDefaultCustomizations,
    systemPromptBody: systemPromptBody || localizedDefault,
    source,
  };
}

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

const GOAL_COMPLETION_MARKER_RE = /<!--\s*(?:GOAL_COMPLETE|GOAL_DONE|TASK_COMPLETE)\b/i;

/**
 * Determines how a Goal / Custom Mode run should transition once an individual agent turn finishes.
 * Prevents `mode_runs` from remaining stuck in `state = "running"` with a perpetually ticking clock
 * after the turn is already idle or completed.
 */
export function resolvePostTurnModeRunAction(input: {
  status: "completed" | "cancelled" | "error";
  assistantText: string;
  currentState?: string | null;
}): "finish" | "stop" | "pause" | "none" {
  if (
    input.currentState === "budget_exhausted" ||
    input.currentState === "completed" ||
    input.currentState === "stopped" ||
    input.currentState === "failed"
  ) {
    return "none";
  }
  if (input.status === "cancelled") {
    // Preserve explicit user pause instead of permanently stopping the run
    return input.currentState === "paused" ? "none" : "stop";
  }
  if (input.status === "error") {
    return "pause";
  }
  if (GOAL_COMPLETION_MARKER_RE.test(input.assistantText)) {
    return "finish";
  }
  return "pause";
}

/**
 * Infers a meaningful execution stage for Goal / Custom Mode runs from the tools executed in a turn.
 */
export function inferModeRunStage(input: {
  toolTitles: string[];
  toolKinds: string[];
  status: "completed" | "cancelled" | "error";
  assistantText: string;
}): string {
  if (input.status === "completed" && GOAL_COMPLETION_MARKER_RE.test(input.assistantText)) {
    return "done";
  }
  const combined = `${input.toolTitles.join(" ")} ${input.toolKinds.join(" ")}`.toLowerCase();
  if (/\b(test|vitest|pytest|cargo test|lint|typecheck|build|verify|check)\b/.test(combined)) {
    return "verify";
  }
  if (
    /\b(edit|write|patch|create|delete|exec|command|terminal|run_command|ssh_exec)\b/.test(combined)
  ) {
    return "execute";
  }
  if (input.toolTitles.length > 0) {
    return "analyze";
  }
  return "execute";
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

/**
 * Builds a minimal, tool-free prompt for asynchronous LLM session title refinement
 * after the first turn settles.
 */
export function buildAutoTitleLlmPrompt(input: {
  userPrompt: string;
  assistantPreview?: string | null;
  locale?: "zh-CN" | "en-US" | null;
}): string {
  const isZh = input.locale === "zh-CN";
  const userSnippet = input.userPrompt.trim().slice(0, 800);
  const assistantSnippet = (input.assistantPreview ?? "").trim().slice(0, 600);

  if (isZh) {
    return [
      "请为下方首轮技术对话提炼一个极简、准确的会话标题。",
      "严格要求：",
      "1. 严禁调用任何工具，仅输出一行纯文本标题本身。",
      "2. 不要加引号、书名号、序号、“标题：”前缀、Markdown 或句末标点。",
      "3. 使用简体中文（专有名词/代码标识符保留英文），长度控制在 6–18 个汉字以内。",
      "",
      `<user_message>\n${userSnippet}\n</user_message>`,
      ...(assistantSnippet ? [`<assistant_reply>\n${assistantSnippet}\n</assistant_reply>`] : []),
    ].join("\n");
  }

  return [
    "Generate a concise, accurate session title for the first turn below.",
    "Strict rules:",
    "1. Do NOT call any tools. Output ONLY the single-line title text.",
    "2. No quotes, numbering, 'Title:' prefix, Markdown formatting, or trailing punctuation.",
    "3. Keep it within 3–7 words (max 56 characters).",
    "",
    `<user_message>\n${userSnippet}\n</user_message>`,
    ...(assistantSnippet ? [`<assistant_reply>\n${assistantSnippet}\n</assistant_reply>`] : []),
  ].join("\n");
}

/**
 * Sanitizes and validates an LLM-generated session title; returns `null` if unusable.
 */
export function sanitizeLlmAutoTitle(rawTitle: string, maxLen = 56): string | null {
  const stripped = rawTitle
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^```[^\r\n]*\r?\n?|\r?\n?```$/g, "")
    .trim();
  if (!stripped) return null;

  const firstLine =
    stripped
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";
  if (!firstLine) return null;

  const cleaned = firstLine
    .replace(/^(?:title|session title|标题|会话标题)\s*[:：-]\s*/i, "")
    .replace(/^#+\s*/, "")
    .replace(/^[-*•\d.)]+\s+/, "")
    .replace(/[。！？.!?]+$/, "")
    .replace(/^["'“”‘’「」《》【】`*_~]+|["'“”‘’「」《》【】`*_~]+$/g, "")
    .replace(/[。！？.!?]+$/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length < 2) return null;
  if (/^(?:new session|untitled|session|sorry|i cannot|抱歉|无法)/i.test(cleaned)) {
    return null;
  }
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function isInsideWorkspace(workspaceReal: string, targetReal: string): boolean {
  const rel = path.relative(workspaceReal, targetReal);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function listShallowDirTree(
  rootReal: string,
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
    const childFull = path.join(dirPath, entry.name);
    let childReal: string;
    try {
      childReal = fs.realpathSync(childFull);
    } catch {
      continue;
    }
    if (!isInsideWorkspace(rootReal, childReal)) continue;
    const childRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(`${childRel}/`);
      listShallowDirTree(rootReal, childReal, childRel, depth + 1, maxEntries, out);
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
      listShallowDirTree(
        rootReal,
        targetReal,
        normalized.replace(/\\/g, "/"),
        0,
        maxDirEntries,
        entries,
      );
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
  if (match?.[1]) {
    const slug = match[1].toLowerCase();
    const escaped = match[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cleanedText = text
      .replace(new RegExp(`@agent:${escaped}(?![a-zA-Z0-9_-])`, "i"), "")
      .trim();
    return { slug, cleanedText };
  }
  const taskMatch = /(?:^|\s)Task\(([a-zA-Z0-9_-]+)\)/i.exec(text);
  if (taskMatch?.[1]) {
    const slug = taskMatch[1].toLowerCase();
    const escaped = taskMatch[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cleanedText = text.replace(new RegExp(`Task\\(${escaped}\\)`, "i"), "").trim();
    return { slug, cleanedText };
  }
  return null;
}

function extractRelevanceTokens(text: string): string[] {
  const normalized = text.toLowerCase();
  const tokens: string[] = [];
  // Latin / identifier / path segments
  const words = normalized.match(/[a-z0-9_./-]{2,}/g) ?? [];
  for (const w of words) {
    tokens.push(w);
    if (w.includes("/") || w.includes(".") || w.includes("-") || w.includes("_")) {
      for (const part of w.split(/[/._-]+/)) {
        if (part.length >= 2) tokens.push(part);
      }
    }
  }
  // CJK unigrams + bigrams for Chinese/Japanese/Korean relevance matching
  const cjkRuns = normalized.match(/[\u4e00-\u9fff\u3400-\u4dbf]+/g) ?? [];
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length; i += 1) {
      const ch = run[i];
      if (ch) tokens.push(ch);
      if (i + 1 < run.length) {
        tokens.push(run.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

export function formatMemoriesWithBudget(
  memories: ProjectMemory[],
  maxChars = DEFAULT_MAX_MEMORY_CHARS,
  queryText?: string | null,
): string {
  const enabled = memories.filter((m) => m.enabled && (m.title.trim() || m.content.trim()));
  if (enabled.length === 0 || maxChars <= 0) return "";

  let ordered = enabled;
  const queryTokens = queryText?.trim() ? [...new Set(extractRelevanceTokens(queryText))] : [];
  if (queryTokens.length > 0 && enabled.length > 1) {
    const docTokenSets = enabled.map((mem) => ({
      titleTokens: new Set(extractRelevanceTokens(mem.title)),
      bodyTokens: new Set(extractRelevanceTokens(mem.content)),
    }));
    const docFreq = new Map<string, number>();
    for (const tok of queryTokens) {
      let df = 0;
      for (const ds of docTokenSets) {
        if (ds.titleTokens.has(tok) || ds.bodyTokens.has(tok)) df += 1;
      }
      docFreq.set(tok, df);
    }
    const n = enabled.length;
    const scored = enabled.map((mem, idx) => {
      const ds = docTokenSets[idx];
      let score = 0;
      if (ds) {
        for (const tok of queryTokens) {
          const df = docFreq.get(tok) ?? 0;
          if (df === 0) continue;
          const idf = Math.log((n + 1) / (df + 0.5)) + 1;
          const weight = tok.length >= 2 ? 1.5 : 0.4;
          if (ds.titleTokens.has(tok)) score += 2.5 * idf * weight;
          else if (ds.bodyTokens.has(tok)) score += 1.0 * idf * weight;
        }
      }
      return { mem, idx, score };
    });
    scored.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 1e-6) return b.score - a.score;
      return a.idx - b.idx;
    });
    ordered = scored.map((item) => item.mem);
  }

  const lines: string[] = [];
  let used = 0;
  let truncated = false;

  for (const mem of ordered) {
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
    lines.push(
      queryTokens.length > 0
        ? `... [selected ${lines.length}/${ordered.length} most relevant project memories within budget]`
        : "... [truncated to stay within project memory budget]",
    );
  }
  return lines.join("\n");
}

export interface BuildEffectivePromptInput {
  userText: string;
  sessionMode: SessionMode;
  systemPrompt?: string | null;
  globalInstructions?: string;
  projectInstructions?: string;
  instructionsEnabled?: boolean;
  skipStaticContext?: boolean;
  skipProjectInstructions?: boolean;
  memories?: ProjectMemory[];
  maxMemoryChars?: number;
  activeSkill?: SkillEntry | null;
  activeSubagent?: CustomSubagent | null;
  availableSubagents?: CustomSubagent[];
  autoDelegateSubagents?: boolean;
  isWorkerSession?: boolean;
  forceSubagentRoster?: boolean;
  activeCustomMode?: CustomMode | null;
  referencedSnippets?: string;
  referencedSessionContexts?: string;
  preferredLocale?: "zh-CN" | "en-US" | null;
  showFollowUpSuggestions?: boolean;
  /**
   * When true (same ACP session, turn 2+ with unchanged locale/follow-up settings),
   * omits already-delivered static language & subagent reminders and compacts the
   * follow-up hint to minimize per-turn token bloat and TTFT.
   */
  compactSubsequentTurn?: boolean;
  compactionSummary?: string | null;
  priorHistoryReplay?: string | null;
  remoteWorkspace?: { hostId: string; remotePath: string; label?: string } | null;
}

export function buildEffectivePrompt(input: BuildEffectivePromptInput): string {
  const sections: string[] = [];
  const isZh = input.preferredLocale === "zh-CN";
  const compactTurn = Boolean(input.compactSubsequentTurn);

  if (isZh && !compactTurn) {
    sections.push(
      "[LANGUAGE REQUIREMENT — 强制中文思考与回复]\n请全程严格使用简体中文进行内部思考过程（thinking / thought summary / reasoning）、任务规划、步骤说明与最终回复，不要使用英文撰写思考摘要或分析过程；仅代码、文件路径、命令、符号标识符与专有名词保留原文。",
    );
  }

  const compactInst = sanitizePromptText(input.compactionSummary ?? "");
  if (compactInst) {
    sections.push(
      isZh
        ? `[对话上下文压缩摘要]\n此前的对话历史已压缩以节省上下文空间，请基于以下检查点无缝继续：\n${compactInst}`
        : `[CONVERSATION COMPACTION SUMMARY]\nThe earlier conversation history was compacted to preserve context budget. Continue seamlessly from this checkpoint:\n${compactInst}`,
    );
  }

  const priorReplay = sanitizePromptText(input.priorHistoryReplay ?? "");
  if (priorReplay) {
    sections.push(
      isZh
        ? `[历史对话上下文恢复]\n以下为此会话（分支/导入/重建）先前的完整对话记录，请基于这些历史上下文自然衔接并回应用户最新消息：\n${priorReplay}`
        : `[PRIOR CONVERSATION HISTORY]\nBelow is the prior conversation history from this forked, imported, or restored session. Continue seamlessly from this context:\n${priorReplay}`,
    );
  }

  const rawSystemInst = sanitizePromptText(input.systemPrompt ?? "");
  const systemInst =
    isZh && rawSystemInst === sanitizePromptText(PI_DEFAULT_SYSTEM_PROMPT)
      ? sanitizePromptText(PI_DEFAULT_SYSTEM_PROMPT_ZH)
      : rawSystemInst;
  if (systemInst) {
    sections.push(`[SYSTEM INSTRUCTIONS]\n${systemInst}`);
  }

  if (!input.skipStaticContext) {
    const globalInst = sanitizePromptText(input.globalInstructions ?? "");
    if (globalInst) {
      sections.push(`[GLOBAL INSTRUCTIONS]\n${globalInst}`);
    }

    const projectInst =
      input.instructionsEnabled !== false && !input.skipProjectInstructions
        ? sanitizePromptText(input.projectInstructions ?? "")
        : "";
    if (projectInst) {
      sections.push(`[PROJECT INSTRUCTIONS]\n${projectInst}`);
    }

    const memoryBlock = sanitizePromptText(
      formatMemoriesWithBudget(
        input.memories ?? [],
        input.maxMemoryChars ?? DEFAULT_MAX_MEMORY_CHARS,
        input.userText,
      ),
    );
    if (memoryBlock) {
      sections.push(`[PROJECT MEMORY]\n${memoryBlock}`);
    }

    if (!input.isWorkerSession && !compactTurn) {
      sections.push(
        isZh
          ? "[内联视觉图表 — Visual Replies]\n当回答涉及**多维度数据对比、能力评分矩阵、趋势变化、KPI 摘要、架构/流程总览**，或用户要求以图表/卡片/原型展示时，优先调用内置 MCP 工具 `html_render` 输出自包含的高质感 HTML/CSS/SVG 视觉卡片（使用 `:root` 主题变量、自适应桌面/手机宽度、禁止 `vh` 和硬编码颜色）；图表会直接渲染在你的文字回复上方并在桌面端/手机端/局域网 WebUI 同步展示，文字部分只需提炼关键结论，不必重复罗列图表数据。"
          : "[INLINE VISUAL REPLIES]\nWhen answering with multi-dimensional comparisons, score matrices, trends, KPI summaries, architecture/flow overviews, or requested charts/cards/prototypes, proactively call the built-in MCP tool `html_render` with self-contained HTML/CSS/SVG (use `:root` theme variables, responsive layout, no `vh` or hardcoded colors). The visual renders above your reply across Desktop, Mobile, and LAN WebUI; keep prose focused on key takeaways without restating all chart data.",
      );
    }
  }

  if (
    !input.activeSubagent &&
    !input.isWorkerSession &&
    input.availableSubagents &&
    input.availableSubagents.length > 0
  ) {
    // Deduplicate by slug (project > global > builtin) so each delegated slug maps cleanly
    const scopeRank = (scope?: CustomSubagent["scope"]) =>
      scope === "project" ? 3 : scope === "global" ? 2 : 1;
    const bySlug = new Map<string, CustomSubagent>();
    for (const sub of input.availableSubagents) {
      if (!sub.enabled) continue;
      const key = sub.slug.toLowerCase();
      const existing = bySlug.get(key);
      if (!existing || scopeRank(sub.scope) >= scopeRank(existing.scope)) {
        bySlug.set(key, sub);
      }
    }
    if (bySlug.size > 0) {
      const autoDelegate = input.autoDelegateSubagents !== false;
      const includeFullRoster = !input.skipStaticContext || Boolean(input.forceSubagentRoster);
      const activeList = [...bySlug.values()].slice(0, 16);

      if (includeFullRoster) {
        const truncateClean = (text: string, maxLen: number) => {
          const normalized = text.replace(/\s+/g, " ").trim();
          if (normalized.length <= maxLen) return normalized;
          const cut = normalized.slice(0, maxLen);
          const lastSpace = cut.lastIndexOf(" ");
          return `${(lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
        };
        const rosterLines = activeList.map((sub) => {
          const toolsText =
            sub.tools && sub.tools.length > 0 ? ` [Tools: ${sub.tools.join(", ")}]` : "";
          const desc = sub.description ? ` — ${truncateClean(sub.description, 220)}` : "";
          return `- \`${sub.slug}\` (${sub.name})${toolsText}${desc}`;
        });

        if (autoDelegate) {
          const BUILTIN_ROUTING_RULES: ReadonlyArray<[string, string, string]> = [
            [
              "explorer",
              "broad codebase search, locating implementations across multiple files/modules, or tracing cross-layer architecture & data flow",
              "大范围代码库检索、跨模块定位实现、梳理架构与数据流",
            ],
            [
              "code-reviewer",
              "reviewing code changes, diffs, or newly written logic for bugs, edge cases, security risks, or regressions before finishing/committing",
              "提交前审查代码变更、边界缺陷、安全隐患与回归风险",
            ],
            [
              "test-runner",
              "running test suites, lint, typecheck, or build verification commands (especially with long output or in parallel with other work)",
              "执行测试套件、Lint、类型检查或构建校验并提炼失败点",
            ],
            [
              "ui-designer",
              "designing, styling, or refining UI layouts, components, responsive polish, or browser-verified visual work",
              "设计、美化或重构界面布局、交互样式与浏览器实时预览验证",
            ],
            [
              "debugger",
              "investigating tricky bugs, regressions, stack traces, or runtime logs to isolate root causes",
              "排查疑难 Bug、回归故障、堆栈报错与运行日志以定位根因",
            ],
            [
              "fixer",
              "implementing well-scoped multi-file changes or bug fixes from a clear spec with build/test verification",
              "按明确方案实施跨多文件的功能改动或修复并完成构建测试验证",
            ],
          ];
          const routingLines = BUILTIN_ROUTING_RULES.filter(([slug]) => bySlug.has(slug)).map(
            ([slug, enRule, zhRule]) => `- \`${slug}\`：${isZh ? zhRule : enRule}`,
          );
          const customSlugs = activeList
            .filter(
              (sub) => !BUILTIN_ROUTING_RULES.some(([slug]) => slug === sub.slug.toLowerCase()),
            )
            .map((sub) => `\`${sub.slug}\``);
          if (customSlugs.length > 0) {
            routingLines.push(
              isZh
                ? `- 自定义专家（${customSlugs.join("、")}）：当需求符合其职责描述时自动委派`
                : `- Custom specialists (${customSlugs.join(", ")}): automatically delegate whenever the request matches their description below`,
            );
          }

          sections.push(
            (isZh
              ? [
                  "[可用子智能体 — 自动主动委派已开启]",
                  '你是主协调智能体，可通过 MCP 工具 `delegate_task`（传入 `subagent: "<slug>"`）将专业子任务委派给下方已启用的子智能体。每个子智能体均在独立子会话中运行，拥有独立系统提示词、模型、工具白名单与实时卡片。',
                  "无需等待用户点名或询问，只要任务符合下方专家领域或适合并行拆分，就应主动委派：",
                  ...routingLines,
                  "",
                  "当前已启用子智能体：",
                  ...rosterLines,
                  "",
                  "自动委派规范：",
                  '1. 直接调用 `delegate_task` 并指定 `subagent: "<slug>"` 与自包含任务说明，无需先征求用户同意，也无需等用户输入 `@agent:<slug>` 或 `Task(<slug>)`。',
                  "2. **多任务真并发规范**：需要并行拆出 2 个及以上子智能体时，**务必在单次 `delegate_task` 调用中传入 `tasks: [{ subagent, title, role, task, ... }, ...]` 数组**一次性真并发拉起全员（切勿连续发起多个独立的 `delegate_task` 调用，否则上游 ACP 会按序串行执行）。",
                  '3. 必须使用默认同步屏障模式（`mode: "wait"`）：等**所有子智能体全部返回**后再统一综合给出最终结论；若返回 `waitTimedOut: true`，请立即调用 `session_wait(sessionIds=[...], timeoutMs=150000)` 批量等待全员结算，禁止在子智能体未全部返回时抢先下结论，也禁止在用户未明确要求时使用 `mode: "async"` 事后唤醒。',
                  "4. 简单的单文件查看、常规问答或 1–2 行小改动直接自己完成，避免无谓冷启动开销。",
                ]
              : [
                  "[AVAILABLE SUBAGENTS — PROACTIVE AUTO-DELEGATION]",
                  'You are the coordinator with specialized subagents available via MCP tool `delegate_task` (`subagent: "<slug>"`). Each delegated subagent runs in an isolated child session with its own system prompt, configured model, tool allowlist, and live in-chat progress card.',
                  "PROACTIVELY delegate without waiting for the user to ask or specify a subagent name whenever a task matches a specialist's domain or can run in parallel:",
                  ...routingLines,
                  "",
                  "Enabled subagents:",
                  ...rosterLines,
                  "",
                  "Auto-delegation rules:",
                  '1. Automatically call `delegate_task` with `subagent: "<slug>"` and a self-contained brief — do NOT ask the user for permission to delegate or wait for `@agent:<slug>` / `Task(<slug>)`.',
                  "2. **True Parallel Fan-Out**: Whenever delegating 2+ independent subtasks, ALWAYS pass them together in a SINGLE `delegate_task({ tasks: [{ subagent, title, role, task, ... }, ...] })` call so all child subagents start concurrently in true parallel (separate `delegate_task` calls are executed serially by the upstream ACP runner).",
                  '3. Always use the default synchronous barrier (`mode: "wait"`): wait until ALL child subagents settle before delivering the final synthesis. If a slice returns `waitTimedOut: true`, call `session_wait(sessionIds=[...], timeoutMs=150000)` to await all remaining children — never conclude early and never use `mode: "async"` post-hoc wakeups unless the user explicitly asks for background execution.',
                  "4. Handle trivial 1-file lookups, simple Q&A, or tiny 1–2 line edits directly yourself to avoid unnecessary overhead.",
                ]
            ).join("\n"),
          );
        } else {
          sections.push(
            (isZh
              ? [
                  "[可用子智能体 — 手动委派模式]",
                  '当前已启用的子智能体（可通过 `delegate_task` 指定 `subagent: "<slug>"` 调用）：',
                  ...rosterLines,
                  "自动委派已关闭；仅在用户明确指定子智能体名称、`@agent:<slug>` 或 `Task(<slug>)` 时才调用。",
                ]
              : [
                  "[AVAILABLE SUBAGENTS — MANUAL MODE]",
                  'Enabled subagents available via `delegate_task` (`subagent: "<slug>"`):',
                  ...rosterLines,
                  "Auto-delegation is disabled. Only invoke a subagent when the user explicitly requests one by name, `@agent:<slug>`, or `Task(<slug>)`.",
                ]
            ).join("\n"),
          );
        }
      } else if (autoDelegate && !compactTurn) {
        const slugsSummary = activeList.map((sub) => `\`${sub.slug}\``).join(", ");
        sections.push(
          isZh
            ? `[子智能体自动委派提醒]\n当前已启用：${slugsSummary}。任务匹配专长或适合并行时请主动调用 \`delegate_task\`（传 \`subagent: "<slug>"\`），无需等待用户指定；简单单文件/快速任务直接处理。`
            : `[SUBAGENT AUTO-DELEGATION]\nEnabled subagents: ${slugsSummary}. Proactively call \`delegate_task\` with \`subagent: "<slug>"\` (without waiting for the user to specify a subagent) whenever the request fits a specialist or benefits from parallel execution; handle trivial 1-file/quick tasks directly.`,
        );
      }
    }
  }

  if (input.activeSkill?.enabled) {
    const sanitizedSkill = sanitizePromptText(input.activeSkill.content);
    const skillBody =
      sanitizedSkill.length > MAX_SKILL_CONTENT_CHARS
        ? `${sanitizedSkill.slice(0, MAX_SKILL_CONTENT_CHARS)}\n... [skill truncated]`
        : sanitizedSkill;
    sections.push(
      `[ACTIVE SKILL: ${input.activeSkill.name}]\nSkill file: ${input.activeSkill.filePath}\nFollow the instructions in this skill carefully:\n${skillBody}`,
    );
  }

  if (input.activeSubagent?.enabled) {
    const toolLine =
      input.activeSubagent.tools && input.activeSubagent.tools.length > 0
        ? `Tools: ${input.activeSubagent.tools.join(", ")}\n`
        : "";
    sections.push(
      `[CUSTOM SUBAGENT PERSONA: ${input.activeSubagent.name} (@agent:${input.activeSubagent.slug})]\n${
        input.activeSubagent.description ? `Role: ${input.activeSubagent.description}\n` : ""
      }${toolLine}${sanitizePromptText(input.activeSubagent.systemPrompt)}`,
    );
  }

  if (input.activeCustomMode) {
    sections.push(
      `[CUSTOM EXECUTION MODE: ${input.activeCustomMode.name} (${input.activeCustomMode.slug})]\n${
        input.activeCustomMode.description ? `${input.activeCustomMode.description}\n` : ""
      }${sanitizePromptText(input.activeCustomMode.systemPrompt)}`,
    );
  }

  const snippets = (input.referencedSnippets ?? "")
    .replace(/[\u200B-\u200D\uFEFF\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      "[REDACTED_PRIVATE_KEY]",
    )
    .replace(
      /\b(AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z_-]{20,}|gh[pousr]_[0-9A-Za-z_]{20,})\b/g,
      "[REDACTED_KEY]",
    )
    .trim();
  if (snippets) {
    sections.push(`[REFERENCED WORKSPACE SNIPPETS]\n${snippets}`);
  }

  const sessionContexts = (input.referencedSessionContexts ?? "").trim();
  if (sessionContexts) {
    sections.push(
      isZh
        ? `[跨会话引用交谈上下文]\n用户引用了以下其他会话的交谈记录，请直接结合这些历史交谈内容来理解背景并回答；如需要读取更早历史或向原会话派发任务，可使用内置的 \`session_read\` / \`session_send\` / \`session_wait\` MCP 工具：\n\n${sessionContexts}`
        : `[CROSS-SESSION REFERENCED CONTEXT]\nThe user referenced the following conversation(s) from other sessions. Use their transcript context directly to answer; if you need older history or want to coordinate with the source session, use the built-in \`session_read\` / \`session_send\` / \`session_wait\` MCP tools:\n\n${sessionContexts}`,
    );
  }

  if (input.remoteWorkspace) {
    sections.push(
      `[REMOTE SSH WORKSPACE]\nThis project is bound to a remote SSH server.\n- Remote Host ID: ${input.remoteWorkspace.hostId}${input.remoteWorkspace.label ? ` (${input.remoteWorkspace.label})` : ""}\n- Remote Directory: ${input.remoteWorkspace.remotePath}\nUse the built-in \`ssh_list_dir\`, \`ssh_read_file\`, and \`ssh_exec\` MCP tools with \`hostId="${input.remoteWorkspace.hostId}"\` and \`cwd="${input.remoteWorkspace.remotePath}"\` to inspect files and run commands on the remote machine instead of assuming local paths.`,
    );
  }

  if (input.showFollowUpSuggestions) {
    if (compactTurn) {
      sections.push(
        isZh
          ? `[后续建议] 末尾附 <!-- FOLLOW_UPS: ["...", "..."] -->（2–3 条简短中文，每条≤24字）`
          : `[FOLLOW-UPS] Append <!-- FOLLOW_UPS: ["...", "..."] --> at end (2-3 short prompts, <24 chars each).`,
      );
    } else {
      sections.push(
        isZh
          ? `[后续建议]\n请在最终回复末尾附加一行隐藏 HTML 注释，内容为包含 2–3 条简短后续中文提问（每条不超过 24 字）的合法 JSON 数组：<!-- FOLLOW_UPS: ["...", "...", "..."] -->`
          : `[FOLLOW-UP SUGGESTIONS]\nAt the very end of your final response, append a hidden HTML comment containing a valid JSON array of 2-3 concise, context-relevant next-step prompts the user may want to ask next (written in the same language as the user's message, each under 24 characters): <!-- FOLLOW_UPS: ["...", "...", "..."] -->`,
      );
    }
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

export function buildOrchestratorPlanningDirective(input: {
  plannerLabel: string;
  executorLabel: string;
  locale?: "zh-CN" | "en-US" | null;
  isReview?: boolean;
  reviewReason?: string | null;
  userSteered?: boolean;
}): string {
  const isZh = (input.locale ?? "zh-CN") === "zh-CN";
  const reasonBody = input.reviewReason?.trim()
    ? sanitizePromptText(input.reviewReason.trim())
    : "";

  if (input.isReview) {
    if (isZh) {
      return [
        `[PLAN REVIEW — 规划复核阶段 | Planner: ${input.plannerLabel} ↔ Executor: ${input.executorLabel}]`,
        "当前已重新切回只读规划模型进行复核与重规划：",
        input.userSteered
          ? "- 用户在执行阶段插话发出了新的引导要求，请结合最新指示与现有进展一并评估。"
          : "- 执行阶段已完成阶段性工作或遇到卡点，交回由你核查现状。",
        reasonBody ? `\n执行模型汇报：\n<executor_report>\n${reasonBody}\n</executor_report>\n` : "",
        "请遵守以下交棒协议：",
        "1. 当前为只读规划锁阶段（编辑与写入工具会被拦截）；如有必要可先读取文件核对当前代码状态。",
        "2. 若确认全部需求均已完成且关键验证通过，请直接向用户输出简洁清晰的最终完成总结，**不要调用 `orchestrator_exit_plan`**。",
        "3. 若尚有未完成工作、方案需修订或用户插话改变了需求，请调用 `orchestrator_exit_plan({ plan })` 下发剩余/修正计划并立即停止，等待 Executor 继续执行。",
      ]
        .filter(Boolean)
        .join("\n");
    }
    return [
      `[PLAN REVIEW PHASE | Planner: ${input.plannerLabel} ↔ Executor: ${input.executorLabel}]`,
      "Control has returned to you (the read-only Planner) for review and re-planning:",
      input.userSteered
        ? "- The user sent steered guidance mid-execution; incorporate it alongside current progress."
        : "- The Executor reached a milestone, periodic review cadence, or blocker.",
      reasonBody ? `\nExecutor report:\n<executor_report>\n${reasonBody}\n</executor_report>\n` : "",
      "Follow this handoff protocol:",
      "1. Write/edit tools are blocked during planning; inspect files read-only if needed.",
      "2. If everything requested is complete and verified, summarize the results directly to the user and do NOT call `orchestrator_exit_plan`.",
      "3. Otherwise, call `orchestrator_exit_plan({ plan })` with the revised or remaining plan and stop immediately so the Executor resumes.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (isZh) {
    return [
      `[PLAN-EXECUTE PROTOCOL — 规划阶段（只读锁） | Planner: ${input.plannerLabel} → Executor: ${input.executorLabel}]`,
      "你正在双模型 Plan-and-Execute 编排的**第一阶段（Planner 规划器）**中工作：",
      "1. **只读保护**：当前阶段禁止修改文件、写文件或执行桌面键鼠变更（写工具会被系统拦截），但可自由检索与阅读代码。",
      "2. **纯问答直出**：如果用户只是提问、咨询概念、审查解释或只读查询，不需要任何修改或构建执行，请**直接回答用户并结束本轮**，不要调用 `orchestrator_exit_plan`。",
      "3. **动手任务必走交棒**：如果任务需要修改代码、创建文件、重构或运行实施验证，请先充分调研相关文件与调用方，随后调用 `orchestrator_exit_plan({ plan })` 移交 Executor 执行（即便是简短后续改动，也用 1–3 句简洁明确的计划调用交棒）。",
      "4. **计划要求**：写清目标文件、符号名、修改点、验证命令与注意事项，并在末尾附简短 `Re-plan if:` 触发条件。调用 `orchestrator_exit_plan` 后请**立即停止**，不要继续输出或调用其他工具。",
    ].join("\n");
  }
  return [
    `[PLAN-EXECUTE PROTOCOL — PLANNER PHASE (READ-ONLY) | Planner: ${input.plannerLabel} → Executor: ${input.executorLabel}]`,
    "You are acting as the **Planner** in a two-phase Plan-and-Execute turn:",
    "1. **Read-Only Lock**: Editing/writing tools are blocked in this phase; explore and read the codebase freely.",
    "2. **Direct Q&A**: If the user request is purely a question, explanation, or read-only review requiring no edits or execution, answer directly and do NOT call `orchestrator_exit_plan`.",
    "3. **Handoff for Execution**: For any task requiring edits, builds, or execution, inspect the relevant files first, then call `orchestrator_exit_plan({ plan })` to hand off to the Executor (keep plans short and direct for trivial follow-ups).",
    "4. **Plan Spec**: Include exact file paths, symbols, concrete changes, verification commands, and a short `Re-plan if:` list. Once you call `orchestrator_exit_plan`, stop immediately without calling more tools.",
  ].join("\n");
}

export function buildOrchestratorExecutionPrompt(input: {
  plan: string;
  plannerLabel: string;
  executorLabel: string;
  locale?: "zh-CN" | "en-US" | null;
  reviewCadenceCalls: number;
}): string {
  const isZh = (input.locale ?? "zh-CN") === "zh-CN";
  const planBody = sanitizePromptText(input.plan.trim());
  if (isZh) {
    return [
      `[PLAN-EXECUTE PROTOCOL — 执行阶段 | Executor: ${input.executorLabel} | Planner: ${input.plannerLabel}]`,
      "规划阶段已完成，当前已切换为 Executor 执行模型并解锁写入/编辑工具。请严格按照下方已确认计划执行并完成验证：",
      "1. 按计划逐项实现并跑通相关校验命令，避免偏离计划擅自扩大修改范围。",
      `2. 满足以下任一情形时，禁止硬猜硬试，请立即调用 \`orchestrator_enter_plan({ reason })\` 交回 Planner（写清已完成项、命令输出、阻塞原因及剩余步骤）并在调用后立即停止：`,
      "   - 同一验证或修改连续失败 2 次；",
      "   - 发现代码实际情况与计划前提不符，或出现计划未决定的设计分叉；",
      "   - 命中计划的 `Re-plan if:` 条件；",
      `   - 收到系统 \`[plan review due]\` 提示（每连续调用超过 ${input.reviewCadenceCalls} 次工具自动触发周期复核）且仍有未完成步骤时，请在本批工具完成后调用 \`orchestrator_enter_plan({ reason })\` 交回 Planner 复核；若计划已全部完成并校验通过，请直接汇报结束。`,
      "3. 若计划全部完成且校验通过，**请直接向用户汇报最终成果**，不要再调用交棒工具。",
      "",
      `<plan>\n${planBody}\n</plan>`,
    ].join("\n");
  }
  return [
    `[PLAN-EXECUTE PROTOCOL — EXECUTOR PHASE | Executor: ${input.executorLabel} | Planner: ${input.plannerLabel}]`,
    "Planning is complete. You are now the **Executor** with write/edit tools unlocked. Carry out the plan below faithfully and verify as specified:",
    "1. Execute each step in order and run the specified checks without improvising unrelated refactors.",
    `2. Do NOT guess past blockers — call \`orchestrator_enter_plan({ reason })\` immediately (and stop afterwards) if:`,
    "   - The same step or verification fails twice;",
    "   - An assumption in the plan misses or behaves differently, or a new design choice is needed;",
    "   - Any `Re-plan if:` condition triggers;",
    `   - A \`[plan review due]\` message fires (triggered automatically after ${input.reviewCadenceCalls} tool calls) and steps remain — finish the current batch and call \`orchestrator_enter_plan({ reason })\` to return to Planner (if everything is already complete and verified, summarize directly instead).`,
    "3. When every step is complete and verified, present the final response directly to the user without calling a handoff tool.",
    "",
    `<plan>\n${planBody}\n</plan>`,
  ].join("\n");
}
