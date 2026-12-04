import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveCommandInPath } from "@agy-desktop/antigravity-acp";
import { UNC_PATH_RE } from "../previewArtifactProtocol.ts";

const MAX_INLINE_IMAGE_BYTES = 15 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
};

function isPathInsideAnyRoot(targetPath: string, roots: string[]): boolean {
  let targetReal: string;
  try {
    targetReal = fs.realpathSync(path.resolve(targetPath));
  } catch {
    return false;
  }
  for (const root of roots) {
    if (!root?.trim()) continue;
    try {
      const rootReal = fs.realpathSync(path.resolve(root));
      const rel = path.relative(rootReal, targetReal);
      if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
        return true;
      }
    } catch {
      // root may not exist yet
    }
  }
  return false;
}

/**
 * Resolves a local Markdown image `src` (file:// URI, Windows/POSIX absolute path, or relative path)
 * strictly within approved directories (workspace, app data dir, OS temp dir) and returns a data URL
 * so the sandboxed Electron renderer can display local screenshots/plots safely.
 */
export function resolveLocalImageToDataUrl(
  rawSrc: string,
  options: {
    workspacePath?: string | null;
    allowedRoots: string[];
    approvedFiles?: ReadonlySet<string>;
    maxBytes?: number;
  },
): { ok: boolean; dataUrl?: string; resolvedPath?: string; error?: string } {
  const cleaned = rawSrc.trim().replace(/[?#].*$/, "");
  if (!cleaned) return { ok: false, error: "Empty image path." };
  if (UNC_PATH_RE.test(cleaned)) {
    return { ok: false, error: "UNC network paths are not allowed." };
  }

  let decoded = cleaned;
  if (/^file:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.hostname && parsed.hostname.toLowerCase() !== "localhost") {
        return { ok: false, error: "UNC network paths are not allowed." };
      }
      decoded = fileURLToPath(parsed);
    } catch {
      return { ok: false, error: "Invalid file URI." };
    }
  } else {
    try {
      decoded = decodeURIComponent(cleaned);
    } catch {
      decoded = cleaned;
    }
  }

  if (UNC_PATH_RE.test(decoded)) {
    return { ok: false, error: "UNC network paths are not allowed." };
  }

  // Strip leading slash before Windows drive letter (e.g. "/C:/foo/bar.png")
  if (/^\/[a-zA-Z]:[\\/]/.test(decoded)) {
    decoded = decoded.slice(1);
  }

  const candidates: string[] = [];
  if (path.isAbsolute(decoded) || /^[a-zA-Z]:[\\/]/.test(decoded)) {
    const resolvedCandidate = path.resolve(decoded);
    if (UNC_PATH_RE.test(resolvedCandidate)) {
      return { ok: false, error: "UNC network paths are not allowed." };
    }
    candidates.push(resolvedCandidate);
  } else {
    if (options.workspacePath?.trim()) {
      candidates.push(path.resolve(options.workspacePath, decoded));
    }
    for (const root of options.allowedRoots) {
      if (root?.trim()) {
        candidates.push(path.resolve(root, decoded));
      }
    }
  }

  const allAllowedRoots = [
    ...(options.workspacePath?.trim() ? [options.workspacePath.trim()] : []),
    ...options.allowedRoots,
  ];

  for (const candidate of candidates) {
    if (UNC_PATH_RE.test(candidate)) {
      return { ok: false, error: "UNC network paths are not allowed." };
    }
    if (!fs.existsSync(candidate)) continue;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(candidate);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    const ext = path.extname(candidate).toLowerCase();
    const mime = ALLOWED_IMAGE_MIMES[ext];
    if (!mime) {
      return { ok: false, error: `Unsupported image extension: ${ext || "(none)"}` };
    }
    const isApprovedFile = Boolean(options.approvedFiles?.has(path.resolve(candidate)));
    if (!isApprovedFile && !isPathInsideAnyRoot(candidate, allAllowedRoots)) {
      return { ok: false, error: "Image path is outside allowed workspace/data directories." };
    }
    const maxAllowedBytes = options.maxBytes ?? MAX_INLINE_IMAGE_BYTES;
    if (stat.size > maxAllowedBytes) {
      return {
        ok: false,
        error: `Image exceeds ${Math.round(maxAllowedBytes / (1024 * 1024))} MB inline display limit.`,
      };
    }
    try {
      const buf = fs.readFileSync(candidate);
      return {
        ok: true,
        dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
        resolvedPath: candidate,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  return { ok: false, error: `Image file not found: ${decoded}` };
}

export function mimeFromExt(filePath: string): { mimeType: string; type: "image" | "file" } {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".png":
      return { mimeType: "image/png", type: "image" };
    case ".jpg":
    case ".jpeg":
      return { mimeType: "image/jpeg", type: "image" };
    case ".webp":
      return { mimeType: "image/webp", type: "image" };
    case ".gif":
      return { mimeType: "image/gif", type: "image" };
    case ".bmp":
      return { mimeType: "image/bmp", type: "image" };
    case ".pdf":
      return { mimeType: "application/pdf", type: "file" };
    case ".xlsx":
      return {
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        type: "file",
      };
    case ".xls":
      return { mimeType: "application/vnd.ms-excel", type: "file" };
    case ".docx":
      return {
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        type: "file",
      };
    case ".doc":
      return { mimeType: "application/msword", type: "file" };
    case ".pptx":
      return {
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        type: "file",
      };
    case ".ppt":
      return { mimeType: "application/vnd.ms-powerpoint", type: "file" };
    case ".csv":
      return { mimeType: "text/csv", type: "file" };
    case ".tsv":
      return { mimeType: "text/tab-separated-values", type: "file" };
    case ".json":
      return { mimeType: "application/json", type: "file" };
    case ".md":
      return { mimeType: "text/markdown", type: "file" };
    case ".html":
    case ".htm":
      return { mimeType: "text/html", type: "file" };
    case ".xml":
      return { mimeType: "application/xml", type: "file" };
    case ".yaml":
    case ".yml":
      return { mimeType: "application/yaml", type: "file" };
    case ".zip":
      return { mimeType: "application/zip", type: "file" };
    case ".txt":
    case ".log":
    case ".sql":
    case ".js":
    case ".jsx":
    case ".ts":
    case ".tsx":
    case ".py":
    case ".rs":
    case ".go":
    case ".java":
    case ".c":
    case ".cpp":
    case ".h":
    case ".css":
    case ".sh":
    case ".toml":
    case ".diff":
    case ".patch":
      return { mimeType: "text/plain", type: "file" };
    default:
      return { mimeType: "application/octet-stream", type: "file" };
  }
}

const GENUI_EXTERNAL_CSP_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:;";
const GENUI_CSP_META_TAG_RE =
  /<meta\b[^>]*\bhttp-equiv\s*=\s*(?:"[^"]*content-security-policy[^"]*"|'[^']*content-security-policy[^']*'|[^\s>]*content-security-policy[^\s>]*)[^>]*>/gi;

/**
 * Strips any untrusted CSP meta tags from GenUI HTML and unconditionally enforces
 * our strict sandbox CSP before writing to a temporary file for external browser viewing.
 */
export function sanitizeGenUiExternalHtml(html: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${GENUI_EXTERNAL_CSP_POLICY}" />`;
  const stripped = html.replace(GENUI_CSP_META_TAG_RE, "");
  // Mask HTML comments with equal-length spaces so `<!-- <head> -->` can never trick CSP injection
  const commentMasked = stripped.replace(/<!--[\s\S]*?(?:-->|$)/g, (m) => " ".repeat(m.length));
  const headTagMatch = /<head(?=\s|>|\/)[^>]*>/i.exec(commentMasked);
  const bodyTagMatch = /<body(?=\s|>|\/)/i.exec(commentMasked);
  if (
    headTagMatch &&
    !/\/\s*>$/.test(headTagMatch[0]) &&
    (!bodyTagMatch || headTagMatch.index < bodyTagMatch.index)
  ) {
    const insertAt = headTagMatch.index + headTagMatch[0].length;
    return `${stripped.slice(0, insertAt)}\n  ${cspMeta}${stripped.slice(insertAt)}`;
  }
  return `<!DOCTYPE html><html><head><meta charset="UTF-8" />${cspMeta}</head><body>${stripped}</body></html>`;
}

function runGitApplyWithStdin(
  cwd: string,
  args: string[],
  patchText: string,
  timeoutMs = 15_000,
): Promise<{ ok: boolean; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn("git", args, {
      cwd,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    let settled = false;
    const finish = (ok: boolean, errText: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok, stderr: errText.trim() });
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish(false, "git apply timed out");
    }, timeoutMs);

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 8192) {
        stderr += chunk.toString("utf8");
      }
    });
    child.on("error", (err) => finish(false, err.message));
    child.on("close", (code) => finish(code === 0, stderr));
    try {
      child.stdin?.end(patchText, "utf8");
    } catch (err) {
      finish(false, err instanceof Error ? err.message : String(err));
    }
  });
}

