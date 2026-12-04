import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseDelimitedText,
  parseDocxBuffer,
  parsePptxBuffer,
  parseXlsxBuffer,
  resolveCommandInPath,
  scanLocalAntigravityUsage,
} from "@agy-desktop/antigravity-acp";
import type {
  AcpDistributionPreference,
  AgentBackendConfig,
  AppConfig,
  AttachmentInput,
  AuthMethod,
  CloseBehavior,
  ComputerActionInput,
  ImportSourceKind,
  IssueTrackerProvider,
  LauncherAction,
  LifecycleHookConfigFile,
  LogChannel,
  McpScope,
  McpTransport,
  NetworkProxyConfig,
  NotificationKind,
  PermissionDryRunInput,
  PermissionMode,
  PermissionRuleUpsertInput,
  PreviewBounds,
  PreviewViewportPreset,
  RemoteHostAuthKind,
  S3SyncConfig,
  ScheduleKind,
  SendPromptInput,
  SessionMode,
  SessionStrategy,
  ThemeMode,
} from "@agy-desktop/shared";
import {
  app,
  type BrowserWindow,
  ClipboardItem,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  net,
  shell,
} from "electron";
import { buildRichClipboardHtml } from "../../src/lib/richClipboard.ts";
import type { AgentBridge } from "./agentBridge.ts";
import { BotGatewayService } from "./botGatewayService.ts";
import type { ComputerUseService } from "./computerUseService.ts";
import {
  cleanupStorageFragmentsAsync,
  computeStorageInfoAsync,
  invalidateStorageInfoCache,
  relocateDataDirAsync,
  resetDataDirToDefault,
} from "./dataRelocation.ts";
import { type DiagnosticsLogger, scanCrashDumps } from "./diagnosticsLogger.ts";
import type { ExtensionsService } from "./extensionsService.ts";
import { cloneGitRepository } from "./gitClone.ts";
import {
  assertAllowedWorkspaceRoot,
  cancelAllWorkspaceChecks,
  cancelWorkspaceChecks,
  createGitPullRequest,
  detectWorkspaceChecks,
  getGitPrStatus,
  isSafeExternalPrUrl,
  runWorkspaceChecks,
} from "./gitDeliveryService.ts";
import type { RustHostClient } from "./hostClient.ts";
import {
  buildIssueBootstrapPrompt,
  buildIssueBranchSlug,
  IssueTrackerService,
} from "./issueTrackerService.ts";
import { buildTriggeredIssuePrompt, IssueTriggerService } from "./issueTriggerService.ts";
import type { LanWebUiServer } from "./lanWebUiServer.ts";
import type { LauncherService } from "./launcherService.ts";
import {
  getLifecycleHooksSnapshot,
  revokeProjectLifecycleHooksTrust,
  saveLifecycleHookConfig,
  trustProjectLifecycleHooks,
} from "./lifecycleHooksService.ts";
import type { LocalAppsService } from "./localApps.ts";
import { McpRugPullGuard } from "./mcpRugPullGuard.ts";
import { applyElectronProxy, testProxyConnectivity } from "./networkProxy.ts";
import {
  renderPresentationPreviewHtml,
  renderSpreadsheetPreviewHtml,
  renderWordPreviewHtml,
} from "./officePreviewHtml.ts";
import { checkConcurrencyBudget, type OrchestratorService } from "./orchestratorService.ts";
import type { PowerService } from "./powerService.ts";
import { PrAutoFixService } from "./prAutoFixService.ts";
import {
  isPathWithinAllowedRoot,
  normalizeLocalPreviewFilePath,
  UNC_PATH_RE,
} from "./previewArtifactProtocol.ts";
import type { PreviewViewManager } from "./previewView.ts";
import type { RelayTunnelClient } from "./relayClient.ts";
import type { RemoteSshService } from "./remoteSshService.ts";
import { ReviewQueueService } from "./reviewQueueService.ts";
import type { SchedulerService } from "./schedulerService.ts";
import type { SecretStore } from "./secrets.ts";
import { isAppRendererOrigin } from "./security.ts";
import {
  buildMultiSessionRepliesDigest,
  buildSessionHandoffContext,
  dispatchBroadcastToSessions,
} from "./sessionContextHandoff.ts";
import {
  formatSessionAsJson,
  formatSessionAsMarkdown,
  sanitizeExportFilename,
} from "./sessionExport.ts";
import { buildSessionExportHtml, exportSessionHtmlToBinary } from "./sessionExportRender.ts";
import { importExternalSessionsToHost, scanLocalExternalSessions } from "./sessionImport.ts";
import type { TeamCoordinationService } from "./teamCoordinationService.ts";
import { InteractiveTerminalService } from "./terminalService.ts";
import { ThoughtTranslatorService } from "./thoughtTranslator.ts";
import type { VaultSyncService } from "./vaultSyncService.ts";
import type { VisualRenderStore } from "./visualRenderStore.ts";
import type { VoiceService } from "./voiceService.ts";
import { applyWindowTheme } from "./window.ts";
import { searchWorkspaceContent } from "./workspaceContentSearch.ts";
import {
  listTrustedWorkspaceScripts,
  revokeWorkspaceScriptTrust,
  trustWorkspaceScript,
} from "./workspaceTrustService.ts";
import { runWorktreeSetup, runWorktreeTeardown } from "./worktreeSetupService.ts";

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

