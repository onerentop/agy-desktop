import type {
  FileTreeNode,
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
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  File,
  Flame,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommit,
  GitMerge,
  Globe,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore, type WorkPanelTab } from "../../stores/appStore.ts";
import { ShikiCodeView } from "../chat/MarkdownRenderer.tsx";
import { SandboxedPluginFrame } from "../extensions/SandboxedPluginFrame.tsx";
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

function DiffLinesView({ diff }: { diff: string }) {
  let lineNo = 0;
  const rows = diff.split("\n").map((line) => {
    lineNo += 1;
    return { id: `line-${lineNo}`, text: line };
  });
  return (
    <pre className="selectable-content m-0 overflow-x-auto p-3 font-mono text-[11.5px] leading-relaxed">
      {rows.map((row) => {
        const line = row.text;
        const cls =
          line.startsWith("+") && !line.startsWith("+++")
            ? "bg-[var(--status-success)]/12 text-[var(--status-success)]"
            : line.startsWith("-") && !line.startsWith("---")
              ? "bg-[var(--status-error)]/12 text-[var(--status-error)]"
              : line.startsWith("@@")
                ? "text-[var(--text-muted)]"
                : "text-[var(--text-secondary)]";
        return (
          <div key={row.id} className={`px-1 ${cls}`}>
            {line || " "}
          </div>
        );
      })}
    </pre>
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
  const showToast = useAppStore((s) => s.showToast);

  const [subMode, setSubMode] = useState<"turns" | "working">("turns");
  const [snapshots, setSnapshots] = useState<ReviewSnapshot[]>([]);
  const [workingDiffs, setWorkingDiffs] = useState<WorkingTreeDiffEntry[]>([]);
  const [isGitRepo, setIsGitRepo] = useState<boolean>(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedPaths, setCheckedPaths] = useState<Record<string, boolean>>({});
  const [commitMsg, setCommitMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmCleanup, setConfirmCleanup] = useState(false);

  const loadSeqRef = useRef(0);

  useEffect(() => {
    if (sessionId !== undefined) {
      setConfirmCleanup(false);
      setSelectedId(null);
      setCommitMsg("");
    }
  }, [sessionId]);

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
                  <DiffLinesView diff={selectedSnap.diffHunks.join("\n") || "(empty diff)"} />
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
              {selectedWorking && <DiffLinesView diff={selectedWorking.diff || "(no diff)"} />}
            </div>
          </>
        )}
      </div>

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

  const [activeRootPath, setActiveRootPath] = useState<string | null>(projectPath);
  const [tree, setTree] = useState<FileTreeNode[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [fileContent, setFileContent] = useState<string>("");
  const [readError, setReadError] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [lineStart, setLineStart] = useState("");
  const [lineEnd, setLineEnd] = useState("");

  useEffect(() => {
    setActiveRootPath(projectPath);
  }, [projectPath]);

  const effectiveRoot = activeRootPath ?? projectPath;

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

  useEffect(() => {
    if (!effectiveRoot || !selectedFile) {
      setFileContent("");
      setReadError(null);
      return;
    }
    let active = true;
    setReadError(null);
    void window.agyDesktop.files
      .readText(effectiveRoot, selectedFile)
      .then((res) => {
        if (!active) return;
        setFileContent(res.content + (res.truncated ? "\n\n... [truncated]" : ""));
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

  const visibleTree = useMemo(() => filterTreeNodes(tree, searchQuery), [tree, searchQuery]);

  if (!effectiveRoot) {
    return <div className="p-4 text-xs text-[var(--text-secondary)]">{t("noWorkspaceTemp")}</div>;
  }

  const isFiltering = searchQuery.trim().length > 0;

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
                <File className="h-3.5 w-3.5 shrink-0 opacity-60" />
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

      {/* Search + Refresh + Reveal toolbar */}
      <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
        <div className="flex flex-1 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 py-1">
          <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("searchFilesPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={loadTree}
          title={t("refresh")}
          className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void revealProjectInFolder(effectiveRoot)}
          title={t("openInExplorer")}
          className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="max-h-56 shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] p-1.5">
        {visibleTree.length === 0 ? (
          <div className="p-3 text-center text-xs text-[var(--text-muted)]">{t("noResults")}</div>
        ) : (
          renderNodes(visibleTree)
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-sidebar)]">
        {selectedFile ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px]">
              <span className="truncate font-mono text-[var(--text-primary)]">{selectedFile}</span>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                <input
                  type="number"
                  min={1}
                  value={lineStart}
                  onChange={(e) => setLineStart(e.target.value)}
                  placeholder={t("lineStartPlaceholder")}
                  className="w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none"
                />
                <span className="text-[var(--text-muted)]">-</span>
                <input
                  type="number"
                  min={1}
                  value={lineEnd}
                  onChange={(e) => setLineEnd(e.target.value)}
                  placeholder={t("lineEndPlaceholder")}
                  className="w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none"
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

  const containerRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  const previewUrlRef = useRef(previewUrl);
  previewUrlRef.current = previewUrl;
  const [tabsState, setTabsState] = useState<PreviewTabsState>({
    activeTabId: null,
    tabs: [],
  });
  const [urlInput, setUrlInput] = useState(previewUrl || "http://localhost:5173");

  const activeTab: PreviewTabState | null =
    tabsState.tabs.find((tab) => tab.tabId === tabsState.activeTabId) ?? tabsState.tabs[0] ?? null;

  const hasTabs = tabsState.tabs.length > 0;
  const hasActiveUrl = previewUrl.trim().length > 0;
  const shouldMount = !suspended && (hasTabs || hasActiveUrl);

  useEffect(() => {
    let active = true;
    void window.agyDesktop.preview
      .getState()
      .then((initial) => {
        if (active) setTabsState(initial);
      })
      .catch(() => {});
    const unsub = window.agyDesktop.preview.onStateChange((next) => {
      if (!active) return;
      setTabsState(next);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const activeTabId = activeTab?.tabId ?? null;
  const activeTabUrl = activeTab?.url ?? null;
  const activeTabIsLocalHtml = activeTab?.isLocalHtml ?? false;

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
      return {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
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
          onClick={() => void window.agyDesktop.preview.openExternal(activeTab?.url || urlInput)}
          title={t("openExternal")}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </button>
      </div>
      <div
        ref={containerRef}
        className="flex flex-1 items-center justify-center bg-[var(--bg-sidebar)] text-xs text-[var(--text-muted)]"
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
    Object.values(openFloatingWidgets).some(Boolean) ||
    mainView !== "chat";

  const activePluginView = pluginViews.find((v) => v.tabId === workPanelTab) ?? null;

  const onMouseDownResize = () => {
    if (workPanelMaximized) return;
    dragging.current = true;
    const onMove = (ev: MouseEvent) => {
      if (!dragging.current) return;
      setWorkPanelWidth(window.innerWidth - ev.clientX);
    };
    const cleanup = () => {
      dragging.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current?.();
    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
  };

  return (
    <aside
      style={workPanelMaximized ? undefined : { width: workPanelWidth }}
      className={`relative flex flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] ${
        workPanelMaximized ? "min-w-0 flex-1" : "shrink-0"
      }`}
    >
      {/* Resize handle (double-click resets to 360px) */}
      {!workPanelMaximized && (
        <hr
          aria-orientation="vertical"
          onMouseDown={onMouseDownResize}
          onDoubleClick={resetWorkPanelWidth}
          className="absolute top-0 left-0 z-10 m-0 h-full w-1 cursor-col-resize border-0 bg-transparent hover:bg-[var(--border-strong)]"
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
