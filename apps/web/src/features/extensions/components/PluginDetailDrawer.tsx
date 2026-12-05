import type { InstalledPlugin, PluginCatalogEntry } from "@agy-desktop/shared";
import { Puzzle, Save, Star, X } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../../hooks/useFocusTrap.ts";

export interface PluginDetailTarget {
  pluginId: string;
  name: string;
  version: string;
  description: string;
  permissions: string[];
  installed?: InstalledPlugin;
  catalog?: PluginCatalogEntry;
}

interface PluginDetailDrawerProps {
  detailTarget: PluginDetailTarget | null;
  ratingDraft: number;
  notesDraft: string;
  savingReview: boolean;
  onRatingChange: (next: number) => void;
  onNotesChange: (next: string) => void;
  onClose: () => void;
  onSaveReview: () => void;
}

export function PluginDetailDrawer({
  detailTarget,
  ratingDraft,
  notesDraft,
  savingReview,
  onRatingChange,
  onNotesChange,
  onClose,
  onSaveReview,
}: PluginDetailDrawerProps) {
  const { t } = useTranslation();
  const detailDrawerRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(detailDrawerRef, {
    active: Boolean(detailTarget),
    onEscape: onClose,
  });

  if (!detailTarget) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("pluginDetailsTitle")}
      className="fixed inset-0 z-50 flex justify-end"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[1px]"
      />
      <div
        ref={detailDrawerRef}
        tabIndex={-1}
        className="relative z-10 flex h-full w-full max-w-[440px] flex-col border-l border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)] outline-none"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <Puzzle className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {detailTarget.name}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-[var(--ds-tile)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">
              v{detailTarget.version}
            </span>
            <span className="selectable-content font-mono text-[11px] text-[var(--text-muted)]">
              {detailTarget.pluginId}
            </span>
          </div>

          {detailTarget.description && (
            <p className="leading-relaxed text-[var(--text-secondary)]">
              {detailTarget.description}
            </p>
          )}

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3">
            <div className="mb-1.5 text-[11px] font-medium text-[var(--text-primary)]">
              {t("pluginPermissions")}
            </div>
            {detailTarget.permissions.length === 0 ? (
              <div className="text-[11px] text-[var(--text-muted)]">{t("pluginNoPermissions")}</div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {detailTarget.permissions.map((perm) => (
                  <span
                    key={perm}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]"
                  >
                    {perm}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Contributions Breakdown (B7-PLUG-1) */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3">
            <div className="mb-2 text-[11px] font-medium text-[var(--text-primary)]">
              {t("pluginContribsTitle")}
            </div>
            {detailTarget.installed ? (
              (() => {
                const c = detailTarget.installed.manifest.contributes;
                const groups: Array<{ label: string; items: string[] }> = [
                  {
                    label: t("pluginContribCommands"),
                    items: c.commands.map((cmd) => cmd.title),
                  },
                  {
                    label: t("pluginContribViews"),
                    items: c.workPanelViews.map((v) => v.title),
                  },
                  {
                    label: t("pluginContribThemes"),
                    items: c.themes.map((th) => th.name),
                  },
                  {
                    label: t("pluginContribMcp"),
                    items: c.mcpServers.map((m) => m.name),
                  },
                  {
                    label: t("pluginContribWidgets"),
                    items: c.floatingWidgets.map((w) => w.title),
                  },
                ].filter((g) => g.items.length > 0);
                if (groups.length === 0) {
                  return (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {t("pluginNoContribs")}
                    </div>
                  );
                }
                return (
                  <div className="flex flex-col gap-2">
                    {groups.map((group) => (
                      <div key={group.label}>
                        <div className="mb-1 text-[10.5px] font-medium text-[var(--text-secondary)]">
                          {group.label} ({group.items.length})
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {group.items.map((item) => (
                            <span
                              key={`${group.label}:${item}`}
                              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-primary)]"
                            >
                              {item}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()
            ) : detailTarget.catalog ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                  <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-muted)]">
                    {detailTarget.catalog.category}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {detailTarget.catalog.highlights.map((hl) => (
                    <span
                      key={hl}
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-primary)]"
                    >
                      {hl}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-[var(--text-muted)]">{t("pluginNoContribs")}</div>
            )}
          </div>

          {/* Local 1-5 Star Rating */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
            <div className="mb-2 text-[11px] font-medium text-[var(--text-primary)]">
              {t("pluginRatingLabel")}
            </div>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3, 4, 5].map((star) => {
                const active = star <= ratingDraft;
                return (
                  <button
                    key={star}
                    type="button"
                    aria-label={`${star} / 5`}
                    onClick={() => onRatingChange(ratingDraft === star ? 0 : star)}
                    className={`rounded-md p-1 transition-colors ${
                      active
                        ? "text-[var(--status-warning)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                    }`}
                  >
                    <Star className={`h-5 w-5 ${active ? "fill-current" : ""}`} />
                  </button>
                );
              })}
              {ratingDraft > 0 && (
                <span className="ml-2 font-mono text-xs text-[var(--text-secondary)]">
                  {ratingDraft} / 5
                </span>
              )}
            </div>
          </div>

          {/* Personal Notes */}
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-[var(--text-primary)]">
              {t("pluginNotesLabel")}
            </span>
            <textarea
              rows={6}
              value={notesDraft}
              onChange={(e) => onNotesChange(e.target.value)}
              placeholder={t("pluginNotesPlaceholder")}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {t("close")}
          </button>
          <button
            type="button"
            disabled={savingReview}
            onClick={onSaveReview}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{t("save")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
