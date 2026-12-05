import { FolderOpen, GitBranch, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

function inferRepoNameClient(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/[\\/]+$/, "");
  const lastSep = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf(":"));
  const base = (lastSep >= 0 ? trimmed.slice(lastSep + 1) : trimmed).replace(/\.git$/i, "");
  return base.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
}

export function CloneRepoDialog() {
  const { t } = useTranslation();
  const open = useAppStore((s) => s.cloneModalOpen);
  const setCloneModalOpen = useAppStore((s) => s.setCloneModalOpen);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const createSession = useAppStore((s) => s.createSession);
  const showToast = useAppStore((s) => s.showToast);

  const [url, setUrl] = useState("");
  const [parentDir, setParentDir] = useState("");
  const [folderName, setFolderName] = useState("");
  const [folderTouched, setFolderTouched] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        if (!cloning) {
          setCloneModalOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, cloning, setCloneModalOpen]);

  if (!open) return null;

  const derivedFolder = folderTouched ? folderName : inferRepoNameClient(url);
  const previewPath =
    parentDir && derivedFolder
      ? `${parentDir.replace(/[\\/]+$/, "")}${parentDir.includes("\\") ? "\\" : "/"}${derivedFolder}`
      : "";

  const handlePickParent = async () => {
    const picked = await window.agyDesktop.projects.pickCloneParentDir();
    if (picked) setParentDir(picked);
  };

  const handleClone = async () => {
    if (!url.trim() || !parentDir.trim()) return;
    setCloning(true);
    setError(null);
    try {
      const proj = await window.agyDesktop.projects.cloneFromUrl({
        url: url.trim(),
        parentDir: parentDir.trim(),
        folderName: derivedFolder.trim() || undefined,
      });
      await refreshProjectsAndSessions();
      await createSession(proj.id, { reuseEmpty: true });
      setUrl("");
      setFolderName("");
      setFolderTouched(false);
      setCloneModalOpen(false);
      showToast(t("cloneSuccessToast", { name: proj.name }), "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCloning(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("cloneRepoTitle")}
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        disabled={cloning}
        onClick={() => setCloneModalOpen(false)}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div className="relative z-10 w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-[var(--ds-shadow-popover)]">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <GitBranch className="h-4 w-4 text-[var(--status-running)]" />
            <span>{t("cloneRepoTitle")}</span>
          </div>
          <button
            type="button"
            disabled={cloning}
            onClick={() => setCloneModalOpen(false)}
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-3 text-xs">
          <label className="flex flex-col gap-1">
            <span className="text-[var(--text-secondary)]">{t("cloneUrlLabel")}</span>
            <input
              type="text"
              value={url}
              disabled={cloning}
              onChange={(e) => {
                setUrl(e.target.value);
                setError(null);
              }}
              placeholder={t("cloneUrlPlaceholder")}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>

          <div className="flex flex-col gap-1">
            <span className="text-[var(--text-secondary)]">{t("cloneParentDirLabel")}</span>
            <div className="flex gap-2">
              <input
                type="text"
                value={parentDir}
                disabled={cloning}
                onChange={(e) => setParentDir(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
              <button
                type="button"
                disabled={cloning}
                onClick={() => void handlePickParent()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--ds-tile)] px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--ds-tile-hover)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>{t("clonePickDirBtn")}</span>
              </button>
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--text-secondary)]">{t("cloneFolderNameLabel")}</span>
            <input
              type="text"
              value={derivedFolder}
              disabled={cloning}
              onChange={(e) => {
                setFolderTouched(true);
                setFolderName(e.target.value);
              }}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>

          {previewPath && (
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-2 font-mono text-[11px] text-[var(--text-secondary)]">
              {t("cloneTargetPreview")}:{" "}
              <span className="break-all text-[var(--text-primary)]">{previewPath}</span>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-3 py-2 text-xs text-[var(--status-error)]">
              {error}
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={cloning}
            onClick={() => setCloneModalOpen(false)}
            className="rounded-lg border border-[var(--border-subtle)] px-3.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            disabled={cloning || !url.trim() || !parentDir.trim()}
            onClick={() => void handleClone()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-4 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            {cloning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{cloning ? t("cloneCloningBtn") : t("cloneStartBtn")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
