import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { killProcessTree } from "./processTree.ts";
import { computeFileSha256, isTrustedWorkspaceScript } from "./workspaceTrustService.ts";

export type LifecycleHookEvent = "PreToolUse" | "PostToolUse" | "Stop";

export interface LifecycleHookRule {
  id?: string;
  event: LifecycleHookEvent;
  /** Optional regex matched against `${toolKind} ${toolTitle}` for PreToolUse / PostToolUse */
  matcher?: string;
  command: string;
  timeoutMs?: number;
  enabled?: boolean;
  /** When true on a PreToolUse hook, timeouts or any non-zero/null exit code block execution. */
  failClosed?: boolean;
}

export interface LifecycleHookConfigFile {
  hooks?: LifecycleHookRule[];
}

export interface LifecycleHookPayload {
  event: LifecycleHookEvent;
  sessionId: string;
  projectPath: string | null;
  toolKind?: string;
  toolTitle?: string;
  rawInput?: Record<string, unknown>;
  changedPaths?: string[];
  status?: string;
  stopReason?: string;
}

export interface LifecycleHookRunResult {
  blocked: boolean;
  reason?: string;
  executed: Array<{
    command: string;
    exitCode: number | null;
    timedOut: boolean;
    stdout: string;
    stderr: string;
  }>;
}

const DEFAULT_HOOK_TIMEOUT_MS = 15_000;
const MAX_HOOK_TIMEOUT_MS = 60_000;
const MAX_HOOK_OUTPUT_BYTES = 16 * 1024;

function readHooksFromJsonFile(filePath: string): LifecycleHookRule[] {
  try {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return [];
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as LifecycleHookConfigFile | LifecycleHookRule[];
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.hooks) ? parsed.hooks : [];
    const valid: LifecycleHookRule[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      if (item.enabled === false) continue;
      if (item.event !== "PreToolUse" && item.event !== "PostToolUse" && item.event !== "Stop") {
        continue;
      }
      if (typeof item.command !== "string" || !item.command.trim()) continue;
      valid.push({
        id: typeof item.id === "string" ? item.id : undefined,
        event: item.event,
        matcher: typeof item.matcher === "string" ? item.matcher : undefined,
        command: item.command.trim(),
        timeoutMs:
          typeof item.timeoutMs === "number" && Number.isFinite(item.timeoutMs)
            ? Math.max(500, Math.min(MAX_HOOK_TIMEOUT_MS, Math.round(item.timeoutMs)))
            : DEFAULT_HOOK_TIMEOUT_MS,
        enabled: true,
        failClosed: item.failClosed === true ? true : undefined,
      });
    }
    return valid;
  } catch {
    return [];
  }
}

/**
 * Loads deterministic lifecycle hook rules from:
 * 1. Global `~/.agents/hooks.json` (always trusted as user-owned config)
 * 2. Project `<projectPath>/.agy/hooks.json` (ONLY when explicitly trusted by workspace path + SHA-256)
 */
export function loadLifecycleHooks(
  projectPath: string | null | undefined,
  options?: {
    globalHooksPath?: string;
    allowUntrustedProjectHooks?: boolean;
    isProjectHooksTrusted?: (projectPath: string, filePath: string) => boolean;
    onUntrustedSkipped?: (info: { projectPath: string; filePath: string; sha256: string }) => void;
  },
): LifecycleHookRule[] {
  const globalPath = options?.globalHooksPath ?? path.join(os.homedir(), ".agents", "hooks.json");
  const rules: LifecycleHookRule[] = [...readHooksFromJsonFile(globalPath)];
  if (projectPath?.trim()) {
    const resolvedProject = path.resolve(projectPath);
    const projPath = path.join(resolvedProject, ".agy", "hooks.json");
    if (fs.existsSync(projPath) && fs.statSync(projPath).isFile()) {
      const trusted =
        options?.allowUntrustedProjectHooks === true ||
        (options?.isProjectHooksTrusted
          ? options.isProjectHooksTrusted(resolvedProject, projPath)
          : isTrustedWorkspaceScript(resolvedProject, ".agy/hooks.json", projPath));
      if (trusted) {
        rules.push(...readHooksFromJsonFile(projPath));
      } else {
        const sha256 = computeFileSha256(projPath) ?? "";
        options?.onUntrustedSkipped?.({
          projectPath: resolvedProject,
          filePath: projPath,
          sha256,
        });
      }
    }
  }
  return rules;
}

