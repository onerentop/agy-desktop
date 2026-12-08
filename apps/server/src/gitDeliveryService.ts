import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type {
  GitCreatePrResult,
  GitPrInfo,
  GitPrStatusResult,
  PrCheckRollupItem,
  PrReviewCommentItem,
  WorkspaceCheckDescriptor,
  WorkspaceCheckRunItem,
  WorkspaceCheckRunner,
  WorkspaceChecksRunResult,
} from "@agy-desktop/shared";
import { killProcessTree } from "./processTree.ts";

const MAX_CHECK_OUTPUT_BYTES = 16 * 1024;
const DEFAULT_CHECK_TIMEOUT_MS = 120_000;
const GH_AUTH_TIMEOUT_MS = 5_000;
const GH_VIEW_TIMEOUT_MS = 15_000;
const GH_CREATE_TIMEOUT_MS = 30_000;

const WHITELISTED_PACKAGE_SCRIPTS: ReadonlyArray<{
  scriptName: string;
  id: string;
  label: string;
}> = [
  { scriptName: "typecheck", id: "script:typecheck", label: "Typecheck" },
  { scriptName: "lint", id: "script:lint", label: "Lint" },
  { scriptName: "test", id: "script:test", label: "Test" },
  { scriptName: "build", id: "script:build", label: "Build" },
];

interface InternalCheckSpec extends WorkspaceCheckDescriptor {
  args: string[];
}

function isRealPathWithinRoot(rootReal: string, targetReal: string): boolean {
  const rel = path.relative(rootReal, targetReal);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Validates that `projectPath` is an existing directory and (when `allowedProjectRoots`
 * is provided) falls strictly within one of the registered workspace roots.
 */
export function assertAllowedWorkspaceRoot(
  projectPath: string,
  allowedProjectRoots?: string[] | null,
): string {
  const trimmed = projectPath?.trim();
  if (!trimmed) {
    throw new Error("Project path is required.");
  }
  const abs = path.resolve(trimmed);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    throw new Error(`Project directory does not exist: ${abs}`);
  }
  const projReal = fs.realpathSync(abs);
  if (allowedProjectRoots != null) {
    let allowed = false;
    for (const root of allowedProjectRoots) {
      if (!root?.trim()) continue;
      try {
        const rootReal = fs.realpathSync(path.resolve(root));
        if (isRealPathWithinRoot(rootReal, projReal)) {
          allowed = true;
          break;
        }
      } catch {
        // ignore missing roots
      }
    }
    if (!allowed) {
      throw new Error(`Project path is outside registered workspace roots: ${projReal}`);
    }
  }
  return projReal;
}

export function validateGitBranchNameStrict(raw: string): string {
  const name = raw.trim();
  if (!name || name.length > 200) {
    throw new Error("Invalid git branch name: must be 1..200 characters.");
  }
  if (
    name.startsWith("-") ||
    name.startsWith(".") ||
    name.startsWith("/") ||
    name.endsWith("/") ||
    name.endsWith(".") ||
    name.endsWith(".lock") ||
    name === "@" ||
    name.includes("..") ||
    name.includes("//") ||
    name.includes("@{") ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional control character rejection
    /[\s\x00-\x1f\x7f~^:?*[\\]/.test(name)
  ) {
    throw new Error(`Invalid git branch name: ${name}`);
  }
  for (const seg of name.split("/")) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith(".") || seg.endsWith(".lock")) {
      throw new Error(`Invalid git branch name segment: ${name}`);
    }
  }
  return name;
}

export function isSafeExternalPrUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: reject control characters in URLs
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function stripRemoteUrlCredentials(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      parsed.username = "";
      parsed.password = "";
      return parsed.toString().replace(/\/$/, "");
    }
  } catch {
    // fall through for scp-like git@host:org/repo.git
  }
  return trimmed;
}

/**
 * Derives a safe `https://` compare/MR creation URL from a git remote origin URL
 * (supporting both HTTPS and SSH remotes, stripping any embedded credentials).
 */
