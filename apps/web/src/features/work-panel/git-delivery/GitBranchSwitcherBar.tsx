import type { GitBranchesResult } from "@agy-desktop/shared";
import { GitBranch, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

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
