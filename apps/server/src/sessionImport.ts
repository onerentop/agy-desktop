import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  ImportSourceKind,
  ScannedExternalSession,
  Session,
  SessionImportSummary,
  TranscriptBlockKind,
  TranscriptRole,
} from "@agy-desktop/shared";
import type { RustHostClient } from "./hostClient.ts";

const MAX_IMPORT_SESSION_FILE_BYTES = 20 * 1024 * 1024;

export interface ParsedImportedBlock {
  role: TranscriptRole;
  kind: TranscriptBlockKind;
  payload: Record<string, unknown>;
  createdAt?: number;
}

export interface ParsedExternalSession {
  source: ImportSourceKind;
  externalId: string;
  filePath: string;
  title: string;
  cwd: string | null;
  createdAt: number;
  blocks: ParsedImportedBlock[];
}

function stableId(seed: string): string {
  return crypto.createHash("sha256").update(seed).digest("hex").slice(0, 24);
}

function parseTimestamp(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val < 10_000_000_000 ? Math.round(val * 1000) : Math.round(val);
  }
  if (typeof val === "string" && val.trim()) {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

function deriveTitle(blocks: ParsedImportedBlock[], fallback: string): string {
  const firstUser = blocks.find(
    (b) => b.role === "user" && b.kind === "text" && typeof b.payload.text === "string",
  );
  if (firstUser) {
    const clean = String(firstUser.payload.text).replace(/\s+/g, " ").trim();
    if (clean) return clean.slice(0, 72);
  }
  return fallback;
}

function safeJsonLines(content: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line?.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        out.push(parsed as Record<string, unknown>);
      }
    } catch {
      // skip malformed line
    }
  }
  return out;
}

/** 1. Claude Code (~/.claude/projects/**\/*.jsonl) */
export function parseClaudeCodeJsonl(
  content: string,
  filePath: string,
): ParsedExternalSession | null {
  const lines = safeJsonLines(content);
  if (lines.length === 0) return null;

  let externalId = path.basename(filePath, path.extname(filePath));
  let cwd: string | null = null;
  let title: string | null = null;
  let createdAt: number | null = null;
  const blocks: ParsedImportedBlock[] = [];

  for (const row of lines) {
    if (typeof row.sessionId === "string" && row.sessionId.trim()) {
      externalId = row.sessionId.trim();
    }
    if (!cwd && typeof row.cwd === "string" && row.cwd.trim()) {
      cwd = row.cwd.trim();
    }
    const ts = parseTimestamp(row.timestamp);
    if (ts && (!createdAt || ts < createdAt)) createdAt = ts;

    if (row.type === "summary" && typeof row.summary === "string" && row.summary.trim()) {
      title = row.summary.trim().slice(0, 80);
      continue;
    }

    const msg = row.message as Record<string, unknown> | undefined;
    if (!msg || typeof msg !== "object") continue;
    const roleRaw = String(msg.role ?? row.type ?? "");
    if (roleRaw !== "user" && roleRaw !== "assistant") continue;
    const role: TranscriptRole = roleRaw;

    const msgContent = msg.content;
    if (typeof msgContent === "string" && msgContent.trim()) {
      blocks.push({
        role,
        kind: "text",
        payload: { text: msgContent },
        createdAt: ts ?? undefined,
      });
    } else if (Array.isArray(msgContent)) {
      for (const part of msgContent) {
        if (!part || typeof part !== "object") continue;
        const p = part as Record<string, unknown>;
        const pType = String(p.type ?? "");
        if (pType === "text" && typeof p.text === "string" && p.text.trim()) {
          blocks.push({
            role,
            kind: "text",
            payload: { text: p.text },
            createdAt: ts ?? undefined,
          });
        } else if (pType === "thinking" && typeof p.thinking === "string" && p.thinking.trim()) {
          blocks.push({
            role: "assistant",
            kind: "thinking",
            payload: { text: p.thinking },
            createdAt: ts ?? undefined,
          });
        } else if (pType === "tool_use") {
          blocks.push({
            role: "assistant",
            kind: "tool_call",
            payload: {
              toolCallId: String(p.id ?? stableId(JSON.stringify(p))),
              title: String(p.name ?? "Tool"),
              kind: "other",
              status: "completed",
              rawInput:
                p.input && typeof p.input === "object"
                  ? (p.input as Record<string, unknown>)
                  : undefined,
            },
            createdAt: ts ?? undefined,
          });
        }
      }
    }
  }

  if (blocks.length === 0) return null;
  return {
    source: "claude-code",
    externalId,
    filePath,
    title: title ?? deriveTitle(blocks, `Claude Code: ${path.basename(filePath)}`),
    cwd,
    createdAt: createdAt ?? Date.now(),
    blocks,
  };
}

