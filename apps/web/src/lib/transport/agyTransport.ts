import {
  createHttpSseTransport,
  type HttpSseTransportOptions,
  handleDesktopOnlyFallback,
} from "@agy-desktop/client-runtime";
import {
  type AgyTransport,
  type AgyTransportMode,
  createAgyClient,
  isDesktopOnlyRpcMethod,
} from "@agy-desktop/shared";
import type { AgyElectronBridge, ElectronRemoteProxyBridge } from "../../env.d.ts";
import {
  type ControlPlaneTarget,
  clearRemoteControlPlaneTarget,
  isElectronRuntime,
  loadControlPlaneTarget,
  saveControlPlaneTarget,
} from "./connectionTarget.ts";

export { createHttpSseTransport, type HttpSseTransportOptions };

export interface ActiveTransportInfo {
  mode: AgyTransportMode;
  target: ControlPlaneTarget;
  baseUrl: string;
  isElectron: boolean;
}

const authRequiredListeners = new Set<() => void>();
let activeTransportInfo: ActiveTransportInfo | null = null;

function notifyAuthRequired(): void {
  for (const listener of authRequiredListeners) {
    try {
      listener();
    } catch {
      // Isolate listener errors
    }
  }
}

export function onTransportAuthRequired(listener: () => void): () => void {
  authRequiredListeners.add(listener);
  return () => {
    authRequiredListeners.delete(listener);
  };
}

export function createElectronIpcTransport(bridge: AgyElectronBridge): AgyTransport {
  return {
    mode: "electron",
    platform: bridge.platform,
    invoke: <TResult = unknown>(method: string, args: unknown[] = []): Promise<TResult> =>
      bridge.invokeRpc(method, args) as Promise<TResult>,
    subscribe: (channel, listener) => bridge.subscribe(channel, listener),
    getPathForFile: (file) => bridge.getPathForFile(file),
  };
}

export function createElectronRemoteProxyTransport(
  bridge: AgyElectronBridge,
  remoteProxy: ElectronRemoteProxyBridge,
  onAuthRequired?: () => void,
): AgyTransport {
  const listenersByChannel = new Map<string, Set<(payload: unknown) => void>>();
  let offEvent: (() => void) | null = null;
  let offAuth: (() => void) | null = null;

  const ensureSubscribed = () => {
    if (!offEvent) {
      offEvent = remoteProxy.onEvent((ev) => {
        if (!ev || typeof ev.channel !== "string") return;
        const set = listenersByChannel.get(ev.channel);
        if (!set || set.size === 0) return;
        for (const listener of set) {
          try {
            listener(ev.payload);
          } catch {
            // Isolate subscriber errors
          }
        }
      });
    }
    if (!offAuth && onAuthRequired) {
      offAuth = remoteProxy.onAuthRequired(onAuthRequired);
    }
    void remoteProxy.startSse().catch(() => {});
  };

  const maybeTeardown = () => {
    if (listenersByChannel.size > 0) return;
    offEvent?.();
    offEvent = null;
    offAuth?.();
    offAuth = null;
    void remoteProxy.stopSse().catch(() => {});
  };

  return {
    mode: "http",
    platform: bridge.platform,
    invoke: async <TResult = unknown>(method: string, args: unknown[] = []): Promise<TResult> => {
      if (isDesktopOnlyRpcMethod(method)) {
        return handleDesktopOnlyFallback(method, args) as TResult;
      }
      return (await remoteProxy.invoke(method, args)) as TResult;
    },
    subscribe: (channel, listener) => {
      let set = listenersByChannel.get(channel);
      if (!set) {
        set = new Set();
        listenersByChannel.set(channel, set);
      }
      set.add(listener);
      ensureSubscribed();
      return () => {
        const current = listenersByChannel.get(channel);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          listenersByChannel.delete(channel);
        }
        maybeTeardown();
      };
    },
    getPathForFile: (file) => bridge.getPathForFile(file),
  };
}

