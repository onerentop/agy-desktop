import fs from "node:fs";
import path from "node:path";

export interface ContentSearchMatch {
  relPath: string;
  lineNo: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
}

export interface ContentSearchResult {
  matches: ContentSearchMatch[];
  truncated: boolean;
  scannedFiles: number;
  error?: string;
}

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "target",
  "dist",
  "out",
  "build",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "__pycache__",
  ".venv",
  "venv",
  "coverage",
]);

const SKIPPED_BINARY_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".ico",
  ".pdf",
  ".xlsx",
  ".xls",
  ".docx",
  ".doc",
  ".pptx",
  ".ppt",
  ".zip",
  ".gz",
  ".tar",
  ".7z",
  ".rar",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".wasm",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".mp3",
  ".mp4",
  ".wav",
  ".db",
  ".sqlite",
  ".sqlite3",
  ".lockb",
]);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_SCANNED_FILES = 2500;
const MAX_LINE_PREVIEW_CHARS = 240;

/**
 * Fast, safe workspace full-text/regex code search that skips build artifacts and binary files.
 */
export function searchWorkspaceContent(input: {
  projectPath: string;
  query: string;
  isRegex?: boolean;
  caseSensitive?: boolean;
  maxMatches?: number;
}): ContentSearchResult {
  const root = path.resolve(input.projectPath);
  const query = input.query.trim();
  if (!query) {
    return { matches: [], truncated: false, scannedFiles: 0 };
  }
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return {
      matches: [],
      truncated: false,
      scannedFiles: 0,
      error: "Workspace directory not found.",
    };
  }

  const maxMatches = Math.min(300, Math.max(10, input.maxMatches ?? 120));
  let regex: RegExp;
  try {
    const flags = input.caseSensitive ? "g" : "gi";
    const pattern = input.isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    regex = new RegExp(pattern, flags);
  } catch (err) {
    return {
      matches: [],
      truncated: false,
      scannedFiles: 0,
      error: err instanceof Error ? err.message : "Invalid search regex.",
    };
  }

  const matches: ContentSearchMatch[] = [];
  let scannedFiles = 0;
  let truncated = false;

  const stack: string[] = [root];
  while (stack.length > 0 && !truncated) {
    const dir = stack.pop();
    if (!dir) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (truncated) break;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        stack.push(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (SKIPPED_BINARY_EXTS.has(ext)) continue;

      scannedFiles += 1;
      if (scannedFiles > MAX_SCANNED_FILES) {
        truncated = true;
        break;
      }

      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }
      if (stat.size === 0 || stat.size > MAX_FILE_BYTES) continue;

      let buf: Buffer;
      try {
        buf = fs.readFileSync(fullPath);
      } catch {
        continue;
      }
      // Quick NUL-byte sniff to skip binary files with unknown extensions
      if (buf.subarray(0, 1024).includes(0)) continue;

      const relPath = path.relative(root, fullPath).replace(/\\/g, "/");
      const text = buf.toString("utf8");
      const lines = text.split(/\r?\n/);

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? "";
        regex.lastIndex = 0;
        const m = regex.exec(line);
        if (!m) continue;
        const matchStart = m.index;
        const matchLen = Math.max(1, m[0]?.length ?? 1);
        const trimmedLine =
          line.length > MAX_LINE_PREVIEW_CHARS ? `${line.slice(0, MAX_LINE_PREVIEW_CHARS)}…` : line;
        matches.push({
          relPath,
          lineNo: i + 1,
          lineText: trimmedLine,
          matchStart: Math.min(matchStart, trimmedLine.length),
          matchEnd: Math.min(matchStart + matchLen, trimmedLine.length),
        });
        if (matches.length >= maxMatches) {
          truncated = true;
          break;
        }
      }
    }
  }

  return { matches, truncated, scannedFiles };
}
