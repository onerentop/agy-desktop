import type {
  AcpNormalizedEvent,
  ModelOption,
  PlanApproval,
  Project,
  Session,
} from "@agy-desktop/shared";
import { create } from "zustand";
import { createApiClient, type MobileApiClient, MobileApiError } from "../services/apiClient.ts";
import { getMobileBridge } from "../services/nativeBridge.ts";
import {
  inferConnectionKind,
  normalizeBaseUrl,
  suggestHostName,
} from "../services/pairLinkParser.ts";
import {
  fetchRelayHosts,
  loginRelayAccount,
  type RelayAccountSession,
  type RelayRemoteHost,
} from "../services/relayClient.ts";
import { SseManager } from "../services/sseManager.ts";
import {
  type ApprovalsSnapshot,
  type ConnectionStatus,
  type CreateSessionPayload,
  DEFAULT_REMOTE_CAPABILITIES,
  type HostConnectionKind,
  type HostProfile,
  type HostProfileInput,
  type LiveProcessTimelineItem,
  type LiveStreamState,
  type LiveToolCallItem,
  type QuotaViewState,
  type RemoteServerCapabilities,
  type ResolvePlanPayload,
  type RespondAskPayload,
  type RespondPermissionPayload,
  type SendPromptResponse,
  type SessionDiffState,
  type TranscriptViewState,
  type TranslateThoughtResponse,
  type UpdateSessionPayload,
  type UploadedAttachmentResult,
  type VoiceEngineMode,
  type VoiceLanguageCode,
  type VoiceTranscribeResponse,
} from "../types/mobile.ts";

export const MOBILE_HOSTS_STORAGE_KEY = "agy_mobile_hosts_v1";
export const MOBILE_RELAY_STORAGE_KEY = "agy_mobile_relay_v1";
export const MOBILE_VOICE_STORAGE_KEY = "agy_mobile_voice_v1";

interface PersistedVoicePrefs {
  voiceEngine: VoiceEngineMode;
  voiceLanguage: VoiceLanguageCode;
  voiceTtsRate: number;
}

const DEFAULT_VOICE_PREFS: PersistedVoicePrefs = {
  voiceEngine: "desktop",
  voiceLanguage: "auto",
  voiceTtsRate: 1.05,
};

function loadPersistedVoicePrefs(): PersistedVoicePrefs {
  try {
    const raw = globalThis.localStorage?.getItem(MOBILE_VOICE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VOICE_PREFS };
    const parsed = JSON.parse(raw) as Partial<PersistedVoicePrefs>;
    const engine: VoiceEngineMode = parsed.voiceEngine === "device" ? "device" : "desktop";
    const lang: VoiceLanguageCode =
      parsed.voiceLanguage === "zh-CN" ||
      parsed.voiceLanguage === "en-US" ||
      parsed.voiceLanguage === "ja-JP" ||
      parsed.voiceLanguage === "auto"
        ? parsed.voiceLanguage
        : "auto";
    const rate =
      typeof parsed.voiceTtsRate === "number" && Number.isFinite(parsed.voiceTtsRate)
        ? Math.max(0.75, Math.min(1.5, parsed.voiceTtsRate))
        : DEFAULT_VOICE_PREFS.voiceTtsRate;
    return { voiceEngine: engine, voiceLanguage: lang, voiceTtsRate: rate };
  } catch {
    return { ...DEFAULT_VOICE_PREFS };
  }
}

