import type { ReviewSnapshot, WorkingTreeDiffEntry } from "@agy-desktop/shared";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  History,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  Send,
  X,
} from "lucide-react";
import { memo, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { showToast } from "../components/ToastHost.tsx";
import { useMobileStore } from "../stores/mobileStore.ts";
import {
  type DiffLineStats,
  formatRelativeTime,
  type ParsedDiffLine,
  parseUnifiedDiffLines,
} from "../utils/format.ts";

interface DiffAnnotationTarget {
  relPath: string;
  lineNumber?: string;
  codeLine?: string;
}

interface DiffScreenProps {
  onJumpToChat?: () => void;
}

interface DiffStatusMeta {
  shortLabel: string;
  fullLabel: string;
  className: string;
}

function getDiffStatusMeta(status: WorkingTreeDiffEntry["status"]): DiffStatusMeta {
  switch (status) {
    case "added":
      return {
        shortLabel: "A",
        fullLabel: "ADDED",
        className: "bg-[var(--diff-add-bg)] text-[var(--diff-add-fg)]",
      };
    case "untracked":
      return {
        shortLabel: "U",
        fullLabel: "UNTRACKED",
        className: "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]",
      };
    case "deleted":
      return {
        shortLabel: "D",
        fullLabel: "DELETED",
        className: "bg-[var(--diff-del-bg)] text-[var(--diff-del-fg)]",
      };
    default:
      return {
        shortLabel: "M",
        fullLabel: "MODIFIED",
        className: "bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]",
      };
  }
}

function splitRelPath(relPath: string): { dirPath: string; fileName: string } {
  const normalized = relPath.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash === -1) {
    return { dirPath: "", fileName: normalized };
  }
  return {
    dirPath: normalized.slice(0, lastSlash),
    fileName: normalized.slice(lastSlash + 1),
  };
}

function computeDiffStatBlocks(
  additions: number,
  deletions: number,
): Array<{ id: string; kind: "add" | "del" | "neutral" }> {
  const total = additions + deletions;
  if (total <= 0) return [];
  const totalSlots = 5;
  let addCount = Math.round((additions / total) * totalSlots);
  let delCount = Math.round((deletions / total) * totalSlots);

  if (additions > 0 && addCount === 0) addCount = 1;
  if (deletions > 0 && delCount === 0) delCount = 1;
  while (addCount + delCount > totalSlots) {
    if (addCount >= delCount && addCount > 1) {
      addCount -= 1;
    } else if (delCount > 1) {
      delCount -= 1;
    } else {
      break;
    }
  }
  const neutralCount = Math.max(0, totalSlots - addCount - delCount);
  const kinds: Array<"add" | "del" | "neutral"> = [
    ...Array<"add">(addCount).fill("add"),
    ...Array<"del">(delCount).fill("del"),
    ...Array<"neutral">(neutralCount).fill("neutral"),
  ];

  return kinds.map((kind, slot) => ({
    id: `slot-${slot + 1}`,
    kind,
  }));
}

