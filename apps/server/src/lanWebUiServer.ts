import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import {
  type AcpNormalizedEvent,
  type AttachmentInput,
  type BackgroundTaskOutput,
  type BackgroundTaskSummary,
  type CliModelLabel,
  type ComputerGrantNeededEvent,
  type ComputerPolicyChangedEvent,
  type ComputerUsePolicyState,
  type FileTreeNode,
  isAnyOrchestratorModel,
  type LanPairedDevice,
  type LanWebUiStatus,
  type ManagedTerminalSummary,
  type ModelOption,
  type OrchestratorSettings,
  type PendingAskRequest,
  type PendingPermissionRequest,
  type PermissionMode,
  type PlanApproval,
  type Project,
  type QueuedPromptItem,
  type QuotaStatus,
  type RemotePushConfig,
  type ReviewSnapshot,
  type ReviewStatusResult,
  type RollbackResult,
  type Session,
  type SessionMode,
  type SessionOrchestratorOverride,
  type SessionTodo,
  type TailscaleStatus,
  type TranscriptBlock,
  type VoiceSynthesizeResult,
  type WorkingTreeDiffEntry,
  type WorktreeProbeResult,
} from "@agy-desktop/shared";
import type { ControlPlaneRouter } from "./controlPlaneRouter.ts";
import { generateQrSvg } from "./qrCodeSvg.ts";
import {
  type AuthMethod,
  applyCorsHeaders,
  buildClearSessionCookie,
  buildSessionCookie,
  constantTimeEquals,
  deriveRelayDeviceLabel,
  extractRelayClientIp,
  HttpRequestError,
  isAllowedSameOriginRequest,
  isLoopbackIp,
  isRequestSecure,
  MAX_ATTACHMENT_BODY_BYTES,
  MAX_ATTACHMENT_DECODED_BYTES,
  MAX_GLOBAL_PAIR_FAILURES,
  MAX_PAIR_FAILURE_ENTRIES,
  MAX_PREVIEW_PROXY_BYTES,
  MAX_PREVIEW_PROXY_REDIRECTS,
  MAX_RELAY_DEVICES,
  MAX_REMOTE_ATTACHMENT_CACHE,
  MAX_THOUGHT_TRANSLATE_CHARS,
  MAX_VOICE_AUDIO_BASE64_CHARS,
  MAX_VOICE_BODY_BYTES,
  MAX_VOICE_PROMPT_CHARS,
  MAX_WRITES_PER_WINDOW,
  normalizeAllowedCorsOrigins,
  normalizeRemoteIp,
  PAIR_FAILURE_WINDOW_MS,
  PAIRING_TTL_MS,
  PREVIEW_PROXY_TIMEOUT_MS,
  parseCookies,
  parseHostHeader,
  RELAY_DEVICE_IDLE_TTL_MS,
  REMOTE_SPA_CSP,
  readJsonBody,
  readSingleHeader,
  resolveAllowedCorsOrigin,
  SESSION_COOKIE_NAME,
  SSE_TICKET_TTL_MS,
  type StoredDevice,
  safeDecodePathParam,
  sanitizeRelayDeviceId,
  sanitizeRelayDeviceName,
  sendJson,
  sha256Buf,
  WRITE_RATE_WINDOW_MS,
} from "./remote/httpHelpers.ts";
import {
  type MobileWebHostingConfig,
  resolveMobileWebHosting,
  tryServeMobileWebRequest,
} from "./remote/mobileWebHosting.ts";
import type { RemoteRouteContext } from "./remote/routeContext.ts";
import { handleControlPlaneRpcRoutes } from "./remote/rpcRoutes.ts";
import { handleSessionRoutes } from "./remote/sessionRoutes.ts";
import { RemoteSseManager } from "./remote/sseManager.ts";
import { handleTerminalRoutes } from "./remote/terminalRoutes.ts";
import {
  buildRemoteAccessEndpoints,
  CloudflareTunnelController,
  classifyNetworkAddresses,
  detectTailscaleInfo,
  listLanIpv4Addresses,
} from "./remoteNetwork.ts";
import {
  DEFAULT_REMOTE_PUSH_CONFIG,
  normalizeBarkEndpoint,
  RemotePushService,
} from "./remotePushService.ts";
import { REMOTE_APP_ICON_SVG, REMOTE_PWA_MANIFEST, REMOTE_SPA_HTML } from "./remoteSpa.ts";

export { listLanIpv4Addresses };

export interface RemoteSkillSummary {
  id: string;
  name: string;
  description: string;
  scope: "global" | "project";
  slug?: string;
}

export interface RemotePreviewTarget {
  id: string;
  title: string;
  url: string;
  port: number;
  path: string;
  source: "preview_tab" | "bg_process";
}

export interface LanWebUiDelegate {
  listSessions: (options?: { includeArchived?: boolean }) => Promise<Session[]>;
  getSessionTranscript: (sessionId: string) => Promise<{
    session: Session | null;
    blocks: TranscriptBlock[];
    pendingPermissions: PendingPermissionRequest[];
    pendingAsks: PendingAskRequest[];
    pendingPlans?: PlanApproval[];
    plans?: PlanApproval[];
    queuedPrompts?: QueuedPromptItem[];
    todos?: SessionTodo[];
    isRunning: boolean;
  }>;
  sendPrompt: (
    sessionId: string,
    text: string,
    attachments?: AttachmentInput[],
  ) => Promise<{ turnId: string; queued?: boolean }>;
  cancelTurn: (sessionId: string) => Promise<void>;
  respondPermission: (input: {
    requestId: string;
    decision: "allow_once" | "allow_session" | "deny";
    optionId?: string;
  }) => Promise<void>;
  respondAsk: (input: {
    requestId: string;
    optionIds: string[];
    customAnswer?: string;
  }) => Promise<void>;
  onAudit?: (
    action: string,
    summary: string,
    detail?: Record<string, unknown>,
    severity?: "info" | "warn" | "error",
  ) => void;

  // Optional extended capabilities for mobile remote control
  listProjects?: () => Promise<Project[]>;
  listModels?: () => Promise<{
    models: ModelOption[];
    backendModels?: Record<string, ModelOption[]>;
    defaultModelId: string | null;
    defaultThoughtLevel: string | null;
    orchestratorSettings: OrchestratorSettings;
    sessionOrchestratorOverrides: Record<string, SessionOrchestratorOverride>;
    cliModelLabels: CliModelLabel[];
    backends?: Array<{ id: string; kind: string; label: string; enabled: boolean }>;
  }>;
  updateOrchestratorSettings?: (input: {
    orchestratorSettings?: Partial<OrchestratorSettings>;
    sessionId?: string | null;
    sessionOverride?: {
      plannerBackendId?: string | null;
      plannerModelId?: string | null;
      plannerThoughtLevel?: string | null;
    } | null;
  }) => Promise<{
    orchestratorSettings: OrchestratorSettings;
    sessionOrchestratorOverrides: Record<string, SessionOrchestratorOverride>;
  }>;
  createSession?: (input: {
    projectId: string | null;
    title?: string;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
  }) => Promise<Session>;
  updateSession?: (input: {
    id: string;
    title?: string;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
    pinned?: boolean;
    archived?: boolean;
  }) => Promise<Session>;
  deleteSession?: (sessionId: string) => Promise<void>;
  forkSession?: (sessionId: string, title?: string) => Promise<Session>;
  switchSessionBackend?: (input: { sessionId: string; backendId: string }) => Promise<Session>;
  resolvePlan?: (input: {
    approvalId: string;
    decision: "approved" | "rejected";
    permissionMode?: PermissionMode;
  }) => Promise<PlanApproval>;
  getSessionDiff?: (sessionId: string) => Promise<{
    status: ReviewStatusResult;
    entries: WorkingTreeDiffEntry[];
    projectPath: string | null;
  }>;
  getAllPendingApprovals?: () => Promise<{
    permissions: PendingPermissionRequest[];
    asks: PendingAskRequest[];
    plans: PlanApproval[];
  }>;
  translateThought?: (
    text: string,
    targetLang?: string,
  ) => Promise<{ text: string; translated: boolean }>;
  transcribeVoice?: (input: {
    audioBase64: string;
    mimeType?: string;
    language?: string;
    prompt?: string;
  }) => Promise<{ text: string; provider: string }>;
  synthesizeSpeech?: (input: {
    text: string;
    voice?: string;
    rate?: number;
  }) => Promise<VoiceSynthesizeResult>;
  saveRemoteAttachment?: (input: {
    name: string;
    mimeType: string;
    bytes: Buffer;
    type: "image" | "file";
  }) => Promise<AttachmentInput>;
  deleteRemoteAttachment?: (filePath: string) => Promise<void> | void;
  getQuotaStatus?: (options?: { force?: boolean }) => Promise<QuotaStatus>;
  isRemoteFullAccessAllowed?: () => boolean;

  // Top 1-8 extended mobile remote control capabilities
  getQueuedPrompts?: (sessionId: string) => Promise<QueuedPromptItem[]> | QueuedPromptItem[];
  removeQueuedPrompt?: (sessionId: string, itemId: string) => Promise<void> | void;
  steerQueuedPrompt?: (
    sessionId: string,
    itemId: string,
  ) => Promise<{ ok: boolean; turnId?: string; queued?: boolean; reason?: string }>;
  searchSessionFiles?: (
    sessionId: string,
    query: string,
    limit: number,
  ) => Promise<{ projectPath: string | null; files: string[] }>;
  listSessionSkills?: (sessionId: string) => Promise<RemoteSkillSummary[]>;
  compactSession?: (sessionId: string, options?: { focus?: string }) => Promise<unknown>;
  listSessionSnapshots?: (sessionId: string) => Promise<ReviewSnapshot[]>;
  rollbackSessionTurn?: (sessionId: string, turnId: string) => Promise<RollbackResult>;
  listSessionTodos?: (sessionId: string) => Promise<SessionTodo[]>;
  listSessionFileTree?: (
    sessionId: string,
    relDir: string,
    maxDepth: number,
  ) => Promise<{ projectPath: string | null; entries: FileTreeNode[] }>;
  readSessionFile?: (
    sessionId: string,
    relPath: string,
  ) => Promise<{ content: string; truncated: boolean; byteLength?: number }>;
  readSessionImage?: (
    sessionId: string,
    rawPath: string,
  ) => Promise<{
    ok: boolean;
    dataUrl?: string;
    mimeType?: string;
    fileName?: string;
    error?: string;
  }>;
  listBgProcesses?: (
    sessionId: string,
    options?: { all?: boolean },
  ) => Promise<BackgroundTaskSummary[]>;
  getBgProcessOutput?: (id: string) => Promise<BackgroundTaskOutput>;
  stopBgProcess?: (id: string) => Promise<BackgroundTaskSummary | undefined>;
  probeProjectWorktree?: (projectId: string) => Promise<WorktreeProbeResult | null>;
  createWorktreeSession?: (input: {
    projectId: string;
    title?: string;
    baseBranch?: string | null;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
  }) => Promise<Session>;
  commitSessionChanges?: (
    sessionId: string,
    input: { message: string; relPaths?: string[] },
  ) => Promise<{ ok: boolean; commitHash?: string; error?: string }>;
  listPreviewTargets?: (sessionId: string) => Promise<RemotePreviewTarget[]>;
  readVisualRender?: (
    visualId: string,
  ) =>
    | Promise<
        | { ok: true; visualId: string; html: string; title?: string; height?: number }
        | { ok: false; error: string; status: number }
      >
    | { ok: true; visualId: string; html: string; title?: string; height?: number }
    | { ok: false; error: string; status: number };
  getComputerPolicy?: () => Promise<ComputerUsePolicyState>;
  grantComputerLease?: (input?: {
    sessionId?: string | null;
    maxSteps?: number;
    ttlSeconds?: number;
  }) => Promise<ComputerUsePolicyState>;
  emergencyStopComputer?: () => Promise<ComputerUsePolicyState>;
  getComputerEmergencyShortcut?: () => string;
  onPushConfigChanged?: (push: RemotePushConfig) => void | Promise<void>;
  // Interactive terminal remote bridge
  listTerminals?: () => ManagedTerminalSummary[];
  createTerminal?: (
    input?:
      | string
      | {
          cwd?: string | null;
          title?: string | null;
          projectId?: string | null;
          sessionId?: string | null;
        },
  ) => ManagedTerminalSummary;
  getTerminalBuffer?: (
    id: string,
    options?: { sinceSeq?: number | null },
  ) => {
    ok: boolean;
    buffer: string;
    delta?: string;
    reset?: boolean;
    seq?: number;
    running: boolean;
    exitCode?: number | null;
    cwd?: string;
    detectedPorts?: number[];
  };
  getTerminalOutput?: (
    id: string,
    options?: { sinceSeq?: number | null },
  ) => {
    ok: boolean;
    buffer: string;
    delta?: string;
    reset?: boolean;
    seq?: number;
    running: boolean;
    exitCode?: number | null;
    cwd?: string;
    detectedPorts?: number[];
  };
  writeTerminal?: (
    id: string,
    input: string,
    options?: { raw?: boolean },
  ) => { ok: boolean; error?: string };
  writeRawTerminal?: (id: string, rawData: string) => { ok: boolean; error?: string };
  renameTerminal?: (id: string, title: string) => { ok: boolean };
  interruptTerminal?: (id: string) => { ok: boolean };
  clearTerminalBuffer?: (id: string) => void;
  closeTerminal?: (id: string) => void;
}

