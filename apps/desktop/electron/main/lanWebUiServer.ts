import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import type {
  AcpNormalizedEvent,
  AttachmentInput,
  LanPairedDevice,
  LanWebUiStatus,
  ModelOption,
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
  Project,
  QuotaStatus,
  ReviewStatusResult,
  Session,
  SessionMode,
  TailscaleStatus,
  TranscriptBlock,
  WorkingTreeDiffEntry,
} from "@agy-desktop/shared";
import { generateQrSvg } from "./qrCodeSvg.ts";
import {
  buildRemoteAccessEndpoints,
  CloudflareTunnelController,
  classifyNetworkAddresses,
  detectTailscaleInfo,
  listLanIpv4Addresses,
} from "./remoteNetwork.ts";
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

export interface LanWebUiDelegate {
  listSessions: (options?: { includeArchived?: boolean }) => Promise<Session[]>;
  getSessionTranscript: (sessionId: string) => Promise<{
    session: Session | null;
    blocks: TranscriptBlock[];
    pendingPermissions: PendingPermissionRequest[];
    pendingAsks: PendingAskRequest[];
    pendingPlans?: PlanApproval[];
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
  saveRemoteAttachment?: (input: {
    name: string;
    mimeType: string;
    bytes: Buffer;
    type: "image" | "file";
  }) => Promise<AttachmentInput>;
  getQuotaStatus?: (options?: { force?: boolean }) => Promise<QuotaStatus>;
  isRemoteFullAccessAllowed?: () => boolean;
}

export type LanWebUiServerOptions = LanWebUiDelegate & {
  devicesFilePath?: string;
  allowRemoteFullAccess?: boolean;
  tunnelController?: CloudflareTunnelController;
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
  private remoteAttachments = new Map<
    string,
    { deviceId: string; attachment: AttachmentInput; createdAt: number }
  >();
  private sseClients = new Map<ServerResponse, string>();
  private sseTickets = new Map<string, { deviceId: string; expiresAt: number }>();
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
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private lastError: string | null = null;
  private selectedQrUrl: string | null = null;
  private allowRemoteFullAccessFlag = false;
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
    this.tunnelController = options.tunnelController ?? new CloudflareTunnelController();
    this.loadPersistedDevices();
    this.refreshTailscaleFromInterfacesSync();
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
        this.writeSseChunk(res, ": ping\n\n");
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
    } else if (existedRelay) {
      this.delegate.onAudit?.(
        "lan.disconnect_relay_device",
        `Disconnected cloud relay client ${deviceId}`,
        { deviceId },
        "info",
      );
    }
    return this.getStatus();
  }

  revokeAll(): LanWebUiStatus {
    const lanCount = this.devices.size;
    const relayCount = this.relayDevices.size;
    const count = lanCount + relayCount;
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

  broadcastEvent(event: AcpNormalizedEvent): void {
    if (this.sseClients.size === 0) return;
    const payload = `event: agy\ndata: ${JSON.stringify(event)}\n\n`;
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
      device = this.relayBridgeDevice;
      isRelay = true;
    } else if (isLoopbackIp(remoteIp) && this.relayDevices.has(entry.deviceId)) {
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

  private resolveRelayClientDevice(req: IncomingMessage): StoredDevice {
    const now = Date.now();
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
      this.relayBridgeDevice.lastSeenAt = Date.now();
      this.relayBridgeDevice.lastIp = remoteIp;
      return req ? this.resolveRelayClientDevice(req) : this.relayBridgeDevice;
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

    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim() ?? "";
    if (cookieToken) {
      const dev = this.matchDeviceByToken(cookieToken, remoteIp, req);
      return dev ? { device: dev, authMethod: "cookie" } : null;
    }

    return null;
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
            capabilities: {
              projects: Boolean(this.delegate.listProjects),
              models: Boolean(this.delegate.listModels),
              createSession: Boolean(this.delegate.createSession),
              updateSession: Boolean(this.delegate.updateSession),
              deleteSession: Boolean(this.delegate.deleteSession),
              forkSession: Boolean(this.delegate.forkSession),
              diff: Boolean(this.delegate.getSessionDiff),
              plans: Boolean(this.delegate.resolvePlan),
              approvals: Boolean(this.delegate.getAllPendingApprovals),
              translateThought: Boolean(this.delegate.translateThought),
              voiceTranscribe: Boolean(this.delegate.transcribeVoice),
              attachments: Boolean(this.delegate.saveRemoteAttachment),
              quota: Boolean(this.delegate.getQuotaStatus),
            },
          });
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

        if (method === "GET" && pathname === "/api/models") {
          if (!this.delegate.listModels) {
            sendJson(res, 501, { error: "Models endpoint is not configured" });
            return;
          }
          const models = await this.delegate.listModels();
          sendJson(res, 200, models);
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
            this.remoteAttachments.delete(oldestKey);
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

          const created = await this.delegate.createSession({
            projectId,
            title,
            mode,
            permissionMode,
            modelId,
            thoughtLevel,
          });
          this.delegate.onAudit?.(
            "lan.session_create",
            `Remote device "${authed.label}" created session "${created.title}"`,
            { deviceId: authed.id, sessionId: created.id, mode, permissionMode },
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
          });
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

        sendJson(res, 404, { error: "API route not found" });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof HttpRequestError) {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  }
}
