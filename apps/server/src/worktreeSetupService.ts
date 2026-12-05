import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isWithinRoot } from "./securityPolicy.ts";
import { killProcessTree } from "./processTree.ts";
import { computeFileSha256, isTrustedWorkspaceScript } from "./workspaceTrustService.ts";

export interface WorktreeSetupConfig {
  /** Optional relative paths (e.g. ".env", ".env.local") copied from root repo into the new worktree */
  copyFiles?: string[];
  /** Shell commands executed sequentially inside the newly created worktree */
  commands?: string[];
  /** Cursor-compatible keys (`worktrees.json`) */
  "setup-worktree"?: string[];
  "setup-worktree-windows"?: string[];
  "setup-worktree-unix"?: string[];
  /** Optional teardown shell commands executed before deleting/cleaning up a worktree */
  teardown?: string[];
  "teardown-windows"?: string[];
  "teardown-unix"?: string[];
  timeoutMs?: number;
}

export interface WorktreeTeardownResult {
  ran: boolean;
  configSource: string | null;
  blockedUntrusted?: boolean;
  commands: WorktreeSetupResult["commands"];
  errors: string[];
}

export interface WorktreeIncludeRule {
  pattern: string;
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
}

const MAX_WORKTREE_INCLUDE_FILES = 500;
const MAX_WORKTREE_INCLUDE_TOTAL_BYTES = 100 * 1024 * 1024; // 100 MiB safety cap
const FORBIDDEN_INCLUDE_SEGMENTS = new Set([".git", "node_modules"]);

/**
 * Parses `.worktreeinclude` using standard `.gitignore` semantics (comments `#`, negation `!`,
 * directory-only trailing `/`, root-anchored leading `/`).
 */
export function parseWorktreeIncludeRules(raw: string): WorktreeIncludeRule[] {
  const rules: WorktreeIncludeRule[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    let body = trimmed;
    let negated = false;
    if (body.startsWith("!")) {
      negated = true;
      body = body.slice(1).trim();
    }
    if (!body) continue;
    const anchored = body.startsWith("/");
    if (anchored) body = body.slice(1);
    const dirOnly = body.endsWith("/");
    if (dirOnly) body = body.replace(/\/+$/, "");
    body = body.replace(/\\/g, "/");
    if (!body) continue;
    rules.push({ pattern: body, negated, dirOnly, anchored });
  }
  return rules;
}

function globToRegExp(glob: string): RegExp {
  let rx = "^";
  let i = 0;
  while (i < glob.length) {
    const ch = glob[i]!;
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          rx += "(?:.*/)?";
          i += 3;
        } else {
          rx += ".*";
          i += 2;
        }
      } else {
        rx += "[^/]*";
        i += 1;
      }
    } else if (ch === "?") {
      rx += "[^/]";
      i += 1;
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      rx += `\\${ch}`;
      i += 1;
    } else {
      rx += ch;
      i += 1;
    }
  }
  rx += "$";
  return new RegExp(rx, process.platform === "win32" ? "i" : "");
}

function singleRuleMatches(rule: WorktreeIncludeRule, relPosix: string): boolean {
  const norm = relPosix.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!norm) return false;
  if (rule.dirOnly) {
    const prefix = rule.pattern;
    if (rule.anchored || prefix.includes("/")) {
      const re = globToRegExp(`${prefix}/**`);
      return re.test(norm);
    }
    const segRe = globToRegExp(prefix);
    const parts = norm.split("/");
    return parts.slice(0, -1).some((seg) => segRe.test(seg));
  }
  if (rule.anchored || rule.pattern.includes("/")) {
    return globToRegExp(rule.pattern).test(norm);
  }
  const base = norm.split("/").pop() ?? norm;
  return globToRegExp(rule.pattern).test(base) || globToRegExp(rule.pattern).test(norm);
}

/**
 * Evaluates a gitignored relative file path against parsed `.worktreeinclude` rules.
 * Always rejects `.git/` and `node_modules/` segments to prevent catastrophic disk bloat.
 */
export function matchWorktreeIncludePath(
  relPosix: string,
  rules: readonly WorktreeIncludeRule[],
): boolean {
  const norm = relPosix.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!norm || norm.includes("..")) return false;
  const segments = norm.split("/");
  if (segments.some((seg) => FORBIDDEN_INCLUDE_SEGMENTS.has(seg.toLowerCase()))) {
    return false;
  }
  let matched = false;
  for (const rule of rules) {
    if (singleRuleMatches(rule, norm)) {
      matched = !rule.negated;
    }
  }
  return matched;
}

/**
 * Discovers gitignored files in `projectPath` that match `<projectPath>/.worktreeinclude`
 * (Claude Code double-safety semantics: tracked files are never duplicated).
 */
