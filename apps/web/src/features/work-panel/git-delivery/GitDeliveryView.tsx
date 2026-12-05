import type { GitPrStatusResult, SessionIssueRef } from "@agy-desktop/shared";
import {
  AlertTriangle,
  ExternalLink,
  GitPullRequest,
  Loader2,
  RefreshCw,
  Send,
  UploadCloud,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { buildPrFeedbackFixPrompt, openExternalUrlSafely } from "./gitDeliveryUtils.ts";
import { MergeReadinessChecksStrip } from "./MergeReadinessChecksStrip.tsx";

export function GitDeliveryView({
  projectPath,
  baseBranch,
  issueRef,
  onDispatchFixPrompt,
  onAfterPush,
}: {
  projectPath: string;
  baseBranch?: string | null;
  issueRef?: SessionIssueRef | null;
  onDispatchFixPrompt: (prompt: string) => void;
  onAfterPush?: () => void;
}) {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);

  const [prStatus, setPrStatus] = useState<GitPrStatusResult | null>(null);
  const [loadingPr, setLoadingPr] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pushSummary, setPushSummary] = useState<string | null>(null);
  const [creatingPr, setCreatingPr] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");
  const [prBase, setPrBase] = useState(baseBranch ?? "");
  const [prDraft, setPrDraft] = useState(false);

  const mountedRef = useRef(true);
  const projectPathRef = useRef(projectPath);
  const prSeqRef = useRef(0);
  const pushSeqRef = useRef(0);
  const createPrSeqRef = useRef(0);
  projectPathRef.current = projectPath;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setPrBase(baseBranch ?? "");
  }, [baseBranch]);

  const loadPrStatus = useCallback(async () => {
    const seq = ++prSeqRef.current;
    const targetProj = projectPath;
    setLoadingPr(true);
    try {
      const res = await window.agyDesktop.gitDelivery.getPrStatus(targetProj, baseBranch ?? null);
      if (
        !mountedRef.current ||
        seq !== prSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      setPrStatus(res);
    } catch (err) {
      if (
        !mountedRef.current ||
        seq !== prSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current && seq === prSeqRef.current && projectPathRef.current === targetProj) {
        setLoadingPr(false);
      }
    }
  }, [projectPath, baseBranch, showToast]);

  useEffect(() => {
    pushSeqRef.current += 1;
    createPrSeqRef.current += 1;
    setPushing(false);
    setCreatingPr(false);
    setPrStatus(null);
    setPushSummary(null);
    setPrTitle(issueRef ? `${issueRef.key ? `${issueRef.key}: ` : ""}${issueRef.title}` : "");
    setPrBody(
      issueRef
        ? issueRef.provider === "github" && typeof issueRef.number === "number"
          ? `Closes #${issueRef.number}`
          : issueRef.key
            ? `Closes ${issueRef.key}`
            : ""
        : "",
    );
    void loadPrStatus();
  }, [loadPrStatus, issueRef]);

  const handlePush = async () => {
    if (pushing) return;
    const seq = ++pushSeqRef.current;
    const targetProj = projectPath;
    setPushing(true);
    setPushSummary(null);
    try {
      const res = await window.agyDesktop.gitDelivery.pushBranch({ projectPath: targetProj });
      if (
        !mountedRef.current ||
        seq !== pushSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      if (res.ok) {
        setPushSummary(res.summary || `Pushed ${res.branch} -> ${res.remote}`);
        showToast(t("gitPushSuccessToast", { branch: res.branch, remote: res.remote }), "success");
        onAfterPush?.();
        void loadPrStatus();
      } else {
        setPushSummary(res.error ?? res.summary ?? t("gitPushFailed"));
        showToast(res.error || t("gitPushFailed"), "error");
      }
    } catch (err) {
      if (
        !mountedRef.current ||
        seq !== pushSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setPushSummary(msg);
      showToast(msg, "error");
    } finally {
      if (
        mountedRef.current &&
        seq === pushSeqRef.current &&
        projectPathRef.current === targetProj
      ) {
        setPushing(false);
      }
    }
  };

  const handleOpenExternal = (url: string | null | undefined) => {
    openExternalUrlSafely(url, showToast);
  };

  const handleCreatePr = async () => {
    if (creatingPr || !prTitle.trim()) return;
    const seq = ++createPrSeqRef.current;
    const targetProj = projectPath;
    setCreatingPr(true);
    try {
      const res = await window.agyDesktop.gitDelivery.createPr({
        projectPath: targetProj,
        title: prTitle.trim(),
        body: prBody.trim(),
        base: prBase.trim() || null,
        draft: prDraft,
      });
      if (
        !mountedRef.current ||
        seq !== createPrSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      if (res.ok) {
        showToast(t("gitPrCreatedToast"), "success");
        setPrTitle("");
        setPrBody("");
        await loadPrStatus();
      } else {
        showToast(res.error || t("gitPrCreateFailed"), "error");
      }
    } catch (err) {
      if (
        !mountedRef.current ||
        seq !== createPrSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (
        mountedRef.current &&
        seq === createPrSeqRef.current &&
        projectPathRef.current === targetProj
      ) {
        setCreatingPr(false);
      }
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      {/* 1. Merge Readiness Quality Checks */}
      <MergeReadinessChecksStrip projectPath={projectPath} onFixWithAgent={onDispatchFixPrompt} />

      {/* 2. Push Branch (Safe git push -u, no force push) */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
              <UploadCloud className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("gitPushSectionTitle")}</span>
            </div>
            <p className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
              {t("gitPushSectionDesc")}
            </p>
          </div>
          <button
            type="button"
            disabled={pushing}
            onClick={() => void handlePush()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
          >
            {pushing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <UploadCloud className="h-3.5 w-3.5" />
            )}
            <span>{pushing ? t("loading") : t("gitPushBtn")}</span>
          </button>
        </div>
        {pushSummary && (
          <pre className="selectable-content mt-2 max-h-24 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--text-secondary)]">
            {pushSummary}
          </pre>
        )}
      </div>

      {/* 3. Pull Request Status & Creation */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <GitPullRequest className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>{t("gitPrSectionTitle")}</span>
          </div>
          <button
            type="button"
            disabled={loadingPr}
            onClick={() => void loadPrStatus()}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className={`h-3 w-3 ${loadingPr ? "animate-spin" : ""}`} />
            <span>{t("refresh")}</span>
          </button>
        </div>

        {loadingPr && !prStatus ? (
          <div className="flex items-center gap-1.5 py-2 text-[11px] text-[var(--text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>{t("loading")}</span>
          </div>
        ) : prStatus?.pr ? (
          <div className="flex flex-col gap-2.5">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      #{prStatus.pr.number}
                    </span>
                    <span className="font-medium text-[var(--text-primary)]">
                      {prStatus.pr.title}
                    </span>
                    <span className="rounded-full bg-[var(--status-success)]/15 px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-[var(--status-success)]">
                      {prStatus.pr.isDraft ? "DRAFT" : prStatus.pr.state}
                    </span>
                    {prStatus.pr.reviewDecision && (
                      <span className="rounded-full bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--text-secondary)]">
                        {prStatus.pr.reviewDecision}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleOpenExternal(prStatus.pr?.url)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[10.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>{t("gitPrOpenBrowserBtn")}</span>
                </button>
              </div>

              {/* CI Check Rollup Pills */}
              {prStatus.pr.checks.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {prStatus.pr.checks.map((c) => {
                    const conc = (c.conclusion ?? c.status).toUpperCase();
                    const passed = conc === "SUCCESS" || conc === "NEUTRAL" || conc === "SKIPPED";
                    const failed = conc === "FAILURE" || conc === "ERROR" || conc === "TIMED_OUT";
                    return (
                      <span
                        key={`${c.name}-${c.status}-${c.conclusion ?? ""}`}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] ${
                          passed
                            ? "border-[var(--status-success)]/35 bg-[var(--status-success)]/10 text-[var(--status-success)]"
                            : failed
                              ? "border-[var(--status-error)]/35 bg-[var(--status-error)]/10 text-[var(--status-error)]"
                              : "border-[var(--border-subtle)] bg-[var(--ds-tile)] text-[var(--text-secondary)]"
                        }`}
                      >
                        <span>{c.name}</span>
                        <span className="font-mono text-[9px] opacity-80">{conc}</span>
                      </span>
                    );
                  })}
                </div>
              )}

              {/* Reviewer Comments */}
              {prStatus.pr.feedback.length > 0 && (
                <div className="mt-2.5 flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2">
                  <div className="text-[10.5px] font-medium text-[var(--text-secondary)]">
                    {t("gitPrFeedbackTitle")} ({prStatus.pr.feedback.length})
                  </div>
                  {prStatus.pr.feedback.slice(0, 6).map((fb) => (
                    <div
                      key={`${fb.author}-${fb.state ?? ""}-${fb.body.slice(0, 32)}`}
                      className="rounded-md bg-[var(--bg-sidebar)] px-2 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                        <span className="font-semibold text-[var(--text-primary)]">
                          @{fb.author}
                        </span>
                        {fb.state && <span>[{fb.state}]</span>}
                      </div>
                      <p className="mt-0.5 line-clamp-3 text-[var(--text-secondary)]">{fb.body}</p>
                    </div>
                  ))}
                </div>
              )}

              {(prStatus.pr.feedback.length > 0 ||
                prStatus.pr.checks.some((c) => {
                  const conc = (c.conclusion ?? "").toUpperCase();
                  return conc === "FAILURE" || conc === "ERROR" || conc === "TIMED_OUT";
                })) && (
                <div className="mt-2.5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onDispatchFixPrompt(buildPrFeedbackFixPrompt(prStatus))}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
                  >
                    <Send className="h-3 w-3" />
                    <span>{t("gitPrSendFeedbackToAgentBtn")}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {prStatus && (!prStatus.ghAvailable || !prStatus.ghAuthenticated) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-warning)]/35 bg-[var(--status-warning)]/10 px-2.5 py-2 text-[11px] text-[var(--status-warning)]">
                <div className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {prStatus.ghAvailable ? t("gitPrGhNotAuthHint") : t("gitPrGhMissingHint")}
                  </span>
                </div>
                {prStatus.compareUrl && (
                  <button
                    type="button"
                    onClick={() => void handleOpenExternal(prStatus.compareUrl)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-current/40 px-2 py-0.5 text-[10.5px] font-medium hover:bg-[var(--bg-hover)]"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>{t("gitPrOpenCompareBtn")}</span>
                  </button>
                )}
              </div>
            )}

            {prStatus?.ghAvailable && prStatus.ghAuthenticated && (
              <div className="flex flex-col gap-2">
                <input
                  type="text"
                  value={prTitle}
                  onChange={(e) => setPrTitle(e.target.value)}
                  placeholder={t("gitPrTitlePlaceholder")}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-neutral)]"
                />
                <textarea
                  rows={3}
                  value={prBody}
                  onChange={(e) => setPrBody(e.target.value)}
                  placeholder={t("gitPrBodyPlaceholder")}
                  className="resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-neutral)]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={prBase}
                      onChange={(e) => setPrBase(e.target.value)}
                      placeholder={t("gitPrBasePlaceholder")}
                      className="w-28 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] outline-none"
                    />
                    <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={prDraft}
                        onChange={(e) => setPrDraft(e.target.checked)}
                      />
                      <span>Draft</span>
                    </label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {prStatus.compareUrl && (
                      <button
                        type="button"
                        onClick={() => void handleOpenExternal(prStatus.compareUrl)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Compare</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={creatingPr || !prTitle.trim()}
                      onClick={() => void handleCreatePr()}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
                    >
                      <GitPullRequest className="h-3.5 w-3.5" />
                      <span>{creatingPr ? t("loading") : t("gitPrCreateBtn")}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
