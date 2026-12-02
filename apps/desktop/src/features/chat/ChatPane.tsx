import {
  type ModelOption,
  type PendingAskRequest,
  type PendingPermissionRequest,
  parseSessionContextRefs,
  type Session,
  stripSessionContextRefTokens,
  type Turn,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  Bot,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  FolderGit2,
  FolderPlus,
  History,
  Link2,
  Loader2,
  Minimize2,
  Pencil,
  Play,
  RotateCcw,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  computeTranscriptWindow,
  DEFAULT_VISIBLE_TRANSCRIPT_SEGMENTS,
  TRANSCRIPT_WINDOW_STEP,
} from "../../lib/markdownStreaming.ts";
import { stripProtocolMarkers } from "../../lib/protocolMarkers.ts";
import { type LiveProcessItem, useAppStore } from "../../stores/appStore.ts";
import { ComputerUseInlineBar } from "./ComputerUseInlineBar.tsx";
import { AskToolCard, PermissionCard, PlanApprovalBar } from "../approvals/ApprovalCards.tsx";
import { anchorResolvedPlansToBlocks } from "../approvals/planTimeline.ts";
import { Composer } from "../composer/Composer.tsx";
import { TaskDock } from "../composer/TaskDock.tsx";
import { ModeRunStatusBar } from "../modes/ModeRunStatusBar.tsx";
import { evaluateAutoScrollPin } from "./autoScrollUtils.ts";
import { ConversationWidthHandles } from "./ConversationWidthHandles.tsx";
import { FileAttachmentCard } from "./FileAttachmentCard.tsx";
import { ImageAttachmentThumb } from "./ImageAttachmentThumb.tsx";
import { MarkdownRenderer } from "./MarkdownRenderer.tsx";
import { OutOfCreditStrip } from "./OutOfCreditStrip.tsx";
import { PeerWakeupBar, parsePeerWakeupMessage } from "./PeerWakeupCard.tsx";
import { RadialMenu } from "./RadialMenu.tsx";
import { type RewindScope, type RewindTarget, RewindTurnModal } from "./RewindTurnModal.tsx";
import { SelectionQuoteBar } from "./SelectionQuoteBar.tsx";
import { SessionOutlineRail } from "./SessionOutlineRail.tsx";
import {
  DelegatedWakeupBar,
  extractInlineSubagentMention,
  parseDelegatedWakeupMessage,
} from "./SubagentChatCard.tsx";
import { TurnProcessDisclosure } from "./TurnProcessDisclosure.tsx";
import {
  buildProcessEntries,
  filterSupersededLiveBlocks,
  mergePersistedAndLiveProcessEntries,
  partitionLiveVisualRenders,
  projectTranscriptSegments,
} from "./turnProcessModel.ts";
import { VisualRenderCard } from "./VisualRenderCard.tsx";

const EMPTY_LIVE_TIMELINE: LiveProcessItem[] = [];
const EMPTY_PERMISSIONS: PendingPermissionRequest[] = [];
const EMPTY_ASKS: PendingAskRequest[] = [];
const EMPTY_WORKERS: Session[] = [];
const EMPTY_BOOKMARKS: string[] = [];

function formatDuration(startedAt: number, endedAt: number | null): string {
  if (!endedAt || endedAt <= startedAt) return "";
  const ms = endedAt - startedAt;
  if (ms < 1000) return `${ms}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

function CopyButton({
  text,
  label,
  imagePaths,
  workspacePath,
}: {
  text: string;
  label?: string;
  imagePaths?: string[];
  workspacePath?: string | null;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      onClick={() => {
        const cleanText = stripProtocolMarkers(text);
        if (imagePaths && imagePaths.length > 0 && window.agyDesktop?.files?.copyRichMessage) {
          void window.agyDesktop.files
            .copyRichMessage({
              text: cleanText,
              imagePaths,
              workspacePath: workspacePath ?? null,
            })
            .catch(() => {
              void navigator.clipboard.writeText(cleanText);
            });
        } else {
          void navigator.clipboard.writeText(cleanText);
        }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
      title={copied ? t("copied") : (label ?? t("copy"))}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
    >
      {copied ? (
        <Check className="h-3 w-3 text-[var(--status-success)]" />
      ) : (
        <Copy className="h-3 w-3" />
      )}
      <span>{copied ? t("copied") : t("copy")}</span>
    </button>
  );
}

function LiveWorkingRow({
  startedAt,
  runtimeStatus,
}: {
  startedAt: number | undefined;
  runtimeStatus: { status: string; message?: string } | undefined;
}) {
  const { t } = useTranslation();
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const base = startedAt ?? Date.now();
    const update = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  const stageLabel =
    runtimeStatus?.status === "starting"
      ? (runtimeStatus.message ?? t("startingRuntime"))
      : runtimeStatus?.status === "preparing"
        ? (runtimeStatus.message ?? t("stagePreparing"))
        : runtimeStatus?.status === "waiting_model"
          ? (runtimeStatus.message ?? t("stageWaitingModel"))
          : t("workingElapsed", { seconds: elapsedSec });

  const isRetryingWarning = Boolean(
    runtimeStatus?.message && /429|限流|重试|retrying|quota/i.test(runtimeStatus.message),
  );

  const showSeparateTimer =
    runtimeStatus?.status === "starting" ||
    runtimeStatus?.status === "preparing" ||
    runtimeStatus?.status === "waiting_model";

  return (
    <div
      className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1 text-[11.5px] shadow-2xs ${
        isRetryingWarning
          ? "border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 text-[var(--status-warning)]"
          : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 text-[var(--text-secondary)]"
      }`}
    >
      <Loader2
        className={`h-3.5 w-3.5 shrink-0 animate-spin ${
          isRetryingWarning ? "text-[var(--status-warning)]" : "text-[var(--status-running)]"
        }`}
      />
      <span
        className={`font-medium ${
          isRetryingWarning
            ? "text-[var(--status-warning)]"
            : "animate-pulse text-[var(--text-primary)]"
        }`}
      >
        {stageLabel}
      </span>
      {showSeparateTimer && elapsedSec > 0 && (
        <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
          {elapsedSec}s
        </span>
      )}
    </div>
  );
}

