import {
  type AppConfig,
  anchorResolvedPlansToBlocks,
  DEFAULT_GROUP_DISCUSSION_POLICY,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_ID,
  DEFAULT_MEMORY_BOT_PROFILE,
  type GroupDiscussionMode,
  type GroupDiscussionPolicy,
  type MemoryBotProfile,
} from "@agy-desktop/shared";
import { ArrowDown, Loader2, Plus, Sparkles } from "lucide-react";
import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ResolvedPlanPill } from "../components/ApprovalCards.tsx";
import { ApprovalDock } from "../components/ApprovalDock.tsx";
import {
  isLikelyEnglishThought,
  MobileProcessDisclosure,
} from "../components/MobileProcessDisclosure.tsx";
import { showToast } from "../components/ToastHost.tsx";
import { TodoListSheet } from "../components/TodoListSheet.tsx";
import { VisualRenderCard } from "../components/VisualRenderCard.tsx";
import { useMobileStore } from "../stores/mobileStore.ts";
import { mobileRuntime } from "../stores/slices/runtime.ts";
import { buildSessionFamilyTree } from "../utils/topologyLayout.ts";
import {
  buildProcessSummary,
  filterSupersededLiveBlocks,
  mergePersistedAndLiveProcessEntries,
  normalizeLegacyTurnBlockOrder,
  partitionLiveMobileVisualRenders,
  projectMobileTranscriptSegments,
  resolveEffectiveLiveTimeline,
} from "../utils/turnProcessModel.ts";
import { ChatComposerBar } from "./chat/ChatComposerBar.tsx";
import { ChatHeaderAndSearch } from "./chat/ChatHeaderAndSearch.tsx";
import { LiveStreamBubble } from "./chat/LiveStreamBubble.tsx";
import { MobileBotEmptyState } from "./chat/MobileBotEmptyState.tsx";
import { buildQuoteExcerpt, TranscriptBlockView } from "./chat/TranscriptBlockView.tsx";

export { isLikelyEnglishThought, normalizeLegacyTurnBlockOrder };

const GROUP_DISCUSSION_MODES: ReadonlyArray<{ value: GroupDiscussionMode; label: string }> = [
  { value: "relay", label: "顺序接力" },
  { value: "parallel", label: "并行盲答" },
  { value: "independent_review", label: "独立盲审" },
  { value: "roundtable", label: "圆桌讨论" },
];
const ROUNDTABLE_ROUNDS = [1, 2, 3, 4, 5] as const;

const LazySessionTopologySheet = lazy(() =>
  import("../components/MobileTopologyGraph.tsx").then((m) => ({
    default: m.SessionTopologySheet,
  })),
);
const LazyBotMemorySheet = lazy(() => import("./hosts/BotMemorySheet.tsx"));
const LazyBotProfileSheet = lazy(() => import("./hosts/BotProfileSheet.tsx"));

interface ChatScreenProps {
  controlsOpen: boolean;
  onToggleControls?: () => void;
  onOpenApprovalsTab: () => void;
  onOpenDiffTab?: () => void;
  onOpenWorkspaceTools?: (tab?: "files" | "bg" | "preview") => void;
  onJumpToSession: (sessionId: string) => void;
  onOpenNewSession: () => void;
}

