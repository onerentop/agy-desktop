import { isCustomOrchestratorModel } from "@agy-desktop/shared";
import { i18n } from "../../lib/i18n.ts";
import { isRemoteHttpTransportMode } from "../../lib/transport/agyTransport.ts";
import {
  DEFAULT_WORK_PANEL_STATE,
  isSessionKnown,
  loadBookmarkedBlocks,
  omitKey,
  pruneRecordBySession,
  pushNavHistory,
  saveBookmarkedBlocks,
} from "./helpers.ts";
import {
  artifactsRefreshSeqBySession,
  bgTasksRefreshSeqBySession,
  cancelScheduledStreamDeltaFlush,
  contextCheckpointsRefreshSeqBySession,
  modeRunRefreshSeqBySession,
  pendingStreamDeltas,
  sideChatReqSeqBySession,
  storeRuntime,
  todosRefreshSeqBySession,
  workerRefreshSeqByParent,
} from "./runtime.ts";
import type { AppSliceCreator, NavEntry, SessionSlice } from "./types.ts";

export const createSessionSlice: AppSliceCreator<SessionSlice> = (set, get) => ({
  sessions: [],
  sessionSort: "recent",
  showArchivedSessions: false,
  activeSessionId: null,
  navHistory: [{ sessionId: null }],
  navIndex: 0,
  splitSessionId: null,
  splitRatio: 0.45,
  highlightBlockId: null,
  bookmarkedBlockIdsBySession: loadBookmarkedBlocks(),
  contextCheckpoints: [],
  compactingSessions: {},

  selectSession: async (sessionId, options) => {
    const state = get();
    const reqSeq = ++storeRuntime.transcriptLoadSeq;
    storeRuntime.olderBlocksLoadSeq += 1;
    storeRuntime.reviewStatusLoadSeq += 1;
    const pushHistory = options?.pushHistory ?? true;
    const navPatch = pushHistory ? pushNavHistory(state.navHistory, state.navIndex, sessionId) : {};

    const savedPanel = state.workPanelBySession[sessionId] ?? {
      ...DEFAULT_WORK_PANEL_STATE,
    };

    const keepSessionIds = new Set<string>([sessionId]);
    for (const [sid, active] of Object.entries(state.runningSessions)) {
      if (active) keepSessionIds.add(sid);
    }
    for (const [sid, settling] of Object.entries(state.settlingSessions)) {
      if (settling) keepSessionIds.add(sid);
    }

    set({
      mainView: "chat",
      activeSessionId: sessionId,
      ...navPatch,
      turns: [],
      blocks: [],
      planApprovals: [],
      contextCheckpoints: [],
      transcriptHasMoreBlocks: false,
      transcriptTotalBlockCount: 0,
      transcriptOldestSeq: null,
      transcriptLoadingOlder: false,
      reviewStatus: null,
      workPanelOpen: savedPanel.open,
      workPanelTab: savedPanel.activeTab,
      workPanelSelectedFile: savedPanel.selectedFile,
      workPanelPreviewUrl: savedPanel.previewUrl,
      workPanelMaximized: savedPanel.maximized,
      streamingTextBySession: pruneRecordBySession(state.streamingTextBySession, keepSessionIds, 2),
      streamingThinkingBySession: pruneRecordBySession(
        state.streamingThinkingBySession,
        keepSessionIds,
        2,
      ),
      streamingToolsBySession: pruneRecordBySession(
        state.streamingToolsBySession,
        keepSessionIds,
        2,
      ),
      streamingTimelineBySession: pruneRecordBySession(
        state.streamingTimelineBySession,
        keepSessionIds,
        2,
      ),
      artifactsBySession: pruneRecordBySession(state.artifactsBySession, keepSessionIds),
      todosBySession: pruneRecordBySession(state.todosBySession, keepSessionIds),
      bgTasksBySession: pruneRecordBySession(state.bgTasksBySession, keepSessionIds),
      worktreeStatusBySession: pruneRecordBySession(state.worktreeStatusBySession, keepSessionIds),
    });

    const INITIAL_TRANSCRIPT_BLOCK_LIMIT = 180;
    let data: Awaited<ReturnType<typeof window.agyDesktop.sessions.getTranscript>>;
    try {
      data = await window.agyDesktop.sessions.getTranscript(sessionId, {
        limit: INITIAL_TRANSCRIPT_BLOCK_LIMIT,
      });
    } catch (err) {
      if (reqSeq !== storeRuntime.transcriptLoadSeq || get().activeSessionId !== sessionId) return;
      const msg = err instanceof Error ? err.message : String(err);
      get().showToast(msg || "Failed to load session transcript", "error");
      return;
    }
    // Guard against stale response if user switched again quickly (including A -> B -> A)
    if (reqSeq !== storeRuntime.transcriptLoadSeq || get().activeSessionId !== sessionId) return;

    // Speculatively pre-attach a warm standby ACP process only in local desktop mode
    // (avoids triggering 403 / audit noise against remote read-only servers).
    if (!isRemoteHttpTransportMode()) {
      void window.agyDesktop.agent.preattachSession?.(sessionId)?.catch?.(() => {});
    }

    const session = get().sessions.find((s) => s.id === sessionId);
    const proj = session?.projectId
      ? get().allProjects.find((p) => p.id === session.projectId)
      : null;
    const effectivePath = session?.worktreePath ?? proj?.rootPath ?? null;

    // Commit transcript immediately without blocking on git review.status
    set((s) => ({
      turns: data.turns,
      blocks: data.blocks,
      transcriptHasMoreBlocks: Boolean(data.hasMoreBlocks),
      transcriptTotalBlockCount: data.totalBlockCount ?? data.blocks.length,
      transcriptOldestSeq: data.oldestBlockSeq ?? data.blocks[0]?.seq ?? null,
      transcriptLoadingOlder: false,
      planApprovals: data.planApprovals,
      reviewStatus: null,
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

    if (effectivePath) {
      const reviewSeq = ++storeRuntime.reviewStatusLoadSeq;
      void window.agyDesktop.review
        .status(effectivePath)
        .then((reviewStatus) => {
          if (
            reviewSeq === storeRuntime.reviewStatusLoadSeq &&
            get().activeSessionId === sessionId
          ) {
            set({ reviewStatus });
          }
        })
        .catch(() => {});
    }
    if (session?.worktreePath) {
      void get().refreshWorktreeStatus(session.id);
    }
    void get().refreshWorkers(sessionId);
    void get().refreshContextCheckpoints(sessionId);
    void get().refreshSkillsForActiveProject();
    void get().refreshModeRun(sessionId);
    void get().refreshTodos(sessionId);
    void get().refreshBgTasks(sessionId);
    void get().refreshArtifacts(sessionId);
  },

  createSession: async (projectId, options) => {
    const reuseEmpty = options?.reuseEmpty ?? true;
    const requestedBotId = options?.botId ?? null;
    const resolvedBackendId = options?.backendId ?? get().config.defaultBackendId ?? "antigravity";
    if (reuseEmpty) {
      const targetTitle = options?.title ?? "New Session";
      const candidates = get()
        .sessions.filter(
          (s) =>
            !s.archived &&
            !s.isScheduled &&
            !s.parentSessionId &&
            !s.worktreePath &&
            s.projectId === projectId &&
            (s.botId ?? null) === requestedBotId &&
            (requestedBotId !== null || s.title === targetTitle) &&
            !get().runningSessions[s.id] &&
            (s.backendId ?? get().config.defaultBackendId ?? "antigravity") === resolvedBackendId,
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
    const isAgyBackend = resolvedBackendId === "antigravity";
    const resolvedModelId =
      options?.modelId !== undefined
        ? options.modelId
        : isAgyBackend || isCustomOrchestratorModel(cfg.defaultModelId)
          ? cfg.defaultModelId
          : null;
    const created = await window.agyDesktop.sessions.create({
      projectId,
      ...(options?.title ? { title: options.title } : {}),
      mode: cfg.defaultSessionMode,
      permissionMode: cfg.defaultPermissionMode,
      modelId: resolvedModelId,
      thoughtLevel: isAgyBackend ? cfg.defaultThoughtLevel : null,
      backendId: resolvedBackendId,
      ...(requestedBotId ? { botId: requestedBotId } : {}),
    });
    await get().refreshProjectsAndSessions();
    await get().selectSession(created.id);
    return created;
  },

  deleteSession: async (sessionId) => {
    await window.agyDesktop.sessions.delete(sessionId);
    storeRuntime.sessionsListSeq += 1;
    pendingStreamDeltas.delete(sessionId);
    workerRefreshSeqByParent.delete(sessionId);
    contextCheckpointsRefreshSeqBySession.delete(sessionId);
    modeRunRefreshSeqBySession.delete(sessionId);
    todosRefreshSeqBySession.delete(sessionId);
    bgTasksRefreshSeqBySession.delete(sessionId);
    artifactsRefreshSeqBySession.delete(sessionId);
    sideChatReqSeqBySession.delete(sessionId);
    if (pendingStreamDeltas.size === 0) {
      cancelScheduledStreamDeltaFlush();
    }
    set((s) => {
      let nextAskDrafts = s.askDraftsByRequestId;
      const pendingAsks = s.pendingAsksBySession[sessionId];
      if (pendingAsks && pendingAsks.length > 0) {
        nextAskDrafts = { ...s.askDraftsByRequestId };
        for (const ask of pendingAsks) {
          delete nextAskDrafts[ask.requestId];
        }
      }

      const nextBookmarks = omitKey(s.bookmarkedBlockIdsBySession, sessionId);
      if (nextBookmarks !== s.bookmarkedBlockIdsBySession) {
        saveBookmarkedBlocks(nextBookmarks);
      }

      let removedAtOrBeforeIndex = 0;
      const filteredHistory: NavEntry[] = [];
      for (let i = 0; i < s.navHistory.length; i += 1) {
        const entry = s.navHistory[i];
        if (!entry || entry.sessionId === sessionId) {
          if (i <= s.navIndex) removedAtOrBeforeIndex += 1;
          continue;
        }
        filteredHistory.push(entry);
      }
      const nextNavHistory = filteredHistory.length > 0 ? filteredHistory : [{ sessionId: null }];
      const nextNavIndex = Math.max(
        0,
        Math.min(nextNavHistory.length - 1, s.navIndex - removedAtOrBeforeIndex),
      );

      return {
        sessions: s.sessions.filter((item) => item.id !== sessionId),
        splitSessionId: s.splitSessionId === sessionId ? null : s.splitSessionId,
        navHistory: nextNavHistory,
        navIndex: nextNavIndex,
        runningSessions: omitKey(s.runningSessions, sessionId),
        settlingSessions: omitKey(s.settlingSessions, sessionId),
        compactingSessions: omitKey(s.compactingSessions, sessionId),
        bookmarkedBlockIdsBySession: nextBookmarks,
        pendingSideChatQuote:
          s.pendingSideChatQuote?.sessionId === sessionId ? null : s.pendingSideChatQuote,
        sideChatHistoryBySession: omitKey(s.sideChatHistoryBySession, sessionId),
        sideChatInputBySession: omitKey(s.sideChatInputBySession, sessionId),
        sideChatQuoteBySession: omitKey(s.sideChatQuoteBySession, sessionId),
        sideChatLoadingBySession: omitKey(s.sideChatLoadingBySession, sessionId),
        turnStartedAtBySession: omitKey(s.turnStartedAtBySession, sessionId),
        telemetryBySession: omitKey(s.telemetryBySession, sessionId),
        runtimeStatusBySession: omitKey(s.runtimeStatusBySession, sessionId),
        streamingTextBySession: omitKey(s.streamingTextBySession, sessionId),
        streamingThinkingBySession: omitKey(s.streamingThinkingBySession, sessionId),
        streamingToolsBySession: omitKey(s.streamingToolsBySession, sessionId),
        streamingTimelineBySession: omitKey(s.streamingTimelineBySession, sessionId),
        todoStepsBySession: omitKey(s.todoStepsBySession, sessionId),
        pendingPermissionsBySession: omitKey(s.pendingPermissionsBySession, sessionId),
        pendingAsksBySession: omitKey(s.pendingAsksBySession, sessionId),
        queuedPromptsBySession: omitKey(s.queuedPromptsBySession, sessionId),
        draftsBySession: omitKey(s.draftsBySession, sessionId),
        inputHistoryBySession: omitKey(s.inputHistoryBySession, sessionId),
        askDraftsByRequestId: nextAskDrafts,
        worktreeStatusBySession: omitKey(s.worktreeStatusBySession, sessionId),
        workersByParent: omitKey(s.workersByParent, sessionId),
        workerMetricsByParent: omitKey(s.workerMetricsByParent, sessionId),
        modeRunBySession: omitKey(s.modeRunBySession, sessionId),
        todosBySession: omitKey(s.todosBySession, sessionId),
        bgTasksBySession: omitKey(s.bgTasksBySession, sessionId),
        artifactsBySession: omitKey(s.artifactsBySession, sessionId),
        workPanelBySession: omitKey(s.workPanelBySession, sessionId),
      };
    });
    await get().refreshProjectsAndSessions();
    if (get().activeSessionId === sessionId) {
      const next = get().sessions.find((s) => !s.isScheduled && !s.parentSessionId)?.id ?? null;
      if (next) {
        await get().selectSession(next);
      } else {
        storeRuntime.transcriptLoadSeq += 1;
        storeRuntime.olderBlocksLoadSeq += 1;
        storeRuntime.reviewStatusLoadSeq += 1;
        set({
          activeSessionId: null,
          turns: [],
          blocks: [],
          transcriptHasMoreBlocks: false,
          transcriptTotalBlockCount: 0,
          transcriptOldestSeq: null,
          transcriptLoadingOlder: false,
          planApprovals: [],
          reviewStatus: null,
          contextCheckpoints: [],
        });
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
      const next = get().sessions.find((s) => !s.isScheduled && !s.parentSessionId)?.id ?? null;
      if (next) {
        await get().selectSession(next);
      } else {
        storeRuntime.reviewStatusLoadSeq += 1;
        set({
          activeSessionId: null,
          turns: [],
          blocks: [],
          planApprovals: [],
          reviewStatus: null,
          contextCheckpoints: [],
        });
      }
    }
  },

  switchSessionBackend: async (sessionId, backendId) => {
    const updated = await window.agyDesktop.sessions.switchBackend({ sessionId, backendId });
    set((s) => ({
      sessions: s.sessions.map((item) => (item.id === updated.id ? updated : item)),
    }));
    if (get().activeSessionId === updated.id) {
      void get().refreshActiveTranscript();
    }
    return updated;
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
    if (target.sessionId) {
      set({ navIndex: navIndex - 1 });
      void get().selectSession(target.sessionId, { pushHistory: false });
      return;
    }
    storeRuntime.transcriptLoadSeq += 1;
    storeRuntime.olderBlocksLoadSeq += 1;
    storeRuntime.reviewStatusLoadSeq += 1;
    const savedPanel = { ...DEFAULT_WORK_PANEL_STATE };
    set({
      mainView: "chat",
      navIndex: navIndex - 1,
      activeSessionId: null,
      workPanelOpen: savedPanel.open,
      workPanelTab: savedPanel.activeTab,
      workPanelSelectedFile: savedPanel.selectedFile,
      workPanelPreviewUrl: savedPanel.previewUrl,
      workPanelMaximized: savedPanel.maximized,
      turns: [],
      blocks: [],
      transcriptHasMoreBlocks: false,
      transcriptTotalBlockCount: 0,
      transcriptOldestSeq: null,
      transcriptLoadingOlder: false,
      planApprovals: [],
      reviewStatus: null,
      contextCheckpoints: [],
    });
  },

  navigateForward: () => {
    const { navIndex, navHistory } = get();
    if (navIndex >= navHistory.length - 1) return;
    const target = navHistory[navIndex + 1];
    if (!target) return;
    if (target.sessionId) {
      set({ navIndex: navIndex + 1 });
      void get().selectSession(target.sessionId, { pushHistory: false });
      return;
    }
    storeRuntime.transcriptLoadSeq += 1;
    storeRuntime.olderBlocksLoadSeq += 1;
    storeRuntime.reviewStatusLoadSeq += 1;
    const savedPanel = { ...DEFAULT_WORK_PANEL_STATE };
    set({
      mainView: "chat",
      navIndex: navIndex + 1,
      activeSessionId: null,
      workPanelOpen: savedPanel.open,
      workPanelTab: savedPanel.activeTab,
      workPanelSelectedFile: savedPanel.selectedFile,
      workPanelPreviewUrl: savedPanel.previewUrl,
      workPanelMaximized: savedPanel.maximized,
      turns: [],
      blocks: [],
      transcriptHasMoreBlocks: false,
      transcriptTotalBlockCount: 0,
      transcriptOldestSeq: null,
      transcriptLoadingOlder: false,
      planApprovals: [],
      reviewStatus: null,
      contextCheckpoints: [],
    });
  },

  openSplitSession: (sessionId) =>
    set((s) => {
      if (!sessionId || sessionId === s.activeSessionId) {
        return { mainView: "chat" };
      }
      return {
        mainView: "chat",
        splitSessionId: sessionId,
      };
    }),

  closeSplitSession: () => set({ splitSessionId: null }),

  swapSplitSession: () => {
    const { activeSessionId, splitSessionId } = get();
    if (!splitSessionId || !activeSessionId || splitSessionId === activeSessionId) return;
    set({ splitSessionId: activeSessionId });
    void get().selectSession(splitSessionId);
  },

  setSplitRatio: (ratio) =>
    set({
      splitRatio: Math.min(0.68, Math.max(0.28, ratio)),
    }),

  jumpToSessionBlock: async (sessionId, blockId) => {
    set({ mainView: "chat", notificationsOpen: false });
    await get().selectSession(sessionId);
    if (get().activeSessionId !== sessionId) return;
    if (blockId && get().transcriptHasMoreBlocks && !get().blocks.some((b) => b.id === blockId)) {
      await get().loadOlderTranscriptBlocks(true);
      if (get().activeSessionId !== sessionId) return;
    }
    if (blockId) {
      if (storeRuntime.highlightTimerId !== null) {
        clearTimeout(storeRuntime.highlightTimerId);
        storeRuntime.highlightTimerId = null;
      }
      set({ highlightBlockId: blockId });
      storeRuntime.highlightTimerId = setTimeout(() => {
        storeRuntime.highlightTimerId = null;
        if (get().highlightBlockId === blockId) {
          set({ highlightBlockId: null });
        }
      }, 2600);
    }
  },

  exportSession: async (sessionId, format) => {
    try {
      const res = await window.agyDesktop.sessions.exportSession(sessionId, format);
      if (res.ok && res.filePath) {
        get().showToast(i18n.t("exportSuccess", { path: res.filePath }), "success");
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : i18n.t("exportFailed"), "error");
    }
  },

  copySessionRef: async (sessionId, blockId) => {
    try {
      const uri = blockId
        ? `agy-context://v1/session/${sessionId}/block/${blockId}`
        : `agy-context://v1/session/${sessionId}`;
      await navigator.clipboard.writeText(uri);
      get().showToast(i18n.t("sessionRefCopiedToast"), "success");
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  copySessionContext: async (sessionId, blockId) => {
    try {
      const payload = await window.agyDesktop.sessions.buildContextPayload({
        sessionId,
        blockId: blockId ?? null,
      });
      await navigator.clipboard.writeText(payload.clipboardMarkdown);
      get().showToast(
        i18n.t("sessionContextCopiedToast", {
          title: payload.title,
          count: payload.includedCount,
        }),
        "success",
      );
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  toggleBookmarkBlock: (sessionId, blockId) => {
    set((state) => {
      const current = state.bookmarkedBlockIdsBySession[sessionId] ?? [];
      const exists = current.includes(blockId);
      const nextList = exists ? current.filter((id) => id !== blockId) : [...current, blockId];
      const nextMap = { ...state.bookmarkedBlockIdsBySession };
      if (nextList.length > 0) {
        nextMap[sessionId] = nextList;
      } else {
        delete nextMap[sessionId];
      }
      saveBookmarkedBlocks(nextMap);
      return { bookmarkedBlockIdsBySession: nextMap };
    });
  },

  refreshContextCheckpoints: async (sessionId) => {
    const seq = (contextCheckpointsRefreshSeqBySession.get(sessionId) ?? 0) + 1;
    contextCheckpointsRefreshSeqBySession.set(sessionId, seq);
    const checkpoints = await window.agyDesktop.context.listCheckpoints(sessionId).catch(() => []);
    if (contextCheckpointsRefreshSeqBySession.get(sessionId) !== seq) {
      return;
    }
    set((s) => {
      if (s.activeSessionId !== sessionId || !isSessionKnown(s, sessionId)) {
        return s;
      }
      return { contextCheckpoints: checkpoints };
    });
  },

  compactSession: async (sessionId, options) => {
    if (get().compactingSessions[sessionId]) return;
    set((s) => ({
      compactingSessions: { ...s.compactingSessions, [sessionId]: true },
    }));
    try {
      const { checkpoint, strategy } = await window.agyDesktop.context.compact(sessionId, options);
      set((s) => {
        const prevTel = s.telemetryBySession[sessionId];
        if (!prevTel) return s;
        return {
          telemetryBySession: {
            ...s.telemetryBySession,
            [sessionId]: {
              ...prevTel,
              contextUsed: null,
              lastTurnInputTokens: 0,
              lastTurnOutputTokens: 0,
              lastTurnThinkingTokens: 0,
              lastTurnCachedReadTokens: undefined,
              lastTurnCachedWriteTokens: undefined,
              lastTurnTotalTokens: undefined,
            },
          },
        };
      });
      await get().refreshActiveTranscript();
      await get().refreshContextCheckpoints(sessionId);
      const toastKey = strategy === "llm" ? "compactDoneLlmToast" : "compactDoneFallbackToast";
      get().showToast(
        i18n.t(toastKey, {
          before: checkpoint.estimatedTokensBefore,
          after: checkpoint.estimatedTokensAfter,
        }),
        strategy === "llm" ? "success" : "info",
      );
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      set((s) => {
        if (!s.compactingSessions[sessionId]) return s;
        const next = { ...s.compactingSessions };
        delete next[sessionId];
        return { compactingSessions: next };
      });
    }
  },
});
