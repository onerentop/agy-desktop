import crypto from "node:crypto";
import dns from "node:dns";
import net from "node:net";
import type { RemotePushConfig, RemotePushWebhookType } from "@agy-desktop/shared";
import { isBlockedIpAddress } from "./botGateway/webhookSecurity.ts";
import {
  assertSafeHttpsWebhookUrl,
  type PinnedHttpsWebhookTarget,
  postPinnedHttpsJson,
} from "./botGatewayService.ts";
import { proxyFetch } from "./networkProxy.ts";

export const DEFAULT_REMOTE_PUSH_CONFIG: RemotePushConfig = {
  barkEnabled: false,
  barkUrl: "",
  webhookEnabled: false,
  webhookUrl: "",
  webhookType: "generic",
  webhookSecret: "",
  ntfyEnabled: false,
  ntfyUrl: "",
  ntfyToken: "",
  privacySilentMode: false,
  onApproval: true,
  onComplete: true,
  onError: true,
  onlyWhenOffline: false,
};

/**
 * Signs a DingTalk custom robot webhook URL using HMAC-SHA256 (`timestamp + "\n" + secret`).
 */
export function buildSignedDingTalkUrl(
  rawUrl: string,
  secret: string,
  timestampMs = Date.now(),
): string {
  const parsed = new URL(rawUrl.trim());
  const trimmedSecret = secret.trim();
  if (!trimmedSecret) return parsed.toString();
  const stringToSign = `${timestampMs}\n${trimmedSecret}`;
  const sign = crypto
    .createHmac("sha256", trimmedSecret)
    .update(stringToSign, "utf8")
    .digest("base64");
  parsed.searchParams.set("timestamp", String(timestampMs));
  parsed.searchParams.set("sign", sign);
  return parsed.toString();
}

export function buildWebhookPushPayload(
  webhookType: RemotePushWebhookType,
  input: { title: string; body: string; deepLink: string; sessionId?: string | null },
): Record<string, unknown> {
  const title = input.title.trim() || "AGY Desktop";
  const body = input.body.trim() || "桌面端有新的状态更新";
  if (webhookType === "dingtalk") {
    return {
      msgtype: "markdown",
      markdown: {
        title,
        text: `### ${title}\n\n${body}\n\n[打开 AGY Remote](${input.deepLink})`,
      },
    };
  }
  if (webhookType === "wecom") {
    return {
      msgtype: "markdown",
      markdown: {
        content: `### ${title}\n> ${body.replace(/\n/g, "\n> ")}`,
      },
    };
  }
  return {
    source: "agy-desktop",
    title,
    body,
    deepLink: input.deepLink,
    sessionId: input.sessionId ?? null,
    timestamp: Date.now(),
  };
}

const PUSH_REQUEST_TIMEOUT_MS = 8_000;
const DEDUP_TTL_MS = 60_000;
const MAX_DEDUP_ENTRIES = 500;

export interface RemotePushNotificationInput {
  dedupKey?: string;
  title: string;
  body: string;
  sessionId?: string | null;
  tab?: "chat" | "approvals";
  level?: "timeSensitive" | "active";
  hasOnlineClients?: boolean;
}

export interface RemotePushSendResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

/**
 * Normalizes a Bark endpoint URL (official `https://api.day.app/<key>` or self-hosted).
 * Automatically strips common Chinese placeholder suffixes copied from the Bark app.
 */
export function normalizeBarkEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("请填写 Bark 推送地址");
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      throw new Error("Bark 推送地址不能包含空白或控制字符");
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Bark 推送地址格式无效，请输入完整 http(s):// 地址");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Bark 推送地址仅支持 http 或 https 协议");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Bark 推送地址不能包含内嵌凭据");
  }
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !bareHost ||
    bareHost === "localhost" ||
    bareHost.endsWith(".localhost") ||
    bareHost.endsWith(".local") ||
    (net.isIP(bareHost) !== 0 && isBlockedIpAddress(bareHost))
  ) {
    throw new Error("Bark 推送地址不允许指向本地或内网地址");
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length === 0) {
    throw new Error("Bark 推送地址缺少设备 Key 路径段");
  }

  const hostLower = parsed.hostname.toLowerCase();
  let keptSegments: string[];
  if (hostLower === "api.day.app" && segments.length > 1) {
    keptSegments = [segments[0]!];
  } else {
    const lastSeg = decodeURIComponent(segments[segments.length - 1] ?? "");
    const looksLikePlaceholder =
      segments.length > 1 && /[\u4e00-\u9fff]|推送内容|这里改成|your.?body|message/i.test(lastSeg);
    keptSegments = looksLikePlaceholder ? segments.slice(0, -1) : segments;
  }

  if (keptSegments.length === 0) {
    throw new Error("Bark 推送地址缺少设备 Key 路径段");
  }

  return `${parsed.origin}/${keptSegments.join("/")}`;
}

