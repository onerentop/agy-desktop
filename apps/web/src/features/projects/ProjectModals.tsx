import {
  type AgentBackendKind,
  backendNativelyReadsAgentsMd,
  buildPinnedMemoryDraftFromL2,
  type InstructionsSnapshot,
  normalizePinnedMemoryText,
  PI_DEFAULT_SYSTEM_PROMPT,
  PI_DEFAULT_SYSTEM_PROMPT_ZH,
  PROJECT_AGENTS_MD_TEMPLATE,
  type ProjectMemory,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  BookOpen,
  Brain,
  CheckCircle2,
  CircleDashed,
  FolderPlus,
  Info,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { estimateTextTokens } from "../../lib/contextUsageMetrics.ts";
import { getActiveTransportInfo } from "../../lib/transport/agyTransport.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { BotMemoryModal } from "./BotMemoryModal.tsx";
import { CreateBotModal } from "./CreateBotModal.tsx";
import { ProjectHindsightPanel } from "./ProjectHindsightPanel.tsx";

function ProjectEditorModal() {
  const { t } = useTranslation();
  const target = useAppStore((s) => s.projectEditorTarget);
  const allProjects = useAppStore((s) => s.allProjects);
  const openProjectEditor = useAppStore((s) => s.openProjectEditor);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const createSession = useAppStore((s) => s.createSession);
  const showToast = useAppStore((s) => s.showToast);

  const existing =
    target?.mode === "edit" ? (allProjects.find((p) => p.id === target.projectId) ?? null) : null;

  const [name, setName] = useState("");
  const [draftRoots, setDraftRoots] = useState<string[]>([]);
  const [manualPath, setManualPath] = useState("");
  const [busy, setBusy] = useState(false);
  const manualPathInputRef = useRef<HTMLInputElement>(null);
  const canPickNativeDirectory = getActiveTransportInfo().mode === "electron";

  const targetKey =
    target?.mode === "edit"
      ? `edit:${target.projectId}`
      : target?.mode === "create"
        ? "create"
        : null;
  const existingName = existing?.name ?? "";
  const initializedTargetRef = useRef<string | null>(null);

  useEffect(() => {
    if (!targetKey) {
      initializedTargetRef.current = null;
      return;
    }
    if (initializedTargetRef.current === targetKey) return;
    initializedTargetRef.current = targetKey;
    setManualPath("");
    if (targetKey.startsWith("edit:")) {
      setName(existingName);
      setDraftRoots([]);
    } else if (targetKey === "create") {
      setName("");
      setDraftRoots([]);
    }
    if (!canPickNativeDirectory) {
      requestAnimationFrame(() => manualPathInputRef.current?.focus());
    }
  }, [targetKey, existingName, canPickNativeDirectory]);

  if (!target) return null;

  const appendOrBindDirectory = async (dirPath: string) => {
    const trimmed = dirPath.trim();
    if (!trimmed) return false;
    if (target.mode === "edit" && existing) {
      setBusy(true);
      try {
        await window.agyDesktop.projects.addRoot(existing.id, trimmed);
        await refreshProjectsAndSessions();
        return true;
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
        return false;
      } finally {
        setBusy(false);
      }
    }
    setDraftRoots((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    if (!name.trim()) {
      const parts = trimmed.replace(/\\/g, "/").split("/").filter(Boolean);
      setName(parts[parts.length - 1] ?? "Workspace");
    }
    return true;
  };

  const handleAddDirectory = async () => {
    const picked = await window.agyDesktop.projects.pickDirectory();
    if (!picked) return;
    await appendOrBindDirectory(picked);
  };

  const handleAddManualPath = async () => {
    const added = await appendOrBindDirectory(manualPath);
    if (added) {
      setManualPath("");
    }
  };

  const handleSave = async () => {
    setBusy(true);
    try {
      if (target.mode === "edit" && existing) {
        if (name.trim() && name.trim() !== existing.name) {
          await window.agyDesktop.projects.update({ id: existing.id, name: name.trim() });
          await refreshProjectsAndSessions();
        }
        showToast(t("projectSaved"), "success");
        openProjectEditor(null);
      } else if (target.mode === "create") {
        const pendingManual = manualPath.trim();
        const rootsToSave = pendingManual
          ? draftRoots.includes(pendingManual)
            ? draftRoots
            : [...draftRoots, pendingManual]
          : draftRoots;
        const primary = rootsToSave[0];
        if (!primary) return;
        const created = await window.agyDesktop.projects.openPath(
          primary,
          name.trim() || undefined,
        );
        for (const extra of rootsToSave.slice(1)) {
          await window.agyDesktop.projects.addRoot(created.id, extra);
        }
        await refreshProjectsAndSessions();
        await createSession(created.id, { reuseEmpty: true });
        showToast(t("projectSaved"), "success");
        openProjectEditor(null);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => openProjectEditor(null)}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div className="relative z-10 w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-[var(--ds-shadow-popover)]">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {target.mode === "create"
              ? canPickNativeDirectory
                ? t("createProjectGroup")
                : t("openProjectPathTitle")
              : t("editProject")}
          </h2>
          <button
            type="button"
            onClick={() => openProjectEditor(null)}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-xs">
            <span className="text-[var(--text-secondary)]">{t("projectNameLabel")}</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs text-[var(--text-secondary)]">{t("projectRootsLabel")}</span>
              {canPickNativeDirectory && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleAddDirectory()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--ds-tile)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--ds-tile-hover)]"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  <span>{t("projectAddRoot")}</span>
                </button>
              )}
            </div>

            {!canPickNativeDirectory && (
              <div className="mb-2.5 flex flex-col gap-1.5">
                <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                  {t("projectManualPathHint")}
                </p>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={manualPathInputRef}
                    type="text"
                    data-testid="project-manual-path-input"
                    value={manualPath}
                    disabled={busy}
                    onChange={(e) => setManualPath(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      if (
                        target.mode === "create" &&
                        draftRoots.length === 0 &&
                        manualPath.trim()
                      ) {
                        void handleSave();
                      } else {
                        void handleAddManualPath();
                      }
                    }}
                    placeholder={t("projectManualPathPlaceholder")}
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  />
                  <button
                    type="button"
                    disabled={busy || !manualPath.trim()}
                    onClick={() => void handleAddManualPath()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--ds-tile)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--ds-tile-hover)] disabled:opacity-40"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>{t("projectAddRoot")}</span>
                  </button>
                </div>
              </div>
            )}

            <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
              {target.mode === "edit" && existing ? (
                existing.roots.map((root) => (
                  <div
                    key={root.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {root.isPrimary && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-success)]">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            {t("projectPrimaryBadge")}
                          </span>
                        )}
                      </div>
                      <div className="selectable-content mt-0.5 truncate font-mono text-[11px] text-[var(--text-primary)]">
                        {root.path}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {!root.isPrimary && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await window.agyDesktop.projects.setPrimaryRoot(existing.id, root.id);
                              await refreshProjectsAndSessions();
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          {t("projectSetPrimary")}
                        </button>
                      )}
                      {existing.roots.length > 1 && (
                        <button
                          type="button"
                          disabled={busy}
                          title={t("projectRemoveRoot")}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await window.agyDesktop.projects.removeRoot(existing.id, root.id);
                              await refreshProjectsAndSessions();
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : String(err), "error");
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              ) : draftRoots.length === 0 ? (
                canPickNativeDirectory ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
                    {t("projectAddRoot")}
                  </div>
                ) : null
              ) : (
                draftRoots.map((p, idx) => (
                  <div
                    key={p}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      {idx === 0 && (
                        <span className="rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-success)]">
                          {t("projectPrimaryBadge")}
                        </span>
                      )}
                      <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-primary)]">
                        {p}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDraftRoots((prev) => prev.filter((item) => item !== p))}
                      className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--status-error)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => openProjectEditor(null)}
              className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={
                busy || (target.mode === "create" && draftRoots.length === 0 && !manualPath.trim())
              }
              onClick={() => void handleSave()}
              className="rounded-lg bg-[var(--accent-neutral)] px-4 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
            >
              {t("save")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const KNOWN_BACKEND_KINDS = new Set<AgentBackendKind>([
  "antigravity",
  "claude-code",
  "codex",
  "opencode",
  "gemini-cli",
  "copilot",
  "cursor",
  "kiro",
  "custom-acp",
]);

function resolveBackendKindFromId(
  backendId: string,
  configured: ReadonlyArray<{ id: string; kind: AgentBackendKind; label: string }>,
): { kind: AgentBackendKind; label: string } {
  const matched = configured.find((b) => b.id === backendId);
  if (matched) {
    return { kind: matched.kind, label: matched.label || matched.id };
  }
  if (KNOWN_BACKEND_KINDS.has(backendId as AgentBackendKind)) {
    return { kind: backendId as AgentBackendKind, label: backendId };
  }
  return { kind: "antigravity", label: backendId || "antigravity" };
}

type InstructionBadgeTone = "success" | "warning" | "neutral";

function InstructionStatusBadge({ tone, label }: { tone: InstructionBadgeTone; label: string }) {
  const styleClass =
    tone === "success"
      ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success)]"
      : tone === "warning"
        ? "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--status-warning)]"
        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]";
  const Icon =
    tone === "success" ? CheckCircle2 : tone === "warning" ? AlertTriangle : CircleDashed;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${styleClass}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function InstructionsEditorPane({ projectId }: { projectId: string | null }) {
  const { t } = useTranslation();
  const locale = useAppStore((s) => s.config.locale);
  const defaultBackendId = useAppStore((s) => s.config.defaultBackendId);
  const agentBackends = useAppStore((s) => s.config.agentBackends);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const showToast = useAppStore((s) => s.showToast);

  const [snapshot, setSnapshot] = useState<InstructionsSnapshot | null>(null);
  const [globalDraft, setGlobalDraft] = useState("");
  const [projectDraft, setProjectDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const activeBackendInfo = useMemo(() => {
    const activeSess = activeSessionId ? sessions.find((s) => s.id === activeSessionId) : undefined;
    const effectiveBackendId = activeSess?.backendId?.trim() || defaultBackendId || "antigravity";
    return resolveBackendKindFromId(effectiveBackendId, agentBackends);
  }, [activeSessionId, sessions, defaultBackendId, agentBackends]);

  const recommendedGlobalTemplate =
    locale === "zh-CN" ? PI_DEFAULT_SYSTEM_PROMPT_ZH : PI_DEFAULT_SYSTEM_PROMPT;

  const load = useCallback(async () => {
    const snap = await window.agyDesktop.projects.getInstructions(projectId, "AGENTS.md");
    setSnapshot(snap);
    setGlobalDraft(snap.globalContent);
    setProjectDraft(snap.projectContent);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveGlobal = async (overrideContent?: string) => {
    const content = overrideContent ?? globalDraft;
    setBusy(true);
    try {
      const snap = await window.agyDesktop.projects.saveInstructions({
        scope: "global",
        projectId,
        projectFile: "AGENTS.md",
        content,
      });
      setSnapshot(snap);
      setGlobalDraft(snap.globalContent);
      showToast(t("instructionsSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProject = async () => {
    if (!projectId) return;
    setBusy(true);
    try {
      const snap = await window.agyDesktop.projects.saveInstructions({
        scope: "project",
        projectId,
        projectFile: "AGENTS.md",
        content: projectDraft,
      });
      setSnapshot(snap);
      setProjectDraft(snap.projectContent);
      showToast(t("instructionsSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const trimmedGlobal = globalDraft.trim();
  const savedGlobalTrimmed = (snapshot?.globalContent ?? "").trim();
  const savedProjectTrimmed = (snapshot?.projectContent ?? "").trim();
  const globalTokens = trimmedGlobal ? estimateTextTokens(trimmedGlobal) : 0;
  const savedGlobalTokens = savedGlobalTrimmed ? estimateTextTokens(savedGlobalTrimmed) : 0;
  const savedProjectTokens = savedProjectTrimmed ? estimateTextTokens(savedProjectTrimmed) : 0;
  const globalDirty = globalDraft !== (snapshot?.globalContent ?? "");
  const projectDirty = projectDraft !== (snapshot?.projectContent ?? "");
  const projectFileLabel = snapshot?.projectFile ?? "AGENTS.md";
  const backendReadsAgentsNatively = backendNativelyReadsAgentsMd(activeBackendInfo.kind);
  const isAntigravityActive = activeBackendInfo.kind === "antigravity";

  const globalStatus: { tone: InstructionBadgeTone; badge: string; detail: string } = globalDirty
    ? {
        tone: "warning",
        badge: t("instructionsStatusUnsaved"),
        detail: savedGlobalTrimmed
          ? t(
              isAntigravityActive
                ? "instructionsGlobalChannelAcp"
                : "instructionsGlobalChannelPrompt",
              { tokens: savedGlobalTokens },
            )
          : t("instructionsGlobalChannelNative"),
      }
    : savedGlobalTrimmed
      ? {
          tone: "success",
          badge: t("instructionsStatusActive"),
          detail: t(
            isAntigravityActive
              ? "instructionsGlobalChannelAcp"
              : "instructionsGlobalChannelPrompt",
            { tokens: savedGlobalTokens },
          ),
        }
      : {
          tone: "neutral",
          badge: t("instructionsStatusNativeDefault"),
          detail: t("instructionsGlobalChannelNative"),
        };

  const projectStatus: { tone: InstructionBadgeTone; badge: string; detail: string } =
    snapshot?.projectEnabled === false
      ? {
          tone: "warning",
          badge: t("instructionsStatusDisabled"),
          detail: t("instructionsProjectChannelDisabled"),
        }
      : projectDirty
        ? {
            tone: "warning",
            badge: t("instructionsStatusUnsaved"),
            detail: savedProjectTrimmed
              ? t(
                  backendReadsAgentsNatively
                    ? "instructionsProjectChannelNative"
                    : "instructionsProjectChannelInjected",
                  { file: projectFileLabel, tokens: savedProjectTokens },
                )
              : t("instructionsProjectChannelEmpty"),
          }
        : savedProjectTrimmed
          ? {
              tone: "success",
              badge: t("instructionsStatusActive"),
              detail: t(
                backendReadsAgentsNatively
                  ? "instructionsProjectChannelNative"
                  : "instructionsProjectChannelInjected",
                { file: projectFileLabel, tokens: savedProjectTokens },
              ),
            }
          : {
              tone: "neutral",
              badge: t("instructionsStatusEmpty"),
              detail: t("instructionsProjectChannelEmpty"),
            };

  return (
    <div className="flex flex-col gap-4">
      {/* Effective Runtime Status Banner */}
      {snapshot && (
        <section className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-success)]" />
              <span>{t("instructionsStatusTitle")}</span>
            </span>
            <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
              {t("instructionsStatusBackend", { backend: activeBackendInfo.label })}
            </span>
          </div>

          <div className={`grid gap-2 ${projectId ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"}`}>
            <div className="flex flex-col gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--text-primary)]">
                  {t("globalInstructionsLabel")}
                </span>
                <InstructionStatusBadge tone={globalStatus.tone} label={globalStatus.badge} />
              </div>
              <span className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                {globalStatus.detail}
              </span>
            </div>

            {projectId && (
              <div className="flex flex-col gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--text-primary)]">
                    {t("projectInstructionsLabel")}
                  </span>
                  <InstructionStatusBadge tone={projectStatus.tone} label={projectStatus.badge} />
                </div>
                <span className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                  {projectStatus.detail}
                </span>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Global System Instructions (unified ACP systemPrompt.append; empty = Antigravity Native) */}
      <section className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--status-running)]" />
                <span>{t("globalInstructionsLabel")}</span>
              </span>
              {snapshot && (
                <InstructionStatusBadge tone={globalStatus.tone} label={globalStatus.badge} />
              )}
              <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                {trimmedGlobal
                  ? t("globalInstructionsAppendBadge", { tokens: globalTokens })
                  : t("globalInstructionsNativeBadge")}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {t("globalInstructionsSubtitle")}
            </p>
            <div className="selectable-content mt-0.5 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
              {snapshot?.globalPath ?? "instructions.md"} ·{" "}
              {t("instructionsChars", { count: globalDraft.length })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => setGlobalDraft(recommendedGlobalTemplate)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{t("globalInstructionsFillTemplate")}</span>
            </button>
            {trimmedGlobal && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveGlobal("")}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                <span>{t("globalInstructionsClear")}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy || !globalDirty}
              onClick={() => void handleSaveGlobal()}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{t("save")}</span>
            </button>
          </div>
        </div>

        <textarea
          rows={7}
          value={globalDraft}
          onChange={(e) => setGlobalDraft(e.target.value)}
          placeholder={t("instructionsPlaceholder")}
          className="selectable-content w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
        />

        <div className="flex items-start gap-2 rounded-lg bg-[var(--bg-surface)]/70 px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" />
          <span>{t("globalInstructionsNote")}</span>
        </div>
      </section>

      {/* Project Instructions (Standard AGENTS.md) */}
      {projectId && (
        <section className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  {t("projectInstructionsLabel")}
                </span>
                {snapshot && (
                  <InstructionStatusBadge tone={projectStatus.tone} label={projectStatus.badge} />
                )}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                {t("projectInstructionsSubtitle")}
              </p>
              <div className="selectable-content mt-0.5 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                {projectFileLabel} · {t("instructionsChars", { count: projectDraft.length })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {!projectDraft.trim() && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setProjectDraft(PROJECT_AGENTS_MD_TEMPLATE)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{t("projectInstructionsFillTemplate")}</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy || !projectDirty}
                onClick={() => void handleSaveProject()}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{t("save")}</span>
              </button>
            </div>
          </div>

          <textarea
            rows={8}
            value={projectDraft}
            onChange={(e) => setProjectDraft(e.target.value)}
            placeholder={t("instructionsPlaceholder")}
            className="selectable-content w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </section>
      )}
    </div>
  );
}

function ProjectInstructionsModal() {
  const { t } = useTranslation();
  const projectId = useAppStore((s) => s.instructionsModalProjectId);
  const openInstructionsModal = useAppStore((s) => s.openInstructionsModal);

  if (projectId === undefined) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => openInstructionsModal(undefined)}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div className="relative z-10 flex max-h-[calc(100vh-48px)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <BookOpen className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{t("instructionsTitle")}</span>
          </div>
          <button
            type="button"
            onClick={() => openInstructionsModal(undefined)}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <InstructionsEditorPane projectId={projectId} />
        </div>
      </div>
    </div>
  );
}

function ProjectMemoryModal() {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");
  const projectId = useAppStore((s) => s.memoryModalProjectId);
  const allProjects = useAppStore((s) => s.allProjects);
  const openMemoryModal = useAppStore((s) => s.openMemoryModal);
  const showToast = useAppStore((s) => s.showToast);

  const [memories, setMemories] = useState<ProjectMemory[]>([]);
  const [memoryTab, setMemoryTab] = useState<"local" | "hindsight">("local");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<ProjectMemory | "new" | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const userSwitchedTabRef = useRef(false);

  const project = projectId ? (allProjects.find((p) => p.id === projectId) ?? null) : null;
  const projectLtmEnabled = Boolean(project?.longTermMemoryEnabled);

  const load = useCallback(async (): Promise<ProjectMemory[]> => {
    if (!projectId) return [];
    const list = await window.agyDesktop.memories.list(projectId).catch(() => []);
    setMemories(list);
    return list;
  }, [projectId]);

  const pinnedLocalContents = useMemo(
    () => new Set(memories.map((m) => normalizePinnedMemoryText(m.content))),
    [memories],
  );

  const handlePinFromHindsight = useCallback(
    async (input: { text: string; titleHint?: string }) => {
      if (!projectId) return;
      const draft = buildPinnedMemoryDraftFromL2(input);
      if (!draft) return;
      if (pinnedLocalContents.has(normalizePinnedMemoryText(draft.content))) {
        showToast(t("ltmAlreadyPinnedToast"), "info");
        return;
      }
      await window.agyDesktop.memories.create({
        projectId,
        title: draft.title,
        content: draft.content,
        enabled: true,
      });
      await load();
      showToast(t("ltmPinnedToLocalToast"), "success");
    },
    [projectId, pinnedLocalContents, load, showToast, t],
  );

  useEffect(() => {
    if (!projectId) {
      userSwitchedTabRef.current = false;
      return;
    }
    let active = true;
    userSwitchedTabRef.current = false;
    setQuery("");
    setEditing(null);
    setMemoryTab("local");
    void load().then((list) => {
      if (!active || userSwitchedTabRef.current) return;
      if (list.length === 0 && projectLtmEnabled) {
        setMemoryTab("hindsight");
      }
    });
    return () => {
      active = false;
    };
  }, [projectId, projectLtmEnabled, load]);

  if (!projectId) return null;

  const openEditor = (target: ProjectMemory | "new") => {
    setEditing(target);
    if (target === "new") {
      setTitle("");
      setContent("");
    } else {
      setTitle(target.title);
      setContent(target.content);
    }
  };

  const handleSave = async () => {
    if (!title.trim()) return;
    if (editing === "new") {
      await window.agyDesktop.memories.create({
        projectId,
        title: title.trim(),
        content,
        enabled: true,
      });
    } else if (editing) {
      await window.agyDesktop.memories.update({
        id: editing.id,
        title: title.trim(),
        content,
      });
    }
    setEditing(null);
    await load();
    showToast(t("memorySaved"), "success");
  };

  const visible = memories.filter((m) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return m.title.toLowerCase().includes(q) || m.content.toLowerCase().includes(q);
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => openMemoryModal(null)}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div className="relative z-10 flex max-h-[calc(100vh-48px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Brain className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>
              {t("memoryTitle")}
              {project ? ` · ${project.name}` : ""}
            </span>
          </div>
          <button
            type="button"
            onClick={() => openMemoryModal(null)}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] px-5 py-2">
          <button
            type="button"
            onClick={() => {
              userSwitchedTabRef.current = true;
              setMemoryTab("local");
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              memoryTab === "local"
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>{t("ltmModalTabLocal")}</span>
            {memories.length > 0 && (
              <span className="rounded-full bg-[var(--bg-surface)] px-1.5 py-px font-mono text-[10px] text-[var(--text-secondary)]">
                {memories.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              userSwitchedTabRef.current = true;
              setMemoryTab("hindsight");
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              memoryTab === "hindsight"
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>{t("ltmModalTabHindsight")}</span>
            {project?.longTermMemoryEnabled && (
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-success)]" />
            )}
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-5">
          {memoryTab === "hindsight" && project ? (
            <ProjectHindsightPanel
              project={project}
              pinnedLocalContents={pinnedLocalContents}
              onPinToLocal={handlePinFromHindsight}
            />
          ) : (
            <>
              <div className="flex items-center gap-2">
                <div className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5">
                  <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t("memorySearchPlaceholder")}
                    className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => openEditor("new")}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t("memoryNew")}</span>
                </button>
              </div>

              {editing && (
                <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
                  <div className="flex flex-col gap-3">
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="text-[var(--text-secondary)]">{t("memoryItemTitle")}</span>
                      <input
                        type="text"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="text-[var(--text-secondary)]">{t("memoryItemContent")}</span>
                      <textarea
                        rows={4}
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-xs text-[var(--text-primary)] outline-none"
                      />
                    </label>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditing(null)}
                        className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
                      >
                        {t("cancel")}
                      </button>
                      <button
                        type="button"
                        disabled={!title.trim()}
                        onClick={() => void handleSave()}
                        className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
                      >
                        {t("save")}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {visible.length === 0 ? (
                <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
                  <span>{t("memoryEmpty")}</span>
                  {!query.trim() && projectLtmEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        userSwitchedTabRef.current = true;
                        setMemoryTab("hindsight");
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-success)]" />
                      <span>
                        {isZh
                          ? "查看已沉淀的 Hindsight 长期记忆 (L2)"
                          : "Browse Hindsight Long-Term Memory (L2)"}
                      </span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {visible.map((mem) => (
                    <div
                      key={mem.id}
                      className={`flex items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3 ${
                        mem.enabled ? "" : "opacity-60"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          {mem.title}
                        </div>
                        <p className="selectable-content mt-1 whitespace-pre-wrap text-xs text-[var(--text-secondary)]">
                          {mem.content}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          title={t("edit")}
                          onClick={() => openEditor(mem)}
                          className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={t("delete")}
                          onClick={async () => {
                            await window.agyDesktop.memories.delete(mem.id);
                            await load();
                            showToast(t("memoryDeleted"), "info");
                          }}
                          className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={mem.enabled}
                          onClick={async () => {
                            await window.agyDesktop.memories.update({
                              id: mem.id,
                              enabled: !mem.enabled,
                            });
                            await load();
                          }}
                          className={`relative ml-1 h-5 w-9 shrink-0 rounded-full transition-colors ${
                            mem.enabled ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
                              mem.enabled
                                ? "translate-x-4 bg-[var(--accent-contrast)]"
                                : "translate-x-0 bg-[var(--bg-surface)]"
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function ProjectModalsHost() {
  return (
    <>
      <ProjectEditorModal />
      <ProjectInstructionsModal />
      <ProjectMemoryModal />
      <BotMemoryModal />
      <CreateBotModal />
    </>
  );
}
