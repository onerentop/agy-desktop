import type {
  ReviewSnapshot,
  Session,
  WorkingTreeDiffEntry,
  WorktreeStatus,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  ChevronRight,
  GitBranch,
  GitFork,
  GitMerge,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { countDiffStats, splitFilePath } from "../diffReviewUtils.ts";
import { FloatingCommitDock, InlineCommentsBar } from "./ReviewToolbar.tsx";
import {
  type GroupedTurnSnapshots,
  getStatusCodeClass,
  getStatusDotClass,
  type ReviewSubMode,
  renderDiffStatPair,
} from "./reviewUtils.tsx";

export interface ReviewFileListProps {
  session: Session | null;
  sessionId: string | null;
  isGitRepo: boolean;
  isWidePane: boolean;
  subMode: ReviewSubMode;
  busy: boolean;
  isWorktreeSession: boolean;
  wtStatus: WorktreeStatus | undefined;
  confirmCleanup: boolean;
  onSyncWorktree: () => void;
  onOpenWorktreeMerge: (sessionId: string) => void;
  onCleanupWorktree: () => void;
  snapshots: ReviewSnapshot[];
  groupedTurns: GroupedTurnSnapshots[];
  activeSnap: ReviewSnapshot | null;
  workingDiffs: WorkingTreeDiffEntry[];
  workingStatsByPath: Record<string, { add: number; del: number }>;
  totalWorkingStats: { add: number; del: number };
  activeWorking: WorkingTreeDiffEntry | null;
  checkedPaths: Record<string, boolean>;
  allChecked: boolean;
  selectedWorkingCount: number;
  onToggleSelectAll: (checked: boolean) => void;
  onToggleCheckedPath: (relPath: string, checked: boolean) => void;
  onSelectId: (id: string) => void;
  commentCountByPath: Record<string, number>;
  inlineCommentsCount: number;
  onDispatchInlineReview: (sendImmediately: boolean) => void;
  onClearInlineComments: () => void;
  onForkTurn: (
    turnId: string,
    createWorktree: boolean,
    snapshotTarget?: "pre_turn" | "post_turn",
  ) => void;
  onRollbackTurn: (turnId: string) => void;
  onRollbackSnapshot: (snap: ReviewSnapshot) => void;
  showFloatingCommitDock: boolean;
  commitMsg: string;
  onChangeCommitMsg: (value: string) => void;
  onCommit: () => void;
}

export function ReviewFileList({
  session,
  sessionId,
  isGitRepo,
  isWidePane,
  subMode,
  busy,
  isWorktreeSession,
  wtStatus,
  confirmCleanup,
  onSyncWorktree,
  onOpenWorktreeMerge,
  onCleanupWorktree,
  snapshots,
  groupedTurns,
  activeSnap,
  workingDiffs,
  workingStatsByPath,
  totalWorkingStats,
  activeWorking,
  checkedPaths,
  allChecked,
  selectedWorkingCount,
  onToggleSelectAll,
  onToggleCheckedPath,
  onSelectId,
  commentCountByPath,
  inlineCommentsCount,
  onDispatchInlineReview,
  onClearInlineComments,
  onForkTurn,
  onRollbackTurn,
  onRollbackSnapshot,
  showFloatingCommitDock,
  commitMsg,
  onChangeCommitMsg,
  onCommit,
}: ReviewFileListProps) {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Worktree Management Toolbar (for isolated worktree sessions) */}
      {isWorktreeSession && session && (
        <div className="flex shrink-0 flex-col gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/70 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />
              <span className="truncate font-mono text-[11px] font-medium text-[var(--text-primary)]">
                {session.worktreeBranch}
              </span>
              <span className="text-[10.5px] text-[var(--text-muted)]">
                ({t("wtBarBase")}: {session.worktreeBaseBranch})
              </span>
            </div>
            {wtStatus && (
              <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)]">
                ↑{wtStatus.ahead} / ↓{wtStatus.behind}
              </span>
            )}
          </div>

          {wtStatus && wtStatus.conflictFiles.length > 0 && (
            <div className="rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 p-2 text-[11px] text-[var(--status-error)]">
              <div className="mb-1 flex items-center gap-1 font-medium">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{t("wtSyncConflict")}</span>
              </div>
              <ul className="list-disc pl-4 font-mono text-[10.5px]">
                {wtStatus.conflictFiles.map((cf) => (
                  <li key={cf}>{cf}</li>
                ))}
              </ul>
            </div>
          )}

          {session.worktreeStatus !== "cleaned" && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy || wtStatus?.exists === false}
                onClick={onSyncWorktree}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <RefreshCw className="h-3 w-3" />
                <span>{t("wtSyncFromProject")}</span>
              </button>
              <button
                type="button"
                disabled={busy || wtStatus?.exists === false}
                onClick={() => onOpenWorktreeMerge(session.id)}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <GitMerge className="h-3 w-3" />
                <span>{t("wtMergeIntoProject")}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onCleanupWorktree}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition-colors disabled:opacity-40 ${
                  confirmCleanup
                    ? "bg-[var(--status-error)] font-medium text-[var(--status-contrast)] hover:opacity-90"
                    : "border border-[var(--status-error)]/40 text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                }`}
              >
                <Trash2 className="h-3 w-3" />
                <span>{confirmCleanup ? t("wtConfirmCleanup") : t("wtCleanup")}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Working Tree Select-All Sub-Strip */}
      {subMode === "working" && workingDiffs.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)]/70 bg-[var(--ds-tile)]/60 px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={allChecked}
              onChange={(e) => onToggleSelectAll(e.target.checked)}
              className="h-3.5 w-3.5 cursor-pointer accent-[var(--accent-neutral)]"
            />
            <span>{t("selectAllFiles")}</span>
          </label>
          <div className="flex items-center gap-2">
            {renderDiffStatPair(totalWorkingStats.add, totalWorkingStats.del)}
            <span className="text-[10.5px] text-[var(--text-muted)]">
              {t("selectedFilesCount", {
                selected: selectedWorkingCount,
                total: workingDiffs.length,
              })}
            </span>
          </div>
        </div>
      )}

      {/* Scrollable Inbox File List */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {subMode === "turns" ? (
          snapshots.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              {t("noTurnSnapshots")}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {groupedTurns.map((group, idx) => {
                const allRolledBack = group.items.every((item) => item.rolledBack);
                const seqLabel = group.seq > 0 ? group.seq : groupedTurns.length - idx;
                return (
                  <div key={group.turnId} className="flex flex-col gap-1">
                    {/* Turn Group Header */}
                    <div className="flex items-center justify-between gap-2 px-1.5 py-0.5 text-[11px]">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {t("turnLabel", { seq: seqLabel })}
                        </span>
                        {renderDiffStatPair(group.add, group.del)}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy || !sessionId}
                          onClick={() => onForkTurn(group.turnId, false)}
                          title="从该轮检查点分叉新对话（保留原会话完整历史）"
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          <GitFork className="h-2.5 w-2.5" />
                          <span>分叉</span>
                        </button>
                        {isGitRepo && (
                          <>
                            <button
                              type="button"
                              disabled={busy || !sessionId}
                              onClick={() => onForkTurn(group.turnId, true, "pre_turn")}
                              title="原子时光回拨：截取本轮前的干净对话 + 创建独立 Git Worktree 还原到本轮改动前的代码树，并将原提问回填输入框重跑"
                              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--status-accent-soft)] hover:text-[var(--status-accent)] disabled:opacity-40"
                            >
                              <GitBranch className="h-2.5 w-2.5" />
                              <span>回拨本轮前</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy || !sessionId}
                              onClick={() => onForkTurn(group.turnId, true, "post_turn")}
                              title="从该轮检查点创建独立 Git Worktree 并还原当时代码树"
                              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-neutral)]/15 hover:text-[var(--text-primary)] disabled:opacity-40"
                            >
                              <GitBranch className="h-2.5 w-2.5" />
                              <span>Worktree分叉</span>
                            </button>
                          </>
                        )}
                        {!allRolledBack && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onRollbackTurn(group.turnId)}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)] disabled:opacity-40"
                          >
                            <RotateCcw className="h-2.5 w-2.5" />
                            <span>{t("rollbackTurn")}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Turn Snapshot Cards */}
                    <div className="flex flex-col gap-1">
                      {group.items.map((snap) => {
                        const stats = countDiffStats(snap.diffHunks.join("\n"));
                        const { fileName, dirPath } = splitFilePath(snap.relPath);
                        const isSelected = activeSnap?.id === snap.id;
                        const fileCommentCount = commentCountByPath[snap.relPath] ?? 0;

                        return (
                          <div
                            key={snap.id}
                            className={`group flex items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors ${
                              isSelected
                                ? "border-[var(--border-strong)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                                : "border-transparent bg-[var(--bg-surface)]/45 text-[var(--text-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onSelectId(snap.id)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${getStatusDotClass(snap.op)}`}
                              />
                              <div className="flex min-w-0 flex-1 flex-col">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`truncate font-mono text-[12px] font-medium ${
                                      snap.rolledBack
                                        ? "text-[var(--text-muted)] line-through"
                                        : "text-[var(--text-primary)]"
                                    }`}
                                  >
                                    {fileName}
                                  </span>
                                  <span
                                    className={`shrink-0 font-mono text-[9.5px] font-semibold uppercase ${getStatusCodeClass(snap.op)}`}
                                  >
                                    {snap.op[0]}
                                  </span>
                                </div>
                                {dirPath && (
                                  <span className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                                    {dirPath}
                                  </span>
                                )}
                              </div>
                            </button>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {fileCommentCount > 0 && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--status-running)]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--status-running)] tabular-nums">
                                  <MessageSquarePlus className="h-2.5 w-2.5" />
                                  {fileCommentCount}
                                </span>
                              )}
                              {renderDiffStatPair(stats.add, stats.del, "text-[10.5px]")}
                              {snap.rolledBack ? (
                                <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                                  {t("rolledBackTag")}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => onRollbackSnapshot(snap)}
                                  title={t("rollbackFile")}
                                  className="rounded-md p-1 text-[var(--text-muted)] opacity-0 transition-all hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)] group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-40"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : workingDiffs.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--text-muted)]">
            {t("workingTreeClean")}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {workingDiffs.map((entry) => {
              const stats = workingStatsByPath[entry.relPath] ?? { add: 0, del: 0 };
              const { fileName, dirPath } = splitFilePath(entry.relPath);
              const isChecked = Boolean(checkedPaths[entry.relPath]);
              const isSelected = activeWorking?.relPath === entry.relPath;
              const fileCommentCount = commentCountByPath[entry.relPath] ?? 0;

              return (
                <div
                  key={entry.relPath}
                  className={`group flex items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors ${
                    isSelected
                      ? "border-[var(--border-strong)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : isChecked
                        ? "border-[var(--border-subtle)]/80 bg-[var(--bg-surface)]/70 hover:bg-[var(--bg-hover)]"
                        : "border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    aria-label={entry.relPath}
                    onChange={(e) => onToggleCheckedPath(entry.relPath, e.target.checked)}
                    className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[var(--accent-neutral)]"
                  />

                  <button
                    type="button"
                    onClick={() => onSelectId(entry.relPath)}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${getStatusDotClass(entry.status)}`}
                      />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-[12px] font-medium text-[var(--text-primary)]">
                            {fileName}
                          </span>
                          <span
                            className={`shrink-0 font-mono text-[9.5px] font-semibold uppercase ${getStatusCodeClass(entry.status)}`}
                          >
                            {entry.status[0]}
                          </span>
                        </div>
                        {dirPath && (
                          <span className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                            {dirPath}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {fileCommentCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--status-running)]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--status-running)] tabular-nums">
                          <MessageSquarePlus className="h-2.5 w-2.5" />
                          {fileCommentCount}
                        </span>
                      )}
                      {renderDiffStatPair(stats.add, stats.del, "text-[10.5px]")}
                      <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Inline Review Queue Bar (shown on list view when comments exist in narrow mode) */}
      {!isWidePane && (
        <InlineCommentsBar
          count={inlineCommentsCount}
          sessionId={sessionId}
          onInsertToComposer={() => onDispatchInlineReview(false)}
          onSendToAgent={() => onDispatchInlineReview(true)}
          onClear={onClearInlineComments}
        />
      )}

      {/* Floating Commit Dock */}
      <FloatingCommitDock
        visible={showFloatingCommitDock}
        commitMsg={commitMsg}
        onChangeCommitMsg={onChangeCommitMsg}
        busy={busy}
        subMode={subMode}
        workingDiffsCount={workingDiffs.length}
        selectedWorkingCount={selectedWorkingCount}
        allChecked={allChecked}
        onCommit={onCommit}
      />
    </div>
  );
}
