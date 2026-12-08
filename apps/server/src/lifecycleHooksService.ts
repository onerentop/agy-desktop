import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type HooksConfigSnapshot,
  type LifecycleHookConfigFile,
  LifecycleHookConfigFileSchema,
  type LifecycleHookEvent,
  type LifecycleHookRuleConfig,
  type LifecycleHookTemplate,
} from "@agy-desktop/shared";
import { killProcessTree } from "./processTree.ts";
import {
  computeFileSha256,
  isTrustedWorkspaceScript,
  revokeWorkspaceScriptTrust,
  trustWorkspaceScript,
} from "./workspaceTrustService.ts";

export type { LifecycleHookConfigFile, LifecycleHookEvent };

export type LifecycleHookRule = LifecycleHookRuleConfig;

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

let configuredGlobalHooksDir: string | null = null;

export const DEFAULT_LIFECYCLE_HOOK_TEMPLATES: LifecycleHookTemplate[] = [
  {
    id: "tpl-pre-block-secret-commit",
    name: "PreToolUse · 敏感凭据扫描守卫",
    description: "在执行 git commit / push 前检查暂存区是否包含敏感文件（fail-closed）",
    rule: {
      id: "guard-secret-push",
      event: "PreToolUse",
      matcher: "execute.*git\\s+(commit|push)",
      command:
        "node -e \"const d=JSON.parse(require('fs').readFileSync(0,'utf8')); if(/\\.env|id_rsa|\\.pem/i.test(JSON.stringify(d.rawInput||{}))){console.error('Blocked sensitive file reference');process.exit(2);}\"",
      timeoutMs: 5000,
      enabled: true,
      failClosed: true,
    },
  },
  {
    id: "tpl-post-format-check",
    name: "PostToolUse · 编辑后自动校验",
    description: "文件修改完成后记录变更路径，可替换为项目 lint/format 脚本",
    rule: {
      id: "post-edit-log",
      event: "PostToolUse",
      matcher: "^(edit|write)",
      command:
        "node -e \"const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log('Modified:', (d.changedPaths||[]).join(', '));\"",
      timeoutMs: 10000,
      enabled: true,
    },
  },
  {
    id: "tpl-stop-summary",
    name: "Stop · 回合完成审计通知",
    description: "智能体单轮执行结束后触发的收尾钩子",
    rule: {
      id: "turn-stop-hook",
      event: "Stop",
      command:
        "node -e \"const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log('Turn ended:', d.status || 'done');\"",
      timeoutMs: 5000,
      enabled: true,
    },
  },
];

export function configureGlobalHooksDir(userDataDir: string | null): void {
  configuredGlobalHooksDir = userDataDir?.trim() ? path.resolve(userDataDir) : null;
}

export function resolveGlobalHooksPath(userDataDir?: string | null): string | null {
  const dir = userDataDir?.trim() ? path.resolve(userDataDir) : configuredGlobalHooksDir;
  if (dir) {
    return path.join(dir, "hooks.json");
  }
  return null;
}

function isRealPathInsideRoot(rootReal: string, targetReal: string): boolean {
  const rel = path.relative(rootReal, targetReal);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Strictly validates that a target path (composed of fixed relative segments under `baseDir`)
 * cannot escape `baseDir` via `..`, drive switching, or symlinks (fail-closed).
 */
export function resolveSafeHooksPathWithinRoot(
  baseDir: string,
  relSegments: string[],
  options?: { createBaseIfMissing?: boolean },
): { rootReal: string; targetPath: string } {
  const trimmedBase = baseDir?.trim();
  if (!trimmedBase) {
    throw new Error("Base directory is required for hooks path resolution.");
  }
  const absBase = path.resolve(trimmedBase);
  if (options?.createBaseIfMissing && !fs.existsSync(absBase)) {
    fs.mkdirSync(absBase, { recursive: true });
  }
  let baseStat: fs.Stats;
  try {
    baseStat = fs.lstatSync(absBase);
  } catch {
    throw new Error(`Base directory does not exist: ${absBase}`);
  }
  if (!baseStat.isDirectory()) {
    throw new Error(`Base path is not a directory: ${absBase}`);
  }
  const rootReal = fs.realpathSync(absBase);

  let cur = rootReal;
  for (const seg of relSegments) {
    if (
      !seg ||
      seg === "." ||
      seg === ".." ||
      seg.includes("/") ||
      seg.includes("\\") ||
      seg.includes("\0")
    ) {
      throw new Error(`Invalid relative hooks path segment: ${seg}`);
    }
    const next = path.join(cur, seg);
    if (!isRealPathInsideRoot(rootReal, next)) {
      throw new Error(`Hooks path escapes allowed root: ${next}`);
    }
    let st: fs.Stats | null = null;
    try {
      st = fs.lstatSync(next);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        throw err;
      }
    }
    if (st) {
      if (st.isSymbolicLink()) {
        throw new Error(`Symlinks are forbidden in hooks configuration path: ${next}`);
      }
      const nextReal = fs.realpathSync(next);
      if (!isRealPathInsideRoot(rootReal, nextReal)) {
        throw new Error(`Resolved hooks path escapes allowed root: ${nextReal}`);
      }
      cur = nextReal;
    } else {
      cur = next;
    }
  }
  return { rootReal, targetPath: cur };
}