function savePersistedVoicePrefs(prefs: PersistedVoicePrefs): void {
  try {
    globalThis.localStorage?.setItem(MOBILE_VOICE_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

interface PersistedHostStorage {
  hosts: HostProfile[];
  activeHostId: string | null;
}

const EMPTY_LIVE_STREAM: LiveStreamState = {
  active: false,
  settling: false,
  turnId: null,
  startedAt: null,
  text: "",
  thinking: "",
  toolCalls: [],
  timeline: [],
  runtimeStatus: null,
  runtimeMessage: null,
};

function appendThinkingToTimeline(
  prev: LiveProcessTimelineItem[] | undefined,
  delta: string,
): LiveProcessTimelineItem[] {
  const list = prev ? prev.slice() : [];
  const last = list[list.length - 1];
  if (last && last.kind === "thinking") {
    list[list.length - 1] = { ...last, text: last.text + delta };
    return list;
  }
  list.push({
    kind: "thinking",
    id: `live-think-${list.length}`,
    text: delta,
  });
  return list;
}

function upsertToolInTimeline(
  prev: LiveProcessTimelineItem[] | undefined,
  item: LiveToolCallItem,
): LiveProcessTimelineItem[] {
  const list = prev ? prev.slice() : [];
  const idx = list.findIndex((entry) => entry.kind === "tool" && entry.tool.toolCallId === item.toolCallId);
  if (idx === -1) {
    list.push({
      kind: "tool",
      id: `live-tool-${item.toolCallId}`,
      tool: item,
    });
    return list;
  }
  const existing = list[idx];
  if (existing && existing.kind === "tool") {
    list[idx] = {
      ...existing,
      tool: {
        ...existing.tool,
        ...item,
        rawInput: item.rawInput ?? existing.tool.rawInput,
        output: item.output ?? existing.tool.output,
        changedPaths: item.changedPaths ?? existing.tool.changedPaths,
      },
    };
  }
  return list;
}

const EMPTY_TRANSCRIPT: TranscriptViewState = {
  session: null,
  blocks: [],
  pendingPermissions: [],
  pendingAsks: [],
  pendingPlans: [],
  isRunning: false,
  loading: false,
  error: null,
};

const EMPTY_DIFF: SessionDiffState = {
  status: null,
  entries: [],
  projectPath: null,
  loading: false,
  error: null,
  fetchedAt: null,
};

const EMPTY_APPROVALS: ApprovalsSnapshot = {
  permissions: [],
  asks: [],
  plans: [],
};

const EMPTY_QUOTA: QuotaViewState = {
  data: null,
  loading: false,
  error: null,
  fetchedAt: null,
};

// Runtime-scoped non-reactive controllers & sequence guards
let activeApiClient: MobileApiClient | null = null;
let activeSseManager: SseManager | null = null;
let hostConnectSeq = 0;
let transcriptReqSeq = 0;
let diffReqSeq = 0;
let transcriptReloadTimer: ReturnType<typeof setTimeout> | null = null;
const notifiedApprovalIds = new Set<string>();
const MAX_THOUGHT_TRANSLATION_CACHE = 300;
const thoughtTranslationCache = new Map<string, string>();
const thoughtTranslationInFlight = new Map<string, Promise<TranslateThoughtResponse>>();

function getCachedThoughtTranslation(key: string): string | undefined {
  const hit = thoughtTranslationCache.get(key);
  if (hit !== undefined) {
    thoughtTranslationCache.delete(key);
    thoughtTranslationCache.set(key, hit);
  }
  return hit;
}

function setCachedThoughtTranslation(key: string, translated: string): void {
  if (thoughtTranslationCache.has(key)) {
    thoughtTranslationCache.delete(key);
  } else if (thoughtTranslationCache.size >= MAX_THOUGHT_TRANSLATION_CACHE) {
    const oldest = thoughtTranslationCache.keys().next().value;
    if (oldest !== undefined) thoughtTranslationCache.delete(oldest);
  }
  thoughtTranslationCache.set(key, translated);
}

function createHostId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `host_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function getStorageSafe(): Storage | null {
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted storage environments
  }
  return null;
}

function loadPersistedHosts(): PersistedHostStorage {
  const storage = getStorageSafe();
  if (!storage) {
    return { hosts: [], activeHostId: null };
  }
  try {
    const raw = storage.getItem(MOBILE_HOSTS_STORAGE_KEY);
    if (!raw) return { hosts: [], activeHostId: null };
    const parsed = JSON.parse(raw) as Partial<PersistedHostStorage>;
    const hosts = Array.isArray(parsed.hosts)
      ? parsed.hosts.filter(
          (item): item is HostProfile =>
            Boolean(item) &&
            typeof item.id === "string" &&
            typeof item.baseUrl === "string" &&
            typeof item.name === "string",
        )
      : [];
    const activeHostId =
      typeof parsed.activeHostId === "string" && hosts.some((h) => h.id === parsed.activeHostId)
        ? parsed.activeHostId
        : (hosts[0]?.id ?? null);
    return { hosts, activeHostId };
  } catch {
    return { hosts: [], activeHostId: null };
  }
}

function savePersistedHosts(hosts: HostProfile[], activeHostId: string | null): void {
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    const payload: PersistedHostStorage = { hosts, activeHostId };
    storage.setItem(MOBILE_HOSTS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function loadPersistedRelay(): RelayAccountSession | null {
  const storage = getStorageSafe();
  if (!storage) return null;
  try {
    const raw = storage.getItem(MOBILE_RELAY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RelayAccountSession>;
    if (
      typeof parsed.relayUrl === "string" &&
      parsed.relayUrl.trim() &&
      typeof parsed.username === "string" &&
      parsed.username.trim() &&
      typeof parsed.token === "string" &&
      parsed.token.trim()
    ) {
      return {
        relayUrl: parsed.relayUrl.trim(),
        username: parsed.username.trim(),
        token: parsed.token.trim(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function savePersistedRelay(session: RelayAccountSession | null): void {
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    if (!session) {
      storage.removeItem(MOBILE_RELAY_STORAGE_KEY);
    } else {
      storage.setItem(MOBILE_RELAY_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function clearTranscriptReloadTimer(): void {
  if (transcriptReloadTimer !== null) {
    clearTimeout(transcriptReloadTimer);
    transcriptReloadTimer = null;
  }
}

function stopActiveSse(): void {
  if (activeSseManager) {
    activeSseManager.stop();
    activeSseManager = null;
  }
}

function countApprovals(snapshot: ApprovalsSnapshot): number {
  return snapshot.permissions.length + snapshot.asks.length + snapshot.plans.length;
}

function getDefaultDeviceLabel(): string {
  const bridge = getMobileBridge();
  if (bridge.mode !== "native") return "AGY Mobile Web";
  return bridge.platform === "ios" ? "AGY iPhone" : "AGY Android";
}

function extractEventSessionId(event: AcpNormalizedEvent): string | null {
  if ("sessionId" in event && typeof event.sessionId === "string") {
    return event.sessionId;
  }
  if (event.type === "permission_request" || event.type === "ask_question") {
    return event.request.sessionId;
  }
  return null;
}

function upsertToolCall(list: LiveToolCallItem[], item: LiveToolCallItem): LiveToolCallItem[] {
  const idx = list.findIndex((existing) => existing.toolCallId === item.toolCallId);
  if (idx === -1) {
    return [...list, item];
  }
  const next = list.slice();
  next[idx] = { ...next[idx], ...item };
  return next;
}

export interface MobileStoreState {
  // Multi-host profiles
  hosts: HostProfile[];
  activeHostId: string | null;

  // Cloud Relay account & discovered hosts
  relayAccount: RelayAccountSession | null;
  relayHosts: RelayRemoteHost[];
  relayLoading: boolean;
  relayError: string | null;

  // Connection & server metadata
  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  capabilities: RemoteServerCapabilities;
  allowRemoteFullAccess: boolean;
  deviceId: string | null;
  deviceLabel: string | null;

  // Workspace data
  projects: Project[];
  models: ModelOption[];
  defaultModelId: string | null;
  defaultThoughtLevel: string | null;
  sessions: Session[];
  activeSessionId: string | null;

  // Active session views
  transcript: TranscriptViewState;
  liveStream: LiveStreamState;
  diff: SessionDiffState;

  // Global approval center
  approvals: ApprovalsSnapshot;
  pendingApprovalCount: number;

  // Desktop account & model quota snapshot
  quota: QuotaViewState;

  // Voice dictation & TTS preferences / runtime state
  voiceEngine: VoiceEngineMode;
  voiceLanguage: VoiceLanguageCode;
  voiceTtsRate: number;
  speakingBlockId: string | null;

  // Transient feedback
  syncing: boolean;
  lastError: string | null;

  // Actions: Storage & Hosts
  hydrateFromStorage: () => void;
  addOrUpdateHost: (input: HostProfileInput) => HostProfile;
  removeHost: (hostId: string) => void;
  selectHost: (hostId: string | null, options?: { autoConnect?: boolean }) => Promise<void>;
  probeHostLatency: (hostId?: string) => Promise<number | null>;

  // Actions: Auth & Connection
  loginRelay: (input: {
    relayUrl: string;
    username: string;
    password: string;
    register?: boolean;
  }) => Promise<RelayRemoteHost[]>;
  refreshRelayHosts: () => Promise<RelayRemoteHost[]>;
  connectRelayHost: (host: RelayRemoteHost) => Promise<boolean>;
  logoutRelay: () => void;
  pairHost: (input: {
    baseUrl: string;
    code: string;
    name?: string;
    deviceLabel?: string;
    connectionKind?: HostConnectionKind;
  }) => Promise<HostProfile>;
  connectActiveHost: () => Promise<boolean>;
  disconnectHost: () => void;
  logoutActiveHost: (revoke?: boolean) => Promise<void>;
  reconnectSse: () => void;

  // Actions: Sessions & Transcript
  syncAll: () => Promise<void>;
  loadSessions: () => Promise<Session[]>;
  selectSession: (sessionId: string | null) => Promise<void>;
  createSession: (input: CreateSessionPayload) => Promise<Session>;
  updateSession: (sessionId: string, patch: UpdateSessionPayload) => Promise<Session>;
  deleteSession: (sessionId: string) => Promise<void>;
  forkSession: (sessionId: string, title?: string) => Promise<Session>;
  fetchSessionMarkdown: (sessionId: string) => Promise<{ title: string; markdown: string }>;
  loadTranscript: (sessionId?: string) => Promise<void>;
  sendPrompt: (
    text: string,
    sessionId?: string,
    attachmentIds?: string[],
  ) => Promise<SendPromptResponse>;
  uploadAttachment: (input: {
    name: string;
    mimeType: string;
    dataBase64: string;
    type: "image" | "file";
  }) => Promise<UploadedAttachmentResult>;
  cancelTurn: (sessionId?: string) => Promise<void>;

  // Actions: Diff, Quota & Approvals
  loadDiff: (options?: { sessionId?: string; silent?: boolean }) => Promise<void>;
  loadQuota: (options?: { force?: boolean; silent?: boolean }) => Promise<void>;
  loadApprovals: () => Promise<ApprovalsSnapshot>;
  respondPermission: (requestId: string, payload: RespondPermissionPayload) => Promise<void>;
  respondAsk: (requestId: string, payload: RespondAskPayload) => Promise<void>;
  resolvePlan: (approvalId: string, payload: ResolvePlanPayload) => Promise<PlanApproval>;

  // Actions: Voice dictation & TTS
  setVoiceEngine: (engine: VoiceEngineMode) => void;
  setVoiceLanguage: (language: VoiceLanguageCode) => void;
  setVoiceTtsRate: (rate: number) => void;
  transcribeVoice: (input: {
    audioBase64: string;
    mimeType?: string;
    language?: string;
    prompt?: string;
  }) => Promise<VoiceTranscribeResponse>;
  speakBlock: (blockId: string, text: string) => Promise<void>;
  stopSpeaking: () => Promise<void>;

  // Actions: Event dispatch & utility
  translateThought: (text: string, targetLang?: string) => Promise<TranslateThoughtResponse>;
  handleAgyEvent: (event: AcpNormalizedEvent) => void;
  clearError: () => void;
}

function getInitialPersistedState(): PersistedHostStorage {
  return loadPersistedHosts();
}

const initialPersisted = getInitialPersistedState();
const initialRelayAccount = loadPersistedRelay();
const initialVoicePrefs = loadPersistedVoicePrefs();

export const useMobileStore = create<MobileStoreState>((set, get) => {
  const getActiveHost = (): HostProfile | null => {
    const { hosts, activeHostId } = get();
    if (!activeHostId) return null;
    return hosts.find((h) => h.id === activeHostId) ?? null;
  };

  const ensureClientForActiveHost = (): MobileApiClient => {
    const host = getActiveHost();
    if (!host) {
      throw new Error("未选择任何 AGY Desktop 主机");
    }
    if (
      activeApiClient &&
      activeApiClient.baseUrl === host.baseUrl &&
      activeApiClient.getToken() === host.token
    ) {
      return activeApiClient;
    }
    activeApiClient = createApiClient({
      baseUrl: host.baseUrl,
      token: host.token,
      bridge: getMobileBridge(),
    });
    return activeApiClient;
  };

  const updateHostRecord = (hostId: string, patch: Partial<HostProfile>): void => {
    set((state) => {
      const hosts = state.hosts.map((host) =>
        host.id === hostId ? { ...host, ...patch, updatedAt: Date.now() } : host,
      );
      savePersistedHosts(hosts, state.activeHostId);
      return { hosts };
    });
  };

  const handleUnauthorizedError = (message: string) => {
    stopActiveSse();
    clearTranscriptReloadTimer();
    set({
      connectionStatus: "unauthorized",
      connectionError: message,
      lastError: message,
    });
  };

  const scheduleTranscriptReload = (sessionId: string) => {
    clearTranscriptReloadTimer();
    transcriptReloadTimer = setTimeout(() => {
      transcriptReloadTimer = null;
      if (get().activeSessionId === sessionId) {
        void get().loadTranscript(sessionId);
      }
    }, 200);
  };

  return {
    hosts: initialPersisted.hosts,
    activeHostId: initialPersisted.activeHostId,

    relayAccount: initialRelayAccount,
    relayHosts: [],
    relayLoading: false,
    relayError: null,

    connectionStatus: "disconnected",
    connectionError: null,
    capabilities: { ...DEFAULT_REMOTE_CAPABILITIES },
    allowRemoteFullAccess: false,
    deviceId: null,
    deviceLabel: null,

    projects: [],
    models: [],
    defaultModelId: null,
    defaultThoughtLevel: null,
    sessions: [],
    activeSessionId: null,

    transcript: { ...EMPTY_TRANSCRIPT },
    liveStream: { ...EMPTY_LIVE_STREAM },
    diff: { ...EMPTY_DIFF },

    approvals: { ...EMPTY_APPROVALS },
    pendingApprovalCount: 0,
    quota: { ...EMPTY_QUOTA },

    voiceEngine: initialVoicePrefs.voiceEngine,
    voiceLanguage: initialVoicePrefs.voiceLanguage,
    voiceTtsRate: initialVoicePrefs.voiceTtsRate,
    speakingBlockId: null,

    syncing: false,
    lastError: null,

    hydrateFromStorage() {
      const loaded = loadPersistedHosts();
      const voicePrefs = loadPersistedVoicePrefs();
      set({
        hosts: loaded.hosts,
        activeHostId: loaded.activeHostId,
        relayAccount: loadPersistedRelay(),
        voiceEngine: voicePrefs.voiceEngine,
        voiceLanguage: voicePrefs.voiceLanguage,
        voiceTtsRate: voicePrefs.voiceTtsRate,
      });
    },

    async loginRelay(input) {
      set({ relayLoading: true, relayError: null });
      try {
        const account = await loginRelayAccount(input);
        savePersistedRelay(account);
        set({ relayAccount: account });
        const hosts = await fetchRelayHosts(account.relayUrl, account.token);
        set({ relayHosts: hosts, relayLoading: false, relayError: null });
        return hosts;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set({ relayLoading: false, relayError: msg });
        throw err;
      }
    },

    async refreshRelayHosts() {
      const account = get().relayAccount;
      if (!account) return [];
      set({ relayLoading: true, relayError: null });
      try {
        const hosts = await fetchRelayHosts(account.relayUrl, account.token);
        set({ relayHosts: hosts, relayLoading: false, relayError: null });
        return hosts;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set({ relayLoading: false, relayError: msg });
        throw err;
      }
    },

    async connectRelayHost(remoteHost) {
      const account = get().relayAccount;
      if (!account) {
        throw new Error("请先登录云端中继账号");
      }
      const saved = get().addOrUpdateHost({
        name: remoteHost.name,
        baseUrl: remoteHost.proxyBaseUrl,
        connectionKind: "tunnel",
        token: account.token,
        deviceLabel: `${account.username} · Relay`,
      });
      await get().selectHost(saved.id, { autoConnect: true });
      const status = get().connectionStatus;
      return status === "live" || status === "connecting";
    },

    logoutRelay() {
      savePersistedRelay(null);
      set({
        relayAccount: null,
        relayHosts: [],
        relayLoading: false,
        relayError: null,
      });
    },

    addOrUpdateHost(input: HostProfileInput): HostProfile {
      const normalizedUrl = normalizeBaseUrl(input.baseUrl);
      const connectionKind = input.connectionKind ?? inferConnectionKind(normalizedUrl);
      const now = Date.now();
      const { hosts, activeHostId } = get();

      const existing =
        (input.id ? hosts.find((h) => h.id === input.id) : undefined) ??
        hosts.find((h) => h.baseUrl === normalizedUrl);

      if (existing) {
        const updated: HostProfile = {
          ...existing,
          name: input.name?.trim() || existing.name,
          baseUrl: normalizedUrl,
          connectionKind,
          token: input.token !== undefined ? input.token : existing.token,
          deviceId: input.deviceId !== undefined ? input.deviceId : existing.deviceId,
          deviceLabel: input.deviceLabel !== undefined ? input.deviceLabel : existing.deviceLabel,
          updatedAt: now,
        };
        const nextHosts = hosts.map((h) => (h.id === existing.id ? updated : h));
        const nextActiveId = activeHostId ?? updated.id;
        savePersistedHosts(nextHosts, nextActiveId);
        set({ hosts: nextHosts, activeHostId: nextActiveId });
        return updated;
      }

      const created: HostProfile = {
        id: input.id ?? createHostId(),
        name: input.name?.trim() || suggestHostName(normalizedUrl, connectionKind),
        baseUrl: normalizedUrl,
        connectionKind,
        token: input.token ?? null,
        deviceId: input.deviceId ?? null,
        deviceLabel: input.deviceLabel ?? null,
        lastConnectedAt: null,
        latencyMs: null,
        createdAt: now,
        updatedAt: now,
      };
      const nextHosts = [created, ...hosts];
      const nextActiveId = activeHostId ?? created.id;
      savePersistedHosts(nextHosts, nextActiveId);
      set({ hosts: nextHosts, activeHostId: nextActiveId });
      return created;
    },

    removeHost(hostId: string) {
      const { hosts, activeHostId } = get();
      const nextHosts = hosts.filter((h) => h.id !== hostId);
      const removingActive = activeHostId === hostId;
      const nextActiveId = removingActive ? (nextHosts[0]?.id ?? null) : activeHostId;

      if (removingActive) {
        hostConnectSeq += 1;
        stopActiveSse();
        clearTranscriptReloadTimer();
        activeApiClient = null;
      }

      savePersistedHosts(nextHosts, nextActiveId);
      set({
        hosts: nextHosts,
        activeHostId: nextActiveId,
        ...(removingActive
          ? {
              connectionStatus: "disconnected",
              connectionError: null,
              capabilities: { ...DEFAULT_REMOTE_CAPABILITIES },
              allowRemoteFullAccess: false,
              deviceId: null,
              deviceLabel: null,
              projects: [],
              models: [],
              defaultModelId: null,
              defaultThoughtLevel: null,
              sessions: [],
              activeSessionId: null,
              transcript: { ...EMPTY_TRANSCRIPT },
              liveStream: { ...EMPTY_LIVE_STREAM },
              diff: { ...EMPTY_DIFF },
              approvals: { ...EMPTY_APPROVALS },
              pendingApprovalCount: 0,
            }
          : {}),
      });
    },

    async selectHost(hostId: string | null, options?: { autoConnect?: boolean }) {
      const { hosts } = get();
      const target = hostId ? (hosts.find((h) => h.id === hostId) ?? null) : null;

      hostConnectSeq += 1;
      transcriptReqSeq += 1;
      diffReqSeq += 1;
      stopActiveSse();
      clearTranscriptReloadTimer();
      activeApiClient = null;
      notifiedApprovalIds.clear();

      const nextActiveId = target?.id ?? null;
      savePersistedHosts(hosts, nextActiveId);
      set({
        activeHostId: nextActiveId,
        connectionStatus: "disconnected",
        connectionError: null,
        capabilities: { ...DEFAULT_REMOTE_CAPABILITIES },
        allowRemoteFullAccess: false,
        deviceId: target?.deviceId ?? null,
        deviceLabel: target?.deviceLabel ?? null,
        projects: [],
        models: [],
        defaultModelId: null,
        defaultThoughtLevel: null,
        sessions: [],
        activeSessionId: null,
        transcript: { ...EMPTY_TRANSCRIPT },
        liveStream: { ...EMPTY_LIVE_STREAM },
        diff: { ...EMPTY_DIFF },
        approvals: { ...EMPTY_APPROVALS },
        pendingApprovalCount: 0,
        lastError: null,
      });

      if (target?.token && options?.autoConnect !== false) {
        await get().connectActiveHost();
      }
    },

    async probeHostLatency(hostId?: string): Promise<number | null> {
      const targetId = hostId ?? get().activeHostId;
      if (!targetId) return null;
      const host = get().hosts.find((h) => h.id === targetId);
      if (!host) return null;
      try {
        const client = createApiClient({
          baseUrl: host.baseUrl,
          token: host.token,
          bridge: getMobileBridge(),
        });
        const latencyMs = await client.pingLatency();
        updateHostRecord(host.id, { latencyMs });
        return latencyMs;
      } catch {
        return null;
      }
    },

    async pairHost(input) {
      const normalizedUrl = normalizeBaseUrl(input.baseUrl);
      const connectionKind = input.connectionKind ?? inferConnectionKind(normalizedUrl);
      const bridge = getMobileBridge();
      const client = createApiClient({
        baseUrl: normalizedUrl,
        bridge,
      });

      set({ connectionStatus: "connecting", connectionError: null, lastError: null });
      try {
        const label = input.deviceLabel?.trim() || getDefaultDeviceLabel();
        const paired = await client.pair(input.code, label);
        const saved = get().addOrUpdateHost({
          name: input.name,
          baseUrl: normalizedUrl,
          connectionKind,
          token: paired.token,
          deviceId: paired.device.id,
          deviceLabel: paired.device.label,
        });
        void bridge.haptic({ style: "success" });
        await get().selectHost(saved.id, { autoConnect: true });
        return get().hosts.find((h) => h.id === saved.id) ?? saved;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set({
          connectionStatus: "disconnected",
          connectionError: msg,
          lastError: msg,
        });
        void bridge.haptic({ style: "error" });
        throw err;
      }
    },

    async connectActiveHost(): Promise<boolean> {
      const host = getActiveHost();
      if (!host?.token) {
        set({
          connectionStatus: "unauthorized",
          connectionError: "该主机尚未配对，请输入配对码完成配对",
        });
        return false;
      }

      const seq = ++hostConnectSeq;
      stopActiveSse();
      clearTranscriptReloadTimer();

      const client = createApiClient({
        baseUrl: host.baseUrl,
        token: host.token,
        bridge: getMobileBridge(),
      });
      activeApiClient = client;

      set({ connectionStatus: "connecting", connectionError: null, lastError: null });

      const startedAt = Date.now();
      let statusRes: Awaited<ReturnType<MobileApiClient["getStatus"]>>;
      try {
        statusRes = await client.getStatus();
      } catch (err) {
        if (seq !== hostConnectSeq) return false;
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof MobileApiError && err.code === "unauthorized") {
          handleUnauthorizedError(msg);
          return false;
        }
        set({
          connectionStatus: "offline",
          connectionError: msg,
          lastError: msg,
        });
        return false;
      }

      if (seq !== hostConnectSeq) return false;
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const capabilities: RemoteServerCapabilities = {
        ...DEFAULT_REMOTE_CAPABILITIES,
        ...statusRes.capabilities,
      };

      updateHostRecord(host.id, {
        deviceId: statusRes.deviceId,
        deviceLabel: statusRes.label,
        lastConnectedAt: Date.now(),
        latencyMs,
      });

      set({
        capabilities,
        allowRemoteFullAccess: Boolean(statusRes.allowRemoteFullAccess),
        deviceId: statusRes.deviceId,
        deviceLabel: statusRes.label,
        connectionError: null,
      });

      // Load metadata in parallel (non-fatal if optional endpoints disabled)
      const metaTasks: Promise<unknown>[] = [];
      if (capabilities.projects) {
        metaTasks.push(
          client
            .listProjects()
            .then((projects) => {
              if (seq === hostConnectSeq) set({ projects });
            })
            .catch(() => {}),
        );
      }
      if (capabilities.models) {
        metaTasks.push(
          client
            .listModels()
            .then((res) => {
              if (seq === hostConnectSeq) {
                set({
                  models: res.models,
                  defaultModelId: res.defaultModelId,
                  defaultThoughtLevel: res.defaultThoughtLevel,
                });
              }
            })
            .catch(() => {}),
        );
      }
      await Promise.all(metaTasks);
      if (seq !== hostConnectSeq) return false;

      await get().syncAll();
      if (seq !== hostConnectSeq) return false;

      const sse = new SseManager({
        apiClient: client,
        bridge: getMobileBridge(),
        callbacks: {
          onStatusChange: (status, detail) => {
            if (seq !== hostConnectSeq) return;
            set({
              connectionStatus: status,
              ...(detail !== undefined
                ? { connectionError: detail }
                : status === "live"
                  ? { connectionError: null }
                  : {}),
            });
          },
          onEvent: (event) => {
            if (seq !== hostConnectSeq) return;
            get().handleAgyEvent(event);
          },
          onReconnectSync: () => {
            if (seq !== hostConnectSeq) return;
            void get().syncAll();
          },
          onUnauthorized: (msg) => {
            if (seq !== hostConnectSeq) return;
            handleUnauthorizedError(msg);
          },
        },
      });
      activeSseManager = sse;
      sse.start();
      return true;
    },

    disconnectHost() {
      hostConnectSeq += 1;
      stopActiveSse();
      clearTranscriptReloadTimer();
      set({ connectionStatus: "disconnected" });
    },

    async logoutActiveHost(revoke = true) {
      const host = getActiveHost();
      if (host?.token) {
        try {
          const client = ensureClientForActiveHost();
          await client.logout(revoke);
        } catch {
          // Proceed with local cleanup even if server already revoked token
        }
        updateHostRecord(host.id, { token: null, deviceId: null });
      }
      hostConnectSeq += 1;
      stopActiveSse();
      clearTranscriptReloadTimer();
      activeApiClient = null;
      notifiedApprovalIds.clear();
      set({
        connectionStatus: "disconnected",
        connectionError: null,
        deviceId: null,
        projects: [],
        models: [],
        sessions: [],
        activeSessionId: null,
        transcript: { ...EMPTY_TRANSCRIPT },
        liveStream: { ...EMPTY_LIVE_STREAM },
        diff: { ...EMPTY_DIFF },
        approvals: { ...EMPTY_APPROVALS },
        pendingApprovalCount: 0,
        quota: { ...EMPTY_QUOTA },
      });
    },

    reconnectSse() {
      if (activeSseManager) {
        activeSseManager.reconnectNow();
      } else {
        void get().connectActiveHost();
      }
    },

    async syncAll() {
      set({ syncing: true });
      try {
        const client = activeApiClient;
        const statusTask = client
          ? client
              .getStatus()
              .then((statusRes) => {
                set({
                  capabilities: {
                    ...DEFAULT_REMOTE_CAPABILITIES,
                    ...statusRes.capabilities,
                  },
                  allowRemoteFullAccess: Boolean(statusRes.allowRemoteFullAccess),
                  deviceId: statusRes.deviceId,
                  deviceLabel: statusRes.label,
                });
              })
              .catch(() => {})
          : Promise.resolve();
        await Promise.all([statusTask, get().loadSessions(), get().loadApprovals()]);
        if (get().capabilities.quota) {
          void get().loadQuota({ silent: true });
        }
        const sid = get().activeSessionId;
        if (sid) {
          await get().loadTranscript(sid);
          if (get().capabilities.diff) {
            void get().loadDiff({ sessionId: sid, silent: true });
          }
        }
      } finally {
        set({ syncing: false });
      }
    },

    async loadSessions(): Promise<Session[]> {
      const host = getActiveHost();
      if (!host?.token) return [];
      const client = ensureClientForActiveHost();
      try {
        const list = await client.listSessions(true);
        const prevActiveId = get().activeSessionId;
        const firstActive = list.find((s) => !s.archived && !s.isScheduled) ?? list[0] ?? null;
        let nextActiveId = prevActiveId;
        if (!nextActiveId && firstActive) {
          nextActiveId = firstActive.id;
        } else if (nextActiveId && !list.some((s) => s.id === nextActiveId)) {
          nextActiveId = firstActive?.id ?? null;
        }
        set({ sessions: list, activeSessionId: nextActiveId });
        return list;
      } catch (err) {
        if (err instanceof MobileApiError && err.code === "unauthorized") {
          handleUnauthorizedError(err.message);
        } else {
          set({ lastError: err instanceof Error ? err.message : String(err) });
        }
        return get().sessions;
      }
    },

    async selectSession(sessionId: string | null) {
      clearTranscriptReloadTimer();
      transcriptReqSeq += 1;
      diffReqSeq += 1;

      set({
        activeSessionId: sessionId,
        liveStream: { ...EMPTY_LIVE_STREAM },
        diff: { ...EMPTY_DIFF },
        transcript: sessionId ? { ...EMPTY_TRANSCRIPT, loading: true } : { ...EMPTY_TRANSCRIPT },
      });

      if (!sessionId) return;
      await get().loadTranscript(sessionId);
      if (get().activeSessionId === sessionId && get().capabilities.diff) {
        void get().loadDiff({ sessionId, silent: true });
      }
    },

    async createSession(input: CreateSessionPayload): Promise<Session> {
      const client = ensureClientForActiveHost();
      const created = await client.createSession(input);
      set((state) => ({
        sessions: [created, ...state.sessions.filter((s) => s.id !== created.id)],
      }));
      await get().selectSession(created.id);
      return created;
    },

    async updateSession(sessionId: string, patch: UpdateSessionPayload): Promise<Session> {
      const client = ensureClientForActiveHost();
      const updated = await client.updateSession(sessionId, patch);
      set((state) => ({
        sessions: state.sessions.map((s) => (s.id === updated.id ? updated : s)),
        transcript:
          state.transcript.session?.id === updated.id
            ? { ...state.transcript, session: updated }
            : state.transcript,
      }));
      return updated;
    },

    async deleteSession(sessionId: string): Promise<void> {
      const client = ensureClientForActiveHost();
      await client.deleteSession(sessionId);
      const wasActive = get().activeSessionId === sessionId;
      const remaining = get().sessions.filter((s) => s.id !== sessionId);
      const fallback = remaining.find((s) => !s.archived && !s.isScheduled) ?? remaining[0] ?? null;
      set({ sessions: remaining });
      if (wasActive) {
        await get().selectSession(fallback?.id ?? null);
      }
    },

    async forkSession(sessionId: string, title?: string): Promise<Session> {
      const client = ensureClientForActiveHost();
      const forked = await client.forkSession(sessionId, title);
      set((state) => ({
        sessions: [forked, ...state.sessions.filter((s) => s.id !== forked.id)],
      }));
      await get().selectSession(forked.id);
      return forked;
    },

    async fetchSessionMarkdown(sessionId: string): Promise<{ title: string; markdown: string }> {
      const client = ensureClientForActiveHost();
      const data = await client.getTranscript(sessionId);
      const sess = data.session ?? get().sessions.find((s) => s.id === sessionId) ?? null;
      const title = sess?.title || "Untitled Session";
      const lines: string[] = [`# ${title}`, ""];
      for (const b of data.blocks ?? []) {
        const payload = (b.payload ?? {}) as Record<string, unknown>;
        if (b.kind === "text") {
          const text = String(payload.text ?? "").trim();
          if (!text) continue;
          const speaker = b.role === "user" ? "User" : b.role === "assistant" ? "Assistant" : "System";
          lines.push(`## ${speaker}`, "", text, "");
        } else if (b.kind === "tool_call") {
          const toolTitle = String(payload.title ?? payload.toolTitle ?? "Tool");
          lines.push(`> [Tool] ${toolTitle}`, "");
        }
      }
      return { title, markdown: lines.join("\n") };
    },

    async loadTranscript(sessionId?: string) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) return;
      const host = getActiveHost();
      if (!host?.token) return;

      const reqId = ++transcriptReqSeq;
      const client = ensureClientForActiveHost();
      try {
        const data = await client.getTranscript(targetSid);
        // Guard against stale response after rapid session switches
        if (reqId !== transcriptReqSeq || get().activeSessionId !== targetSid) {
          return;
        }
        const shouldClearLive = !data.isRunning || get().liveStream.settling;
        set((state) => ({
          transcript: {
            session: data.session,
            blocks: data.blocks,
            pendingPermissions: data.pendingPermissions,
            pendingAsks: data.pendingAsks,
            pendingPlans: data.pendingPlans,
            isRunning: data.isRunning,
            loading: false,
            error: null,
          },
          ...(shouldClearLive ? { liveStream: { ...EMPTY_LIVE_STREAM } } : {}),
          sessions: data.session
            ? state.sessions.map((s) => (s.id === data.session?.id ? data.session : s))
            : state.sessions,
        }));
      } catch (err) {
        if (reqId !== transcriptReqSeq || get().activeSessionId !== targetSid) {
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof MobileApiError && err.code === "unauthorized") {
          handleUnauthorizedError(msg);
          return;
        }
        set((state) => ({
          transcript: { ...state.transcript, loading: false, error: msg },
          lastError: msg,
        }));
      }
    },

    async sendPrompt(
      text: string,
      sessionId?: string,
      attachmentIds?: string[],
    ): Promise<SendPromptResponse> {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const trimmed = text.trim();
      const hasAttachments = Array.isArray(attachmentIds) && attachmentIds.length > 0;
      if (!trimmed && !hasAttachments) {
        throw new Error("发送内容或附件不能为空");
      }
      const client = ensureClientForActiveHost();
      const result = await client.sendPrompt(targetSid, trimmed, attachmentIds);
      if (get().activeSessionId === targetSid) {
        set((state) => ({
          transcript: { ...state.transcript, isRunning: true },
        }));
        void get().loadTranscript(targetSid);
      }
      return result;
    },

    async uploadAttachment(input) {
      const client = ensureClientForActiveHost();
      return client.uploadAttachment(input);
    },

    async loadQuota(options) {
      const force = Boolean(options?.force);
      const silent = Boolean(options?.silent);
      if (!activeApiClient && !getActiveHost()?.token) return;
      if (!silent) {
        set((state) => ({
          quota: { ...state.quota, loading: true, error: null },
        }));
      }
      try {
        const client = ensureClientForActiveHost();
        const data = await client.getQuota(force);
        set({
          quota: {
            data,
            loading: false,
            error: null,
            fetchedAt: Date.now(),
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!silent) {
          set((state) => ({
            quota: { ...state.quota, loading: false, error: msg },
          }));
        }
      }
    },

    async cancelTurn(sessionId?: string) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) return;
      const client = ensureClientForActiveHost();
      await client.cancelTurn(targetSid);
      void getMobileBridge().haptic({ style: "medium" });
    },

    async loadDiff(options?: { sessionId?: string; silent?: boolean }) {
      const targetSid = options?.sessionId ?? get().activeSessionId;
      if (!targetSid || !get().capabilities.diff) return;
      const host = getActiveHost();
      if (!host?.token) return;

      const reqId = ++diffReqSeq;
      if (!options?.silent) {
        set((state) => ({
          diff: { ...state.diff, loading: true, error: null },
        }));
      }

      const client = ensureClientForActiveHost();
      try {
        const res = await client.getDiff(targetSid);
        if (reqId !== diffReqSeq || get().activeSessionId !== targetSid) {
          return;
        }
        set({
          diff: {
            status: res.status,
            entries: res.entries,
            projectPath: res.projectPath,
            loading: false,
            error: null,
            fetchedAt: Date.now(),
          },
        });
      } catch (err) {
        if (reqId !== diffReqSeq || get().activeSessionId !== targetSid) {
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        set((state) => ({
          diff: { ...state.diff, loading: false, error: msg },
        }));
      }
    },

    async loadApprovals(): Promise<ApprovalsSnapshot> {
      const host = getActiveHost();
      if (!host?.token || !get().capabilities.approvals) {
        return get().approvals;
      }
      const client = ensureClientForActiveHost();
      try {
        const snapshot = await client.listApprovals();
        set({
          approvals: snapshot,
          pendingApprovalCount: countApprovals(snapshot),
        });
        return snapshot;
      } catch (err) {
        if (err instanceof MobileApiError && err.code === "unauthorized") {
          handleUnauthorizedError(err.message);
        }
        return get().approvals;
      }
    },

    async respondPermission(requestId: string, payload: RespondPermissionPayload) {
      const client = ensureClientForActiveHost();
      const bridge = getMobileBridge();
      try {
        await client.respondPermission(requestId, payload);
        void bridge.haptic({ style: "success" });
      } catch (err) {
        if (err instanceof MobileApiError && err.code === "conflict") {
          // Request already being resolved elsewhere; resync cleanly
          await Promise.all([get().loadApprovals(), get().loadTranscript()]);
          return;
        }
        void bridge.haptic({ style: "error" });
        throw err;
      }
      await Promise.all([get().loadApprovals(), get().loadTranscript()]);
    },

    async respondAsk(requestId: string, payload: RespondAskPayload) {
      const client = ensureClientForActiveHost();
      const bridge = getMobileBridge();
      try {
        await client.respondAsk(requestId, payload);
        void bridge.haptic({ style: "success" });
      } catch (err) {
        if (err instanceof MobileApiError && err.code === "conflict") {
          await Promise.all([get().loadApprovals(), get().loadTranscript()]);
          return;
        }
        void bridge.haptic({ style: "error" });
        throw err;
      }
      await Promise.all([get().loadApprovals(), get().loadTranscript()]);
    },

    async resolvePlan(approvalId: string, payload: ResolvePlanPayload): Promise<PlanApproval> {
      const client = ensureClientForActiveHost();
      const bridge = getMobileBridge();
      try {
        const res = await client.resolvePlan(approvalId, payload);
        void bridge.haptic({ style: "success" });
        await Promise.all([get().loadApprovals(), get().loadTranscript()]);
        return res.plan;
      } catch (err) {
        if (err instanceof MobileApiError && err.code === "conflict") {
          await Promise.all([get().loadApprovals(), get().loadTranscript()]);
        } else {
          void bridge.haptic({ style: "error" });
        }
        throw err;
      }
    },

    handleAgyEvent(event: AcpNormalizedEvent) {
      const sid = extractEventSessionId(event);
      const activeSid = get().activeSessionId;

      if (event.type === "text_delta") {
        if (sid !== activeSid) return;
        set((state) => {
          const isNewTurn = Boolean(state.liveStream.turnId && state.liveStream.turnId !== event.turnId);
          const base = isNewTurn ? EMPTY_LIVE_STREAM : state.liveStream;
          return {
            transcript: state.transcript.isRunning
              ? state.transcript
              : { ...state.transcript, isRunning: true },
            liveStream: {
              ...base,
              active: true,
              settling: false,
              turnId: event.turnId,
              startedAt: base.startedAt ?? Date.now(),
              text: base.text + event.delta,
            },
          };
        });
        return;
      }

      if (event.type === "thinking_delta") {
        if (sid !== activeSid) return;
        set((state) => {
          const isNewTurn = Boolean(state.liveStream.turnId && state.liveStream.turnId !== event.turnId);
          const base = isNewTurn ? EMPTY_LIVE_STREAM : state.liveStream;
          return {
            transcript: state.transcript.isRunning
              ? state.transcript
              : { ...state.transcript, isRunning: true },
            liveStream: {
              ...base,
              active: true,
              settling: false,
              turnId: event.turnId,
              startedAt: base.startedAt ?? Date.now(),
              thinking: base.thinking + event.delta,
              timeline: appendThinkingToTimeline(base.timeline, event.delta),
            },
          };
        });
        return;
      }

      if (event.type === "tool_call") {
        if (sid !== activeSid) return;
        const toolItem: LiveToolCallItem = {
          toolCallId: event.toolCallId,
          title: event.title,
          kind: event.kind,
          status: event.status,
          rawInput: event.rawInput,
          output: event.output,
          changedPaths: event.changedPaths,
        };
        set((state) => {
          const isNewTurn = Boolean(state.liveStream.turnId && state.liveStream.turnId !== event.turnId);
          const base = isNewTurn ? EMPTY_LIVE_STREAM : state.liveStream;
          return {
            transcript: state.transcript.isRunning
              ? state.transcript
              : { ...state.transcript, isRunning: true },
            liveStream: {
              ...base,
              active: true,
              settling: false,
              turnId: event.turnId,
              startedAt: base.startedAt ?? Date.now(),
              toolCalls: upsertToolCall(base.toolCalls, toolItem),
              timeline: upsertToolInTimeline(base.timeline, toolItem),
            },
          };
        });
        return;
      }

      if (event.type === "turn_steered") {
        if (sid === activeSid) {
          set((state) => ({
            transcript: { ...state.transcript, isRunning: true },
            liveStream: {
              ...EMPTY_LIVE_STREAM,
              active: true,
              turnId: event.turnId,
              startedAt: Date.now(),
            },
          }));
          if (sid) {
            scheduleTranscriptReload(sid);
          }
        }
        return;
      }

      if (event.type === "runtime_status") {
        if (sid !== activeSid) return;
        set((state) => ({
          liveStream: {
            ...state.liveStream,
            runtimeStatus: event.status,
            runtimeMessage: event.message ?? null,
          },
        }));
        return;
      }

      if (event.type === "turn_started") {
        if (sid === activeSid) {
          clearTranscriptReloadTimer();
          set((state) => ({
            transcript: { ...state.transcript, isRunning: true },
            liveStream: {
              ...EMPTY_LIVE_STREAM,
              active: true,
              turnId: event.turnId,
              startedAt: Date.now(),
            },
          }));
        }
        void get().loadSessions();
        return;
      }

      if (event.type === "turn_completed" || event.type === "error") {
        if (sid === activeSid) {
          set((state) => ({
            transcript: { ...state.transcript, isRunning: false },
            // Keep streamed content visible while transcript reloads to prevent flicker
            liveStream: {
              ...state.liveStream,
              active: false,
              settling: Boolean(
                state.liveStream.text ||
                  state.liveStream.thinking ||
                  state.liveStream.toolCalls.length > 0 ||
                  (state.liveStream.timeline?.length ?? 0) > 0,
              ),
              runtimeStatus: event.type === "error" ? "error" : null,
              runtimeMessage: event.type === "error" ? event.message : null,
            },
          }));
          if (sid) {
            scheduleTranscriptReload(sid);
            if (get().capabilities.diff) {
              void get().loadDiff({ sessionId: sid, silent: true });
            }
          }
        }
        void get().loadSessions();
        void get().loadApprovals();
        return;
      }

      if (event.type === "permission_request") {
        const req = event.request;
        if (!notifiedApprovalIds.has(req.requestId)) {
          notifiedApprovalIds.add(req.requestId);
          const bridge = getMobileBridge();
          void bridge.haptic({ style: "warning" });
          void bridge.notifyApproval({
            title: "需要权限审批",
            body: `${req.toolTitle}${req.reason ? ` · ${req.reason}` : ""}`,
            sessionId: req.sessionId,
            count: get().pendingApprovalCount + 1,
          });
        }
        void get().loadApprovals();
        if (sid && sid === activeSid) {
          scheduleTranscriptReload(sid);
        }
        return;
      }

      if (event.type === "ask_question") {
        const req = event.request;
        if (!notifiedApprovalIds.has(req.requestId)) {
          notifiedApprovalIds.add(req.requestId);
          const bridge = getMobileBridge();
          void bridge.haptic({ style: "warning" });
          void bridge.notifyApproval({
            title: req.title || "Agent 等待你的回复",
            body: req.prompt,
            sessionId: req.sessionId,
            count: get().pendingApprovalCount + 1,
          });
        }
        void get().loadApprovals();
        if (sid && sid === activeSid) {
          scheduleTranscriptReload(sid);
        }
        return;
      }

      if (event.type === "plan_updated") {
        const bridge = getMobileBridge();
        void bridge.haptic({ style: "light" });
        void get().loadApprovals();
        if (sid && sid === activeSid) {
          scheduleTranscriptReload(sid);
        }
        return;
      }

      if (event.type === "config_options_updated") {
        if (Array.isArray(event.models) && event.models.length > 0) {
          set({
            models: event.models,
            defaultModelId: event.currentModelId ?? get().defaultModelId,
            defaultThoughtLevel: event.currentThoughtLevel ?? get().defaultThoughtLevel,
          });
        }
        return;
      }

      if (event.type === "sessions_updated") {
        void get().loadSessions();
        return;
      }

      if (sid && sid === activeSid) {
        scheduleTranscriptReload(sid);
      }
    },

    setVoiceEngine(engine) {
      const next: VoiceEngineMode = engine === "device" ? "device" : "desktop";
      const { voiceLanguage, voiceTtsRate } = get();
      savePersistedVoicePrefs({ voiceEngine: next, voiceLanguage, voiceTtsRate });
      set({ voiceEngine: next });
    },

    setVoiceLanguage(language) {
      const { voiceEngine, voiceTtsRate } = get();
      savePersistedVoicePrefs({ voiceEngine, voiceLanguage: language, voiceTtsRate });
      set({ voiceLanguage: language });
    },

    setVoiceTtsRate(rate) {
      const clamped = Math.max(0.75, Math.min(1.5, Math.round(rate * 100) / 100));
      const { voiceEngine, voiceLanguage } = get();
      savePersistedVoicePrefs({ voiceEngine, voiceLanguage, voiceTtsRate: clamped });
      set({ voiceTtsRate: clamped });
    },

    async transcribeVoice(input) {
      if (!activeApiClient) {
        throw new Error("未连接到 AGY Desktop 主机");
      }
      return activeApiClient.transcribeVoice(input);
    },

    async speakBlock(blockId, text) {
      const bridge = getMobileBridge();
      if (get().speakingBlockId === blockId) {
        await get().stopSpeaking();
        return;
      }
      if (!bridge.speakText) {
        set({ lastError: "当前运行环境不支持语音朗读" });
        return;
      }
      set({ speakingBlockId: blockId });
      try {
        await bridge.speakText({
          text,
          language: get().voiceLanguage,
          rate: get().voiceTtsRate,
          onStateChange: (speaking) => {
            if (!speaking && get().speakingBlockId === blockId) {
              set({ speakingBlockId: null });
            }
          },
        });
      } catch (err) {
        if (get().speakingBlockId === blockId) {
          set({ speakingBlockId: null });
        }
        const msg = err instanceof Error ? err.message : String(err);
        set({ lastError: msg || "语音朗读失败" });
      }
    },

    async stopSpeaking() {
      set({ speakingBlockId: null });
      const bridge = getMobileBridge();
      try {
        await bridge.stopSpeak?.();
      } catch {
        // ignore
      }
    },

    async translateThought(text, targetLang = "zh-CN") {
      const trimmed = text.trim();
      if (!trimmed || !activeApiClient || !get().capabilities.translateThought) {
        return { text, translated: false };
      }
      const cacheKey = `${targetLang}::${text}`;
      const cached = getCachedThoughtTranslation(cacheKey);
      if (cached !== undefined) {
        return { text: cached, translated: true };
      }
      const existing = thoughtTranslationInFlight.get(cacheKey);
      if (existing) {
        return existing;
      }
      const client = activeApiClient;
      const promise = client
        .translateThought(text, targetLang)
        .then((res) => {
          if (res.translated && res.text) {
            setCachedThoughtTranslation(cacheKey, res.text);
          }
          return res;
        })
        .catch(() => ({ text, translated: false }))
        .finally(() => {
          thoughtTranslationInFlight.delete(cacheKey);
        });
      thoughtTranslationInFlight.set(cacheKey, promise);
      return promise;
    },

    clearError() {
      set({ lastError: null, connectionError: null });
    },
  };
});

