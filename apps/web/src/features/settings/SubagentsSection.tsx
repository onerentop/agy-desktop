import {
  type CustomSubagent,
  isCloudOrchestratorModel,
  type PermissionMode,
} from "@agy-desktop/shared";
import {
  Bot,
  Brain,
  Check,
  ChevronDown,
  Copy,
  Eye,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function normalizeSubagentSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function sanitizeSubagentSlugInput(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, "");
}

export function createDuplicateSlug(baseSlug: string): string {
  const normalizedBase = normalizeSubagentSlug(baseSlug) || "subagent";
  const suffix =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 6)
      : Math.random().toString(36).slice(2, 8);
  return `${normalizedBase}-custom-${suffix}`;
}

const TOOL_PRESETS = [
  "Read",
  "Glob",
  "Grep",
  "Edit",
  "Write",
  "Bash",
  "BrowserPreview",
  "WebSearch",
  "MCP",
] as const;

const PERM_OPTIONS: Array<{ value: string; labelKey: string }> = [
  { value: "", labelKey: "subagentInherit" },
  { value: "ask", labelKey: "permAsk" },
  { value: "accept-edits", labelKey: "permAcceptEdits" },
  { value: "auto", labelKey: "permAuto" },
  { value: "full-access", labelKey: "permFullAccess" },
];

const THOUGHT_OPTIONS: Array<{ value: string | null; labelKey: string; shortKey: string }> = [
  { value: null, labelKey: "subagentThoughtInherit", shortKey: "subagentThoughtInheritShort" },
  { value: "low", labelKey: "subagentThoughtLow", shortKey: "subagentThoughtLowShort" },
  { value: "medium", labelKey: "subagentThoughtMedium", shortKey: "subagentThoughtMediumShort" },
  { value: "high", labelKey: "subagentThoughtHigh", shortKey: "subagentThoughtHighShort" },
  { value: "xhigh", labelKey: "subagentThoughtXHigh", shortKey: "subagentThoughtXHighShort" },
];

