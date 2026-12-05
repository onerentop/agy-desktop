import { type AgyTransport, isDesktopOnlyRpcMethod } from "@agy-desktop/shared";
import { isSameOriginUrl, normalizeServerBaseUrl } from "./connectionTarget.ts";
import { parseControlPlaneRpcResponse } from "./rpcHelpers.ts";
import { createControlPlaneSseClient, type EventSourceFactory } from "./sseClient.ts";

export interface HttpSseTransportOptions {
  baseUrl: string;
  token?: string | null;
  platform?: string;
  onAuthRequired?: () => void;
  fetchImpl?: typeof fetch;
  eventSourceFactory?: EventSourceFactory;
  currentOrigin?: string | null;
}

const EMPTY_PREVIEW_STATE = Object.freeze({
  mounted: false,
  activeTabId: null,
  tabs: [],
});

const PREVIEW_STATE_FALLBACK_METHODS: ReadonlySet<string> = new Set([
  "preview:getState",
  "preview:mount",
  "preview:createTab",
  "preview:activateTab",
  "preview:closeTab",
  "preview:navigate",
  "preview:openLocalHtml",
  "preview:openPreviewHtml",
  "preview:setViewportPreset",
]);

const CANCELED_DIALOG_FALLBACK_METHODS: ReadonlySet<string> = new Set([
  "audit:exportJson",
  "diagnostics:exportBundle",
  "sessions:exportSession",
  "sessions:importFile",
  "vaultSync:exportLocal",
  "vaultSync:inspectLocal",
]);

export function handleDesktopOnlyFallback(method: string, args: unknown[]): unknown {
  if (method === "native:getWindowState") {
    return {
      isMaximized: false,
      isFullScreen: false,
      isFocused: true,
    };
  }
  if (method === "native:getLauncherStatus") {
    return {
      visible: false,
      supported: false,
    };
  }
  if (PREVIEW_STATE_FALLBACK_METHODS.has(method)) {
    return {
      mounted: EMPTY_PREVIEW_STATE.mounted,
      activeTabId: EMPTY_PREVIEW_STATE.activeTabId,
      tabs: [],
    };
  }
  if (method === "preview:setElementPicker") {
    return { active: false };
  }
  if (method === "preview:getConsoleEntries") {
    return [];
  }
  if (CANCELED_DIALOG_FALLBACK_METHODS.has(method)) {
    return { ok: false, canceled: true };
  }
  if (method === "localApps:list") {
    return [];
  }
  if (method === "agent:pickAttachments") {
    return [];
  }
  if (
    (method === "gitDelivery:openExternalUrl" ||
      method === "preview:openExternal" ||
      method === "genUi:openExternal" ||
      method === "genUi:openInBrowser") &&
    typeof args[0] === "string"
  ) {
    if (typeof window !== "undefined") {
      window.open(args[0], "_blank", "noopener,noreferrer");
    }
    return null;
  }
  return null;
}

function isJsonContentType(response: Response): boolean {
  const ct = response.headers?.get?.("content-type") ?? "";
  return !ct || ct.toLowerCase().includes("application/json");
}

export function createHttpSseTransport(options: HttpSseTransportOptions): AgyTransport {
  const normalizedBaseUrl = normalizeServerBaseUrl(options.baseUrl);
  const sameOrigin = isSameOriginUrl(normalizedBaseUrl, options.currentOrigin);
  const token = options.token?.trim() || null;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const listenersByChannel = new Map<string, Set<(payload: unknown) => void>>();

  const dispatchToChannel = (channel: string, payload: unknown): void => {
    const channelListeners = listenersByChannel.get(channel);
    if (!channelListeners || channelListeners.size === 0) {
      return;
    }
    for (const listener of channelListeners) {
      try {
        listener(payload);
      } catch {
        // Isolate subscriber errors
      }
    }
  };

  const sseClient = createControlPlaneSseClient({
    baseUrl: normalizedBaseUrl,
    token,
    onEvent: dispatchToChannel,
    onAuthRequired: options.onAuthRequired,
    fetchImpl: options.fetchImpl,
    eventSourceFactory: options.eventSourceFactory,
    currentOrigin: options.currentOrigin,
  });

  const buildHeaders = (includeJsonContentType: boolean): Record<string, string> => {
    const headers: Record<string, string> = {
      "X-AGY-Requested-With": "1",
      "X-AGY-Remote": "1",
    };
    if (includeJsonContentType) {
      headers["Content-Type"] = "application/json";
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  };

  return {
    mode: "http",
    platform: options.platform ?? "web",
    invoke: async <TResult = unknown>(method: string, args: unknown[] = []): Promise<TResult> => {
      if (isDesktopOnlyRpcMethod(method)) {
        return handleDesktopOnlyFallback(method, args) as TResult;
      }

      if (typeof fetchImpl !== "function") {
        throw new Error("Fetch API is not available");
      }

      const response = await fetchImpl(`${normalizedBaseUrl}/api/rpc`, {
        method: "POST",
        headers: buildHeaders(true),
        credentials: sameOrigin ? "include" : "omit",
        body: JSON.stringify({ method, args }),
      });

      let parsed: unknown = null;
      let parsedOk = false;
      if (isJsonContentType(response)) {
        try {
          parsed = await response.json();
          parsedOk = true;
        } catch {
          parsed = null;
        }
      }

      const resolved = parseControlPlaneRpcResponse<TResult>({
        status: response.status,
        httpOk: response.ok,
        parsed,
        parsedOk,
      });

      if (!resolved.ok) {
        if (resolved.isAuthRequired) {
          sseClient.close();
          options.onAuthRequired?.();
        }
        throw new Error(resolved.message);
      }

      return resolved.result;
    },
    subscribe: (channel, listener) => {
      let set = listenersByChannel.get(channel);
      if (!set) {
        set = new Set();
        listenersByChannel.set(channel, set);
      }
      set.add(listener);
      sseClient.resetAuthBlock();
      sseClient.start();

      return () => {
        const current = listenersByChannel.get(channel);
        if (!current) {
          return;
        }
        current.delete(listener);
        if (current.size === 0) {
          listenersByChannel.delete(channel);
        }
        if (listenersByChannel.size === 0) {
          sseClient.close();
        }
      };
    },
    getPathForFile: () => "",
  };
}