/** 2. Codex (~/.codex/sessions/**\/*.jsonl) */
export function parseCodexJsonl(content: string, filePath: string): ParsedExternalSession | null {
  const lines = safeJsonLines(content);
  if (lines.length === 0) return null;

  let externalId = path.basename(filePath, path.extname(filePath));
  let cwd: string | null = null;
  let createdAt: number | null = null;
  const blocks: ParsedImportedBlock[] = [];

  for (const row of lines) {
    const ts = parseTimestamp(row.timestamp);
    if (ts && (!createdAt || ts < createdAt)) createdAt = ts;
    const rowType = String(row.type ?? "");
    const payload = (row.payload as Record<string, unknown> | undefined) ?? row;

    if (rowType === "session_meta") {
      if (typeof payload.id === "string" && payload.id.trim()) externalId = payload.id.trim();
      if (typeof payload.cwd === "string" && payload.cwd.trim()) cwd = payload.cwd.trim();
      continue;
    }

    if (
      rowType === "event_msg" &&
      payload.type === "user_message" &&
      typeof payload.message === "string"
    ) {
      blocks.push({
        role: "user",
        kind: "text",
        payload: { text: payload.message },
        createdAt: ts ?? undefined,
      });
      continue;
    }

    if (rowType === "response_item" || payload.type === "message") {
      const itemType = String(payload.type ?? "");
      if (itemType === "message") {
        const roleRaw = String(payload.role ?? "");
        if (roleRaw !== "user" && roleRaw !== "assistant") continue;
        const items = Array.isArray(payload.content) ? payload.content : [];
        const textParts: string[] = [];
        for (const item of items) {
          if (typeof item === "string") {
            textParts.push(item);
          } else if (item && typeof item === "object") {
            const txt = (item as Record<string, unknown>).text;
            if (typeof txt === "string" && txt.trim()) textParts.push(txt);
          }
        }
        if (typeof payload.content === "string" && payload.content.trim()) {
          textParts.push(payload.content);
        }
        if (textParts.length > 0) {
          blocks.push({
            role: roleRaw as TranscriptRole,
            kind: "text",
            payload: { text: textParts.join("\n") },
            createdAt: ts ?? undefined,
          });
        }
      } else if (itemType === "reasoning") {
        const summary = Array.isArray(payload.summary)
          ? payload.summary
              .map((s) =>
                typeof s === "string" ? s : String((s as Record<string, unknown>)?.text ?? ""),
              )
              .filter(Boolean)
              .join("\n")
          : typeof payload.text === "string"
            ? payload.text
            : "";
        if (summary.trim()) {
          blocks.push({
            role: "assistant",
            kind: "thinking",
            payload: { text: summary },
            createdAt: ts ?? undefined,
          });
        }
      } else if (itemType === "function_call" || itemType === "local_shell_call") {
        let rawInput: Record<string, unknown> | undefined;
        if (typeof payload.arguments === "string") {
          try {
            rawInput = JSON.parse(payload.arguments) as Record<string, unknown>;
          } catch {
            rawInput = { raw: payload.arguments };
          }
        }
        blocks.push({
          role: "assistant",
          kind: "tool_call",
          payload: {
            toolCallId: String(payload.call_id ?? stableId(JSON.stringify(payload))),
            title: String(payload.name ?? itemType),
            kind: itemType === "local_shell_call" ? "execute" : "other",
            status: "completed",
            rawInput,
          },
          createdAt: ts ?? undefined,
        });
      }
    }
  }

  if (blocks.length === 0) return null;
  return {
    source: "codex",
    externalId,
    filePath,
    title: deriveTitle(blocks, `Codex: ${path.basename(filePath)}`),
    cwd,
    createdAt: createdAt ?? Date.now(),
    blocks,
  };
}