function ProjectHeroSwitcher({ activeProjectName }: { activeProjectName: string | null }) {
  const { t } = useTranslation();
  const projects = useAppStore((s) => s.projects);
  const createSession = useAppStore((s) => s.createSession);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-hero-switcher]")) return;
      setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div className="relative inline-block" data-hero-switcher>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[13px] font-medium text-[var(--text-primary)] shadow-2xs transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
      >
        <span>{activeProjectName ?? t("temporary")}</span>
        <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute top-full left-1/2 z-30 mt-2 w-64 -translate-x-1/2 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-left text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          {projects.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                void createSession(p.id, { reuseEmpty: true });
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{p.name}</div>
                <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                  {p.rootPath}
                </div>
              </div>
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void createSession(null, { reuseEmpty: true });
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <span>{t("temporary")}</span>
          </button>
          <div className="my-1 h-px bg-[var(--border-subtle)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void openProjectDialog();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
          >
            <FolderPlus className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>{t("addProject")}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function ChatPane() {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const authStatus = useAppStore((s) => s.authStatus);
  const binaryStatus = useAppStore((s) => s.binaryStatus);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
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
  const turnStartedAt = useAppStore((s) =>
    s.activeSessionId ? s.turnStartedAtBySession[s.activeSessionId] : undefined,
  );
  const runtimeStatus = useAppStore((s) =>
    s.activeSessionId ? s.runtimeStatusBySession[s.activeSessionId] : undefined,
  );
  const streamText = useAppStore((s) =>
    s.activeSessionId ? (s.streamingTextBySession[s.activeSessionId] ?? "") : "",
  );
  const streamTimeline = useAppStore((s) =>
    s.activeSessionId
      ? (s.streamingTimelineBySession[s.activeSessionId] ?? EMPTY_LIVE_TIMELINE)
      : EMPTY_LIVE_TIMELINE,
  );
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

  const [liveChatWidth, setLiveChatWidth] = useState(config.chatMaxWidth ?? 760);
  const [radialPos, setRadialPos] = useState<{ x: number; y: number } | null>(null);
  const [showBookmarksOnly, setShowBookmarksOnly] = useState(false);
  const [rewindTarget, setRewindTarget] = useState<RewindTarget | null>(null);
  const [snapshotTurnIds, setSnapshotTurnIds] = useState<Set<string>>(() => new Set());
  const handledRewindNonceRef = useRef(rewindRequestNonce);

  useEffect(() => {
    setLiveChatWidth(config.chatMaxWidth ?? 760);
  }, [config.chatMaxWidth]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const userMessageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const blockRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const isPinnedRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);
  const userScrolledUpRef = useRef(false);
  const prevLastUserBlockRef = useRef<{ sessionId: string | null; blockId: string | null }>({
    sessionId: null,
    blockId: null,
  });
  const outlineHighlightTimerRef = useRef<number | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [activeMinimapId, setActiveMinimapId] = useState<string | null>(null);
  const [hoveredMinimap, setHoveredMinimap] = useState<{
    id: string;
    idx: number;
    preview: string;
  } | null>(null);
  const [dismissedErrorIds, setDismissedErrorIds] = useState<Record<string, boolean>>({});
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [submittingEdit, setSubmittingEdit] = useState(false);
  const [visibleSegmentLimit, setVisibleSegmentLimit] = useState(
    DEFAULT_VISIBLE_TRANSCRIPT_SEGMENTS,
  );
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{
    kind: "user" | "block";
    id: string;
  } | null>(null);
  const pendingScrollAdjustRef = useRef<{ prevHeight: number; prevTop: number } | null>(null);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeProject = activeSession?.projectId
    ? (allProjects.find((p) => p.id === activeSession.projectId) ?? null)
    : null;
  const effectiveWorkspacePath = activeSession?.worktreePath ?? activeProject?.rootPath ?? null;
  const linkedScheduledTask = activeSession?.scheduledTaskId
    ? (scheduledTasks.find((tk) => tk.id === activeSession.scheduledTaskId) ?? null)
    : null;
  const [expandedCompactions, setExpandedCompactions] = useState<Record<string, boolean>>({});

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

  const userBlocks = useMemo(
    () =>
      blocks.filter((b) => {
        if (b.role !== "user" || b.kind !== "text") return false;
        const p = b.payload as Record<string, unknown>;
        return !(typeof p.text === "string" && parseDelegatedWakeupMessage(p.text));
      }),
    [blocks],
  );

  const turnById = useMemo(() => {
    const map = new Map<string, Turn>();
    for (const turn of turns) map.set(turn.id, turn);
    return map;
  }, [turns]);

  const userTextByTurnId = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of blocks) {
      if (
        b.turnId &&
        b.role === "user" &&
        b.kind === "text" &&
        !map.has(b.turnId) &&
        typeof b.payload.text === "string"
      ) {
        map.set(b.turnId, b.payload.text);
      }
    }
    return map;
  }, [blocks]);

  const userBlockByTurnId = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of blocks) {
      if (b.turnId && b.role === "user" && b.kind === "text" && !map.has(b.turnId)) {
        map.set(b.turnId, b.id);
      }
    }
    return map;
  }, [blocks]);

  const bookmarkedSet = useMemo(() => new Set(bookmarkedBlockIds), [bookmarkedBlockIds]);

  const availableModelCatalog = useMemo<ModelOption[]>(
    () => (models.length > 0 ? models : config.cachedModels),
    [models, config.cachedModels],
  );

  useEffect(() => {
    if (activeSessionId !== undefined) {
      setShowBookmarksOnly(false);
      setRewindTarget(null);
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (!activeSessionId || !effectiveWorkspacePath || turns.length < 0) {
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

  // Precompute last assistant block ID per completed turn and full assistant text per turn
  const turnFooterByLastBlockId = useMemo(() => {
    const lastBlockForTurn = new Map<string, string>();
    const textForTurn = new Map<string, string[]>();
    for (const b of blocks) {
      if (!b.turnId || b.role !== "assistant") continue;
      lastBlockForTurn.set(b.turnId, b.id);
      if (b.kind === "text" && typeof b.payload.text === "string") {
        const list = textForTurn.get(b.turnId) ?? [];
        list.push(b.payload.text);
        textForTurn.set(b.turnId, list);
      }
    }
    const result = new Map<string, { turn: Turn; copyText: string }>();
    for (const [turnId, blockId] of lastBlockForTurn.entries()) {
      const turn = turnById.get(turnId);
      if (turn && turn.status !== "running") {
        result.set(blockId, {
          turn,
          copyText: (textForTurn.get(turnId) ?? []).join("\n\n"),
        });
      }
    }
    return result;
  }, [blocks, turnById]);

  const activeRunningTurnId = useMemo(() => {
    if (!showLiveOutput) return null;
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i]?.status === "running") return turns[i]?.id ?? null;
    }
    return isSettling ? (turns[turns.length - 1]?.id ?? null) : null;
  }, [showLiveOutput, isSettling, turns]);

  const resolvedIsDark = useAppStore((s) => s.resolvedIsDark);

  const livePartition = useMemo(() => {
    if (!showLiveOutput) return { liveProcess: null, liveVisualRenders: [] };
    const mergedRaw = mergePersistedAndLiveProcessEntries(
      blocks,
      activeRunningTurnId,
      streamTimeline,
    );
    if (mergedRaw.length === 0) return { liveProcess: null, liveVisualRenders: [] };
    const { processEntries, visualRenders } = partitionLiveVisualRenders(mergedRaw);
    const built =
      processEntries.length > 0
        ? buildProcessEntries(processEntries, {
            projectPath: effectiveWorkspacePath,
            turnSettled: !isRunning,
            showThinking: config.showThinking,
          })
        : null;
    return {
      liveProcess: built && built.entries.length > 0 ? built : null,
      liveVisualRenders: visualRenders,
    };
  }, [
    showLiveOutput,
    isRunning,
    blocks,
    activeRunningTurnId,
    config.showThinking,
    streamTimeline,
    effectiveWorkspacePath,
  ]);
  const liveProcess = livePartition.liveProcess;
  const liveVisualRenders = livePartition.liveVisualRenders;

  const hasLiveProcess = Boolean(liveProcess || liveVisualRenders.length > 0);
  const hasLiveText = streamText.length > 0;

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
        showThinking: config.showThinking,
      }),
    [visibleBlocks, effectiveWorkspacePath, turnById, config.showThinking],
  );

  const findSegmentIndexForBlockId = useCallback(
    (targetBlockId: string): number =>
      transcriptSegments.findIndex((seg) =>
        seg.type === "process"
          ? seg.blockIds.includes(targetBlockId)
          : seg.type === "visual_render"
            ? seg.blockId === targetBlockId
            : seg.block.id === targetBlockId,
      ),
    [transcriptSegments],
  );

  const forcedSegmentIndex = useMemo(() => {
    const targetId = pendingScrollTarget?.id ?? highlightBlockId;
    if (!targetId) return null;
    const idx = findSegmentIndexForBlockId(targetId);
    return idx >= 0 ? idx : null;
  }, [pendingScrollTarget, highlightBlockId, findSegmentIndexForBlockId]);

  const transcriptWindow = useMemo(
    () => computeTranscriptWindow(transcriptSegments, visibleSegmentLimit, forcedSegmentIndex),
    [transcriptSegments, visibleSegmentLimit, forcedSegmentIndex],
  );

  const expandOlderSegments = useCallback(
    (showAll = false) => {
      const targetSessionId = activeSessionId;
      const el = scrollRef.current;
      if (el) {
        isPinnedRef.current = false;
        pendingScrollAdjustRef.current = {
          prevHeight: el.scrollHeight,
          prevTop: el.scrollTop,
        };
      }
      if (showAll) {
        if (transcriptHasMoreBlocks) {
          void loadOlderTranscriptBlocks(true).then(() => {
            if (useAppStore.getState().activeSessionId === targetSessionId) {
              setVisibleSegmentLimit(Number.MAX_SAFE_INTEGER);
            }
          });
        } else {
          setVisibleSegmentLimit(Math.max(visibleSegmentLimit, transcriptSegments.length));
        }
        return;
      }
      if (transcriptWindow.hiddenCount > 0) {
        setVisibleSegmentLimit((prev) => prev + TRANSCRIPT_WINDOW_STEP);
      } else if (transcriptHasMoreBlocks) {
        setVisibleSegmentLimit((prev) => prev + TRANSCRIPT_WINDOW_STEP * 3);
        void loadOlderTranscriptBlocks(false);
      }
    },
    [
      activeSessionId,
      transcriptHasMoreBlocks,
      loadOlderTranscriptBlocks,
      visibleSegmentLimit,
      transcriptSegments.length,
      transcriptWindow.hiddenCount,
    ],
  );

  useLayoutEffect(() => {
    const adjust = pendingScrollAdjustRef.current;
    if (!adjust || (transcriptWindow.startIndex < 0 && blocks.length < 0)) return;
    const el = scrollRef.current;
    if (!el) return;
    const delta = el.scrollHeight - adjust.prevHeight;
    if (delta > 0) {
      pendingScrollAdjustRef.current = null;
      el.scrollTop = adjust.prevTop + delta;
    } else if (!transcriptLoadingOlder) {
      pendingScrollAdjustRef.current = null;
    }
  }, [transcriptWindow.startIndex, blocks.length, transcriptLoadingOlder]);

  const snapToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el || pendingScrollAdjustRef.current) return;
    programmaticScrollUntilRef.current = performance.now() + 120;
    userScrolledUpRef.current = false;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, []);

  const scrollToBottom = useCallback((smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const shouldSmooth = smooth && !reduced;
    isPinnedRef.current = true;
    userScrolledUpRef.current = false;
    programmaticScrollUntilRef.current = performance.now() + (shouldSmooth ? 650 : 120);
    setShowScrollBottom(false);
    el.scrollTo({
      top: el.scrollHeight,
      behavior: shouldSmooth ? "smooth" : "auto",
    });
    if (!shouldSmooth) {
      lastScrollTopRef.current = el.scrollTop;
    }
  }, []);

  const scrollMetricsRafRef = useRef<number | null>(null);

  const runScrollMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distFromBottom = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
    setHasOverflow(el.scrollHeight > el.clientHeight + 32);

    const decision = evaluateAutoScrollPin({
      wasPinned: isPinnedRef.current,
      scrollTop: el.scrollTop,
      prevScrollTop: lastScrollTopRef.current,
      distFromBottom,
      nowMs: performance.now(),
      programmaticScrollUntilMs: programmaticScrollUntilRef.current,
      userScrolledUp: userScrolledUpRef.current,
    });
    lastScrollTopRef.current = el.scrollTop;
    userScrolledUpRef.current = false;
    isPinnedRef.current = decision.pinned;
    setShowScrollBottom(decision.showScrollBottom);
    if (decision.shouldSnapToBottom && !pendingScrollAdjustRef.current) {
      snapToBottom();
    }

    // Track active visible user block for minimap highlight
    if (userBlocks.length > 1) {
      const containerTop = el.getBoundingClientRect().top;
      let closestId: string | null = userBlocks[0]?.id ?? null;
      let bestDist = Number.POSITIVE_INFINITY;
      for (const b of userBlocks) {
        const node = userMessageRefs.current.get(b.id);
        if (!node) continue;
        const dist = Math.abs(node.getBoundingClientRect().top - containerTop - 80);
        if (dist < bestDist) {
          bestDist = dist;
          closestId = b.id;
        }
      }
      setActiveMinimapId(closestId);
    }
  }, [userBlocks, snapToBottom]);

  const runScrollMetricsRef = useRef(runScrollMetrics);
  runScrollMetricsRef.current = runScrollMetrics;

  const updateScrollMetrics = useCallback(() => {
    if (scrollMetricsRafRef.current !== null) return;
    scrollMetricsRafRef.current = window.requestAnimationFrame(() => {
      scrollMetricsRafRef.current = null;
      runScrollMetricsRef.current();
    });
  }, []);

  useEffect(() => {
    return () => {
      if (scrollMetricsRafRef.current !== null) {
        window.cancelAnimationFrame(scrollMetricsRafRef.current);
        scrollMetricsRafRef.current = null;
      }
      if (outlineHighlightTimerRef.current !== null) {
        window.clearTimeout(outlineHighlightTimerRef.current);
        outlineHighlightTimerRef.current = null;
      }
    };
  }, []);

  // Reset pin when switching sessions or when a new user message is appended
  useEffect(() => {
    if (activeSessionId !== undefined) {
      if (!useAppStore.getState().highlightBlockId) {
        isPinnedRef.current = true;
        userScrolledUpRef.current = false;
        programmaticScrollUntilRef.current = performance.now() + 200;
      }
      prevLastUserBlockRef.current = { sessionId: activeSessionId ?? null, blockId: null };
      setShowScrollBottom(false);
      setDismissedErrorIds({});
      setEditingBlockId(null);
      setEditDraft("");
      setVisibleSegmentLimit(DEFAULT_VISIBLE_TRANSCRIPT_SEGMENTS);
      setPendingScrollTarget(null);
      pendingScrollAdjustRef.current = null;
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (!highlightBlockId) return;
    const segIdx = findSegmentIndexForBlockId(highlightBlockId);
    if (segIdx < 0) return;
    const needed = transcriptSegments.length - Math.max(0, segIdx - 2);
    if (needed > visibleSegmentLimit) {
      setVisibleSegmentLimit(needed);
      return;
    }
    const node = blockRefs.current.get(highlightBlockId);
    if (node) {
      isPinnedRef.current = false;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      node.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    }
  }, [
    highlightBlockId,
    findSegmentIndexForBlockId,
    transcriptSegments.length,
    visibleSegmentLimit,
  ]);

  useEffect(() => {
    if (!pendingScrollTarget || transcriptWindow.startIndex < 0) return;
    const refMap =
      pendingScrollTarget.kind === "user" ? userMessageRefs.current : blockRefs.current;
    const node = refMap.get(pendingScrollTarget.id);
    if (!node) return;
    isPinnedRef.current = false;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    node.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    setPendingScrollTarget(null);
  }, [pendingScrollTarget, transcriptWindow.startIndex]);

  const lastUserBlockId = userBlocks[userBlocks.length - 1]?.id ?? null;

  useEffect(() => {
    const prev = prevLastUserBlockRef.current;
    const sameSession = prev.sessionId === (activeSessionId ?? null);
    prevLastUserBlockRef.current = {
      sessionId: activeSessionId ?? null,
      blockId: lastUserBlockId,
    };
    if (!lastUserBlockId) return;
    if (sameSession && prev.blockId !== lastUserBlockId && !useAppStore.getState().highlightBlockId) {
      isPinnedRef.current = true;
      userScrolledUpRef.current = false;
      setShowScrollBottom(false);
      snapToBottom();
    }
  }, [activeSessionId, lastUserBlockId, snapToBottom]);

  const streamTimelineSignal = useMemo(() => {
    if (streamTimeline.length === 0) return 0;
    let total = streamTimeline.length;
    for (const item of streamTimeline) {
      if (item.kind === "thinking") total += item.text.length;
      else if (item.kind === "tool") {
        total += (item.tool.output?.length ?? 0) + (item.tool.status === "completed" ? 3 : 1);
      }
    }
    return total;
  }, [streamTimeline]);

  const scrollSignal =
    blocks.length +
    transcriptSegments.length +
    streamText.length +
    streamTimelineSignal +
    (showLiveOutput ? 1 : 0);

  // Use useLayoutEffect so pinned chat snaps to the bottom synchronously BEFORE paint,
  // preventing 1-frame jank during streaming tokens and turn-completion handoff.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || scrollSignal < 0) return;
    if (isPinnedRef.current && !pendingScrollAdjustRef.current) {
      snapToBottom();
    }
    setHasOverflow(el.scrollHeight > el.clientHeight + 32);
  }, [scrollSignal, snapToBottom]);

  // Observe BOTH the scroll viewport and the inner content wrapper so dynamic height changes
  // (topology graphs, tool cards, code blocks, images, disclosure expansion) keep pinned scroll
  // locked at the latest content automatically.
  useEffect(() => {
    if (!activeSessionId) return;
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (isPinnedRef.current && !pendingScrollAdjustRef.current) {
        snapToBottom();
      }
      setHasOverflow(el.scrollHeight > el.clientHeight + 32);
    });
    observer.observe(el);
    const contentEl = contentRef.current;
    if (contentEl) {
      observer.observe(contentEl);
    }
    return () => observer.disconnect();
  }, [activeSessionId, snapToBottom]);

  const handleContinueAfterError = async () => {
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
  };

  const needsSetupBanner =
    (binaryStatus !== null && !binaryStatus.found) ||
    (authStatus !== null && !authStatus.authenticated);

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
            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
            <span>{t("bookmarksFilterBanner", { count: bookmarkedBlockIds.length })}</span>
          </div>
          <button
            type="button"
            onClick={() => setShowBookmarksOnly((v) => !v)}
            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              showBookmarksOnly
                ? "border-amber-400/50 bg-amber-400/15 text-amber-300"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            {showBookmarksOnly ? t("bookmarksShowAll") : t("bookmarksShowOnly")}
          </button>
        </div>
      )}

      {/* Main Transcript + Left-edge Minimap */}
      <div className="relative flex min-h-0 flex-1">
        {/* Left-edge Conversation Minimap (only when content overflows) */}
        {userBlocks.length > 1 && hasOverflow && (
          <div className="relative hidden w-6 shrink-0 flex-col items-center justify-center py-3 pl-1.5 opacity-65 transition-opacity hover:opacity-100 focus-within:opacity-100 lg:flex">
            {hoveredMinimap && (
              <div className="pointer-events-none absolute left-7 z-30 w-56 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-2.5 text-left text-[11.5px] shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
                <div className="mb-0.5 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                  #{hoveredMinimap.idx + 1}
                </div>
                <div className="line-clamp-2 text-[var(--text-primary)]">
                  {hoveredMinimap.preview}
                </div>
              </div>
            )}
            <div className="flex max-h-full flex-col items-center justify-center gap-1.5 overflow-hidden">
              {userBlocks.map((b, idx) => {
                const preview = String((b.payload as Record<string, unknown>).text ?? "").slice(
                  0,
                  120,
                );
                const isCurrent = activeMinimapId === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    aria-label={`#${idx + 1}`}
                    onMouseEnter={() => setHoveredMinimap({ id: b.id, idx, preview })}
                    onMouseLeave={() => setHoveredMinimap(null)}
                    onFocus={() => setHoveredMinimap({ id: b.id, idx, preview })}
                    onBlur={() => setHoveredMinimap(null)}
                    onClick={() => {
                      const reduced =
                        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
                      const existing = userMessageRefs.current.get(b.id);
                      if (existing) {
                        isPinnedRef.current = false;
                        existing.scrollIntoView({
                          behavior: reduced ? "auto" : "smooth",
                          block: "center",
                        });
                        return;
                      }
                      const segIdx = findSegmentIndexForBlockId(b.id);
                      if (segIdx >= 0) {
                        const needed = transcriptSegments.length - Math.max(0, segIdx - 2);
                        setVisibleSegmentLimit((prev) => Math.max(prev, needed));
                        setPendingScrollTarget({ kind: "user", id: b.id });
                      }
                    }}
                    className={`h-1.5 shrink-0 rounded-full transition-all ${
                      isCurrent
                        ? "w-4 bg-[var(--text-primary)]"
                        : "w-2 bg-[var(--border-strong)]/80 hover:w-3.5 hover:bg-[var(--text-secondary)]"
                    }`}
                  />
                );
              })}
            </div>
          </div>
        )}

        {/* biome-ignore lint/a11y/noStaticElementInteractions: Optional settings-gated radial right-click menu on chat empty area */}
        <div
          ref={scrollRef}
          onScroll={updateScrollMetrics}
          onContextMenu={(e) => {
            if (!config.enableRadialMenu) return;
            const target = e.target as HTMLElement | null;
            if (target?.closest("button, a, input, textarea, pre, code, .selectable-content")) {
              return;
            }
            e.preventDefault();
            setRadialPos({ x: e.clientX, y: e.clientY });
          }}
          onWheel={(e) => {
            if (e.deltaY < 0) {
              programmaticScrollUntilRef.current = 0;
              userScrolledUpRef.current = true;
              isPinnedRef.current = false;
            }
          }}
          className="flex-1 overflow-y-auto px-6 py-6"
        >
          <div
            ref={contentRef}
            style={{ maxWidth: liveChatWidth }}
            className="relative mx-auto w-full"
          >
            <ConversationWidthHandles
              width={liveChatWidth}
              onLiveChange={setLiveChatWidth}
              onCommit={(w) => void updateConfig({ chatMaxWidth: w })}
            />
            {blocks.length === 0 && !showLiveOutput ? (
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
            ) : (
              <div className="flex flex-col gap-4">
                {(transcriptWindow.hiddenCount > 0 || transcriptHasMoreBlocks) &&
                  (() => {
                    const dbHiddenCount = transcriptHasMoreBlocks
                      ? Math.max(1, transcriptTotalBlockCount - blocks.length)
                      : 0;
                    const collapsedTotal = transcriptWindow.hiddenCount + dbHiddenCount;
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
                {transcriptWindow.visibleSegments.map((segment) => {
                  const anchorBlockId =
                    segment.type === "process"
                      ? segment.lastBlockId
                      : segment.type === "visual_render"
                        ? segment.blockId
                        : segment.block.id;
                  const anchoredPlansHere =
                    anchoredResolvedPlans.byAnchorBlockId.get(anchorBlockId);
                  const segmentNode = (() => {
                  if (segment.type === "process") {
                    if (
                      showBookmarksOnly &&
                      !segment.blockIds.some((bid) => bookmarkedSet.has(bid))
                    ) {
                      return null;
                    }
                    const turn = segment.turnId ? turnById.get(segment.turnId) : undefined;
                    const turnFooter = turnFooterByLastBlockId.get(segment.lastBlockId);
                    const hasHighlighted = Boolean(
                      highlightBlockId && segment.blockIds.includes(highlightBlockId),
                    );
                    const origUserText = turnFooter
                      ? userTextByTurnId.get(turnFooter.turn.id)
                      : undefined;
                    const footerRegenerate =
                      turnFooter && origUserText
                        ? (modelId?: string) => {
                            void regenerateTurn(
                              activeSession.id,
                              turnFooter.turn.id,
                              origUserText,
                              modelId ? { modelId } : undefined,
                            );
                          }
                        : undefined;
                    const footerUserBlockId = turnFooter
                      ? userBlockByTurnId.get(turnFooter.turn.id)
                      : undefined;
                    const footerRewind =
                      turnFooter && footerUserBlockId
                        ? () =>
                            setRewindTarget({
                              blockId: footerUserBlockId,
                              turnId: turnFooter.turn.id,
                              turnSeq: turnFooter.turn.seq,
                              promptPreview: (origUserText ?? "").slice(0, 200),
                              hasFileSnapshot: Boolean(
                                effectiveWorkspacePath && snapshotTurnIds.has(turnFooter.turn.id),
                              ),
                            })
                        : undefined;
                    const isBookmarked = bookmarkedSet.has(segment.lastBlockId);
                    return (
                      <div
                        key={segment.key}
                        ref={(el) => {
                          if (el) {
                            for (const bid of segment.blockIds) blockRefs.current.set(bid, el);
                          } else {
                            for (const bid of segment.blockIds) blockRefs.current.delete(bid);
                          }
                        }}
                        className={
                          hasHighlighted
                            ? "group rounded-xl ring-2 ring-[var(--status-running)] bg-[var(--status-running)]/10 transition-all"
                            : "group"
                        }
                      >
                        <TurnProcessDisclosure
                          entries={segment.entries}
                          summary={segment.summary}
                          isActive={Boolean(
                            !segment.sealedBySteer && turn?.status === "running" && isRunning,
                          )}
                          turnStatus={segment.sealedBySteer ? "completed" : turn?.status}
                          forceReveal={hasHighlighted}
                          projectPath={effectiveWorkspacePath}
                          autoCollapseThinking={config.autoCollapseThinking}
                          autoTranslateThinking={
                            config.locale === "zh-CN" && config.autoTranslateThinking !== false
                          }
                          startedAt={segment.startedAt ?? turn?.startedAt}
                          durationLabel={
                            segment.startedAt !== undefined
                              ? formatDuration(segment.startedAt, segment.endedAt ?? null)
                              : turn
                                ? formatDuration(turn.startedAt, turn.endedAt)
                                : undefined
                          }
                          onOpenFile={openFileInWorkPanel}
                        />
                        {turnFooter && (
                          <TurnMetaFooter
                            turn={turnFooter.turn}
                            copyText={turnFooter.copyText}
                            models={availableModelCatalog}
                            currentModelId={activeSession.modelId ?? config.defaultModelId}
                            onRegenerate={footerRegenerate}
                            disabledRegenerate={isRunning}
                            bookmarked={isBookmarked}
                            onToggleBookmark={() =>
                              toggleBookmarkBlock(activeSession.id, segment.lastBlockId)
                            }
                            onRewind={footerRewind}
                            onCopySessionRef={() =>
                              void copySessionRef(activeSession.id, segment.lastBlockId)
                            }
                          />
                        )}
                      </div>
                    );
                  }

                  if (segment.type === "visual_render") {
                    if (showBookmarksOnly && !bookmarkedSet.has(segment.blockId)) {
                      return null;
                    }
                    const turnFooter = turnFooterByLastBlockId.get(segment.blockId);
                    const isHighlighted = highlightBlockId === segment.blockId;
                    const origUserText = turnFooter
                      ? userTextByTurnId.get(turnFooter.turn.id)
                      : undefined;
                    const footerRegenerate =
                      turnFooter && origUserText
                        ? (modelId?: string) => {
                            void regenerateTurn(
                              activeSession.id,
                              turnFooter.turn.id,
                              origUserText,
                              modelId ? { modelId } : undefined,
                            );
                          }
                        : undefined;
                    const footerUserBlockId = turnFooter
                      ? userBlockByTurnId.get(turnFooter.turn.id)
                      : undefined;
                    const footerRewind =
                      turnFooter && footerUserBlockId
                        ? () =>
                            setRewindTarget({
                              blockId: footerUserBlockId,
                              turnId: turnFooter.turn.id,
                              turnSeq: turnFooter.turn.seq,
                              promptPreview: (origUserText ?? "").slice(0, 200),
                              hasFileSnapshot: Boolean(
                                effectiveWorkspacePath && snapshotTurnIds.has(turnFooter.turn.id),
                              ),
                            })
                        : undefined;
                    const isBookmarked = bookmarkedSet.has(segment.blockId);
                    return (
                      <div
                        key={segment.key}
                        ref={(el) => {
                          if (el) blockRefs.current.set(segment.blockId, el);
                          else blockRefs.current.delete(segment.blockId);
                        }}
                        className={
                          isHighlighted
                            ? "group rounded-xl ring-2 ring-[var(--status-running)] bg-[var(--status-running)]/10 transition-all"
                            : "group"
                        }
                      >
                        <VisualRenderCard
                          reference={segment.reference}
                          isDark={resolvedIsDark}
                          status={segment.status}
                        />
                        {turnFooter && (
                          <TurnMetaFooter
                            turn={turnFooter.turn}
                            copyText={turnFooter.copyText}
                            models={availableModelCatalog}
                            currentModelId={activeSession.modelId ?? config.defaultModelId}
                            onRegenerate={footerRegenerate}
                            disabledRegenerate={isRunning}
                            bookmarked={isBookmarked}
                            onToggleBookmark={() =>
                              toggleBookmarkBlock(activeSession.id, segment.blockId)
                            }
                            onRewind={footerRewind}
                            onCopySessionRef={() =>
                              void copySessionRef(activeSession.id, segment.blockId)
                            }
                          />
                        )}
                      </div>
                    );
                  }

                  const block = segment.block;
                  if (showBookmarksOnly && !bookmarkedSet.has(block.id)) {
                    return null;
                  }
                  const payload = block.payload as Record<string, unknown>;
                  const turnFooter = turnFooterByLastBlockId.get(block.id);
                  const isHighlighted = highlightBlockId === block.id;
                  const highlightClass = isHighlighted
                    ? "rounded-xl ring-2 ring-[var(--status-running)] bg-[var(--status-running)]/10 transition-all"
                    : "";
                  const setBlockRef = (el: HTMLDivElement | null) => {
                    if (el) blockRefs.current.set(block.id, el);
                    else blockRefs.current.delete(block.id);
                  };
                  const origUserText = turnFooter
                    ? userTextByTurnId.get(turnFooter.turn.id)
                    : undefined;
                  const footerRegenerate =
                    turnFooter && origUserText
                      ? (modelId?: string) => {
                          void regenerateTurn(
                            activeSession.id,
                            turnFooter.turn.id,
                            origUserText,
                            modelId ? { modelId } : undefined,
                          );
                        }
                      : undefined;
                  const footerUserBlockId = turnFooter
                    ? userBlockByTurnId.get(turnFooter.turn.id)
                    : undefined;
                  const footerRewind =
                    turnFooter && footerUserBlockId
                      ? () =>
                          setRewindTarget({
                            blockId: footerUserBlockId,
                            turnId: turnFooter.turn.id,
                            turnSeq: turnFooter.turn.seq,
                            promptPreview: (origUserText ?? "").slice(0, 200),
                            hasFileSnapshot: Boolean(
                              effectiveWorkspacePath && snapshotTurnIds.has(turnFooter.turn.id),
                            ),
                          })
                      : undefined;
                  const isBookmarked = bookmarkedSet.has(block.id);

                  if (block.role === "user" && block.kind === "text") {
                    const text = typeof payload.text === "string" ? payload.text : "";
                    if (parseDelegatedWakeupMessage(text)) {
                      return (
                        <div key={block.id} ref={setBlockRef} className={highlightClass}>
                          <DelegatedWakeupBar text={text} />
                        </div>
                      );
                    }
                    if (parsePeerWakeupMessage(text)) {
                      return (
                        <div key={block.id} ref={setBlockRef} className={highlightClass}>
                          <PeerWakeupBar text={text} />
                        </div>
                      );
                    }
                    const steered = Boolean(payload.steered);
                    const isEditingHere = editingBlockId === block.id;
                    return (
                      <div
                        key={block.id}
                        data-block-id={block.id}
                        ref={(el) => {
                          setBlockRef(el);
                          if (el) userMessageRefs.current.set(block.id, el);
                          else userMessageRefs.current.delete(block.id);
                        }}
                        className={`group flex flex-col items-end gap-1 ${highlightClass}`}
                      >
                        {isEditingHere ? (
                          <div className="w-full max-w-[85%] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 pt-3 pb-2.5 shadow-sm transition-colors focus-within:border-[var(--accent-neutral)]">
                            <textarea
                              rows={3}
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                                if (e.key === "Escape") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setEditingBlockId(null);
                                  setEditDraft("");
                                } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                  e.preventDefault();
                                  if (!editDraft.trim() || submittingEdit) return;
                                  setSubmittingEdit(true);
                                  const nextText = editDraft;
                                  setEditingBlockId(null);
                                  void branchAndEditPrompt(
                                    activeSession.id,
                                    block.id,
                                    nextText,
                                  ).finally(() => setSubmittingEdit(false));
                                }
                              }}
                              className="w-full resize-y rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-3 py-2 text-[13.5px] leading-relaxed text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-strong)]"
                            />
                            <div className="mt-2 flex items-center justify-between gap-2">
                              <span className="text-[11px] text-[var(--text-muted)]">
                                {t("editSubmitHint")}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingBlockId(null);
                                    setEditDraft("");
                                  }}
                                  className="rounded-md px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                >
                                  {t("cancel")}
                                </button>
                                <button
                                  type="button"
                                  disabled={submittingEdit || !editDraft.trim()}
                                  onClick={() => {
                                    if (!editDraft.trim() || submittingEdit) return;
                                    setSubmittingEdit(true);
                                    const nextText = editDraft;
                                    setEditingBlockId(null);
                                    void branchAndEditPrompt(
                                      activeSession.id,
                                      block.id,
                                      nextText,
                                    ).finally(() => setSubmittingEdit(false));
                                  }}
                                  className="rounded-md bg-[var(--accent-neutral)] px-3 py-1 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
                                >
                                  {t("editSaveAndResend")}
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <>
                            {(() => {
                              const modelCatalog = models.length > 0 ? models : config.cachedModels;
                              const inlineSub = extractInlineSubagentMention(
                                text,
                                subagents,
                                modelCatalog,
                              );
                              const sessionRefs = parseSessionContextRefs(text);
                              const baseDisplayText = inlineSub?.cleanedText || text;
                              const displayUserText =
                                sessionRefs.length > 0
                                  ? stripSessionContextRefTokens(baseDisplayText)
                                  : baseDisplayText;
                              return (
                                <div className="selectable-content max-w-[85%] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)] shadow-2xs">
                                  {sessionRefs.length > 0 && (
                                    <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                                      {sessionRefs.map((ref) => {
                                        const refSess = sessions.find(
                                          (s) => s.id === ref.sessionId,
                                        );
                                        return (
                                          <button
                                            key={`${ref.sessionId}:${ref.blockId ?? ""}`}
                                            type="button"
                                            title={t("crossSessionRefBadgeTooltip")}
                                            onClick={() =>
                                              void jumpToSessionBlock(ref.sessionId, ref.blockId)
                                            }
                                            className="inline-flex max-w-full items-center gap-1 rounded-full border border-indigo-400/35 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300 transition-colors hover:border-indigo-400/55 hover:bg-indigo-500/15"
                                          >
                                            <Link2 className="h-3 w-3 shrink-0 text-indigo-400" />
                                            <span className="max-w-[200px] truncate">
                                              {refSess?.title ?? ref.sessionId.slice(0, 12)}
                                            </span>
                                            {ref.blockId && (
                                              <span className="shrink-0 rounded-full bg-indigo-500/25 px-1.5 py-px text-[9.5px] font-medium text-indigo-200">
                                                {t("composerSessionChipFocused")}
                                              </span>
                                            )}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                  {inlineSub && (
                                    <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/90 px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                                        <Bot className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                                        <span>{inlineSub.name}</span>
                                        <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                          Task({inlineSub.slug})
                                        </span>
                                        {inlineSub.modelName && (
                                          <span className="text-[10px] text-[var(--text-secondary)]">
                                            · {inlineSub.modelName}
                                          </span>
                                        )}
                                      </span>
                                    </div>
                                  )}
                                  {steered && (
                                    <span className="mr-1.5 inline-block rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--status-running)]">
                                      {t("steeredBadge")}
                                    </span>
                                  )}
                                  {Array.isArray(payload.attachments) &&
                                    payload.attachments.length > 0 && (
                                      <div className="mb-2 flex flex-wrap items-start gap-2">
                                        {(
                                          payload.attachments as Array<{
                                            name?: string;
                                            type?: string;
                                            path?: string;
                                            mimeType?: string;
                                          }>
                                        ).map((att) =>
                                          att.type === "image" ? (
                                            <ImageAttachmentThumb
                                              key={`img:${att.path ?? att.name ?? ""}`}
                                              attachment={att}
                                              workspacePath={effectiveWorkspacePath}
                                              variant="bubble"
                                            />
                                          ) : (
                                            <FileAttachmentCard
                                              key={`${att.type ?? "file"}:${att.path ?? att.name ?? ""}`}
                                              attachment={att}
                                              workspacePath={effectiveWorkspacePath}
                                              variant="bubble"
                                            />
                                          ),
                                        )}
                                      </div>
                                    )}
                                  {displayUserText}
                                </div>
                              );
                            })()}
                            <div className="mt-0.5 flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                disabled={isRunning || submittingEdit}
                                onClick={() => {
                                  setEditingBlockId(block.id);
                                  setEditDraft(text);
                                }}
                                title={t("editMessage")}
                                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                              >
                                <Pencil className="h-3 w-3" />
                                <span>{t("editMessage")}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isRunning}
                                onClick={() => {
                                  const turn = block.turnId
                                    ? turnById.get(block.turnId)
                                    : undefined;
                                  setRewindTarget({
                                    blockId: block.id,
                                    turnId: block.turnId ?? null,
                                    turnSeq: turn?.seq ?? null,
                                    promptPreview: text.slice(0, 200),
                                    hasFileSnapshot: Boolean(
                                      effectiveWorkspacePath &&
                                        block.turnId &&
                                        snapshotTurnIds.has(block.turnId),
                                    ),
                                  });
                                }}
                                title={t("rewindBtnTooltip")}
                                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                              >
                                <History className="h-3 w-3" />
                                <span>{t("rewindBtn")}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void copySessionRef(activeSession.id, block.id)}
                                title={t("copyMessageSessionRefTooltip")}
                                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                              >
                                <Link2 className="h-3 w-3" />
                                <span>{t("copyMessageSessionRef")}</span>
                              </button>
                              <CopyButton
                                text={text}
                                imagePaths={
                                  Array.isArray(payload.attachments)
                                    ? (
                                        payload.attachments as Array<{
                                          type?: string;
                                          path?: string;
                                        }>
                                      )
                                        .filter(
                                          (att): att is { type: "image"; path: string } =>
                                            att.type === "image" &&
                                            typeof att.path === "string" &&
                                            att.path.trim().length > 0,
                                        )
                                        .map((att) => att.path)
                                    : undefined
                                }
                                workspacePath={effectiveWorkspacePath}
                              />
                            </div>
                          </>
                        )}
                      </div>
                    );
                  }

                  if (block.kind === "compaction") {
                    const summary = typeof payload.summary === "string" ? payload.summary : "";
                    const count = Number(payload.compactedBlockCount ?? 0);
                    const before = Number(payload.estimatedTokensBefore ?? 0);
                    const after = Number(payload.estimatedTokensAfter ?? 0);
                    const strategy =
                      payload.strategy === "llm" || payload.strategy === "fallback"
                        ? payload.strategy
                        : null;
                    const isOpen = Boolean(expandedCompactions[block.id]);
                    return (
                      <div
                        key={block.id}
                        ref={setBlockRef}
                        className={`my-2 select-none ${highlightClass}`}
                      >
                        <div className="flex items-center gap-2">
                          <div className="h-px flex-1 bg-[var(--border-subtle)]/70" />
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCompactions((prev) => ({
                                ...prev,
                                [block.id]: !prev[block.id],
                              }))
                            }
                            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 px-3 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                          >
                            <Minimize2 className="h-3 w-3 text-[var(--status-running)]" />
                            {strategy && (
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                                  strategy === "llm"
                                    ? "bg-[var(--status-running)]/15 text-[var(--status-running)]"
                                    : "bg-[var(--bg-hover)] text-[var(--text-muted)]"
                                }`}
                              >
                                {strategy === "llm"
                                  ? t("compactStrategyLlm")
                                  : t("compactStrategyFallback")}
                              </span>
                            )}
                            <span className="tabular-nums">
                              {t("compactDividerLabel", { count, before, after })}
                            </span>
                            {isOpen ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                          </button>
                          <div className="h-px flex-1 bg-[var(--border-subtle)]/70" />
                        </div>
                        {isOpen && summary && (
                          <div className="selectable-content mt-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3 text-xs text-[var(--text-secondary)]">
                            <MarkdownRenderer content={summary} />
                          </div>
                        )}
                      </div>
                    );
                  }

                  if (block.kind === "text") {
                    const text = typeof payload.text === "string" ? payload.text : "";
                    const isError = Boolean(payload.isError);
                    if (isError) {
                      if (dismissedErrorIds[block.id]) return null;
                      return (
                        <div
                          key={block.id}
                          ref={setBlockRef}
                          className={`rounded-xl border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-3.5 py-2.5 text-xs text-[var(--status-error)] ${highlightClass}`}
                        >
                          <div className="selectable-content whitespace-pre-wrap">{text}</div>
                          <div className="mt-2 flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleContinueAfterError()}
                              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
                            >
                              <Play className="h-3 w-3" />
                              <span>{t("continueAction")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDismissedErrorIds((prev) => ({ ...prev, [block.id]: true }))
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error)]/30 px-2 py-1 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                            >
                              <X className="h-3 w-3" />
                              <span>{t("dismiss")}</span>
                            </button>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div
                        key={block.id}
                        ref={setBlockRef}
                        className={`group ${highlightClass ? highlightClass : "agy-transcript-item"}`}
                      >
                        <MarkdownRenderer content={text} />
                        {turnFooter ? (
                          <TurnMetaFooter
                            turn={turnFooter.turn}
                            copyText={turnFooter.copyText}
                            models={availableModelCatalog}
                            currentModelId={activeSession.modelId ?? config.defaultModelId}
                            onRegenerate={footerRegenerate}
                            disabledRegenerate={isRunning}
                            bookmarked={isBookmarked}
                            onToggleBookmark={() => toggleBookmarkBlock(activeSession.id, block.id)}
                            onRewind={footerRewind}
                            onCopySessionRef={() => void copySessionRef(activeSession.id, block.id)}
                          />
                        ) : (
                          <div className="mt-1.5 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                            <CopyButton text={text} />
                            <button
                              type="button"
                              onClick={() => void copySessionRef(activeSession.id, block.id)}
                              title={t("copyMessageSessionRefTooltip")}
                              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            >
                              <Link2 className="h-3 w-3" />
                              <span>{t("copyMessageSessionRef")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleBookmarkBlock(activeSession.id, block.id)}
                              title={isBookmarked ? t("bookmarkRemove") : t("bookmarkAdd")}
                              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--bg-hover)] ${
                                isBookmarked
                                  ? "text-amber-400"
                                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              <Star className={`h-3 w-3 ${isBookmarked ? "fill-amber-400" : ""}`} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  }

                  return null;
                  })();
                  if (!segmentNode) return null;
                  if (!anchoredPlansHere || anchoredPlansHere.length === 0) {
                    return segmentNode;
                  }
                  return (
                    <Fragment key={`seg-plans-${anchorBlockId}`}>
                      {segmentNode}
                      {anchoredPlansHere.map((approval) => (
                        <PlanApprovalBar
                          key={approval.id}
                          approval={approval}
                          defaultPermissionMode={activeSession.permissionMode}
                          onResolve={(id, decision, perm) => void resolvePlan(id, decision, perm)}
                        />
                      ))}
                    </Fragment>
                  );
                })}

                {/* Unanchored resolved plans only when transcript has no blocks at all */}
                {anchoredResolvedPlans.unanchored.map((approval) => (
                  <PlanApprovalBar
                    key={approval.id}
                    approval={approval}
                    defaultPermissionMode={activeSession.permissionMode}
                    onResolve={(id, decision, perm) => void resolvePlan(id, decision, perm)}
                  />
                ))}

                {/* Live Streaming Output (held seamlessly across turn_completed until persisted blocks swap in) */}
                {showLiveOutput && (
                  <div className="flex flex-col gap-2">
                    {liveProcess && (
                      <TurnProcessDisclosure
                        entries={liveProcess.entries}
                        summary={liveProcess.summary}
                        isActive={isRunning}
                        hasAnswerText={Boolean(streamText)}
                        projectPath={effectiveWorkspacePath}
                        autoCollapseThinking={config.autoCollapseThinking}
                        autoTranslateThinking={
                          config.locale === "zh-CN" && config.autoTranslateThinking !== false
                        }
                        startedAt={turnStartedAt}
                        onOpenFile={openFileInWorkPanel}
                      />
                    )}
                    {liveVisualRenders.map((item) => (
                      <VisualRenderCard
                        key={item.key}
                        reference={item.reference}
                        isDark={resolvedIsDark}
                        status={item.status}
                      />
                    ))}
                    {streamText && <MarkdownRenderer content={streamText} streaming={isRunning} />}
                    {isRunning && !hasBlockingInteraction && !liveProcess && liveVisualRenders.length === 0 && (
                      <LiveWorkingRow startedAt={turnStartedAt} runtimeStatus={runtimeStatus} />
                    )}
                  </div>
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
          onHighlightBlock={(bid) => {
            useAppStore.setState({ highlightBlockId: bid });
            if (outlineHighlightTimerRef.current !== null) {
              window.clearTimeout(outlineHighlightTimerRef.current);
            }
            outlineHighlightTimerRef.current = window.setTimeout(() => {
              outlineHighlightTimerRef.current = null;
              if (useAppStore.getState().highlightBlockId === bid) {
                useAppStore.setState({ highlightBlockId: null });
              }
            }, 1800);
          }}
        />

        {/* Floating Scroll-to-Bottom Button */}
        {showScrollBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom(!isRunning)}
            title={t("scrollToBottom")}
            aria-label={t("scrollToBottom")}
            className="absolute right-7 bottom-4 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--ds-bg-popover)]/95 text-[var(--text-secondary)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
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
        <TaskDock
          sessionId={activeSession.id}
          workspacePath={effectiveWorkspacePath}
          maxWidth={liveChatWidth}
        />
        {compactingNow && (
          <div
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
        <Composer
          session={activeSession}
          projectPath={effectiveWorkspacePath}
          lockedByPendingPlan={hasPendingPlan}
          maxWidth={liveChatWidth}
        />
      </div>

      {radialPos && config.enableRadialMenu && (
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
        locale={config.locale}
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

function TurnMetaFooter({
  turn,
  copyText,
  models,
  currentModelId,
  onRegenerate,
  disabledRegenerate,
  bookmarked,
  onToggleBookmark,
  onRewind,
  onCopySessionRef,
}: {
  turn: Turn;
  copyText: string;
  models: ModelOption[];
  currentModelId?: string | null;
  onRegenerate?: (modelId?: string) => void;
  disabledRegenerate?: boolean;
  bookmarked?: boolean;
  onToggleBookmark?: () => void;
  onRewind?: () => void;
  onCopySessionRef?: () => void;
}) {
  const { t } = useTranslation();
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const duration = formatDuration(turn.startedAt, turn.endedAt);
  const hasTokens = turn.inputTokens > 0 || turn.outputTokens > 0 || turn.thinkingTokens > 0;

  useEffect(() => {
    if (!modelMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-retry-model-menu]")) return;
      setModelMenuOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setModelMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [modelMenuOpen]);

  return (
    <div
      className={`mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)] transition-opacity duration-150 ${
        modelMenuOpen
          ? "opacity-100"
          : "opacity-70 group-hover:opacity-100 focus-within:opacity-100"
      }`}
    >
      <div className="flex flex-wrap items-center gap-0.5">
        {copyText && <CopyButton text={copyText} />}
        {onRegenerate && (
          <button
            type="button"
            disabled={disabledRegenerate}
            onClick={() => onRegenerate()}
            title={t("regenerateBtn")}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{t("regenerateBtn")}</span>
          </button>
        )}
        {onRegenerate && models.length > 1 && (
          <div className="relative" data-retry-model-menu>
            <button
              type="button"
              disabled={disabledRegenerate}
              onClick={() => setModelMenuOpen((v) => !v)}
              title={t("retryWithModelBtn")}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <Sparkles className="h-3 w-3" />
              <span>{t("retryWithModelBtn")}</span>
              <ChevronDown className="h-2.5 w-2.5" />
            </button>
            {modelMenuOpen && (
              <div
                role="menu"
                className="absolute bottom-full left-0 z-40 mb-1.5 max-h-60 w-56 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {t("retryWithModelTitle")}
                </div>
                {models.map((m) => {
                  const isCurrent = m.id === currentModelId;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setModelMenuOpen(false);
                        onRegenerate(m.id);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)] ${
                        isCurrent
                          ? "font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      <span className="truncate">{m.name}</span>
                      {isCurrent && (
                        <Check className="h-3 w-3 shrink-0 text-[var(--status-running)]" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {onToggleBookmark && (
          <button
            type="button"
            onClick={onToggleBookmark}
            title={bookmarked ? t("bookmarkRemove") : t("bookmarkAdd")}
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--bg-hover)] ${
              bookmarked
                ? "text-amber-400"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Star className={`h-3 w-3 ${bookmarked ? "fill-amber-400" : ""}`} />
            <span>{bookmarked ? t("bookmarkedLabel") : t("bookmarkAdd")}</span>
          </button>
        )}
        {onRewind && (
          <button
            type="button"
            disabled={disabledRegenerate}
            onClick={onRewind}
            title={t("rewindBtnTooltip")}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <History className="h-3 w-3" />
            <span>{t("rewindBtn")}</span>
          </button>
        )}
        {onCopySessionRef && (
          <button
            type="button"
            onClick={onCopySessionRef}
            title={t("copyMessageSessionRefTooltip")}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Link2 className="h-3 w-3" />
            <span>{t("copyMessageSessionRef")}</span>
          </button>
        )}
      </div>
      {(duration || hasTokens) && (
        <div className="ml-auto flex items-center gap-2 tabular-nums text-[10.5px] text-[var(--text-muted)]">
          {duration && <span>{duration}</span>}
          {hasTokens && (
            <span className="font-mono">
              {t("tokensSummary", { input: turn.inputTokens, output: turn.outputTokens })}
              {turn.thinkingTokens > 0
                ? ` · ${t("thinkingTokensSummary", { thinking: turn.thinkingTokens })}`
                : ""}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