export function bootstrapAgyDesktopTransport(): ActiveTransportInfo {
  const electron = isElectronRuntime();
  const bridge = typeof window !== "undefined" ? window.__AGY_ELECTRON_BRIDGE__ : undefined;
  const target = loadControlPlaneTarget();

  let transport: AgyTransport;
  let info: ActiveTransportInfo;

  if (electron && bridge) {
    if (target.mode === "remote" && !bridge.remoteProxy) {
      // Legacy fallback if remoteProxy bridge is absent (e.g. unit test mocks)
      const resolvedBaseUrl = target.baseUrl;
      transport = createHttpSseTransport({
        baseUrl: resolvedBaseUrl,
        token: target.token,
        onAuthRequired: notifyAuthRequired,
      });
      info = {
        mode: "http",
        target,
        baseUrl: resolvedBaseUrl,
        isElectron: true,
      };
    } else {
      transport = createElectronIpcTransport(bridge);
      info = {
        mode: "electron",
        target: { mode: "local" },
        baseUrl: "",
        isElectron: true,
      };
    }
  } else if (target.mode === "remote") {
    const resolvedBaseUrl = target.baseUrl;
    transport = createHttpSseTransport({
      baseUrl: resolvedBaseUrl,
      token: target.token,
      onAuthRequired: notifyAuthRequired,
    });
    info = {
      mode: "http",
      target,
      baseUrl: resolvedBaseUrl,
      isElectron: false,
    };
  } else {
    transport = createHttpSseTransport({
      baseUrl: "",
      token: null,
      onAuthRequired: notifyAuthRequired,
    });
    info = {
      mode: "http",
      target: { mode: "local" },
      baseUrl: "",
      isElectron: false,
    };
  }

  const client = createAgyClient(transport);
  if (typeof window !== "undefined") {
    window.agyDesktop = client;
  }
  activeTransportInfo = info;
  return info;
}

/**
 * Async startup initializer: in Electron runtime, reads the remote control-plane target
 * from the main-process safeStorage proxy (never localStorage) and routes remote HTTP/SSE
 * through the main process so renderer CSP stays strictly `connect-src 'self'`.
 */
export async function initAgyDesktopTransport(): Promise<ActiveTransportInfo> {
  const bridge = typeof window !== "undefined" ? window.__AGY_ELECTRON_BRIDGE__ : undefined;
  if (bridge?.remoteProxy) {
    // Scrub any legacy plaintext localStorage token from earlier versions
    clearRemoteControlPlaneTarget();
    try {
      const remoteTarget = await bridge.remoteProxy.getTarget();
      if (remoteTarget.mode === "remote" && remoteTarget.baseUrl) {
        const transport = createElectronRemoteProxyTransport(
          bridge,
          bridge.remoteProxy,
          notifyAuthRequired,
        );
        const info: ActiveTransportInfo = {
          mode: "http",
          target: {
            mode: "remote",
            baseUrl: remoteTarget.baseUrl,
            token: "",
            ...(remoteTarget.label ? { label: remoteTarget.label } : {}),
          },
          baseUrl: remoteTarget.baseUrl,
          isElectron: true,
        };
        if (typeof window !== "undefined") {
          window.agyDesktop = createAgyClient(transport);
        }
        activeTransportInfo = info;
        return info;
      }
    } catch {
      // Fall back to local Electron IPC if target lookup fails
    }
  }
  return bootstrapAgyDesktopTransport();
}

export function isRemoteHttpTransportMode(): boolean {
  return activeTransportInfo?.mode === "http";
}

export function getActiveTransportInfo(): ActiveTransportInfo {
  if (!activeTransportInfo) {
    return bootstrapAgyDesktopTransport();
  }
  return activeTransportInfo;
}

export function switchToRemoteServer(baseUrl: string, token: string, label?: string): void {
  const bridge = typeof window !== "undefined" ? window.__AGY_ELECTRON_BRIDGE__ : undefined;
  if (bridge?.remoteProxy) {
    // Token is already stored securely in main-process safeStorage by remoteProxy.pair()
    clearRemoteControlPlaneTarget();
    if (typeof window !== "undefined") {
      window.location.reload();
    }
    return;
  }
  saveControlPlaneTarget({
    mode: "remote",
    baseUrl,
    token,
    ...(label ? { label } : {}),
  });
  if (typeof window !== "undefined") {
    window.location.reload();
  }
}

export function switchToLocalElectron(): void {
  clearRemoteControlPlaneTarget();
  const bridge = typeof window !== "undefined" ? window.__AGY_ELECTRON_BRIDGE__ : undefined;
  if (bridge?.remoteProxy) {
    void bridge.remoteProxy
      .switchLocal()
      .catch(() => {})
      .finally(() => {
        if (typeof window !== "undefined") {
          window.location.reload();
        }
      });
    return;
  }
  if (typeof window !== "undefined") {
    window.location.reload();
  }
}