/** 3. OpenCode (~/.local/share/opencode/storage/**\/*.json) */
export function parseOpenCodeJson(content: string, filePath: string): ParsedExternalSession | null {
  let root: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      root = parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  if (!root) return null;

  const sessionObj = (root.session as Record<string, unknown> | undefined) ?? root;
  const externalId = String(
    sessionObj.id ?? root.id ?? path.basename(filePath, path.extname(filePath)),
  );
  const cwd =
    typeof sessionObj.directory === "string"
      ? sessionObj.directory
      : typeof sessionObj.cwd === "string"
        ? sessionObj.cwd
        : typeof root.directory === "string"
          ? root.directory
          : null;
  const timeObj = sessionObj.time as Record<string, unknown> | undefined;
  const createdAt =
    parseTimestamp(timeObj?.created ?? sessionObj.createdAt ?? root.createdAt) ?? Date.now();
  const explicitTitle =
    typeof sessionObj.title === "string" && sessionObj.title.trim()
      ? sessionObj.title.trim()
      : null;

  const rawMessages = Array.isArray(root.messages)
    ? root.messages
    : Array.isArray(sessionObj.messages)
      ? sessionObj.messages
      : [];
  const blocks: ParsedImportedBlock[] = [];

  for (const item of rawMessages) {
    if (!item || typeof item !== "object") continue;
    const msg = item as Record<string, unknown>;
    const info = (msg.info as Record<string, unknown> | undefined) ?? msg;
    const roleRaw = String(info.role ?? "");
    if (roleRaw !== "user" && roleRaw !== "assistant") continue;
    const role: TranscriptRole = roleRaw;
    const msgTs = parseTimestamp(
      (info.time as Record<string, unknown> | undefined)?.created ?? info.createdAt,
    );

    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    if (parts.length > 0) {
      for (const part of parts) {
        if (!part || typeof part !== "object") continue;
        const p = part as Record<string, unknown>;
        const pType = String(p.type ?? "");
        if (pType === "text" && typeof p.text === "string" && p.text.trim()) {
          blocks.push({
            role,
            kind: "text",
            payload: { text: p.text },
            createdAt: msgTs ?? undefined,
          });
        } else if (pType === "reasoning" && typeof p.text === "string" && p.text.trim()) {
          blocks.push({
            role: "assistant",
            kind: "thinking",
            payload: { text: p.text },
            createdAt: msgTs ?? undefined,
          });
        } else if (pType === "tool") {
          const state = (p.state as Record<string, unknown> | undefined) ?? {};
          blocks.push({
            role: "assistant",
            kind: "tool_call",
            payload: {
              toolCallId: String(p.callID ?? p.id ?? stableId(JSON.stringify(p))),
              title: String(p.tool ?? "Tool"),
              kind: "other",
              status: state.status === "error" ? "failed" : "completed",
              rawInput:
                state.input && typeof state.input === "object"
                  ? (state.input as Record<string, unknown>)
                  : undefined,
              output: typeof state.output === "string" ? state.output : undefined,
            },
            createdAt: msgTs ?? undefined,
          });
        }
      }
    } else if (typeof msg.content === "string" && msg.content.trim()) {
      blocks.push({
        role,
        kind: "text",
        payload: { text: msg.content },
        createdAt: msgTs ?? undefined,
      });
    }
  }

  if (blocks.length === 0) return null;
  return {
    source: "opencode",
    externalId,
    filePath,
    title: explicitTitle ?? deriveTitle(blocks, `OpenCode: ${path.basename(filePath)}`),
    cwd,
    createdAt,
    blocks,
  };
}

