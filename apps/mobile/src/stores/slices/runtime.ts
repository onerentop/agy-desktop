import { createApiClient, type MobileApiClient } from "../../services/apiClient.ts";
import { LiveActivityDispatcher } from "../../services/liveActivityController.ts";
import { getMobileBridge } from "../../services/nativeBridge.ts";
import type { SseManager } from "../../services/sseManager.ts";
import {
  DEFAULT_REMOTE_CAPABILITIES,
  type HostProfile,
  type TranslateThoughtResponse,
  type VisualRenderContentResponse,
} from "../../types/mobile.ts";
import {
  EMPTY_APPROVALS,
  EMPTY_DIFF,
  EMPTY_LIVE_STREAM,
  EMPTY_QUOTA,
  EMPTY_TRANSCRIPT,
  savePersistedHosts,
} from "./helpers.ts";
import type { LiveTerminalHint, MobileStoreState } from "./types.ts";

// Runtime-scoped non-reactive controllers & sequence guards shared across slices
export const mobileRuntime = {
  activeApiClient: null as MobileApiClient | null,
  mobileSpeakSeq: 0,
  activeSseManager: null as SseManager | null,
  hostConnectSeq: 0,
  transcriptReqSeq: 0,
  diffReqSeq: 0,
  transcriptReloadTimer: null as ReturnType<typeof setTimeout> | null,
  offlineRetryTimer: null as ReturnType<typeof setTimeout> | null,
  offlineRetryAttempt: 0,
  offlineResumeUnsubscribe: null as (() => void) | null,
  notifiedApprovalIds: new Set<string>(),
  notifiedLifecycleKeys: new Set<string>(),
  backgroundDirectProbeInFlight: new Set<string>(),
  thoughtTranslationCache: new Map<string, string>(),
  thoughtTranslationInFlight: new Map<string, Promise<TranslateThoughtResponse>>(),
  visualRenderCache: new Map<string, VisualRenderContentResponse>(),
  liveActivityDispatcher: new LiveActivityDispatcher(),
  latestLiveTerminalHint: null as LiveTerminalHint | null,
};

const MAX_THOUGHT_TRANSLATION_CACHE = 300;
const MAX_VISUAL_RENDER_CACHE = 60;

function makeVisualCacheKey(hostId: string | null, visualId: string): string {
  return `${hostId || "__default__"}::${visualId}`;
}

export function getCachedVisualRender(
  hostId: string | null,
  visualId: string,
): VisualRenderContentResponse | undefined {
  const key = makeVisualCacheKey(hostId, visualId);
  const hit = mobileRuntime.visualRenderCache.get(key);
  if (hit !== undefined) {
    mobileRuntime.visualRenderCache.delete(key);
    mobileRuntime.visualRenderCache.set(key, hit);
  }
  return hit;
}

export function setCachedVisualRender(
  hostId: string | null,
  visualId: string,
  entry: VisualRenderContentResponse,
): void {
  const key = makeVisualCacheKey(hostId, visualId);
  if (mobileRuntime.visualRenderCache.has(key)) {
    mobileRuntime.visualRenderCache.delete(key);
  } else if (mobileRuntime.visualRenderCache.size >= MAX_VISUAL_RENDER_CACHE) {
    const oldest = mobileRuntime.visualRenderCache.keys().next().value;
    if (oldest !== undefined) mobileRuntime.visualRenderCache.delete(oldest);
  }
  mobileRuntime.visualRenderCache.set(key, entry);
}

export function clearVisualRenderCacheForHost(hostId: string | null): void {
  const prefix = `${hostId || "__default__"}::`;
  for (const key of Array.from(mobileRuntime.visualRenderCache.keys())) {
    if (key.startsWith(prefix)) {
      mobileRuntime.visualRenderCache.delete(key);
    }
  }
}

export function getCachedThoughtTranslation(key: string): string | undefined {
  const hit = mobileRuntime.thoughtTranslationCache.get(key);
  if (hit !== undefined) {
    mobileRuntime.thoughtTranslationCache.delete(key);
    mobileRuntime.thoughtTranslationCache.set(key, hit);
  }
  return hit;
}

export function setCachedThoughtTranslation(key: string, translated: string): void {
  if (mobileRuntime.thoughtTranslationCache.has(key)) {
    mobileRuntime.thoughtTranslationCache.delete(key);
  } else if (mobileRuntime.thoughtTranslationCache.size >= MAX_THOUGHT_TRANSLATION_CACHE) {
    const oldest = mobileRuntime.thoughtTranslationCache.keys().next().value;
    if (oldest !== undefined) mobileRuntime.thoughtTranslationCache.delete(oldest);
  }
  mobileRuntime.thoughtTranslationCache.set(key, translated);
}

export function clearTranscriptReloadTimer(): void {
  if (mobileRuntime.transcriptReloadTimer !== null) {
    clearTimeout(mobileRuntime.transcriptReloadTimer);
    mobileRuntime.transcriptReloadTimer = null;
  }
}

