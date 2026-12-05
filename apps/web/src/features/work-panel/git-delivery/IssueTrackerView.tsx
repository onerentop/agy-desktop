import type { IssueTrackerProvider, TrackedIssueItem } from "@agy-desktop/shared";
import { ExternalLink, GitBranch, Loader2, RefreshCw, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useAppStore } from "../../../stores/appStore.ts";
import { openExternalUrlSafely } from "./gitDeliveryUtils.ts";

export function IssueTrackerView({
  projectId,
  projectPath,
  onSessionCreated,
}: {
  projectId: string | null;
  projectPath: string;
  onSessionCreated: (sessionId: string) => void;
}) {
  const showToast = useAppStore((s) => s.showToast);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const openReviewQueue = useAppStore((s) => s.openReviewQueue);
  const [provider, setProvider] = useState<IssueTrackerProvider>("github");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<TrackedIssueItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [linearKeyInput, setLinearKeyInput] = useState("");
  const [hasLinearKey, setHasLinearKey] = useState(false);
  const [startingId, setStartingId] = useState<string | null>(null);

  const loadIssues = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, linearStatus] = await Promise.all([
        window.agyDesktop.issues.list({
          projectPath,
          provider,
          state: "open",
          limit: 25,
          search: search.trim() || undefined,
        }),
        window.agyDesktop.issues.getLinearStatus().catch(() => ({ hasKey: false })),
      ]);
      setItems(listRes.items);
      setError(listRes.error ?? null);
      setHasLinearKey(linearStatus.hasKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [projectPath, provider, search]);

  useEffect(() => {
    void loadIssues();
  }, [loadIssues]);

  const handleSaveLinearKey = async () => {
    try {
      const res = await window.agyDesktop.issues.saveLinearApiKey(linearKeyInput);
      setHasLinearKey(res.hasKey);
      setLinearKeyInput("");
      showToast(res.hasKey ? "Linear API Key 已加密保存" : "已清除 Linear API Key", "success");
      await loadIssues();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleStartIssue = async (issue: TrackedIssueItem, createWorktree: boolean) => {
    if (!projectId) {
      showToast("当前会话未绑定项目，无法创建工单任务", "error");
      return;
    }
    setStartingId(issue.id);
    try {
      const res = await window.agyDesktop.issues.startWorktreeSession({
        projectId,
        projectPath,
        issue,
        createWorktree,
        autoSendPrompt: true,
      });
      await refreshProjectsAndSessions();
      onSessionCreated(res.session.id);
      if (res.warning) {
        showToast(res.warning, "info");
      } else {
        showToast(`已拉起 ${issue.key} 隔离 Worktree 任务并派发工单上下文`, "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setStartingId(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setProvider("github")}
            className={`rounded px-2 py-0.5 transition-colors ${
              provider === "github"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            GitHub Issues
          </button>
          <button
            type="button"
            onClick={() => setProvider("linear")}
            className={`rounded px-2 py-0.5 transition-colors ${
              provider === "linear"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            Linear
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => openReviewQueue("triggers")}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <Zap className="h-3 w-3 text-[var(--status-warning)]" />
            <span>自动触发器</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadIssues()}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            <span>刷新</span>
          </button>
        </div>
      </div>

      {provider === "linear" && (
        <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
          <input
            type="password"
            value={linearKeyInput}
            onChange={(e) => setLinearKeyInput(e.target.value)}
            placeholder={
              hasLinearKey
                ? "已配置 Linear API Key（输入新 Key 可覆盖）"
                : "输入 Linear API Key (lin_api_...)"
            }
            className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />
          <button
            type="button"
            onClick={() => void handleSaveLinearKey()}
            className="rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)]"
          >
            {linearKeyInput.trim() ? "保存" : hasLinearKey ? "清除" : "保存"}
          </button>
        </div>
      )}

      <div className="flex items-center gap-1.5">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void loadIssues();
          }}
          placeholder="按关键字或编号过滤工单…"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
        />
      </div>

      {error && (
        <div className="rounded-lg border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-2.5 py-2 text-[11px] text-[var(--status-error)]">
          {error}
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="flex items-center justify-center gap-1.5 py-10 text-[var(--text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>正在拉取工单列表…</span>
        </div>
      ) : items.length === 0 ? (
        <div className="py-10 text-center text-[11.5px] text-[var(--text-muted)]">
          暂无匹配的开放工单
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {items.map((issue) => (
            <div
              key={issue.id}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-[var(--accent-neutral)]">
                      {issue.key}
                    </span>
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {issue.title}
                    </span>
                  </div>
                  {issue.labels.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {issue.labels.slice(0, 4).map((label) => (
                        <span
                          key={label}
                          className="rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]"
                        >
                          {label}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {issue.url && (
                  <button
                    type="button"
                    onClick={() => openExternalUrlSafely(issue.url, showToast)}
                    title="在浏览器中查看工单"
                    aria-label="在浏览器中查看工单"
                    className="shrink-0 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="mt-2 flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  disabled={startingId !== null || !projectId}
                  onClick={() => void handleStartIssue(issue, true)}
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  {startingId === issue.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <GitBranch className="h-3 w-3" />
                  )}
                  <span>Worktree 开干</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