export type LanWebUiServerOptions = LanWebUiDelegate & {
  devicesFilePath?: string;
  allowRemoteFullAccess?: boolean;
  tunnelController?: CloudflareTunnelController;
  pushConfig?: Partial<RemotePushConfig>;
  pushFetchImpl?: typeof fetch;
  mobileWebDistDir?: string;
  preferMobileWebDist?: boolean;
  desktopWebDistDir?: string;
  /** Optional explicit CORS origins allowed to access `/api/*` (never supports `*`). */
  allowedOrigins?: string[];
  /** Optional pre-routing HTTP middleware attached before `server.listen()`. Return true if response was handled. */
  requestMiddleware?: (req: IncomingMessage, res: ServerResponse) => boolean | Promise<boolean>;
};

export class LanWebUiServer {
  private readonly delegate: LanWebUiDelegate;
  private readonly devicesFilePath?: string;
  private readonly tunnelController: CloudflareTunnelController;

  private server: http.Server | null = null;
  private boundPort = 39393;
  private pairingCode: string | null = null;
  private pairingExpiresAt: number | null = null;
  private devices = new Map<string, StoredDevice>();
  private relayDevices = new Map<string, StoredDevice>();
  private revokedRelayDeviceIds = new Set<string>();
  private revokedAllRelayBefore = 0;
  private remoteAttachments = new Map<
    string,
    { deviceId: string; attachment: AttachmentInput; createdAt: number }
  >();
  private readonly sseManager = new RemoteSseManager();
  /** Exposed for internal diagnostics/tests observing active SSE client handles. */
  readonly sseClients = this.sseManager.clients;
  private readonly mobileWebHosting: MobileWebHostingConfig;
  private readonly allowedCorsOrigins: Set<string>;
  private readonly requestMiddleware?: (
    req: IncomingMessage,
    res: ServerResponse,
  ) => boolean | Promise<boolean>;
  private controlPlaneRouter: ControlPlaneRouter | null = null;
  private botInboundHandler?: (
    kind: "feishu" | "telegram",
    payload: unknown,
  ) => Promise<{ ok: boolean; challenge?: string; ignored?: string }>;
  private readonly relayBridgeToken = crypto.randomBytes(32).toString("hex");
  private readonly relayBridgeDevice: StoredDevice = {
    id: "relay-cloud-bridge",
    label: "Cloud Relay",
    userAgent: "AGY Cloud Relay",
    pairedAt: Date.now(),
    lastSeenAt: Date.now(),
    tokenHash: sha256Buf(this.relayBridgeToken),
  };
  private pairFailuresByIp = new Map<
    string,
    { count: number; windowStart: number; lockedUntil: number }
  >();
  private globalPairFailures = { count: 0, windowStart: 0 };
  private writeRateByDevice = new Map<string, { count: number; windowStart: number }>();
  private inFlightApprovals = new Set<string>();
  private inFlightWorkspaceOps = new Set<string>();
  private allowedPreviewPorts = new Map<number, number>();
  private lastError: string | null = null;
  private selectedQrUrl: string | null = null;
  private allowRemoteFullAccessFlag = false;
  private pushConfig: RemotePushConfig = { ...DEFAULT_REMOTE_PUSH_CONFIG };
  private readonly pushService: RemotePushService;
  private tailscaleStatus: TailscaleStatus = {
    installed: false,
    connected: false,
    ip: null,
    magicDnsName: null,
  };

  constructor(options: LanWebUiServerOptions) {
    this.delegate = options;
    this.devicesFilePath = options.devicesFilePath;
    this.allowRemoteFullAccessFlag = Boolean(options.allowRemoteFullAccess);
    if (options.pushConfig) {
      this.pushConfig = {
        ...DEFAULT_REMOTE_PUSH_CONFIG,
        ...options.pushConfig,
      };
    }
    this.pushService = new RemotePushService({ fetchImpl: options.pushFetchImpl });
    this.tunnelController = options.tunnelController ?? new CloudflareTunnelController();
    this.mobileWebHosting = resolveMobileWebHosting({
      mobileWebDistDir: options.mobileWebDistDir,
      preferMobileWebDist: options.preferMobileWebDist,
      desktopWebDistDir: options.desktopWebDistDir,
    });
    this.allowedCorsOrigins = normalizeAllowedCorsOrigins(options.allowedOrigins);
    this.requestMiddleware = options.requestMiddleware;
    this.loadPersistedDevices();
    this.refreshTailscaleFromInterfacesSync();
  }

  setControlPlaneRouter(router: ControlPlaneRouter | null): void {
    this.controlPlaneRouter = router;
  }

  setBotInboundHandler(
    handler: (
      kind: "feishu" | "telegram",
      payload: unknown,
    ) => Promise<{ ok: boolean; challenge?: string; ignored?: string }>,
  ): void {
    this.botInboundHandler = handler;
  }

  private refreshTailscaleFromInterfacesSync(): void {
    const classified = classifyNetworkAddresses();
    if (!this.tailscaleStatus.ip && classified.tailscaleIps[0]) {
      this.tailscaleStatus = {
        ...this.tailscaleStatus,
        connected: true,
        ip: classified.tailscaleIps[0],
      };
    }
  }

  async refreshNetworkDiscovery(force = false): Promise<void> {
    const [ts] = await Promise.all([
      detectTailscaleInfo({ force }).catch(() => this.tailscaleStatus),
      this.tunnelController.detectCloudflared(force).catch(() => ({ available: false })),
    ]);
    this.tailscaleStatus = ts;
  }

