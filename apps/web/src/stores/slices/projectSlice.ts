import { isCustomOrchestratorModel } from "@agy-desktop/shared";
import { i18n } from "../../lib/i18n.ts";
import { getActiveTransportInfo } from "../../lib/transport/agyTransport.ts";
import { storeRuntime } from "./runtime.ts";
import type { AppSliceCreator, ProjectSlice } from "./types.ts";

export const createProjectSlice: AppSliceCreator<ProjectSlice> = (set, get) => ({
  projects: [],
  allProjects: [],
  collapsedProjects: {},
  reviewStatus: null,
  reviewQueueCount: 0,
  reviewQueueTab: "queue",
  worktreeStatusBySession: {},
  worktreeMergeModalSessionId: null,
  worktreeDeleteModalSessionId: null,

  refreshProjectsAndSessions: async () => {
    const listSeq = ++storeRuntime.sessionsListSeq;
    const includeArchived = get().showArchivedSessions;
    const [allProjects, sessions] = await Promise.all([
      window.agyDesktop.projects.list(true),
      window.agyDesktop.sessions.list(undefined, includeArchived),
    ]);
    if (listSeq !== storeRuntime.sessionsListSeq) return;
    const projects = allProjects.filter((p) => !p.archived);
    set({ projects, allProjects, sessions });
    void get().refreshAllWorktreeStatuses();
  },

  deleteProject: async (projectId) => {
    const state = get();
    const hasRunning = state.sessions.some(
      (s) => s.projectId === projectId && state.runningSessions[s.id] === true,
    );
    if (hasRunning) {
      state.showToast(i18n.t("projectsDeleteRunningBlocked"), "error");
      return false;
    }
    try {
      await window.agyDesktop.projects.delete(projectId);
      await get().refreshProjectsAndSessions();
      get().showToast(i18n.t("projectsDeletedToast"), "info");
      return true;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
      return false;
    }
  },

  openProjectDialog: async () => {
    if (getActiveTransportInfo().mode !== "electron") {
      get().openProjectEditor({ mode: "create" });
      return;
    }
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

  refreshReviewStatus: async (sessionId, effectivePath) => {
    const reviewSeq = ++storeRuntime.reviewStatusLoadSeq;
    if (!effectivePath) {
      if (get().activeSessionId === sessionId) {
        set({ reviewStatus: null });
      }
      return;
    }
    const reviewStatus = await window.agyDesktop.review.status(effectivePath).catch(() => null);
    if (
      reviewSeq === storeRuntime.reviewStatusLoadSeq &&
      get().activeSessionId === sessionId &&
      reviewStatus
    ) {
      set({ reviewStatus });
    }
  },

  refreshReviewQueueCount: async () => {
    try {
      const reviewQueueApi = window.agyDesktop.reviewQueue;
      if (typeof reviewQueueApi.count === "function") {
        const res = await reviewQueueApi.count();
        set({ reviewQueueCount: res.count });
        return;
      }
      const list = await reviewQueueApi.list();
      const count = list.filter(
        (item) => item.status === "ready_for_review" || item.status === "checks_failed",
      ).length;
      set({ reviewQueueCount: count });
    } catch {
      // Ignore if review queue IPC is not available
    }
  },

  refreshWorktreeStatus: async (sessionId) => {
    const state = get();
    const sess = state.sessions.find((s) => s.id === sessionId);
    if (!sess?.worktreePath || !sess.worktreeBaseBranch || !sess.projectId) return null;
    const proj = state.allProjects.find((p) => p.id === sess.projectId);
    if (!proj) return null;
    const st = await window.agyDesktop.worktree
      .status(proj.rootPath, sess.worktreePath, sess.worktreeBaseBranch)
      .catch(() => null);
    if (st) {
      set((s) => ({
        worktreeStatusBySession: { ...s.worktreeStatusBySession, [sessionId]: st },
      }));
    }
    return st;
  },

  refreshAllWorktreeStatuses: async () => {
    const state = get();
    const wtSessions = state.sessions.filter(
      (s) =>
        s.worktreePath && s.worktreeBaseBranch && s.worktreeStatus !== "cleaned" && s.projectId,
    );
    await Promise.all(wtSessions.map((s) => get().refreshWorktreeStatus(s.id)));
  },

  openWorktreeMergeModal: (sessionId) => set({ worktreeMergeModalSessionId: sessionId }),

  openWorktreeDeleteModal: (sessionId) => set({ worktreeDeleteModalSessionId: sessionId }),

  createIsolatedSession: async (projectId) => {
    const state = get();
    const proj = state.allProjects.find((p) => p.id === projectId);
    if (!proj) return null;
    try {
      const cfg = state.config;
      const targetBackendId = cfg.defaultBackendId ?? "antigravity";
      const isAgyBackend = targetBackendId === "antigravity";
      const createPayload = {
        projectId: proj.id,
        projectPath: proj.rootPath,
        backendId: targetBackendId,
        mode: cfg.defaultSessionMode,
        permissionMode: cfg.defaultPermissionMode,
        modelId:
          isAgyBackend || isCustomOrchestratorModel(cfg.defaultModelId) ? cfg.defaultModelId : null,
        thoughtLevel: isAgyBackend ? cfg.defaultThoughtLevel : null,
      };
      const res = await window.agyDesktop.worktree.create(createPayload);
      await get().refreshProjectsAndSessions();
      await get().selectSession(res.session.id);
      void get().refreshWorktreeStatus(res.session.id);
      if (res.isDirty) {
        get().showToast(i18n.t("wtDirtyWarningToast"), "info");
      }
      return res.session;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
      return null;
    }
  },

  openLocalHtmlInPreview: async (workspacePath, relPath) => {
    try {
      get().setWorkPanelOpen(true, "preview");
      await window.agyDesktop.preview.openLocalHtml(workspacePath, relPath);
      get().showToast(i18n.t("previewLocalHtmlOpened"), "success");
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  openPreviewHtmlInWorkPanel: async (input) => {
    try {
      get().setWorkPanelOpen(true, "preview");
      await window.agyDesktop.preview.openPreviewHtml(input);
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  previewDocumentInWorkPanel: async (input) => {
    try {
      const res = await window.agyDesktop.files.previewDocument({
        filePath: input.filePath,
        workspacePath: input.workspacePath ?? null,
        title: input.title,
        isDark: get().resolvedIsDark,
      });
      if (!res.ok) {
        get().showToast(res.error ?? "Failed to preview document", "error");
        return;
      }
      get().setWorkPanelOpen(true, "preview");
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },
});
