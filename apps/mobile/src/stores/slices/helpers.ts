import { isSameOriginUrl } from "@agy-desktop/client-runtime";
import { getMobileBridge } from "../../services/nativeBridge.ts";
import type { RelayAccountSession } from "../../services/relayClient.ts";
import type {
  ApprovalsSnapshot,
  HostProfile,
  LiveProcessTimelineItem,
  LiveStreamState,
  LiveToolCallItem,
  MobileSnippetItem,
  MobileSseEvent,
  NotificationPrefs,
  QuotaViewState,
  SessionDiffState,
  TranscriptViewState,
  VoiceEngineMode,
  VoiceLanguageCode,
} from "../../types/mobile.ts";
import type { PersistedHostStorage, PersistedVoicePrefs } from "./types.ts";

export const MOBILE_HOSTS_STORAGE_KEY = "agy_mobile_hosts_v1";
export const MOBILE_RELAY_STORAGE_KEY = "agy_mobile_relay_v1";
export const MOBILE_VOICE_STORAGE_KEY = "agy_mobile_voice_v1";
export const MOBILE_DRAFTS_STORAGE_KEY = "agy.mobile.drafts.v1";
export const MOBILE_SNIPPETS_STORAGE_KEY = "agy.mobile.snippets.v1";
export const MOBILE_NOTIFY_PREFS_STORAGE_KEY = "agy.mobile.notify_prefs.v1";

export const MAX_PERSISTED_DRAFT_CHARS = 8_000;
const MAX_PERSISTED_DRAFTS = 40;
const DRAFT_HOST_SEP = "::";
const DEFAULT_DRAFT_HOST_NS = "__default__";
const LEGACY_DRAFT_HOST_NS = "__legacy__";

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

export const DEFAULT_VOICE_PREFS: PersistedVoicePrefs = {
  voiceEngine: "desktop",
  voiceLanguage: "auto",
  voiceTtsRate: 1.05,
  voiceTtsVoice: "",
};

export const EMPTY_LIVE_STREAM: LiveStreamState = {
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

export const EMPTY_TRANSCRIPT: TranscriptViewState = {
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

export const EMPTY_DIFF: SessionDiffState = {
  status: null,
  entries: [],
  projectPath: null,
  loading: false,
  error: null,
  fetchedAt: null,
};

export const EMPTY_APPROVALS: ApprovalsSnapshot = {
  permissions: [],
  asks: [],
  plans: [],
};

export const EMPTY_QUOTA: QuotaViewState = {
  data: null,
  loading: false,
  error: null,
  fetchedAt: null,
};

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

export function createDefaultSnippets(): MobileSnippetItem[] {
  return DEFAULT_BUILTIN_SNIPPETS.map((item) => ({ ...item }));
}

export function normalizeDraftMap(raw: Record<string, string>): Record<string, string> {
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

export function loadPersistedDraftsForHost(
  hostId: string | null | undefined,
): Record<string, string> {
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

export function savePersistedDraftsForHost(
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

export function deletePersistedDraftsForHost(hostId: string): void {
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

export function loadPersistedSnippets(): MobileSnippetItem[] {
  try {
    const raw = globalThis.localStorage?.getItem(MOBILE_SNIPPETS_STORAGE_KEY);
    if (!raw) return createDefaultSnippets();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return createDefaultSnippets();
    const valid: MobileSnippetItem[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Partial<MobileSnippetItem>;
      if (
        typeof rec.id === "string" &&
        rec.id.trim() &&
        typeof rec.title === "string" &&
        typeof rec.content === "string"
      ) {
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

export function savePersistedSnippets(snippets: MobileSnippetItem[]): void {
  try {
    globalThis.localStorage?.setItem(MOBILE_SNIPPETS_STORAGE_KEY, JSON.stringify(snippets));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPersistedNotificationPrefs(): NotificationPrefs {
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

export function savePersistedNotificationPrefs(prefs: NotificationPrefs): void {
  try {
    globalThis.localStorage?.setItem(MOBILE_NOTIFY_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPersistedVoicePrefs(): PersistedVoicePrefs {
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

export function savePersistedVoicePrefs(prefs: PersistedVoicePrefs): void {
  try {
    globalThis.localStorage?.setItem(MOBILE_VOICE_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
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

export function loadPersistedHosts(): PersistedHostStorage {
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

export function savePersistedHosts(hosts: HostProfile[], activeHostId: string | null): void {
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    const payload: PersistedHostStorage = { hosts, activeHostId };
    storage.setItem(MOBILE_HOSTS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPersistedRelay(): RelayAccountSession | null {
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

export function savePersistedRelay(session: RelayAccountSession | null): void {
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

export function appendThinkingToTimeline(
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

export function upsertToolInTimeline(
  prev: LiveProcessTimelineItem[] | undefined,
  item: LiveToolCallItem,
): LiveProcessTimelineItem[] {
  const list = prev ? prev.slice() : [];
  const idx = list.findIndex(
    (entry) => entry.kind === "tool" && entry.tool.toolCallId === item.toolCallId,
  );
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

export function upsertToolCall(
  list: LiveToolCallItem[],
  item: LiveToolCallItem,
): LiveToolCallItem[] {
  const idx = list.findIndex((existing) => existing.toolCallId === item.toolCallId);
  if (idx === -1) {
    return [...list, item];
  }
  const next = list.slice();
  const prev = next[idx];
  next[idx] = prev ? { ...prev, ...item } : item;
  return next;
}

export function countApprovals(snapshot: ApprovalsSnapshot): number {
  return snapshot.permissions.length + snapshot.asks.length + snapshot.plans.length;
}

export function hasHostAuth(
  host: Pick<HostProfile, "baseUrl" | "token"> | null | undefined,
  currentOrigin?: string | null,
): boolean {
  if (!host) return false;
  if (host.token?.trim()) return true;
  if (!host.baseUrl) return false;
  if (currentOrigin !== undefined) {
    return isSameOriginUrl(host.baseUrl, currentOrigin);
  }
  return isSameOriginUrl(host.baseUrl);
}

export function getDefaultDeviceLabel(): string {
  const bridge = getMobileBridge();
  if (bridge.mode !== "native") return "AGY Mobile Web";
  return bridge.platform === "ios" ? "AGY iPhone" : "AGY Android";
}

export function extractEventSessionId(event: MobileSseEvent): string | null {
  if ("sessionId" in event && typeof event.sessionId === "string") {
    return event.sessionId;
  }
  if (event.type === "permission_request" || event.type === "ask_question") {
    return event.request.sessionId;
  }
  return null;
}

export function createHostId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `host_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function markNotifiedOnce(setRef: Set<string>, key: string): boolean {
  if (setRef.has(key)) return false;
  if (setRef.size >= 200) {
    const oldest = setRef.values().next().value;
    if (oldest !== undefined) setRef.delete(oldest);
  }
  setRef.add(key);
  return true;
}