function extractPatchHeaderTargetPath(
  rawTarget: string,
  expectedPrefix: "a/" | "b/",
): string | null {
  // Strip optional unified diff timestamp suffix separated by tab
  const withoutTab = rawTarget.split("\t")[0]?.trim() ?? "";
  if (!withoutTab) return null;
  if (withoutTab === "/dev/null") return "/dev/null";
  let cleaned = withoutTab;
  if (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) {
    cleaned = cleaned.slice(1, -1);
  }
  cleaned = cleaned.replace(/\\/g, "/");
  if (cleaned.startsWith(expectedPrefix)) {
    cleaned = cleaned.slice(expectedPrefix.length);
  }
  return cleaned || null;
}

function validateSingleFilePatchHeaders(
  normalizedPatch: string,
  expectedRelPath: string,
): { ok: true } | { ok: false; error: string } {
  const lines = normalizedPatch.split(/\r?\n/);
  let inHunk = false;
  let oldRemaining = 0;
  let newRemaining = 0;
  let sawMinusHeader = false;
  let sawPlusHeader = false;
  let matchedRelPathCount = 0;

  for (const line of lines) {
    if (inHunk) {
      if (line.startsWith("\\ No newline")) {
        continue;
      }
      if (line.startsWith("-")) {
        oldRemaining = Math.max(0, oldRemaining - 1);
      } else if (line.startsWith("+")) {
        newRemaining = Math.max(0, newRemaining - 1);
      } else if (line.startsWith(" ") || line === "") {
        oldRemaining = Math.max(0, oldRemaining - 1);
        newRemaining = Math.max(0, newRemaining - 1);
      }
      if (oldRemaining === 0 && newRemaining === 0) {
        inHunk = false;
      }
      continue;
    }

    const hunkMatch = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/.exec(line);
    if (hunkMatch) {
      oldRemaining = hunkMatch[2] !== undefined ? Number.parseInt(hunkMatch[2], 10) : 1;
      newRemaining = hunkMatch[4] !== undefined ? Number.parseInt(hunkMatch[4], 10) : 1;
      inHunk = oldRemaining > 0 || newRemaining > 0;
      continue;
    }

    if (
      line.startsWith("rename from ") ||
      line.startsWith("rename to ") ||
      line.startsWith("copy from ") ||
      line.startsWith("copy to ")
    ) {
      return { ok: false, error: "Single-hunk revert does not allow rename/copy patches." };
    }

    if (line.startsWith("diff --git ")) {
      const rest = line.slice("diff --git ".length).trim();
      const expectedGitHeader = `a/${expectedRelPath} b/${expectedRelPath}`;
      if (rest !== expectedGitHeader) {
        return {
          ok: false,
          error: `Patch diff header does not match target file: ${expectedRelPath}`,
        };
      }
      continue;
    }

    if (line.startsWith("--- ")) {
      sawMinusHeader = true;
      const target = extractPatchHeaderTargetPath(line.slice(4), "a/");
      if (!target || (target !== "/dev/null" && target !== expectedRelPath)) {
        return {
          ok: false,
          error: `Patch source header '${line}' does not match target relPath '${expectedRelPath}'.`,
        };
      }
      if (target === expectedRelPath) matchedRelPathCount += 1;
      continue;
    }

    if (line.startsWith("+++ ")) {
      sawPlusHeader = true;
      const target = extractPatchHeaderTargetPath(line.slice(4), "b/");
      if (!target || (target !== "/dev/null" && target !== expectedRelPath)) {
        return {
          ok: false,
          error: `Patch destination header '${line}' does not match target relPath '${expectedRelPath}'.`,
        };
      }
      if (target === expectedRelPath) matchedRelPathCount += 1;
    }
  }

  if (!sawMinusHeader || !sawPlusHeader || matchedRelPathCount === 0) {
    return {
      ok: false,
      error: `Patch must contain valid --- a/${expectedRelPath} and +++ b/${expectedRelPath} headers.`,
    };
  }
  return { ok: true };
}

