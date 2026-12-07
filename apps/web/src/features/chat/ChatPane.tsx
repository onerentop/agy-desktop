import {
  DEFAULT_GROUP_DISCUSSION_POLICY,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_ID,
  DEFAULT_MEMORY_BOT_PROFILE,
  type GroupDiscussionMode,
  type GroupDiscussionPolicy,
  type MemoryBotProfile,
  type ModelOption,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  Bot,
  CalendarClock,
  ChevronUp,
  FolderPlus,
  Loader2,
  Star,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TRANSCRIPT_WINDOW_STEP } from "../../lib/markdownStreaming.ts";
import { anchorResolvedPlansToBlocks } from "../../lib/planTimeline.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { AskToolCard, PermissionCard, PlanApprovalBar } from "../approvals/index.ts";
import { Composer, TaskDock } from "../composer/index.ts";
import { ModeRunStatusBar } from "../modes/index.ts";
import { ComputerUseInlineBar } from "./ComputerUseInlineBar.tsx";
import { ConversationWidthHandles } from "./ConversationWidthHandles.tsx";
import {
  buildTurnByIdMap,
  buildTurnFooterByLastBlockId,
  buildUserBlockByTurnIdMap,
  buildUserTextByTurnIdMap,
  computeHasPersistedLiveProcess,
  EMPTY_ASKS,
  EMPTY_BOOKMARKS,
  EMPTY_PERMISSIONS,
  EMPTY_WORKERS,
  filterUserBlocks,
  findActiveRunningTurnId,
} from "./chatPaneUtils.ts";
import { BotEmptyState } from "./components/BotEmptyState.tsx";
import { LiveStreamSection } from "./components/LiveStreamSection.tsx";
import { ProjectHeroSwitcher } from "./components/ProjectHeroSwitcher.tsx";
import { TranscriptSegmentList } from "./components/TranscriptSegmentList.tsx";
import { useChatScrollSync } from "./hooks/useChatScrollSync.ts";
import { OutOfCreditStrip } from "./OutOfCreditStrip.tsx";
import { RadialMenu } from "./RadialMenu.tsx";
import { type RewindScope, type RewindTarget, RewindTurnModal } from "./RewindTurnModal.tsx";
import { SelectionQuoteBar } from "./SelectionQuoteBar.tsx";
import { SessionOutlineRail } from "./SessionOutlineRail.tsx";
import { filterSupersededLiveBlocks, projectTranscriptSegments } from "./turnProcessModel.ts";

const GROUP_DISCUSSION_MODES: ReadonlyArray<{ value: GroupDiscussionMode; label: string }> = [
  { value: "relay", label: "顺序接力" },
  { value: "parallel", label: "并行盲答" },
  { value: "independent_review", label: "独立盲审" },
  { value: "roundtable", label: "圆桌讨论" },
];
const ROUNDTABLE_ROUNDS = [1, 2, 3, 4, 5] as const;

