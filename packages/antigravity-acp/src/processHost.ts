import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import type {
  AcpAuthMethod,
  AgentBackendKind,
  AuthMethod,
  NetworkProxyConfig,
} from "@agy-desktop/shared";
import { killProcessTree } from "./auth.ts";
import { buildGenericAcpEnv } from "./backends.ts";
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
  isAcpAuthenticationRequiredError,
  normalizeAcpAuthMethods,
  validateElicitationUrl,
} from "./protocol.ts";
import { createAntigravityStdoutFilter } from "./stream-filter.ts";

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

export interface AcpUrlElicitationRequest {
  elicitationId: string;
  url: string;
  message: string;
  sessionId?: string | null;
}

export interface AcpSpawnOverride {
  command: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
  env: NodeJS.ProcessEnv;
  useStdoutFilter?: boolean;
  enableAgyLogPoll?: boolean;
  skipVersionCheck?: boolean;
  configuredAuthMethodId?: string | null;
}

export interface AcpProcessHostOptions {
  binaryPath: string;
  profile: AgyProfile;
  authMethod: AuthMethod;
  backendId?: string;
  backendKind?: AgentBackendKind;
  spawnOverride?: AcpSpawnOverride;
  configuredAuthMethodId?: string | null;
  skipInitialAuth?: boolean;
  apiKey?: string | null;
  vertexProject?: string | null;
  vertexLocation?: string | null;
  vertexCredentialsPath?: string | null;
  networkProxy?: NetworkProxyConfig | null;
  includeDefaultCustomizations?: boolean;
  agentName?: string | null;
  /** Only passed when spawning a dedicated legacy host without `additionalDirectories` capability. */
  additionalDirs?: string[];
  /** Override spawn args (primarily for mock ACP tests). */
  customArgs?: string[];
  /** Process working directory (defaults to os.tmpdir(); each session supplies its own `cwd` via `session/new`). */
  cwd?: string;
  /** Optional listener for OAuth authorization URLs printed to stdout before session registration. */
  onAuthorizationUrl?: (url: string) => void;
  /** Optional handler for ACP `elicitation/create` (`mode: "url"`) requests at host or session level. */
  onUrlElicitation?: (req: AcpUrlElicitationRequest) => Promise<{ action: "accept" | "decline" }>;
  /** Optional listener invoked if the OS process exits unexpectedly. */
  onUnexpectedExit?: (host: AcpProcessHost, reason: string) => void;
}

export interface AcpSessionSlot {
  readonly acpSessionId: string;
  handleSessionUpdate(notification: acp.SessionNotification): void;
  handlePermissionRequest(
    params: acp.RequestPermissionRequest,
  ): Promise<acp.RequestPermissionResponse>;
  handleElicitationRequest(
    params: acp.CreateElicitationRequest,
  ): Promise<acp.CreateElicitationResponse>;
  handleReadTextFile(params: acp.ReadTextFileRequest): Promise<acp.ReadTextFileResponse>;
  onAuthorizationUrl?(url: string): void;
  onRetryNotice(notice: AcpRuntimeRetryNotice): void;
  onHostExit(reason: string): void;
  isTurnActive(): boolean;
}

const MAX_BUFFERED_UPDATES_PER_SESSION = 32;
const BUFFERED_UPDATE_TTL_MS = 10_000;

/**
 * Manages a single long-lived `agy acp` OS subprocess and multiplexes multiple concurrent
 * ACP sessions (`session/new`, `session/resume`, `session/prompt`, `session/close`) over
 * its shared stdio JSON-RPC connection.
 */
export class AcpProcessHost {
  private child: ChildProcessWithoutNullStreams | null = null;
  private conn: acp.ClientConnection | null = null;
  private tempDir: string | null = null;
  private logFilePath: string | null = null;
  private logFileOffset = 0;
  private logPollTimer: ReturnType<typeof setInterval> | null = null;

  private ready = false;
  private closed = false;
  private startingPromise: Promise<void> | null = null;
  private stoppingPromise: Promise<void> | null = null;