export function normalizeNtfyEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("请填写 ntfy 推送地址");
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      throw new Error("ntfy 推送地址不能包含空白或控制字符");
    }
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("ntfy 推送地址格式无效，请输入完整 http(s)://服务器/主题 地址");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("ntfy 推送地址仅支持 http 或 https 协议");
  }
  if (parsed.username || parsed.password) {
    throw new Error("ntfy 推送地址不能包含内嵌凭据，请使用 Token 字段");
  }
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !bareHost ||
    bareHost === "localhost" ||
    bareHost.endsWith(".localhost") ||
    bareHost.endsWith(".local") ||
    (net.isIP(bareHost) !== 0 && isBlockedIpAddress(bareHost))
  ) {
    throw new Error("ntfy 推送地址不允许指向本地或内网地址");
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length === 0) {
    throw new Error("ntfy 推送地址缺少主题（topic）路径段");
  }
  return `${parsed.origin}/${segments.join("/")}`;
}

export function resolveSilentPushContent(input: RemotePushNotificationInput): {
  title: string;
  body: string;
  deepLink: string;
  sessionId: string | null;
} {
  const isApproval =
    input.tab === "approvals" ||
    Boolean(input.dedupKey?.startsWith("perm:")) ||
    Boolean(input.dedupKey?.startsWith("ask:")) ||
    Boolean(input.dedupKey?.startsWith("plan:")) ||
    Boolean(input.dedupKey?.startsWith("computer_grant:"));
  const isError =
    Boolean(input.dedupKey?.startsWith("turn_err:")) || Boolean(input.dedupKey?.startsWith("err:"));

  const body = isApproval
    ? "有一个操作正在等待你批准"
    : isError
      ? "有一个会话执行遇到异常"
      : "有一个会话本轮已完成";

  return {
    title: "AGY Desktop",
    body,
    deepLink: buildMobileOpenDeepLink({ tab: isApproval ? "approvals" : "chat" }),
    sessionId: null,
  };
}

export function buildMobileOpenDeepLink(input: {
  sessionId?: string | null;
  tab?: "chat" | "approvals";
}): string {
  const tab = input.tab === "approvals" ? "approvals" : "chat";
  const params = new URLSearchParams();
  params.set("tab", tab);
  const sid = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
  if (sid) {
    params.set("sessionId", sid);
  }
  return `agy://open?${params.toString()}`;
}

export class RemotePushService {
  private readonly fetchImpl: typeof fetch;
  private readonly hasCustomFetch: boolean;
  private readonly validateWebhookUrl: (rawUrl: string) => Promise<unknown>;
  private readonly pinnedPostImpl: typeof postPinnedHttpsJson;
  private readonly dedupMap = new Map<string, number>();

  constructor(options?: {
    fetchImpl?: typeof fetch;
    validateWebhookUrl?: (rawUrl: string) => Promise<unknown>;
    pinnedPostImpl?: typeof postPinnedHttpsJson;
  }) {
    this.hasCustomFetch = Boolean(options?.fetchImpl);
    this.fetchImpl = options?.fetchImpl ?? proxyFetch;
    this.validateWebhookUrl = options?.validateWebhookUrl ?? assertSafeHttpsWebhookUrl;
    this.pinnedPostImpl = options?.pinnedPostImpl ?? postPinnedHttpsJson;
  }

  private isDuplicate(key: string): boolean {
    const now = Date.now();
    for (const [k, exp] of this.dedupMap.entries()) {
      if (exp <= now) this.dedupMap.delete(k);
    }
    const existing = this.dedupMap.get(key);
    if (existing && existing > now) {
      return true;
    }
    while (this.dedupMap.size >= MAX_DEDUP_ENTRIES) {
      const oldest = this.dedupMap.keys().next().value;
      if (oldest === undefined) break;
      this.dedupMap.delete(oldest);
    }
    this.dedupMap.set(key, now + DEDUP_TTL_MS);
    return false;
  }