/**
 * Atomically reverts a single unified diff hunk inside `projectPath` via `git apply --reverse`.
 * Validates path containment, patch headers, and dry-runs `--check` before modifying the working tree.
 */
export async function revertSingleGitHunk(input: {
  projectPath: string;
  relPath: string;
  patch: string;
}): Promise<{ ok: boolean; error?: string }> {
  const projectPath = path.resolve((input.projectPath ?? "").trim());
  const relPath = (input.relPath ?? "").trim().replace(/\\/g, "/");
  const rawPatch = input.patch ?? "";
  if (!projectPath || !fs.existsSync(projectPath) || !fs.statSync(projectPath).isDirectory()) {
    return { ok: false, error: "Invalid project directory." };
  }
  if (!relPath || path.isAbsolute(relPath) || relPath.split("/").includes("..")) {
    return { ok: false, error: `Invalid relative diff path: ${relPath}` };
  }
  const targetAbs = path.resolve(projectPath, relPath);
  if (!isPathInsideAnyRoot(targetAbs, [projectPath])) {
    return { ok: false, error: `Refused to revert hunk outside project root: ${relPath}` };
  }
  const normalizedPatch = rawPatch.endsWith("\n") ? rawPatch : `${rawPatch}\n`;
  if (!normalizedPatch.includes("@@")) {
    return { ok: false, error: "Patch is missing unified diff hunk header (@@)." };
  }
  const headerValidation = validateSingleFilePatchHeaders(normalizedPatch, relPath);
  if (!headerValidation.ok) {
    return { ok: false, error: headerValidation.error };
  }

  const includeArg = `--include=${relPath}`;
  const checkArgs = [
    "apply",
    "--reverse",
    "--check",
    "--unidiff-zero",
    "--whitespace=nowarn",
    includeArg,
    "-",
  ];
  const checkRes = await runGitApplyWithStdin(projectPath, checkArgs, normalizedPatch);
  if (!checkRes.ok) {
    return {
      ok: false,
      error:
        checkRes.stderr ||
        "Hunk no longer applies cleanly (working tree may have changed since diff was loaded).",
    };
  }

  const applyArgs = [
    "apply",
    "--reverse",
    "--unidiff-zero",
    "--whitespace=nowarn",
    includeArg,
    "-",
  ];
  const applyRes = await runGitApplyWithStdin(projectPath, applyArgs, normalizedPatch);
  if (!applyRes.ok) {
    return {
      ok: false,
      error: applyRes.stderr || "Failed to apply reverse hunk patch.",
    };
  }
  return { ok: true };
}