/**
 * Resets store and runtime controllers between Vitest test cases.
 */
export function resetMobileStoreForTest(): void {
  hostConnectSeq += 1;
  transcriptReqSeq += 1;
  diffReqSeq += 1;
  stopActiveSse();
  clearTranscriptReloadTimer();
  activeApiClient = null;
  notifiedApprovalIds.clear();
  thoughtTranslationCache.clear();
  thoughtTranslationInFlight.clear();
  useMobileStore.setState({
    hosts: [],
    activeHostId: null,
    relayAccount: null,
    relayHosts: [],
    relayLoading: false,
    relayError: null,
    connectionStatus: "disconnected",
    connectionError: null,
    capabilities: { ...DEFAULT_REMOTE_CAPABILITIES },
    allowRemoteFullAccess: false,
    deviceId: null,
    deviceLabel: null,
    projects: [],
    models: [],
    defaultModelId: null,
    defaultThoughtLevel: null,
    sessions: [],
    activeSessionId: null,
    transcript: { ...EMPTY_TRANSCRIPT },
    liveStream: { ...EMPTY_LIVE_STREAM },
    diff: { ...EMPTY_DIFF },
    approvals: { ...EMPTY_APPROVALS },
    pendingApprovalCount: 0,
    quota: { ...EMPTY_QUOTA },
    voiceEngine: DEFAULT_VOICE_PREFS.voiceEngine,
    voiceLanguage: DEFAULT_VOICE_PREFS.voiceLanguage,
    voiceTtsRate: DEFAULT_VOICE_PREFS.voiceTtsRate,
    speakingBlockId: null,
    syncing: false,
    lastError: null,
  });
}
