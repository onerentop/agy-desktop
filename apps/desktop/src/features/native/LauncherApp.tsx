import type {
  InstalledPlugin,
  LauncherAction,
  LocalAppInfo,
  Project,
  Session,
  TranscriptSearchHit,
} from "@agy-desktop/shared";
import type { LucideIcon } from "lucide-react";
import {
  AppWindow,
  CalendarClock,
  FolderGit2,
  FolderPlus,
  MessageSquare,
  PanelRight,
  Plus,
  Puzzle,
  Search,
  Settings,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { i18n } from "../../lib/i18n.ts";

interface LauncherItem {
  id: string;
  group: string;
  label: string;
  sublabel?: string;
  icon: LucideIcon;
  action: LauncherAction;
}

export function LauncherApp() {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
  const [localApps, setLocalApps] = useState<LocalAppInfo[]>([]);
  const [ftsHits, setFtsHits] = useState<TranscriptSearchHit[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const [cfg, projs, sess, plugs, apps] = await Promise.all([
        window.agyDesktop.config.get().catch(() => null),
        window.agyDesktop.projects.list(false).catch(() => []),
        window.agyDesktop.sessions.list(undefined, false).catch(() => []),
        window.agyDesktop.plugins.list().catch(() => []),
        window.agyDesktop.localApps.list().catch(() => []),
      ]);
      if (!active) return;
      if (cfg) {
        const isDark =
          cfg.theme === "dark" ||
          (cfg.theme === "system" &&
            (window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true));
        document.documentElement.classList.toggle("dark", isDark);
        document.documentElement.dataset.theme = isDark ? "dark" : "light";
        void i18n.changeLanguage(cfg.locale);
      }
      setProjects(projs);
      setSessions(sess.filter((s) => !s.isScheduled && !s.parentSessionId));
      setPlugins(plugs.filter((p) => p.enabled));
      setLocalApps(apps);
    };
    void load();
    const onFocus = () => {
      setQuery("");
      setActiveIndex(0);
      void load();
      window.setTimeout(() => inputRef.current?.focus(), 10);
    };
    window.addEventListener("focus", onFocus);
    const onGlobalKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        void window.agyDesktop.native.launcherHide();
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown, true);
    window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onGlobalKeyDown, true);
    };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setFtsHits([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void window.agyDesktop.search
        .transcripts(trimmed, null, 8)
        .then((hits) => {
          if (active) setFtsHits(hits);
        })
        .catch(() => {
          if (active) setFtsHits([]);
        });
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const items = useMemo<LauncherItem[]>(() => {
    const q = query.trim().toLowerCase();
    const rawCommands: LauncherItem[] = [
      {
        id: "cmd-new",
        group: t("paletteCommands"),
        label: t("cmdNewSession"),
        icon: Plus,
        action: { kind: "new_session", projectId: null },
      },
      {
        id: "cmd-open-proj",
        group: t("paletteCommands"),
        label: t("cmdOpenProject"),
        icon: FolderPlus,
        action: { kind: "open_project_dialog" },
      },
      {
        id: "cmd-projects-workbench",
        group: t("paletteCommands"),
        label: t("projectsWorkbenchTitle"),
        icon: FolderGit2,
        action: { kind: "open_projects" },
      },
      {
        id: "cmd-ext",
        group: t("paletteCommands"),
        label: t("extensions"),
        icon: Puzzle,
        action: { kind: "open_extensions" },
      },
      {
        id: "cmd-sched",
        group: t("paletteCommands"),
        label: t("scheduledTitle"),
        icon: CalendarClock,
        action: { kind: "open_scheduled" },
      },
      {
        id: "cmd-wp",
        group: t("paletteCommands"),
        label: t("cmdToggleWorkPanel"),
        icon: PanelRight,
        action: { kind: "toggle_work_panel" },
      },
      {
        id: "cmd-settings",
        group: t("paletteCommands"),
        label: t("cmdOpenSettings"),
        icon: Settings,
        action: { kind: "open_settings" },
      },
    ];
    const commands = rawCommands.filter((c) => !q || c.label.toLowerCase().includes(q));

    const pluginViews: LauncherItem[] = plugins
      .flatMap((p) =>
        p.resolvedViews.map((v) => ({
          id: `pv-${p.manifest.id}-${v.id}`,
          group: t("palettePluginCommands"),
          label: v.title,
          sublabel: p.manifest.name,
          icon: Puzzle,
          action: { kind: "open_plugin_view" as const, viewId: `${p.manifest.id}:${v.id}` },
        })),
      )
      .filter(
        (v) =>
          !q ||
          v.label.toLowerCase().includes(q) ||
          (v.sublabel?.toLowerCase().includes(q) ?? false),
      );

    const projItems: LauncherItem[] = projects
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.rootPath.toLowerCase().includes(q))
      .slice(0, 6)
      .map((p) => ({
        id: `proj-${p.id}`,
        group: t("paletteProjects"),
        label: p.name,
        sublabel: p.rootPath,
        icon: FolderGit2,
        action: { kind: "new_session", projectId: p.id },
      }));

    const sessItems: LauncherItem[] = sessions
      .filter((s) => !q || s.title.toLowerCase().includes(q))
      .slice(0, 8)
      .map((s) => ({
        id: `sess-${s.id}`,
        group: t("paletteSessions"),
        label: s.title,
        icon: MessageSquare,
        action: { kind: "open_session", sessionId: s.id },
      }));

    const msgItems: LauncherItem[] = ftsHits.map((h) => ({
      id: `fts-${h.blockId}`,
      group: t("paletteMessages"),
      label: h.snippet.replace(/[«»]/g, ""),
      sublabel: `${h.sessionTitle}${h.projectName ? ` · ${h.projectName}` : ""}`,
      icon: Sparkles,
      action: { kind: "open_session", sessionId: h.sessionId, blockId: h.blockId },
    }));

    const localAppItems: LauncherItem[] = localApps
      .filter(
        (app) =>
          !q ||
          app.name.toLowerCase().includes(q) ||
          app.category.toLowerCase().includes(q) ||
          app.id.toLowerCase().includes(q),
      )
      .slice(0, 8)
      .map((app) => ({
        id: `app-${app.id}`,
        group: t("launcherLocalAppsGroup"),
        label: app.name,
        sublabel: app.category,
        icon: AppWindow,
        action: { kind: "launch_local_app", appId: app.id },
      }));

    return [...commands, ...pluginViews, ...localAppItems, ...projItems, ...sessItems, ...msgItems];
  }, [query, projects, sessions, plugins, localApps, ftsHits, t]);

  const execute = (item: LauncherItem | undefined) => {
    if (!item) return;
    void window.agyDesktop.native.launcherExecute(item.action);
  };

  return (
    <div
      role="dialog"
      aria-label={t("launcherTitle")}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          void window.agyDesktop.native.launcherHide();
          return;
        }
        if (items.length === 0) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setActiveIndex((i) => (i + 1) % items.length);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setActiveIndex((i) => (i - 1 + items.length) % items.length);
        } else if (e.key === "Enter") {
          e.preventDefault();
          execute(items[activeIndex]);
        }
      }}
      className="flex h-screen w-screen flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
    >
      <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
        <Search className="h-4 w-4 text-[var(--status-running)]" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          placeholder={t("launcherPlaceholder")}
          className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
        />
        <kbd className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
          ESC
        </kbd>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {items.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">{t("noResults")}</div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {items.map((item, idx) => {
              const Icon = item.icon;
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => execute(item)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs ${
                    selected
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                    <span className="truncate font-medium">{item.label}</span>
                    {item.sublabel && (
                      <span className="truncate text-[11px] text-[var(--text-muted)]">
                        {item.sublabel}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                    {item.group}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3.5 py-1.5 text-[10.5px] text-[var(--text-muted)]">
        <span>{t("launcherTitle")}</span>
        <span>{t("launcherHint")}</span>
      </div>
    </div>
  );
}
