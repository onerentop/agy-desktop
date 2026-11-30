import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isWithinRoot } from "./previewView.ts";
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
  timeoutMs?: number;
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
      const timeoutMs =
        typeof parsed.timeoutMs === "number" && Number.isFinite(parsed.timeoutMs)
          ? Math.max(2_000, Math.min(MAX_CMD_TIMEOUT_MS, Math.round(parsed.timeoutMs)))
          : DEFAULT_CMD_TIMEOUT_MS;

      return {
        configSource: path.relative(projectPath, filePath).replace(/\\/g, "/"),
        copyFiles,
        commands,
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
  if (!loaded.configSource || (loaded.copyFiles.length === 0 && loaded.commands.length === 0)) {
    return {
      ran: false,
      configSource: loaded.configSource,
      copiedFiles: [],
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
    const sha256 = computeFileSha256(configFullPath) ?? "";
    const msg = `Skipped untrusted worktree setup config (${loaded.configSource}). Explicitly trust this workspace script before running repo-defined setup commands.`;
    input.onLog?.("warn", msg);
    input.onUntrustedSkipped?.({
      projectPath: resolvedProject,
      configSource: loaded.configSource,
      filePath: configFullPath,
      sha256,
    });
    return {
      ran: false,
      configSource: loaded.configSource,
      blockedUntrusted: true,
      copiedFiles: [],
      commands: [],
      errors: [msg],
    };
  }

  const copiedFiles: string[] = [];
  const commands: WorktreeSetupResult["commands"] = [];
  const errors: string[] = [];

  for (const rel of loaded.copyFiles) {
    const cleaned = rel.trim().replace(/^[\\/]+/, "");
    if (!cleaned || path.isAbsolute(rel)) {
      errors.push(`Skipped invalid copyFiles entry: ${rel}`);
      continue;
    }
    const src = path.resolve(input.projectPath, cleaned);
    const dst = path.resolve(input.worktreePath, cleaned);
    if (!isWithinRoot(input.projectPath, src) || !isWithinRoot(input.worktreePath, dst)) {
      errors.push(`Blocked path traversal in copyFiles: ${rel}`);
      continue;
    }
    try {
      if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
        continue;
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      copiedFiles.push(cleaned);
    } catch (err) {
      errors.push(`Failed to copy ${cleaned}: ${err instanceof Error ? err.message : String(err)}`);
    }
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