export function deriveComparePrUrl(
  originUrl: string | null | undefined,
  branch: string | null | undefined,
  baseBranch?: string | null,
): string | null {
  if (!originUrl?.trim() || !branch?.trim()) return null;
  let safeBranch: string;
  try {
    safeBranch = validateGitBranchNameStrict(branch);
  } catch {
    return null;
  }
  let safeBase: string | null = null;
  if (baseBranch?.trim()) {
    try {
      safeBase = validateGitBranchNameStrict(baseBranch);
    } catch {
      safeBase = null;
    }
  }

  const cleaned = stripRemoteUrlCredentials(originUrl);
  let host = "";
  let repoPath = "";

  // SCP-style SSH: git@github.com:owner/repo.git
  const scpMatch = cleaned.match(/^(?:[^@\s/]+@)?([a-zA-Z0-9.-]+):([^\s]+)$/);
  if (scpMatch && !cleaned.includes("://")) {
    host = (scpMatch[1] ?? "").toLowerCase();
    repoPath = (scpMatch[2] ?? "").replace(/^\/+/, "").replace(/\.git$/i, "");
  } else {
    try {
      const parsed = new URL(cleaned);
      if (
        parsed.protocol !== "https:" &&
        parsed.protocol !== "http:" &&
        parsed.protocol !== "ssh:"
      ) {
        return null;
      }
      host = parsed.hostname.toLowerCase();
      repoPath = parsed.pathname.replace(/^\/+/, "").replace(/\.git$/i, "");
    } catch {
      return null;
    }
  }

  if (!host || !repoPath || repoPath.includes("..")) return null;
  const encodedPath = repoPath
    .split("/")
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join("/");
  if (!encodedPath) return null;

  const encodedBranch = encodeURIComponent(safeBranch);
  if (host === "github.com" || host.endsWith(".github.com")) {
    const compareRef = safeBase
      ? `${encodeURIComponent(safeBase)}...${encodedBranch}`
      : encodedBranch;
    const url = `https://${host}/${encodedPath}/compare/${compareRef}?expand=1`;
    return isSafeExternalPrUrl(url) ? url : null;
  }
  if (host === "gitlab.com" || host.includes("gitlab")) {
    const basePart = safeBase
      ? `&merge_request%5Btarget_branch%5D=${encodeURIComponent(safeBase)}`
      : "";
    const url = `https://${host}/${encodedPath}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${encodedBranch}${basePart}`;
    return isSafeExternalPrUrl(url) ? url : null;
  }
  return null;
}

function readSafeFileInsideRoot(rootReal: string, relFile: string): string | null {
  const full = path.join(rootReal, relFile);
  if (!fs.existsSync(full)) return null;
  const st = fs.lstatSync(full);
  if (st.isSymbolicLink() || !st.isFile()) return null;
  const fileReal = fs.realpathSync(full);
  if (!isRealPathWithinRoot(rootReal, fileReal)) return null;
  return fs.readFileSync(fileReal, "utf8");
}

function detectPackageManager(rootReal: string): "pnpm" | "yarn" | "npm" {
  if (fs.existsSync(path.join(rootReal, "pnpm-lock.yaml"))) return "pnpm";
  if (fs.existsSync(path.join(rootReal, "yarn.lock"))) return "yarn";
  return "npm";
}

function detectInternalWorkspaceChecks(rootReal: string): InternalCheckSpec[] {
  const checks: InternalCheckSpec[] = [];

  const pkgRaw = readSafeFileInsideRoot(rootReal, "package.json");
  if (pkgRaw) {
    try {
      const parsed = JSON.parse(pkgRaw) as { scripts?: Record<string, unknown> };
      const scripts =
        parsed && typeof parsed === "object" && parsed.scripts && typeof parsed.scripts === "object"
          ? parsed.scripts
          : null;
      if (scripts) {
        const pm = detectPackageManager(rootReal);
        for (const item of WHITELISTED_PACKAGE_SCRIPTS) {
          if (typeof scripts[item.scriptName] === "string" && scripts[item.scriptName]) {
            checks.push({
              id: item.id,
              label: item.label,
              runner: pm,
              args: ["run", item.scriptName],
              commandPreview: `${pm} run ${item.scriptName}`,
            });
          }
        }
      }
    } catch {
      // ignore malformed package.json
    }
  }

  const cargoRaw = readSafeFileInsideRoot(rootReal, "Cargo.toml");
  if (cargoRaw !== null) {
    checks.push({
      id: "cargo:test",
      label: "Cargo Test",
      runner: "cargo",
      args: ["test"],
      commandPreview: "cargo test",
    });
  }

  return checks;
}

