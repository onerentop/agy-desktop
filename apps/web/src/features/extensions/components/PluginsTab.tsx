import type { PluginCatalogEntry } from "@agy-desktop/shared";
import {
  Archive,
  CheckCircle2,
  Download,
  FolderInput,
  Info,
  Puzzle,
  Sparkles,
  Star,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { PluginDetailDrawer, type PluginDetailTarget } from "./PluginDetailDrawer.tsx";

export function PluginsTab() {
  const { t } = useTranslation();
  const plugins = useAppStore((s) => s.plugins);
  const pluginCatalog = useAppStore((s) => s.pluginCatalog);
  const pluginReviewsById = useAppStore((s) => s.pluginReviewsById);
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const closeExtensions = useAppStore((s) => s.closeExtensions);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const toggleFloatingWidget = useAppStore((s) => s.toggleFloatingWidget);
  const showToast = useAppStore((s) => s.showToast);

  const [subTab, setSubTab] = useState<"installed" | "catalog">("installed");
  const [busy, setBusy] = useState(false);
  const [detailTarget, setDetailTarget] = useState<PluginDetailTarget | null>(null);
  const [ratingDraft, setRatingDraft] = useState(0);
  const [notesDraft, setNotesDraft] = useState("");
  const [savingReview, setSavingReview] = useState(false);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);

  const installedIds = useMemo(() => new Set(plugins.map((p) => p.manifest.id)), [plugins]);

  const openDetail = (target: PluginDetailTarget) => {
    const existing = pluginReviewsById[target.pluginId];
    setDetailTarget(target);
    setRatingDraft(existing?.rating ?? 0);
    setNotesDraft(existing?.notes ?? "");
  };

  const handleCreateSample = async () => {
    setBusy(true);
    try {
      await window.agyDesktop.plugins.createSample();
      await refreshExtensions();
      showToast(t("pluginSampleCreated"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    setBusy(true);
    try {
      const loaded = await window.agyDesktop.plugins.importFolder();
      if (!loaded) return;
      await refreshExtensions();
      showToast(t("pluginImported", { name: loaded.manifest.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleImportArchive = async () => {
    setBusy(true);
    try {
      const loaded = await window.agyDesktop.plugins.importArchive();
      if (!loaded) return;
      await refreshExtensions();
      showToast(t("pluginImported", { name: loaded.manifest.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleInstallCatalog = async (entry: PluginCatalogEntry) => {
    setBusy(true);
    try {
      const installed = await window.agyDesktop.plugins.installCatalog(entry.id);
      await refreshExtensions();
      showToast(t("pluginCatalogInstallSuccess", { name: installed.manifest.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveReview = async () => {
    if (!detailTarget) return;
    setSavingReview(true);
    try {
      await window.agyDesktop.plugins.upsertReview({
        pluginId: detailTarget.pluginId,
        rating: ratingDraft,
        notes: notesDraft,
      });
      await refreshExtensions();
      showToast(t("pluginReviewSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingReview(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSubTab("installed")}
            className={`rounded-md px-2.5 py-1 ${
              subTab === "installed"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {t("pluginSubTabInstalled", { count: plugins.length })}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("catalog")}
            className={`rounded-md px-2.5 py-1 ${
              subTab === "catalog"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {t("pluginSubTabCatalog", { count: pluginCatalog.length })}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleImportArchive()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
          >
            <Archive className="h-3.5 w-3.5" />
            <span>{t("pluginImportArchive")}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleImport()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
          >
            <FolderInput className="h-3.5 w-3.5" />
            <span>{t("pluginImport")}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCreateSample()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{t("pluginCreateSample")}</span>
          </button>
        </div>
      </div>

      {subTab === "installed" ? (
        plugins.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
            {t("pluginEmpty")}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {plugins.map((plugin) => {
              const c = plugin.manifest.contributes;
              const review = pluginReviewsById[plugin.manifest.id];
              return (
                <div
                  key={plugin.manifest.id}
                  className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Puzzle className="h-4 w-4 text-[var(--text-secondary)]" />
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {plugin.manifest.name}
                        </span>
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                          v{plugin.manifest.version}
                        </span>
                        <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                          {plugin.manifest.id}
                        </span>
                        {review && review.rating > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-warning)]">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            <span>{review.rating}/5</span>
                          </span>
                        )}
                      </div>
                      {plugin.manifest.description && (
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          {plugin.manifest.description}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          openDetail({
                            pluginId: plugin.manifest.id,
                            name: plugin.manifest.name,
                            version: plugin.manifest.version,
                            description: plugin.manifest.description,
                            permissions: plugin.manifest.permissions,
                            installed: plugin,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                      >
                        <Info className="h-3 w-3" />
                        <span>{t("pluginDetailsBtn")}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy || busyPluginId !== null}
                        onClick={async () => {
                          if (busyPluginId) return;
                          setBusyPluginId(`uninstall:${plugin.manifest.id}`);
                          try {
                            await window.agyDesktop.plugins.uninstall(plugin.manifest.id);
                            await refreshExtensions();
                            showToast(t("pluginUninstalled"), "info");
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : String(err), "error");
                          } finally {
                            setBusyPluginId(null);
                          }
                        }}
                        className="rounded-lg border border-[var(--status-error)]/30 px-2.5 py-1 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10 disabled:opacity-40"
                      >
                        {t("uninstall")}
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={plugin.enabled}
                        aria-label={plugin.manifest.name}
                        disabled={busy || busyPluginId !== null}
                        onClick={async () => {
                          if (busyPluginId) return;
                          setBusyPluginId(`toggle:${plugin.manifest.id}`);
                          try {
                            await window.agyDesktop.plugins.toggle(
                              plugin.manifest.id,
                              !plugin.enabled,
                            );
                            await refreshExtensions();
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : String(err), "error");
                          } finally {
                            setBusyPluginId(null);
                          }
                        }}
                        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                          plugin.enabled
                            ? "bg-[var(--accent-neutral)]"
                            : "bg-[var(--border-strong)]"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
                            plugin.enabled
                              ? "translate-x-4 bg-[var(--accent-contrast)]"
                              : "translate-x-0 bg-[var(--bg-surface)]"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Contribution badges */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {c.commands.length > 0 && (
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                        {t("pluginContribCommands")}: {c.commands.length}
                      </span>
                    )}
                    {c.workPanelViews.length > 0 && (
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                        {t("pluginContribViews")}: {c.workPanelViews.length}
                      </span>
                    )}
                    {c.themes.length > 0 && (
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                        {t("pluginContribThemes")}: {c.themes.length}
                      </span>
                    )}
                    {c.mcpServers.length > 0 && (
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                        {t("pluginContribMcp")}: {c.mcpServers.length}
                      </span>
                    )}
                    {c.floatingWidgets.length > 0 && (
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                        {t("pluginContribWidgets")}: {c.floatingWidgets.length}
                      </span>
                    )}
                  </div>

                  {/* Quick interactive launch actions when enabled */}
                  {plugin.enabled &&
                    (plugin.resolvedViews.length > 0 || plugin.resolvedWidgets.length > 0) && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2">
                        {plugin.resolvedViews.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => {
                              closeExtensions();
                              setWorkPanelOpen(true, `plugin:${v.id}`);
                            }}
                            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            {t("pluginOpenView")}: {v.title}
                          </button>
                        ))}
                        {plugin.resolvedWidgets.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => toggleFloatingWidget(w.id)}
                            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            {t("pluginToggleWidget")}: {w.title}
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* Built-in Offline Plugin Catalog (B7-PLUG-1) */
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {pluginCatalog.map((entry) => {
            const isInstalled = installedIds.has(entry.id);
            const review = pluginReviewsById[entry.id];
            return (
              <div
                key={entry.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Puzzle className="h-4 w-4 text-[var(--text-secondary)]" />
                      <span className="text-sm font-semibold text-[var(--text-primary)]">
                        {entry.name}
                      </span>
                      <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        v{entry.version}
                      </span>
                    </div>
                    <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-muted)]">
                      {entry.category}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)]">{entry.description}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {entry.highlights.map((hl) => (
                      <span
                        key={hl}
                        className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]"
                      >
                        {hl}
                      </span>
                    ))}
                    {review && review.rating > 0 && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-warning)]">
                        <Star className="h-2.5 w-2.5 fill-current" />
                        <span>{review.rating}/5</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      openDetail({
                        pluginId: entry.id,
                        name: entry.name,
                        version: entry.version,
                        description: entry.description,
                        permissions: entry.permissions,
                        catalog: entry,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    <Info className="h-3 w-3" />
                    <span>{t("pluginDetailsBtn")}</span>
                  </button>

                  {isInstalled ? (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--status-success)]/15 px-2.5 py-1 text-[11px] font-medium text-[var(--status-success)]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{t("pluginCatalogInstalled")}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleInstallCatalog(entry)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{t("pluginCatalogInstall")}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Plugin Detail & Local Rating/Notes Drawer (B7-PLUG-1) */}
      <PluginDetailDrawer
        detailTarget={detailTarget}
        ratingDraft={ratingDraft}
        notesDraft={notesDraft}
        savingReview={savingReview}
        onRatingChange={setRatingDraft}
        onNotesChange={setNotesDraft}
        onClose={() => setDetailTarget(null)}
        onSaveReview={() => void handleSaveReview()}
      />
    </div>
  );
}