export function collectWorktreeIncludeFiles(projectPath: string): {
  present: boolean;
  files: string[];
  warnings: string[];
} {
  const includeFile = path.join(projectPath, ".worktreeinclude");
  if (!fs.existsSync(includeFile)) {
    return { present: false, files: [], warnings: [] };
  }
  let raw: string;
  try {
    if (!fs.statSync(includeFile).isFile()) {
      return { present: false, files: [], warnings: [] };
    }
    raw = fs.readFileSync(includeFile, "utf8");
  } catch {
    return { present: false, files: [], warnings: [] };
  }

  const rules = parseWorktreeIncludeRules(raw);
  if (rules.length === 0) {
    return { present: true, files: [], warnings: [] };
  }

  const warnings: string[] = [];
  let rawList: string;
  try {
    rawList = execFileSync(
      "git",
      ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"],
      {
        cwd: projectPath,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      },
    );
  } catch (err) {
    warnings.push(
      `Skipped .worktreeinclude (failed to query gitignored files: ${err instanceof Error ? err.message : String(err)})`,
    );
    return { present: true, files: [], warnings };
  }

  const selected: string[] = [];
  let totalBytes = 0;
  for (const entry of rawList.split("\0")) {
    const rel = entry.trim();
    if (!rel) continue;
    if (!matchWorktreeIncludePath(rel, rules)) continue;
    const full = path.resolve(projectPath, rel);
    if (!isWithinRoot(projectPath, full)) continue;
    try {
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink() || !st.isFile()) continue;
      if (selected.length >= MAX_WORKTREE_INCLUDE_FILES) {
        warnings.push(
          `.worktreeinclude file count cap (${MAX_WORKTREE_INCLUDE_FILES}) reached; remaining files skipped.`,
        );
        break;
      }
      if (totalBytes + st.size > MAX_WORKTREE_INCLUDE_TOTAL_BYTES) {
        warnings.push(
          `.worktreeinclude total size cap (100 MiB) reached at ${rel}; remaining files skipped.`,
        );
        break;
      }
      totalBytes += st.size;
      selected.push(rel);
    } catch {
      // ignore vanished files
    }
  }
  return { present: true, files: selected, warnings };
}

export interface WorktreeSetupResult {
  ran: boolean;
  configSource: string | null;
  blockedUntrusted?: boolean;
  copiedFiles: string[];
  commands: Array<{
    command: string;
    ok: boolean;
    exitCode: number | null;
    timedOut: boolean;
    output: string;
  }>;
  errors: string[];
}

const DEFAULT_CMD_TIMEOUT_MS = 90_000;
const MAX_CMD_TIMEOUT_MS = 300_000;
const MAX_CMD_OUTPUT_BYTES = 16 * 1024;

/**
 * Discovers worktree initialization config from:
 * 1. `<projectPath>/.agy/worktree-setup.json`
 * 2. `<projectPath>/.cursor/worktrees.json` (drop-in Cursor compatibility)
 */
export function loadWorktreeSetupConfig(projectPath: string): {
  configSource: string | null;
  copyFiles: string[];
  commands: string[];
  teardownCommands: string[];
  timeoutMs: number;
} {
  const candidates = [
    path.join(projectPath, ".agy", "worktree-setup.json"),
    path.join(projectPath, ".cursor", "worktrees.json"),
  ];

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as WorktreeSetupConfig;
      if (!parsed || typeof parsed !== "object") continue;

      const copyFiles = Array.isArray(parsed.copyFiles)
        ? parsed.copyFiles.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        : [];

      const platformCommands =
        process.platform === "win32"
          ? parsed["setup-worktree-windows"]
          : parsed["setup-worktree-unix"];
      const rawCommands =
        Array.isArray(parsed.commands) && parsed.commands.length > 0
          ? parsed.commands
          : Array.isArray(platformCommands) && platformCommands.length > 0
            ? platformCommands
            : Array.isArray(parsed["setup-worktree"])
              ? parsed["setup-worktree"]
              : [];

      const commands = rawCommands.filter(
        (x): x is string => typeof x === "string" && x.trim().length > 0,
      );

      const platformTeardown =
        process.platform === "win32" ? parsed["teardown-windows"] : parsed["teardown-unix"];
      const rawTeardown =
        Array.isArray(platformTeardown) && platformTeardown.length > 0
          ? platformTeardown
          : Array.isArray(parsed.teardown)
            ? parsed.teardown
            : [];
      const teardownCommands = rawTeardown.filter(
        (x): x is string => typeof x === "string" && x.trim().length > 0,
      );

      const timeoutMs =
        typeof parsed.timeoutMs === "number" && Number.isFinite(parsed.timeoutMs)
          ? Math.max(2_000, Math.min(MAX_CMD_TIMEOUT_MS, Math.round(parsed.timeoutMs)))
          : DEFAULT_CMD_TIMEOUT_MS;

      return {
        configSource: path.relative(projectPath, filePath).replace(/\\/g, "/"),
        copyFiles,
        commands,
        teardownCommands,
        timeoutMs,
      };
    } catch {
      // ignore malformed setup config and continue checking fallbacks
    }
  }

  return {
    configSource: null,
    copyFiles: [],
    commands: [],
    teardownCommands: [],
    timeoutMs: DEFAULT_CMD_TIMEOUT_MS,
  };
}

