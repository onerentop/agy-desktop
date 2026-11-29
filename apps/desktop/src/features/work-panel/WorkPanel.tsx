import type {
  FileTreeNode,
  PreviewChoiceSelection,
  PreviewConsoleEntry,
  PreviewTabState,
  PreviewTabsState,
  ProjectRoot,
  ReviewSnapshot,
  Session,
  SessionArtifact,
  Turn,
  WorkingTreeDiffEntry,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  AlignJustify,
  ArrowLeft,
  ArrowRight,
  Bug,
  CaseSensitive,
  Check,
  ChevronDown,
  ChevronRight,
  Code,
  Columns2,
  Copy,
  Crosshair,
  ExternalLink,
  Eye,
  File,
  FileSearch,
  Flame,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommit,
  GitMerge,
  Globe,
  Image as ImageIcon,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Pencil,
  Plus,
  RefreshCw,
  Regex,
  RotateCcw,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { highlightCodeLazy } from "../../lib/lazyHighlight.ts";
import { useAppStore, type WorkPanelTab } from "../../stores/appStore.ts";
import { FileAttachmentCard, isPreviewableDocumentPath } from "../chat/FileAttachmentCard.tsx";
import { ImageLightboxModal } from "../chat/ImageLightboxModal.tsx";
import { MarkdownRenderer, ShikiCodeView } from "../chat/MarkdownRenderer.tsx";
import { SandboxedPluginFrame } from "../extensions/SandboxedPluginFrame.tsx";
import {
  buildSingleHunkPatch,
  formatHunkRevertPrompt,
  formatInlineReviewPrompt,
  type InlineDiffComment,
  type ParsedDiffHunk,
  parseUnifiedDiff,
} from "./diffReviewUtils.ts";
import { formatConsoleErrorsPrompt, formatPickedElementPrompt } from "./previewPromptUtils.ts";
import { buildSplitDiffRows } from "./splitDiffUtils.ts";
import { WorkersTab } from "./WorkersTab.tsx";

function countDiffStats(diffText: string): { add: number; del: number } {
  let add = 0;
  let del = 0;
  for (const line of diffText.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) add += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) del += 1;
  }
  return { add, del };
}

function inferLanguageFromPath(relPath: string): string {
  const lower = relPath.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot === -1) return "text";
  const ext = lower.slice(dot + 1);
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "tsx",
    js: "javascript",
    jsx: "jsx",
    mjs: "javascript",
    cjs: "javascript",
    rs: "rust",
    py: "python",
    json: "json",
    md: "markdown",
    css: "css",
    scss: "scss",
    html: "html",
    xml: "xml",
    yaml: "yaml",
    yml: "yaml",
    toml: "toml",
    sh: "bash",
    bash: "bash",
    ps1: "powershell",
    sql: "sql",
    go: "go",
    java: "java",
    kt: "kotlin",
    c: "c",
    cpp: "cpp",
    h: "c",
    hpp: "cpp",
  };
  return map[ext] ?? "text";
}

function filterTreeNodes(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: FileTreeNode[] = [];
  for (const node of nodes) {
    if (node.isDir) {
      const matchedChildren = node.children ? filterTreeNodes(node.children, q) : [];
      if (node.name.toLowerCase().includes(q) || matchedChildren.length > 0) {
        out.push({ ...node, children: matchedChildren });
      }
    } else if (node.name.toLowerCase().includes(q) || node.relPath.toLowerCase().includes(q)) {
      out.push(node);
    }
  }
  return out;
}

function extractShikiLineHtmls(shikiHtml: string | null): string[] | null {
  if (!shikiHtml) return null;
  const codeMatch = shikiHtml.match(/<code[^>]*>([\s\S]*?)<\/code>/);
  if (!codeMatch) return null;
  const inner = codeMatch[1] ?? "";
  const lines: string[] = [];
  const lineRe = /<span class="line">([\s\S]*?)<\/span>(?=\n|$)/g;
  for (let m = lineRe.exec(inner); m !== null; m = lineRe.exec(inner)) {
    lines.push(m[1] ?? "");
  }
  return lines.length > 0 ? lines : null;
}

