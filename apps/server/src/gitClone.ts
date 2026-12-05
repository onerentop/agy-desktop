import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SCP_GIT_URL_REGEX = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+:[a-zA-Z0-9._/~-]+$/;

export interface ValidatedGitUrl {
  ok: true;
  normalizedUrl: string;
  suggestedFolderName: string;
}

export interface InvalidGitUrl {
  ok: false;
  error: string;
}

export function deriveRepoFolderName(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/[\\/]+$/, "");
  const withoutQuery = trimmed.split(/[?#]/)[0] ?? trimmed;
  const lastSlash = Math.max(withoutQuery.lastIndexOf("/"), withoutQuery.lastIndexOf(":"));
  const base = (lastSlash >= 0 ? withoutQuery.slice(lastSlash + 1) : withoutQuery).replace(
    /\.git$/i,
    "",
  );
  const sanitized = base
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  if (!sanitized || sanitized === "." || sanitized === "..") {
    return "cloned-repo";
  }
  return sanitized;
}

export function validateGitCloneUrl(
  rawUrl: string,
  opts?: { allowLocalPathForTest?: boolean },
): ValidatedGitUrl | InvalidGitUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "Repository URL is required." };
  }
  if (trimmed.startsWith("-")) {
    return { ok: false, error: "Invalid repository URL: leading '-' is not allowed." };
  }
  if (/[\r\n\0\s]/.test(trimmed)) {
    return { ok: false, error: "Invalid repository URL: whitespace or control characters found." };
  }

  // Explicitly allow local bare directory only when opted-in by unit tests
  if (opts?.allowLocalPathForTest && path.isAbsolute(trimmed)) {
    return {
      ok: true,
      normalizedUrl: trimmed,
      suggestedFolderName: deriveRepoFolderName(trimmed),
    };
  }

  // SCP-style SSH URL: git@github.com:org/repo.git
  if (SCP_GIT_URL_REGEX.test(trimmed)) {
    return {
      ok: true,
      normalizedUrl: trimmed,
      suggestedFolderName: deriveRepoFolderName(trimmed),
    };
  }

  // Standard URL: https://, http://, ssh://
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: "Unsupported repository URL. Use HTTPS (https://...) or SSH (git@host:org/repo.git).",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:" && parsed.protocol !== "ssh:") {
    return {
      ok: false,
      error: `Protocol "${parsed.protocol}" is not allowed. Use https://, http://, or ssh://.`,
    };
  }
  if (!parsed.hostname || !parsed.pathname || parsed.pathname === "/") {
    return { ok: false, error: "Repository URL must include host and repository path." };
  }

  return {
    ok: true,
    normalizedUrl: trimmed,
    suggestedFolderName: deriveRepoFolderName(trimmed),
  };
}

export function sanitizeCloneFolderName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\0]+/g, "-")
    .replace(/^\.+/, "")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new Error("Invalid target folder name.");
  }
  return cleaned;
}

export async function cloneGitRepository(input: {
  url: string;
  parentDir: string;
  folderName?: string;
  timeoutMs?: number;
  allowLocalPathForTest?: boolean;
}): Promise<{ targetDir: string; folderName: string }> {
  const validated = validateGitCloneUrl(input.url, {
    allowLocalPathForTest: input.allowLocalPathForTest,
  });
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  const parentResolved = path.resolve(input.parentDir.trim());
  if (
    !parentResolved ||
    !fs.existsSync(parentResolved) ||
    !fs.statSync(parentResolved).isDirectory()
  ) {
    throw new Error("Selected parent directory does not exist.");
  }

  const folderName = sanitizeCloneFolderName(
    input.folderName?.trim() || validated.suggestedFolderName,
  );
  const targetDir = path.resolve(parentResolved, folderName);
  const rel = path.relative(parentResolved, targetDir);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Target directory escapes selected parent directory.");
  }
  if (fs.existsSync(targetDir)) {
    throw new Error(`Target folder already exists: ${targetDir}`);
  }

  const timeoutMs = input.timeoutMs ?? 120_000;
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(
        "git",
        ["clone", "--", validated.normalizedUrl, targetDir],
        {
          timeout: timeoutMs,
          windowsHide: true,
          env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: "0",
          },
        },
        (err, _stdout, stderr) => {
          if (err) {
            const msg = stderr?.trim() || err.message || "git clone failed";
            reject(new Error(msg));
          } else {
            resolve();
          }
        },
      );
    });
    return { targetDir, folderName };
  } catch (err) {
    // Clean up partial directory on failure or timeout
    try {
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }
    } catch {
      // best-effort cleanup
    }
    throw err;
  }
}