/** 4. Pi (~/.pi/agent/sessions/**\/*.jsonl) */
export function parsePiJsonl(content: string, filePath: string): ParsedExternalSession | null {
  const lines = safeJsonLines(content);
  if (lines.length === 0) return null;

  let externalId = path.basename(filePath, path.extname(filePath));
  let cwd: string | null = null;
  let createdAt: number | null = null;
  let explicitTitle: string | null = null;
  const blocks: ParsedImportedBlock[] = [];

  for (const row of lines) {
    const ts = parseTimestamp(row.timestamp);
    if (ts && (!createdAt || ts < createdAt)) createdAt = ts;

    if (row.type === "session") {
      if (typeof row.id === "string" && row.id.trim()) externalId = row.id.trim();
      if (typeof row.cwd === "string" && row.cwd.trim()) cwd = row.cwd.trim();
      if (typeof row.name === "string" && row.name.trim()) explicitTitle = row.name.trim();
      continue;
    }

    if (row.type === "session_info" && typeof row.name === "string" && row.name.trim()) {
      explicitTitle = row.name.trim();
      continue;
    }

    if (row.type === "message" && row.message && typeof row.message === "object") {
      const msg = row.message as Record<string, unknown>;
      const roleRaw = String(msg.role ?? "");
      if (roleRaw !== "user" && roleRaw !== "assistant") continue;
      const role: TranscriptRole = roleRaw;
      const msgTs = parseTimestamp(msg.timestamp) ?? ts;
      const contentField = msg.content;
      if (typeof contentField === "string" && contentField.trim()) {
        blocks.push({
          role,
          kind: "text",
          payload: { text: contentField },
          createdAt: msgTs ?? undefined,
        });
      } else if (Array.isArray(contentField)) {
        for (const part of contentField) {
          if (!part || typeof part !== "object") continue;
          const p = part as Record<string, unknown>;
          const pType = String(p.type ?? "");
          if (pType === "text" && typeof p.text === "string" && p.text.trim()) {
            blocks.push({
              role,
              kind: "text",
              payload: { text: p.text },
              createdAt: msgTs ?? undefined,
            });
          } else if (pType === "thinking" && typeof p.thinking === "string" && p.thinking.trim()) {
            blocks.push({
              role: "assistant",
              kind: "thinking",
              payload: { text: p.thinking },
              createdAt: msgTs ?? undefined,
            });
          } else if (pType === "toolCall" || pType === "tool_use") {
            blocks.push({
              role: "assistant",
              kind: "tool_call",
              payload: {
                toolCallId: String(p.id ?? stableId(JSON.stringify(p))),
                title: String(p.name ?? "Tool"),
                kind: "other",
                status: "completed",
                rawInput:
                  p.arguments && typeof p.arguments === "object"
                    ? (p.arguments as Record<string, unknown>)
                    : undefined,
              },
              createdAt: msgTs ?? undefined,
            });
          }
        }
      }
    }
  }

  if (blocks.length === 0) return null;
  return {
    source: "pi",
    externalId,
    filePath,
    title: explicitTitle ?? deriveTitle(blocks, `Pi: ${path.basename(filePath)}`),
    cwd,
    createdAt: createdAt ?? Date.now(),
    blocks,
  };
}