  async sendNotification(
    config: RemotePushConfig,
    input: RemotePushNotificationInput,
  ): Promise<RemotePushSendResult> {
    const barkReady = Boolean(config.barkEnabled && config.barkUrl.trim());
    const webhookReady = Boolean(config.webhookEnabled && (config.webhookUrl ?? "").trim());
    const ntfyReady = Boolean(config.ntfyEnabled && (config.ntfyUrl ?? "").trim());
    if (!barkReady && !webhookReady && !ntfyReady) {
      return { ok: false, skipped: true };
    }
    if (config.onlyWhenOffline && input.hasOnlineClients) {
      return { ok: true, skipped: true };
    }
    if (input.dedupKey && this.isDuplicate(input.dedupKey)) {
      return { ok: true, skipped: true };
    }

    const silentContent = config.privacySilentMode ? resolveSilentPushContent(input) : null;
    const deepLink =
      silentContent?.deepLink ??
      buildMobileOpenDeepLink({ sessionId: input.sessionId, tab: input.tab });
    const title = silentContent?.title ?? (input.title.trim() || "AGY Remote");
    const body = silentContent?.body ?? (input.body.trim() || "桌面端有新的状态更新");
    const safeSessionId = silentContent ? null : (input.sessionId ?? null);
    const tasks: Array<Promise<RemotePushSendResult>> = [];

    if (barkReady) {
      try {
        const endpoint = normalizeBarkEndpoint(config.barkUrl);
        tasks.push(
          this.postBarkPayload(endpoint, {
            title,
            body,
            group: "AGY Remote",
            level: input.level ?? "timeSensitive",
            url: deepLink,
            isArchive: "1",
          }),
        );
      } catch (err) {
        tasks.push(
          Promise.resolve({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      }
    }

    if (webhookReady) {
      tasks.push(
        this.postWebhookNotification(
          {
            url: (config.webhookUrl ?? "").trim(),
            type: config.webhookType ?? "generic",
            secret: (config.webhookSecret ?? "").trim(),
          },
          { title, body, deepLink, sessionId: safeSessionId },
        ),
      );
    }

    if (ntfyReady) {
      tasks.push(
        this.postNtfyNotification(
          {
            url: (config.ntfyUrl ?? "").trim(),
            token: (config.ntfyToken ?? "").trim(),
          },
          { title, body, priority: input.level === "timeSensitive" ? "high" : "default" },
        ),
      );
    }

    const results = await Promise.all(tasks);
    const anyOk = results.some((r) => r.ok);
    const firstErr = results.find((r) => !r.ok && r.error)?.error;
    return anyOk ? { ok: true } : { ok: false, error: firstErr ?? "推送请求失败" };
  }

  async postWebhookNotification(
    target: { url: string; type: RemotePushWebhookType; secret?: string },
    input: { title: string; body: string; deepLink: string; sessionId?: string | null },
  ): Promise<RemotePushSendResult> {
    let parsed: URL;
    try {
      parsed = new URL(target.url.trim());
    } catch {
      return { ok: false, error: "Webhook 推送地址格式无效" };
    }
    let validatedTarget: unknown;
    try {
      validatedTarget = await this.validateWebhookUrl(parsed.toString());
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Webhook URL 被安全策略拦截",
      };
    }
    const finalUrl =
      target.type === "dingtalk" && target.secret?.trim()
        ? buildSignedDingTalkUrl(parsed.toString(), target.secret.trim())
        : parsed.toString();
    const payload = buildWebhookPushPayload(target.type, input);
    const payloadJson = JSON.stringify(payload);
    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
    };
    if (target.type === "generic" && target.secret?.trim()) {
      headers["X-AGY-Signature-256"] = `sha256=${crypto
        .createHmac("sha256", target.secret.trim())
        .update(payloadJson, "utf8")
        .digest("hex")}`;
    }

    const pinned =
      !this.hasCustomFetch &&
      validatedTarget &&
      typeof validatedTarget === "object" &&
      typeof (validatedTarget as PinnedHttpsWebhookTarget).address === "string" &&
      ((validatedTarget as PinnedHttpsWebhookTarget).family === 4 ||
        (validatedTarget as PinnedHttpsWebhookTarget).family === 6)
        ? ({
            url: new URL(finalUrl),
            address: (validatedTarget as PinnedHttpsWebhookTarget).address,
            family: (validatedTarget as PinnedHttpsWebhookTarget).family,
          } satisfies PinnedHttpsWebhookTarget)
        : null;

    if (pinned) {
      try {
        const res = await this.pinnedPostImpl(
          pinned,
          payloadJson,
          PUSH_REQUEST_TIMEOUT_MS,
          headers,
        );
        if (res.status < 200 || res.status >= 300) {
          return { ok: false, error: `Webhook HTTP ${res.status}` };
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PUSH_REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(finalUrl, {
        method: "POST",
        headers,
        body: payloadJson,
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) {
        return { ok: false, error: `Webhook HTTP ${response.status}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timer);
    }
  }

  async postNtfyNotification(
    target: { url: string; token?: string },
    input: { title: string; body: string; priority?: "high" | "default" },
  ): Promise<RemotePushSendResult> {
    let endpoint: string;
    try {
      endpoint = normalizeNtfyEndpoint(target.url);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (!this.hasCustomFetch) {
      try {
        const parsed = new URL(endpoint);
        const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
        if (net.isIP(bareHost) === 0) {
          const records = await dns.promises.lookup(bareHost, { all: true, verbatim: true });
          if (!records || records.length === 0) {
            return { ok: false, error: "ntfy 推送域名解析失败" };
          }
          for (const rec of records) {
            if (isBlockedIpAddress(rec.address)) {
              return { ok: false, error: "ntfy 推送地址解析到受限内网 IP，已拒绝请求" };
            }
          }
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }

    const headers: Record<string, string> = {
      "Content-Type": "text/plain; charset=utf-8",
      Title: input.title.replace(/[\r\n]+/g, " ").slice(0, 120),
      Priority: input.priority === "high" ? "4" : "3",
    };
    const token = target.token?.trim();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PUSH_REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers,
        body: input.body,
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) {
        return { ok: false, error: `ntfy HTTP ${response.status}` };
      }
      return { ok: true };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return { ok: false, error: "ntfy 推送请求超时（8s）" };
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timer);
    }
  }

  async sendNtfyTest(target: {
    url: string;
    token?: string;
    privacySilentMode?: boolean;
  }): Promise<{ ok: boolean; error?: string }> {
    const res = await this.postNtfyNotification(target, {
      title: "AGY Desktop",
      body: target.privacySilentMode
        ? "推送测试"
        : "ntfy 静默推送通道配置成功，审批与完成状态将安全送达。",
      priority: "default",
    });
    return res.ok ? { ok: true } : { ok: false, error: res.error ?? "ntfy 推送测试失败" };
  }

  async sendWebhookTest(target: {
    url: string;
    type: RemotePushWebhookType;
    secret?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const res = await this.postWebhookNotification(target, {
      title: "AGY Desktop 测试推送",
      body: "Webhook 多通道推送配置成功，审批与任务状态将实时送达。",
      deepLink: buildMobileOpenDeepLink({ tab: "chat" }),
    });
    return res.ok ? { ok: true } : { ok: false, error: res.error ?? "Webhook 推送测试失败" };
  }

  async sendTest(barkUrl: string): Promise<{ ok: boolean; error?: string }> {
    let endpoint: string;
    try {
      endpoint = normalizeBarkEndpoint(barkUrl);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    const res = await this.postBarkPayload(endpoint, {
      title: "AGY Remote 测试推送",
      body: "后台推送通道配置成功，点击此通知可直达自签 App。",
      group: "AGY Remote",
      level: "timeSensitive",
      url: buildMobileOpenDeepLink({ tab: "chat" }),
      isArchive: "1",
    });
    return res.ok ? { ok: true } : { ok: false, error: res.error ?? "推送请求失败" };
  }

  private async postBarkPayload(
    endpoint: string,
    payload: Record<string, string>,
  ): Promise<RemotePushSendResult> {
    if (!this.hasCustomFetch) {
      try {
        const parsed = new URL(endpoint);
        const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
        if (net.isIP(bareHost) === 0) {
          const records = await dns.promises.lookup(bareHost, { all: true, verbatim: true });
          if (!records || records.length === 0) {
            return { ok: false, error: "Bark 推送域名解析失败" };
          }
          for (const rec of records) {
            if (isBlockedIpAddress(rec.address)) {
              return { ok: false, error: "Bark 推送地址解析到受限内网 IP，已拒绝请求" };
            }
          }
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PUSH_REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: controller.signal,
      });

      const rawText = await response.text().catch(() => "");
      let parsedBody: { code?: number; message?: string } | null = null;
      if (rawText) {
        try {
          parsedBody = JSON.parse(rawText) as { code?: number; message?: string };
        } catch {
          parsedBody = null;
        }
      }

      if (!response.ok) {
        return {
          ok: false,
          error: parsedBody?.message || `HTTP ${response.status}`,
        };
      }
      if (parsedBody && typeof parsedBody.code === "number" && parsedBody.code !== 200) {
        return {
          ok: false,
          error: parsedBody.message || `Bark 返回错误码 ${parsedBody.code}`,
        };
      }
      return { ok: true };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return { ok: false, error: "Bark 推送请求超时（8s）" };
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timer);
    }
  }
}
