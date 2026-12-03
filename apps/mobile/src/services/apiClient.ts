import {
  type BackgroundTaskSummary,
  decryptE2eeJson,
  deriveE2eeSharedKey,
  type E2eeCryptoKey,
  type E2eeKeyPairSerialized,
  type E2eeRpcRequestPayload,
  type E2eeRpcResponsePayload,
  encryptE2eeJson,
  generateE2eeKeyPair,
  isE2eeCryptoAvailable,
  isE2eeEnvelope,
  isValidE2eePublicKey,
  type PlanApproval,
  type Project,
  type QueuedPromptItem,
  type QuotaStatus,
  type RemotePushConfig,
  type ReviewSnapshot,
  type RollbackResult,
  type Session,
  type SessionTodo,
  type WorktreeProbeResult,
} from "@agy-desktop/shared";
import type {
  ApprovalsSnapshot,
  BgOutputResponse,
  CreateRemoteTerminalInput,
  CreateSessionPayload,
  DirectBootstrapResponse,
  GitCommitResponse,
  MobileApiErrorCode,
  MobileComputerStatusResponse,
  MobileComputerUsePolicyState,
  ModelsResponse,
  PairResponse,
  PreviewContentResponse,
  RemotePreviewTarget,
  RemoteSkillSummary,
  RemoteStatusResponse,
  RemoteTerminalOutputResponse,
  RemoteTerminalSummary,
  ResolvePlanPayload,
  RespondAskPayload,
  RespondPermissionPayload,
  SendPromptResponse,
  SessionDiffResponse,
  SessionFileReadResponse,
  SessionFileSearchResponse,
  SessionFileTreeResponse,
  SessionImageReadResponse,
  SessionTranscriptResponse,
  SseTicketResponse,
  SteerPromptResponse,
  TranslateThoughtResponse,
  UpdateOrchestratorSettingsPayload,
  UpdateOrchestratorSettingsResponse,
  UpdateSessionPayload,
  UploadedAttachmentResult,
  VisualRenderContentResponse,
  VoiceTranscribeResponse,
} from "../types/mobile.ts";
import { getMobileBridge, type MobileBridge } from "./nativeBridge.ts";
import { normalizeBaseUrl } from "./pairLinkParser.ts";

const MOBILE_DEVICE_ID_STORAGE_KEY = "agy.mobile.device_id.v1";
const MOBILE_E2EE_KEYPAIR_STORAGE_KEY = "agy.mobile.e2ee.keypair.v1";
let fallbackMobileDeviceId: string | null = null;
let cachedMobileE2eeKeyPair: E2eeKeyPairSerialized | null = null;
let mobileE2eeKeyPairPromise: Promise<E2eeKeyPairSerialized | null> | null = null;