/** 5. Antigravity CLI (~/.gemini/**\/*.json or *.jsonl) */
export function parseAntigravityCliSession(
  content: string,
  filePath: string,
): ParsedExternalSession | null {
  let externalId = path.basename(filePath, path.extname(filePath));
  let cwd: string | null = null;
  let explicitTitle: string | null = null;
  let createdAt: number | null = null;
  const blocks: ParsedImportedBlock[] = [];

  const appendEntry = (entry: Record<string, unknown>) => {
    const roleRaw = String(entry.role ?? entry.author ?? "").toLowerCase();
    const role: TranscriptRole | null =
      roleRaw === "user"
        ? "user"
        : roleRaw === "model" || roleRaw === "assistant"
          ? "assistant"
          : null;
    if (!role) return;
    const ts = parseTimestamp(entry.timestamp ?? entry.createdAt);
    if (ts && (!createdAt || ts < createdAt)) createdAt = ts;

    if (typeof entry.thinking === "string" && entry.thinking.trim()) {
      blocks.push({
        role: "assistant",
        kind: "thinking",
        payload: { text: entry.thinking },
        createdAt: ts ?? undefined,
      });
    }
    if (Array.isArray(entry.thoughts)) {
      for (const th of entry.thoughts) {
        const txt =
          typeof th === "string" ? th : String((th as Record<string, unknown>)?.text ?? "");
        if (txt.trim()) {
          blocks.push({
            role: "assistant",
            kind: "thinking",
            payload: { text: txt },
            createdAt: ts ?? undefined,
          });
        }
      }
    }
    if (Array.isArray(entry.toolCalls)) {
      for (const tc of entry.toolCalls) {
        if (!tc || typeof tc !== "object") continue;
        const t = tc as Record<string, unknown>;
        blocks.push({
          role: "assistant",
          kind: "tool_call",
          payload: {
            toolCallId: String(t.id ?? stableId(JSON.stringify(t))),
            title: String(t.name ?? t.title ?? "Tool"),
            kind: "other",
            status: t.status === "error" || t.status === "failed" ? "failed" : "completed",
            rawInput:
              t.args && typeof t.args === "object"
                ? (t.args as Record<string, unknown>)
                : undefined,
            output: typeof t.result === "string" ? t.result : undefined,
          },
          createdAt: ts ?? undefined,
        });
      }
    }

    if (typeof entry.text === "string" && entry.text.trim()) {
      blocks.push({
        role,
        kind: "text",
        payload: { text: entry.text },
        createdAt: ts ?? undefined,
      });
    } else if (typeof entry.content === "string" && entry.content.trim()) {
      blocks.push({
        role,
        kind: "text",
        payload: { text: entry.content },
        createdAt: ts ?? undefined,
      });
    } else if (Array.isArray(entry.parts)) {
      const joined = entry.parts
        .map((p) =>
          typeof p === "string" ? p : String((p as Record<string, unknown>)?.text ?? ""),
        )
        .filter(Boolean)
        .join("\n");
      if (joined.trim()) {
        blocks.push({ role, kind: "text", payload: { text: joined }, createdAt: ts ?? undefined });
      }
    }
  };

  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.sessionId === "string") externalId = obj.sessionId;
      else if (typeof obj.id === "string") externalId = obj.id;
      if (typeof obj.workspace === "string") cwd = obj.workspace;
      else if (typeof obj.cwd === "string") cwd = obj.cwd;
      if (typeof obj.title === "string" && obj.title.trim()) explicitTitle = obj.title.trim();
      createdAt = parseTimestamp(obj.startTime ?? obj.createdAt);

      const list = Array.isArray(obj.messages)
        ? obj.messages
        : Array.isArray(obj.history)
          ? obj.history
          : Array.isArray(obj.entries)
            ? obj.entries
            : [];
      for (const item of list) {
        if (item && typeof item === "object") appendEntry(item as Record<string, unknown>);
      }
    }
  } catch {
    // Fallback to JSONL
    for (const row of safeJsonLines(content)) {
      if (typeof row.sessionId === "string") externalId = row.sessionId;
      if (!cwd && typeof row.cwd === "string") cwd = row.cwd;
      appendEntry(row);
    }
  }

  if (blocks.length === 0) return null;
  return {
    source: "antigravity-cli",
    externalId,
    filePath,
    title: explicitTitle ?? deriveTitle(blocks, `Antigravity CLI: ${path.basename(filePath)}`),
    cwd,
    createdAt: createdAt ?? Date.now(),
    blocks,
  };
}

export function parseExternalSessionBySource(
  source: ImportSourceKind | "auto",
  content: string,
  filePath: string,
): ParsedExternalSession | null {
  if (source === "claude-code") return parseClaudeCodeJsonl(content, filePath);
  if (source === "codex") return parseCodexJsonl(content, filePath);
  if (source === "opencode") return parseOpenCodeJson(content, filePath);
  if (source === "pi") return parsePiJsonl(content, filePath);
  if (source === "antigravity-cli") return parseAntigravityCliSession(content, filePath);

  // Auto-detect based on file shape & path hints
  const lowerPath = filePath.toLowerCase();
  if (lowerPath.includes(".claude")) {
    const r = parseClaudeCodeJsonl(content, filePath);
    if (r) return r;
  }
  if (lowerPath.includes(".codex")) {
    const r = parseCodexJsonl(content, filePath);
    if (r) return r;
  }
  if (lowerPath.includes("opencode")) {
    const r = parseOpenCodeJson(content, filePath);
    if (r) return r;
  }
  if (lowerPath.includes(".pi")) {
    const r = parsePiJsonl(content, filePath);
    if (r) return r;
  }
  if (lowerPath.includes(".gemini") || lowerPath.includes("antigravity")) {
    const r = parseAntigravityCliSession(content, filePath);
    if (r) return r;
  }

  return (
    parseCodexJsonl(content, filePath) ??
    parsePiJsonl(content, filePath) ??
    parseClaudeCodeJsonl(content, filePath) ??
    parseOpenCodeJson(content, filePath) ??
    parseAntigravityCliSession(content, filePath)
  );
}

function collectFiles(rootDir: string, exts: string[], maxDepth = 4, maxFiles = 150): string[] {
  const out: string[] = [];
  if (!fs.existsSync(rootDir)) return out;

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth || out.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= maxFiles) break;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (exts.some((ext) => lower.endsWith(ext))) {
          out.push(full);
        }
      }
    }
  };
  walk(rootDir, 0);
  return out;
}

