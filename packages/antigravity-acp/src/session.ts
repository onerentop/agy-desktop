import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import type {
  AcpNormalizedEvent,
  AttachmentInput,
  AuthMethod,
  ModelOption,
  NetworkProxyConfig,
  OfficialQuotaBucket,
  OfficialQuotaGroup,
  OfficialQuotaSnapshot,
  PendingAskRequest,
  PendingPermissionRequest,
  SlashCommand,
} from "@agy-desktop/shared";
import { buildPromptContentBlocks } from "./attachments.ts";
import { killProcessTree } from "./auth.ts";
import {
  isCompatibleAntigravityVersion,
  recordObservedAntigravityVersion,
  resolveAgySpawnSpec,
  supportsPromptSteering,
} from "./binary.ts";
import {
  type AgyProfile,
  buildAgyArgs,
  buildAgyEnv,
  cleanupTempDirWithRetry,
  createProcessTempDir,
} from "./profile.ts";
import {
  createReadCompletionRepair,
  extractAskQuestionFromPermission,
  extractChangedPaths,
  extractPlanTodoSteps,
  extractQuestionsFromElicitation,
  extractTodoSteps,
  extractToolOutputText,
  isInteractionQuestion,
  isUpdateStepsTool,
  normalizePermissionOptions,
  normalizeSlashCommands,
  parseAcpConfigOptions,
  selectPermissionOptionId,
} from "./protocol.ts";
import { createAntigravityStdoutFilter } from "./stream-filter.ts";
import {
  type AntigravityTurnFailure,
  inspectNativeTurnOutcome,
  readLastNativeStepIndex,
} from "./turn-outcome.ts";

export interface AcpHostCallbacks {
  onEvent: (event: AcpNormalizedEvent) => void;
  evaluatePermission: (input: {
    sessionId: string;
    toolKind: string;
    toolTitle: string;
    rawInput?: Record<string, unknown>;
  }) => Promise<{ decision: "allow" | "deny" | "ask"; toolKey: string; reason: string }>;
  awaitUserPermission: (
    request: PendingPermissionRequest,
  ) => Promise<{ decision: "allow_once" | "allow_session" | "deny"; optionId?: string }>;
  awaitUserAsk: (
    request: PendingAskRequest,
  ) => Promise<{ optionIds: string[]; customAnswer?: string }>;
  readWorkspaceTextFile: (input: {
    sessionId: string;
    cwd: string;
    filePath: string;
  }) => Promise<string>;
}

export interface AcpMcpServerInput {
  name: string;
  transport: "stdio" | "http" | "sse";
  command?: string | null;
  args?: string[];
  env?: Record<string, string>;
  url?: string | null;
  headers?: Record<string, string>;
  enabled?: boolean;
}

export function formatAcpMcpServers(servers: AcpMcpServerInput[]): acp.McpServer[] {
  const formatted: acp.McpServer[] = [];
  for (const srv of servers) {
    if (srv.enabled === false) continue;
    const name = srv.name.trim();
    if (!name) continue;
    if (srv.transport === "stdio") {
      const command = srv.command?.trim();
      if (!command) continue;
      formatted.push({
        name,
        command,
        args: srv.args ?? [],
        env: Object.entries(srv.env ?? {}).map(([k, v]) => ({ name: k, value: String(v) })),
      });
    } else if (srv.transport === "http" || srv.transport === "sse") {
      const url = srv.url?.trim();
      if (!url) continue;
      formatted.push({
        type: srv.transport,
        name,
        url,
        headers: Object.entries(srv.headers ?? {}).map(([k, v]) => ({
          name: k,
          value: String(v),
        })),
      });
    }
  }
  return formatted;
}

export interface AcpSessionRuntimeOptions {
  sessionId: string;
  cwd: string;
  additionalDirs?: string[];
  mcpServers?: AcpMcpServerInput[];
  binaryPath: string;
  profile: AgyProfile;
  authMethod: AuthMethod;
  apiKey?: string | null;
  vertexProject?: string | null;
  vertexLocation?: string | null;
  vertexCredentialsPath?: string | null;
  networkProxy?: NetworkProxyConfig | null;
  includeDefaultCustomizations?: boolean;
  agentName?: string | null;
  systemPromptAppend?: string | null;
  resumeAcpSessionId?: string | null;
  /** Override spawn args (primarily for mock ACP tests). */
  customArgs?: string[];
  callbacks: AcpHostCallbacks;
}

export interface AcpAccountTier {
  name: string;
  id: string | null;
  upgradeUri: string | null;
}

/**
 * Extracts the official subscription tier metadata advertised by `agy acp` in
 * `session/new` (or `session/resume`) `_meta.antigravity.tier`.
 */
export function parseAcpAccountTier(meta: unknown): AcpAccountTier | null {
  if (!meta || typeof meta !== "object") return null;
  const antigravity = (meta as Record<string, unknown>).antigravity;
  if (!antigravity || typeof antigravity !== "object") return null;
  const tier = (antigravity as Record<string, unknown>).tier;
  if (!tier || typeof tier !== "object") return null;
  const tierObj = tier as Record<string, unknown>;
  const name = typeof tierObj.name === "string" ? tierObj.name.trim() : "";
  if (!name) return null;
  const id = typeof tierObj.id === "string" && tierObj.id.trim() ? tierObj.id.trim() : null;
  const upgradeUri =
    typeof tierObj.upgradeUri === "string" && tierObj.upgradeUri.trim()
      ? tierObj.upgradeUri.trim()
      : null;
  return { name, id, upgradeUri };
}

/**
 * Parses the structured JSON output of `agy -p /usage --output-format json` into an
 * `OfficialQuotaSnapshot` for graphical display in the desktop UI.
 */
