import type { ReviewSnapshot, WorkingTreeDiffEntry } from "@agy-desktop/shared";
import {
  ArrowLeft,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  countDiffStats,
  type DiffViewMode,
  type ParsedDiffHunk,
  splitFilePath,
} from "../diffReviewUtils.ts";
import { DiffLinesView } from "./DiffLinesView.tsx";
import type { DiffInlineComment, NewDiffInlineComment } from "./diffInlineComments.ts";
import { DiffModeSwitch, IgnoreWhitespaceButton, InlineCommentsBar } from "./ReviewToolbar.tsx";
import {
  type DiffLinesSummary,
  getStatusDotClass,
  type HunkFoldCommand,
  type ReviewSubMode,
  renderDiffStatPair,
} from "./reviewUtils.tsx";

export interface DiffDetailPaneProps {
  showBackButton: boolean;
  subMode: ReviewSubMode;
  activeSnap: ReviewSnapshot | null;
  activeWorking: WorkingTreeDiffEntry | null;
  navigableIds: string[];
  onSelectId: (id: string | null) => void;
  isWidePane: boolean;
  isZh: boolean;
  busy: boolean;
  sessionId: string | null;
  diffViewMode: DiffViewMode;
  onChangeDiffViewMode: (mode: DiffViewMode) => void;
  ignoreWhitespace: boolean;
  onToggleIgnoreWhitespace: () => void;
  foldCommand: HunkFoldCommand | null;
  diffSummary: DiffLinesSummary;
  allHunksCollapsed: boolean;
  onToggleFoldAllHunks: () => void;
  onSummaryChange: (summary: DiffLinesSummary) => void;
  inlineComments: DiffInlineComment[];
  commentsByLine: Map<string, DiffInlineComment[]>;
  onAddLineComment: (item: NewDiffInlineComment) => void;
  onRemoveLineComment: (id: string) => void;
  onClearInlineComments: () => void;
  onDispatchInlineReview: (sendImmediately: boolean) => void;
  onRevertActiveHunk: (hunk: ParsedDiffHunk) => void;
  onRollbackSnapshot: (snap: ReviewSnapshot) => void;
}

