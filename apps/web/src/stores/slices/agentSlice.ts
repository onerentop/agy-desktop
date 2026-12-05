import {
  closeTelemetryWaitWindowIfIdle,
  openTelemetryWaitWindow,
} from "../../lib/contextUsageMetrics.ts";
import { isSessionKnown, persistWorkPanelForSession } from "./helpers.ts";
import {
  artifactsRefreshSeqBySession,
  bgTasksRefreshSeqBySession,
  modeRunRefreshSeqBySession,
  pendingStreamDeltas,
  todosRefreshSeqBySession,
  workerRefreshSeqByParent,
} from "./runtime.ts";
import type { AgentSlice, AppSliceCreator } from "./types.ts";

export const createAgentSlice: AppSliceCreator<AgentSlice> = (set, get) => ({
  scheduledTasks: [],
  scheduledRunsByTask: {},
  selectedScheduledTaskId: null,
  scheduledReturnTaskId: null,
  workersByParent: {},
  workerMetricsByParent: {},
  selectedWorkerId: null,
  customModes: [],
  modeRunBySession: {},
  todosBySession: {},
  bgTasksBySession: {},
  artifactsBySession: {},
  terminalOpen: false,
  pendingTerminalAttach: null,

  openScheduled: (taskId) => {
    set((s) => ({
      mainView: "scheduled",
      selectedScheduledTaskId: taskId !== undefined ? taskId : s.selectedScheduledTaskId,
    }));
    void get().refreshScheduledTasks();
  },

  closeScheduled: () => set({ mainView: "chat" }),

  setSelectedScheduledTaskId: (taskId) => {
    set({ selectedScheduledTaskId: taskId });
    if (taskId) {
      void get().refreshScheduledRuns(taskId);
    }
  },

  refreshScheduledTasks: async () => {
    const tasks = await window.agyDesktop.scheduled.list().catch(() => []);
    set((s) => ({
      scheduledTasks: tasks,
      selectedScheduledTaskId:
        s.selectedScheduledTaskId && tasks.some((t) => t.id === s.selectedScheduledTaskId)
          ? s.selectedScheduledTaskId
          : (tasks[0]?.id ?? null),
    }));
    const activeTaskId = get().selectedScheduledTaskId;
    if (activeTaskId) {
      void get().refreshScheduledRuns(activeTaskId);
    }
  },

  refreshScheduledRuns: async (taskId) => {
    const runs = await window.agyDesktop.scheduled.listRuns(taskId, 50).catch(() => []);
    set((s) => ({
      scheduledRunsByTask: {
        ...s.scheduledRunsByTask,
        [taskId]: runs,
      },
    }));
  },

  openScheduledConversation: async (taskId, sessionId) => {
    await get().refreshProjectsAndSessions();
    set({ scheduledReturnTaskId: taskId });
    await get().selectSession(sessionId);
  },

  returnToScheduledTask: () => {
    const taskId = get().scheduledReturnTaskId;
    set({
      mainView: "scheduled",
      selectedScheduledTaskId: taskId ?? get().selectedScheduledTaskId,
    });
    void get().refreshScheduledTasks();
  },

  refreshWorkers: async (parentSessionId) => {
    const seq = (workerRefreshSeqByParent.get(parentSessionId) ?? 0) + 1;
    workerRefreshSeqByParent.set(parentSessionId, seq);
    const [workers, metrics] = await Promise.all([
      window.agyDesktop.orchestrator.listWorkers(parentSessionId).catch(() => []),
      window.agyDesktop.orchestrator.getWorkerMetrics(parentSessionId).catch(() => []),
    ]);
    if (workerRefreshSeqByParent.get(parentSessionId) !== seq) {
      return;
    }
    set((s) => {
      if (!isSessionKnown(s, parentSessionId)) {
        return s;
      }
      let nextRunning = s.runningSessions;
      let nextStarted = s.turnStartedAtBySession;
      let nextStatus = s.runtimeStatusBySession;
      for (const w of workers) {
        const isTerminal =
          w.workerStatus === "completed" ||
          w.workerStatus === "failed" ||
          w.workerStatus === "cancelled";
        if (isTerminal && nextRunning[w.id] === true) {
          pendingStreamDeltas.delete(w.id);
          if (nextRunning === s.runningSessions) {
            nextRunning = { ...s.runningSessions };
          }
          nextRunning[w.id] = false;
          if (nextStarted[w.id] !== undefined) {
            if (nextStarted === s.turnStartedAtBySession) {
              nextStarted = { ...s.turnStartedAtBySession };
            }
            delete nextStarted[w.id];
          }
          if (nextStatus[w.id] !== undefined) {
            if (nextStatus === s.runtimeStatusBySession) {
              nextStatus = { ...s.runtimeStatusBySession };
            }
            delete nextStatus[w.id];
          }
        }
      }
      return {
        workersByParent: { ...s.workersByParent, [parentSessionId]: workers },
        workerMetricsByParent: { ...s.workerMetricsByParent, [parentSessionId]: metrics },
        ...(nextRunning !== s.runningSessions ? { runningSessions: nextRunning } : {}),
        ...(nextStarted !== s.turnStartedAtBySession
          ? { turnStartedAtBySession: nextStarted }
          : {}),
        ...(nextStatus !== s.runtimeStatusBySession ? { runtimeStatusBySession: nextStatus } : {}),
      };
    });
  },

  setSelectedWorkerId: (workerId) => set({ selectedWorkerId: workerId }),

  inspectWorkerInPanel: (workerId) =>
    set((s) => ({
      selectedWorkerId: workerId,
      ...persistWorkPanelForSession(s, {
        open: true,
        activeTab: "workers",
      }),
    })),

  refreshCustomModes: async () => {
    const customModes = await window.agyDesktop.modes.list().catch(() => []);
    set({ customModes });
  },

  refreshModeRun: async (sessionId) => {
    const seq = (modeRunRefreshSeqBySession.get(sessionId) ?? 0) + 1;
    modeRunRefreshSeqBySession.set(sessionId, seq);
    const run = await window.agyDesktop.modeRun.get(sessionId).catch(() => null);
    if (modeRunRefreshSeqBySession.get(sessionId) !== seq) return;
    set((s) => {
      if (!isSessionKnown(s, sessionId)) return s;
      return {
        modeRunBySession: { ...s.modeRunBySession, [sessionId]: run },
      };
    });
  },

  refreshTodos: async (sessionId) => {
    const seq = (todosRefreshSeqBySession.get(sessionId) ?? 0) + 1;
    todosRefreshSeqBySession.set(sessionId, seq);
    const todos = await window.agyDesktop.todos.list(sessionId).catch(() => []);
    if (todosRefreshSeqBySession.get(sessionId) !== seq) return;
    set((s) => {
      if (!isSessionKnown(s, sessionId)) return s;
      return {
        todosBySession: { ...s.todosBySession, [sessionId]: todos },
      };
    });
  },

  refreshBgTasks: async (sessionId) => {
    const seq = (bgTasksRefreshSeqBySession.get(sessionId) ?? 0) + 1;
    bgTasksRefreshSeqBySession.set(sessionId, seq);
    const tasks = await window.agyDesktop.bg.list(sessionId).catch(() => []);
    if (bgTasksRefreshSeqBySession.get(sessionId) !== seq) return;
    set((s) => {
      if (!isSessionKnown(s, sessionId)) return s;
      return {
        bgTasksBySession: { ...s.bgTasksBySession, [sessionId]: tasks },
      };
    });
  },

  refreshArtifacts: async (sessionId) => {
    const seq = (artifactsRefreshSeqBySession.get(sessionId) ?? 0) + 1;
    artifactsRefreshSeqBySession.set(sessionId, seq);
    const artifacts = await window.agyDesktop.artifacts.list(sessionId, 100).catch(() => []);
    if (artifactsRefreshSeqBySession.get(sessionId) !== seq) return;
    set((s) => {
      if (!isSessionKnown(s, sessionId)) return s;
      return {
        artifactsBySession: { ...s.artifactsBySession, [sessionId]: artifacts },
      };
    });
  },

  setTerminalOpen: (open) => {
    set({ terminalOpen: open });
  },

  toggleTerminalOpen: () => {
    set((state) => ({ terminalOpen: !state.terminalOpen }));
  },

  attachTerminalDrawer: (payload) => {
    set({
      pendingTerminalAttach: payload,
      settingsOpen: false,
      terminalOpen: true,
    });
  },

  clearPendingTerminalAttach: () => {
    set({ pendingTerminalAttach: null });
  },

  respondPermission: async (sessionId, requestId, decision, optionId) => {
    const prevList = get().pendingPermissionsBySession[sessionId] ?? [];
    const removedIdx = prevList.findIndex((r) => r.requestId === requestId);
    const removedItem = removedIdx >= 0 ? prevList[removedIdx] : undefined;

    set((s) => {
      const nextPerms = (s.pendingPermissionsBySession[sessionId] ?? []).filter(
        (r) => r.requestId !== requestId,
      );
      const prevTel = s.telemetryBySession[sessionId];
      const hasRemainingWaits =
        nextPerms.length > 0 ||
        (s.pendingAsksBySession[sessionId]?.length ?? 0) > 0 ||
        Object.keys(prevTel?.activeToolStarts ?? {}).length > 0;
      return {
        pendingPermissionsBySession: {
          ...s.pendingPermissionsBySession,
          [sessionId]: nextPerms,
        },
        ...(prevTel && s.runningSessions[sessionId]
          ? {
              telemetryBySession: {
                ...s.telemetryBySession,
                [sessionId]: closeTelemetryWaitWindowIfIdle(prevTel, Date.now(), hasRemainingWaits),
              },
            }
          : {}),
      };
    });

    try {
      await window.agyDesktop.agent.respondPermission({ requestId, decision, optionId });
    } catch (err) {
      if (removedItem) {
        set((s) => {
          const current = s.pendingPermissionsBySession[sessionId] ?? [];
          if (current.some((r) => r.requestId === requestId)) return s;
          const restored = [...current];
          restored.splice(Math.min(removedIdx, restored.length), 0, removedItem);
          const prevTel = s.telemetryBySession[sessionId];
          return {
            pendingPermissionsBySession: {
              ...s.pendingPermissionsBySession,
              [sessionId]: restored,
            },
            ...(prevTel && s.runningSessions[sessionId]
              ? {
                  telemetryBySession: {
                    ...s.telemetryBySession,
                    [sessionId]: openTelemetryWaitWindow(prevTel, Date.now()),
                  },
                }
              : {}),
          };
        });
      }
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  respondAsk: async (sessionId, requestId, optionIds, customAnswer) => {
    const prevList = get().pendingAsksBySession[sessionId] ?? [];
    const removedIdx = prevList.findIndex((r) => r.requestId === requestId);
    const removedItem = removedIdx >= 0 ? prevList[removedIdx] : undefined;
    const removedDraft = get().askDraftsByRequestId[requestId];

    set((s) => {
      const nextAskDrafts = { ...s.askDraftsByRequestId };
      delete nextAskDrafts[requestId];
      const nextAsks = (s.pendingAsksBySession[sessionId] ?? []).filter(
        (r) => r.requestId !== requestId,
      );
      const prevTel = s.telemetryBySession[sessionId];
      const hasRemainingWaits =
        nextAsks.length > 0 ||
        (s.pendingPermissionsBySession[sessionId]?.length ?? 0) > 0 ||
        Object.keys(prevTel?.activeToolStarts ?? {}).length > 0;
      return {
        pendingAsksBySession: {
          ...s.pendingAsksBySession,
          [sessionId]: nextAsks,
        },
        askDraftsByRequestId: nextAskDrafts,
        ...(prevTel && s.runningSessions[sessionId]
          ? {
              telemetryBySession: {
                ...s.telemetryBySession,
                [sessionId]: closeTelemetryWaitWindowIfIdle(prevTel, Date.now(), hasRemainingWaits),
              },
            }
          : {}),
      };
    });

    try {
      await window.agyDesktop.agent.respondAsk({ requestId, optionIds, customAnswer });
    } catch (err) {
      if (removedItem) {
        set((s) => {
          const current = s.pendingAsksBySession[sessionId] ?? [];
          if (current.some((r) => r.requestId === requestId)) return s;
          const restored = [...current];
          restored.splice(Math.min(removedIdx, restored.length), 0, removedItem);
          const prevTel = s.telemetryBySession[sessionId];
          return {
            pendingAsksBySession: {
              ...s.pendingAsksBySession,
              [sessionId]: restored,
            },
            ...(removedDraft
              ? {
                  askDraftsByRequestId: {
                    ...s.askDraftsByRequestId,
                    [requestId]: removedDraft,
                  },
                }
              : {}),
            ...(prevTel && s.runningSessions[sessionId]
              ? {
                  telemetryBySession: {
                    ...s.telemetryBySession,
                    [sessionId]: openTelemetryWaitWindow(prevTel, Date.now()),
                  },
                }
              : {}),
          };
        });
      }
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  resolvePlan: async (approvalId, decision, permissionMode) => {
    await window.agyDesktop.agent.resolvePlan({ approvalId, decision, permissionMode });
    await get().refreshActiveTranscript();
  },
});