export function clearOfflineReconnectTimer(): void {
  if (mobileRuntime.offlineRetryTimer !== null) {
    clearTimeout(mobileRuntime.offlineRetryTimer);
    mobileRuntime.offlineRetryTimer = null;
  }
}

export function clearOfflineReconnect(): void {
  clearOfflineReconnectTimer();
  mobileRuntime.offlineRetryAttempt = 0;
  if (mobileRuntime.offlineResumeUnsubscribe) {
    mobileRuntime.offlineResumeUnsubscribe();
    mobileRuntime.offlineResumeUnsubscribe = null;
  }
}

export function stopActiveSse(): void {
  if (mobileRuntime.activeSseManager) {
    mobileRuntime.activeSseManager.stop();
    mobileRuntime.activeSseManager = null;
  }
}

export function getActiveHost(get: () => MobileStoreState): HostProfile | null {
  const { hosts, activeHostId } = get();
  if (!activeHostId) return null;
  return hosts.find((h) => h.id === activeHostId) ?? null;
}

export function ensureClientForActiveHost(get: () => MobileStoreState): MobileApiClient {
  const host = getActiveHost(get);
  if (!host) {
    throw new Error("未选择任何 AGY Desktop 主机");
  }
  const { activeRouteUpgraded, activeRouteUrl } = get();
  const expectedDirectToken = host.directToken || (!host.relayHostId ? host.token : null);
  if (activeRouteUpgraded && activeRouteUrl && expectedDirectToken) {
    if (
      mobileRuntime.activeApiClient &&
      mobileRuntime.activeApiClient.baseUrl === activeRouteUrl &&
      mobileRuntime.activeApiClient.getToken() === expectedDirectToken &&
      mobileRuntime.activeApiClient.getE2eeHostPublicKey() === null
    ) {
      return mobileRuntime.activeApiClient;
    }
    mobileRuntime.activeApiClient = createApiClient({
      baseUrl: activeRouteUrl,
      token: expectedDirectToken,
      bridge: getMobileBridge(),
      e2eeHostPublicKey: null,
      relayHostId: null,
    });
    return mobileRuntime.activeApiClient;
  }
  if (
    mobileRuntime.activeApiClient &&
    mobileRuntime.activeApiClient.baseUrl === host.baseUrl &&
    mobileRuntime.activeApiClient.getToken() === host.token &&
    mobileRuntime.activeApiClient.getE2eeHostPublicKey() === (host.e2eePublicKey ?? null)
  ) {
    return mobileRuntime.activeApiClient;
  }
  mobileRuntime.activeApiClient = createApiClient({
    baseUrl: host.baseUrl,
    token: host.token,
    bridge: getMobileBridge(),
    e2eeHostPublicKey: host.e2eePublicKey ?? null,
    relayHostId: host.relayHostId ?? null,
  });
  return mobileRuntime.activeApiClient;
}

export function updateHostRecord(
  set: (
    partial: Partial<MobileStoreState> | ((state: MobileStoreState) => Partial<MobileStoreState>),
  ) => void,
  hostId: string,
  patch: Partial<HostProfile>,
): void {
  set((state) => {
    const hosts = state.hosts.map((host) =>
      host.id === hostId ? { ...host, ...patch, updatedAt: Date.now() } : host,
    );
    savePersistedHosts(hosts, state.activeHostId);
    return { hosts };
  });
}

export function handleUnauthorizedError(
  set: (partial: Partial<MobileStoreState>) => void,
  message: string,
): void {
  clearOfflineReconnect();
  stopActiveSse();
  clearTranscriptReloadTimer();
  set({
    connectionStatus: "unauthorized",
    connectionError: message,
    lastError: message,
  });
}

export function scheduleTranscriptReload(get: () => MobileStoreState, sessionId: string): void {
  clearTranscriptReloadTimer();
  mobileRuntime.transcriptReloadTimer = setTimeout(() => {
    mobileRuntime.transcriptReloadTimer = null;
    if (get().activeSessionId === sessionId) {
      void get().loadTranscript(sessionId);
    }
  }, 200);
}

export function createHostResetPatch(draftsBySession: Record<string, string>) {
  return {
    connectionStatus: "disconnected" as const,
    connectionError: null,
    capabilities: { ...DEFAULT_REMOTE_CAPABILITIES },
    allowRemoteFullAccess: false,
    deviceId: null,
    deviceLabel: null,
    projects: [],
    models: [],
    backendModels: {},
    defaultModelId: null,
    defaultThoughtLevel: null,
    orchestratorSettings: null,
    sessionOrchestratorOverrides: {},
    cliModelLabels: [],
    backends: [],
    longTermMemoryConfig: null,
    sessions: [],
    activeSessionId: null,
    transcript: { ...EMPTY_TRANSCRIPT },
    liveStream: { ...EMPTY_LIVE_STREAM },
    diff: { ...EMPTY_DIFF },
    draftsBySession,
    attachmentsBySession: {},
    approvals: { ...EMPTY_APPROVALS },
    pendingApprovalCount: 0,
    quota: { ...EMPTY_QUOTA },
    computerPolicy: null,
    computerGrantPrompt: null,
    computerLastAction: null,
    computerBusy: false,
  };
}
