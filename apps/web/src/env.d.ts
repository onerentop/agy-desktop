/// <reference types="vite/client" />
import type { AgyDesktopApi } from "@agy-desktop/shared";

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

declare global {
  interface Window {
    agyDesktop: AgyDesktopApi;
    __AGY_ELECTRON_BRIDGE__?: AgyElectronBridge;
  }
}