export function detectWorkspaceChecks(
  projectPath: string,
  allowedProjectRoots?: string[] | null,
): WorkspaceCheckDescriptor[] {
  const rootReal = assertAllowedWorkspaceRoot(projectPath, allowedProjectRoots);
  return detectInternalWorkspaceChecks(rootReal).map(({ id, label, commandPreview, runner }) => ({
    id,
    label,
    commandPreview,
    runner,
  }));
}

const WHITELISTED_SCRIPT_NAMES = new Set(WHITELISTED_PACKAGE_SCRIPTS.map((s) => s.scriptName));
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject unsafe cmd.exe shell metacharacters
const CMD_BATCH_METACHAR_RE = /[\0\r\n&|<>^%!"();,=]/;

function isExistingRegularFile(filePath: string): boolean {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export interface RunnerInvocation {
  command: string;
  args: string[];
  extraEnv?: Record<string, string>;
  windowsVerbatimArguments?: boolean;
}

function quoteWinCmdToken(token: string): string {
  if (token.length === 0 || /[\s(),;=]/.test(token)) {
    return `"${token}"`;
  }
  return token;
}

function isWhitelistedPackageRunArgs(runner: WorkspaceCheckRunner | "gh", args: string[]): boolean {
  return (
    (runner === "pnpm" || runner === "npm" || runner === "yarn") &&
    args.length === 2 &&
    args[0] === "run" &&
    WHITELISTED_SCRIPT_NAMES.has(args[1] ?? "")
  );
}

/**
 * Resolves how to invoke a whitelisted runner without `shell: true`:
 * - On Windows, searches PATH safely (`try/catch`) for:
 *   1. `${runner}.exe`
 *   2. sibling JS entrypoints executed via PATH `node.exe` or Electron with `ELECTRON_RUN_AS_NODE=1`
 *   3. `${runner}.cmd` (only for strictly whitelisted `["run", scriptName]` args) via `cmd.exe /d /s /c`
 */
export function resolveRunnerInvocation(
  runner: WorkspaceCheckRunner | "gh",
  args: string[],
  options?: {
    platform?: NodeJS.Platform;
    pathEnv?: string;
    execPath?: string;
    comSpec?: string;
  },
): RunnerInvocation {
  const platform = options?.platform ?? process.platform;
  if (platform === "win32" && (runner === "pnpm" || runner === "npm" || runner === "yarn")) {
    const pathEnv = options?.pathEnv ?? process.env.PATH ?? process.env.Path ?? "";
    const execPath = options?.execPath ?? process.execPath;
    const comSpec = options?.comSpec ?? process.env.ComSpec ?? "cmd.exe";
    const dirs = pathEnv.split(path.delimiter).filter(Boolean);

    let nodeExePath: string | null = null;
    for (const dir of dirs) {
      const candidate = path.join(dir, "node.exe");
      if (isExistingRegularFile(candidate)) {
        nodeExePath = candidate;
        break;
      }
    }

    let cmdFallbackPath: string | null = null;
    for (const dir of dirs) {
      const exeCandidate = path.join(dir, `${runner}.exe`);
      if (isExistingRegularFile(exeCandidate)) {
        return { command: exeCandidate, args };
      }

      const jsCandidates =
        runner === "pnpm"
          ? [
              path.join(dir, "node_modules", "pnpm", "bin", "pnpm.cjs"),
              path.join(dir, "node_modules", "corepack", "dist", "pnpm.js"),
            ]
          : runner === "yarn"
            ? [
                path.join(dir, "node_modules", "yarn", "bin", "yarn.js"),
                path.join(dir, "node_modules", "corepack", "dist", "yarn.js"),
              ]
            : [path.join(dir, "node_modules", "npm", "bin", "npm-cli.js")];
      for (const jsPath of jsCandidates) {
        if (isExistingRegularFile(jsPath)) {
          if (nodeExePath) {
            return { command: nodeExePath, args: [jsPath, ...args] };
          }
          return {
            command: execPath,
            args: [jsPath, ...args],
            extraEnv: { ELECTRON_RUN_AS_NODE: "1" },
          };
        }
      }

      if (!cmdFallbackPath) {
        const cmdCandidate = path.join(dir, `${runner}.cmd`);
        if (isExistingRegularFile(cmdCandidate)) {
          cmdFallbackPath = cmdCandidate;
        }
      }
    }

    if (cmdFallbackPath && isWhitelistedPackageRunArgs(runner, args)) {
      if (
        CMD_BATCH_METACHAR_RE.test(cmdFallbackPath) ||
        args.some((arg) => CMD_BATCH_METACHAR_RE.test(arg))
      ) {
        throw new Error(
          `Refused to execute .cmd runner with unsafe shell metacharacters: ${cmdFallbackPath}`,
        );
      }
      const needsVerbatimQuoting =
        /\s/.test(cmdFallbackPath) || args.some((arg) => arg.length === 0 || /\s/.test(arg));
      if (needsVerbatimQuoting) {
        const quotedCmd = quoteWinCmdToken(cmdFallbackPath);
        const quotedArgs = args.map(quoteWinCmdToken).join(" ");
        const innerCmd = quotedArgs ? `${quotedCmd} ${quotedArgs}` : quotedCmd;
        return {
          command: comSpec,
          args: ["/d", "/s", "/c", `"${innerCmd}"`],
          windowsVerbatimArguments: true,
        };
      }
      return {
        command: comSpec,
        args: ["/d", "/s", "/c", cmdFallbackPath, ...args],
      };
    }
  }
  return { command: runner, args };
}

interface ExecResult {
  exitCode: number | null;
  timedOut: boolean;
  aborted: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
}

function spawnSafeProcess(
  runner: WorkspaceCheckRunner | "gh",
  rawArgs: string[],
  options: {
    cwd: string;
    timeoutMs: number;
    maxOutputBytes?: number;
    signal?: AbortSignal;
  },
): Promise<ExecResult> {
  const { command, args, extraEnv, windowsVerbatimArguments } = resolveRunnerInvocation(
    runner,
    rawArgs,
  );
  const maxBytes = options.maxOutputBytes ?? MAX_CHECK_OUTPUT_BYTES;
  const startedAt = Date.now();

  return new Promise((resolve) => {
    if (options.signal?.aborted) {
      resolve({
        exitCode: null,
        timedOut: false,
        aborted: true,
        stdout: "",
        stderr: "Cancelled before start.",
        durationMs: 0,
      });
      return;
    }

    const child = spawn(command, args, {
      cwd: options.cwd,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: Boolean(windowsVerbatimArguments),
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        ...(extraEnv ?? {}),
        CI: "true",
        GIT_TERMINAL_PROMPT: "0",
      },
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      resolve({
        exitCode,
        timedOut,
        aborted,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        durationMs: Date.now() - startedAt,
      });
    };

    const onAbort = () => {
      aborted = true;
      void killProcessTree(child).finally(() => finish(null));
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      void killProcessTree(child).finally(() => finish(null));
    }, options.timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < maxBytes) {
        stdout += chunk.toString("utf8").slice(0, maxBytes - stdout.length);
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < maxBytes) {
        stderr += chunk.toString("utf8").slice(0, maxBytes - stderr.length);
      }
    });

    child.on("error", (err) => {
      if (timedOut || aborted) return;
      stderr = stderr || err.message;
      finish(1);
    });
    child.on("close", (code) => {
      if (timedOut || aborted) return;
      finish(code);
    });
  });
}

