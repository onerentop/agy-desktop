import { ChevronDown, Code2, ExternalLink, FolderOpen, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function OpenInAppMenu({
  workspacePath,
  compact = false,
  align = "right",
}: {
  workspacePath: string;
  compact?: boolean;
  align?: "left" | "right";
}) {
  const { t } = useTranslation();
  const localApps = useAppStore((s) => s.localApps);
  const refreshLocalApps = useAppStore((s) => s.refreshLocalApps);
  const showToast = useAppStore((s) => s.showToast);
  const [open, setOpen] = useState(false);

  const workspaceApps = localApps.filter((a) => a.supportsWorkspace);

  useEffect(() => {
    if (!open) return;
    if (localApps.length === 0) {
      void refreshLocalApps();
    }
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-open-in-app-menu]")) return;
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
  }, [open, localApps.length, refreshLocalApps]);

  return (
    <div className="relative" data-open-in-app-menu>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={t("openInAppBtn")}
        className={`inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] ${
          compact ? "h-7 px-2" : "px-2.5 py-1.5"
        }`}
      >
        <ExternalLink className="h-3.5 w-3.5" />
        <span>{t("openInAppBtn")}</span>
        <ChevronDown className="h-3 w-3 opacity-70" />
      </button>

      {open && (
        <div
          role="menu"
          className={`absolute top-full z-50 mt-1 w-52 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {workspaceApps.length === 0 ? (
            <div className="px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
              {t("openInAppEmpty")}
            </div>
          ) : (
            workspaceApps.map((app) => {
              const Icon =
                app.category === "ide"
                  ? Code2
                  : app.category === "terminal"
                    ? Terminal
                    : FolderOpen;
              return (
                <button
                  key={app.id}
                  type="button"
                  role="menuitem"
                  onClick={async () => {
                    setOpen(false);
                    try {
                      await window.agyDesktop.localApps.openWorkspace(app.id, workspacePath);
                      showToast(t("openInAppOpened", { app: app.name }), "info");
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : String(err), "error");
                    }
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                  <span className="truncate">{app.name}</span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
