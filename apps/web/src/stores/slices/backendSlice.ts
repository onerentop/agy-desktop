import { type AgentBackendConfig, mergeNormalizedModelCatalog } from "@agy-desktop/shared";
import type { AppSliceCreator, BackendSlice } from "./types.ts";

export const createBackendSlice: AppSliceCreator<BackendSlice> = (set, get) => ({
  backends: [],
  backendModels: {},
  backendAuthFlows: {},

  loadBackends: async () => {
    try {
      const backends = await window.agyDesktop.backends.list();
      set({ backends });
    } catch {
      // Ignore if backend IPC is not available
    }
  },

  probeBackends: async (id) => {
    try {
      const backends = await window.agyDesktop.backends.probe(id);
      set({ backends });
      return true;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
      return false;
    }
  },

  refreshBackendModels: async (backendId) => {
    try {
      const res = await window.agyDesktop.backends.refreshModels(backendId);
      if (backendId === "antigravity") {
        if (res.models.length > 0) {
          set((s) => ({
            models: mergeNormalizedModelCatalog(res.models, s.models),
          }));
        }
      } else if (res.models.length > 0) {
        set((s) => ({
          backendModels: {
            ...s.backendModels,
            [backendId]: mergeNormalizedModelCatalog(res.models, s.backendModels[backendId] ?? []),
          },
        }));
      }
      return { ok: true, count: res.models.length };
    } catch (err) {
      return {
        ok: false,
        count: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  saveBackend: async (cfg) => {
    await window.agyDesktop.backends.save(cfg);
    const [backends, config] = await Promise.all([
      window.agyDesktop.backends.list().catch(() => get().backends),
      window.agyDesktop.config.get().catch(() => get().config),
    ]);
    set({ backends, config });
  },

  removeBackend: async (id) => {
    await window.agyDesktop.backends.remove(id);
    const [backends, config] = await Promise.all([
      window.agyDesktop.backends.list().catch(() => get().backends),
      window.agyDesktop.config.get().catch(() => get().config),
    ]);
    set({
      backends,
      config,
      backendModels: config.cachedBackendModels ?? {},
    });
  },

  setDefaultBackend: async (id) => {
    const config = await window.agyDesktop.backends.setDefault(id);
    set({ config });
    await get().loadBackends();
  },

  installBackendBridge: async (id) => {
    try {
      const res = await window.agyDesktop.backends.installBridge(id);
      if (res.ok) {
        const backends = await window.agyDesktop.backends.list().catch(() => get().backends);
        set({ backends });
      }
      return {
        ok: res.ok,
        installedPath: res.installedPath,
        error: res.error,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  searchAcpRegistry: async (query) => {
    return await window.agyDesktop.backends.searchRegistry(query);
  },

  installAcpRegistryAgent: async (input) => {
    const res = await window.agyDesktop.backends.installRegistryAgent(input);
    if (res.ok) {
      await get().loadBackends();
    }
    return res;
  },

  uninstallAcpRegistryAgent: async (backendId) => {
    const res = await window.agyDesktop.backends.uninstallRegistryAgent(backendId);
    if (res.ok) {
      await get().loadBackends();
    }
    return res;
  },

  startBackendAuth: async (input) => {
    const state = await window.agyDesktop.backends.startAuth(input);
    set((s) => ({
      backendAuthFlows: {
        ...s.backendAuthFlows,
        [input.backendId]: state,
      },
    }));
    return state;
  },

  respondBackendUrlAuth: async (input) => {
    const state = await window.agyDesktop.backends.respondUrlAuth(input);
    set((s) => ({
      backendAuthFlows: {
        ...s.backendAuthFlows,
        [input.backendId]: state,
      },
    }));
    return state;
  },

  submitBackendAuthCode: async (input) => {
    if (typeof window.agyDesktop.backends.submitAuthCode !== "function") {
      throw new Error("当前主进程尚未重载最新代码，请先点击「立即重启应用生效」。");
    }
    const state = await window.agyDesktop.backends.submitAuthCode(input);
    set((s) => ({
      backendAuthFlows: {
        ...s.backendAuthFlows,
        [input.backendId]: state,
      },
    }));
    return state;
  },

  saveBackendAuthCredentials: async (input) => {
    const state = await window.agyDesktop.backends.saveAuthCredentials(input);
    set((s) => ({
      backendAuthFlows: {
        ...s.backendAuthFlows,
        [input.backendId]: state,
      },
    }));
    await get().loadBackends();
    return state;
  },

  verifyBackendAuth: async (backendId) => {
    const state = await window.agyDesktop.backends.verifyAuth(backendId);
    set((s) => ({
      backendAuthFlows: {
        ...s.backendAuthFlows,
        [backendId]: state,
      },
    }));
    await get().loadBackends();
    return state;
  },

  cancelBackendAuth: async (backendId) => {
    await window.agyDesktop.backends.cancelAuth(backendId);
    set((s) => {
      const next = { ...s.backendAuthFlows };
      delete next[backendId];
      return { backendAuthFlows: next };
    });
  },

  logoutBackend: async (backendId) => {
    const res = await window.agyDesktop.backends.logout(backendId);
    await get().loadBackends();
    return res;
  },

  listExternalBackendSessions: async (input) => {
    return await window.agyDesktop.backends.listExternalSessions(input);
  },

  importExternalBackendSession: async ({ openSession, ...input }) => {
    const res = await window.agyDesktop.backends.importExternalSession(input);
    if (res.ok && res.session) {
      await get().refreshProjectsAndSessions();
      if (openSession) {
        await get().selectSession(res.session.id);
      }
    }
    return res;
  },

  deleteExternalBackendSession: async (input) => {
    return await window.agyDesktop.backends.deleteExternalSession(input);
  },

  toggleFavoriteBackendModel: async (backendId, modelId) => {
    const state = get();
    const target = state.backends.find((b) => b.id === backendId);
    const persisted = state.config.agentBackends?.find((b) => b.id === backendId);
    const currentFavs = persisted?.favoriteModels ?? target?.favoriteModels ?? [];
    const exists = currentFavs.includes(modelId);
    const nextFavs = exists
      ? currentFavs.filter((id) => id !== modelId)
      : [...currentFavs, modelId];
    const baseConfig: AgentBackendConfig = persisted ?? {
      id: target?.id ?? backendId,
      kind: target?.kind ?? (backendId === "antigravity" ? "antigravity" : "custom-acp"),
      label: target?.label ?? (backendId === "antigravity" ? "Antigravity (Built-in)" : backendId),
      enabled: target?.enabled ?? true,
      command: target?.command ?? null,
      args: target?.args,
      env: target?.env,
      builtin: target?.builtin ?? backendId === "antigravity",
      configured: true,
      accentColor: target?.accentColor ?? null,
      hiddenModels: target?.hiddenModels,
    };
    await get().saveBackend({
      ...baseConfig,
      configured: true,
      favoriteModels: nextFavs,
    });
  },

  toggleHiddenBackendModel: async (backendId, modelId) => {
    const state = get();
    const target = state.backends.find((b) => b.id === backendId);
    const persisted = state.config.agentBackends?.find((b) => b.id === backendId);
    const currentHidden = persisted?.hiddenModels ?? target?.hiddenModels ?? [];
    const exists = currentHidden.includes(modelId);
    const nextHidden = exists
      ? currentHidden.filter((id) => id !== modelId)
      : [...currentHidden, modelId];
    const baseConfig: AgentBackendConfig = persisted ?? {
      id: target?.id ?? backendId,
      kind: target?.kind ?? (backendId === "antigravity" ? "antigravity" : "custom-acp"),
      label: target?.label ?? (backendId === "antigravity" ? "Antigravity (Built-in)" : backendId),
      enabled: target?.enabled ?? true,
      command: target?.command ?? null,
      args: target?.args,
      env: target?.env,
      builtin: target?.builtin ?? backendId === "antigravity",
      configured: true,
      accentColor: target?.accentColor ?? null,
      favoriteModels: target?.favoriteModels,
    };
    await get().saveBackend({
      ...baseConfig,
      configured: true,
      hiddenModels: nextHidden,
    });
  },
});