export async function getOrCreateMobileE2eeKeyPair(): Promise<E2eeKeyPairSerialized | null> {
  if (!isE2eeCryptoAvailable()) return null;
  if (cachedMobileE2eeKeyPair) return cachedMobileE2eeKeyPair;
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      const raw = globalThis.localStorage.getItem(MOBILE_E2EE_KEYPAIR_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<E2eeKeyPairSerialized>;
        if (
          typeof parsed.publicKey === "string" &&
          isValidE2eePublicKey(parsed.publicKey) &&
          typeof parsed.privateKey === "string" &&
          parsed.privateKey.length > 40
        ) {
          cachedMobileE2eeKeyPair = {
            publicKey: parsed.publicKey,
            privateKey: parsed.privateKey,
          };
          return cachedMobileE2eeKeyPair;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  if (!mobileE2eeKeyPairPromise) {
    mobileE2eeKeyPairPromise = (async () => {
      const generated = await generateE2eeKeyPair();
      cachedMobileE2eeKeyPair = generated;
      try {
        if (typeof globalThis.localStorage !== "undefined") {
          globalThis.localStorage.setItem(
            MOBILE_E2EE_KEYPAIR_STORAGE_KEY,
            JSON.stringify(generated),
          );
        }
      } catch {
        // ignore storage errors
      }
      return generated;
    })().finally(() => {
      mobileE2eeKeyPairPromise = null;
    });
  }
  return mobileE2eeKeyPairPromise;
}

export function extractRelayHostIdFromBaseUrl(baseUrl: string): string | null {
  try {
    const parsed = new URL(baseUrl);
    const match = /^\/t\/([^/]+)\/?$/.exec(parsed.pathname);
    return match?.[1] ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

function generateDeviceId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return `mob_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    }
  } catch {
    // ignore
  }
  const partA = Math.random().toString(16).slice(2, 10);
  const partB = Date.now().toString(16).slice(-8);
  return `mob_${partA}${partB}`;
}

export function getStableMobileDeviceId(): string {
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      const existing = globalThis.localStorage.getItem(MOBILE_DEVICE_ID_STORAGE_KEY)?.trim();
      if (existing && /^[a-zA-Z0-9._:-]{6,64}$/.test(existing)) {
        return existing;
      }
      const created = generateDeviceId();
      globalThis.localStorage.setItem(MOBILE_DEVICE_ID_STORAGE_KEY, created);
      return created;
    }
  } catch {
    // ignore storage restrictions
  }
  if (!fallbackMobileDeviceId) {
    fallbackMobileDeviceId = generateDeviceId();
  }
  return fallbackMobileDeviceId;
}

function deriveMobileDeviceName(bridge: MobileBridge): string {
  const ua = typeof globalThis.navigator?.userAgent === "string" ? globalThis.navigator.userAgent : "";
  if (bridge.platform === "ios") {
    return /ipad/i.test(ua) ? "AGY iPad" : "AGY iPhone";
  }
  if (bridge.platform === "android") {
    return "AGY Android";
  }
  if (/iphone/i.test(ua)) return "AGY iPhone";
  if (/ipad/i.test(ua)) return "AGY iPad";
  if (/android/i.test(ua)) return "AGY Android";
  return "AGY Mobile";
}

function shouldAttachDeviceIdentityHeaders(bridge: MobileBridge, targetUrl: string): boolean {
  if (bridge.mode === "native") return true;
  if (typeof globalThis.window === "undefined" || !globalThis.window.location?.origin) {
    return false;
  }
  try {
    const parsed = new URL(targetUrl, globalThis.window.location.href);
    return parsed.origin === globalThis.window.location.origin;
  } catch {
    return false;
  }
}

export class MobileApiError extends Error {
  readonly status: number;
  readonly code: MobileApiErrorCode;
  readonly retryAfterSec?: number;
  readonly details?: unknown;

  constructor(options: {
    message: string;
    status: number;
    code: MobileApiErrorCode;
    retryAfterSec?: number;
    details?: unknown;
  }) {
    super(options.message);
    this.name = "MobileApiError";
    this.status = options.status;
    this.code = options.code;
    this.retryAfterSec = options.retryAfterSec;
    this.details = options.details;
  }
}

function classifyHttpStatus(status: number): MobileApiErrorCode {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limited";
  if (status === 400) return "bad_request";
  if (status === 404) return "not_found";
  if (status === 501) return "not_implemented";
  if (status >= 500) return "server_error";
  return "unknown";
}

function parseJsonSafe(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

function extractErrorMessage(parsed: unknown, fallback: string): string {
  if (parsed && typeof parsed === "object" && "error" in parsed) {
    const val = (parsed as { error?: unknown }).error;
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return fallback;
}

export interface MobileApiClientOptions {
  baseUrl: string;
  token?: string | null;
  bridge?: MobileBridge;
  defaultTimeoutMs?: number;
  e2eeHostPublicKey?: string | null;
  relayHostId?: string | null;
}

export interface ActiveE2eeContext {
  hostId: string;
  clientPublicKey: string;
  sharedKey: E2eeCryptoKey;
}

export class MobileApiClient {
  readonly baseUrl: string;
  private token: string | null;
  private readonly bridge: MobileBridge;
  private readonly defaultTimeoutMs: number;
  private readonly e2eeHostPublicKey: string | null;
  private readonly relayHostId: string | null;
  private e2eeContextPromise: Promise<ActiveE2eeContext | null> | null = null;

  constructor(options: MobileApiClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.token = options.token?.trim() || null;
    this.bridge = options.bridge ?? getMobileBridge();
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 15_000;
    this.e2eeHostPublicKey =
      options.e2eeHostPublicKey && isValidE2eePublicKey(options.e2eeHostPublicKey)
        ? options.e2eeHostPublicKey.trim()
        : null;
    this.relayHostId =
      options.relayHostId?.trim() || extractRelayHostIdFromBaseUrl(this.baseUrl);
  }

  isE2eeEnabled(): boolean {
    return Boolean(this.e2eeHostPublicKey && this.relayHostId && isE2eeCryptoAvailable());
  }

  getE2eeHostPublicKey(): string | null {
    return this.e2eeHostPublicKey;
  }

  async getE2eeContext(): Promise<ActiveE2eeContext | null> {
    if (!this.isE2eeEnabled() || !this.e2eeHostPublicKey || !this.relayHostId) {
      return null;
    }
    if (!this.e2eeContextPromise) {
      const peerPub = this.e2eeHostPublicKey;
      const hostId = this.relayHostId;
      this.e2eeContextPromise = (async () => {
        const keyPair = await getOrCreateMobileE2eeKeyPair();
        if (!keyPair) return null;
        const sharedKey = await deriveE2eeSharedKey(keyPair.privateKey, peerPub, hostId);
        return {
          hostId,
          clientPublicKey: keyPair.publicKey,
          sharedKey,
        };
      })().catch(() => {
        this.e2eeContextPromise = null;
        return null;
      });
    }
    return this.e2eeContextPromise;
  }

  getToken(): string | null {
    return this.token;
  }

  setToken(token: string | null): void {
    this.token = token?.trim() || null;
  }

  private async request<T>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    options?: {
      body?: unknown;
      auth?: boolean;
      timeoutMs?: number;
      e2ee?: boolean;
    },
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const useAuth = options?.auth !== false;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-AGY-Remote": "1",
    };

    if (shouldAttachDeviceIdentityHeaders(this.bridge, url)) {
      headers["X-AGY-Device-Id"] = getStableMobileDeviceId();
      headers["X-AGY-Device-Name"] = deriveMobileDeviceName(this.bridge);
    }

    if (useAuth && this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    let serializedBody: string | undefined;
    if (options?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(options.body);
    }

    const e2eeCtx = options?.e2ee === false ? null : await this.getE2eeContext();
    let res: { status: number; headers: Record<string, string>; body: string };
    try {
      if (e2eeCtx) {
        const innerHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() !== "authorization") innerHeaders[k] = v;
        }
        const innerReq: E2eeRpcRequestPayload = {
          method,
          path,
          headers: innerHeaders,
          ...(serializedBody !== undefined ? { body: serializedBody, bodyEncoding: "utf8" } : {}),
        };
        const envelope = await encryptE2eeJson(
          e2eeCtx.sharedKey,
          e2eeCtx.clientPublicKey,
          innerReq,
          `req:${e2eeCtx.hostId}`,
        );
        const outerHeaders: Record<string, string> = {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-AGY-Remote": "1",
          "X-AGY-E2EE": "1",
          "X-AGY-Client-PubKey": e2eeCtx.clientPublicKey,
          ...(useAuth && this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        };
        const rawRes = await this.bridge.fetch({
          url: `${this.baseUrl}/api/e2ee/rpc`,
          method: "POST",
          headers: outerHeaders,
          body: JSON.stringify(envelope),
          timeoutMs: options?.timeoutMs ?? this.defaultTimeoutMs,
        });
        const maybeEnv = parseJsonSafe(rawRes.body);
        if (rawRes.status >= 200 && rawRes.status < 300 && isE2eeEnvelope(maybeEnv)) {
          const decrypted = await decryptE2eeJson<E2eeRpcResponsePayload>(
            e2eeCtx.sharedKey,
            maybeEnv,
            `res:${e2eeCtx.hostId}`,
          );
          res = {
            status: decrypted.status,
            headers: decrypted.headers ?? {},
            body: decrypted.body ?? "",
          };
        } else {
          res = rawRes;
        }
      } else {
        res = await this.bridge.fetch({
          url,
          method,
          headers,
          body: serializedBody,
          timeoutMs: options?.timeoutMs ?? this.defaultTimeoutMs,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = /timeout|timed out|abort/i.test(msg);
      throw new MobileApiError({
        message: msg || "无法连接到 AGY Desktop 主机",
        status: 0,
        code: isTimeout ? "timeout" : "network",
      });
    }

    const parsed = parseJsonSafe(res.body);

    if (res.status < 200 || res.status >= 300) {
      const code = classifyHttpStatus(res.status);
      const retryRaw = res.headers["retry-after"];
      const retryAfterSec =
        retryRaw && /^\d+$/.test(retryRaw.trim())
          ? Number.parseInt(retryRaw.trim(), 10)
          : undefined;
      const defaultMsg =
        code === "unauthorized"
          ? "认证已失效，请重新配对设备"
          : code === "forbidden"
            ? "请求被主机安全策略拒绝"
            : code === "conflict"
              ? "该操作正在处理中，请稍候刷新"
              : code === "rate_limited"
                ? `请求过于频繁${retryAfterSec ? `，请 ${retryAfterSec} 秒后重试` : ""}`
                : `请求失败 (HTTP ${res.status})`;

      throw new MobileApiError({
        message: extractErrorMessage(parsed, defaultMsg),
        status: res.status,
        code,
        retryAfterSec,
        details: parsed,
      });
    }

    return parsed as T;
  }

  async pair(code: string, label?: string): Promise<PairResponse> {
    const res = await this.request<PairResponse>("POST", "/api/pair", {
      auth: false,
      body: {
        code: code.trim(),
        ...(label?.trim() ? { label: label.trim() } : {}),
      },
    });
    if (res?.token) {
      this.token = res.token;
    }
    return res;
  }

  async logout(revoke = true): Promise<{ ok: true }> {
    return this.request<{ ok: true }>("POST", "/api/logout", {
      body: { revoke },
    });
  }

  async getStatus(): Promise<RemoteStatusResponse> {
    return this.request<RemoteStatusResponse>("GET", "/api/status");
  }

  async bootstrapDirectAccess(label?: string): Promise<DirectBootstrapResponse> {
    return this.request<DirectBootstrapResponse>("POST", "/api/direct-bootstrap", {
      body: label?.trim() ? { label: label.trim() } : {},
      timeoutMs: 6_000,
    });
  }

  async getPushSettings(): Promise<{ ok: boolean; push: RemotePushConfig }> {
    return this.request<{ ok: boolean; push: RemotePushConfig }>("GET", "/api/push-settings");
  }

  async updatePushSettings(
    patch: Partial<RemotePushConfig>,
  ): Promise<{ ok: boolean; push: RemotePushConfig }> {
    return this.request<{ ok: boolean; push: RemotePushConfig }>("PUT", "/api/push-settings", {
      body: patch,
    });
  }

  async testPushSettings(barkUrl?: string): Promise<{ ok: boolean; error?: string }> {
    return this.request<{ ok: boolean; error?: string }>("POST", "/api/push-settings/test", {
      body: barkUrl?.trim() ? { barkUrl: barkUrl.trim() } : {},
    });
  }

  async issueSseTicket(): Promise<SseTicketResponse> {
    return this.request<SseTicketResponse>("POST", "/api/events/ticket", {
      body: {},
      e2ee: false,
    });
  }

  async listProjects(): Promise<Project[]> {
    const res = await this.request<Project[]>("GET", "/api/projects");
    return Array.isArray(res) ? res : [];
  }

  async listModels(): Promise<ModelsResponse> {
    const res = await this.request<ModelsResponse>("GET", "/api/models");
    return {
      models: Array.isArray(res?.models) ? res.models : [],
      defaultModelId: res?.defaultModelId ?? null,
      defaultThoughtLevel: res?.defaultThoughtLevel ?? null,
      ...(res?.orchestratorSettings ? { orchestratorSettings: res.orchestratorSettings } : {}),
      ...(res?.sessionOrchestratorOverrides &&
      typeof res.sessionOrchestratorOverrides === "object"
        ? { sessionOrchestratorOverrides: res.sessionOrchestratorOverrides }
        : {}),
      ...(Array.isArray(res?.cliModelLabels) ? { cliModelLabels: res.cliModelLabels } : {}),
    };
  }

  async updateOrchestratorSettings(
    payload: UpdateOrchestratorSettingsPayload,
  ): Promise<UpdateOrchestratorSettingsResponse> {
    return this.request<UpdateOrchestratorSettingsResponse>("PATCH", "/api/models/orchestrator", {
      body: payload,
    });
  }

  async listSessions(includeArchived = false): Promise<Session[]> {
    const query = includeArchived ? "?includeArchived=1" : "";
    const res = await this.request<Session[]>("GET", `/api/sessions${query}`);
    return Array.isArray(res) ? res : [];
  }

  async createSession(input: CreateSessionPayload): Promise<Session> {
    return this.request<Session>("POST", "/api/sessions", {
      body: input,
    });
  }

  async updateSession(sessionId: string, patch: UpdateSessionPayload): Promise<Session> {
    return this.request<Session>("PATCH", `/api/sessions/${encodeURIComponent(sessionId)}`, {
      body: patch,
    });
  }

  async deleteSession(sessionId: string): Promise<{ ok: true; id: string }> {
    return this.request<{ ok: true; id: string }>(
      "DELETE",
      `/api/sessions/${encodeURIComponent(sessionId)}`,
    );
  }

  async forkSession(sessionId: string, title?: string): Promise<Session> {
    return this.request<Session>("POST", `/api/sessions/${encodeURIComponent(sessionId)}/fork`, {
      body: title?.trim() ? { title: title.trim() } : {},
    });
  }

  async getTranscript(sessionId: string): Promise<SessionTranscriptResponse> {
    const res = await this.request<SessionTranscriptResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/transcript`,
    );
    return {
      session: res?.session ?? null,
      blocks: Array.isArray(res?.blocks) ? res.blocks : [],
      pendingPermissions: Array.isArray(res?.pendingPermissions) ? res.pendingPermissions : [],
      pendingAsks: Array.isArray(res?.pendingAsks) ? res.pendingAsks : [],
      pendingPlans: Array.isArray(res?.pendingPlans) ? res.pendingPlans : [],
      plans: Array.isArray(res?.plans)
        ? res.plans
        : Array.isArray(res?.pendingPlans)
          ? res.pendingPlans
          : [],
      queuedPrompts: Array.isArray(res?.queuedPrompts) ? res.queuedPrompts : [],
      todos: Array.isArray(res?.todos) ? res.todos : [],
      isRunning: Boolean(res?.isRunning),
    };
  }

  async getDiff(sessionId: string): Promise<SessionDiffResponse> {
    const res = await this.request<SessionDiffResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/diff`,
      { timeoutMs: 20_000 },
    );
    return {
      status: res?.status ?? { isGitRepo: false, branch: null, dirtyCount: 0 },
      entries: Array.isArray(res?.entries) ? res.entries : [],
      projectPath: res?.projectPath ?? null,
    };
  }

  async sendPrompt(
    sessionId: string,
    text: string,
    attachmentIds?: string[],
  ): Promise<SendPromptResponse> {
    return this.request<SendPromptResponse>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/prompt`,
      {
        body: {
          text,
          ...(attachmentIds && attachmentIds.length > 0 ? { attachmentIds } : {}),
        },
      },
    );
  }

  async uploadAttachment(input: {
    name: string;
    mimeType: string;
    dataBase64: string;
    type: "image" | "file";
  }): Promise<UploadedAttachmentResult> {
    return this.request<UploadedAttachmentResult>("POST", "/api/attachments/upload", {
      body: input,
      timeoutMs: 30_000,
    });
  }

  async getQuota(force = false): Promise<QuotaStatus> {
    return this.request<QuotaStatus>("GET", force ? "/api/quota?force=1" : "/api/quota", {
      timeoutMs: 25_000,
    });
  }

  async cancelTurn(sessionId: string): Promise<{ ok: true }> {
    return this.request<{ ok: true }>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/cancel`,
      { body: {} },
    );
  }

  async listApprovals(): Promise<ApprovalsSnapshot> {
    const res = await this.request<ApprovalsSnapshot>("GET", "/api/approvals");
    return {
      permissions: Array.isArray(res?.permissions) ? res.permissions : [],
      asks: Array.isArray(res?.asks) ? res.asks : [],
      plans: Array.isArray(res?.plans) ? res.plans : [],
    };
  }

  async respondPermission(
    requestId: string,
    payload: RespondPermissionPayload,
  ): Promise<{ ok: true }> {
    return this.request<{ ok: true }>("POST", `/api/permissions/${encodeURIComponent(requestId)}`, {
      body: payload,
    });
  }

  async respondAsk(requestId: string, payload: RespondAskPayload): Promise<{ ok: true }> {
    return this.request<{ ok: true }>("POST", `/api/asks/${encodeURIComponent(requestId)}`, {
      body: payload,
    });
  }

  async resolvePlan(
    approvalId: string,
    payload: ResolvePlanPayload,
  ): Promise<{ ok: true; plan: PlanApproval }> {
    return this.request<{ ok: true; plan: PlanApproval }>(
      "POST",
      `/api/plans/${encodeURIComponent(approvalId)}/resolve`,
      { body: payload },
    );
  }

  async translateThought(text: string, targetLang = "zh-CN"): Promise<TranslateThoughtResponse> {
    const res = await this.request<TranslateThoughtResponse>("POST", "/api/thoughts/translate", {
      body: { text, targetLang },
      timeoutMs: 12_000,
    });
    return {
      text: typeof res?.text === "string" ? res.text : text,
      translated: Boolean(res?.translated),
    };
  }

  async transcribeVoice(input: {
    audioBase64: string;
    mimeType?: string;
    language?: string;
    prompt?: string;
  }): Promise<VoiceTranscribeResponse> {
    const res = await this.request<VoiceTranscribeResponse>("POST", "/api/voice/transcribe", {
      body: {
        audioBase64: input.audioBase64,
        mimeType: input.mimeType ?? "audio/wav",
        ...(input.language ? { language: input.language } : {}),
        ...(input.prompt ? { prompt: input.prompt } : {}),
      },
      timeoutMs: 45_000,
    });
    return {
      text: typeof res?.text === "string" ? res.text : "",
      provider: typeof res?.provider === "string" ? res.provider : undefined,
    };
  }

  async synthesizeVoice(input: {
    text: string;
    voice?: string;
    rate?: number;
  }): Promise<{
    ok: boolean;
    audioBase64?: string;
    mimeType?: string;
    voiceId?: string;
    error?: string;
  }> {
    const res = await this.request<{
      ok?: boolean;
      audioBase64?: string;
      mimeType?: string;
      voiceId?: string;
      error?: string;
    }>("POST", "/api/voice/synthesize", {
      body: {
        text: input.text,
        ...(input.voice ? { voice: input.voice } : {}),
        ...(typeof input.rate === "number" ? { rate: input.rate } : {}),
      },
      timeoutMs: 20_000,
    });
    return {
      ok: Boolean(res?.ok && typeof res?.audioBase64 === "string" && res.audioBase64.length > 0),
      audioBase64: typeof res?.audioBase64 === "string" ? res.audioBase64 : undefined,
      mimeType: typeof res?.mimeType === "string" ? res.mimeType : "audio/mpeg",
      voiceId: typeof res?.voiceId === "string" ? res.voiceId : undefined,
      error: typeof res?.error === "string" ? res.error : undefined,
    };
  }

  async pingLatency(): Promise<number> {
    const startedAt = Date.now();
    await this.request<RemoteStatusResponse>("GET", "/api/status", { timeoutMs: 5_000 });
    return Math.max(1, Date.now() - startedAt);
  }

  // #1 Prompt Queue & Mid-Turn Steer
  async getQueue(sessionId: string): Promise<QueuedPromptItem[]> {
    const res = await this.request<{ queue?: QueuedPromptItem[] }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/queue`,
    );
    return Array.isArray(res?.queue) ? res.queue : [];
  }

  async removeQueuedPrompt(sessionId: string, itemId: string): Promise<{ ok: true }> {
    return this.request<{ ok: true }>(
      "DELETE",
      `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(itemId)}`,
    );
  }

  async steerQueuedPrompt(sessionId: string, itemId: string): Promise<SteerPromptResponse> {
    return this.request<SteerPromptResponse>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(itemId)}/steer`,
      { body: {} },
    );
  }

  // #2 @File Search, Skills & /compact
  async searchSessionFiles(
    sessionId: string,
    query: string,
    limit = 20,
  ): Promise<SessionFileSearchResponse> {
    const qs = new URLSearchParams();
    if (query) qs.set("q", query);
    if (Number.isFinite(limit)) qs.set("limit", String(limit));
    const res = await this.request<SessionFileSearchResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/files/search?${qs.toString()}`,
    );
    return {
      projectPath: res?.projectPath ?? null,
      files: Array.isArray(res?.files) ? res.files : [],
    };
  }

  async listSessionSkills(sessionId: string): Promise<RemoteSkillSummary[]> {
    const res = await this.request<{ skills?: RemoteSkillSummary[] }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/skills`,
    );
    return Array.isArray(res?.skills) ? res.skills : [];
  }

  async compactSession(sessionId: string, focus?: string): Promise<{ ok: true }> {
    return this.request<{ ok: true }>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/compact`,
      {
        body: focus?.trim() ? { focus: focus.trim() } : {},
        timeoutMs: 60_000,
      },
    );
  }

  // #3 Per-Turn Snapshots & Rollback
  async listTurnSnapshots(sessionId: string): Promise<ReviewSnapshot[]> {
    const res = await this.request<{ snapshots?: ReviewSnapshot[] }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/snapshots`,
    );
    return Array.isArray(res?.snapshots) ? res.snapshots : [];
  }

  async rollbackTurnSnapshot(sessionId: string, turnId: string): Promise<RollbackResult> {
    const res = await this.request<RollbackResult>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/snapshots/${encodeURIComponent(turnId)}/rollback`,
      { body: {}, timeoutMs: 25_000 },
    );
    return {
      ok: Boolean(res?.ok),
      conflict: res?.conflict,
      reason: res?.reason,
      rolledBackPaths: Array.isArray(res?.rolledBackPaths) ? res.rolledBackPaths : [],
    };
  }

  // #4 Session Todos
  async listSessionTodos(sessionId: string): Promise<SessionTodo[]> {
    const res = await this.request<{ todos?: SessionTodo[] }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/todos`,
    );
    return Array.isArray(res?.todos) ? res.todos : [];
  }

  // #5 Read-only Workspace File Tree & File Preview
  async listSessionFileTree(
    sessionId: string,
    dir = "",
    depth = 2,
  ): Promise<SessionFileTreeResponse> {
    const qs = new URLSearchParams();
    if (dir) qs.set("dir", dir);
    if (Number.isFinite(depth)) qs.set("depth", String(depth));
    const res = await this.request<SessionFileTreeResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/files/tree?${qs.toString()}`,
    );
    return {
      projectPath: res?.projectPath ?? null,
      entries: Array.isArray(res?.entries) ? res.entries : [],
    };
  }

  async readSessionFile(sessionId: string, path: string): Promise<SessionFileReadResponse> {
    const qs = new URLSearchParams({ path });
    const res = await this.request<SessionFileReadResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/files/read?${qs.toString()}`,
      { timeoutMs: 20_000 },
    );
    return {
      path: typeof res?.path === "string" ? res.path : path,
      content: typeof res?.content === "string" ? res.content : "",
      truncated: Boolean(res?.truncated),
      ...(typeof res?.language === "string" ? { language: res.language } : {}),
    };
  }

  async readSessionImage(sessionId: string, path: string): Promise<SessionImageReadResponse> {
    const qs = new URLSearchParams({ path });
    const res = await this.request<SessionImageReadResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/images/read?${qs.toString()}`,
      { timeoutMs: 20_000 },
    );
    return {
      ok: Boolean(res?.ok),
      dataUrl: typeof res?.dataUrl === "string" ? res.dataUrl : "",
      mimeType: typeof res?.mimeType === "string" ? res.mimeType : "image/png",
      fileName: typeof res?.fileName === "string" ? res.fileName : path,
    };
  }

  // #6 Background Processes
  async listBgProcesses(sessionId: string, all = false): Promise<BackgroundTaskSummary[]> {
    const qs = all ? "?all=1" : "";
    const res = await this.request<{ processes?: BackgroundTaskSummary[] }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/bg${qs}`,
    );
    return Array.isArray(res?.processes) ? res.processes : [];
  }

  async getBgOutput(id: string): Promise<BgOutputResponse> {
    const res = await this.request<BgOutputResponse>(
      "GET",
      `/api/bg/${encodeURIComponent(id)}/output`,
    );
    return {
      id: typeof res?.id === "string" ? res.id : id,
      output: typeof res?.output === "string" ? res.output : "",
      truncated: Boolean(res?.truncated),
    };
  }

  async stopBgProcess(id: string): Promise<{ ok: true; id: string }> {
    return this.request<{ ok: true; id: string }>(
      "POST",
      `/api/bg/${encodeURIComponent(id)}/stop`,
      { body: {} },
    );
  }

  // #7 Git Worktree Probe & Lightweight Git Commit
  async probeProjectWorktree(projectId: string): Promise<WorktreeProbeResult> {
    return this.request<WorktreeProbeResult>(
      "GET",
      `/api/projects/${encodeURIComponent(projectId)}/worktree/probe`,
    );
  }

  async commitSessionGit(
    sessionId: string,
    message: string,
    relPaths?: string[],
  ): Promise<GitCommitResponse> {
    return this.request<GitCommitResponse>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/git/commit`,
      {
        body: {
          message,
          ...(relPaths && relPaths.length > 0 ? { relPaths } : {}),
        },
        timeoutMs: 25_000,
      },
    );
  }

  // #8 Local Dev Preview Targets & Controlled Proxy
  async listPreviewTargets(sessionId: string): Promise<RemotePreviewTarget[]> {
    const res = await this.request<{ targets?: RemotePreviewTarget[] }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/preview/targets`,
    );
    return Array.isArray(res?.targets) ? res.targets : [];
  }

  // Interactive Remote Terminal (#8)
  async listTerminals(): Promise<{ terminals: RemoteTerminalSummary[]; allowWrite: boolean }> {
    const res = await this.request<{
      terminals?: RemoteTerminalSummary[];
      allowWrite?: boolean;
    }>("GET", "/api/terminals");
    return {
      terminals: Array.isArray(res?.terminals) ? res.terminals : [],
      allowWrite: Boolean(res?.allowWrite),
    };
  }

  async createTerminal(input?: CreateRemoteTerminalInput): Promise<RemoteTerminalSummary> {
    const body: Record<string, string> = {};
    if (typeof input === "string") {
      if (input.trim()) body.cwd = input.trim();
    } else if (input && typeof input === "object") {
      if (typeof input.cwd === "string" && input.cwd.trim()) body.cwd = input.cwd.trim();
      if (typeof input.title === "string" && input.title.trim()) body.title = input.title.trim();
      if (typeof input.projectId === "string" && input.projectId.trim()) {
        body.projectId = input.projectId.trim();
      }
      if (typeof input.sessionId === "string" && input.sessionId.trim()) {
        body.sessionId = input.sessionId.trim();
      }
    }
    const res = await this.request<{ terminal: RemoteTerminalSummary }>("POST", "/api/terminals", {
      body,
    });
    return res.terminal;
  }

  async getTerminalOutput(
    id: string,
    options?: { sinceSeq?: number | null },
  ): Promise<RemoteTerminalOutputResponse> {
    const qs = new URLSearchParams();
    if (
      typeof options?.sinceSeq === "number" &&
      Number.isFinite(options.sinceSeq) &&
      options.sinceSeq >= 0
    ) {
      qs.set("sinceSeq", String(Math.floor(options.sinceSeq)));
    }
    const query = qs.toString();
    const suffix = query ? `?${query}` : "";
    return this.request<RemoteTerminalOutputResponse>(
      "GET",
      `/api/terminals/${encodeURIComponent(id)}/output${suffix}`,
    );
  }

  async writeTerminal(id: string, data: string, options?: { raw?: boolean }): Promise<void> {
    await this.request("POST", `/api/terminals/${encodeURIComponent(id)}/write`, {
      body: options?.raw ? { data, raw: true } : { data },
    });
  }

  async interruptTerminal(id: string): Promise<void> {
    await this.request("POST", `/api/terminals/${encodeURIComponent(id)}/write`, {
      body: { interrupt: true },
    });
  }

  async clearTerminalBuffer(id: string): Promise<void> {
    await this.request("POST", `/api/terminals/${encodeURIComponent(id)}/write`, {
      body: { clear: true },
    });
  }

  async closeTerminal(id: string): Promise<void> {
    await this.request("DELETE", `/api/terminals/${encodeURIComponent(id)}`);
  }

  buildPreviewProxyUrl(port: number, subPath = "/", ticket?: string): string {
    const normalizedSub = subPath.startsWith("/") ? subPath : `/${subPath}`;
    const base = `${this.baseUrl}/api/preview/proxy/${encodeURIComponent(String(port))}${normalizedSub}`;
    if (!ticket?.trim()) return base;
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}ticket=${encodeURIComponent(ticket.trim())}`;
  }

  async fetchPreviewHtml(port: number, subPath = "/"): Promise<PreviewContentResponse> {
    const url = this.buildPreviewProxyUrl(port, subPath);
    const headers: Record<string, string> = {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "X-AGY-Remote": "1",
    };
    if (shouldAttachDeviceIdentityHeaders(this.bridge, url)) {
      headers["X-AGY-Device-Id"] = getStableMobileDeviceId();
      headers["X-AGY-Device-Name"] = deriveMobileDeviceName(this.bridge);
    }
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    let res: { status: number; headers: Record<string, string>; body: string };
    try {
      res = await this.bridge.fetch({
        url,
        method: "GET",
        headers,
        timeoutMs: 15_000,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = /timeout|timed out|abort/i.test(msg);
      throw new MobileApiError({
        message: msg || "无法加载本地预览内容",
        status: 0,
        code: isTimeout ? "timeout" : "network",
      });
    }

    if (res.status < 200 || res.status >= 300) {
      const parsed = parseJsonSafe(res.body);
      throw new MobileApiError({
        message: extractErrorMessage(parsed, `预览加载失败 (HTTP ${res.status})`),
        status: res.status,
        code: classifyHttpStatus(res.status),
        details: parsed,
      });
    }

    return {
      status: res.status,
      contentType: res.headers["content-type"] ?? "text/html; charset=utf-8",
      body: res.body,
      url,
    };
  }

  async getVisualRender(visualId: string): Promise<VisualRenderContentResponse> {
    const res = await this.request<VisualRenderContentResponse>(
      "GET",
      `/api/visuals/${encodeURIComponent(visualId)}`,
      { timeoutMs: 15_000 },
    );
    const html = typeof res?.html === "string" ? res.html : "";
    return {
      ok: res?.ok !== false && html.length > 0,
      visualId: res?.visualId ?? visualId,
      html,
      ...(typeof res?.title === "string" ? { title: res.title } : {}),
      ...(typeof res?.height === "number" ? { height: res.height } : {}),
      ...(typeof res?.createdAt === "number" ? { createdAt: res.createdAt } : {}),
    };
  }

  async getComputerStatus(): Promise<MobileComputerStatusResponse> {
    return this.request<MobileComputerStatusResponse>("GET", "/api/computer/status");
  }

  async grantComputerLease(input?: {
    sessionId?: string | null;
    maxSteps?: number;
    ttlSeconds?: number;
  }): Promise<{ ok: boolean; policy: MobileComputerUsePolicyState }> {
    return this.request<{ ok: boolean; policy: MobileComputerUsePolicyState }>(
      "POST",
      "/api/computer/grant",
      { body: input ?? {} },
    );
  }

  async emergencyStopComputer(): Promise<{ ok: boolean; policy: MobileComputerUsePolicyState }> {
    return this.request<{ ok: boolean; policy: MobileComputerUsePolicyState }>(
      "POST",
      "/api/computer/emergency-stop",
      { body: {} },
    );
  }
}

export function createApiClient(options: MobileApiClientOptions): MobileApiClient {
  return new MobileApiClient(options);
}
