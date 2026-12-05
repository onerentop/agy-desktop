import type {
  GitBranchesResult,
  GitCommitDiffResult,
  GitCommitEntry,
  GitPrStatusResult,
  IssueTrackerProvider,
  SessionIssueRef,
  TrackedIssueItem,
  WorkspaceCheckDescriptor,
  WorkspaceCheckRunItem,
  WorkspaceChecksRunResult,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitBranch,
  GitCommit,
  GitPullRequest,
  History,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  UploadCloud,
  XCircle,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function buildCheckFailureFixPrompt(failedChecks: WorkspaceCheckRunItem[]): string {
  const failures = failedChecks.filter((c) => c.status !== "pass");
  if (failures.length === 0) return "";
  const sections = failures.map((item) => {
    const snippet = item.output.slice(-3000).trim() || "(no output)";
    return `### Failed Check: ${item.label} (\`${item.commandPreview}\`, status=${item.status}, exit=${item.exitCode ?? "null"})\n\`\`\`\n${snippet}\n\`\`\``;
  });
  return [
    "以下合并前质量门禁（Merge Readiness Checks）未通过，请定位根因、修复代码并重新验证：",
    "",
    ...sections,
  ].join("\n");
}

export function buildPrFeedbackFixPrompt(prStatus: GitPrStatusResult): string {
  const pr = prStatus.pr;
  if (!pr) return "";
  const lines: string[] = [
    `请根据 Pull Request #${pr.number}（${pr.title}）的失败 CI 检查和评审意见逐项修复代码：`,
    "",
  ];
  const failingChecks = pr.checks.filter((c) => {
    const conc = (c.conclusion ?? "").toUpperCase();
    return conc === "FAILURE" || conc === "ERROR" || conc === "TIMED_OUT";
  });
  if (failingChecks.length > 0) {
    lines.push("### 失败的 CI Checks");
    for (const c of failingChecks) {
      lines.push(`- ${c.name}: ${c.conclusion ?? c.status}`);
    }
    lines.push("");
  }
  if (pr.feedback.length > 0) {
    lines.push("### 评审意见 (Review Comments)");
    for (const fb of pr.feedback) {
      const tag = fb.state ? ` [${fb.state}]` : "";
      lines.push(`- @${fb.author}${tag}: ${fb.body.slice(0, 800)}`);
    }
  }
  return lines.join("\n").trim();
}

function openExternalUrlSafely(
  url: string | null | undefined,
  showToast: (message: string, kind?: "info" | "success" | "error") => void,
) {
  const trimmed = url?.trim() ?? "";
  if (!trimmed) return;
  if (!/^https?:\/\//i.test(trimmed)) {
    showToast("仅支持打开 http:// 或 https:// 外部链接", "error");
    return;
  }
  void window.agyDesktop.gitDelivery.openExternalUrl(trimmed).catch((err) => {
    showToast(err instanceof Error ? err.message : String(err), "error");
  });
}

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatTimestampShort(unixSec: number): string {
  if (!unixSec) return "";
  try {
    const d = new Date(unixSec * 1000);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

export function GitBranchSwitcherBar({
  projectPath,
  onBranchChanged,
}: {
  projectPath: string;
  onBranchChanged?: () => void;
}) {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);

  const [info, setInfo] = useState<GitBranchesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");

  const mountedRef = useRef(true);
  const projectPathRef = useRef(projectPath);
  const reqSeqRef = useRef(0);
  const actionSeqRef = useRef(0);
  projectPathRef.current = projectPath;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadBranches = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    const targetProj = projectPath;
    setLoading(true);
    try {
      const res = await window.agyDesktop.gitDelivery.listBranches(targetProj);
      if (
        !mountedRef.current ||
        seq !== reqSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      setInfo(res);
    } catch {
      if (
        !mountedRef.current ||
        seq !== reqSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      setInfo(null);
    } finally {
      if (
        mountedRef.current &&
        seq === reqSeqRef.current &&
        projectPathRef.current === targetProj
      ) {
        setLoading(false);
      }
    }
  }, [projectPath]);

  useEffect(() => {
    actionSeqRef.current += 1;
    setSwitching(false);
    setCreatingOpen(false);
    setNewBranchName("");
    setInfo(null);
    void loadBranches();
  }, [loadBranches]);

  const currentEntry = useMemo(() => info?.branches.find((b) => b.isCurrent) ?? null, [info]);

  const handleCheckout = async (branch: string, create: boolean) => {
    const trimmed = branch.trim();
    if (!trimmed || switching) return;
    const seq = ++actionSeqRef.current;
    const targetProj = projectPath;
    setSwitching(true);
    try {
      const res = await window.agyDesktop.gitDelivery.checkoutBranch({
        projectPath: targetProj,
        branch: trimmed,
        create,
      });
      if (
        !mountedRef.current ||
        seq !== actionSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      if (res.ok) {
        showToast(
          create
            ? t("gitBranchCreatedToast", { branch: res.branch })
            : t("gitBranchSwitchedToast", { branch: res.branch }),
          "success",
        );
        setCreatingOpen(false);
        setNewBranchName("");
        await loadBranches();
        if (
          mountedRef.current &&
          seq === actionSeqRef.current &&
          projectPathRef.current === targetProj
        ) {
          onBranchChanged?.();
        }
      } else {
        showToast(res.error || t("gitBranchSwitchFailed"), "error");
      }
    } catch (err) {
      if (
        !mountedRef.current ||
        seq !== actionSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (
        mountedRef.current &&
        seq === actionSeqRef.current &&
        projectPathRef.current === targetProj
      ) {
        setSwitching(false);
      }
    }
  };

  if (!info?.isGitRepo) return null;

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/65 px-2.5 py-1.5 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
          <select
            aria-label={t("gitSwitchBranchLabel")}
            disabled={switching || loading}
            value={info.current ?? ""}
            onChange={(e) => {
              const target = e.target.value;
              if (target && target !== info.current) {
                void handleCheckout(target, false);
              }
            }}
            className="min-w-[110px] max-w-[200px] truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--text-primary)] outline-none"
          >
            {!info.current && <option value="">(detached HEAD)</option>}
            {info.branches.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))}
          </select>

          {currentEntry && (currentEntry.ahead > 0 || currentEntry.behind > 0) && (
            <span className="shrink-0 rounded-full bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] tabular-nums">
              ↑{currentEntry.ahead} ↓{currentEntry.behind}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={switching}
            onClick={() => setCreatingOpen((o) => !o)}
            title={t("gitNewBranchBtn")}
            className="inline-flex items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3 w-3" />
            <span>{t("gitNewBranchShort")}</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadBranches()}
            title={t("refresh")}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {creatingOpen && (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={newBranchName}
            onChange={(e) => setNewBranchName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newBranchName.trim()) {
                e.preventDefault();
                void handleCheckout(newBranchName, true);
              }
            }}
            placeholder={t("gitNewBranchPlaceholder")}
            className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-neutral)]"
          />
          <button
            type="button"
            disabled={switching || !newBranchName.trim()}
            onClick={() => void handleCheckout(newBranchName, true)}
            className="shrink-0 rounded-md bg-[var(--accent-neutral)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
          >
            {switching ? t("loading") : t("create")}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Compact pre-merge quality checks strip reusable in both GitDeliveryView and WorktreeMergeModal.
 */
export function MergeReadinessChecksStrip({
  projectPath,
  onFixWithAgent,
  compact = false,
}: {
  projectPath: string;
  onFixWithAgent?: (prompt: string) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);

  const [checks, setChecks] = useState<WorkspaceCheckDescriptor[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<WorkspaceChecksRunResult | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const projectPathRef = useRef(projectPath);
  const detectSeqRef = useRef(0);
  const runSeqRef = useRef(0);
  projectPathRef.current = projectPath;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadChecks = useCallback(async () => {
    const seq = ++detectSeqRef.current;
    // Invalidate any in-flight check runs from the previous workspace
    runSeqRef.current += 1;
    const targetProj = projectPath;
    setRunning(false);
    setDetecting(true);
    setRunResult(null);
    setExpandedId(null);
    try {
      const list = await window.agyDesktop.gitDelivery.detectChecks(targetProj);
      if (
        !mountedRef.current ||
        seq !== detectSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      setChecks(list);
    } catch {
      if (
        !mountedRef.current ||
        seq !== detectSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      setChecks([]);
    } finally {
      if (
        mountedRef.current &&
        seq === detectSeqRef.current &&
        projectPathRef.current === targetProj
      ) {
        setDetecting(false);
      }
    }
  }, [projectPath]);

  useEffect(() => {
    void loadChecks();
  }, [loadChecks]);

  const handleRunChecks = async (checkIds?: string[]) => {
    if (running || checks.length === 0) return;
    const seq = ++runSeqRef.current;
    const targetProj = projectPath;
    setRunning(true);
    try {
      const res = await window.agyDesktop.gitDelivery.runChecks(targetProj, checkIds ?? null);
      if (
        !mountedRef.current ||
        seq !== runSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      setRunResult((prev) => {
        if (!checkIds || !prev) return res;
        const map = new Map(prev.results.map((r) => [r.id, r]));
        for (const item of res.results) {
          map.set(item.id, item);
        }
        const merged = checks
          .map((c) => map.get(c.id))
          .filter((x): x is WorkspaceCheckRunItem => Boolean(x));
        return {
          projectPath: res.projectPath,
          allPassed: merged.length > 0 && merged.every((r) => r.status === "pass"),
          results: merged,
        };
      });
      if (res.allPassed) {
        showToast(t("gitChecksAllPassedToast"), "success");
      } else {
        showToast(t("gitChecksSomeFailedToast"), "error");
      }
    } catch (err) {
      if (
        !mountedRef.current ||
        seq !== runSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (
        mountedRef.current &&
        seq === runSeqRef.current &&
        projectPathRef.current === targetProj
      ) {
        setRunning(false);
      }
    }
  };

  const handleCancel = async () => {
    try {
      await window.agyDesktop.gitDelivery.cancelChecks(projectPath);
    } catch {
      // ignore cancel errors
    }
  };

  const resultById = useMemo(() => {
    const map = new Map<string, WorkspaceCheckRunItem>();
    for (const r of runResult?.results ?? []) {
      map.set(r.id, r);
    }
    return map;
  }, [runResult]);

  const failedItems = useMemo(
    () => (runResult?.results ?? []).filter((r) => r.status !== "pass"),
    [runResult],
  );

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
          <ShieldCheck className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          <span>{t("gitChecksTitle")}</span>
          {runResult && (
            <span
              className={`rounded-full px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase ${
                runResult.allPassed
                  ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                  : "bg-[var(--status-error)]/15 text-[var(--status-error)]"
              }`}
            >
              {runResult.allPassed ? t("gitChecksPassBadge") : t("gitChecksFailBadge")}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {running ? (
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2 py-1 text-[10.5px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/15"
            >
              <Square className="h-3 w-3" />
              <span>{t("stop")}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={detecting || checks.length === 0}
              onClick={() => void handleRunChecks()}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
            >
              <Play className="h-3 w-3" />
              <span>{t("gitChecksRunAllBtn")}</span>
            </button>
          )}
        </div>
      </div>

      {detecting ? (
        <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>{t("loading")}</span>
        </div>
      ) : checks.length === 0 ? (
        <div className="mt-2 text-[11px] text-[var(--text-muted)]">
          {t("gitChecksNoneDetected")}
        </div>
      ) : (
        <div className="mt-2 flex flex-col gap-1.5">
          {checks.map((chk) => {
            const res = resultById.get(chk.id);
            const isExpanded = expandedId === chk.id;
            return (
              <div
                key={chk.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => res && setExpandedId(isExpanded ? null : chk.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    {running && !res ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
                    ) : res?.status === "pass" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
                    ) : res ? (
                      <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--border-strong)]" />
                    )}
                    <span className="font-medium text-[var(--text-primary)]">{chk.label}</span>
                    <code className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {chk.commandPreview}
                    </code>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {res && (
                      <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                        {formatDurationMs(res.durationMs)}
                      </span>
                    )}
                    {!compact && !running && (
                      <button
                        type="button"
                        onClick={() => void handleRunChecks([chk.id])}
                        title={t("gitChecksRunSingle")}
                        className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Play className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                {res && isExpanded && res.output && (
                  <pre className="selectable-content mt-2 max-h-40 overflow-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--text-secondary)]">
                    {res.output}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}

      {failedItems.length > 0 && onFixWithAgent && (
        <div className="mt-2.5 flex justify-end">
          <button
            type="button"
            onClick={() => onFixWithAgent(buildCheckFailureFixPrompt(failedItems))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2.5 py-1 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/15"
          >
            <Send className="h-3 w-3" />
            <span>{t("gitChecksSendFixBtn")}</span>
          </button>
        </div>
      )}
    </div>
  );
}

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
                  {prStatus.pr.checks.map((c, i) => {
                    const conc = (c.conclusion ?? c.status).toUpperCase();
                    const passed = conc === "SUCCESS" || conc === "NEUTRAL" || conc === "SKIPPED";
                    const failed = conc === "FAILURE" || conc === "ERROR" || conc === "TIMED_OUT";
                    return (
                      <span
                        key={`${c.name}-${i}`}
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
                  {prStatus.pr.feedback.slice(0, 6).map((fb, idx) => (
                    <div
                      key={`${fb.author}-${idx}`}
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

export function GitCommitHistoryView({ projectPath }: { projectPath: string }) {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);

  const [commits, setCommits] = useState<GitCommitEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [expandedHash, setExpandedHash] = useState<string | null>(null);
  const [diffByHash, setDiffByHash] = useState<Record<string, GitCommitDiffResult>>({});
  const [loadingDiffHash, setLoadingDiffHash] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const logSeqRef = useRef(0);
  const diffSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadLog = useCallback(async () => {
    const seq = ++logSeqRef.current;
    setLoading(true);
    setExpandedHash(null);
    setDiffByHash({});
    try {
      const list = await window.agyDesktop.gitDelivery.commitLog(projectPath, 20);
      if (!mountedRef.current || seq !== logSeqRef.current) return;
      setCommits(list);
    } catch (err) {
      if (!mountedRef.current || seq !== logSeqRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current && seq === logSeqRef.current) {
        setLoading(false);
      }
    }
  }, [projectPath, showToast]);

  useEffect(() => {
    void loadLog();
  }, [loadLog]);

  const handleToggleCommit = async (hash: string) => {
    if (expandedHash === hash) {
      setExpandedHash(null);
      return;
    }
    setExpandedHash(hash);
    if (diffByHash[hash]) return;
    const seq = ++diffSeqRef.current;
    setLoadingDiffHash(hash);
    try {
      const res = await window.agyDesktop.gitDelivery.commitDiff(projectPath, hash);
      if (!mountedRef.current || seq !== diffSeqRef.current) return;
      setDiffByHash((prev) => ({ ...prev, [hash]: res }));
    } catch (err) {
      if (!mountedRef.current || seq !== diffSeqRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current && seq === diffSeqRef.current) {
        setLoadingDiffHash(null);
      }
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2 text-xs">
        <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
          <History className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          <span>
            {t("gitHistoryTitle")} ({commits.length})
          </span>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadLog()}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          <span>{t("refresh")}</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {loading && commits.length === 0 ? (
          <div className="flex items-center gap-1.5 py-6 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>{t("loading")}</span>
          </div>
        ) : commits.length === 0 ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">
            {t("gitHistoryEmpty")}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {commits.map((c) => {
              const isOpen = expandedHash === c.hash;
              const diffObj = diffByHash[c.hash];
              const isLoadingThis = loadingDiffHash === c.hash;
              return (
                <div
                  key={c.hash}
                  className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                >
                  <button
                    type="button"
                    onClick={() => void handleToggleCommit(c.hash)}
                    className="flex w-full items-start gap-2 px-2.5 py-2 text-left hover:bg-[var(--bg-hover)]"
                  >
                    {isOpen ? (
                      <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    ) : (
                      <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <GitCommit className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                        <span className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                          {c.subject}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
                        <span className="font-mono text-[var(--text-secondary)]">
                          {c.shortHash}
                        </span>
                        <span className="truncate">{c.author}</span>
                        <span>{formatTimestampShort(c.timestamp)}</span>
                        <span>{t("gitHistoryFilesChanged", { count: c.filesChanged })}</span>
                      </div>
                    </div>
                  </button>
                  {isOpen && (
                    <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2">
                      {isLoadingThis ? (
                        <div className="flex items-center gap-1.5 py-3 text-[11px] text-[var(--text-muted)]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>{t("loading")}</span>
                        </div>
                      ) : diffObj ? (
                        <pre className="selectable-content max-h-72 overflow-auto font-mono text-[10.5px] leading-relaxed whitespace-pre text-[var(--text-secondary)]">
                          {diffObj.diff}
                        </pre>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