export function validateWorktreeFolderPath(worktreePath: string): string {
  const trimmed = (worktreePath ?? "").trim();
  if (!trimmed) {
    throw new Error("Worktree folder path is required.");
  }
  if (UNC_PATH_RE.test(trimmed)) {
    throw new Error("Refused to open UNC network path as worktree folder.");
  }
  const resolved = path.resolve(trimmed);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error(`Worktree folder does not exist: ${resolved}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Refused to open non-directory path as worktree folder: ${resolved}`);
  }
  return resolved;
}

export function tryLaunchExternalAuthTerminal(info: {
  cwd: string;
  envOverrides: Record<string, string>;
  commandHint: string;
  label: string;
}): boolean {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...info.envOverrides };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  delete childEnv.CHROME_CRASHPAD_PIPE_NAME;

  const safeTitle = info.label.replace(/["\r\n]/g, "").trim() || "ACP Backend";
  const hint = info.commandHint.trim();

  try {
    if (process.platform === "win32") {
      childEnv.AGY_TERM_TITLE = `AGY Auth - ${safeTitle}`;
      childEnv.AGY_TERM_CWD = info.cwd;
      childEnv.AGY_TERM_HINT = hint;
      const innerPsScript = [
        "$OutputEncoding = [System.Text.Encoding]::UTF8",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
        "try { $Host.UI.RawUI.WindowTitle = $env:AGY_TERM_TITLE } catch {}",
        'Write-Host "=== $env:AGY_TERM_TITLE ===" -ForegroundColor Cyan',
        'Write-Host "Isolated Dir: $env:AGY_TERM_CWD"',
        'if ($env:AGY_TERM_HINT) { Write-Host "Run: $env:AGY_TERM_HINT" -ForegroundColor Yellow }',
      ].join("\n");
      childEnv.AGY_TERM_INNER_B64 = Buffer.from(innerPsScript, "utf16le").toString("base64");
      const outerPsScript =
        'Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoExit", "-NoLogo", "-NoProfile", "-EncodedCommand", $env:AGY_TERM_INNER_B64) -WorkingDirectory $env:AGY_TERM_CWD -WindowStyle Normal | Out-Null';
      const outerEncoded = Buffer.from(outerPsScript, "utf16le").toString("base64");
      const child = spawn(
        "powershell.exe",
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-EncodedCommand",
          outerEncoded,
        ],
        {
          cwd: info.cwd,
          env: childEnv,
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        },
      );
      child.unref();
      return true;
    }

    if (process.platform === "darwin") {
      const escapeShSingle = (val: string) => `'${val.replace(/'/g, "'\\''")}'`;
      const scriptPath = path.join(
        os.tmpdir(),
        `agy-auth-${crypto.randomBytes(6).toString("hex")}.command`,
      );
      const scriptLines = [
        "#!/bin/sh",
        `cd ${escapeShSingle(info.cwd)} || exit 1`,
        ...Object.entries(info.envOverrides).map(
          ([k, v]) => `export ${k}=${escapeShSingle(String(v))}`,
        ),
        `printf '%s\\n' ${escapeShSingle(`=== AGY Desktop: ${safeTitle} ===`)}`,
        `printf '%s\\n' ${escapeShSingle(`Isolated Dir: ${info.cwd}`)}`,
        ...(hint ? [`printf '%s\\n' ${escapeShSingle(`Run: ${hint}`)}`] : []),
        'exec "${SHELL:-/bin/zsh}" -l',
      ];
      fs.writeFileSync(scriptPath, `${scriptLines.join("\n")}\n`, { mode: 0o700 });
      const child = spawn("/usr/bin/open", [scriptPath], {
        cwd: info.cwd,
        env: childEnv,
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return true;
    }

    const candidates = [
      "x-terminal-emulator",
      "gnome-terminal",
      "konsole",
      "xfce4-terminal",
      "xterm",
    ];
    for (const termBin of candidates) {
      const resolved = resolveCommandInPath(termBin);
      if (!resolved) continue;
      const args =
        termBin === "gnome-terminal"
          ? [`--working-directory=${info.cwd}`]
          : termBin === "konsole"
            ? ["--workdir", info.cwd]
            : termBin === "xfce4-terminal"
              ? [`--working-directory=${info.cwd}`]
              : [];
      const child = spawn(resolved, args, {
        cwd: info.cwd,
        env: childEnv,
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return true;
    }
  } catch {
    return false;
  }

  return false;
}