export function ChatPane() {
  const { t } = useTranslation();
  const chatMaxWidth = useAppStore((s) => s.config.chatMaxWidth);
  const cachedModels = useAppStore((s) => s.config.cachedModels);
  const showThinking = useAppStore((s) => s.config.showThinking);
  const autoCollapseThinking = useAppStore((s) => s.config.autoCollapseThinking);
  const autoTranslateThinking = useAppStore((s) => s.config.autoTranslateThinking);
  const enableRadialMenu = useAppStore((s) => s.config.enableRadialMenu);
  const defaultModelId = useAppStore((s) => s.config.defaultModelId);
  const ltmConfig = useAppStore((s) => s.config.longTermMemory);
  const groupChatPolicies = useAppStore((s) => s.config.groupChatPolicies);
  const locale = useAppStore((s) => s.config.locale);
  const authStatus = useAppStore((s) => s.authStatus);
  const binaryStatus = useAppStore((s) => s.binaryStatus);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const activeSession = useAppStore((s) =>
    s.activeSessionId ? (s.sessions.find((item) => item.id === s.activeSessionId) ?? null) : null,
  );
  const allProjects = useAppStore((s) => s.allProjects);
  const turns = useAppStore((s) => s.turns);
  const blocks = useAppStore((s) => s.blocks);
  const transcriptHasMoreBlocks = useAppStore((s) => s.transcriptHasMoreBlocks);
  const transcriptTotalBlockCount = useAppStore((s) => s.transcriptTotalBlockCount);
  const transcriptLoadingOlder = useAppStore((s) => s.transcriptLoadingOlder);
  const loadOlderTranscriptBlocks = useAppStore((s) => s.loadOlderTranscriptBlocks);
  const planApprovals = useAppStore((s) => s.planApprovals);
  const isRunning = useAppStore((s) =>
    s.activeSessionId ? s.runningSessions[s.activeSessionId] === true : false,
  );
  const isSettling = useAppStore((s) =>
    s.activeSessionId ? s.settlingSessions[s.activeSessionId] === true : false,
  );
  const showLiveOutput = isRunning || isSettling;
  const hasLiveText = useAppStore((s) =>
    Boolean(s.activeSessionId && s.streamingTextBySession[s.activeSessionId]),
  );
  const hasLiveStreamTimeline = useAppStore((s) => {
    if (!s.activeSessionId) return false;
    const list = s.streamingTimelineBySession[s.activeSessionId];
    if (!list || list.length === 0) return false;
    for (const item of list) {
      if (item.kind === "tool") return true;
      if (s.config.showThinking && item.text.trim().length > 0) return true;
    }
    return false;
  });
  const permissionQueue = useAppStore((s) =>
    s.activeSessionId
      ? (s.pendingPermissionsBySession[s.activeSessionId] ?? EMPTY_PERMISSIONS)
      : EMPTY_PERMISSIONS,
  );
  const askQueue = useAppStore((s) =>
    s.activeSessionId ? (s.pendingAsksBySession[s.activeSessionId] ?? EMPTY_ASKS) : EMPTY_ASKS,
  );

  const respondPermission = useAppStore((s) => s.respondPermission);
  const respondAsk = useAppStore((s) => s.respondAsk);
  const resolvePlan = useAppStore((s) => s.resolvePlan);
  const createSession = useAppStore((s) => s.createSession);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const openFileInWorkPanel = useAppStore((s) => s.openFileInWorkPanel);
  const openSettings = useAppStore((s) => s.openSettings);
  const openBotMemoryModal = useAppStore((s) => s.openBotMemoryModal);
  const refreshActiveTranscript = useAppStore((s) => s.refreshActiveTranscript);
  const refreshReviewStatus = useAppStore((s) => s.refreshReviewStatus);
  const showToast = useAppStore((s) => s.showToast);
  const scheduledTasks = useAppStore((s) => s.scheduledTasks);
  const subagents = useAppStore((s) => s.subagents);
  const models = useAppStore((s) => s.models);
  const openScheduled = useAppStore((s) => s.openScheduled);
  const derivedWorkers = useAppStore((s) =>
    s.activeSessionId ? (s.workersByParent[s.activeSessionId] ?? EMPTY_WORKERS) : EMPTY_WORKERS,
  );
  const selectSession = useAppStore((s) => s.selectSession);
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const highlightBlockId = useAppStore((s) => s.highlightBlockId);
  const branchAndEditPrompt = useAppStore((s) => s.branchAndEditPrompt);
  const regenerateTurn = useAppStore((s) => s.regenerateTurn);
  const copySessionRef = useAppStore((s) => s.copySessionRef);
  const jumpToSessionBlock = useAppStore((s) => s.jumpToSessionBlock);
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const openSideChatWithQuote = useAppStore((s) => s.openSideChatWithQuote);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const bookmarkedBlockIds = useAppStore((s) =>
    s.activeSessionId
      ? (s.bookmarkedBlockIdsBySession[s.activeSessionId] ?? EMPTY_BOOKMARKS)
      : EMPTY_BOOKMARKS,
  );
  const toggleBookmarkBlock = useAppStore((s) => s.toggleBookmarkBlock);
  const rewindRequestNonce = useAppStore((s) => s.rewindRequestNonce);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const updateSession = useAppStore((s) => s.updateSession);
  const compactSession = useAppStore((s) => s.compactSession);
  const compactingNow = useAppStore((s) =>
    s.activeSessionId ? s.compactingSessions[s.activeSessionId] === true : false,
  );
  const resolvedIsDark = useAppStore((s) => s.resolvedIsDark);

  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const liveChatWidth = dragWidth ?? chatMaxWidth ?? 760;
  const [radialPos, setRadialPos] = useState<{ x: number; y: number } | null>(null);
  const [showBookmarksOnly, setShowBookmarksOnly] = useState(false);
  const [rewindTarget, setRewindTarget] = useState<RewindTarget | null>(null);
  const [snapshotTurnIds, setSnapshotTurnIds] = useState<Set<string>>(() => new Set());
  const handledRewindNonceRef = useRef(rewindRequestNonce);
  const [dismissedErrorIds, setDismissedErrorIds] = useState<Record<string, boolean>>({});
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [submittingEdit, setSubmittingEdit] = useState(false);
  const [expandedCompactions, setExpandedCompactions] = useState<Record<string, boolean>>({});

  const activeProject = activeSession?.projectId
    ? (allProjects.find((p) => p.id === activeSession.projectId) ?? null)
    : null;
  const effectiveWorkspacePath = activeSession?.worktreePath ?? activeProject?.rootPath ?? null;
  const linkedScheduledTask = activeSession?.scheduledTaskId
    ? (scheduledTasks.find((tk) => tk.id === activeSession.scheduledTaskId) ?? null)
    : null;

  const pendingPlans = planApprovals.filter((p) => p.status === "pending");
  const resolvedPlans = useMemo(
    () => planApprovals.filter((p) => p.status !== "pending"),
    [planApprovals],
  );
  const anchoredResolvedPlans = useMemo(
    () => anchorResolvedPlansToBlocks(resolvedPlans, blocks),
    [resolvedPlans, blocks],
  );
  const hasPendingPlan = pendingPlans.length > 0;
  const hasBlockingInteraction = permissionQueue.length > 0 || askQueue.length > 0;

  const userBlocks = useMemo(() => filterUserBlocks(blocks), [blocks]);
  const turnById = useMemo(() => buildTurnByIdMap(turns), [turns]);
  const userTextByTurnId = useMemo(() => buildUserTextByTurnIdMap(blocks), [blocks]);
  const userBlockByTurnId = useMemo(() => buildUserBlockByTurnIdMap(blocks), [blocks]);
  const bookmarkedSet = useMemo(() => new Set(bookmarkedBlockIds), [bookmarkedBlockIds]);
  const availableModelCatalog = useMemo<ModelOption[]>(
    () => (models.length > 0 ? models : cachedModels),
    [models, cachedModels],
  );
  const turnFooterByLastBlockId = useMemo(
    () => buildTurnFooterByLastBlockId(blocks, turnById),
    [blocks, turnById],
  );

  const activeRunningTurnId = useMemo(
    () => findActiveRunningTurnId(turns, showLiveOutput, isSettling),
    [showLiveOutput, isSettling, turns],
  );

  const hasPersistedLiveProcess = useMemo(
    () =>
      computeHasPersistedLiveProcess({
        showLiveOutput,
        isRunning,
        blocks,
        activeRunningTurnId,
        showThinking,
        effectiveWorkspacePath,
      }),
    [showLiveOutput, isRunning, blocks, activeRunningTurnId, showThinking, effectiveWorkspacePath],
  );

  const hasLiveProcess = showLiveOutput && (hasLiveStreamTimeline || hasPersistedLiveProcess);

  const visibleBlocks = useMemo(
    () =>
      filterSupersededLiveBlocks(blocks, {
        activeRunningTurnId,
        hasLiveProcess,
        hasLiveText,
      }),
    [blocks, activeRunningTurnId, hasLiveProcess, hasLiveText],
  );

  const transcriptSegments = useMemo(
    () =>
      projectTranscriptSegments(visibleBlocks, {
        projectPath: effectiveWorkspacePath,
        turnById,
        showThinking,
      }),
    [visibleBlocks, effectiveWorkspacePath, turnById, showThinking],
  );

  const {
    scrollRef,
    contentRef,
    userMessageRefs,
    blockRefs,
    showScrollBottom,
    transcriptWindow,
    expandOlderSegments,
    scrollToBottom,
    updateScrollMetrics,
    handleLiveContentChange,
    handleWheel,
    handleOutlineHighlightBlock,
  } = useChatScrollSync({
    activeSessionId,
    blocks,
    userBlocks,
    transcriptSegments,
    showLiveOutput,
    highlightBlockId,
    transcriptHasMoreBlocks,
    transcriptLoadingOlder,
    loadOlderTranscriptBlocks,
  });

  useEffect(() => {
    if (activeSessionId !== undefined) {
      setShowBookmarksOnly(false);
      setRewindTarget(null);
      setDismissedErrorIds({});
      setEditingBlockId(null);
      setEditDraft("");
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (!activeSessionId || !effectiveWorkspacePath || turns.length === 0) {
      setSnapshotTurnIds(new Set());
      return;
    }
    let active = true;
    void window.agyDesktop.review
      .listTurnSnapshots(activeSessionId)
      .then((list) => {
        if (!active) return;
        setSnapshotTurnIds(new Set(list.filter((s) => !s.rolledBack).map((s) => s.turnId)));
      })
      .catch(() => {
        if (active) setSnapshotTurnIds(new Set());
      });
    return () => {
      active = false;
    };
  }, [activeSessionId, effectiveWorkspacePath, turns.length]);

  useEffect(() => {
    if (rewindRequestNonce === handledRewindNonceRef.current) return;
    handledRewindNonceRef.current = rewindRequestNonce;
    if (!activeSessionId || isRunning) {
      showToast(t("rewindUnavailable"), "info");
      return;
    }
    const latestUserBlock = userBlocks[userBlocks.length - 1];
    if (!latestUserBlock) {
      showToast(t("rewindUnavailable"), "info");
      return;
    }
    const textPreview = String((latestUserBlock.payload as Record<string, unknown>).text ?? "");
    const turn = latestUserBlock.turnId ? turnById.get(latestUserBlock.turnId) : undefined;
    setRewindTarget({
      blockId: latestUserBlock.id,
      turnId: latestUserBlock.turnId ?? null,
      turnSeq: turn?.seq ?? userBlocks.length,
      promptPreview: textPreview.slice(0, 200),
      hasFileSnapshot: Boolean(
        effectiveWorkspacePath &&
          latestUserBlock.turnId &&
          snapshotTurnIds.has(latestUserBlock.turnId),
      ),
    });
  }, [
    rewindRequestNonce,
    activeSessionId,
    isRunning,
    userBlocks,
    turnById,
    effectiveWorkspacePath,
    snapshotTurnIds,
    showToast,
    t,
  ]);

  const handleSelectionDirectSend = useCallback(
    async (prompt: string) => {
      if (!activeSession || !prompt.trim() || isRunning) return;
      try {
        await window.agyDesktop.agent.sendPrompt({
          sessionId: activeSession.id,
          text: prompt.trim(),
        });
        await refreshActiveTranscript();
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    },
    [activeSession, isRunning, refreshActiveTranscript, showToast],
  );

  const handleExecuteRewind = useCallback(
    async (scope: RewindScope) => {
      if (!activeSession || !rewindTarget) return;
      const targetSessionId = activeSession.id;
      const targetWorkspacePath = effectiveWorkspacePath;
      try {
        if (
          (scope === "both" || scope === "files_only") &&
          targetWorkspacePath &&
          rewindTarget.turnId
        ) {
          const rollbackRes = await window.agyDesktop.review.rollbackTurn(
            targetWorkspacePath,
            rewindTarget.turnId,
          );
          if (!rollbackRes.ok) {
            showToast(rollbackRes.reason || t("rewindFailedToast"), "error");
            return;
          }
          void refreshReviewStatus(targetSessionId, targetWorkspacePath);
        }
        if (scope === "both" || scope === "chat_only") {
          await window.agyDesktop.sessions.branchAndTruncate({
            sessionId: targetSessionId,
            fromBlockId: rewindTarget.blockId,
          });
        }
        await refreshProjectsAndSessions();
        if (useAppStore.getState().activeSessionId === targetSessionId) {
          await refreshActiveTranscript();
        }
        if (targetWorkspacePath && useAppStore.getState().activeSessionId === targetSessionId) {
          void window.agyDesktop.review
            .listTurnSnapshots(targetSessionId)
            .then((list) => {
              if (useAppStore.getState().activeSessionId !== targetSessionId) return;
              setSnapshotTurnIds(new Set(list.filter((s) => !s.rolledBack).map((s) => s.turnId)));
            })
            .catch(() => {});
        }
        showToast(t("rewindDoneToast"), "success");
      } catch (err) {
        showToast(err instanceof Error ? err.message : t("rewindFailedToast"), "error");
      }
    },
    [
      activeSession,
      rewindTarget,
      effectiveWorkspacePath,
      refreshReviewStatus,
      refreshProjectsAndSessions,
      refreshActiveTranscript,
      showToast,
      t,
    ],
  );

  const handleContinueAfterError = useCallback(async () => {
    if (!activeSession) return;
    try {
      await window.agyDesktop.agent.sendPrompt({
        sessionId: activeSession.id,
        text: t("continuePrompt"),
      });
      await refreshActiveTranscript();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }, [activeSession, refreshActiveTranscript, showToast, t]);

  const needsSetupBanner =
    (binaryStatus !== null && !binaryStatus.found) ||
    (authStatus !== null && !authStatus.authenticated);

  const activeBot = useMemo<MemoryBotProfile | null>(() => {
    const botId = activeSession?.botId?.trim();
    if (!botId) return null;
    const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    const found = cfg.bots.find((b) => b.id === botId);
    if (found) return found;
    return botId === DEFAULT_MEMORY_BOT_ID ? DEFAULT_MEMORY_BOT_PROFILE : null;
  }, [activeSession?.botId, ltmConfig]);

  const groupParticipantBots = useMemo<Array<{ id: string; name: string }>>(() => {
    const ids = activeSession?.participantBotIds;
    if (!ids || ids.length < 2) return [];
    const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    return ids.map((id) => {
      const found = cfg.bots.find((b) => b.id === id);
      if (found) return { id: found.id, name: found.name };
      if (id === DEFAULT_MEMORY_BOT_ID) {
        return { id: DEFAULT_MEMORY_BOT_PROFILE.id, name: DEFAULT_MEMORY_BOT_PROFILE.name };
      }
      return { id, name: id };
    });
  }, [activeSession?.participantBotIds, ltmConfig]);

  const currentGroupPolicy: GroupDiscussionPolicy = activeSessionId
    ? (groupChatPolicies?.[activeSessionId] ?? DEFAULT_GROUP_DISCUSSION_POLICY)
    : DEFAULT_GROUP_DISCUSSION_POLICY;

  const handleUpdateGroupPolicy = useCallback(
    async (patch: Partial<GroupDiscussionPolicy>) => {
      if (!activeSessionId) return;
      const base = groupChatPolicies?.[activeSessionId] ?? DEFAULT_GROUP_DISCUSSION_POLICY;
      const nextPolicy: GroupDiscussionPolicy = { ...base, ...patch };
      try {
        await updateConfig({
          groupChatPolicies: {
            ...(groupChatPolicies ?? {}),
            [activeSessionId]: nextPolicy,
          },
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    },
    [activeSessionId, groupChatPolicies, updateConfig, showToast],
  );

  if (!activeSession) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-[var(--bg-canvas)] p-8 text-center">
        <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
          {t("heroTitle")}
        </h2>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--text-secondary)]">
          {t("heroSubtitle")}
        </p>
        <div className="mt-6 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void openProjectDialog()}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-neutral)] px-4 py-2 text-sm font-medium text-[var(--accent-contrast)] shadow-xs transition-opacity hover:opacity-90"
          >
            <FolderPlus className="h-4 w-4" />
            <span>{t("addProject")}</span>
          </button>
          <button
            type="button"
            onClick={() => void createSession(null, { reuseEmpty: true })}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] shadow-2xs transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
          >
            <span>{t("newTemporarySession")}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Computer Use Inline Authorization & Emergency Stop Banner */}
      <ComputerUseInlineBar sessionId={activeSession.id} />

      {/* Scheduled Run Return Banner */}
      {activeSession.isScheduled && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-[var(--text-secondary)]">
            <CalendarClock className="h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />
            <span className="shrink-0 text-[var(--text-muted)]">{t("schedBannerLabel")}:</span>
            <span className="truncate font-medium text-[var(--text-primary)]">
              {linkedScheduledTask?.name ?? activeSession.title}
            </span>
          </div>
          <button
            type="button"
            onClick={() => openScheduled(activeSession.scheduledTaskId ?? null)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>{t("schedBackToScheduled")}</span>
          </button>
        </div>
      )}

      {/* Worker Session Return Banner */}
      {activeSession.parentSessionId && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-[var(--text-secondary)]">
            <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />
            <span className="shrink-0 text-[var(--text-muted)]">{t("workersBannerLabel")}:</span>
            <span className="truncate font-medium text-[var(--text-primary)]">
              {activeSession.workerRole ?? activeSession.title}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (activeSession.parentSessionId) {
                void selectSession(activeSession.parentSessionId);
              }
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>{t("workersBackToParent")}</span>
          </button>
        </div>
      )}

      {/* Inline Parallel Workers Status Bar — only shown when workers are actively running or failed so completed history stays out of the chat chrome */}
      {derivedWorkers.length > 0 &&
        (() => {
          const runningWorkers = derivedWorkers.filter((w) => w.workerStatus === "running");
          const failedWorkers = derivedWorkers.filter((w) => w.workerStatus === "failed");
          if (runningWorkers.length === 0 && failedWorkers.length === 0) {
            return null;
          }
          const attentionWorkers = runningWorkers.length > 0 ? runningWorkers : failedWorkers;
          const visibleWorkers = attentionWorkers.slice(0, 3);
          const hiddenCount = Math.max(0, attentionWorkers.length - visibleWorkers.length);
          return (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/70 px-4 py-1.5 text-xs">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                <Bot
                  className={`h-3.5 w-3.5 shrink-0 ${
                    runningWorkers.length > 0
                      ? "text-[var(--status-running)]"
                      : "text-[var(--status-error)]"
                  }`}
                />
                {runningWorkers.length > 0 ? (
                  <span className="shrink-0 rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-[var(--status-running)]">
                    {t("workersSummaryRunning", { count: runningWorkers.length })}
                  </span>
                ) : (
                  <span className="shrink-0 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-[var(--status-error)]">
                    {t("workersSummaryFailed", { count: failedWorkers.length })}
                  </span>
                )}
                {visibleWorkers.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => useAppStore.getState().inspectWorkerInPanel(w.id)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        w.workerStatus === "running"
                          ? "animate-pulse bg-[var(--status-running)]"
                          : "bg-[var(--status-error)]"
                      }`}
                    />
                    <span className="max-w-[120px] truncate">{w.workerRole ?? w.title}</span>
                  </button>
                ))}
                {hiddenCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setWorkPanelOpen(true, "workers")}
                    className="shrink-0 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    +{hiddenCount}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setWorkPanelOpen(true, "workers")}
                className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] whitespace-nowrap text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {t("workersOpenPanel")}
              </button>
            </div>
          );
        })()}

      {/* Structured ModeRun Status Bar (shown only while in Goal or a Custom Mode) */}
      {(activeSession.mode === "goal" || Boolean(activeSession.customModeId)) && (
        <ModeRunStatusBar sessionId={activeSession.id} />
      )}

      {/* Bookmarked Messages Quick Filter Bar */}
      {bookmarkedBlockIds.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/70 px-4 py-1.5 text-xs">
          <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <Star className="h-3.5 w-3.5 fill-current text-[var(--status-warning)]" />
            <span>{t("bookmarksFilterBanner", { count: bookmarkedBlockIds.length })}</span>
          </div>
          <button
            type="button"
            onClick={() => setShowBookmarksOnly((v) => !v)}
            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              showBookmarksOnly
                ? "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--status-warning)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            {showBookmarksOnly ? t("bookmarksShowAll") : t("bookmarksShowOnly")}
          </button>
        </div>
      )}

      {/* Multi-Bot Group Chat Discussion Mode Toolbar */}
      {groupParticipantBots.length >= 2 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/75 px-4 py-1.5 text-xs">
          <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--status-accent)]" />
            <span className="font-medium text-[var(--text-primary)]">
              群聊 · {groupParticipantBots.length} 位 Bot
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <fieldset
              aria-label="群聊讨论模式"
              className="m-0 inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5"
            >
              {GROUP_DISCUSSION_MODES.map((item) => {
                const active = currentGroupPolicy.mode === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void handleUpdateGroupPolicy({ mode: item.value })}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                      active
                        ? "bg-[var(--status-accent-soft)] text-[var(--status-accent)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </fieldset>

            {currentGroupPolicy.mode === "roundtable" && (
              <fieldset
                aria-label="圆桌讨论轮次"
                className="m-0 inline-flex items-center gap-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5"
              >
                <span className="px-1 text-[10.5px] text-[var(--text-muted)]">轮次</span>
                {ROUNDTABLE_ROUNDS.map((round) => {
                  const active = currentGroupPolicy.maxRounds === round;
                  return (
                    <button
                      key={round}
                      type="button"
                      aria-pressed={active}
                      onClick={() => void handleUpdateGroupPolicy({ maxRounds: round })}
                      className={`min-w-[22px] rounded-full px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums transition-colors ${
                        active
                          ? "bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {round}
                    </button>
                  );
                })}
              </fieldset>
            )}
          </div>
        </div>
      )}

      {/* Main Transcript + Right-edge Session Outline Rail */}
      <div className="relative flex min-h-0 flex-1">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Optional settings-gated radial right-click menu on chat empty area */}
        <div
          ref={scrollRef}
          onScroll={updateScrollMetrics}
          onContextMenu={(e) => {
            if (!enableRadialMenu) return;
            const target = e.target as HTMLElement | null;
            if (target?.closest("button, a, input, textarea, pre, code, .selectable-content")) {
              return;
            }
            e.preventDefault();
            setRadialPos({ x: e.clientX, y: e.clientY });
          }}
          onWheel={handleWheel}
          className="flex-1 overflow-y-auto px-6 py-6"
        >
          <div
            ref={contentRef}
            style={{ maxWidth: liveChatWidth }}
            className="relative mx-auto w-full"
          >
            <ConversationWidthHandles
              width={liveChatWidth}
              onLiveChange={setDragWidth}
              onCommit={(w) => {
                void updateConfig({ chatMaxWidth: w }).finally(() => {
                  setDragWidth((prev) => (prev === w ? null : prev));
                });
              }}
            />
            {blocks.length === 0 && !showLiveOutput ? (
              activeBot ? (
                <BotEmptyState
                  bot={activeBot}
                  ltmConfig={ltmConfig}
                  memoryPaused={Boolean(activeSession.memoryPaused)}
                  needsSetupBanner={needsSetupBanner}
                  onPickStarter={(prompt) => insertComposerText(prompt)}
                  onOpenBotMemory={() => openBotMemoryModal(activeBot.id)}
                  onOpenBotSettings={() => openSettings("long-term-memory")}
                  onOpenAuthSettings={() => openSettings("models-auth")}
                />
              ) : (
                <div className="flex min-h-[46vh] flex-col items-center justify-center py-14 text-center">
                  <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
                    {t("heroTitle")}
                  </h1>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm text-[var(--text-secondary)]">
                    <span>{t("heroWorkingIn")}</span>
                    <ProjectHeroSwitcher activeProjectName={activeProject?.name ?? null} />
                  </div>

                  {needsSetupBanner && (
                    <div className="mt-6 flex max-w-lg items-center justify-between gap-3 rounded-xl border border-[var(--status-warning)]/35 bg-[var(--bg-surface)]/90 px-4 py-2.5 text-left text-xs shadow-xs">
                      <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--status-warning)]" />
                        <span>{t("heroSetupBanner")}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openSettings("models-auth")}
                        className="shrink-0 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
                      >
                        {t("heroOpenAuthSettings")}
                      </button>
                    </div>
                  )}
                </div>
              )
            ) : (
              <div className="flex flex-col gap-4">
                {(transcriptWindow.hiddenCount > 0 || transcriptHasMoreBlocks) &&
                  (() => {
                    let memoryHiddenBlocks = 0;
                    for (let idx = 0; idx < transcriptWindow.startIndex; idx += 1) {
                      const seg = transcriptSegments[idx];
                      if (!seg) continue;
                      memoryHiddenBlocks += seg.type === "process" ? seg.blockIds.length : 1;
                    }
                    const dbHiddenCount = transcriptHasMoreBlocks
                      ? Math.max(1, transcriptTotalBlockCount - blocks.length)
                      : 0;
                    const collapsedTotal = memoryHiddenBlocks + dbHiddenCount;
                    const loadStep =
                      transcriptWindow.hiddenCount > 0
                        ? Math.min(TRANSCRIPT_WINDOW_STEP, transcriptWindow.hiddenCount)
                        : Math.min(120, dbHiddenCount);
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-3.5 py-2 text-xs text-[var(--text-secondary)] shadow-2xs">
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          {transcriptLoadingOlder ? (
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--text-muted)]" />
                          ) : (
                            <ChevronUp className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                          )}
                          <span>{t("transcriptCollapsedBanner", { count: collapsedTotal })}</span>
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={transcriptLoadingOlder}
                            onClick={() => expandOlderSegments(false)}
                            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                          >
                            {t("transcriptLoadEarlier", { count: loadStep })}
                          </button>
                          <button
                            type="button"
                            disabled={transcriptLoadingOlder}
                            onClick={() => expandOlderSegments(true)}
                            className="rounded-md px-2 py-1 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                          >
                            {t("transcriptShowAll")}
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                <TranscriptSegmentList
                  activeSessionId={activeSession.id}
                  activeSessionModelId={activeSession.modelId}
                  activeSessionPermissionMode={activeSession.permissionMode}
                  defaultModelId={defaultModelId}
                  visibleSegments={transcriptWindow.visibleSegments}
                  anchoredResolvedPlans={anchoredResolvedPlans}
                  showBookmarksOnly={showBookmarksOnly}
                  bookmarkedSet={bookmarkedSet}
                  turnById={turnById}
                  turnFooterByLastBlockId={turnFooterByLastBlockId}
                  userTextByTurnId={userTextByTurnId}
                  userBlockByTurnId={userBlockByTurnId}
                  snapshotTurnIds={snapshotTurnIds}
                  highlightBlockId={highlightBlockId}
                  isRunning={isRunning}
                  effectiveWorkspacePath={effectiveWorkspacePath}
                  autoCollapseThinking={autoCollapseThinking}
                  autoTranslateThinking={locale === "zh-CN" && autoTranslateThinking !== false}
                  resolvedIsDark={resolvedIsDark}
                  availableModelCatalog={availableModelCatalog}
                  subagents={subagents}
                  editingBlockId={editingBlockId}
                  editDraft={editDraft}
                  submittingEdit={submittingEdit}
                  expandedCompactions={expandedCompactions}
                  dismissedErrorIds={dismissedErrorIds}
                  blockRefs={blockRefs}
                  userMessageRefs={userMessageRefs}
                  onOpenFile={openFileInWorkPanel}
                  onRegenerateTurn={regenerateTurn}
                  onToggleBookmark={toggleBookmarkBlock}
                  onCopySessionRef={copySessionRef}
                  onJumpToSessionBlock={jumpToSessionBlock}
                  onBranchAndEditPrompt={branchAndEditPrompt}
                  onResolvePlan={resolvePlan}
                  onSetRewindTarget={setRewindTarget}
                  onSetEditingBlockId={setEditingBlockId}
                  onSetEditDraft={setEditDraft}
                  onSetSubmittingEdit={setSubmittingEdit}
                  onSetExpandedCompactions={setExpandedCompactions}
                  onSetDismissedErrorIds={setDismissedErrorIds}
                  onContinueAfterError={handleContinueAfterError}
                />

                {/* Live Streaming Output (held seamlessly across turn_completed until persisted blocks swap in) */}
                {showLiveOutput && (
                  <LiveStreamSection
                    sessionId={activeSession.id}
                    blocks={blocks}
                    activeRunningTurnId={activeRunningTurnId}
                    isRunning={isRunning}
                    hasBlockingInteraction={hasBlockingInteraction}
                    effectiveWorkspacePath={effectiveWorkspacePath}
                    showThinking={showThinking}
                    autoCollapseThinking={autoCollapseThinking}
                    autoTranslateThinking={locale === "zh-CN" && autoTranslateThinking !== false}
                    resolvedIsDark={resolvedIsDark}
                    onOpenFile={openFileInWorkPanel}
                    onLiveContentChange={handleLiveContentChange}
                  />
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right-edge Session Outline Navigation Rail */}
        <SessionOutlineRail
          key={activeSession.id}
          blocks={blocks}
          scrollRef={scrollRef}
          hasCollapsedHistory={transcriptWindow.hiddenCount > 0 || transcriptHasMoreBlocks}
          onExpandAllHistory={() => expandOlderSegments(true)}
          onHighlightBlock={handleOutlineHighlightBlock}
        />

        {/* Floating Scroll-to-Bottom Button */}
        {showScrollBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom(!isRunning)}
            title={t("scrollToBottom")}
            aria-label={t("scrollToBottom")}
            className="absolute right-7 bottom-4 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--ds-bg-popover)]/95 text-[var(--text-secondary)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <ArrowDown className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Bottom Dock: Pending Plans, Permission/Ask Cards, TodoDock & Floating Composer */}
      <div className="shrink-0 px-4 pb-4 pt-1">
        {pendingPlans.map((approval) => (
          <PlanApprovalBar
            key={approval.id}
            approval={approval}
            defaultPermissionMode={activeSession.permissionMode}
            onResolve={(id, decision, perm) => void resolvePlan(id, decision, perm)}
          />
        ))}
        <PermissionCard
          queue={permissionQueue}
          workspaceName={activeProject?.name ?? null}
          projectId={activeSession.projectId ?? null}
          onRespond={(reqId, decision, optId) =>
            void respondPermission(activeSession.id, reqId, decision, optId)
          }
        />
        <AskToolCard
          queue={askQueue}
          onRespond={(reqId, optionIds, customAnswer) =>
            void respondAsk(activeSession.id, reqId, optionIds, customAnswer)
          }
        />
        {!(activeBot && !effectiveWorkspacePath && blocks.length === 0 && !showLiveOutput) && (
          <TaskDock
            sessionId={activeSession.id}
            workspacePath={effectiveWorkspacePath}
            maxWidth={liveChatWidth}
          />
        )}
        {compactingNow && (
          <div
            role="status"
            aria-live="polite"
            className="mx-auto mb-1.5 flex w-full items-center gap-2 rounded-lg border border-[var(--status-running)]/30 bg-[var(--status-running)]/10 px-3 py-1.5 text-[11.5px] text-[var(--text-primary)]"
            style={{ maxWidth: liveChatWidth }}
          >
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
            <span className="truncate">{t("contextCompactingBanner")}</span>
          </div>
        )}
        <OutOfCreditStrip
          key={activeSession.id}
          blocks={blocks}
          sessionId={activeSession.id}
          isRunning={isRunning}
          maxWidth={liveChatWidth}
          onResendLastUserPrompt={(text) =>
            void window.agyDesktop.agent.sendPrompt({ sessionId: activeSession.id, text })
          }
        />
        {groupParticipantBots.length >= 2 && (
          <div
            className="mx-auto mb-1.5 flex w-full flex-wrap items-center gap-1.5 px-1"
            style={{ maxWidth: liveChatWidth }}
          >
            <button
              type="button"
              onClick={() => insertComposerText("@全体 ")}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--status-accent)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              <span>@全体</span>
            </button>
            {groupParticipantBots.map((bot) => (
              <button
                key={bot.id}
                type="button"
                onClick={() => insertComposerText(`@${bot.name} `)}
                className="inline-flex max-w-[160px] items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Bot className="h-3 w-3 shrink-0 text-[var(--status-accent)]" />
                <span className="truncate">@{bot.name}</span>
              </button>
            ))}
          </div>
        )}
        <Composer
          session={activeSession}
          projectPath={effectiveWorkspacePath}
          activeBotName={activeBot?.name ?? null}
          lockedByPendingPlan={hasPendingPlan}
          maxWidth={liveChatWidth}
        />
      </div>

      {radialPos && enableRadialMenu && (
        <RadialMenu
          x={radialPos.x}
          y={radialPos.y}
          onClose={() => setRadialPos(null)}
          onNewSession={() => void createSession(activeSession.projectId, { reuseEmpty: false })}
          onCompact={() => void compactSession(activeSession.id)}
          onToggleWorkPanel={() => setWorkPanelOpen(!workPanelOpen)}
          onCycleMode={() => {
            const order = ["agent", "plan", "goal"] as const;
            const next = order[(order.indexOf(activeSession.mode) + 1) % order.length] ?? "agent";
            void updateSession({ id: activeSession.id, mode: next, customModeId: null });
          }}
          onOpenSettings={() => openSettings("appearance")}
        />
      )}

      <SelectionQuoteBar
        containerRef={scrollRef}
        disabled={isRunning}
        locale={locale}
        onQuote={(quoteBlock) => insertComposerText(quoteBlock)}
        onSendPrompt={(prompt) => void handleSelectionDirectSend(prompt)}
        onAskSideChat={(text) => openSideChatWithQuote(activeSession.id, text)}
      />

      {rewindTarget && (
        <RewindTurnModal
          target={rewindTarget}
          onClose={() => setRewindTarget(null)}
          onConfirm={handleExecuteRewind}
        />
      )}
    </div>
  );
}
