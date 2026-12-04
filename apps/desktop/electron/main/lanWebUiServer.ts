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
  isValidVisualRenderId,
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
import { generateQrSvg } from "./qrCodeSvg.ts";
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

const PAIRING_TTL_MS = 5 * 60 * 1000;
const PAIR_FAILURE_WINDOW_MS = 5 * 60 * 1000;
const MAX_GLOBAL_PAIR_FAILURES = 20;
const SSE_TICKET_TTL_MS = 30 * 1000;
const MAX_SSE_TICKETS = 256;
const MAX_SSE_CLIENTS_GLOBAL = 64;
const MAX_SSE_CLIENTS_PER_DEVICE = 8;
const MAX_SSE_BACKPRESSURE_BYTES = 512 * 1024;
const MAX_PAIR_FAILURE_ENTRIES = 1024;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_VOICE_BODY_BYTES = 1_800_000;
const MAX_VOICE_AUDIO_BASE64_CHARS = 1_750_000;
const MAX_VOICE_PROMPT_CHARS = 512;
const MAX_ATTACHMENT_BODY_BYTES = 1_850_000;
const MAX_ATTACHMENT_DECODED_BYTES = 1_350_000;
const MAX_REMOTE_ATTACHMENTS_PER_PROMPT = 6;
const MAX_REMOTE_ATTACHMENT_CACHE = 128;
const MAX_PROMPT_CHARS = 64 * 1024;
const MAX_THOUGHT_TRANSLATE_CHARS = 32 * 1024;
const MAX_DIFF_ENTRY_CHARS = 120 * 1024;
const MAX_FILE_SEARCH_LIMIT = 50;
const MAX_FILE_TREE_DEPTH = 3;
const MAX_FILE_READ_CHARS = 200_000;
const MAX_BG_OUTPUT_CHARS = 120_000;
const MAX_COMMIT_MESSAGE_CHARS = 500;
const MAX_COMPACT_FOCUS_CHARS = 2_000;
const MAX_PREVIEW_PROXY_BYTES = 5 * 1024 * 1024;
const PREVIEW_PROXY_TIMEOUT_MS = 12_000;
const MAX_PREVIEW_PROXY_REDIRECTS = 3;
const PREVIEW_PORT_ALLOWLIST_TTL_MS = 30 * 60 * 1000;
const WRITE_RATE_WINDOW_MS = 10 * 1000;
const MAX_WRITES_PER_WINDOW = 60;
const SESSION_COOKIE_NAME = "agy_remote_session";
const SESSION_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60;
const MAX_RELAY_DEVICES = 32;
const RELAY_DEVICE_IDLE_TTL_MS = 24 * 60 * 60 * 1000;

class HttpRequestError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

const VALID_SESSION_MODES = new Set<SessionMode>(["agent", "plan", "goal"]);
const VALID_PERMISSION_MODES = new Set<PermissionMode>([
  "ask",
  "accept-edits",
  "auto",
  "full-access",
]);

const REMOTE_SPA_CSP =
  "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self';";

interface StoredDevice extends LanPairedDevice {
  tokenHash: Buffer;
}

type AuthMethod = "bearer" | "cookie" | "ticket";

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
    sessionOverride?:
      | {
          plannerBackendId?: string | null;
          plannerModelId?: string | null;
          plannerThoughtLevel?: string | null;
        }
      | null;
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
  stopBgProcess?: (id: string) => Promise<BackgroundTaskSummary | void>;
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
};

function sha256Buf(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function constantTimeEquals(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function normalizeRemoteIp(rawIp: string | undefined): string {
  if (!rawIp) return "unknown";
  return rawIp.startsWith("::ffff:") ? rawIp.slice(7) : rawIp;
}

function isLoopbackIp(ip: string): boolean {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function readSingleHeader(req: IncomingMessage, name: string): string {
  const val = req.headers[name];
  if (typeof val === "string") return val.trim();
  if (Array.isArray(val) && typeof val[0] === "string") return val[0].trim();
  return "";
}

function extractRelayClientIp(req: IncomingMessage): string {
  const cfIp = readSingleHeader(req, "cf-connecting-ip");
  if (cfIp) {
    const normalized = normalizeRemoteIp(cfIp);
    if (normalized && normalized !== "unknown" && !isLoopbackIp(normalized)) return normalized;
  }
  const xff = readSingleHeader(req, "x-forwarded-for");
  if (xff) {
    const first = normalizeRemoteIp(xff.split(",")[0]?.trim());
    if (first && first !== "unknown" && !isLoopbackIp(first)) return first;
  }
  const realIp = readSingleHeader(req, "x-real-ip");
  if (realIp) {
    const normalized = normalizeRemoteIp(realIp);
    if (normalized && normalized !== "unknown" && !isLoopbackIp(normalized)) return normalized;
  }
  return "";
}

function sanitizeRelayDeviceId(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, "")
    .slice(0, 64);
}

function sanitizeRelayDeviceName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  let decoded = trimmed;
  if (/%[0-9a-fA-F]{2}/.test(trimmed)) {
    try {
      decoded = decodeURIComponent(trimmed);
    } catch {
      decoded = trimmed;
    }
  }
  return decoded
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 48);
}

function deriveRelayDeviceLabel(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  if (ua.includes("iphone")) return "AGY iPhone";
  if (ua.includes("ipad")) return "AGY iPad";
  if (ua.includes("android") || ua.includes("okhttp") || ua.includes("dalvik")) {
    return "AGY Android";
  }
  if (ua.includes("cfnetwork") || ua.includes("darwin")) return "AGY iPhone";
  if (ua.includes("mobile")) return "AGY Mobile";
  if (ua.includes("macintosh") || ua.includes("mac os")) return "Mac Client";
  if (ua.includes("windows")) return "Windows Client";
  if (ua.includes("linux")) return "Linux Client";
  return "Relay Client";
}

function parseHostHeader(
  hostHeader: string | undefined,
): { hostname: string; port: string } | null {
  if (typeof hostHeader !== "string") return null;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed || /[\s@/?#\\]/.test(trimmed)) return null;
  try {
    const parsed = new URL(`http://${trimmed}`);
    if (
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return null;
    }
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!hostname) return null;
    return { hostname, port: parsed.port };
  } catch {
    return null;
  }
}

function safeDecodePathParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new HttpRequestError(400, "Invalid URL encoding in path parameter");
  }
}

function sanitizeSafeRelativePath(
  raw: string,
  options?: { allowEmpty?: boolean },
): string | null {
  const allowEmpty = Boolean(options?.allowEmpty);
  if (raw.includes("\0")) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === ".") {
    return allowEmpty ? "" : null;
  }
  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    /^[a-zA-Z]:/.test(trimmed) ||
    path.isAbsolute(trimmed)
  ) {
    return null;
  }
  const normalized = trimmed.replace(/\\/g, "/");
  const segments = normalized.split("/");
  const cleanSegments: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") return null;
    cleanSegments.push(seg);
  }
  if (cleanSegments.length === 0) {
    return allowEmpty ? "" : null;
  }
  return cleanSegments.join("/");
}

function containsGitMetadataSegment(relPath: string): boolean {
  if (!relPath) return false;
  return relPath.split("/").some((seg) => seg.toLowerCase() === ".git");
}

