import type { Session, WorktreeInfo } from "@agy-desktop/shared";
import { Bot, GitBranch, Loader2, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.ts";
import {
  listOrchestratorWorkersRpc,
  listProjectWorktreesRpc,
} from "../../services/mobileOpsApi.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import { mobileRuntime } from "../../stores/slices/runtime.ts";
import { formatRelativeTime } from "../../utils/format.ts";

interface MobileSubagentsSheetProps {
  open: boolean;
  onClose: () => void;
}

type SubagentsTab = "workers" | "worktrees";

interface ProjectWorktreeGroup {
  projectId: string;
  projectName: string;
  rootPath: string;
  worktrees: WorktreeInfo[];
}

export default function MobileSubagentsSheet({ open, onClose }: MobileSubagentsSheetProps) {
  const sessions = useMobileStore((s) => s.sessions);
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const projects = useMobileStore((s) => s.projects);

  const [tab, setTab] = useState<SubagentsTab>("workers");
  const [workers, setWorkers] = useState<Session[]>([]);
  const [worktreeGroups, setWorktreeGroups] = useState<ProjectWorktreeGroup[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const client = mobileRuntime.activeApiClient;
    if (!client) {
      setError("当前未连接到任何桌面主机");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      // 1. Collect orchestrator workers from active session + any parent sessions that have subagents
      const candidateParentIds = new Set<string>();
      if (activeSessionId) {
        candidateParentIds.add(activeSessionId);
      }
      const localWorkers: Session[] = [];
      for (const s of sessions) {
        if (s.parentSessionId) {
          candidateParentIds.add(s.parentSessionId);
          localWorkers.push(s);
        }
      }

      const workerMap = new Map<string, Session>();
      for (const w of localWorkers) {
        workerMap.set(w.id, w);
      }

      const parentList = Array.from(candidateParentIds).slice(0, 8);
      const workerResults = await Promise.allSettled(
        parentList.map((parentId) => listOrchestratorWorkersRpc(client, parentId)),
      );
      for (const res of workerResults) {
        if (res.status === "fulfilled") {
          for (const w of res.value) {
            workerMap.set(w.id, w);
          }
        }
      }
      const sortedWorkers = Array.from(workerMap.values()).sort(
        (a, b) => b.updatedAt - a.updatedAt,
      );
      setWorkers(sortedWorkers);

      // 2. Fetch worktrees across active projects
      const activeProjects = projects.filter((p) => !p.archived && p.rootPath.trim().length > 0);
      const wtResults = await Promise.allSettled(
        activeProjects.map(async (project) => {
          const list = await listProjectWorktreesRpc(client, project.rootPath);
          return {
            projectId: project.id,
            projectName: project.name,
            rootPath: project.rootPath,
            worktrees: list,
          } satisfies ProjectWorktreeGroup;
        }),
      );
      const nextGroups: ProjectWorktreeGroup[] = [];
      for (const res of wtResults) {
        if (res.status === "fulfilled" && res.value.worktrees.length > 0) {
          nextGroups.push(res.value);
        }
      }
      setWorktreeGroups(nextGroups);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载子代理与 Worktree 状态失败");
    } finally {
      setLoading(false);
    }
  }, [activeSessionId, projects, sessions]);

  useEffect(() => {
    if (!open) return;
    void loadData();
  }, [open, loadData]);

  useEscapeToClose(open, onClose);
  if (!open) return null;

  const filteredGroups =
    selectedProjectId === "all"
      ? worktreeGroups
      : worktreeGroups.filter((g) => g.projectId === selectedProjectId);

  const totalWorktrees = worktreeGroups.reduce((acc, g) => acc + g.worktrees.length, 0);

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭子代理与 Worktree 面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="子代理与 Worktree 状态"
        className="safe-pb relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[var(--border-subtle)]" />
        <div className="hairline-b flex shrink-0 items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Bot className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate text-[15px] font-bold text-[var(--text-primary)]">
              子代理与 Worktree
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="刷新状态"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-transform enabled:active:scale-[0.96] disabled:opacity-45"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-transform enabled:active:scale-[0.96]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="shrink-0 px-4 pt-3">
          <div className="grid grid-cols-2 gap-1.5 rounded-[12px] bg-[var(--bg-subtle)] p-1">
            <button
              type="button"
              onClick={() => setTab("workers")}
              className={`min-h-[40px] rounded-[9px] text-[12.5px] font-semibold transition-colors enabled:active:scale-[0.96] ${
                tab === "workers"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              Subagents ({workers.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("worktrees")}
              className={`min-h-[40px] rounded-[9px] text-[12.5px] font-semibold transition-colors enabled:active:scale-[0.96] ${
                tab === "worktrees"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              Worktrees ({totalWorktrees})
            </button>
          </div>
        </div>

        <div className="overscroll-contain flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
          {error ? (
            <div
              role="alert"
              aria-live="assertive"
              className="rounded-[13px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2.5 text-[12px] text-[var(--status-error-fg)]"
            >
              {error}
            </div>
          ) : null}

          {loading && workers.length === 0 && worktreeGroups.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>正在拉取子代理与 Worktree 列表…</span>
            </div>
          ) : tab === "workers" ? (
            workers.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-[var(--text-muted)]">
                当前没有活跃或历史 Subagent Worker 记录
              </div>
            ) : (
              <div className="space-y-2.5">
                {workers.map((worker) => {
                  const status = worker.workerStatus ?? "idle";
                  const statusCls =
                    status === "running"
                      ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                      : status === "completed"
                        ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                        : status === "failed"
                          ? "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
                          : "bg-[var(--bg-active)] text-[var(--text-muted)]";
                  return (
                    <article
                      key={worker.id}
                      className="rounded-[15px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                            {worker.workerRole || worker.title}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--text-muted)]">
                            {worker.modelId ? (
                              <span className="font-mono">{worker.modelId}</span>
                            ) : null}
                            <span>更新于 {formatRelativeTime(worker.updatedAt)}</span>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold ${statusCls}`}
                        >
                          {status}
                        </span>
                      </div>
                      {worker.workerTask ? (
                        <div className="mt-2 line-clamp-2 text-[12px] text-[var(--text-secondary)]">
                          {worker.workerTask}
                        </div>
                      ) : null}
                      {worker.workerSummary ? (
                        <div className="mt-1.5 line-clamp-2 rounded-[10px] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] text-[var(--text-muted)]">
                          {worker.workerSummary}
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            )
          ) : (
            <div className="space-y-3">
              {worktreeGroups.length > 1 ? (
                <div>
                  <label
                    htmlFor="mobile-worktree-project-filter"
                    className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
                  >
                    按项目筛选
                  </label>
                  <select
                    id="mobile-worktree-project-filter"
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    className="min-h-[42px] w-full rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[16px] text-[var(--text-primary)] focus:border-[var(--accent-brand)] focus:outline-none"
                  >
                    <option value="all">全部项目 ({totalWorktrees})</option>
                    {worktreeGroups.map((group) => (
                      <option key={group.projectId} value={group.projectId}>
                        {group.projectName} ({group.worktrees.length})
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {filteredGroups.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-[var(--text-muted)]">
                  当前项目未发现 Git Worktree
                </div>
              ) : (
                filteredGroups.map((group) => (
                  <section key={group.projectId} className="space-y-2">
                    <div className="flex items-center justify-between text-[12px] font-semibold text-[var(--text-secondary)]">
                      <span className="truncate">{group.projectName}</span>
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        {group.worktrees.length} 个
                      </span>
                    </div>
                    <div className="space-y-2">
                      {group.worktrees.map((wt) => (
                        <div
                          key={wt.path}
                          className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                              <span className="truncate font-mono text-[12.5px] font-semibold text-[var(--text-primary)]">
                                {wt.branch || "(detached)"}
                              </span>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                wt.isMain
                                  ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                                  : "bg-[var(--bg-active)] text-[var(--text-secondary)]"
                              }`}
                            >
                              {wt.isMain ? "主工作区" : "Worktree"}
                            </span>
                          </div>
                          <div className="mt-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                            {wt.path}
                          </div>
                          {wt.head ? (
                            <div className="mt-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                              HEAD {wt.head.slice(0, 8)}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </section>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