interface AnnotatedDiffRow {
  line: ParsedDiffLine;
  gutterLabel: string;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

function annotateDiffRows(lines: ParsedDiffLine[]): AnnotatedDiffRow[] {
  let oldLine = 0;
  let newLine = 0;
  let hasHunk = false;

  return lines.map((line) => {
    if (line.kind === "hunk") {
      const match = HUNK_HEADER_RE.exec(line.text);
      if (match) {
        oldLine = Number.parseInt(match[1] ?? "1", 10);
        newLine = Number.parseInt(match[2] ?? "1", 10);
        hasHunk = true;
      }
      return { line, gutterLabel: "···" };
    }
    if (line.kind === "meta") {
      return { line, gutterLabel: "" };
    }
    if (line.kind === "add") {
      const num = hasHunk ? newLine++ : line.lineNumber;
      return { line, gutterLabel: String(num) };
    }
    if (line.kind === "del") {
      const num = hasHunk ? oldLine++ : line.lineNumber;
      return { line, gutterLabel: String(num) };
    }
    const num = hasHunk ? newLine++ : line.lineNumber;
    if (hasHunk) oldLine += 1;
    return { line, gutterLabel: String(num) };
  });
}

const DiffFileCard = memo(function DiffFileCard({
  entry,
  parsed,
  expanded,
  onToggle,
  onAnnotate,
}: {
  entry: WorkingTreeDiffEntry;
  parsed: { lines: ParsedDiffLine[]; stats: DiffLineStats };
  expanded: boolean;
  onToggle: (relPath: string) => void;
  onAnnotate: (target: DiffAnnotationTarget) => void;
}) {
  const statusMeta = getDiffStatusMeta(entry.status);
  const { dirPath, fileName } = splitRelPath(entry.relPath);
  const statBlocks = useMemo(
    () => computeDiffStatBlocks(parsed.stats.additions, parsed.stats.deletions),
    [parsed.stats.additions, parsed.stats.deletions],
  );
  const annotatedRows = useMemo(
    () => (expanded ? annotateDiffRows(parsed.lines) : []),
    [expanded, parsed.lines],
  );

  const isEmptyDiff =
    parsed.lines.length === 0 || (parsed.lines.length === 1 && !parsed.lines[0]?.text);

  return (
    <div className="porcelain-card overflow-hidden rounded-[14px]">
      <div className="flex min-h-[46px] w-full items-center justify-between gap-1.5 px-3 py-2">
        <button
          type="button"
          onClick={() => onToggle(entry.relPath)}
          aria-expanded={expanded}
          title={entry.relPath}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left transition-opacity active:opacity-75"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            )}
            <div className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
              <span className="shrink-0 font-mono text-[12.5px] font-semibold text-[var(--text-primary)]">
                {fileName}
              </span>
              {dirPath ? (
                <span className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                  {dirPath}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {parsed.stats.additions > 0 || parsed.stats.deletions > 0 ? (
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[11px] font-semibold tabular-nums">
                  {parsed.stats.additions > 0 ? (
                    <span className="text-[var(--diff-add-fg)]">+{parsed.stats.additions}</span>
                  ) : null}
                  {parsed.stats.additions > 0 && parsed.stats.deletions > 0 ? " " : null}
                  {parsed.stats.deletions > 0 ? (
                    <span className="text-[var(--diff-del-fg)]">-{parsed.stats.deletions}</span>
                  ) : null}
                </span>

                {statBlocks.length > 0 ? (
                  <span className="inline-flex items-center gap-[2px]" aria-hidden="true">
                    {statBlocks.map((block) => (
                      <span
                        key={`${entry.relPath}-${block.id}`}
                        className={`h-[6px] w-[6px] rounded-[1.5px] ${
                          block.kind === "add"
                            ? "bg-[var(--status-success)]"
                            : block.kind === "del"
                              ? "bg-[var(--status-error)]"
                              : "bg-[var(--bg-active)]"
                        }`}
                      />
                    ))}
                  </span>
                ) : null}
              </div>
            ) : null}

            <span
              title={statusMeta.fullLabel}
              className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] font-mono text-[10px] font-bold leading-none ${statusMeta.className}`}
            >
              {statusMeta.shortLabel}
            </span>
          </div>
        </button>

        <button
          type="button"
          aria-label={`批注文件 ${entry.relPath}`}
          onClick={(e) => {
            e.stopPropagation();
            onAnnotate({ relPath: entry.relPath });
          }}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-[10.5px] font-medium text-[var(--accent-brand)] transition active:scale-95"
        >
          <MessageSquarePlus className="h-3 w-3" />
          <span>批注</span>
        </button>
      </div>

      {expanded ? (
        <div className="selectable-content hairline-t overflow-x-auto bg-[var(--bg-code)] py-1 font-mono text-[12px] leading-[1.55] [content-visibility:auto]">
          {isEmptyDiff ? (
            <div className="px-3 py-2.5 text-[11.5px] text-[var(--text-muted)]">
              （二进制文件或无文本差异）
            </div>
          ) : (
            annotatedRows.map(({ line, gutterLabel }) => {
              const rowClass =
                line.kind === "add"
                  ? "bg-[var(--diff-add-bg)] text-[var(--diff-add-fg)]"
                  : line.kind === "del"
                    ? "bg-[var(--diff-del-bg)] text-[var(--diff-del-fg)]"
                    : line.kind === "hunk"
                      ? "bg-[var(--diff-hunk-bg)] text-[var(--diff-hunk-fg)]"
                      : line.kind === "meta"
                        ? "text-[var(--text-muted)]"
                        : "text-[var(--text-secondary)]";

              const gutterClass =
                line.kind === "add"
                  ? "bg-[var(--diff-add-gutter)] text-[var(--diff-add-fg)]"
                  : line.kind === "del"
                    ? "bg-[var(--diff-del-gutter)] text-[var(--diff-del-fg)]"
                    : line.kind === "hunk"
                      ? "text-[var(--diff-hunk-fg)]"
                      : "text-[var(--text-muted)]";

              const canAnnotateLine =
                line.kind === "add" || line.kind === "del" || line.kind === "context";

              return (
                <div
                  key={`${entry.relPath}-L${line.lineNumber}`}
                  onClick={
                    canAnnotateLine
                      ? () =>
                          onAnnotate({
                            relPath: entry.relPath,
                            lineNumber: gutterLabel || String(line.lineNumber),
                            codeLine: line.text,
                          })
                      : undefined
                  }
                  onKeyDown={
                    canAnnotateLine
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onAnnotate({
                              relPath: entry.relPath,
                              lineNumber: gutterLabel || String(line.lineNumber),
                              codeLine: line.text,
                            });
                          }
                        }
                      : undefined
                  }
                  role={canAnnotateLine ? "button" : undefined}
                  tabIndex={canAnnotateLine ? 0 : undefined}
                  title={canAnnotateLine ? "点击针对此行批注并回传 Agent" : undefined}
                  className={`flex min-w-max ${rowClass} ${canAnnotateLine ? "cursor-pointer hover:brightness-95 focus-visible:outline-2 focus-visible:outline-[var(--accent-brand)]" : ""}`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-10 shrink-0 select-none border-r border-[var(--border-hairline)] pr-2 text-right text-[10.5px] leading-[1.75] tabular-nums ${gutterClass}`}
                  >
                    {gutterLabel}
                  </span>
                  <span className="whitespace-pre px-3">{line.text || " "}</span>
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
});

const COMMIT_PREFIXES = ["feat: ", "fix: ", "refactor: ", "chore: "];

function useSheetDialogFocus(
  open: boolean,
  dialogRef: RefObject<HTMLDivElement | null>,
  onClose: () => void,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const rafId = window.requestAnimationFrame(() => {
      const dialogEl = dialogRef.current;
      if (!dialogEl) return;
      const firstFocusable = dialogEl.querySelector<HTMLElement>(
        'textarea:not([disabled]), input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      (firstFocusable ?? dialogEl).focus();
    });

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown);
      if (prevFocused && prevFocused.isConnected) {
        prevFocused.focus();
      }
    };
  }, [open, dialogRef]);
}