function assertProjectRootAllowed(
  projectPath: string,
  allowedProjectRoots?: string[] | null,
): string {
  const trimmed = projectPath?.trim();
  if (!trimmed) {
    throw new Error("Project path is required for project-scoped hooks.");
  }
  const resolved = path.resolve(trimmed);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`Project directory does not exist: ${resolved}`);
  }
  const projReal = fs.realpathSync(resolved);
  if (allowedProjectRoots != null) {
    let matched = false;
    for (const root of allowedProjectRoots) {
      if (!root?.trim()) continue;
      try {
        const rootReal = fs.realpathSync(path.resolve(root));
        if (isRealPathInsideRoot(rootReal, projReal)) {
          matched = true;
          break;
        }
      } catch {
        // ignore missing roots
      }
    }
    if (!matched) {
      throw new Error(`Project path is outside registered workspace roots: ${projReal}`);
    }
  }
  return projReal;
}

const MAX_HOOK_MATCHER_LENGTH = 200;
const MAX_HOOK_MATCH_TARGET_LENGTH = 1024;
const MAX_HOOK_QUANTIFIERS = 8;
const MAX_HOOK_REPEAT_BOUND = 32;

/**
 * Rejects overly long regexes, lookarounds, nested quantifiers, quantified alternations,
 * excessive quantifier counts, large bounded repeats, and backreferences to guard against
 * catastrophic backtracking (ReDoS) in the main process.
 */