function SubagentSwitch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-40 ${
        checked ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
          checked
            ? "translate-x-4 bg-[var(--accent-contrast)]"
            : "translate-x-0 bg-[var(--bg-surface)]"
        }`}
      />
    </button>
  );
}

export function SubagentsSection({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const subagents = useAppStore((s) => s.subagents);
  const models = useAppStore((s) => s.models);
  const cachedModels = useAppStore((s) => s.config.cachedModels);
  const sessions = useAppStore((s) => s.sessions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const allProjects = useAppStore((s) => s.allProjects);
  const autoDelegateSubagents = useAppStore((s) => s.config.autoDelegateSubagents !== false);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const showToast = useAppStore((s) => s.showToast);

  const availableModels = useMemo(
    () => (models.length > 0 ? models : cachedModels),
    [models, cachedModels],
  );
  const modelNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of availableModels) map.set(m.id, m.name);
    return map;
  }, [availableModels]);

  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<CustomSubagent | "new" | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [modelPickerId, setModelPickerId] = useState<string | null>(null);
  const [thoughtPickerId, setThoughtPickerId] = useState<string | null>(null);
  const [formModelOpen, setFormModelOpen] = useState(false);
  const [togglingIds, setTogglingIds] = useState<Record<string, boolean>>({});
  const [updatingModelIds, setUpdatingModelIds] = useState<Record<string, boolean>>({});
  const [updatingThoughtIds, setUpdatingThoughtIds] = useState<Record<string, boolean>>({});
  const [duplicatingIds, setDuplicatingIds] = useState<Record<string, boolean>>({});
  const [deletingIds, setDeletingIds] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const inFlightRef = useRef<Set<string>>(new Set());

  const [slug, setSlug] = useState("");
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [model, setModel] = useState("");
  const [permissionMode, setPermissionMode] = useState<string>("");
  const [tools, setTools] = useState<string[]>(["Read", "Glob", "Grep", "Edit", "Write", "Bash"]);

  const viewing = useMemo(
    () => (viewingId ? (subagents.find((s) => s.id === viewingId) ?? null) : null),
    [subagents, viewingId],
  );
  const normalizedSlug = useMemo(() => normalizeSubagentSlug(slug), [slug]);

  const effectiveProjectPath = useMemo(() => {
    const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
    const activeProject = activeSession?.projectId
      ? (allProjects.find((p) => p.id === activeSession.projectId) ?? null)
      : null;
    return activeSession?.worktreePath ?? activeProject?.rootPath ?? null;
  }, [sessions, activeSessionId, allProjects]);

  useEffect(() => {
    void refreshExtensions();
  }, [refreshExtensions]);

  useEffect(() => {
    if (!menuId && !modelPickerId && !thoughtPickerId && !formModelOpen) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-subagent-popover]")) {
        setMenuId(null);
        setModelPickerId(null);
        setThoughtPickerId(null);
        setFormModelOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMenuId(null);
        setModelPickerId(null);
        setThoughtPickerId(null);
        setFormModelOpen(false);
      }
    };
    window.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuId, modelPickerId, thoughtPickerId, formModelOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return subagents;
    return subagents.filter((sub) => {
      const hay = [
        sub.name,
        sub.slug,
        sub.description,
        sub.model ? (modelNameById.get(sub.model) ?? sub.model) : "",
        ...(sub.tools ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [subagents, query, modelNameById]);

  const builtInItems = useMemo(() => filtered.filter((s) => s.scope === "builtin"), [filtered]);
  const globalItems = useMemo(
    () => filtered.filter((s) => !s.scope || s.scope === "global"),
    [filtered],
  );
  const projectItems = useMemo(() => filtered.filter((s) => s.scope === "project"), [filtered]);

  // Identify the winning enabled scope per slug (project > global > builtin) so shadowed cards
  // display a clear indicator instead of silently losing precedence.
  const activeScopeBySlug = useMemo(() => {
    const scopeRank = (scope?: CustomSubagent["scope"]) =>
      scope === "project" ? 3 : scope === "global" ? 2 : 1;
    const map = new Map<string, { id: string; scope: "builtin" | "global" | "project" }>();
    for (const s of subagents) {
      if (!s.enabled) continue;
      const key = s.slug.toLowerCase();
      const scope = s.scope ?? "global";
      const prev = map.get(key);
      if (!prev || scopeRank(scope) >= scopeRank(prev.scope)) {
        map.set(key, { id: s.id, scope });
      }
    }
    return map;
  }, [subagents]);

  const openEditor = (target: CustomSubagent | "new") => {
    setViewingId(null);
    setMenuId(null);
    setModelPickerId(null);
    setThoughtPickerId(null);
    setFormModelOpen(false);
    setEditing(target);
    if (target === "new") {
      setSlug("");
      setSlugManuallyEdited(false);
      setName("");
      setDescription("");
      setSystemPrompt("");
      setModel("");
      setPermissionMode("");
      setTools(["Read", "Glob", "Grep", "Edit", "Write", "Bash"]);
    } else {
      setSlug(target.slug);
      setSlugManuallyEdited(true);
      setName(target.name);
      setDescription(target.description);
      setSystemPrompt(target.systemPrompt);
      setModel(target.model ?? "");
      setPermissionMode(target.permissionMode ?? "");
      setTools(
        target.tools && target.tools.length > 0
          ? [...target.tools]
          : ["Read", "Glob", "Grep", "Edit", "Write", "Bash"],
      );
    }
  };

  const toggleToolChip = (toolName: string) => {
    setTools((prev) =>
      prev.includes(toolName) ? prev.filter((x) => x !== toolName) : [...prev, toolName],
    );
  };

  const handleSave = async () => {
    const finalSlug = normalizeSubagentSlug(slug);
    const finalName = name.trim();
    if (!finalSlug || !finalName || saving) return;
    setSaving(true);
    try {
      const permVal = (permissionMode || null) as PermissionMode | null;
      if (editing === "new") {
        await window.agyDesktop.subagents.create({
          slug: finalSlug,
          name: finalName,
          description: description.trim(),
          systemPrompt,
          model: model.trim() || null,
          permissionMode: permVal,
          tools,
          enabled: true,
        });
      } else if (editing) {
        const nextModel = model.trim() || null;
        await window.agyDesktop.subagents.update({
          id: editing.id,
          slug: finalSlug,
          name: finalName,
          description: description.trim(),
          systemPrompt,
          model: nextModel,
          permissionMode: permVal,
          tools,
        });
        const nextModelObj = availableModels.find((m) => m.id === nextModel) ?? nextModel;
        if (isCloudOrchestratorModel(nextModelObj) && editing.thoughtLevel) {
          await window.agyDesktop.subagents.setThoughtLevel(
            editing.id,
            null,
            effectiveProjectPath,
          );
        }
      }
      setEditing(null);
      await refreshExtensions();
      showToast(t("subagentSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (sub: CustomSubagent) => {
    const lockKey = `duplicate:${sub.id}`;
    if (inFlightRef.current.has(lockKey)) return;
    inFlightRef.current.add(lockKey);
    setMenuId(null);
    setDuplicatingIds((prev) => ({ ...prev, [sub.id]: true }));
    try {
      await window.agyDesktop.subagents.create({
        slug: createDuplicateSlug(sub.slug),
        name: `${sub.name} (Copy)`,
        description: sub.description,
        systemPrompt: sub.systemPrompt,
        model: sub.model,
        permissionMode: sub.permissionMode,
        tools: sub.tools,
        enabled: true,
      });
      setViewingId(null);
      await refreshExtensions();
      showToast(t("subagentDuplicated"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      inFlightRef.current.delete(lockKey);
      setDuplicatingIds((prev) => {
        const next = { ...prev };
        delete next[sub.id];
        return next;
      });
    }
  };

  const handleToggle = async (sub: CustomSubagent, nextEnabled: boolean) => {
    const lockKey = `toggle:${sub.id}`;
    if (inFlightRef.current.has(lockKey)) return;
    inFlightRef.current.add(lockKey);
    setTogglingIds((prev) => ({ ...prev, [sub.id]: true }));
    try {
      await window.agyDesktop.subagents.toggle(sub.id, nextEnabled, effectiveProjectPath);
      await refreshExtensions();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      inFlightRef.current.delete(lockKey);
      setTogglingIds((prev) => {
        const next = { ...prev };
        delete next[sub.id];
        return next;
      });
    }
  };

  const handleSelectCardModel = async (sub: CustomSubagent, nextModel: string | null) => {
    const lockKey = `model:${sub.id}`;
    if (inFlightRef.current.has(lockKey)) return;
    inFlightRef.current.add(lockKey);
    setModelPickerId(null);
    setUpdatingModelIds((prev) => ({ ...prev, [sub.id]: true }));
    try {
      await window.agyDesktop.subagents.setModel(sub.id, nextModel, effectiveProjectPath);
      const nextModelObj = availableModels.find((m) => m.id === nextModel) ?? nextModel;
      if (isCloudOrchestratorModel(nextModelObj) && sub.thoughtLevel) {
        await window.agyDesktop.subagents.setThoughtLevel(sub.id, null, effectiveProjectPath);
      }
      await refreshExtensions();
      showToast(t("subagentModelUpdated"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      inFlightRef.current.delete(lockKey);
      setUpdatingModelIds((prev) => {
        const next = { ...prev };
        delete next[sub.id];
        return next;
      });
    }
  };

  const handleSelectCardThought = async (sub: CustomSubagent, nextThought: string | null) => {
    const lockKey = `thought:${sub.id}`;
    if (inFlightRef.current.has(lockKey)) return;
    inFlightRef.current.add(lockKey);
    setThoughtPickerId(null);
    setUpdatingThoughtIds((prev) => ({ ...prev, [sub.id]: true }));
    try {
      await window.agyDesktop.subagents.setThoughtLevel(sub.id, nextThought, effectiveProjectPath);
      await refreshExtensions();
      showToast(t("subagentThoughtUpdated"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      inFlightRef.current.delete(lockKey);
      setUpdatingThoughtIds((prev) => {
        const next = { ...prev };
        delete next[sub.id];
        return next;
      });
    }
  };

  const handleDelete = async (sub: CustomSubagent) => {
    const lockKey = `delete:${sub.id}`;
    if (inFlightRef.current.has(lockKey)) return;
    inFlightRef.current.add(lockKey);
    setMenuId(null);
    setDeletingIds((prev) => ({ ...prev, [sub.id]: true }));
    try {
      await window.agyDesktop.subagents.delete(sub.id);
      if (editing && editing !== "new" && editing.id === sub.id) setEditing(null);
      setViewingId((prev) => (prev === sub.id ? null : prev));
      await refreshExtensions();
      showToast(t("subagentDeleted"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      inFlightRef.current.delete(lockKey);
      setDeletingIds((prev) => {
        const next = { ...prev };
        delete next[sub.id];
        return next;
      });
    }
  };

  const renderCard = (sub: CustomSubagent) => {
    const isBuiltIn = sub.scope === "builtin";
    const isProject = sub.scope === "project";
    const isReadonly = Boolean(sub.readonly || isBuiltIn);
    const scopeLabel = isBuiltIn
      ? t("subagentBadgeBuiltin")
      : isProject
        ? t("subagentBadgeProject")
        : t("subagentBadgeGlobal");
    const activeWinner = activeScopeBySlug.get(sub.slug.toLowerCase());
    const shadowedByScope =
      sub.enabled && activeWinner && activeWinner.id !== sub.id ? activeWinner.scope : null;
    const activeModelLabel = sub.model
      ? (modelNameById.get(sub.model) ?? sub.model)
      : sub.preferFastModel
        ? t("subagentModelAutoFastShort")
        : t("subagentModelInheritShort");
    const subModelObj = availableModels.find((m) => m.id === sub.model) ?? sub.model;
    const isOrchSubModel = isCloudOrchestratorModel(subModelObj);
    const activeThoughtOption =
      THOUGHT_OPTIONS.find(
        (opt) => (opt.value ?? "") === (sub.thoughtLevel?.toLowerCase() ?? ""),
      ) ?? THOUGHT_OPTIONS[0];
    const activeThoughtLabel = activeThoughtOption
      ? t(activeThoughtOption.shortKey)
      : (sub.thoughtLevel ?? t("subagentThoughtInheritShort"));

    const hasOpenPopover =
      modelPickerId === sub.id || thoughtPickerId === sub.id || menuId === sub.id;

    return (
      <div
        key={sub.id}
        className={`group relative flex items-center gap-3.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3.5 transition-colors hover:border-[var(--border-strong)] ${
          hasOpenPopover ? "z-30" : ""
        }`}
      >
        <div
          className={`flex min-w-0 flex-1 items-center gap-3.5 ${!sub.enabled ? "opacity-65" : ""}`}
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-surface)] text-[var(--text-secondary)]">
            <Bot className="h-4 w-4" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                {sub.name}
              </span>
              <span className="rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                {scopeLabel}
              </span>
              {shadowedByScope && (
                <span
                  title={t("subagentShadowedHint")}
                  className="rounded-md bg-[var(--status-warning)]/15 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)]"
                >
                  {shadowedByScope === "project"
                    ? t("subagentShadowedByProject")
                    : t("subagentShadowedByGlobal")}
                </span>
              )}
            </div>

            <div className="mt-0.5 font-mono text-[11.5px] text-[var(--text-muted)]">
              Task({sub.slug})
            </div>

            {sub.description && (
              <p className="mt-1 line-clamp-1 text-xs text-[var(--text-secondary)]">
                {sub.description}
              </p>
            )}

            {sub.tools && sub.tools.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {sub.tools.map((tool) => (
                  <span
                    key={tool}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]"
                  >
                    {tool}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Per-Subagent Model Selector */}
          <div className="relative" data-subagent-popover>
            <button
              type="button"
              disabled={Boolean(updatingModelIds[sub.id])}
              title={sub.model ? activeModelLabel : t("subagentModel")}
              onClick={() => {
                setMenuId(null);
                setThoughtPickerId(null);
                setFormModelOpen(false);
                setModelPickerId((prev) => (prev === sub.id ? null : sub.id));
              }}
              className={`inline-flex h-7 max-w-[148px] items-center gap-1 rounded-lg border px-2 text-[11px] transition-colors disabled:opacity-50 ${
                sub.model
                  ? "border-[var(--border-strong)] bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Sparkles className="h-3 w-3 shrink-0 opacity-75" />
              <span className="truncate">{activeModelLabel}</span>
              <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
            </button>

            {modelPickerId === sub.id && (
              <div
                role="menu"
                className="absolute right-0 top-full z-40 mt-1 max-h-64 w-56 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleSelectCardModel(sub, null)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                    !sub.model
                      ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="truncate">
                    {sub.preferFastModel ? t("subagentModelAutoFast") : t("subagentInherit")}
                  </span>
                  {!sub.model && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
                {availableModels.length > 0 && (
                  <div className="my-1 h-px bg-[var(--border-subtle)]" />
                )}
                {availableModels.map((m) => {
                  const picked = sub.model === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="menuitem"
                      onClick={() => void handleSelectCardModel(sub, m.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                        picked
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span className="truncate">{m.name}</span>
                      {picked && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Per-Subagent Thought Level Selector */}
          <div className="relative" data-subagent-popover>
            {isOrchSubModel ? (
              <span
                title={t("cloudOrchestratorHint")}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-2 text-[11px] text-[var(--text-muted)]"
              >
                <Brain className="h-3 w-3 shrink-0 opacity-60" />
                <span className="whitespace-nowrap">{t("cloudOrchestratorAutoShort")}</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={Boolean(updatingThoughtIds[sub.id])}
                title={t("subagentThoughtLevel")}
                onClick={() => {
                  setMenuId(null);
                  setModelPickerId(null);
                  setFormModelOpen(false);
                  setThoughtPickerId((prev) => (prev === sub.id ? null : sub.id));
                }}
                className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] transition-colors disabled:opacity-50 ${
                  sub.thoughtLevel
                    ? "border-[var(--border-strong)] bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Brain className="h-3 w-3 shrink-0 opacity-75" />
                <span className="whitespace-nowrap">{activeThoughtLabel}</span>
                <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
              </button>
            )}

            {!isOrchSubModel && thoughtPickerId === sub.id && (
              <div
                role="menu"
                className="absolute right-0 top-full z-40 mt-1 w-44 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                {THOUGHT_OPTIONS.map((opt) => {
                  const picked = (opt.value ?? "") === (sub.thoughtLevel?.toLowerCase() ?? "");
                  return (
                    <button
                      key={opt.value ?? "inherit"}
                      type="button"
                      role="menuitem"
                      onClick={() => void handleSelectCardThought(sub, opt.value)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                        picked
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span className="truncate">{t(opt.labelKey)}</span>
                      {picked && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {isReadonly ? (
            <button
              type="button"
              title={t("subagentInspect")}
              onClick={() => {
                setMenuId(null);
                setModelPickerId(null);
                setFormModelOpen(false);
                setEditing(null);
                setViewingId(sub.id);
              }}
              className="rounded-lg p-1.5 text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] group-hover:opacity-100 focus:opacity-100"
            >
              <Eye className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              title={t("subagentEdit")}
              onClick={() => openEditor(sub)}
              className="rounded-lg p-1.5 text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] group-hover:opacity-100 focus:opacity-100"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}

          <div className="relative" data-subagent-popover>
            <button
              type="button"
              title={t("subagentMoreActions")}
              onClick={() => {
                setModelPickerId(null);
                setThoughtPickerId(null);
                setFormModelOpen(false);
                setMenuId((prev) => (prev === sub.id ? null : sub.id));
              }}
              className={`rounded-lg p-1.5 text-[var(--text-muted)] transition-opacity hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${
                menuId === sub.id
                  ? "opacity-100"
                  : "opacity-0 group-hover:opacity-100 focus:opacity-100"
              }`}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
            {menuId === sub.id && (
              <div
                role="menu"
                className="absolute right-0 top-full z-40 mt-1 w-40 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuId(null);
                    setModelPickerId(null);
                    setFormModelOpen(false);
                    setEditing(null);
                    setViewingId(sub.id);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>{t("subagentInspect")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={Boolean(duplicatingIds[sub.id])}
                  onClick={() => void handleDuplicate(sub)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{t("subagentDuplicateAction")}</span>
                </button>
                {!isReadonly && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={Boolean(deletingIds[sub.id])}
                    onClick={() => void handleDelete(sub)}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--status-error)] hover:bg-[var(--status-error)]/10 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{t("delete")}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <SubagentSwitch
            checked={sub.enabled}
            disabled={Boolean(togglingIds[sub.id])}
            onChange={(next) => void handleToggle(sub, next)}
            label={sub.name}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {!compact && (
        <div className="flex flex-col gap-3">
          <p className="text-xs text-[var(--text-secondary)]">{t("subagentSectionHint")}</p>
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                {t("subagentAutoDelegateTitle")}
              </div>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                {t("subagentAutoDelegateDesc")}
              </p>
            </div>
            <SubagentSwitch
              checked={autoDelegateSubagents}
              onChange={(next) => {
                void updateConfig({ autoDelegateSubagents: next });
              }}
              label={t("subagentAutoDelegateTitle")}
            />
          </div>
        </div>
      )}

      {/* Search + New Button Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-[220px] max-w-sm flex-1 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5 focus-within:border-[var(--border-strong)]">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("subagentSearchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => openEditor("new")}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-neutral)] px-3.5 py-2 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t("subagentNew")}</span>
        </button>
      </div>

      {/* Read-only Inspector Drawer for Built-in / Markdown Subagents */}
      {viewing && (
        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                {viewing.name}
              </span>
              <span className="font-mono text-xs text-[var(--text-muted)]">
                Task({viewing.slug}) / @agent:{viewing.slug}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setViewingId(null)}
              className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {viewing.description && (
            <p className="mb-2.5 text-xs text-[var(--text-secondary)]">{viewing.description}</p>
          )}
          {viewing.sourcePath && (
            <div className="mb-2 font-mono text-[11px] text-[var(--text-muted)]">
              {viewing.sourcePath}
            </div>
          )}
          <pre className="selectable-content max-h-56 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
            {viewing.systemPrompt}
          </pre>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              disabled={Boolean(duplicatingIds[viewing.id])}
              onClick={() => void handleDuplicate(viewing)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{t("subagentCloneCustomize")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Create / Edit Form */}
      {editing && (
        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              {editing === "new" ? t("subagentNew") : t("subagentEdit")}
            </span>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("subagentName")}</span>
              <input
                type="text"
                value={name}
                onChange={(e) => {
                  const nextName = e.target.value;
                  setName(nextName);
                  if (editing === "new" && !slugManuallyEdited) {
                    setSlug(normalizeSubagentSlug(nextName));
                  }
                }}
                placeholder="Security Auditor"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("subagentSlug")}</span>
              <input
                type="text"
                value={slug}
                onChange={(e) => {
                  setSlugManuallyEdited(true);
                  setSlug(sanitizeSubagentSlugInput(e.target.value));
                }}
                placeholder="security-auditor"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs sm:col-span-2">
              <span className="text-[var(--text-secondary)]">{t("subagentDesc")}</span>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>

            <div className="flex flex-col gap-1.5 text-xs sm:col-span-2">
              <span className="text-[var(--text-secondary)]">{t("subagentToolsLabel")}</span>
              <div className="flex flex-wrap gap-1.5">
                {TOOL_PRESETS.map((toolName) => {
                  const active = tools.includes(toolName);
                  return (
                    <button
                      key={toolName}
                      type="button"
                      onClick={() => toggleToolChip(toolName)}
                      className={`rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                        active
                          ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      {toolName}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="relative flex flex-col gap-1 text-xs" data-subagent-popover>
              <span className="text-[var(--text-secondary)]">{t("subagentModel")}</span>
              <button
                type="button"
                onClick={() => {
                  setMenuId(null);
                  setModelPickerId(null);
                  setFormModelOpen((v) => !v);
                }}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span className="truncate">
                    {model ? (modelNameById.get(model) ?? model) : t("subagentInherit")}
                  </span>
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              </button>
              {formModelOpen && (
                <div
                  role="menu"
                  className="absolute left-0 top-full z-40 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setModel("");
                      setFormModelOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs ${
                      !model
                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{t("subagentInherit")}</span>
                    {!model && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                  {availableModels.length > 0 && (
                    <div className="my-1 h-px bg-[var(--border-subtle)]" />
                  )}
                  {availableModels.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setModel(m.id);
                        setFormModelOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs ${
                        model === m.id
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span className="truncate">{m.name}</span>
                      {model === m.id && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("subagentPerm")}</span>
              <div className="flex flex-wrap gap-1">
                {PERM_OPTIONS.map((opt) => (
                  <button
                    key={opt.value || "inherit"}
                    type="button"
                    onClick={() => setPermissionMode(opt.value)}
                    className={`rounded-md border px-2 py-1 text-[11px] ${
                      permissionMode === opt.value
                        ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {t(opt.labelKey)}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-1 text-xs sm:col-span-2">
              <span className="text-[var(--text-secondary)]">{t("subagentPrompt")}</span>
              <textarea
                rows={5}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
          </div>

          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={saving || !normalizedSlug || !name.trim()}
              onClick={() => void handleSave()}
              className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              {t("save")}
            </button>
          </div>
        </div>
      )}

      {/* Built-in Group */}
      {builtInItems.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">
              {t("subagentGroupBuiltin")}
            </span>
            <span className="rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
              {builtInItems.length}
            </span>
          </div>
          <div className="flex flex-col gap-2.5">{builtInItems.map(renderCard)}</div>
        </section>
      )}

      {/* Global Group (~/.agents/subagents + user custom global subagents) */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-0.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">
              {t("subagentGroupGlobal")}
            </span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              ~/.agents/subagents
            </span>
          </div>
          <span className="rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
            {globalItems.length}
          </span>
        </div>
        {globalItems.length > 0 ? (
          <div className="flex flex-col gap-2.5">{globalItems.map(renderCard)}</div>
        ) : (
          <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] px-4 py-5 text-center text-xs text-[var(--text-muted)]">
            {t("subagentGlobalEmpty")}
          </div>
        )}
      </section>

      {/* Project Group (.agents/subagents) */}
      {projectItems.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between px-0.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                {t("subagentGroupProject")}
              </span>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                .agents/subagents
              </span>
            </div>
            <span className="rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
              {projectItems.length}
            </span>
          </div>
          <div className="flex flex-col gap-2.5">{projectItems.map(renderCard)}</div>
        </section>
      )}
    </div>
  );
}
