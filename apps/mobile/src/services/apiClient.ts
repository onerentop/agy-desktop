import type { PlanApproval, Project, QuotaStatus, Session } from "@agy-desktop/shared";
import type {
  ApprovalsSnapshot,
  CreateSessionPayload,
  MobileApiErrorCode,
  ModelsResponse,
  PairResponse,
  RemoteStatusResponse,
  ResolvePlanPayload,
  RespondAskPayload,
  RespondPermissionPayload,
  SendPromptResponse,
  SessionDiffResponse,
  SessionTranscriptResponse,
  SseTicketResponse,
  TranslateThoughtResponse,
  UpdateSessionPayload,
  UploadedAttachmentResult,
  VoiceTranscribeResponse,
} from "../types/mobile.ts";
import { getMobileBridge, type MobileBridge } from "./nativeBridge.ts";
import { normalizeBaseUrl } from "./pairLinkParser.ts";

const MOBILE_DEVICE_ID_STORAGE_KEY = "agy.mobile.device_id.v1";
let fallbackMobileDeviceId: string | null = null;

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
}

export class MobileApiClient {
  readonly baseUrl: string;
  private token: string | null;
  private readonly bridge: MobileBridge;
  private readonly defaultTimeoutMs: number;

  constructor(options: MobileApiClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.token = options.token?.trim() || null;
    this.bridge = options.bridge ?? getMobileBridge();
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 15_000;
  }

  getToken(): string | null {
    return this.token;
  }

  setToken(token: string | null): void {
    this.token = token?.trim() || null;
  }

  private async request<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    options?: {
      body?: unknown;
      auth?: boolean;
      timeoutMs?: number;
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

    let res: { status: number; headers: Record<string, string>; body: string };
    try {
      res = await this.bridge.fetch({
        url,
        method,
        headers,
        body: serializedBody,
        timeoutMs: options?.timeoutMs ?? this.defaultTimeoutMs,
      });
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

  async issueSseTicket(): Promise<SseTicketResponse> {
    return this.request<SseTicketResponse>("POST", "/api/events/ticket", {
      body: {},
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
    };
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

  async pingLatency(): Promise<number> {
    const startedAt = Date.now();
    await this.request<RemoteStatusResponse>("GET", "/api/status", { timeoutMs: 5_000 });
    return Math.max(1, Date.now() - startedAt);
  }
}

export function createApiClient(options: MobileApiClientOptions): MobileApiClient {
  return new MobileApiClient(options);
}