const activeCheckControllers = new Map<string, AbortController>();

export function normalizeCheckControllerKey(projectPath: string): string {
  const abs = path.resolve(projectPath);
  let normalized: string;
  try {
    normalized = fs.realpathSync(abs);
  } catch {
    normalized = abs;
  }
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function cancelWorkspaceChecks(projectPath: string): boolean {
  const key = normalizeCheckControllerKey(projectPath);
  const ctrl = activeCheckControllers.get(key);
  if (!ctrl) return false;
  ctrl.abort();
  activeCheckControllers.delete(key);
  return true;
}

export function cancelAllWorkspaceChecks(): number {
  let count = 0;
  for (const [, ctrl] of activeCheckControllers) {
    ctrl.abort();
    count += 1;
  }
  activeCheckControllers.clear();
  return count;
}

export async function runWorkspaceChecks(
  projectPath: string,
  checkIds?: string[] | null,
  options?: {
    allowedProjectRoots?: string[] | null;
    timeoutMs?: number;
  },
): Promise<WorkspaceChecksRunResult> {
  const rootReal = assertAllowedWorkspaceRoot(projectPath, options?.allowedProjectRoots);
  const allSpecs = detectInternalWorkspaceChecks(rootReal);
  const selectedIds = checkIds && checkIds.length > 0 ? new Set(checkIds) : null;
  const toRun = selectedIds ? allSpecs.filter((s) => selectedIds.has(s.id)) : allSpecs;

  const key = normalizeCheckControllerKey(rootReal);
  activeCheckControllers.get(key)?.abort();
  const controller = new AbortController();
  activeCheckControllers.set(key, controller);

  const timeoutMs = Math.max(
    5_000,
    Math.min(300_000, options?.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS),
  );
  const results: WorkspaceCheckRunItem[] = [];

  try {
    for (const spec of toRun) {
      if (controller.signal.aborted) break;
      const exec = await spawnSafeProcess(spec.runner, spec.args, {
        cwd: rootReal,
        timeoutMs,
        maxOutputBytes: MAX_CHECK_OUTPUT_BYTES,
        signal: controller.signal,
      });
      const combined = [exec.stdout, exec.stderr]
        .filter(Boolean)
        .join("\n")
        .slice(0, MAX_CHECK_OUTPUT_BYTES);
      const status: WorkspaceCheckRunItem["status"] = exec.timedOut
        ? "timeout"
        : exec.exitCode === 0 && !exec.aborted
          ? "pass"
          : "fail";
      results.push({
        id: spec.id,
        label: spec.label,
        commandPreview: spec.commandPreview,
        runner: spec.runner,
        status,
        exitCode: exec.exitCode,
        durationMs: exec.durationMs,
        output: exec.timedOut
          ? `${combined}\n[Timed out after ${Math.round(timeoutMs / 1000)}s]`.trim()
          : combined,
      });
    }
  } finally {
    if (activeCheckControllers.get(key) === controller) {
      activeCheckControllers.delete(key);
    }
  }

  return {
    projectPath: rootReal,
    allPassed: results.length > 0 && results.every((r) => r.status === "pass"),
    results,
  };
}

async function probeGhAuth(cwd: string): Promise<{ available: boolean; authenticated: boolean }> {
  const res = await spawnSafeProcess("gh", ["auth", "status"], {
    cwd,
    timeoutMs: GH_AUTH_TIMEOUT_MS,
    maxOutputBytes: 4096,
  });
  if (res.exitCode === 0) {
    return { available: true, authenticated: true };
  }
  const errLower = res.stderr.toLowerCase();
  if (
    errLower.includes("enoent") ||
    errLower.includes("not found") ||
    errLower.includes("not recognized")
  ) {
    return { available: false, authenticated: false };
  }
  return { available: true, authenticated: false };
}

function parseGhPrJson(rawJson: string): GitPrInfo | null {
  try {
    const data = JSON.parse(rawJson) as Record<string, unknown>;
    const num = typeof data.number === "number" ? data.number : null;
    const title = typeof data.title === "string" ? data.title : "";
    const url = typeof data.url === "string" && isSafeExternalPrUrl(data.url) ? data.url : "";
    const state = typeof data.state === "string" ? data.state : "OPEN";
    if (!num || !url) return null;

    const checks: PrCheckRollupItem[] = [];
    if (Array.isArray(data.statusCheckRollup)) {
      for (const item of data.statusCheckRollup) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const name = String(rec.name ?? rec.context ?? "check");
        const status = String(rec.status ?? rec.state ?? "COMPLETED");
        const conclusion =
          typeof rec.conclusion === "string"
            ? rec.conclusion
            : typeof rec.state === "string"
              ? rec.state
              : null;
        const detailsUrl =
          typeof rec.detailsUrl === "string" && isSafeExternalPrUrl(rec.detailsUrl)
            ? rec.detailsUrl
            : typeof rec.targetUrl === "string" && isSafeExternalPrUrl(rec.targetUrl)
              ? rec.targetUrl
              : null;
        checks.push({ name, status, conclusion, detailsUrl });
      }
    }

    const feedback: PrReviewCommentItem[] = [];
    if (Array.isArray(data.reviews)) {
      for (const rev of data.reviews) {
        if (!rev || typeof rev !== "object") continue;
        const rec = rev as Record<string, unknown>;
        const body = typeof rec.body === "string" ? rec.body.trim() : "";
        const stateStr = typeof rec.state === "string" ? rec.state : null;
        if (!body && stateStr !== "CHANGES_REQUESTED") continue;
        const authorObj = rec.author as Record<string, unknown> | undefined;
        feedback.push({
          author: typeof authorObj?.login === "string" ? authorObj.login : "reviewer",
          body: body || `Review state: ${stateStr}`,
          state: stateStr,
          createdAt: typeof rec.submittedAt === "string" ? rec.submittedAt : null,
        });
      }
    }
    if (Array.isArray(data.comments)) {
      for (const cmt of data.comments) {
        if (!cmt || typeof cmt !== "object") continue;
        const rec = cmt as Record<string, unknown>;
        const body = typeof rec.body === "string" ? rec.body.trim() : "";
        if (!body) continue;
        const authorObj = rec.author as Record<string, unknown> | undefined;
        feedback.push({
          author: typeof authorObj?.login === "string" ? authorObj.login : "commenter",
          body,
          state: "COMMENT",
          createdAt: typeof rec.createdAt === "string" ? rec.createdAt : null,
        });
      }
    }

    return {
      number: num,
      title,
      url,
      state,
      isDraft: data.isDraft === true,
      mergeable: typeof data.mergeable === "string" ? data.mergeable : null,
      reviewDecision: typeof data.reviewDecision === "string" ? data.reviewDecision : null,
      checks,
      feedback: feedback.slice(-20),
    };
  } catch {
    return null;
  }
}

