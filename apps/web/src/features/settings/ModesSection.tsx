import type { CustomMode, PermissionMode } from "@agy-desktop/shared";
import { Pencil, Plus, Trash2, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

const PERM_OPTIONS: Array<{ value: PermissionMode | null; labelKey: string }> = [
  { value: null, labelKey: "subagentInherit" },
  { value: "ask", labelKey: "permAsk" },
  { value: "accept-edits", labelKey: "permAcceptEdits" },
  { value: "auto", labelKey: "permAuto" },
  { value: "full-access", labelKey: "permFullAccess" },
];

export function ModesSection() {
  const { t } = useTranslation();
  const customModes = useAppStore((s) => s.customModes);
  const refreshCustomModes = useAppStore((s) => s.refreshCustomModes);
  const showToast = useAppStore((s) => s.showToast);

  const [editing, setEditing] = useState<CustomMode | "new" | null>(null);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [maxTurns, setMaxTurns] = useState("12");
  const [maxTokens, setMaxTokens] = useState("250000");
  const [permissionMode, setPermissionMode] = useState<PermissionMode | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void refreshCustomModes();
  }, [refreshCustomModes]);

  const startNew = () => {
    setEditing("new");
    setSlug("");
    setName("");
    setDescription("");
    setSystemPrompt("");
    setMaxTurns("12");
    setMaxTokens("250000");
    setPermissionMode(null);
  };

  const startEdit = (mode: CustomMode) => {
    setEditing(mode);
    setSlug(mode.slug);
    setName(mode.name);
    setDescription(mode.description);
    setSystemPrompt(mode.systemPrompt);
    setMaxTurns(String(mode.defaultMaxTurns));
    setMaxTokens(String(mode.defaultMaxTokens));
    setPermissionMode(mode.permissionMode);
  };

  const handleSave = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const effectiveSlug = (slug.trim() || name.trim()).toLowerCase();
      const turnsNum = Math.max(1, Number.parseInt(maxTurns, 10) || 12);
      const tokensNum = Math.max(1000, Number.parseInt(maxTokens, 10) || 250000);
      if (editing === "new") {
        await window.agyDesktop.modes.create({
          slug: effectiveSlug,
          name: name.trim(),
          description: description.trim(),
          systemPrompt,
          defaultMaxTurns: turnsNum,
          defaultMaxTokens: tokensNum,
          permissionMode,
        });
      } else if (editing) {
        await window.agyDesktop.modes.update({
          id: editing.id,
          slug: effectiveSlug,
          name: name.trim(),
          description: description.trim(),
          systemPrompt,
          defaultMaxTurns: turnsNum,
          defaultMaxTokens: tokensNum,
          permissionMode,
        });
      }
      await refreshCustomModes();
      setEditing(null);
      showToast(t("modesSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await window.agyDesktop.modes.delete(id);
      await refreshCustomModes();
      if (editing !== "new" && editing?.id === id) setEditing(null);
      showToast(t("modesDeleted"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">{t("modesTitle")}</h3>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{t("modesSubtitle")}</p>
        </div>
        <button
          type="button"
          onClick={startNew}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t("modesNewBtn")}</span>
        </button>
      </div>

      {editing && (
        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
          <div className="mb-3 text-xs font-semibold text-[var(--text-primary)]">
            {editing === "new" ? t("modesNewBtn") : t("modesEditTitle")}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
              <span>{t("modesNameLabel")}</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("modesNamePlaceholder")}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
              <span>{t("modesSlugLabel")}</span>
              <input
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="deep-audit"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <label className="col-span-2 flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
              <span>{t("modesDescLabel")}</span>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <label className="col-span-2 flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
              <span>{t("modesPromptLabel")}</span>
              <textarea
                rows={4}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
              <span>{t("modesMaxTurnsLabel")}</span>
              <input
                type="number"
                min={1}
                max={200}
                value={maxTurns}
                onChange={(e) => setMaxTurns(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
              <span>{t("modesMaxTokensLabel")}</span>
              <input
                type="number"
                min={1000}
                max={10000000}
                step={10000}
                value={maxTokens}
                onChange={(e) => setMaxTokens(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
            <div className="col-span-2 flex flex-col gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <span>{t("subagentPerm")}</span>
              <div className="flex flex-wrap gap-1.5">
                {PERM_OPTIONS.map((opt) => (
                  <button
                    key={opt.value ?? "inherit"}
                    type="button"
                    onClick={() => setPermissionMode(opt.value)}
                    className={`rounded-lg border px-2.5 py-1 text-xs ${
                      permissionMode === opt.value
                        ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    {t(opt.labelKey)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={saving || !name.trim()}
              onClick={() => void handleSave()}
              className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              {t("save")}
            </button>
          </div>
        </div>
      )}

      {customModes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-muted)]">
          {t("modesEmpty")}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {customModes.map((mode) => (
            <div
              key={mode.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Zap className="h-3.5 w-3.5 text-[var(--status-running)]" />
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {mode.name}
                  </span>
                  <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                    {mode.slug}
                  </span>
                  <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                    {t("modesBudgetSummary", {
                      turns: mode.defaultMaxTurns,
                      tokens: mode.defaultMaxTokens.toLocaleString(),
                    })}
                  </span>
                </div>
                {mode.description && (
                  <p className="mt-1 text-[11.5px] text-[var(--text-secondary)]">
                    {mode.description}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => startEdit(mode)}
                  title={t("edit")}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(mode.id)}
                  title={t("delete")}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
