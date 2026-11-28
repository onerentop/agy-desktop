import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type LifecycleHookEvent = "PreToolUse" | "PostToolUse" | "Stop";

export interface LifecycleHookRule {
  id?: string;
  event: LifecycleHookEvent;
  /** Optional regex matched against `${toolKind} ${toolTitle}` for PreToolUse / PostToolUse */
  matcher?: string;
  command: string;
  timeoutMs?: number;
  enabled?: boolean;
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
      });
    }
    return valid;
  } catch {
    return [];
  }
}

/**
 * Loads deterministic lifecycle hook rules from:
 * 1. Global `~/.agents/hooks.json`
 * 2. Project `<projectPath>/.agy/hooks.json`
 */
export function loadLifecycleHooks(
  projectPath: string | null | undefined,
  options?: { globalHooksPath?: string },
): LifecycleHookRule[] {
  const globalPath = options?.globalHooksPath ?? path.join(os.homedir(), ".agents", "hooks.json");
  const rules: LifecycleHookRule[] = [...readHooksFromJsonFile(globalPath)];
  if (projectPath?.trim()) {
    const projPath = path.join(path.resolve(projectPath), ".agy", "hooks.json");
    rules.push(...readHooksFromJsonFile(projPath));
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
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish(null);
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
      stderr = stderr || err.message;
      finish(1);
    });
    child.on("close", (code) => {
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
    onLog?: (level: "info" | "warn", message: string) => void;
  },
): Promise<LifecycleHookRunResult> {
  const allRules =
    options?.rules ??
    loadLifecycleHooks(payload.projectPath, { globalHooksPath: options?.globalHooksPath });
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
    if (result.timedOut || (result.exitCode !== null && result.exitCode !== 0)) {
      options?.onLog?.(
        "warn",
        `[Hook:${payload.event}] non-fatal exit=${result.exitCode ?? "timeout"}: ${result.stderr || rule.command}`,
      );
    }
  }
  return { blocked: false, executed };
}