  private loadPersistedDevices(): void {
    if (!this.devicesFilePath || !fs.existsSync(this.devicesFilePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.devicesFilePath, "utf8")) as Array<{
        id: string;
        label: string;
        userAgent?: string;
        pairedAt: number;
        lastSeenAt: number;
        lastIp?: string;
        tokenHashHex: string;
      }>;
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        if (
          typeof item?.id === "string" &&
          typeof item.label === "string" &&
          typeof item.tokenHashHex === "string" &&
          /^[0-9a-f]{64}$/i.test(item.tokenHashHex)
        ) {
          this.devices.set(item.id, {
            id: item.id,
            label: item.label,
            userAgent: typeof item.userAgent === "string" ? item.userAgent : "",
            pairedAt: typeof item.pairedAt === "number" ? item.pairedAt : Date.now(),
            lastSeenAt: typeof item.lastSeenAt === "number" ? item.lastSeenAt : Date.now(),
            lastIp: typeof item.lastIp === "string" ? item.lastIp : undefined,
            tokenHash: Buffer.from(item.tokenHashHex, "hex"),
          });
        }
      }
    } catch {
      // Ignore corrupt file; start with empty device set
    }
  }

  private persistDevices(): void {
    if (!this.devicesFilePath) return;
    try {
      const dir = path.dirname(this.devicesFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const serialized = Array.from(this.devices.values()).map((d) => ({
        id: d.id,
        label: d.label,
        userAgent: d.userAgent,
        pairedAt: d.pairedAt,
        lastSeenAt: d.lastSeenAt,
        ...(d.lastIp ? { lastIp: d.lastIp } : {}),
        tokenHashHex: d.tokenHash.toString("hex"),
      }));
      const content = `${JSON.stringify(serialized, null, 2)}\n`;
      const tmpPath = `${this.devicesFilePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
      fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
      try {
        fs.renameSync(tmpPath, this.devicesFilePath);
      } catch {
        fs.writeFileSync(this.devicesFilePath, content, { encoding: "utf8", mode: 0o600 });
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
    } catch {
      // Non-fatal
    }
  }

  isRemoteFullAccessAllowed(): boolean {
    if (this.delegate.isRemoteFullAccessAllowed) {
      return this.delegate.isRemoteFullAccessAllowed();
    }
    return this.allowRemoteFullAccessFlag;
  }

  setAllowRemoteFullAccess(allowed: boolean, options?: { audit?: boolean }): LanWebUiStatus {
    this.allowRemoteFullAccessFlag = Boolean(allowed);
    if (options?.audit !== false) {
      this.delegate.onAudit?.(
        "lan.update_settings",
        `Updated LAN WebUI allowRemoteFullAccess=${this.allowRemoteFullAccessFlag}`,
        { allowRemoteFullAccess: this.allowRemoteFullAccessFlag },
        this.allowRemoteFullAccessFlag ? "warn" : "info",
      );
    }
    return this.getStatus();
  }

  getPushConfig(): RemotePushConfig {
    return { ...this.pushConfig };
  }

  /**
   * Returns a redacted push config safe for remote/mobile HTTP clients without exposing webhookSecret.
   */
  getPublicPushConfig(): RemotePushConfig & { hasWebhookSecret: boolean } {
    return {
      ...this.pushConfig,
      webhookSecret: "",
      hasWebhookSecret: Boolean(this.pushConfig.webhookSecret?.trim()),
    };
  }

  setPushConfig(patch: Partial<RemotePushConfig>, options?: { audit?: boolean }): RemotePushConfig {
    const nextUrlRaw =
      typeof patch.barkUrl === "string" ? patch.barkUrl.trim() : this.pushConfig.barkUrl;
    let normalizedUrl = nextUrlRaw;
    if (nextUrlRaw) {
      normalizedUrl = normalizeBarkEndpoint(nextUrlRaw);
    }
    this.pushConfig = {
      barkEnabled:
        patch.barkEnabled !== undefined ? Boolean(patch.barkEnabled) : this.pushConfig.barkEnabled,
      barkUrl: normalizedUrl,
      webhookEnabled:
        patch.webhookEnabled !== undefined
          ? Boolean(patch.webhookEnabled)
          : Boolean(this.pushConfig.webhookEnabled),
      webhookUrl:
        typeof patch.webhookUrl === "string"
          ? patch.webhookUrl.trim()
          : (this.pushConfig.webhookUrl ?? ""),
      webhookType:
        patch.webhookType === "dingtalk" ||
        patch.webhookType === "wecom" ||
        patch.webhookType === "generic"
          ? patch.webhookType
          : (this.pushConfig.webhookType ?? "generic"),
      webhookSecret:
        typeof patch.webhookSecret === "string"
          ? patch.webhookSecret.trim()
          : (this.pushConfig.webhookSecret ?? ""),
      onApproval:
        patch.onApproval !== undefined ? Boolean(patch.onApproval) : this.pushConfig.onApproval,
      onComplete:
        patch.onComplete !== undefined ? Boolean(patch.onComplete) : this.pushConfig.onComplete,
      onError: patch.onError !== undefined ? Boolean(patch.onError) : this.pushConfig.onError,
      onlyWhenOffline:
        patch.onlyWhenOffline !== undefined
          ? Boolean(patch.onlyWhenOffline)
          : this.pushConfig.onlyWhenOffline,
    };
    if (options?.audit !== false) {
      this.delegate.onAudit?.(
        "lan.update_push_settings",
        `Updated remote push barkEnabled=${this.pushConfig.barkEnabled} webhookEnabled=${Boolean(this.pushConfig.webhookEnabled)} webhookType=${this.pushConfig.webhookType ?? "generic"}`,
        {
          barkEnabled: this.pushConfig.barkEnabled,
          webhookEnabled: Boolean(this.pushConfig.webhookEnabled),
          webhookType: this.pushConfig.webhookType ?? "generic",
          onlyWhenOffline: this.pushConfig.onlyWhenOffline,
        },
        "info",
      );
    }
    return this.getPushConfig();
  }

  async testPush(
    override?:
      | string
      | {
          barkUrl?: string;
          webhookUrl?: string;
          webhookType?: "generic" | "dingtalk" | "wecom";
          webhookSecret?: string;
        },
  ): Promise<{ ok: boolean; error?: string }> {
    const normalized = typeof override === "string" ? { barkUrl: override } : (override ?? {});
    if (typeof normalized.webhookUrl === "string" && normalized.webhookUrl.trim()) {
      const res = await this.pushService.sendWebhookTest({
        url: normalized.webhookUrl.trim(),
        type: normalized.webhookType ?? this.pushConfig.webhookType ?? "generic",
        secret:
          normalized.webhookSecret !== undefined
            ? normalized.webhookSecret
            : this.pushConfig.webhookSecret,
      });
      if (!res.ok) {
        this.delegate.onAudit?.(
          "lan.push_test_failed",
          `Webhook push test failed: ${res.error ?? "unknown error"}`,
          { channel: normalized.webhookType ?? "generic" },
          "warn",
        );
      }
      return res;
    }

    const targetUrl =
      typeof normalized.barkUrl === "string" && normalized.barkUrl.trim()
        ? normalized.barkUrl.trim()
        : this.pushConfig.barkUrl;
    const res = await this.pushService.sendTest(targetUrl);
    if (!res.ok) {
      this.delegate.onAudit?.(
        "lan.push_test_failed",
        `Bark test push failed: ${res.error ?? "unknown"}`,
        { error: res.error },
        "warn",
      );
    }
    return res;
  }

  setQrTarget(url: string | null): LanWebUiStatus {
    if (typeof url !== "string" || !url.trim()) {
      this.selectedQrUrl = null;
      return this.getStatus();
    }
    const candidate = url.trim();
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        this.selectedQrUrl = candidate;
      }
    } catch {
      // Ignore malformed QR target URLs
    }
    return this.getStatus();
  }

  async startTunnel(): Promise<LanWebUiStatus> {
    if (!this.server?.listening) {
      return this.getStatus();
    }
    const state = await this.tunnelController.start(this.boundPort);
    if (state.status === "running" && state.publicUrl) {
      this.selectedQrUrl = state.publicUrl;
      this.delegate.onAudit?.(
        "lan.tunnel_start",
        `Started Cloudflare Quick Tunnel at ${state.publicUrl}`,
        { publicUrl: state.publicUrl, port: this.boundPort },
        "info",
      );
    } else if (state.status === "error") {
      this.delegate.onAudit?.(
        "lan.tunnel_error",
        `Cloudflare Quick Tunnel failed: ${state.error ?? "unknown"}`,
        { error: state.error, port: this.boundPort },
        "warn",
      );
    }
    return this.getStatus();
  }

  async stopTunnel(): Promise<LanWebUiStatus> {
    const prevUrl = this.tunnelController.getState().publicUrl;
    await this.tunnelController.stop();
    if (prevUrl && this.selectedQrUrl === prevUrl) {
      this.selectedQrUrl = null;
    }
    if (prevUrl) {
      // Rotate pairing code when shutting down a public tunnel
      if (this.server?.listening) {
        this.generatePairingCode();
      }
      this.delegate.onAudit?.(
        "lan.tunnel_stop",
        "Stopped Cloudflare Quick Tunnel and rotated pairing code",
        { previousUrl: prevUrl },
        "info",
      );
    }
    return this.getStatus();
  }

  private listDirectAccessUrls(): string[] {
    if (!this.server?.listening) {
      return [];
    }
    const classified = classifyNetworkAddresses();
    const out: string[] = [];
    const seen = new Set<string>();
    const pushUrl = (ip: string | null | undefined) => {
      const trimmed = typeof ip === "string" ? ip.trim() : "";
      if (!trimmed) return;
      const url = `http://${trimmed}:${this.boundPort}`;
      if (seen.has(url)) return;
      seen.add(url);
      out.push(url);
    };
    for (const ip of classified.lanIps) {
      pushUrl(ip);
    }
    for (const ip of classified.tailscaleIps) {
      pushUrl(ip);
    }
    if (this.tailscaleStatus.connected && this.tailscaleStatus.ip) {
      pushUrl(this.tailscaleStatus.ip);
    }
    return out.slice(0, 6);
  }

  getStatus(): LanWebUiStatus {
    const running = Boolean(this.server?.listening);
    if (running && (!this.pairingCode || (this.pairingExpiresAt ?? 0) <= Date.now())) {
      this.generatePairingCode();
    }
    const classified = classifyNetworkAddresses();
    const tunnelState = this.tunnelController.getState();
    const endpoints = running
      ? buildRemoteAccessEndpoints({
          port: this.boundPort,
          classified,
          tailscale: this.tailscaleStatus,
          tunnel: tunnelState,
        })
      : [];
    const addrs = running ? listLanIpv4Addresses() : [];
    const urls = addrs.map((ip) => `http://${ip}:${this.boundPort}`);
    const primaryUrl = urls[0] ?? null;

    const validSelected =
      this.selectedQrUrl && endpoints.some((ep) => ep.url === this.selectedQrUrl)
        ? this.selectedQrUrl
        : (endpoints[0]?.url ?? primaryUrl);

    const qrTarget =
      running && validSelected && this.pairingCode
        ? `${validSelected}/#code=${this.pairingCode}`
        : validSelected;
    const qrSvg = qrTarget ? generateQrSvg(qrTarget) : null;

    this.pruneRelayDevices();

    const connCounts = this.sseManager.countByDevice();

    const lanDevices: LanPairedDevice[] = Array.from(this.devices.values()).map(
      ({ tokenHash: _omit, ...rest }) => {
        const connectedCount = connCounts.get(rest.id) ?? 0;
        return {
          ...rest,
          channel: "lan",
          connectedCount,
          online: connectedCount > 0,
        };
      },
    );

    const relayPairedDevices: LanPairedDevice[] = Array.from(this.relayDevices.values()).map(
      ({ tokenHash: _omit, ...rest }) => {
        const connectedCount = connCounts.get(rest.id) ?? 0;
        return {
          ...rest,
          channel: "relay",
          connectedCount,
          online: connectedCount > 0,
        };
      },
    );

    const pairedDevices: LanPairedDevice[] = [...lanDevices, ...relayPairedDevices].sort((a, b) => {
      const aOnline = a.online ? 1 : 0;
      const bOnline = b.online ? 1 : 0;
      if (aOnline !== bOnline) return bOnline - aOnline;
      const aLast = a.lastSeenAt || a.pairedAt;
      const bLast = b.lastSeenAt || b.pairedAt;
      if (aLast !== bLast) return bLast - aLast;
      return b.pairedAt - a.pairedAt;
    });

    return {
      running,
      port: this.boundPort,
      urls,
      primaryUrl,
      pairingCode: running ? this.pairingCode : null,
      pairingExpiresAt: running ? this.pairingExpiresAt : null,
      qrSvg,
      pairedDevices,
      error: this.lastError,
      activeConnections: this.sseManager.size,
      endpoints,
      tailscale: { ...this.tailscaleStatus },
      tunnel: tunnelState,
      selectedQrUrl: validSelected,
      allowRemoteFullAccess: this.isRemoteFullAccessAllowed(),
      pushConfig: this.getPushConfig(),
    };
  }

  async getStatusAsync(forceNetworkRefresh = false): Promise<LanWebUiStatus> {
    await this.refreshNetworkDiscovery(forceNetworkRefresh);
    return this.getStatus();
  }

  private generatePairingCode(): void {
    this.pairingCode = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
    this.pairingExpiresAt = Date.now() + PAIRING_TTL_MS;
  }

  refreshPairingCode(): LanWebUiStatus {
    this.generatePairingCode();
    this.delegate.onAudit?.(
      "lan.refresh_code",
      "Refreshed LAN WebUI pairing code",
      { port: this.boundPort },
      "info",
    );
    return this.getStatus();
  }

  async start(port = 39393): Promise<LanWebUiStatus> {
    if (this.server?.listening) {
      if (port === 0 || port === this.boundPort) {
        return this.getStatus();
      }
      await this.stop();
    }
    this.lastError = null;
    const server = http.createServer((req, res) => {
      void (async () => {
        if (this.requestMiddleware) {
          const handled = await this.requestMiddleware(req, res);
          if (handled || res.writableEnded) {
            return;
          }
        }
        await this.handleRequest(req, res);
      })();
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", (err) => {
        this.lastError = err.message;
        reject(err);
      });
      server.listen(port, "0.0.0.0", () => {
        resolve();
      });
    });

    const address = server.address();
    this.boundPort =
      address && typeof address === "object" && typeof address.port === "number"
        ? address.port
        : port;
    this.server = server;
    this.generatePairingCode();

    this.sseManager.startHeartbeat(20_000);

    // Refresh Tailscale & cloudflared availability in background without delaying start()
    void this.refreshNetworkDiscovery(false).catch(() => {});

    this.delegate.onAudit?.(
      "lan.start",
      `Started LAN WebUI server on port ${this.boundPort}`,
      { port: this.boundPort },
      "info",
    );
    return this.getStatus();
  }

  async stop(): Promise<LanWebUiStatus> {
    this.sseManager.stopHeartbeat();
    await this.tunnelController.stop().catch(() => {});
    this.sseManager.clearAll();
    const srv = this.server;
    this.server = null;
    if (srv) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => resolve(), 1_500);
        timer.unref?.();
        try {
          (srv as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
        } catch {
          // ignore
        }
        srv.close(() => {
          clearTimeout(timer);
          resolve();
        });
      });
      this.delegate.onAudit?.("lan.stop", "Stopped LAN WebUI server", { port: this.boundPort });
    }
    return this.getStatus();
  }

  revokeDevice(deviceId: string): LanWebUiStatus {
    const existedLan = this.devices.delete(deviceId);
    const existedRelay = this.relayDevices.delete(deviceId);
    const isRelayId =
      existedRelay || deviceId.startsWith("relay:") || deviceId === this.relayBridgeDevice.id;
    if (isRelayId) {
      this.revokedRelayDeviceIds.add(deviceId);
    }
    this.writeRateByDevice.delete(deviceId);
    this.sseManager.disconnectDevice(deviceId);
    if (existedLan) {
      this.persistDevices();
      this.delegate.onAudit?.(
        "lan.revoke_device",
        `Revoked LAN paired device ${deviceId}`,
        { deviceId },
        "warn",
      );
    } else if (isRelayId) {
      this.delegate.onAudit?.(
        "lan.disconnect_relay_device",
        `Revoked cloud relay client ${deviceId}`,
        { deviceId },
        "warn",
      );
    }
    return this.getStatus();
  }

  revokeAll(): LanWebUiStatus {
    const lanCount = this.devices.size;
    const relayCount = this.relayDevices.size;
    const count = lanCount + relayCount;
    for (const relayId of this.relayDevices.keys()) {
      this.revokedRelayDeviceIds.add(relayId);
    }
    this.revokedAllRelayBefore = Date.now();
    this.devices.clear();
    this.relayDevices.clear();
    this.writeRateByDevice.clear();
    if (lanCount > 0) {
      this.persistDevices();
    }
    this.sseManager.clearAll();
    if (count > 0) {
      this.delegate.onAudit?.(
        "lan.revoke_all",
        `Revoked all ${count} remote devices (${lanCount} LAN, ${relayCount} relay)`,
        { count, lanCount, relayCount },
        "warn",
      );
    }
    return this.getStatus();
  }

  restoreRelayDevice(deviceId?: string): LanWebUiStatus {
    if (deviceId) {
      this.revokedRelayDeviceIds.delete(deviceId);
      if (this.revokedAllRelayBefore > 0 && this.revokedRelayDeviceIds.size === 0) {
        this.revokedAllRelayBefore = 0;
      }
    } else {
      this.revokedRelayDeviceIds.clear();
      this.revokedAllRelayBefore = 0;
    }
    this.delegate.onAudit?.(
      "lan.restore_relay_device",
      deviceId
        ? `Restored cloud relay access for ${deviceId}`
        : "Restored cloud relay access for all devices",
      { deviceId: deviceId ?? "*" },
      "info",
    );
    return this.getStatus();
  }

  private pendingComputerGrantPrompt: ComputerGrantNeededEvent | null = null;
  private lastComputerActionLabel: string | null = null;

  private async dispatchPushForEvent(event: AcpNormalizedEvent): Promise<void> {
    const cfg = this.pushConfig;
    if (!cfg.barkEnabled || !cfg.barkUrl.trim()) return;
    const hasOnlineClients = this.sseManager.hasOnlineClients();
    const sid =
      "sessionId" in event && typeof event.sessionId === "string" ? event.sessionId : null;

    let res: { ok: boolean; skipped?: boolean; error?: string } | null = null;
    if (event.type === "permission_request") {
      if (!cfg.onApproval) return;
      const req = event.request;
      res = await this.pushService.sendNotification(cfg, {
        dedupKey: `perm:${req.requestId}`,
        title: "需要权限审批",
        body: `${req.toolTitle}${req.reason ? ` · ${req.reason}` : ""}`,
        sessionId: req.sessionId,
        tab: "approvals",
        level: "timeSensitive",
        hasOnlineClients,
      });
    } else if (event.type === "ask_question") {
      if (!cfg.onApproval) return;
      const req = event.request;
      res = await this.pushService.sendNotification(cfg, {
        dedupKey: `ask:${req.requestId}`,
        title: req.title || "Agent 等待你的回复",
        body: req.prompt,
        sessionId: req.sessionId,
        tab: "approvals",
        level: "timeSensitive",
        hasOnlineClients,
      });
    } else if (event.type === "plan_updated") {
      if (!cfg.onApproval || !this.delegate.getAllPendingApprovals) return;
      const snap = await this.delegate.getAllPendingApprovals().catch(() => null);
      const pendingPlans = (snap?.plans ?? []).filter(
        (pl) => pl.status === "pending" && (!sid || pl.sessionId === sid),
      );
      for (const pl of pendingPlans) {
        const planRes = await this.pushService.sendNotification(cfg, {
          dedupKey: `plan:${pl.id}`,
          title: "新的执行计划待审批",
          body: pl.title || "请查看并确认执行计划",
          sessionId: pl.sessionId,
          tab: "approvals",
          level: "timeSensitive",
          hasOnlineClients,
        });
        if (!planRes.ok && !planRes.skipped && planRes.error) {
          this.delegate.onAudit?.(
            "lan.push_failed",
            `Bark push failed: ${planRes.error}`,
            { eventType: event.type, error: planRes.error },
            "warn",
          );
        }
      }
      return;
    } else if (event.type === "turn_completed") {
      if (event.status === "error") {
        if (!cfg.onError) return;
        res = await this.pushService.sendNotification(cfg, {
          dedupKey: `turn_err:${event.turnId || sid || Date.now()}`,
          title: "任务执行出错",
          body: event.error || "请查看会话异常详情",
          sessionId: sid,
          tab: "chat",
          level: "timeSensitive",
          hasOnlineClients,
        });
      } else if (event.status === "completed") {
        if (!cfg.onComplete) return;
        res = await this.pushService.sendNotification(cfg, {
          dedupKey: `turn_done:${event.turnId || sid || Date.now()}`,
          title: "任务已完成",
          body: "桌面端已完成本轮回复",
          sessionId: sid,
          tab: "chat",
          level: "active",
          hasOnlineClients,
        });
      }
    } else if (event.type === "error") {
      if (!cfg.onError) return;
      res = await this.pushService.sendNotification(cfg, {
        dedupKey: `err:${sid ?? "global"}:${event.message.slice(0, 64)}`,
        title: "任务执行异常",
        body: event.message || "运行过程中遇到异常",
        sessionId: sid,
        tab: "chat",
        level: "timeSensitive",
        hasOnlineClients,
      });
    }

    if (res && !res.ok && !res.skipped && res.error) {
      this.delegate.onAudit?.(
        "lan.push_failed",
        `Bark push failed: ${res.error}`,
        { eventType: event.type, error: res.error },
        "warn",
      );
    }
  }

  private async dispatchPushForComputerGrant(ev: ComputerGrantNeededEvent): Promise<void> {
    const cfg = this.pushConfig;
    if (!cfg.barkEnabled || !cfg.barkUrl.trim() || !cfg.onApproval) return;
    const res = await this.pushService.sendNotification(cfg, {
      dedupKey: `computer_grant:${ev.sessionId ?? "global"}:${ev.timestamp}`,
      title: "需要桌面操控授权",
      body: ev.reason || "Agent 请求授权电脑操控",
      sessionId: ev.sessionId ?? null,
      tab: "chat",
      level: "timeSensitive",
      hasOnlineClients: this.sseManager.hasOnlineClients(),
    });
    if (!res.ok && !res.skipped && res.error) {
      this.delegate.onAudit?.(
        "lan.push_failed",
        `Bark push failed: ${res.error}`,
        { eventType: "computer_grant_needed", error: res.error },
        "warn",
      );
    }
  }

  broadcastEvent(event: AcpNormalizedEvent): void {
    void this.dispatchPushForEvent(event).catch(() => {});
    this.sseManager.broadcastAgyEvent(event);
  }

  broadcastControlPlaneEvent(channel: string, payload: unknown): void {
    this.sseManager.broadcastControlPlaneEvent(channel, payload);
  }

  private isComputerGrantEffectivelyActive(
    policy: ComputerUsePolicyState | null | undefined,
  ): boolean {
    const grant = policy?.activeGrant;
    return Boolean(
      policy?.enabled &&
        grant &&
        !grant.revoked &&
        grant.expiresAt > Date.now() &&
        grant.stepsUsed < grant.maxSteps,
    );
  }

  broadcastComputerPolicyChanged(ev: ComputerPolicyChangedEvent): void {
    if (ev.lastActionLabel !== undefined) {
      this.lastComputerActionLabel = ev.lastActionLabel ?? null;
    }
    if (this.isComputerGrantEffectivelyActive(ev.policy)) {
      this.pendingComputerGrantPrompt = null;
    }
    this.sseManager.broadcastAgyEvent({ type: "computer_policy_changed", ...ev });
    this.broadcastControlPlaneEvent("computer:policyChanged", ev);
  }

  broadcastComputerGrantNeeded(ev: ComputerGrantNeededEvent): void {
    this.pendingComputerGrantPrompt = ev;
    void this.dispatchPushForComputerGrant(ev).catch(() => {});
    this.sseManager.broadcastAgyEvent({ type: "computer_grant_needed", ...ev });
    this.broadcastControlPlaneEvent("computer:grantNeeded", ev);
  }

  broadcastTerminalEvent(
    ev:
      | { type: "terminal_data"; id: string; chunk: string; seq?: number }
      | { type: "terminal_exit"; id: string; exitCode: number | null },
  ): void {
    this.sseManager.broadcastAgyEvent(ev);
  }

  private issueSseTicket(deviceId: string): string {
    return this.sseManager.issueTicket(deviceId);
  }

  getRelayBridgeCredentials(): { port: number; token: string } | null {
    if (!this.server?.listening) return null;
    return { port: this.boundPort, token: this.relayBridgeToken };
  }

  private consumeSseTicket(ticket: string, remoteIp: string): StoredDevice | null {
    const ticketDeviceId = this.sseManager.consumeTicket(ticket);
    if (!ticketDeviceId) return null;
    const entry = { deviceId: ticketDeviceId };
    let device: StoredDevice | undefined;
    let isRelay = false;
    if (isLoopbackIp(remoteIp) && entry.deviceId === this.relayBridgeDevice.id) {
      if (this.revokedAllRelayBefore > 0 || this.revokedRelayDeviceIds.has(entry.deviceId)) {
        return null;
      }
      device = this.relayBridgeDevice;
      isRelay = true;
    } else if (isLoopbackIp(remoteIp) && this.relayDevices.has(entry.deviceId)) {
      if (this.revokedAllRelayBefore > 0 || this.revokedRelayDeviceIds.has(entry.deviceId)) {
        return null;
      }
      device = this.relayDevices.get(entry.deviceId);
      isRelay = true;
    } else {
      device = this.devices.get(entry.deviceId);
    }
    if (!device) return null;
    device.lastSeenAt = Date.now();
    if (!isRelay || !isLoopbackIp(remoteIp)) {
      device.lastIp = remoteIp;
    }
    return device;
  }

  private prunePairFailures(nowTs: number, windowMs: number): void {
    for (const [ip, rec] of this.pairFailuresByIp.entries()) {
      if (rec.lockedUntil <= nowTs && nowTs - rec.windowStart >= windowMs) {
        this.pairFailuresByIp.delete(ip);
      }
    }
    while (this.pairFailuresByIp.size >= MAX_PAIR_FAILURE_ENTRIES) {
      const oldestIp = this.pairFailuresByIp.keys().next().value;
      if (!oldestIp) break;
      this.pairFailuresByIp.delete(oldestIp);
    }
  }

  private isTrustedTunnelRequest(req: IncomingMessage): boolean {
    const socketIp = normalizeRemoteIp(req.socket.remoteAddress);
    if (!isLoopbackIp(socketIp)) return false;
    const tunnelHost = this.tunnelController.getPublicHostname();
    if (!tunnelHost) return false;
    const parsedHost = parseHostHeader(req.headers.host);
    return Boolean(parsedHost && parsedHost.hostname === tunnelHost);
  }

  private resolveClientIp(req: IncomingMessage, viaTunnel: boolean): string {
    if (viaTunnel) {
      const cfIp = req.headers["cf-connecting-ip"];
      if (typeof cfIp === "string" && cfIp.trim()) {
        return normalizeRemoteIp(cfIp.trim().slice(0, 64));
      }
      const xff = req.headers["x-forwarded-for"];
      if (typeof xff === "string" && xff.trim()) {
        const first = xff.split(",")[0]?.trim();
        if (first) return normalizeRemoteIp(first.slice(0, 64));
      }
    }
    return normalizeRemoteIp(req.socket.remoteAddress);
  }

  private isTrustedHost(hostHeader: string | undefined): boolean {
    const parsed = parseHostHeader(hostHeader);
    if (!parsed) return false;
    const { hostname, port } = parsed;

    const tunnelHost = this.tunnelController.getPublicHostname();
    if (tunnelHost && tunnelHost === hostname) {
      return !port || port === "443" || port === "80";
    }

    if (port && port !== String(this.boundPort)) {
      return false;
    }

    if (hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1") {
      return true;
    }
    const classified = classifyNetworkAddresses();
    if (
      classified.lanIps.includes(hostname) ||
      classified.tailscaleIps.includes(hostname) ||
      classified.otherIps.includes(hostname)
    ) {
      return true;
    }
    if (this.tailscaleStatus.ip && this.tailscaleStatus.ip.toLowerCase() === hostname) {
      return true;
    }
    if (
      this.tailscaleStatus.magicDnsName &&
      this.tailscaleStatus.magicDnsName.toLowerCase() === hostname
    ) {
      return true;
    }
    return false;
  }

  private checkSameOrigin(req: IncomingMessage): boolean {
    return isAllowedSameOriginRequest(req, this.allowedCorsOrigins);
  }

  private checkWriteRateLimit(deviceId: string): { allowed: boolean; retrySec?: number } {
    const now = Date.now();
    if (this.writeRateByDevice.size > 128) {
      for (const [k, v] of this.writeRateByDevice.entries()) {
        if (now - v.windowStart >= WRITE_RATE_WINDOW_MS) {
          this.writeRateByDevice.delete(k);
        }
      }
    }
    const rec = this.writeRateByDevice.get(deviceId);
    if (!rec || now - rec.windowStart >= WRITE_RATE_WINDOW_MS) {
      this.writeRateByDevice.set(deviceId, { count: 1, windowStart: now });
      return { allowed: true };
    }
    if (rec.count >= MAX_WRITES_PER_WINDOW) {
      const retrySec = Math.max(
        1,
        Math.ceil((rec.windowStart + WRITE_RATE_WINDOW_MS - now) / 1000),
      );
      return { allowed: false, retrySec };
    }
    rec.count += 1;
    return { allowed: true };
  }

  private pruneRelayDevices(now = Date.now()): void {
    const activeIds = this.sseManager.getActiveDeviceIds();
    for (const [id, dev] of this.relayDevices.entries()) {
      if (!activeIds.has(id) && now - dev.lastSeenAt > RELAY_DEVICE_IDLE_TTL_MS) {
        this.relayDevices.delete(id);
      }
    }
    if (this.relayDevices.size <= MAX_RELAY_DEVICES) return;
    const candidates = Array.from(this.relayDevices.values()).sort((a, b) => {
      const aActive = activeIds.has(a.id) ? 1 : 0;
      const bActive = activeIds.has(b.id) ? 1 : 0;
      if (aActive !== bActive) return aActive - bActive;
      return a.lastSeenAt - b.lastSeenAt;
    });
    while (this.relayDevices.size > MAX_RELAY_DEVICES && candidates.length > 0) {
      const victim = candidates.shift();
      if (!victim) break;
      this.relayDevices.delete(victim.id);
    }
  }

  private computeRelayClientIdentity(req: IncomingMessage): {
    id: string;
    label: string;
    explicitName: string;
    derivedLabel: string;
    userAgent: string;
    clientIp: string;
  } {
    const userAgent = readSingleHeader(req, "user-agent").slice(0, 180);
    const clientIp = extractRelayClientIp(req);
    const explicitId = sanitizeRelayDeviceId(readSingleHeader(req, "x-agy-device-id"));
    const explicitName = sanitizeRelayDeviceName(readSingleHeader(req, "x-agy-device-name"));
    const derivedLabel = deriveRelayDeviceLabel(userAgent);

    const id = explicitId
      ? `relay:${explicitId}`
      : `relay:ua_${crypto
          .createHash("sha256")
          .update(`${derivedLabel}|${userAgent.slice(0, 80)}|${clientIp}`, "utf8")
          .digest("hex")
          .slice(0, 12)}`;
    const label = explicitName || derivedLabel;
    return { id, label, explicitName, derivedLabel, userAgent, clientIp };
  }

  private resolveRelayClientDevice(req: IncomingMessage): StoredDevice | null {
    const now = Date.now();
    const { id, label, explicitName, derivedLabel, userAgent, clientIp } =
      this.computeRelayClientIdentity(req);

    if (this.revokedAllRelayBefore > 0 || this.revokedRelayDeviceIds.has(id)) {
      return null;
    }

    const existing = this.relayDevices.get(id);
    if (existing) {
      existing.lastSeenAt = now;
      if (explicitName) {
        existing.label = explicitName;
      } else if (existing.label === "Relay Client" && derivedLabel !== "Relay Client") {
        existing.label = derivedLabel;
      }
      if (userAgent) existing.userAgent = userAgent;
      if (clientIp) existing.lastIp = clientIp;
      return existing;
    }

    const created: StoredDevice = {
      id,
      label,
      userAgent: userAgent || "AGY Cloud Relay",
      pairedAt: now,
      lastSeenAt: now,
      ...(clientIp ? { lastIp: clientIp } : {}),
      tokenHash: this.relayBridgeDevice.tokenHash,
    };
    this.relayDevices.set(id, created);
    this.pruneRelayDevices(now);
    return created;
  }

  private matchDeviceByToken(
    rawToken: string,
    remoteIp: string,
    req?: IncomingMessage,
  ): StoredDevice | null {
    if (!rawToken) return null;
    const candidateHash = sha256Buf(rawToken);
    if (
      isLoopbackIp(remoteIp) &&
      constantTimeEquals(this.relayBridgeDevice.tokenHash, candidateHash)
    ) {
      if (
        this.revokedAllRelayBefore > 0 ||
        this.revokedRelayDeviceIds.has(this.relayBridgeDevice.id)
      ) {
        return null;
      }
      if (req) {
        const relayDev = this.resolveRelayClientDevice(req);
        if (!relayDev) return null;
        this.relayBridgeDevice.lastSeenAt = Date.now();
        this.relayBridgeDevice.lastIp = remoteIp;
        return relayDev;
      }
      this.relayBridgeDevice.lastSeenAt = Date.now();
      this.relayBridgeDevice.lastIp = remoteIp;
      return this.relayBridgeDevice;
    }
    for (const device of this.devices.values()) {
      if (constantTimeEquals(device.tokenHash, candidateHash)) {
        device.lastSeenAt = Date.now();
        device.lastIp = remoteIp;
        return device;
      }
    }
    return null;
  }

  private authenticate(
    req: IncomingMessage,
    url: URL,
    remoteIp: string,
  ): { device: StoredDevice; authMethod: AuthMethod } | null {
    // SSE endpoint MUST strictly authenticate via single-use ticket (never query token or bare cookie)
    if (url.pathname === "/api/events") {
      const ticket = url.searchParams.get("ticket")?.trim() ?? "";
      if (!ticket) return null;
      const dev = this.consumeSseTicket(ticket, remoteIp);
      return dev ? { device: dev, authMethod: "ticket" } : null;
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      const rawToken = authHeader.slice(7).trim();
      const dev = this.matchDeviceByToken(rawToken, remoteIp, req);
      return dev ? { device: dev, authMethod: "bearer" } : null;
    }

    // Controlled local preview proxy MUST NOT accept session cookie auth;
    // only single-use ticket (or Bearer above) is allowed so sandboxed previews cannot abuse ambient cookies.
    if (url.pathname.startsWith("/api/preview/proxy/")) {
      const ticket = url.searchParams.get("ticket")?.trim() ?? "";
      if (ticket) {
        const dev = this.consumeSseTicket(ticket, remoteIp);
        return dev ? { device: dev, authMethod: "ticket" } : null;
      }
      return null;
    }

    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim() ?? "";
    if (cookieToken) {
      const dev = this.matchDeviceByToken(cookieToken, remoteIp, req);
      return dev ? { device: dev, authMethod: "cookie" } : null;
    }

    return null;
  }

  private pruneExpiredPreviewPorts(now = Date.now()): void {
    for (const [port, expiresAt] of this.allowedPreviewPorts.entries()) {
      if (expiresAt <= now || port === this.boundPort) {
        this.allowedPreviewPorts.delete(port);
      }
    }
  }

  private isAllowedPreviewPort(port: number, now = Date.now()): boolean {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return false;
    if (port === this.boundPort) return false;
    this.pruneExpiredPreviewPorts(now);
    const expiresAt = this.allowedPreviewPorts.get(port);
    return typeof expiresAt === "number" && expiresAt > now;
  }

  private async proxyLocalPreview(
    port: number,
    subPath: string,
    searchParams: URLSearchParams,
    res: ServerResponse,
  ): Promise<void> {
    const forwardParams = new URLSearchParams(searchParams);
    forwardParams.delete("ticket");
    const qs = forwardParams.toString();
    let currentTargetPath = `${subPath.startsWith("/") ? subPath : `/${subPath}`}${qs ? `?${qs}` : ""}`;

    const fetchOnce = (
      targetPath: string,
    ): Promise<
      | { kind: "redirect"; nextPath: string }
      | { kind: "response"; status: number; contentType: string; body: Buffer }
      | { kind: "error"; status: number; message: string }
    > =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (
          outcome:
            | { kind: "redirect"; nextPath: string }
            | { kind: "response"; status: number; contentType: string; body: Buffer }
            | { kind: "error"; status: number; message: string },
        ) => {
          if (!settled) {
            settled = true;
            resolve(outcome);
          }
        };

        const upstreamReq = http.request(
          {
            hostname: "127.0.0.1",
            port,
            method: "GET",
            path: targetPath,
            headers: {
              host: `127.0.0.1:${port}`,
              "accept-encoding": "identity",
            },
            timeout: PREVIEW_PROXY_TIMEOUT_MS,
          },
          (upstreamRes) => {
            const status = upstreamRes.statusCode ?? 502;

            if (status >= 300 && status < 400 && typeof upstreamRes.headers.location === "string") {
              const rawLoc = upstreamRes.headers.location.trim();
              upstreamRes.resume();
              try {
                const resolvedLoc = new URL(rawLoc, `http://127.0.0.1:${port}${targetPath}`);
                const locHost = resolvedLoc.hostname.toLowerCase();
                const locPort = resolvedLoc.port ? Number(resolvedLoc.port) : 80;
                const sameLocalOrigin =
                  (locHost === "127.0.0.1" || locHost === "localhost") &&
                  locPort === port &&
                  resolvedLoc.protocol === "http:";
                if (!sameLocalOrigin) {
                  finish({
                    kind: "error",
                    status: 502,
                    message: "Upstream redirect to external host blocked",
                  });
                  return;
                }
                finish({
                  kind: "redirect",
                  nextPath: `${resolvedLoc.pathname || "/"}${resolvedLoc.search || ""}`,
                });
                return;
              } catch {
                finish({
                  kind: "error",
                  status: 502,
                  message: "Invalid upstream redirect location",
                });
                return;
              }
            }

            const chunks: Buffer[] = [];
            let totalBytes = 0;
            let aborted = false;

            upstreamRes.on("data", (chunk: Buffer) => {
              if (aborted) return;
              totalBytes += chunk.length;
              if (totalBytes > MAX_PREVIEW_PROXY_BYTES) {
                aborted = true;
                upstreamReq.destroy();
                finish({
                  kind: "error",
                  status: 502,
                  message: "Preview response exceeds 5MB limit",
                });
                return;
              }
              chunks.push(chunk);
            });

            upstreamRes.on("end", () => {
              if (aborted) return;
              const contentType =
                typeof upstreamRes.headers["content-type"] === "string"
                  ? upstreamRes.headers["content-type"]
                  : "application/octet-stream";
              finish({
                kind: "response",
                status,
                contentType,
                body: Buffer.concat(chunks),
              });
            });

            upstreamRes.on("error", (err) => {
              if (!aborted) {
                finish({
                  kind: "error",
                  status: 502,
                  message: err instanceof Error ? err.message : "Preview upstream read failed",
                });
              }
            });
          },
        );

        upstreamReq.on("timeout", () => {
          upstreamReq.destroy();
          finish({
            kind: "error",
            status: 504,
            message: "Local preview server timed out",
          });
        });

        upstreamReq.on("error", (err) => {
          finish({
            kind: "error",
            status: 502,
            message: err instanceof Error ? err.message : "Failed to reach local preview server",
          });
        });

        upstreamReq.end();
      });

    for (let hop = 0; hop <= MAX_PREVIEW_PROXY_REDIRECTS; hop += 1) {
      const outcome = await fetchOnce(currentTargetPath);
      if (outcome.kind === "redirect") {
        if (hop === MAX_PREVIEW_PROXY_REDIRECTS) {
          sendJson(res, 502, { error: "Too many upstream redirects" });
          return;
        }
        currentTargetPath = outcome.nextPath;
        continue;
      }
      if (outcome.kind === "error") {
        sendJson(res, outcome.status, { error: outcome.message });
        return;
      }
      if (!res.headersSent && !res.writableEnded) {
        res.writeHead(outcome.status, {
          "Content-Type": outcome.contentType,
          "Cache-Control": "no-store",
          "Content-Security-Policy":
            "sandbox allow-scripts allow-forms; default-src 'self' 'unsafe-inline' data: blob:;",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        });
        res.end(outcome.body);
      }
      return;
    }
  }

  private rejectFullAccessIfDisabled(
    res: ServerResponse,
    device: StoredDevice,
    action: string,
  ): boolean {
    if (this.isRemoteFullAccessAllowed()) return false;
    this.delegate.onAudit?.(
      "lan.permission_escalation_blocked",
      `Blocked remote full-access escalation by "${device.label}" on ${action}`,
      { deviceId: device.id, action },
      "warn",
    );
    sendJson(res, 403, {
      error: "Remote escalation to full-access is disabled in Desktop Settings",
    });
    return true;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${this.boundPort}`);
    const pathname = url.pathname;
    const viaTunnel = this.isTrustedTunnelRequest(req);
    const remoteIp = this.resolveClientIp(req, viaTunnel);
    const secureReq = isRequestSecure(req, viaTunnel);

    try {
      // Optional /desktop mount for built Desktop Web Thin Client (out/renderer)
      if (
        !pathname.startsWith("/api/") &&
        (pathname === "/desktop" || pathname.startsWith("/desktop/")) &&
        this.mobileWebHosting.desktopDistDir
      ) {
        if (
          tryServeMobileWebRequest(req, res, pathname, this.mobileWebHosting.desktopDistDir, {
            mountPrefix: "/desktop",
          })
        ) {
          return;
        }
      }

      // Optional /app mount for built apps/mobile/dist web assets
      if (
        !pathname.startsWith("/api/") &&
        (pathname === "/app" || pathname.startsWith("/app/")) &&
        this.mobileWebHosting.distDir
      ) {
        if (
          tryServeMobileWebRequest(req, res, pathname, this.mobileWebHosting.distDir, {
            mountPrefix: "/app",
          })
        ) {
          return;
        }
      }

      // Priority hosting for apps/mobile/dist when enabled via options or env
      if (
        !pathname.startsWith("/api/") &&
        this.mobileWebHosting.preferAtRoot &&
        this.mobileWebHosting.distDir
      ) {
        if (tryServeMobileWebRequest(req, res, pathname, this.mobileWebHosting.distDir)) {
          return;
        }
      }

      // Fallback: built-in modular REMOTE_SPA_HTML
      if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy": REMOTE_SPA_CSP,
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Referrer-Policy": "no-referrer",
        });
        res.end(REMOTE_SPA_HTML);
        return;
      }

      if (method === "GET" && pathname === "/manifest.webmanifest") {
        res.writeHead(200, {
          "Content-Type": "application/manifest+json; charset=utf-8",
          "Cache-Control": "no-cache",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(REMOTE_PWA_MANIFEST);
        return;
      }

      if (method === "GET" && pathname === "/icon.svg") {
        res.writeHead(200, {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(REMOTE_APP_ICON_SVG);
        return;
      }

      // All /api/* endpoints enforce DNS-rebinding Host allowlist check
      if (pathname.startsWith("/api/")) {
        if (!this.isTrustedHost(req.headers.host)) {
          this.delegate.onAudit?.(
            "lan.host_rejected",
            `Rejected API request with untrusted Host header "${String(req.headers.host ?? "")}"`,
            { host: String(req.headers.host ?? ""), pathname, remoteIp },
            "warn",
          );
          sendJson(res, 403, { error: "Untrusted Host header" });
          return;
        }

        // Server-to-server Feishu bot webhook callback (does not carry browser Origin/Cookie;
        // fail-closed authenticated inside botGatewayService via verificationToken & allowedChatIds).
        if (method === "POST" && pathname === "/api/bots/feishu/webhook") {
          if (!this.botInboundHandler) {
            sendJson(res, 503, { error: "Bot gateway unavailable" });
            return;
          }
          const body = await readJsonBody(req);
          const result = await this.botInboundHandler("feishu", body);
          if (result.ok && result.challenge) {
            sendJson(res, 200, { challenge: result.challenge });
            return;
          }
          sendJson(res, result.ok ? 200 : 403, {
            ok: result.ok,
            ignored: result.ignored,
          });
          return;
        }

        const cors = resolveAllowedCorsOrigin(req, this.allowedCorsOrigins);

        // Handle CORS Preflight (OPTIONS) before write/auth guards so trusted cross-origin
        // clients (e.g. local dev / explicit allowlist) do not fail with 403.
        if (method === "OPTIONS") {
          if (cors.origin && !cors.allowed) {
            sendJson(res, 403, { error: "Cross-origin preflight rejected" });
            return;
          }
          if (cors.origin && cors.allowed) {
            applyCorsHeaders(res, cors.origin, cors.sameHost);
          }
          res.writeHead(204, {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          res.end();
          return;
        }

        if (cors.origin && cors.allowed) {
          applyCorsHeaders(res, cors.origin, cors.sameHost);
        }

        const isWrite = method !== "GET" && method !== "HEAD";
        if (isWrite && !this.checkSameOrigin(req)) {
          sendJson(res, 403, {
            error:
              pathname === "/api/pair"
                ? "Cross-origin pairing request rejected"
                : "Cross-origin request rejected",
          });
          return;
        }

        // Public pairing endpoint (one-time 6-digit code, TTL, timingSafeEqual, rate-limit, circuit breaker)
        if (method === "POST" && pathname === "/api/pair") {
          const nowTs = Date.now();
          const failure = this.pairFailuresByIp.get(remoteIp);
          if (failure && failure.lockedUntil > nowTs) {
            const retrySec = Math.max(1, Math.ceil((failure.lockedUntil - nowTs) / 1000));
            res.setHeader("Retry-After", String(retrySec));
            sendJson(res, 429, {
              error: `Too many failed pairing attempts. Try again in ${retrySec}s.`,
            });
            return;
          }
          const body = await readJsonBody(req);
          const code = typeof body.code === "string" ? body.code.trim() : "";
          const label =
            typeof body.label === "string" && body.label.trim()
              ? body.label.trim().slice(0, 64)
              : "LAN Device";
          if (
            !this.pairingCode ||
            !this.pairingExpiresAt ||
            nowTs > this.pairingExpiresAt ||
            !code ||
            !constantTimeEquals(sha256Buf(code), sha256Buf(this.pairingCode))
          ) {
            const windowMs = PAIR_FAILURE_WINDOW_MS;
            const prev =
              failure && nowTs - failure.windowStart < windowMs
                ? failure
                : { count: 0, windowStart: nowTs, lockedUntil: 0 };
            const nextCount = prev.count + 1;
            const lockedUntil = nextCount >= 5 ? nowTs + windowMs : 0;
            this.prunePairFailures(nowTs, windowMs);
            this.pairFailuresByIp.set(remoteIp, {
              count: nextCount,
              windowStart: prev.windowStart,
              lockedUntil,
            });
            if (nowTs - this.globalPairFailures.windowStart >= windowMs) {
              this.globalPairFailures = { count: 1, windowStart: nowTs };
            } else {
              this.globalPairFailures.count += 1;
            }
            if (this.globalPairFailures.count >= MAX_GLOBAL_PAIR_FAILURES) {
              this.generatePairingCode();
              this.globalPairFailures = { count: 0, windowStart: nowTs };
              this.delegate.onAudit?.(
                "lan.pair_global_circuit_breaker",
                "Global pairing failure threshold reached; rotated pairing code",
                { clientIp: remoteIp, threshold: MAX_GLOBAL_PAIR_FAILURES },
                "warn",
              );
              res.setHeader("Retry-After", String(Math.ceil(windowMs / 1000)));
              sendJson(res, 429, {
                error: "Too many failed pairing attempts globally. Pairing code has been rotated.",
              });
              return;
            }
            if (lockedUntil > 0) {
              this.delegate.onAudit?.(
                "lan.pair_rate_limited",
                `Blocked brute-force pairing attempts from ${remoteIp}`,
                { clientIp: remoteIp, attempts: nextCount },
                "warn",
              );
            }
            sendJson(res, 401, { error: "Invalid or expired pairing code" });
            return;
          }

          this.pairFailuresByIp.delete(remoteIp);
          const token = crypto.randomBytes(32).toString("hex");
          const now = Date.now();
          const device: StoredDevice = {
            id: crypto.randomUUID(),
            label,
            userAgent: String(req.headers["user-agent"] ?? "").slice(0, 120),
            pairedAt: now,
            lastSeenAt: now,
            lastIp: remoteIp,
            tokenHash: sha256Buf(token),
          };
          this.devices.set(device.id, device);
          this.persistDevices();
          const relayIdentity = this.computeRelayClientIdentity(req);
          this.revokedRelayDeviceIds.delete(relayIdentity.id);
          // Consume one-time code and rotate immediately
          this.generatePairingCode();
          this.delegate.onAudit?.(
            "lan.pair",
            `Paired LAN device "${device.label}"`,
            { deviceId: device.id, label: device.label, remoteIp },
            "info",
          );
          const { tokenHash: _omit, ...publicDevice } = device;
          sendJson(
            res,
            200,
            { token, device: publicDevice },
            { "Set-Cookie": buildSessionCookie(token, secureReq) },
          );
          return;
        }

        // Every other /api/* endpoint MUST pass auth (Bearer, HttpOnly Cookie, or SSE single-use ticket)
        const authResult = this.authenticate(req, url, remoteIp);
        if (!authResult) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const { device: authed, authMethod } = authResult;

        // Cookie-authenticated write endpoints require custom anti-CSRF header
        if (isWrite && authMethod === "cookie") {
          const csrfHeader = req.headers["x-agy-remote"];
          if (csrfHeader !== "1") {
            sendJson(res, 403, { error: "Missing CSRF protection header (X-AGY-Remote)" });
            return;
          }
        }

        // Per-device write rate limit
        if (isWrite) {
          const rate = this.checkWriteRateLimit(authed.id);
          if (!rate.allowed) {
            res.setHeader("Retry-After", String(rate.retrySec ?? 1));
            sendJson(res, 429, { error: "Too many write requests. Please slow down." });
            return;
          }
        }

        if (method === "POST" && pathname === "/api/logout") {
          const body = await readJsonBody(req).catch(() => ({}) as Record<string, unknown>);
          const shouldRevoke = body.revoke !== false;
          if (shouldRevoke) {
            this.revokeDevice(authed.id);
          }
          this.delegate.onAudit?.(
            "lan.logout",
            `Device "${authed.label}" logged out`,
            { deviceId: authed.id, revoked: shouldRevoke },
            "info",
          );
          sendJson(res, 200, { ok: true }, { "Set-Cookie": buildClearSessionCookie(secureReq) });
          return;
        }

        if (method === "GET" && pathname === "/api/status") {
          sendJson(res, 200, {
            ok: true,
            deviceId: authed.id,
            label: authed.label,
            pairedAt: authed.pairedAt,
            allowRemoteFullAccess: this.isRemoteFullAccessAllowed(),
            directUrls: this.listDirectAccessUrls(),
            capabilities: {
              projects: Boolean(this.delegate.listProjects),
              models: Boolean(this.delegate.listModels),
              orchestratorSettings: Boolean(this.delegate.updateOrchestratorSettings),
              createSession: Boolean(this.delegate.createSession),
              updateSession: Boolean(this.delegate.updateSession),
              deleteSession: Boolean(this.delegate.deleteSession),
              forkSession: Boolean(this.delegate.forkSession),
              diff: Boolean(this.delegate.getSessionDiff),
              plans: Boolean(this.delegate.resolvePlan),
              approvals: Boolean(this.delegate.getAllPendingApprovals),
              translateThought: Boolean(this.delegate.translateThought),
              voiceTranscribe: Boolean(this.delegate.transcribeVoice),
              voiceSynthesize: Boolean(this.delegate.synthesizeSpeech),
              attachments: Boolean(this.delegate.saveRemoteAttachment),
              quota: Boolean(this.delegate.getQuotaStatus),
              promptQueue: Boolean(
                this.delegate.getQueuedPrompts &&
                  this.delegate.removeQueuedPrompt &&
                  this.delegate.steerQueuedPrompt,
              ),
              contextPicker: Boolean(
                this.delegate.searchSessionFiles || this.delegate.listSessionSkills,
              ),
              compact: Boolean(this.delegate.compactSession),
              snapshots: Boolean(
                this.delegate.listSessionSnapshots && this.delegate.rollbackSessionTurn,
              ),
              todos: Boolean(this.delegate.listSessionTodos),
              files: Boolean(this.delegate.listSessionFileTree && this.delegate.readSessionFile),
              toolImages: Boolean(this.delegate.readSessionImage),
              bgProcesses: Boolean(
                this.delegate.listBgProcesses &&
                  this.delegate.getBgProcessOutput &&
                  this.delegate.stopBgProcess,
              ),
              worktree: Boolean(
                this.delegate.probeProjectWorktree && this.delegate.createWorktreeSession,
              ),
              gitCommit: Boolean(this.delegate.commitSessionChanges),
              preview: Boolean(this.delegate.listPreviewTargets),
              visualRenders: Boolean(this.delegate.readVisualRender),
              computerUse: Boolean(
                this.delegate.getComputerPolicy &&
                  this.delegate.grantComputerLease &&
                  this.delegate.emergencyStopComputer,
              ),
              terminals: Boolean(this.delegate.listTerminals),
              remotePush: true,
              directBootstrap: true,
              unifiedRpc: Boolean(this.controlPlaneRouter),
            },
          });
          return;
        }

        if (
          await handleControlPlaneRpcRoutes({
            method,
            pathname,
            req,
            res,
            authed,
            remoteIp,
            router: this.controlPlaneRouter,
            isRemoteFullAccessAllowed: () => this.isRemoteFullAccessAllowed(),
            onAudit: this.delegate.onAudit,
          })
        ) {
          return;
        }

        if (method === "POST" && pathname === "/api/direct-bootstrap") {
          const directUrls = this.listDirectAccessUrls();
          if (this.devices.has(authed.id)) {
            sendJson(res, 200, {
              ok: true,
              directUrls,
              reuseCurrentToken: true,
              deviceId: authed.id,
            });
            return;
          }
          const body = (await readJsonBody(req).catch(() => ({}))) as { label?: string };
          const rawLabel =
            typeof body.label === "string" && body.label.trim()
              ? body.label.trim()
              : authed.label || "AGY Mobile";
          const safeLabel = rawLabel.slice(0, 48);
          const directDeviceId = `direct-${authed.id}`;
          const directToken = crypto.randomBytes(32).toString("hex");
          const now = Date.now();
          const existing = this.devices.get(directDeviceId);
          const nextDevice: StoredDevice = {
            id: directDeviceId,
            label: `${safeLabel} (直连)`,
            userAgent: String(req.headers["user-agent"] ?? authed.userAgent ?? "").slice(0, 120),
            pairedAt: existing?.pairedAt ?? now,
            lastSeenAt: now,
            lastIp: remoteIp,
            tokenHash: sha256Buf(directToken),
          };
          this.devices.set(directDeviceId, nextDevice);
          this.persistDevices();
          this.delegate.onAudit?.(
            "lan.direct_bootstrap",
            `Issued direct LAN access token for "${nextDevice.label}"`,
            { sourceDeviceId: authed.id, directDeviceId, directUrlCount: directUrls.length },
            "info",
          );
          sendJson(res, 200, {
            ok: true,
            directUrls,
            reuseCurrentToken: false,
            directToken,
            deviceId: directDeviceId,
          });
          return;
        }

        if (method === "GET" && pathname === "/api/push-settings") {
          sendJson(res, 200, { ok: true, push: this.getPublicPushConfig() });
          return;
        }

        if (method === "PUT" && pathname === "/api/push-settings") {
          if (this.rejectFullAccessIfDisabled(res, authed, "PUT /api/push-settings")) {
            return;
          }
          const body = (await readJsonBody(req)) as Partial<RemotePushConfig> & {
            clearWebhookSecret?: boolean;
          };
          // Remote clients receive a redacted empty webhookSecret; preserve stored secret unless
          // a non-empty replacement or explicit clearWebhookSecret=true is sent.
          const sanitizedPatch: Partial<RemotePushConfig> = { ...body };
          if (
            sanitizedPatch.webhookSecret !== undefined &&
            !sanitizedPatch.webhookSecret.trim() &&
            body.clearWebhookSecret !== true
          ) {
            delete sanitizedPatch.webhookSecret;
          }
          let nextPush: RemotePushConfig;
          try {
            nextPush = this.setPushConfig(sanitizedPatch);
          } catch (err) {
            sendJson(res, 400, {
              error: err instanceof Error ? err.message : "Invalid push settings",
            });
            return;
          }
          void Promise.resolve(this.delegate.onPushConfigChanged?.(nextPush)).catch(() => {});
          sendJson(res, 200, { ok: true, push: this.getPublicPushConfig() });
          return;
        }

        if (method === "POST" && pathname === "/api/push-settings/test") {
          const body = await readJsonBody(req);
          const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
          const result = webhookUrl
            ? await this.testPush({
                webhookUrl,
                webhookType:
                  body.webhookType === "dingtalk" ||
                  body.webhookType === "wecom" ||
                  body.webhookType === "generic"
                    ? body.webhookType
                    : undefined,
                webhookSecret:
                  typeof body.webhookSecret === "string" && body.webhookSecret.trim()
                    ? body.webhookSecret.trim()
                    : undefined,
              })
            : await this.testPush(typeof body.barkUrl === "string" ? body.barkUrl : undefined);
          sendJson(res, result.ok ? 200 : 400, result);
          return;
        }

        if (method === "POST" && pathname === "/api/events/ticket") {
          const ticket = this.issueSseTicket(authed.id);
          sendJson(res, 200, { ticket, expiresInMs: SSE_TICKET_TTL_MS });
          return;
        }

        if (method === "GET" && pathname === "/api/events") {
          this.sseManager.attachClient(req, res, authed.id);
          return;
        }

        if (method === "GET" && pathname === "/api/projects") {
          if (!this.delegate.listProjects) {
            sendJson(res, 501, { error: "Projects endpoint is not configured" });
            return;
          }
          const projects = await this.delegate.listProjects();
          sendJson(res, 200, projects);
          return;
        }

        const worktreeProbeMatch = pathname.match(/^\/api\/projects\/([^/]+)\/worktree\/probe$/);
        if (method === "GET" && worktreeProbeMatch?.[1]) {
          if (!this.delegate.probeProjectWorktree) {
            sendJson(res, 501, { error: "Worktree probe endpoint is not configured" });
            return;
          }
          const projectId = safeDecodePathParam(worktreeProbeMatch[1]);
          const probe = await this.delegate.probeProjectWorktree(projectId);
          if (!probe) {
            sendJson(res, 404, { error: "Project not found" });
            return;
          }
          sendJson(res, 200, probe);
          return;
        }

        if (method === "GET" && pathname === "/api/models") {
          if (!this.delegate.listModels) {
            sendJson(res, 501, { error: "Models endpoint is not configured" });
            return;
          }
          const models = await this.delegate.listModels();
          sendJson(res, 200, models);
          return;
        }

        if ((method === "PATCH" || method === "POST") && pathname === "/api/models/orchestrator") {
          if (this.rejectFullAccessIfDisabled(res, authed, `${method} /api/models/orchestrator`)) {
            return;
          }
          if (!this.delegate.updateOrchestratorSettings) {
            sendJson(res, 501, { error: "Orchestrator settings endpoint is not configured" });
            return;
          }
          const body = await readJsonBody(req);
          const isStrOrNullOrUndef = (v: unknown) =>
            v === undefined || v === null || typeof v === "string";
          const VALID_ORCH_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
          const normalizeModelIdField = (
            rawVal: unknown,
            fieldName: string,
          ): string | null | undefined => {
            if (rawVal === undefined) return undefined;
            if (rawVal === null) return null;
            if (typeof rawVal !== "string") {
              throw new HttpRequestError(400, `Invalid ${fieldName}: must be string or null`);
            }
            const trimmed = rawVal.trim();
            if (!trimmed) return null;
            if (trimmed.length > 128) {
              throw new HttpRequestError(400, `Invalid ${fieldName}: exceeds maximum length`);
            }
            if (isAnyOrchestratorModel(trimmed)) {
              throw new HttpRequestError(
                400,
                `Invalid ${fieldName}: virtual or cloud orchestrator model cannot be used as Planner/Executor`,
              );
            }
            return trimmed;
          };
          const normalizeEffortField = (
            rawVal: unknown,
            fieldName: string,
          ): string | null | undefined => {
            if (rawVal === undefined) return undefined;
            if (rawVal === null) return null;
            if (typeof rawVal !== "string") {
              throw new HttpRequestError(400, `Invalid ${fieldName}: must be string or null`);
            }
            const trimmed = rawVal.trim().toLowerCase();
            if (!trimmed) return null;
            if (!VALID_ORCH_EFFORTS.has(trimmed)) {
              throw new HttpRequestError(400, `Invalid ${fieldName}: unsupported reasoning level`);
            }
            return trimmed;
          };
          const normalizeBackendIdField = (
            rawVal: unknown,
            fieldName: string,
          ): string | null | undefined => {
            if (rawVal === undefined) return undefined;
            if (rawVal === null) return null;
            if (typeof rawVal !== "string") {
              throw new HttpRequestError(400, `Invalid ${fieldName}: must be string or null`);
            }
            const trimmed = rawVal.trim();
            if (!trimmed) return null;
            if (trimmed.length > 128) {
              throw new HttpRequestError(400, `Invalid ${fieldName}: exceeds maximum length`);
            }
            return trimmed;
          };

          let orchestratorSettings: Partial<OrchestratorSettings> | undefined;
          if (body.orchestratorSettings !== undefined) {
            if (
              !body.orchestratorSettings ||
              typeof body.orchestratorSettings !== "object" ||
              Array.isArray(body.orchestratorSettings)
            ) {
              sendJson(res, 400, { error: "Invalid orchestratorSettings payload" });
              return;
            }
            const raw = body.orchestratorSettings as Record<string, unknown>;
            if (
              !isStrOrNullOrUndef(raw.plannerBackendId) ||
              !isStrOrNullOrUndef(raw.plannerModelId) ||
              !isStrOrNullOrUndef(raw.plannerThoughtLevel) ||
              !isStrOrNullOrUndef(raw.executorBackendId) ||
              !isStrOrNullOrUndef(raw.executorModelId) ||
              !isStrOrNullOrUndef(raw.executorThoughtLevel)
            ) {
              sendJson(res, 400, { error: "Invalid orchestratorSettings field types" });
              return;
            }
            const plannerBackendId = normalizeBackendIdField(
              raw.plannerBackendId,
              "plannerBackendId",
            );
            const plannerModelId = normalizeModelIdField(raw.plannerModelId, "plannerModelId");
            const plannerThoughtLevel = normalizeEffortField(
              raw.plannerThoughtLevel,
              "plannerThoughtLevel",
            );
            const executorBackendId = normalizeBackendIdField(
              raw.executorBackendId,
              "executorBackendId",
            );
            const executorModelId = normalizeModelIdField(raw.executorModelId, "executorModelId");
            const executorThoughtLevel = normalizeEffortField(
              raw.executorThoughtLevel,
              "executorThoughtLevel",
            );
            orchestratorSettings = {
              ...(plannerBackendId !== undefined ? { plannerBackendId } : {}),
              ...(plannerModelId !== undefined ? { plannerModelId } : {}),
              ...(plannerThoughtLevel !== undefined ? { plannerThoughtLevel } : {}),
              ...(executorBackendId !== undefined ? { executorBackendId } : {}),
              ...(executorModelId !== undefined ? { executorModelId } : {}),
              ...(executorThoughtLevel !== undefined ? { executorThoughtLevel } : {}),
            };
          }

          let sessionId: string | null | undefined;
          let sessionOverride:
            | {
                plannerBackendId?: string | null;
                plannerModelId?: string | null;
                plannerThoughtLevel?: string | null;
              }
            | null
            | undefined;
          if (body.sessionId !== undefined) {
            if (body.sessionId === null) {
              sessionId = null;
            } else if (typeof body.sessionId === "string") {
              const trimmedSid = body.sessionId.trim();
              if (trimmedSid.length > 128) {
                sendJson(res, 400, { error: "Invalid sessionId: exceeds maximum length" });
                return;
              }
              sessionId = trimmedSid || null;
            } else {
              sendJson(res, 400, { error: "Invalid sessionId" });
              return;
            }
          }
          if (body.sessionOverride !== undefined) {
            if (body.sessionOverride === null) {
              sessionOverride = null;
            } else if (
              typeof body.sessionOverride === "object" &&
              !Array.isArray(body.sessionOverride)
            ) {
              const rawOv = body.sessionOverride as Record<string, unknown>;
              if (
                !isStrOrNullOrUndef(rawOv.plannerBackendId) ||
                !isStrOrNullOrUndef(rawOv.plannerModelId) ||
                !isStrOrNullOrUndef(rawOv.plannerThoughtLevel)
              ) {
                sendJson(res, 400, { error: "Invalid sessionOverride field types" });
                return;
              }
              const ovPlannerBackendId = normalizeBackendIdField(
                rawOv.plannerBackendId,
                "sessionOverride.plannerBackendId",
              );
              const ovPlannerModelId = normalizeModelIdField(
                rawOv.plannerModelId,
                "sessionOverride.plannerModelId",
              );
              const ovPlannerThoughtLevel = normalizeEffortField(
                rawOv.plannerThoughtLevel,
                "sessionOverride.plannerThoughtLevel",
              );
              sessionOverride = {
                ...(ovPlannerBackendId !== undefined
                  ? { plannerBackendId: ovPlannerBackendId }
                  : {}),
                plannerModelId: ovPlannerModelId ?? null,
                plannerThoughtLevel: ovPlannerThoughtLevel ?? null,
              };
            } else {
              sendJson(res, 400, { error: "Invalid sessionOverride payload" });
              return;
            }
          }

          if (sessionOverride !== undefined && sessionOverride !== null && !sessionId) {
            sendJson(res, 400, { error: "sessionId is required when setting sessionOverride" });
            return;
          }

          const updated = await this.delegate.updateOrchestratorSettings({
            orchestratorSettings,
            sessionId,
            sessionOverride,
          });
          sendJson(res, 200, updated);
          return;
        }

        if (method === "GET" && pathname === "/api/approvals") {
          if (!this.delegate.getAllPendingApprovals) {
            sendJson(res, 501, { error: "Approvals aggregation endpoint is not configured" });
            return;
          }
          const approvals = await this.delegate.getAllPendingApprovals();
          sendJson(res, 200, approvals);
          return;
        }

        if (method === "GET" && pathname === "/api/computer/status") {
          if (!this.delegate.getComputerPolicy) {
            sendJson(res, 501, { error: "Computer Use endpoint is not configured" });
            return;
          }
          const policy = await this.delegate.getComputerPolicy();
          const now = Date.now();
          if (
            this.pendingComputerGrantPrompt &&
            now - this.pendingComputerGrantPrompt.timestamp > 120_000
          ) {
            this.pendingComputerGrantPrompt = null;
          }
          if (this.isComputerGrantEffectivelyActive(policy)) {
            this.pendingComputerGrantPrompt = null;
          }
          sendJson(res, 200, {
            policy,
            pendingGrantPrompt: this.pendingComputerGrantPrompt,
            lastActionLabel: this.lastComputerActionLabel,
            emergencyShortcut:
              this.delegate.getComputerEmergencyShortcut?.() ?? "CommandOrControl+Shift+F12",
          });
          return;
        }

        if (method === "POST" && pathname === "/api/computer/grant") {
          if (!this.delegate.grantComputerLease) {
            sendJson(res, 501, { error: "Computer Use grant endpoint is not configured" });
            return;
          }
          if (this.rejectFullAccessIfDisabled(res, authed, "POST /api/computer/grant")) {
            return;
          }
          const body = await readJsonBody(req);
          const sessionId =
            typeof body.sessionId === "string" && body.sessionId.trim()
              ? body.sessionId.trim()
              : null;
          const maxSteps =
            typeof body.maxSteps === "number" && Number.isFinite(body.maxSteps)
              ? Math.max(1, Math.min(200, Math.round(body.maxSteps)))
              : undefined;
          const ttlSeconds =
            typeof body.ttlSeconds === "number" && Number.isFinite(body.ttlSeconds)
              ? Math.max(15, Math.min(3600, Math.round(body.ttlSeconds)))
              : undefined;
          const policy = await this.delegate.grantComputerLease({
            sessionId,
            maxSteps,
            ttlSeconds,
          });
          this.pendingComputerGrantPrompt = null;
          this.delegate.onAudit?.(
            "lan.computer_grant",
            `Remote device ${authed.label} granted Computer Use lease`,
            { deviceId: authed.id, sessionId, maxSteps, ttlSeconds },
            "warn",
          );
          sendJson(res, 200, { ok: true, policy });
          return;
        }

        if (method === "POST" && pathname === "/api/computer/emergency-stop") {
          if (!this.delegate.emergencyStopComputer) {
            sendJson(res, 501, { error: "Computer Use stop endpoint is not configured" });
            return;
          }
          const policy = await this.delegate.emergencyStopComputer();
          this.pendingComputerGrantPrompt = null;
          this.lastComputerActionLabel = null;
          this.delegate.onAudit?.(
            "lan.computer_emergency_stop",
            `Remote device ${authed.label} triggered Computer Use emergency stop`,
            { deviceId: authed.id },
            "warn",
          );
          sendJson(res, 200, { ok: true, policy });
          return;
        }

        if (method === "POST" && pathname === "/api/thoughts/translate") {
          if (!this.delegate.translateThought) {
            sendJson(res, 501, { error: "Thought translation endpoint is not configured" });
            return;
          }
          const body = await readJsonBody(req);
          const text = typeof body.text === "string" ? body.text : "";
          if (!text.trim()) {
            sendJson(res, 400, { error: "Thought text is required" });
            return;
          }
          if (text.length > MAX_THOUGHT_TRANSLATE_CHARS) {
            sendJson(res, 400, { error: "Thought text exceeds maximum allowed length" });
            return;
          }
          const rawLang =
            typeof body.targetLang === "string" && body.targetLang.trim()
              ? body.targetLang.trim()
              : "zh-CN";
          if (!/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8})*$/.test(rawLang)) {
            sendJson(res, 400, { error: "Invalid targetLang" });
            return;
          }
          const translated = await this.delegate.translateThought(text, rawLang);
          sendJson(res, 200, translated);
          return;
        }

        if (method === "POST" && pathname === "/api/voice/transcribe") {
          if (!this.delegate.transcribeVoice) {
            sendJson(res, 501, { error: "Voice transcription endpoint is not configured" });
            return;
          }
          const body = await readJsonBody(req, MAX_VOICE_BODY_BYTES);
          const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";
          if (!audioBase64) {
            sendJson(res, 400, { error: "audioBase64 is required" });
            return;
          }
          if (audioBase64.length > MAX_VOICE_AUDIO_BASE64_CHARS) {
            sendJson(res, 413, { error: "Audio payload exceeds maximum allowed size" });
            return;
          }
          const mimeType =
            typeof body.mimeType === "string" && body.mimeType.trim()
              ? body.mimeType.trim().slice(0, 64)
              : "audio/wav";
          let language: string | undefined;
          if (body.language !== undefined && body.language !== null && body.language !== "") {
            if (typeof body.language !== "string") {
              sendJson(res, 400, { error: "Invalid language" });
              return;
            }
            const cleanLang = body.language.trim();
            if (
              cleanLang.toLowerCase() !== "auto" &&
              !/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8})*$/.test(cleanLang)
            ) {
              sendJson(res, 400, { error: "Invalid language" });
              return;
            }
            language = cleanLang;
          }
          let prompt: string | undefined;
          if (typeof body.prompt === "string" && body.prompt.trim()) {
            prompt = body.prompt.trim().slice(0, MAX_VOICE_PROMPT_CHARS);
          }
          try {
            const result = await this.delegate.transcribeVoice({
              audioBase64,
              mimeType,
              language,
              prompt,
            });
            sendJson(res, 200, result);
          } catch (err) {
            const message = err instanceof Error ? err.message : "Voice transcription failed";
            sendJson(res, 503, { error: message });
          }
          return;
        }

        if (method === "POST" && pathname === "/api/voice/synthesize") {
          if (!this.delegate.synthesizeSpeech) {
            sendJson(res, 501, { error: "Voice synthesis endpoint is not configured" });
            return;
          }
          const body = await readJsonBody(req);
          const text = typeof body.text === "string" ? body.text.trim() : "";
          if (!text) {
            sendJson(res, 400, { error: "text is required" });
            return;
          }
          if (text.length > 4000) {
            sendJson(res, 413, { error: "Text exceeds maximum synthesis length (4000 chars)" });
            return;
          }
          const voice =
            typeof body.voice === "string" && body.voice.trim()
              ? body.voice.trim().slice(0, 128)
              : undefined;
          const rate =
            typeof body.rate === "number" && Number.isFinite(body.rate)
              ? Math.max(0.5, Math.min(2.0, body.rate))
              : undefined;
          try {
            const result = await this.delegate.synthesizeSpeech({ text, voice, rate });
            sendJson(res, result.ok ? 200 : 503, result);
          } catch (err) {
            const message = err instanceof Error ? err.message : "Voice synthesis failed";
            sendJson(res, 503, { ok: false, error: message });
          }
          return;
        }

        if (method === "GET" && pathname === "/api/quota") {
          if (!this.delegate.getQuotaStatus) {
            sendJson(res, 501, { error: "Quota endpoint is not configured" });
            return;
          }
          const force =
            url.searchParams.get("force") === "1" || url.searchParams.get("force") === "true";
          try {
            const quota = await this.delegate.getQuotaStatus({ force });
            sendJson(res, 200, quota);
          } catch (err) {
            const message = err instanceof Error ? err.message : "Failed to fetch quota status";
            sendJson(res, 503, { error: message });
          }
          return;
        }

        if (method === "POST" && pathname === "/api/attachments/upload") {
          if (!this.delegate.saveRemoteAttachment) {
            sendJson(res, 501, { error: "Remote attachment upload is not configured" });
            return;
          }
          const body = await readJsonBody(req, MAX_ATTACHMENT_BODY_BYTES);
          const rawName = typeof body.name === "string" ? body.name.trim() : "";
          const rawMime =
            typeof body.mimeType === "string" ? body.mimeType.trim().toLowerCase() : "";
          let dataBase64 = typeof body.dataBase64 === "string" ? body.dataBase64.trim() : "";
          if (dataBase64.startsWith("data:")) {
            const commaIdx = dataBase64.indexOf(",");
            if (commaIdx !== -1) {
              dataBase64 = dataBase64.slice(commaIdx + 1).trim();
            }
          }
          if (!dataBase64) {
            sendJson(res, 400, { error: "dataBase64 is required" });
            return;
          }
          const maxB64Chars = Math.ceil((MAX_ATTACHMENT_DECODED_BYTES * 4) / 3) + 32;
          if (dataBase64.length > maxB64Chars) {
            sendJson(res, 413, { error: "Attachment exceeds 1.3MB mobile transfer limit" });
            return;
          }
          const bytes = Buffer.from(dataBase64, "base64");
          if (bytes.length === 0) {
            sendJson(res, 400, { error: "Attachment payload is empty" });
            return;
          }
          if (bytes.length > MAX_ATTACHMENT_DECODED_BYTES) {
            sendJson(res, 413, { error: "Attachment exceeds 1.3MB mobile transfer limit" });
            return;
          }
          const mimeType = rawMime || "application/octet-stream";
          const explicitType = body.type === "image" || body.type === "file" ? body.type : null;
          const kind: "image" | "file" =
            explicitType ?? (mimeType.startsWith("image/") ? "image" : "file");
          const safeName = (rawName || (kind === "image" ? "image.jpg" : "attachment.txt")).slice(
            0,
            120,
          );

          const saved = await this.delegate.saveRemoteAttachment({
            name: safeName,
            mimeType,
            bytes,
            type: kind,
          });
          const attachmentId = crypto.randomUUID();
          while (this.remoteAttachments.size >= MAX_REMOTE_ATTACHMENT_CACHE) {
            const oldestKey = this.remoteAttachments.keys().next().value;
            if (!oldestKey) break;
            const evicted = this.remoteAttachments.get(oldestKey);
            this.remoteAttachments.delete(oldestKey);
            if (evicted?.attachment.path && this.delegate.deleteRemoteAttachment) {
              try {
                void Promise.resolve(
                  this.delegate.deleteRemoteAttachment(evicted.attachment.path),
                ).catch(() => {});
              } catch {
                // Ignore best-effort orphan attachment cleanup errors
              }
            }
          }
          this.remoteAttachments.set(attachmentId, {
            deviceId: authed.id,
            attachment: saved,
            createdAt: Date.now(),
          });
          sendJson(res, 200, {
            id: attachmentId,
            name: saved.name,
            mimeType: saved.mimeType,
            type: saved.type,
            sizeBytes: bytes.length,
          });
          return;
        }

        const routeCtx: RemoteRouteContext = {
          req,
          res,
          method,
          url,
          pathname,
          remoteIp,
          authed,
          delegate: this.delegate,
          boundPort: this.boundPort,
          allowedPreviewPorts: this.allowedPreviewPorts,
          inFlightApprovals: this.inFlightApprovals,
          inFlightWorkspaceOps: this.inFlightWorkspaceOps,
          remoteAttachments: this.remoteAttachments,
          isRemoteFullAccessAllowed: () => this.isRemoteFullAccessAllowed(),
          rejectFullAccessIfDisabled: (targetRes, dev, action) =>
            this.rejectFullAccessIfDisabled(targetRes, dev, action),
          pruneExpiredPreviewPorts: (now) => this.pruneExpiredPreviewPorts(now),
          isAllowedPreviewPort: (port, now) => this.isAllowedPreviewPort(port, now),
          proxyLocalPreview: (port, subPath, searchParams, proxyRes) =>
            this.proxyLocalPreview(port, subPath, searchParams, proxyRes),
        };

        if (await handleSessionRoutes(routeCtx)) return;
        if (await handleTerminalRoutes(routeCtx)) return;

        sendJson(res, 404, { error: "API route not found" });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof HttpRequestError) {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
      const statusCode =
        err &&
        typeof err === "object" &&
        typeof (err as { statusCode?: unknown }).statusCode === "number"
          ? (err as { statusCode: number }).statusCode
          : 500;
      sendJson(res, statusCode, { error: err instanceof Error ? err.message : String(err) });
    }
  }
}
