import type {
  AcpNormalizedEvent,
  AgyBinaryStatus,
  AppConfig,
  AttachmentInput,
  AuthStatus,
  ModelOption,
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
  Project,
  QueuedPromptItem,
  ReviewStatusResult,
  Session,
  SessionMode,
  SlashCommand,
  ThemeMode,
  TodoStep,
  TranscriptBlock,
  Turn,
} from "@agy-desktop/shared";
import { create } from "zustand";
import { i18n } from "../lib/i18n.ts";

export type WorkPanelTab = "review" | "files" | "preview";
export type SessionSortMode = "recent" | "created" | "oldest" | "name";
export type SettingsSectionId =
  | "appearance"
  | "conversation"
  | "shortcuts"
  | "behavior"
  | "models-auth"
  | "projects"
  | "system-info";

export interface LiveToolCall {
  toolCallId: string;
  title: string;
  kind: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  rawInput?: Record<string, unknown>;
  output?: string;
  changedPaths?: string[];
}

export interface ToastItem {
  id: string;
  text: string;
  kind: "info" | "error" | "success";
  createdAt: number;
  durationMs: number;
}

export interface SessionDraft {
  text: string;
  attachments: AttachmentInput[];
}

export interface AskDraft {
  selected: string[];
  customText: string;
  useCustom: boolean;
}

export interface SessionWorkPanelState {
  open: boolean;
  activeTab: WorkPanelTab;
  selectedFile: string | null;
  previewUrl: string;
  maximized: boolean;
}

const DEFAULT_WORK_PANEL_STATE: SessionWorkPanelState = {
  open: false,
  activeTab: "review",
  selectedFile: null,
  previewUrl: "",
  maximized: false,
};

interface NavEntry {
  sessionId: string | null;
}

interface AppState {
  initialized: boolean;
  config: AppConfig;
  resolvedIsDark: boolean;
  binaryStatus: AgyBinaryStatus | null;
  authStatus: AuthStatus | null;

  projects: Project[];
  allProjects: Project[];
  sessions: Session[];
  collapsedProjects: Record<string, boolean>;
  sessionSort: SessionSortMode;
  showArchivedSessions: boolean;

  activeSessionId: string | null;
  navHistory: NavEntry[];
  navIndex: number;

  // Active session transcript
  turns: Turn[];
  blocks: TranscriptBlock[];
  planApprovals: PlanApproval[];
  reviewStatus: ReviewStatusResult | null;

  // Live streaming state (keyed by sessionId)
  runningSessions: Record<string, boolean>;
  turnStartedAtBySession: Record<string, number>;
  runtimeStatusBySession: Record<string, { status: string; message?: string }>;
  streamingTextBySession: Record<string, string>;
  streamingThinkingBySession: Record<string, string>;
  streamingToolsBySession: Record<string, LiveToolCall[]>;
  todoStepsBySession: Record<string, TodoStep[]>;
  pendingPermissionsBySession: Record<string, PendingPermissionRequest[]>;
  pendingAsksBySession: Record<string, PendingAskRequest[]>;
  queuedPromptsBySession: Record<string, QueuedPromptItem[]>;

  // Drafts & History (session / request scoped)
  draftsBySession: Record<string, SessionDraft>;
  inputHistoryBySession: Record<string, string[]>;
  askDraftsByRequestId: Record<string, AskDraft>;

  // Discovered models & commands
  models: ModelOption[];
  availableCommands: SlashCommand[];

  // UI shell
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  workPanelOpen: boolean;
  workPanelTab: WorkPanelTab;
  workPanelWidth: number;
  workPanelMaximized: boolean;
  workPanelSelectedFile: string | null;
  workPanelPreviewUrl: string;
  workPanelBySession: Record<string, SessionWorkPanelState>;
  commandPaletteOpen: boolean;
  settingsOpen: boolean;
  settingsSection: SettingsSectionId;
  composerInsertText: string | null;
  toasts: ToastItem[];

