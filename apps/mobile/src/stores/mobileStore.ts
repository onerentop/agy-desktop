import {
  type BackgroundTaskSummary,
  type CliModelLabel,
  CUSTOM_ORCHESTRATOR_MODEL_ID,
  DEFAULT_NEURAL_TTS_VOICE_ID,
  isAnyOrchestratorModel,
  mergeNormalizedModelCatalog,
  type ModelOption,
  type OrchestratorSettings,
  type PlanApproval,
  type Project,
  type ReviewSnapshot,
  type RollbackResult,
  type Session,
  type SessionOrchestratorOverride,
  type SessionTodo,
  type WorktreeProbeResult,
} from "@agy-desktop/shared";
import { create } from "zustand";
import { createApiClient, type MobileApiClient, MobileApiError } from "../services/apiClient.ts";
import {
  canProbeDirectLan,
  DEFAULT_DIRECT_PROBE_TIMEOUT_MS,
  type DirectRouteMatch,
  probeFastestDirectRoute,
  sanitizeDirectUrls,
} from "../services/directRouteResolver.ts";
import {
  deriveLiveActivitySnapshot,
  hasActiveKeepAliveWorkload,
  LiveActivityDispatcher,
} from "../services/liveActivityController.ts";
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
import { computeReconnectDelayMs, SseManager } from "../services/sseManager.ts";
import {
  playSynthesizedAudioBase64,
  sanitizeTextForSpeech,
  shouldUseDesktopNeuralVoice,
  stopSynthesizedAudio,
} from "../services/voiceService.ts";
import {
  type ApprovalsSnapshot,
  type BgOutputResponse,
  type ConnectionStatus,
  type CreateRemoteTerminalInput,
  type CreateSessionPayload,
  DEFAULT_REMOTE_CAPABILITIES,
  type GitCommitResponse,
  type HostConnectionKind,
  type HostProfile,
  type HostProfileInput,
  type LiveProcessTimelineItem,
  type LiveStreamState,
  type LiveToolCallItem,
  type MobileComputerGrantNeededEvent,
  type MobileComputerStatusResponse,
  type MobileComputerUsePolicyState,
  type MobileSnippetItem,
  type MobileSseEvent,
  type NotificationPrefs,
  type PreviewContentResponse,
  type QuotaViewState,
  type RemotePreviewTarget,
  type RemoteServerCapabilities,
  type RemoteSkillSummary,
  type RemoteTerminalOutputResponse,
  type RemoteTerminalSummary,
  type ResolvePlanPayload,
  type RespondAskPayload,
  type RespondPermissionPayload,
  type SendPromptResponse,
  type SessionDiffState,
  type SessionFileReadResponse,
  type SessionFileSearchResponse,
  type SessionFileTreeResponse,
  type SessionImageReadResponse,
  type SteerPromptResponse,
  type TranscriptViewState,
  type TranslateThoughtResponse,
  type UpdateOrchestratorSettingsPayload,
  type UpdateOrchestratorSettingsResponse,
  type UpdateSessionPayload,
  type UploadedAttachmentResult,
  type VisualRenderContentResponse,
  type VoiceEngineMode,
  type VoiceLanguageCode,
  type VoiceTranscribeResponse,
} from "../types/mobile.ts";

export const MOBILE_HOSTS_STORAGE_KEY = "agy_mobile_hosts_v1";
export const MOBILE_RELAY_STORAGE_KEY = "agy_mobile_relay_v1";
export const MOBILE_VOICE_STORAGE_KEY = "agy_mobile_voice_v1";
export const MOBILE_DRAFTS_STORAGE_KEY = "agy.mobile.drafts.v1";
export const MOBILE_SNIPPETS_STORAGE_KEY = "agy.mobile.snippets.v1";
export const MOBILE_NOTIFY_PREFS_STORAGE_KEY = "agy.mobile.notify_prefs.v1";

const MAX_PERSISTED_DRAFT_CHARS = 8_000;
const MAX_PERSISTED_DRAFTS = 40;
const DRAFT_HOST_SEP = "::";
const DEFAULT_DRAFT_HOST_NS = "__default__";
const LEGACY_DRAFT_HOST_NS = "__legacy__";

function resolveDraftHostNs(hostId: string | null | undefined): string {
  const trimmed = hostId?.trim();
  return trimmed ? trimmed : DEFAULT_DRAFT_HOST_NS;
}

function makeScopedDraftKey(hostId: string | null | undefined, sessionKey: string): string {
  return `${resolveDraftHostNs(hostId)}${DRAFT_HOST_SEP}${sessionKey}`;
}

function parseScopedDraftKey(rawKey: string): { hostNs: string; sessionKey: string } {
  const sepIdx = rawKey.indexOf(DRAFT_HOST_SEP);
  if (sepIdx > 0) {
    return {
      hostNs: rawKey.slice(0, sepIdx),
      sessionKey: rawKey.slice(sepIdx + DRAFT_HOST_SEP.length),
    };
  }
  return {
    hostNs: LEGACY_DRAFT_HOST_NS,
    sessionKey: rawKey,
  };
}

export const DEFAULT_BUILTIN_SNIPPETS: MobileSnippetItem[] = [
  {
    id: "builtin-readonly-audit",
    title: "只读排查并给根因",
    content: "只做只读排查并给出根因、代码证据与最小修复方案，先不要直接修改文件。",
    isBuiltin: true,
  },
  {
    id: "builtin-run-tests",
    title: "运行受影响单测",
    content: "运行受影响范围的类型检查与单元测试，并如实汇报执行结果与失败项。",
    isBuiltin: true,
  },
  {
    id: "builtin-diff-review",
    title: "总结当前改动与风险",
    content: "总结当前工作区的代码改动、潜在回归风险与未覆盖边界。",
    isBuiltin: true,
  },
  {
    id: "builtin-mobile-polish",
    title: "优化移动端样式并构建",
    content: "优化移动端样式与交互体验，完成后执行类型检查与移动端构建验证。",
    isBuiltin: true,
  },
];

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  onApproval: true,
  onComplete: true,
  onError: true,
  liveActivity: true,
};

function createDefaultSnippets(): MobileSnippetItem[] {
  return DEFAULT_BUILTIN_SNIPPETS.map((item) => ({ ...item }));
}

function normalizeDraftMap(raw: Record<string, string>): Record<string, string> {
  const entries: Array<[string, string]> = [];
  for (const [key, val] of Object.entries(raw)) {
    if (!key || typeof val !== "string" || !val) continue;
    entries.push([key, val.slice(0, MAX_PERSISTED_DRAFT_CHARS)]);
  }
  const sliced = entries.slice(-MAX_PERSISTED_DRAFTS);
  const out: Record<string, string> = {};
  for (const [k, v] of sliced) {
    out[k] = v;
  }
  return out;
}

function loadAllPersistedDrafts(): Record<string, string> {
  try {
    const raw = globalThis.localStorage?.getItem(MOBILE_DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k && typeof v === "string" && v) {
        out[k] = v.slice(0, MAX_PERSISTED_DRAFT_CHARS);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeAllPersistedDrafts(all: Record<string, string>): void {
  try {
    if (Object.keys(all).length === 0) {
      globalThis.localStorage?.removeItem(MOBILE_DRAFTS_STORAGE_KEY);
    } else {
      globalThis.localStorage?.setItem(MOBILE_DRAFTS_STORAGE_KEY, JSON.stringify(all));
    }
  } catch {
    // ignore storage quota errors
  }
}

function loadPersistedDraftsForHost(hostId: string | null | undefined): Record<string, string> {
  const all = loadAllPersistedDrafts();
  const targetNs = resolveDraftHostNs(hostId);
  const hostScoped: Record<string, string> = {};
  const legacy: Record<string, string> = {};
  for (const [rawKey, val] of Object.entries(all)) {
    const parsed = parseScopedDraftKey(rawKey);
    if (!parsed.sessionKey) continue;
    if (parsed.hostNs === targetNs) {
      hostScoped[parsed.sessionKey] = val;
    } else if (parsed.hostNs === LEGACY_DRAFT_HOST_NS) {
      legacy[parsed.sessionKey] = val;
    }
  }
  if (Object.keys(hostScoped).length > 0) {
    return normalizeDraftMap(hostScoped);
  }
  return normalizeDraftMap(legacy);
}

function savePersistedDraftsForHost(
  hostId: string | null | undefined,
  drafts: Record<string, string>,
): void {
  const targetNs = resolveDraftHostNs(hostId);
  const existing = loadAllPersistedDrafts();
  const nextAll: Record<string, string> = {};
  for (const [rawKey, val] of Object.entries(existing)) {
    const parsed = parseScopedDraftKey(rawKey);
    if (parsed.hostNs === targetNs || parsed.hostNs === LEGACY_DRAFT_HOST_NS) {
      continue;
    }
    nextAll[rawKey] = val;
  }
  const normalizedHostDrafts = normalizeDraftMap(drafts);
  for (const [sessionKey, val] of Object.entries(normalizedHostDrafts)) {
    nextAll[makeScopedDraftKey(hostId, sessionKey)] = val;
  }
  writeAllPersistedDrafts(nextAll);
}

function deletePersistedDraftsForHost(hostId: string): void {
  const targetNs = resolveDraftHostNs(hostId);
  const existing = loadAllPersistedDrafts();
  const nextAll: Record<string, string> = {};
  for (const [rawKey, val] of Object.entries(existing)) {
    const parsed = parseScopedDraftKey(rawKey);
    if (parsed.hostNs === targetNs) continue;
    nextAll[rawKey] = val;
  }
  writeAllPersistedDrafts(nextAll);
}

function loadPersistedSnippets(): MobileSnippetItem[] {
  try {
    const raw = globalThis.localStorage?.getItem(MOBILE_SNIPPETS_STORAGE_KEY);
    if (!raw) return createDefaultSnippets();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return createDefaultSnippets();
    const valid: MobileSnippetItem[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Partial<MobileSnippetItem>;
      if (typeof rec.id === "string" && rec.id.trim() && typeof rec.title === "string" && typeof rec.content === "string") {
        valid.push({
          id: rec.id.trim(),
          title: rec.title.trim().slice(0, 60) || "未命名指令",
          content: rec.content.slice(0, 4_000),
          ...(rec.isBuiltin ? { isBuiltin: true } : {}),
        });
      }
    }
    return valid;
  } catch {
    return createDefaultSnippets();
  }
}

function savePersistedSnippets(snippets: MobileSnippetItem[]): void {
  try {
    globalThis.localStorage?.setItem(MOBILE_SNIPPETS_STORAGE_KEY, JSON.stringify(snippets));
  } catch {
    // ignore storage quota errors
  }
}

function loadPersistedNotificationPrefs(): NotificationPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(MOBILE_NOTIFY_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_NOTIFICATION_PREFS };
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      onApproval: typeof parsed.onApproval === "boolean" ? parsed.onApproval : true,
      onComplete: typeof parsed.onComplete === "boolean" ? parsed.onComplete : true,
      onError: typeof parsed.onError === "boolean" ? parsed.onError : true,
      liveActivity: typeof parsed.liveActivity === "boolean" ? parsed.liveActivity : true,
    };
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFS };
  }
}

