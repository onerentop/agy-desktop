import type { GitCommitDiffResult, GitCommitEntry } from "@agy-desktop/shared";
import { ChevronDown, ChevronRight, GitCommit, History, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { formatTimestampShort } from "./gitDeliveryUtils.ts";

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