function isValidGitBranchName(raw: string): boolean {
  if (!raw || raw.length > 120) return false;
  if (raw.startsWith("-") || raw.startsWith("/") || raw.startsWith(".")) return false;
  if (raw.endsWith("/") || raw.endsWith(".") || raw.endsWith(".lock")) return false;
  if (/[\u0000-\u0020\u007f]/.test(raw)) return false;
  if (
    raw.includes("..") ||
    raw.includes("//") ||
    raw.includes("@{") ||
    raw.includes("/.") ||
    raw.includes(".lock/") ||
    /[~^:?*[\\]/.test(raw)
  ) {
    return false;
  }
  return true;
}

function inferLanguageFromPath(relPath: string): string | undefined {
  const ext = path.extname(relPath).toLowerCase();
  switch (ext) {
    case ".ts":
    case ".tsx":
    case ".mts":
    case ".cts":
      return "typescript";
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return "javascript";
    case ".json":
    case ".jsonc":
      return "json";
    case ".md":
    case ".mdx":
      return "markdown";
    case ".css":
    case ".scss":
    case ".less":
      return "css";
    case ".html":
    case ".htm":
      return "html";
    case ".xml":
    case ".svg":
    case ".plist":
      return "xml";
    case ".py":
      return "python";
    case ".rs":
      return "rust";
    case ".go":
      return "go";
    case ".java":
      return "java";
    case ".swift":
      return "swift";
    case ".kt":
    case ".kts":
      return "kotlin";
    case ".sh":
    case ".bash":
    case ".zsh":
      return "bash";
    case ".ps1":
      return "powershell";
    case ".yml":
    case ".yaml":
      return "yaml";
    case ".toml":
      return "toml";
    case ".sql":
      return "sql";
    case ".c":
    case ".h":
      return "c";
    case ".cpp":
    case ".cc":
    case ".cxx":
    case ".hpp":
      return "cpp";
    default:
      return undefined;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof cookieHeader !== "string" || !cookieHeader.trim()) return out;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isRequestSecure(req: IncomingMessage, trustForwardedProto: boolean): boolean {
  const sock = req.socket as { encrypted?: boolean } | undefined;
  if (sock?.encrypted) return true;
  if (!trustForwardedProto) return false;
  const fwd = req.headers["x-forwarded-proto"];
  if (typeof fwd === "string") {
    const first = fwd.split(",")[0]?.trim().toLowerCase();
    if (first === "https") return true;
  }
  return false;
}

function buildSessionCookie(token: string, secure: boolean): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_COOKIE_MAX_AGE_SEC}${secure ? "; Secure" : ""}`;
}

function buildClearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? "; Secure" : ""}`;
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes = MAX_BODY_BYTES,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(new HttpRequestError(413, "Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          resolve(parsed as Record<string, unknown>);
        } else {
          reject(new HttpRequestError(400, "JSON body must be an object"));
        }
      } catch {
        reject(new HttpRequestError(400, "Invalid JSON body"));
      }
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): void {
  if (res.headersSent || res.writableEnded) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(payload);
}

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
  private sseClients = new Map<ServerResponse, string>();
  private sseTickets = new Map<string, { deviceId: string; expiresAt: number }>();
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
  private heartbeatTimer: NodeJS.Timeout | null = null;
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
    this.loadPersistedDevices();
    this.refreshTailscaleFromInterfacesSync();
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

  setPushConfig(
    patch: Partial<RemotePushConfig>,
    options?: { audit?: boolean },
  ): RemotePushConfig {
    const nextUrlRaw =
      typeof patch.barkUrl === "string" ? patch.barkUrl.trim() : this.pushConfig.barkUrl;
    let normalizedUrl = nextUrlRaw;
    if (nextUrlRaw) {
      normalizedUrl = normalizeBarkEndpoint(nextUrlRaw);
    }
    this.pushConfig = {
      barkEnabled:
        patch.barkEnabled !== undefined
          ? Boolean(patch.barkEnabled)
          : this.pushConfig.barkEnabled,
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
    const normalized =
      typeof override === "string" ? { barkUrl: override } : (override ?? {});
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

    const connCounts = new Map<string, number>();
    for (const devId of this.sseClients.values()) {
      connCounts.set(devId, (connCounts.get(devId) ?? 0) + 1);
    }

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
      activeConnections: this.sseClients.size,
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
      void this.handleRequest(req, res);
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

    this.heartbeatTimer = setInterval(() => {
      for (const res of Array.from(this.sseClients.keys())) {
        this.writeSseChunk(res, "event: ping\ndata: {}\n\n");
      }
    }, 20_000);
    this.heartbeatTimer.unref?.();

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
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    await this.tunnelController.stop().catch(() => {});
    for (const res of this.sseClients.keys()) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();
    this.sseTickets.clear();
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
    for (const [ticket, entry] of this.sseTickets.entries()) {
      if (entry.deviceId === deviceId) {
        this.sseTickets.delete(ticket);
      }
    }
    for (const [res, ownerId] of this.sseClients.entries()) {
      if (ownerId === deviceId) {
        try {
          res.end();
        } catch {
          // ignore
        }
        this.sseClients.delete(res);
      }
    }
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
    this.sseTickets.clear();
    if (lanCount > 0) {
      this.persistDevices();
    }
    for (const res of this.sseClients.keys()) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();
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

  private writeSseChunk(res: ServerResponse, payload: string): void {
    if (res.writableEnded || res.destroyed || res.writableLength > MAX_SSE_BACKPRESSURE_BYTES) {
      this.sseClients.delete(res);
      try {
        res.destroy();
      } catch {
        // ignore
      }
      return;
    }
    try {
      res.write(payload);
    } catch {
      this.sseClients.delete(res);
      try {
        res.destroy();
      } catch {
        // ignore
      }
    }
  }

  private pendingComputerGrantPrompt: ComputerGrantNeededEvent | null = null;
  private lastComputerActionLabel: string | null = null;

  private async dispatchPushForEvent(event: AcpNormalizedEvent): Promise<void> {
    const cfg = this.pushConfig;
    if (!cfg.barkEnabled || !cfg.barkUrl.trim()) return;
    const hasOnlineClients = this.sseClients.size > 0;
    const sid = "sessionId" in event && typeof event.sessionId === "string" ? event.sessionId : null;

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
      hasOnlineClients: this.sseClients.size > 0,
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
    if (this.sseClients.size === 0) return;
    const payload = `event: agy\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of Array.from(this.sseClients.keys())) {
      this.writeSseChunk(res, payload);
    }
  }

  private isComputerGrantEffectivelyActive(policy: ComputerUsePolicyState | null | undefined): boolean {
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
    if (this.sseClients.size === 0) return;
    const payload = `event: agy\ndata: ${JSON.stringify({
      type: "computer_policy_changed",
      ...ev,
    })}\n\n`;
    for (const res of Array.from(this.sseClients.keys())) {
      this.writeSseChunk(res, payload);
    }
  }

  broadcastComputerGrantNeeded(ev: ComputerGrantNeededEvent): void {
    this.pendingComputerGrantPrompt = ev;
    void this.dispatchPushForComputerGrant(ev).catch(() => {});
    if (this.sseClients.size === 0) return;
    const payload = `event: agy\ndata: ${JSON.stringify({
      type: "computer_grant_needed",
      ...ev,
    })}\n\n`;
    for (const res of Array.from(this.sseClients.keys())) {
      this.writeSseChunk(res, payload);
    }
  }

  broadcastTerminalEvent(
    ev:
      | { type: "terminal_data"; id: string; chunk: string; seq?: number }
      | { type: "terminal_exit"; id: string; exitCode: number | null },
  ): void {
    if (this.sseClients.size === 0) return;
    const payload = `event: agy\ndata: ${JSON.stringify(ev)}\n\n`;
    for (const res of Array.from(this.sseClients.keys())) {
      this.writeSseChunk(res, payload);
    }
  }

  private issueSseTicket(deviceId: string): string {
    const now = Date.now();
    for (const [k, v] of this.sseTickets.entries()) {
      if (v.expiresAt <= now) this.sseTickets.delete(k);
    }
    while (this.sseTickets.size >= MAX_SSE_TICKETS) {
      const oldestKey = this.sseTickets.keys().next().value;
      if (!oldestKey) break;
      this.sseTickets.delete(oldestKey);
    }
    const ticket = crypto.randomBytes(24).toString("hex");
    this.sseTickets.set(ticket, { deviceId, expiresAt: now + SSE_TICKET_TTL_MS });
    return ticket;
  }

  getRelayBridgeCredentials(): { port: number; token: string } | null {
    if (!this.server?.listening) return null;
    return { port: this.boundPort, token: this.relayBridgeToken };
  }

  private consumeSseTicket(ticket: string, remoteIp: string): StoredDevice | null {
    const entry = this.sseTickets.get(ticket);
    if (!entry) return null;
    this.sseTickets.delete(ticket);
    if (entry.expiresAt <= Date.now()) return null;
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
    const reqHost =
      typeof req.headers.host === "string" ? req.headers.host.trim().toLowerCase() : "";
    const originHeader = req.headers.origin;
    if (typeof originHeader === "string" && originHeader.trim()) {
      let originHost = "";
      try {
        originHost = new URL(originHeader.trim()).host.toLowerCase();
      } catch {
        originHost = "";
      }
      return Boolean(originHost && reqHost && originHost === reqHost);
    }
    const refererHeader = req.headers.referer;
    if (typeof refererHeader === "string" && refererHeader.trim()) {
      let refHost = "";
      try {
        refHost = new URL(refererHeader.trim()).host.toLowerCase();
      } catch {
        refHost = "";
      }
      return Boolean(refHost && reqHost && refHost === reqHost);
    }
    return true;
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
    const activeIds = new Set<string>(this.sseClients.values());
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
      // Static mobile-first PWA root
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
            },
          });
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
          // Enforce per-device SSE cap by evicting the oldest stream for the same device
          const sameDeviceStreams: ServerResponse[] = [];
          for (const [clientRes, ownerId] of this.sseClients.entries()) {
            if (ownerId === authed.id) sameDeviceStreams.push(clientRes);
          }
          while (sameDeviceStreams.length >= MAX_SSE_CLIENTS_PER_DEVICE) {
            const oldest = sameDeviceStreams.shift();
            if (!oldest) break;
            this.sseClients.delete(oldest);
            try {
              oldest.end();
            } catch {
              // ignore
            }
          }
          if (this.sseClients.size >= MAX_SSE_CLIENTS_GLOBAL) {
            sendJson(res, 503, { error: "Too many active remote event streams" });
            return;
          }

          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            "X-Content-Type-Options": "nosniff",
            Connection: "keep-alive",
          });
          res.write(`event: connected\ndata: ${JSON.stringify({ deviceId: authed.id })}\n\n`);
          this.sseClients.set(res, authed.id);
          const cleanupSse = () => {
            this.sseClients.delete(res);
          };
          req.once("close", cleanupSse);
          res.once("close", cleanupSse);
          res.once("error", cleanupSse);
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

        if (
          (method === "PATCH" || method === "POST") &&
          pathname === "/api/models/orchestrator"
        ) {
          if (!this.delegate.updateOrchestratorSettings) {
            sendJson(res, 501, { error: "Orchestrator settings endpoint is not configured" });
            return;
          }
          const body = await readJsonBody(req);
          const isStrOrNullOrUndef = (v: unknown) =>
            v === undefined || v === null || typeof v === "string";
          const VALID_ORCH_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
          const normalizeModelIdField = (rawVal: unknown, fieldName: string): string | null | undefined => {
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
          const normalizeEffortField = (rawVal: unknown, fieldName: string): string | null | undefined => {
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
                ...(ovPlannerBackendId !== undefined ? { plannerBackendId: ovPlannerBackendId } : {}),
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
          const force = url.searchParams.get("force") === "1" || url.searchParams.get("force") === "true";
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
          const rawMime = typeof body.mimeType === "string" ? body.mimeType.trim().toLowerCase() : "";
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
          const safeName = (rawName || (kind === "image" ? "image.jpg" : "attachment.txt")).slice(0, 120);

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

        if (method === "GET" && pathname === "/api/sessions") {
          const includeArchived =
            url.searchParams.get("includeArchived") === "1" ||
            url.searchParams.get("includeArchived") === "true";
          const sessions = await this.delegate.listSessions(
            includeArchived ? { includeArchived: true } : undefined,
          );
          sendJson(res, 200, sessions);
          return;
        }

        if (method === "POST" && pathname === "/api/sessions") {
          if (!this.delegate.createSession) {
            sendJson(res, 501, { error: "Session creation is not configured" });
            return;
          }
          const body = await readJsonBody(req);
          const projectId =
            body.projectId === null || body.projectId === undefined || body.projectId === ""
              ? null
              : typeof body.projectId === "string"
                ? body.projectId
                : null;
          const title =
            typeof body.title === "string" && body.title.trim()
              ? body.title.trim().slice(0, 120)
              : undefined;
          let mode: SessionMode | undefined;
          if (body.mode !== undefined) {
            if (
              typeof body.mode !== "string" ||
              !VALID_SESSION_MODES.has(body.mode as SessionMode)
            ) {
              sendJson(res, 400, { error: "Invalid session mode" });
              return;
            }
            mode = body.mode as SessionMode;
          }
          let permissionMode: PermissionMode | undefined;
          if (body.permissionMode !== undefined) {
            if (
              typeof body.permissionMode !== "string" ||
              !VALID_PERMISSION_MODES.has(body.permissionMode as PermissionMode)
            ) {
              sendJson(res, 400, { error: "Invalid permissionMode" });
              return;
            }
            permissionMode = body.permissionMode as PermissionMode;
            if (
              permissionMode === "full-access" &&
              this.rejectFullAccessIfDisabled(res, authed, "POST /api/sessions")
            ) {
              return;
            }
          } else if (!this.isRemoteFullAccessAllowed()) {
            permissionMode = "ask";
          }
          const modelId =
            body.modelId === null
              ? null
              : typeof body.modelId === "string"
                ? body.modelId.trim() || null
                : undefined;
          const thoughtLevel =
            body.thoughtLevel === null
              ? null
              : typeof body.thoughtLevel === "string"
                ? body.thoughtLevel.trim() || null
                : undefined;

          if (body.worktree !== undefined && typeof body.worktree !== "boolean") {
            sendJson(res, 400, { error: "Invalid worktree flag" });
            return;
          }
          const useWorktree = body.worktree === true;
          let worktreeBranch: string | undefined;
          if (body.worktreeBranch !== undefined && body.worktreeBranch !== null && body.worktreeBranch !== "") {
            if (typeof body.worktreeBranch !== "string") {
              sendJson(res, 400, { error: "Invalid worktreeBranch name" });
              return;
            }
            const candidateBranch = body.worktreeBranch.trim();
            if (!isValidGitBranchName(candidateBranch)) {
              sendJson(res, 400, { error: "Invalid worktreeBranch name" });
              return;
            }
            worktreeBranch = candidateBranch;
          }

          let created: Session;
          if (useWorktree) {
            if (!projectId) {
              sendJson(res, 400, { error: "Worktree session requires a bound projectId" });
              return;
            }
            if (!this.delegate.createWorktreeSession) {
              sendJson(res, 501, { error: "Worktree session creation is not configured" });
              return;
            }
            created = await this.delegate.createWorktreeSession({
              projectId,
              title,
              baseBranch: worktreeBranch ?? null,
              mode,
              permissionMode,
              modelId,
              thoughtLevel,
            });
          } else {
            created = await this.delegate.createSession({
              projectId,
              title,
              mode,
              permissionMode,
              modelId,
              thoughtLevel,
            });
          }
          this.delegate.onAudit?.(
            "lan.session_create",
            `Remote device "${authed.label}" created ${useWorktree ? "worktree " : ""}session "${created.title}"`,
            {
              deviceId: authed.id,
              sessionId: created.id,
              mode,
              permissionMode,
              worktree: useWorktree,
            },
            "info",
          );
          sendJson(res, 201, created);
          return;
        }

        const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
        if (method === "PATCH" && sessionMatch?.[1]) {
          if (!this.delegate.updateSession) {
            sendJson(res, 501, { error: "Session update is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(sessionMatch[1]);
          const body = await readJsonBody(req);
          const patch: {
            id: string;
            title?: string;
            mode?: SessionMode;
            permissionMode?: PermissionMode;
            modelId?: string | null;
            thoughtLevel?: string | null;
            pinned?: boolean;
            archived?: boolean;
          } = { id: sessionId };

          if (body.title !== undefined) {
            if (typeof body.title !== "string" || !body.title.trim()) {
              sendJson(res, 400, { error: "Invalid session title" });
              return;
            }
            patch.title = body.title.trim().slice(0, 120);
          }
          if (body.mode !== undefined) {
            if (
              typeof body.mode !== "string" ||
              !VALID_SESSION_MODES.has(body.mode as SessionMode)
            ) {
              sendJson(res, 400, { error: "Invalid session mode" });
              return;
            }
            patch.mode = body.mode as SessionMode;
          }
          if (body.permissionMode !== undefined) {
            if (
              typeof body.permissionMode !== "string" ||
              !VALID_PERMISSION_MODES.has(body.permissionMode as PermissionMode)
            ) {
              sendJson(res, 400, { error: "Invalid permissionMode" });
              return;
            }
            patch.permissionMode = body.permissionMode as PermissionMode;
            if (
              patch.permissionMode === "full-access" &&
              this.rejectFullAccessIfDisabled(res, authed, `PATCH /api/sessions/${sessionId}`)
            ) {
              return;
            }
          }
          if (body.modelId !== undefined) {
            if (body.modelId !== null && typeof body.modelId !== "string") {
              sendJson(res, 400, { error: "Invalid modelId" });
              return;
            }
            patch.modelId = body.modelId;
          }
          if (body.thoughtLevel !== undefined) {
            if (body.thoughtLevel !== null && typeof body.thoughtLevel !== "string") {
              sendJson(res, 400, { error: "Invalid thoughtLevel" });
              return;
            }
            patch.thoughtLevel = body.thoughtLevel;
          }
          if (body.pinned !== undefined) {
            if (typeof body.pinned !== "boolean") {
              sendJson(res, 400, { error: "Invalid pinned flag" });
              return;
            }
            patch.pinned = body.pinned;
          }
          if (body.archived !== undefined) {
            if (typeof body.archived !== "boolean") {
              sendJson(res, 400, { error: "Invalid archived flag" });
              return;
            }
            patch.archived = body.archived;
          }

          const updated = await this.delegate.updateSession(patch);
          this.delegate.onAudit?.(
            "lan.session_update",
            `Remote device "${authed.label}" updated session ${sessionId}`,
            {
              deviceId: authed.id,
              sessionId,
              title: patch.title,
              mode: patch.mode,
              permissionMode: patch.permissionMode,
              modelId: patch.modelId,
              pinned: patch.pinned,
              archived: patch.archived,
            },
            "info",
          );
          sendJson(res, 200, updated);
          return;
        }

        if (method === "DELETE" && sessionMatch?.[1]) {
          if (!this.delegate.deleteSession) {
            sendJson(res, 501, { error: "Session deletion is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(sessionMatch[1]);
          await this.delegate.deleteSession(sessionId);
          this.delegate.onAudit?.(
            "lan.session_delete",
            `Remote device "${authed.label}" deleted session ${sessionId}`,
            { deviceId: authed.id, sessionId },
            "warn",
          );
          sendJson(res, 200, { ok: true, id: sessionId });
          return;
        }

        const forkMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/fork$/);
        if (method === "POST" && forkMatch?.[1]) {
          if (!this.delegate.forkSession) {
            sendJson(res, 501, { error: "Session fork is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(forkMatch[1]);
          const body = await readJsonBody(req).catch(() => ({}) as Record<string, unknown>);
          const title =
            typeof body.title === "string" && body.title.trim()
              ? body.title.trim().slice(0, 120)
              : undefined;
          const forked = await this.delegate.forkSession(sessionId, title);
          this.delegate.onAudit?.(
            "lan.session_fork",
            `Remote device "${authed.label}" forked session ${sessionId} -> ${forked.id}`,
            { deviceId: authed.id, sourceSessionId: sessionId, forkedSessionId: forked.id },
            "info",
          );
          sendJson(res, 201, forked);
          return;
        }

        const transcriptMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/transcript$/);
        if (method === "GET" && transcriptMatch?.[1]) {
          const sessionId = safeDecodePathParam(transcriptMatch[1]);
          const data = await this.delegate.getSessionTranscript(sessionId);
          sendJson(res, 200, {
            ...data,
            pendingPlans: data.pendingPlans ?? [],
            plans: data.plans ?? data.pendingPlans ?? [],
            ...(data.queuedPrompts !== undefined ? { queuedPrompts: data.queuedPrompts } : {}),
            ...(data.todos !== undefined ? { todos: data.todos } : {}),
          });
          return;
        }

        // #1 Prompt Queue & Mid-Turn Steer
        const queueListMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/queue$/);
        if (method === "GET" && queueListMatch?.[1]) {
          if (!this.delegate.getQueuedPrompts) {
            sendJson(res, 501, { error: "Prompt queue endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(queueListMatch[1]);
          const queue = await this.delegate.getQueuedPrompts(sessionId);
          sendJson(res, 200, { queue: Array.isArray(queue) ? queue : [] });
          return;
        }

        const queueItemMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/queue\/([^/]+)$/);
        if (method === "DELETE" && queueItemMatch?.[1] && queueItemMatch?.[2]) {
          if (!this.delegate.removeQueuedPrompt) {
            sendJson(res, 501, { error: "Prompt queue removal is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(queueItemMatch[1]);
          const itemId = safeDecodePathParam(queueItemMatch[2]);
          await this.delegate.removeQueuedPrompt(sessionId, itemId);
          this.delegate.onAudit?.(
            "lan.queue_remove",
            `Remote device "${authed.label}" removed queued prompt ${itemId} in session ${sessionId}`,
            { deviceId: authed.id, sessionId, itemId },
            "info",
          );
          sendJson(res, 200, { ok: true });
          return;
        }

        const queueSteerMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/queue\/([^/]+)\/steer$/);
        if (method === "POST" && queueSteerMatch?.[1] && queueSteerMatch?.[2]) {
          if (!this.delegate.steerQueuedPrompt) {
            sendJson(res, 501, { error: "Prompt queue steer is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(queueSteerMatch[1]);
          const itemId = safeDecodePathParam(queueSteerMatch[2]);
          const steered = await this.delegate.steerQueuedPrompt(sessionId, itemId);
          this.delegate.onAudit?.(
            "lan.queue_steer",
            `Remote device "${authed.label}" steered queued prompt ${itemId} in session ${sessionId}`,
            { deviceId: authed.id, sessionId, itemId, ok: steered?.ok ?? true },
            "info",
          );
          sendJson(res, 200, steered ? { ...steered } : { ok: true });
          return;
        }

        // #2 @File Search, Skills List & /compact
        const filesSearchMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/files\/search$/);
        if (method === "GET" && filesSearchMatch?.[1]) {
          if (!this.delegate.searchSessionFiles) {
            sendJson(res, 501, { error: "File search endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(filesSearchMatch[1]);
          const query = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
          const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "20", 10);
          const limit = Number.isFinite(rawLimit)
            ? Math.max(1, Math.min(rawLimit, MAX_FILE_SEARCH_LIMIT))
            : 20;
          const result = await this.delegate.searchSessionFiles(sessionId, query, limit);
          sendJson(res, 200, {
            projectPath: result.projectPath ?? null,
            files: Array.isArray(result.files) ? result.files.slice(0, limit) : [],
          });
          return;
        }

        const skillsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/skills$/);
        if (method === "GET" && skillsMatch?.[1]) {
          if (!this.delegate.listSessionSkills) {
            sendJson(res, 501, { error: "Skills endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(skillsMatch[1]);
          const skills = await this.delegate.listSessionSkills(sessionId);
          sendJson(res, 200, { skills: Array.isArray(skills) ? skills : [] });
          return;
        }

        const compactMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/compact$/);
        if (method === "POST" && compactMatch?.[1]) {
          if (!this.delegate.compactSession) {
            sendJson(res, 501, { error: "Session compact endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(compactMatch[1]);
          const body = await readJsonBody(req).catch(() => ({}) as Record<string, unknown>);
          let focus: string | undefined;
          if (body.focus !== undefined && body.focus !== null) {
            if (typeof body.focus !== "string") {
              sendJson(res, 400, { error: "Invalid compact focus" });
              return;
            }
            const trimmed = body.focus.trim();
            if (trimmed) {
              focus = trimmed.slice(0, MAX_COMPACT_FOCUS_CHARS);
            }
          }
          await this.delegate.compactSession(sessionId, focus ? { focus } : undefined);
          this.delegate.onAudit?.(
            "lan.session_compact",
            `Remote device "${authed.label}" compacted session ${sessionId}`,
            { deviceId: authed.id, sessionId, hasFocus: Boolean(focus) },
            "info",
          );
          sendJson(res, 200, { ok: true });
          return;
        }

        // #3 Per-Turn Snapshots & Rollback
        const snapshotsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/snapshots$/);
        if (method === "GET" && snapshotsMatch?.[1]) {
          if (!this.delegate.listSessionSnapshots) {
            sendJson(res, 501, { error: "Snapshots endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(snapshotsMatch[1]);
          const snapshots = await this.delegate.listSessionSnapshots(sessionId);
          sendJson(res, 200, { snapshots: Array.isArray(snapshots) ? snapshots : [] });
          return;
        }

        const rollbackMatch = pathname.match(
          /^\/api\/sessions\/([^/]+)\/snapshots\/([^/]+)\/rollback$/,
        );
        if (method === "POST" && rollbackMatch?.[1] && rollbackMatch?.[2]) {
          if (!this.delegate.rollbackSessionTurn) {
            sendJson(res, 501, { error: "Snapshot rollback endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(rollbackMatch[1]);
          const turnId = safeDecodePathParam(rollbackMatch[2]);
          if (this.delegate.listSessionSnapshots) {
            const sessionSnapshots = await this.delegate.listSessionSnapshots(sessionId);
            const belongsToSession =
              Array.isArray(sessionSnapshots) &&
              sessionSnapshots.some((snap) => snap.turnId === turnId);
            if (!belongsToSession) {
              sendJson(res, 404, { error: "Snapshot turn does not belong to this session" });
              return;
            }
          }
          if (this.inFlightWorkspaceOps.has(sessionId)) {
            sendJson(res, 409, { error: "Another workspace operation is in progress for this session" });
            return;
          }
          this.inFlightWorkspaceOps.add(sessionId);
          try {
            const result = await this.delegate.rollbackSessionTurn(sessionId, turnId);
            this.delegate.onAudit?.(
              "lan.snapshot_rollback",
              `Remote device "${authed.label}" rolled back turn ${turnId} in session ${sessionId}`,
              {
                deviceId: authed.id,
                sessionId,
                turnId,
                ok: result.ok,
                rolledBackCount: result.rolledBackPaths?.length ?? 0,
              },
              "warn",
            );
            sendJson(res, 200, result);
          } finally {
            this.inFlightWorkspaceOps.delete(sessionId);
          }
          return;
        }

        // #4 Session Todos
        const todosMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/todos$/);
        if (method === "GET" && todosMatch?.[1]) {
          if (!this.delegate.listSessionTodos) {
            sendJson(res, 501, { error: "Todos endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(todosMatch[1]);
          const todos = await this.delegate.listSessionTodos(sessionId);
          sendJson(res, 200, { todos: Array.isArray(todos) ? todos : [] });
          return;
        }

        // #5 Read-only Workspace File Tree & File Preview
        const filesTreeMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/files\/tree$/);
        if (method === "GET" && filesTreeMatch?.[1]) {
          if (!this.delegate.listSessionFileTree) {
            sendJson(res, 501, { error: "File tree endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(filesTreeMatch[1]);
          const rawDir = url.searchParams.get("dir") ?? "";
          const safeDir = sanitizeSafeRelativePath(rawDir, { allowEmpty: true });
          if (safeDir === null) {
            sendJson(res, 400, { error: "Invalid relative directory path" });
            return;
          }
          if (containsGitMetadataSegment(safeDir)) {
            sendJson(res, 403, { error: "Access to .git directory is forbidden" });
            return;
          }
          const rawDepth = Number.parseInt(url.searchParams.get("depth") ?? "2", 10);
          const maxDepth = Number.isFinite(rawDepth)
            ? Math.max(1, Math.min(rawDepth, MAX_FILE_TREE_DEPTH))
            : 2;
          const result = await this.delegate.listSessionFileTree(sessionId, safeDir, maxDepth);
          sendJson(res, 200, {
            projectPath: result.projectPath ?? null,
            entries: Array.isArray(result.entries) ? result.entries : [],
          });
          return;
        }

        const filesReadMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/files\/read$/);
        if (method === "GET" && filesReadMatch?.[1]) {
          if (!this.delegate.readSessionFile) {
            sendJson(res, 501, { error: "File read endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(filesReadMatch[1]);
          const rawPath = url.searchParams.get("path") ?? "";
          const safePath = sanitizeSafeRelativePath(rawPath, { allowEmpty: false });
          if (!safePath) {
            sendJson(res, 400, { error: "Invalid relative file path" });
            return;
          }
          if (containsGitMetadataSegment(safePath)) {
            sendJson(res, 403, { error: "Access to .git directory is forbidden" });
            return;
          }
          const fileData = await this.delegate.readSessionFile(sessionId, safePath);
          const rawContent = typeof fileData.content === "string" ? fileData.content : "";
          const exceeded = rawContent.length > MAX_FILE_READ_CHARS;
          const content = exceeded ? rawContent.slice(0, MAX_FILE_READ_CHARS) : rawContent;
          const truncated = Boolean(fileData.truncated) || exceeded;
          const language = inferLanguageFromPath(safePath);
          sendJson(res, 200, {
            path: safePath,
            content,
            truncated,
            ...(language ? { language } : {}),
          });
          return;
        }

        const imagesReadMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/images\/read$/);
        if (method === "GET" && imagesReadMatch?.[1]) {
          if (!this.delegate.readSessionImage) {
            sendJson(res, 501, { error: "Session image read endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(imagesReadMatch[1]);
          const rawPath = url.searchParams.get("path") ?? "";
          const trimmed = rawPath.trim();
          if (!trimmed || trimmed.length > 2048 || /[\r\n\0]/.test(trimmed)) {
            sendJson(res, 400, { error: "Invalid image path" });
            return;
          }
          if (containsGitMetadataSegment(trimmed.replace(/\\/g, "/"))) {
            sendJson(res, 403, { error: "Access to .git directory is forbidden" });
            return;
          }
          const result = await this.delegate.readSessionImage(sessionId, trimmed);
          if (!result.ok || !result.dataUrl) {
            const msg = result.error || "Image not found";
            const status = /outside allowed|forbidden/i.test(msg)
              ? 403
              : /exceeds/i.test(msg)
                ? 413
                : 404;
            sendJson(res, status, { error: msg });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            dataUrl: result.dataUrl,
            mimeType: result.mimeType ?? "image/png",
            fileName: result.fileName ?? path.basename(trimmed),
          });
          return;
        }

        // #6 Background Processes List, Output & Stop
        const sessionBgMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/bg$/);
        if (method === "GET" && sessionBgMatch?.[1]) {
          if (!this.delegate.listBgProcesses) {
            sendJson(res, 501, { error: "Background processes endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(sessionBgMatch[1]);
          const all =
            url.searchParams.get("all") === "1" || url.searchParams.get("all") === "true";
          const processes = await this.delegate.listBgProcesses(sessionId, { all });
          sendJson(res, 200, { processes: Array.isArray(processes) ? processes : [] });
          return;
        }

        const bgOutputMatch = pathname.match(/^\/api\/bg\/([^/]+)\/output$/);
        if (method === "GET" && bgOutputMatch?.[1]) {
          if (!this.delegate.getBgProcessOutput) {
            sendJson(res, 501, { error: "Background process output endpoint is not configured" });
            return;
          }
          const bgId = safeDecodePathParam(bgOutputMatch[1]);
          const data = await this.delegate.getBgProcessOutput(bgId);
          const rawOutput = typeof data.output === "string" ? data.output : "";
          const exceeded = rawOutput.length > MAX_BG_OUTPUT_CHARS;
          const output = exceeded ? rawOutput.slice(-MAX_BG_OUTPUT_CHARS) : rawOutput;
          const truncated = Boolean(data.truncated) || exceeded;
          sendJson(res, 200, {
            id: bgId,
            output,
            truncated,
          });
          return;
        }

        const bgStopMatch = pathname.match(/^\/api\/bg\/([^/]+)\/stop$/);
        if (method === "POST" && bgStopMatch?.[1]) {
          if (!this.delegate.stopBgProcess) {
            sendJson(res, 501, { error: "Background process stop endpoint is not configured" });
            return;
          }
          const bgId = safeDecodePathParam(bgStopMatch[1]);
          await this.delegate.stopBgProcess(bgId);
          this.delegate.onAudit?.(
            "lan.bg_stop",
            `Remote device "${authed.label}" stopped background process ${bgId}`,
            { deviceId: authed.id, bgId },
            "warn",
          );
          sendJson(res, 200, { ok: true, id: bgId });
          return;
        }

        // #7 Lightweight Git Commit
        const gitCommitMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/git\/commit$/);
        if (method === "POST" && gitCommitMatch?.[1]) {
          if (!this.delegate.commitSessionChanges) {
            sendJson(res, 501, { error: "Git commit endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(gitCommitMatch[1]);
          const body = await readJsonBody(req);
          const message = typeof body.message === "string" ? body.message.trim() : "";
          if (!message || message.length > MAX_COMMIT_MESSAGE_CHARS) {
            sendJson(res, 400, {
              error: `Commit message must be 1..${MAX_COMMIT_MESSAGE_CHARS} characters`,
            });
            return;
          }
          let relPaths: string[] | undefined;
          if (body.relPaths !== undefined) {
            if (!Array.isArray(body.relPaths)) {
              sendJson(res, 400, { error: "relPaths must be an array of relative file paths" });
              return;
            }
            const validated: string[] = [];
            for (const rawItem of body.relPaths) {
              if (typeof rawItem !== "string") {
                sendJson(res, 400, { error: "Invalid relPath entry" });
                return;
              }
              const safeItem = sanitizeSafeRelativePath(rawItem, { allowEmpty: false });
              if (!safeItem) {
                sendJson(res, 400, { error: `Unsafe relPath: ${rawItem}` });
                return;
              }
              validated.push(safeItem);
            }
            relPaths = validated;
          }
          if (this.inFlightWorkspaceOps.has(sessionId)) {
            sendJson(res, 409, { error: "Another workspace operation is in progress for this session" });
            return;
          }
          this.inFlightWorkspaceOps.add(sessionId);
          try {
            const commitRes = await this.delegate.commitSessionChanges(sessionId, {
              message,
              ...(relPaths ? { relPaths } : {}),
            });
            this.delegate.onAudit?.(
              "lan.git_commit",
              `Remote device "${authed.label}" committed changes in session ${sessionId}`,
              {
                deviceId: authed.id,
                sessionId,
                ok: commitRes.ok,
                commitHash: commitRes.commitHash,
                relPathsCount: relPaths?.length ?? 0,
              },
              "info",
            );
            sendJson(res, 200, commitRes);
          } finally {
            this.inFlightWorkspaceOps.delete(sessionId);
          }
          return;
        }

        // #8 Local Dev Preview Targets Discovery & Allowlisted GET Proxy
        const previewTargetsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/preview\/targets$/);
        if (method === "GET" && previewTargetsMatch?.[1]) {
          if (!this.delegate.listPreviewTargets) {
            sendJson(res, 501, { error: "Preview targets endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(previewTargetsMatch[1]);
          const targets = await this.delegate.listPreviewTargets(sessionId);
          const now = Date.now();
          this.pruneExpiredPreviewPorts(now);
          const validTargets = (Array.isArray(targets) ? targets : []).filter(
            (t) =>
              Number.isInteger(t.port) &&
              t.port >= 1024 &&
              t.port <= 65535 &&
              t.port !== this.boundPort,
          );
          for (const target of validTargets) {
            this.allowedPreviewPorts.set(target.port, now + PREVIEW_PORT_ALLOWLIST_TTL_MS);
          }
          sendJson(res, 200, { targets: validTargets });
          return;
        }

        const previewProxyMatch = pathname.match(/^\/api\/preview\/proxy\/(\d{1,5})(\/.*)?$/);
        if (previewProxyMatch?.[1]) {
          if (method !== "GET") {
            sendJson(res, 405, { error: "Preview proxy only allows GET requests" });
            return;
          }
          if (!this.delegate.listPreviewTargets) {
            sendJson(res, 501, { error: "Preview proxy is not configured" });
            return;
          }
          const port = Number.parseInt(previewProxyMatch[1], 10);
          const subPath = previewProxyMatch[2] || "/";
          if (!this.isAllowedPreviewPort(port)) {
            this.delegate.onAudit?.(
              "lan.preview_port_blocked",
              `Blocked preview proxy request to non-allowlisted port ${previewProxyMatch[1]}`,
              { deviceId: authed.id, port: previewProxyMatch[1], subPath },
              "warn",
            );
            sendJson(res, 403, { error: "Preview port is not allowed" });
            return;
          }
          await this.proxyLocalPreview(port, subPath, url.searchParams, res);
          return;
        }

        // Visual Replies persisted HTML retrieval (Cookie / Bearer auth, Relay compatible)
        const visualRenderMatch = pathname.match(/^\/api\/visuals\/([^/]+)$/);
        if (method === "GET" && visualRenderMatch?.[1]) {
          if (!this.delegate.readVisualRender) {
            sendJson(res, 501, { error: "Visual renders endpoint is not configured" });
            return;
          }
          const visualId = safeDecodePathParam(visualRenderMatch[1]);
          if (!isValidVisualRenderId(visualId)) {
            sendJson(res, 400, { error: "Invalid visualId" });
            return;
          }
          const result = await this.delegate.readVisualRender(visualId);
          if (!result.ok) {
            sendJson(res, result.status || 404, { error: result.error });
            return;
          }
          sendJson(
            res,
            200,
            {
              ok: true,
              visualId: result.visualId,
              html: result.html,
              ...(typeof result.title === "string" ? { title: result.title } : {}),
              ...(typeof result.height === "number" ? { height: result.height } : {}),
            },
            {
              "Cache-Control": "private, max-age=300",
              "X-Content-Type-Options": "nosniff",
            },
          );
          return;
        }

        const diffMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/diff$/);
        if (method === "GET" && diffMatch?.[1]) {
          if (!this.delegate.getSessionDiff) {
            sendJson(res, 501, { error: "Session diff endpoint is not configured" });
            return;
          }
          const sessionId = safeDecodePathParam(diffMatch[1]);
          const diffData = await this.delegate.getSessionDiff(sessionId);
          const safeEntries = (diffData.entries ?? []).map((entry) => ({
            ...entry,
            diff:
              entry.diff.length > MAX_DIFF_ENTRY_CHARS
                ? `${entry.diff.slice(0, MAX_DIFF_ENTRY_CHARS)}\n... [truncated for mobile view]`
                : entry.diff,
          }));
          sendJson(res, 200, {
            status: diffData.status,
            entries: safeEntries,
            projectPath: diffData.projectPath,
          });
          return;
        }

        const promptMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/prompt$/);
        if (method === "POST" && promptMatch?.[1]) {
          const sessionId = safeDecodePathParam(promptMatch[1]);
          const body = await readJsonBody(req);
          const rawText = typeof body.text === "string" ? body.text.trim() : "";
          if (rawText.length > MAX_PROMPT_CHARS) {
            sendJson(res, 400, { error: "Prompt text exceeds maximum allowed length" });
            return;
          }

          const resolvedAttachments: AttachmentInput[] = [];
          const consumedIds: string[] = [];
          if (Array.isArray(body.attachmentIds) && body.attachmentIds.length > 0) {
            if (body.attachmentIds.length > MAX_REMOTE_ATTACHMENTS_PER_PROMPT) {
              sendJson(res, 400, {
                error: `At most ${MAX_REMOTE_ATTACHMENTS_PER_PROMPT} attachments per prompt`,
              });
              return;
            }
            for (const rawId of body.attachmentIds) {
              if (typeof rawId !== "string" || !rawId.trim()) {
                sendJson(res, 400, { error: "Invalid attachmentId" });
                return;
              }
              const entry = this.remoteAttachments.get(rawId.trim());
              if (!entry || entry.deviceId !== authed.id) {
                sendJson(res, 404, { error: "Attachment not found or expired, please re-upload" });
                return;
              }
              resolvedAttachments.push(entry.attachment);
              consumedIds.push(rawId.trim());
            }
          }

          const effectiveText =
            rawText || (resolvedAttachments.length > 0 ? "请查看附件并处理。" : "");
          if (!effectiveText) {
            sendJson(res, 400, { error: "Prompt text or attachments required" });
            return;
          }

          const result = await this.delegate.sendPrompt(
            sessionId,
            effectiveText,
            resolvedAttachments.length > 0 ? resolvedAttachments : undefined,
          );
          for (const id of consumedIds) {
            this.remoteAttachments.delete(id);
          }
          sendJson(res, 200, { ok: true, ...result });
          return;
        }

        const cancelMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/cancel$/);
        if (method === "POST" && cancelMatch?.[1]) {
          const sessionId = safeDecodePathParam(cancelMatch[1]);
          await this.delegate.cancelTurn(sessionId);
          sendJson(res, 200, { ok: true });
          return;
        }

        const permMatch = pathname.match(/^\/api\/permissions\/([^/]+)$/);
        if (method === "POST" && permMatch?.[1]) {
          const requestId = safeDecodePathParam(permMatch[1]);
          const body = await readJsonBody(req);
          const decision = body.decision;
          if (decision !== "allow_once" && decision !== "allow_session" && decision !== "deny") {
            sendJson(res, 400, { error: "Invalid permission decision" });
            return;
          }
          const lockKey = `perm:${requestId}`;
          if (this.inFlightApprovals.has(lockKey)) {
            sendJson(res, 409, { error: "Permission request is already being processed" });
            return;
          }
          this.inFlightApprovals.add(lockKey);
          try {
            await this.delegate.respondPermission({
              requestId,
              decision,
              optionId: typeof body.optionId === "string" ? body.optionId : undefined,
            });
            this.delegate.onAudit?.(
              "lan.permission_respond",
              `Remote device "${authed.label}" responded "${decision}" to permission ${requestId}`,
              { deviceId: authed.id, requestId, decision },
              "info",
            );
            sendJson(res, 200, { ok: true });
          } finally {
            this.inFlightApprovals.delete(lockKey);
          }
          return;
        }

        const askMatch = pathname.match(/^\/api\/asks\/([^/]+)$/);
        if (method === "POST" && askMatch?.[1]) {
          const requestId = safeDecodePathParam(askMatch[1]);
          const body = await readJsonBody(req);
          const optionIds = Array.isArray(body.optionIds)
            ? body.optionIds.filter((item): item is string => typeof item === "string")
            : [];
          const customAnswer =
            typeof body.customAnswer === "string" ? body.customAnswer : undefined;
          const lockKey = `ask:${requestId}`;
          if (this.inFlightApprovals.has(lockKey)) {
            sendJson(res, 409, { error: "Question response is already being processed" });
            return;
          }
          this.inFlightApprovals.add(lockKey);
          try {
            await this.delegate.respondAsk({ requestId, optionIds, customAnswer });
            sendJson(res, 200, { ok: true });
          } finally {
            this.inFlightApprovals.delete(lockKey);
          }
          return;
        }

        const planMatch = pathname.match(/^\/api\/plans\/([^/]+)\/resolve$/);
        if (method === "POST" && planMatch?.[1]) {
          if (!this.delegate.resolvePlan) {
            sendJson(res, 501, { error: "Plan approval endpoint is not configured" });
            return;
          }
          const approvalId = safeDecodePathParam(planMatch[1]);
          const body = await readJsonBody(req);
          const decision = body.decision;
          if (decision !== "approved" && decision !== "rejected") {
            sendJson(res, 400, { error: "Invalid plan decision" });
            return;
          }
          let permissionMode: PermissionMode | undefined;
          if (body.permissionMode !== undefined && body.permissionMode !== null) {
            if (
              typeof body.permissionMode !== "string" ||
              !VALID_PERMISSION_MODES.has(body.permissionMode as PermissionMode)
            ) {
              sendJson(res, 400, { error: "Invalid permissionMode" });
              return;
            }
            permissionMode = body.permissionMode as PermissionMode;
            if (
              permissionMode === "full-access" &&
              this.rejectFullAccessIfDisabled(res, authed, `POST /api/plans/${approvalId}/resolve`)
            ) {
              return;
            }
          }
          const lockKey = `plan:${approvalId}`;
          if (this.inFlightApprovals.has(lockKey)) {
            sendJson(res, 409, { error: "Plan approval is already being processed" });
            return;
          }
          this.inFlightApprovals.add(lockKey);
          try {
            const resolved = await this.delegate.resolvePlan({
              approvalId,
              decision,
              permissionMode,
            });
            this.delegate.onAudit?.(
              "lan.plan_resolve",
              `Remote device "${authed.label}" ${decision} plan ${approvalId}`,
              { deviceId: authed.id, approvalId, decision, permissionMode },
              "info",
            );
            sendJson(res, 200, { ok: true, plan: resolved });
          } finally {
            this.inFlightApprovals.delete(lockKey);
          }
          return;
        }

        // --- Remote Interactive Terminal Endpoints ---
        if (method === "GET" && pathname === "/api/terminals") {
          if (!this.delegate.listTerminals) {
            sendJson(res, 501, { error: "Interactive terminal endpoint is not configured" });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            terminals: this.delegate.listTerminals(),
            allowWrite: this.isRemoteFullAccessAllowed(),
          });
          return;
        }

        if (method === "POST" && pathname === "/api/terminals") {
          if (!this.delegate.createTerminal) {
            sendJson(res, 501, { error: "Interactive terminal endpoint is not configured" });
            return;
          }
          if (this.rejectFullAccessIfDisabled(res, authed, "POST /api/terminals")) {
            return;
          }
          const body = await readJsonBody(req);
          const explicitCwd =
            typeof body.cwd === "string" && body.cwd.trim() ? body.cwd.trim() : undefined;
          const title =
            typeof body.title === "string" && body.title.trim()
              ? body.title.trim().slice(0, 120)
              : null;
          let projectId =
            typeof body.projectId === "string" && body.projectId.trim()
              ? body.projectId.trim()
              : null;
          const sessionId =
            typeof body.sessionId === "string" && body.sessionId.trim()
              ? body.sessionId.trim()
              : null;

          let candidateCwd = explicitCwd;
          if (!candidateCwd && sessionId) {
            const tr = await this.delegate.getSessionTranscript(sessionId).catch(() => null);
            let matchedSession =
              tr?.session && tr.session.id === sessionId ? tr.session : null;
            if (!matchedSession) {
              const allSessions = await this.delegate
                .listSessions({ includeArchived: true })
                .catch(() => []);
              matchedSession = allSessions.find((s) => s.id === sessionId) ?? null;
            }
            if (matchedSession) {
              if (!projectId && matchedSession.projectId) {
                projectId = matchedSession.projectId;
              }
              if (matchedSession.worktreePath?.trim()) {
                candidateCwd = matchedSession.worktreePath.trim();
              } else if (matchedSession.projectId && this.delegate.listProjects) {
                const projects = await this.delegate.listProjects().catch(() => []);
                const proj = projects.find((p) => p.id === matchedSession.projectId);
                if (proj?.rootPath?.trim()) {
                  candidateCwd = proj.rootPath.trim();
                }
              }
            }
          } else if (!candidateCwd && projectId && this.delegate.listProjects) {
            const projects = await this.delegate.listProjects().catch(() => []);
            const proj = projects.find((p) => p.id === projectId);
            if (proj?.rootPath?.trim()) {
              candidateCwd = proj.rootPath.trim();
            }
          }

          let safeCwd: string | undefined;
          if (candidateCwd) {
            // biome-ignore lint/suspicious/noControlCharactersInRegex: reject ASCII control characters in terminal cwd
            if (/[\x00-\x1f\x7f]/.test(candidateCwd) || /^(\\\\|\/\/)/.test(candidateCwd)) {
              sendJson(res, 400, {
                error: "Invalid terminal cwd: UNC paths and control characters are not allowed",
              });
              return;
            }
            const resolved = path.resolve(candidateCwd);
            let isDir = false;
            try {
              isDir = fs.statSync(resolved).isDirectory();
            } catch {
              isDir = false;
            }
            if (!isDir) {
              sendJson(res, 400, { error: "Invalid terminal cwd: directory does not exist" });
              return;
            }
            safeCwd = resolved;
          }
          const hasMeta = title !== null || projectId !== null || sessionId !== null;
          const created = this.delegate.createTerminal(
            hasMeta ? { cwd: safeCwd ?? null, title, projectId, sessionId } : safeCwd,
          );
          this.delegate.onAudit?.(
            "lan.terminal_create",
            `Remote device "${authed.label}" opened terminal ${created.id}`,
            {
              deviceId: authed.id,
              terminalId: created.id,
              cwd: created.cwd,
              ...(sessionId ? { sessionId } : {}),
              ...(projectId ? { projectId } : {}),
            },
            "warn",
          );
          sendJson(res, 201, { ok: true, terminal: created });
          return;
        }

        const termOutputMatch = pathname.match(/^\/api\/terminals\/([^/]+)\/output$/);
        if (method === "GET" && termOutputMatch?.[1]) {
          const readBuffer = this.delegate.getTerminalBuffer ?? this.delegate.getTerminalOutput;
          if (!readBuffer) {
            sendJson(res, 501, { error: "Interactive terminal endpoint is not configured" });
            return;
          }
          const termId = safeDecodePathParam(termOutputMatch[1]);
          const rawSinceSeq = url.searchParams.get("sinceSeq");
          let sinceSeq: number | null = null;
          if (rawSinceSeq !== null) {
            const trimmedSeq = rawSinceSeq.trim();
            if (/^\d+$/.test(trimmedSeq)) {
              const parsedSeq = Number.parseInt(trimmedSeq, 10);
              if (Number.isSafeInteger(parsedSeq) && parsedSeq >= 0) {
                sinceSeq = parsedSeq;
              }
            }
          }
          const out = readBuffer(termId, { sinceSeq });
          if (!out.ok) {
            sendJson(res, 404, { error: "Terminal not found" });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            id: termId,
            output: out.buffer,
            delta: out.delta ?? out.buffer,
            reset: out.reset ?? true,
            seq: out.seq ?? 0,
            running: out.running,
            exitCode: out.exitCode ?? null,
            cwd: out.cwd ?? null,
            detectedPorts: out.detectedPorts ?? [],
          });
          return;
        }

        const termWriteMatch = pathname.match(/^\/api\/terminals\/([^/]+)\/write$/);
        if (method === "POST" && termWriteMatch?.[1]) {
          if (
            !this.delegate.writeTerminal &&
            !this.delegate.writeRawTerminal &&
            !this.delegate.renameTerminal
          ) {
            sendJson(res, 501, { error: "Interactive terminal endpoint is not configured" });
            return;
          }
          if (this.rejectFullAccessIfDisabled(res, authed, `POST ${pathname}`)) {
            return;
          }
          const termId = safeDecodePathParam(termWriteMatch[1]);
          const body = await readJsonBody(req);
          const hasTitle = typeof body.title === "string";
          const hasAction =
            body.interrupt === true ||
            body.clear === true ||
            (typeof body.data === "string" && body.data.length > 0);
          if (hasTitle) {
            const trimmedTitle = (body.title as string).slice(0, 120);
            const renamed = this.delegate.renameTerminal?.(termId, trimmedTitle) ?? { ok: false };
            if (!hasAction) {
              if (!renamed.ok) {
                sendJson(res, 404, { error: "Terminal not found" });
                return;
              }
              this.delegate.onAudit?.(
                "lan.terminal_rename",
                `Remote device "${authed.label}" renamed terminal ${termId}`,
                { deviceId: authed.id, terminalId: termId, title: trimmedTitle.trim() || null },
                "info",
              );
              sendJson(res, 200, { ok: true });
              return;
            }
          }
          if (body.interrupt === true) {
            const ok = this.delegate.interruptTerminal?.(termId)?.ok ?? false;
            if (ok) {
              this.delegate.onAudit?.(
                "lan.terminal_interrupt",
                `Remote device "${authed.label}" sent Ctrl+C to terminal ${termId}`,
                { deviceId: authed.id, terminalId: termId },
                "warn",
              );
            }
            sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: "Terminal not running" });
            return;
          }
          if (body.clear === true) {
            this.delegate.clearTerminalBuffer?.(termId);
            this.delegate.onAudit?.(
              "lan.terminal_clear",
              `Remote device "${authed.label}" cleared terminal ${termId} buffer`,
              { deviceId: authed.id, terminalId: termId },
              "info",
            );
            sendJson(res, 200, { ok: true });
            return;
          }
          const data = typeof body.data === "string" ? body.data : "";
          if (!data || data.length > 4096) {
            sendJson(res, 400, { error: "Invalid terminal input (1..4096 chars required)" });
            return;
          }
          const isRaw = body.raw === true;
          let result: { ok: boolean; error?: string } | undefined;
          if (isRaw) {
            if (this.delegate.writeRawTerminal) {
              result = this.delegate.writeRawTerminal(termId, data);
            } else if (this.delegate.writeTerminal) {
              result = this.delegate.writeTerminal(termId, data, { raw: true });
            }
          } else if (this.delegate.writeTerminal) {
            result = this.delegate.writeTerminal(termId, data);
          }
          if (!result) {
            sendJson(res, 501, { error: "Interactive terminal write is not configured" });
            return;
          }
          if (!result.ok) {
            sendJson(res, 400, { error: result.error || "Failed to write terminal" });
            return;
          }
          this.delegate.onAudit?.(
            "lan.terminal_write",
            `Remote device "${authed.label}" sent ${isRaw ? "raw input" : "command"} to terminal ${termId}`,
            {
              deviceId: authed.id,
              terminalId: termId,
              raw: isRaw,
              preview: data.slice(0, 120),
            },
            "warn",
          );
          sendJson(res, 200, { ok: true });
          return;
        }

        const termDeleteMatch = pathname.match(/^\/api\/terminals\/([^/]+)$/);
        if (method === "DELETE" && termDeleteMatch?.[1]) {
          if (!this.delegate.closeTerminal) {
            sendJson(res, 501, { error: "Interactive terminal endpoint is not configured" });
            return;
          }
          if (this.rejectFullAccessIfDisabled(res, authed, `DELETE ${pathname}`)) {
            return;
          }
          const termId = safeDecodePathParam(termDeleteMatch[1]);
          this.delegate.closeTerminal(termId);
          sendJson(res, 200, { ok: true });
          return;
        }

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
