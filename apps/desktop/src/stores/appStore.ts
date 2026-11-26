import type {
  AcpNormalizedEvent,
  AgyBinaryStatus,
  AppConfig,
  AuthStatus,
  ModelOption,
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
  Project,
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

export type Destination = "chat" | "settings";
export type WorkPanelTab = "review" | "files" | "preview";

export interface LiveToolCall {
  toolCallId: string;
  title: string;
  kind: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  rawInput?: Record<string, unknown>;
  output?: string;
  changedPaths?: string[];
}

interface NavEntry {
  destination: Destination;
  sessionId: string | null;
}

interface AppState {
  initialized: boolean;
  config: AppConfig;
  binaryStatus: AgyBinaryStatus | null;
  authStatus: AuthStatus | null;

  projects: Project[];
  sessions: Session[];
  collapsedProjects: Record<string, boolean>;

  destination: Destination;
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
  runtimeStatusBySession: Record<string, { status: string; message?: string }>;
  streamingTextBySession: Record<string, string>;
  streamingThinkingBySession: Record<string, string>;
  streamingToolsBySession: Record<string, LiveToolCall[]>;
  todoStepsBySession: Record<string, TodoStep[]>;
  pendingPermissionsBySession: Record<string, PendingPermissionRequest[]>;
  pendingAsksBySession: Record<string, PendingAskRequest[]>;

  // Discovered models & commands
  models: ModelOption[];
  availableCommands: SlashCommand[];

  // UI shell
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  workPanelOpen: boolean;
  workPanelTab: WorkPanelTab;
  workPanelWidth: number;
  commandPaletteOpen: boolean;
  composerInsertText: string | null;
  toastMessage: { text: string; kind: "info" | "error" | "success" } | null;

  // Actions
  bootstrap: () => Promise<void>;
  refreshAuthAndBinary: () => Promise<void>;
  refreshProjectsAndSessions: () => Promise<void>;
  selectSession: (sessionId: string) => Promise<void>;
  createSession: (projectId: string | null) => Promise<Session>;
  deleteSession: (sessionId: string) => Promise<void>;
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
  toggleProjectCollapsed: (projectId: string) => void;
  setDestination: (dest: Destination) => void;
  navigateBack: () => void;
  navigateForward: () => void;
  setTheme: (theme: ThemeMode) => Promise<void>;
  updateConfig: (patch: Partial<AppConfig>) => Promise<void>;
  setSidebarWidth: (width: number) => void;
  toggleSidebarCollapsed: () => void;
  setWorkPanelOpen: (open: boolean, tab?: WorkPanelTab) => void;
  setWorkPanelTab: (tab: WorkPanelTab) => void;
  setWorkPanelWidth: (width: number) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  insertComposerText: (text: string) => void;
  consumeComposerInsertText: () => void;
  showToast: (text: string, kind?: "info" | "error" | "success") => void;
  handleAgentEvent: (event: AcpNormalizedEvent) => void;
  respondPermission: (
    sessionId: string,
    requestId: string,
    decision: "allow_once" | "allow_session" | "deny",
    optionId?: string,
  ) => Promise<void>;
  respondAsk: (sessionId: string, requestId: string, optionIds: string[]) => Promise<void>;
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
};

function applyDocumentTheme(theme: ThemeMode): void {
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  const isDark = theme === "dark" || (theme === "system" && prefersDark);
  document.documentElement.classList.toggle("dark", isDark);
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  config: DEFAULT_CONFIG,
  binaryStatus: null,
  authStatus: null,

  projects: [],
  sessions: [],
  collapsedProjects: {},

  destination: "chat",
  activeSessionId: null,
  navHistory: [{ destination: "chat", sessionId: null }],
  navIndex: 0,

  turns: [],
  blocks: [],
  planApprovals: [],
  reviewStatus: null,

  runningSessions: {},
  runtimeStatusBySession: {},
  streamingTextBySession: {},
  streamingThinkingBySession: {},
  streamingToolsBySession: {},
  todoStepsBySession: {},
  pendingPermissionsBySession: {},
  pendingAsksBySession: {},

  models: [],
  availableCommands: [
    { name: "plan", description: "Switch to Plan mode and draft an implementation plan" },
    { name: "goal", description: "Run an autonomous Goal-driven workflow" },
    { name: "clear", description: "Start a fresh session context" },
  ],

  sidebarWidth: 275,
  sidebarCollapsed: false,
  workPanelOpen: false,
  workPanelTab: "review",
  workPanelWidth: 420,
  commandPaletteOpen: false,
  composerInsertText: null,
  toastMessage: null,

  bootstrap: async () => {
    const [config, authStatus, projects, sessions] = await Promise.all([
      window.agyDesktop.config.get(),
      window.agyDesktop.auth.getStatus(),
      window.agyDesktop.projects.list(false),
      window.agyDesktop.sessions.list(),
    ]);

    applyDocumentTheme(config.theme);
    void i18n.changeLanguage(config.locale);

    const firstSession = sessions[0]?.id ?? null;
    set({
      initialized: true,
      config,
      authStatus,
      projects,
      sessions,
      models: config.cachedModels,
      activeSessionId: firstSession,
      navHistory: [{ destination: "chat", sessionId: firstSession }],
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
    const [projects, sessions] = await Promise.all([
      window.agyDesktop.projects.list(false),
      window.agyDesktop.sessions.list(),
    ]);
    set({ projects, sessions });
  },

  selectSession: async (sessionId) => {
    const state = get();
    const nextHistory = state.navHistory.slice(0, state.navIndex + 1);
    const current = nextHistory[nextHistory.length - 1];
    if (current?.destination !== "chat" || current.sessionId !== sessionId) {
      nextHistory.push({ destination: "chat", sessionId });
    }

    set({
      destination: "chat",
      activeSessionId: sessionId,
      navHistory: nextHistory,
      navIndex: nextHistory.length - 1,
    });

    const data = await window.agyDesktop.sessions.getTranscript(sessionId);
    const session = get().sessions.find((s) => s.id === sessionId);
    const proj = session?.projectId ? get().projects.find((p) => p.id === session.projectId) : null;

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
    }));
  },

  refreshActiveTranscript: async () => {
    const sid = get().activeSessionId;
    if (!sid) return;
    const [data, sessions] = await Promise.all([
      window.agyDesktop.sessions.getTranscript(sid),
      window.agyDesktop.sessions.list(),
    ]);
    const session = sessions.find((s) => s.id === sid);
    const proj = session?.projectId ? get().projects.find((p) => p.id === session.projectId) : null;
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
    }));
  },

  createSession: async (projectId) => {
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

  updateSession: async (patch) => {
    const updated = await window.agyDesktop.sessions.update(patch);
    set((s) => ({
      sessions: s.sessions.map((item) => (item.id === updated.id ? updated : item)),
    }));
  },

  openProjectDialog: async () => {
    const proj = await window.agyDesktop.projects.pickAndOpen();
    if (!proj) return;
    await get().refreshProjectsAndSessions();
    await get().createSession(proj.id);
  },

  toggleProjectCollapsed: (projectId) => {
    set((s) => ({
      collapsedProjects: {
        ...s.collapsedProjects,
        [projectId]: !s.collapsedProjects[projectId],
      },
    }));
  },

  setDestination: (dest) => {
    const state = get();
    const nextHistory = state.navHistory.slice(0, state.navIndex + 1);
    nextHistory.push({ destination: dest, sessionId: state.activeSessionId });
    set({
      destination: dest,
      navHistory: nextHistory,
      navIndex: nextHistory.length - 1,
    });
  },

  navigateBack: () => {
    const { navIndex, navHistory } = get();
    if (navIndex <= 0) return;
    const target = navHistory[navIndex - 1];
    if (!target) return;
    set({
      navIndex: navIndex - 1,
      destination: target.destination,
      activeSessionId: target.sessionId,
    });
    if (target.destination === "chat" && target.sessionId) {
      void get().refreshActiveTranscript();
    }
  },

  navigateForward: () => {
    const { navIndex, navHistory } = get();
    if (navIndex >= navHistory.length - 1) return;
    const target = navHistory[navIndex + 1];
    if (!target) return;
    set({
      navIndex: navIndex + 1,
      destination: target.destination,
      activeSessionId: target.sessionId,
    });
    if (target.destination === "chat" && target.sessionId) {
      void get().refreshActiveTranscript();
    }
  },

  setTheme: async (theme) => {
    applyDocumentTheme(theme);
    await window.agyDesktop.config.setTheme(theme);
    set((s) => ({ config: { ...s.config, theme } }));
  },

  updateConfig: async (patch) => {
    const updated = await window.agyDesktop.config.update(patch);
    if (patch.theme) applyDocumentTheme(patch.theme);
    if (patch.locale) void i18n.changeLanguage(patch.locale);
    set({
      config: updated,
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

  toggleSidebarCollapsed: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  setWorkPanelOpen: (open, tab) =>
    set((s) => ({
      workPanelOpen: open,
      workPanelTab: tab ?? s.workPanelTab,
    })),

  setWorkPanelTab: (tab) => set({ workPanelTab: tab, workPanelOpen: true }),

  setWorkPanelWidth: (width) => set({ workPanelWidth: Math.min(760, Math.max(300, width)) }),

  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),

  insertComposerText: (text) => set({ composerInsertText: text }),

  consumeComposerInsertText: () => set({ composerInsertText: null }),

  showToast: (text, kind = "info") => {
    set({ toastMessage: { text, kind } });
    setTimeout(() => {
      if (get().toastMessage?.text === text) {
        set({ toastMessage: null });
      }
    }, 3500);
  },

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
          streamingTextBySession: {
            ...s.streamingTextBySession,
            [event.sessionId]: (s.streamingTextBySession[event.sessionId] ?? "") + event.delta,
          },
        }));
        break;
      case "thinking_delta":
        set((s) => ({
          runningSessions: { ...s.runningSessions, [event.sessionId]: true },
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
      case "config_options_updated":
        set((s) => ({
          models: event.models.length > 0 ? event.models : s.models,
        }));
        break;
      case "available_commands_updated":
        set({ availableCommands: event.commands });
        break;
      case "turn_completed":
        set((s) => ({
          runningSessions: { ...s.runningSessions, [event.sessionId]: false },
          streamingTextBySession: { ...s.streamingTextBySession, [event.sessionId]: "" },
          streamingThinkingBySession: { ...s.streamingThinkingBySession, [event.sessionId]: "" },
          streamingToolsBySession: { ...s.streamingToolsBySession, [event.sessionId]: [] },
        }));
        if (get().activeSessionId === event.sessionId) {
          void get().refreshActiveTranscript();
        }
        break;
      case "error":
        get().showToast(event.message, "error");
        set((s) => ({
          runningSessions: { ...s.runningSessions, [event.sessionId]: false },
        }));
        break;
      case "auth_url":
        get().showToast("请在 Settings 中完成 Antigravity 登录。", "info");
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

  respondAsk: async (sessionId, requestId, optionIds) => {
    set((s) => ({
      pendingAsksBySession: {
        ...s.pendingAsksBySession,
        [sessionId]: (s.pendingAsksBySession[sessionId] ?? []).filter(
          (r) => r.requestId !== requestId,
        ),
      },
    }));
    await window.agyDesktop.agent.respondAsk({ requestId, optionIds });
  },

  resolvePlan: async (approvalId, decision, permissionMode) => {
    await window.agyDesktop.agent.resolvePlan({ approvalId, decision, permissionMode });
    await get().refreshActiveTranscript();
  },
}));
