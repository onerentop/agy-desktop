import type { WorktreeMergeResult } from "@agy-desktop/shared";
import { AlertTriangle, CheckCircle2, GitBranch, GitMerge, Loader2, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { MergeReadinessChecksStrip } from "../work-panel/GitDeliveryPanel.tsx";

function WorktreeMergeModal({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation();
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);
  const openWorktreeMergeModal = useAppStore((s) => s.openWorktreeMergeModal);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const refreshWorktreeStatus = useAppStore((s) => s.refreshWorktreeStatus);
  const showToast = useAppStore((s) => s.showToast);

  const session = sessions.find((s) => s.id === sessionId) ?? null;
  const project = session?.projectId
    ? (allProjects.find((p) => p.id === session.projectId) ?? null)
    : null;

  const [loading, setLoading] = useState(true);
  const [merging, setMerging] = useState(false);
  const [result, setResult] = useState<WorktreeMergeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const executedForSessionRef = useRef<string | null>(null);

  const projectRoot = project?.rootPath ?? null;
  const worktreePath = session?.worktreePath ?? null;
  const worktreeBranch = session?.worktreeBranch ?? null;
  const worktreeBaseBranch = session?.worktreeBaseBranch ?? null;

  useEffect(() => {
    if (executedForSessionRef.current === sessionId) return;
    if (!worktreePath || !worktreeBranch || !worktreeBaseBranch || !projectRoot) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    void window.agyDesktop.worktree
      .merge({
        projectPath: projectRoot,
        worktreePath,
        branch: worktreeBranch,
        baseBranch: worktreeBaseBranch,
        previewOnly: true,
        sessionId,
      })
      .then((res) => {
        if (active && executedForSessionRef.current !== sessionId) setResult(res);
      })
      .catch((err) => {
        if (active && executedForSessionRef.current !== sessionId) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId, projectRoot, worktreePath, worktreeBranch, worktreeBaseBranch]);

  if (!session || !project || !worktreePath || !worktreeBranch || !worktreeBaseBranch) {
    return null;
  }

  const handleExecuteMerge = async () => {
    executedForSessionRef.current = session.id;
    setMerging(true);
    setError(null);
    try {
      const res = await window.agyDesktop.worktree.merge({
        projectPath: project.rootPath,
        worktreePath,
        branch: worktreeBranch,
        baseBranch: worktreeBaseBranch,
        previewOnly: false,
        sessionId: session.id,
      });
      setResult(res);
      await refreshProjectsAndSessions();
      await refreshWorktreeStatus(session.id);
      if (res.ok) {
        showToast(t("wtMergeSuccess"), "success");
      } else {
        showToast(res.message, "error");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      showToast(msg, "error");
    } finally {
      setMerging(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => openWorktreeMergeModal(null)}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div className="relative z-10 flex max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-[var(--ds-shadow-popover)]">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <GitMerge className="h-4 w-4 text-[var(--status-running)]" />
            <span>{t("wtMergeModalTitle")}</span>
          </div>
          <button
            type="button"
            onClick={() => openWorktreeMergeModal(null)}
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3.5 py-2.5 text-xs">
            <GitBranch className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span className="font-mono font-medium text-[var(--text-primary)]">
              {session.worktreeBranch}
            </span>
            <span className="text-[var(--text-muted)]">→</span>
            <span className="font-mono font-medium text-[var(--text-primary)]">
              {session.worktreeBaseBranch}
            </span>
            {result && (
              <span className="ml-auto font-mono text-[11px] text-[var(--text-secondary)]">
                ↑{result.ahead} / ↓{result.behind}
              </span>
            )}
          </div>

          {loading ? (
            <div className="flex items-center gap-2 py-8 text-xs text-[var(--text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t("wtMergePreviewLoading")}</span>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 p-3 text-xs text-[var(--status-error)]">
              {error}
            </div>
          ) : result ? (
            <div className="flex flex-col gap-4">
              {!result.previewOnly && result.ok && (
                <div className="flex items-center gap-2 rounded-xl border border-[var(--status-success)]/40 bg-[var(--status-success)]/10 p-3 text-xs text-[var(--status-success)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{result.message}</span>
                </div>
              )}

              {result.conflicted && result.conflictFiles.length > 0 && (
                <div className="rounded-xl border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 p-3 text-xs text-[var(--status-error)]">
                  <div className="mb-1.5 flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{t("wtMergeConflictTitle")}</span>
                  </div>
                  <ul className="list-disc pl-5 font-mono text-[11px]">
                    {result.conflictFiles.map((cf) => (
                      <li key={cf}>{cf}</li>
                    ))}
                  </ul>
                </div>
              )}

              {result.previewOnly && result.behind > 0 && (
                <div className="flex items-center gap-2 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 p-3 text-xs text-[var(--status-warning)]">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{t("wtMergeBehindWarning", { count: result.behind })}</span>
                </div>
              )}

              {result.previewOnly && result.mainDirty && (
                <div className="flex items-center gap-2 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 p-3 text-xs text-[var(--status-warning)]">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{t("wtMergeMainDirtyWarning")}</span>
                </div>
              )}

              {/* Pre-Merge Quality Readiness Checks (P0-2) */}
              {result.previewOnly && (
                <MergeReadinessChecksStrip projectPath={worktreePath} compact />
              )}

              <div>
                <div className="mb-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  {t("wtMergeCommits", { count: result.commits.length })}
                </div>
                {result.commits.length === 0 ? (
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-muted)]">
                    {t("wtMergeNoCommits")}
                  </div>
                ) : (
                  <div className="flex max-h-36 flex-col gap-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
                    {result.commits.map((c) => (
                      <div key={c.hash} className="flex items-center gap-2 text-xs">
                        <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                          {c.hash}
                        </span>
                        <span className="truncate text-[var(--text-primary)]">{c.subject}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  {t("wtMergeFiles", { count: result.changedFiles.length })}
                </div>
                {result.changedFiles.length > 0 && (
                  <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 font-mono text-[11.5px]">
                    {result.changedFiles.map((f) => (
                      <div key={`${f.status}:${f.path}`} className="flex items-center gap-2">
                        <span className="w-5 shrink-0 font-semibold text-[var(--status-running)]">
                          {f.status}
                        </span>
                        <span className="truncate text-[var(--text-primary)]">{f.path}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={() => openWorktreeMergeModal(null)}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            {t("close")}
          </button>
          {result?.previewOnly && (
            <button
              type="button"
              disabled={merging || result.commits.length === 0}
              onClick={() => void handleExecuteMerge()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              {merging ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitMerge className="h-3.5 w-3.5" />
              )}
              <span>{t("wtMergeExecute")}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function WorktreeDeleteConfirmModal({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation();
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);
  const openWorktreeDeleteModal = useAppStore((s) => s.openWorktreeDeleteModal);
  const deleteSession = useAppStore((s) => s.deleteSession);
  const showToast = useAppStore((s) => s.showToast);

  const [busy, setBusy] = useState(false);

  const session = sessions.find((s) => s.id === sessionId) ?? null;
  const project = session?.projectId
    ? (allProjects.find((p) => p.id === session.projectId) ?? null)
    : null;

  if (!session) return null;

  const handleConfirm = async () => {
    setBusy(true);
    try {
      if (project && session.worktreePath && session.worktreeBranch) {
        await window.agyDesktop.worktree
          .cleanup({
            projectPath: project.rootPath,
            worktreePath: session.worktreePath,
            branch: session.worktreeBranch,
            sessionId: session.id,
            force: true,
          })
          .catch(() => {});
      }
      await deleteSession(session.id);
      openWorktreeDeleteModal(null);
      showToast(t("wtCleanedSuccess"), "info");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => openWorktreeDeleteModal(null)}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-[var(--ds-shadow-popover)]">
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-5 py-3.5 text-sm font-semibold text-[var(--status-error)]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{t("wtDeleteModalTitle")}</span>
        </div>
        <div className="p-5 text-xs leading-relaxed text-[var(--text-secondary)]">
          <p>{t("wtDeleteModalDesc")}</p>
          {session.worktreeBranch && (
            <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-2 font-mono text-[11px] text-[var(--text-primary)]">
              <div>{session.worktreeBranch}</div>
              {session.worktreePath && (
                <div className="mt-0.5 truncate text-[var(--text-muted)]">
                  {session.worktreePath}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={() => openWorktreeDeleteModal(null)}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--status-error)] px-3.5 py-1.5 text-xs font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            <span>{t("wtDeleteConfirmBtn")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function WorktreeModalsHost() {
  const worktreeMergeModalSessionId = useAppStore((s) => s.worktreeMergeModalSessionId);
  const worktreeDeleteModalSessionId = useAppStore((s) => s.worktreeDeleteModalSessionId);

  return (
    <>
      {worktreeMergeModalSessionId && (
        <WorktreeMergeModal sessionId={worktreeMergeModalSessionId} />
      )}
      {worktreeDeleteModalSessionId && (
        <WorktreeDeleteConfirmModal sessionId={worktreeDeleteModalSessionId} />
      )}
    </>
  );
}
