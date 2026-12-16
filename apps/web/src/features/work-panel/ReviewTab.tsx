import type { ReviewSnapshot, Session, Turn, WorkingTreeDiffEntry } from "@agy-desktop/shared";
import { MessageSquarePlus, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import {
  buildSingleHunkPatch,
  countDiffStats,
  type DiffViewMode,
  formatHunkRevertPrompt,
  loadDiffViewMode,
  loadIgnoreWhitespace,
  type ParsedDiffHunk,
  saveDiffViewMode,
  saveIgnoreWhitespace,
} from "./diffReviewUtils.ts";
import {
  GitBranchSwitcherBar,
  GitCommitHistoryView,
  GitDeliveryView,
  IssueTrackerView,
} from "./GitDeliveryPanel.tsx";
import { DiffDetailPane } from "./review/DiffDetailPane.tsx";
import {
  type DiffInlineComment,
  formatDiffCommentsPrompt,
  groupDiffCommentsByLine,
  type NewDiffInlineComment,
} from "./review/diffInlineComments.ts";
import { ReviewFileList } from "./review/ReviewFileList.tsx";
import { ReviewPrimaryTabs, ReviewSubToolbar } from "./review/ReviewToolbar.tsx";
import type {
  DiffLinesSummary,
  GroupedTurnSnapshots,
  HunkFoldCommand,
  ReviewPanelTab,
  ReviewSubMode,
} from "./review/reviewUtils.tsx";

const EMPTY_DIFF_COMMENTS: DiffInlineComment[] = [];

/**
 * T3-Code-inspired Minimal Industrial Review Tab:
 * - Single-row toolbar (Turns/Working segmented pill + Unified/Split switch + Refresh)
 * - Inbox-style changed files list with +/- stat badges, status dots, checkboxes & hover quick actions
 * - Full-height slide-in Diff Detail Drawer on narrow panes, seamless Master-Detail split on wide/maximized panes
 * - Floating Commit Dock that surfaces cleanly only when working changes are available
 */
export function ReviewTab({
  session,
  projectPath,
  mainProjectPath,
}: {
  session: Session | null;
  projectPath: string | null;
  mainProjectPath: string | null;
}) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const sessionId = session?.id ?? null;
  const turns = useAppStore((s) => s.turns);
  const worktreeStatusBySession = useAppStore((s) => s.worktreeStatusBySession);
  const refreshWorktreeStatus = useAppStore((s) => s.refreshWorktreeStatus);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const selectSession = useAppStore((s) => s.selectSession);
  const openWorktreeMergeModal = useAppStore((s) => s.openWorktreeMergeModal);
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const showToast = useAppStore((s) => s.showToast);

  const [panelTab, setPanelTab] = useState<ReviewPanelTab>("diff");
  const [subMode, setSubMode] = useState<ReviewSubMode>("turns");
  const [diffViewMode, setDiffViewMode] = useState<DiffViewMode>(loadDiffViewMode);
  const [ignoreWhitespace, setIgnoreWhitespace] = useState<boolean>(loadIgnoreWhitespace);
  const [foldCommand, setFoldCommand] = useState<HunkFoldCommand | null>(null);
  const [diffSummary, setDiffSummary] = useState<DiffLinesSummary>({
    hunkCount: 0,
    collapsedCount: 0,
    hiddenWhitespaceLines: 0,
  });
  const [snapshots, setSnapshots] = useState<ReviewSnapshot[]>([]);
  const [workingDiffs, setWorkingDiffs] = useState<WorkingTreeDiffEntry[]>([]);
  const [isGitRepo, setIsGitRepo] = useState<boolean>(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedPaths, setCheckedPaths] = useState<Record<string, boolean>>({});
  const [commitMsg, setCommitMsg] = useState("");
  const [inlineCommentsBySession, setInlineCommentsBySession] = useState<
    Record<string, DiffInlineComment[]>
  >({});
  const [confirmClearComments, setConfirmClearComments] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [isWidePane, setIsWidePane] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);
  const activeRelPathRef = useRef<string | null>(null);

  const handleDiffViewModeChange = useCallback((mode: DiffViewMode) => {
    setDiffViewMode(mode);
    saveDiffViewMode(mode);
  }, []);

  const handleToggleIgnoreWhitespace = useCallback(() => {
    setIgnoreWhitespace((prev) => {
      const next = !prev;
      saveIgnoreWhitespace(next);
      return next;
    });
  }, []);

  const handleDiffSummaryChange = useCallback((summary: DiffLinesSummary) => {
    setDiffSummary((prev) =>
      prev.hunkCount === summary.hunkCount &&
      prev.collapsedCount === summary.collapsedCount &&
      prev.hiddenWhitespaceLines === summary.hiddenWhitespaceLines
        ? prev
        : summary,
    );
  }, []);

  const allHunksCollapsed =
    diffSummary.hunkCount > 0 && diffSummary.collapsedCount >= diffSummary.hunkCount;

  const handleToggleFoldAllHunks = useCallback(() => {
    setFoldCommand((prev) => ({
      action: allHunksCollapsed ? "expand" : "collapse",
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }, [allHunksCollapsed]);

  // Detect wide/maximized pane for automatic Master-Detail layout vs narrow Drawer navigation
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateWidth = (width: number) => {
      setIsWidePane(width >= 720);
    };
    updateWidth(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) updateWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const commentBucketKey = sessionId ?? "__draft__";
  const inlineComments = inlineCommentsBySession[commentBucketKey] ?? EMPTY_DIFF_COMMENTS;

  const commentsByLine = useMemo(() => groupDiffCommentsByLine(inlineComments), [inlineComments]);

  useEffect(() => {
    if (sessionId !== undefined) {
      setConfirmCleanup(false);
      setConfirmClearComments(false);
      setSelectedId(null);
      setCommitMsg("");
    }
  }, [sessionId]);

  const handleClearInlineComments = useCallback(() => {
    setInlineCommentsBySession((prev) => {
      if (!(commentBucketKey in prev)) return prev;
      const next = { ...prev };
      delete next[commentBucketKey];
      return next;
    });
    setConfirmClearComments(false);
  }, [commentBucketKey]);

  const handleAddInlineComment = useCallback(
    (item: NewDiffInlineComment) => {
      const now = Date.now();
      setInlineCommentsBySession((prev) => {
        const current = prev[commentBucketKey] ?? EMPTY_DIFF_COMMENTS;
        const nextItem: DiffInlineComment = {
          ...item,
          id: `dc-${now}-${current.length}-${Math.random().toString(36).slice(2, 6)}`,
          createdAt: now,
        };
        return {
          ...prev,
          [commentBucketKey]: [...current, nextItem],
        };
      });
    },
    [commentBucketKey],
  );

  const handleRemoveInlineComment = useCallback(
    (id: string) => {
      setInlineCommentsBySession((prev) => {
        const current = prev[commentBucketKey];
        if (!current) return prev;
        const filtered = current.filter((c) => c.id !== id);
        if (filtered.length === 0) {
          const next = { ...prev };
          delete next[commentBucketKey];
          return next;
        }
        return {
          ...prev,
          [commentBucketKey]: filtered,
        };
      });
    },
    [commentBucketKey],
  );

  const handleDispatchInlineReview = async (sendImmediately: boolean) => {
    const prompt = formatDiffCommentsPrompt(inlineComments);
    if (!prompt) return;
    if (sendImmediately && sessionId) {
      try {
        await window.agyDesktop.agent.sendPrompt({ sessionId, text: prompt });
        handleClearInlineComments();
        showToast(t("diffReviewSentToast"), "success");
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } else {
      insertComposerText(prompt);
      handleClearInlineComments();
      showToast(t("diffReviewInsertedToast"), "info");
    }
  };

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (!projectPath) {
      setIsGitRepo(false);
      setSnapshots([]);
      setWorkingDiffs([]);
      return;
    }
    setRefreshing(true);
    try {
      const [st, snaps, wt] = await Promise.all([
        window.agyDesktop.review.status(projectPath).catch(() => ({
          isGitRepo: false,
          branch: null,
          dirtyCount: 0,
        })),
        sessionId
          ? window.agyDesktop.review.listTurnSnapshots(sessionId).catch(() => [])
          : Promise.resolve([]),
        window.agyDesktop.review.workingTreeDiff(projectPath).catch(() => []),
      ]);
      if (seq !== loadSeqRef.current) return;
      setIsGitRepo(st.isGitRepo);
      setSnapshots(snaps);
      setWorkingDiffs(wt);
      useAppStore.setState({ reviewStatus: st });
      setCheckedPaths((prev) => {
        const next: Record<string, boolean> = {};
        for (const entry of wt) {
          next[entry.relPath] = prev[entry.relPath] ?? true;
        }
        return next;
      });
      if (snaps.length === 0 && wt.length > 0) {
        setSubMode("working");
      }
    } finally {
      if (seq === loadSeqRef.current) setRefreshing(false);
    }
  }, [projectPath, sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRevertHunk = useCallback(
    async (relPath: string, hunk: ParsedDiffHunk) => {
      if (projectPath && isGitRepo) {
        const patch = buildSingleHunkPatch(relPath, hunk);
        try {
          const res = await window.agyDesktop.review.revertHunk({
            projectPath,
            relPath,
            patch,
          });
          if (res.ok) {
            showToast(t("diffHunkRevertedToast", { path: relPath }), "success");
            await load();
            return;
          }
          const prompt = formatHunkRevertPrompt(relPath, hunk);
          insertComposerText(prompt);
          showToast(
            t("diffHunkRevertConflictToast", { error: res.error || "patch conflict" }),
            "info",
          );
          return;
        } catch (err) {
          const prompt = formatHunkRevertPrompt(relPath, hunk);
          insertComposerText(prompt);
          showToast(
            t("diffHunkRevertConflictToast", {
              error: err instanceof Error ? err.message : String(err),
            }),
            "info",
          );
          return;
        }
      }
      const prompt = formatHunkRevertPrompt(relPath, hunk);
      insertComposerText(prompt);
      showToast(t("diffHunkRevertInsertedToast"), "info");
    },
    [insertComposerText, isGitRepo, load, projectPath, showToast, t],
  );

  const handleRevertActiveHunk = useCallback(
    (hunk: ParsedDiffHunk) => {
      const relPath = activeRelPathRef.current;
      if (!relPath) return;
      void handleRevertHunk(relPath, hunk);
    },
    [handleRevertHunk],
  );

  const turnById = useMemo(() => {
    const map = new Map<string, Turn>();
    for (const tr of turns) map.set(tr.id, tr);
    return map;
  }, [turns]);

  const groupedTurns = useMemo<GroupedTurnSnapshots[]>(() => {
    const map = new Map<string, GroupedTurnSnapshots>();
    for (const snap of snapshots) {
      const stats = countDiffStats(snap.diffHunks.join("\n"));
      const existing = map.get(snap.turnId);
      if (existing) {
        existing.items.push(snap);
        existing.add += stats.add;
        existing.del += stats.del;
      } else {
        const turnInfo = turnById.get(snap.turnId);
        map.set(snap.turnId, {
          turnId: snap.turnId,
          seq: turnInfo?.seq ?? 0,
          createdAt: snap.createdAt,
          items: [snap],
          add: stats.add,
          del: stats.del,
        });
      }
    }
    return [...map.values()].sort((a, b) => b.createdAt - a.createdAt);
  }, [snapshots, turnById]);

  const commentCountByPath = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of inlineComments) {
      map[c.filePath] = (map[c.filePath] ?? 0) + 1;
    }
    return map;
  }, [inlineComments]);

  const workingStatsByPath = useMemo(() => {
    const map: Record<string, { add: number; del: number }> = {};
    for (const entry of workingDiffs) {
      map[entry.relPath] = countDiffStats(entry.diff);
    }
    return map;
  }, [workingDiffs]);

  const totalWorkingStats = useMemo(() => {
    let add = 0;
    let del = 0;
    for (const entry of workingDiffs) {
      const s = workingStatsByPath[entry.relPath];
      if (s) {
        add += s.add;
        del += s.del;
      }
    }
    return { add, del };
  }, [workingDiffs, workingStatsByPath]);

  const navigableIds = useMemo<string[]>(() => {
    if (subMode === "working") {
      return workingDiffs.map((w) => w.relPath);
    }
    const ids: string[] = [];
    for (const group of groupedTurns) {
      for (const snap of group.items) {
        ids.push(snap.id);
      }
    }
    return ids;
  }, [groupedTurns, subMode, workingDiffs]);

  if (!projectPath || !isGitRepo) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-xs text-[var(--text-secondary)]">
        {!projectPath ? t("noWorkspaceTemp") : t("notGitRepo")}
      </div>
    );
  }

  const handleRollbackSnapshot = async (snap: ReviewSnapshot) => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.review.rollbackSnapshot(projectPath, snap.id);
      if (res.conflict) {
        showToast(res.reason ?? t("conflictDetected"), "error");
      } else if (res.ok) {
        showToast(t("rolledBackPath", { path: snap.relPath }), "success");
        await load();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRollbackTurn = async (turnId: string) => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.review.rollbackTurn(projectPath, turnId);
      if (res.conflict) {
        showToast(res.reason ?? t("conflictDetected"), "error");
      } else if (res.ok) {
        showToast(t("rolledBackTurnMsg", { count: res.rolledBackPaths.length }), "success");
        await load();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleForkTurn = async (
    turnId: string,
    createWorktree: boolean,
    snapshotTarget: "pre_turn" | "post_turn" = "post_turn",
  ) => {
    if (!sessionId) return;
    setBusy(true);
    try {
      const res = await window.agyDesktop.sessions.forkAtTurn({
        sessionId,
        turnId,
        createWorktree,
        snapshotTarget,
      });
      await refreshProjectsAndSessions();
      if (res.rewoundPrompt) {
        useAppStore.getState().setSessionDraft(res.session.id, { text: res.rewoundPrompt });
      }
      await selectSession(res.session.id);
      if (res.warning) {
        showToast(res.warning, "info");
      } else {
        showToast(
          snapshotTarget === "pre_turn"
            ? res.worktreeApplied
              ? "已时光回拨至本轮前（独立 Worktree 代码树已还原，原提问已回填输入框）"
              : "已时光回拨分叉至本轮前（原提问已回填输入框）"
            : createWorktree
              ? res.worktreeApplied
                ? "已从检查点分叉并创建隔离 Worktree（已还原当时代码树）"
                : "已从检查点分叉并创建隔离 Worktree"
              : "已从检查点分叉新会话",
          "success",
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const selectedWorkingPaths = workingDiffs
    .filter((w) => checkedPaths[w.relPath])
    .map((w) => w.relPath);
  const allChecked = workingDiffs.length > 0 && selectedWorkingPaths.length === workingDiffs.length;

  const handleCommit = async () => {
    if (!commitMsg.trim()) return;
    setBusy(true);
    try {
      const relPaths =
        subMode === "working" && selectedWorkingPaths.length > 0 && !allChecked
          ? selectedWorkingPaths
          : undefined;
      const res = await window.agyDesktop.review.commit(projectPath, commitMsg.trim(), relPaths);
      if (res.ok) {
        setCommitMsg("");
        showToast(t("committedHash", { hash: res.commitHash ?? "HEAD" }), "success");
        await load();
      } else {
        showToast(res.error ?? t("commitFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  // Explicit selection in narrow mode (opens drawer); falls back to first item in wide Master-Detail mode
  const explicitSnap = selectedId ? (snapshots.find((s) => s.id === selectedId) ?? null) : null;
  const explicitWorking = selectedId
    ? (workingDiffs.find((w) => w.relPath === selectedId) ?? null)
    : null;

  const activeSnap =
    subMode === "turns" ? (explicitSnap ?? (isWidePane ? (snapshots[0] ?? null) : null)) : null;
  const activeWorking =
    subMode === "working"
      ? (explicitWorking ?? (isWidePane ? (workingDiffs[0] ?? null) : null))
      : null;

  activeRelPathRef.current = activeSnap?.relPath ?? activeWorking?.relPath ?? null;

  const isDrawerOpen = !isWidePane && Boolean(activeSnap || activeWorking);

  const isWorktreeSession = Boolean(
    session?.worktreePath &&
      session.worktreeBranch &&
      session.worktreeBaseBranch &&
      mainProjectPath,
  );
  const wtStatus = session ? worktreeStatusBySession[session.id] : undefined;

  const handleSyncWorktree = async () => {
    if (!session?.worktreePath || !session.worktreeBaseBranch || !mainProjectPath) return;
    setBusy(true);
    try {
      const res = await window.agyDesktop.worktree.sync(
        mainProjectPath,
        session.worktreePath,
        session.worktreeBaseBranch,
      );
      await refreshWorktreeStatus(session.id);
      await load();
      if (res.ok) {
        showToast(t("wtSyncedSuccess"), "success");
      } else {
        showToast(res.conflicted ? t("wtSyncConflict") : res.message, "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCleanupWorktree = async () => {
    if (!session?.worktreePath || !session.worktreeBranch || !mainProjectPath) return;
    if (!confirmCleanup) {
      setConfirmCleanup(true);
      return;
    }
    setBusy(true);
    try {
      await window.agyDesktop.worktree.cleanup({
        projectPath: mainProjectPath,
        worktreePath: session.worktreePath,
        branch: session.worktreeBranch,
        sessionId: session.id,
        force: true,
      });
      setConfirmCleanup(false);
      await refreshProjectsAndSessions();
      await refreshWorktreeStatus(session.id);
      showToast(t("wtCleanedSuccess"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  // Show floating commit dock only when there are working tree changes (and in working mode, at least 1 checked or commitMsg typed)
  const showFloatingCommitDock =
    workingDiffs.length > 0 &&
    (subMode === "working" ? selectedWorkingPaths.length > 0 || commitMsg.trim().length > 0 : true);

  const diffDetailPaneProps = {
    subMode,
    activeSnap,
    activeWorking,
    navigableIds,
    onSelectId: setSelectedId,
    isWidePane,
    isZh,
    busy,
    sessionId,
    diffViewMode,
    onChangeDiffViewMode: handleDiffViewModeChange,
    ignoreWhitespace,
    onToggleIgnoreWhitespace: handleToggleIgnoreWhitespace,
    foldCommand,
    diffSummary,
    allHunksCollapsed,
    onToggleFoldAllHunks: handleToggleFoldAllHunks,
    onSummaryChange: handleDiffSummaryChange,
    inlineComments,
    commentsByLine,
    onAddLineComment: handleAddInlineComment,
    onRemoveLineComment: handleRemoveInlineComment,
    onClearInlineComments: handleClearInlineComments,
    onDispatchInlineReview: (sendImmediately: boolean) =>
      void handleDispatchInlineReview(sendImmediately),
    onRevertActiveHunk: handleRevertActiveHunk,
    onRollbackSnapshot: (snap: ReviewSnapshot) => void handleRollbackSnapshot(snap),
  };

  // Narrow-pane Full-Height Slide-in Diff Detail Drawer
  if (isDrawerOpen) {
    return (
      <div ref={rootRef} className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <DiffDetailPane showBackButton {...diffDetailPaneProps} />
      </div>
    );
  }

  const inboxListElement = (
    <ReviewFileList
      session={session}
      sessionId={sessionId}
      isGitRepo={isGitRepo}
      isWidePane={isWidePane}
      subMode={subMode}
      busy={busy}
      isWorktreeSession={isWorktreeSession}
      wtStatus={wtStatus}
      confirmCleanup={confirmCleanup}
      onSyncWorktree={() => void handleSyncWorktree()}
      onOpenWorktreeMerge={openWorktreeMergeModal}
      onCleanupWorktree={() => void handleCleanupWorktree()}
      snapshots={snapshots}
      groupedTurns={groupedTurns}
      activeSnap={activeSnap}
      workingDiffs={workingDiffs}
      workingStatsByPath={workingStatsByPath}
      totalWorkingStats={totalWorkingStats}
      activeWorking={activeWorking}
      checkedPaths={checkedPaths}
      allChecked={allChecked}
      selectedWorkingCount={selectedWorkingPaths.length}
      onToggleSelectAll={(checked) => {
        const next: Record<string, boolean> = {};
        for (const w of workingDiffs) next[w.relPath] = checked;
        setCheckedPaths(next);
      }}
      onToggleCheckedPath={(relPath, checked) =>
        setCheckedPaths((prev) => ({ ...prev, [relPath]: checked }))
      }
      onSelectId={setSelectedId}
      commentCountByPath={commentCountByPath}
      inlineCommentsCount={inlineComments.length}
      onDispatchInlineReview={(sendImmediately) => void handleDispatchInlineReview(sendImmediately)}
      onClearInlineComments={handleClearInlineComments}
      onForkTurn={(turnId, createWorktree, snapshotTarget) =>
        void handleForkTurn(turnId, createWorktree, snapshotTarget)
      }
      onRollbackTurn={(turnId) => void handleRollbackTurn(turnId)}
      onRollbackSnapshot={(snap) => void handleRollbackSnapshot(snap)}
      showFloatingCommitDock={showFloatingCommitDock}
      commitMsg={commitMsg}
      onChangeCommitMsg={setCommitMsg}
      onCommit={() => void handleCommit()}
    />
  );

  const handleDispatchDeliveryPrompt = (prompt: string) => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    if (!sessionId) {
      insertComposerText(trimmed);
      showToast(t("gitDeliveryPromptInsertedToast"), "info");
      return;
    }
    void window.agyDesktop.agent
      .sendPrompt({ sessionId, text: trimmed })
      .then(() => showToast(t("gitDeliveryPromptSentToast"), "success"))
      .catch(() => {
        insertComposerText(trimmed);
        showToast(t("gitDeliveryPromptInsertedToast"), "info");
      });
  };

  return (
    <div
      ref={rootRef}
      className="flex h-full min-h-0 flex-col overflow-hidden bg-[var(--bg-canvas)]"
    >
      {/* Top Branch Switcher Bar (P0-2) */}
      {isGitRepo && projectPath && (
        <GitBranchSwitcherBar projectPath={projectPath} onBranchChanged={() => void load()} />
      )}

      {/* Primary Delivery Mode Switch: Diff | Delivery & PR | Issues | Commit History */}
      {isGitRepo && projectPath && (
        <ReviewPrimaryTabs panelTab={panelTab} onChangeTab={setPanelTab} />
      )}

      {panelTab === "delivery" && isGitRepo && projectPath ? (
        <GitDeliveryView
          projectPath={projectPath}
          baseBranch={session?.worktreeBaseBranch ?? null}
          issueRef={session?.issueRef ?? null}
          onDispatchFixPrompt={handleDispatchDeliveryPrompt}
          onAfterPush={() => void load()}
        />
      ) : panelTab === "issues" && isGitRepo && projectPath ? (
        <IssueTrackerView
          projectId={session?.projectId ?? null}
          projectPath={mainProjectPath ?? projectPath}
          onSessionCreated={(newSessionId) => {
            void selectSession(newSessionId);
          }}
        />
      ) : panelTab === "history" && isGitRepo && projectPath ? (
        <GitCommitHistoryView projectPath={projectPath} />
      ) : (
        <>
          {/* Single-Row Minimal Industrial Toolbar */}
          <ReviewSubToolbar
            subMode={subMode}
            snapshotsCount={snapshots.length}
            workingDiffsCount={workingDiffs.length}
            ignoreWhitespace={ignoreWhitespace}
            diffViewMode={diffViewMode}
            isWidePane={isWidePane}
            isZh={isZh}
            refreshing={refreshing}
            onChangeSubMode={(mode) => {
              setSubMode(mode);
              setSelectedId(null);
            }}
            onToggleIgnoreWhitespace={handleToggleIgnoreWhitespace}
            onChangeDiffViewMode={handleDiffViewModeChange}
            onRefresh={() => void load()}
          />

          {/* Top Bar Pending Diff Inline Comments Banner */}
          {inlineComments.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--accent-neutral)]/35 bg-[var(--ds-tile)] px-2.5 py-1.5 text-[11px]">
              <div className="flex min-w-0 items-center gap-1.5 text-[var(--text-primary)]">
                <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="truncate font-medium tabular-nums">
                  {isZh
                    ? `待发批注 (${inlineComments.length})`
                    : `Pending comments (${inlineComments.length})`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {confirmClearComments ? (
                  <>
                    <button
                      type="button"
                      onClick={handleClearInlineComments}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/20"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                      <span>{isZh ? "确认清空" : "Confirm"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearComments(false)}
                      className="rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {t("cancel")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearComments(true)}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    {isZh ? "清空" : t("clear")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!sessionId}
                  onClick={() => void handleDispatchInlineReview(true)}
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  <Send className="h-2.5 w-2.5" />
                  <span>{isZh ? "发送给 Agent" : t("diffSendReviewToAgent")}</span>
                </button>
              </div>
            </div>
          )}

          {/* Main Content: Wide Master-Detail Split vs Narrow Inbox List */}
          {isWidePane ? (
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="flex min-h-0 w-[320px] shrink-0 flex-col border-r border-[var(--border-subtle)]">
                {inboxListElement}
              </div>
              <DiffDetailPane showBackButton={false} {...diffDetailPaneProps} />
            </div>
          ) : (
            inboxListElement
          )}
        </>
      )}
    </div>
  );
}