export async function getGitPrStatus(options: {
  projectPath: string;
  originUrl?: string | null;
  currentBranch?: string | null;
  baseBranch?: string | null;
  allowedProjectRoots?: string[] | null;
}): Promise<GitPrStatusResult> {
  const rootReal = assertAllowedWorkspaceRoot(options.projectPath, options.allowedProjectRoots);
  const currentBranch = options.currentBranch ?? null;
  const originUrl = options.originUrl ? stripRemoteUrlCredentials(options.originUrl) : null;
  const compareUrl = deriveComparePrUrl(originUrl, currentBranch, options.baseBranch);

  const auth = await probeGhAuth(rootReal);
  if (!auth.available || !auth.authenticated) {
    return {
      ghAvailable: auth.available,
      ghAuthenticated: auth.authenticated,
      currentBranch,
      originUrl,
      compareUrl,
      pr: null,
    };
  }

  const view = await spawnSafeProcess(
    "gh",
    [
      "pr",
      "view",
      "--json",
      "number,title,url,state,isDraft,mergeable,reviewDecision,statusCheckRollup,comments,reviews",
    ],
    {
      cwd: rootReal,
      timeoutMs: GH_VIEW_TIMEOUT_MS,
      maxOutputBytes: 64 * 1024,
    },
  );

  if (view.exitCode !== 0) {
    const noPr =
      /no pull requests found/i.test(view.stderr) ||
      /no pull requests associated/i.test(view.stderr);
    return {
      ghAvailable: true,
      ghAuthenticated: true,
      currentBranch,
      originUrl,
      compareUrl,
      pr: null,
      error: noPr ? undefined : view.stderr || undefined,
    };
  }

  return {
    ghAvailable: true,
    ghAuthenticated: true,
    currentBranch,
    originUrl,
    compareUrl,
    pr: parseGhPrJson(view.stdout),
  };
}