  private _agentVersion: string | null = null;
  private _compatibleVersion = true;
  private _steersWithPrompt = true;
  private _supportsAdditionalDirectories = false;
  private _supportsSessionClose = false;
  private _supportsLoadSession = false;
  private _supportsResumeSession = false;
  private _supportsDeleteSession = false;
  private _supportsListSessions = false;
  private _supportsLogout = false;
  private _supportsSystemPromptAppend = false;
  private _mcpCapabilities: { http: boolean; sse: boolean } | null = null;
  private _authMethods: AcpAuthMethod[] = [];

  private readonly slots = new Map<string, AcpSessionSlot>();
  private readonly pendingUpdates = new Map<
    string,
    { createdAt: number; items: acp.SessionNotification[] }
  >();
  private readonly options: AcpProcessHostOptions;

  constructor(options: AcpProcessHostOptions) {
    this.options = options;
  }

  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  get isRunning(): boolean {
    return this.child !== null && !this.closed;
  }

  get isReady(): boolean {
    return this.ready && this.isRunning;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  get connection(): acp.ClientConnection | null {
    return this.conn;
  }

  get agentVersion(): string | null {
    return this._agentVersion;
  }

  get compatibleVersion(): boolean {
    return this._compatibleVersion;
  }

  get steersWithPrompt(): boolean {
    return this._steersWithPrompt;
  }

  get supportsAdditionalDirectories(): boolean {
    return this._supportsAdditionalDirectories;
  }

  get supportsSessionClose(): boolean {
    return this._supportsSessionClose;
  }

  get supportsLoadSession(): boolean {
    return this._supportsLoadSession;
  }

  get supportsResumeSession(): boolean {
    return this._supportsResumeSession;
  }

  get supportsDeleteSession(): boolean {
    return this._supportsDeleteSession;
  }

  get supportsListSessions(): boolean {
    return this._supportsListSessions;
  }

  get supportsLogout(): boolean {
    return this._supportsLogout;
  }

  get authMethods(): AcpAuthMethod[] {
    return this._authMethods.map((m) => ({ ...m }));
  }

  get supportsSystemPromptAppend(): boolean {
    return this._supportsSystemPromptAppend;
  }

  get mcpCapabilities(): { http: boolean; sse: boolean } | null {
    return this._mcpCapabilities;
  }

  get sessionCount(): number {
    return this.slots.size;
  }

  registerSession(slot: AcpSessionSlot): void {
    this.slots.set(slot.acpSessionId, slot);
    const buffered = this.pendingUpdates.get(slot.acpSessionId);
    if (buffered) {
      this.pendingUpdates.delete(slot.acpSessionId);
      for (const notif of buffered.items) {
        try {
          slot.handleSessionUpdate(notif);
        } catch {
          // isolate per-slot notification errors
        }
      }
    }
  }

  unregisterSession(acpSessionId: string): void {
    this.slots.delete(acpSessionId);
    this.pendingUpdates.delete(acpSessionId);
    this.syncLogWatcher();
  }

  notifyTurnStateChanged(): void {
    this.syncLogWatcher();
  }

  /**
   * Idempotently spawns `agy acp`, performs `initialize`, and completes `authenticate`.
   * Concurrent callers share the same in-flight startup promise.
   */
  async ensureReady(): Promise<void> {
    if (this.closed) {
      throw new Error("ACP process host has been stopped");
    }
    if (this.isReady) return;
    if (this.startingPromise) {
      return await this.startingPromise;
    }

    const startTask = this.startInternal().finally(() => {
      if (this.startingPromise === startTask) {
        this.startingPromise = null;
      }
    });
    this.startingPromise = startTask;
    return await startTask;
  }

  private async startInternal(): Promise<void> {
    const { binaryPath, profile, authMethod, apiKey, spawnOverride, backendKind, backendId } =
      this.options;
    const isGenericBackend =
      Boolean(spawnOverride) || (backendKind !== undefined && backendKind !== "antigravity");
    const backendLabel = isGenericBackend ? (backendId ?? backendKind ?? "ACP") : "Antigravity";

    const tempDir = createProcessTempDir();
    this.tempDir = tempDir;

    const enableAgyLogPoll = spawnOverride
      ? spawnOverride.enableAgyLogPoll === true
      : !isGenericBackend && !this.options.customArgs;
    const skipVersionCheck = spawnOverride
      ? (spawnOverride.skipVersionCheck ?? true)
      : isGenericBackend;
    const useStdoutFilter = spawnOverride ? (spawnOverride.useStdoutFilter ?? true) : true;

    const logFilePath = enableAgyLogPoll ? path.join(tempDir, "acp-runtime.log") : null;
    this.logFilePath = logFilePath;
    this.logFileOffset = 0;

    let spec: { command: string; args: string[]; windowsVerbatimArguments?: boolean };
    let env: NodeJS.ProcessEnv;

    if (spawnOverride) {
      spec = spawnOverride.windowsVerbatimArguments
        ? {
            command: spawnOverride.command,
            args: spawnOverride.args,
            windowsVerbatimArguments: true,
          }
        : resolveAgySpawnSpec(spawnOverride.command, spawnOverride.args);
      env = spawnOverride.env;
    } else if (isGenericBackend) {
      const genericArgs = this.options.customArgs ?? [];
      spec = resolveAgySpawnSpec(binaryPath, genericArgs);
      env = buildGenericAcpEnv({
        networkProxy: this.options.networkProxy,
        tempDir,
      });
    } else {
      const args =
        this.options.customArgs ??
        buildAgyArgs(profile, [], this.options.additionalDirs ?? [], {
          includeDefaultCustomizations: this.options.includeDefaultCustomizations,
          agentName: this.options.agentName,
          logFilePath,
        });
      env = this.options.customArgs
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
      spec = resolveAgySpawnSpec(binaryPath, args);
    }

    const child = spawn(spec.command, spec.args, {
      cwd: this.options.cwd ?? os.tmpdir(),
      stdio: ["pipe", "pipe", "pipe"],
      env,
      windowsHide: true,
      windowsVerbatimArguments: Boolean(spec.windowsVerbatimArguments),
      detached: process.platform !== "win32",
    });
    this.child = child;

    let spawnErrReject: ((err: Error) => void) | null = null;
    const spawnErrPromise = new Promise<never>((_resolve, reject) => {
      spawnErrReject = reject;
    });
    spawnErrPromise.catch(() => {});

    let exitNotified = false;
    const notifyUnexpectedExit = (reason: string) => {
      if (this.closed || exitNotified) return;
      exitNotified = true;
      this.stopLogWatcher();
      const activeSlots = [...this.slots.values()];
      for (const slot of activeSlots) {
        try {
          slot.onHostExit(reason);
        } catch {
          // keep notifying remaining slots
        }
      }
      this.options.onUnexpectedExit?.(this, reason);
    };

    child.once("error", (err) => {
      if (this.child === child) {
        this.child = null;
      }
      this.ready = false;
      spawnErrReject?.(err);
      notifyUnexpectedExit(`${backendLabel} ACP 进程启动失败: ${err.message}`);
    });

    let stderrTail = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-4096);
    });

    child.once("exit", (code, signal) => {
      if (this.child === child) {
        this.child = null;
      }
      this.ready = false;
      notifyUnexpectedExit(
        `${backendLabel} ACP 进程意外退出 (code=${String(code)}, signal=${String(signal)}): ${stderrTail.trim()}`,
      );
    });

    const rawWebStdout = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
    const webStdout = useStdoutFilter
      ? rawWebStdout.pipeThrough(
          createAntigravityStdoutFilter({
            dropNonJsonLines: isGenericBackend,
            onAuthorizationUrl: (parsed) => {
              this.options.onAuthorizationUrl?.(parsed.authorizationUrl);
              for (const slot of this.slots.values()) {
                slot.onAuthorizationUrl?.(parsed.authorizationUrl);
              }
            },
          }),
        )
      : rawWebStdout;
    const webStdin = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>;
    const stream = acp.ndJsonStream(webStdin, webStdout);

    const app = acp
      .client()
      .onNotification("session/update", (ctx) => {
        this.routeSessionUpdate(ctx.params);
      })
      .onRequest("session/request_permission", async (ctx) => {
        return await this.routePermissionRequest(ctx.params);
      })
      .onRequest("elicitation/create", async (ctx) => {
        return await this.routeElicitationRequest(ctx.params);
      })
      .onRequest("fs/read_text_file", async (ctx) => {
        return await this.routeReadTextFile(ctx.params);
      });

    const connection = app.connect(stream);
    this.conn = connection;

    const initResult = await Promise.race([
      connection.agent.request("initialize", {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientInfo: {
          name: "agy-desktop",
          title: "AGY Desktop",
          version: "0.1.0",
        },
        clientCapabilities: {
          auth: {
            terminal: true,
          },
          fs: {
            readTextFile: true,
            writeTextFile: false,
          },
          terminal: false,
          elicitation: {
            form: {},
            url: {},
          },
        } as unknown as acp.ClientCapabilities,
      }),
      spawnErrPromise,
    ]);

    this._agentVersion = initResult.agentInfo?.version ?? null;
    if (skipVersionCheck) {
      this._compatibleVersion = true;
      this._steersWithPrompt = false;
    } else {
      if (!this.options.customArgs) {
        recordObservedAntigravityVersion(binaryPath, this._agentVersion);
      }
      this._compatibleVersion = isCompatibleAntigravityVersion(this._agentVersion);
      this._steersWithPrompt = supportsPromptSteering(this._agentVersion);
    }
    const agentCaps = initResult.agentCapabilities as Record<string, unknown> | undefined;
    const sessionCaps =
      (agentCaps?.sessionCapabilities as Record<string, unknown> | undefined) ??
      (agentCaps?.session_capabilities as Record<string, unknown> | undefined);
    this._supportsAdditionalDirectories = sessionCaps?.additionalDirectories != null;
    this._supportsSessionClose = sessionCaps?.close != null;
    this._supportsLoadSession = agentCaps?.loadSession === true || agentCaps?.load_session === true;
    this._supportsResumeSession = sessionCaps?.resume != null;
    this._supportsDeleteSession = sessionCaps?.delete != null;
    this._supportsListSessions = sessionCaps?.list != null;
    const authCaps =
      (agentCaps?.auth as Record<string, unknown> | undefined) ??
      (agentCaps?.authCapabilities as Record<string, unknown> | undefined);
    this._supportsLogout = authCaps?.logout != null;
    const agentMeta = agentCaps?._meta as Record<string, unknown> | undefined;
    const agyMeta = agentMeta?.antigravity as Record<string, unknown> | undefined;
    const sysPromptMeta = agyMeta?.systemPrompt as Record<string, unknown> | undefined;
    this._supportsSystemPromptAppend = sysPromptMeta?.append === true;
    const mcpCaps =
      (agentCaps?.mcpCapabilities as Record<string, unknown> | undefined) ??
      (agentCaps?.mcp_capabilities as Record<string, unknown> | undefined);
    this._mcpCapabilities = mcpCaps
      ? { http: mcpCaps.http === true, sse: mcpCaps.sse === true }
      : null;

    this._authMethods = normalizeAcpAuthMethods(initResult.authMethods);

    if (!this.options.skipInitialAuth && this._authMethods.length > 0) {
      const preferredId =
        this.options.configuredAuthMethodId?.trim() ||
        this.options.spawnOverride?.configuredAuthMethodId?.trim() ||
        null;
      const exactConfigured = preferredId
        ? this._authMethods.find((m) => m.id === preferredId && m.type === "agent")
        : undefined;
      const exactAgy =
        !isGenericBackend && !exactConfigured
          ? this._authMethods.find((m) => m.id === authMethod && m.type === "agent")
          : undefined;
      const cursorFallback =
        !exactConfigured && backendKind === "cursor"
          ? this._authMethods.find((m) => m.id === "cursor_login" && m.type === "agent")
          : undefined;
      const targetAuthMethodId = exactConfigured?.id ?? exactAgy?.id ?? cursorFallback?.id ?? null;
      if (targetAuthMethodId) {
        try {
          await connection.agent.request("authenticate", { methodId: targetAuthMethodId });
        } catch (err) {
          if (isAcpAuthenticationRequiredError(err)) {
            throw err;
          }
        }
      }
    }

    if (this.closed) {
      throw new Error("ACP process host stopped during initialization");
    }

    this.ready = true;
  }

  private resolveSlot(sessionId?: string | null): AcpSessionSlot | null {
    if (sessionId) {
      return this.slots.get(sessionId) ?? null;
    }
    // Single-slot fallback for legacy/mock agents that omit `sessionId` on a request.
    // When multiple sessions share one host (`slots.size > 1`), fail closed to avoid cross-session misrouting.
    if (this.slots.size === 1) {
      return this.slots.values().next().value ?? null;
    }
    return null;
  }

  private routeSessionUpdate(notification: acp.SessionNotification): void {
    const sid = notification.sessionId;
    const slot = sid ? this.slots.get(sid) : this.resolveSlot(null);
    if (slot) {
      slot.handleSessionUpdate(notification);
      return;
    }
    if (!sid) return;

    // Buffer early session notifications (e.g. `available_commands_update`) that arrive
    // right as `session/new` resolves before the caller registers the slot.
    const now = Date.now();
    for (const [key, entry] of this.pendingUpdates.entries()) {
      if (now - entry.createdAt > BUFFERED_UPDATE_TTL_MS) {
        this.pendingUpdates.delete(key);
      }
    }
    const existing = this.pendingUpdates.get(sid);
    if (existing) {
      if (existing.items.length < MAX_BUFFERED_UPDATES_PER_SESSION) {
        existing.items.push(notification);
      }
    } else {
      this.pendingUpdates.set(sid, { createdAt: now, items: [notification] });
    }
  }

  private async routePermissionRequest(
    params: acp.RequestPermissionRequest,
  ): Promise<acp.RequestPermissionResponse> {
    const slot = this.resolveSlot(params.sessionId);
    if (!slot) {
      return { outcome: { outcome: "cancelled" } };
    }
    return await slot.handlePermissionRequest(params);
  }

  async authenticate(methodId: string): Promise<void> {
    if (!this.conn || !this.isRunning) {
      throw new Error("ACP process host is not running");
    }
    await this.conn.agent.request("authenticate", { methodId });
  }

  async logout(): Promise<boolean> {
    if (!this.conn || !this.isRunning) {
      return false;
    }
    const rawConn = this.conn.agent as unknown as {
      request: (method: string, params?: unknown) => Promise<unknown>;
    };
    for (const method of ["logout", "auth/logout"]) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        const reqPromise = rawConn.request(method, {});
        reqPromise.catch(() => {});
        await Promise.race([
          reqPromise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${method} timeout`)), 5_000);
          }),
        ]);
        return true;
      } catch {
        // try next logout RPC name
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return false;
  }

  async listSessions(params?: {
    cwd?: string;
    cursor?: string;
  }): Promise<{
    sessions: Array<{
      sessionId: string;
      title: string | null;
      cwd: string | null;
      updatedAt: string | null;
    }>;
    nextCursor: string | null;
  }> {
    if (!this.conn || !this.isRunning) {
      throw new Error("ACP process host is not running");
    }
    const rawConn = this.conn.agent as unknown as {
      request: (method: string, params?: unknown) => Promise<unknown>;
    };
    const res = (await rawConn.request("session/list", {
      ...(params?.cwd ? { cwd: params.cwd } : {}),
      ...(params?.cursor ? { cursor: params.cursor } : {}),
    })) as Record<string, unknown> | null | undefined;
    const rawList = Array.isArray(res?.sessions) ? res.sessions : [];
    const sessions = rawList
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const rec = item as Record<string, unknown>;
        const sid =
          typeof rec.sessionId === "string"
            ? rec.sessionId
            : typeof rec.id === "string"
              ? rec.id
              : "";
        if (!sid) return null;
        return {
          sessionId: sid,
          title: typeof rec.title === "string" ? rec.title : null,
          cwd: typeof rec.cwd === "string" ? rec.cwd : null,
          updatedAt:
            typeof rec.updatedAt === "string"
              ? rec.updatedAt
              : typeof rec.updated_at === "string"
                ? rec.updated_at
                : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    const nextCursor =
      typeof res?.nextCursor === "string"
        ? res.nextCursor
        : typeof res?.next_cursor === "string"
          ? res.next_cursor
          : null;
    return { sessions, nextCursor };
  }

  async deleteSession(sessionId: string, _cwd?: string): Promise<boolean> {
    if (!this.conn || !this.isRunning) {
      throw new Error("ACP process host is not running");
    }
    const rawConn = this.conn.agent as unknown as {
      request: (method: string, params?: unknown) => Promise<unknown>;
    };
    await rawConn.request("session/delete", {
      sessionId,
    });
    return true;
  }

  private async routeElicitationRequest(
    params: acp.CreateElicitationRequest,
  ): Promise<acp.CreateElicitationResponse> {
    const rawParams = params as unknown as Record<string, unknown>;
    const rawSid = rawParams.sessionId;
    const sid = typeof rawSid === "string" ? rawSid : null;

    if (rawParams.mode === "url") {
      const validatedUrl = validateElicitationUrl(rawParams.url);
      if (!validatedUrl) {
        return { action: "decline" };
      }
      const elicitationId =
        typeof rawParams.elicitationId === "string" && rawParams.elicitationId.trim()
          ? rawParams.elicitationId.trim()
          : `url_${Date.now()}`;
      const message =
        typeof rawParams.message === "string" && rawParams.message.trim()
          ? rawParams.message.trim()
          : "请在浏览器中完成授权验证";
      if (this.options.onUrlElicitation) {
        return await this.options.onUrlElicitation({
          elicitationId,
          url: validatedUrl,
          message,
          sessionId: sid,
        });
      }
      const slot = this.resolveSlot(sid);
      if (slot) {
        return await slot.handleElicitationRequest(params);
      }
      return { action: "decline" };
    }

    const slot = this.resolveSlot(sid);
    if (!slot) {
      return { action: "decline" };
    }
    return await slot.handleElicitationRequest(params);
  }

  private async routeReadTextFile(
    params: acp.ReadTextFileRequest,
  ): Promise<acp.ReadTextFileResponse> {
    const slot = this.resolveSlot(params.sessionId);
    if (!slot) {
      throw new Error(`No active ACP session slot for fs/read_text_file (${params.sessionId})`);
    }
    return await slot.handleReadTextFile(params);
  }

  private hasActiveTurn(): boolean {
    for (const slot of this.slots.values()) {
      if (slot.isTurnActive()) return true;
    }
    return false;
  }

  private syncLogWatcher(): void {
    if (this.closed || !this.logFilePath || !this.hasActiveTurn()) {
      this.stopLogWatcher();
      return;
    }
    if (this.logPollTimer) return;

    const logPath = this.logFilePath;
    try {
      if (fs.existsSync(logPath)) {
        this.logFileOffset = fs.statSync(logPath).size;
      }
    } catch {
      // ignore
    }

    this.logPollTimer = setInterval(() => {
      if (this.closed || !this.hasActiveTurn()) {
        this.stopLogWatcher();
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
        if (latestNotice) {
          for (const slot of this.slots.values()) {
            if (slot.isTurnActive()) {
              slot.onRetryNotice(latestNotice);
            }
          }
        }
      } catch {
        // best-effort log tailing
      }
    }, 1000);
  }

  private stopLogWatcher(): void {
    if (this.logPollTimer) {
      clearInterval(this.logPollTimer);
      this.logPollTimer = null;
    }
  }

  async stop(): Promise<void> {
    if (this.stoppingPromise) {
      return await this.stoppingPromise;
    }
    this.closed = true;
    this.ready = false;
    this.stopLogWatcher();
    this.slots.clear();
    this.pendingUpdates.clear();

    const child = this.child;
    const conn = this.conn;
    const tempDir = this.tempDir;
    this.child = null;
    this.conn = null;
    this.tempDir = null;

    const task = (async () => {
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
    })();

    this.stoppingPromise = task;
    await task;
  }
}