function runSetupCommand(
  command: string,
  opts: {
    cwd: string;
    projectPath: string;
    branch: string | null;
    timeoutMs: number;
  },
): Promise<{
  command: string;
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  output: string;
}> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd: opts.cwd,
      shell: true,
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        ROOT_WORKTREE_PATH: opts.projectPath,
        WORKTREE_PATH: opts.cwd,
        ...(opts.branch ? { WORKTREE_BRANCH: opts.branch } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    let output = "";
    let timedOut = false;
    let settled = false;

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        command,
        ok: !timedOut && exitCode === 0,
        exitCode,
        timedOut,
        output: output.trim(),
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      void killProcessTree(child).finally(() => finish(null));
    }, opts.timeoutMs);

    const append = (chunk: Buffer) => {
      if (output.length < MAX_CMD_OUTPUT_BYTES) {
        output += chunk.toString("utf8").slice(0, MAX_CMD_OUTPUT_BYTES - output.length);
      }
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.on("error", (err) => {
      if (timedOut) return;
      output = output || err.message;
      finish(1);
    });
    child.on("close", (code) => {
      if (timedOut) return;
      finish(code);
    });
  });
}

/**
 * Executes declarative worktree setup (`copyFiles` + sequential setup commands) right after
 * a new Git worktree checkout is created so agents can run builds/tests immediately.
 */
