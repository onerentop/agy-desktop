import { contextBridge, ipcRenderer, webUtils } from "electron";

// Sandboxed Electron preload scripts (`sandbox: true`) may only require("electron").
// Keep this constant inline instead of importing the `@agy-desktop/shared` barrel
// (which pulls in `zod` runtime schemas). Must stay identical to AGY_RPC_IPC_CHANNEL
// in `packages/shared/src/controlPlane.ts`.
const AGY_RPC_IPC_CHANNEL = "agy:rpc" as const;

const ALLOWED_SUBSCRIBE_CHANNELS: ReadonlySet<string> = new Set([
  "agent:event",
  "mcp:elicitation",
  "preview:state",
  "preview:elementPicked",
  "preview:choiceSelected",
  "preview:consoleEntry",
  "voice:modelProgress",
  "computer:policyChanged",
  "computer:grantNeeded",
  "terminal:data",
  "terminal:exit",
  "terminal:portDetected",
]);

export interface ElectronRemoteTargetSummary {
  mode: "local" | "remote";
  baseUrl?: string;
  label?: string;
}

export interface ElectronRemoteProxyBridge {
  getTarget(): Promise<ElectronRemoteTargetSummary>;
  pair(input: {
    baseUrl: string;
    code: string;
    deviceName?: string;
  }): Promise<{ baseUrl: string; label: string }>;
  switchLocal(): Promise<void>;
  checkStatus(): Promise<{ ok: boolean; status: number }>;
  invoke(method: string, args?: unknown[]): Promise<unknown>;
  startSse(): Promise<void>;
  stopSse(): Promise<void>;
  onEvent(listener: (ev: { channel: string; payload: unknown }) => void): () => void;
  onAuthRequired(listener: () => void): () => void;
}

export interface AgyElectronBridge {
  readonly platform: string;
  invokeRpc(method: string, args?: unknown[]): Promise<unknown>;
  subscribe(channel: string, listener: (payload: unknown) => void): () => void;
  getPathForFile(file: File): string;
  remoteProxy?: ElectronRemoteProxyBridge;
}

const bridge: AgyElectronBridge = {
  platform: process.platform,
  invokeRpc: (method, args) =>
    ipcRenderer.invoke(AGY_RPC_IPC_CHANNEL, {
      method,
      args: args ?? [],
    }),
  subscribe: (channel, listener) => {
    if (typeof channel !== "string" || !ALLOWED_SUBSCRIBE_CHANNELS.has(channel)) {
      throw new Error(`Unauthorized IPC subscribe channel: ${String(channel)}`);
    }
    const handler = (_ev: Electron.IpcRendererEvent, ...args: unknown[]) => {
      listener(args.length <= 1 ? args[0] : args);
    };
    ipcRenderer.on(channel, handler);
    return () => {
      ipcRenderer.removeListener(channel, handler);
    };
  },
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
  remoteProxy: {
    getTarget: () =>
      ipcRenderer.invoke(AGY_RPC_IPC_CHANNEL, {
        method: "native:remoteProxy:getTarget",
        args: [],
      }),
    pair: (input) =>
      ipcRenderer.invoke(AGY_RPC_IPC_CHANNEL, {
        method: "native:remoteProxy:pair",
        args: [input],
      }),
    switchLocal: () =>
      ipcRenderer.invoke(AGY_RPC_IPC_CHANNEL, {
        method: "native:remoteProxy:switchLocal",
        args: [],
      }),
    checkStatus: () =>
      ipcRenderer.invoke(AGY_RPC_IPC_CHANNEL, {
        method: "native:remoteProxy:checkStatus",
        args: [],
      }),
    invoke: (method, args) =>
      ipcRenderer.invoke(AGY_RPC_IPC_CHANNEL, {
        method: "native:remoteProxy:invoke",
        args: [{ method, args: args ?? [] }],
      }),
    startSse: () =>
      ipcRenderer.invoke(AGY_RPC_IPC_CHANNEL, {
        method: "native:remoteProxy:startSse",
        args: [],
      }),
    stopSse: () =>
      ipcRenderer.invoke(AGY_RPC_IPC_CHANNEL, {
        method: "native:remoteProxy:stopSse",
        args: [],
      }),
    onEvent: (listener) => {
      const handler = (
        _ev: Electron.IpcRendererEvent,
        payload: { channel: string; payload: unknown },
      ) => {
        listener(payload);
      };
      ipcRenderer.on("agy:remote:event", handler);
      return () => {
        ipcRenderer.removeListener("agy:remote:event", handler);
      };
    },
    onAuthRequired: (listener) => {
      const handler = () => {
        listener();
      };
      ipcRenderer.on("agy:remote:authRequired", handler);
      return () => {
        ipcRenderer.removeListener("agy:remote:authRequired", handler);
      };
    },
  },
};

contextBridge.exposeInMainWorld("__AGY_ELECTRON_BRIDGE__", bridge);