export function parseAgyUsageJson(
  rawStdout: string,
  fetchedAt = Date.now(),
  profileSlug: string | null = null,
): OfficialQuotaSnapshot | null {
  const trimmed = rawStdout.trim();
  if (!trimmed) return null;

  // Locate the JSON object even if proxy/env wrappers print prefix lines before `{`.
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const lines = trimmed.split(/\r?\n/).reverse();
    for (const line of lines) {
      const candidate = line.trim();
      if (!candidate.startsWith("{") || !candidate.endsWith("}")) continue;
      try {
        parsed = JSON.parse(candidate) as Record<string, unknown>;
        break;
      } catch {
        // continue scanning
      }
    }
  }
  if (!parsed || typeof parsed !== "object") return null;

  const command = parsed.command as Record<string, unknown> | undefined;
  const data = (command?.data ?? parsed.data ?? parsed) as Record<string, unknown> | undefined;
  if (!data || !Array.isArray(data.groups)) return null;

  const groups: OfficialQuotaGroup[] = [];
  for (const rawGroup of data.groups) {
    if (!rawGroup || typeof rawGroup !== "object") continue;
    const g = rawGroup as Record<string, unknown>;
    const name = typeof g.name === "string" ? g.name.trim() : "";
    if (!name) continue;
    const description =
      typeof g.description === "string" && g.description.trim() ? g.description.trim() : undefined;
    const rawBuckets = Array.isArray(g.buckets) ? g.buckets : [];
    const buckets: OfficialQuotaBucket[] = [];
    for (const rawBucket of rawBuckets) {
      if (!rawBucket || typeof rawBucket !== "object") continue;
      const b = rawBucket as Record<string, unknown>;
      const fractionRaw =
        typeof b.remaining_fraction === "number"
          ? b.remaining_fraction
          : typeof b.remainingFraction === "number"
            ? b.remainingFraction
            : null;
      if (fractionRaw === null || !Number.isFinite(fractionRaw)) continue;
      const remainingFraction = Math.max(0, Math.min(1, fractionRaw));
      const windowVal =
        typeof b.window === "string" && b.window.trim() ? b.window.trim() : "unknown";
      const id =
        typeof b.id === "string" && b.id.trim()
          ? b.id.trim()
          : `${name.toLowerCase()}-${windowVal}`;
      const bucketName =
        typeof b.name === "string" && b.name.trim() ? b.name.trim() : `${windowVal} limit`;
      const bucketDesc =
        typeof b.description === "string" && b.description.trim()
          ? b.description.trim()
          : undefined;
      const resetTime =
        typeof b.reset_time === "string" && b.reset_time.trim()
          ? b.reset_time.trim()
          : typeof b.resetTime === "string" && b.resetTime.trim()
            ? b.resetTime.trim()
            : null;
      buckets.push({
        id,
        name: bucketName,
        description: bucketDesc,
        window: windowVal,
        remainingFraction,
        resetTime,
      });
    }
    if (buckets.length > 0) {
      // Show 5h rolling window first, then weekly
      buckets.sort((a, b) => {
        const rank = (w: string) => (w === "5h" ? 0 : w === "weekly" ? 1 : 2);
        return rank(a.window) - rank(b.window);
      });
      groups.push({ name, description, buckets });
    }
  }

  if (groups.length === 0) return null;
  const topDescription =
    typeof data.description === "string" && data.description.trim()
      ? data.description.trim()
      : undefined;
  return {
    description: topDescription,
    groups,
    fetchedAt,
    profileSlug,
  };
}

export interface AcpSessionStartResult {
  acpSessionId: string;
  agentVersion: string | null;
  compatibleVersion: boolean;
  steersWithPrompt: boolean;
  supportsSystemPromptAppend: boolean;
  nativeSystemPromptApplied: string | null;
  models: ModelOption[];
  currentModelId: string | null;
  currentThoughtLevel: string | null;
  commands: SlashCommand[];
  accountTier: AcpAccountTier | null;
}

export interface AcpRuntimeRetryNotice {
  attempt: number;
  isRateLimit: boolean;
  retrySeconds: number;
  summary: string;
}

/**
 * Parses internal `agy acp` `run.go` retry log lines (e.g. HTTP 429 ResourceExhausted)
 * so silent backend retries are surfaced live to the desktop UI instead of hanging silently.
 */
export function parseAcpRuntimeRetryLine(line: string): AcpRuntimeRetryNotice | null {
  const match = /Run:\s*attempt\s+(\d+)\s+failed\s+\((.+?)\),\s*retrying in\s+([0-9.]+)s/i.exec(
    line,
  );
  if (!match) return null;
  const attempt = Number.parseInt(match[1] ?? "1", 10) || 1;
  const rawReason = (match[2] ?? "").trim();
  const retrySeconds = Math.max(1, Math.round(Number.parseFloat(match[3] ?? "0") || 1));
  const isRateLimit = /429|resource_?exhausted|quota/i.test(rawReason);
  const summary = isRateLimit
    ? `模型限流 / 配额不足 (HTTP 429)，第 ${attempt} 次重试 (${retrySeconds}s)… 可切换模型或取消`
    : `上游请求异常，第 ${attempt} 次重试 (${retrySeconds}s)…`;
  return { attempt, isRateLimit, retrySeconds, summary };
}

export interface AcpSessionAttachOptions {
  sessionId: string;
  cwd: string;
  additionalDirs?: string[];
  mcpServers?: AcpMcpServerInput[];
  systemPromptAppend?: string | null;
  resumeAcpSessionId?: string | null;
  callbacks: AcpHostCallbacks;
}

