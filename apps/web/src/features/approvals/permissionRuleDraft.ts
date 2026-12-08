import type { PendingPermissionRequest, PermissionRuleToolKind } from "@agy-desktop/shared";

const TWO_WORD_BINARIES = new Set([
  "git",
  "pnpm",
  "npm",
  "yarn",
  "bun",
  "cargo",
  "docker",
  "kubectl",
  "gh",
  "go",
  "uv",
  "pip",
  "poetry",
  "dotnet",
  "terraform",
]);

const COMPOUND_SHELL_RE = /(&&|\|\||[;|&`><\r\n]|\$\()/;

function mapToRuleToolKind(rawKind: string): PermissionRuleToolKind {
  const k = rawKind.trim().toLowerCase();
  if (k === "read") return "read";
  if (k === "search") return "search";
  if (k === "edit" || k === "write" || k === "delete" || k === "move") return "edit";
  if (k === "execute") return "execute";
  return "other";
}

function extractStringField(
  obj: Record<string, unknown> | undefined,
  keys: string[],
): string | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  const nested = obj.arguments;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const nestedObj = nested as Record<string, unknown>;
    for (const key of keys) {
      const val = nestedObj[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim();
      }
    }
  }
  return null;
}

function normalizePathPattern(rawPath: string): string {
  let cleaned = rawPath
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/\\/g, "/");
  cleaned = cleaned.replace(/^file:\/\/\/?/i, "");
  if (/^\/[a-zA-Z]:\//.test(cleaned)) {
    cleaned = cleaned.slice(1);
  }
  const base = cleaned.split("/").filter(Boolean).pop();
  if (base && /^\.env(\..+)?$/i.test(base)) {
    return "**/.env*";
  }
  if (base && /\.(pem|key)$/i.test(base)) {
    return `**/*.${base.split(".").pop()?.toLowerCase() ?? "pem"}`;
  }
  return cleaned || "*";
}

function deriveCommandPattern(rawCmd: string): string {
  const normalized = rawCmd.trim().replace(/\s+/g, " ");
  if (!normalized) return "*";
  // Do not over-generalize compound shell chains
  if (COMPOUND_SHELL_RE.test(normalized)) {
    return normalized;
  }
  const tokens = normalized.split(" ").filter(Boolean);
  let idx = 0;
  while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx] ?? "")) {
    idx += 1;
  }
  const rawBin = tokens[idx];
  if (!rawBin) return normalized;
  const binBase = rawBin
    .replace(/^["']|["']$/g, "")
    .split(/[\\/]/)
    .pop()
    ?.toLowerCase()
    .replace(/\.(exe|cmd|bat|ps1)$/i, "");
  const nextTok = tokens[idx + 1];
  if (binBase && TWO_WORD_BINARIES.has(binBase) && nextTok && !nextTok.startsWith("-")) {
    return `${binBase} ${nextTok}*`;
  }
  if (binBase) {
    return `${binBase}*`;
  }
  return normalized;
}

export interface SuggestedPermissionRuleDraft {
  toolKind: PermissionRuleToolKind;
  pattern: string;
  description: string;
}

export function deriveSuggestedPermissionRule(
  request: Pick<PendingPermissionRequest, "toolKind" | "toolTitle" | "rawInput">,
): SuggestedPermissionRuleDraft {
  const toolKind = mapToRuleToolKind(request.toolKind);
  if (toolKind === "execute") {
    const cmd =
      extractStringField(request.rawInput, [
        "CommandLine",
        "command",
        "cmd",
        "commandLine",
        "command_line",
      ]) ?? request.toolTitle;
    const pattern = deriveCommandPattern(cmd);
    return {
      toolKind,
      pattern,
      description: `Derived from approval: ${request.toolTitle}`,
    };
  }

  const filePath = extractStringField(request.rawInput, [
    "Path",
    "path",
    "filePath",
    "file_path",
    "TargetFile",
    "targetFile",
    "target_file",
    "AbsolutePath",
    "absolutePath",
    "SearchPath",
    "directory",
    "dir",
  ]);
  if (filePath) {
    return {
      toolKind,
      pattern: normalizePathPattern(filePath),
      description: `Derived from approval: ${request.toolTitle}`,
    };
  }

  const fallback = request.toolTitle.trim() || "*";
  return {
    toolKind,
    pattern: fallback,
    description: `Derived from approval: ${fallback}`,
  };
}