export function isSafeHookMatcherRegex(matcher: string): { ok: boolean; reason?: string } {
  if (matcher.length > MAX_HOOK_MATCHER_LENGTH) {
    return { ok: false, reason: `matcher exceeds ${MAX_HOOK_MATCHER_LENGTH} characters` };
  }
  // Reject backreferences like \1..\9 which can trigger exponential backtracking
  if (/(^|[^\\])(?:\\\\)*\\[1-9]/.test(matcher)) {
    return { ok: false, reason: "backreferences are forbidden in hook matcher regex" };
  }
  // Reject lookahead / lookbehind assertions
  if (/(^|[^\\])(?:\\\\)*\(\?(?:=|!|<=|<!)/.test(matcher)) {
    return { ok: false, reason: "lookaround assertions are forbidden in hook matcher regex" };
  }
  // Reject adjacent unbounded wildcards (e.g. `.*.*`, `.+.+`)
  if (/\.[*+]\??\.[*+]/.test(matcher)) {
    return { ok: false, reason: "adjacent unbounded wildcards are forbidden (ReDoS guard)" };
  }

  // Scan parenthesized groups to detect nested quantifiers, quantified alternations, and quantifier budget
  const groupState: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = [];
  let inCharClass = false;
  let totalQuantifiers = 0;

  for (let i = 0; i < matcher.length; i += 1) {
    const ch = matcher[i]!;
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      groupState.push({ hasQuantifier: false, hasAlternation: false });
      continue;
    }
    if (ch === "|") {
      if (groupState.length > 0) {
        groupState[groupState.length - 1]!.hasAlternation = true;
      }
      continue;
    }
    if (ch === ")") {
      const inner = groupState.pop() ?? { hasQuantifier: false, hasAlternation: false };
      const next = matcher[i + 1];
      const groupQuantified = next === "+" || next === "*" || next === "?" || next === "{";
      const groupMultiQuantified = next === "+" || next === "*" || next === "{";
      if (inner.hasQuantifier && groupQuantified) {
        return {
          ok: false,
          reason: "nested quantifiers are forbidden in hook matcher regex (ReDoS guard)",
        };
      }
      if (inner.hasAlternation && groupMultiQuantified) {
        return {
          ok: false,
          reason: "quantified alternation groups are forbidden in hook matcher regex (ReDoS guard)",
        };
      }
      if ((inner.hasQuantifier || groupQuantified) && groupState.length > 0) {
        groupState[groupState.length - 1]!.hasQuantifier = true;
      }
      continue;
    }
    if (ch === "{") {
      const closeIdx = matcher.indexOf("}", i + 1);
      if (closeIdx !== -1) {
        const spec = matcher.slice(i + 1, closeIdx);
        const repeatMatch = /^(\d+)(?:,(\d*))?$/.exec(spec);
        if (repeatMatch) {
          const minN = Number.parseInt(repeatMatch[1]!, 10);
          const maxRaw = repeatMatch[2];
          const maxN = maxRaw ? Number.parseInt(maxRaw, 10) : minN;
          if (minN > MAX_HOOK_REPEAT_BOUND || maxN > MAX_HOOK_REPEAT_BOUND) {
            return {
              ok: false,
              reason: `repeat quantifier exceeds maximum bound of ${MAX_HOOK_REPEAT_BOUND}`,
            };
          }
          totalQuantifiers += 1;
          if (totalQuantifiers > MAX_HOOK_QUANTIFIERS) {
            return {
              ok: false,
              reason: `matcher exceeds maximum of ${MAX_HOOK_QUANTIFIERS} quantifiers`,
            };
          }
          if (groupState.length > 0) {
            groupState[groupState.length - 1]!.hasQuantifier = true;
          }
          i = closeIdx;
          continue;
        }
      }
    }
    if (ch === "+" || ch === "*") {
      totalQuantifiers += 1;
      if (totalQuantifiers > MAX_HOOK_QUANTIFIERS) {
        return {
          ok: false,
          reason: `matcher exceeds maximum of ${MAX_HOOK_QUANTIFIERS} quantifiers`,
        };
      }
      if (groupState.length > 0) {
        groupState[groupState.length - 1]!.hasQuantifier = true;
      }
    }
  }

  try {
    new RegExp(matcher, "i");
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

export function validateLifecycleHookConfig(raw: unknown): LifecycleHookConfigFile {
  const parsed = LifecycleHookConfigFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const loc = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
    throw new Error(`Invalid hooks.json schema: ${loc}${issue?.message ?? parsed.error.message}`);
  }
  const normalizedHooks: LifecycleHookRule[] = [];
  for (const item of parsed.data.hooks) {
    const matcher = item.matcher?.trim();
    if (matcher) {
      const safety = isSafeHookMatcherRegex(matcher);
      if (!safety.ok) {
        throw new Error(`Invalid hook matcher regex '${matcher}': ${safety.reason ?? "unsafe"}`);
      }
    }
    const clean: LifecycleHookRule = {
      ...(item.id?.trim() ? { id: item.id.trim() } : {}),
      event: item.event,
      ...(matcher ? { matcher } : {}),
      command: item.command.trim(),
      ...(typeof item.timeoutMs === "number" ? { timeoutMs: item.timeoutMs } : {}),
      ...(item.enabled !== undefined ? { enabled: item.enabled } : {}),
      ...(item.failClosed === true ? { failClosed: true } : {}),
    };
    normalizedHooks.push(clean);
  }
  return { hooks: normalizedHooks };
}

function readHooksFromJsonFile(filePath: string, includeDisabled = false): LifecycleHookRule[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const lstat = fs.lstatSync(filePath);
    if (lstat.isSymbolicLink() || !lstat.isFile()) return [];
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as LifecycleHookConfigFile | LifecycleHookRule[];
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.hooks) ? parsed.hooks : [];
    const valid: LifecycleHookRule[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      if (!includeDisabled && item.enabled === false) continue;
      if (item.event !== "PreToolUse" && item.event !== "PostToolUse" && item.event !== "Stop") {
        continue;
      }
      if (typeof item.command !== "string" || !item.command.trim()) continue;
      valid.push({
        id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : undefined,
        event: item.event,
        matcher:
          typeof item.matcher === "string" && item.matcher.trim() ? item.matcher.trim() : undefined,
        command: item.command.trim(),
        timeoutMs:
          typeof item.timeoutMs === "number" && Number.isFinite(item.timeoutMs)
            ? Math.max(500, Math.min(MAX_HOOK_TIMEOUT_MS, Math.round(item.timeoutMs)))
            : DEFAULT_HOOK_TIMEOUT_MS,
        enabled: item.enabled !== false,
        failClosed: item.failClosed === true ? true : undefined,
      });
    }
    return valid;
  } catch {
    return [];
  }
}

