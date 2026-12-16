import {
  buildPinnedMemoryDraftFromL2,
  normalizePinnedMemoryText,
  type ProjectMemory,
  type ProjectMemoryCategory,
} from "@agy-desktop/shared";
import {
  Brain,
  GitCompareArrows,
  History,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { ProjectHindsightPanel } from "./ProjectHindsightPanel.tsx";

const CATEGORY_OPTIONS: ReadonlyArray<{
  value: ProjectMemoryCategory;
  zh: string;
  en: string;
}> = [
  { value: "convention", zh: "编码规范", en: "Convention" },
  { value: "architecture", zh: "架构边界", en: "Architecture" },
  { value: "pitfall", zh: "踩坑配方", en: "Pitfall" },
  { value: "status", zh: "演进状态", en: "Status" },
];

export function ProjectMemoryModal() {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");
  const projectId = useAppStore((s) => s.memoryModalProjectId);
  const allProjects = useAppStore((s) => s.allProjects);
  const openMemoryModal = useAppStore((s) => s.openMemoryModal);
  const showToast = useAppStore((s) => s.showToast);

  const [memories, setMemories] = useState<ProjectMemory[]>([]);
  const [memoryTab, setMemoryTab] = useState<"local" | "hindsight">("local");
  const [showInvalidated, setShowInvalidated] = useState(false);
  const [dreaming, setDreaming] = useState(false);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<
    | { mode: "new" }
    | { mode: "edit"; target: ProjectMemory }
    | { mode: "supersede"; target: ProjectMemory }
    | null
  >(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [category, setCategory] = useState<ProjectMemoryCategory>("convention");
  const userSwitchedTabRef = useRef(false);

  const project = projectId ? (allProjects.find((p) => p.id === projectId) ?? null) : null;
  const projectLtmEnabled = Boolean(project?.longTermMemoryEnabled);

  const load = useCallback(async (): Promise<ProjectMemory[]> => {
    if (!projectId) return [];
    const list = await window.agyDesktop.memories.list(projectId, true).catch(() => []);
    setMemories(list);
    return list;
  }, [projectId]);

  const activeMemories = useMemo(() => memories.filter((m) => !m.invalidatedAt), [memories]);
  const invalidatedCount = memories.length - activeMemories.length;

  const pinnedLocalContents = useMemo(
    () => new Set(activeMemories.map((m) => normalizePinnedMemoryText(m.content))),
    [activeMemories],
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
    setShowInvalidated(false);
    setMemoryTab("local");
    void load().then((list) => {
      if (!active || userSwitchedTabRef.current) return;
      if (list.filter((m) => !m.invalidatedAt).length === 0 && projectLtmEnabled) {
        setMemoryTab("hindsight");
      }
    });
    return () => {
      active = false;
    };
  }, [projectId, projectLtmEnabled, load]);

  if (!projectId) return null;

  const openEditor = (
    next:
      | { mode: "new" }
      | { mode: "edit"; target: ProjectMemory }
      | { mode: "supersede"; target: ProjectMemory },
  ) => {
    setEditing(next);
    if (next.mode === "new") {
      setTitle("");
      setContent("");
      setCategory("convention");
    } else {
      setTitle(next.target.title);
      setContent(next.target.content);
      setCategory(next.target.category ?? "convention");
    }
  };

  const handleSave = async () => {
    if (!title.trim() || !editing) return;
    if (editing.mode === "new") {
      await window.agyDesktop.memories.create({
        projectId,
        title: title.trim(),
        content,
        category,
        enabled: true,
      });
    } else if (editing.mode === "edit") {
      await window.agyDesktop.memories.update({
        id: editing.target.id,
        title: title.trim(),
        content,
        category,
      });
    } else if (editing.mode === "supersede") {
      await window.agyDesktop.memories.supersede({
        oldId: editing.target.id,
        title: title.trim(),
        content,
        category,
        enabled: true,
      });
    }
    setEditing(null);
    await load();
    showToast(
      editing.mode === "supersede"
        ? isZh
          ? "已通过双时序演进替代旧记忆（历史时间窗已保留）"
          : "Superseded previous memory with bi-temporal history"
        : t("memorySaved"),
      "success",
    );
  };

  const handleDreamNow = async () => {
    if (dreaming) return;
    setDreaming(true);
    try {
      const res = await window.agyDesktop.memories.dreamNow(projectId);
      await load();
      showToast(res.summary, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDreaming(false);
    }
  };

  const pool = showInvalidated ? memories : activeMemories;
  const visible = pool.filter((m) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return m.title.toLowerCase().includes(q) || m.content.toLowerCase().includes(q);
  });

  const formatDate = (ms?: number | null) => {
    if (!ms) return "";
    return new Date(ms).toLocaleDateString();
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={dreaming}
              onClick={() => void handleDreamNow()}
              title={
                isZh
                  ? "立即执行睡眠期整理（双时序去重、演进合并、沉淀已验收工单并自动孵化心智模型）"
                  : "Run Sleep-Time Compute consolidation now"
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--status-accent)]" />
              <span>
                {dreaming ? (isZh ? "整理中…" : "Dreaming…") : isZh ? "睡眠整理" : "Dream Now"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => openMemoryModal(null)}
              className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-2">
          <div className="flex items-center gap-1">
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
              {activeMemories.length > 0 && (
                <span className="rounded-full bg-[var(--bg-surface)] px-1.5 py-px font-mono text-[10px] text-[var(--text-secondary)]">
                  {activeMemories.length}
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

          {memoryTab === "local" && invalidatedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowInvalidated((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] transition-colors ${
                showInvalidated
                  ? "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] text-[var(--status-accent)]"
                  : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <History className="h-3 w-3" />
              <span>
                {isZh
                  ? `历史已失效 (${invalidatedCount})`
                  : `Superseded History (${invalidatedCount})`}
              </span>
            </button>
          )}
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
                  onClick={() => openEditor({ mode: "new" })}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t("memoryNew")}</span>
                </button>
              </div>

              {editing && (
                <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
                  {editing.mode === "supersede" && (
                    <div className="mb-2.5 rounded-lg border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-3 py-1.5 text-[11px] text-[var(--status-accent)]">
                      {isZh
                        ? `正在双时序演进替代「${editing.target.title}」：保存后旧版本将自动打上失效时间戳并归入历史时间线，不再混入新会话上下文。`
                        : `Bi-Temporal Supersede for "${editing.target.title}": old version will be archived with an invalidation timestamp.`}
                    </div>
                  )}
                  <div className="flex flex-col gap-3">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <label className="flex flex-col gap-1 text-xs sm:col-span-2">
                        <span className="text-[var(--text-secondary)]">{t("memoryItemTitle")}</span>
                        <input
                          type="text"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-xs">
                        <span className="text-[var(--text-secondary)]">
                          {isZh ? "分类" : "Category"}
                        </span>
                        <select
                          value={category}
                          onChange={(e) => setCategory(e.target.value as ProjectMemoryCategory)}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                        >
                          {CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {isZh ? opt.zh : opt.en}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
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
                        {editing.mode === "supersede"
                          ? isZh
                            ? "保存新版本并归档旧版"
                            : "Supersede"
                          : t("save")}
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
                  {visible.map((mem) => {
                    const isInvalidated = Boolean(mem.invalidatedAt);
                    const catMeta = CATEGORY_OPTIONS.find(
                      (c) => c.value === (mem.category ?? "convention"),
                    );
                    return (
                      <div
                        key={mem.id}
                        className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 ${
                          isInvalidated
                            ? "border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] opacity-65"
                            : mem.enabled
                              ? "border-[var(--border-subtle)] bg-[var(--ds-tile)]"
                              : "border-[var(--border-subtle)] bg-[var(--ds-tile)] opacity-60"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-xs font-semibold text-[var(--text-primary)] ${
                                isInvalidated ? "line-through" : ""
                              }`}
                            >
                              {mem.title}
                            </span>
                            {catMeta && (
                              <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-px text-[10px] text-[var(--text-secondary)]">
                                {isZh ? catMeta.zh : catMeta.en}
                              </span>
                            )}
                            {isInvalidated ? (
                              <span className="rounded-full bg-[var(--status-warning)]/15 px-2 py-px font-mono text-[10px] text-[var(--status-warning)]">
                                {isZh ? "已演进失效" : "Superseded"} ·{" "}
                                {formatDate(mem.validFrom ?? mem.createdAt)} →{" "}
                                {formatDate(mem.invalidatedAt)}
                              </span>
                            ) : (
                              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                {isZh ? "生效自" : "Valid"}{" "}
                                {formatDate(mem.validFrom ?? mem.createdAt)}
                              </span>
                            )}
                          </div>
                          <p className="selectable-content mt-1 whitespace-pre-wrap text-xs text-[var(--text-secondary)]">
                            {mem.content}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {!isInvalidated && (
                            <>
                              <button
                                type="button"
                                title={
                                  isZh
                                    ? "双时序演进替代（写新版本并保留旧版历史生效窗）"
                                    : "Bi-temporal supersede"
                                }
                                onClick={() => openEditor({ mode: "supersede", target: mem })}
                                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-accent)]"
                              >
                                <GitCompareArrows className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                title={t("edit")}
                                onClick={() => openEditor({ mode: "edit", target: mem })}
                                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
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
                          {!isInvalidated && (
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
                                mem.enabled
                                  ? "bg-[var(--accent-neutral)]"
                                  : "bg-[var(--border-strong)]"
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
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