function mimeFromExt(filePath: string): { mimeType: string; type: "image" | "file" } {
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

export function assertTrustedIpcSender(
  ev?: { senderFrame?: { url?: string | null } | null } | null,
  expectedIndexFileUrl?: string,
): void {
  const senderUrl = ev?.senderFrame?.url;
  if (
    !senderUrl ||
    !isAppRendererOrigin(senderUrl, process.env.ELECTRON_RENDERER_URL, expectedIndexFileUrl)
  ) {
    throw new Error(`IPC sender origin rejected: ${senderUrl || "(missing sender origin)"}`);
  }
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

export function registerIpcHandlers(deps: {
  getWindow: () => BrowserWindow | null;
  host: RustHostClient;
  agent: AgentBridge;
  extensions: ExtensionsService;
  scheduler: SchedulerService;
  orchestrator: OrchestratorService;
  preview: PreviewViewManager;
  launcher: LauncherService;
  localApps: LocalAppsService;
  power: PowerService;
  vaultSync: VaultSyncService;
  secrets?: SecretStore;
  lanWebUi: LanWebUiServer;
  relayClient?: RelayTunnelClient;
  voiceService: VoiceService;
  remoteSsh: RemoteSshService;
  computerUse: ComputerUseService;
  teamCoordination: TeamCoordinationService;
  visualRenderStore?: VisualRenderStore;
  diagnosticsLogger: DiagnosticsLogger;
  thoughtTranslator?: ThoughtTranslatorService;
  terminalService?: InteractiveTerminalService;
  daemonRuntime?: import("./daemonRuntime.ts").DaemonRuntimeController;
  autostartService?: import("./autostartService.ts").AutostartService;
  defaultDataDir: string;
  activeDataDir: string;
  onRespondCloseRequest: (input: {
    action: "tray" | "daemon" | "quit" | "cancel";
    remember?: boolean;
    behavior?: CloseBehavior;
  }) => Promise<void>;
  onRefreshTray: () => Promise<void>;
  onSyncTaskbarBadge: () => Promise<void>;
  onNotify?: (input: {
    kind: NotificationKind;
    title: string;
    body: string;
    sessionId?: string | null;
    alwaysRecord?: boolean;
  }) => void;
}): { startIssueTriggers: () => void; stopIssueTriggers: () => void } {
  const {
    getWindow,
    host,
    agent,
    extensions,
    scheduler,
    orchestrator,
    preview,
    launcher,
    localApps,
    power,
    vaultSync,
    secrets,
    lanWebUi,
    relayClient,
    voiceService,
    remoteSsh,
    computerUse,
    teamCoordination,
    visualRenderStore,
    diagnosticsLogger,
    defaultDataDir,
    activeDataDir,
    onRespondCloseRequest,
    onRefreshTray,
    onSyncTaskbarBadge,
    onNotify,
  } = deps;

  const mcpRugPullGuard = new McpRugPullGuard(activeDataDir);
  extensions.setMcpRugPullGuard(mcpRugPullGuard);
  const prAutoFix = new PrAutoFixService({
    activeDataDir,
    host,
    agent,
    getActiveRunningPaths: () => agent.getActiveWorkspacePaths(),
  });
  prAutoFix.start();
  const botGateway = new BotGatewayService({ activeDataDir, host, agent, secrets });
  botGateway.start();
  lanWebUi.setBotInboundHandler((kind, payload) => botGateway.handleInbound(kind, payload));

  const collectAllowedHookProjectRoots = async (): Promise<string[]> => {
    const roots = new Set<string>();
    // Fail-closed: never swallow host RPC errors into an empty allowlist
    const [projects, sessions] = await Promise.all([
      host.call("project.list", { includeArchived: true }),
      host.call("session.list", { includeArchived: true }),
    ]);
    for (const p of projects) {
      if (p.rootPath) roots.add(p.rootPath);
      for (const r of p.roots ?? []) {
        if (r.path) roots.add(r.path);
      }
    }
    for (const s of sessions) {
      if (s.worktreePath) roots.add(s.worktreePath);
    }
    return [...roots];
  };

  const resolveVerifiedDeliveryWorkspace = async (projectPath: string): Promise<string> => {
    const allowedRoots = await collectAllowedHookProjectRoots();
    return assertAllowedWorkspaceRoot(projectPath, allowedRoots);
  };

  const recordAudit = (
    category: string,
    action: string,
    summary: string,
    detail: Record<string, unknown> = {},
    severity: "info" | "warn" | "error" = "info",
    sessionId?: string | null,
  ) => {
    void host
      .call("audit.record", {
        category,
        action,
        summary,
        detail,
        severity,
        sessionId: sessionId ?? null,
      })
      .catch(() => {});
  };

  const pickFolderDialog = async (title: string): Promise<string | null> => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ["openDirectory"], title })
      : await dialog.showOpenDialog({ properties: ["openDirectory"], title });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0] ?? null;
  };

  const handleTrusted: typeof ipcMain.handle = (channel, listener) => {
    ipcMain.handle(channel, (ev, ...args) => {
      assertTrustedIpcSender(ev);
      return listener(ev, ...args);
    });
  };

  // Host
  handleTrusted("host:ping", () => host.call("host.ping", {}));

  // Config & Theme
  handleTrusted("config:get", () => agent.getConfig());
  handleTrusted("config:update", async (_ev, patch: Partial<AppConfig>) => {
    const updated = await agent.updateConfig(patch);
    if (patch.theme || patch.prismPalette !== undefined) {
      applyWindowTheme(getWindow(), updated.theme, updated.prismPalette);
    }
    if (patch.keepAwake !== undefined || patch.preventScreenSleep !== undefined) {
      power.apply({
        keepAwake: updated.keepAwake,
        preventScreenSleep: updated.preventScreenSleep,
      });
    }
    if (patch.keybindings !== undefined) {
      launcher.registerShortcut(updated.keybindings.launcher);
    }
    if (patch.locale !== undefined) {
      void onRefreshTray();
    }
    if (patch.agyBinaryOverride !== undefined) {
      void agent.invalidateRuntimes().catch(() => {});
    }
    if (patch.systemPrompt !== undefined) {
      // Invalidate idle runtimes asynchronously so UI toggles respond instantly
      void agent.invalidateRuntimes().catch(() => {});
      void host
        .call("audit.record", {
          category: "config",
          action: "system_prompt.update",
          summary: `Updated system prompt policy (preset=${updated.systemPrompt.preset}, stripDefaults=${String(updated.systemPrompt.stripDefaultCustomizations)})`,
          detail: {
            preset: updated.systemPrompt.preset,
            stripDefaultCustomizations: updated.systemPrompt.stripDefaultCustomizations,
            dedupeWorkspaceRules: updated.systemPrompt.dedupeWorkspaceRules,
            injectContextFirstTurnOnly: updated.systemPrompt.injectContextFirstTurnOnly,
            respectPiSystemFiles: updated.systemPrompt.respectPiSystemFiles,
          },
        })
        .catch(() => {});
    }
    return updated;
  });
  handleTrusted("config:setTheme", async (_ev, theme: ThemeMode) => {
    const updated = await agent.updateConfig({ theme });
    applyWindowTheme(getWindow(), updated.theme, updated.prismPalette);
  });

  // Auth & Binary
  handleTrusted("auth:getBinaryStatus", () => agent.getBinaryStatus());
  handleTrusted("auth:getStatus", () => agent.getAuthStatus());
  handleTrusted("auth:getQuotaStatus", (_ev, options?: { backendId?: string }) =>
    agent.getQuotaStatus(options),
  );
  handleTrusted(
    "auth:fetchOfficialQuota",
    (_ev, options?: { force?: boolean; backendId?: string }) => agent.fetchOfficialQuota(options),
  );
  handleTrusted("auth:openCliUsage", () => agent.openOfficialCliUsage());
  handleTrusted("auth:probeSystemKeychain", (ev) => {
    assertTrustedIpcSender(ev);
    return agent.probeSystemKeychainAccount();
  });
  handleTrusted(
    "auth:importSystemKeychain",
    (ev, options?: { createProfileName?: string | null }) => {
      assertTrustedIpcSender(ev);
      return agent.importSystemKeychainAccount(options);
    },
  );
  handleTrusted("auth:startOAuthLogin", (_ev, mode?: "oauth-personal" | "oauth-business") =>
    agent.startOAuthLogin(mode),
  );
  handleTrusted("auth:submitOAuthCode", (_ev, codeOrUrl: string) =>
    agent.submitOAuthCode(codeOrUrl),
  );
  handleTrusted("auth:cancelOAuthLogin", () => agent.cancelOAuthLogin());
  handleTrusted("auth:saveApiKey", (_ev, apiKey: string) => agent.saveApiKey(apiKey));
  handleTrusted(
    "auth:saveVertexConfig",
    (
      _ev,
      input: {
        vertexProject: string;
        vertexLocation: string;
        vertexCredentialsPath?: string | null;
      },
    ) => agent.saveVertexConfig(input),
  );
  handleTrusted("auth:pickCredentialsFile", async () => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openFile"],
          filters: [{ name: "JSON Credentials", extensions: ["json"] }],
          title: "Select Google Cloud Service Account JSON",
        })
      : await dialog.showOpenDialog({
          properties: ["openFile"],
          filters: [{ name: "JSON Credentials", extensions: ["json"] }],
          title: "Select Google Cloud Service Account JSON",
        });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0] ?? null;
  });
  handleTrusted("auth:logout", () => agent.logout());
  handleTrusted("auth:refreshModels", () => agent.refreshModels());

  // Multi-Profile Auth Instances
  handleTrusted("profiles:list", () => host.call("profile.list", {}));
  handleTrusted(
    "profiles:create",
    (
      _ev,
      input: {
        name: string;
        authMethod: AuthMethod;
        vertexProject?: string | null;
        vertexLocation?: string | null;
        vertexCredentialsPath?: string | null;
      },
    ) => host.call("profile.create", input),
  );
  handleTrusted(
    "profiles:update",
    async (
      _ev,
      input: {
        id: string;
        name?: string;
        authMethod?: AuthMethod;
        vertexProject?: string | null;
        vertexLocation?: string | null;
        vertexCredentialsPath?: string | null;
      },
    ) => {
      const updated = await host.call("profile.update", input);
      if (updated.isActive) {
        await agent.invalidateRuntimes();
      }
      return updated;
    },
  );
  handleTrusted("profiles:activate", async (_ev, id: string) => {
    const activated = await host.call("profile.activate", { id });
    await agent.invalidateRuntimes();
    recordAudit("auth", "profile.activate", `Activated auth profile: ${activated.name}`, {
      profileId: activated.id,
      authMethod: activated.authMethod,
    });
    return activated;
  });
  handleTrusted("profiles:delete", async (_ev, id: string) => {
    await agent.deleteProfile(id);
  });

  // Token Usage Stats
  handleTrusted("stats:tokenUsage", (_ev, days?: number) =>
    host.call("stats.tokenUsage", { days, tzOffsetMinutes: -new Date().getTimezoneOffset() }),
  );
  handleTrusted("stats:unifiedUsage", async (ev, days?: number) => {
    assertTrustedIpcSender(ev);
    const desktopDbStats = await host
      .call("stats.tokenUsage", { days, tzOffsetMinutes: -new Date().getTimezoneOffset() })
      .catch(() => null);
    return scanLocalAntigravityUsage({
      days,
      desktopDataDirs: Array.from(new Set([activeDataDir, defaultDataDir].filter(Boolean))),
      desktopDbStats,
    });
  });

  // Context Checkpoints & /compact
  handleTrusted("context:listCheckpoints", (_ev, sessionId: string) =>
    host.call("context.listCheckpoints", { sessionId }),
  );
  handleTrusted("context:compact", (_ev, sessionId: string, options?: { focus?: string }) =>
    agent.compactSession(sessionId, options),
  );

  // Session Orchestrator & Parallel Workers
  handleTrusted("orchestrator:listWorkers", (_ev, parentSessionId: string) =>
    orchestrator.listWorkers(parentSessionId),
  );
  handleTrusted("orchestrator:getWorkerMetrics", async (_ev, parentSessionId: string) => {
    const workers = await orchestrator.listWorkers(parentSessionId).catch(() => []);
    if (workers.length === 0) return [];
    const results = await Promise.all(
      workers.map(async (w) => {
        const [turns, blocks] = await Promise.all([
          host.call("turn.list", { sessionId: w.id }).catch(() => []),
          host.call("transcript.list", { sessionId: w.id }).catch(() => []),
        ]);
        let startedAt: number | null = null;
        let endedAt: number | null = null;
        let durationMs = 0;
        let inputTokens = 0;
        let outputTokens = 0;
        let thinkingTokens = 0;
        let hasRunningTurn = false;
        let activeTurnStartedAt: number | null = null;
        const turnIntervals: Array<[number, number]> = [];
        const isLiveRunning = agent.isSessionRunning(w.id);
        for (const tr of turns) {
          if (startedAt === null || tr.startedAt < startedAt) startedAt = tr.startedAt;
          if (tr.status === "running" && (isLiveRunning || w.workerStatus === "running")) {
            hasRunningTurn = true;
            if (activeTurnStartedAt === null || tr.startedAt > activeTurnStartedAt) {
              activeTurnStartedAt = tr.startedAt;
            }
          } else if (tr.endedAt && tr.endedAt > tr.startedAt) {
            durationMs += tr.endedAt - tr.startedAt;
            turnIntervals.push([tr.startedAt, tr.endedAt]);
            if (endedAt === null || tr.endedAt > endedAt) endedAt = tr.endedAt;
          }
          inputTokens += tr.inputTokens;
          outputTokens += tr.outputTokens;
          thinkingTokens += tr.thinkingTokens;
        }
        if (hasRunningTurn) {
          endedAt = null;
        }
        const stepsByCallId = new Map<
          string,
          {
            toolCallId: string;
            title: string;
            kind: string;
            status: "pending" | "in_progress" | "completed" | "failed";
          }
        >();
        for (const b of blocks) {
          if (b.kind !== "tool_call") continue;
          const p = b.payload as Record<string, unknown>;
          const toolCallId = typeof p.toolCallId === "string" && p.toolCallId ? p.toolCallId : b.id;
          const rawStatus = typeof p.status === "string" ? p.status : "completed";
          const status: "pending" | "in_progress" | "completed" | "failed" =
            rawStatus === "failed" || rawStatus === "in_progress" || rawStatus === "pending"
              ? rawStatus
              : "completed";
          const settledStatus =
            !hasRunningTurn && (status === "in_progress" || status === "pending")
              ? "completed"
              : status;
          stepsByCallId.set(toolCallId, {
            toolCallId,
            title: typeof p.title === "string" ? p.title : "Tool",
            kind: typeof p.kind === "string" ? p.kind : "other",
            status: settledStatus,
          });
        }
        const allSteps = [...stepsByCallId.values()];
        return {
          sessionId: w.id,
          parentSessionId,
          stepCount: allSteps.length,
          durationMs,
          startedAt,
          endedAt,
          turnIntervals,
          activeTurnStartedAt,
          inputTokens,
          outputTokens,
          thinkingTokens,
          totalTokens: inputTokens + outputTokens + thinkingTokens,
          modelId: w.modelId,
          recentSteps: allSteps,
        };
      }),
    );
    return results;
  });
  handleTrusted(
    "orchestrator:spawnWorkers",
    (
      _ev,
      input: {
        parentSessionId: string;
        workers: Array<{
          role: string;
          task: string;
          subagentId?: string | null;
          backendId?: string | null;
          modelId?: string | null;
          thoughtLevel?: string | null;
          permissionMode?: PermissionMode;
        }>;
      },
    ) => orchestrator.spawnWorkers(input),
  );
  handleTrusted("orchestrator:stopWorker", (_ev, workerSessionId: string) =>
    orchestrator.stopWorker(workerSessionId),
  );
  handleTrusted("orchestrator:rerunWorker", (_ev, workerSessionId: string) =>
    orchestrator.rerunWorker(workerSessionId),
  );
  handleTrusted(
    "orchestrator:summarizeToParent",
    (
      _ev,
      input: {
        parentSessionId: string;
        workerSessionIds?: string[];
        sendPromptToParent?: boolean;
      },
    ) => orchestrator.summarizeToParent(input),
  );

  // Projects
  handleTrusted("projects:list", (_ev, includeArchived = false) =>
    host.call("project.list", { includeArchived }),
  );
  handleTrusted("projects:pickAndOpen", async () => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openDirectory"],
          title: "Select Workspace Folder",
        })
      : await dialog.showOpenDialog({
          properties: ["openDirectory"],
          title: "Select Workspace Folder",
        });
    if (res.canceled || res.filePaths.length === 0) return null;
    const chosen = res.filePaths[0];
    if (!chosen) return null;
    return await host.call("project.openOrCreate", { rootPath: chosen });
  });
  handleTrusted("projects:pickDirectory", () => pickFolderDialog("Select Folder"));
  handleTrusted("projects:openPath", (_ev, rootPath: string, name?: string) =>
    host.call("project.openOrCreate", { rootPath, name }),
  );
  handleTrusted("projects:revealInFolder", async (ev, rootPath: string) => {
    assertTrustedIpcSender(ev);
    if (!rootPath) return;
    let resolved = rootPath.trim();
    if (UNC_PATH_RE.test(resolved)) return;
    if (/^file:\/\//i.test(resolved)) {
      try {
        resolved = fileURLToPath(resolved);
      } catch {
        return;
      }
    }
    if (!resolved || UNC_PATH_RE.test(resolved) || !fs.existsSync(resolved)) return;
    try {
      const stat = fs.statSync(resolved);
      if (stat.isDirectory()) {
        await shell.openPath(resolved);
      } else {
        // Never execute arbitrary files via shell.openPath; reveal in OS file manager instead
        shell.showItemInFolder(resolved);
      }
    } catch {
      // ignore unreadable target
    }
  });
  handleTrusted(
    "projects:update",
    (
      _ev,
      input: {
        id: string;
        name?: string;
        pinned?: boolean;
        archived?: boolean;
        instructionsEnabled?: boolean;
      },
    ) => host.call("project.update", input),
  );
  handleTrusted("projects:addRoot", async (_ev, projectId: string, rootPath: string) => {
    const updated = await host.call("project.addRoot", { projectId, path: rootPath });
    await agent.invalidateRuntimes();
    return updated;
  });
  handleTrusted("projects:removeRoot", async (_ev, projectId: string, rootId: string) => {
    const updated = await host.call("project.removeRoot", { projectId, rootId });
    await agent.invalidateRuntimes();
    return updated;
  });
  handleTrusted("projects:setPrimaryRoot", async (_ev, projectId: string, rootId: string) => {
    const updated = await host.call("project.setPrimaryRoot", { projectId, rootId });
    await agent.invalidateRuntimes();
    return updated;
  });
  handleTrusted("projects:delete", async (_ev, id: string) => {
    const activeIds = new Set(agent.listActiveSessionIds());
    if (activeIds.size > 0) {
      const projSessions = await host.call("session.list", {
        projectId: id,
        includeArchived: true,
      });
      if (projSessions.some((s) => activeIds.has(s.id))) {
        throw new Error(
          "Cannot delete project while one or more sessions are actively running. Stop active sessions first.",
        );
      }
    }
    await host.call("project.delete", { id });
    void onRefreshTray();
  });
  handleTrusted("projects:pickCloneParentDir", () =>
    pickFolderDialog("Select Parent Directory for Cloned Repository"),
  );
  handleTrusted(
    "projects:cloneFromUrl",
    async (_ev, input: { url: string; parentDir: string; folderName?: string }) => {
      const { targetDir, folderName } = await cloneGitRepository({
        url: input.url,
        parentDir: input.parentDir,
        folderName: input.folderName,
      });
      return await host.call("project.openOrCreate", {
        rootPath: targetDir,
        name: folderName,
      });
    },
  );
  handleTrusted(
    "projects:getInstructions",
    (_ev, projectId: string | null, preferredFile?: "AGENTS.md" | ".agy/instructions.md") =>
      extensions.getInstructions(projectId, preferredFile),
  );
  handleTrusted(
    "projects:saveInstructions",
    async (
      _ev,
      input: {
        scope: "global" | "project";
        projectId?: string | null;
        projectFile?: "AGENTS.md" | ".agy/instructions.md";
        content: string;
      },
    ) => {
      const res = await extensions.saveInstructions(input);
      agent.invalidateCaches();
      if (input.scope === "global") {
        // Refresh idle prewarmed ACP runtimes so new sessions immediately pick up updated systemPrompt.append
        void agent.invalidateRuntimes().catch(() => {});
      }
      return res;
    },
  );

  // Project Memories
  handleTrusted("memories:list", (_ev, projectId: string) =>
    host.call("memory.list", { projectId }),
  );
  handleTrusted(
    "memories:create",
    (_ev, input: { projectId: string; title: string; content: string; enabled?: boolean }) =>
      host.call("memory.create", input),
  );
  handleTrusted(
    "memories:update",
    (_ev, input: { id: string; title?: string; content?: string; enabled?: boolean }) =>
      host.call("memory.update", input),
  );
  handleTrusted("memories:delete", async (_ev, id: string) => {
    await host.call("memory.delete", { id });
  });

  // MCP Servers
  handleTrusted("mcp:list", (ev, projectId?: string) => {
    assertTrustedIpcSender(ev);
    return host.call("mcp.list", projectId ? { projectId } : {});
  });
  handleTrusted(
    "mcp:create",
    async (
      ev,
      input: {
        name: string;
        scope: McpScope;
        projectId?: string | null;
        transport: McpTransport;
        command?: string | null;
        args?: string[];
        env?: Record<string, string>;
        url?: string | null;
        headers?: Record<string, string>;
        enabled?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const created = await host.call("mcp.create", input);
      await agent.invalidateRuntimes();
      return created;
    },
  );
  handleTrusted(
    "mcp:update",
    async (
      ev,
      input: {
        id: string;
        name?: string;
        scope?: McpScope;
        projectId?: string | null;
        transport?: McpTransport;
        command?: string | null;
        args?: string[];
        env?: Record<string, string>;
        url?: string | null;
        headers?: Record<string, string>;
        enabled?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const updated = await host.call("mcp.update", input);
      mcpRugPullGuard.clearServer(input.id);
      await agent.invalidateRuntimes();
      return updated;
    },
  );
  handleTrusted("mcp:toggle", async (ev, id: string, enabled: boolean) => {
    assertTrustedIpcSender(ev);
    const updated = await host.call("mcp.toggle", { id, enabled });
    await agent.invalidateRuntimes();
    return updated;
  });
  handleTrusted("mcp:delete", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    await host.call("mcp.delete", { id });
    mcpRugPullGuard.clearServer(id);
    await agent.invalidateRuntimes();
  });
  handleTrusted("mcp:test", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    const all = await host.call("mcp.list", {});
    const target = all.find((s) => s.id === id);
    if (!target) {
      return { ok: false, latencyMs: 0, message: "MCP server not found" };
    }
    const res = await extensions.testMcpServer(target);
    if (res.ok && res.discoveredTools) {
      const sec = mcpRugPullGuard.inspectAndRecord(target.id, res.discoveredTools);
      if (sec.drift?.hasDrift) {
        await agent.invalidateRuntimes();
      }
      return {
        ok: res.ok,
        latencyMs: res.latencyMs,
        message: res.message,
        toolsCount: res.discoveredTools.length,
        rugPullDrift: sec.drift,
      };
    }
    return { ok: res.ok, latencyMs: res.latencyMs, message: res.message };
  });
  handleTrusted("mcp:getSecurityStatus", (ev) => {
    assertTrustedIpcSender(ev);
    return mcpRugPullGuard.getAllStatus();
  });
  handleTrusted("mcp:trustBaseline", async (ev, serverId: string) => {
    assertTrustedIpcSender(ev);
    const updated = mcpRugPullGuard.trustLatest(serverId);
    if (updated) {
      await agent.invalidateRuntimes();
    }
    return updated;
  });

  // Skills
  handleTrusted("skills:list", (_ev, projectPath?: string | null) =>
    extensions.listSkills(projectPath),
  );
  handleTrusted("skills:toggle", (_ev, skillKey: string, enabled: boolean) =>
    extensions.toggleSkill(skillKey, enabled),
  );
  handleTrusted(
    "skills:save",
    (
      _ev,
      input: {
        scope: "global" | "project";
        projectPath?: string | null;
        filePath: string;
        relPath?: string | null;
        content: string;
      },
    ) => extensions.saveSkill(input),
  );
  handleTrusted(
    "skills:create",
    (
      _ev,
      input: {
        scope: "global" | "project";
        projectPath?: string | null;
        name: string;
        description: string;
        body: string;
      },
    ) => extensions.createSkill(input),
  );
  handleTrusted(
    "skills:importFolder",
    async (_ev, scope: "global" | "project", projectPath?: string | null) => {
      const folder = await pickFolderDialog("Select Skill Folder (containing SKILL.md)");
      if (!folder) return null;
      return await extensions.importSkillFromDirectory(folder, scope, projectPath);
    },
  );

  // Subagents (built-in + SQLite custom + ~/.agents/subagents & project markdown)
  handleTrusted("subagents:list", (_ev, projectPath?: string | null) =>
    extensions.listSubagents(projectPath),
  );
  handleTrusted(
    "subagents:create",
    async (
      _ev,
      input: {
        slug: string;
        name: string;
        description?: string;
        systemPrompt?: string;
        model?: string | null;
        permissionMode?: PermissionMode | null;
        tools?: string[];
        enabled?: boolean;
      },
    ) => {
      const res = await extensions.createSubagent(input);
      agent.invalidateCaches();
      return res;
    },
  );
  handleTrusted(
    "subagents:update",
    async (
      _ev,
      input: {
        id: string;
        slug?: string;
        name?: string;
        description?: string;
        systemPrompt?: string;
        model?: string | null;
        permissionMode?: PermissionMode | null;
        tools?: string[];
        enabled?: boolean;
      },
    ) => {
      const res = await extensions.updateSubagent(input);
      agent.invalidateCaches();
      return res;
    },
  );
  handleTrusted(
    "subagents:toggle",
    async (_ev, id: string, enabled: boolean, projectPath?: string | null) => {
      const res = await extensions.toggleSubagent(id, enabled, projectPath);
      agent.invalidateCaches();
      return res;
    },
  );
  handleTrusted(
    "subagents:setModel",
    async (_ev, id: string, model: string | null, projectPath?: string | null) => {
      const res = await extensions.setSubagentModel(id, model, projectPath);
      agent.invalidateCaches();
      return res;
    },
  );
  handleTrusted(
    "subagents:setThoughtLevel",
    async (_ev, id: string, thoughtLevel: string | null, projectPath?: string | null) => {
      const res = await extensions.setSubagentThoughtLevel(id, thoughtLevel, projectPath);
      agent.invalidateCaches();
      return res;
    },
  );
  handleTrusted("subagents:delete", async (_ev, id: string) => {
    await extensions.deleteSubagent(id);
    agent.invalidateCaches();
  });

  // Local Plugins
  handleTrusted("plugins:list", () => extensions.listPlugins());
  handleTrusted("plugins:toggle", async (_ev, pluginId: string, enabled: boolean) => {
    const next = await extensions.togglePlugin(pluginId, enabled);
    await agent.invalidateRuntimes();
    return next;
  });
  handleTrusted("plugins:importFolder", async () => {
    const folder = await pickFolderDialog(
      "Select Plugin Folder (containing manifest.json or plugin.json)",
    );
    if (!folder) return null;
    const loaded = await extensions.importPluginFolder(folder);
    await agent.invalidateRuntimes();
    recordAudit("plugin", "plugin.import_folder", `Imported plugin: ${loaded.manifest.name}`, {
      pluginId: loaded.manifest.id,
    });
    return loaded;
  });
  handleTrusted("plugins:importArchive", async () => {
    const win = getWindow();
    const opts = {
      title: "Import Plugin Archive (.zip / .piplug)",
      properties: ["openFile" as const],
      filters: [{ name: "Plugin Archives", extensions: ["zip", "piplug"] }],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    const archivePath = res.filePaths[0];
    if (!archivePath) return null;
    const loaded = await extensions.importPluginArchive(archivePath);
    await agent.invalidateRuntimes();
    recordAudit(
      "plugin",
      "plugin.import_archive",
      `Imported plugin archive: ${loaded.manifest.name}`,
      {
        pluginId: loaded.manifest.id,
      },
    );
    return loaded;
  });
  handleTrusted("plugins:createSample", async () => {
    const loaded = await extensions.createSamplePlugin();
    await agent.invalidateRuntimes();
    return loaded;
  });
  handleTrusted("plugins:listCatalog", () => extensions.listCatalog());
  handleTrusted("plugins:installCatalog", async (_ev, templateId: string) => {
    const loaded = await extensions.installCatalogPlugin(templateId);
    await agent.invalidateRuntimes();
    recordAudit(
      "plugin",
      "plugin.install_catalog",
      `Installed catalog plugin: ${loaded.manifest.name}`,
      {
        pluginId: loaded.manifest.id,
        templateId,
      },
    );
    return loaded;
  });
  handleTrusted("plugins:listReviews", () => extensions.listPluginReviews());
  handleTrusted(
    "plugins:upsertReview",
    (_ev, input: { pluginId: string; rating: number; notes: string }) =>
      extensions.upsertPluginReview(input.pluginId, input.rating, input.notes),
  );
  handleTrusted("plugins:uninstall", async (_ev, pluginId: string) => {
    const next = await extensions.uninstallPlugin(pluginId);
    await agent.invalidateRuntimes();
    recordAudit(
      "plugin",
      "plugin.uninstall",
      `Uninstalled plugin: ${pluginId}`,
      { pluginId },
      "warn",
    );
    return next;
  });

  // Local Installed Applications (Whitelist appId only)
  handleTrusted("localApps:list", (_ev, forceRefresh?: boolean) =>
    localApps.listApps(Boolean(forceRefresh)),
  );
  handleTrusted("localApps:openWorkspace", (ev, appId: string, workspacePath: string) => {
    assertTrustedIpcSender(ev);
    return localApps.openWorkspace(appId, workspacePath);
  });
  handleTrusted("localApps:launch", (_ev, appId: string) => localApps.launchApp(appId));

  // Sessions
  handleTrusted("sessions:list", (_ev, projectId?: string | null, includeArchived = false) =>
    host.call(
      "session.list",
      projectId === undefined ? { includeArchived } : { projectId, includeArchived },
    ),
  );
  handleTrusted(
    "sessions:create",
    async (
      _ev,
      input: {
        projectId: string | null;
        title?: string;
        backendId?: string | null;
        mode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
      },
    ) => {
      const created = await host.call("session.create", input);
      void agent.prewarm().catch(() => {});
      return created;
    },
  );
  handleTrusted(
    "sessions:update",
    async (
      _ev,
      input: {
        id: string;
        title?: string;
        mode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
        pinned?: boolean;
        archived?: boolean;
        fastMode?: boolean;
        titleSource?: "auto" | "user";
        customModeId?: string | null;
      },
    ) => {
      const normalized =
        input.title !== undefined && input.titleSource === undefined
          ? { ...input, titleSource: "user" as const }
          : input;
      const updated = await host.call("session.update", normalized);
      void onRefreshTray();
      return updated;
    },
  );
  handleTrusted(
    "sessions:switchBackend",
    async (_ev, input: { sessionId: string; backendId: string }) => {
      const updated = await agent.switchSessionBackend(input);
      recordAudit(
        "sessions",
        "session.switch_backend",
        `Switched session backend to ${updated.backendId ?? input.backendId}`,
        {
          sessionId: input.sessionId,
          backendId: updated.backendId ?? input.backendId,
        },
        "info",
        input.sessionId,
      );
      void onRefreshTray();
      return updated;
    },
  );
  handleTrusted("sessions:delete", async (_ev, id: string) => {
    await agent.closeSession(id);
    await host.call("session.delete", { id });
    void onRefreshTray();
  });
  handleTrusted("sessions:fork", (_ev, id: string, title?: string) =>
    host.call("session.fork", title ? { id, title } : { id }),
  );
  handleTrusted(
    "sessions:forkAtTurn",
    async (
      _ev,
      input: {
        sessionId: string;
        turnId: string;
        title?: string;
        createWorktree?: boolean;
      },
    ) => {
      const source = await host.call("session.get", { id: input.sessionId });
      if (!source) {
        throw new Error(`Session not found: ${input.sessionId}`);
      }
      let worktreePath: string | null = null;
      let worktreeBranch: string | null = null;
      let worktreeBaseBranch: string | null = null;
      let worktreeApplied = false;
      let warning: string | undefined;

      if (input.createWorktree && source.projectId) {
        const projects = await host.call("project.list", { includeArchived: true });
        const proj = projects.find((p) => p.id === source.projectId);
        const turns = await host.call("turn.list", { sessionId: input.sessionId });
        const targetTurn = turns.find((t) => t.id === input.turnId);
        const treeOid = targetTurn?.postTreeOid ?? targetTurn?.preTreeOid ?? null;

        if (proj && !proj.remoteHostId && proj.rootPath) {
          try {
            const wt = await host.call("worktree.provisionDir", {
              projectPath: proj.rootPath,
              baseBranch: source.worktreeBaseBranch ?? null,
            });
            worktreePath = wt.worktreePath;
            worktreeBranch = wt.branch;
            worktreeBaseBranch = wt.baseBranch;
            if (treeOid) {
              await host.call("review.applyTreeSnapshotToDir", {
                targetDir: wt.worktreePath,
                treeOid,
              });
              worktreeApplied = true;
            }
            void runWorktreeSetup({
              projectPath: proj.rootPath,
              worktreePath: wt.worktreePath,
              branch: wt.branch,
              onLog: (level, msg) => diagnosticsLogger?.log("main", level, msg),
            }).catch(() => {});
          } catch (err) {
            warning = `已分叉对话上下文，但创建隔离 Worktree 失败：${err instanceof Error ? err.message : String(err)}`;
          }
        } else {
          warning = "当前项目不支持本地 Git Worktree，已仅分叉对话上下文。";
        }
      }

      const forked = await host.call("session.forkAtTurn", {
        sessionId: input.sessionId,
        turnId: input.turnId,
        ...(input.title ? { title: input.title } : {}),
        worktreePath,
        worktreeBranch,
        worktreeBaseBranch,
      });
      void onRefreshTray();
      return {
        session: forked,
        worktreeApplied,
        ...(warning ? { warning } : {}),
      };
    },
  );
  handleTrusted(
    "sessions:branchAndTruncate",
    (
      _ev,
      input: {
        sessionId: string;
        fromBlockId?: string | null;
        fromTurnId?: string | null;
        branchTitle?: string | null;
      },
    ) => agent.branchAndTruncate(input),
  );
  handleTrusted(
    "sessions:exportSession",
    async (_ev, sessionId: string, format: "markdown" | "json" | "pdf" | "png") => {
      const session = await host.call("session.get", { id: sessionId });
      if (!session) throw new Error(`Session not found: ${sessionId}`);
      const [projects, turns, blocks, planApprovals, contextCheckpoints] = await Promise.all([
        host.call("project.list", { includeArchived: true }),
        host.call("turn.list", { sessionId }),
        host.call("transcript.list", { sessionId }),
        host.call("plan.list", { sessionId }),
        host.call("context.listCheckpoints", { sessionId }),
      ]);
      const project = session.projectId
        ? (projects.find((p) => p.id === session.projectId) ?? null)
        : null;
      const ext =
        format === "markdown" ? "md" : format === "pdf" ? "pdf" : format === "png" ? "png" : "json";
      const defaultFile = sanitizeExportFilename(session.title, ext);
      const win = getWindow();
      const saveOpts = {
        title:
          format === "markdown"
            ? "Export Session as Markdown"
            : format === "pdf"
              ? "Export Session as PDF"
              : format === "png"
                ? "Export Session as Long Image (PNG)"
                : "Export Session as JSON",
        defaultPath: path.join(os.homedir(), defaultFile),
        filters:
          format === "markdown"
            ? [{ name: "Markdown", extensions: ["md"] }]
            : format === "pdf"
              ? [{ name: "PDF Document", extensions: ["pdf"] }]
              : format === "png"
                ? [{ name: "PNG Image", extensions: ["png"] }]
                : [{ name: "JSON", extensions: ["json"] }],
      };
      const dialogRes = win
        ? await dialog.showSaveDialog(win, saveOpts)
        : await dialog.showSaveDialog(saveOpts);
      if (dialogRes.canceled || !dialogRes.filePath) {
        return { ok: false, canceled: true };
      }
      if (format === "pdf" || format === "png") {
        const html = buildSessionExportHtml(session, blocks);
        await exportSessionHtmlToBinary(html, format, dialogRes.filePath);
      } else {
        const bundle = { session, project, turns, blocks, planApprovals, contextCheckpoints };
        const output =
          format === "markdown" ? formatSessionAsMarkdown(bundle) : formatSessionAsJson(bundle);
        fs.writeFileSync(dialogRes.filePath, output, "utf8");
      }
      recordAudit(
        "session",
        "session.export",
        `Exported session "${session.title}" as ${format}`,
        { sessionId, format },
        "info",
        sessionId,
      );
      return { ok: true, filePath: dialogRes.filePath };
    },
  );
  handleTrusted(
    "sessions:buildContextPayload",
    async (ev, input: { sessionId: string; blockId?: string | null; maxChars?: number }) => {
      assertTrustedIpcSender(ev);
      const session = await host.call("session.get", { id: input.sessionId });
      if (!session) throw new Error(`Session not found: ${input.sessionId}`);
      const [projects, blocks, cfg] = await Promise.all([
        host.call("project.list", { includeArchived: true }).catch(() => []),
        host.call("transcript.list", { sessionId: input.sessionId }),
        agent.getConfig(),
      ]);
      const project = session.projectId
        ? (projects.find((p) => p.id === session.projectId) ?? null)
        : null;
      const built = buildSessionHandoffContext({
        session,
        blocks,
        project,
        focusBlockId: input.blockId ?? null,
        isRunning: agent.isSessionRunning(session.id),
        maxTotalChars: input.maxChars,
        locale: cfg.locale,
      });
      return {
        uri: built.uri,
        title: built.title,
        messageCount: built.messageCount,
        includedCount: built.includedCount,
        omittedCount: built.omittedCount,
        clipboardMarkdown: built.clipboardMarkdown,
        previewText: built.previewText,
      };
    },
  );
  handleTrusted(
    "sessions:dispatchToSession",
    async (
      ev,
      input: {
        sourceSessionId?: string | null;
        targetSessionId: string;
        message: string;
        mode?: "auto" | "queue" | "steer";
        includeSourceContext?: boolean;
        notifyWhenIdle?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const target = await host.call("session.get", { id: input.targetSessionId });
      if (!target) {
        return { ok: false, error: `Target session not found: ${input.targetSessionId}` };
      }
      if (target.archived) {
        return { ok: false, error: "Target session is archived and cannot receive messages." };
      }
      const trimmedMsg = input.message.trim();
      if (!trimmedMsg) {
        return { ok: false, error: "Message cannot be empty." };
      }
      let finalText = trimmedMsg;
      if (
        input.includeSourceContext &&
        input.sourceSessionId &&
        input.sourceSessionId !== input.targetSessionId
      ) {
        finalText = `agy-context://v1/session/${input.sourceSessionId}\n\n${trimmedMsg}`;
      }
      const mode = input.mode ?? "auto";
      const targetRunning = agent.isSessionRunning(target.id);
      const steer = mode === "steer" || (mode === "auto" && targetRunning);
      let idleSubId: string | null = null;
      if (input.notifyWhenIdle && input.sourceSessionId && input.sourceSessionId !== target.id) {
        const src = await host.call("session.get", { id: input.sourceSessionId }).catch(() => null);
        idleSubId = teamCoordination.subscribeWhenIdle({
          subscriberSessionId: input.sourceSessionId,
          subscriberTitle: src?.title ?? input.sourceSessionId,
          targetSessionId: target.id,
          targetTitle: target.title,
          note: trimmedMsg.slice(0, 120),
        }).id;
      }
      let res: { turnId: string; queued?: boolean };
      try {
        res = await agent.sendPrompt({
          sessionId: target.id,
          text: finalText,
          steer,
        });
      } catch (err) {
        if (idleSubId) teamCoordination.unsubscribeIdle(idleSubId);
        throw err;
      }
      recordAudit(
        "session",
        "session.cross_dispatch",
        `Dispatched message to session "${target.title}"${input.sourceSessionId ? ` from ${input.sourceSessionId}` : ""}`,
        {
          sourceSessionId: input.sourceSessionId ?? null,
          targetSessionId: target.id,
          mode,
          includeSourceContext: Boolean(input.includeSourceContext),
          notifyWhenIdle: Boolean(input.notifyWhenIdle),
          queued: Boolean(res.queued),
        },
        "info",
        target.id,
      );
      return { ok: true, turnId: res.turnId, queued: res.queued };
    },
  );
  handleTrusted(
    "sessions:broadcastToSessions",
    async (
      ev,
      input: {
        sourceSessionId?: string | null;
        targetSessionIds: string[];
        message: string;
        mode?: "auto" | "queue" | "steer";
        includeSourceContext?: boolean;
        notifyWhenIdle?: boolean;
        notifyMode?: "all" | "each";
      },
    ) => {
      assertTrustedIpcSender(ev);
      const srcSession =
        input.notifyWhenIdle && input.sourceSessionId
          ? await host.call("session.get", { id: input.sourceSessionId }).catch(() => null)
          : null;
      const targetList = Array.isArray(input.targetSessionIds) ? input.targetSessionIds : [];
      const effectiveNotifyMode: "all" | "each" =
        input.notifyMode === "each" || input.notifyMode === "all"
          ? input.notifyMode
          : targetList.length > 1
            ? "all"
            : "each";
      const batchId =
        input.notifyWhenIdle && effectiveNotifyMode === "all" && targetList.length > 1
          ? `batch_${crypto.randomBytes(4).toString("hex")}`
          : null;
      const summary = await dispatchBroadcastToSessions({
        sourceSessionId: input.sourceSessionId,
        targetSessionIds: targetList,
        message: input.message,
        mode: input.mode,
        includeSourceContext: input.includeSourceContext,
        getSession: (id) => host.call("session.get", { id }),
        isSessionRunning: (id) => agent.isSessionRunning(id),
        sendPrompt: async (args) => {
          let preSubId: string | null = null;
          if (
            input.notifyWhenIdle &&
            input.sourceSessionId &&
            args.sessionId !== input.sourceSessionId
          ) {
            const tSess = await host.call("session.get", { id: args.sessionId }).catch(() => null);
            preSubId = teamCoordination.subscribeWhenIdle({
              subscriberSessionId: input.sourceSessionId,
              subscriberTitle: srcSession?.title ?? input.sourceSessionId,
              targetSessionId: args.sessionId,
              targetTitle: tSess?.title ?? args.sessionId,
              note: input.message.trim().slice(0, 120),
              batchId,
              notifyMode: batchId ? "all" : "each",
            }).id;
          }
          try {
            return await agent.sendPrompt(args);
          } catch (err) {
            if (preSubId) teamCoordination.unsubscribeIdle(preSubId);
            throw err;
          }
        },
      });
      recordAudit(
        "session",
        "session.cross_broadcast",
        `Broadcast message to ${summary.results.length} session(s): ${summary.succeeded} succeeded, ${summary.queued} queued, ${summary.failed} failed`,
        {
          sourceSessionId: input.sourceSessionId ?? null,
          targetCount: summary.results.length,
          succeeded: summary.succeeded,
          queued: summary.queued,
          failed: summary.failed,
          mode: input.mode ?? "auto",
          includeSourceContext: Boolean(input.includeSourceContext),
        },
        summary.failed > 0 ? "warn" : "info",
        input.sourceSessionId ?? undefined,
      );
      return summary;
    },
  );
  handleTrusted(
    "sessions:collectRepliesSummary",
    async (
      ev,
      input: {
        targetSessionId?: string | null;
        sourceSessionIds: string[];
        turnIdBySession?: Record<string, string>;
        broadcastPrompt?: string | null;
        action: "preview" | "insert_record" | "synthesize_with_ai";
      },
    ) => {
      assertTrustedIpcSender(ev);
      const uniqueIds: string[] = [];
      const seen = new Set<string>();
      for (const rawId of Array.isArray(input.sourceSessionIds) ? input.sourceSessionIds : []) {
        const id = rawId.trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        uniqueIds.push(id);
        if (uniqueIds.length >= 12) break;
      }
      if (uniqueIds.length === 0) {
        return {
          ok: false,
          totalSessions: 0,
          completedCount: 0,
          runningCount: 0,
          emptyCount: 0,
          digestMarkdown: "",
          synthesisPrompt: "",
          error: "No source sessions provided.",
        };
      }

      const cfg = await agent.getConfig();
      const loaded = await Promise.all(
        uniqueIds.map(async (sid) => {
          const sess = await host.call("session.get", { id: sid }).catch(() => null);
          if (!sess) return null;
          const blocks = await host.call("transcript.list", { sessionId: sid }).catch(() => []);
          return {
            session: sess,
            blocks,
            isRunning: agent.isSessionRunning(sid),
            turnId: input.turnIdBySession?.[sid] ?? null,
          };
        }),
      );
      const entries = loaded.filter((e): e is NonNullable<typeof e> => e !== null);
      if (entries.length === 0) {
        return {
          ok: false,
          totalSessions: 0,
          completedCount: 0,
          runningCount: 0,
          emptyCount: 0,
          digestMarkdown: "",
          synthesisPrompt: "",
          error: "None of the source sessions could be loaded.",
        };
      }

      const digest = buildMultiSessionRepliesDigest({
        entries,
        broadcastPrompt: input.broadcastPrompt ?? null,
        locale: cfg.locale,
      });

      if (input.action === "insert_record") {
        const targetId = input.targetSessionId?.trim();
        if (!targetId) {
          return { ok: false, ...digest, error: "targetSessionId is required." };
        }
        const targetSess = await host.call("session.get", { id: targetId }).catch(() => null);
        if (!targetSess) {
          return { ok: false, ...digest, error: `Target session not found: ${targetId}` };
        }
        if (targetSess.archived) {
          return { ok: false, ...digest, error: "Target session is archived." };
        }
        await host.call("transcript.appendBlock", {
          sessionId: targetId,
          role: "assistant",
          kind: "text",
          payload: { text: digest.digestMarkdown },
        });
        recordAudit(
          "session",
          "session.broadcast_summary_inserted",
          `Inserted multi-session replies digest (${entries.length} sessions) into ${targetId}`,
          { targetSessionId: targetId, sourceCount: entries.length },
          "info",
          targetId,
        );
        return { ok: true, ...digest };
      }

      if (input.action === "synthesize_with_ai") {
        const targetId = input.targetSessionId?.trim();
        if (!targetId) {
          return { ok: false, ...digest, error: "targetSessionId is required." };
        }
        const targetSess = await host.call("session.get", { id: targetId }).catch(() => null);
        if (!targetSess) {
          return { ok: false, ...digest, error: `Target session not found: ${targetId}` };
        }
        if (targetSess.archived) {
          return { ok: false, ...digest, error: "Target session is archived." };
        }
        const res = await agent.sendPrompt({
          sessionId: targetId,
          text: digest.synthesisPrompt,
        });
        recordAudit(
          "session",
          "session.broadcast_summary_synthesized",
          `Sent multi-session replies synthesis (${entries.length} sessions) to ${targetId}`,
          { targetSessionId: targetId, sourceCount: entries.length, queued: Boolean(res.queued) },
          "info",
          targetId,
        );
        return { ok: true, ...digest, turnId: res.turnId, queued: Boolean(res.queued) };
      }

      return { ok: true, ...digest };
    },
  );
  handleTrusted("sessions:scanImportSources", async () => {
    const existing = await host.call("session.list", { includeArchived: true });
    const importedKeys = new Set<string>();
    for (const s of existing) {
      if (s.importSource && s.importExternalId) {
        importedKeys.add(`${s.importSource}:${s.importExternalId}`);
      }
    }
    return scanLocalExternalSessions({ alreadyImportedKeys: importedKeys });
  });
  handleTrusted(
    "sessions:importSessions",
    async (
      _ev,
      items: Array<{ source: ImportSourceKind; filePath: string; externalId?: string }>,
    ) => {
      const safeItems = Array.isArray(items)
        ? items.filter(
            (item) =>
              item &&
              typeof item === "object" &&
              typeof item.filePath === "string" &&
              item.filePath.trim().length > 0,
          )
        : [];
      const res = await importExternalSessionsToHost(host, safeItems);
      recordAudit(
        "session",
        "session.import",
        `Imported ${res.importedCount} external session(s)`,
        {
          importedCount: res.importedCount,
          skippedCount: res.skippedCount,
        },
      );
      void onRefreshTray();
      return res;
    },
  );
  handleTrusted("sessions:importFile", async (_ev, source: ImportSourceKind | "auto" = "auto") => {
    const win = getWindow();
    const openOpts = {
      title: "Select External Session File (JSON / JSONL)",
      properties: ["openFile", "multiSelections"] as Array<"openFile" | "multiSelections">,
      filters: [{ name: "Session Files", extensions: ["jsonl", "json"] }],
    };
    const picked = win
      ? await dialog.showOpenDialog(win, openOpts)
      : await dialog.showOpenDialog(openOpts);
    if (picked.canceled || picked.filePaths.length === 0) return null;
    const res = await importExternalSessionsToHost(
      host,
      picked.filePaths.map((filePath) => ({ source, filePath })),
    );
    recordAudit("session", "session.import_file", `Imported ${res.importedCount} session file(s)`, {
      importedCount: res.importedCount,
      skippedCount: res.skippedCount,
    });
    void onRefreshTray();
    return res;
  });
  handleTrusted(
    "search:transcripts",
    (_ev, query: string, projectId?: string | null, limit?: number) =>
      host.call("search.transcripts", { query, projectId: projectId ?? null, limit }),
  );
  handleTrusted("notifications:list", (_ev, unreadOnly?: boolean, limit?: number) =>
    host.call("notification.list", { unreadOnly, limit }),
  );
  handleTrusted("notifications:markRead", async (_ev, id: string) => {
    const res = await host.call("notification.markRead", { id });
    void onSyncTaskbarBadge();
    return res;
  });
  handleTrusted("notifications:markAllRead", async () => {
    const res = await host.call("notification.markAllRead", {});
    void onSyncTaskbarBadge();
    return res;
  });
  handleTrusted("notifications:clear", async () => {
    const res = await host.call("notification.clear", {});
    void onSyncTaskbarBadge();
    return res;
  });
  handleTrusted(
    "native:respondCloseRequest",
    (
      _ev,
      input: {
        action: "tray" | "daemon" | "quit" | "cancel";
        remember?: boolean;
        behavior?: CloseBehavior;
      },
    ) => onRespondCloseRequest(input),
  );
  handleTrusted("native:getLauncherStatus", () => launcher.getStatus());
  handleTrusted("native:launcherExecute", (_ev, action: LauncherAction) => {
    launcher.execute(action);
  });
  handleTrusted("native:launcherHide", () => {
    launcher.hide();
  });
  handleTrusted("native:refreshTray", () => onRefreshTray());
  const resolveSessionWorkspaceForImages = async (sessionId: string): Promise<string | null> => {
    const sess = await host.call("session.get", { id: sessionId }).catch(() => null);
    if (!sess) return null;
    if (sess.worktreePath?.trim()) return sess.worktreePath.trim();
    if (sess.projectId) {
      const projects = await host.call("project.list", { includeArchived: true }).catch(() => []);
      const proj = projects.find((p) => p.id === sess.projectId);
      if (proj?.rootPath?.trim()) return proj.rootPath.trim();
    }
    return null;
  };
  handleTrusted(
    "sessions:getTranscript",
    async (_ev, sessionId: string, options?: { limit?: number; beforeSeq?: number | null }) => {
      const usePage = typeof options?.limit === "number" && options.limit > 0;
      const [turns, blockData, planApprovals, workspacePath] = await Promise.all([
        host.call("turn.list", { sessionId }),
        usePage
          ? host.call("transcript.listPage", {
              sessionId,
              limit: options.limit,
              beforeSeq: options.beforeSeq ?? null,
            })
          : host.call("transcript.list", { sessionId }),
        host.call("plan.list", { sessionId }),
        resolveSessionWorkspaceForImages(sessionId),
      ]);
      const blocks = Array.isArray(blockData) ? blockData : blockData.blocks;
      agent.approveToolImagesFromBlocks(blocks, workspacePath);
      const hasMoreBlocks = Array.isArray(blockData) ? false : blockData.hasMore;
      const totalBlockCount = Array.isArray(blockData) ? blocks.length : blockData.totalCount;
      const oldestBlockSeq = Array.isArray(blockData)
        ? (blocks[0]?.seq ?? null)
        : blockData.oldestSeq;
      return {
        turns,
        blocks,
        hasMoreBlocks,
        totalBlockCount,
        oldestBlockSeq,
        planApprovals,
        pendingPermissions: agent.getPendingPermissionsForSession(sessionId),
        pendingAsks: agent.getPendingAsksForSession(sessionId),
        queuedPrompts: agent.getQueuedPromptsForSession(sessionId),
      };
    },
  );
  handleTrusted(
    "sessions:loadOlderBlocks",
    async (_ev, sessionId: string, beforeSeq: number, limit?: number) => {
      const [page, workspacePath] = await Promise.all([
        host.call("transcript.listPage", {
          sessionId,
          beforeSeq,
          limit: limit ?? 120,
        }),
        resolveSessionWorkspaceForImages(sessionId),
      ]);
      agent.approveToolImagesFromBlocks(page.blocks, workspacePath);
      return page;
    },
  );
  handleTrusted(
    "sessions:askSideChat",
    (
      ev,
      input: {
        sessionId: string;
        question: string;
        quote?: string | null;
        history?: Array<{ role: "user" | "assistant"; text: string }>;
        modelId?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return agent.askSideChat(input);
    },
  );

  // Agent
  handleTrusted("agent:sendPrompt", (_ev, input: SendPromptInput) => agent.sendPrompt(input));
  handleTrusted("agent:preattachSession", (_ev, sessionId: string) => {
    agent.schedulePreattachSession(sessionId);
  });
  handleTrusted("agent:removeQueuedPrompt", (_ev, sessionId: string, queueItemId: string) => {
    agent.removeQueuedPrompt(sessionId, queueItemId);
  });
  handleTrusted("agent:steerQueuedPrompt", (_ev, sessionId: string, queueItemId: string) =>
    agent.steerQueuedPrompt(sessionId, queueItemId),
  );
  handleTrusted("agent:cancelTurn", (_ev, sessionId: string) => agent.cancelTurn(sessionId));
  handleTrusted(
    "agent:respondPermission",
    async (
      _ev,
      input: {
        requestId: string;
        decision: "allow_once" | "allow_session" | "deny";
        optionId?: string;
      },
    ) => {
      recordAudit(
        "permission",
        `permission.${input.decision}`,
        `Permission decision: ${input.decision}`,
        {
          requestId: input.requestId,
          decision: input.decision,
        },
      );
      return await agent.respondPermission(input);
    },
  );
  handleTrusted(
    "agent:respondAsk",
    (_ev, input: { requestId: string; optionIds: string[]; customAnswer?: string }) =>
      agent.respondAsk(input),
  );
  handleTrusted(
    "agent:resolvePlan",
    (
      _ev,
      input: {
        approvalId: string;
        decision: "approved" | "rejected";
        permissionMode?: PermissionMode;
      },
    ) => agent.resolvePlan(input),
  );
  const approvedImageAttachmentPaths = new Set<string>();
  const approvedFileAttachmentPaths = new Set<string>();

  handleTrusted("agent:pickAttachments", async (): Promise<AttachmentInput[]> => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openFile", "multiSelections"],
          title: "Attach Files or Images",
        })
      : await dialog.showOpenDialog({
          properties: ["openFile", "multiSelections"],
          title: "Attach Files or Images",
        });
    if (res.canceled) return [];
    return res.filePaths.map((filePath) => {
      const { mimeType, type } = mimeFromExt(filePath);
      const resolved = path.resolve(filePath);
      if (type === "image") {
        approvedImageAttachmentPaths.add(resolved);
      } else {
        approvedFileAttachmentPaths.add(resolved);
      }
      return {
        name: path.basename(filePath),
        path: filePath,
        mimeType,
        type,
      };
    });
  });
  handleTrusted(
    "agent:savePastedImage",
    async (
      _ev,
      input: { dataBase64: string; mimeType: string; name?: string },
    ): Promise<AttachmentInput> => {
      // Persist inside activeDataDir (not os.tmpdir()/agy-d-paste which sweepStaleTempDirs deletes after 6h)
      const pasteDir = path.join(activeDataDir, "pasted-images");
      fs.mkdirSync(pasteDir, { recursive: true });
      const ext =
        input.mimeType === "image/jpeg"
          ? ".jpg"
          : input.mimeType === "image/webp"
            ? ".webp"
            : input.mimeType === "image/gif"
              ? ".gif"
              : ".png";
      const uniquePrefix = `paste-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
      const sanitizedBase = input.name?.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
      const fileName = sanitizedBase ? `${uniquePrefix}-${sanitizedBase}` : `${uniquePrefix}${ext}`;
      const filePath = path.join(pasteDir, fileName);
      const buf = Buffer.from(input.dataBase64, "base64");
      fs.writeFileSync(filePath, buf);
      approvedImageAttachmentPaths.add(path.resolve(filePath));
      return {
        name: fileName,
        path: filePath,
        mimeType: input.mimeType || "image/png",
        type: "image",
      };
    },
  );
  handleTrusted(
    "agent:inspectDroppedFiles",
    async (ev, filePaths: string[]): Promise<AttachmentInput[]> => {
      assertTrustedIpcSender(ev);
      const out: AttachmentInput[] = [];
      for (const filePath of filePaths) {
        if (!filePath || typeof filePath !== "string") continue;
        try {
          const stat = fs.statSync(filePath);
          if (!stat.isFile()) continue;
          const { mimeType, type } = mimeFromExt(filePath);
          const resolved = path.resolve(filePath);
          if (type === "image") {
            approvedImageAttachmentPaths.add(resolved);
          } else {
            approvedFileAttachmentPaths.add(resolved);
          }
          out.push({
            name: path.basename(filePath),
            path: filePath,
            mimeType,
            type,
          });
        } catch {
          // ignore unreadable dropped paths
        }
      }
      return out;
    },
  );

  // Workspace Files
  handleTrusted(
    "files:listTree",
    async (_ev, projectPath: string, relDir?: string, maxDepth?: number) => {
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
      return host.call("files.listTree", { projectPath: verifiedPath, relDir, maxDepth });
    },
  );
  handleTrusted("files:readText", async (_ev, projectPath: string, relPath: string) => {
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("files.readText", { projectPath: verifiedPath, relPath });
  });
  handleTrusted(
    "files:writeText",
    async (ev, projectPath: string, relPath: string, content: string) => {
      assertTrustedIpcSender(ev);
      try {
        const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
        const res = await host.call("files.writeText", {
          projectPath: verifiedPath,
          relPath,
          content,
        });
        return { ok: true, byteLength: res.byteLength };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );
  handleTrusted(
    "files:searchContent",
    async (
      ev,
      input: {
        projectPath: string;
        query: string;
        isRegex?: boolean;
        caseSensitive?: boolean;
        maxMatches?: number;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(input.projectPath);
      return searchWorkspaceContent({ ...input, projectPath: verifiedPath });
    },
  );
  handleTrusted(
    "files:readImageDataUrl",
    async (ev, src: string, workspacePath?: string | null) => {
      assertTrustedIpcSender(ev);
      const projects = await host.call("project.list", { includeArchived: true }).catch(() => []);
      const projectRoots = projects.flatMap((p) => [p.rootPath, ...p.roots.map((r) => r.path)]);
      const combinedApproved = new Set([
        ...approvedImageAttachmentPaths,
        ...agent.getApprovedToolImagePaths(),
      ]);
      return resolveLocalImageToDataUrl(src, {
        workspacePath: workspacePath ?? null,
        allowedRoots: [
          path.join(activeDataDir, "browser-screenshots"),
          path.join(activeDataDir, "pasted-images"),
          path.join(activeDataDir, "profiles"),
          path.join(activeDataDir, "remote-attachments"),
          ...projectRoots,
        ],
        approvedFiles: combinedApproved,
      });
    },
  );
  handleTrusted(
    "files:copyRichMessage",
    async (
      ev,
      input: {
        text: string;
        imagePaths?: string[];
        workspacePath?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const cleanText = typeof input.text === "string" ? input.text : "";
      const rawPaths = Array.isArray(input.imagePaths)
        ? input.imagePaths
            .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
            .slice(0, 10)
        : [];
      const dataUrls: string[] = [];
      if (rawPaths.length > 0) {
        const projects = await host.call("project.list", { includeArchived: true }).catch(() => []);
        const projectRoots = projects.flatMap((p) => [p.rootPath, ...p.roots.map((r) => r.path)]);
        const allowedRoots = [
          path.join(activeDataDir, "browser-screenshots"),
          path.join(activeDataDir, "pasted-images"),
          path.join(activeDataDir, "profiles"),
          path.join(activeDataDir, "remote-attachments"),
          ...projectRoots,
        ];
        const combinedApproved = new Set([
          ...approvedImageAttachmentPaths,
          ...agent.getApprovedToolImagePaths(),
        ]);
        for (const src of rawPaths) {
          const resolved = resolveLocalImageToDataUrl(src, {
            workspacePath: input.workspacePath ?? null,
            allowedRoots,
            approvedFiles: combinedApproved,
          });
          if (resolved.ok && resolved.dataUrl) {
            dataUrls.push(resolved.dataUrl);
          }
        }
      }
      if (dataUrls.length === 0) {
        await clipboard.writeText(cleanText);
        return { ok: true, copiedImages: 0 };
      }
      const html = buildRichClipboardHtml(cleanText, dataUrls);
      const firstImage = nativeImage.createFromDataURL(dataUrls[0] ?? "");
      const itemData: Record<string, string | Blob> = {
        "text/plain": cleanText,
      };
      if (html) {
        itemData["text/html"] = html;
      }
      if (!firstImage.isEmpty()) {
        itemData["image/png"] = new Blob([new Uint8Array(firstImage.toPNG())], {
          type: "image/png",
        });
      }
      await clipboard.write([new ClipboardItem(itemData)]);
      return { ok: true, copiedImages: dataUrls.length };
    },
  );
  handleTrusted("files:copyImageDataUrl", async (ev, dataUrl: string) => {
    assertTrustedIpcSender(ev);
    const cleaned = typeof dataUrl === "string" ? dataUrl.trim() : "";
    if (!/^data:image\/(png|jpeg|jpg|webp|gif|bmp|avif);base64,/i.test(cleaned)) {
      return { ok: false, error: "Invalid image data URL." };
    }
    const img = nativeImage.createFromDataURL(cleaned);
    if (img.isEmpty()) {
      return { ok: false, error: "Failed to decode image data." };
    }
    await clipboard.write([
      new ClipboardItem({
        "image/png": new Blob([new Uint8Array(img.toPNG())], { type: "image/png" }),
      }),
    ]);
    return { ok: true };
  });
  handleTrusted(
    "files:saveImageAs",
    async (ev, input: { dataUrl: string; defaultName?: string }) => {
      assertTrustedIpcSender(ev);
      const cleaned = typeof input?.dataUrl === "string" ? input.dataUrl.trim() : "";
      const match =
        /^data:image\/(png|jpeg|jpg|webp|gif|bmp|avif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(cleaned);
      if (!match) {
        return { ok: false, error: "Invalid image data URL." };
      }
      const rawExt =
        (match[1] ?? "png").toLowerCase() === "jpeg" ? "jpg" : (match[1] ?? "png").toLowerCase();
      const baseName = (input.defaultName?.trim() || `agy-image-${Date.now()}`)
        .replace(/[<>:"/\\|?*]+/g, "-")
        .replace(/\.(png|jpe?g|webp|gif|bmp|avif)$/i, "");
      const win = getWindow();
      const saveOpts: Electron.SaveDialogOptions = {
        defaultPath: `${baseName}.${rawExt}`,
        filters: [
          { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] },
          { name: "All Files", extensions: ["*"] },
        ],
      };
      const result = win
        ? await dialog.showSaveDialog(win, saveOpts)
        : await dialog.showSaveDialog(saveOpts);
      if (result.canceled || !result.filePath) {
        return { ok: false, canceled: true };
      }
      const buf = Buffer.from((match[2] ?? "").replace(/\s+/g, ""), "base64");
      await fs.promises.writeFile(result.filePath, buf);
      return { ok: true, savedPath: result.filePath };
    },
  );

  const SAFE_PREVIEW_DOC_EXTS = new Set([
    ".xlsx",
    ".csv",
    ".tsv",
    ".docx",
    ".pptx",
    ".pdf",
    ".html",
    ".htm",
  ]);
  const SAFE_SYSTEM_OPEN_DOC_EXTS = new Set([
    ".xlsx",
    ".xls",
    ".csv",
    ".tsv",
    ".docx",
    ".doc",
    ".pptx",
    ".ppt",
    ".pdf",
    ".txt",
    ".md",
    ".rtf",
  ]);

  const resolveAllowedDocumentPath = async (
    rawFilePath: string,
    workspacePath: string | null | undefined,
    allowedExts: Set<string>,
  ): Promise<{ ok: true; filePath: string; ext: string } | { ok: false; error: string }> => {
    const trimmed = typeof rawFilePath === "string" ? rawFilePath.trim() : "";
    if (!trimmed) return { ok: false, error: "File path is required." };
    if (UNC_PATH_RE.test(trimmed)) {
      return { ok: false, error: "UNC network paths are not allowed." };
    }

    let candidate: string;
    if (/^file:\/\//i.test(trimmed) || path.isAbsolute(trimmed)) {
      candidate = normalizeLocalPreviewFilePath(trimmed);
      if (!candidate || UNC_PATH_RE.test(candidate)) {
        return { ok: false, error: "UNC network paths are not allowed." };
      }
    } else if (workspacePath) {
      if (trimmed.split(/[/\\]/).includes("..")) {
        return { ok: false, error: "Invalid relative document path." };
      }
      candidate = path.resolve(workspacePath, trimmed);
      if (UNC_PATH_RE.test(candidate)) {
        return { ok: false, error: "UNC network paths are not allowed." };
      }
    } else {
      return { ok: false, error: "Relative path requires an active workspace." };
    }

    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
      return { ok: false, error: `Document not found: ${path.basename(candidate)}` };
    }
    const ext = path.extname(candidate).toLowerCase();
    if (!allowedExts.has(ext)) {
      return { ok: false, error: `Unsupported document format: ${ext || "unknown"}` };
    }

    const resolved = path.resolve(candidate);
    const [projects, sessions] = await Promise.all([
      host.call("project.list", { includeArchived: true }).catch(() => []),
      host.call("session.list", { includeArchived: true }).catch(() => []),
    ]);
    const projectRoots = projects.flatMap((p) => [p.rootPath, ...p.roots.map((r) => r.path)]);
    const worktreeRoots = sessions
      .map((s) => s.worktreePath)
      .filter((p): p is string => typeof p === "string" && p.trim().length > 0);
    const allowedRoots = [
      ...projectRoots,
      ...worktreeRoots,
      path.join(activeDataDir, "profiles"),
      path.join(activeDataDir, "pasted-images"),
      path.join(activeDataDir, "preview-artifacts"),
      path.join(activeDataDir, "attachments"),
    ].filter((r) => typeof r === "string" && r.trim().length > 0);

    const isApproved =
      approvedFileAttachmentPaths.has(resolved) ||
      allowedRoots.some((root) => isPathWithinAllowedRoot(root, resolved));
    if (!isApproved) {
      return { ok: false, error: "Access denied: file is outside allowed directories." };
    }

    return { ok: true, filePath: fs.realpathSync(resolved), ext };
  };

  handleTrusted(
    "files:previewDocument",
    async (
      ev,
      input: { filePath: string; workspacePath?: string | null; title?: string; isDark?: boolean },
    ) => {
      assertTrustedIpcSender(ev);
      const checked = await resolveAllowedDocumentPath(
        input?.filePath ?? "",
        input?.workspacePath,
        SAFE_PREVIEW_DOC_EXTS,
      );
      if (!checked.ok) return { ok: false, error: checked.error };

      const { filePath, ext } = checked;
      const title = input?.title?.trim() || path.basename(filePath);
      const isDark = input?.isDark ?? true;

      try {
        if (ext === ".html" || ext === ".htm") {
          const state = await preview.openPreviewHtml({
            filePath,
            title,
            workspacePath: path.dirname(filePath),
          });
          const active = state.tabs.find((t) => t.tabId === state.activeTabId);
          return { ok: true, url: active?.url, title, kind: "html" };
        }

        if (ext === ".pdf") {
          const state = await preview.openLocalPdf({
            filePath,
            title,
            extraRoots: [path.dirname(filePath)],
          });
          const active = state.tabs.find((t) => t.tabId === state.activeTabId);
          return { ok: true, url: active?.url, title, kind: "pdf" };
        }

        const stat = fs.statSync(filePath);
        if (stat.size > 25 * 1024 * 1024) {
          return {
            ok: false,
            error: "Document exceeds 25MB preview limit. Use system app to open.",
          };
        }

        let html = "";
        let kind = "document";
        if (ext === ".xlsx") {
          const parsed = parseXlsxBuffer(await fs.promises.readFile(filePath), {
            maxRowsPerSheet: 500,
            maxCols: 60,
          });
          html = renderSpreadsheetPreviewHtml(parsed, title, filePath, isDark);
          kind = "excel";
        } else if (ext === ".csv" || ext === ".tsv") {
          const rawText = await fs.promises.readFile(filePath, "utf8");
          const parsed = parseDelimitedText(rawText, ext === ".tsv" ? "\t" : ",", {
            maxRows: 500,
            maxCols: 60,
            sheetName: path.basename(filePath),
          });
          html = renderSpreadsheetPreviewHtml(parsed, title, filePath, isDark);
          kind = "excel";
        } else if (ext === ".docx") {
          const parsed = parseDocxBuffer(await fs.promises.readFile(filePath));
          html = renderWordPreviewHtml(parsed, title, filePath, isDark);
          kind = "word";
        } else if (ext === ".pptx") {
          const parsed = parsePptxBuffer(await fs.promises.readFile(filePath));
          html = renderPresentationPreviewHtml(parsed, title, filePath, isDark);
          kind = "ppt";
        }

        if (!html) {
          return { ok: false, error: `Preview not available for ${ext}` };
        }

        const state = await preview.openPreviewHtml({ html, title });
        const active = state.tabs.find((t) => t.tabId === state.activeTabId);
        return { ok: true, url: active?.url, title, kind };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );

  handleTrusted(
    "files:openWithSystemApp",
    async (ev, filePath: string, workspacePath?: string | null) => {
      assertTrustedIpcSender(ev);
      const checked = await resolveAllowedDocumentPath(
        filePath,
        workspacePath,
        SAFE_SYSTEM_OPEN_DOC_EXTS,
      );
      if (!checked.ok) return { ok: false, error: checked.error };
      const errMsg = await shell.openPath(checked.filePath);
      if (errMsg) return { ok: false, error: errMsg };
      return { ok: true };
    },
  );

  handleTrusted(
    "files:saveDocumentAs",
    async (
      ev,
      input: { filePath: string; workspacePath?: string | null; defaultName?: string },
    ) => {
      assertTrustedIpcSender(ev);
      const checked = await resolveAllowedDocumentPath(
        input?.filePath ?? "",
        input?.workspacePath,
        SAFE_SYSTEM_OPEN_DOC_EXTS,
      );
      if (!checked.ok) return { ok: false, error: checked.error };
      const extNoDot = checked.ext.replace(/^\./, "");
      const suggestedName = (input?.defaultName?.trim() || path.basename(checked.filePath)).replace(
        /[<>:"/\\|?*]+/g,
        "-",
      );
      const win = getWindow();
      const saveOpts: Electron.SaveDialogOptions = {
        defaultPath: suggestedName,
        filters: [
          ...(extNoDot ? [{ name: extNoDot.toUpperCase(), extensions: [extNoDot] }] : []),
          { name: "All Files", extensions: ["*"] },
        ],
      };
      const result = win
        ? await dialog.showSaveDialog(win, saveOpts)
        : await dialog.showSaveDialog(saveOpts);
      if (result.canceled || !result.filePath) {
        return { ok: false, canceled: true };
      }
      await fs.promises.copyFile(checked.filePath, result.filePath);
      return { ok: true, savedPath: result.filePath };
    },
  );
  handleTrusted("files:searchNames", (_ev, projectPath: string, query: string, limit?: number) =>
    host.call("files.searchNames", { projectPath, query, limit }),
  );
  handleTrusted("files:searchDirs", (_ev, projectPath: string, query: string, limit?: number) =>
    host.call("files.searchDirs", { projectPath, query, limit }),
  );

  // Batch 6: Custom Modes, Mode Runs, Persistent Todos, Background Tasks, Artifacts, Gen-UI
  handleTrusted("modes:list", () => host.call("modes.list", {}));
  handleTrusted(
    "modes:create",
    (
      _ev,
      input: {
        slug: string;
        name: string;
        description?: string;
        systemPrompt?: string;
        defaultMaxTurns?: number;
        defaultMaxTokens?: number;
        permissionMode?: PermissionMode | null;
      },
    ) => host.call("modes.create", input),
  );
  handleTrusted(
    "modes:update",
    (
      _ev,
      input: {
        id: string;
        slug?: string;
        name?: string;
        description?: string;
        systemPrompt?: string;
        defaultMaxTurns?: number;
        defaultMaxTokens?: number;
        permissionMode?: PermissionMode | null;
      },
    ) => host.call("modes.update", input),
  );
  handleTrusted("modes:delete", async (_ev, id: string) => {
    await host.call("modes.delete", { id });
  });

  handleTrusted("modeRun:get", (_ev, sessionId: string) => host.call("modeRun.get", { sessionId }));
  handleTrusted(
    "modeRun:start",
    (
      _ev,
      input: {
        sessionId: string;
        modeId: string;
        input?: string;
        maxTurns?: number | null;
        maxTokens?: number | null;
      },
    ) => host.call("modeRun.start", input),
  );
  handleTrusted("modeRun:pause", async (_ev, id: string, waitReason?: string | null) => {
    const updated = await host.call("modeRun.pause", { id, waitReason: waitReason ?? null });
    if (agent.isSessionRunning(updated.sessionId)) {
      await agent.cancelTurn(updated.sessionId).catch(() => {});
    }
    return updated;
  });
  handleTrusted("modeRun:resume", (_ev, id: string) => host.call("modeRun.resume", { id }));
  handleTrusted("modeRun:stop", async (_ev, id: string) => {
    const updated = await host.call("modeRun.stop", { id });
    if (agent.isSessionRunning(updated.sessionId)) {
      await agent.cancelTurn(updated.sessionId).catch(() => {});
    }
    return updated;
  });
  handleTrusted(
    "modeRun:updateBudget",
    (_ev, input: { id: string; maxTurns?: number | null; maxTokens?: number | null }) =>
      host.call("modeRun.updateBudget", input),
  );
  handleTrusted(
    "modeRun:finish",
    async (_ev, id: string, completionReport: Record<string, unknown>) => {
      const updated = await host.call("modeRun.finish", { id, completionReport });
      if (agent.isSessionRunning(updated.sessionId)) {
        await agent.cancelTurn(updated.sessionId).catch(() => {});
      }
      return updated;
    },
  );

  handleTrusted("todos:list", (_ev, sessionId: string) => host.call("todo.list", { sessionId }));
  handleTrusted(
    "todos:replace",
    (
      _ev,
      sessionId: string,
      todos: Array<{
        id?: string;
        content: string;
        status?:
          | "pending"
          | "in_progress"
          | "completed"
          | "cancelled"
          | "done"
          | "skipped"
          | "failed";
        priority?: "high" | "medium" | "low";
      }>,
    ) => host.call("todo.replace", { sessionId, todos }),
  );
  handleTrusted("todos:toggle", (_ev, sessionId: string, todoId: string) =>
    host.call("todo.toggle", { sessionId, todoId }),
  );
  handleTrusted("todos:clear", async (_ev, sessionId: string) => {
    await host.call("todo.clear", { sessionId });
  });

  handleTrusted(
    "bg:start",
    async (ev, input: { sessionId: string; cwd: string; command: string }) => {
      assertTrustedIpcSender(ev);
      const [cfg, existing] = await Promise.all([agent.getConfig(), host.call("bg.list", {})]);
      const runningCount = existing.filter((t) => t.status === "running").length;
      const budget = checkConcurrencyBudget({
        activeCount: runningCount,
        requestedCount: 1,
        maxAllowed: cfg.maxConcurrentBgTasks,
        resourceLabel: "Background task",
      });
      if (!budget.ok) {
        throw new Error(budget.error);
      }
      const started = await host.call("bg.start", input);
      recordAudit(
        "background",
        "bg.start",
        `Started background command: ${input.command.slice(0, 120)}`,
        { cwd: input.cwd, taskId: started.id },
        "info",
        input.sessionId,
      );
      return started;
    },
  );
  handleTrusted("bg:list", (_ev, sessionId?: string) =>
    host.call("bg.list", sessionId ? { sessionId } : {}),
  );
  handleTrusted("bg:getOutput", (_ev, id: string) => host.call("bg.getOutput", { id }));
  handleTrusted("bg:stop", (_ev, id: string) => host.call("bg.stop", { id }));
  handleTrusted("bg:remove", async (_ev, id: string) => {
    await host.call("bg.remove", { id });
  });

  handleTrusted("artifacts:list", (_ev, sessionId?: string, limit?: number) =>
    host.call("artifacts.list", { ...(sessionId ? { sessionId } : {}), limit }),
  );
  handleTrusted(
    "artifacts:upsert",
    (_ev, input: { sessionId: string; path: string; op?: string; turnId?: string | null }) =>
      host.call("artifacts.upsert", input),
  );

  const MAX_GENUI_HTML_BYTES = 2 * 1024 * 1024;
  const MAX_GENUI_TEMP_FILES = 20;

  handleTrusted("genUi:openExternal", async (ev, html: string, title?: string) => {
    assertTrustedIpcSender(ev);
    if (typeof html !== "string" || html.length === 0) {
      throw new Error("GenUI HTML payload is empty");
    }
    if (Buffer.byteLength(html, "utf8") > MAX_GENUI_HTML_BYTES) {
      throw new Error("GenUI HTML payload exceeds 2 MiB safety limit");
    }
    const sanitizedHtml = sanitizeGenUiExternalHtml(html);

    const dir = path.join(os.tmpdir(), "agy-d-genui");
    fs.mkdirSync(dir, { recursive: true });
    const safeTitle = (title ?? "viz").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32) || "viz";
    const outPath = path.join(dir, `${safeTitle}-${Date.now()}.html`);
    fs.writeFileSync(outPath, sanitizedHtml, "utf8");

    try {
      const files = fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".html"))
        .map((f) => {
          const full = path.join(dir, f);
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const stale of files.slice(MAX_GENUI_TEMP_FILES)) {
        fs.rmSync(stale.full, { force: true });
      }
    } catch {
      // Non-fatal temp cleanup
    }

    await shell.openPath(outPath);
  });

  // Review & Git
  handleTrusted("review:status", (_ev, projectPath: string) =>
    host.call("review.status", { projectPath }),
  );
  handleTrusted("review:listTurnSnapshots", (_ev, sessionId: string) =>
    host.call("review.listTurnSnapshots", { sessionId }),
  );
  handleTrusted("review:workingTreeDiff", (_ev, projectPath: string) =>
    host.call("review.workingTreeDiff", { projectPath }),
  );
  handleTrusted("review:rollbackSnapshot", async (_ev, projectPath: string, snapshotId: string) => {
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("review.rollbackSnapshot", { projectPath: verifiedPath, snapshotId });
  });
  handleTrusted("review:rollbackTurn", async (_ev, projectPath: string, turnId: string) => {
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("review.rollbackTurn", { projectPath: verifiedPath, turnId });
  });
  handleTrusted(
    "review:commit",
    async (_ev, projectPath: string, message: string, relPaths?: string[]) => {
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
      return host.call("review.commit", { projectPath: verifiedPath, message, relPaths });
    },
  );

  // Preview Multi-Tab WebContentsView & Workspace Local HTML Hot Reload
  handleTrusted("preview:getState", () => preview.getState());
  handleTrusted("preview:mount", (_ev, bounds: PreviewBounds, initialUrl?: string) =>
    preview.mount(bounds, initialUrl),
  );
  handleTrusted("preview:unmount", () => preview.unmount());
  handleTrusted("preview:setBounds", (_ev, bounds: PreviewBounds) => preview.setBounds(bounds));
  handleTrusted("preview:createTab", (_ev, initialUrl?: string) => preview.createTab(initialUrl));
  handleTrusted("preview:activateTab", (_ev, tabId: string) => preview.activateTab(tabId));
  handleTrusted("preview:closeTab", (_ev, tabId: string) => preview.closeTab(tabId));
  handleTrusted("preview:navigate", (_ev, url: string, tabId?: string) =>
    preview.navigate(url, tabId),
  );
  handleTrusted(
    "preview:openLocalHtml",
    (_ev, workspacePath: string, relPath: string, tabId?: string) =>
      preview.openLocalHtml(workspacePath, relPath, tabId),
  );
  handleTrusted(
    "preview:openPreviewHtml",
    (
      _ev,
      input: {
        html?: string;
        filePath?: string;
        title?: string;
        newTab?: boolean;
        tabId?: string;
        workspacePath?: string | null;
      },
    ) => preview.openPreviewHtml(input),
  );
  handleTrusted("preview:goBack", (_ev, tabId?: string) => preview.goBack(tabId));
  handleTrusted("preview:goForward", (_ev, tabId?: string) => preview.goForward(tabId));
  handleTrusted("preview:reload", (_ev, tabId?: string) => preview.reload(tabId));
  handleTrusted("preview:openExternal", (_ev, url: string) => {
    if (/^(https?:\/\/|mailto:)/i.test(url)) {
      return shell.openExternal(url);
    }
    return undefined;
  });
  handleTrusted("preview:setElementPicker", (_ev, enabled: boolean, tabId?: string) =>
    preview.setElementPicker(Boolean(enabled), tabId),
  );
  handleTrusted("preview:setViewportPreset", (_ev, preset: PreviewViewportPreset, tabId?: string) =>
    preview.setViewportPreset(preset, tabId),
  );
  handleTrusted("preview:getConsoleEntries", (_ev, tabId?: string) =>
    preview.getConsoleEntries(tabId),
  );
  handleTrusted("preview:clearConsoleEntries", (_ev, tabId?: string) => {
    preview.clearConsoleEntries(tabId);
  });

  // Scheduled Automations
  handleTrusted("scheduled:list", () => scheduler.listTasks());
  handleTrusted(
    "scheduled:create",
    (
      _ev,
      input: {
        name: string;
        projectId?: string | null;
        prompt: string;
        scheduleKind: ScheduleKind;
        intervalMinutes?: number | null;
        timeOfDay?: string | null;
        weekdays?: number[];
        cronExpr?: string | null;
        sessionMode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
        sessionStrategy?: SessionStrategy;
        enabled?: boolean;
      },
    ) => scheduler.createTask(input),
  );
  handleTrusted(
    "scheduled:update",
    (
      _ev,
      input: {
        id: string;
        name?: string;
        projectId?: string | null;
        prompt?: string;
        scheduleKind?: ScheduleKind;
        intervalMinutes?: number | null;
        timeOfDay?: string | null;
        weekdays?: number[];
        cronExpr?: string | null;
        sessionMode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
        sessionStrategy?: SessionStrategy;
        enabled?: boolean;
      },
    ) => scheduler.updateTask(input),
  );
  handleTrusted("scheduled:delete", (_ev, id: string) => scheduler.deleteTask(id));
  handleTrusted("scheduled:listRuns", (_ev, taskId: string, limit?: number) =>
    scheduler.listRuns(taskId, limit),
  );
  handleTrusted("scheduled:runNow", (_ev, taskId: string) =>
    scheduler.triggerTask(taskId, "manual"),
  );
  handleTrusted(
    "scheduled:previewNextRun",
    (
      _ev,
      input: {
        scheduleKind: ScheduleKind;
        intervalMinutes?: number | null;
        timeOfDay?: string | null;
        weekdays?: number[];
        cronExpr?: string | null;
        enabled?: boolean;
      },
    ) => scheduler.previewNextRun(input),
  );

  // Git Worktrees
  handleTrusted("worktree:probe", (_ev, projectPath: string) =>
    host.call("worktree.probe", { projectPath }),
  );
  handleTrusted(
    "worktree:create",
    async (
      _ev,
      input: {
        projectId: string;
        projectPath: string;
        sessionTitle?: string;
        baseBranch?: string | null;
        backendId?: string | null;
        mode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
      },
    ) => {
      const res = await host.call("worktree.create", input);
      if (res.session.worktreePath) {
        const setup = await runWorktreeSetup({
          projectPath: input.projectPath,
          worktreePath: res.session.worktreePath,
          branch: res.session.worktreeBranch,
          onLog: (level, msg) => diagnosticsLogger.log("main", level, msg),
        }).catch(() => null);
        if (setup?.ran) {
          recordAudit(
            "worktree",
            "worktree.setup",
            `Worktree setup (${setup.configSource ?? "config"}): copied ${setup.copiedFiles.length} file(s), ran ${setup.commands.length} command(s)`,
            {
              configSource: setup.configSource,
              copiedFiles: setup.copiedFiles,
              errors: setup.errors,
            },
            setup.errors.length > 0 ? "warn" : "info",
            res.session.id,
          );
        }
      }
      return res;
    },
  );
  handleTrusted("worktree:list", (_ev, projectPath: string) =>
    host.call("worktree.list", { projectPath }),
  );
  handleTrusted(
    "worktree:status",
    (_ev, projectPath: string, worktreePath: string, baseBranch: string) =>
      host.call("worktree.status", { projectPath, worktreePath, baseBranch }),
  );
  handleTrusted(
    "worktree:sync",
    (_ev, projectPath: string, worktreePath: string, baseBranch: string) =>
      host.call("worktree.sync", { projectPath, worktreePath, baseBranch }),
  );
  handleTrusted(
    "worktree:merge",
    async (
      _ev,
      input: {
        projectPath: string;
        worktreePath: string;
        branch: string;
        baseBranch: string;
        previewOnly?: boolean;
        sessionId?: string | null;
      },
    ) => {
      const res = await host.call("worktree.merge", input);
      if (!input.previewOnly) {
        recordAudit(
          "worktree",
          "worktree.merge",
          `Merged worktree branch ${input.branch} into ${input.baseBranch} (${res.ok ? "ok" : "failed"})`,
          { branch: input.branch, baseBranch: input.baseBranch, ok: res.ok },
          res.ok ? "info" : "warn",
          input.sessionId,
        );
      }
      return res;
    },
  );
  handleTrusted(
    "worktree:cleanup",
    async (
      _ev,
      input: {
        projectPath: string;
        worktreePath: string;
        branch: string;
        sessionId?: string | null;
        force?: boolean;
      },
    ) => {
      if (input.sessionId) {
        await agent.closeSession(input.sessionId);
      }
      await runWorktreeTeardown({
        projectPath: input.projectPath,
        worktreePath: input.worktreePath,
        branch: input.branch,
        onLog: (level, msg) => diagnosticsLogger?.log("main", level, msg),
      }).catch(() => {});
      const res = await host.call("worktree.cleanup", input);
      recordAudit(
        "worktree",
        "worktree.cleanup",
        `Cleaned up worktree branch ${input.branch}`,
        { branch: input.branch, worktreePath: input.worktreePath },
        "warn",
        input.sessionId,
      );
      return res;
    },
  );
  handleTrusted("worktree:openFolder", async (ev, worktreePath: string) => {
    assertTrustedIpcSender(ev);
    const safeDir = validateWorktreeFolderPath(worktreePath);
    const verifiedDir = await resolveVerifiedDeliveryWorkspace(safeDir);
    await shell.openPath(verifiedDir);
  });

  // --- Batch 8: Network Proxy (B8-NET-1) ---
  handleTrusted("network:validateProxy", (_ev, proxy: NetworkProxyConfig) =>
    host.call("network.validateProxy", {
      mode: proxy.mode,
      url: proxy.url,
      bypass: proxy.bypass,
    }),
  );
  handleTrusted("network:testProxy", async (_ev, proxy: NetworkProxyConfig) => {
    const validated = await host.call("network.validateProxy", {
      mode: proxy.mode,
      url: proxy.url,
      bypass: proxy.bypass,
    });
    if (!validated.ok) {
      return {
        ok: false,
        latencyMs: 0,
        message: validated.error ?? "Invalid proxy configuration.",
      };
    }
    return await testProxyConnectivity({
      mode: proxy.mode,
      url: validated.normalizedUrl,
      bypass: validated.bypass,
    });
  });
  handleTrusted(
    "network:applyProxy",
    async (_ev, proxy: NetworkProxyConfig, allowInsecureEndpoints?: boolean) => {
      const validated = await host.call("network.validateProxy", {
        mode: proxy.mode,
        url: proxy.url,
        bypass: proxy.bypass,
      });
      if (!validated.ok) {
        throw new Error(validated.error ?? "Invalid proxy configuration.");
      }
      const cleanProxy: NetworkProxyConfig = {
        mode: proxy.mode,
        url: validated.normalizedUrl,
        bypass: validated.bypass,
      };
      await applyElectronProxy(cleanProxy);
      const updated = await agent.updateConfig({
        networkProxy: cleanProxy,
        ...(allowInsecureEndpoints !== undefined ? { allowInsecureEndpoints } : {}),
      });
      await agent.invalidateRuntimes();
      diagnosticsLogger.log(
        "main",
        "info",
        `Updated network proxy (mode=${cleanProxy.mode}, url=${validated.maskedUrl || "none"})`,
      );
      recordAudit(
        "network",
        "proxy.apply",
        `Updated network proxy to ${cleanProxy.mode}${validated.maskedUrl ? ` (${validated.maskedUrl})` : ""}`,
        {
          mode: cleanProxy.mode,
          maskedUrl: validated.maskedUrl,
          allowInsecureEndpoints: updated.allowInsecureEndpoints,
        },
      );
      return updated;
    },
  );

  // --- Batch 8: Encrypted Config Vault & S3 Sync (B8-SYNC-1) ---
  handleTrusted("vaultSync:exportLocal", async (_ev, passphrase: string) => {
    const win = getWindow();
    const saveOpts = {
      title: "Export Encrypted Configuration Vault (.agyvault)",
      defaultPath: path.join(
        os.homedir(),
        `agy-desktop-${new Date().toISOString().slice(0, 10)}.agyvault`,
      ),
      filters: [{ name: "AGY Vault", extensions: ["agyvault", "json"] }],
    };
    const res = win
      ? await dialog.showSaveDialog(win, saveOpts)
      : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { ok: false, canceled: true };
    }
    await vaultSync.exportToFile(res.filePath, passphrase);
    recordAudit(
      "sync",
      "vault.export",
      `Exported encrypted configuration vault to ${path.basename(res.filePath)}`,
      {
        filePath: res.filePath,
      },
    );
    return { ok: true, filePath: res.filePath };
  });

  handleTrusted("vaultSync:inspectLocal", async (_ev, passphrase: string) => {
    const win = getWindow();
    const openOpts = {
      title: "Select Encrypted Configuration Vault (.agyvault)",
      properties: ["openFile"] as Array<"openFile">,
      filters: [{ name: "AGY Vault", extensions: ["agyvault", "json"] }],
    };
    const picked = win
      ? await dialog.showOpenDialog(win, openOpts)
      : await dialog.showOpenDialog(openOpts);
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }
    const filePath = picked.filePaths[0] ?? "";
    const envelope = vaultSync.parseEnvelopeFile(filePath);
    const { preview } = await vaultSync.decryptAndPreview(envelope, passphrase);
    return { ok: true, filePath, preview };
  });

  handleTrusted("vaultSync:restoreLocal", async (_ev, filePath: string, passphrase: string) => {
    const envelope = vaultSync.parseEnvelopeFile(filePath);
    const preview = await vaultSync.restoreFromEnvelope(envelope, passphrase);
    recordAudit(
      "sync",
      "vault.restore",
      `Restored configuration vault from ${path.basename(filePath)}`,
      {
        filePath,
        mcpCount: preview.mcpCount,
        subagentCount: preview.subagentCount,
        customModeCount: preview.customModeCount,
      },
    );
    return { ok: true, preview };
  });

  handleTrusted("vaultSync:getS3State", () => vaultSync.getS3State());
  handleTrusted(
    "vaultSync:saveS3Config",
    async (
      _ev,
      input: { config: S3SyncConfig; secretAccessKey?: string; clearSecret?: boolean },
    ) => {
      const state = await vaultSync.saveS3Config(input);
      recordAudit(
        "sync",
        "s3.config.save",
        `Updated S3 sync config (${input.config.bucket || "unset"})`,
        {
          endpoint: input.config.endpoint,
          bucket: input.config.bucket,
          region: input.config.region,
        },
      );
      return state;
    },
  );
  handleTrusted("vaultSync:testS3", () => vaultSync.testS3());
  handleTrusted("vaultSync:pushS3", async (_ev, passphrase: string) => {
    const res = await vaultSync.pushToS3(passphrase);
    recordAudit("sync", "s3.push", `Pushed encrypted vault to S3 (${res.objectKey})`, {
      objectKey: res.objectKey,
    });
    return res;
  });
  handleTrusted("vaultSync:pullS3", async (_ev, passphrase: string) => {
    const preview = await vaultSync.pullFromS3(passphrase);
    recordAudit("sync", "s3.pull", "Pulled and restored encrypted vault from S3", {
      mcpCount: preview.mcpCount,
      subagentCount: preview.subagentCount,
      customModeCount: preview.customModeCount,
    });
    return { ok: true, preview };
  });

  // --- Batch 8: Storage & Data Directory Relocation (B8-DATA-1) ---
  handleTrusted("storage:getInfo", (_ev, options?: { force?: boolean }) =>
    computeStorageInfoAsync(defaultDataDir, activeDataDir, options),
  );
  handleTrusted("storage:pickTargetDir", () =>
    pickFolderDialog("Select New Application Data Folder"),
  );
  handleTrusted("storage:relocate", async (_ev, targetDir: string) => {
    if (agent.listActiveSessionIds().length > 0) {
      throw new Error(
        "Cannot relocate application data while one or more agent sessions are running.",
      );
    }
    await host
      .call("audit.record", {
        category: "storage",
        action: "storage.relocate",
        summary: `Relocating application data directory to ${targetDir}`,
        detail: { from: activeDataDir, to: targetDir },
        severity: "warn",
      })
      .catch(() => {});
    await host.call("db.checkpoint", {}).catch(() => {});
    const res = await relocateDataDirAsync({
      defaultDataDir,
      currentDataDir: activeDataDir,
      targetDir,
    });
    diagnosticsLogger.log("main", "info", `Data directory relocated to ${res.newDataDir}`);
    return res;
  });
  handleTrusted("storage:resetToDefault", async () => {
    if (agent.listActiveSessionIds().length > 0) {
      throw new Error("Cannot reset data location while one or more agent sessions are running.");
    }
    const res = resetDataDirToDefault(defaultDataDir);
    invalidateStorageInfoCache();
    recordAudit("storage", "storage.reset", "Reset application data directory pointer to default", {
      defaultDataDir,
    });
    return res;
  });
  handleTrusted("storage:cleanupFragments", async (ev) => {
    assertTrustedIpcSender(ev);
    const activeIds = agent.listActiveSessionIds();
    const res = await cleanupStorageFragmentsAsync(activeDataDir, {
      protectSessionIds: activeIds,
    });
    recordAudit(
      "storage",
      "storage.cleanup_fragments",
      `Cleaned storage fragments: dirs=${res.removedDirs}, files=${res.removedFiles}, freedBytes=${res.freedBytes}`,
      {
        freedBytes: res.freedBytes,
        removedFiles: res.removedFiles,
        removedDirs: res.removedDirs,
        ...res.details,
      },
    );
    diagnosticsLogger.log(
      "main",
      "info",
      `Storage cleanup freed ${res.freedBytes} bytes (${res.removedDirs} dirs, ${res.removedFiles} files)`,
    );
    return res;
  });
  handleTrusted("storage:openDataDir", async () => {
    await shell.openPath(activeDataDir);
  });
  handleTrusted("storage:relaunch", () => {
    app.relaunch();
    app.quit();
  });

  // --- Batch 8: Security Audit Log (B8-AUDIT-1) ---
  handleTrusted(
    "audit:list",
    (_ev, input?: { category?: string; query?: string; limit?: number }) =>
      host.call("audit.list", {
        category: input?.category ?? null,
        query: input?.query ?? null,
        limit: input?.limit ?? 200,
      }),
  );
  handleTrusted("audit:clear", () => host.call("audit.clear", {}));
  handleTrusted("audit:exportJson", async () => {
    const entries = await host.call("audit.list", { limit: 500 });
    const win = getWindow();
    const saveOpts = {
      title: "Export Redacted Audit Log (JSON)",
      defaultPath: path.join(
        os.homedir(),
        `agy-audit-log-${new Date().toISOString().slice(0, 10)}.json`,
      ),
      filters: [{ name: "JSON", extensions: ["json"] }],
    };
    const res = win
      ? await dialog.showSaveDialog(win, saveOpts)
      : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { ok: false, canceled: true };
    }
    fs.writeFileSync(res.filePath, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
    return { ok: true, filePath: res.filePath };
  });

  // --- Batch 8: Diagnostics, Logs & Crash Dumps (B8-DIAG-1) ---
  const getCrashDirs = (): string[] => {
    const dirs: string[] = [path.join(activeDataDir, "crash-dumps")];
    try {
      dirs.push(app.getPath("crashDumps"));
    } catch {
      // ignore
    }
    return dirs;
  };

  handleTrusted("diagnostics:getSnapshot", () => ({
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron ?? "",
    nodeVersion: process.versions.node ?? "",
    logsDir: diagnosticsLogger.logsDir,
    crashDumps: scanCrashDumps(getCrashDirs()),
  }));

  handleTrusted("diagnostics:readLogChannel", (_ev, channel: LogChannel, maxLines?: number) =>
    diagnosticsLogger.readChannel(channel, maxLines ?? 400),
  );

  handleTrusted("diagnostics:openLogsDir", async () => {
    await shell.openPath(diagnosticsLogger.logsDir);
  });

  handleTrusted("diagnostics:exportBundle", async () => {
    const [ping, cfg] = await Promise.all([
      host.call("host.ping", {}).catch(() => null),
      agent.getConfig().catch(() => null),
    ]);
    const storageInfo = await computeStorageInfoAsync(defaultDataDir, activeDataDir);
    const bundle = diagnosticsLogger.buildRedactedBundle(
      {
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        electronVersion: process.versions.electron ?? "",
        nodeVersion: process.versions.node ?? "",
        hostPing: ping,
        proxyMode: cfg?.networkProxy?.mode ?? "system",
        storage: storageInfo,
      },
      getCrashDirs(),
    );
    const win = getWindow();
    const saveOpts = {
      title: "Export Redacted Diagnostics Bundle",
      defaultPath: path.join(
        os.homedir(),
        `agy-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
      ),
      filters: [{ name: "JSON", extensions: ["json"] }],
    };
    const res = win
      ? await dialog.showSaveDialog(win, saveOpts)
      : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { ok: false, canceled: true };
    }
    fs.writeFileSync(res.filePath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
    return { ok: true, filePath: res.filePath };
  });

  // --- Batch 9: LAN WebUI Control Plane (B9-LAN-1) ---
  handleTrusted("lanWebUi:getStatus", (ev) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.getStatusAsync(false);
  });
  handleTrusted("lanWebUi:start", async (ev, port?: number) => {
    assertTrustedIpcSender(ev);
    const cfg = await agent.getConfig();
    const targetPort = port ?? cfg.lanWebUi?.port ?? 39393;
    const status = await lanWebUi.start(targetPort);
    await agent.updateConfig({
      lanWebUi: {
        enabled: true,
        port: status.port,
        allowRemoteFullAccess: cfg.lanWebUi?.allowRemoteFullAccess ?? false,
      },
    });
    return lanWebUi.getStatusAsync(false);
  });
  handleTrusted("lanWebUi:stop", async (ev) => {
    assertTrustedIpcSender(ev);
    const status = await lanWebUi.stop();
    const cfg = await agent.getConfig();
    await agent.updateConfig({
      lanWebUi: {
        enabled: false,
        port: cfg.lanWebUi?.port ?? 39393,
        allowRemoteFullAccess: cfg.lanWebUi?.allowRemoteFullAccess ?? false,
      },
    });
    return status;
  });
  handleTrusted("lanWebUi:refreshPairingCode", (ev) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.refreshPairingCode();
  });
  handleTrusted("lanWebUi:revokeDevice", (ev, deviceId: string) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.revokeDevice(deviceId);
  });
  handleTrusted("lanWebUi:revokeAll", (ev) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.revokeAll();
  });
  handleTrusted("lanWebUi:setQrTarget", (ev, url: string | null) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.setQrTarget(url);
  });
  handleTrusted("lanWebUi:startTunnel", (ev) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.startTunnel();
  });
  handleTrusted("lanWebUi:stopTunnel", (ev) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.stopTunnel();
  });
  handleTrusted(
    "lanWebUi:updateSettings",
    async (
      ev,
      patch: {
        allowRemoteFullAccess?: boolean;
        push?: Partial<import("@agy-desktop/shared").RemotePushConfig>;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const cfg = await agent.getConfig();
      const nextAllow =
        patch?.allowRemoteFullAccess !== undefined
          ? Boolean(patch.allowRemoteFullAccess)
          : (cfg.lanWebUi?.allowRemoteFullAccess ?? false);
      if (patch?.push) {
        lanWebUi.setPushConfig(patch.push);
      }
      const status = lanWebUi.setAllowRemoteFullAccess(nextAllow);
      await agent.updateConfig({
        lanWebUi: {
          enabled: cfg.lanWebUi?.enabled ?? status.running,
          port: cfg.lanWebUi?.port ?? status.port,
          allowRemoteFullAccess: nextAllow,
          push: lanWebUi.getPushConfig(),
        },
      });
      return status;
    },
  );
  handleTrusted(
    "lanWebUi:testPush",
    async (
      ev,
      override?: {
        barkUrl?: string;
        webhookUrl?: string;
        webhookType?: "generic" | "dingtalk" | "wecom";
        webhookSecret?: string;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return lanWebUi.testPush(override);
    },
  );

  // --- Cloud Relay Login & Reverse Tunnel ---
  handleTrusted("relay:getStatus", (ev) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) {
      throw new Error("Relay client not initialized");
    }
    return relayClient.getStatus();
  });
  handleTrusted(
    "relay:loginAndConnect",
    (
      ev,
      input: {
        relayUrl: string;
        username: string;
        password: string;
        hostName?: string;
        register?: boolean;
        autoConnect?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      if (!relayClient) throw new Error("Relay client not initialized");
      return relayClient.loginAndConnect(input);
    },
  );
  handleTrusted("relay:connect", (ev) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.connect();
  });
  handleTrusted("relay:disconnect", (ev) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.disconnect();
  });
  handleTrusted("relay:logout", (ev) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.logout();
  });
  handleTrusted("relay:rotateE2eeKey", (ev) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.rotateE2eeKeyPair();
  });
  handleTrusted("relay:setRequireE2ee", (ev, requireE2ee: boolean) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.setRequireE2ee(requireE2ee);
  });

  // --- Batch 9: Voice Dictation & Local/Custom STT (B9-VOICE-1) ---
  handleTrusted("voice:getSecretState", () => voiceService.getSecretState());
  handleTrusted("voice:saveApiKey", (_ev, apiKey: string) => voiceService.saveApiKey(apiKey));
  handleTrusted("voice:clearApiKey", () => voiceService.clearApiKey());
  handleTrusted("voice:listModels", () => voiceService.listModels());
  handleTrusted("voice:downloadModel", (_ev, modelId: string) =>
    voiceService.downloadModel(modelId),
  );
  handleTrusted("voice:cancelDownload", (_ev, modelId: string) => {
    voiceService.cancelDownload(modelId);
  });
  handleTrusted("voice:deleteModel", (_ev, modelId: string) => voiceService.deleteModel(modelId));
  handleTrusted(
    "voice:transcribe",
    (_ev, input: { audioBase64: string; mimeType: string; language?: string }) =>
      voiceService.transcribe(input),
  );
  handleTrusted(
    "voice:synthesizeSpeech",
    (ev, input: { text: string; voice?: string; rate?: number }) => {
      assertTrustedIpcSender(ev);
      return voiceService.synthesizeSpeech(input);
    },
  );

  // --- Batch 9: SSH Remote Hosts & Remote Workspace (B9-SSH-1) ---
  handleTrusted("remoteHosts:list", (ev) => {
    assertTrustedIpcSender(ev);
    return remoteSsh.listHosts();
  });
  handleTrusted(
    "remoteHosts:create",
    async (
      ev,
      input: {
        name: string;
        host: string;
        port?: number;
        username: string;
        authKind: RemoteHostAuthKind;
        identityFile?: string | null;
        password?: string;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const created = await remoteSsh.createHost(input);
      recordAudit(
        "remote",
        "remote.host_create",
        `Added SSH remote host "${created.name}" (${created.username}@${created.host}:${created.port})`,
        { hostId: created.id, host: created.host, port: created.port },
      );
      return created;
    },
  );
  handleTrusted(
    "remoteHosts:update",
    async (
      ev,
      input: {
        id: string;
        name?: string;
        host?: string;
        port?: number;
        username?: string;
        authKind?: RemoteHostAuthKind;
        identityFile?: string | null;
        password?: string;
        clearPassword?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const updated = await remoteSsh.updateHost(input);
      recordAudit("remote", "remote.host_update", `Updated SSH remote host "${updated.name}"`, {
        hostId: updated.id,
      });
      return updated;
    },
  );
  handleTrusted("remoteHosts:delete", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    await remoteSsh.deleteHost(id);
    recordAudit(
      "remote",
      "remote.host_delete",
      `Deleted SSH remote host ${id}`,
      { hostId: id },
      "warn",
    );
  });
  handleTrusted("remoteHosts:probe", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    const res = await remoteSsh.probeHost(id);
    recordAudit(
      "remote",
      "remote.host_probe",
      `Probed SSH host "${res.host.name}": ${res.ok ? "ok" : "failed"}`,
      { hostId: id, ok: res.ok, latencyMs: res.latencyMs },
      res.ok ? "info" : "warn",
    );
    return res;
  });
  handleTrusted("remoteHosts:listRemoteDirs", (ev, id: string, remotePath?: string) => {
    assertTrustedIpcSender(ev);
    return remoteSsh.listRemoteDirs(id, remotePath);
  });
  handleTrusted(
    "remoteHosts:bindRemoteProject",
    async (ev, input: { remoteHostId: string; remotePath: string; name?: string }) => {
      assertTrustedIpcSender(ev);
      const proj = await remoteSsh.bindRemoteProject(input);
      recordAudit(
        "remote",
        "remote.bind_project",
        `Bound remote workspace "${proj.name}" (${input.remotePath})`,
        { projectId: proj.id, remoteHostId: input.remoteHostId, remotePath: input.remotePath },
      );
      return proj;
    },
  );

  // --- Batch 9: Windows-Compatible Computer Use Safety Engine (B9-COMP-1) ---
  handleTrusted("computer:getPolicyState", (ev) => {
    assertTrustedIpcSender(ev);
    return computerUse.getPolicyState();
  });
  handleTrusted("computer:getDisplayMetrics", (ev) => {
    assertTrustedIpcSender(ev);
    return computerUse.getDisplayMetrics();
  });
  handleTrusted(
    "computer:updateSettings",
    (
      ev,
      input: {
        enabled?: boolean;
        defaultMaxSteps?: number;
        defaultTtlSeconds?: number;
        customBlockedProcesses?: string[];
        cdpEnabled?: boolean;
        cdpPort?: number;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return computerUse.updateSettings(input);
    },
  );
  handleTrusted("computer:cdpStatus", (ev, port?: number) => {
    assertTrustedIpcSender(ev);
    return computerUse.getCdpStatus(port);
  });
  handleTrusted("computer:cdpLaunch", (ev, port?: number) => {
    assertTrustedIpcSender(ev);
    return computerUse.launchCdpBrowser(port);
  });
  handleTrusted(
    "computer:requestGrant",
    (ev, input?: { sessionId?: string | null; maxSteps?: number; ttlSeconds?: number }) => {
      assertTrustedIpcSender(ev);
      return computerUse.requestGrant(input);
    },
  );
  handleTrusted("computer:emergencyStop", (ev) => {
    assertTrustedIpcSender(ev);
    return computerUse.emergencyStop();
  });
  handleTrusted("computer:listCaptureSources", (ev) => {
    assertTrustedIpcSender(ev);
    return computerUse.listCaptureSources();
  });
  handleTrusted("computer:executeAction", (ev, input: ComputerActionInput) => {
    assertTrustedIpcSender(ev);
    return computerUse.executeAction(input);
  });

  // --- Thinking Process Auto-Translation (uses Electron net.fetch to honor app/system proxy) ---
  const thoughtTranslator =
    deps.thoughtTranslator ??
    new ThoughtTranslatorService({
      fetcher: (url, init) => net.fetch(url, init),
      cacheFilePath: path.join(activeDataDir, "thought-translations-cache.json"),
    });
  handleTrusted("translate:thought", (_ev, text: string, targetLang?: string) =>
    thoughtTranslator.translateThought(text, targetLang),
  );

  // --- Atomic Git Hunk Revert (B2) ---
  handleTrusted(
    "review:revertHunk",
    async (ev, input: { projectPath: string; relPath: string; patch: string }) => {
      assertTrustedIpcSender(ev);
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(input.projectPath);
      const res = await revertSingleGitHunk({ ...input, projectPath: verifiedPath });
      recordAudit(
        "review",
        "review.revert_hunk",
        res.ok
          ? `Reverted diff hunk in ${input.relPath}`
          : `Failed to revert diff hunk in ${input.relPath}: ${res.error ?? "unknown"}`,
        { projectPath: verifiedPath, relPath: input.relPath, ok: res.ok },
        res.ok ? "info" : "warn",
      );
      return res;
    },
  );

  // --- Workspace Script Trust Registry (A3: .agy/hooks.json & worktree setup scripts) ---
  handleTrusted("workspaceTrust:list", (ev) => {
    assertTrustedIpcSender(ev);
    return listTrustedWorkspaceScripts();
  });
  handleTrusted(
    "workspaceTrust:trust",
    async (ev, input: { projectPath: string; fileRelPath: string }) => {
      assertTrustedIpcSender(ev);
      const resolvedProj = await resolveVerifiedDeliveryWorkspace(input.projectPath);
      const rel = input.fileRelPath.trim().replace(/\\/g, "/");
      const allowedRels = new Set([
        ".agy/hooks.json",
        ".agy/worktree-setup.json",
        ".cursor/worktrees.json",
      ]);
      if (!allowedRels.has(rel)) {
        throw new Error(`Unsupported workspace script path for trust: ${rel}`);
      }
      const fullPath = path.resolve(resolvedProj, rel);
      const entry = trustWorkspaceScript(resolvedProj, rel, fullPath);
      recordAudit(
        "security",
        "workspace_script.trust",
        `Trusted workspace script ${rel} (${entry.sha256.slice(0, 12)})`,
        { projectPath: resolvedProj, fileRelPath: rel, sha256: entry.sha256 },
        "warn",
      );
      return entry;
    },
  );
  handleTrusted(
    "workspaceTrust:revoke",
    (ev, input: { projectPath: string; fileRelPath?: string }) => {
      assertTrustedIpcSender(ev);
      revokeWorkspaceScriptTrust(input.projectPath, input.fileRelPath);
      return { ok: true as const };
    },
  );

  // --- Built-in Interactive Terminal Service (P0-4) ---
  const authTerminalExitListeners = new Set<
    (ev: { id: string; exitCode: number | null }) => void
  >();
  const terminalService =
    deps.terminalService ??
    new InteractiveTerminalService({
      onData: (payload) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) {
          win.webContents.send("terminal:data", payload);
        }
        lanWebUi?.broadcastTerminalEvent({
          type: "terminal_data",
          id: payload.id,
          chunk: payload.chunk,
          seq: payload.seq,
        });
      },
      onExit: (payload) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) {
          win.webContents.send("terminal:exit", payload);
        }
        lanWebUi?.broadcastTerminalEvent({
          type: "terminal_exit",
          id: payload.id,
          exitCode: payload.exitCode,
        });
        for (const listener of authTerminalExitListeners) {
          try {
            listener(payload);
          } catch {
            // ignore listener error
          }
        }
      },
      onPortDetected: (payload) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) {
          win.webContents.send("terminal:portDetected", payload);
        }
      },
    });
  app.once("before-quit", () => {
    terminalService.disposeAll();
    cancelAllWorkspaceChecks();
    computerUse.dispose();
    prAutoFix.dispose();
    botGateway.dispose();
  });

  // PR CI AutoFix Service
  handleTrusted("autofix:getState", (ev) => {
    assertTrustedIpcSender(ev);
    return prAutoFix.getState();
  });
  handleTrusted(
    "autofix:upsertWatch",
    async (
      ev,
      input: {
        id?: string;
        projectId: string;
        repoPath: string;
        prNumber?: number | null;
        enabled?: boolean;
        intervalSec?: number;
        maxConsecutiveFailures?: number;
      },
    ) => {
      assertTrustedIpcSender(ev);
      if (
        input.prNumber !== null &&
        input.prNumber !== undefined &&
        (!Number.isInteger(input.prNumber) || input.prNumber <= 0)
      ) {
        throw new Error("Invalid prNumber: must be a positive integer");
      }
      const verifiedRepoPath = await resolveVerifiedDeliveryWorkspace(input.repoPath);
      return prAutoFix.upsertWatch({
        ...input,
        repoPath: verifiedRepoPath,
      });
    },
  );
  handleTrusted("autofix:removeWatch", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    prAutoFix.removeWatch(id);
    return { ok: true as const };
  });
  handleTrusted("autofix:resetCircuit", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    return prAutoFix.resetCircuit(id);
  });
  handleTrusted("autofix:checkNow", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    return prAutoFix.checkNow(id);
  });

  // Unified Two-Way IM Bot Gateway
  handleTrusted("bots:getConfig", (ev) => {
    assertTrustedIpcSender(ev);
    return botGateway.getConfig();
  });
  handleTrusted(
    "bots:updateConfig",
    (
      ev,
      patch: {
        telegram?: Partial<ReturnType<typeof botGateway.getConfig>["telegram"]>;
        feishu?: Partial<ReturnType<typeof botGateway.getConfig>["feishu"]>;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return botGateway.updateConfig(patch);
    },
  );
  handleTrusted("bots:getStatus", (ev) => {
    assertTrustedIpcSender(ev);
    return botGateway.getStatus();
  });
  handleTrusted("bots:testChannel", (ev, kind: "feishu" | "telegram") => {
    assertTrustedIpcSender(ev);
    return botGateway.testChannel(kind);
  });

  handleTrusted("terminal:list", (ev) => {
    assertTrustedIpcSender(ev);
    return terminalService.list();
  });
  handleTrusted("terminal:listDetectedPorts", (ev) => {
    assertTrustedIpcSender(ev);
    return terminalService.listDetectedPorts();
  });
  handleTrusted(
    "terminal:create",
    async (
      ev,
      input?:
        | string
        | null
        | {
            cwd?: string | null;
            title?: string | null;
            projectId?: string | null;
            sessionId?: string | null;
          },
    ) => {
      assertTrustedIpcSender(ev);
      if (typeof input === "string" || input == null) {
        return terminalService.create(input);
      }
      let resolvedCwd = typeof input.cwd === "string" && input.cwd.trim() ? input.cwd.trim() : null;
      let resolvedProjectId =
        typeof input.projectId === "string" && input.projectId.trim()
          ? input.projectId.trim()
          : null;
      const resolvedSessionId =
        typeof input.sessionId === "string" && input.sessionId.trim()
          ? input.sessionId.trim()
          : null;
      if (!resolvedCwd && resolvedSessionId) {
        const sess = await host.call("session.get", { id: resolvedSessionId }).catch(() => null);
        if (sess) {
          if (!resolvedProjectId && sess.projectId) {
            resolvedProjectId = sess.projectId;
          }
          if (sess.worktreePath?.trim()) {
            resolvedCwd = sess.worktreePath.trim();
          } else if (sess.projectId) {
            const projects = await host
              .call("project.list", { includeArchived: true })
              .catch(() => []);
            resolvedCwd = projects.find((p) => p.id === sess.projectId)?.rootPath ?? null;
          }
        }
      } else if (!resolvedCwd && resolvedProjectId) {
        const projects = await host.call("project.list", { includeArchived: true }).catch(() => []);
        resolvedCwd = projects.find((p) => p.id === resolvedProjectId)?.rootPath ?? null;
      }
      return terminalService.create({
        cwd: resolvedCwd,
        title: typeof input.title === "string" ? input.title : null,
        projectId: resolvedProjectId,
        sessionId: resolvedSessionId,
      });
    },
  );
  handleTrusted("terminal:write", (ev, id: string, input: string) => {
    assertTrustedIpcSender(ev);
    return terminalService.write(id, input);
  });
  handleTrusted("terminal:writeRaw", (ev, id: string, data: string) => {
    assertTrustedIpcSender(ev);
    return terminalService.writeRaw(id, data);
  });
  handleTrusted("terminal:rename", (ev, id: string, title: string) => {
    assertTrustedIpcSender(ev);
    return terminalService.rename(id, title);
  });
  handleTrusted("terminal:interrupt", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    return terminalService.interrupt(id);
  });
  handleTrusted(
    "terminal:getBuffer",
    (ev, id: string, options?: { sinceSeq?: number | null }) => {
      assertTrustedIpcSender(ev);
      return terminalService.getBuffer(id, options);
    },
  );
  handleTrusted("terminal:clearBuffer", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    terminalService.clearBuffer(id);
  });
  handleTrusted("terminal:close", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    terminalService.close(id);
  });

  // --- Claude-Code-Agent-Teams-inspired Shared Task Board, File Claims & notify_when_idle ---
  handleTrusted("team:getSnapshot", (ev, projectId?: string | null) => {
    assertTrustedIpcSender(ev);
    return teamCoordination.getSnapshot(projectId);
  });
  handleTrusted(
    "team:createTask",
    async (
      ev,
      input: {
        projectId?: string | null;
        title: string;
        description?: string;
        files?: string[];
        blockedBy?: string[];
        ownerSessionId?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      let ownerTitle: string | null = null;
      if (input.ownerSessionId) {
        const owner = await host
          .call("session.get", { id: input.ownerSessionId })
          .catch(() => null);
        ownerTitle = owner?.title ?? input.ownerSessionId;
      }
      const task = teamCoordination.createTask({
        projectId: input.projectId,
        title: input.title,
        description: input.description,
        files: input.files,
        blockedBy: input.blockedBy,
        ownerSessionId: null,
        ownerTitle: null,
      });
      if (input.ownerSessionId && task.status !== "blocked") {
        const claimRes = teamCoordination.claimTask({
          taskId: task.id,
          sessionId: input.ownerSessionId,
          sessionTitle: ownerTitle ?? input.ownerSessionId,
          claimFiles: true,
        });
        return claimRes.task ?? task;
      }
      return task;
    },
  );
  handleTrusted(
    "team:claimTask",
    async (
      ev,
      input: { taskId: string; sessionId: string; force?: boolean; claimFiles?: boolean },
    ) => {
      assertTrustedIpcSender(ev);
      const sess = await host.call("session.get", { id: input.sessionId }).catch(() => null);
      return teamCoordination.claimTask({
        taskId: input.taskId,
        sessionId: input.sessionId,
        sessionTitle: sess?.title ?? input.sessionId,
        force: input.force,
        claimFiles: input.claimFiles,
      });
    },
  );
  handleTrusted(
    "team:updateTask",
    async (
      ev,
      input: {
        taskId: string;
        status?: "open" | "in_progress" | "completed" | "blocked";
        notes?: string;
        title?: string;
        description?: string;
        files?: string[];
        blockedBy?: string[];
        ownerSessionId?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      let ownerTitle: string | null | undefined;
      if (input.ownerSessionId !== undefined) {
        if (input.ownerSessionId) {
          const owner = await host
            .call("session.get", { id: input.ownerSessionId })
            .catch(() => null);
          ownerTitle = owner?.title ?? input.ownerSessionId;
        } else {
          ownerTitle = null;
        }
      }
      return teamCoordination.updateTask({
        ...input,
        ownerTitle,
        releaseFilesOnComplete: true,
      });
    },
  );
  handleTrusted("team:deleteTask", (ev, taskId: string) => {
    assertTrustedIpcSender(ev);
    return { ok: teamCoordination.deleteTask(taskId) };
  });
  handleTrusted(
    "team:claimFiles",
    async (
      ev,
      input: {
        projectId?: string | null;
        sessionId: string;
        files: string[];
        reason?: string;
        force?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const sess = await host.call("session.get", { id: input.sessionId }).catch(() => null);
      return teamCoordination.claimFiles({
        projectId: input.projectId,
        sessionId: input.sessionId,
        sessionTitle: sess?.title ?? input.sessionId,
        files: input.files,
        reason: input.reason,
        force: input.force,
      });
    },
  );
  handleTrusted(
    "team:releaseFiles",
    (
      ev,
      input: {
        projectId?: string | null;
        sessionId?: string | null;
        claimId?: string | null;
        files?: string[];
      },
    ) => {
      assertTrustedIpcSender(ev);
      return teamCoordination.releaseFiles(input);
    },
  );
  handleTrusted(
    "team:subscribeIdle",
    async (ev, input: { subscriberSessionId: string; targetSessionId: string; note?: string }) => {
      assertTrustedIpcSender(ev);
      const [subSess, targetSess] = await Promise.all([
        host.call("session.get", { id: input.subscriberSessionId }).catch(() => null),
        host.call("session.get", { id: input.targetSessionId }).catch(() => null),
      ]);
      return teamCoordination.subscribeWhenIdle({
        subscriberSessionId: input.subscriberSessionId,
        subscriberTitle: subSess?.title ?? input.subscriberSessionId,
        targetSessionId: input.targetSessionId,
        targetTitle: targetSess?.title ?? input.targetSessionId,
        note: input.note,
      });
    },
  );
  handleTrusted("team:unsubscribeIdle", (ev, subscriptionId: string) => {
    assertTrustedIpcSender(ev);
    return { ok: teamCoordination.unsubscribeIdle(subscriptionId) };
  });

  handleTrusted("visuals:read", (ev, visualId: string) => {
    assertTrustedIpcSender(ev);
    if (!visualRenderStore) {
      return { ok: false, error: "Visual render store is not initialized", status: 503 };
    }
    return visualRenderStore.readVisualRender(String(visualId ?? ""));
  });

  // --- Declarative Fine-Grained Permission Rules (P0-1) ---
  handleTrusted("permissions:listRules", (ev, projectId?: string | null) => {
    assertTrustedIpcSender(ev);
    return host.call("permission.listRules", { projectId: projectId ?? null });
  });
  handleTrusted("permissions:upsertRule", async (ev, input: PermissionRuleUpsertInput) => {
    assertTrustedIpcSender(ev);
    const saved = await host.call("permission.upsertRule", input);
    recordAudit(
      "permission",
      "permission_rule.upsert",
      `${input.id ? "Updated" : "Created"} ${saved.scope} ${saved.effect} rule [${saved.toolKind}] '${saved.pattern}'`,
      {
        id: saved.id,
        scope: saved.scope,
        projectId: saved.projectId,
        effect: saved.effect,
        toolKind: saved.toolKind,
        pattern: saved.pattern,
        enabled: saved.enabled,
        priority: saved.priority,
      },
      saved.effect === "allow" ? "warn" : "info",
    );
    return saved;
  });
  handleTrusted("permissions:deleteRule", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    const res = await host.call("permission.deleteRule", { id });
    if (res.ok) {
      recordAudit(
        "permission",
        "permission_rule.delete",
        `Deleted permission rule ${id}`,
        { id },
        "warn",
      );
    }
    return res;
  });
  handleTrusted("permissions:toggleRule", async (ev, id: string, enabled: boolean) => {
    assertTrustedIpcSender(ev);
    const updated = await host.call("permission.toggleRule", { id, enabled: Boolean(enabled) });
    recordAudit(
      "permission",
      "permission_rule.toggle",
      `${updated.enabled ? "Enabled" : "Disabled"} ${updated.scope} ${updated.effect} rule '${updated.pattern}'`,
      { id: updated.id, enabled: updated.enabled },
      "info",
    );
    return updated;
  });
  handleTrusted("permissions:dryRun", (ev, input: PermissionDryRunInput) => {
    assertTrustedIpcSender(ev);
    return host.call("permission.dryRunRule", input);
  });

  // --- Lifecycle Hooks Visual Config & Workspace Trust (P0-1) ---
  handleTrusted("hooks:getSnapshot", async (ev, projectPath?: string | null) => {
    assertTrustedIpcSender(ev);
    const allowedRoots = projectPath?.trim() ? await collectAllowedHookProjectRoots() : null;
    return getLifecycleHooksSnapshot({
      userDataDir: activeDataDir,
      projectPath: projectPath ?? null,
      allowedProjectRoots: allowedRoots,
    });
  });

  handleTrusted(
    "hooks:saveConfig",
    async (
      ev,
      input: {
        scope: "global" | "project";
        projectPath?: string | null;
        config: LifecycleHookConfigFile;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const allowedRoots =
        input.scope === "project" || input.projectPath?.trim()
          ? await collectAllowedHookProjectRoots()
          : null;
      const snapshot = saveLifecycleHookConfig({
        scope: input.scope,
        userDataDir: activeDataDir,
        projectPath: input.projectPath ?? null,
        config: input.config,
        allowedProjectRoots: allowedRoots,
      });
      recordAudit(
        "security",
        "hooks.save_config",
        `Saved ${input.scope} lifecycle hooks (${input.config?.hooks?.length ?? 0} rules)`,
        {
          scope: input.scope,
          projectPath: snapshot.projectPath,
          targetPath: input.scope === "global" ? snapshot.globalPath : snapshot.projectHooksPath,
          count: input.config?.hooks?.length ?? 0,
        },
        "warn",
      );
      return snapshot;
    },
  );

  handleTrusted("hooks:trustProject", async (ev, projectPath: string) => {
    assertTrustedIpcSender(ev);
    const allowedRoots = await collectAllowedHookProjectRoots();
    const { snapshot, sha256 } = trustProjectLifecycleHooks({
      userDataDir: activeDataDir,
      projectPath,
      allowedProjectRoots: allowedRoots,
    });
    recordAudit(
      "security",
      "hooks.trust_project",
      `Trusted project .agy/hooks.json (${sha256.slice(0, 12)})`,
      { projectPath: snapshot.projectPath, sha256 },
      "warn",
    );
    return snapshot;
  });

  handleTrusted("hooks:revokeProjectTrust", async (ev, projectPath: string) => {
    assertTrustedIpcSender(ev);
    const allowedRoots = await collectAllowedHookProjectRoots();
    const snapshot = revokeProjectLifecycleHooksTrust({
      userDataDir: activeDataDir,
      projectPath,
      allowedProjectRoots: allowedRoots,
    });
    recordAudit(
      "security",
      "hooks.revoke_project_trust",
      `Revoked trust for project .agy/hooks.json`,
      { projectPath: snapshot.projectPath },
      "info",
    );
    return snapshot;
  });

  // --- Git Delivery Loop, Merge Readiness Checks & PR Integration (P0-2) ---
  handleTrusted("gitDelivery:listBranches", async (ev, projectPath: string) => {
    assertTrustedIpcSender(ev);
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("review.listBranches", { projectPath: verifiedPath });
  });

  handleTrusted(
    "gitDelivery:checkoutBranch",
    async (ev, input: { projectPath: string; branch: string; create?: boolean }) => {
      assertTrustedIpcSender(ev);
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(input.projectPath);
      const res = await host.call("review.checkoutBranch", {
        projectPath: verifiedPath,
        branch: input.branch,
        create: Boolean(input.create),
      });
      recordAudit(
        "worktree",
        "git_delivery.checkout_branch",
        `${input.create ? "Created & checked out" : "Checked out"} branch '${input.branch}'`,
        {
          projectPath: verifiedPath,
          branch: input.branch,
          create: Boolean(input.create),
          ok: res.ok,
        },
        res.ok ? "info" : "warn",
      );
      return res;
    },
  );

  handleTrusted("gitDelivery:commitLog", async (ev, projectPath: string, limit?: number) => {
    assertTrustedIpcSender(ev);
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("review.commitLog", { projectPath: verifiedPath, limit: limit ?? 20 });
  });

  handleTrusted("gitDelivery:commitDiff", async (ev, projectPath: string, hash: string) => {
    assertTrustedIpcSender(ev);
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("review.commitDiff", { projectPath: verifiedPath, hash });
  });

  handleTrusted(
    "gitDelivery:pushBranch",
    async (ev, input: { projectPath: string; remote?: string | null; branch?: string | null }) => {
      assertTrustedIpcSender(ev);
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(input.projectPath);
      const res = await host.call("review.pushBranch", {
        projectPath: verifiedPath,
        remote: input.remote ?? null,
        branch: input.branch ?? null,
      });
      recordAudit(
        "worktree",
        "git_delivery.push_branch",
        `Pushed branch '${res.branch || input.branch || "HEAD"}' to ${res.remote}`,
        { projectPath: verifiedPath, remote: res.remote, branch: res.branch, ok: res.ok },
        res.ok ? "warn" : "error",
      );
      return res;
    },
  );

  handleTrusted("gitDelivery:detectChecks", async (ev, projectPath: string) => {
    assertTrustedIpcSender(ev);
    const allowedRoots = await collectAllowedHookProjectRoots();
    return detectWorkspaceChecks(projectPath, allowedRoots);
  });

  handleTrusted(
    "gitDelivery:runChecks",
    async (ev, projectPath: string, checkIds?: string[] | null) => {
      assertTrustedIpcSender(ev);
      const allowedRoots = await collectAllowedHookProjectRoots();
      const res = await runWorkspaceChecks(projectPath, checkIds ?? null, {
        allowedProjectRoots: allowedRoots,
      });
      recordAudit(
        "worktree",
        "git_delivery.run_checks",
        `Ran ${res.results.length} pre-merge quality check(s) (allPassed=${String(res.allPassed)})`,
        {
          projectPath: res.projectPath,
          allPassed: res.allPassed,
          checks: res.results.map((r) => ({
            id: r.id,
            status: r.status,
            durationMs: r.durationMs,
          })),
        },
        res.allPassed ? "info" : "warn",
      );
      return res;
    },
  );

  handleTrusted("gitDelivery:cancelChecks", async (ev, projectPath: string) => {
    assertTrustedIpcSender(ev);
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    const cancelled = cancelWorkspaceChecks(verifiedPath);
    recordAudit(
      "worktree",
      "git_delivery.cancel_checks",
      `Cancelled running pre-merge checks (cancelled=${String(cancelled)})`,
      { projectPath: verifiedPath, cancelled },
      "info",
    );
    return { cancelled };
  });

  handleTrusted(
    "gitDelivery:getPrStatus",
    async (ev, projectPath: string, baseBranch?: string | null) => {
      assertTrustedIpcSender(ev);
      const allowedRoots = await collectAllowedHookProjectRoots();
      const verifiedPath = assertAllowedWorkspaceRoot(projectPath, allowedRoots);
      const branchInfo = await host.call("review.listBranches", { projectPath: verifiedPath });
      return getGitPrStatus({
        projectPath: verifiedPath,
        originUrl: branchInfo.originUrl,
        currentBranch: branchInfo.current,
        baseBranch: baseBranch ?? null,
        allowedProjectRoots: allowedRoots,
      });
    },
  );

  handleTrusted(
    "gitDelivery:createPr",
    async (
      ev,
      input: {
        projectPath: string;
        title: string;
        body: string;
        base?: string | null;
        draft?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const allowedRoots = await collectAllowedHookProjectRoots();
      const verifiedPath = assertAllowedWorkspaceRoot(input.projectPath, allowedRoots);
      const branchInfo = await host.call("review.listBranches", { projectPath: verifiedPath });
      const res = await createGitPullRequest({
        projectPath: verifiedPath,
        title: input.title,
        body: input.body,
        base: input.base ?? null,
        draft: Boolean(input.draft),
        originUrl: branchInfo.originUrl,
        currentBranch: branchInfo.current,
        allowedProjectRoots: allowedRoots,
      });
      recordAudit(
        "worktree",
        "git_delivery.create_pr",
        `Create PR '${input.title.slice(0, 80)}' (ok=${String(res.ok)})`,
        {
          projectPath: verifiedPath,
          branch: branchInfo.current,
          base: input.base ?? null,
          draft: Boolean(input.draft),
          ok: res.ok,
          url: res.url ?? null,
        },
        res.ok ? "warn" : "info",
      );
      return res;
    },
  );

  handleTrusted("gitDelivery:openExternalUrl", async (ev, rawUrl: string) => {
    assertTrustedIpcSender(ev);
    if (!isSafeExternalPrUrl(rawUrl)) {
      throw new Error(`Blocked unsafe external URL protocol: ${rawUrl}`);
    }
    await shell.openExternal(rawUrl.trim());
    recordAudit(
      "worktree",
      "git_delivery.open_pr_url",
      `Opened external PR URL`,
      { url: rawUrl.trim() },
      "info",
    );
    return { ok: true };
  });

  // --- Issue Tracker Integration (GitHub Issues + Linear) ---
  const issueTracker = new IssueTrackerService({ secrets });
  handleTrusted(
    "issues:list",
    async (
      ev,
      input: {
        projectPath?: string | null;
        provider?: "github" | "linear";
        state?: "open" | "closed" | "all";
        limit?: number;
        search?: string;
      },
    ) => {
      assertTrustedIpcSender(ev);
      let verifiedPath: string | null = null;
      if (input.projectPath?.trim()) {
        const allowedRoots = await collectAllowedHookProjectRoots();
        verifiedPath = assertAllowedWorkspaceRoot(input.projectPath, allowedRoots);
      }
      return issueTracker.listIssues({ ...input, projectPath: verifiedPath });
    },
  );
  handleTrusted(
    "issues:get",
    async (
      ev,
      input: { projectPath?: string | null; provider: "github" | "linear"; key: string },
    ) => {
      assertTrustedIpcSender(ev);
      let verifiedPath: string | null = null;
      if (input.projectPath?.trim()) {
        const allowedRoots = await collectAllowedHookProjectRoots();
        verifiedPath = assertAllowedWorkspaceRoot(input.projectPath, allowedRoots);
      }
      return issueTracker.getIssue({ ...input, projectPath: verifiedPath });
    },
  );
  handleTrusted("issues:saveLinearApiKey", (ev, apiKey: string) => {
    assertTrustedIpcSender(ev);
    return issueTracker.saveLinearApiKey(apiKey);
  });
  handleTrusted("issues:getLinearStatus", (ev) => {
    assertTrustedIpcSender(ev);
    return { hasKey: issueTracker.hasLinearApiKey() };
  });
  const startIssueWorktreeSession = async (input: {
    projectId: string;
    projectPath: string;
    issue: import("@agy-desktop/shared").TrackedIssueItem;
    backendId?: string | null;
    modelId?: string | null;
    promptTemplate?: string | null;
    createWorktree?: boolean;
    autoSendPrompt?: boolean;
  }): Promise<{
    session: import("@agy-desktop/shared").Session;
    worktreeCreated: boolean;
    promptText: string;
    warning?: string;
  }> => {
    const allowedRoots = await collectAllowedHookProjectRoots();
    const verifiedPath = assertAllowedWorkspaceRoot(input.projectPath, allowedRoots);
    const sessionTitle = `${input.issue.key} ${input.issue.title}`.trim().slice(0, 80);
    let createdSession: import("@agy-desktop/shared").Session;
    let worktreeCreated = false;
    let warning: string | undefined;

    if (input.createWorktree !== false) {
      try {
        const wtRes = await host.call("worktree.create", {
          projectId: input.projectId,
          projectPath: verifiedPath,
          sessionTitle,
          branchName: buildIssueBranchSlug(input.issue),
          ...(input.backendId !== undefined ? { backendId: input.backendId } : {}),
          ...(input.modelId !== undefined ? { modelId: input.modelId } : {}),
        });
        createdSession = wtRes.session;
        worktreeCreated = Boolean(wtRes.session.worktreePath);
        if (wtRes.session.worktreePath) {
          void runWorktreeSetup({
            projectPath: verifiedPath,
            worktreePath: wtRes.session.worktreePath,
            branch: wtRes.session.worktreeBranch,
            onLog: (level, msg) => diagnosticsLogger?.log("main", level, msg),
          }).catch(() => {});
        }
      } catch (err) {
        warning = `创建隔离 Worktree 失败，已回退为普通会话：${err instanceof Error ? err.message : String(err)}`;
        createdSession = await host.call("session.create", {
          projectId: input.projectId,
          title: sessionTitle,
          ...(input.backendId !== undefined ? { backendId: input.backendId } : {}),
          ...(input.modelId !== undefined ? { modelId: input.modelId } : {}),
        });
      }
    } else {
      createdSession = await host.call("session.create", {
        projectId: input.projectId,
        title: sessionTitle,
        ...(input.backendId !== undefined ? { backendId: input.backendId } : {}),
        ...(input.modelId !== undefined ? { modelId: input.modelId } : {}),
      });
    }

    const issueRef = {
      provider: input.issue.provider,
      id: input.issue.id,
      ...(typeof input.issue.number === "number" ? { number: input.issue.number } : {}),
      key: input.issue.key,
      title: input.issue.title,
      url: input.issue.url,
    };
    createdSession = await host.call("session.setIssueRef", {
      id: createdSession.id,
      issueRef,
    });

    const promptText = input.promptTemplate?.trim()
      ? buildTriggeredIssuePrompt(input.issue, input.promptTemplate)
      : buildIssueBootstrapPrompt(input.issue);
    if (input.autoSendPrompt !== false) {
      void agent.sendPrompt({ sessionId: createdSession.id, text: promptText }).catch((err) => {
        diagnosticsLogger?.log(
          "main",
          "warn",
          `Issue auto-send prompt failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }
    void onRefreshTray();
    return {
      session: createdSession,
      worktreeCreated,
      promptText,
      ...(warning ? { warning } : {}),
    };
  };

  handleTrusted(
    "issues:startWorktreeSession",
    async (
      ev,
      input: {
        projectId: string;
        projectPath: string;
        issue: import("@agy-desktop/shared").TrackedIssueItem;
        backendId?: string | null;
        modelId?: string | null;
        promptTemplate?: string | null;
        createWorktree?: boolean;
        autoSendPrompt?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return await startIssueWorktreeSession(input);
    },
  );

  // --- Multi-Agent ACP Backends ---
  handleTrusted("backends:list", (ev) => {
    assertTrustedIpcSender(ev);
    return agent.listBackends();
  });
  handleTrusted("backends:probe", (ev, id?: string) => {
    assertTrustedIpcSender(ev);
    return agent.probeBackends(id);
  });
  handleTrusted("backends:save", async (ev, config: AgentBackendConfig) => {
    assertTrustedIpcSender(ev);
    const saved = await agent.saveBackend(config);
    recordAudit("backends", "backend.save", `Saved ACP backend: ${saved.id}`, {
      backendId: saved.id,
      kind: saved.kind,
      enabled: saved.enabled,
    });
    return saved;
  });
  handleTrusted("backends:remove", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    const res = await agent.removeBackend(id);
    recordAudit("backends", "backend.remove", `Removed ACP backend: ${id}`, {
      backendId: id,
    });
    return res;
  });
  handleTrusted("backends:setDefault", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    const cfg = await agent.setDefaultBackend(id);
    recordAudit("backends", "backend.set_default", `Set default ACP backend: ${id}`, {
      backendId: id,
    });
    return cfg;
  });
function tryLaunchExternalAuthTerminal(info: {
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
        "Write-Host \"=== $env:AGY_TERM_TITLE ===\" -ForegroundColor Cyan",
        "Write-Host \"Isolated Dir: $env:AGY_TERM_CWD\"",
        "if ($env:AGY_TERM_HINT) { Write-Host \"Run: $env:AGY_TERM_HINT\" -ForegroundColor Yellow }",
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

  handleTrusted("backends:openAuthTerminal", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    try {
      const info = await agent.prepareBackendAuthEnv(backendId);
      const launchedExternal = tryLaunchExternalAuthTerminal(info);
      if (launchedExternal) {
        recordAudit(
          "backends",
          "backend.auth_terminal",
          `Opened external isolated auth terminal for ACP backend: ${backendId}`,
          {
            backendId,
            launchedExternal: true,
            cwd: info.cwd,
            commandHint: info.commandHint,
          },
        );
        return {
          ok: true,
          launchedExternal: true,
          cwd: info.cwd,
          commandHint: info.commandHint,
        };
      }

      const term = terminalService.create({
        cwd: info.cwd,
        title: `Auth: ${info.label}`,
        env: info.envOverrides,
      });
      recordAudit(
        "backends",
        "backend.auth_terminal",
        `Opened isolated auth terminal for ACP backend: ${backendId}`,
        {
          backendId,
          launchedExternal: false,
          terminalId: term.id,
          cwd: term.cwd,
          commandHint: info.commandHint,
        },
      );
      return {
        ok: true,
        launchedExternal: false,
        terminalId: term.id,
        cwd: term.cwd,
        commandHint: info.commandHint,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
  handleTrusted("backends:installBridge", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    try {
      const result = await agent.installBackendBridge(backendId);
      recordAudit(
        "backends",
        "backend.install_bridge",
        `Installed managed ACP bridge for backend: ${backendId}`,
        {
          backendId,
          resolvedPath: result.status.resolvedPath,
        },
      );
      return {
        ok: true,
        status: result.status,
        installedPath: result.installedPath,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
  handleTrusted("backends:refreshModels", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    return await agent.refreshBackendModels(backendId);
  });

  // Production terminal auth runs in a real OS TTY window via AgentBridge.launchExternalAuthCommandWindow
  // instead of the non-TTY pipe TerminalService, avoiding Raw Mode TUI crashes and keeping Settings open.
  void authTerminalExitListeners;

  handleTrusted("backends:searchRegistry", async (ev, query?: string) => {
    assertTrustedIpcSender(ev);
    return await agent.searchAcpRegistry(query);
  });
  handleTrusted(
    "backends:installRegistryAgent",
    async (
      ev,
      input: {
        agentId: string;
        distribution?: AcpDistributionPreference;
        customLabel?: string;
        instanceId?: string;
      },
    ) => {
      assertTrustedIpcSender(ev);
      try {
        const result = await agent.installAcpRegistryAgent(input);
        recordAudit(
          "backends",
          "backend.install_registry_agent",
          `Installed ACP Registry agent: ${input.agentId}`,
          { agentId: input.agentId, distribution: input.distribution ?? "auto" },
        );
        return {
          ok: true,
          status: result.status,
          installedPath: result.installedPath,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );
  handleTrusted("backends:uninstallRegistryAgent", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    try {
      const res = await agent.uninstallAcpRegistryAgent(backendId);
      recordAudit(
        "backends",
        "backend.uninstall_registry_agent",
        `Uninstalled ACP Registry agent: ${backendId}`,
        { backendId },
      );
      return res;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
  handleTrusted(
    "backends:startAuth",
    async (
      ev,
      input: {
        backendId: string;
        methodId?: string | null;
        discoverOnly?: boolean;
        preferExternalTerminal?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return await agent.startBackendAuth(input);
    },
  );
  handleTrusted(
    "backends:respondUrlAuth",
    async (ev, input: { backendId: string; flowId: string; accept: boolean }) => {
      assertTrustedIpcSender(ev);
      return await agent.respondBackendUrlAuth(input);
    },
  );
  handleTrusted(
    "backends:submitAuthCode",
    async (ev, input: { backendId: string; code: string }) => {
      assertTrustedIpcSender(ev);
      return await agent.submitBackendAuthCode(input);
    },
  );
  handleTrusted(
    "backends:saveAuthCredentials",
    async (ev, input: { backendId: string; values: Record<string, string> }) => {
      assertTrustedIpcSender(ev);
      return await agent.saveBackendAuthCredentials(input);
    },
  );
  handleTrusted("backends:verifyAuth", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    return await agent.verifyBackendAuth(backendId);
  });
  handleTrusted("backends:cancelAuth", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    await agent.cancelBackendAuth(backendId);
  });
  handleTrusted("backends:logout", async (ev, backendId: string) => {
    assertTrustedIpcSender(ev);
    const res = await agent.logoutBackend(backendId);
    recordAudit("backends", "backend.logout", `Logged out ACP backend: ${backendId}`, {
      backendId,
      ok: res.ok,
    });
    return res;
  });
  handleTrusted(
    "backends:listExternalSessions",
    async (ev, input: { backendId: string; cwd?: string | null; cursor?: string | null }) => {
      assertTrustedIpcSender(ev);
      return await agent.listExternalBackendSessions(input);
    },
  );
  handleTrusted(
    "backends:importExternalSession",
    async (
      ev,
      input: {
        backendId: string;
        projectId: string | null;
        cwd?: string | null;
        externalSessionId: string;
        title?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const res = await agent.importExternalBackendSession(input);
      if (res.ok && res.session && !res.alreadyImported) {
        recordAudit(
          "backends",
          "backend.import_external_session",
          `Imported external ACP session ${input.externalSessionId} (${input.backendId})`,
          { backendId: input.backendId, externalSessionId: input.externalSessionId },
        );
      }
      return res;
    },
  );
  handleTrusted(
    "backends:deleteExternalSession",
    async (ev, input: { backendId: string; cwd?: string | null; externalSessionId: string }) => {
      assertTrustedIpcSender(ev);
      const res = await agent.deleteExternalBackendSession(input);
      if (res.ok) {
        recordAudit(
          "backends",
          "backend.delete_external_session",
          `Deleted external ACP session ${input.externalSessionId} (${input.backendId})`,
          { backendId: input.backendId, externalSessionId: input.externalSessionId },
        );
      }
      return res;
    },
  );

  // --- Issue Triggers & Auto Review Queue ---
  const issueTriggerService = new IssueTriggerService({
    host,
    issueTracker,
    startIssueWorktreeSession,
    sendPromptToSession: (sessionId, prompt) => agent.sendPrompt({ sessionId, text: prompt }),
    runWorkspaceChecks,
    createPullRequest: createGitPullRequest,
    onNotify: (note) => {
      const mappedKind: NotificationKind =
        note.kind === "warning" || note.kind === "error"
          ? "turn_error"
          : note.kind === "success"
            ? "turn_completed"
            : "info";
      onNotify?.({
        kind: mappedKind,
        title: note.title,
        body: note.body,
        sessionId: note.sessionId ?? null,
        alwaysRecord: true,
      });
    },
    logger: diagnosticsLogger,
  });

  const unsubIssueTriggerTurnFinished = agent.onTurnFinished((ev) => {
    void issueTriggerService.handleSessionTurnFinished(ev).catch((err) => {
      diagnosticsLogger?.log(
        "issue-trigger",
        "error",
        `handleSessionTurnFinished failed for session=${ev.sessionId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  });

  const reviewQueueService = new ReviewQueueService({
    host,
    runWorkspaceChecks,
    createPullRequest: createGitPullRequest,
    getPrStatus: getGitPrStatus,
    sendPromptToSession: (sessionId, prompt) => agent.sendPrompt({ sessionId, text: prompt }),
    hasPendingApprovals: (sessionId) =>
      agent.getPendingPermissionsForSession(sessionId).length > 0 ||
      agent.getPendingAsksForSession(sessionId).length > 0,
    logger: diagnosticsLogger,
  });

  handleTrusted("issueTriggers:list", (ev, projectId?: string | null) => {
    assertTrustedIpcSender(ev);
    return issueTriggerService.listTriggers(projectId);
  });
  handleTrusted(
    "issueTriggers:create",
    (
      ev,
      input: {
        projectId: string;
        name: string;
        provider: IssueTrackerProvider;
        enabled?: boolean;
        labelFilter?: string[];
        assigneeFilter?: string | null;
        stateFilter?: "open" | "closed" | "all";
        pollIntervalSeconds?: number;
        maxConcurrentRuns?: number;
        backendId?: string | null;
        modelId?: string | null;
        autoRunChecks?: boolean;
        autoCreateDraftPr?: boolean;
        promptTemplate?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      if (!input || typeof input.projectId !== "string" || !input.projectId.trim()) {
        throw new Error("projectId is required.");
      }
      if (typeof input.name !== "string" || !input.name.trim()) {
        throw new Error("name is required.");
      }
      if (input.provider !== "github" && input.provider !== "linear") {
        throw new Error(`Unsupported issue provider: ${String(input.provider)}`);
      }
      return issueTriggerService.createTrigger({
        ...input,
        projectId: input.projectId.trim(),
        name: input.name.trim(),
      });
    },
  );
  handleTrusted(
    "issueTriggers:update",
    (
      ev,
      input: {
        id: string;
        name?: string;
        enabled?: boolean;
        labelFilter?: string[];
        assigneeFilter?: string | null;
        stateFilter?: "open" | "closed" | "all";
        pollIntervalSeconds?: number;
        maxConcurrentRuns?: number;
        backendId?: string | null;
        modelId?: string | null;
        autoRunChecks?: boolean;
        autoCreateDraftPr?: boolean;
        promptTemplate?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      if (!input || typeof input.id !== "string" || !input.id.trim()) {
        throw new Error("Trigger id is required.");
      }
      if (input.name !== undefined && (typeof input.name !== "string" || !input.name.trim())) {
        throw new Error("Trigger name cannot be empty.");
      }
      return issueTriggerService.updateTrigger({
        ...input,
        id: input.id.trim(),
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      });
    },
  );
  handleTrusted("issueTriggers:remove", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    return issueTriggerService.removeTrigger(id);
  });
  handleTrusted("issueTriggers:pollNow", (ev, triggerId: string) => {
    assertTrustedIpcSender(ev);
    return issueTriggerService.pollTriggerNow(triggerId);
  });
  handleTrusted("issueTriggers:listRuns", (ev, triggerId?: string | null, limit?: number) => {
    assertTrustedIpcSender(ev);
    return issueTriggerService.listRuns(triggerId, limit);
  });
  handleTrusted("issueTriggers:retryRun", (ev, runId: string) => {
    assertTrustedIpcSender(ev);
    return issueTriggerService.retryRun(runId);
  });

  handleTrusted("reviewQueue:count", (ev, projectId?: string | null) => {
    assertTrustedIpcSender(ev);
    return reviewQueueService.count(projectId);
  });
  handleTrusted(
    "reviewQueue:list",
    (ev, options?: { projectId?: string | null; includeDismissed?: boolean }) => {
      assertTrustedIpcSender(ev);
      return reviewQueueService.list(options);
    },
  );
  handleTrusted("reviewQueue:runChecks", (ev, itemId: string) => {
    assertTrustedIpcSender(ev);
    return reviewQueueService.runChecks(itemId);
  });
  handleTrusted(
    "reviewQueue:createPr",
    (
      ev,
      input: {
        itemId: string;
        title?: string;
        body?: string;
        base?: string | null;
        draft?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return reviewQueueService.createPr(input);
    },
  );
  handleTrusted(
    "reviewQueue:mergeWorktree",
    (ev, input: { itemId: string; previewOnly?: boolean }) => {
      assertTrustedIpcSender(ev);
      return reviewQueueService.mergeWorktree(input);
    },
  );
  handleTrusted("reviewQueue:fixChecksWithAi", (ev, itemId: string) => {
    assertTrustedIpcSender(ev);
    return reviewQueueService.fixChecksWithAi(itemId);
  });
  handleTrusted("reviewQueue:dismiss", (ev, itemId: string) => {
    assertTrustedIpcSender(ev);
    return reviewQueueService.dismiss(itemId);
  });

  // --- Headless Daemon & OS Autostart (Phase 4 / #2) ---
  handleTrusted("daemon:getStatus", (ev) => {
    assertTrustedIpcSender(ev);
    if (!deps.daemonRuntime) {
      throw new Error("Daemon runtime is not initialized");
    }
    return deps.daemonRuntime.getStatus();
  });
  handleTrusted("daemon:enterDaemonMode", async (ev) => {
    assertTrustedIpcSender(ev);
    if (!deps.daemonRuntime) {
      throw new Error("Daemon runtime is not initialized");
    }
    const status = await deps.daemonRuntime.enterDaemonMode();
    void onRefreshTray();
    return status;
  });
  handleTrusted("daemon:getAutostart", (ev) => {
    assertTrustedIpcSender(ev);
    if (!deps.autostartService) {
      throw new Error("Autostart service is not initialized");
    }
    return deps.autostartService.getStatus();
  });
  handleTrusted("daemon:setAutostart", (ev, input: { enabled: boolean; headless?: boolean }) => {
    assertTrustedIpcSender(ev);
    if (!deps.autostartService) {
      throw new Error("Autostart service is not initialized");
    }
    return deps.autostartService.setConfig(input);
  });

  return {
    startIssueTriggers: () => {
      issueTriggerService.start();
    },
    stopIssueTriggers: () => {
      unsubIssueTriggerTurnFinished();
      issueTriggerService.stop();
    },
  };
}