export async function createGitPullRequest(options: {
  projectPath: string;
  title: string;
  body: string;
  base?: string | null;
  draft?: boolean;
  originUrl?: string | null;
  currentBranch?: string | null;
  allowedProjectRoots?: string[] | null;
}): Promise<GitCreatePrResult> {
  const rootReal = assertAllowedWorkspaceRoot(options.projectPath, options.allowedProjectRoots);
  const title = options.title.trim();
  if (!title || title.length > 200) {
    throw new Error("Pull request title must be 1..200 characters.");
  }
  const body = (options.body ?? "").slice(0, 16_000);
  const safeBase = options.base?.trim() ? validateGitBranchNameStrict(options.base) : null;
  const fallbackCompareUrl = deriveComparePrUrl(options.originUrl, options.currentBranch, safeBase);

  const auth = await probeGhAuth(rootReal);
  if (!auth.available || !auth.authenticated) {
    return {
      ok: false,
      fallbackCompareUrl,
      error: auth.available
        ? "GitHub CLI (gh) is not authenticated. Open the compare link in your browser or run `gh auth login`."
        : "GitHub CLI (gh) is not installed. Use the browser compare link to create the PR.",
    };
  }

  const args = ["pr", "create", "--title", title, "--body", body];
  if (safeBase) {
    args.push("--base", safeBase);
  }
  if (options.draft) {
    args.push("--draft");
  }

  const res = await spawnSafeProcess("gh", args, {
    cwd: rootReal,
    timeoutMs: GH_CREATE_TIMEOUT_MS,
    maxOutputBytes: 16 * 1024,
  });

  if (res.exitCode !== 0) {
    return {
      ok: false,
      fallbackCompareUrl,
      error: res.timedOut
        ? "gh pr create timed out."
        : res.stderr || res.stdout || "gh pr create failed.",
    };
  }

  const urlMatch = `${res.stdout}\n${res.stderr}`.match(/https?:\/\/[^\s]+/);
  const url = urlMatch && isSafeExternalPrUrl(urlMatch[0]) ? urlMatch[0] : null;
  return {
    ok: true,
    url,
    fallbackCompareUrl,
  };
}

