import { ChevronDown, FolderGit2, FolderPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

export function ProjectHeroSwitcher({ activeProjectName }: { activeProjectName: string | null }) {
  const { t } = useTranslation();
  const projects = useAppStore((s) => s.projects);
  const createSession = useAppStore((s) => s.createSession);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-hero-switcher]")) return;
      setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div className="relative inline-block" data-hero-switcher>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[13px] font-medium text-[var(--text-primary)] shadow-2xs transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
      >
        <span>{activeProjectName ?? t("temporary")}</span>
        <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute top-full left-1/2 z-30 mt-2 w-64 -translate-x-1/2 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-left text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          {projects.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                void createSession(p.id, { reuseEmpty: true });
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{p.name}</div>
                <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                  {p.rootPath}
                </div>
              </div>
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void createSession(null, { reuseEmpty: true });
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <span>{t("temporary")}</span>
          </button>
          <div className="my-1 h-px bg-[var(--border-subtle)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void openProjectDialog();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
          >
            <FolderPlus className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>{t("addProject")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
