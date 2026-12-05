import type { ReviewSnapshot, Session, Turn, WorkingTreeDiffEntry } from "@agy-desktop/shared";
import {
  AlertTriangle,
  AlignJustify,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  Columns2,
  GitBranch,
  GitCommit,
  GitFork,
  GitMerge,
  GitPullRequest,
  History,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Space,
  Trash2,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { highlightCodeLazy } from "../../lib/lazyHighlight.ts";
import { useAppStore } from "../../stores/appStore.ts";
import {
  buildSingleHunkPatch,
  countDiffStats,
  type DiffViewMode,
  extractShikiLineHtmls,
  formatHunkRevertPrompt,
  formatInlineReviewPrompt,
  type InlineDiffComment,
  inferLanguageFromPath,
  loadDiffViewMode,
  loadIgnoreWhitespace,
  type ParsedDiffHunk,
  parseUnifiedDiff,
  saveDiffViewMode,
  saveIgnoreWhitespace,
  splitFilePath,
} from "./diffReviewUtils.ts";
import {
  GitBranchSwitcherBar,
  GitCommitHistoryView,
  GitDeliveryView,
  IssueTrackerView,
} from "./GitDeliveryPanel.tsx";
import { buildSplitDiffRows } from "./splitDiffUtils.ts";

interface DiffLinesSummary {
  hunkCount: number;
  collapsedCount: number;
  hiddenWhitespaceLines: number;
}

interface HunkFoldCommand {
  action: "collapse" | "expand";
  nonce: number;
}

function renderDiffStatPair(add: number, del: number, sizeClass = "text-[10px]") {
  return (
    <span className={`shrink-0 font-mono ${sizeClass} tabular-nums`}>
      <span className="text-[var(--status-success)]">+{add}</span>{" "}
      <span className="text-[var(--status-error)]">-{del}</span>
    </span>
  );
}

function getStatusDotClass(status: string): string {
  if (status === "added" || status === "untracked") return "bg-[var(--status-success)]";
  if (status === "deleted") return "bg-[var(--status-error)]";
  return "bg-[var(--status-warning)]";
}

function getStatusCodeClass(status: string): string {
  if (status === "added" || status === "untracked") return "text-[var(--status-success)]";
  if (status === "deleted") return "text-[var(--status-error)]";
  return "text-[var(--status-warning)]";
}

function IgnoreWhitespaceButton({
  active,
  onToggle,
  compact,
  isZh,
}: {
  active: boolean;
  onToggle: () => void;
  compact: boolean;
  isZh: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
      title={isZh ? "忽略纯空白字符差异" : "Ignore whitespace-only changes"}
      className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-1 text-[10.5px] transition-colors ${
        active
          ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      }`}
    >
      <Space className="h-3 w-3 shrink-0" />
      {!compact && <span>{isZh ? "忽略空白" : "Ignore WS"}</span>}
    </button>
  );
}

function DiffModeSwitch({
  viewMode,
  onChange,
  compact = false,
}: {
  viewMode: DiffViewMode;
  onChange: (mode: DiffViewMode) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const items: ReadonlyArray<{ mode: DiffViewMode; label: string; Icon: typeof AlignJustify }> = [
    { mode: "unified", label: t("diffViewUnified"), Icon: AlignJustify },
    { mode: "split", label: t("diffViewSplit"), Icon: Columns2 },
  ];
  return (
    <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
      {items.map(({ mode, label, Icon }) => (
        <button
          key={mode}
          type="button"
          title={label}
          onClick={() => onChange(mode)}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
            viewMode === mode
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Icon className="h-3 w-3" />
          {!compact && <span>{label}</span>}
        </button>
      ))}
    </div>
  );
}

const DiffLinesView = memo(function DiffLinesView({
  diff,
  relPath,
  viewMode,
  ignoreWhitespace,
  foldCommand,
  onSummaryChange,
  comments,
  onAddComment,
  onRemoveComment,
  onRevertHunk,
}: {
  diff: string;
  relPath: string;
  viewMode: DiffViewMode;
  ignoreWhitespace: boolean;
  foldCommand: HunkFoldCommand | null;
  onSummaryChange?: (summary: DiffLinesSummary) => void;
  comments: InlineDiffComment[];
  onAddComment: (item: Omit<InlineDiffComment, "id">) => void;
  onRemoveComment: (id: string) => void;
  onRevertHunk?: (hunk: ParsedDiffHunk) => void;
}) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const resolvedIsDark = useAppStore((s) => s.resolvedIsDark);
  const parsed = useMemo(
    () => parseUnifiedDiff(diff, { ignoreWhitespace }),
    [diff, ignoreWhitespace],
  );
  const [draftTarget, setDraftTarget] = useState<{
    lineId: string;
    lineNo: number;
    side: "new" | "old";
    codeLine: string;
  } | null>(null);
  const [draftText, setDraftText] = useState("");
  const [reviewedHunks, setReviewedHunks] = useState<Record<number, boolean>>({});
  const [highlightedByLineId, setHighlightedByLineId] = useState<Record<string, string>>({});
  const lastFoldNonceRef = useRef(0);

  useEffect(() => {
    if (relPath) {
      setDraftTarget(null);
      setDraftText("");
      setReviewedHunks({});
    }
  }, [relPath]);

  useEffect(() => {
    if (!foldCommand || foldCommand.nonce === lastFoldNonceRef.current) return;
    lastFoldNonceRef.current = foldCommand.nonce;
    if (foldCommand.action === "expand") {
      setReviewedHunks({});
      return;
    }
    const next: Record<number, boolean> = {};
    for (const hunk of parsed.hunks) {
      next[hunk.index] = true;
    }
    setReviewedHunks(next);
  }, [foldCommand, parsed.hunks]);

  useEffect(() => {
    if (!onSummaryChange) return;
    let collapsedCount = 0;
    for (const hunk of parsed.hunks) {
      if (reviewedHunks[hunk.index]) collapsedCount += 1;
    }
    onSummaryChange({
      hunkCount: parsed.hunks.length,
      collapsedCount,
      hiddenWhitespaceLines: parsed.hiddenWhitespaceLines,
    });
  }, [onSummaryChange, parsed.hunks, parsed.hiddenWhitespaceLines, reviewedHunks]);

  // Lazily syntax-highlight all code lines of this diff in a single batched Shiki call
  useEffect(() => {
    const lang = inferLanguageFromPath(relPath);
    if (lang === "text" || parsed.hunks.length === 0) {
      setHighlightedByLineId({});
      return;
    }
    const lineIds: string[] = [];
    const codeLines: string[] = [];
    for (const hunk of parsed.hunks) {
      for (const line of hunk.lines) {
        if (line.kind === "meta") continue;
        lineIds.push(line.id);
        codeLines.push(line.content);
      }
    }
    if (codeLines.length === 0 || codeLines.length > 1500) {
      setHighlightedByLineId({});
      return;
    }
    let active = true;
    void highlightCodeLazy(codeLines.join("\n"), lang, resolvedIsDark).then((html) => {
      if (!active) return;
      const extracted = extractShikiLineHtmls(html);
      if (!extracted || extracted.length !== lineIds.length) {
        setHighlightedByLineId({});
        return;
      }
      const next: Record<string, string> = {};
      for (let i = 0; i < lineIds.length; i += 1) {
        const lid = lineIds[i];
        const seg = extracted[i];
        if (lid !== undefined && seg !== undefined) next[lid] = seg;
      }
      setHighlightedByLineId(next);
    });
    return () => {
      active = false;
    };
  }, [parsed, relPath, resolvedIsDark]);

  const fileComments = useMemo(
    () => comments.filter((c) => c.relPath === relPath),
    [comments, relPath],
  );

  if (parsed.hunks.length === 0) {
    return (
      <pre className="m-0 p-3 font-mono text-[11.5px] leading-relaxed text-[var(--text-muted)]">
        {diff}
      </pre>
    );
  }

  const submitDraft = () => {
    if (!draftTarget || !draftText.trim()) return;
    onAddComment({
      relPath,
      lineNo: draftTarget.lineNo,
      side: draftTarget.side,
      codeLine: draftTarget.codeLine,
      comment: draftText.trim(),
    });
    setDraftTarget(null);
    setDraftText("");
  };

  const renderCodeCellContent = (lineId: string, prefix: string, rawContent: string) => {
    const html = highlightedByLineId[lineId];
    if (html !== undefined) {
      return (
        <>
          {prefix && <span className="mr-1 select-none opacity-75">{prefix}</span>}
          <span
            // biome-ignore lint/security/noDangerouslySetInnerHtml: Shiki sanitized syntax-highlight span HTML
            dangerouslySetInnerHTML={{ __html: html || " " }}
          />
        </>
      );
    }
    return `${prefix}${rawContent}` || " ";
  };

  const renderCommentsAndDraft = (
    items: InlineDiffComment[],
    isDraftHere: boolean,
    submitLabelKey: "diffAddCommentBtn" | "diffSaveComment",
  ) => (
    <>
      {items.map((item) => (
        <div
          key={item.id}
          className="mx-3 my-1 flex items-start justify-between gap-2 rounded-lg border border-[var(--accent-neutral)]/40 bg-[var(--bg-surface)] px-2.5 py-1.5 font-sans text-[11.5px] text-[var(--text-primary)]"
        >
          <div className="min-w-0 flex-1">
            <span className="mr-1.5 font-mono text-[10px] text-[var(--text-muted)]">
              {item.side === "old" ? `old L${item.lineNo}` : `L${item.lineNo}`}
            </span>
            <span className="whitespace-pre-wrap">{item.comment}</span>
          </div>
          <button
            type="button"
            onClick={() => onRemoveComment(item.id)}
            title={t("delete")}
            className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ))}
      {isDraftHere && (
        <div className="mx-3 my-1.5 rounded-lg border border-[var(--accent-neutral)] bg-[var(--bg-surface)] p-2 font-sans">
          <textarea
            rows={2}
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Escape") {
                e.preventDefault();
                setDraftTarget(null);
              } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                submitDraft();
              }
            }}
            placeholder={t("diffCommentPlaceholder")}
            className="w-full resize-none rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
          <div className="mt-1.5 flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setDraftTarget(null)}
              className="rounded px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={!draftText.trim()}
              onClick={submitDraft}
              className="rounded bg-[var(--accent-neutral)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              {t(submitLabelKey)}
            </button>
          </div>
        </div>
      )}
    </>
  );

  return (
    <div className="flex flex-col divide-y divide-[var(--border-subtle)]/70 font-mono text-[11.5px]">
      {parsed.hunks.map((hunk) => {
        const isReviewed = Boolean(reviewedHunks[hunk.index]);
        const splitRows = viewMode === "split" ? buildSplitDiffRows(hunk.lines) : [];
        return (
          <div key={`${relPath}-h-${hunk.index}`}>
            {/* Hunk Header Bar */}
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)]/60 bg-[var(--ds-tile)]/95 px-2.5 py-1 text-[10.5px] backdrop-blur-sm">
              <button
                type="button"
                onClick={() =>
                  setReviewedHunks((prev) => ({ ...prev, [hunk.index]: !prev[hunk.index] }))
                }
                className="flex min-w-0 items-center gap-1.5 text-left text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                {isReviewed ? (
                  <ChevronRight className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                )}
                <span className="truncate">{hunk.header}</span>
                <span className="shrink-0 tabular-nums text-[var(--status-success)]">
                  +{hunk.addCount}
                </span>
                <span className="shrink-0 tabular-nums text-[var(--status-error)]">
                  -{hunk.delCount}
                </span>
                {(hunk.hiddenWhitespaceCount ?? 0) > 0 && (
                  <span
                    className="shrink-0 rounded bg-[var(--bg-surface)] px-1 py-px text-[9.5px] text-[var(--text-muted)]"
                    title={
                      isZh
                        ? `已忽略 ${hunk.hiddenWhitespaceCount} 行纯空白变更`
                        : `${hunk.hiddenWhitespaceCount} whitespace-only lines folded`
                    }
                  >
                    {isZh
                      ? `已隐藏 ${hunk.hiddenWhitespaceCount} 空白`
                      : `${hunk.hiddenWhitespaceCount} ws`}
                  </span>
                )}
              </button>
              <div className="flex shrink-0 items-center gap-1 font-sans">
                <button
                  type="button"
                  onClick={() =>
                    setReviewedHunks((prev) => ({ ...prev, [hunk.index]: !prev[hunk.index] }))
                  }
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] transition-colors ${
                    isReviewed
                      ? "bg-[var(--status-success)]/15 font-medium text-[var(--status-success)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Check className="h-2.5 w-2.5" />
                  <span>{isReviewed ? t("diffHunkReviewed") : t("diffHunkMarkReviewed")}</span>
                </button>
                {onRevertHunk && (
                  <button
                    type="button"
                    title={t("diffHunkRevertTooltip")}
                    onClick={() => onRevertHunk(hunk)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] transition-colors hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    <span>{t("diffHunkRevert")}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Hunk Lines — Split View */}
            {!isReviewed && viewMode === "split" && (
              <div className="overflow-x-auto py-1">
                {splitRows.map((row) => {
                  const leftLine = row.left;
                  const rightLine = row.right;
                  const leftCls =
                    leftLine?.kind === "del"
                      ? "bg-[var(--status-error)]/12"
                      : leftLine
                        ? ""
                        : "bg-[var(--bg-canvas)]/40";
                  const rightCls =
                    rightLine?.kind === "add"
                      ? "bg-[var(--status-success)]/12"
                      : rightLine
                        ? ""
                        : "bg-[var(--bg-canvas)]/40";

                  const leftComments =
                    leftLine && leftLine.oldLineNo !== null && leftLine.kind === "del"
                      ? fileComments.filter(
                          (c) => c.lineNo === leftLine.oldLineNo && c.side === "old",
                        )
                      : [];
                  const rightComments =
                    rightLine && rightLine.newLineNo !== null && rightLine.kind !== "meta"
                      ? fileComments.filter(
                          (c) => c.lineNo === rightLine.newLineNo && c.side === "new",
                        )
                      : [];
                  const rowComments = [...leftComments, ...rightComments];
                  const isDraftHere =
                    (leftLine && draftTarget?.lineId === leftLine.id) ||
                    (rightLine && draftTarget?.lineId === rightLine.id);

                  return (
                    <div key={row.key}>
                      <div
                        className={`grid min-w-[540px] grid-cols-2 divide-x divide-[var(--border-subtle)]/70 leading-relaxed ${
                          row.whitespaceOnly ? "opacity-75" : ""
                        }`}
                      >
                        {(
                          [
                            {
                              side: "old" as const,
                              line: leftLine,
                              cls: leftCls,
                              lineNo: leftLine?.oldLineNo ?? null,
                              canComment: Boolean(
                                leftLine && leftLine.oldLineNo !== null && leftLine.kind === "del",
                              ),
                              prefix: leftLine?.kind === "del" ? "-" : " ",
                            },
                            {
                              side: "new" as const,
                              line: rightLine,
                              cls: rightCls,
                              lineNo: rightLine?.newLineNo ?? null,
                              canComment: Boolean(
                                rightLine &&
                                  rightLine.newLineNo !== null &&
                                  rightLine.kind !== "meta",
                              ),
                              prefix: rightLine?.kind === "add" ? "+" : " ",
                            },
                          ] as const
                        ).map(({ side, line, cls, lineNo, canComment, prefix }) => (
                          <div key={side} className={`group flex min-w-0 items-start ${cls}`}>
                            <div className="flex w-12 shrink-0 select-none items-center justify-end gap-0.5 pr-1.5 text-[10px] text-[var(--text-muted)]/80 tabular-nums">
                              {canComment && line && lineNo !== null ? (
                                <button
                                  type="button"
                                  title={t("diffAddInlineComment")}
                                  onClick={() => {
                                    setDraftTarget({
                                      lineId: line.id,
                                      lineNo,
                                      side,
                                      codeLine: line.content,
                                    });
                                    setDraftText("");
                                  }}
                                  className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded bg-[var(--accent-neutral)] text-[var(--accent-contrast)] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                                >
                                  <Plus className="h-2.5 w-2.5" />
                                </button>
                              ) : (
                                <span className="w-3.5 shrink-0" />
                              )}
                              <span className="w-7 text-right">{lineNo ?? ""}</span>
                            </div>
                            <span className="selectable-content min-w-0 flex-1 overflow-x-hidden pr-2 whitespace-pre text-[var(--text-primary)]">
                              {line ? renderCodeCellContent(line.id, prefix, line.content) : " "}
                            </span>
                          </div>
                        ))}
                      </div>

                      {renderCommentsAndDraft(
                        rowComments,
                        Boolean(isDraftHere),
                        "diffAddCommentBtn",
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Hunk Lines — Unified View */}
            {!isReviewed && viewMode === "unified" && (
              <div className="overflow-x-auto py-1">
                {hunk.lines.map((line) => {
                  const side: "new" | "old" = line.kind === "del" ? "old" : "new";
                  const effectiveLineNo = side === "old" ? line.oldLineNo : line.newLineNo;
                  const canComment = effectiveLineNo !== null && line.kind !== "meta";
                  const lineComments = canComment
                    ? fileComments.filter((c) => c.lineNo === effectiveLineNo && c.side === side)
                    : [];
                  const isDraftHere = draftTarget?.lineId === line.id;
                  const rowCls =
                    line.kind === "add"
                      ? "bg-[var(--status-success)]/12"
                      : line.kind === "del"
                        ? "bg-[var(--status-error)]/12"
                        : "";
                  const prefix = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ";

                  return (
                    <div key={line.id}>
                      <div
                        className={`group flex items-start leading-relaxed hover:brightness-110 ${rowCls} ${
                          line.whitespaceOnly ? "opacity-75" : ""
                        }`}
                      >
                        <div className="flex w-14 shrink-0 select-none items-center justify-end gap-1 pr-1.5 text-[10px] text-[var(--text-muted)]/80 tabular-nums">
                          {canComment ? (
                            <button
                              type="button"
                              title={t("diffAddInlineComment")}
                              onClick={() => {
                                setDraftTarget({
                                  lineId: line.id,
                                  lineNo: effectiveLineNo,
                                  side,
                                  codeLine: line.content,
                                });
                                setDraftText("");
                              }}
                              className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[var(--accent-neutral)] text-[var(--accent-contrast)] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                            >
                              <Plus className="h-2.5 w-2.5" />
                            </button>
                          ) : (
                            <span className="w-4 shrink-0" />
                          )}
                          <span className="w-8 text-right">{effectiveLineNo ?? ""}</span>
                        </div>
                        <span
                          className={`selectable-content flex-1 pr-3 whitespace-pre ${
                            highlightedByLineId[line.id] !== undefined
                              ? "text-[var(--text-primary)]"
                              : line.kind === "add"
                                ? "text-[var(--status-success)]"
                                : line.kind === "del"
                                  ? "text-[var(--status-error)]"
                                  : "text-[var(--text-secondary)]"
                          }`}
                        >
                          {line.kind === "meta"
                            ? line.text || " "
                            : renderCodeCellContent(line.id, prefix, line.content)}
                        </span>
                      </div>

                      {renderCommentsAndDraft(lineComments, isDraftHere, "diffSaveComment")}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
});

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

  const [panelTab, setPanelTab] = useState<"diff" | "delivery" | "issues" | "history">("diff");
  const [subMode, setSubMode] = useState<"turns" | "working">("turns");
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
  const [inlineComments, setInlineComments] = useState<InlineDiffComment[]>([]);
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

  useEffect(() => {
    if (sessionId !== undefined) {
      setConfirmCleanup(false);
      setSelectedId(null);
      setCommitMsg("");
      setInlineComments([]);
    }
  }, [sessionId]);

  const handleAddInlineComment = useCallback(
    (item: Omit<InlineDiffComment, "id">) =>
      setInlineComments((prev) => [...prev, { ...item, id: `dc-${Date.now()}-${prev.length}` }]),
    [],
  );

  const handleRemoveInlineComment = useCallback(
    (id: string) => setInlineComments((prev) => prev.filter((c) => c.id !== id)),
    [],
  );

  const handleDispatchInlineReview = async (sendImmediately: boolean) => {
    const prompt = formatInlineReviewPrompt(inlineComments);
    if (!prompt) return;
    if (sendImmediately && sessionId) {
      try {
        await window.agyDesktop.agent.sendPrompt({ sessionId, text: prompt });
        setInlineComments([]);
        showToast(t("diffReviewSentToast"), "success");
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } else {
      insertComposerText(prompt);
      setInlineComments([]);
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

  const groupedTurns = useMemo(() => {
    const map = new Map<
      string,
      {
        turnId: string;
        seq: number;
        createdAt: number;
        items: ReviewSnapshot[];
        add: number;
        del: number;
      }
    >();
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
      map[c.relPath] = (map[c.relPath] ?? 0) + 1;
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

  const handleForkTurn = async (turnId: string, createWorktree: boolean) => {
    if (!sessionId) return;
    setBusy(true);
    try {
      const res = await window.agyDesktop.sessions.forkAtTurn({
        sessionId,
        turnId,
        createWorktree,
      });
      await refreshProjectsAndSessions();
      await selectSession(res.session.id);
      if (res.warning) {
        showToast(res.warning, "info");
      } else {
        showToast(
          createWorktree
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

  const renderInlineCommentsBar = () => {
    if (inlineComments.length === 0) return null;
    return (
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--accent-neutral)]/35 bg-[var(--ds-tile)] px-2.5 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5 text-[var(--text-primary)]">
          <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />
          <span className="truncate font-medium">
            {t("diffInlineQueueCount", { count: inlineComments.length })}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void handleDispatchInlineReview(false)}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {t("diffInsertToComposer")}
          </button>
          <button
            type="button"
            disabled={!sessionId}
            onClick={() => void handleDispatchInlineReview(true)}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <Send className="h-2.5 w-2.5" />
            <span>{t("diffSendReviewToAgent")}</span>
          </button>
          <button
            type="button"
            title={t("clear")}
            onClick={() => setInlineComments([])}
            className="rounded-md p-0.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  };

  const renderFloatingCommitDock = () => {
    if (!showFloatingCommitDock) return null;
    return (
      <div className="shrink-0 px-2 pb-2 pt-1">
        <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)]/80 bg-[var(--bg-surface)] p-1.5 shadow-lg">
          <input
            type="text"
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") void handleCommit();
            }}
            placeholder={t("commitPlaceholder")}
            className="min-w-0 flex-1 bg-transparent px-2 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          <button
            type="button"
            disabled={
              busy ||
              !commitMsg.trim() ||
              (subMode === "working" &&
                workingDiffs.length > 0 &&
                selectedWorkingPaths.length === 0)
            }
            onClick={() => void handleCommit()}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <GitCommit className="h-3.5 w-3.5" />
            <span>
              {subMode === "working" && !allChecked && selectedWorkingPaths.length > 0
                ? t("commitSelectedBtn", { count: selectedWorkingPaths.length })
                : t("commitBtn")}
            </span>
          </button>
        </div>
      </div>
    );
  };

  const renderDiffDetailPane = (showBackButton: boolean) => {
    const activeItemId = activeSnap?.id ?? activeWorking?.relPath ?? null;
    const activeRelPath = activeSnap?.relPath ?? activeWorking?.relPath ?? null;
    activeRelPathRef.current = activeRelPath;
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
      if (targetId) setSelectedId(targetId);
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
                onClick={() => setSelectedId(null)}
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
              onToggle={handleToggleIgnoreWhitespace}
              compact={!isWidePane}
              isZh={isZh}
            />

            {diffSummary.hunkCount > 0 && (
              <button
                type="button"
                onClick={handleToggleFoldAllHunks}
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
              onChange={handleDiffViewModeChange}
              compact={!isWidePane}
            />

            {activeSnap && !activeSnap.rolledBack && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRollbackSnapshot(activeSnap)}
                title={t("rollbackFile")}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--status-error)]/40 hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)] disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}

            {inlineComments.length > 0 && (
              <button
                type="button"
                disabled={!sessionId}
                onClick={() => void handleDispatchInlineReview(true)}
                title={t("diffInlineQueueCount", { count: inlineComments.length })}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-1 text-[10.5px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <Send className="h-2.5 w-2.5" />
                <span className="tabular-nums">{inlineComments.length}</span>
                {isWidePane && <span>{t("diffSendReviewToAgent")}</span>}
              </button>
            )}
          </div>
        </div>

        {/* Full-Height Diff Content */}
        <div className="min-h-0 flex-1 overflow-auto bg-[var(--bg-sidebar)]/50">
          <DiffLinesView
            diff={activeDiffText}
            relPath={activeRelPath}
            viewMode={diffViewMode}
            ignoreWhitespace={ignoreWhitespace}
            foldCommand={foldCommand}
            onSummaryChange={handleDiffSummaryChange}
            comments={inlineComments}
            onAddComment={handleAddInlineComment}
            onRemoveComment={handleRemoveInlineComment}
            onRevertHunk={handleRevertActiveHunk}
          />
        </div>

        {renderInlineCommentsBar()}
      </div>
    );
  };

  // Narrow-pane Full-Height Slide-in Diff Detail Drawer
  if (isDrawerOpen) {
    return (
      <div ref={rootRef} className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        {renderDiffDetailPane(true)}
      </div>
    );
  }

  const renderInboxList = () => (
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
                onClick={() => void handleSyncWorktree()}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <RefreshCw className="h-3 w-3" />
                <span>{t("wtSyncFromProject")}</span>
              </button>
              <button
                type="button"
                disabled={busy || wtStatus?.exists === false}
                onClick={() => openWorktreeMergeModal(session.id)}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <GitMerge className="h-3 w-3" />
                <span>{t("wtMergeIntoProject")}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCleanupWorktree()}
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
              onChange={(e) => {
                const checked = e.target.checked;
                const next: Record<string, boolean> = {};
                for (const w of workingDiffs) next[w.relPath] = checked;
                setCheckedPaths(next);
              }}
              className="h-3.5 w-3.5 cursor-pointer accent-[var(--accent-neutral)]"
            />
            <span>{t("selectAllFiles")}</span>
          </label>
          <div className="flex items-center gap-2">
            {renderDiffStatPair(totalWorkingStats.add, totalWorkingStats.del)}
            <span className="text-[10.5px] text-[var(--text-muted)]">
              {t("selectedFilesCount", {
                selected: selectedWorkingPaths.length,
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
                          onClick={() => void handleForkTurn(group.turnId, false)}
                          title="从该轮检查点分叉新对话（保留原会话完整历史）"
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          <GitFork className="h-2.5 w-2.5" />
                          <span>分叉</span>
                        </button>
                        {isGitRepo && (
                          <button
                            type="button"
                            disabled={busy || !sessionId}
                            onClick={() => void handleForkTurn(group.turnId, true)}
                            title="从该轮检查点创建独立 Git Worktree 并还原当时代码树"
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-neutral)]/15 hover:text-[var(--text-primary)] disabled:opacity-40"
                          >
                            <GitBranch className="h-2.5 w-2.5" />
                            <span>Worktree分叉</span>
                          </button>
                        )}
                        {!allRolledBack && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRollbackTurn(group.turnId)}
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
                              onClick={() => setSelectedId(snap.id)}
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
                                  onClick={() => void handleRollbackSnapshot(snap)}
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
                    onChange={(e) =>
                      setCheckedPaths((prev) => ({ ...prev, [entry.relPath]: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[var(--accent-neutral)]"
                  />

                  <button
                    type="button"
                    onClick={() => setSelectedId(entry.relPath)}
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
      {!isWidePane && renderInlineCommentsBar()}

      {/* Floating Commit Dock */}
      {renderFloatingCommitDock()}
    </div>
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
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5">
          <div className="inline-flex min-w-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
            {(
              [
                { id: "diff", label: t("gitTabDiff"), Icon: GitCommit },
                { id: "delivery", label: t("gitTabDelivery"), Icon: GitPullRequest },
                { id: "issues", label: "工单", Icon: GitBranch },
                { id: "history", label: t("gitTabHistory"), Icon: History },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setPanelTab(id)}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                  panelTab === id
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-3 w-3" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
        </div>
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
          <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
            <div className="inline-flex min-w-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
              {(
                [
                  { mode: "turns", label: t("turnHistory"), count: snapshots.length },
                  { mode: "working", label: t("workingTree"), count: workingDiffs.length },
                ] as const
              ).map(({ mode, label, count }) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setSubMode(mode);
                    setSelectedId(null);
                  }}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                    subMode === mode
                      ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="truncate">{label}</span>
                  <span className="font-mono text-[10px] opacity-75 tabular-nums">{count}</span>
                </button>
              ))}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <IgnoreWhitespaceButton
                active={ignoreWhitespace}
                onToggle={handleToggleIgnoreWhitespace}
                compact={!isWidePane}
                isZh={isZh}
              />
              <DiffModeSwitch
                viewMode={diffViewMode}
                onChange={handleDiffViewModeChange}
                compact={!isWidePane}
              />
              <button
                type="button"
                onClick={() => void load()}
                title={t("refresh")}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          {/* Main Content: Wide Master-Detail Split vs Narrow Inbox List */}
          {isWidePane ? (
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="flex min-h-0 w-[320px] shrink-0 flex-col border-r border-[var(--border-subtle)]">
                {renderInboxList()}
              </div>
              {renderDiffDetailPane(false)}
            </div>
          ) : (
            renderInboxList()
          )}
        </>
      )}
    </div>
  );
}