function DiffAnnotateSheet({
  target,
  activeSessionId,
  onClose,
  onSubmitPrompt,
  onJumpToChat,
}: {
  target: DiffAnnotationTarget;
  activeSessionId: string | null;
  onClose: () => void;
  onSubmitPrompt: (text: string, sessionId: string) => Promise<unknown>;
  onJumpToChat?: () => void;
}) {
  const [annotateComment, setAnnotateComment] = useState("");
  const [sendingAnnotation, setSendingAnnotation] = useState(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  useSheetDialogFocus(true, sheetRef, onClose);

  const handleSendAnnotation = async () => {
    if (!activeSessionId || sendingAnnotation) return;
    const comment = annotateComment.trim();
    if (!comment) {
      showToast("请填写修改建议", "warn");
      return;
    }
    const targetRef = target.lineNumber
      ? `@${target.relPath}:${target.lineNumber}`
      : `@${target.relPath}`;
    const codeQuote = target.codeLine?.trim() ? `\n> ${target.codeLine.trim()}\n` : "";
    const promptText = `请针对 ${targetRef} 修改：${codeQuote}\n${comment}`;

    setSendingAnnotation(true);
    try {
      await onSubmitPrompt(promptText, activeSessionId);
      setAnnotateComment("");
      onClose();
      showToast("已将批注发送给 Agent", "success");
      onJumpToChat?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSendingAnnotation(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="批注并回传 Agent"
        data-testid="diff-comment-sheet"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[82vh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pb-[max(20px,env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-float)] focus-visible:outline-none"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]/40" />
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="m-0 text-[15px] font-bold text-[var(--text-primary)]">
              添加代码批注
            </h3>
            <p className="m-0 truncate font-mono text-[11.5px] text-[var(--accent-brand)]">
              @{target.relPath}
              {target.lineNumber ? `:${target.lineNumber}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭批注"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {target.codeLine ? (
          <pre className="m-0 mb-2.5 overflow-x-auto overscroll-contain rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-code)] px-3 py-2 font-mono text-[11.5px] text-[var(--text-secondary)]">
            {target.codeLine}
          </pre>
        ) : null}

        <textarea
          rows={3}
          value={annotateComment}
          onChange={(e) => setAnnotateComment(e.target.value)}
          placeholder="输入需要 Agent 修改的具体意见…"
          aria-label="代码批注意见"
          className="w-full overscroll-contain rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-[16px] leading-[1.5] text-[var(--text-primary)] focus:border-[var(--accent-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
        />

        <button
          type="button"
          disabled={sendingAnnotation || !annotateComment.trim()}
          onClick={() => void handleSendAnnotation()}
          className="btn-cobalt mt-3 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-[13px] text-[13.5px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-45"
        >
          {sendingAnnotation ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
          <span>发送给 Agent</span>
        </button>
      </div>
    </div>
  );
}

function DiffCommitSheet({
  activeSessionId,
  branchName,
  dirtyCount,
  onClose,
  onCommitGit,
  onCommitted,
}: {
  activeSessionId: string | null;
  branchName: string;
  dirtyCount: number;
  onClose: () => void;
  onCommitGit: (
    message: string,
    files: string[] | undefined,
    sessionId: string,
  ) => Promise<{ ok: boolean; commitHash?: string; error?: string }>;
  onCommitted: () => void;
}) {
  const [commitMessage, setCommitMessage] = useState("");
  const [committing, setCommitting] = useState(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  useSheetDialogFocus(true, sheetRef, onClose);

  const handleCommit = async () => {
    if (!activeSessionId || committing) return;
    const msg = commitMessage.trim();
    if (!msg) {
      showToast("请输入提交说明（Commit Message）", "warn");
      return;
    }
    setCommitting(true);
    try {
      const res = await onCommitGit(msg, undefined, activeSessionId);
      if (res.ok) {
        showToast(
          res.commitHash ? `已提交变更 (${res.commitHash.slice(0, 7)})` : "已提交工作区变更",
          "success",
        );
        setCommitMessage("");
        onClose();
        onCommitted();
      } else {
        showToast(res.error || "Git 提交失败", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="提交工作区变更"
        data-testid="git-commit-sheet"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[82vh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pb-[max(20px,env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-float)] focus-visible:outline-none"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]/40" />
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="m-0 text-[15px] font-bold text-[var(--text-primary)]">提交 Git 变更</h3>
            <p className="m-0 text-[11px] text-[var(--text-muted)]">
              分支 {branchName} · {dirtyCount} 个改动文件
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭提交弹窗"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-2 flex flex-wrap gap-1.5">
          {COMMIT_PREFIXES.map((prefix) => (
            <button
              key={prefix}
              type="button"
              onClick={() =>
                setCommitMessage((prev) =>
                  prev.startsWith(prefix)
                    ? prev
                    : `${prefix}${prev.replace(/^(feat|fix|refactor|chore):\s*/i, "")}`,
                )
              }
              className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
            >
              {prefix.trim()}
            </button>
          ))}
        </div>

        <textarea
          rows={3}
          maxLength={500}
          value={commitMessage}
          onChange={(e) => setCommitMessage(e.target.value)}
          placeholder="输入 Commit Message（例如：fix: 修复移动端回滚提示）"
          aria-label="Commit Message"
          className="w-full overscroll-contain rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-[16px] leading-[1.5] text-[var(--text-primary)] focus:border-[var(--accent-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
        />

        <button
          type="button"
          disabled={committing || !commitMessage.trim()}
          onClick={() => void handleCommit()}
          className="btn-cobalt mt-3 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-[13px] text-[13.5px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-45"
        >
          {committing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <GitCommitHorizontal className="h-4 w-4" />
          )}
          <span>提交变更</span>
        </button>
      </div>
    </div>
  );
}

export function DiffScreen({ onJumpToChat }: DiffScreenProps) {
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const capabilities = useMobileStore((s) => s.capabilities);
  const diff = useMobileStore((s) => s.diff);
  const loadDiff = useMobileStore((s) => s.loadDiff);
  const sendPrompt = useMobileStore((s) => s.sendPrompt);
  const listTurnSnapshots = useMobileStore((s) => s.listTurnSnapshots);
  const rollbackTurnSnapshot = useMobileStore((s) => s.rollbackTurnSnapshot);
  const commitSessionGit = useMobileStore((s) => s.commitSessionGit);

  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>({});
  const [annotateTarget, setAnnotateTarget] = useState<DiffAnnotationTarget | null>(null);

  const snapshotsSheetRef = useRef<HTMLDivElement | null>(null);

  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [snapshots, setSnapshots] = useState<ReviewSnapshot[]>([]);
  const [confirmTurnId, setConfirmTurnId] = useState<string | null>(null);
  const [rollingBackTurnId, setRollingBackTurnId] = useState<string | null>(null);

  const [commitOpen, setCommitOpen] = useState(false);

  const entries = diff.entries;
  const status = diff.status;
  const entriesLengthRef = useRef(entries.length);
  entriesLengthRef.current = entries.length;

  const loadSnapshots = useCallback(async () => {
    if (!activeSessionId || !capabilities.snapshots) return;
    setSnapshotsLoading(true);
    try {
      const list = await listTurnSnapshots(activeSessionId);
      setSnapshots(list);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSnapshotsLoading(false);
    }
  }, [activeSessionId, capabilities.snapshots, listTurnSnapshots]);

  useEffect(() => {
    if (snapshotsOpen) {
      setConfirmTurnId(null);
      void loadSnapshots();
    }
  }, [snapshotsOpen, loadSnapshots]);

  const closeSnapshots = useCallback(() => setSnapshotsOpen(false), []);
  const closeAnnotate = useCallback(() => setAnnotateTarget(null), []);
  const closeCommit = useCallback(() => setCommitOpen(false), []);
  const handleCommitted = useCallback(() => {
    void loadDiff({ silent: false });
  }, [loadDiff]);

  useSheetDialogFocus(snapshotsOpen && !annotateTarget, snapshotsSheetRef, closeSnapshots);

  const groupedTurnSnapshots = useMemo(() => {
    const map = new Map<
      string,
      { turnId: string; createdAt: number; files: string[]; rolledBack: boolean }
    >();
    for (const snap of snapshots) {
      const existing = map.get(snap.turnId);
      if (existing) {
        if (!existing.files.includes(snap.relPath)) existing.files.push(snap.relPath);
        existing.createdAt = Math.max(existing.createdAt, snap.createdAt);
        existing.rolledBack = existing.rolledBack && snap.rolledBack;
      } else {
        map.set(snap.turnId, {
          turnId: snap.turnId,
          createdAt: snap.createdAt,
          files: [snap.relPath],
          rolledBack: snap.rolledBack,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
  }, [snapshots]);

  const handleConfirmRollback = async (turnId: string) => {
    if (!activeSessionId || rollingBackTurnId) return;
    setRollingBackTurnId(turnId);
    try {
      const res = await rollbackTurnSnapshot(turnId, activeSessionId);
      if (res.ok) {
        showToast(`已回滚 ${res.rolledBackPaths.length} 个文件`, "success");
        setSnapshotsOpen(false);
        setConfirmTurnId(null);
        void loadDiff({ silent: false });
      } else {
        showToast(res.reason || "回滚失败，可能存在未解决冲突", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRollingBackTurnId(null);
    }
  };

  const parsedEntries = useMemo(
    () =>
      entries.map((entry) => ({
        entry,
        parsed: parseUnifiedDiffLines(entry.diff),
      })),
    [entries],
  );

  const totals = useMemo(() => {
    let additions = 0;
    let deletions = 0;
    for (const item of parsedEntries) {
      additions += item.parsed.stats.additions;
      deletions += item.parsed.stats.deletions;
    }
    return { additions, deletions };
  }, [parsedEntries]);

  const isExpanded = (relPath: string): boolean => {
    const explicit = expandedPaths[relPath];
    if (explicit !== undefined) return explicit;
    return entries.length === 1;
  };

  const togglePath = useCallback((relPath: string) => {
    setExpandedPaths((prev) => {
      const current = prev[relPath] !== undefined ? prev[relPath] : entriesLengthRef.current === 1;
      return {
        ...prev,
        [relPath]: !current,
      };
    });
  }, []);

  const handleAnnotate = useCallback((target: DiffAnnotationTarget) => {
    setAnnotateTarget(target);
  }, []);

  const expandAll = (open: boolean) => {
    const next: Record<string, boolean> = {};
    for (const item of entries) {
      next[item.relPath] = open;
    }
    setExpandedPaths(next);
  };

  const anyClosed = entries.some((e) => !isExpanded(e.relPath));
  const hasDirtyChanges = Boolean(status?.isGitRepo && ((status.dirtyCount ?? 0) > 0 || entries.length > 0));

  return (
    <div className="flex h-full flex-col bg-[var(--bg-canvas)]">
      {/* Porcelain Summary Cards & Actions */}
      <div className="shrink-0 px-3.5 pb-2 pt-3">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="inline-flex max-w-[60%] items-center gap-1.5 rounded-full bg-[var(--accent-brand-soft)] px-2.5 py-1 font-mono text-[11.5px] font-semibold text-[var(--accent-brand)]">
              <GitBranch className="h-3 w-3 shrink-0" />
              <span className="truncate">{status?.branch || "未绑定分支"}</span>
            </span>

            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
              {capabilities.snapshots && activeSessionId ? (
                <button
                  type="button"
                  onClick={() => setSnapshotsOpen(true)}
                  aria-label="回滚快照"
                  className="porcelain-card inline-flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] active:scale-95"
                >
                  <History className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                  <span>回滚快照</span>
                </button>
              ) : null}

              {capabilities.gitCommit && hasDirtyChanges ? (
                <button
                  type="button"
                  onClick={() => setCommitOpen(true)}
                  aria-label="提交变更"
                  className="btn-cobalt inline-flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[11.5px] font-semibold transition active:scale-95"
                >
                  <GitCommitHorizontal className="h-3.5 w-3.5" />
                  <span>提交变更</span>
                </button>
              ) : null}

              {entries.length > 1 ? (
                <button
                  type="button"
                  onClick={() => expandAll(anyClosed)}
                  aria-label={anyClosed ? "全部展开" : "全部收起"}
                  title={anyClosed ? "全部展开" : "全部收起"}
                  className="porcelain-card inline-flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] active:scale-95"
                >
                  {anyClosed ? (
                    <ChevronsUpDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronsDownUp className="h-3.5 w-3.5" />
                  )}
                  <span>{anyClosed ? "展开" : "收起"}</span>
                </button>
              ) : null}

              <button
                type="button"
                disabled={diff.loading || !activeSessionId || !capabilities.diff}
                onClick={() => void loadDiff({ silent: false })}
                aria-label="刷新代码变更"
                title="刷新代码变更"
                className="porcelain-card inline-flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] active:scale-95 disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${diff.loading ? "animate-spin" : ""}`} />
                <span>刷新</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="porcelain-card rounded-[15px] px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">改动文件</div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="font-mono text-[20px] font-bold leading-none tabular-nums text-[var(--text-primary)]">
                  {status?.isGitRepo ? status.dirtyCount : 0}
                </span>
                <span className="text-[11.5px] text-[var(--text-muted)]">个文件</span>
              </div>
            </div>

            <div className="porcelain-card rounded-[15px] px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">增删行数</div>
              <div className="mt-1 flex items-baseline gap-2 font-mono text-[19px] font-bold leading-none tabular-nums">
                <span className="text-[var(--diff-add-fg)]">+{totals.additions}</span>
                <span className="text-[var(--diff-del-fg)]">-{totals.deletions}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Diff Entries List */}
      <div className="flex-1 overflow-y-auto px-3.5 pb-6 pt-2">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2.5">
          {!activeSessionId ? (
            <div className="porcelain-card rounded-[16px] px-4 py-9 text-center text-[12.5px] text-[var(--text-secondary)]">
              请先在会话抽屉中选择一个绑定项目的会话
            </div>
          ) : !capabilities.diff ? (
            <div className="porcelain-card rounded-[16px] px-4 py-9 text-center text-[12.5px] text-[var(--text-secondary)]">
              当前连接的桌面端未启用只读 Diff 能力
            </div>
          ) : diff.loading && parsedEntries.length === 0 && !status ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[12.5px] text-[var(--text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
              <span>正在拉取工作区代码变更…</span>
            </div>
          ) : diff.error ? (
            <div
              role="alert"
              className="rounded-[14px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] p-3.5 text-center text-[12px] text-[var(--status-error-fg)]"
            >
              {diff.error}
            </div>
          ) : !status?.isGitRepo ? (
            <div className="porcelain-card flex flex-col items-center rounded-[18px] px-5 py-10 text-center">
              <FileCode2 className="h-7 w-7 text-[var(--text-muted)]" />
              <div className="mt-2.5 text-[14px] font-bold text-[var(--text-primary)]">
                未绑定 Git 仓库
              </div>
              <p className="m-0 mt-1 text-[12px] text-[var(--text-secondary)]">
                当前会话所在目录不是 Git 仓库，暂无可审阅的代码差异
              </p>
            </div>
          ) : parsedEntries.length === 0 ? (
            <div className="porcelain-card flex flex-col items-center rounded-[18px] px-5 py-10 text-center">
              <CheckCircle2 className="h-7 w-7 text-[var(--status-success)]" />
              <div className="mt-2.5 text-[14px] font-bold text-[var(--text-primary)]">
                工作区干净
              </div>
              <p className="m-0 mt-1 text-[12px] text-[var(--text-secondary)]">
                当前分支暂无未提交的文件改动
              </p>
            </div>
          ) : (
            parsedEntries.map(({ entry, parsed }) => (
              <DiffFileCard
                key={entry.relPath}
                entry={entry}
                parsed={parsed}
                expanded={isExpanded(entry.relPath)}
                onToggle={togglePath}
                onAnnotate={handleAnnotate}
              />
            ))
          )}
        </div>
      </div>

      {/* Line/File Diff Annotation Bottom Sheet (#3) */}
      {annotateTarget ? (
        <DiffAnnotateSheet
          target={annotateTarget}
          activeSessionId={activeSessionId}
          onClose={closeAnnotate}
          onSubmitPrompt={sendPrompt}
          onJumpToChat={onJumpToChat}
        />
      ) : null}

      {/* Turn Snapshots Rollback Sheet (#3) */}
      {snapshotsOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px]"
          onClick={closeSnapshots}
        >
          <div
            ref={snapshotsSheetRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="按轮次快照回滚"
            data-testid="snapshots-sheet"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[78vh] w-full max-w-xl flex-col rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pb-[max(20px,env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-float)] focus-visible:outline-none"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]/40" />
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="m-0 text-[15px] font-bold text-[var(--text-primary)]">
                  按轮次快照回滚
                </h3>
                <p className="m-0 text-[11px] text-[var(--text-muted)]">
                  可将指定轮次改动一键还原至执行前状态
                </p>
              </div>
              <button
                type="button"
                onClick={closeSnapshots}
                aria-label="关闭快照列表"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-1 flex-col gap-2 overflow-y-auto overscroll-contain pb-1">
              {snapshotsLoading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-[12.5px] text-[var(--text-muted)]">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
                  <span>正在加载轮次快照…</span>
                </div>
              ) : groupedTurnSnapshots.length === 0 ? (
                <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-8 text-center text-[12.5px] text-[var(--text-muted)]">
                  当前会话暂无可回滚的轮次快照
                </div>
              ) : (
                groupedTurnSnapshots.map((group) => {
                  const confirming = confirmTurnId === group.turnId;
                  const busy = rollingBackTurnId === group.turnId;
                  return (
                    <div
                      key={group.turnId}
                      className="rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                              轮次 {group.turnId.slice(0, 10)}
                            </span>
                            {group.rolledBack ? (
                              <span className="rounded-full bg-[var(--bg-active)] px-1.5 py-px text-[10px] text-[var(--text-muted)]">
                                已回滚
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                            {formatRelativeTime(group.createdAt)} · 改动 {group.files.length} 个文件
                          </div>
                        </div>

                        {confirming ? (
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setConfirmTurnId(null)}
                              className="h-7 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] text-[var(--text-secondary)]"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmRollback(group.turnId)}
                              className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-2.5 text-[11px] font-semibold text-[var(--status-error)]"
                            >
                              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                              <span>确认回滚</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={group.rolledBack || rollingBackTurnId !== null}
                            onClick={() => setConfirmTurnId(group.turnId)}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)] active:scale-95 disabled:opacity-40"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>回滚</span>
                          </button>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {group.files.slice(0, 4).map((f) => (
                          <span
                            key={f}
                            className="max-w-full truncate rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                          >
                            {f}
                          </span>
                        ))}
                        {group.files.length > 4 ? (
                          <span className="text-[10px] text-[var(--text-muted)]">
                            +{group.files.length - 4}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Lightweight Git Commit Sheet (#7) */}
      {commitOpen ? (
        <DiffCommitSheet
          activeSessionId={activeSessionId}
          branchName={status?.branch || "当前分支"}
          dirtyCount={status?.dirtyCount ?? entries.length}
          onClose={closeCommit}
          onCommitGit={commitSessionGit}
          onCommitted={handleCommitted}
        />
      ) : null}
    </div>
  );
}
