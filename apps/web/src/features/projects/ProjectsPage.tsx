import type { Project } from "@agy-desktop/shared";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BookOpen,
  Brain,
  FolderCog,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  MessageSquare,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { OpenInAppMenu } from "./OpenInAppMenu.tsx";

export function ProjectsPage() {
  const { t } = useTranslation();
  const allProjects = useAppStore((s) => s.allProjects);
  const sessions = useAppStore((s) => s.sessions);
  const runningSessions = useAppStore((s) => s.runningSessions);

  const closeProjectsPage = useAppStore((s) => s.closeProjectsPage);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const openProjectEditor = useAppStore((s) => s.openProjectEditor);
  const openInstructionsModal = useAppStore((s) => s.openInstructionsModal);
  const openMemoryModal = useAppStore((s) => s.openMemoryModal);
  const setCloneModalOpen = useAppStore((s) => s.setCloneModalOpen);
  const createSession = useAppStore((s) => s.createSession);
  const createIsolatedSession = useAppStore((s) => s.createIsolatedSession);
  const selectSession = useAppStore((s) => s.selectSession);
  const updateProject = useAppStore((s) => s.updateProject);
  const deleteProject = useAppStore((s) => s.deleteProject);
  const revealProjectInFolder = useAppStore((s) => s.revealProjectInFolder);
  const showToast = useAppStore((s) => s.showToast);

  const [query, setQuery] = useState("");
  const [sortMode, setSortMode] = useState<"recent" | "name">("recent");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    allProjects[0]?.id ?? null,
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = allProjects.filter(
      (p) => !q || p.name.toLowerCase().includes(q) || p.rootPath.toLowerCase().includes(q),
    );
    list.sort((a, b) =>
      sortMode === "name" ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt,
    );
    return list;
  }, [allProjects, query, sortMode]);

  const groups = useMemo(() => {
    const pinned = filtered.filter((p) => p.pinned && !p.archived);
    const active = filtered.filter((p) => !p.pinned && !p.archived);
    const archived = filtered.filter((p) => p.archived);
    return { pinned, active, archived, flat: [...pinned, ...active, ...archived] };
  }, [filtered]);

  useEffect(() => {
    if (selectedProjectId && groups.flat.some((p) => p.id === selectedProjectId)) return;
    setSelectedProjectId(groups.flat[0]?.id ?? null);
  }, [groups.flat, selectedProjectId]);

  useEffect(() => {
    if (selectedProjectId !== undefined) {
      setConfirmDeleteId(null);
    }
  }, [selectedProjectId]);

  const selectedProject: Project | null =
    groups.flat.find((p) => p.id === selectedProjectId) ?? null;

  const projectSessions = useMemo(() => {
    if (!selectedProject) return [];
    return sessions
      .filter((s) => s.projectId === selectedProject.id && !s.isScheduled && !s.parentSessionId)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [sessions, selectedProject]);

  const hasRunningSession = Boolean(
    selectedProject &&
      sessions.some((s) => s.projectId === selectedProject.id && runningSessions[s.id] === true),
  );

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229 || ev.defaultPrevented) return;
      if (groups.flat.length === 0) return;
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.closest('[role="dialog"]'))
      ) {
        return;
      }
      if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
      const curIdx = groups.flat.findIndex((p) => p.id === selectedProjectId);
      ev.preventDefault();
      if (ev.key === "ArrowDown") {
        const next = groups.flat[(curIdx + 1) % groups.flat.length];
        if (next) setSelectedProjectId(next.id);
      } else {
        const prev = groups.flat[(curIdx - 1 + groups.flat.length) % groups.flat.length];
        if (prev) setSelectedProjectId(prev.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [groups.flat, selectedProjectId]);

  const renderGroup = (title: string, items: Project[]) => {
    if (items.length === 0) return null;
    return (
      <div className="mb-3">
        <div className="px-2 py-1 text-[10.5px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
          {title} ({items.length})
        </div>
        <div className="flex flex-col gap-0.5">
          {items.map((proj) => {
            const count = sessions.filter(
              (s) => s.projectId === proj.id && !s.isScheduled && !s.parentSessionId,
            ).length;
            const isSelected = proj.id === selectedProjectId;
            return (
              <button
                key={proj.id}
                type="button"
                onClick={() => setSelectedProjectId(proj.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                  isSelected
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <FolderGit2 className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{proj.name}</div>
                    <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {proj.rootPath}
                    </div>
                  </div>
                </div>
                {count > 0 && (
                  <span className="shrink-0 rounded-full bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-6 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={closeProjectsPage}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t("backToChat")}</span>
          </button>
          <h1 className="text-sm font-semibold text-[var(--text-primary)]">
            {t("projectsWorkbenchTitle")}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openProjectEditor({ mode: "create" })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)]"
          >
            <FolderCog className="h-3.5 w-3.5" />
            <span>{t("createProjectGroup")}</span>
          </button>
          <button
            type="button"
            onClick={() => setCloneModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)]"
          >
            <GitBranch className="h-3.5 w-3.5" />
            <span>{t("cloneRepoBtn")}</span>
          </button>
          <button
            type="button"
            onClick={() => void openProjectDialog()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>{t("addProject")}</span>
          </button>
        </div>
      </div>

      {/* Two-Column Workbench */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Indexed Column */}
        <aside className="flex w-80 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3">
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("projectsSearchPlaceholder")}
              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
            />
          </div>

          <div className="mb-3 flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setSortMode("recent")}
              className={`flex-1 rounded-md py-1 ${
                sortMode === "recent"
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              {t("sortRecent")}
            </button>
            <button
              type="button"
              onClick={() => setSortMode("name")}
              className={`flex-1 rounded-md py-1 ${
                sortMode === "name"
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              {t("sortName")}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto pr-0.5">
            {groups.flat.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                {t("projectsEmpty")}
              </div>
            ) : (
              <>
                {renderGroup(t("projectsGroupPinned"), groups.pinned)}
                {renderGroup(t("projectsGroupActive"), groups.active)}
                {renderGroup(t("projectsGroupArchived"), groups.archived)}
              </>
            )}
          </div>
        </aside>

        {/* Right Detail Panel */}
        <section className="flex min-w-0 flex-1 flex-col overflow-y-auto p-6">
          {!selectedProject ? (
            <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-muted)]">
              {t("projectsSelectHint")}
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
              {/* Project Identity & Primary Actions */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-[var(--text-primary)]">
                        {selectedProject.name}
                      </h2>
                      {selectedProject.pinned && (
                        <span className="rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-running)]">
                          {t("projectsGroupPinned")}
                        </span>
                      )}
                      {selectedProject.archived && (
                        <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                          {t("archivedTag")}
                        </span>
                      )}
                    </div>
                    <p className="selectable-content mt-1 break-all font-mono text-xs text-[var(--text-secondary)]">
                      {selectedProject.rootPath}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <OpenInAppMenu workspacePath={selectedProject.rootPath} />
                    <button
                      type="button"
                      onClick={() => void createSession(selectedProject.id, { reuseEmpty: true })}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t("newSession")}</span>
                    </button>
                  </div>
                </div>

                {/* Action Strip */}
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs">
                  <button
                    type="button"
                    onClick={() => void createIsolatedSession(selectedProject.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    <GitBranch className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>{t("wtNewIsolated")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openProjectEditor({ mode: "edit", projectId: selectedProject.id })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    <FolderCog className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>{t("editProject")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openInstructionsModal(selectedProject.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    <BookOpen className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>{t("projectInstructionsMenu")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openMemoryModal(selectedProject.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    <Brain className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>{t("projectMemoryMenu")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void updateProject({
                        id: selectedProject.id,
                        pinned: !selectedProject.pinned,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    {selectedProject.pinned ? (
                      <PinOff className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    ) : (
                      <Pin className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    )}
                    <span>{selectedProject.pinned ? t("unpin") : t("pin")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await updateProject({
                        id: selectedProject.id,
                        archived: !selectedProject.archived,
                      });
                      showToast(
                        selectedProject.archived ? t("projectRestored") : t("projectArchived"),
                        "info",
                      );
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    {selectedProject.archived ? (
                      <ArchiveRestore className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    ) : (
                      <Archive className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    )}
                    <span>{selectedProject.archived ? t("restore") : t("archive")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (hasRunningSession) {
                        showToast(t("projectsDeleteRunningBlocked"), "error");
                        return;
                      }
                      if (confirmDeleteId === selectedProject.id) {
                        setConfirmDeleteId(null);
                        await deleteProject(selectedProject.id);
                      } else {
                        setConfirmDeleteId(selectedProject.id);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 ${
                      confirmDeleteId === selectedProject.id
                        ? "bg-[var(--status-error)] font-medium text-[var(--status-contrast)]"
                        : "border border-[var(--status-error)]/40 text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>
                      {confirmDeleteId === selectedProject.id
                        ? t("projectsConfirmDelete")
                        : t("projectsDeleteBtn")}
                    </span>
                  </button>
                </div>
              </div>

              {/* Workspace Roots */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    {t("projectRootsLabel")} ({selectedProject.roots.length || 1})
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      openProjectEditor({ mode: "edit", projectId: selectedProject.id })
                    }
                    className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {t("edit")}
                  </button>
                </div>
                <div className="flex flex-col gap-1.5">
                  {(selectedProject.roots.length > 0
                    ? selectedProject.roots
                    : [
                        {
                          id: "primary",
                          projectId: selectedProject.id,
                          path: selectedProject.rootPath,
                          isPrimary: true,
                          sortOrder: 0,
                          createdAt: selectedProject.createdAt,
                        },
                      ]
                  ).map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="selectable-content truncate font-mono text-[11.5px] text-[var(--text-primary)]">
                          {r.path}
                        </span>
                        {r.isPrimary && (
                          <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                            {t("projectPrimaryBadge")}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void revealProjectInFolder(r.path)}
                        title={t("openInExplorer")}
                        className="shrink-0 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Linked Sessions */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                <h3 className="mb-2.5 text-xs font-semibold text-[var(--text-primary)]">
                  {t("projectsLinkedSessions", { count: projectSessions.length })}
                </h3>
                {projectSessions.length === 0 ? (
                  <div className="py-4 text-xs text-[var(--text-muted)]">
                    {t("projectsNoSessions")}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1">
                    {projectSessions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => void selectSession(s.id)}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-left text-xs hover:border-[var(--border-strong)]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                          <span className="truncate font-medium text-[var(--text-primary)]">
                            {s.title}
                          </span>
                          {runningSessions[s.id] && (
                            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--status-running)]" />
                          )}
                        </span>
                        <span className="shrink-0 font-mono text-[10.5px] text-[var(--text-muted)]">
                          {new Date(s.updatedAt).toLocaleDateString()}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