function DiffLinesView({
  diff,
  relPath,
  comments,
  onAddComment,
  onRemoveComment,
  onRevertHunk,
}: {
  diff: string;
  relPath: string;
  comments: InlineDiffComment[];
  onAddComment: (item: Omit<InlineDiffComment, "id">) => void;
  onRemoveComment: (id: string) => void;
  onRevertHunk?: (hunk: ParsedDiffHunk) => void;
}) {
  const { t } = useTranslation();
  const resolvedIsDark = useAppStore((s) => s.resolvedIsDark);
  const parsed = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const [viewMode, setViewMode] = useState<"unified" | "split">("unified");
  const [draftTarget, setDraftTarget] = useState<{
    lineId: string;
    lineNo: number;
    side: "new" | "old";
    codeLine: string;
  } | null>(null);
  const [draftText, setDraftText] = useState("");
  const [reviewedHunks, setReviewedHunks] = useState<Record<number, boolean>>({});
  const [highlightedByLineId, setHighlightedByLineId] = useState<Record<string, string>>({});

  useEffect(() => {
    if (relPath) {
      setDraftTarget(null);
      setDraftText("");
      setReviewedHunks({});
    }
  }, [relPath]);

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
    return <pre className="m-0 p-3 font-mono text-[11.5px] text-[var(--text-muted)]">{diff}</pre>;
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

  return (
    <div className="flex flex-col divide-y divide-[var(--border-subtle)]/70 font-mono text-[11.5px]">
      {/* Diff View Mode Switcher Header */}
      <div className="flex items-center justify-between gap-2 bg-[var(--bg-surface)]/80 px-2.5 py-1 font-sans text-[11px]">
        <span className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">{relPath}</span>
        <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => setViewMode("unified")}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
              viewMode === "unified"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-sm"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <AlignJustify className="h-2.5 w-2.5" />
            <span>{t("diffViewUnified")}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("split")}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
              viewMode === "split"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-sm"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Columns2 className="h-2.5 w-2.5" />
            <span>{t("diffViewSplit")}</span>
          </button>
        </div>
      </div>

      {parsed.hunks.map((hunk) => {
        const isReviewed = Boolean(reviewedHunks[hunk.index]);
        const splitRows = viewMode === "split" ? buildSplitDiffRows(hunk.lines) : [];
        return (
          <div key={`${relPath}-h-${hunk.index}`}>
            {/* Hunk Header Bar */}
            <div className="flex items-center justify-between gap-2 bg-[var(--ds-tile)]/80 px-2.5 py-1 text-[10.5px]">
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
                <span className="shrink-0 text-[var(--status-success)]">+{hunk.addCount}</span>
                <span className="shrink-0 text-[var(--status-error)]">-{hunk.delCount}</span>
              </button>
              <div className="flex shrink-0 items-center gap-1 font-sans">
                <button
                  type="button"
                  onClick={() =>
                    setReviewedHunks((prev) => ({ ...prev, [hunk.index]: !prev[hunk.index] }))
                  }
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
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
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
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
                      <div className="grid min-w-[540px] grid-cols-2 divide-x divide-[var(--border-subtle)]/70 leading-relaxed">
                        {/* Left (Old) column */}
                        <div className={`group flex min-w-0 items-start ${leftCls}`}>
                          <div className="flex w-12 shrink-0 select-none items-center justify-end gap-0.5 pr-1.5 text-[10px] text-[var(--text-muted)]/80 tabular-nums">
                            {leftLine && leftLine.oldLineNo !== null && leftLine.kind === "del" ? (
                              <button
                                type="button"
                                title={t("diffAddInlineComment")}
                                onClick={() => {
                                  if (leftLine.oldLineNo === null) return;
                                  setDraftTarget({
                                    lineId: leftLine.id,
                                    lineNo: leftLine.oldLineNo,
                                    side: "old",
                                    codeLine: leftLine.content,
                                  });
                                  setDraftText("");
                                }}
                                className="flex h-3.5 w-3.5 items-center justify-center rounded bg-[var(--accent-neutral)] text-[var(--accent-contrast)] opacity-0 transition-opacity group-hover:opacity-100"
                              >
                                <Plus className="h-2.5 w-2.5" />
                              </button>
                            ) : (
                              <span className="w-3.5" />
                            )}
                            <span className="w-7 text-right">{leftLine?.oldLineNo ?? ""}</span>
                          </div>
                          <span className="selectable-content min-w-0 flex-1 overflow-x-hidden pr-2 whitespace-pre text-[var(--text-primary)]">
                            {leftLine
                              ? renderCodeCellContent(
                                  leftLine.id,
                                  leftLine.kind === "del" ? "-" : " ",
                                  leftLine.content,
                                )
                              : " "}
                          </span>
                        </div>

                        {/* Right (New) column */}
                        <div className={`group flex min-w-0 items-start ${rightCls}`}>
                          <div className="flex w-12 shrink-0 select-none items-center justify-end gap-0.5 pr-1.5 text-[10px] text-[var(--text-muted)]/80 tabular-nums">
                            {rightLine &&
                            rightLine.newLineNo !== null &&
                            rightLine.kind !== "meta" ? (
                              <button
                                type="button"
                                title={t("diffAddInlineComment")}
                                onClick={() => {
                                  if (rightLine.newLineNo === null) return;
                                  setDraftTarget({
                                    lineId: rightLine.id,
                                    lineNo: rightLine.newLineNo,
                                    side: "new",
                                    codeLine: rightLine.content,
                                  });
                                  setDraftText("");
                                }}
                                className="flex h-3.5 w-3.5 items-center justify-center rounded bg-[var(--accent-neutral)] text-[var(--accent-contrast)] opacity-0 transition-opacity group-hover:opacity-100"
                              >
                                <Plus className="h-2.5 w-2.5" />
                              </button>
                            ) : (
                              <span className="w-3.5" />
                            )}
                            <span className="w-7 text-right">{rightLine?.newLineNo ?? ""}</span>
                          </div>
                          <span className="selectable-content min-w-0 flex-1 overflow-x-hidden pr-2 whitespace-pre text-[var(--text-primary)]">
                            {rightLine
                              ? renderCodeCellContent(
                                  rightLine.id,
                                  rightLine.kind === "add" ? "+" : " ",
                                  rightLine.content,
                                )
                              : " "}
                          </span>
                        </div>
                      </div>

                      {rowComments.map((item) => (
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
                              {t("diffAddCommentBtn")}
                            </button>
                          </div>
                        </div>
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
                        className={`group flex items-start leading-relaxed hover:brightness-110 ${rowCls}`}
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
                              className="flex h-4 w-4 items-center justify-center rounded bg-[var(--accent-neutral)] text-[var(--accent-contrast)] opacity-0 transition-opacity group-hover:opacity-100"
                            >
                              <Plus className="h-2.5 w-2.5" />
                            </button>
                          ) : (
                            <span className="w-4" />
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

                      {lineComments.map((item) => (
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
                              {t("diffSaveComment")}
                            </button>
                          </div>
                        </div>
                      )}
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
}

function ReviewTab({
  session,
  projectPath,
  mainProjectPath,
}: {
  session: Session | null;
  projectPath: string | null;
  mainProjectPath: string | null;
}) {
  const { t } = useTranslation();
  const sessionId = session?.id ?? null;
  const turns = useAppStore((s) => s.turns);
  const worktreeStatusBySession = useAppStore((s) => s.worktreeStatusBySession);
  const refreshWorktreeStatus = useAppStore((s) => s.refreshWorktreeStatus);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const openWorktreeMergeModal = useAppStore((s) => s.openWorktreeMergeModal);
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const showToast = useAppStore((s) => s.showToast);

  const [subMode, setSubMode] = useState<"turns" | "working">("turns");
  const [snapshots, setSnapshots] = useState<ReviewSnapshot[]>([]);
  const [workingDiffs, setWorkingDiffs] = useState<WorkingTreeDiffEntry[]>([]);
  const [isGitRepo, setIsGitRepo] = useState<boolean>(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedPaths, setCheckedPaths] = useState<Record<string, boolean>>({});
  const [commitMsg, setCommitMsg] = useState("");
  const [inlineComments, setInlineComments] = useState<InlineDiffComment[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmCleanup, setConfirmCleanup] = useState(false);

  const loadSeqRef = useRef(0);

  useEffect(() => {
    if (sessionId !== undefined) {
      setConfirmCleanup(false);
      setSelectedId(null);
      setCommitMsg("");
      setInlineComments([]);
    }
  }, [sessionId]);

  const handleAddInlineComment = (item: Omit<InlineDiffComment, "id">) => {
    setInlineComments((prev) => [...prev, { ...item, id: `dc-${Date.now()}-${prev.length}` }]);
  };

  const handleRemoveInlineComment = (id: string) => {
    setInlineComments((prev) => prev.filter((c) => c.id !== id));
  };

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

  const handleRevertHunk = async (relPath: string, hunk: ParsedDiffHunk) => {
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
  };

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (!projectPath) {
      setIsGitRepo(false);
      setSnapshots([]);
      setWorkingDiffs([]);
      return;
    }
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
  }, [projectPath, sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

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

  if (!projectPath) {
    return <div className="p-4 text-xs text-[var(--text-secondary)]">{t("noWorkspaceTemp")}</div>;
  }

  if (!isGitRepo) {
    return <div className="p-4 text-xs text-[var(--text-secondary)]">{t("notGitRepo")}</div>;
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

  const selectedSnap = snapshots.find((s) => s.id === selectedId) ?? snapshots[0] ?? null;
  const selectedWorking =
    workingDiffs.find((w) => w.relPath === selectedId) ?? workingDiffs[0] ?? null;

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

  return (
    <div className="flex h-full flex-col">
      {/* Worktree Management Toolbar (for isolated worktree sessions) */}
      {isWorktreeSession && session && (
        <div className="flex flex-col gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2.5 text-xs">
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
              <span className="shrink-0 font-mono text-[10.5px] text-[var(--text-secondary)]">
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
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <RefreshCw className="h-3 w-3" />
                <span>{t("wtSyncFromProject")}</span>
              </button>
              <button
                type="button"
                disabled={busy || wtStatus?.exists === false}
                onClick={() => openWorktreeMergeModal(session.id)}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                <GitMerge className="h-3 w-3" />
                <span>{t("wtMergeIntoProject")}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCleanupWorktree()}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] disabled:opacity-40 ${
                  confirmCleanup
                    ? "bg-[var(--status-error)] font-medium text-white hover:opacity-90"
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

      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
        <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-sidebar)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSubMode("turns")}
            className={`rounded-md px-2 py-1 ${
              subMode === "turns"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {t("turnHistory")} ({snapshots.length})
          </button>
          <button
            type="button"
            onClick={() => setSubMode("working")}
            className={`rounded-md px-2 py-1 ${
              subMode === "working"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {t("workingTree")} ({workingDiffs.length})
          </button>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          title={t("refresh")}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {subMode === "turns" ? (
          snapshots.length === 0 ? (
            <div className="p-4 text-xs text-[var(--text-muted)]">{t("noTurnSnapshots")}</div>
          ) : (
            <>
              <div className="max-h-56 shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] p-2">
                {groupedTurns.map((group, idx) => {
                  const allRolledBack = group.items.every((item) => item.rolledBack);
                  const seqLabel = group.seq > 0 ? group.seq : groupedTurns.length - idx;
                  return (
                    <div key={group.turnId} className="mb-2.5 last:mb-0">
                      <div className="mb-1 flex items-center justify-between rounded-md bg-[var(--ds-tile)] px-2 py-1 text-[11px]">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-[var(--text-primary)]">
                            {t("turnLabel", { seq: seqLabel })}
                          </span>
                          <span className="font-mono text-[10px]">
                            <span className="text-[var(--status-success)]">+{group.add}</span>{" "}
                            <span className="text-[var(--status-error)]">-{group.del}</span>
                          </span>
                        </div>
                        {!allRolledBack && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRollbackTurn(group.turnId)}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>{t("rollbackTurn")}</span>
                          </button>
                        )}
                      </div>
                      <div className="flex flex-col gap-0.5 pl-1">
                        {group.items.map((snap) => {
                          const stats = countDiffStats(snap.diffHunks.join("\n"));
                          return (
                            <div
                              key={snap.id}
                              className={`flex items-center justify-between rounded-md px-2 py-1 text-xs ${
                                selectedSnap?.id === snap.id
                                  ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => setSelectedId(snap.id)}
                                className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left"
                              >
                                <span
                                  className={`w-4 shrink-0 font-mono text-[10px] font-semibold ${
                                    snap.op === "added"
                                      ? "text-[var(--status-success)]"
                                      : snap.op === "deleted"
                                        ? "text-[var(--status-error)]"
                                        : "text-[var(--status-warning)]"
                                  }`}
                                >
                                  {snap.op[0]?.toUpperCase()}
                                </span>
                                <span className="truncate font-mono">{snap.relPath}</span>
                              </button>
                              <div className="ml-1 flex shrink-0 items-center gap-1.5">
                                <span className="font-mono text-[10px]">
                                  <span className="text-[var(--status-success)]">+{stats.add}</span>{" "}
                                  <span className="text-[var(--status-error)]">-{stats.del}</span>
                                </span>
                                {snap.rolledBack ? (
                                  <span className="text-[10px] text-[var(--text-muted)]">
                                    {t("rolledBackTag")}
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleRollbackSnapshot(snap)}
                                    title={t("rollbackFile")}
                                    className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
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
              <div className="min-h-0 flex-1 overflow-auto bg-[var(--bg-sidebar)]">
                {selectedSnap && (
                  <DiffLinesView
                    diff={selectedSnap.diffHunks.join("\n") || "(empty diff)"}
                    relPath={selectedSnap.relPath}
                    comments={inlineComments}
                    onAddComment={handleAddInlineComment}
                    onRemoveComment={handleRemoveInlineComment}
                    onRevertHunk={(hunk) => handleRevertHunk(selectedSnap.relPath, hunk)}
                  />
                )}
              </div>
            </>
          )
        ) : workingDiffs.length === 0 ? (
          <div className="p-4 text-xs text-[var(--text-muted)]">{t("workingTreeClean")}</div>
        ) : (
          <>
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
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
                  className="accent-[var(--accent-neutral)]"
                />
                <span>{t("selectAllFiles")}</span>
              </label>
              <span>
                {t("selectedFilesCount", {
                  selected: selectedWorkingPaths.length,
                  total: workingDiffs.length,
                })}
              </span>
            </div>

            <div className="max-h-48 shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] p-2">
              {workingDiffs.map((entry) => {
                const stats = countDiffStats(entry.diff);
                return (
                  <div
                    key={entry.relPath}
                    className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs ${
                      selectedWorking?.relPath === entry.relPath
                        ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(checkedPaths[entry.relPath])}
                      onChange={(e) =>
                        setCheckedPaths((prev) => ({ ...prev, [entry.relPath]: e.target.checked }))
                      }
                      className="shrink-0 accent-[var(--accent-neutral)]"
                    />
                    <button
                      type="button"
                      onClick={() => setSelectedId(entry.relPath)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 py-0.5 text-left"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`w-4 shrink-0 font-mono text-[10px] font-semibold uppercase ${
                            entry.status === "added" || entry.status === "untracked"
                              ? "text-[var(--status-success)]"
                              : entry.status === "deleted"
                                ? "text-[var(--status-error)]"
                                : "text-[var(--status-warning)]"
                          }`}
                        >
                          {entry.status[0]}
                        </span>
                        <span className="truncate font-mono">{entry.relPath}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px]">
                        <span className="text-[var(--status-success)]">+{stats.add}</span>{" "}
                        <span className="text-[var(--status-error)]">-{stats.del}</span>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-[var(--bg-sidebar)]">
              {selectedWorking && (
                <DiffLinesView
                  diff={selectedWorking.diff || "(no diff)"}
                  relPath={selectedWorking.relPath}
                  comments={inlineComments}
                  onAddComment={handleAddInlineComment}
                  onRemoveComment={handleRemoveInlineComment}
                  onRevertHunk={(hunk) => handleRevertHunk(selectedWorking.relPath, hunk)}
                />
              )}
            </div>
          </>
        )}
      </div>

      {/* Inline Diff Review Comments Queue Bar */}
      {inlineComments.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--accent-neutral)]/40 bg-[var(--ds-tile)] px-2.5 py-1.5 text-[11px]">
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
              className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {t("diffInsertToComposer")}
            </button>
            <button
              type="button"
              disabled={!sessionId}
              onClick={() => void handleDispatchInlineReview(true)}
              className="inline-flex items-center gap-1 rounded bg-[var(--accent-neutral)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Send className="h-2.5 w-2.5" />
              <span>{t("diffSendReviewToAgent")}</span>
            </button>
            <button
              type="button"
              title={t("clear")}
              onClick={() => setInlineComments([])}
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Commit Bar */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] p-2.5">
        <div className="flex gap-1.5">
          <input
            type="text"
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") void handleCommit();
            }}
            placeholder={t("commitPlaceholder")}
            className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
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
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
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
    </div>
  );
}

const EMPTY_ARTIFACTS: SessionArtifact[] = [];
const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|ico)$/i;
const MARKDOWN_FILE_EXT_RE = /\.(md|mdx|markdown)$/i;

interface ContentSearchMatchItem {
  relPath: string;
  lineNo: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
}

function FilesTab({ projectPath, roots }: { projectPath: string | null; roots: ProjectRoot[] }) {
  const { t } = useTranslation();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const artifacts =
    useAppStore((s) => (activeSessionId ? s.artifactsBySession[activeSessionId] : undefined)) ??
    EMPTY_ARTIFACTS;
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const selectedFile = useAppStore((s) => s.workPanelSelectedFile);
  const setSelectedFile = useAppStore((s) => s.setWorkPanelSelectedFile);
  const revealProjectInFolder = useAppStore((s) => s.revealProjectInFolder);
  const openLocalHtmlInPreview = useAppStore((s) => s.openLocalHtmlInPreview);
  const previewDocumentInWorkPanel = useAppStore((s) => s.previewDocumentInWorkPanel);
  const showToast = useAppStore((s) => s.showToast);
  const searchFocusNonce = useAppStore((s) => s.workPanelFilesSearchFocusNonce);

  const [activeRootPath, setActiveRootPath] = useState<string | null>(projectPath);
  const [tree, setTree] = useState<FileTreeNode[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [searchMode, setSearchMode] = useState<"name" | "content">("name");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [contentSearching, setContentSearching] = useState(false);
  const [contentMatches, setContentMatches] = useState<ContentSearchMatchItem[]>([]);
  const [contentSearchMeta, setContentSearchMeta] = useState<{
    scannedFiles: number;
    truncated: boolean;
    error?: string;
  } | null>(null);

  const [fileContent, setFileContent] = useState<string>("");
  const [editDraft, setEditDraft] = useState<string>("");
  const [isEditing, setIsEditing] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [mdViewMode, setMdViewMode] = useState<"rendered" | "source">("rendered");
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageLightboxOpen, setImageLightboxOpen] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [lineStart, setLineStart] = useState("");
  const [lineEnd, setLineEnd] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const handledSearchNonceRef = useRef(searchFocusNonce);

  useEffect(() => {
    setActiveRootPath(projectPath);
  }, [projectPath]);

  const effectiveRoot = activeRootPath ?? projectPath;

  // Respond to Ctrl+Shift+F global workspace content search shortcut
  useEffect(() => {
    if (searchFocusNonce === handledSearchNonceRef.current) return;
    handledSearchNonceRef.current = searchFocusNonce;
    setSearchMode("content");
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, [searchFocusNonce]);

  const loadTree = useCallback(() => {
    if (!effectiveRoot) {
      setTree([]);
      return;
    }
    void window.agyDesktop.files
      .listTree(effectiveRoot, undefined, 4)
      .then(setTree)
      .catch(() => setTree([]));
  }, [effectiveRoot]);

  useEffect(() => {
    loadTree();
  }, [loadTree]);

  const isSelectedImage = Boolean(selectedFile && IMAGE_FILE_EXT_RE.test(selectedFile));
  const isSelectedOfficeDoc = Boolean(selectedFile && isPreviewableDocumentPath(selectedFile));
  const isSelectedMarkdown = Boolean(selectedFile && MARKDOWN_FILE_EXT_RE.test(selectedFile));

  const runContentSearch = useCallback(async () => {
    const q = searchQuery.trim();
    if (!effectiveRoot || !q) {
      setContentMatches([]);
      setContentSearchMeta(null);
      return;
    }
    setContentSearching(true);
    try {
      const res = await window.agyDesktop.files.searchContent({
        projectPath: effectiveRoot,
        query: q,
        isRegex: searchRegex,
        caseSensitive: searchCaseSensitive,
        maxMatches: 200,
      });
      setContentMatches(res.matches);
      setContentSearchMeta({
        scannedFiles: res.scannedFiles,
        truncated: res.truncated,
        error: res.error,
      });
    } catch (err) {
      setContentMatches([]);
      setContentSearchMeta({
        scannedFiles: 0,
        truncated: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setContentSearching(false);
    }
  }, [effectiveRoot, searchQuery, searchRegex, searchCaseSensitive]);

  useEffect(() => {
    setIsEditing(false);
    setEditDraft("");
    setImagePreviewUrl(null);
    setImageLightboxOpen(false);
    setReadError(null);
    if (!effectiveRoot || !selectedFile) {
      setFileContent("");
      return;
    }

    let active = true;
    if (IMAGE_FILE_EXT_RE.test(selectedFile)) {
      setFileContent("");
      void window.agyDesktop.files
        .readImageDataUrl(selectedFile, effectiveRoot)
        .then((res) => {
          if (!active) return;
          if (res.ok && res.dataUrl) {
            setImagePreviewUrl(res.dataUrl);
          } else {
            setReadError(res.error ?? "Failed to load image preview");
          }
        })
        .catch((err: unknown) => {
          if (active) setReadError(err instanceof Error ? err.message : String(err));
        });
      return () => {
        active = false;
      };
    }

    if (isPreviewableDocumentPath(selectedFile)) {
      setFileContent("");
      return () => {
        active = false;
      };
    }

    void window.agyDesktop.files
      .readText(effectiveRoot, selectedFile)
      .then((res) => {
        if (!active) return;
        const text = res.content + (res.truncated ? "\n\n... [truncated]" : "");
        setFileContent(text);
        setEditDraft(res.content);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setReadError(err instanceof Error ? err.message : String(err));
        setFileContent("");
      });
    return () => {
      active = false;
    };
  }, [effectiveRoot, selectedFile]);

  const handleSaveEditedFile = useCallback(async () => {
    if (!effectiveRoot || !selectedFile || savingFile) return;
    setSavingFile(true);
    try {
      const res = await window.agyDesktop.files.writeText(effectiveRoot, selectedFile, editDraft);
      if (!res.ok) {
        showToast(res.error || t("filesTabSaveFailedToast"), "error");
        return;
      }
      setFileContent(editDraft);
      setIsEditing(false);
      showToast(t("filesTabSavedToast", { path: selectedFile }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("filesTabSaveFailedToast"), "error");
    } finally {
      setSavingFile(false);
    }
  }, [effectiveRoot, selectedFile, editDraft, savingFile, showToast, t]);

  const handleSendFileSelectionToAi = useCallback(() => {
    if (!selectedFile) return;
    const editor = editorRef.current;
    if (isEditing && editor && editor.selectionStart !== editor.selectionEnd) {
      const selectedSnippet = editDraft.slice(editor.selectionStart, editor.selectionEnd).trim();
      if (selectedSnippet) {
        const before = editDraft.slice(0, editor.selectionStart);
        const startLine = before.split("\n").length;
        const endLine = startLine + selectedSnippet.split("\n").length - 1;
        insertComposerText(
          `@${selectedFile}:L${startLine}-L${endLine}\n\`\`\`\n${selectedSnippet}\n\`\`\`\n请帮我优化或修改这段代码：`,
        );
        return;
      }
    }
    const s = Number.parseInt(lineStart, 10);
    const e = Number.parseInt(lineEnd, 10);
    if (Number.isFinite(s) && s >= 1) {
      const suffix = Number.isFinite(e) && e >= s ? `:L${s}-L${e}` : `:L${s}`;
      insertComposerText(`@${selectedFile}${suffix} 请帮我改写这部分代码：`);
    } else {
      insertComposerText(`@${selectedFile} 请帮我审查并优化这个文件：`);
    }
  }, [selectedFile, isEditing, editDraft, lineStart, lineEnd, insertComposerText]);

  const visibleTree = useMemo(
    () => (searchMode === "name" ? filterTreeNodes(tree, searchQuery) : tree),
    [tree, searchQuery, searchMode],
  );

  if (!effectiveRoot) {
    return <div className="p-4 text-xs text-[var(--text-secondary)]">{t("noWorkspaceTemp")}</div>;
  }

  const isFiltering = searchMode === "name" && searchQuery.trim().length > 0;

  const renderNodes = (nodes: FileTreeNode[], depth = 0) =>
    nodes.map((node) => {
      const isOpen = isFiltering || Boolean(expanded[node.relPath]);
      return (
        <div key={node.relPath}>
          <button
            type="button"
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            onClick={() => {
              if (node.isDir) {
                setExpanded((e) => ({ ...e, [node.relPath]: !e[node.relPath] }));
              } else {
                setSelectedFile(node.relPath);
              }
            }}
            className={`flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left text-xs ${
              selectedFile === node.relPath
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            {node.isDir ? (
              <>
                {isOpen ? (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0" />
                )}
                <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" />
              </>
            ) : (
              <>
                <span className="w-3 shrink-0" />
                {IMAGE_FILE_EXT_RE.test(node.name) ? (
                  <ImageIcon className="h-3.5 w-3.5 shrink-0 text-sky-400/80" />
                ) : (
                  <File className="h-3.5 w-3.5 shrink-0 opacity-60" />
                )}
              </>
            )}
            <span className="truncate font-mono text-[11.5px]">{node.name}</span>
          </button>
          {node.isDir && isOpen && node.children && renderNodes(node.children, depth + 1)}
        </div>
      );
    });

  return (
    <div className="flex h-full flex-col">
      {/* Multi-root switcher when project has > 1 roots */}
      {roots.length > 1 && (
        <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1.5 text-xs">
          <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
            {t("workspaceRootSelect")}:
          </span>
          <div className="flex min-w-0 flex-1 flex-wrap gap-1">
            {roots.map((r) => {
              const parts = r.path.replace(/\\/g, "/").split("/").filter(Boolean);
              const label = parts[parts.length - 1] ?? r.path;
              const isSelected = effectiveRoot === r.path;
              return (
                <button
                  key={r.id}
                  type="button"
                  title={r.path}
                  onClick={() => {
                    setActiveRootPath(r.path);
                    setSelectedFile(null);
                    setExpanded({});
                  }}
                  className={`rounded-md px-2 py-0.5 font-mono text-[11px] ${
                    isSelected
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {label}
                  {r.isPrimary ? " ★" : ""}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Session Artifacts Quick Bar (Batch 6: B6-ART-1) */}
      {artifacts.length > 0 && (
        <div className="border-b border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1.5">
          <div className="mb-1 text-[10.5px] font-medium text-[var(--text-muted)]">
            {t("artifactsTitle", { count: artifacts.length })}
          </div>
          <div className="flex flex-wrap gap-1">
            {artifacts.slice(0, 10).map((art) => (
              <button
                key={`${art.sessionId}:${art.path}`}
                type="button"
                title={art.path}
                onClick={() => setSelectedFile(art.path)}
                className={`max-w-[160px] truncate rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] ${
                  selectedFile === art.path
                    ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                }`}
              >
                {art.path.split("/").pop() ?? art.path}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Search Mode Switch + Input + Refresh + Reveal toolbar */}
      <div className="flex flex-col gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
        <div className="flex items-center justify-between gap-1.5">
          <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => setSearchMode("name")}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                searchMode === "name"
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <File className="h-2.5 w-2.5" />
              <span>{t("filesSearchModeName")}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchMode("content");
                window.requestAnimationFrame(() => searchInputRef.current?.focus());
              }}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                searchMode === "content"
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <FileSearch className="h-2.5 w-2.5" />
              <span>{t("filesSearchModeContent")}</span>
            </button>
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={loadTree}
              title={t("refresh")}
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void revealProjectInFolder(effectiveRoot)}
              title={t("openInExplorer")}
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 py-1">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && searchMode === "content") {
                e.preventDefault();
                void runContentSearch();
              }
            }}
            placeholder={
              searchMode === "content"
                ? t("filesContentSearchPlaceholder")
                : t("searchFilesPlaceholder")
            }
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          {searchMode === "content" && (
            <>
              <button
                type="button"
                onClick={() => setSearchCaseSensitive((v) => !v)}
                title={t("filesSearchCaseSensitive")}
                className={`rounded p-0.5 ${
                  searchCaseSensitive
                    ? "bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <CaseSensitive className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setSearchRegex((v) => !v)}
                title={t("filesSearchRegex")}
                className={`rounded p-0.5 ${
                  searchRegex
                    ? "bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Regex className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={contentSearching || !searchQuery.trim()}
                onClick={() => void runContentSearch()}
                className="rounded bg-[var(--accent-neutral)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                {contentSearching ? "..." : t("search")}
              </button>
            </>
          )}
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setContentMatches([]);
                setContentSearchMeta(null);
              }}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Tree OR Full-text Content Search Results */}
      <div className="max-h-56 shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] p-1.5">
        {searchMode === "content" ? (
          contentSearchMeta?.error ? (
            <div className="p-2 text-xs text-[var(--status-error)]">{contentSearchMeta.error}</div>
          ) : contentMatches.length === 0 ? (
            <div className="p-3 text-center text-xs text-[var(--text-muted)]">
              {contentSearching
                ? t("loading")
                : contentSearchMeta
                  ? t("noResults")
                  : t("filesContentSearchHint")}
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {contentSearchMeta && (
                <div className="px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
                  {t("filesContentSearchSummary", {
                    matches: contentMatches.length,
                    files: contentSearchMeta.scannedFiles,
                  })}
                  {contentSearchMeta.truncated ? "+" : ""}
                </div>
              )}
              {contentMatches.map((m) => {
                const before = m.lineText.slice(0, m.matchStart);
                const hit = m.lineText.slice(m.matchStart, m.matchEnd);
                const after = m.lineText.slice(m.matchEnd);
                return (
                  <button
                    key={`${m.relPath}:${m.lineNo}:${m.matchStart}:${m.matchEnd}`}
                    type="button"
                    onClick={() => {
                      setSelectedFile(m.relPath);
                      setLineStart(String(m.lineNo));
                      setLineEnd(String(m.lineNo));
                    }}
                    className={`flex flex-col rounded px-2 py-1 text-left transition-colors ${
                      selectedFile === m.relPath && lineStart === String(m.lineNo)
                        ? "bg-[var(--bg-active)]"
                        : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[10.5px]">
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {m.relPath}
                      </span>
                      <span className="shrink-0 text-[var(--status-running)]">L{m.lineNo}</span>
                    </div>
                    <div className="truncate font-mono text-[10.5px] text-[var(--text-secondary)]">
                      {before}
                      <mark className="rounded bg-amber-400/25 px-0.5 text-[var(--text-primary)]">
                        {hit}
                      </mark>
                      {after}
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : visibleTree.length === 0 ? (
          <div className="p-3 text-center text-xs text-[var(--text-muted)]">{t("noResults")}</div>
        ) : (
          renderNodes(visibleTree)
        )}
      </div>

      {/* Rich File Preview & Inline Canvas Editor Area */}
      <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-sidebar)]">
        {selectedFile ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px]">
              <span className="min-w-0 truncate font-mono text-[var(--text-primary)]">
                {selectedFile}
              </span>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                {!isSelectedImage && !isSelectedOfficeDoc && (
                  <>
                    <input
                      type="number"
                      min={1}
                      value={lineStart}
                      onChange={(e) => setLineStart(e.target.value)}
                      placeholder={t("lineStartPlaceholder")}
                      className="w-12 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none"
                    />
                    <span className="text-[var(--text-muted)]">-</span>
                    <input
                      type="number"
                      min={1}
                      value={lineEnd}
                      onChange={(e) => setLineEnd(e.target.value)}
                      placeholder={t("lineEndPlaceholder")}
                      className="w-12 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const s = Number.parseInt(lineStart, 10);
                        const e = Number.parseInt(lineEnd, 10);
                        if (Number.isFinite(s) && s >= 1) {
                          const suffix = Number.isFinite(e) && e >= s ? `:L${s}-L${e}` : `:L${s}`;
                          insertComposerText(`@${selectedFile}${suffix}`);
                        } else {
                          insertComposerText(`@${selectedFile}`);
                        }
                      }}
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      {lineStart.trim() ? t("insertLineRangeBtn") : t("insertAtPath")}
                    </button>

                    {isSelectedMarkdown && !isEditing && (
                      <button
                        type="button"
                        onClick={() =>
                          setMdViewMode((m) => (m === "rendered" ? "source" : "rendered"))
                        }
                        className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        {mdViewMode === "rendered" ? (
                          <>
                            <Code className="h-3 w-3" />
                            <span>{t("filesTabViewSource")}</span>
                          </>
                        ) : (
                          <>
                            <Eye className="h-3 w-3" />
                            <span>{t("filesTabViewRendered")}</span>
                          </>
                        )}
                      </button>
                    )}

                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          disabled={savingFile}
                          onClick={() => void handleSaveEditedFile()}
                          className="inline-flex items-center gap-1 rounded bg-[var(--accent-neutral)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                        >
                          <Save className="h-3 w-3" />
                          <span>{savingFile ? t("saving") : t("save")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsEditing(false);
                            setEditDraft(fileContent);
                          }}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          {t("cancel")}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditDraft(fileContent);
                          setIsEditing(true);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <Pencil className="h-3 w-3" />
                        <span>{t("filesTabEditBtn")}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleSendFileSelectionToAi}
                      title={t("filesTabAskAiRewrite")}
                      className="inline-flex items-center gap-1 rounded border border-[var(--accent-neutral)]/40 bg-[var(--accent-neutral)]/12 px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--accent-neutral)]/20"
                    >
                      <Sparkles className="h-3 w-3 text-amber-400" />
                      <span>{t("filesTabAskAiRewrite")}</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(selectedFile);
                    setCopiedPath(true);
                    window.setTimeout(() => setCopiedPath(false), 1500);
                  }}
                  title={t("copyPath")}
                  className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {copiedPath ? (
                    <Check className="h-3 w-3 text-[var(--status-success)]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedPath ? t("copied") : t("copyPath")}</span>
                </button>
                {/\.html?$/i.test(selectedFile) && (
                  <button
                    type="button"
                    onClick={() => void openLocalHtmlInPreview(effectiveRoot, selectedFile)}
                    className="inline-flex items-center gap-1 rounded border border-[var(--accent-neutral)]/50 bg-[var(--accent-neutral)]/15 px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--accent-neutral)]/25"
                  >
                    <Globe className="h-3 w-3" />
                    <span>{t("previewOpenHtmlBtn")}</span>
                  </button>
                )}
              </div>
            </div>

            {readError ? (
              <div className="p-3 text-xs text-[var(--status-error)]">{readError}</div>
            ) : isSelectedImage ? (
              <div className="flex flex-1 flex-col items-center justify-center overflow-auto p-4">
                {imagePreviewUrl ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setImageLightboxOpen(true)}
                      className="group relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] shadow-md transition-transform hover:scale-[1.01]"
                    >
                      <img
                        src={imagePreviewUrl}
                        alt={selectedFile}
                        className="max-h-[420px] max-w-full object-contain"
                      />
                    </button>
                    <span className="mt-2 text-[11px] text-[var(--text-muted)]">
                      {t("filesTabClickImageLightbox")}
                    </span>
                    {imageLightboxOpen && (
                      <ImageLightboxModal
                        items={[
                          {
                            src: imagePreviewUrl,
                            label: selectedFile,
                            resolvedPath: selectedFile,
                          },
                        ]}
                        initialIndex={0}
                        onClose={() => setImageLightboxOpen(false)}
                      />
                    )}
                  </>
                ) : (
                  <div className="text-xs text-[var(--text-muted)]">{t("loading")}</div>
                )}
              </div>
            ) : isSelectedOfficeDoc ? (
              <div className="flex flex-1 flex-col items-start gap-3 overflow-auto p-4">
                <FileAttachmentCard
                  attachment={{
                    name: selectedFile.split("/").pop() ?? selectedFile,
                    path: selectedFile,
                    type: "file",
                  }}
                  workspacePath={effectiveRoot}
                  variant="bubble"
                />
                <button
                  type="button"
                  onClick={() =>
                    void previewDocumentInWorkPanel({
                      filePath: selectedFile,
                      workspacePath: effectiveRoot,
                      title: selectedFile.split("/").pop() ?? selectedFile,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>{t("docPreviewBtn")}</span>
                </button>
              </div>
            ) : isEditing ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <textarea
                  ref={editorRef}
                  value={editDraft}
                  onChange={(e) => setEditDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                      e.preventDefault();
                      void handleSaveEditedFile();
                    }
                  }}
                  spellCheck={false}
                  className="min-h-0 flex-1 resize-none bg-[var(--bg-canvas)] p-3 font-mono text-[12px] leading-relaxed text-[var(--text-primary)] outline-none"
                />
                <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-[10.5px] text-[var(--text-muted)]">
                  <span>{t("filesTabEditorHint")}</span>
                  <span className="font-mono">{editDraft.split("\n").length} lines</span>
                </div>
              </div>
            ) : isSelectedMarkdown && mdViewMode === "rendered" ? (
              <div className="selectable-content min-h-0 flex-1 overflow-auto p-4">
                <MarkdownRenderer content={fileContent} />
              </div>
            ) : (
              <ShikiCodeView
                code={fileContent}
                language={inferLanguageFromPath(selectedFile)}
                showLineNumbers
              />
            )}
          </>
        ) : (
          <div className="p-4 text-xs text-[var(--text-muted)]">{t("selectFileHint")}</div>
        )}
      </div>
    </div>
  );
}

function PreviewTab({ suspended }: { suspended: boolean }) {
  const { t } = useTranslation();
  const previewUrl = useAppStore((s) => s.workPanelPreviewUrl);
  const setPreviewUrl = useAppStore((s) => s.setWorkPanelPreviewUrl);
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const refreshActiveTranscript = useAppStore((s) => s.refreshActiveTranscript);
  const showToast = useAppStore((s) => s.showToast);

  const containerRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  const previewUrlRef = useRef(previewUrl);
  previewUrlRef.current = previewUrl;
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const [tabsState, setTabsState] = useState<PreviewTabsState>({
    activeTabId: null,
    tabs: [],
  });
  const [urlInput, setUrlInput] = useState(previewUrl || "http://localhost:5173");
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleEntries, setConsoleEntries] = useState<PreviewConsoleEntry[]>([]);
  const [selectedChoice, setSelectedChoice] = useState<PreviewChoiceSelection | null>(null);
  const [sendingChoice, setSendingChoice] = useState(false);

  const activeTab: PreviewTabState | null =
    tabsState.tabs.find((tab) => tab.tabId === tabsState.activeTabId) ?? tabsState.tabs[0] ?? null;

  const hasTabs = tabsState.tabs.length > 0;
  const hasActiveUrl = previewUrl.trim().length > 0;
  const shouldMount = !suspended && (hasTabs || hasActiveUrl);

  const sendChoiceToActiveSession = useCallback(
    async (choice: PreviewChoiceSelection) => {
      const promptText = (choice.prompt || choice.label).trim();
      if (!promptText) return;
      const targetSessionId = activeSessionIdRef.current;
      if (!targetSessionId) {
        insertComposerText(promptText);
        showToast(t("previewChoiceFilledToast", { label: choice.label }), "success");
        setSelectedChoice(null);
        return;
      }
      setSendingChoice(true);
      try {
        const res = await window.agyDesktop.agent.sendPrompt({
          sessionId: targetSessionId,
          text: promptText,
        });
        await refreshActiveTranscript();
        setSelectedChoice(null);
        showToast(
          res.queued ? t("promptQueued") : t("previewChoiceSentToast", { label: choice.label }),
          "success",
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      } finally {
        setSendingChoice(false);
      }
    },
    [insertComposerText, refreshActiveTranscript, showToast, t],
  );

  useEffect(() => {
    let active = true;
    void window.agyDesktop.preview
      .getState()
      .then((initial) => {
        if (active) setTabsState(initial);
      })
      .catch(() => {});
    const unsubState = window.agyDesktop.preview.onStateChange((next) => {
      if (!active) return;
      setTabsState(next);
    });
    const unsubPicked = window.agyDesktop.preview.onElementPicked((el) => {
      if (!active) return;
      insertComposerText(formatPickedElementPrompt(el));
      showToast(t("previewElementPickedToast", { selector: el.selector || el.tag }), "success");
    });
    const unsubChoice = window.agyDesktop.preview.onChoiceSelected((choice) => {
      if (!active) return;
      if (choice.autoSend) {
        void sendChoiceToActiveSession(choice);
      } else {
        setSelectedChoice(choice);
      }
    });
    const unsubConsole = window.agyDesktop.preview.onConsoleEntry((tabId, entry) => {
      if (!active) return;
      setTabsState((curr) => {
        if (curr.activeTabId === tabId) {
          setConsoleEntries((prev) => [...prev.slice(-79), entry]);
        }
        return curr;
      });
    });
    return () => {
      active = false;
      unsubState();
      unsubPicked();
      unsubChoice();
      unsubConsole();
    };
  }, [insertComposerText, sendChoiceToActiveSession, showToast, t]);

  const activeTabId = activeTab?.tabId ?? null;
  const activeTabUrl = activeTab?.url ?? null;
  const activeTabIsLocalHtml = activeTab?.isLocalHtml ?? false;

  const consoleRefreshKey = activeTabId ? `${activeTabId}:${activeTabUrl ?? ""}` : "";
  useEffect(() => {
    if (!consoleRefreshKey || !activeTabId) {
      setConsoleEntries([]);
      return;
    }
    let active = true;
    void window.agyDesktop.preview
      .getConsoleEntries(activeTabId)
      .then((list) => {
        if (active) setConsoleEntries(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeTabId, consoleRefreshKey]);

  const prevSyncedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (activeTabId && activeTabUrl && activeTabUrl !== "about:blank") {
      setUrlInput(activeTabUrl);
      if (!activeTabIsLocalHtml && prevSyncedUrlRef.current !== activeTabUrl) {
        prevSyncedUrlRef.current = activeTabUrl;
        setPreviewUrl(activeTabUrl);
      }
    } else if (!activeTabId && previewUrl) {
      setUrlInput(previewUrl);
    }
  }, [activeTabId, activeTabUrl, activeTabIsLocalHtml, previewUrl, setPreviewUrl]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !shouldMount) {
      if (mountedRef.current) {
        mountedRef.current = false;
        void window.agyDesktop.preview.unmount();
      }
      return;
    }

    let cancelled = false;
    const readBounds = () => {
      const rect = el.getBoundingClientRect();
      // Inset left edge by 2px so native WebContentsView never occludes the left resize handle
      return {
        x: Math.round(rect.left) + 2,
        y: Math.round(rect.top),
        width: Math.max(0, Math.round(rect.width) - 2),
        height: Math.round(rect.height),
      };
    };

    const syncBounds = (initialMount = false) => {
      const bounds = readBounds();
      if (initialMount) {
        mountedRef.current = true;
        void window.agyDesktop.preview
          .mount(bounds, previewUrlRef.current || undefined)
          .then((next) => {
            if (!cancelled) setTabsState(next);
          })
          .catch(() => {});
      } else {
        void window.agyDesktop.preview.setBounds(bounds);
      }
    };

    const onWindowResize = () => syncBounds(false);

    syncBounds(true);
    const observer = new ResizeObserver(onWindowResize);
    observer.observe(el);
    window.addEventListener("resize", onWindowResize);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      observer.disconnect();
      window.removeEventListener("resize", onWindowResize);
      void window.agyDesktop.preview.unmount();
    };
  }, [shouldMount]);

  const handleNavigate = async () => {
    const target = urlInput.trim();
    if (!target) return;
    setPreviewUrl(target);
    const next = await window.agyDesktop.preview.navigate(target, activeTab?.tabId);
    setTabsState(next);
  };

  const handleCreateTab = async () => {
    const next = await window.agyDesktop.preview.createTab();
    setTabsState(next);
    setUrlInput("http://localhost:5173");
  };

  const handleActivateTab = async (tabId: string) => {
    const next = await window.agyDesktop.preview.activateTab(tabId);
    setTabsState(next);
  };

  const handleCloseTab = async (tabId: string) => {
    const next = await window.agyDesktop.preview.closeTab(tabId);
    setTabsState(next);
    if (next.tabs.length === 0) {
      setPreviewUrl("");
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* Multi-Tab Strip (B7-BRW-1) */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-1.5 py-1">
        {tabsState.tabs.map((tab) => {
          const isActive = tab.tabId === activeTab?.tabId;
          const displayTitle =
            tab.title && tab.title !== "New Tab"
              ? tab.title
              : tab.url && tab.url !== "about:blank"
                ? tab.url.replace(/^https?:\/\//i, "")
                : t("previewNewTab");
          return (
            <div
              key={tab.tabId}
              className={`group flex max-w-[170px] shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                isActive
                  ? "border-[var(--border-strong)] bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                  : "border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <button
                type="button"
                onClick={() => void handleActivateTab(tab.tabId)}
                title={tab.localFilePath ?? tab.url}
                className="flex min-w-0 flex-1 items-center gap-1 text-left"
              >
                {tab.isLocalHtml && (
                  <Flame className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
                )}
                <span className="truncate">{displayTitle}</span>
              </button>
              {tab.isLocalHtml && (
                <span className="shrink-0 rounded bg-[var(--status-success)]/15 px-1 text-[9.5px] font-medium text-[var(--status-success)]">
                  {t("previewLocalHtmlBadge")}
                </span>
              )}
              <button
                type="button"
                aria-label={t("previewCloseTab")}
                title={t("previewCloseTab")}
                onClick={() => void handleCloseTab(tab.tabId)}
                className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => void handleCreateTab()}
          title={t("previewNewTab")}
          aria-label={t("previewNewTab")}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Navigation Bar */}
      <div className="flex items-center gap-1 border-b border-[var(--border-subtle)] px-2 py-1.5">
        <button
          type="button"
          disabled={!activeTab?.canGoBack}
          onClick={() => void window.agyDesktop.preview.goBack(activeTab?.tabId)}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!activeTab?.canGoForward}
          onClick={() => void window.agyDesktop.preview.goForward(activeTab?.tabId)}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!activeTab}
          onClick={() => void window.agyDesktop.preview.reload(activeTab?.tabId)}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${activeTab?.isLoading ? "animate-spin" : ""}`} />
        </button>
        <input
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") void handleNavigate();
          }}
          placeholder="http://localhost:5173"
          className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 py-1 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
        />
        <button
          type="button"
          disabled={!activeTab || activeTab.url === "about:blank"}
          onClick={() =>
            void window.agyDesktop.preview.setElementPicker(
              !activeTab?.pickerActive,
              activeTab?.tabId,
            )
          }
          title={activeTab?.pickerActive ? t("previewPickerActiveHint") : t("previewPickerTooltip")}
          className={`rounded p-1 transition-colors disabled:opacity-30 ${
            activeTab?.pickerActive
              ? "bg-[var(--status-running)]/20 text-[var(--status-running)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Crosshair className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!activeTab}
          onClick={() => setConsoleOpen((v) => !v)}
          title={t("previewConsoleTooltip")}
          className={`relative rounded p-1 transition-colors disabled:opacity-30 ${
            consoleOpen
              ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Bug className="h-3.5 w-3.5" />
          {(activeTab?.consoleErrorCount ?? 0) > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--status-error)] px-0.5 font-mono text-[9px] font-semibold text-white">
              {activeTab?.consoleErrorCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => void window.agyDesktop.preview.openExternal(activeTab?.url || urlInput)}
          title={t("openExternal")}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </button>
      </div>
      {activeTab?.pickerActive && (
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--status-running)]/30 bg-[var(--status-running)]/10 px-2.5 py-1 text-[11px] text-[var(--status-running)]">
          <span>{t("previewPickerActiveHint")}</span>
          <button
            type="button"
            onClick={() => void window.agyDesktop.preview.setElementPicker(false, activeTab.tabId)}
            className="rounded px-1.5 py-0.5 text-[10.5px] hover:bg-[var(--status-running)]/15"
          >
            Esc
          </button>
        </div>
      )}
      {selectedChoice && (!activeTab || selectedChoice.tabId === activeTab.tabId) && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--status-success)]/30 bg-[var(--status-success)]/10 px-2.5 py-1.5 text-[11.5px]">
          <div className="flex min-w-0 items-center gap-1.5">
            <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
            <span className="shrink-0 text-[var(--text-secondary)]">
              {t("previewChoiceSelectedLabel")}:
            </span>
            <strong className="truncate font-medium text-[var(--text-primary)]">
              {selectedChoice.label}
            </strong>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={sendingChoice}
              onClick={() => void sendChoiceToActiveSession(selectedChoice)}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Send className="h-3 w-3" />
              <span>{t("previewChoiceSendNow")}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                insertComposerText((selectedChoice.prompt || selectedChoice.label).trim());
                showToast(
                  t("previewChoiceFilledToast", { label: selectedChoice.label }),
                  "success",
                );
                setSelectedChoice(null);
              }}
              className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {t("previewChoiceFillComposer")}
            </button>
            <button
              type="button"
              aria-label={t("dismiss")}
              onClick={() => setSelectedChoice(null)}
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}
      <div
        ref={containerRef}
        className="flex min-h-0 flex-1 items-center justify-center bg-[var(--bg-sidebar)] text-xs text-[var(--text-muted)]"
      >
        {suspended ? (
          <span>{t("previewPaused")}</span>
        ) : !shouldMount || (!activeTab && !hasActiveUrl) || activeTab?.url === "about:blank" ? (
          <div className="flex flex-col items-center gap-2 px-4 text-center">
            <Globe className="h-6 w-6 opacity-40" />
            <span>{t("previewEmptyHint")}</span>
          </div>
        ) : null}
      </div>

      {/* Collapsible Console Errors Drawer (auto-resizes native WebContentsView above) */}
      {consoleOpen && (
        <div className="flex max-h-44 shrink-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-2.5 py-1 text-[11px]">
            <span className="font-medium text-[var(--text-primary)]">
              {t("previewConsoleTitle", { count: consoleEntries.length })}
            </span>
            <div className="flex items-center gap-1">
              {consoleEntries.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={!activeSessionId}
                    onClick={() => {
                      if (!activeSessionId) return;
                      const prompt = formatConsoleErrorsPrompt(
                        activeTab?.url ?? urlInput,
                        consoleEntries,
                      );
                      if (!prompt) return;
                      void window.agyDesktop.agent
                        .sendPrompt({ sessionId: activeSessionId, text: prompt })
                        .then(() => showToast(t("previewConsoleSentToast"), "success"))
                        .catch((err) =>
                          showToast(err instanceof Error ? err.message : String(err), "error"),
                        );
                    }}
                    className="inline-flex items-center gap-1 rounded bg-[var(--accent-neutral)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                  >
                    <Send className="h-2.5 w-2.5" />
                    <span>{t("previewSendConsoleErrors")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConsoleEntries([]);
                      void window.agyDesktop.preview.clearConsoleEntries(activeTab?.tabId);
                    }}
                    className="rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    {t("clear")}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setConsoleOpen(false)}
                className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2 font-mono text-[10.5px]">
            {consoleEntries.length === 0 ? (
              <div className="py-3 text-center font-sans text-[11px] text-[var(--text-muted)]">
                {t("previewConsoleEmpty")}
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                {consoleEntries.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded border px-2 py-1 break-all ${
                      item.level === "error"
                        ? "border-[var(--status-error)]/30 bg-[var(--status-error)]/8 text-[var(--status-error)]"
                        : "border-[var(--status-warning)]/30 bg-[var(--status-warning)]/8 text-[var(--status-warning)]"
                    }`}
                  >
                    <span>{item.message}</span>
                    {item.sourceId && (
                      <span className="ml-1.5 text-[9.5px] opacity-75">
                        {item.sourceId}
                        {item.line ? `:${item.line}` : ""}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function WorkPanel() {
  const { t } = useTranslation();
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);
  const workPanelTab = useAppStore((s) => s.workPanelTab);
  const workPanelWidth = useAppStore((s) => s.workPanelWidth);
  const workPanelMaximized = useAppStore((s) => s.workPanelMaximized);
  const commandPaletteOpen = useAppStore((s) => s.commandPaletteOpen);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const projectEditorTarget = useAppStore((s) => s.projectEditorTarget);
  const instructionsModalProjectId = useAppStore((s) => s.instructionsModalProjectId);
  const memoryModalProjectId = useAppStore((s) => s.memoryModalProjectId);
  const worktreeMergeModalSessionId = useAppStore((s) => s.worktreeMergeModalSessionId);
  const worktreeDeleteModalSessionId = useAppStore((s) => s.worktreeDeleteModalSessionId);
  const closeModalOpen = useAppStore((s) => s.closeModalOpen);
  const notificationsOpen = useAppStore((s) => s.notificationsOpen);
  const lightboxOpen = useAppStore((s) => s.lightboxOpen);
  const cloneModalOpen = useAppStore((s) => s.cloneModalOpen);
  const onboardingOpen = useAppStore((s) => s.onboardingOpen);
  const releaseNotesOpen = useAppStore((s) => s.releaseNotesOpen);
  const liveVoiceOpen = useAppStore((s) => s.liveVoiceOpen);
  const openFloatingWidgets = useAppStore((s) => s.openFloatingWidgets);
  const mainView = useAppStore((s) => s.mainView);
  const plugins = useAppStore((s) => s.plugins);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);
  const reviewStatus = useAppStore((s) => s.reviewStatus);
  const workersByParent = useAppStore((s) => s.workersByParent);

  const setWorkPanelTab = useAppStore((s) => s.setWorkPanelTab);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const setWorkPanelWidth = useAppStore((s) => s.setWorkPanelWidth);
  const resetWorkPanelWidth = useAppStore((s) => s.resetWorkPanelWidth);
  const setWorkPanelMaximized = useAppStore((s) => s.setWorkPanelMaximized);

  const dragging = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [tabMenu, setTabMenu] = useState<{ tab: WorkPanelTab; x: number; y: number } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!tabMenu) return;
    const close = () => setTabMenu(null);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setTabMenu(null);
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [tabMenu]);

  const pluginViews = useMemo(() => {
    const out: Array<{ tabId: `plugin:${string}`; title: string; html: string }> = [];
    for (const p of plugins) {
      if (!p.enabled) continue;
      for (const v of p.resolvedViews) {
        out.push({ tabId: `plugin:${v.id}`, title: v.title, html: v.html });
      }
    }
    return out;
  }, [plugins]);

  if (!workPanelOpen) return null;

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeProject = activeSession?.projectId
    ? (allProjects.find((p) => p.id === activeSession.projectId) ?? null)
    : null;
  const mainProjectPath = activeProject?.rootPath ?? null;
  const effectiveProjectPath = activeSession?.worktreePath ?? mainProjectPath;
  const effectiveRoots: ProjectRoot[] = activeSession?.worktreePath
    ? [
        {
          id: "worktree-root",
          projectId: activeProject?.id ?? "worktree",
          path: activeSession.worktreePath,
          isPrimary: true,
          sortOrder: 0,
          createdAt: activeSession.createdAt,
        },
      ]
    : (activeProject?.roots ?? []);

  const anyModalOverlayOpen =
    commandPaletteOpen ||
    settingsOpen ||
    projectEditorTarget !== null ||
    instructionsModalProjectId !== undefined ||
    memoryModalProjectId !== null ||
    worktreeMergeModalSessionId !== null ||
    worktreeDeleteModalSessionId !== null ||
    closeModalOpen ||
    notificationsOpen ||
    lightboxOpen ||
    cloneModalOpen ||
    onboardingOpen ||
    releaseNotesOpen ||
    liveVoiceOpen ||
    tabMenu !== null ||
    isResizing ||
    Object.values(openFloatingWidgets).some(Boolean) ||
    mainView !== "chat";

  const activePluginView = pluginViews.find((v) => v.tabId === workPanelTab) ?? null;

  const onMouseDownResize = (ev: React.MouseEvent) => {
    if (workPanelMaximized) return;
    ev.preventDefault();
    dragging.current = true;
    setIsResizing(true);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (moveEv: MouseEvent) => {
      if (!dragging.current) return;
      setWorkPanelWidth(window.innerWidth - moveEv.clientX);
    };
    const cleanup = () => {
      dragging.current = false;
      setIsResizing(false);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
      window.removeEventListener("blur", cleanup);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current?.();
    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
    window.addEventListener("blur", cleanup);
  };

  return (
    <aside
      style={workPanelMaximized ? undefined : { width: workPanelWidth }}
      className={`relative flex flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] ${
        workPanelMaximized ? "min-w-0 flex-1" : "shrink-0"
      }`}
    >
      {/* Full-height resize handle extending slightly left so native WebContentsView never steals hover/drag */}
      {!workPanelMaximized && (
        <hr
          aria-orientation="vertical"
          onMouseDown={onMouseDownResize}
          onDoubleClick={resetWorkPanelWidth}
          className={`absolute top-0 -left-2 z-30 m-0 h-full w-3 cursor-col-resize border-0 bg-transparent select-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-[2px] after:-translate-x-1/2 after:transition-colors after:content-[''] ${
            isResizing
              ? "after:bg-[var(--accent-neutral)]"
              : "after:bg-transparent hover:after:bg-[var(--border-strong)]"
          }`}
        />
      )}

      {/* Tab Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-2">
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
          {(["review", "files", "preview", "workers"] as const).map((tab) => {
            const effectiveWorkerParentId = activeSession?.parentSessionId ?? activeSessionId;
            const workerCount = effectiveWorkerParentId
              ? (workersByParent[effectiveWorkerParentId]?.length ?? 0)
              : 0;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setWorkPanelTab(tab)}
                onContextMenu={(ev) => {
                  ev.preventDefault();
                  setTabMenu({ tab, x: ev.clientX, y: ev.clientY });
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  workPanelTab === tab
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span>{t(tab)}</span>
                {tab === "review" && reviewStatus && reviewStatus.dirtyCount > 0 && (
                  <span className="rounded-full bg-[var(--status-running)]/15 px-1.5 text-[10px] text-[var(--status-running)]">
                    {reviewStatus.dirtyCount}
                  </span>
                )}
                {tab === "workers" && workerCount > 0 && (
                  <span className="rounded-full bg-[var(--status-running)]/15 px-1.5 text-[10px] text-[var(--status-running)]">
                    {workerCount}
                  </span>
                )}
              </button>
            );
          })}
          {pluginViews.map((pv) => (
            <button
              key={pv.tabId}
              type="button"
              onClick={() => setWorkPanelTab(pv.tabId)}
              onContextMenu={(ev) => {
                ev.preventDefault();
                setTabMenu({ tab: pv.tabId, x: ev.clientX, y: ev.clientY });
              }}
              className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                workPanelTab === pv.tabId
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>{pv.title}</span>
            </button>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => setWorkPanelMaximized(!workPanelMaximized)}
            title={workPanelMaximized ? t("restorePanel") : t("maximizePanel")}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {workPanelMaximized ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setWorkPanelOpen(false)}
            title={t("close")}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Tab Body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {workPanelTab === "review" && (
          <ReviewTab
            key={`review-${refreshNonce}`}
            session={activeSession}
            projectPath={effectiveProjectPath}
            mainProjectPath={mainProjectPath}
          />
        )}
        {workPanelTab === "files" && (
          <FilesTab
            key={`files-${refreshNonce}`}
            projectPath={effectiveProjectPath}
            roots={effectiveRoots}
          />
        )}
        {workPanelTab === "preview" && <PreviewTab suspended={anyModalOverlayOpen} />}
        {workPanelTab === "workers" && (
          <WorkersTab
            key={`workers-${refreshNonce}`}
            parentSessionId={activeSession?.parentSessionId ?? activeSessionId}
          />
        )}
        {activePluginView && (
          <SandboxedPluginFrame
            key={`${activePluginView.tabId}-${refreshNonce}`}
            pluginKey={activePluginView.tabId.replace(/^plugin:/, "")}
            title={activePluginView.title}
            html={activePluginView.html}
            className="h-full w-full border-0 bg-[var(--bg-sidebar)]"
          />
        )}
      </div>

      {/* Work Panel Tab Right-Click Context Menu */}
      {tabMenu && (
        <div
          role="menu"
          onMouseDown={(ev) => ev.stopPropagation()}
          style={{
            top: Math.min(tabMenu.y, window.innerHeight - 190),
            left: Math.min(tabMenu.x, window.innerWidth - 200),
          }}
          className="fixed z-50 w-48 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWorkPanelTab(tabMenu.tab);
              setTabMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <span>{t("workPanelMenuActivate")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWorkPanelTab(tabMenu.tab);
              if (tabMenu.tab === "preview") {
                void window.agyDesktop.preview.reload();
              } else {
                setRefreshNonce((n) => n + 1);
              }
              setTabMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>{t("workPanelMenuRefresh")}</span>
          </button>
          {tabMenu.tab === "preview" && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setWorkPanelTab("preview");
                void window.agyDesktop.preview.createTab("about:blank");
                setTabMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Plus className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("workPanelMenuNewPreviewTab")}</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWorkPanelMaximized(!workPanelMaximized);
              setTabMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            {workPanelMaximized ? (
              <Minimize2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            )}
            <span>
              {workPanelMaximized ? t("workPanelMenuRestore") : t("workPanelMenuMaximize")}
            </span>
          </button>
          <div className="my-1 h-px bg-[var(--border-subtle)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWorkPanelOpen(false);
              setTabMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
          >
            <X className="h-3.5 w-3.5" />
            <span>{t("workPanelMenuClosePanel")}</span>
          </button>
        </div>
      )}
    </aside>
  );
}
