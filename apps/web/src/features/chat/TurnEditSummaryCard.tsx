import type { ReviewSnapshot, WorkingTreeDiffEntry } from "@agy-desktop/shared";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  FileDiff,
  Loader2,
  RotateCcw,
  X,
} from "lucide-react";
import { memo, useCallback, useMemo, useState } from "react";
import { toProjectRelativePath } from "./turnProcessModel.ts";

export interface TurnEditSummaryCardProps {
  sessionId: string;
  turnId: string | null;
  changedPaths: string[];
  projectPath?: string | null;
  onOpenReview: () => void;
}

const INITIAL_VISIBLE_COUNT = 20;

interface FeedbackNotice {
  tone: "success" | "error" | "info";
  text: string;
}

function normalizeRelPath(rawPath: string, projectPath?: string | null): string {
  return toProjectRelativePath(rawPath, projectPath ?? null)
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
}

function splitDirAndFile(relPath: string): { dir: string; fileName: string } {
  const normalized = relPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) {
    return { dir: "", fileName: normalized };
  }
  return {
    dir: normalized.slice(0, idx + 1),
    fileName: normalized.slice(idx + 1),
  };
}

function pathsMatch(candidate: string, target: string): boolean {
  const a = candidate.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
  const b = target.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
  if (a === b) return true;
  return a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

interface DiffPreviewLine {
  id: string;
  text: string;
}

function extractDiffLines(rawDiff: string, relPath: string): DiffPreviewLine[] {
  const lines = rawDiff.replace(/\r\n/g, "\n").split("\n");
  const out: DiffPreviewLine[] = [];
  let inHunk = false;
  let seq = 0;
  for (const line of lines) {
    seq += 1;
    if (line.startsWith("@@")) {
      inHunk = true;
      out.push({ id: `${relPath}:hunk:${seq}`, text: line });
      continue;
    }
    if (inHunk) {
      out.push({ id: `${relPath}:line:${seq}`, text: line });
    }
  }
  if (out.length > 0) return out;
  let fallbackSeq = 0;
  return lines.map((text) => {
    fallbackSeq += 1;
    return { id: `${relPath}:raw:${fallbackSeq}`, text };
  });
}

export const TurnEditSummaryCard = memo(function TurnEditSummaryCard({
  sessionId,
  turnId,
  changedPaths,
  projectPath,
  onOpenReview,
}: TurnEditSummaryCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [showAllFiles, setShowAllFiles] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [diffCache, setDiffCache] = useState<WorkingTreeDiffEntry[] | null>(null);
  const [snapshotCache, setSnapshotCache] = useState<ReviewSnapshot[] | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);

  const [confirmingRollback, setConfirmingRollback] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackNotice | null>(null);

  const normalizedPaths = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of changedPaths) {
      const rel = normalizeRelPath(raw, projectPath);
      if (!rel) continue;
      const key = rel.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(rel);
      }
    }
    return list;
  }, [changedPaths, projectPath]);

  const loadDiffIfNeeded = useCallback(async () => {
    if (diffCache !== null) return;
    setDiffLoading(true);
    setDiffError(null);
    try {
      const targetKey = projectPath?.trim() || sessionId;
      const [workingEntries, turnSnapshots] = await Promise.all([
        window.agyDesktop.review.workingTreeDiff(targetKey).catch(() => null),
        turnId
          ? window.agyDesktop.review.listTurnSnapshots(sessionId).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (workingEntries === null && turnSnapshots === null) {
        setDiffError("无法读取当前工作区 Diff，请检查 Git 仓库状态。");
        setDiffCache([]);
        setSnapshotCache([]);
        return;
      }
      setDiffCache(workingEntries ?? []);
      setSnapshotCache(turnSnapshots ?? []);
    } catch (err) {
      setDiffError(err instanceof Error ? err.message : String(err));
      setDiffCache([]);
      setSnapshotCache([]);
    } finally {
      setDiffLoading(false);
    }
  }, [diffCache, projectPath, sessionId, turnId]);

  const handleToggleFile = useCallback(
    (relPath: string) => {
      if (selectedPath === relPath) {
        setSelectedPath(null);
        return;
      }
      setSelectedPath(relPath);
      void loadDiffIfNeeded();
    },
    [loadDiffIfNeeded, selectedPath],
  );

  const selectedDiffText = useMemo(() => {
    if (!selectedPath) return null;
    if (diffCache) {
      const match = diffCache.find((entry) => pathsMatch(entry.relPath, selectedPath));
      if (match?.diff.trim()) {
        return match.diff;
      }
    }
    if (snapshotCache && turnId) {
      const snap = snapshotCache.find(
        (item) => item.turnId === turnId && pathsMatch(item.relPath, selectedPath),
      );
      if (snap && snap.diffHunks.length > 0) {
        return snap.diffHunks.join("\n");
      }
    }
    return null;
  }, [diffCache, selectedPath, snapshotCache, turnId]);

  const handleConfirmRollback = useCallback(async () => {
    if (!turnId || rollingBack) return;
    setRollingBack(true);
    setFeedback(null);
    try {
      const targetKey = projectPath?.trim() || sessionId;
      const res = await window.agyDesktop.review.rollbackTurn(targetKey, turnId);
      setConfirmingRollback(false);
      if (res.conflict) {
        setFeedback({
          tone: "error",
          text: res.reason?.trim() || "撤销失败：工作区文件已发生后续修改冲突。",
        });
      } else if (res.ok) {
        const count = res.rolledBackPaths.length;
        setDiffCache(null);
        setSnapshotCache(null);
        setSelectedPath(null);
        setFeedback({
          tone: "success",
          text: count > 0 ? `已撤销本轮 ${count} 个文件的改动。` : "已撤销本轮改动。",
        });
      } else {
        setFeedback({
          tone: "error",
          text: res.reason?.trim() || "撤销本轮改动失败。",
        });
      }
    } catch (err) {
      setConfirmingRollback(false);
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRollingBack(false);
    }
  }, [projectPath, rollingBack, sessionId, turnId]);

  if (normalizedPaths.length === 0) {
    return null;
  }

  const visiblePaths = showAllFiles
    ? normalizedPaths
    : normalizedPaths.slice(0, INITIAL_VISIBLE_COUNT);
  const hiddenCount = normalizedPaths.length - visiblePaths.length;

  return (
    <div className="mt-2.5 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 transition-colors">
      {/* Compact Single-Row Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="inline-flex min-w-0 items-center gap-2 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:text-[var(--text-primary)]"
        >
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-[var(--status-info-border)] bg-[var(--status-info-soft)] text-[var(--status-info)]">
            <FileDiff className="h-3 w-3" />
          </span>
          <span className="truncate tabular-nums">本轮已编辑 {normalizedPaths.length} 个文件</span>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {expanded ? (
              <ChevronDown className="h-3 w-3 shrink-0" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0" />
            )}
            <span>{expanded ? "收起文件" : "展开文件"}</span>
          </button>

          <button
            type="button"
            onClick={onOpenReview}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ExternalLink className="h-3 w-3 shrink-0" />
            <span>查看完整 Diff</span>
          </button>

          {turnId &&
            (confirmingRollback ? (
              <div className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-1.5 py-0.5">
                <button
                  type="button"
                  disabled={rollingBack}
                  onClick={() => void handleConfirmRollback()}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/15 disabled:opacity-50"
                >
                  {rollingBack ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Check className="h-3 w-3" />
                  )}
                  <span>确认撤销？</span>
                </button>
                <button
                  type="button"
                  disabled={rollingBack}
                  onClick={() => setConfirmingRollback(false)}
                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  <X className="h-3 w-3" />
                  <span>取消</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={rollingBack}
                onClick={() => {
                  setFeedback(null);
                  setConfirmingRollback(true);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--status-error-border)] hover:bg-[var(--status-error-soft)] hover:text-[var(--status-error)] disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3 shrink-0" />
                <span>撤销本轮改动</span>
              </button>
            ))}
        </div>
      </div>

      {/* Inline Rollback Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-center justify-between gap-2 border-t px-3 py-1.5 text-[11px] ${
            feedback.tone === "success"
              ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success)]"
              : feedback.tone === "error"
                ? "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error)]"
                : "border-[var(--status-info-border)] bg-[var(--status-info-soft)] text-[var(--status-info)]"
          }`}
        >
          <span className="min-w-0 break-words">{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="关闭提示"
            className="shrink-0 rounded p-0.5 opacity-75 transition-opacity hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Expanded Changed Files List + Inline Diff Preview */}
      {expanded && (
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-2">
          <div className="flex flex-col gap-1">
            {visiblePaths.map((relPath) => {
              const { dir, fileName } = splitDirAndFile(relPath);
              const isSelected = selectedPath === relPath;
              return (
                <div key={relPath} className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => handleToggleFile(relPath)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                      isSelected
                        ? "border-[var(--border-strong)] bg-[var(--bg-active)]"
                        : "border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5 font-mono text-[11.5px]">
                      <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      <span className="truncate">
                        {dir && <span className="text-[var(--text-muted)]">{dir}</span>}
                        <span className="font-medium text-[var(--text-primary)]">{fileName}</span>
                      </span>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] text-[var(--text-muted)]">
                      <span>{isSelected ? "收起 Diff" : "预览 Diff"}</span>
                      {isSelected ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                    </span>
                  </button>

                  {isSelected && (
                    <div className="mt-1 mb-1.5 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
                      {diffLoading ? (
                        <div className="flex items-center gap-1.5 px-3 py-2.5 text-[11px] text-[var(--text-muted)]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>正在加载文件 Diff…</span>
                        </div>
                      ) : diffError ? (
                        <div className="px-3 py-2 text-[11px] text-[var(--status-error)]">
                          {diffError}
                        </div>
                      ) : selectedDiffText ? (
                        <div className="max-h-60 overflow-auto py-1 font-mono text-[11px] leading-relaxed">
                          {extractDiffLines(selectedDiffText, relPath).map((entry) => {
                            const line = entry.text;
                            const isAdd = line.startsWith("+") && !line.startsWith("+++");
                            const isDel = line.startsWith("-") && !line.startsWith("---");
                            const isHunk = line.startsWith("@@");
                            const lineCls = isAdd
                              ? "bg-[var(--status-success-soft)] text-[var(--status-success)]"
                              : isDel
                                ? "bg-[var(--status-error-soft)] text-[var(--status-error)]"
                                : isHunk
                                  ? "bg-[var(--status-info-soft)] text-[var(--status-info)]"
                                  : "text-[var(--text-secondary)]";
                            return (
                              <div
                                key={entry.id}
                                className={`whitespace-pre px-2.5 py-px ${lineCls}`}
                              >
                                {line || " "}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="px-3 py-2 text-[11px] text-[var(--text-muted)]">
                          当前工作区暂无该文件的未提交 Diff 片段，可点击「查看完整
                          Diff」核对历史快照。
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setShowAllFiles(true)}
              className="mt-1.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1 text-center text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              展开其余 {hiddenCount} 个文件
            </button>
          )}
        </div>
      )}
    </div>
  );
});