  // Actions
  bootstrap: () => Promise<void>;
  refreshAuthAndBinary: () => Promise<void>;
  refreshProjectsAndSessions: () => Promise<void>;
  selectSession: (sessionId: string) => Promise<void>;
  createSession: (projectId: string | null, options?: { reuseEmpty?: boolean }) => Promise<Session>;
  deleteSession: (sessionId: string) => Promise<void>;
  forkSession: (sessionId: string) => Promise<Session | null>;
  updateSession: (patch: {
    id: string;
    title?: string;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
    pinned?: boolean;
    archived?: boolean;
  }) => Promise<void>;
  openProjectDialog: () => Promise<void>;
  updateProject: (input: {
    id: string;
    name?: string;
    pinned?: boolean;
    archived?: boolean;
  }) => Promise<void>;
  revealProjectInFolder: (rootPath: string) => Promise<void>;
  toggleProjectCollapsed: (projectId: string) => void;
  setSessionSort: (sort: SessionSortMode) => void;
  setShowArchivedSessions: (show: boolean) => Promise<void>;
  navigateBack: () => void;
  navigateForward: () => void;
  setTheme: (theme: ThemeMode) => Promise<void>;
  syncSystemTheme: () => void;
  updateConfig: (patch: Partial<AppConfig>) => Promise<void>;
  setSidebarWidth: (width: number) => void;
  resetSidebarWidth: () => void;
  toggleSidebarCollapsed: () => void;
  setWorkPanelOpen: (open: boolean, tab?: WorkPanelTab) => void;
  setWorkPanelTab: (tab: WorkPanelTab) => void;
  setWorkPanelWidth: (width: number) => void;
  resetWorkPanelWidth: () => void;
  setWorkPanelMaximized: (maximized: boolean) => void;
  setWorkPanelSelectedFile: (relPath: string | null) => void;
  setWorkPanelPreviewUrl: (url: string) => void;
  openFileInWorkPanel: (relPath: string) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  openSettings: (section?: SettingsSectionId) => void;
  closeSettings: () => void;
  setSettingsSection: (section: SettingsSectionId) => void;
  insertComposerText: (text: string) => void;
  consumeComposerInsertText: () => void;
  setSessionDraft: (sessionId: string, draft: Partial<SessionDraft>) => void;
  clearSessionDraft: (sessionId: string) => void;
  pushInputHistory: (sessionId: string, text: string) => void;
  setAskDraft: (requestId: string, patch: Partial<AskDraft>) => void;
  clearAskDraft: (requestId: string) => void;
  removeQueuedPrompt: (sessionId: string, queueItemId: string) => Promise<void>;
  showToast: (text: string, kind?: "info" | "error" | "success") => void;
  dismissToast: (id: string) => void;
  handleAgentEvent: (event: AcpNormalizedEvent) => void;
  respondPermission: (
    sessionId: string,
    requestId: string,
    decision: "allow_once" | "allow_session" | "deny",
    optionId?: string,
  ) => Promise<void>;
  respondAsk: (
    sessionId: string,
    requestId: string,
    optionIds: string[],
    customAnswer?: string,
  ) => Promise<void>;
  resolvePlan: (
    approvalId: string,
    decision: "approved" | "rejected",
    permissionMode?: PermissionMode,
  ) => Promise<void>;
  refreshActiveTranscript: () => Promise<void>;
}

const DEFAULT_CONFIG: AppConfig = {
  theme: "dark",
  locale: "zh-CN",
  defaultPermissionMode: "ask",
  defaultSessionMode: "agent",
  agyBinaryOverride: "",
  authMethod: "oauth-personal",
  cachedModels: [],
  defaultModelId: null,
  defaultThoughtLevel: null,
  fontScale: 1,
  showThinking: true,
  autoCollapseThinking: true,
  enterToSend: true,
  sidebarRunningIndicators: true,
};

function resolveDark(theme: ThemeMode): boolean {
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  return theme === "dark" || (theme === "system" && prefersDark);
}

function applyDocumentTheme(theme: ThemeMode): boolean {
  const isDark = resolveDark(theme);
  document.documentElement.classList.toggle("dark", isDark);
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  return isDark;
}