export function doesHookMatch(rule: LifecycleHookRule, payload: LifecycleHookPayload): boolean {
  if (rule.event !== payload.event) return false;
  if (!rule.matcher?.trim()) return true;
  if (payload.event === "Stop") return true;
  const target = `${payload.toolKind ?? ""} ${payload.toolTitle ?? ""}`.trim();
  try {
    const rx = new RegExp(rule.matcher, "i");
    return rx.test(target);
  } catch {
    return target.toLowerCase().includes(rule.matcher.toLowerCase());
  }
}

function runSingleHookCommand(
  rule: LifecycleHookRule,
  payload: LifecycleHookPayload,
): Promise<{
  command: string;
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
}> {
  return new Promise((resolve) => {
    const cwd =
      payload.projectPath && fs.existsSync(payload.projectPath)
        ? payload.projectPath
        : process.cwd();
    const timeoutMs = rule.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS;
    const child = spawn(rule.command, {
      cwd,
      shell: true,
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        AGY_HOOK_EVENT: payload.event,
        AGY_SESSION_ID: payload.sessionId,
        ...(payload.projectPath ? { AGY_PROJECT_PATH: payload.projectPath } : {}),
      },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        command: rule.command,
        exitCode,
        timedOut,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      void killProcessTree(child).finally(() => finish(null));
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_HOOK_OUTPUT_BYTES) {
        stdout += chunk.toString("utf8").slice(0, MAX_HOOK_OUTPUT_BYTES - stdout.length);
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_HOOK_OUTPUT_BYTES) {
        stderr += chunk.toString("utf8").slice(0, MAX_HOOK_OUTPUT_BYTES - stderr.length);
      }
    });

    child.on("error", (err) => {
      if (timedOut) return;
      stderr = stderr || err.message;
      finish(1);
    });
    child.on("close", (code) => {
      if (timedOut) return;
      finish(code);
    });

    try {
      child.stdin?.end(JSON.stringify(payload));
    } catch {
      // ignore closed stdin
    }
  });
}

/**
 * Executes matching deterministic lifecycle hooks sequentially (Claude Code hook semantics):
 * - Passes structured JSON payload via stdin
 * - Exit code `0` => pass
 * - Exit code `2` => hard block (`PreToolUse` denies tool execution and feeds stderr back as reason)
 * - Any other non-zero exit code / timeout => logged warning without blocking execution
 */
export async function runLifecycleHooks(
  payload: LifecycleHookPayload,
  options?: {
    rules?: LifecycleHookRule[];
    globalHooksPath?: string;
    allowUntrustedProjectHooks?: boolean;
    isProjectHooksTrusted?: (projectPath: string, filePath: string) => boolean;
    onUntrustedSkipped?: (info: { projectPath: string; filePath: string; sha256: string }) => void;
    onLog?: (level: "info" | "warn", message: string) => void;
  },
): Promise<LifecycleHookRunResult> {
  const allRules =
    options?.rules ??
    loadLifecycleHooks(payload.projectPath, {
      globalHooksPath: options?.globalHooksPath,
      allowUntrustedProjectHooks: options?.allowUntrustedProjectHooks,
      isProjectHooksTrusted: options?.isProjectHooksTrusted,
      onUntrustedSkipped: options?.onUntrustedSkipped,
    });
  const matched = allRules.filter((r) => doesHookMatch(r, payload));
  if (matched.length === 0) {
    return { blocked: false, executed: [] };
  }

  const executed: LifecycleHookRunResult["executed"] = [];
  for (const rule of matched) {
    const result = await runSingleHookCommand(rule, payload);
    executed.push(result);
    if (result.exitCode === 2) {
      const reason =
        result.stderr ||
        result.stdout ||
        `Blocked by ${payload.event} hook (${rule.id ?? rule.command})`;
      options?.onLog?.("warn", `[Hook:${payload.event}] blocked: ${reason}`);
      return {
        blocked: true,
        reason,
        executed,
      };
    }
    if (result.timedOut || result.exitCode !== 0) {
      if (payload.event === "PreToolUse" && rule.failClosed === true) {
        const reason = result.timedOut
          ? `Blocked by fail-closed PreToolUse hook timeout (${rule.id ?? rule.command})`
          : result.stderr ||
            result.stdout ||
            `Blocked by fail-closed PreToolUse hook error (exit=${result.exitCode ?? "signal"}, ${rule.id ?? rule.command})`;
        options?.onLog?.("warn", `[Hook:${payload.event}] fail-closed block: ${reason}`);
        return {
          blocked: true,
          reason,
          executed,
        };
      }
      options?.onLog?.(
        "warn",
        `[Hook:${payload.event}] non-fatal exit=${result.exitCode ?? "timeout"}: ${result.stderr || rule.command}`,
      );
    }
  }
  return { blocked: false, executed };
}
