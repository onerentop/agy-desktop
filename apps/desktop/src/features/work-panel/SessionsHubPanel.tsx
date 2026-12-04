import {
  formatSessionContextUri,
  parseSessionContextRefs,
  type Session,
  stripSessionContextRefTokens,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import {
  ArrowLeft,
  BellRing,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Clock,
  ExternalLink,
  FileText,
  GitBranch,
  Link2,
  ListTree,
  Loader2,
  Network,
  Radio,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { stripProtocolMarkers } from "../../lib/protocolMarkers.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { MarkdownRenderer } from "../chat/MarkdownRenderer.tsx";
import { parsePeerWakeupMessage } from "../chat/PeerWakeupCard.tsx";
import { parseDelegatedWakeupMessage } from "../chat/SubagentChatCard.tsx";
import { SessionForestGraph } from "../subagents/AgentTopologyGraph.tsx";
import {
  buildSessionTree,
  collectAncestorIds,
  filterSessionTree,
  type SessionTreeNode,
} from "../subagents/sessionTreeUtils.ts";

interface BroadcastReceiptItem {
  sessionId: string;
  title?: string;
  ok: boolean;
  turnId?: string;
  queued?: boolean;
  error?: string;
}

function formatRelativeShort(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

const DISPATCH_MODES = ["auto", "queue", "steer"] as const;

/**
 * T3-Code-inspired Cross-Session Inbox + Slide-in Detail Drawer + Floating Broadcast Command Dock.
 * Keeps the main view ultra-clean (compact inbox list with hover quick actions), slides in a
 * full-height rendered Markdown conversation drawer on click, and floats a broadcast dock at the
 * bottom whenever 1+ peer sessions are checked.
 */
export function SessionsHubPanel() {
  const { t } = useTranslation();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const selectSession = useAppStore((s) => s.selectSession);
  const refreshActiveTranscript = useAppStore((s) => s.refreshActiveTranscript);
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const copySessionContext = useAppStore((s) => s.copySessionContext);
  const copySessionRef = useAppStore((s) => s.copySessionRef);
  const showToast = useAppStore((s) => s.showToast);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  const [scope, setScope] = useState<"project" | "all">("project");
  const [viewMode, setViewMode] = useState<"tree" | "graph">("tree");
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [previewBlocks, setPreviewBlocks] = useState<TranscriptBlock[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [dispatchText, setDispatchText] = useState("");
  const [drawerDispatchText, setDrawerDispatchText] = useState("");
  const [dispatchMode, setDispatchMode] = useState<"auto" | "queue" | "steer">("auto");
  const [includeCurrentContext, setIncludeCurrentContext] = useState(true);
  const [notifyWhenIdle, setNotifyWhenIdle] = useState(true);
  const [notifyMode, setNotifyMode] = useState<"all" | "each">("all");
  const [sending, setSending] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<BroadcastReceiptItem[] | null>(null);
  const [lastBroadcastPrompt, setLastBroadcastPrompt] = useState<string | null>(null);
  const [receiptExpanded, setReceiptExpanded] = useState(true);
  const [seenRunningReceiptIds, setSeenRunningReceiptIds] = useState<Record<string, true>>({});
  const previewSeqRef = useRef(0);
  const refreshTimerRef = useRef<number | null>(null);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of allProjects) map.set(p.id, p.name);
    return map;
  }, [allProjects]);

  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);

  const pendingApprovalCountBySession = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [sid, list] of Object.entries(pendingPermissionsBySession)) {
      if (list.length > 0) out[sid] = (out[sid] ?? 0) + list.length;
    }
    for (const [sid, list] of Object.entries(pendingAsksBySession)) {
      if (list.length > 0) out[sid] = (out[sid] ?? 0) + list.length;
    }
    return out;
  }, [pendingPermissionsBySession, pendingAsksBySession]);

  const scopedSessions = useMemo<Session[]>(() => {
    return sessions.filter((s) => {
      if (s.archived) return false;
      if (scope === "project" && activeSession?.projectId) {
        if (s.projectId !== activeSession.projectId) return false;
      }
      return true;
    });
  }, [sessions, activeSession?.projectId, scope]);

  const sessionTreeRoots = useMemo<SessionTreeNode[]>(() => {
    const sortByActiveThenRecent = (a: Session, b: Session) => {
      const aRun = runningSessions[a.id] || a.workerStatus === "running" ? 1 : 0;
      const bRun = runningSessions[b.id] || b.workerStatus === "running" ? 1 : 0;
      if (aRun !== bRun) return bRun - aRun;
      return b.updatedAt - a.updatedAt;
    };
    const fullTree = buildSessionTree({
      sessions: scopedSessions,
      runningSessions,
      pendingApprovalCountBySession,
      sortRoots: sortByActiveThenRecent,
      sortChildren: (a, b) => a.createdAt - b.createdAt,
    });
    const q = query.trim().toLowerCase();
    if (!q) return fullTree;
    return filterSessionTree(fullTree, (s) => {
      const projName = (s.projectId ? (projectNameById.get(s.projectId) ?? "") : "").toLowerCase();
      return (
        s.title.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        projName.includes(q) ||
        (s.workerRole ?? "").toLowerCase().includes(q) ||
        (s.worktreeBranch ?? "").toLowerCase().includes(q)
      );
    });
  }, [scopedSessions, runningSessions, pendingApprovalCountBySession, query, projectNameById]);

  const activeAncestors = useMemo(
    () => collectAncestorIds(scopedSessions, activeSessionId),
    [scopedSessions, activeSessionId],
  );

  const candidateSessions = useMemo<Session[]>(() => {
    const out: Session[] = [];
    const walk = (nodes: readonly SessionTreeNode[]) => {
      for (const n of nodes) {
        if (n.session.id !== activeSessionId) {
          out.push(n.session);
        }
        walk(n.children);
      }
    };
    walk(sessionTreeRoots);
    return out;
  }, [sessionTreeRoots, activeSessionId]);

  const liveCheckedSessions = useMemo(() => {
    const map = new Map(sessions.map((s) => [s.id, s]));
    const out: Session[] = [];
    for (const id of checkedIds) {
      const s = map.get(id);
      if (s && !s.archived && s.id !== activeSessionId) {
        out.push(s);
      }
    }
    return out;
  }, [checkedIds, sessions, activeSessionId]);

  const checkedSet = useMemo(
    () => new Set(liveCheckedSessions.map((s) => s.id)),
    [liveCheckedSessions],
  );
  const isBroadcastMode = liveCheckedSessions.length > 0;

  const inspectedSession = useMemo(() => {
    if (!inspectedId) return null;
    const found = sessions.find((s) => s.id === inspectedId && !s.archived);
    if (!found || found.id === activeSessionId) return null;
    return found;
  }, [inspectedId, sessions, activeSessionId]);

  const toggleChecked = (sessionId: string) => {
    setCheckedIds((prev) => {
      const liveIds = prev.filter((id) => checkedSet.has(id));
      if (liveIds.includes(sessionId)) {
        return liveIds.filter((id) => id !== sessionId);
      }
      if (liveIds.length >= 12) return liveIds;
      return [...liveIds, sessionId];
    });
  };

  const handleSelectAllVisible = () => {
    if (
      liveCheckedSessions.length > 0 &&
      liveCheckedSessions.length >= Math.min(12, candidateSessions.length)
    ) {
      setCheckedIds([]);
      return;
    }
    const next = new Set(liveCheckedSessions.map((s) => s.id));
    for (const s of candidateSessions) {
      if (next.size >= 12) break;
      next.add(s.id);
    }
    setCheckedIds([...next]);
  };

  const cycleDispatchMode = () => {
    const idx = DISPATCH_MODES.indexOf(dispatchMode);
    setDispatchMode(DISPATCH_MODES[(idx + 1) % DISPATCH_MODES.length] ?? "auto");
  };

  const dispatchModeLabel =
    dispatchMode === "queue"
      ? t("sessionsHubDispatchQueue")
      : dispatchMode === "steer"
        ? t("sessionsHubDispatchSteer")
        : t("sessionsHubDispatchAuto");

  const loadPreview = useCallback(async (targetId: string) => {
    const seq = ++previewSeqRef.current;
    setLoadingPreview(true);
    try {
      const res = await window.agyDesktop.sessions.getTranscript(targetId, { limit: 30 });
      if (seq !== previewSeqRef.current) return;
      const textOnly = res.blocks.filter(
        (b) =>
          b.kind === "text" &&
          typeof b.payload.text === "string" &&
          b.payload.text.trim().length > 0,
      );
      setPreviewBlocks(textOnly.slice(-12));
    } catch {
      if (seq !== previewSeqRef.current) return;
      setPreviewBlocks([]);
    } finally {
      if (seq === previewSeqRef.current) {
        setLoadingPreview(false);
      }
    }
  }, []);

  const schedulePreviewRefresh = useCallback(
    (targetId: string) => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        void loadPreview(targetId);
      }, 600);
    },
    [loadPreview],
  );

  useEffect(() => {
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    if (!inspectedSession) {
      previewSeqRef.current += 1;
      setPreviewBlocks([]);
      setLoadingPreview(false);
      return;
    }
    void loadPreview(inspectedSession.id);
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, [inspectedSession, loadPreview]);

  useEffect(() => {
    if (!lastReceipt || lastReceipt.length === 0) return;
    const newlyRunning = lastReceipt
      .filter(
        (item) =>
          item.ok &&
          runningSessions[item.sessionId] === true &&
          !seenRunningReceiptIds[item.sessionId],
      )
      .map((item) => item.sessionId);
    if (newlyRunning.length === 0) return;
    setSeenRunningReceiptIds((prev) => {
      const next = { ...prev };
      for (const id of newlyRunning) next[id] = true;
      return next;
    });
  }, [lastReceipt, runningSessions, seenRunningReceiptIds]);

  const handleBroadcastDispatch = async () => {
    const trimmed = dispatchText.trim();
    if (!trimmed || sending || !isBroadcastMode) return;
    setSending(true);
    try {
      const res = await window.agyDesktop.sessions.broadcastToSessions({
        sourceSessionId: activeSessionId,
        targetSessionIds: liveCheckedSessions.map((s) => s.id),
        message: trimmed,
        mode: dispatchMode,
        includeSourceContext: includeCurrentContext && Boolean(activeSessionId),
        notifyWhenIdle: notifyWhenIdle && Boolean(activeSessionId),
        notifyMode: liveCheckedSessions.length > 1 ? notifyMode : "each",
      });
      setLastReceipt(res.results);
      setLastBroadcastPrompt(trimmed);
      setReceiptExpanded(true);
      setSeenRunningReceiptIds({});
      if (res.succeeded > 0) {
        setDispatchText("");
      }
      showToast(
        t("sessionsHubBroadcastSummaryToast", {
          succeeded: res.succeeded,
          queued: res.queued,
          failed: res.failed,
        }),
        res.failed > 0 && res.succeeded === 0 ? "error" : "success",
      );
      if (inspectedSession && checkedSet.has(inspectedSession.id)) {
        schedulePreviewRefresh(inspectedSession.id);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSending(false);
    }
  };

  const handleSingleDrawerDispatch = async () => {
    const trimmed = drawerDispatchText.trim();
    if (!trimmed || sending || !inspectedSession) return;
    setSending(true);
    try {
      const res = await window.agyDesktop.sessions.dispatchToSession({
        sourceSessionId: activeSessionId,
        targetSessionId: inspectedSession.id,
        message: trimmed,
        mode: dispatchMode,
        includeSourceContext: includeCurrentContext && Boolean(activeSessionId),
        notifyWhenIdle: notifyWhenIdle && Boolean(activeSessionId),
      });
      if (!res.ok) {
        showToast(res.error || "Dispatch failed", "error");
        return;
      }
      setDrawerDispatchText("");
      showToast(
        res.queued
          ? t("sessionsHubQueuedToast", { title: inspectedSession.title })
          : t("sessionsHubDispatchedToast", { title: inspectedSession.title }),
        "success",
      );
      schedulePreviewRefresh(inspectedSession.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSending(false);
    }
  };

  const handleCollectSummary = async (
    action: "preview" | "insert_record" | "synthesize_with_ai",
    sourceIds: string[],
    turnIdBySession?: Record<string, string>,
    promptContext?: string | null,
  ) => {
    if (summarizing || sourceIds.length === 0) return;
    setSummarizing(true);
    try {
      const res = await window.agyDesktop.sessions.collectRepliesSummary({
        targetSessionId: activeSessionId,
        sourceSessionIds: sourceIds,
        turnIdBySession,
        broadcastPrompt: promptContext ?? null,
        action,
      });
      if (!res.ok) {
        showToast(res.error || "Failed to collect replies summary", "error");
        return;
      }
      if (action === "preview") {
        await navigator.clipboard.writeText(res.digestMarkdown);
        showToast(t("sessionsHubSummarizeCopiedToast", { count: res.totalSessions }), "success");
      } else if (action === "insert_record") {
        await refreshActiveTranscript();
        showToast(t("sessionsHubSummarizeInsertedToast", { count: res.totalSessions }), "success");
      } else {
        await refreshActiveTranscript();
        showToast(t("sessionsHubSummarizeSentToast", { count: res.totalSessions }), "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSummarizing(false);
    }
  };

  const receiptSuccessItems = useMemo(
    () => (lastReceipt ?? []).filter((item) => item.ok),
    [lastReceipt],
  );
  const receiptRunningCount = useMemo(
    () => receiptSuccessItems.filter((item) => runningSessions[item.sessionId] === true).length,
    [receiptSuccessItems, runningSessions],
  );
  const receiptDoneCount = Math.max(0, receiptSuccessItems.length - receiptRunningCount);
  const receiptTurnIdMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of receiptSuccessItems) {
      if (!item.queued && item.turnId) map[item.sessionId] = item.turnId;
    }
    return map;
  }, [receiptSuccessItems]);

  // Slide-in Detail Drawer View (full-height, clean rendered Markdown transcript)
  if (inspectedSession) {
    const isRunning = runningSessions[inspectedSession.id] === true;
    const projName = inspectedSession.projectId
      ? projectNameById.get(inspectedSession.projectId)
      : null;

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
        {/* Drawer Header Bar */}
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
          <button
            type="button"
            onClick={() => setInspectedId(null)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t("sessionsHubBackToList")}</span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                insertComposerText(formatSessionContextUri(inspectedSession.id));
                showToast(
                  t("composerSessionRefPastedToast", { title: inspectedSession.title }),
                  "success",
                );
              }}
              title={t("sessionsHubQuoteToCurrent")}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--status-approval)] hover:bg-[var(--status-approval)]/25"
            >
              <Link2 className="h-3 w-3" />
              <span>{t("sessionsHubQuoteShort")}</span>
            </button>
            <button
              type="button"
              onClick={() => void copySessionContext(inspectedSession.id)}
              title={t("copySessionContextTooltip")}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ClipboardCopy className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void selectSession(inspectedSession.id)}
              title={t("sessionsHubOpenSession")}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void loadPreview(inspectedSession.id)}
              title={t("refresh")}
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingPreview ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* Session Meta Header */}
        <div className="shrink-0 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-sidebar)]/40 px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  isRunning
                    ? "animate-pulse bg-[var(--status-running)]"
                    : "bg-[var(--text-muted)]/50"
                }`}
              />
              <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                {inspectedSession.title}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void copySessionRef(inspectedSession.id)}
              title={t("copySessionRefTooltip")}
              className="shrink-0 font-mono text-[10px] text-[var(--text-muted)] hover:text-[var(--status-approval)]"
            >
              #{inspectedSession.id.slice(0, 8)}
            </button>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
            {projName && <span>{projName}</span>}
            {inspectedSession.modelId && <span>· {inspectedSession.modelId}</span>}
            {inspectedSession.worktreeBranch && (
              <span className="inline-flex items-center gap-0.5 font-mono">
                · <GitBranch className="h-2.5 w-2.5" />
                {inspectedSession.worktreeBranch}
              </span>
            )}
          </div>
        </div>

        {/* Full-Height Rendered Conversation Transcript */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
          {loadingPreview ? (
            <div className="flex items-center justify-center gap-1.5 py-8 text-xs text-[var(--text-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{t("loading")}</span>
            </div>
          ) : previewBlocks.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              {t("sessionsHubNoMessages")}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {previewBlocks.map((b) => {
                const rawText = typeof b.payload.text === "string" ? b.payload.text : "";
                const isUser = b.role === "user";

                // Render system wakeup messages cleanly inside the drawer as well
                if (isUser) {
                  const peerWake = parsePeerWakeupMessage(rawText);
                  if (peerWake) {
                    return (
                      <div
                        key={b.id}
                        className="flex items-center gap-1.5 rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-soft)] px-2.5 py-1.5 text-[11px] text-[var(--status-success)]"
                      >
                        <Radio className="h-3 w-3 shrink-0" />
                        <span className="truncate">
                          {peerWake.kind === "batch"
                            ? t("peerWakeupBatchSummary", { count: peerWake.entries.length })
                            : `${t("peerWakeupSingleSummary")} · ${peerWake.entries[0]?.title ?? ""}`}
                        </span>
                      </div>
                    );
                  }
                  const delWake = parseDelegatedWakeupMessage(rawText);
                  if (delWake) {
                    return (
                      <div
                        key={b.id}
                        className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]"
                      >
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
                        <span className="truncate">
                          {t("subagentWakeupSummary", { count: delWake.count })}
                        </span>
                      </div>
                    );
                  }
                }

                const cleaned = stripProtocolMarkers(rawText);
                const refs = isUser ? parseSessionContextRefs(cleaned) : [];
                const displayBody =
                  refs.length > 0 ? stripSessionContextRefTokens(cleaned) : cleaned;
                const clippedBody =
                  displayBody.length > 1200 ? `${displayBody.slice(0, 1200)}\n…` : displayBody;

                return (
                  <div
                    key={b.id}
                    className={`group relative rounded-xl border px-2.5 py-2 text-[12px] ${
                      isUser
                        ? "ml-4 border-[var(--border-subtle)] bg-[var(--ds-tile)]"
                        : "border-[var(--border-subtle)]/70 bg-[var(--bg-surface)]"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                      <span className="font-medium">{isUser ? "User" : "Assistant"}</span>
                      <button
                        type="button"
                        onClick={() => {
                          insertComposerText(formatSessionContextUri(inspectedSession.id, b.id));
                          showToast(
                            t("composerSessionRefPastedToast", { title: inspectedSession.title }),
                            "success",
                          );
                        }}
                        title={t("copyMessageSessionRefTooltip")}
                        className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-[var(--status-approval)] opacity-0 transition-opacity hover:bg-[var(--status-approval-soft)] group-hover:opacity-100"
                      >
                        <Link2 className="h-2.5 w-2.5" />
                        <span>{t("copyMessageSessionRef")}</span>
                      </button>
                    </div>
                    {refs.length > 0 && (
                      <div className="mb-1 flex flex-wrap gap-1">
                        {refs.map((r) => (
                          <span
                            key={`${r.sessionId}:${r.blockId ?? ""}`}
                            className="inline-flex items-center gap-0.5 rounded bg-[var(--status-approval-soft)] px-1.5 py-0.5 text-[10px] text-[var(--status-approval)]"
                          >
                            <Link2 className="h-2.5 w-2.5" />
                            <span className="max-w-[140px] truncate">
                              {sessions.find((s) => s.id === r.sessionId)?.title ??
                                r.sessionId.slice(0, 10)}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                    {isUser ? (
                      <div className="whitespace-pre-wrap break-words text-[var(--text-primary)]">
                        {clippedBody}
                      </div>
                    ) : (
                      <div className="text-[12px] leading-relaxed text-[var(--text-primary)]">
                        <MarkdownRenderer content={clippedBody} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Drawer Bottom Compact Single-Session Dispatch Bar */}
        <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5">
          <div className="flex items-end gap-1.5">
            <textarea
              rows={2}
              value={drawerDispatchText}
              onChange={(e) => setDrawerDispatchText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleSingleDrawerDispatch();
                }
              }}
              placeholder={t("sessionsHubDispatchPlaceholder")}
              className="min-w-0 flex-1 resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
            />
            <button
              type="button"
              disabled={sending || !drawerDispatchText.trim()}
              onClick={() => void handleSingleDrawerDispatch()}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10.5px]">
            {activeSessionId && (
              <>
                <button
                  type="button"
                  onClick={() => setIncludeCurrentContext((v) => !v)}
                  className={`rounded-md border px-1.5 py-0.5 transition-colors ${
                    includeCurrentContext
                      ? "border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] text-[var(--status-approval)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                  }`}
                >
                  {t("sessionsHubContextShort")}
                </button>
                <button
                  type="button"
                  onClick={() => setNotifyWhenIdle((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors ${
                    notifyWhenIdle
                      ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                  }`}
                >
                  <BellRing className="h-2.5 w-2.5" />
                  <span>{t("sessionsHubNotifyShort")}</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={cycleDispatchMode}
              className="ml-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {dispatchModeLabel}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Main T3-Code-Style Inbox View
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Compact Single-Row Toolbar */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("sessionsHubSearchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => setViewMode("tree")}
            title={t("sessionsHubTreeView")}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
              viewMode === "tree"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <ListTree className="h-3 w-3" />
            <span>{t("sessionsHubTreeView")}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("graph")}
            title={t("sessionsHubGraphView")}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
              viewMode === "graph"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Network className="h-3 w-3" />
            <span>{t("sessionsHubGraphView")}</span>
          </button>
        </div>

        <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => setScope("project")}
            className={`rounded px-1.5 py-0.5 transition-colors ${
              scope === "project"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t("sessionsHubScopeProject")}
          </button>
          <button
            type="button"
            onClick={() => setScope("all")}
            className={`rounded px-1.5 py-0.5 transition-colors ${
              scope === "all"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t("sessionsHubScopeAll")}
          </button>
        </div>

        {candidateSessions.length > 0 && (
          <button
            type="button"
            onClick={handleSelectAllVisible}
            title={t("sessionsHubSelectAll")}
            className={`shrink-0 rounded-md border p-1 transition-colors ${
              isBroadcastMode
                ? "border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] text-[var(--status-approval)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Main Body: Full-height Graph Canvas OR Scrollable Session Tree Inbox */}
      {viewMode === "graph" ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-2">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)]">
            <SessionForestGraph
              roots={sessionTreeRoots}
              runningSessions={runningSessions}
              activeSessionId={activeSessionId}
              pendingApprovalCountBySession={pendingApprovalCountBySession}
              onSelectSession={(sid) => void selectSession(sid)}
              onInspectSession={(sid) => {
                if (sid === activeSessionId) {
                  void selectSession(sid);
                } else {
                  setInspectedId(sid);
                }
              }}
              labels={{
                emptyText: t("sessionsHubEmpty"),
                openChat: t("sessionsHubOpenSession"),
                zoomIn: t("topologyZoomIn"),
                zoomOut: t("topologyZoomOut"),
                zoomReset: t("topologyZoomReset"),
              }}
            />
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {/* Compact Collapsible Last Broadcast Receipt Strip */}
          {lastReceipt && lastReceipt.length > 0 && (
            <div className="mb-2.5 overflow-hidden rounded-xl border border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] text-[11px]">
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                <button
                  type="button"
                  onClick={() => setReceiptExpanded((v) => !v)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <Radio className="h-3 w-3 shrink-0 text-[var(--status-approval)]" />
                  <span className="font-medium text-[var(--status-approval)]">
                    {t("sessionsHubBroadcastReceiptTitle")}
                  </span>
                  {receiptSuccessItems.length > 0 && (
                    <span className="truncate text-[10px] text-[var(--text-muted)]">
                      {t("sessionsHubSummarizeProgress", {
                        done: receiptDoneCount,
                        total: receiptSuccessItems.length,
                        running: receiptRunningCount,
                      })}
                    </span>
                  )}
                  {receiptExpanded ? (
                    <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLastReceipt(null);
                    setLastBroadcastPrompt(null);
                  }}
                  className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>

              {receiptExpanded && (
                <div className="border-t border-[var(--status-approval-border)] px-2.5 py-2">
                  <div className="flex flex-col gap-1">
                    {lastReceipt.map((item) => {
                      const isNowRunning = runningSessions[item.sessionId] === true;
                      return (
                        <button
                          key={item.sessionId}
                          type="button"
                          onClick={() => setInspectedId(item.sessionId)}
                          className="flex items-center justify-between gap-2 rounded-md bg-[var(--bg-surface)]/80 px-2 py-1 text-left hover:bg-[var(--bg-hover)]"
                        >
                          <span className="truncate font-medium text-[var(--text-primary)]">
                            {item.title ?? item.sessionId.slice(0, 12)}
                          </span>
                          {item.ok ? (
                            isNowRunning ? (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--status-running)]">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                <span>{t("sessionsHubRunning")}</span>
                              </span>
                            ) : item.queued && !seenRunningReceiptIds[item.sessionId] ? (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--status-warning)]">
                                <Clock className="h-3 w-3" />
                                <span>{t("sessionsHubBroadcastStatusQueued")}</span>
                              </span>
                            ) : (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--status-success)]">
                                <CheckCircle2 className="h-3 w-3" />
                                <span>{t("sessionsHubBroadcastStatusSent")}</span>
                              </span>
                            )
                          ) : (
                            <span
                              title={item.error}
                              className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--status-error)]"
                            >
                              <XCircle className="h-3 w-3" />
                              <span className="max-w-[110px] truncate">
                                {item.error || t("sessionsHubBroadcastStatusFailed")}
                              </span>
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {receiptSuccessItems.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--status-approval-border)] pt-2">
                      <button
                        type="button"
                        disabled={summarizing || !activeSessionId}
                        title={t("sessionsHubSummarizeAiTooltip")}
                        onClick={() =>
                          void handleCollectSummary(
                            "synthesize_with_ai",
                            receiptSuccessItems.map((i) => i.sessionId),
                            receiptTurnIdMap,
                            lastBroadcastPrompt,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--status-approval)] px-2 py-1 text-[10.5px] font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-40"
                      >
                        {summarizing ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3" />
                        )}
                        <span>{t("sessionsHubSummarizeAiBtn")}</span>
                      </button>
                      <button
                        type="button"
                        disabled={summarizing || !activeSessionId}
                        title={t("sessionsHubSummarizeRecordTooltip")}
                        onClick={() =>
                          void handleCollectSummary(
                            "insert_record",
                            receiptSuccessItems.map((i) => i.sessionId),
                            receiptTurnIdMap,
                            lastBroadcastPrompt,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                      >
                        <FileText className="h-3 w-3" />
                        <span>{t("sessionsHubSummarizeRecordBtn")}</span>
                      </button>
                      <button
                        type="button"
                        disabled={summarizing}
                        onClick={() =>
                          void handleCollectSummary(
                            "preview",
                            receiptSuccessItems.map((i) => i.sessionId),
                            receiptTurnIdMap,
                            lastBroadcastPrompt,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                      >
                        <ClipboardCopy className="h-3 w-3" />
                        <span>{t("sessionsHubSummarizeCopyBtn")}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Session Tree View */}
          {sessionTreeRoots.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              {t("sessionsHubEmpty")}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {(() => {
                const renderTreeNode = (node: SessionTreeNode) => {
                  const sess = node.session;
                  const isSelf = sess.id === activeSessionId;
                  const isChecked = !isSelf && checkedSet.has(sess.id);
                  const isRunning =
                    runningSessions[sess.id] === true || sess.workerStatus === "running";
                  const projName = sess.projectId ? projectNameById.get(sess.projectId) : null;
                  const hasChildren = node.children.length > 0;
                  const isCollapsed =
                    !query.trim() &&
                    !activeAncestors.has(sess.id) &&
                    node.runningDescendantCount === 0 &&
                    Boolean(collapsedTreeIds[sess.id]);

                  return (
                    <div key={sess.id} className="flex flex-col">
                      <div
                        className={`group flex w-full items-center gap-1.5 rounded-xl border px-2 py-1.5 transition-colors ${
                          isSelf
                            ? "border-[var(--border-subtle)] bg-[var(--bg-surface)]/80"
                            : isChecked
                              ? "border-[var(--status-approval-border)] bg-[var(--status-approval-soft)]"
                              : "border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {hasChildren ? (
                          <button
                            type="button"
                            aria-expanded={!isCollapsed}
                            aria-label={
                              isCollapsed
                                ? t("subagentExpandChildren", { count: node.descendantCount })
                                : t("subagentCollapseChildren")
                            }
                            onClick={() =>
                              setCollapsedTreeIds((prev) => ({
                                ...prev,
                                [sess.id]: !isCollapsed,
                              }))
                            }
                            title={
                              isCollapsed
                                ? t("subagentExpandChildren", { count: node.descendantCount })
                                : t("subagentCollapseChildren")
                            }
                            className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>
                        ) : (
                          <span className="w-4 shrink-0" aria-hidden="true" />
                        )}

                        {!isSelf ? (
                          <input
                            type="checkbox"
                            checked={isChecked}
                            aria-label={sess.title}
                            onChange={() => toggleChecked(sess.id)}
                            className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-indigo-500"
                          />
                        ) : (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-running)]/70"
                            aria-hidden="true"
                          />
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            isSelf ? void selectSession(sess.id) : setInspectedId(sess.id)
                          }
                          title={t("sessionsHubClickToInspectHint")}
                          className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                isRunning
                                  ? "animate-pulse bg-[var(--status-running)]"
                                  : sess.workerStatus === "completed"
                                    ? "bg-[var(--status-success)]"
                                    : sess.workerStatus === "failed"
                                      ? "bg-[var(--status-error)]"
                                      : "bg-[var(--text-muted)]/50"
                              }`}
                            />
                            <span className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                              {sess.title}
                            </span>
                            {hasChildren && (
                              <span
                                className={`shrink-0 rounded px-1 py-px font-mono text-[9.5px] ${
                                  node.runningDescendantCount > 0
                                    ? "bg-[var(--status-running)]/12 font-medium text-[var(--status-running)]"
                                    : "bg-[var(--ds-tile)] text-[var(--text-muted)]"
                                }`}
                              >
                                {node.runningDescendantCount > 0
                                  ? `${node.runningDescendantCount}/${node.descendantCount}`
                                  : node.descendantCount}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 truncate pl-3 text-[10.5px] text-[var(--text-muted)]">
                            {isRunning ? (
                              <span className="font-medium text-[var(--status-running)]">
                                {t("sessionsHubRunning")}
                              </span>
                            ) : (
                              <span>{formatRelativeShort(sess.updatedAt)}</span>
                            )}
                            {sess.workerRole && (
                              <span className="max-w-[110px] truncate rounded bg-[var(--ds-tile)] px-1 py-px text-[9.5px] text-[var(--text-secondary)]">
                                {sess.workerRole}
                              </span>
                            )}
                            {sess.modelId && <span className="truncate">· {sess.modelId}</span>}
                            {scope === "all" && projName && (
                              <span className="truncate">· {projName}</span>
                            )}
                            {sess.worktreeBranch && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 font-mono">
                                · <GitBranch className="h-2.5 w-2.5" />
                                {sess.worktreeBranch}
                              </span>
                            )}
                          </div>
                        </button>

                        {/* Hover Quick Actions — Zero Clutter at Rest */}
                        {!isSelf && (
                          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() => {
                                insertComposerText(formatSessionContextUri(sess.id));
                                showToast(
                                  t("composerSessionRefPastedToast", { title: sess.title }),
                                  "success",
                                );
                              }}
                              title={t("sessionsHubQuoteToCurrent")}
                              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--status-approval)] hover:bg-[var(--status-approval-soft)]"
                            >
                              <Link2 className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void copySessionContext(sess.id)}
                              title={t("copySessionContextTooltip")}
                              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            >
                              <ClipboardCopy className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void selectSession(sess.id)}
                              title={t("sessionsHubOpenSession")}
                              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>

                      {hasChildren && !isCollapsed && (
                        <div className="mt-0.5 ml-4 flex flex-col gap-0.5 border-l border-[var(--border-subtle)]/80 pl-2">
                          {node.children.map((child) => renderTreeNode(child))}
                        </div>
                      )}
                    </div>
                  );
                };

                return sessionTreeRoots.map((root) => renderTreeNode(root));
              })()}
            </div>
          )}
        </div>
      )}

      {/* Floating Broadcast Command Dock — Appears Cleanly Only When 1+ Sessions Checked */}
      {isBroadcastMode && (
        <div className="shrink-0 p-2 pt-0">
          <div className="rounded-xl border border-[var(--status-approval-border)] bg-[var(--bg-sidebar)] p-2.5 shadow-lg">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-[var(--status-approval)]">
                <Radio className="h-3 w-3 shrink-0" />
                <span>{t("sessionsHubSelectedCount", { count: liveCheckedSessions.length })}</span>
              </span>
              <div className="flex items-center gap-1">
                {liveCheckedSessions.length >= 2 && (
                  <button
                    type="button"
                    disabled={summarizing || !activeSessionId}
                    title={t("sessionsHubSummarizeAiTooltip")}
                    onClick={() =>
                      void handleCollectSummary(
                        "synthesize_with_ai",
                        liveCheckedSessions.map((s) => s.id),
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)] hover:bg-[var(--status-warning)]/20 disabled:opacity-40"
                  >
                    <Sparkles className="h-2.5 w-2.5" />
                    <span>{t("sessionsHubSummarizeAiBtn")}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCheckedIds([])}
                  className="rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {t("sessionsHubClearSelection")}
                </button>
              </div>
            </div>

            <div className="flex items-end gap-1.5">
              <textarea
                rows={2}
                value={dispatchText}
                onChange={(e) => setDispatchText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    void handleBroadcastDispatch();
                  }
                }}
                placeholder={t("sessionsHubBroadcastPlaceholder")}
                className="min-w-0 flex-1 resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--status-approval-border)]"
              />
              <button
                type="button"
                disabled={sending || !dispatchText.trim()}
                onClick={() => void handleBroadcastDispatch()}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[var(--status-approval)] px-2.5 text-[11.5px] font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Radio className="h-3.5 w-3.5" />
                )}
                <span>{t("sessionsHubBroadcastSend", { count: liveCheckedSessions.length })}</span>
              </button>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px]">
              {activeSessionId && (
                <>
                  <button
                    type="button"
                    onClick={() => setIncludeCurrentContext((v) => !v)}
                    className={`rounded-md border px-1.5 py-0.5 transition-colors ${
                      includeCurrentContext
                        ? "border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] text-[var(--status-approval)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                    }`}
                  >
                    {t("sessionsHubContextShort")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotifyWhenIdle((v) => !v)}
                    className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 transition-colors ${
                      notifyWhenIdle
                        ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                    }`}
                  >
                    <BellRing className="h-2.5 w-2.5" />
                    <span>{t("sessionsHubNotifyShort")}</span>
                  </button>
                  {notifyWhenIdle && liveCheckedSessions.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setNotifyMode((m) => (m === "all" ? "each" : "all"))}
                      className="rounded-md border border-[var(--status-success-border)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--status-success)] hover:bg-[var(--status-success-soft)]"
                    >
                      {notifyMode === "all"
                        ? t("sessionsHubNotifyAllShort")
                        : t("sessionsHubNotifyEachShort")}
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={cycleDispatchMode}
                className="ml-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {dispatchModeLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
