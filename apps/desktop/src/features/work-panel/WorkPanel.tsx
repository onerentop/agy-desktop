import type {
  FileTreeNode,
  PreviewState,
  ReviewSnapshot,
  WorkingTreeDiffEntry,
} from "@agy-desktop/shared";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  File,
  Folder,
  GitCommit,
  Globe,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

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
  sessionId,
  projectPath,
}: {
  sessionId: string | null;
  projectPath: string | null;
}) {
  const showToast = useAppStore((s) => s.showToast);
  const [subMode, setSubMode] = useState<"turns" | "working">("turns");
  const [snapshots, setSnapshots] = useState<ReviewSnapshot[]>([]);
  const [workingDiffs, setWorkingDiffs] = useState<WorkingTreeDiffEntry[]>([]);
  const [isGitRepo, setIsGitRepo] = useState<boolean>(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [commitMsg, setCommitMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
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
    setIsGitRepo(st.isGitRepo);
    setSnapshots(snaps);
    setWorkingDiffs(wt);
    if (snaps.length === 0 && wt.length > 0) {
      setSubMode("working");
    }
  }, [projectPath, sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!projectPath) {
    return (
      <div className="p-4 text-xs text-[var(--text-secondary)]">
        Temporary session has no project workspace attached.
      </div>
    );
  }

  if (!isGitRepo) {
    return (
      <div className="p-4 text-xs text-[var(--text-secondary)]">
        This folder is not a Git repository. Initialize Git to enable per-turn Diff, guarded
        Rollback, and Commit.
      </div>
    );
  }

  const handleRollbackSnapshot = async (snap: ReviewSnapshot) => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.review.rollbackSnapshot(projectPath, snap.id);
      if (res.conflict) {
        showToast(res.reason ?? "Conflict detected: file changed externally.", "error");
      } else if (res.ok) {
        showToast(`Rolled back ${snap.relPath}`, "success");
        await load();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!commitMsg.trim()) return;
    setBusy(true);
    try {
      const res = await window.agyDesktop.review.commit(projectPath, commitMsg.trim());
      if (res.ok) {
        setCommitMsg("");
        showToast(`Committed (${res.commitHash ?? "HEAD"})`, "success");
        await load();
      } else {
        showToast(res.error ?? "Commit failed", "error");
      }
    } finally {
      setBusy(false);
    }
  };

  const selectedSnap = snapshots.find((s) => s.id === selectedId) ?? snapshots[0] ?? null;
  const selectedWorking =
    workingDiffs.find((w) => w.relPath === selectedId) ?? workingDiffs[0] ?? null;

  return (
    <div className="flex h-full flex-col">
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
            Turn History ({snapshots.length})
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
            Working Tree ({workingDiffs.length})
          </button>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          title="Refresh"
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {subMode === "turns" ? (
          snapshots.length === 0 ? (
            <div className="p-4 text-xs text-[var(--text-muted)]">
              No turn-level file snapshots recorded for this session yet.
            </div>
          ) : (
            <>
              <div className="max-h-44 shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] p-2">
                {snapshots.map((snap) => (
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
                    {snap.rolledBack ? (
                      <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                        rolled back
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRollbackSnapshot(snap)}
                        title="Guarded rollback"
                        className="shrink-0 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="min-h-0 flex-1 overflow-auto bg-[var(--bg-sidebar)]">
                {selectedSnap && (
                  <DiffLinesView diff={selectedSnap.diffHunks.join("\n") || "(empty diff)"} />
                )}
              </div>
            </>
          )
        ) : workingDiffs.length === 0 ? (
          <div className="p-4 text-xs text-[var(--text-muted)]">Working tree is clean.</div>
        ) : (
          <>
            <div className="max-h-44 shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] p-2">
              {workingDiffs.map((entry) => (
                <button
                  key={entry.relPath}
                  type="button"
                  onClick={() => setSelectedId(entry.relPath)}
                  className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs ${
                    selectedWorking?.relPath === entry.relPath
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span className="w-4 shrink-0 font-mono text-[10px] font-semibold uppercase">
                    {entry.status[0]}
                  </span>
                  <span className="truncate font-mono">{entry.relPath}</span>
                </button>
              ))}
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
              if (e.key === "Enter") void handleCommit();
            }}
            placeholder="Commit message..."
            className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
          <button
            type="button"
            disabled={busy || !commitMsg.trim()}
            onClick={() => void handleCommit()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
          >
            <GitCommit className="h-3.5 w-3.5" />
            <span>Commit</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function FilesTab({ projectPath }: { projectPath: string | null }) {
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const [tree, setTree] = useState<FileTreeNode[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>("");
  const [readError, setReadError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectPath) {
      setTree([]);
      return;
    }
    void window.agyDesktop.files
      .listTree(projectPath, undefined, 3)
      .then(setTree)
      .catch(() => setTree([]));
  }, [projectPath]);

  const openFile = async (relPath: string) => {
    if (!projectPath) return;
    setSelectedFile(relPath);
    setReadError(null);
    try {
      const res = await window.agyDesktop.files.readText(projectPath, relPath);
      setFileContent(res.content + (res.truncated ? "\n\n... [truncated]" : ""));
    } catch (err) {
      setReadError(err instanceof Error ? err.message : String(err));
      setFileContent("");
    }
  };

  if (!projectPath) {
    return (
      <div className="p-4 text-xs text-[var(--text-secondary)]">
        Temporary session has no project folder attached.
      </div>
    );
  }

  const renderNodes = (nodes: FileTreeNode[], depth = 0) =>
    nodes.map((node) => {
      const isOpen = Boolean(expanded[node.relPath]);
      return (
        <div key={node.relPath}>
          <button
            type="button"
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            onClick={() => {
              if (node.isDir) {
                setExpanded((e) => ({ ...e, [node.relPath]: !e[node.relPath] }));
              } else {
                void openFile(node.relPath);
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
      <div className="max-h-60 shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] p-1.5">
        {renderNodes(tree)}
      </div>
      <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-sidebar)]">
        {selectedFile ? (
          <>
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px]">
              <span className="truncate font-mono text-[var(--text-primary)]">{selectedFile}</span>
              <button
                type="button"
                onClick={() => insertComposerText(`@${selectedFile}`)}
                className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Insert @path
              </button>
            </div>
            {readError ? (
              <div className="p-3 text-xs text-[var(--status-error)]">{readError}</div>
            ) : (
              <pre className="selectable-content m-0 flex-1 overflow-auto p-3 font-mono text-[11.5px] leading-relaxed text-[var(--text-primary)]">
                {fileContent}
              </pre>
            )}
          </>
        ) : (
          <div className="p-4 text-xs text-[var(--text-muted)]">Select a file to inspect.</div>
        )}
      </div>
    </div>
  );
}

function PreviewTab({ suspended }: { suspended: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [urlInput, setUrlInput] = useState("http://localhost:5173");
  const [state, setState] = useState<PreviewState>({
    url: "about:blank",
    title: "Preview",
    canGoBack: false,
    canGoForward: false,
    isLoading: false,
  });

  useEffect(() => {
    return window.agyDesktop.preview.onStateChange((next) => {
      setState(next);
      if (next.url && next.url !== "about:blank") {
        setUrlInput(next.url);
      }
    });
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || suspended) {
      void window.agyDesktop.preview.unmount();
      return;
    }

    const syncBounds = (initialMount = false) => {
      const rect = el.getBoundingClientRect();
      const bounds = {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      if (initialMount) {
        void window.agyDesktop.preview.mount(bounds);
      } else {
        void window.agyDesktop.preview.setBounds(bounds);
      }
    };

    syncBounds(true);
    const observer = new ResizeObserver(() => syncBounds(false));
    observer.observe(el);
    window.addEventListener("resize", () => syncBounds(false));

    return () => {
      observer.disconnect();
      void window.agyDesktop.preview.unmount();
    };
  }, [suspended]);

  const navigate = async () => {
    const next = await window.agyDesktop.preview.navigate(urlInput);
    setState(next);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b border-[var(--border-subtle)] px-2 py-1.5">
        <button
          type="button"
          disabled={!state.canGoBack}
          onClick={() => void window.agyDesktop.preview.goBack()}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!state.canGoForward}
          onClick={() => void window.agyDesktop.preview.goForward()}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void window.agyDesktop.preview.reload()}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${state.isLoading ? "animate-spin" : ""}`} />
        </button>
        <input
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void navigate();
          }}
          placeholder="http://localhost:5173"
          className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 py-1 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
        />
        <button
          type="button"
          onClick={() => void window.agyDesktop.preview.openExternal(urlInput)}
          title="Open in external browser"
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
          <span>Preview paused while overlay is open</span>
        ) : state.url === "about:blank" ? (
          <div className="flex flex-col items-center gap-2">
            <Globe className="h-6 w-6 opacity-40" />
            <span>Enter a local dev server URL and press Enter</span>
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
  const commandPaletteOpen = useAppStore((s) => s.commandPaletteOpen);
  const destination = useAppStore((s) => s.destination);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const projects = useAppStore((s) => s.projects);

  const setWorkPanelTab = useAppStore((s) => s.setWorkPanelTab);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const setWorkPanelWidth = useAppStore((s) => s.setWorkPanelWidth);

  const dragging = useRef(false);

  if (!workPanelOpen || destination !== "chat") return null;

  const activeSession = sessions.find((s) => s.id === activeSessionId);
  const projectPath = activeSession?.projectId
    ? (projects.find((p) => p.id === activeSession.projectId)?.rootPath ?? null)
    : null;

  const onMouseDownResize = () => {
    dragging.current = true;
    const onMove = (ev: MouseEvent) => {
      if (!dragging.current) return;
      setWorkPanelWidth(window.innerWidth - ev.clientX);
    };
    const onUp = () => {
      dragging.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <aside
      style={{ width: workPanelWidth }}
      className="relative flex shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      {/* Resize handle */}
      <hr
        aria-orientation="vertical"
        onMouseDown={onMouseDownResize}
        className="absolute top-0 left-0 z-10 m-0 h-full w-1 cursor-col-resize border-0 bg-transparent hover:bg-[var(--border-strong)]"
      />

      {/* Tab Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-2">
        <div className="flex items-center gap-1">
          {(["review", "files", "preview"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setWorkPanelTab(tab)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                workPanelTab === tab
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t(tab)}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setWorkPanelOpen(false)}
          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Tab Body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {workPanelTab === "review" && (
          <ReviewTab sessionId={activeSessionId} projectPath={projectPath} />
        )}
        {workPanelTab === "files" && <FilesTab projectPath={projectPath} />}
        {workPanelTab === "preview" && <PreviewTab suspended={commandPaletteOpen} />}
      </div>
    </aside>
  );
}