function savePersistedNotificationPrefs(prefs: NotificationPrefs): void {
  try {
    globalThis.localStorage?.setItem(MOBILE_NOTIFY_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

interface PersistedVoicePrefs {
  voiceEngine: VoiceEngineMode;
  voiceLanguage: VoiceLanguageCode;
  voiceTtsRate: number;
  voiceTtsVoice: string;
}

const DEFAULT_VOICE_PREFS: PersistedVoicePrefs = {
  voiceEngine: "desktop",
  voiceLanguage: "auto",
  voiceTtsRate: 1.05,
  voiceTtsVoice: "",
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
    const voiceTtsVoice =
      typeof parsed.voiceTtsVoice === "string" ? parsed.voiceTtsVoice.trim().slice(0, 128) : "";
    return { voiceEngine: engine, voiceLanguage: lang, voiceTtsRate: rate, voiceTtsVoice };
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
  plans: [],
  queuedPrompts: [],
  todos: [],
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

export interface ComposerAttachmentDraft {
  localId: string;
  remoteId: string | null;
  name: string;
  type: "image" | "file";
  sizeBytes: number;
  previewDataUrl?: string;
  uploading: boolean;
  error?: string;
}

// Runtime-scoped non-reactive controllers & sequence guards
let activeApiClient: MobileApiClient | null = null;
let mobileSpeakSeq = 0;
let activeSseManager: SseManager | null = null;
let hostConnectSeq = 0;
let transcriptReqSeq = 0;
let diffReqSeq = 0;
let transcriptReloadTimer: ReturnType<typeof setTimeout> | null = null;
let offlineRetryTimer: ReturnType<typeof setTimeout> | null = null;
let offlineRetryAttempt = 0;
let offlineResumeUnsubscribe: (() => void) | null = null;
const notifiedApprovalIds = new Set<string>();
const notifiedLifecycleKeys = new Set<string>();
const backgroundDirectProbeInFlight = new Set<string>();

function markNotifiedOnce(setRef: Set<string>, key: string): boolean {
  if (setRef.has(key)) return false;
  if (setRef.size >= 200) {
    const oldest = setRef.values().next().value;
    if (oldest !== undefined) setRef.delete(oldest);
  }
  setRef.add(key);
  return true;
}
const MAX_THOUGHT_TRANSLATION_CACHE = 300;
const thoughtTranslationCache = new Map<string, string>();
const thoughtTranslationInFlight = new Map<string, Promise<TranslateThoughtResponse>>();

const MAX_VISUAL_RENDER_CACHE = 60;
const visualRenderCache = new Map<string, VisualRenderContentResponse>();

function makeVisualCacheKey(hostId: string | null, visualId: string): string {
  return `${hostId || "__default__"}::${visualId}`;
}

function getCachedVisualRender(
  hostId: string | null,
  visualId: string,
): VisualRenderContentResponse | undefined {
  const key = makeVisualCacheKey(hostId, visualId);
  const hit = visualRenderCache.get(key);
  if (hit !== undefined) {
    visualRenderCache.delete(key);
    visualRenderCache.set(key, hit);
  }
  return hit;
}

function setCachedVisualRender(
  hostId: string | null,
  visualId: string,
  entry: VisualRenderContentResponse,
): void {
  const key = makeVisualCacheKey(hostId, visualId);
  if (visualRenderCache.has(key)) {
    visualRenderCache.delete(key);
  } else if (visualRenderCache.size >= MAX_VISUAL_RENDER_CACHE) {
    const oldest = visualRenderCache.keys().next().value;
    if (oldest !== undefined) visualRenderCache.delete(oldest);
  }
  visualRenderCache.set(key, entry);
}

function clearVisualRenderCacheForHost(hostId: string | null): void {
  const prefix = `${hostId || "__default__"}::`;
  for (const key of Array.from(visualRenderCache.keys())) {
    if (key.startsWith(prefix)) {
      visualRenderCache.delete(key);
    }
  }
}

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

function clearOfflineReconnectTimer(): void {
  if (offlineRetryTimer !== null) {
    clearTimeout(offlineRetryTimer);
    offlineRetryTimer = null;
  }
}

function clearOfflineReconnect(): void {
  clearOfflineReconnectTimer();
  offlineRetryAttempt = 0;
  if (offlineResumeUnsubscribe) {
    offlineResumeUnsubscribe();
    offlineResumeUnsubscribe = null;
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

function extractEventSessionId(event: MobileSseEvent): string | null {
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
  activeRouteUrl: string | null;
  activeRouteKind: HostConnectionKind | null;
  activeRouteUpgraded: boolean;
  capabilities: RemoteServerCapabilities;
  allowRemoteFullAccess: boolean;
  deviceId: string | null;
  deviceLabel: string | null;

  // Workspace data
  projects: Project[];
  models: ModelOption[];
  defaultModelId: string | null;
  defaultThoughtLevel: string | null;
  orchestratorSettings: OrchestratorSettings | null;
  sessionOrchestratorOverrides: Record<string, SessionOrchestratorOverride>;
  cliModelLabels: CliModelLabel[];
  sessions: Session[];
  activeSessionId: string | null;

  // Active session views
  transcript: TranscriptViewState;
  liveStream: LiveStreamState;
  diff: SessionDiffState;
  draftsBySession: Record<string, string>;
  attachmentsBySession: Record<string, ComposerAttachmentDraft[]>;

  // Global approval center
  approvals: ApprovalsSnapshot;
  pendingApprovalCount: number;

  // Desktop account & model quota snapshot
  quota: QuotaViewState;

  // Computer Use remote lease & emergency stop state
  computerPolicy: MobileComputerUsePolicyState | null;
  computerGrantPrompt: MobileComputerGrantNeededEvent | null;
  computerLastAction: string | null;
  computerBusy: boolean;

  // Voice dictation & TTS preferences / runtime state
  voiceEngine: VoiceEngineMode;
  voiceLanguage: VoiceLanguageCode;
  voiceTtsRate: number;
  voiceTtsVoice: string;
  speakingBlockId: string | null;
  autoSpeakApprovals: boolean;
  handsFreeApproval: boolean;

  // Interactive remote terminal live buffers & monotonic sequence cursors
  terminalBuffers: Record<string, string>;
  terminalSeqs: Record<string, number>;

  // Persisted quick prompt snippets & lifecycle notification preferences
  snippets: MobileSnippetItem[];
  notificationPrefs: NotificationPrefs;

  // Transient feedback
  syncing: boolean;
  lastError: string | null;

  // Actions: Storage & Hosts
  hydrateFromStorage: () => void;
  addOrUpdateHost: (input: HostProfileInput) => HostProfile;
  removeHost: (hostId: string) => void;
  selectHost: (hostId: string | null, options?: { autoConnect?: boolean }) => Promise<void>;
  probeHostLatency: (hostId?: string) => Promise<number | null>;
  setHostPreferDirectLan: (hostId: string, enabled: boolean) => void;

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
  connectActiveHost: (options?: { forcePrimary?: boolean }) => Promise<boolean>;
  disconnectHost: () => void;
  logoutActiveHost: (revoke?: boolean) => Promise<void>;
  reconnectSse: () => void;

  // Actions: Sessions & Transcript
  setSessionDraft: (sessionKey: string, value: string | ((prev: string) => string)) => void;
  setSessionAttachments: (
    sessionKey: string,
    updater:
      | ComposerAttachmentDraft[]
      | ((prev: ComposerAttachmentDraft[]) => ComposerAttachmentDraft[]),
  ) => void;
  clearSessionComposer: (sessionKey: string) => void;
  syncAll: () => Promise<void>;
  loadSessions: () => Promise<Session[]>;
  selectSession: (sessionId: string | null) => Promise<void>;
  createSession: (input: CreateSessionPayload) => Promise<Session>;
  updateSession: (sessionId: string, patch: UpdateSessionPayload) => Promise<Session>;
  updateOrchestratorSettings: (
    payload: UpdateOrchestratorSettingsPayload,
  ) => Promise<UpdateOrchestratorSettingsResponse>;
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
  setVoiceTtsVoice: (voice: string) => void;
  transcribeVoice: (input: {
    audioBase64: string;
    mimeType?: string;
    language?: string;
    prompt?: string;
  }) => Promise<VoiceTranscribeResponse>;
  speakBlock: (blockId: string, text: string, overrideVoice?: string) => Promise<void>;
  stopSpeaking: () => Promise<void>;
  setAutoSpeakApprovals: (enabled: boolean) => void;
  setHandsFreeApproval: (enabled: boolean) => void;

  // Actions: Event dispatch & utility
  translateThought: (text: string, targetLang?: string) => Promise<TranslateThoughtResponse>;
  handleAgyEvent: (event: MobileSseEvent) => void;
  clearError: () => void;

  // Actions: Computer Use remote lease & emergency stop
  refreshComputerStatus: () => Promise<MobileComputerStatusResponse | null>;
  grantComputerLease: (input?: {
    sessionId?: string | null;
    maxSteps?: number;
    ttlSeconds?: number;
  }) => Promise<MobileComputerUsePolicyState>;
  emergencyStopComputer: () => Promise<MobileComputerUsePolicyState>;
  dismissComputerGrantPrompt: () => void;

  // Actions: Snippets & Notification Prefs
  addSnippet: (input: { title: string; content: string }) => MobileSnippetItem;
  updateSnippet: (id: string, patch: { title?: string; content?: string }) => void;
  removeSnippet: (id: string) => void;
  setNotificationPrefs: (patch: Partial<NotificationPrefs>) => void;

  // Actions: Top 1-8 Remote Capabilities
  removeQueuedPrompt: (itemId: string, sessionId?: string) => Promise<void>;
  steerQueuedPrompt: (itemId: string, sessionId?: string) => Promise<SteerPromptResponse>;
  compactSession: (focus?: string, sessionId?: string) => Promise<void>;
  searchSessionFiles: (
    query: string,
    limit?: number,
    sessionId?: string,
  ) => Promise<SessionFileSearchResponse>;
  listSessionSkills: (sessionId?: string) => Promise<RemoteSkillSummary[]>;
  listTurnSnapshots: (sessionId?: string) => Promise<ReviewSnapshot[]>;
  rollbackTurnSnapshot: (turnId: string, sessionId?: string) => Promise<RollbackResult>;
  listSessionTodos: (sessionId?: string) => Promise<SessionTodo[]>;
  listSessionFileTree: (
    dir?: string,
    depth?: number,
    sessionId?: string,
  ) => Promise<SessionFileTreeResponse>;
  readSessionFile: (path: string, sessionId?: string) => Promise<SessionFileReadResponse>;
  readSessionImage: (path: string, sessionId?: string) => Promise<SessionImageReadResponse>;
  listBgProcesses: (all?: boolean, sessionId?: string) => Promise<BackgroundTaskSummary[]>;
  getBgOutput: (id: string) => Promise<BgOutputResponse>;
  stopBgProcess: (id: string) => Promise<{ ok: true; id: string }>;
  probeProjectWorktree: (projectId: string) => Promise<WorktreeProbeResult>;
  commitSessionGit: (
    message: string,
    relPaths?: string[],
    sessionId?: string,
  ) => Promise<GitCommitResponse>;
  listPreviewTargets: (sessionId?: string) => Promise<RemotePreviewTarget[]>;
  issuePreviewProxyUrl: (port: number, path?: string) => Promise<string>;
  fetchPreviewContent: (port: number, path?: string) => Promise<PreviewContentResponse>;
  getVisualRender: (visualId: string) => Promise<VisualRenderContentResponse>;
  listTerminals: () => Promise<{ terminals: RemoteTerminalSummary[]; allowWrite: boolean }>;
  createTerminal: (input?: CreateRemoteTerminalInput) => Promise<RemoteTerminalSummary>;
  getTerminalOutput: (
    id: string,
    options?: { incremental?: boolean },
  ) => Promise<RemoteTerminalOutputResponse>;
  writeTerminal: (id: string, data: string) => Promise<void>;
  writeTerminalRaw: (id: string, data: string) => Promise<void>;
  interruptTerminal: (id: string) => Promise<void>;
  clearTerminalBuffer: (id: string) => Promise<void>;
  closeTerminal: (id: string) => Promise<void>;
}

function getInitialPersistedState(): PersistedHostStorage {
  return loadPersistedHosts();
}

const initialPersisted = getInitialPersistedState();
const initialRelayAccount = loadPersistedRelay();
const initialVoicePrefs = loadPersistedVoicePrefs();
const initialDrafts = loadPersistedDraftsForHost(initialPersisted.activeHostId);
const initialSnippets = loadPersistedSnippets();
const initialNotificationPrefs = loadPersistedNotificationPrefs();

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
    const { activeRouteUpgraded, activeRouteUrl } = get();
    const expectedDirectToken = host.directToken || (!host.relayHostId ? host.token : null);
    if (activeRouteUpgraded && activeRouteUrl && expectedDirectToken) {
      if (
        activeApiClient &&
        activeApiClient.baseUrl === activeRouteUrl &&
        activeApiClient.getToken() === expectedDirectToken &&
        activeApiClient.getE2eeHostPublicKey() === null
      ) {
        return activeApiClient;
      }
      activeApiClient = createApiClient({
        baseUrl: activeRouteUrl,
        token: expectedDirectToken,
        bridge: getMobileBridge(),
        e2eeHostPublicKey: null,
        relayHostId: null,
      });
      return activeApiClient;
    }
    if (
      activeApiClient &&
      activeApiClient.baseUrl === host.baseUrl &&
      activeApiClient.getToken() === host.token &&
      activeApiClient.getE2eeHostPublicKey() === (host.e2eePublicKey ?? null)
    ) {
      return activeApiClient;
    }
    activeApiClient = createApiClient({
      baseUrl: host.baseUrl,
      token: host.token,
      bridge: getMobileBridge(),
      e2eeHostPublicKey: host.e2eePublicKey ?? null,
      relayHostId: host.relayHostId ?? null,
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
    clearOfflineReconnect();
    stopActiveSse();
    clearTranscriptReloadTimer();
    set({
      connectionStatus: "unauthorized",
      connectionError: message,
      lastError: message,
    });
  };

  const startSseForHostConnection = (params: {
    seq: number;
    hostId: string;
    targetClient: MobileApiClient;
    upgradedDirect: boolean;
    bridge: ReturnType<typeof getMobileBridge>;
  }): void => {
    const { seq, hostId, targetClient, upgradedDirect, bridge } = params;
    stopActiveSse();
    let fallbackTriggered = false;
    const sse = new SseManager({
      apiClient: targetClient,
      bridge,
      backgroundGraceMs: bridge.mode === "native" ? 15_000 : 0,
      silentReconnectMs: bridge.mode === "native" ? 2_500 : 2_000,
      shouldKeepAliveInBackground: () => {
        const st = get();
        return hasActiveKeepAliveWorkload({
          prefs: st.notificationPrefs,
          connectionStatus: st.connectionStatus,
          sessions: st.sessions,
          transcriptRunning: st.transcript.isRunning,
          liveStreamActive: st.liveStream.active,
          pendingApprovalCount: st.pendingApprovalCount,
          hasComputerGrantPrompt: Boolean(st.computerGrantPrompt),
          bridge,
        });
      },
      callbacks: {
        onStatusChange: (status, detail) => {
          if (seq !== hostConnectSeq) return;
          if (
            upgradedDirect &&
            !fallbackTriggered &&
            status === "reconnecting" &&
            sse.getReconnectAttempt() >= 2
          ) {
            fallbackTriggered = true;
            void get().connectActiveHost({ forcePrimary: true });
            return;
          }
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
          if (upgradedDirect && !fallbackTriggered) {
            fallbackTriggered = true;
            updateHostRecord(hostId, { directToken: null, directDeviceId: null });
            void get().connectActiveHost({ forcePrimary: true });
            return;
          }
          handleUnauthorizedError(msg);
        },
      },
    });
    activeSseManager = sse;
    sse.start();
  };

  const applyDirectRouteUpgrade = (params: {
    seq: number;
    hostId: string;
    directToken: string;
    match: DirectRouteMatch;
    fallbackCandidateUrls: string[];
    bridge: ReturnType<typeof getMobileBridge>;
  }): boolean => {
    const { seq, hostId, directToken, match, fallbackCandidateUrls, bridge } = params;
    if (seq !== hostConnectSeq || get().activeHostId !== hostId) return false;
    const latestHost = get().hosts.find((h) => h.id === hostId);
    if (!latestHost || latestHost.preferDirectLan === false) return false;

    const upgradedClient = createApiClient({
      baseUrl: match.url,
      token: directToken,
      bridge,
      e2eeHostPublicKey: null,
      relayHostId: null,
    });
    activeApiClient = upgradedClient;
    const refreshedDirectUrls = sanitizeDirectUrls(match.status.directUrls);
    updateHostRecord(hostId, {
      directUrls: refreshedDirectUrls.length > 0 ? refreshedDirectUrls : fallbackCandidateUrls,
      directDeviceId: match.status.deviceId,
      latencyMs: match.latencyMs,
    });
    set({
      activeRouteUrl: match.url,
      activeRouteKind: match.kind,
      activeRouteUpgraded: true,
    });
    startSseForHostConnection({
      seq,
      hostId,
      targetClient: upgradedClient,
      upgradedDirect: true,
      bridge,
    });
    return true;
  };

  const scheduleOfflineReconnect = (expectedSeq: number) => {
    clearOfflineReconnectTimer();
    const delayMs = computeReconnectDelayMs(offlineRetryAttempt);
    offlineRetryAttempt = Math.min(offlineRetryAttempt + 1, 5);

    offlineRetryTimer = setTimeout(() => {
      offlineRetryTimer = null;
      if (expectedSeq !== hostConnectSeq) return;
      if (get().connectionStatus !== "offline") return;
      if (!getActiveHost()?.token) return;
      void get().connectActiveHost();
    }, delayMs);

    if (!offlineResumeUnsubscribe) {
      offlineResumeUnsubscribe = getMobileBridge().onAppResume(() => {
        if (get().connectionStatus !== "offline") return;
        if (!getActiveHost()?.token) return;
        offlineRetryAttempt = 0;
        clearOfflineReconnectTimer();
        void get().connectActiveHost();
      });
    }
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
    activeRouteUrl: null,
    activeRouteKind: null,
    activeRouteUpgraded: false,
    capabilities: { ...DEFAULT_REMOTE_CAPABILITIES },
    allowRemoteFullAccess: false,
    deviceId: null,
    deviceLabel: null,

    projects: [],
    models: [],
    defaultModelId: null,
    defaultThoughtLevel: null,
    orchestratorSettings: null,
    sessionOrchestratorOverrides: {},
    cliModelLabels: [],
    sessions: [],
    activeSessionId: null,

    transcript: { ...EMPTY_TRANSCRIPT },
    liveStream: { ...EMPTY_LIVE_STREAM },
    diff: { ...EMPTY_DIFF },
    draftsBySession: { ...initialDrafts },
    attachmentsBySession: {},

    approvals: { ...EMPTY_APPROVALS },
    pendingApprovalCount: 0,
    quota: { ...EMPTY_QUOTA },
    computerPolicy: null,
    computerGrantPrompt: null,
    computerLastAction: null,
    computerBusy: false,

    voiceEngine: initialVoicePrefs.voiceEngine,
    voiceLanguage: initialVoicePrefs.voiceLanguage,
    voiceTtsRate: initialVoicePrefs.voiceTtsRate,
    voiceTtsVoice: initialVoicePrefs.voiceTtsVoice,
    speakingBlockId: null,
    autoSpeakApprovals: false,
    handsFreeApproval: false,
    terminalBuffers: {},
    terminalSeqs: {},

    snippets: initialSnippets,
    notificationPrefs: { ...initialNotificationPrefs },

    syncing: false,
    lastError: null,

    hydrateFromStorage() {
      const loaded = loadPersistedHosts();
      const voicePrefs = loadPersistedVoicePrefs();
      const drafts = loadPersistedDraftsForHost(loaded.activeHostId);
      const snippets = loadPersistedSnippets();
      const notificationPrefs = loadPersistedNotificationPrefs();
      set({
        hosts: loaded.hosts,
        activeHostId: loaded.activeHostId,
        relayAccount: loadPersistedRelay(),
        draftsBySession: drafts,
        snippets,
        notificationPrefs,
        voiceEngine: voicePrefs.voiceEngine,
        voiceLanguage: voicePrefs.voiceLanguage,
        voiceTtsRate: voicePrefs.voiceTtsRate,
        voiceTtsVoice: voicePrefs.voiceTtsVoice,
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
        relayHostId: remoteHost.hostId,
        e2eePublicKey: remoteHost.e2eePublicKey ?? null,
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
          relayHostId: input.relayHostId !== undefined ? input.relayHostId : existing.relayHostId,
          e2eePublicKey:
            input.e2eePublicKey !== undefined ? input.e2eePublicKey : existing.e2eePublicKey,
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
        relayHostId: input.relayHostId ?? null,
        e2eePublicKey: input.e2eePublicKey ?? null,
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

      deletePersistedDraftsForHost(hostId);
      clearVisualRenderCacheForHost(hostId);

      if (removingActive) {
        hostConnectSeq += 1;
        clearOfflineReconnect();
        stopActiveSse();
        clearTranscriptReloadTimer();
        activeApiClient = null;
        notifiedApprovalIds.clear();
        notifiedLifecycleKeys.clear();
        void get().stopSpeaking();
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
              orchestratorSettings: null,
              sessionOrchestratorOverrides: {},
              cliModelLabels: [],
              sessions: [],
              activeSessionId: null,
              transcript: { ...EMPTY_TRANSCRIPT },
              liveStream: { ...EMPTY_LIVE_STREAM },
              diff: { ...EMPTY_DIFF },
              draftsBySession: loadPersistedDraftsForHost(nextActiveId),
              attachmentsBySession: {},
              approvals: { ...EMPTY_APPROVALS },
              pendingApprovalCount: 0,
              quota: { ...EMPTY_QUOTA },
              computerPolicy: null,
              computerGrantPrompt: null,
              computerLastAction: null,
              computerBusy: false,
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
      clearOfflineReconnect();
      stopActiveSse();
      clearTranscriptReloadTimer();
      activeApiClient = null;
      notifiedApprovalIds.clear();
      notifiedLifecycleKeys.clear();
      void get().stopSpeaking();

      const nextActiveId = target?.id ?? null;
      savePersistedHosts(hosts, nextActiveId);
      set({
        activeHostId: nextActiveId,
        connectionStatus: "disconnected",
        connectionError: null,
        activeRouteUrl: null,
        activeRouteKind: null,
        activeRouteUpgraded: false,
        capabilities: { ...DEFAULT_REMOTE_CAPABILITIES },
        allowRemoteFullAccess: false,
        deviceId: target?.deviceId ?? null,
        deviceLabel: target?.deviceLabel ?? null,
        projects: [],
        models: [],
        defaultModelId: null,
        defaultThoughtLevel: null,
        orchestratorSettings: null,
        sessionOrchestratorOverrides: {},
        cliModelLabels: [],
        sessions: [],
        activeSessionId: null,
        transcript: { ...EMPTY_TRANSCRIPT },
        liveStream: { ...EMPTY_LIVE_STREAM },
        diff: { ...EMPTY_DIFF },
        draftsBySession: loadPersistedDraftsForHost(nextActiveId),
        attachmentsBySession: {},
        approvals: { ...EMPTY_APPROVALS },
        pendingApprovalCount: 0,
        quota: { ...EMPTY_QUOTA },
        computerPolicy: null,
        computerGrantPrompt: null,
        computerLastAction: null,
        computerBusy: false,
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
      const bridge = getMobileBridge();
      const isCurrentActive = targetId === get().activeHostId;
      const currentDirectUrl = isCurrentActive && get().activeRouteUpgraded ? get().activeRouteUrl : null;
      const directToken = host.directToken || (!host.relayHostId ? host.token : null);
      try {
        // If already on an upgraded direct LAN/Tailscale route, probe that fast path first
        if (currentDirectUrl && directToken) {
          const directClient = createApiClient({
            baseUrl: currentDirectUrl,
            token: directToken,
            bridge,
            defaultTimeoutMs: 2_500,
          });
          try {
            const latencyMs = await directClient.pingLatency();
            updateHostRecord(host.id, { latencyMs });
            return latencyMs;
          } catch {
            // Left the LAN/Tailscale network: fall back cleanly to primary host route
            void get().connectActiveHost({ forcePrimary: true });
          }
        }

        // Background opportunistic direct LAN probe: NEVER block latency measurement or add
        // direct-probe timeout overhead when away from home or when Local Network permission is off.
        if (
          isCurrentActive &&
          !currentDirectUrl &&
          host.connectionKind === "tunnel" &&
          host.preferDirectLan !== false &&
          host.directUrls?.length &&
          directToken &&
          canProbeDirectLan(bridge) &&
          !backgroundDirectProbeInFlight.has(host.id)
        ) {
          const probeSeq = hostConnectSeq;
          const candidateUrls = host.directUrls;
          const expectedDeviceId = host.directDeviceId ?? (!host.relayHostId ? host.deviceId : null);
          backgroundDirectProbeInFlight.add(host.id);
          void probeFastestDirectRoute({
            directUrls: candidateUrls,
            token: directToken,
            expectedDeviceId,
            bridge,
            timeoutMs: DEFAULT_DIRECT_PROBE_TIMEOUT_MS,
          })
            .then((match) => {
              if (!match || get().activeRouteUpgraded) return;
              applyDirectRouteUpgrade({
                seq: probeSeq,
                hostId: host.id,
                directToken,
                match,
                fallbackCandidateUrls: candidateUrls,
                bridge,
              });
            })
            .catch(() => {})
            .finally(() => {
              backgroundDirectProbeInFlight.delete(host.id);
            });
        }

        const client = createApiClient({
          baseUrl: host.baseUrl,
          token: host.token,
          bridge,
          e2eeHostPublicKey: host.e2eePublicKey ?? null,
          relayHostId: host.relayHostId ?? null,
        });
        const latencyMs = await client.pingLatency();
        if (!(isCurrentActive && get().activeRouteUpgraded)) {
          updateHostRecord(host.id, { latencyMs });
        }
        return latencyMs;
      } catch {
        return null;
      }
    },

    setHostPreferDirectLan(hostId: string, enabled: boolean) {
      updateHostRecord(hostId, { preferDirectLan: Boolean(enabled) });
      if (get().activeHostId === hostId && get().hosts.find((h) => h.id === hostId)?.token) {
        void get().connectActiveHost({ forcePrimary: !enabled });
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

    async connectActiveHost(options?: { forcePrimary?: boolean }): Promise<boolean> {
      const host = getActiveHost();
      if (!host?.token) {
        set({
          connectionStatus: "unauthorized",
          connectionError: "该主机尚未配对，请输入配对码完成配对",
        });
        return false;
      }

      const seq = ++hostConnectSeq;
      clearOfflineReconnectTimer();
      stopActiveSse();
      clearTranscriptReloadTimer();

      const bridge = getMobileBridge();
      const canPreferDirect =
        !options?.forcePrimary &&
        host.connectionKind === "tunnel" &&
        host.preferDirectLan !== false &&
        canProbeDirectLan(bridge);

      set({
        connectionStatus: "connecting",
        connectionError: null,
        lastError: null,
        activeRouteUrl: host.baseUrl,
        activeRouteKind: host.connectionKind,
        activeRouteUpgraded: false,
      });

      const primaryClient = createApiClient({
        baseUrl: host.baseUrl,
        token: host.token,
        bridge,
        e2eeHostPublicKey: host.e2eePublicKey ?? null,
        relayHostId: host.relayHostId ?? null,
      });

      type StatusResult = Awaited<ReturnType<MobileApiClient["getStatus"]>>;
      type PrimaryAttempt =
        | { ok: true; status: StatusResult; latencyMs: number }
        | { ok: false; err: unknown };

      const primaryStartedAt = Date.now();
      const primaryAttemptPromise: Promise<PrimaryAttempt> = primaryClient
        .getStatus()
        .then((status): PrimaryAttempt => ({
          ok: true,
          status,
          latencyMs: Math.max(1, Date.now() - primaryStartedAt),
        }))
        .catch((err): PrimaryAttempt => ({ ok: false, err }));

      // Start cached direct LAN/Tailscale probe in parallel (600 ms timeout) so same-Wi-Fi
      // reconnects can upgrade immediately WITHOUT ever delaying the primary relay/tunnel route
      // when away from home or when iOS Local Network permission is disabled.
      const cachedDirectToken = host.directToken || (!host.relayHostId ? host.token : null);
      const cachedDirectUrls = sanitizeDirectUrls(host.directUrls);
      const initialDirectProbePromise: Promise<DirectRouteMatch | null> | null =
        canPreferDirect && cachedDirectUrls.length > 0 && cachedDirectToken
          ? probeFastestDirectRoute({
              directUrls: cachedDirectUrls,
              token: cachedDirectToken,
              expectedDeviceId: host.directDeviceId ?? (!host.relayHostId ? host.deviceId : null),
              bridge,
              timeoutMs: DEFAULT_DIRECT_PROBE_TIMEOUT_MS,
            }).catch(() => null)
          : null;

      type InitialConnectWinner =
        | { kind: "direct"; match: DirectRouteMatch; token: string }
        | { kind: "primary"; status: StatusResult; latencyMs: number }
        | { kind: "failed"; err: unknown };

      const winner: InitialConnectWinner = await new Promise<InitialConnectWinner>((resolve) => {
        let settled = false;
        let directDone = initialDirectProbePromise === null;
        let primaryFailure: { err: unknown } | null = null;

        const finish = (result: InitialConnectWinner) => {
          if (settled) return;
          settled = true;
          resolve(result);
        };

        if (initialDirectProbePromise && cachedDirectToken) {
          void initialDirectProbePromise.then((match) => {
            directDone = true;
            if (match) {
              finish({ kind: "direct", match, token: cachedDirectToken });
              return;
            }
            if (primaryFailure) {
              finish({ kind: "failed", err: primaryFailure.err });
            }
          });
        }

        void primaryAttemptPromise.then((attempt) => {
          if (attempt.ok) {
            finish({ kind: "primary", status: attempt.status, latencyMs: attempt.latencyMs });
            return;
          }
          primaryFailure = { err: attempt.err };
          if (directDone) {
            finish({ kind: "failed", err: attempt.err });
          }
        });
      });

      if (seq !== hostConnectSeq) return false;

      let client: MobileApiClient;
      let statusRes: StatusResult;
      let latencyMs: number;
      let activeRouteUrl = host.baseUrl;
      let activeRouteKind: HostConnectionKind = host.connectionKind;
      let activeRouteUpgraded = false;

      if (winner.kind === "direct") {
        client = createApiClient({
          baseUrl: winner.match.url,
          token: winner.token,
          bridge,
          e2eeHostPublicKey: null,
          relayHostId: null,
        });
        statusRes = winner.match.status;
        latencyMs = winner.match.latencyMs;
        activeRouteUrl = winner.match.url;
        activeRouteKind = winner.match.kind;
        activeRouteUpgraded = true;
      } else if (winner.kind === "primary") {
        client = primaryClient;
        statusRes = winner.status;
        latencyMs = winner.latencyMs;
      } else {
        const msg = winner.err instanceof Error ? winner.err.message : String(winner.err);
        if (winner.err instanceof MobileApiError && winner.err.code === "unauthorized") {
          handleUnauthorizedError(msg);
          return false;
        }
        set({
          connectionStatus: "offline",
          connectionError: msg,
          lastError: msg,
        });
        scheduleOfflineReconnect(seq);
        return false;
      }

      if (seq !== hostConnectSeq) return false;
      activeApiClient = client;
      clearOfflineReconnect();
      const capabilities: RemoteServerCapabilities = {
        ...DEFAULT_REMOTE_CAPABILITIES,
        ...statusRes.capabilities,
      };
      const advertisedDirectUrls = sanitizeDirectUrls(statusRes.directUrls);

      updateHostRecord(host.id, {
        deviceId: activeRouteUpgraded ? (host.deviceId ?? statusRes.deviceId) : statusRes.deviceId,
        deviceLabel: statusRes.label,
        ...(advertisedDirectUrls.length > 0 ? { directUrls: advertisedDirectUrls } : {}),
        ...(activeRouteUpgraded ? { directDeviceId: statusRes.deviceId } : {}),
        lastConnectedAt: Date.now(),
        latencyMs,
      });

      set({
        capabilities,
        allowRemoteFullAccess: Boolean(statusRes.allowRemoteFullAccess),
        deviceId: statusRes.deviceId,
        deviceLabel: statusRes.label,
        activeRouteUrl,
        activeRouteKind,
        activeRouteUpgraded,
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
                  orchestratorSettings: res.orchestratorSettings ?? null,
                  sessionOrchestratorOverrides: res.sessionOrchestratorOverrides ?? {},
                  cliModelLabels: res.cliModelLabels ?? [],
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

      startSseForHostConnection({
        seq,
        hostId: host.id,
        targetClient: client,
        upgradedDirect: activeRouteUpgraded,
        bridge,
      });

      // Background opportunistic upgrade: if we connected via public relay/tunnel and desktop
      // advertised LAN/Tailscale URLs, reuse any in-flight direct probe or bootstrap a direct
      // token asynchronously (600 ms timeout) and hot-switch without blocking primary traffic.
      if (
        !activeRouteUpgraded &&
        canPreferDirect &&
        (advertisedDirectUrls.length > 0 || initialDirectProbePromise !== null)
      ) {
        void (async () => {
          try {
            let directToken = cachedDirectToken;
            let directDeviceId = host.directDeviceId ?? (!host.relayHostId ? statusRes.deviceId : null);
            let candidateUrls = advertisedDirectUrls.length > 0 ? advertisedDirectUrls : cachedDirectUrls;

            if (initialDirectProbePromise && directToken) {
              const inFlightMatch = await initialDirectProbePromise;
              if (seq !== hostConnectSeq || get().activeRouteUpgraded) return;
              if (inFlightMatch) {
                applyDirectRouteUpgrade({
                  seq,
                  hostId: host.id,
                  directToken,
                  match: inFlightMatch,
                  fallbackCandidateUrls: candidateUrls,
                  bridge,
                });
                return;
              }
              // Only re-probe if desktop advertised new LAN/Tailscale URLs not covered by the initial probe
              const newlyDiscovered = candidateUrls.filter((u) => !cachedDirectUrls.includes(u));
              if (newlyDiscovered.length === 0) return;
              candidateUrls = newlyDiscovered;
            }

            if (!directToken && capabilities.directBootstrap) {
              const boot = await primaryClient.bootstrapDirectAccess(
                host.deviceLabel ?? getDefaultDeviceLabel(),
              );
              if (seq !== hostConnectSeq) return;
              if (boot?.ok) {
                const bootUrls = sanitizeDirectUrls(boot.directUrls);
                if (bootUrls.length > 0) {
                  candidateUrls = bootUrls;
                }
                if (boot.reuseCurrentToken) {
                  directToken = host.token;
                  directDeviceId = boot.deviceId ?? statusRes.deviceId;
                } else if (boot.directToken) {
                  directToken = boot.directToken;
                  directDeviceId = boot.deviceId ?? null;
                }
                updateHostRecord(host.id, {
                  directUrls: candidateUrls,
                  ...(boot.directToken ? { directToken: boot.directToken } : {}),
                  ...(directDeviceId ? { directDeviceId } : {}),
                });
              }
            }

            if (!directToken || candidateUrls.length === 0 || seq !== hostConnectSeq) return;
            const match = await probeFastestDirectRoute({
              directUrls: candidateUrls,
              token: directToken,
              expectedDeviceId: directDeviceId,
              bridge,
              timeoutMs: DEFAULT_DIRECT_PROBE_TIMEOUT_MS,
            });
            if (!match || seq !== hostConnectSeq || get().activeRouteUpgraded) return;

            applyDirectRouteUpgrade({
              seq,
              hostId: host.id,
              directToken,
              match,
              fallbackCandidateUrls: candidateUrls,
              bridge,
            });
          } catch {
            // Non-fatal: stay smoothly on the working primary relay/tunnel connection
          }
        })();
      }

      return true;
    },

    disconnectHost() {
      hostConnectSeq += 1;
      clearOfflineReconnect();
      stopActiveSse();
      clearTranscriptReloadTimer();
      latestLiveTerminalHint = null;
      liveActivityDispatcher.dismiss(getMobileBridge());
      set({
        connectionStatus: "disconnected",
        activeRouteUrl: null,
        activeRouteKind: null,
        activeRouteUpgraded: false,
        computerPolicy: null,
        computerGrantPrompt: null,
        computerLastAction: null,
        computerBusy: false,
      });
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
        updateHostRecord(host.id, {
          token: null,
          deviceId: null,
          directToken: null,
          directDeviceId: null,
        });
      }
      hostConnectSeq += 1;
      clearOfflineReconnect();
      stopActiveSse();
      clearTranscriptReloadTimer();
      activeApiClient = null;
      notifiedApprovalIds.clear();
      notifiedLifecycleKeys.clear();
      if (host?.id) {
        clearVisualRenderCacheForHost(host.id);
      }
      void get().stopSpeaking();
      set({
        connectionStatus: "disconnected",
        connectionError: null,
        activeRouteUrl: null,
        activeRouteKind: null,
        activeRouteUpgraded: false,
        capabilities: { ...DEFAULT_REMOTE_CAPABILITIES },
        allowRemoteFullAccess: false,
        deviceId: null,
        deviceLabel: null,
        projects: [],
        models: [],
        defaultModelId: null,
        defaultThoughtLevel: null,
        orchestratorSettings: null,
        sessionOrchestratorOverrides: {},
        cliModelLabels: [],
        sessions: [],
        activeSessionId: null,
        transcript: { ...EMPTY_TRANSCRIPT },
        liveStream: { ...EMPTY_LIVE_STREAM },
        diff: { ...EMPTY_DIFF },
        draftsBySession: {},
        attachmentsBySession: {},
        approvals: { ...EMPTY_APPROVALS },
        pendingApprovalCount: 0,
        quota: { ...EMPTY_QUOTA },
        computerPolicy: null,
        computerGrantPrompt: null,
        computerLastAction: null,
        computerBusy: false,
      });
    },

    reconnectSse() {
      if (activeSseManager) {
        activeSseManager.reconnectNow();
      } else {
        offlineRetryAttempt = 0;
        clearOfflineReconnectTimer();
        void get().connectActiveHost();
      }
    },

    setSessionDraft(sessionKey, value) {
      set((state) => {
        const prev = state.draftsBySession[sessionKey] ?? "";
        const rawNext = typeof value === "function" ? value(prev) : value;
        const nextVal = rawNext.slice(0, MAX_PERSISTED_DRAFT_CHARS);
        if (nextVal === prev) return state;
        const nextDrafts = { ...state.draftsBySession };
        delete nextDrafts[sessionKey];
        if (nextVal) {
          nextDrafts[sessionKey] = nextVal;
        }
        const normalized = normalizeDraftMap(nextDrafts);
        savePersistedDraftsForHost(state.activeHostId, normalized);
        return {
          draftsBySession: normalized,
        };
      });
    },

    setSessionAttachments(sessionKey, updater) {
      set((state) => {
        const prev = state.attachmentsBySession[sessionKey] ?? [];
        const nextList = typeof updater === "function" ? updater(prev) : updater;
        return {
          attachmentsBySession: {
            ...state.attachmentsBySession,
            [sessionKey]: nextList,
          },
        };
      });
    },

    clearSessionComposer(sessionKey) {
      set((state) => {
        const nextDrafts = { ...state.draftsBySession };
        const nextAttachments = { ...state.attachmentsBySession };
        delete nextDrafts[sessionKey];
        delete nextAttachments[sessionKey];
        savePersistedDraftsForHost(state.activeHostId, nextDrafts);
        return {
          draftsBySession: nextDrafts,
          attachmentsBySession: nextAttachments,
        };
      });
    },

    async syncAll() {
      const reqSeq = hostConnectSeq;
      const targetHostId = get().activeHostId;
      const isFreshHost = () => reqSeq === hostConnectSeq && get().activeHostId === targetHostId;
      set({ syncing: true });
      try {
        const client = activeApiClient;
        const statusTask = client
          ? client
              .getStatus()
              .then((statusRes) => {
                if (!isFreshHost()) return;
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
        if (!isFreshHost()) return;
        if (get().capabilities.quota) {
          void get().loadQuota({ silent: true });
        }
        if (get().capabilities.computerUse) {
          void get().refreshComputerStatus();
        }
        const sid = get().activeSessionId;
        if (sid) {
          await get().loadTranscript(sid);
          if (!isFreshHost()) return;
          if (get().capabilities.diff) {
            void get().loadDiff({ sessionId: sid, silent: true });
          }
        }
      } finally {
        if (isFreshHost()) {
          set({ syncing: false });
        }
      }
    },

    async loadSessions(): Promise<Session[]> {
      const host = getActiveHost();
      if (!host?.token) return [];
      const reqSeq = hostConnectSeq;
      const targetHostId = host.id;
      const client = ensureClientForActiveHost();
      try {
        const list = await client.listSessions(true);
        if (reqSeq !== hostConnectSeq || get().activeHostId !== targetHostId) {
          return get().sessions;
        }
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
        if (reqSeq !== hostConnectSeq || get().activeHostId !== targetHostId) {
          return get().sessions;
        }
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

    async updateOrchestratorSettings(
      payload: UpdateOrchestratorSettingsPayload,
    ): Promise<UpdateOrchestratorSettingsResponse> {
      const client = ensureClientForActiveHost();
      const updated = await client.updateOrchestratorSettings(payload);
      set({
        orchestratorSettings: updated.orchestratorSettings,
        sessionOrchestratorOverrides: updated.sessionOrchestratorOverrides,
      });
      return updated;
    },

    async deleteSession(sessionId: string): Promise<void> {
      const client = ensureClientForActiveHost();
      await client.deleteSession(sessionId);
      const wasActive = get().activeSessionId === sessionId;
      const remaining = get().sessions.filter((s) => s.id !== sessionId);
      const fallback = remaining.find((s) => !s.archived && !s.isScheduled) ?? remaining[0] ?? null;
      set((state) => {
        const nextDrafts = { ...state.draftsBySession };
        const nextAttachments = { ...state.attachmentsBySession };
        delete nextDrafts[sessionId];
        delete nextAttachments[sessionId];
        savePersistedDraftsForHost(state.activeHostId, nextDrafts);
        return {
          sessions: remaining,
          draftsBySession: nextDrafts,
          attachmentsBySession: nextAttachments,
        };
      });
      if (wasActive) {
        await get().selectSession(fallback?.id ?? null);
      }
      void get().loadApprovals();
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
            plans: Array.isArray(data.plans) ? data.plans : data.pendingPlans,
            queuedPrompts: Array.isArray(data.queuedPrompts) ? data.queuedPrompts : [],
            todos: Array.isArray(data.todos) ? data.todos : [],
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
      const reqSeq = hostConnectSeq;
      const targetHostId = get().activeHostId;
      if (!silent) {
        set((state) => ({
          quota: { ...state.quota, loading: true, error: null },
        }));
      }
      try {
        const client = ensureClientForActiveHost();
        const data = await client.getQuota(force);
        if (reqSeq !== hostConnectSeq || get().activeHostId !== targetHostId) {
          return;
        }
        set({
          quota: {
            data,
            loading: false,
            error: null,
            fetchedAt: Date.now(),
          },
        });
      } catch (err) {
        if (reqSeq !== hostConnectSeq || get().activeHostId !== targetHostId) {
          return;
        }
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
      const reqSeq = hostConnectSeq;
      const targetHostId = host.id;
      const client = ensureClientForActiveHost();
      try {
        const snapshot = await client.listApprovals();
        if (reqSeq !== hostConnectSeq || get().activeHostId !== targetHostId) {
          return get().approvals;
        }
        set({
          approvals: snapshot,
          pendingApprovalCount: countApprovals(snapshot),
        });
        return snapshot;
      } catch (err) {
        if (reqSeq !== hostConnectSeq || get().activeHostId !== targetHostId) {
          return get().approvals;
        }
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

    handleAgyEvent(event: MobileSseEvent) {
      if (event.type === "terminal_data") {
        set((state) => {
          const hasSeq = typeof event.seq === "number" && Number.isFinite(event.seq);
          if (hasSeq && (event.seq as number) <= (state.terminalSeqs[event.id] ?? 0)) {
            return state;
          }
          const prev = state.terminalBuffers[event.id] ?? "";
          const next = (prev + event.chunk).slice(-60_000);
          return {
            terminalBuffers: { ...state.terminalBuffers, [event.id]: next },
            ...(hasSeq
              ? { terminalSeqs: { ...state.terminalSeqs, [event.id]: event.seq as number } }
              : {}),
          };
        });
        return;
      }

      if (event.type === "terminal_exit") {
        set((state) => {
          const prev = state.terminalBuffers[event.id] ?? "";
          const suffix = `\n[进程已退出, exitCode=${event.exitCode ?? "null"}]\n`;
          return {
            terminalBuffers: {
              ...state.terminalBuffers,
              [event.id]: (prev + suffix).slice(-60_000),
            },
          };
        });
        return;
      }

      if (event.type === "computer_policy_changed") {
        set((state) => {
          const policy = event.policy ?? null;
          const grant = policy?.activeGrant ?? null;
          const hasEffectiveGrant = Boolean(
            policy?.enabled &&
              grant &&
              !grant.revoked &&
              grant.expiresAt > Date.now() &&
              grant.stepsUsed < grant.maxSteps,
          );
          return {
            computerPolicy: policy,
            ...(event.lastActionLabel !== undefined
              ? { computerLastAction: event.lastActionLabel }
              : {}),
            computerGrantPrompt: hasEffectiveGrant ? null : state.computerGrantPrompt,
          };
        });
        return;
      }

      if (event.type === "computer_grant_needed") {
        const prompt: MobileComputerGrantNeededEvent = {
          sessionId: event.sessionId ?? null,
          toolName: event.toolName,
          code: event.code,
          reason: event.reason,
          timestamp: event.timestamp,
        };
        set({ computerGrantPrompt: prompt });
        if (get().notificationPrefs.onApproval) {
          const notifyKey = `computer_grant:${prompt.sessionId ?? "global"}:${prompt.timestamp}`;
          if (markNotifiedOnce(notifiedLifecycleKeys, notifyKey)) {
            const bridge = getMobileBridge();
            void bridge.haptic({ style: "warning" });
            void bridge.notifyApproval({
              title: "AI 请求电脑操控授权",
              body: prompt.reason || `请求执行 ${prompt.toolName}`,
              ...(prompt.sessionId ? { sessionId: prompt.sessionId } : {}),
            });
          }
        }
        return;
      }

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
        latestLiveTerminalHint = null;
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

      if (event.type === "queue_updated") {
        if (sid === activeSid) {
          set((state) => ({
            transcript: {
              ...state.transcript,
              queuedPrompts: Array.isArray(event.queue) ? event.queue : [],
            },
          }));
        }
        return;
      }

      if (event.type === "todos_updated") {
        if (sid && sid === activeSid && get().capabilities.todos) {
          void get()
            .listSessionTodos(sid)
            .catch(() => {});
        }
        return;
      }

      if (event.type === "turn_completed" || event.type === "error") {
        const prefs = get().notificationPrefs;
        const matchedSession = sid ? get().sessions.find((s) => s.id === sid) : null;
        const sessTitle = matchedSession?.title?.trim() || "远程会话";
        const isBackground =
          typeof document !== "undefined" && document.visibilityState === "hidden";
        const isForegroundSameSession = !isBackground && Boolean(sid && sid === activeSid);

        if (event.type === "error") {
          latestLiveTerminalHint = {
            phase: "error",
            sessionId: sid,
            title: sessTitle,
            subtitle: event.message || "任务执行异常",
            at: Date.now(),
          };
          if (prefs.onError) {
            const errKey = `error:${sid ?? "global"}:${event.message.slice(0, 80)}`;
            if (markNotifiedOnce(notifiedLifecycleKeys, errKey)) {
              const bridge = getMobileBridge();
              void bridge.haptic({ style: "error" });
              void bridge.notifyApproval({
                title: "任务执行异常",
                body: event.message || sessTitle,
                ...(sid ? { sessionId: sid } : {}),
              });
            }
          }
        } else if (event.status === "error") {
          latestLiveTerminalHint = {
            phase: "error",
            sessionId: sid,
            title: sessTitle,
            subtitle: event.error || "任务执行出错",
            at: Date.now(),
          };
          if (prefs.onError) {
            const errKey = `turn_error:${event.turnId || sid || Date.now()}`;
            if (markNotifiedOnce(notifiedLifecycleKeys, errKey)) {
              const bridge = getMobileBridge();
              void bridge.haptic({ style: "error" });
              void bridge.notifyApproval({
                title: "任务执行出错",
                body: event.error || sessTitle,
                ...(sid ? { sessionId: sid } : {}),
              });
            }
          }
        } else if (event.status === "completed") {
          latestLiveTerminalHint = {
            phase: "completed",
            sessionId: sid,
            title: sessTitle,
            subtitle: `${sessTitle} 已完成本轮回复`,
            at: Date.now(),
          };
          if (prefs.onComplete && !isForegroundSameSession) {
            const doneKey = `turn_done:${event.turnId || sid || Date.now()}`;
            if (markNotifiedOnce(notifiedLifecycleKeys, doneKey)) {
              const bridge = getMobileBridge();
              void bridge.haptic({ style: "success" });
              void bridge.notifyApproval({
                title: "任务已完成",
                body: `${sessTitle} 已完成本轮回复`,
                ...(sid ? { sessionId: sid } : {}),
              });
            }
          }
        }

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
            if (get().capabilities.todos) {
              void get()
                .listSessionTodos(sid)
                .catch(() => {});
            }
          }
        }
        void get().loadSessions();
        void get().loadApprovals();
        return;
      }

      if (event.type === "permission_request") {
        const req = event.request;
        if (get().notificationPrefs.onApproval && markNotifiedOnce(notifiedApprovalIds, req.requestId)) {
          const bridge = getMobileBridge();
          void bridge.haptic({ style: "warning" });
          void bridge.notifyApproval({
            title: "需要权限审批",
            body: `${req.toolTitle}${req.reason ? ` · ${req.reason}` : ""}`,
            sessionId: req.sessionId,
            count: get().pendingApprovalCount + 1,
          });
          if (get().autoSpeakApprovals) {
            const spoken = `需要权限审批，工具 ${req.toolTitle}${req.reason ? `，${req.reason}` : ""}`;
            void get().speakBlock(`approval:${req.requestId}`, spoken);
          }
        }
        void get().loadApprovals();
        if (sid && sid === activeSid) {
          scheduleTranscriptReload(sid);
        }
        return;
      }

      if (event.type === "ask_question") {
        const req = event.request;
        if (get().notificationPrefs.onApproval && markNotifiedOnce(notifiedApprovalIds, req.requestId)) {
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
        void get()
          .loadApprovals()
          .then((snap) => {
            if (!get().notificationPrefs.onApproval) return;
            const pendingPlans = snap.plans.filter(
              (pl) => pl.status === "pending" && (!sid || pl.sessionId === sid),
            );
            for (const pl of pendingPlans) {
              if (markNotifiedOnce(notifiedLifecycleKeys, `plan:${pl.id}`)) {
                void bridge.notifyApproval({
                  title: "新的执行计划待审批",
                  body: pl.title || "请查看并确认执行计划",
                  sessionId: pl.sessionId,
                  count: get().pendingApprovalCount,
                });
              }
            }
          })
          .catch(() => {});
        if (sid && sid === activeSid) {
          scheduleTranscriptReload(sid);
          if (get().capabilities.todos) {
            void get()
              .listSessionTodos(sid)
              .catch(() => {});
          }
        }
        return;
      }

      if (event.type === "config_options_updated") {
        if (Array.isArray(event.models) && event.models.length > 0) {
          const mergedModels = mergeNormalizedModelCatalog(event.models, get().models);
          const currentDefaultModelId = get().defaultModelId;
          const nextDefaultModelId =
            currentDefaultModelId === CUSTOM_ORCHESTRATOR_MODEL_ID
              ? CUSTOM_ORCHESTRATOR_MODEL_ID
              : (event.currentModelId ?? currentDefaultModelId);
          const nextDefaultObj =
            mergedModels.find((m) => m.id === nextDefaultModelId) ?? nextDefaultModelId;
          set({
            models: mergedModels,
            defaultModelId: nextDefaultModelId,
            defaultThoughtLevel: isAnyOrchestratorModel(nextDefaultObj)
              ? null
              : (event.currentThoughtLevel ?? get().defaultThoughtLevel),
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
      const { voiceLanguage, voiceTtsRate, voiceTtsVoice } = get();
      savePersistedVoicePrefs({ voiceEngine: next, voiceLanguage, voiceTtsRate, voiceTtsVoice });
      set({ voiceEngine: next });
    },

    setVoiceLanguage(language) {
      const { voiceEngine, voiceTtsRate, voiceTtsVoice } = get();
      savePersistedVoicePrefs({ voiceEngine, voiceLanguage: language, voiceTtsRate, voiceTtsVoice });
      set({ voiceLanguage: language });
    },

    setVoiceTtsRate(rate) {
      const clamped = Math.max(0.75, Math.min(1.5, Math.round(rate * 100) / 100));
      const { voiceEngine, voiceLanguage, voiceTtsVoice } = get();
      savePersistedVoicePrefs({ voiceEngine, voiceLanguage, voiceTtsRate: clamped, voiceTtsVoice });
      set({ voiceTtsRate: clamped });
    },

    setVoiceTtsVoice(voice) {
      const cleaned = voice.trim().slice(0, 128);
      const { voiceEngine, voiceLanguage, voiceTtsRate } = get();
      savePersistedVoicePrefs({
        voiceEngine,
        voiceLanguage,
        voiceTtsRate,
        voiceTtsVoice: cleaned,
      });
      set({ voiceTtsVoice: cleaned });
    },

    async transcribeVoice(input) {
      if (!activeApiClient) {
        throw new Error("未连接到 AGY Desktop 主机");
      }
      return activeApiClient.transcribeVoice(input);
    },

    async speakBlock(blockId, text, overrideVoice) {
      const bridge = getMobileBridge();
      if (get().speakingBlockId === blockId) {
        await get().stopSpeaking();
        return;
      }
      await get().stopSpeaking();
      const seq = ++mobileSpeakSeq;
      const cleanText = sanitizeTextForSpeech(text);
      if (!cleanText) return;

      set({ speakingBlockId: blockId });

      const targetVoice = overrideVoice !== undefined ? overrideVoice : get().voiceTtsVoice;
      const canUseDesktopNeural = Boolean(
        activeApiClient &&
          get().capabilities.voiceSynthesize &&
          shouldUseDesktopNeuralVoice(targetVoice),
      );

      if (canUseDesktopNeural && activeApiClient) {
        try {
          const synth = await activeApiClient.synthesizeVoice({
            text: cleanText,
            voice: targetVoice || DEFAULT_NEURAL_TTS_VOICE_ID,
            rate: get().voiceTtsRate,
          });
          if (seq !== mobileSpeakSeq) return;
          if (synth.ok && synth.audioBase64) {
            await playSynthesizedAudioBase64({
              audioBase64: synth.audioBase64,
              mimeType: synth.mimeType,
              onStateChange: (speaking) => {
                if (seq === mobileSpeakSeq && !speaking && get().speakingBlockId === blockId) {
                  set({ speakingBlockId: null });
                }
              },
            });
            return;
          }
        } catch {
          if (seq !== mobileSpeakSeq) return;
          // Fall through smoothly to on-device TTS when offline or desktop synthesis fails
        }
      }

      if (seq !== mobileSpeakSeq) return;
      if (!bridge.speakText) {
        if (get().speakingBlockId === blockId) {
          set({ speakingBlockId: null, lastError: "当前运行环境不支持语音朗读" });
        }
        return;
      }
      try {
        await bridge.speakText({
          text: cleanText,
          language: get().voiceLanguage,
          rate: get().voiceTtsRate,
          onStateChange: (speaking) => {
            if (seq === mobileSpeakSeq && !speaking && get().speakingBlockId === blockId) {
              set({ speakingBlockId: null });
            }
          },
        });
      } catch (err) {
        if (seq === mobileSpeakSeq && get().speakingBlockId === blockId) {
          set({ speakingBlockId: null });
        }
        const msg = err instanceof Error ? err.message : String(err);
        set({ lastError: msg || "语音朗读失败" });
      }
    },

    async stopSpeaking() {
      mobileSpeakSeq += 1;
      stopSynthesizedAudio();
      set({ speakingBlockId: null });
      const bridge = getMobileBridge();
      try {
        await bridge.stopSpeak?.();
      } catch {
        // ignore
      }
    },

    setAutoSpeakApprovals(enabled) {
      set({ autoSpeakApprovals: Boolean(enabled) });
    },

    setHandsFreeApproval(enabled) {
      const next = Boolean(enabled);
      set({
        handsFreeApproval: next,
        ...(next ? { autoSpeakApprovals: true } : {}),
      });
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

    async refreshComputerStatus(): Promise<MobileComputerStatusResponse | null> {
      const host = getActiveHost();
      if (!host?.token || !get().capabilities.computerUse) {
        return null;
      }
      const reqSeq = hostConnectSeq;
      const targetHostId = host.id;
      const client = ensureClientForActiveHost();
      try {
        const res = await client.getComputerStatus();
        if (reqSeq !== hostConnectSeq || get().activeHostId !== targetHostId) {
          return null;
        }
        set({
          computerPolicy: res.policy ?? null,
          computerGrantPrompt: res.pendingGrantPrompt ?? null,
          computerLastAction: res.lastActionLabel ?? null,
        });
        return res;
      } catch (err) {
        if (reqSeq !== hostConnectSeq || get().activeHostId !== targetHostId) {
          return null;
        }
        if (err instanceof MobileApiError && err.code === "unauthorized") {
          handleUnauthorizedError(err.message);
        }
        return null;
      }
    },

    async grantComputerLease(input?: {
      sessionId?: string | null;
      maxSteps?: number;
      ttlSeconds?: number;
    }): Promise<MobileComputerUsePolicyState> {
      const host = getActiveHost();
      const reqSeq = hostConnectSeq;
      const targetHostId = host?.id ?? null;
      const client = ensureClientForActiveHost();
      const bridge = getMobileBridge();
      set({ computerBusy: true });
      try {
        const res = await client.grantComputerLease(input);
        if (reqSeq === hostConnectSeq && get().activeHostId === targetHostId) {
          set({
            computerPolicy: res.policy,
            computerGrantPrompt: null,
          });
          void bridge.haptic({ style: "success" });
        }
        return res.policy;
      } catch (err) {
        if (reqSeq === hostConnectSeq && get().activeHostId === targetHostId) {
          if (err instanceof MobileApiError && err.code === "unauthorized") {
            handleUnauthorizedError(err.message);
          } else {
            void bridge.haptic({ style: "error" });
          }
        }
        throw err;
      } finally {
        if (reqSeq === hostConnectSeq && get().activeHostId === targetHostId) {
          set({ computerBusy: false });
        }
      }
    },

    async emergencyStopComputer(): Promise<MobileComputerUsePolicyState> {
      const host = getActiveHost();
      const reqSeq = hostConnectSeq;
      const targetHostId = host?.id ?? null;
      const client = ensureClientForActiveHost();
      const bridge = getMobileBridge();
      set({ computerBusy: true });
      try {
        const res = await client.emergencyStopComputer();
        if (reqSeq === hostConnectSeq && get().activeHostId === targetHostId) {
          set({
            computerPolicy: res.policy,
            computerGrantPrompt: null,
            computerLastAction: null,
          });
          void bridge.haptic({ style: "warning" });
        }
        return res.policy;
      } catch (err) {
        if (reqSeq === hostConnectSeq && get().activeHostId === targetHostId) {
          if (err instanceof MobileApiError && err.code === "unauthorized") {
            handleUnauthorizedError(err.message);
          } else {
            void bridge.haptic({ style: "error" });
          }
        }
        throw err;
      } finally {
        if (reqSeq === hostConnectSeq && get().activeHostId === targetHostId) {
          set({ computerBusy: false });
        }
      }
    },

    dismissComputerGrantPrompt() {
      set({ computerGrantPrompt: null });
    },

    addSnippet(input) {
      const title = input.title.trim().slice(0, 60) || "自定义指令";
      const content = input.content.trim().slice(0, 4_000);
      const item: MobileSnippetItem = {
        id: `snip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        content,
      };
      set((state) => {
        const next = [item, ...state.snippets];
        savePersistedSnippets(next);
        return { snippets: next };
      });
      return item;
    },

    updateSnippet(id, patch) {
      set((state) => {
        const next = state.snippets.map((item) => {
          if (item.id !== id) return item;
          return {
            ...item,
            ...(patch.title !== undefined
              ? { title: patch.title.trim().slice(0, 60) || item.title }
              : {}),
            ...(patch.content !== undefined
              ? { content: patch.content.trim().slice(0, 4_000) }
              : {}),
          };
        });
        savePersistedSnippets(next);
        return { snippets: next };
      });
    },

    removeSnippet(id) {
      set((state) => {
        const next = state.snippets.filter((item) => item.id !== id);
        savePersistedSnippets(next);
        return { snippets: next };
      });
    },

    setNotificationPrefs(patch) {
      set((state) => {
        const next: NotificationPrefs = {
          ...state.notificationPrefs,
          ...patch,
        };
        savePersistedNotificationPrefs(next);
        return { notificationPrefs: next };
      });
    },

    async removeQueuedPrompt(itemId, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const client = ensureClientForActiveHost();
      await client.removeQueuedPrompt(targetSid, itemId);
      if (get().activeSessionId === targetSid) {
        set((state) => ({
          transcript: {
            ...state.transcript,
            queuedPrompts: (state.transcript.queuedPrompts ?? []).filter((q) => q.id !== itemId),
          },
        }));
      }
    },

    async steerQueuedPrompt(itemId, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const client = ensureClientForActiveHost();
      const res = await client.steerQueuedPrompt(targetSid, itemId);
      if (get().activeSessionId === targetSid) {
        set((state) => ({
          transcript: {
            ...state.transcript,
            queuedPrompts: (state.transcript.queuedPrompts ?? []).filter((q) => q.id !== itemId),
          },
        }));
        void get().loadTranscript(targetSid);
      }
      return res;
    },

    async compactSession(focus, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const client = ensureClientForActiveHost();
      await client.compactSession(targetSid, focus);
      if (get().activeSessionId === targetSid) {
        await get().loadTranscript(targetSid);
      }
    },

    async searchSessionFiles(query, limit = 20, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        return { projectPath: null, files: [] };
      }
      const client = ensureClientForActiveHost();
      return client.searchSessionFiles(targetSid, query, limit);
    },

    async listSessionSkills(sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        return [];
      }
      const client = ensureClientForActiveHost();
      return client.listSessionSkills(targetSid);
    },

    async listTurnSnapshots(sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        return [];
      }
      const client = ensureClientForActiveHost();
      return client.listTurnSnapshots(targetSid);
    },

    async rollbackTurnSnapshot(turnId, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const client = ensureClientForActiveHost();
      const res = await client.rollbackTurnSnapshot(targetSid, turnId);
      if (res.ok && get().activeSessionId === targetSid) {
        void get().loadTranscript(targetSid);
        if (get().capabilities.diff) {
          void get().loadDiff({ sessionId: targetSid, silent: true });
        }
      }
      return res;
    },

    async listSessionTodos(sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        return [];
      }
      const client = ensureClientForActiveHost();
      const todos = await client.listSessionTodos(targetSid);
      if (get().activeSessionId === targetSid) {
        set((state) => ({
          transcript: {
            ...state.transcript,
            todos,
          },
        }));
      }
      return todos;
    },

    async listSessionFileTree(dir = "", depth = 2, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        return { projectPath: null, entries: [] };
      }
      const client = ensureClientForActiveHost();
      return client.listSessionFileTree(targetSid, dir, depth);
    },

    async readSessionFile(path, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const client = ensureClientForActiveHost();
      return client.readSessionFile(targetSid, path);
    },

    async readSessionImage(path, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const client = ensureClientForActiveHost();
      return client.readSessionImage(targetSid, path);
    },

    async listBgProcesses(all = false, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        return [];
      }
      const client = ensureClientForActiveHost();
      return client.listBgProcesses(targetSid, all);
    },

    async getBgOutput(id) {
      const client = ensureClientForActiveHost();
      return client.getBgOutput(id);
    },

    async stopBgProcess(id) {
      const client = ensureClientForActiveHost();
      return client.stopBgProcess(id);
    },

    async probeProjectWorktree(projectId) {
      const client = ensureClientForActiveHost();
      return client.probeProjectWorktree(projectId);
    },

    async commitSessionGit(message, relPaths, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const client = ensureClientForActiveHost();
      const res = await client.commitSessionGit(targetSid, message, relPaths);
      if (res.ok && get().activeSessionId === targetSid && get().capabilities.diff) {
        void get().loadDiff({ sessionId: targetSid, silent: true });
      }
      return res;
    },

    async listPreviewTargets(sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        return [];
      }
      const client = ensureClientForActiveHost();
      return client.listPreviewTargets(targetSid);
    },

    async issuePreviewProxyUrl(port, path = "/") {
      const client = ensureClientForActiveHost();
      const { ticket } = await client.issueSseTicket();
      return client.buildPreviewProxyUrl(port, path, ticket);
    },

    async fetchPreviewContent(port, path = "/") {
      const client = ensureClientForActiveHost();
      return client.fetchPreviewHtml(port, path);
    },

    async getVisualRender(visualId) {
      const hostId = get().activeHostId;
      const cached = getCachedVisualRender(hostId, visualId);
      if (cached !== undefined) {
        return cached;
      }
      const client = ensureClientForActiveHost();
      const res = await client.getVisualRender(visualId);
      if (res.ok && res.html) {
        setCachedVisualRender(hostId, visualId, res);
      }
      return res;
    },

    async listTerminals() {
      const client = ensureClientForActiveHost();
      return client.listTerminals();
    },

    async createTerminal(input) {
      const client = ensureClientForActiveHost();
      return client.createTerminal(input);
    },

    async getTerminalOutput(id, options) {
      const client = ensureClientForActiveHost();
      const knownSeq = get().terminalSeqs[id];
      const hasKnownSeq = typeof knownSeq === "number" && Number.isFinite(knownSeq);
      const res = await client.getTerminalOutput(
        id,
        options?.incremental && hasKnownSeq ? { sinceSeq: knownSeq } : undefined,
      );
      set((state) => {
        const prev = state.terminalBuffers[id] ?? "";
        const nextBuffer =
          res.reset === false && typeof res.delta === "string"
            ? (prev + res.delta).slice(-60_000)
            : (res.output ?? "").slice(-60_000);
        const hasResSeq = typeof res.seq === "number" && Number.isFinite(res.seq);
        return {
          terminalBuffers: { ...state.terminalBuffers, [id]: nextBuffer },
          ...(hasResSeq
            ? { terminalSeqs: { ...state.terminalSeqs, [id]: res.seq as number } }
            : {}),
        };
      });
      return res;
    },

    async writeTerminal(id, data) {
      const client = ensureClientForActiveHost();
      await client.writeTerminal(id, data);
    },

    async writeTerminalRaw(id, data) {
      const client = ensureClientForActiveHost();
      await client.writeTerminal(id, data, { raw: true });
    },

    async interruptTerminal(id) {
      const client = ensureClientForActiveHost();
      await client.interruptTerminal(id);
    },

    async clearTerminalBuffer(id) {
      const client = ensureClientForActiveHost();
      await client.clearTerminalBuffer(id);
      set((state) => {
        const nextSeqs = { ...state.terminalSeqs };
        delete nextSeqs[id];
        return {
          terminalBuffers: { ...state.terminalBuffers, [id]: "" },
          terminalSeqs: nextSeqs,
        };
      });
    },

    async closeTerminal(id) {
      const client = ensureClientForActiveHost();
      await client.closeTerminal(id);
      set((state) => {
        const nextBuffers = { ...state.terminalBuffers };
        const nextSeqs = { ...state.terminalSeqs };
        delete nextBuffers[id];
        delete nextSeqs[id];
        return {
          terminalBuffers: nextBuffers,
          terminalSeqs: nextSeqs,
        };
      });
    },
  };
});

const liveActivityDispatcher = new LiveActivityDispatcher();
let latestLiveTerminalHint: {
  phase: "completed" | "error";
  sessionId: string | null;
  title: string;
  subtitle: string;
  at: number;
} | null = null;

function syncLiveActivityFromState(state: MobileStoreState): void {
  const bridge = getMobileBridge();
  const liveEnabled = state.notificationPrefs.liveActivity !== false;
  if (!liveEnabled) {
    latestLiveTerminalHint = null;
    liveActivityDispatcher.dismiss(bridge);
    activeSseManager?.notifyBackgroundPolicyChanged();
    return;
  }

  const snapshot = deriveLiveActivitySnapshot({
    enabled: liveEnabled,
    connectionStatus: state.connectionStatus,
    sessions: state.sessions,
    activeSessionId: state.activeSessionId,
    transcript: state.transcript,
    liveStream: state.liveStream,
    approvals: state.approvals,
    pendingApprovalCount: state.pendingApprovalCount,
    computerGrantPrompt: state.computerGrantPrompt,
    terminalHint: latestLiveTerminalHint,
  });

  liveActivityDispatcher.push(bridge, snapshot);
  activeSseManager?.notifyBackgroundPolicyChanged();
}

useMobileStore.subscribe((state, prevState) => {
  const liveChanged =
    state.notificationPrefs.liveActivity !== prevState.notificationPrefs.liveActivity ||
    state.connectionStatus !== prevState.connectionStatus ||
    state.activeSessionId !== prevState.activeSessionId ||
    state.transcript.isRunning !== prevState.transcript.isRunning ||
    state.transcript.session !== prevState.transcript.session ||
    state.liveStream !== prevState.liveStream ||
    state.sessions !== prevState.sessions ||
    state.approvals !== prevState.approvals ||
    state.pendingApprovalCount !== prevState.pendingApprovalCount ||
    state.computerGrantPrompt !== prevState.computerGrantPrompt;
  if (!liveChanged) return;
  if (state.liveStream.active || state.transcript.isRunning) {
    latestLiveTerminalHint = null;
  }
  syncLiveActivityFromState(state);
});

/**
 * Resets store and runtime controllers between Vitest test cases.
 */
export function resetMobileStoreForTest(): void {
  hostConnectSeq += 1;
  transcriptReqSeq += 1;
  diffReqSeq += 1;
  clearOfflineReconnect();
  stopActiveSse();
  clearTranscriptReloadTimer();
  latestLiveTerminalHint = null;
  liveActivityDispatcher.reset();
  activeApiClient = null;
  notifiedApprovalIds.clear();
  notifiedLifecycleKeys.clear();
  backgroundDirectProbeInFlight.clear();
  thoughtTranslationCache.clear();
  thoughtTranslationInFlight.clear();
  visualRenderCache.clear();
  useMobileStore.setState({
    hosts: [],
    activeHostId: null,
    relayAccount: null,
    relayHosts: [],
    relayLoading: false,
    relayError: null,
    connectionStatus: "disconnected",
    connectionError: null,
    activeRouteUrl: null,
    activeRouteKind: null,
    activeRouteUpgraded: false,
    capabilities: { ...DEFAULT_REMOTE_CAPABILITIES },
    allowRemoteFullAccess: false,
    deviceId: null,
    deviceLabel: null,
    projects: [],
    models: [],
    defaultModelId: null,
    defaultThoughtLevel: null,
    orchestratorSettings: null,
    sessionOrchestratorOverrides: {},
    cliModelLabels: [],
    sessions: [],
    activeSessionId: null,
    transcript: { ...EMPTY_TRANSCRIPT },
    liveStream: { ...EMPTY_LIVE_STREAM },
    diff: { ...EMPTY_DIFF },
    draftsBySession: {},
    attachmentsBySession: {},
    approvals: { ...EMPTY_APPROVALS },
    pendingApprovalCount: 0,
    quota: { ...EMPTY_QUOTA },
    computerPolicy: null,
    computerGrantPrompt: null,
    computerLastAction: null,
    computerBusy: false,
    voiceEngine: DEFAULT_VOICE_PREFS.voiceEngine,
    voiceLanguage: DEFAULT_VOICE_PREFS.voiceLanguage,
    voiceTtsRate: DEFAULT_VOICE_PREFS.voiceTtsRate,
    voiceTtsVoice: DEFAULT_VOICE_PREFS.voiceTtsVoice,
    speakingBlockId: null,
    autoSpeakApprovals: false,
    handsFreeApproval: false,
    terminalBuffers: {},
    terminalSeqs: {},
    snippets: createDefaultSnippets(),
    notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS },
    syncing: false,
    lastError: null,
  });
}
