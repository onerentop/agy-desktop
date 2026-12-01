import type { RemotePushConfig } from "@agy-desktop/shared";

export const DEFAULT_REMOTE_PUSH_CONFIG: RemotePushConfig = {
  barkEnabled: false,
  barkUrl: "",
  onApproval: true,
  onComplete: true,
  onError: true,
  onlyWhenOffline: false,
};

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
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error("Bark 推送地址不能包含空白或控制字符");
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
  private readonly dedupMap = new Map<string, number>();

  constructor(options?: { fetchImpl?: typeof fetch }) {
    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch;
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
    if (!config.barkEnabled || !config.barkUrl.trim()) {
      return { ok: false, skipped: true };
    }
    if (config.onlyWhenOffline && input.hasOnlineClients) {
      return { ok: true, skipped: true };
    }
    if (input.dedupKey && this.isDuplicate(input.dedupKey)) {
      return { ok: true, skipped: true };
    }

    let endpoint: string;
    try {
      endpoint = normalizeBarkEndpoint(config.barkUrl);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    return this.postBarkPayload(endpoint, {
      title: input.title.trim() || "AGY Remote",
      body: input.body.trim() || "桌面端有新的状态更新",
      group: "AGY Remote",
      level: input.level ?? "timeSensitive",
      url: buildMobileOpenDeepLink({ sessionId: input.sessionId, tab: input.tab }),
      isArchive: "1",
    });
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
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PUSH_REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify(payload),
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