export function formatCheckFailurePrompt(failedChecks: WorkspaceCheckRunItem[]): string {
  const failures = failedChecks.filter((c) => c.status !== "pass");
  if (failures.length === 0) return "";
  const blocks = failures.map((c) => {
    const snippet = c.output.slice(-3000).trim() || "(no output)";
    return `### Failed Check: ${c.label} (\`${c.commandPreview}\`, status=${c.status}, exit=${c.exitCode ?? "null"})\n\`\`\`\n${snippet}\n\`\`\``;
  });
  return [
    "The following pre-merge quality checks failed. Please diagnose the root cause, fix the code, and re-verify:",
    "",
    ...blocks,
  ].join("\n");
}

export function formatPrFeedbackPrompt(prStatus: GitPrStatusResult): string {
  const pr = prStatus.pr;
  if (!pr) return "";
  const lines: string[] = [
    `Please address the feedback and failing checks on Pull Request #${pr.number} (${pr.title}):`,
    "",
  ];
  const failingChecks = pr.checks.filter((c) => {
    const conc = (c.conclusion ?? "").toUpperCase();
    return conc === "FAILURE" || conc === "ERROR" || conc === "TIMED_OUT";
  });
  if (failingChecks.length > 0) {
    lines.push("### Failing CI Checks");
    for (const c of failingChecks) {
      lines.push(`- ${c.name}: ${c.conclusion ?? c.status}`);
    }
    lines.push("");
  }
  if (pr.feedback.length > 0) {
    lines.push("### Reviewer Comments");
    for (const f of pr.feedback) {
      const stateTag = f.state ? ` [${f.state}]` : "";
      lines.push(`- @${f.author}${stateTag}: ${f.body.slice(0, 800)}`);
    }
  }
  return lines.join("\n").trim();
}
