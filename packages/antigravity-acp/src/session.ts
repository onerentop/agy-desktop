import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type * as acp from "@agentclientprotocol/sdk";
import {
  type AcpNormalizedEvent,
  type AgentBackendKind,
  type AttachmentInput,
  type AuthMethod,
  isCloudOrchestratorModel,
  type ModelOption,
  mergeNormalizedModelCatalog,
  type NetworkProxyConfig,
  type OfficialQuotaBucket,
  type OfficialQuotaGroup,
  type OfficialQuotaSnapshot,
  type PendingAskRequest,
  type PendingPermissionRequest,
  resolveAccountTierMultiple,
  type SlashCommand,
} from "@agy-desktop/shared";
import { buildPromptContentBlocks } from "./attachments.ts";
import {
  AcpProcessHost,
  type AcpRuntimeRetryNotice,
  type AcpSessionSlot,
  type AcpSpawnOverride,
  type AcpUrlElicitationRequest,
} from "./processHost.ts";
import type { AgyProfile } from "./profile.ts";
import {
  AcpAuthenticationRequiredError,
  createReadCompletionRepair,
  extractAskQuestionFromPermission,
  extractChangedPaths,
  extractPlanTodoSteps,
  extractQuestionsFromElicitation,
  extractTodoSteps,
  extractToolOutputText,
  isAcpAuthenticationRequiredError,
  isInteractionQuestion,
  isUpdateStepsTool,
  normalizePermissionOptions,
  normalizeSlashCommands,
  parseAcpConfigOptions,
  selectPermissionOptionId,
  validateElicitationUrl,
} from "./protocol.ts";
import {
  type AntigravityTurnFailure,
  inspectNativeTurnOutcome,
  readLastNativeStepIndex,
} from "./turn-outcome.ts";
import { TurnStreamTimer, UsageLedgerNormalizer } from "./usage-telemetry.ts";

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
  onUrlElicitation?: (
    req: AcpUrlElicitationRequest,
  ) => Promise<{ action: "accept" | "decline" }>;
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

export function formatAcpMcpServers(
  servers: AcpMcpServerInput[],
  options?: { allowHttp?: boolean; allowSse?: boolean },
): acp.McpServer[] {
  const allowHttp = options?.allowHttp !== false;
  const allowSse = options?.allowSse !== false;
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
      if (srv.transport === "http" && !allowHttp) continue;
      if (srv.transport === "sse" && !allowSse) continue;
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
  backendId?: string;
  backendKind?: AgentBackendKind;
  spawnOverride?: AcpSpawnOverride;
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
  /** Optional shared long-lived `AcpProcessHost` for single-process multi-session multiplexing. */
  sharedHost?: AcpProcessHost | null;
  callbacks: AcpHostCallbacks;
}

export interface AcpAccountTier {
  name: string;
  id: string | null;
  multiple?: "5x" | "20x" | null;
  upgradeUri: string | null;
}

const AGY_SIGN_IN_PROMPT_RE = /Authentication required/i;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

/**
 * Returns `true` only for Google OAuth / Gemini Enterprise subscription sign-ins that support
 * `agy -p /usage` quota queries (API Key and Vertex AI are governed externally).
 */
export function isOAuthPlanAuthMethod(method: string | null | undefined): boolean {
  return method === "oauth-personal" || method === "oauth-business";
}

/**
 * Detects whether `agy` print-mode output is prompting to open a browser sign-in flow.
 */
export function isAgyAuthRequiredOutput(text: string): boolean {
  return AGY_SIGN_IN_PROMPT_RE.test(text);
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
  const description =
    typeof tierObj.description === "string" && tierObj.description.trim()
      ? tierObj.description.trim()
      : null;
  const upgradeUri =
    typeof tierObj.upgradeUri === "string" && tierObj.upgradeUri.trim()
      ? tierObj.upgradeUri.trim()
      : null;
  const multiple = resolveAccountTierMultiple({ id, name, description });
  return { name, id, multiple, upgradeUri };
}

function normalizeKnownQuotaWindow(rawWindow: string): string | null {
  const lower = rawWindow.trim().toLowerCase();
  if (!lower) return null;
  if (lower === "5h" || lower === "five_hour" || lower === "5-hour" || lower === "five-hour") {
    return "5h";
  }
  if (
    lower === "weekly" ||
    lower === "7d" ||
    lower === "1w" ||
    lower === "seven_day" ||
    lower === "seven-day"
  ) {
    return "weekly";
  }
  return rawWindow.trim();
}

function inferQuotaBucketWindow(
  bucket: Record<string, unknown>,
  parsedResetMs: number | null,
  fetchedAt: number,
): string {
  if (typeof bucket.window === "string") {
    const normalized = normalizeKnownQuotaWindow(bucket.window);
    if (normalized) return normalized;
  }
  const hints = [bucket.id, bucket.name]
    .filter((v): v is string => typeof v === "string" && v.trim() !== "")
    .join(" ");
  if (/\b(?:5h|five[\s_-]*hour|5[\s_-]*hour)\b/i.test(hints)) return "5h";
  if (/\b(?:weekly|7d|1w|seven[\s_-]*day)\b/i.test(hints)) return "weekly";
  if (parsedResetMs !== null && parsedResetMs > fetchedAt) {
    return parsedResetMs <= fetchedAt + SIX_HOURS_MS ? "5h" : "weekly";
  }
  return "unknown";
}