export function getLifecycleHooksSnapshot(options: {
  userDataDir: string;
  projectPath?: string | null;
  allowedProjectRoots?: string[] | null;
  trustStorePath?: string | null;
}): HooksConfigSnapshot {
  const { targetPath: globalPath } = resolveSafeHooksPathWithinRoot(
    options.userDataDir,
    ["hooks.json"],
    { createBaseIfMissing: true },
  );
  const globalExists = fs.existsSync(globalPath) && fs.lstatSync(globalPath).isFile();
  const globalHooks = globalExists ? readHooksFromJsonFile(globalPath, true) : [];

  let projectPath: string | null = null;
  let projectHooksPath: string | null = null;
  let projectExists = false;
  let projectTrusted = false;
  let projectSha256: string | null = null;
  let projectHooks: LifecycleHookRule[] = [];

  if (options.projectPath?.trim()) {
    const projReal = assertProjectRootAllowed(options.projectPath, options.allowedProjectRoots);
    projectPath = projReal;
    const resolved = resolveSafeHooksPathWithinRoot(projReal, [".agy", "hooks.json"]);
    projectHooksPath = resolved.targetPath;
    if (fs.existsSync(projectHooksPath)) {
      const st = fs.lstatSync(projectHooksPath);
      if (st.isFile() && !st.isSymbolicLink()) {
        projectExists = true;
        projectHooks = readHooksFromJsonFile(projectHooksPath, true);
        projectSha256 = computeFileSha256(projectHooksPath);
        projectTrusted = isTrustedWorkspaceScript(
          projReal,
          ".agy/hooks.json",
          projectHooksPath,
          options.trustStorePath,
        );
      }
    }
  }

  return {
    globalPath,
    globalExists,
    globalConfig: { hooks: globalHooks },
    projectPath,
    projectHooksPath,
    projectExists,
    projectTrusted,
    projectSha256,
    projectConfig: { hooks: projectHooks },
    templates: DEFAULT_LIFECYCLE_HOOK_TEMPLATES,
  };
}