function applyFontScale(scale: number): void {
  const clamped = Math.min(1.5, Math.max(0.8, Number.isFinite(scale) ? scale : 1));
  document.documentElement.style.setProperty("--font-scale", String(clamped));
}

function persistWorkPanelForSession(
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

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  config: DEFAULT_CONFIG,
  resolvedIsDark: true,
  binaryStatus: null,
  authStatus: null,

  projects: [],
  allProjects: [],
  sessions: [],
  collapsedProjects: {},
  sessionSort: "recent",
  showArchivedSessions: false,

  activeSessionId: null,
  navHistory: [{ sessionId: null }],
  navIndex: 0,

  turns: [],
  blocks: [],
  planApprovals: [],
  reviewStatus: null,

  runningSessions: {},
  turnStartedAtBySession: {},
  runtimeStatusBySession: {},
  streamingTextBySession: {},
  streamingThinkingBySession: {},
  streamingToolsBySession: {},
  todoStepsBySession: {},
  pendingPermissionsBySession: {},
  pendingAsksBySession: {},
  queuedPromptsBySession: {},

  draftsBySession: {},
  inputHistoryBySession: {},
  askDraftsByRequestId: {},

  models: [],
  availableCommands: [
    { name: "new", description: "Start a new session" },
    { name: "plan", description: "Switch to Plan mode and draft an implementation plan" },
    { name: "goal", description: "Run an autonomous Goal-driven workflow" },
    { name: "agent", description: "Switch back to standard Agent mode" },
    { name: "clear", description: "Start a fresh session context" },
  ],

  sidebarWidth: 275,
  sidebarCollapsed: false,
  workPanelOpen: false,
  workPanelTab: "review",
  workPanelWidth: 360,
  workPanelMaximized: false,
  workPanelSelectedFile: null,
  workPanelPreviewUrl: "",
  workPanelBySession: {},
  commandPaletteOpen: false,
  settingsOpen: false,
  settingsSection: "appearance",
  composerInsertText: null,
  toasts: [],

  bootstrap: async () => {
    const [config, authStatus, allProjects, sessions] = await Promise.all([
      window.agyDesktop.config.get(),
      window.agyDesktop.auth.getStatus(),
      window.agyDesktop.projects.list(true),
      window.agyDesktop.sessions.list(undefined, false),
    ]);

    const projects = allProjects.filter((p) => !p.archived);
    const resolvedIsDark = applyDocumentTheme(config.theme);
    applyFontScale(config.fontScale);
    void i18n.changeLanguage(config.locale);

    const firstSession = sessions[0]?.id ?? null;
    set({
      initialized: true,
      config,
      resolvedIsDark,
      authStatus,
      projects,
      allProjects,
      sessions,
      models: config.cachedModels,
      activeSessionId: firstSession,
      navHistory: [{ sessionId: firstSession }],
      navIndex: 0,
    });

    if (firstSession) {
      await get().selectSession(firstSession);
    }

    // Probe binary lazily in background after initial paint
    void window.agyDesktop.auth.getBinaryStatus().then((binaryStatus) => {
      set({ binaryStatus });
    });
  },

  refreshAuthAndBinary: async () => {
    const [authStatus, binaryStatus] = await Promise.all([
      window.agyDesktop.auth.getStatus(),
      window.agyDesktop.auth.getBinaryStatus(),
    ]);
    set({ authStatus, binaryStatus });
  },

  refreshProjectsAndSessions: async () => {
    const includeArchived = get().showArchivedSessions;
    const [allProjects, sessions] = await Promise.all([
      window.agyDesktop.projects.list(true),
      window.agyDesktop.sessions.list(undefined, includeArchived),
    ]);
    const projects = allProjects.filter((p) => !p.archived);
    set({ projects, allProjects, sessions });
  },

  selectSession: async (sessionId) => {
    const state = get();
    const nextHistory = state.navHistory.slice(0, state.navIndex + 1);
    const current = nextHistory[nextHistory.length - 1];
    if (current?.sessionId !== sessionId) {
      nextHistory.push({ sessionId });
    }

    const savedPanel = state.workPanelBySession[sessionId] ?? {
      ...DEFAULT_WORK_PANEL_STATE,
    };

    set({
      activeSessionId: sessionId,
      navHistory: nextHistory,
      navIndex: nextHistory.length - 1,
      workPanelOpen: savedPanel.open,
      workPanelTab: savedPanel.activeTab,
      workPanelSelectedFile: savedPanel.selectedFile,
      workPanelPreviewUrl: savedPanel.previewUrl,
      workPanelMaximized: savedPanel.maximized,
    });

    const data = await window.agyDesktop.sessions.getTranscript(sessionId);
    // Guard against stale response if user switched again quickly
    if (get().activeSessionId !== sessionId) return;

    const session = get().sessions.find((s) => s.id === sessionId);
    const proj = session?.projectId
      ? get().allProjects.find((p) => p.id === session.projectId)
      : null;

    let reviewStatus: ReviewStatusResult | null = null;
    if (proj) {
      reviewStatus = await window.agyDesktop.review.status(proj.rootPath).catch(() => null);
    }

    set((s) => ({
      turns: data.turns,
      blocks: data.blocks,
      planApprovals: data.planApprovals,
      reviewStatus,
      pendingPermissionsBySession: {
        ...s.pendingPermissionsBySession,
        [sessionId]: data.pendingPermissions,
      },
      pendingAsksBySession: {
        ...s.pendingAsksBySession,
        [sessionId]: data.pendingAsks,
      },
      queuedPromptsBySession: {
        ...s.queuedPromptsBySession,
        [sessionId]: data.queuedPrompts,
      },
    }));
  },

  refreshActiveTranscript: async () => {
    const sid = get().activeSessionId;
    if (!sid) return;
    const includeArchived = get().showArchivedSessions;
    const [data, sessions] = await Promise.all([
      window.agyDesktop.sessions.getTranscript(sid),
      window.agyDesktop.sessions.list(undefined, includeArchived),
    ]);
    if (get().activeSessionId !== sid) {
      set({ sessions });
      return;
    }
    const session = sessions.find((s) => s.id === sid);
    const proj = session?.projectId
      ? get().allProjects.find((p) => p.id === session.projectId)
      : null;
    const reviewStatus = proj
      ? await window.agyDesktop.review.status(proj.rootPath).catch(() => null)
      : null;

    set((s) => ({
      sessions,
      turns: data.turns,
      blocks: data.blocks,
      planApprovals: data.planApprovals,
      reviewStatus,
      pendingPermissionsBySession: {
        ...s.pendingPermissionsBySession,
        [sid]: data.pendingPermissions,
      },
      pendingAsksBySession: {
        ...s.pendingAsksBySession,
        [sid]: data.pendingAsks,
      },
      queuedPromptsBySession: {
        ...s.queuedPromptsBySession,
        [sid]: data.queuedPrompts,
      },
    }));
  },

  createSession: async (projectId, options) => {
    const reuseEmpty = options?.reuseEmpty ?? true;
    if (reuseEmpty) {
      const candidates = get()
        .sessions.filter(
          (s) =>
            !s.archived &&
            s.projectId === projectId &&
            s.title === "New Session" &&
            !get().runningSessions[s.id],
        )
        .sort((a, b) => b.updatedAt - a.updatedAt);

      const latest = candidates[0];
      if (latest) {
        const transcript = await window.agyDesktop.sessions
          .getTranscript(latest.id)
          .catch(() => null);
        if (transcript && transcript.blocks.length === 0 && transcript.turns.length === 0) {
          await get().selectSession(latest.id);
          return latest;
        }
      }
    }

    const cfg = get().config;
    const created = await window.agyDesktop.sessions.create({
      projectId,
      mode: cfg.defaultSessionMode,
      permissionMode: cfg.defaultPermissionMode,
      modelId: cfg.defaultModelId,
      thoughtLevel: cfg.defaultThoughtLevel,
    });
    await get().refreshProjectsAndSessions();
    await get().selectSession(created.id);
    return created;
  },

  deleteSession: async (sessionId) => {
    await window.agyDesktop.sessions.delete(sessionId);
    set((s) => {
      const nextDrafts = { ...s.draftsBySession };
      delete nextDrafts[sessionId];
      const nextPanels = { ...s.workPanelBySession };
      delete nextPanels[sessionId];
      return { draftsBySession: nextDrafts, workPanelBySession: nextPanels };
    });
    await get().refreshProjectsAndSessions();
    if (get().activeSessionId === sessionId) {
      const next = get().sessions[0]?.id ?? null;
      if (next) {
        await get().selectSession(next);
      } else {
        set({ activeSessionId: null, turns: [], blocks: [], planApprovals: [] });
      }
    }
  },

  forkSession: async (sessionId) => {
    if (get().runningSessions[sessionId]) return null;
    const forked = await window.agyDesktop.sessions.fork(sessionId);
    await get().refreshProjectsAndSessions();
    await get().selectSession(forked.id);
    get().showToast(i18n.t("sessionForked"), "success");
    return forked;
  },

  updateSession: async (patch) => {
    const updated = await window.agyDesktop.sessions.update(patch);
    const includeArchived = get().showArchivedSessions;
    set((s) => {
      let nextSessions = s.sessions.map((item) => (item.id === updated.id ? updated : item));
      if (!includeArchived && updated.archived) {
        nextSessions = nextSessions.filter((item) => item.id !== updated.id);
      }
      return { sessions: nextSessions };
    });
    if (!includeArchived && updated.archived && get().activeSessionId === updated.id) {
      const next = get().sessions[0]?.id ?? null;
      if (next) {
        await get().selectSession(next);
      } else {
        set({ activeSessionId: null, turns: [], blocks: [], planApprovals: [] });
      }
    }
  },

  openProjectDialog: async () => {
    const proj = await window.agyDesktop.projects.pickAndOpen();
    if (!proj) return;
    await get().refreshProjectsAndSessions();
    await get().createSession(proj.id, { reuseEmpty: true });
  },

  updateProject: async (input) => {
    await window.agyDesktop.projects.update(input);
    await get().refreshProjectsAndSessions();
  },

  revealProjectInFolder: async (rootPath) => {
    await window.agyDesktop.projects.revealInFolder(rootPath);
  },

  toggleProjectCollapsed: (projectId) => {
    set((s) => ({
      collapsedProjects: {
        ...s.collapsedProjects,
        [projectId]: !s.collapsedProjects[projectId],
      },
    }));
  },

  setSessionSort: (sort) => set({ sessionSort: sort }),

  setShowArchivedSessions: async (show) => {
    set({ showArchivedSessions: show });
    await get().refreshProjectsAndSessions();
  },

  navigateBack: () => {
    const { navIndex, navHistory } = get();
    if (navIndex <= 0) return;
    const target = navHistory[navIndex - 1];
    if (!target) return;
    const savedPanel = target.sessionId
      ? (get().workPanelBySession[target.sessionId] ?? { ...DEFAULT_WORK_PANEL_STATE })
      : { ...DEFAULT_WORK_PANEL_STATE };
    set({
      navIndex: navIndex - 1,
      activeSessionId: target.sessionId,
      workPanelOpen: savedPanel.open,
      workPanelTab: savedPanel.activeTab,
      workPanelSelectedFile: savedPanel.selectedFile,
      workPanelPreviewUrl: savedPanel.previewUrl,
      workPanelMaximized: savedPanel.maximized,
    });
    if (target.sessionId) {
      void get().refreshActiveTranscript();
    }
  },

  navigateForward: () => {
    const { navIndex, navHistory } = get();
    if (navIndex >= navHistory.length - 1) return;
    const target = navHistory[navIndex + 1];
    if (!target) return;
    const savedPanel = target.sessionId
      ? (get().workPanelBySession[target.sessionId] ?? { ...DEFAULT_WORK_PANEL_STATE })
      : { ...DEFAULT_WORK_PANEL_STATE };
    set({
      navIndex: navIndex + 1,
      activeSessionId: target.sessionId,
      workPanelOpen: savedPanel.open,
      workPanelTab: savedPanel.activeTab,
      workPanelSelectedFile: savedPanel.selectedFile,
      workPanelPreviewUrl: savedPanel.previewUrl,
      workPanelMaximized: savedPanel.maximized,
    });
    if (target.sessionId) {
      void get().refreshActiveTranscript();
    }
  },

  setTheme: async (theme) => {
    const resolvedIsDark = applyDocumentTheme(theme);
    await window.agyDesktop.config.setTheme(theme);
    set((s) => ({ config: { ...s.config, theme }, resolvedIsDark }));
  },

  syncSystemTheme: () => {
    const theme = get().config.theme;
    if (theme === "system") {
      const resolvedIsDark = applyDocumentTheme("system");
      set({ resolvedIsDark });
    }
  },

  updateConfig: async (patch) => {
    const updated = await window.agyDesktop.config.update(patch);
    let resolvedIsDark = get().resolvedIsDark;
    if (patch.theme) resolvedIsDark = applyDocumentTheme(patch.theme);
    if (patch.fontScale !== undefined) applyFontScale(updated.fontScale);
    if (patch.locale) void i18n.changeLanguage(patch.locale);
    set({
      config: updated,
      resolvedIsDark,
      models: updated.cachedModels.length > 0 ? updated.cachedModels : get().models,
    });
  },

  setSidebarWidth: (width) => {
    if (width < 160) {
      set({ sidebarCollapsed: true });
    } else {
      set({ sidebarCollapsed: false, sidebarWidth: Math.min(520, Math.max(240, width)) });
    }
  },

  resetSidebarWidth: () => set({ sidebarCollapsed: false, sidebarWidth: 275 }),

  toggleSidebarCollapsed: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  setWorkPanelOpen: (open, tab) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, {
        open,
        activeTab: tab ?? s.workPanelTab,
        maximized: open ? s.workPanelMaximized : false,
      }),
    })),

  setWorkPanelTab: (tab) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, { open: true, activeTab: tab }),
    })),

  setWorkPanelWidth: (width) => {
    const state = get();
    const minMainWidth = 450;
    const currentSidebar = state.sidebarCollapsed ? 48 : state.sidebarWidth;
    const availableForPanel = window.innerWidth - currentSidebar - minMainWidth;
    let collapseSidebar = state.sidebarCollapsed;
    let maxPanel = Math.max(300, availableForPanel);

    if (width > availableForPanel && !state.sidebarCollapsed) {
      const availableCollapsed = window.innerWidth - 48 - minMainWidth;
      if (width <= availableCollapsed) {
        collapseSidebar = true;
        maxPanel = Math.max(300, availableCollapsed);
      }
    }

    const clamped = Math.min(Math.min(820, maxPanel), Math.max(300, width));
    set({ workPanelWidth: clamped, sidebarCollapsed: collapseSidebar });
  },

  resetWorkPanelWidth: () => set({ workPanelWidth: 360 }),

  setWorkPanelMaximized: (maximized) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, { open: true, maximized }),
    })),

  setWorkPanelSelectedFile: (relPath) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, { selectedFile: relPath }),
    })),

  setWorkPanelPreviewUrl: (url) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, { previewUrl: url }),
    })),

  openFileInWorkPanel: (relPath) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, {
        open: true,
        activeTab: "files",
        selectedFile: relPath,
      }),
    })),

  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),

  openSettings: (section) =>
    set((s) => ({
      settingsOpen: true,
      settingsSection: section ?? s.settingsSection,
    })),

  closeSettings: () => set({ settingsOpen: false }),

  setSettingsSection: (section) => set({ settingsSection: section }),

  insertComposerText: (text) => set({ composerInsertText: text }),

  consumeComposerInsertText: () => set({ composerInsertText: null }),

  setSessionDraft: (sessionId, patch) =>
    set((s) => {
      const prev = s.draftsBySession[sessionId] ?? { text: "", attachments: [] };
      return {
        draftsBySession: {
          ...s.draftsBySession,
          [sessionId]: { ...prev, ...patch },
        },
      };
    }),

  clearSessionDraft: (sessionId) =>
    set((s) => ({
      draftsBySession: {
        ...s.draftsBySession,
        [sessionId]: { text: "", attachments: [] },
      },
    })),

  pushInputHistory: (sessionId, text) =>
    set((s) => {
      const trimmed = text.trim();
      if (!trimmed) return s;
      const prev = s.inputHistoryBySession[sessionId] ?? [];
      if (prev[prev.length - 1] === trimmed) return s;
      return {
        inputHistoryBySession: {
          ...s.inputHistoryBySession,
          [sessionId]: [...prev.slice(-49), trimmed],
        },
      };
    }),

  setAskDraft: (requestId, patch) =>
    set((s) => {
      const prev = s.askDraftsByRequestId[requestId] ?? {
        selected: [],
        customText: "",
        useCustom: false,
      };
      return {
        askDraftsByRequestId: {
          ...s.askDraftsByRequestId,
          [requestId]: { ...prev, ...patch },
        },
      };
    }),

  clearAskDraft: (requestId) =>
    set((s) => {
      const next = { ...s.askDraftsByRequestId };
      delete next[requestId];
      return { askDraftsByRequestId: next };
    }),

  removeQueuedPrompt: async (sessionId, queueItemId) => {
    await window.agyDesktop.agent.removeQueuedPrompt(sessionId, queueItemId);
  },

  showToast: (text, kind = "info") => {
    const durationMs = kind === "error" ? 8000 : 4000;
    const now = Date.now();
    set((s) => {
      const existing = s.toasts.find((item) => item.text === text && item.kind === kind);
      if (existing) {
        return {
          toasts: s.toasts.map((item) =>
            item.id === existing.id ? { ...item, createdAt: now, durationMs } : item,
          ),
        };
      }
      const next: ToastItem = {
        id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
        text,
        kind,
        createdAt: now,
        durationMs,
      };
      return { toasts: [...s.toasts, next].slice(-4) };
    });
  },

  dismissToast: (id) =>
    set((s) => ({
      toasts: s.toasts.filter((item) => item.id !== id),
    })),

  handleAgentEvent: (event) => {
    switch (event.type) {
      case "runtime_status":
        set((s) => ({
          runtimeStatusBySession: {
            ...s.runtimeStatusBySession,
            [event.sessionId]: { status: event.status, message: event.message },
          },
        }));
        break;
      case "text_delta":
        set((s) => ({
          runningSessions: { ...s.runningSessions, [event.sessionId]: true },
          turnStartedAtBySession: s.turnStartedAtBySession[event.sessionId]
            ? s.turnStartedAtBySession
            : { ...s.turnStartedAtBySession, [event.sessionId]: Date.now() },
          streamingTextBySession: {
            ...s.streamingTextBySession,
            [event.sessionId]: (s.streamingTextBySession[event.sessionId] ?? "") + event.delta,
          },
        }));
        break;
      case "thinking_delta":
        set((s) => ({
          runningSessions: { ...s.runningSessions, [event.sessionId]: true },
          turnStartedAtBySession: s.turnStartedAtBySession[event.sessionId]
            ? s.turnStartedAtBySession
            : { ...s.turnStartedAtBySession, [event.sessionId]: Date.now() },
          streamingThinkingBySession: {
            ...s.streamingThinkingBySession,
            [event.sessionId]: (s.streamingThinkingBySession[event.sessionId] ?? "") + event.delta,
          },
        }));
        break;
      case "tool_call":
        set((s) => {
          const prev = s.streamingToolsBySession[event.sessionId] ?? [];
          const idx = prev.findIndex((t) => t.toolCallId === event.toolCallId);
          const item: LiveToolCall = {
            toolCallId: event.toolCallId,
            title: event.title,
            kind: event.kind,
            status: event.status,
            rawInput: event.rawInput,
            output: event.output,
            changedPaths: event.changedPaths,
          };
          const next = idx === -1 ? [...prev, item] : prev.map((t, i) => (i === idx ? item : t));
          return {
            runningSessions: { ...s.runningSessions, [event.sessionId]: true },
            turnStartedAtBySession: s.turnStartedAtBySession[event.sessionId]
              ? s.turnStartedAtBySession
              : { ...s.turnStartedAtBySession, [event.sessionId]: Date.now() },
            streamingToolsBySession: {
              ...s.streamingToolsBySession,
              [event.sessionId]: next,
            },
          };
        });
        break;
      case "todo_steps_updated":
        set((s) => ({
          todoStepsBySession: {
            ...s.todoStepsBySession,
            [event.sessionId]: event.steps,
          },
        }));
        break;
      case "permission_request":
        set((s) => {
          const prev = s.pendingPermissionsBySession[event.request.sessionId] ?? [];
          return {
            pendingPermissionsBySession: {
              ...s.pendingPermissionsBySession,
              [event.request.sessionId]: [...prev, event.request],
            },
          };
        });
        break;
      case "ask_question":
        set((s) => {
          const prev = s.pendingAsksBySession[event.request.sessionId] ?? [];
          return {
            pendingAsksBySession: {
              ...s.pendingAsksBySession,
              [event.request.sessionId]: [...prev, event.request],
            },
          };
        });
        break;
      case "queue_updated":
        set((s) => ({
          queuedPromptsBySession: {
            ...s.queuedPromptsBySession,
            [event.sessionId]: event.queue,
          },
        }));
        break;
      case "config_options_updated":
        set((s) => ({
          models: event.models.length > 0 ? event.models : s.models,
        }));
        break;
      case "available_commands_updated":
        set({ availableCommands: event.commands });
        break;
      case "turn_completed":
        set((s) => {
          const nextStarted = { ...s.turnStartedAtBySession };
          delete nextStarted[event.sessionId];
          return {
            runningSessions: { ...s.runningSessions, [event.sessionId]: false },
            turnStartedAtBySession: nextStarted,
            streamingTextBySession: { ...s.streamingTextBySession, [event.sessionId]: "" },
            streamingThinkingBySession: { ...s.streamingThinkingBySession, [event.sessionId]: "" },
            streamingToolsBySession: { ...s.streamingToolsBySession, [event.sessionId]: [] },
          };
        });
        if (get().activeSessionId === event.sessionId) {
          void get().refreshActiveTranscript();
        }
        break;
      case "error":
        get().showToast(event.message, "error");
        if (event.code !== "steer_failed") {
          set((s) => {
            const nextStarted = { ...s.turnStartedAtBySession };
            delete nextStarted[event.sessionId];
            return {
              runningSessions: { ...s.runningSessions, [event.sessionId]: false },
              turnStartedAtBySession: nextStarted,
            };
          });
        }
        break;
      case "auth_url":
        get().showToast(i18n.t("heroSetupBanner"), "info");
        break;
      default:
        break;
    }
  },

  respondPermission: async (sessionId, requestId, decision, optionId) => {
    set((s) => ({
      pendingPermissionsBySession: {
        ...s.pendingPermissionsBySession,
        [sessionId]: (s.pendingPermissionsBySession[sessionId] ?? []).filter(
          (r) => r.requestId !== requestId,
        ),
      },
    }));
    await window.agyDesktop.agent.respondPermission({ requestId, decision, optionId });
  },

  respondAsk: async (sessionId, requestId, optionIds, customAnswer) => {
    set((s) => {
      const nextAskDrafts = { ...s.askDraftsByRequestId };
      delete nextAskDrafts[requestId];
      return {
        pendingAsksBySession: {
          ...s.pendingAsksBySession,
          [sessionId]: (s.pendingAsksBySession[sessionId] ?? []).filter(
            (r) => r.requestId !== requestId,
          ),
        },
        askDraftsByRequestId: nextAskDrafts,
      };
    });
    await window.agyDesktop.agent.respondAsk({ requestId, optionIds, customAnswer });
  },

  resolvePlan: async (approvalId, decision, permissionMode) => {
    await window.agyDesktop.agent.resolvePlan({ approvalId, decision, permissionMode });
    await get().refreshActiveTranscript();
  },
}));