function extractUsageGroupModels(group: Record<string, unknown>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (value: string) => {
    const cleaned = value.trim().replace(/(?<=[a-z0-9)])\.+$/i, "");
    if (!cleaned || seen.has(cleaned)) return;
    seen.add(cleaned);
    out.push(cleaned);
  };
  if (Array.isArray(group.models)) {
    for (const item of group.models) {
      if (typeof item === "string") {
        add(item);
      } else if (item && typeof item === "object") {
        const entry = item as Record<string, unknown>;
        const name = typeof entry.name === "string" ? entry.name : entry.id;
        if (typeof name === "string") add(name);
      }
    }
  }
  if (typeof group.description === "string") {
    const listed = /(?:^|\r?\n)\s*Models within this group:\s*([^\r\n]+)/i.exec(
      group.description.trim(),
    );
    if (listed?.[1]) {
      for (const m of listed[1].split(",")) {
        add(m);
      }
    }
  }
  return out;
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
  if (parsed.status === "ERROR") return null;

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
    const models = extractUsageGroupModels(g);
    const rawBuckets = Array.isArray(g.buckets) ? g.buckets : [];
    const buckets: OfficialQuotaBucket[] = [];
    for (const rawBucket of rawBuckets) {
      if (!rawBucket || typeof rawBucket !== "object") continue;
      const b = rawBucket as Record<string, unknown>;

      const rawReset =
        typeof b.reset_time === "string" && b.reset_time.trim()
          ? b.reset_time.trim()
          : typeof b.resetTime === "string" && b.resetTime.trim()
            ? b.resetTime.trim()
            : null;
      const parsedResetMs = rawReset ? Date.parse(rawReset) : Number.NaN;
      // Filter Unix Epoch (`1970-01-01T00:00:00Z`) emitted for untouched buckets.
      const validResetMs =
        Number.isFinite(parsedResetMs) && parsedResetMs > 0 ? parsedResetMs : null;
      const resetTime = validResetMs !== null ? rawReset : null;

      const rawFraction =
        b.remaining_fraction !== undefined ? b.remaining_fraction : b.remainingFraction;
      let fractionRaw =
        typeof rawFraction === "number" && Number.isFinite(rawFraction) ? rawFraction : null;
      // Proto3 JSON omits zero-valued defaults; treat explicitly disabled buckets or omitted
      // fractions paired with an active future reset timestamp as 0% remaining.
      if (fractionRaw === null && (rawFraction === undefined || rawFraction === null)) {
        if (b.disabled === true || (validResetMs !== null && validResetMs > fetchedAt)) {
          fractionRaw = 0;
        }
      }
      if (fractionRaw === null) continue;
      const remainingFraction = Math.max(0, Math.min(1, fractionRaw));

      const windowVal = inferQuotaBucketWindow(b, validResetMs, fetchedAt);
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
      groups.push({
        name,
        description,
        ...(models.length > 0 ? { models } : {}),
        buckets,
      });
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
  private host: AcpProcessHost | null = null;
  private readonly ownsHost: boolean;
  private boundSessionId: string;
  private boundCwd: string;
  private boundCallbacks: AcpHostCallbacks;
  private appliedNativeSystemPrompt: string | null = null;
  private acpSessionId: string | null = null;
  private activeTurnId: string | null = null;
  private inFlightPromptCount = 0;
  private turnEmittedText = false;
  private models: ModelOption[] = [];
  private currentModelId: string | null = null;
  private currentThoughtLevel: string | null = null;
  private modelConfigId = "model";
  private thoughtConfigId = "thought_level";
  private legacySetModelOnly = false;
  private commands: SlashCommand[] = [];
  private availableModes: Array<{ id: string; name: string; description?: string }> = [];
  private currentModeId: string | null = null;
  private suppressingLoadReplay = false;
  private accountTier: AcpAccountTier | null = null;
  private closed = false;
  private readonly activePromptAborters = new Set<(err: Error) => void>();
  private readonly readRepair = createReadCompletionRepair();
  private readonly streamTimer = new TurnStreamTimer();
  private readonly usageLedger = new UsageLedgerNormalizer();
  private readonly options: AcpSessionRuntimeOptions;

  constructor(options: AcpSessionRuntimeOptions) {
    this.options = options;
    this.boundSessionId = options.sessionId;
    this.boundCwd = options.cwd;
    this.boundCallbacks = options.callbacks;
    if (options.sharedHost) {
      this.host = options.sharedHost;
      this.ownsHost = false;
    } else {
      this.ownsHost = true;
    }
  }

  private get connection(): acp.ClientConnection | null {
    return this.host?.connection ?? null;
  }

  get hostPid(): number | null {
    return this.host?.pid ?? null;
  }

  get isRunning(): boolean {
    return !this.closed && Boolean(this.host?.isRunning);
  }

  get isPrewarmed(): boolean {
    return !this.closed && Boolean(this.host?.isReady);
  }

  get isSessionAttached(): boolean {
    return this.isRunning && this.acpSessionId !== null;
  }

  get supportsAdditionalDirectories(): boolean {
    return Boolean(this.host?.supportsAdditionalDirectories);
  }

  get supportsSessionClose(): boolean {
    return Boolean(this.host?.supportsSessionClose);
  }

  get supportsSystemPromptAppend(): boolean {
    return Boolean(this.host?.supportsSystemPromptAppend);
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
    return this.inFlightPromptCount > 0 || this.activeTurnId !== null;
  }

  get canSteer(): boolean {
    return this.host?.steersWithPrompt ?? true;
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

  private createSlot(acpSessionId: string): AcpSessionSlot {
    return {
      acpSessionId,
      handleSessionUpdate: (notification) => this.handleSessionUpdate(notification),
      handlePermissionRequest: (params) => this.handlePermissionRequest(params),
      handleElicitationRequest: (params) => this.handleElicitationRequest(params),
      handleReadTextFile: (params) => this.handleReadTextFile(params),
      onAuthorizationUrl: (url) => {
        if (!this.closed) {
          this.boundCallbacks.onEvent({ type: "auth_url", url });
        }
      },
      onRetryNotice: (notice: AcpRuntimeRetryNotice) => {
        if (!this.closed && this.activeTurnId && this.boundSessionId) {
          this.boundCallbacks.onEvent({
            type: "runtime_status",
            sessionId: this.boundSessionId,
            status: "waiting_model",
            message: notice.summary,
            isRateLimit: notice.isRateLimit,
            retryAttempt: notice.attempt,
            modelId: this.currentModelId,
          });
        }
      },
      onHostExit: (reason: string) => {
        if (this.closed) return;
        this.closed = true;
        this.abortInFlightPrompts(new Error(reason));
        if (this.boundSessionId) {
          this.boundCallbacks.onEvent({
            type: "runtime_status",
            sessionId: this.boundSessionId,
            status: "error",
            message: reason,
          });
        }
      },
      isTurnActive: () => this.isTurnActive,
    };
  }

  /**
   * Phase 1: Ensures the underlying `AcpProcessHost` (shared or dedicated) has spawned,
   * performed `initialize`, and completed `authenticate`.
   */
  async prewarm(): Promise<void> {
    if (this.closed) {
      throw new Error("ACP session runtime is closed");
    }
    if (this.host?.isReady) return;

    if (this.boundSessionId && this.ownsHost) {
      this.boundCallbacks.onEvent({
        type: "runtime_status",
        sessionId: this.boundSessionId,
        status: "starting",
        message: "正在启动 Antigravity ACP 运行时...",
      });
    }

    if (!this.host) {
      this.host = new AcpProcessHost({
        binaryPath: this.options.binaryPath,
        profile: this.options.profile,
        authMethod: this.options.authMethod,
        backendId: this.options.backendId,
        backendKind: this.options.backendKind,
        spawnOverride: this.options.spawnOverride,
        configuredAuthMethodId: this.options.spawnOverride?.configuredAuthMethodId ?? null,
        apiKey: this.options.apiKey,
        vertexProject: this.options.vertexProject,
        vertexLocation: this.options.vertexLocation,
        vertexCredentialsPath: this.options.vertexCredentialsPath,
        networkProxy: this.options.networkProxy,
        includeDefaultCustomizations: this.options.includeDefaultCustomizations,
        agentName: this.options.agentName,
        additionalDirs: this.options.additionalDirs,
        customArgs: this.options.customArgs,
        cwd: this.boundCwd,
        onUrlElicitation: (req) =>
          this.boundCallbacks.onUrlElicitation
            ? this.boundCallbacks.onUrlElicitation(req)
            : Promise.resolve({ action: "decline" }),
        onAuthorizationUrl: (url) => {
          if (!this.closed) {
            this.boundCallbacks.onEvent({ type: "auth_url", url });
          }
        },
        onUnexpectedExit: (_host, reason) => {
          if (!this.closed && !this.acpSessionId && this.boundSessionId) {
            this.boundCallbacks.onEvent({
              type: "runtime_status",
              sessionId: this.boundSessionId,
              status: "error",
              message: reason,
            });
          }
        },
      });
    }

    await this.host.ensureReady();
  }

  /**
   * Phase 2: Binds a concrete desktop session (`sessionId`, `cwd`, `mcpServers`, `callbacks`)
   * to the ready `AcpProcessHost` via `session/new` or `session/resume` (~40-70ms on warm host).
   */
  async attachSession(binding: AcpSessionAttachOptions): Promise<AcpSessionStartResult> {
    this.boundSessionId = binding.sessionId;
    this.boundCwd = binding.cwd;
    this.boundCallbacks = binding.callbacks;

    if (!this.host?.isReady) {
      await this.prewarm();
    }
    const host = this.host;
    const connection = host?.connection;
    if (!host || !connection) {
      throw new Error("ACP connection is not initialized");
    }

    if (this.acpSessionId) {
      host.unregisterSession(this.acpSessionId);
      this.acpSessionId = null;
    }
    this.streamTimer.reset();
    this.usageLedger.resetSession();

    let sessionResp: {
      sessionId: string;
      configOptions?: unknown;
      availableCommands?: unknown;
      _meta?: unknown;
    };

    const isGenericBackend =
      Boolean(this.options.spawnOverride) ||
      (this.options.backendKind !== undefined && this.options.backendKind !== "antigravity");
    const mcpFilterOptions =
      isGenericBackend && host.mcpCapabilities
        ? { allowHttp: host.mcpCapabilities.http, allowSse: host.mcpCapabilities.sse }
        : undefined;
    const acpMcpServers = formatAcpMcpServers(binding.mcpServers ?? [], mcpFilterOptions);
    const additionalDirectories = host.supportsAdditionalDirectories
      ? normalizeAdditionalDirs(binding.additionalDirs)
      : [];
    const extraDirField = additionalDirectories.length > 0 ? { additionalDirectories } : {};
    const trimmedSystemPromptAppend = binding.systemPromptAppend?.trim() ?? "";
    const sessionMetaField =
      host.supportsSystemPromptAppend && trimmedSystemPromptAppend
        ? { _meta: { antigravity: { systemPrompt: { append: trimmedSystemPromptAppend } } } }
        : {};
    this.appliedNativeSystemPrompt =
      host.supportsSystemPromptAppend && trimmedSystemPromptAppend
        ? trimmedSystemPromptAppend
        : null;

    const createNewSessionOnce = async () => {
      try {
        return await connection.agent.request("session/new", {
          cwd: binding.cwd,
          mcpServers: acpMcpServers,
          ...extraDirField,
          ...sessionMetaField,
        });
      } catch (err) {
        if (isGenericBackend && acpMcpServers.some((s) => "type" in s)) {
          const stdioOnlyMcpServers = formatAcpMcpServers(binding.mcpServers ?? [], {
            allowHttp: false,
            allowSse: false,
          });
          return await connection.agent.request("session/new", {
            cwd: binding.cwd,
            mcpServers: stdioOnlyMcpServers,
            ...extraDirField,
            ...sessionMetaField,
          });
        }
        throw err;
      }
    };

    const authenticateAfterRequired = async (origErr: unknown): Promise<never | void> => {
      const backendId = this.options.backendId ?? this.options.backendKind ?? "acp";
      const methods = host.authMethods;
      const configuredId = this.options.spawnOverride?.configuredAuthMethodId?.trim() || null;
      const agentMethod =
        (configuredId ? methods.find((m) => m.id === configuredId && m.type === "agent") : undefined) ??
        methods.find((m) => m.type === "agent");
      if (!agentMethod) {
        const msg = origErr instanceof Error ? origErr.message : String(origErr);
        throw new AcpAuthenticationRequiredError(backendId, methods, msg);
      }
      try {
        await host.authenticate(agentMethod.id);
      } catch (authErr) {
        const msg = authErr instanceof Error ? authErr.message : String(authErr);
        throw new AcpAuthenticationRequiredError(backendId, methods, msg);
      }
    };

    const createNewSessionWithAuthRetry = async () => {
      try {
        return await createNewSessionOnce();
      } catch (err) {
        if (!isAcpAuthenticationRequiredError(err)) {
          throw err;
        }
        await authenticateAfterRequired(err);
        try {
          return await createNewSessionOnce();
        } catch (retryErr) {
          if (isAcpAuthenticationRequiredError(retryErr)) {
            const backendId = this.options.backendId ?? this.options.backendKind ?? "acp";
            const msg = retryErr instanceof Error ? retryErr.message : String(retryErr);
            throw new AcpAuthenticationRequiredError(backendId, host.authMethods, msg);
          }
          throw retryErr;
        }
      }
    };

    const tryResumeOrLoad = async (acpSid: string) => {
      const methodsToTry: Array<"session/load" | "session/resume"> = [];
      if (host.supportsResumeSession) methodsToTry.push("session/resume");
      if (host.supportsLoadSession) methodsToTry.push("session/load");
      if (methodsToTry.length === 0) {
        throw new Error("ACP host does not support session/resume or session/load");
      }

      const rawConn = connection.agent as unknown as {
        request: (method: string, params?: unknown) => Promise<Record<string, unknown>>;
      };
      const requestWithMcpFallback = async (method: "session/load" | "session/resume") => {
        const reqParams = {
          sessionId: acpSid,
          cwd: binding.cwd,
          mcpServers: acpMcpServers,
          ...extraDirField,
          ...sessionMetaField,
        };
        try {
          return await rawConn.request(method, reqParams);
        } catch (err) {
          if (
            isGenericBackend &&
            !isAcpAuthenticationRequiredError(err) &&
            acpMcpServers.some((s) => "type" in s)
          ) {
            const stdioOnlyMcpServers = formatAcpMcpServers(binding.mcpServers ?? [], {
              allowHttp: false,
              allowSse: false,
            });
            return await rawConn.request(method, {
              ...reqParams,
              mcpServers: stdioOnlyMcpServers,
            });
          }
          throw err;
        }
      };

      let lastErr: unknown;
      for (const method of methodsToTry) {
        // Register the session slot BEFORE calling `session/load` with history replay suppressed,
        // so replayed historical `session/update` frames are never buffered/truncated at 32 items
        // nor leaked into the next live turn's accumulator.
        const isLoad = method === "session/load";
        if (isLoad) {
          this.suppressingLoadReplay = true;
          host.registerSession(this.createSlot(acpSid));
        }
        try {
          const resumed = await requestWithMcpFallback(method);
          return {
            sessionId: acpSid,
            configOptions: resumed?.configOptions,
            availableCommands: resumed?.availableCommands,
            modes: resumed?.modes,
            models: resumed?.models,
            _meta: resumed?._meta,
          };
        } catch (err) {
          lastErr = err;
          if (isAcpAuthenticationRequiredError(err)) {
            await authenticateAfterRequired(err);
            try {
              const retried = await requestWithMcpFallback(method);
              return {
                sessionId: acpSid,
                configOptions: retried?.configOptions,
                availableCommands: retried?.availableCommands,
                modes: retried?.modes,
                models: retried?.models,
                _meta: retried?._meta,
              };
            } catch (retryErr) {
              if (isAcpAuthenticationRequiredError(retryErr)) {
                const backendId = this.options.backendId ?? this.options.backendKind ?? "acp";
                const msg = retryErr instanceof Error ? retryErr.message : String(retryErr);
                throw new AcpAuthenticationRequiredError(backendId, host.authMethods, msg);
              }
              throw retryErr;
            }
          }
          if (isLoad) {
            host.unregisterSession(acpSid);
          }
        } finally {
          if (isLoad) {
            this.suppressingLoadReplay = false;
          }
        }
      }
      throw lastErr;
    };

    if (binding.resumeAcpSessionId) {
      try {
        sessionResp = await tryResumeOrLoad(binding.resumeAcpSessionId);
      } catch (resumeErr) {
        if (resumeErr instanceof AcpAuthenticationRequiredError) {
          throw resumeErr;
        }
        sessionResp = await createNewSessionWithAuthRetry();
      }
    } else {
      sessionResp = await createNewSessionWithAuthRetry();
    }

    this.acpSessionId = sessionResp.sessionId;
    host.registerSession(this.createSlot(sessionResp.sessionId));

    const parsedTier = parseAcpAccountTier(sessionResp._meta);
    if (parsedTier) {
      this.accountTier = parsedTier;
    }
    const rawSessionResp = sessionResp as unknown as Record<string, unknown>;
    if (rawSessionResp.availableCommands !== undefined) {
      this.commands = normalizeSlashCommands(rawSessionResp.availableCommands);
    }
    const parsedConfig = parseAcpConfigOptions(
      sessionResp.configOptions,
      rawSessionResp.models,
      rawSessionResp.modes,
    );
    if (parsedConfig.modes && parsedConfig.modes.length > 0) {
      this.availableModes = parsedConfig.modes;
    }
    if (parsedConfig.currentModeId !== undefined) {
      this.currentModeId = parsedConfig.currentModeId;
    }
    if (parsedConfig.modelConfigId) this.modelConfigId = parsedConfig.modelConfigId;
    if (parsedConfig.thoughtConfigId) this.thoughtConfigId = parsedConfig.thoughtConfigId;
    this.legacySetModelOnly = Boolean(
      parsedConfig.legacySetModelOnly && !parsedConfig.modelConfigId,
    );
    this.models = mergeNormalizedModelCatalog(parsedConfig.models, this.models);
    this.currentModelId = parsedConfig.currentModelId;
    this.currentThoughtLevel = parsedConfig.currentThoughtLevel;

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
      acpSessionId: sessionResp.sessionId,
      agentVersion: host.agentVersion,
      compatibleVersion: host.compatibleVersion,
      steersWithPrompt: host.steersWithPrompt,
      supportsSystemPromptAppend: host.supportsSystemPromptAppend,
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
    if (!this.isRunning || !this.acpSessionId || !this.host) {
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
      agentVersion: this.host.agentVersion,
      compatibleVersion: this.host.compatibleVersion,
      steersWithPrompt: this.host.steersWithPrompt,
      supportsSystemPromptAppend: this.host.supportsSystemPromptAppend,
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
    let resp: unknown;
    if (this.legacySetModelOnly) {
      await this.connection.agent.request("session/set_model", {
        sessionId: this.acpSessionId,
        modelId,
      });
      this.currentModelId = modelId;
      return;
    }
    try {
      resp = await this.connection.agent.request("session/set_config_option", {
        sessionId: this.acpSessionId,
        configId: this.modelConfigId,
        value: modelId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = (err as { code?: unknown })?.code;
      if (code === -32601 || /method not found/i.test(msg)) {
        await this.connection.agent.request("session/set_model", {
          sessionId: this.acpSessionId,
          modelId,
        });
        this.legacySetModelOnly = true;
        this.currentModelId = modelId;
        return;
      }
      throw err;
    }
    const parsed = parseAcpConfigOptions((resp as Record<string, unknown>).configOptions);
    if (parsed.modelConfigId) this.modelConfigId = parsed.modelConfigId;
    if (parsed.thoughtConfigId) this.thoughtConfigId = parsed.thoughtConfigId;
    if (parsed.models.length > 0) {
      this.models = mergeNormalizedModelCatalog(parsed.models, this.models);
      this.currentModelId = parsed.currentModelId ?? modelId;
      const activeObj =
        this.models.find((m) => m.id === this.currentModelId) ?? this.currentModelId;
      this.currentThoughtLevel = isCloudOrchestratorModel(activeObj)
        ? null
        : parsed.currentThoughtLevel;
      this.boundCallbacks.onEvent({
        type: "config_options_updated",
        sessionId: this.boundSessionId,
        models: this.models,
        currentModelId: this.currentModelId,
        currentThoughtLevel: this.currentThoughtLevel,
      });
    } else {
      this.currentModelId = modelId;
      const modelObj = this.models.find((m) => m.id === modelId) ?? modelId;
      if (isCloudOrchestratorModel(modelObj)) {
        this.currentThoughtLevel = null;
      }
    }
  }

  async setThoughtLevel(thoughtLevel: string): Promise<void> {
    if (!this.connection || !this.acpSessionId) return;
    const resp = await this.connection.agent.request("session/set_config_option", {
      sessionId: this.acpSessionId,
      configId: this.thoughtConfigId,
      value: thoughtLevel,
    });
    const parsed = parseAcpConfigOptions((resp as Record<string, unknown>).configOptions);
    if (parsed.modelConfigId) this.modelConfigId = parsed.modelConfigId;
    if (parsed.thoughtConfigId) this.thoughtConfigId = parsed.thoughtConfigId;
    if (parsed.models.length > 0) {
      this.models = mergeNormalizedModelCatalog(parsed.models, this.models);
    }
    const activeObj = this.models.find((m) => m.id === this.currentModelId) ?? this.currentModelId;
    this.currentThoughtLevel = isCloudOrchestratorModel(activeObj)
      ? null
      : (parsed.currentThoughtLevel ?? thoughtLevel);
    if (parsed.models.length > 0) {
      this.boundCallbacks.onEvent({
        type: "config_options_updated",
        sessionId: this.boundSessionId,
        models: this.models,
        currentModelId: this.currentModelId,
        currentThoughtLevel: this.currentThoughtLevel,
      });
    }
  }

  private emitPromptResponseUsage(
    turnId: string,
    result: unknown,
    options?: { isSteerDelta?: boolean },
  ): void {
    const usageObj = (result as { usage?: Record<string, unknown> | null } | null)?.usage;
    if (!usageObj || typeof usageObj !== "object") return;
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
    const totalTokens = typeof usageObj.totalTokens === "number" ? usageObj.totalTokens : undefined;
    if (
      inputTokens > 0 ||
      outputTokens > 0 ||
      thinkingTokens > 0 ||
      (cachedReadTokens ?? 0) > 0 ||
      (totalTokens ?? 0) > 0
    ) {
      const timing = this.streamTimer.snapshot();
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
        ttftMs: timing.ttftMs,
        activeDecodeMs: timing.activeDecodeMs,
        ...(options?.isSteerDelta ? { isSteerDelta: true } : {}),
      });
    }
  }

  private abortInFlightPrompts(error: Error): void {
    if (this.activePromptAborters.size === 0) return;
    const aborters = [...this.activePromptAborters];
    this.activePromptAborters.clear();
    for (const abort of aborters) {
      abort(error);
    }
  }

  private async requestSessionPrompt(
    connection: acp.ClientConnection,
    acpSessionId: string,
    prompt: acp.ContentBlock[],
  ): Promise<acp.PromptResponse> {
    let abortReject: ((err: Error) => void) | null = null;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      abortReject = reject;
    });
    const aborter = (err: Error) => {
      abortReject?.(err);
    };
    this.activePromptAborters.add(aborter);
    const reqPromise = connection.agent.request("session/prompt", {
      sessionId: acpSessionId,
      prompt,
    });
    // Prevent unhandled rejection if `abortPromise` settles first (e.g. via stop()/onHostExit)
    // and the underlying JSON-RPC transport later rejects the orphaned prompt request.
    reqPromise.catch(() => {});
    try {
      return await Promise.race([reqPromise, abortPromise]);
    } finally {
      this.activePromptAborters.delete(aborter);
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
      const effectiveTurnId = this.activeTurnId ?? turnId;
      this.inFlightPromptCount += 1;
      if (!this.activeTurnId) {
        this.activeTurnId = effectiveTurnId;
      }
      this.host?.notifyTurnStateChanged();
      try {
        const result = await this.requestSessionPrompt(
          this.connection,
          this.acpSessionId,
          contentBlocks,
        );
        const stopReason = result.stopReason ?? "end_turn";
        this.emitPromptResponseUsage(effectiveTurnId, result, { isSteerDelta: true });
        if (this.inFlightPromptCount <= 1) {
          const finalTiming = this.streamTimer.finishTurn();
          this.boundCallbacks.onEvent({
            type: "turn_completed",
            sessionId: this.boundSessionId,
            turnId: effectiveTurnId,
            stopReason,
            status: stopReason === "cancelled" ? "cancelled" : "completed",
            ttftMs: finalTiming.ttftMs,
            activeDecodeMs: finalTiming.activeDecodeMs,
          });
        }
        return { stopReason };
      } catch (err) {
        if (this.inFlightPromptCount <= 1) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const finalTiming = this.streamTimer.finishTurn();
          this.boundCallbacks.onEvent({
            type: "turn_completed",
            sessionId: this.boundSessionId,
            turnId: effectiveTurnId,
            stopReason: "error",
            status: "error",
            error: errMsg,
            ttftMs: finalTiming.ttftMs,
            activeDecodeMs: finalTiming.activeDecodeMs,
          });
        }
        throw err;
      } finally {
        this.inFlightPromptCount = Math.max(0, this.inFlightPromptCount - 1);
        if (this.inFlightPromptCount === 0) {
          this.readRepair.reset();
          if (this.activeTurnId === effectiveTurnId) {
            this.activeTurnId = null;
          }
        }
        this.host?.notifyTurnStateChanged();
      }
    }

    this.activeTurnId = turnId;
    if (this.inFlightPromptCount === 0) {
      this.streamTimer.startTurn(turnId);
      this.usageLedger.startTurn();
    }
    this.inFlightPromptCount += 1;
    this.turnEmittedText = false;
    this.readRepair.reset();
    const isGenericBackend =
      Boolean(this.options.spawnOverride) ||
      (this.options.backendKind !== undefined && this.options.backendKind !== "antigravity");
    // Kick off step-index baseline read concurrently WITHOUT blocking `session/prompt` dispatch.
    const beforeStepIdxPromise =
      this.options.customArgs || isGenericBackend
        ? Promise.resolve(-1)
        : readLastNativeStepIndex(this.options.profile, this.acpSessionId).catch(() => -1);
    this.host?.notifyTurnStateChanged();
    try {
      if (this.closed || !this.connection || !this.acpSessionId) {
        throw new Error("ACP session runtime stopped");
      }
      const result = await this.requestSessionPrompt(
        this.connection,
        this.acpSessionId,
        contentBlocks,
      );
      const stopReason = result.stopReason ?? "end_turn";
      this.emitPromptResponseUsage(turnId, result);
      // Only open the native conversation SQLite file to probe for silent errors when the turn
      // ended without emitting any assistant text (saves 2 sync SQLite file opens per normal turn).
      let turnFailure: AntigravityTurnFailure | null = null;
      if (
        !this.options.customArgs &&
        !isGenericBackend &&
        stopReason === "end_turn" &&
        !this.turnEmittedText
      ) {
        const beforeStepIdx = await beforeStepIdxPromise;
        turnFailure = await inspectNativeTurnOutcome(
          this.options.profile,
          this.acpSessionId,
          beforeStepIdx,
        );
      }
      if (this.inFlightPromptCount <= 1) {
        const finalTiming = this.streamTimer.finishTurn();
        this.boundCallbacks.onEvent({
          type: "turn_completed",
          sessionId: this.boundSessionId,
          turnId,
          stopReason,
          status: stopReason === "cancelled" ? "cancelled" : "completed",
          ttftMs: finalTiming.ttftMs,
          activeDecodeMs: finalTiming.activeDecodeMs,
        });
      }
      return { stopReason, ...(turnFailure ? { turnFailure } : {}) };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (this.inFlightPromptCount <= 1) {
        const finalTiming = this.streamTimer.finishTurn();
        this.boundCallbacks.onEvent({
          type: "turn_completed",
          sessionId: this.boundSessionId,
          turnId,
          stopReason: "error",
          status: "error",
          error: message,
          ttftMs: finalTiming.ttftMs,
          activeDecodeMs: finalTiming.activeDecodeMs,
        });
      }
      throw err;
    } finally {
      this.inFlightPromptCount = Math.max(0, this.inFlightPromptCount - 1);
      if (this.inFlightPromptCount === 0) {
        this.readRepair.reset();
        if (this.activeTurnId === turnId) {
          this.activeTurnId = null;
        }
      }
      this.host?.notifyTurnStateChanged();
    }
  }

  private async handleReadTextFile(
    params: acp.ReadTextFileRequest,
  ): Promise<acp.ReadTextFileResponse> {
    let succeeded = false;
    try {
      const fullContent = await this.boundCallbacks.readWorkspaceTextFile({
        sessionId: this.boundSessionId,
        cwd: this.boundCwd,
        filePath: params.path,
      });
      succeeded = true;
      const rawLine = typeof params.line === "number" && Number.isFinite(params.line) ? Math.floor(params.line) : null;
      const rawLimit = typeof params.limit === "number" && Number.isFinite(params.limit) ? Math.floor(params.limit) : null;
      if ((rawLine !== null && rawLine > 0) || (rawLimit !== null && rawLimit >= 0)) {
        const newline = fullContent.includes("\r\n") ? "\r\n" : "\n";
        const lines = fullContent.split(/\r?\n/);
        const startIdx = rawLine !== null && rawLine > 0 ? Math.max(0, rawLine - 1) : 0;
        const endIdx =
          rawLimit !== null && rawLimit >= 0 ? startIdx + rawLimit : lines.length;
        return { content: lines.slice(startIdx, endIdx).join(newline) };
      }
      return { content: fullContent };
    } finally {
      const repaired = this.readRepair.markReadServed(params.path, succeeded);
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
  }

  async cancel(): Promise<void> {
    if (!this.connection || !this.acpSessionId) return;
    try {
      await this.connection.agent.notify("session/cancel", { sessionId: this.acpSessionId });
    } catch {
      // ignore cancellation race
    }
  }

  async setMode(modeId: string): Promise<void> {
    if (!this.connection || !this.acpSessionId) return;
    const rawConn = this.connection.agent as unknown as {
      request: (method: string, params?: unknown) => Promise<unknown>;
    };
    await rawConn.request("session/set_mode", {
      sessionId: this.acpSessionId,
      modeId,
    });
    this.currentModeId = modeId;
  }

  get currentMode(): string | null {
    return this.currentModeId;
  }

  get sessionModes(): ReadonlyArray<{ id: string; name: string; description?: string }> {
    return this.availableModes;
  }

  async deleteSession(targetSessionId?: string): Promise<void> {
    const host = this.host;
    const acpSid = targetSessionId ?? this.acpSessionId;
    if (!host || !acpSid || !host.supportsDeleteSession || !host.isRunning || !host.connection) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const rawConn = host.connection.agent as unknown as {
        request: (method: string, params?: unknown) => Promise<unknown>;
      };
      const reqPromise = rawConn.request("session/delete", { sessionId: acpSid });
      reqPromise.catch(() => {});
      await Promise.race([
        reqPromise,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 5_000);
        }),
      ]);
    } catch {
      // best-effort session deletion cleanup
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async stop(): Promise<void> {
    if (this.closed && !this.ownsHost) {
      this.abortInFlightPrompts(new Error("ACP session runtime stopped"));
      return;
    }
    this.closed = true;
    const host = this.host;
    const acpSid = this.acpSessionId;
    this.acpSessionId = null;
    this.activeTurnId = null;
    this.abortInFlightPrompts(new Error("ACP session runtime stopped"));

    if (host && acpSid) {
      host.unregisterSession(acpSid);
      if (host.supportsSessionClose && host.isRunning && host.connection) {
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          const closePromise = host.connection.agent.request("session/close", { sessionId: acpSid });
          closePromise.catch(() => {});
          await Promise.race([
            closePromise,
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 1000);
            }),
          ]);
        } catch {
          // ignore close race
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
    }

    if (this.ownsHost) {
      this.host = null;
      if (host) {
        await host.stop();
      }
    } else {
      host?.notifyTurnStateChanged();
    }
  }

  private handleSessionUpdate(notification: acp.SessionNotification): void {
    const update = notification.update as unknown as Record<string, unknown> | undefined;
    if (!update || typeof update.sessionUpdate !== "string") return;

    const sessionId = this.boundSessionId;
    const callbacks = this.boundCallbacks;
    if (!sessionId) return;

    // During `session/load`, agents replay historical chat chunks via `session/update`.
    // Allow session metadata updates (config/commands/mode) while dropping replayed chat frames
    // so they never pollute the next live turn's accumulator.
    if (
      this.suppressingLoadReplay &&
      update.sessionUpdate !== "config_options_update" &&
      update.sessionUpdate !== "available_commands_update" &&
      update.sessionUpdate !== "current_mode_update"
    ) {
      return;
    }
    const turnId = this.activeTurnId ?? "post-settle";

    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const content = update.content as Record<string, unknown> | undefined;
        if (content?.type === "text" && typeof content.text === "string") {
          if (content.text.length > 0) {
            this.streamTimer.onContentChunk(content.text);
          }
          if (content.text.trim().length > 0) {
            this.turnEmittedText = true;
          }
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
          if (content.text.length > 0) {
            this.streamTimer.onContentChunk(content.text);
          }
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
        this.streamTimer.onToolCall(toolCallId, status);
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
      case "config_option_update":
      case "config_options_update": {
        const parsed = parseAcpConfigOptions(update.configOptions);
        if (parsed.modelConfigId) this.modelConfigId = parsed.modelConfigId;
        if (parsed.thoughtConfigId) this.thoughtConfigId = parsed.thoughtConfigId;
        const hasModels = parsed.models.length > 0;
        const hasChanges =
          hasModels ||
          (parsed.currentModelId !== null && parsed.currentModelId !== this.currentModelId) ||
          (parsed.currentThoughtLevel !== null &&
            parsed.currentThoughtLevel !== this.currentThoughtLevel);
        if (hasChanges) {
          if (hasModels) {
            this.models = mergeNormalizedModelCatalog(parsed.models, this.models);
          }
          if (parsed.currentModelId !== null) {
            this.currentModelId = parsed.currentModelId;
          }
          const activeObj =
            this.models.find((m) => m.id === this.currentModelId) ?? this.currentModelId;
          if (isCloudOrchestratorModel(activeObj)) {
            this.currentThoughtLevel = null;
          } else if (parsed.currentThoughtLevel !== null) {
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
        // Never treat ACP `usage_update.used` (total active context occupancy, mostly cached reads)
        // as uncached `inputTokens`, otherwise turn billing & SQLite persistence get inflated.
        const normalizedMeta = this.usageLedger.normalizeMetaUsage(meta);
        const timing = this.streamTimer.snapshot();
        callbacks.onEvent({
          type: "usage_updated",
          sessionId,
          turnId,
          inputTokens: normalizedMeta.inputTokens,
          outputTokens: normalizedMeta.outputTokens,
          thinkingTokens: normalizedMeta.thinkingTokens,
          cachedReadTokens: normalizedMeta.cachedReadTokens,
          cachedWriteTokens: normalizedMeta.cachedWriteTokens,
          contextUsed: used,
          contextWindow: size,
          costAmount,
          costCurrency,
          ttftMs: timing.ttftMs,
          activeDecodeMs: timing.activeDecodeMs,
        });
        break;
      }
      case "current_mode_update": {
        const nextModeId =
          typeof update.currentModeId === "string"
            ? update.currentModeId.trim()
            : typeof update.modeId === "string"
              ? update.modeId.trim()
              : "";
        if (nextModeId) {
          this.currentModeId = nextModeId;
        }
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
      const waitKey = `ask:${request.requestId}`;
      this.streamTimer.beginWait(waitKey);
      const answer = await callbacks.awaitUserAsk(request).finally(() => {
        this.streamTimer.endWait(waitKey);
      });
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

    const waitKey = `perm:${request.requestId}`;
    this.streamTimer.beginWait(waitKey);
    const userResponse = await callbacks.awaitUserPermission(request).finally(() => {
      this.streamTimer.endWait(waitKey);
    });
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
    if (rawParams.mode === "url") {
      const validatedUrl = validateElicitationUrl(rawParams.url);
      if (!validatedUrl || !callbacks.onUrlElicitation) {
        return { action: "decline" };
      }
      const elicitationId =
        typeof rawParams.elicitationId === "string" && rawParams.elicitationId.trim()
          ? rawParams.elicitationId.trim()
          : `url_${crypto.randomUUID().slice(0, 8)}`;
      const message =
        typeof rawParams.message === "string" && rawParams.message.trim()
          ? rawParams.message.trim()
          : "请在浏览器中完成授权验证";
      return await callbacks.onUrlElicitation({
        elicitationId,
        url: validatedUrl,
        message,
        sessionId,
      });
    }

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
      const waitKey = `ask:${request.requestId}`;
      this.streamTimer.beginWait(waitKey);
      const answer = await callbacks.awaitUserAsk(request).finally(() => {
        this.streamTimer.endWait(waitKey);
      });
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

const UNC_PATH_RE = /^(\\\\|\/\/)/;
const WINDOWS_RESERVED_DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function hasWindowsReservedSegment(relPath: string): boolean {
  for (const rawSeg of relPath.split(/[\\/]+/)) {
    if (!rawSeg) continue;
    const baseName = rawSeg.replace(/\.+$/, "").split(".")[0] ?? "";
    if (WINDOWS_RESERVED_DEVICE_NAME_RE.test(baseName)) {
      return true;
    }
  }
  return false;
}

function isContainedWithTrailingSep(basePath: string, candidatePath: string): boolean {
  const normBase = process.platform === "win32" ? basePath.toLowerCase() : basePath;
  const normCand = process.platform === "win32" ? candidatePath.toLowerCase() : candidatePath;
  if (normCand === normBase) return true;
  const baseWithSep = normBase.endsWith(path.sep) ? normBase : `${normBase}${path.sep}`;
  return normCand.startsWith(baseWithSep);
}

export function normalizeRelativeReadPath(root: string, requestedPath: string): string | null {
  const trimmedRoot = (root ?? "").trim();
  const trimmedReq = (requestedPath ?? "").trim();
  if (!trimmedRoot || !trimmedReq) return null;
  if (trimmedRoot.includes("\0") || trimmedReq.includes("\0")) return null;
  if (UNC_PATH_RE.test(trimmedRoot) || UNC_PATH_RE.test(trimmedReq)) return null;

  const normalizedRoot = path.resolve(trimmedRoot);
  const resolved = path.resolve(normalizedRoot, trimmedReq);
  if (!isContainedWithTrailingSep(normalizedRoot, resolved)) {
    return null;
  }
  const rel = path.relative(normalizedRoot, resolved);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return null;
  }
  if (hasWindowsReservedSegment(rel)) {
    return null;
  }

  // Walk each segment under root with lstatSync to block symlinks, NTFS junctions, and dangling links
  let rootReal: string | null = null;
  try {
    const rootLstat = fs.lstatSync(normalizedRoot);
    if (rootLstat.isSymbolicLink() || !rootLstat.isDirectory()) {
      return null;
    }
    rootReal = fs.realpathSync(normalizedRoot);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
      return null;
    }
  }

  if (rootReal) {
    const segments = rel ? rel.split(/[\\/]+/).filter(Boolean) : [];
    let curr = normalizedRoot;
    let deepestExisting = normalizedRoot;
    for (const seg of segments) {
      curr = path.join(curr, seg);
      try {
        const st = fs.lstatSync(curr);
        if (st.isSymbolicLink()) {
          return null;
        }
        deepestExisting = curr;
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
          break;
        }
        return null;
      }
    }
    try {
      const existingReal = fs.realpathSync(deepestExisting);
      if (!isContainedWithTrailingSep(rootReal, existingReal)) {
        return null;
      }
      if (deepestExisting === resolved) {
        if (!isContainedWithTrailingSep(rootReal, existingReal)) {
          return null;
        }
      }
    } catch {
      return null;
    }
  }

  return rel;
}