export function saveLifecycleHookConfig(options: {
  scope: "global" | "project";
  userDataDir: string;
  projectPath?: string | null;
  config: unknown;
  allowedProjectRoots?: string[] | null;
  trustStorePath?: string | null;
}): HooksConfigSnapshot {
  const validated = validateLifecycleHookConfig(options.config);

  if (options.scope === "global") {
    const { targetPath } = resolveSafeHooksPathWithinRoot(options.userDataDir, ["hooks.json"], {
      createBaseIfMissing: true,
    });
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  } else if (options.scope === "project") {
    if (!options.projectPath?.trim()) {
      throw new Error("projectPath is required when saving project-scoped hooks.");
    }
    const projReal = assertProjectRootAllowed(options.projectPath, options.allowedProjectRoots);
    const { targetPath } = resolveSafeHooksPathWithinRoot(projReal, [".agy", "hooks.json"]);
    const agyDir = path.dirname(targetPath);
    if (!fs.existsSync(agyDir)) {
      fs.mkdirSync(agyDir, { recursive: true });
    }
    // Re-verify after ensuring directory exists to eliminate TOCTOU symlink issues
    resolveSafeHooksPathWithinRoot(projReal, [".agy", "hooks.json"]);
    fs.writeFileSync(targetPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  } else {
    throw new Error(`Unsupported hooks scope: ${String(options.scope)}`);
  }

  return getLifecycleHooksSnapshot({
    userDataDir: options.userDataDir,
    projectPath: options.projectPath,
    allowedProjectRoots: options.allowedProjectRoots,
    trustStorePath: options.trustStorePath,
  });
}

export function trustProjectLifecycleHooks(options: {
  userDataDir: string;
  projectPath: string;
  allowedProjectRoots?: string[] | null;
  trustStorePath?: string | null;
}): { snapshot: HooksConfigSnapshot; sha256: string } {
  const projReal = assertProjectRootAllowed(options.projectPath, options.allowedProjectRoots);
  const { targetPath } = resolveSafeHooksPathWithinRoot(projReal, [".agy", "hooks.json"]);
  if (!fs.existsSync(targetPath) || fs.lstatSync(targetPath).isSymbolicLink()) {
    throw new Error(`Project hooks file not found: ${targetPath}`);
  }
  const entry = trustWorkspaceScript(
    projReal,
    ".agy/hooks.json",
    targetPath,
    options.trustStorePath,
  );
  const snapshot = getLifecycleHooksSnapshot({
    userDataDir: options.userDataDir,
    projectPath: projReal,
    allowedProjectRoots: options.allowedProjectRoots,
    trustStorePath: options.trustStorePath,
  });
  return { snapshot, sha256: entry.sha256 };
}

export function revokeProjectLifecycleHooksTrust(options: {
  userDataDir: string;
  projectPath: string;
  allowedProjectRoots?: string[] | null;
  trustStorePath?: string | null;
}): HooksConfigSnapshot {
  const projReal = assertProjectRootAllowed(options.projectPath, options.allowedProjectRoots);
  revokeWorkspaceScriptTrust(projReal, ".agy/hooks.json", options.trustStorePath);
  return getLifecycleHooksSnapshot({
    userDataDir: options.userDataDir,
    projectPath: projReal,
    allowedProjectRoots: options.allowedProjectRoots,
    trustStorePath: options.trustStorePath,
  });
}

/**
 * Loads deterministic lifecycle hook rules from:
 * 1. Global `<userDataDir>/hooks.json` (never silently executes `~/.agents/hooks.json` unless explicitly authorized)
 * 2. Project `<projectPath>/.agy/hooks.json` (ONLY when explicitly trusted by canonical realpath + SHA-256)
 */
export function loadLifecycleHooks(
  projectPath: string | null | undefined,
  options?: {
    globalHooksPath?: string;
    allowLegacyHomeHooks?: boolean;
    allowUntrustedProjectHooks?: boolean;
    isProjectHooksTrusted?: (projectPath: string, filePath: string) => boolean;
    onUntrustedSkipped?: (info: { projectPath: string; filePath: string; sha256: string }) => void;
  },
): LifecycleHookRule[] {
  const rules: LifecycleHookRule[] = [];
  if (options?.globalHooksPath) {
    rules.push(...readHooksFromJsonFile(options.globalHooksPath));
  } else {
    const primaryGlobal = resolveGlobalHooksPath();
    if (primaryGlobal) {
      rules.push(...readHooksFromJsonFile(primaryGlobal));
    }
    if (options?.allowLegacyHomeHooks === true) {
      const legacyGlobal = path.join(os.homedir(), ".agents", "hooks.json");
      if (!primaryGlobal || path.resolve(primaryGlobal) !== path.resolve(legacyGlobal)) {
        const seen = new Set(rules.map((r) => `${r.event}::${r.matcher ?? ""}::${r.command}`));
        for (const r of readHooksFromJsonFile(legacyGlobal)) {
          const key = `${r.event}::${r.matcher ?? ""}::${r.command}`;
          if (!seen.has(key)) {
            rules.push(r);
            seen.add(key);
          }
        }
      }
    }
  }
  if (projectPath?.trim()) {
    const resolvedProject = path.resolve(projectPath);
    let projReal: string | null = null;
    let projPath: string | null = null;
    try {
      const resolvedHooks = resolveSafeHooksPathWithinRoot(resolvedProject, [".agy", "hooks.json"]);
      projReal = resolvedHooks.rootReal;
      projPath = resolvedHooks.targetPath;
    } catch {
      projReal = null;
      projPath = null;
    }
    if (projReal && projPath && fs.existsSync(projPath) && fs.lstatSync(projPath).isFile()) {
      const trusted =
        options?.allowUntrustedProjectHooks === true ||
        (options?.isProjectHooksTrusted
          ? options.isProjectHooksTrusted(projReal, projPath)
          : isTrustedWorkspaceScript(projReal, ".agy/hooks.json", projPath));
      if (trusted) {
        rules.push(...readHooksFromJsonFile(projPath));
      } else {
        const sha256 = computeFileSha256(projPath) ?? "";
        options?.onUntrustedSkipped?.({
          projectPath: projReal,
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
  const rawMatcher = rule.matcher?.trim();
  if (!rawMatcher) return true;
  if (payload.event === "Stop") return true;
  const target = `${payload.toolKind ?? ""} ${payload.toolTitle ?? ""}`
    .trim()
    .slice(0, MAX_HOOK_MATCH_TARGET_LENGTH);
  const safety = isSafeHookMatcherRegex(rawMatcher);
  if (!safety.ok) {
    return target
      .toLowerCase()
      .includes(rawMatcher.slice(0, MAX_HOOK_MATCHER_LENGTH).toLowerCase());
  }
  try {
    const rx = new RegExp(rawMatcher, "i");
    return rx.test(target);
  } catch {
    return target.toLowerCase().includes(rawMatcher.toLowerCase());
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
