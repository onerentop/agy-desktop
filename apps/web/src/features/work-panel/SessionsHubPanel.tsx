import type { Session, TranscriptBlock } from "@agy-desktop/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  buildSessionTree,
  collectAncestorIds,
  filterSessionTree,
  type SessionTreeNode,
} from "../../lib/sessionTreeUtils.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { SessionForestGraph } from "../subagents/index.ts";
import { BroadcastCommandDock } from "./sessions-hub/BroadcastCommandDock.tsx";
import { BroadcastReceiptStrip } from "./sessions-hub/BroadcastReceiptStrip.tsx";
import { SessionDetailDrawer } from "./sessions-hub/SessionDetailDrawer.tsx";
import { SessionsHubToolbar } from "./sessions-hub/SessionsHubToolbar.tsx";
import { SessionTreeList } from "./sessions-hub/SessionTreeList.tsx";
import {
  type BroadcastReceiptItem,
  DISPATCH_MODES,
  type DispatchMode,
  type SessionsHubScope,
  type SessionsHubViewMode,
  type SummaryAction,
} from "./sessions-hub/sessionsHubTypes.ts";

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

  const [scope, setScope] = useState<SessionsHubScope>("project");
  const [viewMode, setViewMode] = useState<SessionsHubViewMode>("tree");
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [previewBlocks, setPreviewBlocks] = useState<TranscriptBlock[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [dispatchText, setDispatchText] = useState("");
  const [drawerDispatchText, setDrawerDispatchText] = useState("");
  const [dispatchMode, setDispatchMode] = useState<DispatchMode>("auto");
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
    action: SummaryAction,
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
      ? (projectNameById.get(inspectedSession.projectId) ?? null)
      : null;

    return (
      <SessionDetailDrawer
        inspectedSession={inspectedSession}
        sessions={sessions}
        activeSessionId={activeSessionId}
        isRunning={isRunning}
        projName={projName}
        loadingPreview={loadingPreview}
        previewBlocks={previewBlocks}
        drawerDispatchText={drawerDispatchText}
        sending={sending}
        includeCurrentContext={includeCurrentContext}
        notifyWhenIdle={notifyWhenIdle}
        dispatchModeLabel={dispatchModeLabel}
        onBack={() => setInspectedId(null)}
        onQuoteSession={(uri) => {
          insertComposerText(uri);
          showToast(
            t("composerSessionRefPastedToast", { title: inspectedSession.title }),
            "success",
          );
        }}
        onQuoteMessage={(uri) => {
          insertComposerText(uri);
          showToast(
            t("composerSessionRefPastedToast", { title: inspectedSession.title }),
            "success",
          );
        }}
        onCopySessionContext={() => void copySessionContext(inspectedSession.id)}
        onCopySessionRef={() => void copySessionRef(inspectedSession.id)}
        onOpenSession={() => void selectSession(inspectedSession.id)}
        onRefreshPreview={() => void loadPreview(inspectedSession.id)}
        onChangeDrawerDispatchText={setDrawerDispatchText}
        onSingleDrawerDispatch={() => void handleSingleDrawerDispatch()}
        onToggleIncludeContext={() => setIncludeCurrentContext((v) => !v)}
        onToggleNotifyWhenIdle={() => setNotifyWhenIdle((v) => !v)}
        onCycleDispatchMode={cycleDispatchMode}
      />
    );
  }

  // Main T3-Code-Style Inbox View
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <SessionsHubToolbar
        query={query}
        viewMode={viewMode}
        scope={scope}
        hasCandidates={candidateSessions.length > 0}
        isBroadcastMode={isBroadcastMode}
        onChangeQuery={setQuery}
        onChangeViewMode={setViewMode}
        onChangeScope={setScope}
        onSelectAllVisible={handleSelectAllVisible}
      />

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
          {lastReceipt && lastReceipt.length > 0 && (
            <BroadcastReceiptStrip
              lastReceipt={lastReceipt}
              receiptSuccessItems={receiptSuccessItems}
              receiptRunningCount={receiptRunningCount}
              receiptDoneCount={receiptDoneCount}
              receiptTurnIdMap={receiptTurnIdMap}
              lastBroadcastPrompt={lastBroadcastPrompt}
              receiptExpanded={receiptExpanded}
              runningSessions={runningSessions}
              seenRunningReceiptIds={seenRunningReceiptIds}
              summarizing={summarizing}
              activeSessionId={activeSessionId}
              onToggleExpanded={() => setReceiptExpanded((v) => !v)}
              onDismiss={() => {
                setLastReceipt(null);
                setLastBroadcastPrompt(null);
              }}
              onInspectSession={setInspectedId}
              onCollectSummary={(action, sourceIds, turnIdBySession, promptContext) =>
                void handleCollectSummary(action, sourceIds, turnIdBySession, promptContext)
              }
            />
          )}

          <SessionTreeList
            roots={sessionTreeRoots}
            activeSessionId={activeSessionId}
            checkedSet={checkedSet}
            runningSessions={runningSessions}
            projectNameById={projectNameById}
            query={query}
            scope={scope}
            activeAncestors={activeAncestors}
            collapsedTreeIds={collapsedTreeIds}
            onToggleCollapse={(sessionId, nextCollapsed) =>
              setCollapsedTreeIds((prev) => ({
                ...prev,
                [sessionId]: nextCollapsed,
              }))
            }
            onToggleChecked={toggleChecked}
            onSelectSession={(sid) => void selectSession(sid)}
            onInspectSession={setInspectedId}
            onQuoteSession={(_sid, title, uri) => {
              insertComposerText(uri);
              showToast(t("composerSessionRefPastedToast", { title }), "success");
            }}
            onCopySessionContext={(sid) => void copySessionContext(sid)}
          />
        </div>
      )}

      {/* Floating Broadcast Command Dock — Appears Cleanly Only When 1+ Sessions Checked */}
      {isBroadcastMode && (
        <BroadcastCommandDock
          liveCheckedSessions={liveCheckedSessions}
          activeSessionId={activeSessionId}
          dispatchText={dispatchText}
          sending={sending}
          summarizing={summarizing}
          includeCurrentContext={includeCurrentContext}
          notifyWhenIdle={notifyWhenIdle}
          notifyMode={notifyMode}
          dispatchModeLabel={dispatchModeLabel}
          onChangeDispatchText={setDispatchText}
          onClearSelection={() => setCheckedIds([])}
          onBroadcastDispatch={() => void handleBroadcastDispatch()}
          onSummarizeChecked={() =>
            void handleCollectSummary(
              "synthesize_with_ai",
              liveCheckedSessions.map((s) => s.id),
            )
          }
          onToggleIncludeContext={() => setIncludeCurrentContext((v) => !v)}
          onToggleNotifyWhenIdle={() => setNotifyWhenIdle((v) => !v)}
          onToggleNotifyMode={() => setNotifyMode((m) => (m === "all" ? "each" : "all"))}
          onCycleDispatchMode={cycleDispatchMode}
        />
      )}
    </div>
  );
}