export function scanLocalExternalSessions(opts?: {
  homeDir?: string;
  alreadyImportedKeys?: Set<string>;
}): ScannedExternalSession[] {
  const home = opts?.homeDir ?? os.homedir();
  const importedKeys = opts?.alreadyImportedKeys ?? new Set<string>();
  const results: ScannedExternalSession[] = [];
  const seenFiles = new Set<string>();

  const targets: Array<{ source: ImportSourceKind; dirs: string[]; exts: string[] }> = [
    { source: "claude-code", dirs: [path.join(home, ".claude", "projects")], exts: [".jsonl"] },
    { source: "codex", dirs: [path.join(home, ".codex", "sessions")], exts: [".jsonl"] },
    {
      source: "opencode",
      dirs: [path.join(home, ".local", "share", "opencode", "storage")],
      exts: [".json"],
    },
    {
      source: "pi",
      dirs: [path.join(home, ".pi", "agent", "sessions"), path.join(home, ".pi")],
      exts: [".jsonl"],
    },
    {
      source: "antigravity-cli",
      dirs: [path.join(home, ".gemini")],
      exts: [".json", ".jsonl"],
    },
  ];

  for (const target of targets) {
    for (const dir of target.dirs) {
      const files = collectFiles(dir, target.exts);
      for (const filePath of files) {
        if (seenFiles.has(filePath)) continue;
        seenFiles.add(filePath);
        try {
          const stat = fs.statSync(filePath);
          if (!stat.isFile() || stat.size === 0 || stat.size > MAX_IMPORT_SESSION_FILE_BYTES)
            continue;
          const content = fs.readFileSync(filePath, "utf8");
          const parsed = parseExternalSessionBySource(target.source, content, filePath);
          if (!parsed) continue;
          results.push({
            source: parsed.source,
            externalId: parsed.externalId,
            filePath: parsed.filePath,
            title: parsed.title,
            cwd: parsed.cwd,
            messageCount: parsed.blocks.length,
            createdAt: parsed.createdAt,
            alreadyImported: importedKeys.has(`${parsed.source}:${parsed.externalId}`),
          });
        } catch {
          // ignore unreadable external files
        }
      }
    }
  }

  return results.sort((a, b) => b.createdAt - a.createdAt);
}

export async function importExternalSessionsToHost(
  host: RustHostClient,
  items: Array<{ source: ImportSourceKind | "auto"; filePath: string; externalId?: string }>,
): Promise<SessionImportSummary> {
  const summary: SessionImportSummary = {
    importedCount: 0,
    skippedCount: 0,
    failedCount: 0,
    errors: [],
    sessions: [],
  };

  for (const item of items) {
    try {
      const stat = fs.statSync(item.filePath);
      if (!stat.isFile()) {
        summary.failedCount += 1;
        summary.errors.push(`Not a regular file: ${path.basename(item.filePath)}`);
        continue;
      }
      if (stat.size > MAX_IMPORT_SESSION_FILE_BYTES) {
        summary.failedCount += 1;
        summary.errors.push(`Session file exceeds 20 MB limit: ${path.basename(item.filePath)}`);
        continue;
      }
      const content = fs.readFileSync(item.filePath, "utf8");
      const parsed = parseExternalSessionBySource(item.source, content, item.filePath);
      if (!parsed) {
        summary.failedCount += 1;
        summary.errors.push(`Unrecognized or empty session file: ${path.basename(item.filePath)}`);
        continue;
      }
      let projectId: string | null = null;
      if (parsed.cwd) {
        try {
          if (fs.statSync(parsed.cwd).isDirectory()) {
            const proj = await host.call("project.openOrCreate", { rootPath: parsed.cwd });
            projectId = proj.id;
          }
        } catch {
          projectId = null;
        }
      }
      const res = await host.call("session.importCreate", {
        projectId,
        title: parsed.title,
        importSource: parsed.source,
        importExternalId: item.externalId ?? parsed.externalId,
        createdAt: parsed.createdAt,
        blocks: parsed.blocks.map((b) => ({
          role: b.role,
          kind: b.kind,
          payload: b.payload,
          createdAt: b.createdAt ?? null,
        })),
      });
      if (res.skippedDuplicate) {
        summary.skippedCount += 1;
      } else {
        summary.importedCount += 1;
        summary.sessions.push(res.session as Session);
      }
    } catch (err) {
      summary.failedCount += 1;
      summary.errors.push(
        `${path.basename(item.filePath)}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return summary;
}
