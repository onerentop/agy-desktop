import type { SkillEntry } from "@agy-desktop/shared";
import { FolderInput, Plus, Save } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

export function SkillsTab({ activeProjectPath }: { activeProjectPath: string | null }) {
  const { t } = useTranslation();
  const skills = useAppStore((s) => s.skills);
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const showToast = useAppStore((s) => s.showToast);

  const [selectedKey, setSelectedKey] = useState<string | null>(skills[0]?.key ?? null);
  const [editorContent, setEditorContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [togglingSkillKey, setTogglingSkillKey] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [newScope, setNewScope] = useState<"global" | "project">(
    activeProjectPath ? "project" : "global",
  );
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newBody, setNewBody] = useState("");

  const selectedSkill: SkillEntry | null =
    skills.find((s) => s.key === selectedKey) ?? skills[0] ?? null;

  const loadedSkillKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const nextKey = selectedSkill?.key ?? null;
    if (nextKey === loadedSkillKeyRef.current) return;
    loadedSkillKeyRef.current = nextKey;
    setEditorContent(selectedSkill?.content ?? "");
    setDirty(false);
  }, [selectedSkill]);

  const handleSaveSkill = async () => {
    if (!selectedSkill) return;
    try {
      await window.agyDesktop.skills.save({
        scope: selectedSkill.scope,
        projectPath: activeProjectPath,
        filePath: selectedSkill.filePath,
        relPath: selectedSkill.relPath,
        content: editorContent,
      });
      await refreshExtensions();
      setDirty(false);
      showToast(t("skillSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleCreateSkill = async () => {
    if (!newName.trim()) return;
    try {
      const created = await window.agyDesktop.skills.create({
        scope: newScope,
        projectPath: activeProjectPath,
        name: newName.trim(),
        description: newDesc.trim(),
        body: newBody,
      });
      setCreating(false);
      setNewName("");
      setNewDesc("");
      setNewBody("");
      await refreshExtensions();
      setSelectedKey(created.key);
      showToast(t("skillCreated", { name: created.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleImport = async (scope: "global" | "project") => {
    try {
      const imported = await window.agyDesktop.skills.importFolder(scope, activeProjectPath);
      if (!imported) return;
      await refreshExtensions();
      setSelectedKey(imported.key);
      showToast(t("skillImported", { name: imported.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-[var(--text-secondary)]">
          {skills.length} {t("extTabSkills")}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleImport(activeProjectPath ? "project" : "global")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <FolderInput className="h-3.5 w-3.5" />
            <span>{t("skillImport")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setNewScope(activeProjectPath ? "project" : "global");
              setCreating((c) => !c);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("skillNew")}</span>
          </button>
        </div>
      </div>

      {creating && (
        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("skillName")}</span>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="code-review"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("skillDesc")}</span>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Structured code review checklist"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
            <div className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("mcpScope")}</span>
              <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                {(["project", "global"] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    disabled={sc === "project" && !activeProjectPath}
                    onClick={() => setNewScope(sc)}
                    className={`flex-1 rounded-md py-1 text-xs disabled:opacity-40 ${
                      newScope === sc
                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    {sc === "project" ? t("scopeProject") : t("scopeGlobal")}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <label className="mt-3 flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("skillBody")}</span>
            <textarea
              rows={5}
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={!newName.trim()}
              onClick={() => void handleCreateSkill()}
              className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
            >
              {t("create")}
            </button>
          </div>
        </div>
      )}

      {skills.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
          {t("skillEmpty")}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="flex max-h-[520px] flex-col gap-1.5 overflow-y-auto lg:col-span-5">
            {skills.map((skill) => {
              const isSelected = selectedSkill?.key === skill.key;
              return (
                <div
                  key={skill.key}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors ${
                    isSelected
                      ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                      : "border-[var(--border-subtle)] bg-[var(--ds-tile)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedKey(skill.key)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-mono text-xs font-semibold text-[var(--text-primary)]">
                        /skill:{skill.name}
                      </span>
                      <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                        {skill.scope === "project" ? t("scopeProject") : t("scopeGlobal")}
                      </span>
                    </div>
                    {skill.description && (
                      <div className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                        {skill.description}
                      </div>
                    )}
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={skill.enabled}
                    aria-label={skill.name}
                    disabled={togglingSkillKey !== null}
                    onClick={async () => {
                      if (togglingSkillKey) return;
                      setTogglingSkillKey(skill.key);
                      try {
                        await window.agyDesktop.skills.toggle(skill.key, !skill.enabled);
                        await refreshExtensions();
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : String(err), "error");
                      } finally {
                        setTogglingSkillKey(null);
                      }
                    }}
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                      skill.enabled ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
                        skill.enabled
                          ? "translate-x-4 bg-[var(--accent-contrast)]"
                          : "translate-x-0 bg-[var(--bg-surface)]"
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>

          {selectedSkill && (
            <div className="flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4 lg:col-span-7">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    {selectedSkill.name}
                  </div>
                  <div className="selectable-content truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                    {selectedSkill.filePath}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!dirty}
                  onClick={() => void handleSaveSkill()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{t("skillSaveFile")}</span>
                </button>
              </div>
              <textarea
                rows={18}
                value={editorContent}
                onChange={(e) => {
                  setEditorContent(e.target.value);
                  setDirty(true);
                }}
                className="selectable-content min-h-[360px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
