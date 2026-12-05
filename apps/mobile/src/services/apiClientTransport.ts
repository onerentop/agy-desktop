import {
  extractControlPlaneErrorMessage,
  normalizeServerBaseUrl,
  parseControlPlaneRpcResponse,
} from "@agy-desktop/client-runtime";
import {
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
} from "@agy-desktop/shared";
import type { MobileApiErrorCode } from "../types/mobile.ts";
import { getMobileBridge, type MobileBridge } from "./nativeBridge.ts";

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

export function deriveMobileDeviceName(bridge: MobileBridge): string {
  const ua =
    typeof globalThis.navigator?.userAgent === "string" ? globalThis.navigator.userAgent : "";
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

export function shouldAttachDeviceIdentityHeaders(
  bridge: MobileBridge,
  targetUrl: string,
): boolean {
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

export function classifyHttpStatus(status: number): MobileApiErrorCode {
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

export function parseJsonSafe(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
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

export class MobileApiTransportBase {
  readonly baseUrl: string;
  protected token: string | null;
  protected readonly bridge: MobileBridge;
  protected readonly defaultTimeoutMs: number;
  protected readonly e2eeHostPublicKey: string | null;
  protected readonly relayHostId: string | null;
  private e2eeContextPromise: Promise<ActiveE2eeContext | null> | null = null;

  constructor(options: MobileApiClientOptions) {
    this.baseUrl = normalizeServerBaseUrl(options.baseUrl, { allowEmpty: false });
    this.token = options.token?.trim() || null;
    this.bridge = options.bridge ?? getMobileBridge();
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 15_000;
    this.e2eeHostPublicKey =
      options.e2eeHostPublicKey && isValidE2eePublicKey(options.e2eeHostPublicKey)
        ? options.e2eeHostPublicKey.trim()
        : null;
    this.relayHostId = options.relayHostId?.trim() || extractRelayHostIdFromBaseUrl(this.baseUrl);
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

  protected async request<T>(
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
      "X-AGY-Requested-With": "1",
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
        message: extractControlPlaneErrorMessage(parsed, defaultMsg),
        status: res.status,
        code,
        retryAfterSec,
        details: parsed,
      });
    }

    return parsed as T;
  }

  protected isRpcFallbackableError(err: unknown): boolean {
    if (!(err instanceof MobileApiError)) return false;
    if (err.status === 404 || err.status === 501 || err.status === 503) {
      return true;
    }
    if (err.status === 403 && err.details && typeof err.details === "object") {
      const errorObj = (err.details as { error?: unknown }).error;
      if (
        errorObj &&
        typeof errorObj === "object" &&
        (errorObj as { code?: unknown }).code === "REMOTE_READ_ONLY"
      ) {
        return true;
      }
    }
    return false;
  }

  protected async requestRpcWithRestFallback<TRpc, TOut>(
    method: string,
    args: unknown[],
    adapt: (rpcResult: TRpc) => TOut,
    fallbackRest: () => Promise<TOut>,
    options?: { timeoutMs?: number },
  ): Promise<TOut> {
    try {
      const rpcRes = await this.callRpc<TRpc>(method, args, options);
      return adapt(rpcRes);
    } catch (err) {
      if (this.isRpcFallbackableError(err)) {
        return await fallbackRest();
      }
      throw err;
    }
  }

  async callRpc<TResult = unknown>(
    method: string,
    args: unknown[] = [],
    options?: { timeoutMs?: number },
  ): Promise<TResult> {
    const trimmedMethod = method.trim();
    if (!trimmedMethod) {
      throw new MobileApiError({
        message: "RPC method required",
        status: 400,
        code: "bad_request",
      });
    }
    const res = await this.request<unknown>("POST", "/api/rpc", {
      body: { method: trimmedMethod, args },
      ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    });
    const parsedRpc = parseControlPlaneRpcResponse<TResult>({
      status: 200,
      httpOk: true,
      parsed: res,
      fallbackErrorMessage: `RPC call "${trimmedMethod}" failed`,
      requireEnvelope: true,
    });
    if (parsedRpc.ok) {
      return parsedRpc.result;
    }
    throw new MobileApiError({
      message: parsedRpc.message,
      status: parsedRpc.status,
      code: classifyHttpStatus(parsedRpc.status),
      details: res,
    });
  }

  async listRpcMethods(): Promise<{ methods: string[]; allowRemoteFullAccess: boolean }> {
    const res = await this.request<{ methods?: unknown; allowRemoteFullAccess?: unknown }>(
      "GET",
      "/api/rpc/methods",
    );
    return {
      methods: Array.isArray(res?.methods)
        ? res.methods.filter((m): m is string => typeof m === "string")
        : [],
      allowRemoteFullAccess: Boolean(res?.allowRemoteFullAccess),
    };
  }
}
