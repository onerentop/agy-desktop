import {
  type AppConfig,
  DEFAULT_COMMAND_SANDBOX_CONFIG,
  DEFAULT_COST_GUARDRAIL_CONFIG,
  DEFAULT_FLEET_CONFIG,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_SECURITY_PRIVACY_CONFIG,
  DEFAULT_TELEMETRY_CONFIG,
  PI_DEFAULT_SYSTEM_PROMPT,
  type PrismPalette,
  type SlashCommand,
  type ThemeMode,
} from "@agy-desktop/shared";
import type { SessionTelemetry } from "../../lib/contextUsageMetrics.ts";
import type { AppState, NavEntry, SessionWorkPanelState } from "./types.ts";

export const DEFAULT_WORK_PANEL_STATE: SessionWorkPanelState = {
  open: false,
  activeTab: "review",
  selectedFile: null,
  previewUrl: "",
  maximized: false,
};

export const MAX_CACHED_INACTIVE_SESSIONS = 10;
export const MAX_SIDE_CHAT_HISTORY_PER_SESSION = 30;
export const MAX_NAV_HISTORY = 100;
const BOOKMARKED_BLOCKS_STORAGE_KEY = "agy-bookmarked-blocks";

export const DEFAULT_AVAILABLE_COMMANDS: SlashCommand[] = [
  { name: "new", description: "Start a new session" },
  { name: "plan", description: "Switch to Plan mode and draft an implementation plan" },
  { name: "goal", description: "Run an autonomous Goal-driven workflow" },
  { name: "agent", description: "Switch back to standard Agent mode" },
  { name: "clear", description: "Start a fresh session context" },
];

export const DEFAULT_CONFIG: AppConfig = {
  theme: "dark",
  locale: "zh-CN",
  defaultPermissionMode: "ask",
  defaultSessionMode: "agent",
  defaultBackendId: "antigravity",
  agentBackends: [],
  agyBinaryOverride: "",
  authMethod: "oauth-personal",
  cachedModels: [],
  cachedBackendModels: {},
  learnedBackendModelOptions: {},
  cachedAccountTier: null,
  cachedOfficialQuota: null,
  cachedBackendOfficialQuotas: {},
  defaultModelId: null,
  defaultThoughtLevel: null,
  orchestratorSettings: {
    plannerBackendId: null,
    plannerModelId: null,
    plannerThoughtLevel: null,
    executorBackendId: null,
    executorModelId: null,
    executorThoughtLevel: null,
  },
  sessionOrchestratorOverrides: {},
  cachedCliModelLabels: [],
  fontScale: 1,
  showThinking: true,
  autoCollapseThinking: true,
  autoTranslateThinking: true,
  enterToSend: true,
  sidebarRunningIndicators: true,
  showScheduledNav: true,
  activePluginThemeId: null,
  prismPalette: "default",
  prismEffects: false,
  prismContextVial: false,
  prismMascot: false,
  closeBehavior: "ask",
  windowBounds: null,
  keybindings: {},
  keepAwake: false,
  preventScreenSleep: false,
  chatMaxWidth: 960,
  enableRadialMenu: false,
  showFollowUpSuggestions: true,
  autoDelegateSubagents: true,
  disabledSubagentIds: [],
  subagentToolsById: {},
  subagentModelsById: {},
  subagentThoughtLevelsById: {},
  clipboardHistory: [],
  onboardingCompleted: false,
  networkProxy: {
    mode: "system",
    url: "",
    bypass: "localhost,127.0.0.1,::1",
  },
  allowInsecureEndpoints: false,
  s3Sync: {
    endpoint: "",
    region: "us-east-1",
    bucket: "",
    prefix: "agy-desktop/",
    accessKeyId: "",
    forcePathStyle: true,
  },
  maxConcurrentWorkers: 4,
  maxConcurrentBgTasks: 4,
  voice: {
    enabled: true,
    language: "zh-CN",
    inputDeviceId: "",
    sttProvider: "local",
    localModelId: "whisper-small",
    sttEndpoint: "",
    sttModel: "whisper-1",
    ttsEnabled: true,
    ttsVoice: "",
    ttsRate: 1.0,
  },
  lanWebUi: {
    enabled: false,
    port: 39393,
    allowRemoteFullAccess: false,
  },
  systemPrompt: {
    preset: "antigravity-native",
    customPrompt: PI_DEFAULT_SYSTEM_PROMPT,
    stripDefaultCustomizations: false,
    dedupeWorkspaceRules: true,
    injectContextFirstTurnOnly: true,
    respectPiSystemFiles: false,
  },
  longTermMemory: DEFAULT_LONG_TERM_MEMORY_CONFIG,
  fleet: DEFAULT_FLEET_CONFIG,
  securityPrivacy: DEFAULT_SECURITY_PRIVACY_CONFIG,
  commandSandbox: DEFAULT_COMMAND_SANDBOX_CONFIG,
  costGuardrails: DEFAULT_COST_GUARDRAIL_CONFIG,
  telemetry: DEFAULT_TELEMETRY_CONFIG,
  remoteA2aAgents: [],
  mcpServerPolicies: {},
  groupChatPolicies: {},
};

