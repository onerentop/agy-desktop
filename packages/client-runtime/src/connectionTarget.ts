import { extractControlPlaneErrorMessage } from "./rpcHelpers.ts";

export const CONTROL_PLANE_TARGET_STORAGE_KEY = "agy.controlPlane.target.v1";

export type ControlPlaneTarget =
  | { mode: "local" }
  | { mode: "remote"; baseUrl: string; token: string; label?: string };

export interface PairRemoteServerResult {
  token: string;
  baseUrl: string;
  label?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface NormalizeServerBaseUrlOptions {
  allowEmpty?: boolean;
}

export interface ControlPlaneStorageOptions {
  storage?: StorageLike | null;
  storageKey?: string;
}

export interface PairWithRemoteServerOptions extends ControlPlaneStorageOptions {
  fetchImpl?: typeof fetch;
  persist?: boolean;
  currentOrigin?: string | null;
}

function resolveDefaultStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) {
    return override;
  }
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function normalizeServerBaseUrl(
  rawUrl: string,
  options?: NormalizeServerBaseUrlOptions,
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    if (options?.allowEmpty === false) {
      throw new Error("Server URL cannot be empty");
    }
    return "";
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const looksHttps =
      /\.trycloudflare\.com(?:\/|$)/i.test(candidate) || /:443(?:\/|$)/.test(candidate);
    candidate = `${looksHttps ? "https" : "http"}://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid server URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported server protocol: ${parsed.protocol}`);
  }
  if (!parsed.hostname) {
    throw new Error(`Invalid server URL: ${rawUrl}`);
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

export function detectBrowserSameOriginUrl(
  locationLike?: { protocol?: string; origin?: string } | null,
): string | null {
  const loc =
    locationLike !== undefined
      ? locationLike
      : typeof window !== "undefined"
        ? window.location
        : null;
  if (!loc || (loc.protocol !== "http:" && loc.protocol !== "https:")) {
    return null;
  }
  const origin = loc.origin?.trim();
  if (!origin || origin === "null") {
    return null;
  }
  try {
    return normalizeServerBaseUrl(origin, { allowEmpty: false });
  } catch {
    return null;
  }
}

export function isSameOriginUrl(baseUrl: string, currentOrigin?: string | null): boolean {
  if (!baseUrl) {
    return true;
  }
  const origin =
    currentOrigin !== undefined
      ? currentOrigin
      : typeof window !== "undefined"
        ? (window.location?.origin ?? null)
        : null;
  if (!origin) {
    return false;
  }
  try {
    return new URL(baseUrl).origin === origin;
  } catch {
    return false;
  }
}

export function loadControlPlaneTarget(options?: ControlPlaneStorageOptions): ControlPlaneTarget {
  const storage = resolveDefaultStorage(options?.storage);
  if (!storage) {
    return { mode: "local" };
  }
  const key = options?.storageKey ?? CONTROL_PLANE_TARGET_STORAGE_KEY;
  try {
    const raw = storage.getItem(key);
    if (!raw) {
      return { mode: "local" };
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return { mode: "local" };
    }
    const candidate = parsed as Record<string, unknown>;
    if (candidate.mode !== "remote") {
      return { mode: "local" };
    }
    const baseUrl =
      typeof candidate.baseUrl === "string" ? normalizeServerBaseUrl(candidate.baseUrl) : "";
    const token = typeof candidate.token === "string" ? candidate.token.trim() : "";
    const label =
      typeof candidate.label === "string" && candidate.label.trim()
        ? candidate.label.trim()
        : undefined;
    if (!baseUrl && !token) {
      return { mode: "local" };
    }
    return {
      mode: "remote",
      baseUrl,
      token,
      ...(label ? { label } : {}),
    };
  } catch {
    return { mode: "local" };
  }
}

export function saveControlPlaneTarget(
  target: ControlPlaneTarget,
  options?: ControlPlaneStorageOptions,
): void {
  const storage = resolveDefaultStorage(options?.storage);
  if (!storage) {
    return;
  }
  const key = options?.storageKey ?? CONTROL_PLANE_TARGET_STORAGE_KEY;
  try {
    if (target.mode === "local") {
      storage.removeItem(key);
      return;
    }
    const normalizedBaseUrl = normalizeServerBaseUrl(target.baseUrl);
    const payload: ControlPlaneTarget = {
      mode: "remote",
      baseUrl: normalizedBaseUrl,
      token: target.token.trim(),
      ...(target.label?.trim() ? { label: target.label.trim() } : {}),
    };
    storage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or SSR/sandbox failures
  }
}

export function clearRemoteControlPlaneTarget(options?: ControlPlaneStorageOptions): void {
  const storage = resolveDefaultStorage(options?.storage);
  if (!storage) {
    return;
  }
  const key = options?.storageKey ?? CONTROL_PLANE_TARGET_STORAGE_KEY;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export async function pairWithRemoteServer(
  baseUrl: string,
  code: string,
  deviceName = "AGY Desktop",
  options?: PairWithRemoteServerOptions,
): Promise<PairRemoteServerResult> {
  const normalizedBaseUrl = normalizeServerBaseUrl(baseUrl);
  const trimmedCode = code.trim();
  if (!trimmedCode) {
    throw new Error("Pairing code is required");
  }
  const trimmedLabel = deviceName.trim() || "AGY Desktop";

  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is not available");
  }

  const sameOrigin = isSameOriginUrl(normalizedBaseUrl, options?.currentOrigin);
  const endpoint = `${normalizedBaseUrl}/api/pair`;

  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AGY-Requested-With": "1",
      "X-AGY-Remote": "1",
    },
    credentials: sameOrigin ? "include" : "omit",
    body: JSON.stringify({
      code: trimmedCode,
      label: trimmedLabel,
    }),
  });

  const contentType = response.headers.get("content-type") ?? "";
  let data: Record<string, unknown> | null = null;
  if (!contentType || contentType.toLowerCase().includes("application/json")) {
    try {
      const parsed: unknown = await response.json();
      if (typeof parsed === "object" && parsed !== null) {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    throw new Error(
      extractControlPlaneErrorMessage(data, `Pairing failed (HTTP ${response.status})`),
    );
  }

  const token = typeof data?.token === "string" ? data.token.trim() : "";
  if (!token) {
    throw new Error("Server did not return a pairing token");
  }

  const deviceObj =
    typeof data?.device === "object" && data.device !== null
      ? (data.device as Record<string, unknown>)
      : null;
  const resolvedLabel =
    typeof deviceObj?.label === "string" && deviceObj.label.trim()
      ? deviceObj.label.trim()
      : trimmedLabel;

  if (options?.persist !== false) {
    saveControlPlaneTarget(
      {
        mode: "remote",
        baseUrl: normalizedBaseUrl,
        token,
        label: resolvedLabel,
      },
      options,
    );
  }

  return {
    token,
    baseUrl: normalizedBaseUrl,
    label: resolvedLabel,
  };
}