function normalizeAdditionalDirs(dirs?: string[]): string[] {
  if (!dirs || dirs.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of dirs) {
    const trimmed = raw.trim();
    if (!trimmed || !path.isAbsolute(trimmed)) continue;
    const key = process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export class AcpSessionRuntime {
  private child: ChildProcessWithoutNullStreams | null = null;
  private connection: acp.ClientConnection | null = null;
  private tempDir: string | null = null;
  private logFilePath: string | null = null;
  private logFileOffset = 0;
  private logPollTimer: ReturnType<typeof setInterval> | null = null;
  private boundSessionId: string;
  private boundCwd: string;
  private boundCallbacks: AcpHostCallbacks;
  private prewarmed = false;
  private supportsAdditionalDirectoriesCap = false;
  private supportsSessionCloseCap = false;
  private supportsSystemPromptAppendCap = false;
  private appliedNativeSystemPrompt: string | null = null;
  private agentVersion: string | null = null;
  private compatibleVersion = true;
  private acpSessionId: string | null = null;
  private activeTurnId: string | null = null;
  private steersWithPrompt = true;
  private models: ModelOption[] = [];
  private currentModelId: string | null = null;
  private currentThoughtLevel: string | null = null;
  private commands: SlashCommand[] = [];
  private accountTier: AcpAccountTier | null = null;
  private closed = false;
  private readonly readRepair = createReadCompletionRepair();
  private readonly options: AcpSessionRuntimeOptions;

  constructor(options: AcpSessionRuntimeOptions) {
    this.options = options;
    this.boundSessionId = options.sessionId;
    this.boundCwd = options.cwd;
    this.boundCallbacks = options.callbacks;
  }

  get isRunning(): boolean {
    return this.child !== null && !this.closed;
  }

  get isPrewarmed(): boolean {
    return this.prewarmed && this.isRunning;
  }

  get isSessionAttached(): boolean {
    return this.isRunning && this.acpSessionId !== null;
  }

  get supportsAdditionalDirectories(): boolean {
    return this.supportsAdditionalDirectoriesCap;
  }

  get supportsSessionClose(): boolean {
    return this.supportsSessionCloseCap;
  }

  get supportsSystemPromptAppend(): boolean {
    return this.supportsSystemPromptAppendCap;
  }

  get nativeSystemPromptApplied(): string | null {
    return this.appliedNativeSystemPrompt;
  }

  get availableModels(): ModelOption[] {
    return this.models;
  }

  get availableCommands(): SlashCommand[] {
    return this.commands;
  }

  get isTurnActive(): boolean {
    return this.activeTurnId !== null;
  }

  get canSteer(): boolean {
    return this.steersWithPrompt;
  }

  get nativeSessionId(): string | null {
    return this.acpSessionId;
  }

  get currentModel(): string | null {
    return this.currentModelId;
  }

  get currentThought(): string | null {
    return this.currentThoughtLevel;
  }

  get tier(): AcpAccountTier | null {
    return this.accountTier;
  }

  /**
   * Phase 1: Spawns `agy acp`, performs `initialize`, and completes `authenticate`.
   * Safe to run in the background before any session is attached (saves ~3s cold start).
   */
  async prewarm(): Promise<void> {
    if (this.prewarmed && this.isRunning) return;
    const { binaryPath, profile, authMethod, apiKey } = this.options;
    if (this.boundSessionId) {
      this.boundCallbacks.onEvent({
        type: "runtime_status",
        sessionId: this.boundSessionId,
        status: "starting",
        message: "正在启动 Antigravity ACP 运行时...",
      });
    }

    const tempDir = createProcessTempDir();
    this.tempDir = tempDir;
    const logFilePath = this.options.customArgs ? null : path.join(tempDir, "acp-runtime.log");
    this.logFilePath = logFilePath;
    this.logFileOffset = 0;

    const args =
      this.options.customArgs ??
      buildAgyArgs(profile, [], this.options.additionalDirs ?? [], {
        includeDefaultCustomizations: this.options.includeDefaultCustomizations,
        agentName: this.options.agentName,
        logFilePath,
      });
    const env = this.options.customArgs
      ? { ...process.env }
      : buildAgyEnv({
          profile,
          tempDir,
          authMethod,
          apiKey,
          vertexProject: this.options.vertexProject,
          vertexLocation: this.options.vertexLocation,
          vertexCredentialsPath: this.options.vertexCredentialsPath,
          networkProxy: this.options.networkProxy,
        });

    const spec = resolveAgySpawnSpec(binaryPath, args);
    const child = spawn(spec.command, spec.args, {
      cwd: this.boundCwd,
      stdio: ["pipe", "pipe", "pipe"],
      env,
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    this.child = child;

    let spawnErrReject: ((err: Error) => void) | null = null;
    const spawnErrPromise = new Promise<never>((_resolve, reject) => {
      spawnErrReject = reject;
    });
    // Prevent unhandled rejection if initialize succeeds before any late error event
    spawnErrPromise.catch(() => {});

    child.once("error", (err) => {
      if (this.child === child) {
        this.child = null;
      }
      this.prewarmed = false;
      spawnErrReject?.(err);
      if (!this.closed && this.boundSessionId) {
        this.boundCallbacks.onEvent({
          type: "runtime_status",
          sessionId: this.boundSessionId,
          status: "error",
          message: `Antigravity ACP 进程启动失败: ${err.message}`,
        });
      }
    });

    let stderrTail = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-4096);
    });

    child.once("exit", (code, signal) => {
      this.child = null;
      this.prewarmed = false;
      if (!this.closed && this.boundSessionId) {
        this.boundCallbacks.onEvent({
          type: "runtime_status",
          sessionId: this.boundSessionId,
          status: "error",
          message: `Antigravity ACP 进程意外退出 (code=${String(code)}, signal=${String(signal)}): ${stderrTail.trim()}`,
        });
      }
    });

    const stdoutFilter = createAntigravityStdoutFilter({
      onAuthorizationUrl: (parsed) => {
        this.boundCallbacks.onEvent({ type: "auth_url", url: parsed.authorizationUrl });
      },
    });

    const webStdout = (Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>).pipeThrough(
      stdoutFilter,
    );
    const webStdin = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>;
    const stream = acp.ndJsonStream(webStdin, webStdout);

    const app = acp
      .client()
      .onNotification("session/update", (ctx) => {
        this.handleSessionUpdate(ctx.params);
      })
      .onRequest("session/request_permission", async (ctx) => {
        return await this.handlePermissionRequest(ctx.params);
      })
      .onRequest("elicitation/create", async (ctx) => {
        return await this.handleElicitationRequest(ctx.params);
      })
      .onRequest("fs/read_text_file", async (ctx) => {
        let succeeded = false;
        try {
          const content = await this.boundCallbacks.readWorkspaceTextFile({
            sessionId: this.boundSessionId,
            cwd: this.boundCwd,
            filePath: ctx.params.path,
          });
          succeeded = true;
          return { content };
        } finally {
          const repaired = this.readRepair.markReadServed(ctx.params.path, succeeded);
          if (repaired && this.boundSessionId) {
            this.boundCallbacks.onEvent({
              type: "tool_call",
              sessionId: this.boundSessionId,
              turnId: this.activeTurnId ?? "post-settle",
              toolCallId: repaired.toolCallId,
              title: repaired.title,
              kind: repaired.kind,
              status: repaired.status,
            });
          }
        }
      });

    const connection = app.connect(stream);
    this.connection = connection;

    // Honest clientInfo declaration + read-only fs capability (writeTextFile: false preserves diff edits)
    // + form elicitation capability so `ask_question` renders interactive clickable AskToolCards
    // instead of falling back to plain markdown text.
    const initResult = await Promise.race([
      connection.agent.request("initialize", {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientInfo: {
          name: "agy-desktop",
          title: "AGY Desktop",
          version: "0.1.0",
        },
        clientCapabilities: {
          fs: {
            readTextFile: true,
            writeTextFile: false,
          },
          terminal: false,
          elicitation: {
            form: {},
          },
        },
      }),
      spawnErrPromise,
    ]);

    this.agentVersion = initResult.agentInfo?.version ?? null;
    if (!this.options.customArgs) {
      recordObservedAntigravityVersion(binaryPath, this.agentVersion);
    }
    this.compatibleVersion = isCompatibleAntigravityVersion(this.agentVersion);
    this.steersWithPrompt = supportsPromptSteering(this.agentVersion);
    const agentCaps = initResult.agentCapabilities as Record<string, unknown> | undefined;
    const sessionCaps =
      (agentCaps?.sessionCapabilities as Record<string, unknown> | undefined) ??
      (agentCaps?.session_capabilities as Record<string, unknown> | undefined);
    this.supportsAdditionalDirectoriesCap = sessionCaps?.additionalDirectories != null;
    this.supportsSessionCloseCap = sessionCaps?.close != null;
    const agentMeta = agentCaps?._meta as Record<string, unknown> | undefined;
    const agyMeta = agentMeta?.antigravity as Record<string, unknown> | undefined;
    const sysPromptMeta = agyMeta?.systemPrompt as Record<string, unknown> | undefined;
    this.supportsSystemPromptAppendCap = sysPromptMeta?.append === true;

    // Authenticate eagerly if auth methods are advertised.
    if (Array.isArray(initResult.authMethods) && initResult.authMethods.length > 0) {
      const hasMethod = initResult.authMethods.some((m: { id?: string }) => m.id === authMethod);
      if (hasMethod) {
        try {
          await connection.agent.request("authenticate", { methodId: authMethod });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes("auth")) {
            throw err;
          }
        }
      }
    }

    this.prewarmed = true;
  }

  /**
   * Phase 2: Binds a concrete desktop session (`sessionId`, `cwd`, `mcpServers`, `callbacks`)
   * to an already pre-warmed process via `session/new` or `session/resume` (~35-70ms).
   */
  async attachSession(binding: AcpSessionAttachOptions): Promise<AcpSessionStartResult> {
    this.boundSessionId = binding.sessionId;
    this.boundCwd = binding.cwd;
    this.boundCallbacks = binding.callbacks;

    if (!this.prewarmed || !this.connection || !this.isRunning) {
      await this.prewarm();
    }
    const connection = this.connection;
    if (!connection) {
      throw new Error("ACP connection is not initialized");
    }

    let sessionResp: {
      sessionId: string;
      configOptions?: unknown;
      availableCommands?: unknown;
      _meta?: unknown;
    };

    const acpMcpServers = formatAcpMcpServers(binding.mcpServers ?? []);
    const additionalDirectories = this.supportsAdditionalDirectoriesCap
      ? normalizeAdditionalDirs(binding.additionalDirs)
      : [];
    const extraDirField = additionalDirectories.length > 0 ? { additionalDirectories } : {};
    const trimmedSystemPromptAppend = binding.systemPromptAppend?.trim() ?? "";
    const sessionMetaField =
      this.supportsSystemPromptAppendCap && trimmedSystemPromptAppend
        ? { _meta: { antigravity: { systemPrompt: { append: trimmedSystemPromptAppend } } } }
        : {};
    this.appliedNativeSystemPrompt =
      this.supportsSystemPromptAppendCap && trimmedSystemPromptAppend
        ? trimmedSystemPromptAppend
        : null;

    if (binding.resumeAcpSessionId) {
      try {
        const resumed = await connection.agent.request<Record<string, unknown>>("session/resume", {
          sessionId: binding.resumeAcpSessionId,
          cwd: binding.cwd,
          mcpServers: acpMcpServers,
          ...extraDirField,
          ...sessionMetaField,
        });
        sessionResp = {
          sessionId: binding.resumeAcpSessionId,
          configOptions: resumed?.configOptions,
          _meta: resumed?._meta,
        };
      } catch {
        sessionResp = await connection.agent.request("session/new", {
          cwd: binding.cwd,
          mcpServers: acpMcpServers,
          ...extraDirField,
          ...sessionMetaField,
        });
      }
    } else {
      sessionResp = await connection.agent.request("session/new", {
        cwd: binding.cwd,
        mcpServers: acpMcpServers,
        ...extraDirField,
        ...sessionMetaField,
      });
    }

    this.acpSessionId = sessionResp.sessionId;
    const parsedTier = parseAcpAccountTier(sessionResp._meta);
    if (parsedTier) {
      this.accountTier = parsedTier;
    }
    const parsedConfig = parseAcpConfigOptions(sessionResp.configOptions);
    this.models = parsedConfig.models;
    this.currentModelId = parsedConfig.currentModelId;
    this.currentThoughtLevel = parsedConfig.currentThoughtLevel;

    if (parsedConfig.models.length > 0) {
      this.boundCallbacks.onEvent({
        type: "config_options_updated",
        sessionId: this.boundSessionId,
        models: parsedConfig.models,
        currentModelId: parsedConfig.currentModelId,
        currentThoughtLevel: parsedConfig.currentThoughtLevel,
      });
    }

    this.boundCallbacks.onEvent({
      type: "runtime_status",
      sessionId: this.boundSessionId,
      status: "ready",
    });

    return {
      acpSessionId: sessionResp.sessionId,
      agentVersion: this.agentVersion,
      compatibleVersion: this.compatibleVersion,
      steersWithPrompt: this.steersWithPrompt,
      supportsSystemPromptAppend: this.supportsSystemPromptAppendCap,
      nativeSystemPromptApplied: this.appliedNativeSystemPrompt,
      models: this.models,
      currentModelId: this.currentModelId,
      currentThoughtLevel: this.currentThoughtLevel,
      commands: this.commands,
      accountTier: this.accountTier,
    };
  }

  /**
   * Re-binds a project-ready runtime (which already completed `session/new` for the same
   * workspace and MCP topology) to a concrete desktop `sessionId` and live callbacks in 0ms
   * without issuing another `session/new` RPC round-trip.
   */
  rebindSession(sessionId: string, callbacks: AcpHostCallbacks): AcpSessionStartResult {
    if (!this.isRunning || !this.acpSessionId) {
      throw new Error("Cannot rebind ACP runtime without an active attached session");
    }
    this.boundSessionId = sessionId;
    this.boundCallbacks = callbacks;

    if (this.models.length > 0) {
      this.boundCallbacks.onEvent({
        type: "config_options_updated",
        sessionId: this.boundSessionId,
        models: this.models,
        currentModelId: this.currentModelId,
        currentThoughtLevel: this.currentThoughtLevel,
      });
    }
    this.boundCallbacks.onEvent({
      type: "runtime_status",
      sessionId: this.boundSessionId,
      status: "ready",
    });

    return {
      acpSessionId: this.acpSessionId,
      agentVersion: this.agentVersion,
      compatibleVersion: this.compatibleVersion,
      steersWithPrompt: this.steersWithPrompt,
      supportsSystemPromptAppend: this.supportsSystemPromptAppendCap,
      nativeSystemPromptApplied: this.appliedNativeSystemPrompt,
      models: this.models,
      currentModelId: this.currentModelId,
      currentThoughtLevel: this.currentThoughtLevel,
      commands: this.commands,
      accountTier: this.accountTier,
    };
  }

  async start(): Promise<AcpSessionStartResult> {
    await this.prewarm();
    return await this.attachSession({
      sessionId: this.options.sessionId,
      cwd: this.options.cwd,
      additionalDirs: this.options.additionalDirs,
      mcpServers: this.options.mcpServers,
      systemPromptAppend: this.options.systemPromptAppend,
      resumeAcpSessionId: this.options.resumeAcpSessionId,
      callbacks: this.options.callbacks,
    });
  }

  async setModel(modelId: string): Promise<void> {
    if (!this.connection || !this.acpSessionId) return;
    const resp = await this.connection.agent.request("session/set_config_option", {
      sessionId: this.acpSessionId,
      configId: "model",
      value: modelId,
    });
    const parsed = parseAcpConfigOptions((resp as Record<string, unknown>).configOptions);
    if (parsed.models.length > 0) {
      this.models = parsed.models;
      this.currentModelId = parsed.currentModelId ?? modelId;
      this.currentThoughtLevel = parsed.currentThoughtLevel;
      this.boundCallbacks.onEvent({
        type: "config_options_updated",
        sessionId: this.boundSessionId,
        models: this.models,
        currentModelId: this.currentModelId,
        currentThoughtLevel: this.currentThoughtLevel,
      });
    } else {
      this.currentModelId = modelId;
    }
  }

  async setThoughtLevel(thoughtLevel: string): Promise<void> {
    if (!this.connection || !this.acpSessionId) return;
    const resp = await this.connection.agent.request("session/set_config_option", {
      sessionId: this.acpSessionId,
      configId: "thought_level",
      value: thoughtLevel,
    });
    const parsed = parseAcpConfigOptions((resp as Record<string, unknown>).configOptions);
    this.currentThoughtLevel = parsed.currentThoughtLevel ?? thoughtLevel;
    if (parsed.models.length > 0) {
      this.models = parsed.models;
      this.boundCallbacks.onEvent({
        type: "config_options_updated",
        sessionId: this.boundSessionId,
        models: this.models,
        currentModelId: this.currentModelId,
        currentThoughtLevel: this.currentThoughtLevel,
      });
    }
  }

  async sendPrompt(
    turnId: string,
    text: string,
    attachments: AttachmentInput[] = [],
    options?: { isSteer?: boolean },
  ): Promise<{ stopReason: string; turnFailure?: AntigravityTurnFailure | null }> {
    if (!this.connection || !this.acpSessionId) {
      throw new Error("ACP session is not started");
    }
    const contentBlocks = buildPromptContentBlocks(text, attachments);
    if (contentBlocks.length === 0) {
      throw new Error("Prompt requires non-empty text or supported attachments");
    }

    if (options?.isSteer) {
      const result = await this.connection.agent.request("session/prompt", {
        sessionId: this.acpSessionId,
        prompt: contentBlocks,
      });
      return { stopReason: result.stopReason ?? "end_turn" };
    }

    this.activeTurnId = turnId;
    this.readRepair.reset();
    const beforeStepIdx = this.options.customArgs
      ? -1
      : await readLastNativeStepIndex(this.options.profile, this.acpSessionId);
    this.startTurnLogWatcher();
    try {
      const result = await this.connection.agent.request("session/prompt", {
        sessionId: this.acpSessionId,
        prompt: contentBlocks,
      });
      const stopReason = result.stopReason ?? "end_turn";
      const usageObj = (result as unknown as { usage?: Record<string, unknown> | null }).usage;
      if (usageObj && typeof usageObj === "object") {
        const inputTokens = typeof usageObj.inputTokens === "number" ? usageObj.inputTokens : 0;
        const outputTokens = typeof usageObj.outputTokens === "number" ? usageObj.outputTokens : 0;
        const thinkingTokens =
          typeof usageObj.thoughtTokens === "number"
            ? usageObj.thoughtTokens
            : typeof usageObj.thinkingTokens === "number"
              ? usageObj.thinkingTokens
              : 0;
        const cachedReadTokens =
          typeof usageObj.cachedReadTokens === "number"
            ? usageObj.cachedReadTokens
            : typeof usageObj.cacheReadTokens === "number"
              ? usageObj.cacheReadTokens
              : undefined;
        const cachedWriteTokens =
          typeof usageObj.cachedWriteTokens === "number"
            ? usageObj.cachedWriteTokens
            : typeof usageObj.cacheWriteTokens === "number"
              ? usageObj.cacheWriteTokens
              : undefined;
        const totalTokens =
          typeof usageObj.totalTokens === "number" ? usageObj.totalTokens : undefined;
        if (inputTokens > 0 || outputTokens > 0 || thinkingTokens > 0 || (totalTokens ?? 0) > 0) {
          // PromptResponse.usage aggregates cumulative tokens across all multi-step tool calls
          // in the turn (so cachedReadTokens/totalTokens can exceed contextWindow). Never write
          // it into `contextUsed`, which represents single-request context window occupancy
          // reported by `session/update` (`usage_update.used`).
          this.boundCallbacks.onEvent({
            type: "usage_updated",
            sessionId: this.boundSessionId,
            turnId,
            inputTokens,
            outputTokens,
            thinkingTokens,
            cachedReadTokens,
            cachedWriteTokens,
            turnTotalTokens: totalTokens,
          });
        }
      }
      const turnFailure =
        !this.options.customArgs && stopReason === "end_turn"
          ? await inspectNativeTurnOutcome(this.options.profile, this.acpSessionId, beforeStepIdx)
          : null;
      this.boundCallbacks.onEvent({
        type: "turn_completed",
        sessionId: this.boundSessionId,
        turnId,
        stopReason,
        status: stopReason === "cancelled" ? "cancelled" : "completed",
      });
      return { stopReason, ...(turnFailure ? { turnFailure } : {}) };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.boundCallbacks.onEvent({
        type: "turn_completed",
        sessionId: this.boundSessionId,
        turnId,
        stopReason: "error",
        status: "error",
        error: message,
      });
      throw err;
    } finally {
      this.stopTurnLogWatcher();
      this.readRepair.reset();
      if (this.activeTurnId === turnId) {
        this.activeTurnId = null;
      }
    }
  }

  private startTurnLogWatcher(): void {
    this.stopTurnLogWatcher();
    const logPath = this.logFilePath;
    if (!logPath) return;
    // Fast-forward offset to current EOF so only retries from this turn are reported
    try {
      if (fs.existsSync(logPath)) {
        this.logFileOffset = fs.statSync(logPath).size;
      }
    } catch {
      // ignore
    }
    this.logPollTimer = setInterval(() => {
      if (!this.activeTurnId || this.closed) {
        this.stopTurnLogWatcher();
        return;
      }
      try {
        if (!fs.existsSync(logPath)) return;
        const size = fs.statSync(logPath).size;
        if (size <= this.logFileOffset) return;
        const toRead = Math.min(size - this.logFileOffset, 16384);
        const buf = Buffer.alloc(toRead);
        const fd = fs.openSync(logPath, "r");
        try {
          fs.readSync(fd, buf, 0, toRead, this.logFileOffset);
        } finally {
          fs.closeSync(fd);
        }
        this.logFileOffset += toRead;
        const chunk = buf.toString("utf8");
        let latestNotice: AcpRuntimeRetryNotice | null = null;
        for (const line of chunk.split(/\r?\n/)) {
          const parsed = parseAcpRuntimeRetryLine(line);
          if (parsed) latestNotice = parsed;
        }
        if (latestNotice && this.boundSessionId) {
          this.boundCallbacks.onEvent({
            type: "runtime_status",
            sessionId: this.boundSessionId,
            status: "waiting_model",
            message: latestNotice.summary,
            isRateLimit: latestNotice.isRateLimit,
            retryAttempt: latestNotice.attempt,
            modelId: this.currentModelId,
          });
        }
      } catch {
        // best-effort log tailing
      }
    }, 1000);
  }

  private stopTurnLogWatcher(): void {
    if (this.logPollTimer) {
      clearInterval(this.logPollTimer);
      this.logPollTimer = null;
    }
  }

  async cancel(): Promise<void> {
    if (!this.connection || !this.acpSessionId) return;
    try {
      await this.connection.agent.notify("session/cancel", { sessionId: this.acpSessionId });
    } catch {
      // ignore cancellation race
    }
  }

  async stop(): Promise<void> {
    this.closed = true;
    this.stopTurnLogWatcher();
    const child = this.child;
    const conn = this.connection;
    const tempDir = this.tempDir;
    this.child = null;
    this.connection = null;
    this.tempDir = null;

    try {
      conn?.close();
    } catch {
      // ignore
    }
    if (child) {
      try {
        child.stdin.end();
      } catch {
        // ignore
      }
      await killProcessTree(child.pid);
    }
    if (tempDir) {
      await cleanupTempDirWithRetry(tempDir);
    }
  }

  private handleSessionUpdate(notification: acp.SessionNotification): void {
    const update = notification.update as unknown as Record<string, unknown> | undefined;
    if (!update || typeof update.sessionUpdate !== "string") return;

    const sessionId = this.boundSessionId;
    const callbacks = this.boundCallbacks;
    if (!sessionId) return;
    const turnId = this.activeTurnId ?? "post-settle";

    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const content = update.content as Record<string, unknown> | undefined;
        if (content?.type === "text" && typeof content.text === "string") {
          callbacks.onEvent({
            type: "text_delta",
            sessionId,
            turnId,
            delta: content.text,
          });
        }
        break;
      }
      case "agent_thought_chunk": {
        const content = update.content as Record<string, unknown> | undefined;
        if (content?.type === "text" && typeof content.text === "string") {
          callbacks.onEvent({
            type: "thinking_delta",
            sessionId,
            turnId,
            delta: content.text,
          });
        }
        break;
      }
      case "tool_call":
      case "tool_call_update": {
        const title = typeof update.title === "string" ? update.title : "Tool Call";
        const toolCallId =
          typeof update.toolCallId === "string" ? update.toolCallId : crypto.randomUUID();
        const kind = typeof update.kind === "string" ? update.kind : "other";
        const rawInput =
          update.rawInput && typeof update.rawInput === "object"
            ? (update.rawInput as Record<string, unknown>)
            : undefined;

        if (isUpdateStepsTool(title)) {
          const steps = extractTodoSteps(rawInput);
          if (steps) {
            callbacks.onEvent({
              type: "todo_steps_updated",
              sessionId,
              steps,
            });
            return;
          }
        }

        const rawStatus = typeof update.status === "string" ? update.status : "in_progress";
        const status: "pending" | "in_progress" | "completed" | "failed" =
          rawStatus === "completed" || rawStatus === "failed" || rawStatus === "pending"
            ? rawStatus
            : "in_progress";

        const changedPaths = extractChangedPaths(rawInput, update.locations);
        this.readRepair.trackToolCall({
          toolCallId,
          title,
          kind,
          status,
          changedPaths,
        });

        callbacks.onEvent({
          type: "tool_call",
          sessionId,
          turnId,
          toolCallId,
          title,
          kind,
          status,
          rawInput,
          output: extractToolOutputText(update.rawOutput, update.content),
          changedPaths,
        });
        break;
      }
      case "plan": {
        const steps = extractPlanTodoSteps(update.entries);
        if (steps) {
          callbacks.onEvent({
            type: "todo_steps_updated",
            sessionId,
            steps,
          });
        }
        break;
      }
      case "config_option_update": {
        const parsed = parseAcpConfigOptions(update.configOptions);
        const hasModels = parsed.models.length > 0;
        const hasChanges =
          hasModels ||
          (parsed.currentModelId !== null && parsed.currentModelId !== this.currentModelId) ||
          (parsed.currentThoughtLevel !== null &&
            parsed.currentThoughtLevel !== this.currentThoughtLevel);
        if (hasChanges) {
          if (hasModels) {
            this.models = parsed.models;
          }
          if (parsed.currentModelId !== null) {
            this.currentModelId = parsed.currentModelId;
          }
          if (parsed.currentThoughtLevel !== null) {
            this.currentThoughtLevel = parsed.currentThoughtLevel;
          }
          callbacks.onEvent({
            type: "config_options_updated",
            sessionId,
            models: this.models,
            currentModelId: this.currentModelId,
            currentThoughtLevel: this.currentThoughtLevel,
          });
        }
        break;
      }
      case "available_commands_update": {
        const cmds = normalizeSlashCommands(update.availableCommands);
        this.commands = cmds;
        callbacks.onEvent({
          type: "available_commands_updated",
          sessionId,
          commands: cmds,
        });
        break;
      }
      case "usage_update": {
        const used = typeof update.used === "number" ? update.used : undefined;
        const size = typeof update.size === "number" && update.size > 0 ? update.size : undefined;
        const cost = update.cost as Record<string, unknown> | undefined;
        const costAmount = typeof cost?.amount === "number" ? cost.amount : undefined;
        const costCurrency = typeof cost?.currency === "string" ? cost.currency : undefined;
        const meta = update._meta as Record<string, unknown> | undefined;
        const inputTokens = typeof meta?.inputTokens === "number" ? meta.inputTokens : (used ?? 0);
        const outputTokens = typeof meta?.outputTokens === "number" ? meta.outputTokens : 0;
        const thinkingTokens =
          typeof meta?.thoughtTokens === "number"
            ? meta.thoughtTokens
            : typeof meta?.thinkingTokens === "number"
              ? meta.thinkingTokens
              : 0;
        const cachedReadTokens =
          typeof meta?.cachedReadTokens === "number"
            ? meta.cachedReadTokens
            : typeof meta?.cacheReadTokens === "number"
              ? meta.cacheReadTokens
              : undefined;
        const cachedWriteTokens =
          typeof meta?.cachedWriteTokens === "number"
            ? meta.cachedWriteTokens
            : typeof meta?.cacheWriteTokens === "number"
              ? meta.cacheWriteTokens
              : undefined;
        callbacks.onEvent({
          type: "usage_updated",
          sessionId,
          turnId,
          inputTokens,
          outputTokens,
          thinkingTokens,
          cachedReadTokens,
          cachedWriteTokens,
          contextUsed: used,
          contextWindow: size,
          costAmount,
          costCurrency,
        });
        break;
      }
      default:
        // Forward-compatible: safely ignore unknown ACP notification shapes.
        break;
    }
  }

  private async handlePermissionRequest(
    params: acp.RequestPermissionRequest,
  ): Promise<acp.RequestPermissionResponse> {
    const sessionId = this.boundSessionId;
    const callbacks = this.boundCallbacks;
    const toolCall = (params.toolCall ?? {}) as unknown as Record<string, unknown>;
    const toolCallId =
      typeof toolCall.toolCallId === "string" ? toolCall.toolCallId : crypto.randomUUID();
    const options = normalizePermissionOptions(params.options);

    // 1. Route `interaction_*` requests to AskToolCard instead of PermissionCard.
    if (isInteractionQuestion(toolCallId)) {
      const ask = extractAskQuestionFromPermission(toolCall, options);
      const request: PendingAskRequest = {
        requestId: crypto.randomUUID(),
        sessionId,
        toolCallId,
        title: ask.title,
        prompt: ask.prompt,
        multiSelect: ask.multiSelect,
        options: ask.askOptions,
        source: "permission",
        createdAt: Date.now(),
      };
      callbacks.onEvent({ type: "ask_question", request });
      const answer = await callbacks.awaitUserAsk(request);
      const selected = answer.optionIds[0];
      if (!selected) {
        return { outcome: { outcome: "cancelled" } };
      }
      return {
        outcome: {
          outcome: "selected",
          optionId: selected,
        },
      };
    }

    // 2. Normal tool permission request: evaluate via Rust host-core policy first.
    const toolKind = typeof toolCall.kind === "string" ? toolCall.kind : "other";
    const toolTitle = typeof toolCall.title === "string" ? toolCall.title : "Tool Action";
    const rawInput =
      toolCall.rawInput && typeof toolCall.rawInput === "object"
        ? (toolCall.rawInput as Record<string, unknown>)
        : undefined;

    const evaluated = await callbacks.evaluatePermission({
      sessionId,
      toolKind,
      toolTitle,
      rawInput,
    });

    if (evaluated.decision === "allow") {
      const optionId = selectPermissionOptionId(options, "allow_once");
      if (optionId) {
        return { outcome: { outcome: "selected", optionId } };
      }
    } else if (evaluated.decision === "deny") {
      const optionId = selectPermissionOptionId(options, "deny");
      return optionId
        ? { outcome: { outcome: "selected", optionId } }
        : { outcome: { outcome: "cancelled" } };
    }

    // 3. Escalate to inline queued PermissionCard (no automatic timeout).
    const request: PendingPermissionRequest = {
      requestId: crypto.randomUUID(),
      sessionId,
      toolCallId,
      toolKind,
      toolTitle,
      toolKey: evaluated.toolKey,
      reason: evaluated.reason,
      rawInput,
      options,
      createdAt: Date.now(),
    };
    callbacks.onEvent({ type: "permission_request", request });

    const userResponse = await callbacks.awaitUserPermission(request);
    const chosenId =
      userResponse.optionId ?? selectPermissionOptionId(options, userResponse.decision);
    if (!chosenId) {
      return { outcome: { outcome: "cancelled" } };
    }
    return {
      outcome: {
        outcome: "selected",
        optionId: chosenId,
      },
    };
  }

  private async handleElicitationRequest(
    params: acp.CreateElicitationRequest,
  ): Promise<acp.CreateElicitationResponse> {
    const sessionId = this.boundSessionId;
    const callbacks = this.boundCallbacks;
    if (!sessionId) {
      return { action: "decline" };
    }

    const rawParams = params as unknown as Record<string, unknown>;
    const questions = extractQuestionsFromElicitation(rawParams);
    if (questions.length === 0) {
      return { action: "decline" };
    }

    const baseToolCallId =
      typeof rawParams.toolCallId === "string" && rawParams.toolCallId
        ? rawParams.toolCallId
        : `elicitation_${crypto.randomUUID().slice(0, 8)}`;

    const content: Record<string, acp.ElicitationContentValue> = {};

    for (let idx = 0; idx < questions.length; idx++) {
      const q = questions[idx];
      if (!q) continue;
      const prefix = questions.length > 1 ? `(${idx + 1}/${questions.length}) ` : "";
      const request: PendingAskRequest = {
        requestId: crypto.randomUUID(),
        sessionId,
        toolCallId: questions.length > 1 ? `${baseToolCallId}_${idx + 1}` : baseToolCallId,
        title: `${prefix}${q.title}`,
        prompt: q.prompt === q.title ? `${prefix}${q.title}` : q.prompt,
        multiSelect: q.multiSelect,
        options: q.askOptions,
        source: "elicitation",
        createdAt: Date.now(),
      };
      callbacks.onEvent({ type: "ask_question", request });
      const answer = await callbacks.awaitUserAsk(request);
      const trimmedCustom = answer.customAnswer?.trim();

      if (answer.optionIds.length === 0 && !trimmedCustom) {
        return { action: "decline" };
      }

      if (answer.optionIds.length > 0) {
        if (q.fieldType === "array") {
          content[q.fieldKey] =
            trimmedCustom && !q.otherFieldKey
              ? [...answer.optionIds, trimmedCustom]
              : answer.optionIds;
        } else if (q.fieldType === "boolean") {
          content[q.fieldKey] = answer.optionIds[0] === "true";
        } else {
          const first = answer.optionIds[0];
          if (first !== undefined) {
            content[q.fieldKey] = first;
          }
        }
        if (trimmedCustom && q.otherFieldKey) {
          content[q.otherFieldKey] = trimmedCustom;
        }
      } else if (trimmedCustom) {
        if (q.otherFieldKey) {
          content[q.otherFieldKey] = trimmedCustom;
        } else if (q.fieldType === "string") {
          content[q.fieldKey] = trimmedCustom;
        } else if (q.fieldType === "array") {
          content[q.fieldKey] = [trimmedCustom];
        } else {
          return { action: "decline" };
        }
      }
    }

    return {
      action: "accept",
      content,
    };
  }
}

export function normalizeRelativeReadPath(cwd: string, requestedPath: string): string {
  if (!path.isAbsolute(requestedPath)) return requestedPath;
  return path.relative(cwd, requestedPath);
}