export function ChatScreen({
  controlsOpen,
  onToggleControls,
  onOpenApprovalsTab,
  onOpenWorkspaceTools,
  onJumpToSession,
  onOpenNewSession,
}: ChatScreenProps) {
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const activeSessionFromList = useMobileStore((s) =>
    s.activeSessionId ? (s.sessions.find((item) => item.id === s.activeSessionId) ?? null) : null,
  );
  const projects = useMobileStore((s) => s.projects);
  const longTermMemoryConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const hasWorkspaceToolsCap = useMobileStore((s) =>
    Boolean(s.capabilities.files || s.capabilities.bgProcesses || s.capabilities.preview),
  );
  const transcript = useMobileStore((s) => s.transcript);
  const liveStream = useMobileStore((s) => s.liveStream);
  const approvals = useMobileStore((s) => s.approvals);

  const cancelTurn = useMobileStore((s) => s.cancelTurn);
  const setSessionDraft = useMobileStore((s) => s.setSessionDraft);
  const distillSkillFromSession = useMobileStore((s) => s.distillSkillFromSession);

  const activeSession = transcript.session ?? activeSessionFromList;
  const activeBot = useMemo<MemoryBotProfile | null>(() => {
    const botId = activeSession?.botId?.trim();
    if (!botId) return null;
    const cfg = longTermMemoryConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    const found = cfg.bots.find((b) => b.id === botId);
    if (found) return found;
    return botId === DEFAULT_MEMORY_BOT_ID ? DEFAULT_MEMORY_BOT_PROFILE : null;
  }, [activeSession?.botId, longTermMemoryConfig]);

  const activeProjectName = useMemo(() => {
    if (!activeSession) return null;
    if (
      Array.isArray(activeSession.participantBotIds) &&
      activeSession.participantBotIds.length >= 2
    ) {
      return `群聊 · ${activeSession.participantBotIds.length} 位 Bot`;
    }
    if (activeBot) return `Bot · ${activeBot.name}`;
    if (!activeSession.projectId) return "临时会话";
    return projects.find((p) => p.id === activeSession.projectId)?.name ?? "项目会话";
  }, [activeSession, activeBot, projects]);

  const isGroupChat =
    Array.isArray(activeSession?.participantBotIds) && activeSession.participantBotIds.length >= 2;

  const [groupChatPolicies, setGroupChatPolicies] = useState<Record<string, GroupDiscussionPolicy>>(
    {},
  );
  const [savingGroupPolicy, setSavingGroupPolicy] = useState(false);

  useEffect(() => {
    if (!isGroupChat || !activeSessionId) return;
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    let cancelled = false;
    void client
      .callRpc<AppConfig>("config:get", [])
      .then((cfg) => {
        if (cancelled) return;
        if (cfg && typeof cfg === "object" && cfg.groupChatPolicies) {
          setGroupChatPolicies(cfg.groupChatPolicies);
        }
      })
      .catch(() => {
        // Ignore transient read errors; fallback policy will be displayed
      });
    return () => {
      cancelled = true;
    };
  }, [isGroupChat, activeSessionId]);

  const currentGroupPolicy: GroupDiscussionPolicy = activeSessionId
    ? (groupChatPolicies[activeSessionId] ?? DEFAULT_GROUP_DISCUSSION_POLICY)
    : DEFAULT_GROUP_DISCUSSION_POLICY;

  const handleUpdateGroupPolicy = useCallback(
    async (patch: Partial<GroupDiscussionPolicy>) => {
      if (!activeSessionId || savingGroupPolicy) return;
      const client = mobileRuntime.activeApiClient;
      if (!client) {
        showToast("当前未连接到主机，无法保存群聊讨论模式", "warn");
        return;
      }
      const prevPolicies = groupChatPolicies;
      const base = prevPolicies[activeSessionId] ?? DEFAULT_GROUP_DISCUSSION_POLICY;
      const nextPolicy: GroupDiscussionPolicy = { ...base, ...patch };
      const nextPolicies: Record<string, GroupDiscussionPolicy> = {
        ...prevPolicies,
        [activeSessionId]: nextPolicy,
      };
      setGroupChatPolicies(nextPolicies);
      setSavingGroupPolicy(true);
      try {
        const updated = await client.callRpc<AppConfig>("config:update", [
          { groupChatPolicies: nextPolicies },
        ]);
        if (updated && typeof updated === "object" && updated.groupChatPolicies) {
          setGroupChatPolicies(updated.groupChatPolicies);
        }
      } catch (err) {
        setGroupChatPolicies(prevPolicies);
        showToast(err instanceof Error ? err.message : "保存讨论模式失败", "error");
      } finally {
        setSavingGroupPolicy(false);
      }
    },
    [activeSessionId, groupChatPolicies, savingGroupPolicy],
  );

  const [topologySheetOpen, setTopologySheetOpen] = useState(false);
  const [todoSheetOpen, setTodoSheetOpen] = useState(false);
  const [botMemorySheetOpen, setBotMemorySheetOpen] = useState(false);
  const [botProfileSheetOpen, setBotProfileSheetOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const [distillingSkill, setDistillingSkill] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);

  const msgListRef = useRef<HTMLDivElement | null>(null);
  const msgContentRef = useRef<HTMLDivElement | null>(null);
  const isPinnedRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);
  const userScrolledUpRef = useRef(false);
  const touchStartYRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const draftKey = activeSessionId ?? "__none__";

  const activeRunningTurnId = useMemo(() => {
    if (liveStream.turnId) return liveStream.turnId;
    if (!transcript.isRunning) return null;
    for (let i = transcript.blocks.length - 1; i >= 0; i -= 1) {
      const tid = transcript.blocks[i]?.turnId;
      if (tid) return tid;
    }
    return null;
  }, [liveStream.turnId, transcript.isRunning, transcript.blocks]);

  const effectiveLiveTimeline = useMemo(
    () => resolveEffectiveLiveTimeline(liveStream),
    [liveStream],
  );

  const hasLiveText = Boolean(liveStream.text);

  const showLiveArea =
    liveStream.active || liveStream.settling || hasLiveText || effectiveLiveTimeline.length > 0;

  const mergedLiveEntries = useMemo(() => {
    if (!showLiveArea) return [];
    return mergePersistedAndLiveProcessEntries(
      transcript.blocks,
      activeRunningTurnId,
      effectiveLiveTimeline,
      !liveStream.active,
    );
  }, [
    showLiveArea,
    transcript.blocks,
    activeRunningTurnId,
    effectiveLiveTimeline,
    liveStream.active,
  ]);

  const { processEntries: liveProcessEntries, visualRenders: liveVisualRenders } = useMemo(
    () => partitionLiveMobileVisualRenders(mergedLiveEntries),
    [mergedLiveEntries],
  );

  const mergedLiveSummary = useMemo(
    () => buildProcessSummary(liveProcessEntries),
    [liveProcessEntries],
  );

  const visibleSegments = useMemo(() => {
    const filtered = showLiveArea
      ? filterSupersededLiveBlocks(transcript.blocks, {
          activeRunningTurnId,
          hasLiveProcess: liveProcessEntries.length > 0 || liveVisualRenders.length > 0,
          hasLiveText,
        })
      : transcript.blocks;
    return projectMobileTranscriptSegments(filtered, {
      activeRunningTurnId: transcript.isRunning ? activeRunningTurnId : null,
    });
  }, [
    showLiveArea,
    transcript.blocks,
    transcript.isRunning,
    activeRunningTurnId,
    liveProcessEntries.length,
    liveVisualRenders.length,
    hasLiveText,
  ]);

  const sessionPlans = useMemo(
    () => (Array.isArray(transcript.plans) ? transcript.plans : transcript.pendingPlans),
    [transcript.plans, transcript.pendingPlans],
  );
  const resolvedPlans = useMemo(
    () => sessionPlans.filter((p) => p.status !== "pending"),
    [sessionPlans],
  );
  const anchoredResolvedPlans = useMemo(
    () => anchorResolvedPlansToBlocks(resolvedPlans, transcript.blocks),
    [resolvedPlans, transcript.blocks],
  );

  const otherSessionApprovalIds = useMemo(() => {
    const ids: string[] = [];
    for (const p of approvals.permissions) {
      if (p.sessionId !== activeSessionId) ids.push(p.sessionId);
    }
    for (const a of approvals.asks) {
      if (a.sessionId !== activeSessionId) ids.push(a.sessionId);
    }
    for (const pl of approvals.plans) {
      if (pl.status === "pending" && pl.sessionId !== activeSessionId) ids.push(pl.sessionId);
    }
    return ids;
  }, [approvals, activeSessionId]);

  const runningSessionIds = useMemo(() => {
    const set = new Set<string>();
    if (activeSessionId && (transcript.isRunning || liveStream.active)) {
      set.add(activeSessionId);
    }
    for (const s of useMobileStore.getState().sessions) {
      if (s.workerStatus === "running") set.add(s.id);
    }
    return set;
  }, [activeSessionId, transcript.isRunning, liveStream.active]);

  const pendingApprovalCountBySession = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of approvals.permissions) {
      map[p.sessionId] = (map[p.sessionId] ?? 0) + 1;
    }
    for (const a of approvals.asks) {
      map[a.sessionId] = (map[a.sessionId] ?? 0) + 1;
    }
    for (const pl of approvals.plans) {
      if (pl.status === "pending") {
        map[pl.sessionId] = (map[pl.sessionId] ?? 0) + 1;
      }
    }
    return map;
  }, [approvals.permissions, approvals.asks, approvals.plans]);

  const sessionFamily = useMemo(
    () =>
      buildSessionFamilyTree({
        sessions: useMobileStore.getState().sessions,
        activeSessionId,
        runningSessionIds,
        pendingApprovalCountBySession,
      }),
    [activeSessionId, runningSessionIds, pendingApprovalCountBySession],
  );

  const scrollToBottom = useCallback(() => {
    const el = msgListRef.current;
    if (!el) return;
    programmaticScrollUntilRef.current = performance.now() + 120;
    userScrolledUpRef.current = false;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll synchronously before paint when transcript or streaming text updates
  useLayoutEffect(() => {
    if (isPinnedRef.current) {
      scrollToBottom();
    }
  }, [
    autoScroll,
    scrollToBottom,
    activeSessionId,
    transcript.blocks.length,
    liveStream.text,
    liveStream.thinking,
    liveStream.toolCalls.length,
    mergedLiveEntries.length,
    liveStream.active,
    liveStream.settling,
  ]);

  // Observe both viewport and inner content container so dynamic height changes
  // (expanded <details> cards, code blocks, images, soft keyboard resize) stay pinned automatically.
  useEffect(() => {
    const listEl = msgListRef.current;
    if (!listEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (isPinnedRef.current) {
        scrollToBottom();
      }
    });
    observer.observe(listEl);
    const contentEl = msgContentRef.current;
    if (contentEl) observer.observe(contentEl);
    return () => observer.disconnect();
  }, [scrollToBottom]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset scroll tracking on session change
  useEffect(() => {
    isPinnedRef.current = true;
    userScrolledUpRef.current = false;
    programmaticScrollUntilRef.current = performance.now() + 200;
    setAutoScroll(true);
    setTopologySheetOpen(false);
    setSearchMatchIdx(0);
  }, [activeSessionId]);

  const handleScroll = () => {
    const el = msgListRef.current;
    if (!el) return;
    const now = performance.now();
    const distFromBottom = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
    const movedUp = el.scrollTop < lastScrollTopRef.current - 2;

    if (now < programmaticScrollUntilRef.current && !userScrolledUpRef.current) {
      lastScrollTopRef.current = el.scrollTop;
      return;
    }

    if (distFromBottom <= 64 && !userScrolledUpRef.current) {
      isPinnedRef.current = true;
      setAutoScroll(true);
    } else if (userScrolledUpRef.current || (movedUp && distFromBottom > 72)) {
      if (distFromBottom > 72) {
        isPinnedRef.current = false;
        setAutoScroll(false);
      }
    } else if (isPinnedRef.current && distFromBottom > 0) {
      // Content grew downward while pinned -> keep locked and snap back to bottom
      scrollToBottom();
      return;
    }
    lastScrollTopRef.current = el.scrollTop;
    userScrolledUpRef.current = false;
  };

  const handleAfterSendPrompt = useCallback(() => {
    isPinnedRef.current = true;
    userScrolledUpRef.current = false;
    setAutoScroll(true);
    scrollToBottom();
  }, [scrollToBottom]);

  const handleQuoteBlock = useCallback(
    (text: string) => {
      const currentDraft = useMobileStore.getState().draftsBySession[draftKey] ?? "";
      const quoted = `${buildQuoteExcerpt(text)}\n\n`;
      const next = currentDraft.trim() ? `${quoted}${currentDraft}` : quoted;
      setSessionDraft(draftKey, next);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        try {
          el.setSelectionRange(next.length, next.length);
        } catch {
          // ignore selection range failures
        }
      });
    },
    [setSessionDraft, draftKey],
  );

  const transcriptTodos = transcript.todos ?? [];

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const matchedBlockIds = useMemo(() => {
    if (!searchOpen || !normalizedSearch) return [];
    const ids: string[] = [];
    for (const seg of visibleSegments) {
      if (seg.type !== "block") continue;
      if (seg.block.kind !== "text") continue;
      const rawText = String(
        (seg.block.payload as Record<string, unknown> | undefined)?.text ?? "",
      );
      if (rawText.toLowerCase().includes(normalizedSearch)) {
        ids.push(seg.block.id);
      }
    }
    return ids;
  }, [searchOpen, normalizedSearch, visibleSegments]);

  const matchedBlockIdSet = useMemo(() => new Set(matchedBlockIds), [matchedBlockIds]);
  const safeSearchIndex = matchedBlockIds.length > 0 ? searchMatchIdx % matchedBlockIds.length : 0;
  const activeSearchBlockId = matchedBlockIds[safeSearchIndex] ?? null;

  useEffect(() => {
    if (!activeSearchBlockId || !msgListRef.current) return;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(activeSearchBlockId)
        : activeSearchBlockId.replace(/"/g, '\\"');
    const el = msgListRef.current.querySelector(`[data-block-id="${escaped}"]`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeSearchBlockId]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--bg-canvas)]">
      <ChatHeaderAndSearch
        activeSessionId={activeSessionId}
        otherSessionApprovalIds={otherSessionApprovalIds}
        sessionFamily={sessionFamily}
        transcriptTodos={transcriptTodos}
        hasBlocks={transcript.blocks.length > 0}
        activeProjectName={activeProjectName}
        worktreeBranch={activeSession?.worktreeBranch}
        hasWorkspaceToolsCap={hasWorkspaceToolsCap}
        searchOpen={searchOpen}
        searchQuery={searchQuery}
        normalizedSearch={normalizedSearch}
        matchedBlockIdsLength={matchedBlockIds.length}
        safeSearchIndex={safeSearchIndex}
        onJumpToSession={onJumpToSession}
        onOpenApprovalsTab={onOpenApprovalsTab}
        onOpenTopologySheet={() => setTopologySheetOpen(true)}
        onOpenTodoSheet={() => setTodoSheetOpen(true)}
        onOpenWorkspaceTools={onOpenWorkspaceTools}
        distillingSkill={distillingSkill}
        onDistillSkill={() => {
          if (!activeSessionId || distillingSkill) return;
          setDistillingSkill(true);
          void distillSkillFromSession({ sessionId: activeSessionId, bindToBot: true })
            .then((res) => {
              if (res.ok && res.skillName) {
                showToast(
                  `已沉淀 Skill「${res.skillName}」${res.boundBotId ? "并绑定到当前 Bot" : ""}`,
                  "success",
                );
              } else {
                showToast(res.error || "沉淀 Skill 失败", "error");
              }
            })
            .catch((err) => {
              showToast(err instanceof Error ? err.message : String(err), "error");
            })
            .finally(() => {
              setDistillingSkill(false);
            });
        }}
        onOpenSearch={() => setSearchOpen(true)}
        onCloseSearch={() => {
          setSearchOpen(false);
          setSearchQuery("");
          setSearchMatchIdx(0);
        }}
        onChangeSearchQuery={(q) => {
          setSearchQuery(q);
          setSearchMatchIdx(0);
        }}
        onPrevSearchMatch={() =>
          setSearchMatchIdx((i) =>
            matchedBlockIds.length > 0
              ? (i - 1 + matchedBlockIds.length) % matchedBlockIds.length
              : 0,
          )
        }
        onNextSearchMatch={() =>
          setSearchMatchIdx((i) =>
            matchedBlockIds.length > 0 ? (i + 1) % matchedBlockIds.length : 0,
          )
        }
      />

      {/* Multi-Bot Group Chat Discussion Mode Strip */}
      {isGroupChat && activeSessionId && (
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <fieldset
              aria-label="群聊讨论模式"
              className="m-0 inline-flex shrink-0 items-center gap-1 border-0 p-0"
            >
              {GROUP_DISCUSSION_MODES.map((item) => {
                const active = currentGroupPolicy.mode === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    disabled={savingGroupPolicy}
                    aria-pressed={active}
                    onClick={() => void handleUpdateGroupPolicy({ mode: item.value })}
                    className={`min-h-[28px] shrink-0 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition enabled:active:scale-[0.96] disabled:opacity-60 ${
                      active
                        ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </fieldset>
          </div>

          {currentGroupPolicy.mode === "roundtable" && (
            <div className="mt-1.5 flex items-center gap-1.5 overflow-x-auto">
              <span className="shrink-0 text-[11px] font-medium text-[var(--text-muted)]">
                讨论轮次
              </span>
              <fieldset
                aria-label="圆桌讨论轮次"
                className="m-0 inline-flex shrink-0 items-center gap-1 border-0 p-0"
              >
                {ROUNDTABLE_ROUNDS.map((round) => {
                  const active = currentGroupPolicy.maxRounds === round;
                  return (
                    <button
                      key={round}
                      type="button"
                      disabled={savingGroupPolicy}
                      aria-pressed={active}
                      onClick={() => void handleUpdateGroupPolicy({ maxRounds: round })}
                      className={`min-h-[26px] min-w-[36px] shrink-0 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums transition enabled:active:scale-[0.96] disabled:opacity-60 ${
                        active
                          ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {round}轮
                    </button>
                  );
                })}
              </fieldset>
            </div>
          )}
        </div>
      )}

      {/* Transcript & Live Stream Container */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={msgListRef}
          onScroll={handleScroll}
          onWheel={(e) => {
            if (e.deltaY < 0) {
              programmaticScrollUntilRef.current = 0;
              userScrolledUpRef.current = true;
            }
          }}
          onTouchStart={(e) => {
            touchStartYRef.current = e.touches[0]?.clientY ?? null;
          }}
          onTouchMove={(e) => {
            const startY = touchStartYRef.current;
            const curY = e.touches[0]?.clientY;
            if (startY !== null && curY !== undefined && curY - startY > 4) {
              programmaticScrollUntilRef.current = 0;
              userScrolledUpRef.current = true;
            }
          }}
          onTouchEnd={() => {
            touchStartYRef.current = null;
          }}
          className="flex-1 overflow-y-auto px-4 pb-4 pt-3"
        >
          <div ref={msgContentRef} className="mx-auto flex w-full max-w-2xl flex-col gap-3.5 pb-4">
            {!activeSessionId ? (
              <div className="porcelain-card mx-auto mt-14 flex w-full max-w-[310px] flex-col items-center rounded-[20px] px-6 py-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-[15px] bg-[var(--accent-brand)] text-white shadow-[var(--shadow-cta)]">
                  <Sparkles className="h-5 w-5" />
                </div>
                <p className="m-0 mt-4 text-[16px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                  尚未选择会话
                </p>
                <p className="mt-1.5 text-[12.5px] leading-[1.6] text-[var(--text-muted)]">
                  打开左上角抽屉切换已有任务，或立即新建一个远程会话。
                </p>
                <button
                  type="button"
                  onClick={onOpenNewSession}
                  className="btn-cobalt mt-5 inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-5 text-[13px] font-semibold transition enabled:active:scale-[0.96]"
                >
                  <Plus className="h-4 w-4 stroke-[2.3]" />
                  <span>新建远程会话</span>
                </button>
              </div>
            ) : transcript.loading && transcript.blocks.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-14 text-[12.5px] text-[var(--text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
                <span>正在加载对话记录…</span>
              </div>
            ) : transcript.error && transcript.blocks.length === 0 ? (
              <div className="rounded-[14px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-4 py-3 text-center text-[12.5px] text-[var(--status-error-fg)]">
                {transcript.error}
              </div>
            ) : transcript.blocks.length === 0 && !showLiveArea ? (
              activeBot ? (
                <MobileBotEmptyState
                  bot={activeBot}
                  ltmConfig={longTermMemoryConfig}
                  memoryPaused={Boolean(activeSession?.memoryPaused)}
                  onPickStarter={(prompt) => {
                    setSessionDraft(draftKey, prompt);
                    requestAnimationFrame(() => textareaRef.current?.focus());
                  }}
                  onOpenBotMemory={() => setBotMemorySheetOpen(true)}
                  onOpenBotProfile={() => {
                    if (!allowRemoteFullAccess) {
                      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
                      return;
                    }
                    setBotProfileSheetOpen(true);
                  }}
                />
              ) : (
                <div className="porcelain-card mx-auto mt-14 flex w-full max-w-[300px] flex-col items-center rounded-[20px] px-6 py-8 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-[15px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <p className="m-0 mt-3.5 text-[15px] font-bold text-[var(--text-primary)]">
                    工作站已就绪
                  </p>
                  <p className="mt-1 text-[12.5px] leading-[1.6] text-[var(--text-muted)]">
                    在下方输入指令，随时远程驱动你的桌面端 AI 编程助手。
                  </p>
                </div>
              )
            ) : (
              <>
                {visibleSegments.map((segment) => {
                  const anchorBlockId =
                    segment.type === "process"
                      ? segment.lastBlockId
                      : segment.type === "visual_render"
                        ? segment.blockId
                        : segment.block.id;
                  const anchoredPlansHere =
                    anchoredResolvedPlans.byAnchorBlockId.get(anchorBlockId);
                  const node =
                    segment.type === "process" ? (
                      <MobileProcessDisclosure
                        key={segment.key}
                        entries={segment.entries}
                        summary={segment.summary}
                        isRunning={segment.isRunning}
                        hasAnswerText={!segment.isRunning}
                        durationMs={segment.durationMs}
                        sessionId={activeSessionId}
                        onSelectSession={onJumpToSession}
                      />
                    ) : segment.type === "visual_render" ? (
                      <VisualRenderCard
                        key={segment.key}
                        reference={segment.reference}
                        status={segment.status}
                      />
                    ) : (
                      <TranscriptBlockView
                        key={segment.key}
                        block={segment.block}
                        onQuote={handleQuoteBlock}
                        searchMatched={matchedBlockIdSet.has(segment.block.id)}
                        searchCurrent={activeSearchBlockId === segment.block.id}
                      />
                    );

                  if (!anchoredPlansHere || anchoredPlansHere.length === 0) {
                    return node;
                  }
                  return (
                    <Fragment key={`seg-plans-${anchorBlockId}`}>
                      {node}
                      {anchoredPlansHere.map((plan) => (
                        <ResolvedPlanPill key={plan.id} plan={plan} />
                      ))}
                    </Fragment>
                  );
                })}

                {anchoredResolvedPlans.unanchored.map((plan) => (
                  <ResolvedPlanPill key={plan.id} plan={plan} />
                ))}

                {/* Zero-flicker Live Stream Area (matches Desktop chronological timeline) */}
                {showLiveArea ? (
                  <div className="flex flex-col gap-3">
                    {liveProcessEntries.length > 0 ? (
                      <MobileProcessDisclosure
                        entries={liveProcessEntries}
                        summary={mergedLiveSummary}
                        isRunning={liveStream.active}
                        hasAnswerText={Boolean(liveStream.text) && !liveStream.settling}
                        startedAt={liveStream.startedAt ?? null}
                        defaultExpanded={liveStream.settling ? true : undefined}
                        sessionId={activeSessionId}
                        onSelectSession={onJumpToSession}
                      />
                    ) : null}

                    {liveVisualRenders.map((visual) => (
                      <VisualRenderCard
                        key={visual.key}
                        reference={visual.reference}
                        status={visual.status}
                      />
                    ))}

                    {liveStream.text ? (
                      <LiveStreamBubble text={liveStream.text} active={liveStream.active} />
                    ) : liveStream.active &&
                      liveProcessEntries.length === 0 &&
                      liveVisualRenders.length === 0 ? (
                      <div className="porcelain-card inline-flex w-fit items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                        <span className="animate-agy-breathe h-2 w-2 rounded-full bg-[var(--accent-brand)]" />
                        <span>{liveStream.runtimeMessage || "Agent 正在响应…"}</span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>

        {!autoScroll ? (
          <button
            type="button"
            aria-label="回到底部"
            onClick={() => {
              isPinnedRef.current = true;
              userScrolledUpRef.current = false;
              setAutoScroll(true);
              scrollToBottom();
            }}
            className="porcelain-card absolute bottom-3 right-3.5 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--accent-brand)] shadow-[var(--shadow-float)] transition enabled:active:scale-[0.96]"
          >
            <ArrowDown className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {/* Sticky Priority Approval Dock */}
      <ApprovalDock />

      {/* Modern Two-Tier Mobile Composer Card + Queue Bar + Assist Overlay + Voice Tray */}
      <ChatComposerBar
        activeSessionId={activeSessionId}
        activeSession={activeSession}
        activeBotName={activeBot?.name ?? null}
        isRunning={transcript.isRunning}
        sessionPlans={sessionPlans}
        controlsOpen={controlsOpen}
        onToggleControls={onToggleControls}
        onOpenNewSession={onOpenNewSession}
        onAfterSendPrompt={handleAfterSendPrompt}
        textareaRef={textareaRef}
      />

      {topologySheetOpen ? (
        <Suspense fallback={null}>
          <LazySessionTopologySheet
            open={topologySheetOpen}
            onClose={() => setTopologySheetOpen(false)}
            family={sessionFamily}
            runningSessionIds={runningSessionIds}
            activeSessionId={activeSessionId}
            pendingApprovalCountBySession={pendingApprovalCountBySession}
            onSelectSession={onJumpToSession}
            onStopSession={(sid) => {
              void cancelTurn(sid)
                .then(() => showToast("已发送停止子智能体信号", "default"))
                .catch((err) =>
                  showToast(err instanceof Error ? err.message : String(err), "error"),
                );
            }}
          />
        </Suspense>
      ) : null}

      <TodoListSheet
        open={todoSheetOpen}
        todos={transcriptTodos}
        onClose={() => setTodoSheetOpen(false)}
      />

      {botMemorySheetOpen && activeBot ? (
        <Suspense fallback={null}>
          <LazyBotMemorySheet bot={activeBot} onClose={() => setBotMemorySheetOpen(false)} />
        </Suspense>
      ) : null}

      {botProfileSheetOpen && activeBot ? (
        <Suspense fallback={null}>
          <LazyBotProfileSheet target={activeBot} onClose={() => setBotProfileSheetOpen(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}
