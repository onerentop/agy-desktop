import { createEmptySessionTelemetry } from "../../lib/contextUsageMetrics.ts";
import { i18n } from "../../lib/i18n.ts";
import {
  DEFAULT_AVAILABLE_COMMANDS,
  DEFAULT_WORK_PANEL_STATE,
  isSessionKnown,
  MAX_SIDE_CHAT_HISTORY_PER_SESSION,
  omitKey,
} from "./helpers.ts";
import {
  cancelScheduledStreamDeltaFlush,
  pendingStreamDeltas,
  sideChatReqSeqBySession,
  storeRuntime,
} from "./runtime.ts";
import type { AppSliceCreator, ChatSlice, SideChatMessage, WorkPanelTab } from "./types.ts";

export const createChatSlice: AppSliceCreator<ChatSlice> = (set, get) => ({
  turns: [],
  blocks: [],
  transcriptHasMoreBlocks: false,
  transcriptTotalBlockCount: 0,
  transcriptOldestSeq: null,
  transcriptLoadingOlder: false,
  planApprovals: [],
  runningSessions: {},
  settlingSessions: {},
  turnStartedAtBySession: {},
  telemetryBySession: {},
  runtimeStatusBySession: {},
  streamingTextBySession: {},
  streamingThinkingBySession: {},
  streamingToolsBySession: {},
  streamingTimelineBySession: {},
  todoStepsBySession: {},
  pendingPermissionsBySession: {},
  pendingAsksBySession: {},
  queuedPromptsBySession: {},
  draftsBySession: {},
  inputHistoryBySession: {},
  askDraftsByRequestId: {},
  availableCommands: DEFAULT_AVAILABLE_COMMANDS,
  pendingSideChatQuote: null,
  sideChatHistoryBySession: {},
  sideChatInputBySession: {},
  sideChatQuoteBySession: {},
  sideChatLoadingBySession: {},

  refreshActiveTranscript: async () => {
    const sid = get().activeSessionId;
    if (!sid) return;
    const reqSeq = ++storeRuntime.transcriptLoadSeq;
    const listSeq = ++storeRuntime.sessionsListSeq;
    const includeArchived = get().showArchivedSessions;
    const keepPaged = get().transcriptHasMoreBlocks;
    const pageLimit = keepPaged ? Math.max(120, get().blocks.length + 24) : undefined;
    const [data, sessions] = await Promise.all([
      window.agyDesktop.sessions.getTranscript(sid, pageLimit ? { limit: pageLimit } : undefined),
      window.agyDesktop.sessions.list(undefined, includeArchived),
    ]);
    if (reqSeq !== storeRuntime.transcriptLoadSeq || get().activeSessionId !== sid) {
      set((s) => {
        const shouldClearSettling = Boolean(s.settlingSessions[sid]) && !s.runningSessions[sid];
        const canUpdateSessions = listSeq === storeRuntime.sessionsListSeq;
        if (!shouldClearSettling && !canUpdateSessions) return s;
        return {
          ...(canUpdateSessions ? { sessions } : {}),
          ...(shouldClearSettling
            ? {
                settlingSessions: omitKey(s.settlingSessions, sid),
                streamingTextBySession: { ...s.streamingTextBySession, [sid]: "" },
                streamingThinkingBySession: { ...s.streamingThinkingBySession, [sid]: "" },
                streamingToolsBySession: { ...s.streamingToolsBySession, [sid]: [] },
                streamingTimelineBySession: { ...s.streamingTimelineBySession, [sid]: [] },
              }
            : {}),
        };
      });
      return;
    }
    const session = sessions.find((s) => s.id === sid) ?? get().sessions.find((s) => s.id === sid);
    const proj = session?.projectId
      ? get().allProjects.find((p) => p.id === session.projectId)
      : null;
    const effectivePath = session?.worktreePath ?? proj?.rootPath ?? null;

    set((s) => {
      const shouldClearSettling = Boolean(s.settlingSessions[sid]) && !s.runningSessions[sid];
      return {
        ...(listSeq === storeRuntime.sessionsListSeq ? { sessions } : {}),
        turns: data.turns,
        blocks: data.blocks,
        transcriptHasMoreBlocks: Boolean(data.hasMoreBlocks),
        transcriptTotalBlockCount: data.totalBlockCount ?? data.blocks.length,
        transcriptOldestSeq: data.oldestBlockSeq ?? data.blocks[0]?.seq ?? null,
        planApprovals: data.planApprovals,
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
        ...(shouldClearSettling
          ? {
              settlingSessions: omitKey(s.settlingSessions, sid),
              streamingTextBySession: { ...s.streamingTextBySession, [sid]: "" },
              streamingThinkingBySession: { ...s.streamingThinkingBySession, [sid]: "" },
              streamingToolsBySession: { ...s.streamingToolsBySession, [sid]: [] },
              streamingTimelineBySession: { ...s.streamingTimelineBySession, [sid]: [] },
            }
          : {}),
      };
    });

    if (effectivePath) {
      void get().refreshReviewStatus(sid, effectivePath);
    }
    if (session?.worktreePath) {
      void get().refreshWorktreeStatus(session.id);
    }
  },

  loadOlderTranscriptBlocks: async (loadAll = false) => {
    const sid = get().activeSessionId;
    if (!sid || get().transcriptLoadingOlder || !get().transcriptHasMoreBlocks) return;
    const oldestSeq = get().transcriptOldestSeq;
    if (!loadAll && oldestSeq === null) return;
    const olderSeq = ++storeRuntime.olderBlocksLoadSeq;

    set({ transcriptLoadingOlder: true });
    try {
      if (loadAll) {
        const full = await window.agyDesktop.sessions.getTranscript(sid);
        if (olderSeq !== storeRuntime.olderBlocksLoadSeq || get().activeSessionId !== sid) return;
        set((s) => {
          const seen = new Set(full.blocks.map((b) => b.id));
          const trailingOptimistic = s.blocks.filter(
            (b) =>
              !seen.has(b.id) &&
              Boolean((b.payload as Record<string, unknown> | undefined)?.optimistic),
          );
          const mergedBlocks =
            trailingOptimistic.length > 0 ? [...full.blocks, ...trailingOptimistic] : full.blocks;
          return {
            turns: full.turns,
            blocks: mergedBlocks,
            transcriptHasMoreBlocks: false,
            transcriptTotalBlockCount: full.blocks.length,
            transcriptOldestSeq: full.blocks[0]?.seq ?? null,
            transcriptLoadingOlder: false,
          };
        });
        return;
      }

      const page = await window.agyDesktop.sessions.loadOlderBlocks(sid, oldestSeq as number, 120);
      if (olderSeq !== storeRuntime.olderBlocksLoadSeq || get().activeSessionId !== sid) return;
      set((s) => {
        const seen = new Set(s.blocks.map((b) => b.id));
        const prepended = page.blocks.filter((b) => !seen.has(b.id));
        const merged = prepended.length > 0 ? [...prepended, ...s.blocks] : s.blocks;
        return {
          blocks: merged,
          transcriptHasMoreBlocks: page.hasMore,
          transcriptTotalBlockCount: page.totalCount,
          transcriptOldestSeq: page.oldestSeq ?? merged[0]?.seq ?? null,
          transcriptLoadingOlder: false,
        };
      });
    } catch {
      if (olderSeq === storeRuntime.olderBlocksLoadSeq && get().activeSessionId === sid) {
        set({ transcriptLoadingOlder: false });
      }
    }
  },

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

  attachImageToActiveDraft: (attachment) =>
    set((s) => {
      const sid = s.activeSessionId;
      if (!sid) return s;
      const prev = s.draftsBySession[sid] ?? { text: "", attachments: [] };
      const exists = prev.attachments.some((a) => a.path && a.path === attachment.path);
      if (exists) return s;
      return {
        draftsBySession: {
          ...s.draftsBySession,
          [sid]: { ...prev, attachments: [...prev.attachments, attachment] },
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

  beginOptimisticSend: (sessionId, text, attachments) => {
    pendingStreamDeltas.delete(sessionId);
    if (pendingStreamDeltas.size === 0) {
      cancelScheduledStreamDeltaFlush();
    }
    const now = Date.now();
    const tempBlockId = `optimistic-${now}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => {
      const prevTel = s.telemetryBySession[sessionId] ?? createEmptySessionTelemetry();
      const nextBlocks =
        s.activeSessionId === sessionId
          ? [
              ...s.blocks,
              {
                id: tempBlockId,
                sessionId,
                turnId: null,
                role: "user" as const,
                kind: "text" as const,
                payload: { text, attachments, optimistic: true },
                seq: (s.blocks[s.blocks.length - 1]?.seq ?? 0) + 1,
                createdAt: now,
              },
            ]
          : s.blocks;
      return {
        blocks: nextBlocks,
        runningSessions: { ...s.runningSessions, [sessionId]: true },
        settlingSessions: omitKey(s.settlingSessions, sessionId),
        turnStartedAtBySession: { ...s.turnStartedAtBySession, [sessionId]: now },
        runtimeStatusBySession: {
          ...s.runtimeStatusBySession,
          [sessionId]: { status: "preparing" },
        },
        streamingTextBySession: { ...s.streamingTextBySession, [sessionId]: "" },
        streamingThinkingBySession: { ...s.streamingThinkingBySession, [sessionId]: "" },
        streamingToolsBySession: { ...s.streamingToolsBySession, [sessionId]: [] },
        streamingTimelineBySession: { ...s.streamingTimelineBySession, [sessionId]: [] },
        telemetryBySession: {
          ...s.telemetryBySession,
          [sessionId]: {
            ...prevTel,
            activeTurnStartedAt: now,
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
          },
        },
      };
    });
    return tempBlockId;
  },

  rollbackOptimisticSend: (sessionId, tempBlockId, options) =>
    set((s) => {
      if (options?.keepRunning) {
        return {
          blocks: s.blocks.filter((b) => b.id !== tempBlockId),
        };
      }
      const nextStarted = { ...s.turnStartedAtBySession };
      delete nextStarted[sessionId];
      const nextStatus = { ...s.runtimeStatusBySession };
      delete nextStatus[sessionId];
      const prevTel = s.telemetryBySession[sessionId];
      return {
        blocks: s.blocks.filter((b) => b.id !== tempBlockId),
        runningSessions: { ...s.runningSessions, [sessionId]: false },
        turnStartedAtBySession: nextStarted,
        runtimeStatusBySession: nextStatus,
        ...(prevTel
          ? {
              telemetryBySession: {
                ...s.telemetryBySession,
                [sessionId]: {
                  ...prevTel,
                  activeTurnStartedAt: null,
                  activeFirstTokenAt: null,
                  activeLastTokenAt: null,
                  activeToolStarts: {},
                  activeToolWindowStartedAt: null,
                  activeToolElapsedMs: 0,
                  activeNetworkElapsedMs: 0,
                  activePostToolWaitStartedAt: null,
                  activeTurnOutputTokens: 0,
                  activeTurnThinkingTokens: 0,
                },
              },
            }
          : {}),
      };
    }),

  resetLiveStreamSegment: (sessionId) => {
    pendingStreamDeltas.delete(sessionId);
    set((s) => ({
      streamingTextBySession: { ...s.streamingTextBySession, [sessionId]: "" },
      streamingThinkingBySession: { ...s.streamingThinkingBySession, [sessionId]: "" },
      streamingToolsBySession: { ...s.streamingToolsBySession, [sessionId]: [] },
      streamingTimelineBySession: { ...s.streamingTimelineBySession, [sessionId]: [] },
    }));
  },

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

  steerQueuedPrompt: async (sessionId, queueItemId) => {
    const res = await window.agyDesktop.agent.steerQueuedPrompt(sessionId, queueItemId);
    if (res.ok && get().activeSessionId === sessionId) {
      await get().refreshActiveTranscript();
    }
    return res;
  },

  branchAndEditPrompt: async (sessionId, blockId, newText) => {
    const trimmed = newText.trim();
    if (!trimmed) return;
    try {
      const { branch } = await window.agyDesktop.sessions.branchAndTruncate({
        sessionId,
        fromBlockId: blockId,
      });
      await get().refreshProjectsAndSessions();
      await get().refreshActiveTranscript();
      get().showToast(i18n.t("editBranchPreserved", { title: branch.title }), "info");
      await window.agyDesktop.agent.sendPrompt({ sessionId, text: trimmed });
      await get().refreshActiveTranscript();
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  regenerateTurn: async (sessionId, turnId, userText, options) => {
    const trimmed = userText.trim();
    if (!trimmed) return;
    try {
      if (options?.modelId) {
        await get().updateSession({ id: sessionId, modelId: options.modelId });
      }
      const { branch } = await window.agyDesktop.sessions.branchAndTruncate({
        sessionId,
        fromTurnId: turnId,
      });
      await get().refreshProjectsAndSessions();
      await get().refreshActiveTranscript();
      get().showToast(i18n.t("regenerateBranchPreserved", { title: branch.title }), "info");
      await window.agyDesktop.agent.sendPrompt({ sessionId, text: trimmed });
      await get().refreshActiveTranscript();
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  openSideChatWithQuote: (sessionId, quote) =>
    set((s) => {
      const nextNonce = (s.pendingSideChatQuote?.nonce ?? 0) + 1;
      const nextPanels = {
        ...s.workPanelBySession,
        [sessionId]: {
          ...(s.workPanelBySession[sessionId] ?? DEFAULT_WORK_PANEL_STATE),
          open: true,
          activeTab: "side-chat" as WorkPanelTab,
        },
      };
      return {
        workPanelOpen: true,
        workPanelTab: "side-chat",
        workPanelBySession: nextPanels,
        pendingSideChatQuote: { sessionId, quote, nonce: nextNonce },
      };
    }),

  clearPendingSideChatQuote: () => set({ pendingSideChatQuote: null }),

  setSideChatInput: (sessionId, value) =>
    set((s) => ({
      sideChatInputBySession: { ...s.sideChatInputBySession, [sessionId]: value },
    })),

  setSideChatQuote: (sessionId, quote) =>
    set((s) => ({
      sideChatQuoteBySession: { ...s.sideChatQuoteBySession, [sessionId]: quote },
    })),

  clearSideChatHistory: (sessionId) => {
    const nextSeq = (sideChatReqSeqBySession.get(sessionId) ?? 0) + 1;
    sideChatReqSeqBySession.set(sessionId, nextSeq);
    set((s) => ({
      sideChatHistoryBySession: omitKey(s.sideChatHistoryBySession, sessionId),
      sideChatLoadingBySession: { ...s.sideChatLoadingBySession, [sessionId]: false },
    }));
  },

  sendSideChatQuestion: async (sessionId, isZh) => {
    const state = get();
    const q = (state.sideChatInputBySession[sessionId] ?? "").trim();
    if (!q || state.sideChatLoadingBySession[sessionId]) return;
    const reqSeq = (sideChatReqSeqBySession.get(sessionId) ?? 0) + 1;
    sideChatReqSeqBySession.set(sessionId, reqSeq);
    const quoteToSend = state.sideChatQuoteBySession[sessionId] ?? null;
    const priorHistory = (state.sideChatHistoryBySession[sessionId] ?? [])
      .filter((m) => !m.error)
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text }));

    const userMsg: SideChatMessage = {
      id: `sc-u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: "user",
      text: q,
      quote: quoteToSend,
    };

    set((s) => ({
      sideChatHistoryBySession: {
        ...s.sideChatHistoryBySession,
        [sessionId]: [...(s.sideChatHistoryBySession[sessionId] ?? []), userMsg].slice(
          -MAX_SIDE_CHAT_HISTORY_PER_SESSION,
        ),
      },
      sideChatInputBySession: { ...s.sideChatInputBySession, [sessionId]: "" },
      sideChatQuoteBySession: { ...s.sideChatQuoteBySession, [sessionId]: null },
      sideChatLoadingBySession: { ...s.sideChatLoadingBySession, [sessionId]: true },
    }));

    try {
      const res = await window.agyDesktop.sessions.askSideChat({
        sessionId,
        question: q,
        quote: quoteToSend,
        history: priorHistory,
      });
      if (sideChatReqSeqBySession.get(sessionId) !== reqSeq) return;
      const assistantMsg: SideChatMessage = {
        id: `sc-a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: "assistant",
        text: res.ok
          ? res.answer || (isZh ? "（未返回有效内容）" : "(Empty response)")
          : res.error || (isZh ? "侧边追问失败，请重试。" : "Side chat request failed."),
        modelId: res.modelId,
        error: !res.ok,
      };
      set((s) => {
        if (!isSessionKnown(s, sessionId)) return s;
        return {
          sideChatHistoryBySession: {
            ...s.sideChatHistoryBySession,
            [sessionId]: [...(s.sideChatHistoryBySession[sessionId] ?? []), assistantMsg].slice(
              -MAX_SIDE_CHAT_HISTORY_PER_SESSION,
            ),
          },
          sideChatLoadingBySession: { ...s.sideChatLoadingBySession, [sessionId]: false },
        };
      });
    } catch (err) {
      if (sideChatReqSeqBySession.get(sessionId) !== reqSeq) return;
      const msg = err instanceof Error ? err.message : String(err);
      set((s) => {
        if (!isSessionKnown(s, sessionId)) return s;
        return {
          sideChatHistoryBySession: {
            ...s.sideChatHistoryBySession,
            [sessionId]: [
              ...(s.sideChatHistoryBySession[sessionId] ?? []),
              {
                id: `sc-e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                role: "assistant" as const,
                text: msg,
                error: true,
              },
            ].slice(-MAX_SIDE_CHAT_HISTORY_PER_SESSION),
          },
          sideChatLoadingBySession: { ...s.sideChatLoadingBySession, [sessionId]: false },
        };
      });
    }
  },
});