export function pruneRecordBySession<T>(
  record: Record<string, T>,
  keepIds: Set<string>,
  maxInactive = MAX_CACHED_INACTIVE_SESSIONS,
): Record<string, T> {
  const entries = Object.entries(record);
  if (entries.length <= maxInactive + keepIds.size) return record;
  const inactiveKeys = entries.filter(([k]) => !keepIds.has(k)).map(([k]) => k);
  if (inactiveKeys.length <= maxInactive) return record;
  const toDrop = new Set(inactiveKeys.slice(0, inactiveKeys.length - maxInactive));
  const next: Record<string, T> = {};
  for (const [k, v] of entries) {
    if (!toDrop.has(k)) next[k] = v;
  }
  return next;
}

export function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

export function pushNavHistory(
  history: NavEntry[],
  navIndex: number,
  sessionId: string | null,
): { navHistory: NavEntry[]; navIndex: number } {
  const base = history.slice(0, navIndex + 1);
  const current = base[base.length - 1];
  if (current?.sessionId !== sessionId) {
    base.push({ sessionId });
  }
  const trimmed = base.length > MAX_NAV_HISTORY ? base.slice(base.length - MAX_NAV_HISTORY) : base;
  return {
    navHistory: trimmed,
    navIndex: trimmed.length - 1,
  };
}

export function isSessionKnown(state: AppState, sessionId: string): boolean {
  if (state.activeSessionId === sessionId || state.splitSessionId === sessionId) {
    return true;
  }
  if (state.sessions.length === 0) {
    return true;
  }
  return state.sessions.some((item) => item.id === sessionId);
}

export function persistWorkPanelForSession(
  state: AppState,
  patch: Partial<SessionWorkPanelState>,
): Partial<AppState> {
  const sid = state.activeSessionId;
  const current: SessionWorkPanelState = {
    open: state.workPanelOpen,
    activeTab: state.workPanelTab,
    selectedFile: state.workPanelSelectedFile,
    previewUrl: state.workPanelPreviewUrl,
    maximized: state.workPanelMaximized,
    ...patch,
  };
  return {
    workPanelOpen: current.open,
    workPanelTab: current.activeTab,
    workPanelSelectedFile: current.selectedFile,
    workPanelPreviewUrl: current.previewUrl,
    workPanelMaximized: current.maximized,
    ...(sid
      ? {
          workPanelBySession: {
            ...state.workPanelBySession,
            [sid]: current,
          },
        }
      : {}),
  };
}

export function resolveDark(theme: ThemeMode): boolean {
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  return theme === "dark" || (theme === "system" && prefersDark);
}

export function resolvePrismDark(palette: PrismPalette): boolean | null {
  if (palette === "deep-obsidian" || palette === "warm-charcoal") return true;
  if (palette === "light-crystal" || palette === "warm-alabaster") return false;
  return null;
}

export function withThemeTransitionSuppression(fn: () => void): void {
  if (typeof document === "undefined" || !document.head) {
    fn();
    return;
  }
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{transition:none !important}";
  document.head.appendChild(style);
  try {
    fn();
    void document.body?.offsetHeight;
  } finally {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          style.remove();
        });
      });
    } else {
      style.remove();
    }
  }
}

export function applyDocumentTheme(
  theme: ThemeMode,
  prismPalette: PrismPalette = "default",
): boolean {
  const prismDark = resolvePrismDark(prismPalette);
  const isDark = prismDark !== null ? prismDark : resolveDark(theme);
  if (typeof document === "undefined") return isDark;
  const nextTheme = isDark ? "dark" : "light";
  const prevTheme = document.documentElement.dataset.theme;
  const apply = () => {
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.dataset.theme = nextTheme;
  };
  if (prevTheme !== undefined && prevTheme !== nextTheme) {
    withThemeTransitionSuppression(apply);
  } else {
    apply();
  }
  return isDark;
}

export function applyPrismAppearance(palette: PrismPalette, effects: boolean): void {
  if (typeof document === "undefined") return;
  const prevPalette = document.documentElement.dataset.prismPalette;
  const apply = () => {
    document.documentElement.dataset.prismPalette = palette;
    document.documentElement.dataset.prismEffects = effects ? "on" : "off";
  };
  if (prevPalette !== undefined && prevPalette !== palette) {
    withThemeTransitionSuppression(apply);
  } else {
    apply();
  }
}

export function applyFontScale(scale: number): void {
  const clamped = Math.min(1.5, Math.max(0.8, Number.isFinite(scale) ? scale : 1));
  document.documentElement.style.setProperty("--font-scale", String(clamped));
}

export function loadBookmarkedBlocks(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(BOOKMARKED_BLOCKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const result: Record<string, string[]> = {};
    for (const [sid, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(list)) {
        const clean = list.filter((x): x is string => typeof x === "string" && x.length > 0);
        if (clean.length > 0) result[sid] = clean;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function resetActiveTurnTelemetry(
  prevTel: SessionTelemetry,
  activeTurnStartedAt: number | null,
): SessionTelemetry {
  return {
    ...prevTel,
    activeTurnStartedAt,
    activeFirstTokenAt: null,
    activeLastTokenAt: null,
    activeLiveOutputChars: 0,
    activeLiveThinkingChars: 0,
    activeToolStarts: {},
    activeToolWindowStartedAt: null,
    activeToolElapsedMs: 0,
    activeNetworkElapsedMs: 0,
    activePostToolWaitStartedAt: null,
    activeTurnOutputTokens: 0,
    activeTurnThinkingTokens: 0,
  };
}

export function saveBookmarkedBlocks(map: Record<string, string[]>): void {
  try {
    window.localStorage.setItem(BOOKMARKED_BLOCKS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota failures
  }
}
