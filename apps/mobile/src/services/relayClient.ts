import { getMobileBridge } from "./nativeBridge.ts";

export interface RelayAccountSession {
  relayUrl: string;
  username: string;
  token: string;
}

export interface RelayRemoteHost {
  hostId: string;
  name: string;
  platform: string;
  desktopVersion: string;
  online: boolean;
  connectedAt: number | null;
  lastSeenAt: number;
  proxyBaseUrl: string;
  e2eePublicKey?: string | null;
}

export function normalizeRelayBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("请填写云端中继服务器地址");
  }
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`无效的中继服务器地址：${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("中继服务器地址必须为 http:// 或 https://");
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

async function relayFetchJson<T>(
  url: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE" | "PUT" | "HEAD";
    token?: string;
    body?: unknown;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-AGY-Remote": "1",
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  let bodyText: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    bodyText = JSON.stringify(options.body);
  }

  const res = await getMobileBridge().fetch({
    url,
    method: options.method ?? "GET",
    headers,
    body: bodyText,
    timeoutMs: 15_000,
  });

  let parsed: Record<string, unknown> = {};
  if (res.body?.trim()) {
    try {
      parsed = JSON.parse(res.body) as Record<string, unknown>;
    } catch {
      // ignore non-json
    }
  }

  if (res.status < 200 || res.status >= 300) {
    const errMsg =
      typeof parsed.error === "string" && parsed.error
        ? parsed.error
        : `请求失败（HTTP ${res.status}）`;
    throw new Error(errMsg);
  }

  return parsed as T;
}

export async function loginRelayAccount(input: {
  relayUrl: string;
  username: string;
  password: string;
  register?: boolean;
}): Promise<RelayAccountSession> {
  const relayUrl = normalizeRelayBaseUrl(input.relayUrl);
  const username = input.username.trim();
  const password = input.password;
  if (!username || !password) {
    throw new Error("请输入用户名和密码");
  }
  const path = input.register ? "/relay/auth/register" : "/relay/auth/login";
  const data = await relayFetchJson<{
    token?: string;
    user?: { username?: string };
  }>(`${relayUrl}${path}`, {
    method: "POST",
    body: { username, password },
  });

  if (!data.token) {
    throw new Error("中继服务器未返回登录凭证");
  }
  return {
    relayUrl,
    username: data.user?.username || username,
    token: data.token,
  };
}

export async function fetchRelayHosts(
  relayUrl: string,
  token: string,
): Promise<RelayRemoteHost[]> {
  const cleanUrl = normalizeRelayBaseUrl(relayUrl);
  const data = await relayFetchJson<{ hosts?: RelayRemoteHost[] }>(`${cleanUrl}/relay/hosts`, {
    method: "GET",
    token,
  });
  return Array.isArray(data.hosts) ? data.hosts : [];
}

export async function deleteRelayHost(
  relayUrl: string,
  token: string,
  hostId: string,
): Promise<void> {
  const cleanUrl = normalizeRelayBaseUrl(relayUrl);
  await relayFetchJson<{ ok?: boolean }>(
    `${cleanUrl}/relay/hosts/${encodeURIComponent(hostId)}`,
    {
      method: "DELETE",
      token,
    },
  );
}
