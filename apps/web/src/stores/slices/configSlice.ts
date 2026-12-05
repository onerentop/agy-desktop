import type { AppConfig, PluginReview, PrismPalette, QuotaStatus } from "@agy-desktop/shared";
import { i18n } from "../../lib/i18n.ts";
import { isRemoteHttpTransportMode } from "../../lib/transport/agyTransport.ts";
import {
  applyDocumentTheme,
  applyFontScale,
  applyPrismAppearance,
  DEFAULT_CONFIG,
  resolvePrismDark,
} from "./helpers.ts";
import { applyPluginThemeTokens, storeRuntime } from "./runtime.ts";
import type { AppSliceCreator, ConfigSlice } from "./types.ts";

export const createConfigSlice: AppSliceCreator<ConfigSlice> = (set, get) => ({
  initialized: false,
  config: DEFAULT_CONFIG,
  resolvedIsDark: true,
  binaryStatus: null,
  authStatus: null,
  models: [],
  mcpServers: [],
  skills: [],
  subagents: [],
  plugins: [],
  pluginCatalog: [],
  pluginReviewsById: {},
  authProfiles: [],
  quotaStatus: null,
  quotaStatusByBackend: {},
  localApps: [],
  remoteHosts: [],
  computerPolicy: null,

  bootstrap: async () => {
    try {
      const listSeq = ++storeRuntime.sessionsListSeq;
      const [config, authStatus, allProjects, sessions] = await Promise.all([
        window.agyDesktop.config.get(),
        window.agyDesktop.auth.getStatus(),
        window.agyDesktop.projects.list(true),
        window.agyDesktop.sessions.list(undefined, false),
      ]);

      const projects = allProjects.filter((p) => !p.archived);
      const resolvedIsDark = applyDocumentTheme(config.theme, config.prismPalette);
      applyPrismAppearance(config.prismPalette, config.prismEffects);
      applyFontScale(config.fontScale);
      void i18n.changeLanguage(config.locale);

      const firstSession = sessions.find((s) => !s.isScheduled && !s.parentSessionId)?.id ?? null;
      set((s) => ({
        initialized: true,
        config,
        resolvedIsDark,
        authStatus,
        ...(listSeq === storeRuntime.sessionsListSeq
          ? { projects, allProjects, sessions }
          : {
              projects: s.projects,
              allProjects: s.allProjects,
              sessions: s.sessions,
            }),
        models: config.cachedModels,
        backendModels: config.cachedBackendModels ?? {},
        activeSessionId: firstSession,
        navHistory: [{ sessionId: firstSession }],
        navIndex: 0,
        onboardingOpen: !config.onboardingCompleted,
      }));

      if (firstSession) {
        await get().selectSession(firstSession);
      }

      // Load extensions catalog, scheduled tasks, worktree statuses & auth profiles
      await get().refreshExtensions();
      void get().refreshScheduledTasks();
      void get().refreshAllWorktreeStatuses();
      void get().refreshAuthProfiles();
      void get().refreshQuotaStatus();
      void get().refreshNotifications();
      void get().refreshCustomModes();
      if (!isRemoteHttpTransportMode()) {
        void get().refreshLocalApps();
      }
      void get().refreshRemoteHosts();
      void get().refreshComputerPolicy();
      void get().loadBackends();
      void get().refreshReviewQueueCount();

      // Probe binary lazily in background after initial paint
      void window.agyDesktop.auth
        .getBinaryStatus()
        .then((binaryStatus) => {
          set({ binaryStatus });
        })
        .catch((err) => {
          get().showToast(err instanceof Error ? err.message : String(err), "error");
        });
    } catch (err) {
      set({ initialized: true });
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  refreshAuthAndBinary: async () => {
    const [authStatus, binaryStatus] = await Promise.all([
      window.agyDesktop.auth.getStatus(),
      window.agyDesktop.auth.getBinaryStatus(),
    ]);
    set({ authStatus, binaryStatus });
    void get().refreshQuotaStatus();
  },

  refreshExtensions: async () => {
    const state = get();
    const sid = state.activeSessionId;
    const reqSeq = ++storeRuntime.skillsLoadSeq;
    const activeSession = state.sessions.find((s) => s.id === sid) ?? null;
    const activeProject = activeSession?.projectId
      ? (state.allProjects.find((p) => p.id === activeSession.projectId) ?? null)
      : null;
    const effectivePath = activeSession?.worktreePath ?? activeProject?.rootPath ?? null;

    const [mcpServers, skills, subagents, plugins, pluginCatalog, pluginReviews] =
      await Promise.all([
        window.agyDesktop.mcp.list().catch(() => []),
        window.agyDesktop.skills.list(effectivePath).catch(() => []),
        window.agyDesktop.subagents.list(effectivePath).catch(() => []),
        window.agyDesktop.plugins.list().catch(() => []),
        window.agyDesktop.plugins.listCatalog().catch(() => []),
        window.agyDesktop.plugins.listReviews().catch(() => []),
      ]);
    const pluginReviewsById: Record<string, PluginReview> = {};
    for (const r of pluginReviews) pluginReviewsById[r.pluginId] = r;

    const currentThemeId = get().config.activePluginThemeId;
    const themeStillInstalled =
      !currentThemeId ||
      plugins.some(
        (p) =>
          p.enabled &&
          p.manifest.contributes.themes.some(
            (th) => `${p.manifest.id}:${th.id}` === currentThemeId,
          ),
      );
    if (currentThemeId && !themeStillInstalled) {
      applyPluginThemeTokens(plugins, null);
      const resolvedIsDark = applyDocumentTheme(get().config.theme, get().config.prismPalette);
      applyPrismAppearance(get().config.prismPalette, get().config.prismEffects);
      set({ resolvedIsDark });
      void get().updateConfig({ activePluginThemeId: null });
    } else {
      const appearance = applyPluginThemeTokens(plugins, currentThemeId);
      if (appearance) {
        set({ resolvedIsDark: appearance === "dark" });
      }
    }

    // Clean up open floating widgets or work panel tabs from disabled/uninstalled plugins
    const validWidgetIds = new Set<string>();
    const validViewTabs = new Set<string>();
    for (const p of plugins) {
      if (!p.enabled) continue;
      for (const w of p.resolvedWidgets) validWidgetIds.add(w.id);
      for (const v of p.resolvedViews) validViewTabs.add(`plugin:${v.id}`);
    }

    set((s) => {
      const nextWidgets: Record<string, boolean> = {};
      for (const [wid, isOpen] of Object.entries(s.openFloatingWidgets)) {
        if (isOpen && validWidgetIds.has(wid)) nextWidgets[wid] = true;
      }
      const nextWorkPanelTab =
        s.workPanelTab.startsWith("plugin:") && !validViewTabs.has(s.workPanelTab)
          ? ("review" as const)
          : s.workPanelTab;
      const projectScopedFresh = reqSeq === storeRuntime.skillsLoadSeq && s.activeSessionId === sid;
      return {
        mcpServers,
        ...(projectScopedFresh ? { skills, subagents } : {}),
        plugins,
        pluginCatalog,
        pluginReviewsById,
        openFloatingWidgets: nextWidgets,
        workPanelTab: nextWorkPanelTab,
      };
    });
  },

  refreshSkillsForActiveProject: async () => {
    const state = get();
    const sid = state.activeSessionId;
    const reqSeq = ++storeRuntime.skillsLoadSeq;
    const activeSession = state.sessions.find((s) => s.id === sid) ?? null;
    const activeProject = activeSession?.projectId
      ? (state.allProjects.find((p) => p.id === activeSession.projectId) ?? null)
      : null;
    const effectivePath = activeSession?.worktreePath ?? activeProject?.rootPath ?? null;
    const skills = await window.agyDesktop.skills.list(effectivePath).catch(() => []);
    if (reqSeq !== storeRuntime.skillsLoadSeq || get().activeSessionId !== sid) return;
    set({ skills });
  },

  refreshAuthProfiles: async () => {
    const authProfiles = await window.agyDesktop.profiles.list().catch(() => []);
    set({ authProfiles });
  },

  refreshQuotaStatus: async (backendId) => {
    const targetId = backendId?.trim() || "antigravity";
    const status = await window.agyDesktop.auth
      .getQuotaStatus(targetId === "antigravity" ? undefined : { backendId: targetId })
      .catch(() => null);
    if (!status) {
      if (targetId === "antigravity") {
        set({ quotaStatus: null });
      }
      return;
    }
    set((s) => ({
      ...(targetId === "antigravity" ? { quotaStatus: status } : {}),
      quotaStatusByBackend: {
        ...s.quotaStatusByBackend,
        [targetId]: status,
      },
    }));
  },

  applyOfficialQuotaSnapshot: (snapshot, backendId) =>
    set((s) => {
      const targetId = backendId?.trim() || "antigravity";
      const prevScoped =
        s.quotaStatusByBackend[targetId] ?? (targetId === "antigravity" ? s.quotaStatus : null);
      if (!prevScoped) return s;
      const updated: QuotaStatus = {
        ...prevScoped,
        officialQuota: snapshot,
        checkedAt: Date.now(),
      };
      return {
        ...(targetId === "antigravity" ? { quotaStatus: updated } : {}),
        quotaStatusByBackend: {
          ...s.quotaStatusByBackend,
          [targetId]: updated,
        },
      };
    }),

  setActivePluginTheme: async (themeKey) => {
    await get().updateConfig({ activePluginThemeId: themeKey });
    const appearance = applyPluginThemeTokens(get().plugins, themeKey);
    if (appearance) {
      set({ resolvedIsDark: appearance === "dark" });
    } else {
      const resolvedIsDark = applyDocumentTheme(get().config.theme, get().config.prismPalette);
      applyPrismAppearance(get().config.prismPalette, get().config.prismEffects);
      set({ resolvedIsDark });
    }
  },

  setTheme: async (theme) => {
    // Clear any active plugin theme inline token overrides so Light/Dark/System always applies cleanly
    const hadPluginTheme = Boolean(get().config.activePluginThemeId);
    const currentPalette = get().config.prismPalette;
    const isFixedPolarityPrism = resolvePrismDark(currentPalette) !== null;
    const effectivePalette: PrismPalette = isFixedPolarityPrism ? "default" : currentPalette;
    applyPluginThemeTokens([], null);
    const resolvedIsDark = applyDocumentTheme(theme, effectivePalette);
    if (isFixedPolarityPrism) {
      applyPrismAppearance("default", get().config.prismEffects);
    }
    await window.agyDesktop.config.setTheme(theme);
    if (hadPluginTheme || isFixedPolarityPrism) {
      await window.agyDesktop.config
        .update({
          ...(hadPluginTheme ? { activePluginThemeId: null } : {}),
          ...(isFixedPolarityPrism ? { prismPalette: "default" } : {}),
        })
        .catch(() => {});
    }
    set((s) => ({
      config: {
        ...s.config,
        theme,
        activePluginThemeId: null,
        ...(isFixedPolarityPrism ? { prismPalette: "default" } : {}),
      },
      resolvedIsDark,
    }));
  },

  syncSystemTheme: () => {
    const cfg = get().config;
    if (cfg.theme === "system" && resolvePrismDark(cfg.prismPalette) === null) {
      const resolvedIsDark = applyDocumentTheme("system", cfg.prismPalette);
      set({ resolvedIsDark });
    }
  },

  updateConfig: async (patch) => {
    const updated = await window.agyDesktop.config.update(patch);
    const merged: AppConfig = {
      ...get().config,
      ...updated,
      ...(patch.systemPrompt !== undefined && !updated.systemPrompt
        ? { systemPrompt: patch.systemPrompt }
        : {}),
    };
    let resolvedIsDark = get().resolvedIsDark;
    if (patch.prismPalette !== undefined && patch.prismPalette !== "default") {
      applyPluginThemeTokens([], null);
    }
    if (patch.theme !== undefined || patch.prismPalette !== undefined) {
      resolvedIsDark = applyDocumentTheme(merged.theme, merged.prismPalette);
    }
    if (patch.prismPalette !== undefined || patch.prismEffects !== undefined) {
      applyPrismAppearance(merged.prismPalette, merged.prismEffects);
    }
    if (patch.fontScale !== undefined) applyFontScale(merged.fontScale);
    if (patch.locale) void i18n.changeLanguage(patch.locale);
    set({
      config: merged,
      resolvedIsDark,
      models: merged.cachedModels.length > 0 ? merged.cachedModels : get().models,
    });
  },

  refreshRemoteHosts: async () => {
    const remoteHosts = await window.agyDesktop.remoteHosts.list().catch(() => []);
    set({ remoteHosts });
  },

  refreshComputerPolicy: async () => {
    const computerPolicy = await window.agyDesktop.computer.getPolicyState().catch(() => null);
    set({ computerPolicy });
  },

  setComputerPolicy: (computerPolicy) => {
    set({ computerPolicy });
  },

  refreshLocalApps: async (forceRefresh = false) => {
    if (isRemoteHttpTransportMode()) {
      set({ localApps: [] });
      return;
    }
    const localApps = await window.agyDesktop.localApps.list(forceRefresh).catch(() => []);
    set({ localApps });
  },

  recordClipboardEntry: (rawText) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    const capped = trimmed.slice(0, 4000);
    const prev = get().config.clipboardHistory ?? [];
    const next = [capped, ...prev.filter((item) => item !== capped)].slice(0, 15);
    void get().updateConfig({ clipboardHistory: next });
  },
});