export async function runWorktreeSetup(input: {
  projectPath: string;
  worktreePath: string;
  branch?: string | null;
  allowUntrustedConfig?: boolean;
  isConfigTrusted?: (projectPath: string, relPath: string, fullPath: string) => boolean;
  onUntrustedSkipped?: (info: {
    projectPath: string;
    configSource: string;
    filePath: string;
    sha256: string;
  }) => void;
  onLog?: (level: "info" | "warn", message: string) => void;
}): Promise<WorktreeSetupResult> {
  const loaded = loadWorktreeSetupConfig(input.projectPath);
  const includeScan = collectWorktreeIncludeFiles(input.projectPath);

  const copiedFiles: string[] = [];
  const commands: WorktreeSetupResult["commands"] = [];
  const errors: string[] = [...includeScan.warnings];
  const copiedSet = new Set<string>();

  const copySingleRelativeFile = (rel: string, label: string) => {
    const cleaned = rel.trim().replace(/^[\\/]+/, "");
    if (!cleaned || path.isAbsolute(rel)) {
      errors.push(`Skipped invalid ${label} entry: ${rel}`);
      return;
    }
    const dedupeKey = process.platform === "win32" ? cleaned.toLowerCase() : cleaned;
    if (copiedSet.has(dedupeKey)) return;
    const src = path.resolve(input.projectPath, cleaned);
    const dst = path.resolve(input.worktreePath, cleaned);
    if (!isWithinRoot(input.projectPath, src) || !isWithinRoot(input.worktreePath, dst)) {
      errors.push(`Blocked path traversal in ${label}: ${rel}`);
      return;
    }
    try {
      const st = fs.lstatSync(src);
      if (st.isSymbolicLink() || !st.isFile()) {
        return;
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      copiedSet.add(dedupeKey);
      copiedFiles.push(cleaned);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return;
      errors.push(`Failed to copy ${cleaned}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // Pure file copying via `.worktreeinclude` executes zero shell code and enforces gitignored-only
  // double-safety + size/count caps, so it can safely run before checking script trust.
  for (const rel of includeScan.files) {
    copySingleRelativeFile(rel, ".worktreeinclude");
  }

  if (!loaded.configSource || (loaded.copyFiles.length === 0 && loaded.commands.length === 0)) {
    const ran = copiedFiles.length > 0;
    if (ran || errors.length > 0) {
      input.onLog?.(
        errors.length > 0 ? "warn" : "info",
        `Worktree .worktreeinclude finished: copied=${copiedFiles.length}, warnings=${errors.length}`,
      );
    }
    return {
      ran,
      configSource: includeScan.present ? ".worktreeinclude" : loaded.configSource,
      copiedFiles,
      commands,
      errors,
    };
  }

  const resolvedProject = path.resolve(input.projectPath);
  const configFullPath = path.resolve(resolvedProject, loaded.configSource);
  const trusted =
    input.allowUntrustedConfig === true ||
    (input.isConfigTrusted
      ? input.isConfigTrusted(resolvedProject, loaded.configSource, configFullPath)
      : isTrustedWorkspaceScript(resolvedProject, loaded.configSource, configFullPath));
  if (!trusted) {
    const sha256 = computeFileSha256(configFullPath) ?? "";
    const msg = `Skipped untrusted worktree setup config (${loaded.configSource}). Explicitly trust this workspace script before running repo-defined setup commands.`;
    input.onLog?.("warn", msg);
    input.onUntrustedSkipped?.({
      projectPath: resolvedProject,
      configSource: loaded.configSource,
      filePath: configFullPath,
      sha256,
    });
    errors.push(msg);
    return {
      ran: copiedFiles.length > 0,
      configSource: loaded.configSource,
      blockedUntrusted: true,
      copiedFiles,
      commands: [],
      errors,
    };
  }

  for (const rel of loaded.copyFiles) {
    copySingleRelativeFile(rel, "copyFiles");
  }

  for (const cmd of loaded.commands) {
    const res = await runSetupCommand(cmd, {
      cwd: input.worktreePath,
      projectPath: input.projectPath,
      branch: input.branch ?? null,
      timeoutMs: loaded.timeoutMs,
    });
    commands.push(res);
    if (!res.ok) {
      const msg = `Worktree setup command failed (${cmd}): ${res.output || `exit=${res.exitCode ?? "timeout"}`}`;
      errors.push(msg);
      input.onLog?.("warn", msg);
      break;
    }
  }

  input.onLog?.(
    errors.length > 0 ? "warn" : "info",
    `Worktree setup (${loaded.configSource}) finished: copied=${copiedFiles.length}, commands=${commands.length}, errors=${errors.length}`,
  );

  return {
    ran: true,
    configSource: loaded.configSource,
    copiedFiles,
    commands,
    errors,
  };
}

/**
 * Executes declarative worktree teardown commands (`teardown` / `teardown-windows` / `teardown-unix`)
 * before a Git worktree is removed or cleaned up. Enforces the same SHA-256 workspace script trust gate.
 */
export async function runWorktreeTeardown(input: {
  projectPath: string;
  worktreePath: string;
  branch?: string | null;
  allowUntrustedConfig?: boolean;
  isConfigTrusted?: (projectPath: string, relPath: string, fullPath: string) => boolean;
  onLog?: (level: "info" | "warn", message: string) => void;
}): Promise<WorktreeTeardownResult> {
  const loaded = loadWorktreeSetupConfig(input.projectPath);
  if (!loaded.configSource || loaded.teardownCommands.length === 0) {
    return {
      ran: false,
      configSource: loaded.configSource,
      commands: [],
      errors: [],
    };
  }
  if (!fs.existsSync(input.worktreePath)) {
    return {
      ran: false,
      configSource: loaded.configSource,
      commands: [],
      errors: [],
    };
  }

  const resolvedProject = path.resolve(input.projectPath);
  const configFullPath = path.resolve(resolvedProject, loaded.configSource);
  const trusted =
    input.allowUntrustedConfig === true ||
    (input.isConfigTrusted
      ? input.isConfigTrusted(resolvedProject, loaded.configSource, configFullPath)
      : isTrustedWorkspaceScript(resolvedProject, loaded.configSource, configFullPath));
  if (!trusted) {
    const msg = `Skipped untrusted worktree teardown config (${loaded.configSource}).`;
    input.onLog?.("warn", msg);
    return {
      ran: false,
      configSource: loaded.configSource,
      blockedUntrusted: true,
      commands: [],
      errors: [msg],
    };
  }

  const commands: WorktreeSetupResult["commands"] = [];
  const errors: string[] = [];
  for (const cmd of loaded.teardownCommands) {
    const res = await runSetupCommand(cmd, {
      cwd: input.worktreePath,
      projectPath: input.projectPath,
      branch: input.branch ?? null,
      timeoutMs: loaded.timeoutMs,
    });
    commands.push(res);
    if (!res.ok) {
      const msg = `Worktree teardown command failed (${cmd}): ${res.output || `exit=${res.exitCode ?? "timeout"}`}`;
      errors.push(msg);
      input.onLog?.("warn", msg);
    }
  }

  input.onLog?.(
    errors.length > 0 ? "warn" : "info",
    `Worktree teardown (${loaded.configSource}) finished: commands=${commands.length}, errors=${errors.length}`,
  );
  return {
    ran: true,
    configSource: loaded.configSource,
    commands,
    errors,
  };
}
