import { persistWorkPanelForSession } from "./helpers.ts";
import type { AppSliceCreator, SettingsSectionId, ToastItem, UiSlice } from "./types.ts";

export const createUiSlice: AppSliceCreator<UiSlice> = (set, get) => ({
  mainView: "chat",
  boardTab: "activity",
  extensionsTab: "mcp",
  openFloatingWidgets: {},
  projectEditorTarget: null,
  instructionsModalProjectId: undefined,
  memoryModalProjectId: null,
  botMemoryModalBotId: null,
  createBotModalOpen: false,
  sidebarWidth: 275,
  sidebarCollapsed: false,
  workPanelOpen: false,
  workPanelTab: "review",
  workPanelWidth: 360,
  workPanelMaximized: false,
  workPanelSelectedFile: null,
  workPanelPreviewUrl: "",
  workPanelBySession: {},
  workPanelFilesSearchFocusNonce: 0,
  rewindRequestNonce: 0,
  rewindModalOpen: false,
  commandPaletteOpen: false,
  settingsOpen: false,
  settingsSection: "appearance",
  composerInsertText: null,
  toasts: [],
  notifications: [],
  notificationsOpen: false,
  closeModalOpen: false,
  lightboxCount: 0,
  lightboxOpen: false,
  cloneModalOpen: false,
  onboardingOpen: false,
  liveVoiceOpen: false,
  releaseNotesOpen: false,

  openExtensions: (tab) =>
    set((s) => ({
      mainView: "extensions",
      extensionsTab: tab ?? s.extensionsTab,
    })),

  closeExtensions: () => set({ mainView: "chat" }),

  setExtensionsTab: (tab) => set({ extensionsTab: tab }),

  openProjectsPage: () => {
    set({ mainView: "projects" });
    void get().refreshProjectsAndSessions();
    void get().refreshLocalApps();
  },

  closeProjectsPage: () => set({ mainView: "chat" }),

  openBoard: (tab) =>
    set((s) => ({
      mainView: "board",
      boardTab: tab ?? s.boardTab,
    })),

  closeBoard: () => set({ mainView: "chat" }),

  setBoardTab: (tab) => set({ boardTab: tab }),

  openReviewQueue: (tab) => {
    set((s) => ({
      mainView: "review-queue",
      reviewQueueTab: tab ?? s.reviewQueueTab,
    }));
    void get().refreshReviewQueueCount();
  },

  closeReviewQueue: () => set({ mainView: "chat" }),

  setReviewQueueTab: (tab) => set({ reviewQueueTab: tab }),

  setCloneModalOpen: (open) => set({ cloneModalOpen: open }),

  setOnboardingOpen: (open) => set({ onboardingOpen: open }),

  setLiveVoiceOpen: (open) => set({ liveVoiceOpen: open }),

  setReleaseNotesOpen: (open) => set({ releaseNotesOpen: open }),

  toggleFloatingWidget: (widgetId, force) =>
    set((s) => ({
      openFloatingWidgets: {
        ...s.openFloatingWidgets,
        [widgetId]: force !== undefined ? force : !s.openFloatingWidgets[widgetId],
      },
    })),

  openProjectEditor: (target) => set({ projectEditorTarget: target }),

  openInstructionsModal: (projectId) => set({ instructionsModalProjectId: projectId }),

  openMemoryModal: (projectId) => set({ memoryModalProjectId: projectId }),

  openBotMemoryModal: (botId) => set({ botMemoryModalBotId: botId }),
  openCreateBotModal: (open) => set({ createBotModalOpen: open }),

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
    const minMainWidth = 340;
    const currentSidebar = state.sidebarCollapsed ? 48 : state.sidebarWidth;
    const availableForPanel = window.innerWidth - currentSidebar - minMainWidth;
    let collapseSidebar = state.sidebarCollapsed;
    let maxPanel = Math.max(300, availableForPanel);

    if (width > availableForPanel && !state.sidebarCollapsed) {
      const availableCollapsed = window.innerWidth - 48 - minMainWidth;
      if (width > maxPanel) {
        collapseSidebar = true;
        maxPanel = Math.max(300, availableCollapsed);
      }
    }

    const clamped = Math.min(maxPanel, Math.max(300, width));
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

  pushLightbox: () =>
    set((s) => {
      const next = s.lightboxCount + 1;
      return { lightboxCount: next, lightboxOpen: next > 0 };
    }),

  popLightbox: () =>
    set((s) => {
      const next = Math.max(0, s.lightboxCount - 1);
      return { lightboxCount: next, lightboxOpen: next > 0 };
    }),

  refreshNotifications: async () => {
    const list = await window.agyDesktop.notifications.list(false, 80).catch(() => []);
    set({ notifications: list });
  },

  setNotificationsOpen: (open) => set({ notificationsOpen: open }),

  markNotificationRead: async (id) => {
    const updated = await window.agyDesktop.notifications.markRead(id).catch(() => null);
    if (updated) {
      set((s) => ({
        notifications: s.notifications.map((n) => (n.id === id ? updated : n)),
      }));
    }
  },

  markAllNotificationsRead: async () => {
    await window.agyDesktop.notifications.markAllRead().catch(() => {});
    set((s) => ({
      notifications: s.notifications.map((n) => ({ ...n, read: true })),
    }));
  },

  clearNotifications: async () => {
    await window.agyDesktop.notifications.clear().catch(() => {});
    set({ notifications: [] });
  },

  setCloseModalOpen: (open) => set({ closeModalOpen: open }),

  openWorkspaceContentSearch: () => {
    set((state) => ({
      mainView: "chat",
      workPanelOpen: true,
      workPanelTab: "files",
      workPanelFilesSearchFocusNonce: state.workPanelFilesSearchFocusNonce + 1,
    }));
  },

  requestRewindModal: () => {
    set((state) => ({
      mainView: "chat",
      rewindRequestNonce: state.rewindRequestNonce + 1,
    }));
  },

  setRewindModalOpen: (open) => set({ rewindModalOpen: open }),

  executeLauncherAction: async (action) => {
    const state = get();
    switch (action.kind) {
      case "open_session":
        await state.jumpToSessionBlock(action.sessionId, action.blockId);
        break;
      case "new_session":
        set({ mainView: "chat" });
        await state.createSession(action.projectId, { reuseEmpty: true });
        break;
      case "open_settings":
        state.openSettings((action.section as SettingsSectionId | undefined) ?? "appearance");
        break;
      case "open_extensions":
        state.openExtensions();
        break;
      case "open_scheduled":
        state.openScheduled();
        break;
      case "open_projects":
        state.openProjectsPage();
        break;
      case "open_plugin_view":
        set({ mainView: "chat" });
        state.setWorkPanelOpen(true, `plugin:${action.viewId}`);
        break;
      case "toggle_work_panel":
        state.setWorkPanelOpen(!state.workPanelOpen);
        break;
      case "open_project_dialog":
        await state.openProjectDialog();
        break;
      default:
        break;
    }
  },
});