export function DiffDetailPane({
  showBackButton,
  subMode,
  activeSnap,
  activeWorking,
  navigableIds,
  onSelectId,
  isWidePane,
  isZh,
  busy,
  sessionId,
  diffViewMode,
  onChangeDiffViewMode,
  ignoreWhitespace,
  onToggleIgnoreWhitespace,
  foldCommand,
  diffSummary,
  allHunksCollapsed,
  onToggleFoldAllHunks,
  onSummaryChange,
  inlineComments,
  commentsByLine,
  onAddLineComment,
  onRemoveLineComment,
  onClearInlineComments,
  onDispatchInlineReview,
  onRevertActiveHunk,
  onRollbackSnapshot,
}: DiffDetailPaneProps) {
  const { t } = useTranslation();
  const [confirmClear, setConfirmClear] = useState(false);

  const activeItemId = activeSnap?.id ?? activeWorking?.relPath ?? null;
  const activeRelPath = activeSnap?.relPath ?? activeWorking?.relPath ?? null;
  const activeStatus = activeSnap?.op ?? activeWorking?.status ?? "modified";
  const activeDiffText = activeSnap
    ? activeSnap.diffHunks.join("\n") || "(empty diff)"
    : activeWorking
      ? activeWorking.diff || "(no diff)"
      : "";
  const activeStats = activeDiffText ? countDiffStats(activeDiffText) : { add: 0, del: 0 };

  if (!activeRelPath) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-[var(--bg-sidebar)]/40 p-6 text-xs text-[var(--text-muted)]">
        {subMode === "turns" ? t("noTurnSnapshots") : t("workingTreeClean")}
      </div>
    );
  }

  const { fileName, dirPath } = splitFilePath(activeRelPath);
  const activeNavIndex = activeItemId ? navigableIds.indexOf(activeItemId) : -1;
  const totalNavCount = navigableIds.length;
  const canGoPrev = activeNavIndex > 0;
  const canGoNext = activeNavIndex >= 0 && activeNavIndex < totalNavCount - 1;
  const handleNavigateFile = (delta: -1 | 1) => {
    const targetId = navigableIds[activeNavIndex + delta];
    if (targetId) onSelectId(targetId);
  };
  const foldLabel = allHunksCollapsed
    ? isZh
      ? "展开全部 Hunk"
      : "Expand all hunks"
    : isZh
      ? "折叠全部 Hunk"
      : "Collapse all hunks";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Diff Detail Top Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {showBackButton && (
            <button
              type="button"
              onClick={() => onSelectId(null)}
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{subMode === "turns" ? t("turnHistory") : t("workingTree")}</span>
            </button>
          )}
          {showBackButton && <span className="text-[var(--border-strong)]">/</span>}
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${getStatusDotClass(activeStatus)}`}
          />
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="truncate font-mono text-[11.5px] font-semibold text-[var(--text-primary)]">
              {fileName}
            </span>
            {dirPath && (
              <span className="hidden truncate font-mono text-[10px] text-[var(--text-muted)] sm:inline">
                {dirPath}
              </span>
            )}
          </div>
          {renderDiffStatPair(activeStats.add, activeStats.del)}
          {ignoreWhitespace && diffSummary.hiddenWhitespaceLines > 0 && (
            <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]">
              {isZh
                ? `已隐藏 ${diffSummary.hiddenWhitespaceLines} 行空白`
                : `${diffSummary.hiddenWhitespaceLines} ws hidden`}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {totalNavCount > 1 && activeNavIndex >= 0 && (
            <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10px]">
              <button
                type="button"
                disabled={!canGoPrev}
                onClick={() => handleNavigateFile(-1)}
                title={isZh ? "上一个变更文件" : "Previous changed file"}
                aria-label={isZh ? "上一个变更文件" : "Previous changed file"}
                className="rounded p-0.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
              >
                <ChevronUp className="h-3 w-3" />
              </button>
              <span className="px-1 font-mono tabular-nums text-[var(--text-muted)]">
                {activeNavIndex + 1} / {totalNavCount}
              </span>
              <button
                type="button"
                disabled={!canGoNext}
                onClick={() => handleNavigateFile(1)}
                title={isZh ? "下一个变更文件" : "Next changed file"}
                aria-label={isZh ? "下一个变更文件" : "Next changed file"}
                className="rounded p-0.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
              >
                <ChevronDown className="h-3 w-3" />
              </button>
            </div>
          )}

          <IgnoreWhitespaceButton
            active={ignoreWhitespace}
            onToggle={onToggleIgnoreWhitespace}
            compact={!isWidePane}
            isZh={isZh}
          />

          {diffSummary.hunkCount > 0 && (
            <button
              type="button"
              onClick={onToggleFoldAllHunks}
              title={foldLabel}
              aria-label={foldLabel}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {allHunksCollapsed ? (
                <ChevronsUpDown className="h-3 w-3 shrink-0" />
              ) : (
                <ChevronsDownUp className="h-3 w-3 shrink-0" />
              )}
              {isWidePane && (
                <span>
                  {allHunksCollapsed
                    ? isZh
                      ? "全部展开"
                      : "Expand all"
                    : isZh
                      ? "全部折叠"
                      : "Collapse all"}
                </span>
              )}
            </button>
          )}

          <DiffModeSwitch
            viewMode={diffViewMode}
            onChange={onChangeDiffViewMode}
            compact={!isWidePane}
          />

          {activeSnap && !activeSnap.rolledBack && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onRollbackSnapshot(activeSnap)}
              title={t("rollbackFile")}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--status-error)]/40 hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)] disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}

          {inlineComments.length > 0 && !showBackButton && (
            <button
              type="button"
              disabled={!sessionId}
              onClick={() => onDispatchInlineReview(true)}
              title={
                isZh
                  ? `待发批注 (${inlineComments.length})`
                  : t("diffInlineQueueCount", { count: inlineComments.length })
              }
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-1 text-[10.5px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Send className="h-2.5 w-2.5" />
              <span className="tabular-nums">{inlineComments.length}</span>
              {isWidePane && <span>{isZh ? "发送给 Agent" : t("diffSendReviewToAgent")}</span>}
            </button>
          )}
        </div>
      </div>

      {/* Narrow Drawer Top Pending Comments Banner */}
      {showBackButton && inlineComments.length > 0 && (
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
            {confirmClear ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClearInlineComments();
                    setConfirmClear(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/20"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                  <span>{isZh ? "确认清空" : "Confirm clear"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {t("cancel")}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {isZh ? "清空" : t("clear")}
              </button>
            )}
            <button
              type="button"
              disabled={!sessionId}
              onClick={() => {
                setConfirmClear(false);
                onDispatchInlineReview(true);
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Send className="h-2.5 w-2.5" />
              <span>{isZh ? "发送给 Agent" : t("diffSendReviewToAgent")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Full-Height Diff Content */}
      <div className="min-h-0 flex-1 overflow-auto bg-[var(--bg-sidebar)]/50">
        <DiffLinesView
          diff={activeDiffText}
          relPath={activeRelPath}
          viewMode={diffViewMode}
          ignoreWhitespace={ignoreWhitespace}
          foldCommand={foldCommand}
          onSummaryChange={onSummaryChange}
          commentsByLine={commentsByLine}
          onAddLineComment={onAddLineComment}
          onRemoveLineComment={onRemoveLineComment}
          onRevertHunk={onRevertActiveHunk}
        />
      </div>

      <InlineCommentsBar
        count={inlineComments.length}
        sessionId={sessionId}
        onInsertToComposer={() => onDispatchInlineReview(false)}
        onSendToAgent={() => onDispatchInlineReview(true)}
        onClear={onClearInlineComments}
      />
    </div>
  );
}
