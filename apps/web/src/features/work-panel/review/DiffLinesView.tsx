import {
  Check,
  ChevronDown,
  ChevronRight,
  MessageSquareText,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { highlightCodeLazy } from "../../../lib/lazyHighlight.ts";
import { useAppStore } from "../../../stores/appStore.ts";
import {
  type DiffViewMode,
  extractShikiLineHtmls,
  type InlineDiffComment,
  inferLanguageFromPath,
  type ParsedDiffHunk,
  parseUnifiedDiff,
} from "../diffReviewUtils.ts";
import { buildSplitDiffRows } from "../splitDiffUtils.ts";
import {
  buildDiffCommentLineKey,
  type DiffInlineComment,
  type NewDiffInlineComment,
} from "./diffInlineComments.ts";
import type { DiffLinesSummary, HunkFoldCommand } from "./reviewUtils.tsx";

export interface DiffLinesViewProps {
  diff: string;
  relPath: string;
  viewMode: DiffViewMode;
  ignoreWhitespace: boolean;
  foldCommand: HunkFoldCommand | null;
  onSummaryChange?: (summary: DiffLinesSummary) => void;
  commentsByLine?: Map<string, DiffInlineComment[]>;
  onAddLineComment?: (item: NewDiffInlineComment) => void;
  onRemoveLineComment?: (id: string) => void;
  /** @deprecated Prefer `commentsByLine` */
  comments?: InlineDiffComment[];
  /** @deprecated Prefer `onAddLineComment` */
  onAddComment?: (item: Omit<InlineDiffComment, "id">) => void;
  /** @deprecated Prefer `onRemoveLineComment` */
  onRemoveComment?: (id: string) => void;
  onRevertHunk?: (hunk: ParsedDiffHunk) => void;
}

interface DisplayLineComment {
  id: string;
  side: "new" | "old";
  lineNumber: number;
  comment: string;
}

export const DiffLinesView = memo(function DiffLinesView({
  diff,
  relPath,
  viewMode,
  ignoreWhitespace,
  foldCommand,
  onSummaryChange,
  commentsByLine,
  onAddLineComment,
  onRemoveLineComment,
  comments,
  onAddComment,
  onRemoveComment,
  onRevertHunk,
}: DiffLinesViewProps) {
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
  const draftInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (draftTarget) {
      draftInputRef.current?.focus();
    }
  }, [draftTarget]);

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
    () => (comments ? comments.filter((c) => c.relPath === relPath) : []),
    [comments, relPath],
  );

  const canAcceptComments = Boolean(onAddLineComment || onAddComment);

  const getLineComments = (side: "new" | "old", lineNumber: number): DisplayLineComment[] => {
    const result: DisplayLineComment[] = [];
    const seenIds = new Set<string>();
    if (commentsByLine) {
      const fromMap = commentsByLine.get(buildDiffCommentLineKey(relPath, side, lineNumber));
      if (fromMap) {
        for (const item of fromMap) {
          seenIds.add(item.id);
          result.push({
            id: item.id,
            side: item.side,
            lineNumber: item.lineNumber,
            comment: item.comment,
          });
        }
      }
    }
    for (const legacy of fileComments) {
      if (legacy.side === side && legacy.lineNo === lineNumber && !seenIds.has(legacy.id)) {
        result.push({
          id: legacy.id,
          side: legacy.side,
          lineNumber: legacy.lineNo,
          comment: legacy.comment,
        });
      }
    }
    return result;
  };

  if (parsed.hunks.length === 0) {
    return (
      <pre className="m-0 p-3 font-mono text-[11.5px] leading-relaxed text-[var(--text-muted)]">
        {diff}
      </pre>
    );
  }

  const openDraftForLine = (
    lineId: string,
    lineNo: number,
    side: "new" | "old",
    codeLine: string,
  ) => {
    if (!canAcceptComments) return;
    setDraftTarget({ lineId, lineNo, side, codeLine });
    setDraftText("");
  };

  const submitDraft = () => {
    const trimmed = draftText.trim();
    if (!draftTarget || !trimmed) return;
    if (onAddLineComment) {
      onAddLineComment({
        filePath: relPath,
        side: draftTarget.side,
        lineNumber: draftTarget.lineNo,
        codeExcerpt: draftTarget.codeLine,
        comment: trimmed,
      });
    } else if (onAddComment) {
      onAddComment({
        relPath,
        lineNo: draftTarget.lineNo,
        side: draftTarget.side,
        codeLine: draftTarget.codeLine,
        comment: trimmed,
      });
    }
    setDraftTarget(null);
    setDraftText("");
  };

  const handleRemoveComment = (id: string) => {
    if (onRemoveLineComment) {
      onRemoveLineComment(id);
    } else {
      onRemoveComment?.(id);
    }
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
    items: DisplayLineComment[],
    isDraftHere: boolean,
    submitLabelKey: "diffAddCommentBtn" | "diffSaveComment",
  ) => (
    <>
      {items.map((item) => (
        <div
          key={item.id}
          className="mx-3 my-1 flex items-start justify-between gap-2 rounded-lg border border-[var(--accent-neutral)]/40 bg-[var(--bg-surface)] px-2.5 py-1.5 font-sans text-[11.5px] text-[var(--text-primary)] shadow-xs"
        >
          <div className="flex min-w-0 flex-1 items-start gap-1.5">
            <MessageSquareText className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent)]" />
            <div className="min-w-0 flex-1">
              <span className="mr-1.5 rounded bg-[var(--ds-tile)] px-1 py-px font-mono text-[10px] text-[var(--text-muted)]">
                {item.side === "old" ? `old L${item.lineNumber}` : `L${item.lineNumber}`}
              </span>
              <span className="whitespace-pre-wrap break-words">{item.comment}</span>
            </div>
          </div>
          {(onRemoveLineComment || onRemoveComment) && (
            <button
              type="button"
              onClick={() => handleRemoveComment(item.id)}
              title={t("delete")}
              aria-label={t("delete")}
              className="shrink-0 rounded p-0.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      ))}
      {isDraftHere && draftTarget && (
        <div className="mx-3 my-1.5 rounded-lg border border-[var(--accent-neutral)] bg-[var(--bg-surface)] p-2 font-sans shadow-xs">
          <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
            <span className="font-mono">
              {draftTarget.side === "old" ? `old L${draftTarget.lineNo}` : `L${draftTarget.lineNo}`}
            </span>
            <span>
              {isZh
                ? "Enter 保存 · Shift+Enter 换行 · Esc 取消"
                : "Enter save · Shift+Enter newline · Esc cancel"}
            </span>
          </div>
          <textarea
            ref={draftInputRef}
            rows={2}
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Escape") {
                e.preventDefault();
                setDraftTarget(null);
              } else if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submitDraft();
              }
            }}
            placeholder={t("diffCommentPlaceholder")}
            className="w-full resize-none rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
          />
          <div className="mt-1.5 flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setDraftTarget(null)}
              className="rounded px-2 py-0.5 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={!draftText.trim()}
              onClick={submitDraft}
              className="rounded bg-[var(--accent-neutral)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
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
                      ? getLineComments("old", leftLine.oldLineNo)
                      : [];
                  const rightComments =
                    rightLine && rightLine.newLineNo !== null && rightLine.kind !== "meta"
                      ? getLineComments("new", rightLine.newLineNo)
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
                                canAcceptComments &&
                                  leftLine &&
                                  leftLine.oldLineNo !== null &&
                                  leftLine.kind === "del",
                              ),
                              hasComments: leftComments.length > 0,
                              prefix: leftLine?.kind === "del" ? "-" : " ",
                            },
                            {
                              side: "new" as const,
                              line: rightLine,
                              cls: rightCls,
                              lineNo: rightLine?.newLineNo ?? null,
                              canComment: Boolean(
                                canAcceptComments &&
                                  rightLine &&
                                  rightLine.newLineNo !== null &&
                                  rightLine.kind !== "meta",
                              ),
                              hasComments: rightComments.length > 0,
                              prefix: rightLine?.kind === "add" ? "+" : " ",
                            },
                          ] as const
                        ).map(({ side, line, cls, lineNo, canComment, hasComments, prefix }) => (
                          <div key={side} className={`group flex min-w-0 items-start ${cls}`}>
                            <div className="flex w-12 shrink-0 select-none items-center justify-end gap-0.5 pr-1.5 text-[10px] text-[var(--text-muted)]/80 tabular-nums">
                              {canComment && line && lineNo !== null ? (
                                <button
                                  type="button"
                                  title={t("diffAddInlineComment")}
                                  aria-label={t("diffAddInlineComment")}
                                  onClick={() =>
                                    openDraftForLine(line.id, lineNo, side, line.content)
                                  }
                                  className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded bg-[var(--accent-neutral)] text-[var(--accent-contrast)] transition-opacity ${
                                    hasComments || draftTarget?.lineId === line.id
                                      ? "opacity-100"
                                      : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                  }`}
                                >
                                  <Plus className="h-2.5 w-2.5" />
                                </button>
                              ) : (
                                <span className="w-3.5 shrink-0" />
                              )}
                              {canComment && line && lineNo !== null ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openDraftForLine(line.id, lineNo, side, line.content)
                                  }
                                  title={t("diffAddInlineComment")}
                                  className="w-7 text-right transition-colors hover:text-[var(--text-primary)]"
                                >
                                  {lineNo}
                                </button>
                              ) : (
                                <span className="w-7 text-right">{lineNo ?? ""}</span>
                              )}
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
                  const canComment =
                    canAcceptComments && effectiveLineNo !== null && line.kind !== "meta";
                  const lineComments =
                    effectiveLineNo !== null && line.kind !== "meta"
                      ? getLineComments(side, effectiveLineNo)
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
                          {canComment && effectiveLineNo !== null ? (
                            <button
                              type="button"
                              title={t("diffAddInlineComment")}
                              aria-label={t("diffAddInlineComment")}
                              onClick={() =>
                                openDraftForLine(line.id, effectiveLineNo, side, line.content)
                              }
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[var(--accent-neutral)] text-[var(--accent-contrast)] transition-opacity ${
                                lineComments.length > 0 || isDraftHere
                                  ? "opacity-100"
                                  : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                              }`}
                            >
                              <Plus className="h-2.5 w-2.5" />
                            </button>
                          ) : (
                            <span className="w-4 shrink-0" />
                          )}
                          {canComment && effectiveLineNo !== null ? (
                            <button
                              type="button"
                              onClick={() =>
                                openDraftForLine(line.id, effectiveLineNo, side, line.content)
                              }
                              title={t("diffAddInlineComment")}
                              className="w-8 text-right transition-colors hover:text-[var(--text-primary)]"
                            >
                              {effectiveLineNo}
                            </button>
                          ) : (
                            <span className="w-8 text-right">{effectiveLineNo ?? ""}</span>
                          )}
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
