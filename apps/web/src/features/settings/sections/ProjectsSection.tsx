import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Brain,
  FolderCog,
  FolderOpen,
  FolderPlus,
  Pin,
  PinOff,
  Search,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

export function ProjectsSection() {
  const { t } = useTranslation();

  const allProjects = useAppStore((s) => s.allProjects);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const openProjectEditor = useAppStore((s) => s.openProjectEditor);
  const openInstructionsModal = useAppStore((s) => s.openInstructionsModal);
  const openMemoryModal = useAppStore((s) => s.openMemoryModal);
  const updateProject = useAppStore((s) => s.updateProject);
  const revealProjectInFolder = useAppStore((s) => s.revealProjectInFolder);
  const createSession = useAppStore((s) => s.createSession);
  const showToast = useAppStore((s) => s.showToast);

  const [projectSearch, setProjectSearch] = useState("");
  const [projectSort, setProjectSort] = useState<"recent" | "name">("recent");

  const visibleProjects = [...allProjects]
    .filter((p) => {
      const q = projectSearch.trim().toLowerCase();
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.rootPath.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      if (projectSort === "name") return a.name.localeCompare(b.name);
      return b.updatedAt - a.updatedAt;
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5">
          <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={projectSearch}
            onChange={(e) => setProjectSearch(e.target.value)}
            placeholder={t("projectsSearchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
        </div>
        <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setProjectSort("recent")}
            className={`rounded-md px-2.5 py-1 ${
              projectSort === "recent"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {t("sortRecent")}
          </button>
          <button
            type="button"
            onClick={() => setProjectSort("name")}
            className={`rounded-md px-2.5 py-1 ${
              projectSort === "name"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {t("sortName")}
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            closeSettings();
            openProjectEditor({ mode: "create" });
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          <span>{t("createProjectGroup")}</span>
        </button>
      </div>

      {visibleProjects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
          {t("projectsEmpty")}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {visibleProjects.map((proj) => (
            <div
              key={proj.id}
              className={`flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3 ${
                proj.archived ? "opacity-75" : ""
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    {proj.name}
                  </span>
                  {proj.archived && (
                    <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                      {t("archivedTag")}
                    </span>
                  )}
                </div>
                <div className="selectable-content mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                  {proj.rootPath}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {proj.archived ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await updateProject({ id: proj.id, archived: false });
                      showToast(t("projectRestored"), "success");
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                  >
                    <ArchiveRestore className="h-3.5 w-3.5" />
                    <span>{t("restore")}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      closeSettings();
                      await createSession(proj.id, { reuseEmpty: true });
                    }}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    {t("openProjectBtn")}
                  </button>
                )}
                <button
                  type="button"
                  title={t("editProject")}
                  onClick={() => {
                    closeSettings();
                    openProjectEditor({ mode: "edit", projectId: proj.id });
                  }}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <FolderCog className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={t("projectInstructionsMenu")}
                  onClick={() => {
                    closeSettings();
                    openInstructionsModal(proj.id);
                  }}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={t("projectMemoryMenu")}
                  onClick={() => {
                    closeSettings();
                    openMemoryModal(proj.id);
                  }}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Brain className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={t("openInExplorer")}
                  onClick={() => void revealProjectInFolder(proj.rootPath)}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={proj.pinned ? t("unpin") : t("pin")}
                  onClick={() => void updateProject({ id: proj.id, pinned: !proj.pinned })}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {proj.pinned ? (
                    <PinOff className="h-3.5 w-3.5" />
                  ) : (
                    <Pin className="h-3.5 w-3.5" />
                  )}
                </button>
                {!proj.archived && (
                  <button
                    type="button"
                    title={t("archive")}
                    onClick={async () => {
                      await updateProject({ id: proj.id, archived: true });
                      showToast(t("projectArchived"), "info");
                    }}
                    className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Archive className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
