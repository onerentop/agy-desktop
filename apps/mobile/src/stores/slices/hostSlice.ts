import {
  inferConnectionKind,
  normalizeBaseUrl,
  suggestHostName,
} from "../../services/pairLinkParser.ts";
import { fetchRelayHosts, loginRelayAccount } from "../../services/relayClient.ts";
import type { HostProfile, HostProfileInput } from "../../types/mobile.ts";
import {
  createHostId,
  deletePersistedDraftsForHost,
  hasHostAuth,
  loadPersistedDraftsForHost,
  loadPersistedHosts,
  loadPersistedRelay,
  savePersistedHosts,
  savePersistedRelay,
} from "./helpers.ts";
import {
  clearOfflineReconnect,
  clearTranscriptReloadTimer,
  clearVisualRenderCacheForHost,
  createHostResetPatch,
  mobileRuntime,
  stopActiveSse,
  updateHostRecord,
} from "./runtime.ts";
import type { HostSlice, MobileSliceCreator } from "./types.ts";

export const createHostSlice: MobileSliceCreator<HostSlice> = (set, get) => {
  const initialPersisted = loadPersistedHosts();
  const initialRelayAccount = loadPersistedRelay();

  return {
    hosts: initialPersisted.hosts,
    activeHostId: initialPersisted.activeHostId,

    relayAccount: initialRelayAccount,
    relayHosts: [],
    relayLoading: false,
    relayError: null,

    async loginRelay(input) {
      set({ relayLoading: true, relayError: null });
      try {
        const account = await loginRelayAccount(input);
        savePersistedRelay(account);
        set({ relayAccount: account });
        const hosts = await fetchRelayHosts(account.relayUrl, account.token);
        set({ relayHosts: hosts, relayLoading: false, relayError: null });
        return hosts;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set({ relayLoading: false, relayError: msg });
        throw err;
      }
    },

    async refreshRelayHosts() {
      const account = get().relayAccount;
      if (!account) return [];
      set({ relayLoading: true, relayError: null });
      try {
        const hosts = await fetchRelayHosts(account.relayUrl, account.token);
        set({ relayHosts: hosts, relayLoading: false, relayError: null });
        return hosts;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set({ relayLoading: false, relayError: msg });
        throw err;
      }
    },

    async connectRelayHost(remoteHost) {
      const account = get().relayAccount;
      if (!account) {
        throw new Error("请先登录云端中继账号");
      }
      const saved = get().addOrUpdateHost({
        name: remoteHost.name,
        baseUrl: remoteHost.proxyBaseUrl,
        connectionKind: "tunnel",
        token: account.token,
        deviceLabel: `${account.username} · Relay`,
        relayHostId: remoteHost.hostId,
        e2eePublicKey: remoteHost.e2eePublicKey ?? null,
      });
      await get().selectHost(saved.id, { autoConnect: true });
      const status = get().connectionStatus;
      return status === "live" || status === "connecting";
    },

    logoutRelay() {
      savePersistedRelay(null);
      set({
        relayAccount: null,
        relayHosts: [],
        relayLoading: false,
        relayError: null,
      });
    },

    addOrUpdateHost(input: HostProfileInput): HostProfile {
      const normalizedUrl = normalizeBaseUrl(input.baseUrl);
      const connectionKind = input.connectionKind ?? inferConnectionKind(normalizedUrl);
      const now = Date.now();
      const { hosts, activeHostId } = get();

      const existing =
        (input.id ? hosts.find((h) => h.id === input.id) : undefined) ??
        hosts.find((h) => h.baseUrl === normalizedUrl);

      if (existing) {
        const updated: HostProfile = {
          ...existing,
          name: input.name?.trim() || existing.name,
          baseUrl: normalizedUrl,
          connectionKind,
          token: input.token !== undefined ? input.token : existing.token,
          deviceId: input.deviceId !== undefined ? input.deviceId : existing.deviceId,
          deviceLabel: input.deviceLabel !== undefined ? input.deviceLabel : existing.deviceLabel,
          relayHostId: input.relayHostId !== undefined ? input.relayHostId : existing.relayHostId,
          e2eePublicKey:
            input.e2eePublicKey !== undefined ? input.e2eePublicKey : existing.e2eePublicKey,
          updatedAt: now,
        };
        const nextHosts = hosts.map((h) => (h.id === existing.id ? updated : h));
        const nextActiveId = activeHostId ?? updated.id;
        savePersistedHosts(nextHosts, nextActiveId);
        set({ hosts: nextHosts, activeHostId: nextActiveId });
        return updated;
      }

      const created: HostProfile = {
        id: input.id ?? createHostId(),
        name: input.name?.trim() || suggestHostName(normalizedUrl, connectionKind),
        baseUrl: normalizedUrl,
        connectionKind,
        token: input.token ?? null,
        deviceId: input.deviceId ?? null,
        deviceLabel: input.deviceLabel ?? null,
        relayHostId: input.relayHostId ?? null,
        e2eePublicKey: input.e2eePublicKey ?? null,
        lastConnectedAt: null,
        latencyMs: null,
        createdAt: now,
        updatedAt: now,
      };
      const nextHosts = [created, ...hosts];
      const nextActiveId = activeHostId ?? created.id;
      savePersistedHosts(nextHosts, nextActiveId);
      set({ hosts: nextHosts, activeHostId: nextActiveId });
      return created;
    },

    removeHost(hostId: string) {
      const { hosts, activeHostId } = get();
      const nextHosts = hosts.filter((h) => h.id !== hostId);
      const removingActive = activeHostId === hostId;
      const nextActiveId = removingActive ? (nextHosts[0]?.id ?? null) : activeHostId;

      deletePersistedDraftsForHost(hostId);
      clearVisualRenderCacheForHost(hostId);

      if (removingActive) {
        mobileRuntime.hostConnectSeq += 1;
        clearOfflineReconnect();
        stopActiveSse();
        clearTranscriptReloadTimer();
        mobileRuntime.activeApiClient = null;
        mobileRuntime.notifiedApprovalIds.clear();
        mobileRuntime.notifiedLifecycleKeys.clear();
        void get().stopSpeaking();
      }

      savePersistedHosts(nextHosts, nextActiveId);
      set({
        hosts: nextHosts,
        activeHostId: nextActiveId,
        ...(removingActive ? createHostResetPatch(loadPersistedDraftsForHost(nextActiveId)) : {}),
      });
    },

    async selectHost(hostId: string | null, options?: { autoConnect?: boolean }) {
      const { hosts } = get();
      const target = hostId ? (hosts.find((h) => h.id === hostId) ?? null) : null;

      mobileRuntime.hostConnectSeq += 1;
      mobileRuntime.transcriptReqSeq += 1;
      mobileRuntime.diffReqSeq += 1;
      clearOfflineReconnect();
      stopActiveSse();
      clearTranscriptReloadTimer();
      mobileRuntime.activeApiClient = null;
      mobileRuntime.notifiedApprovalIds.clear();
      mobileRuntime.notifiedLifecycleKeys.clear();
      void get().stopSpeaking();

      const nextActiveId = target?.id ?? null;
      savePersistedHosts(hosts, nextActiveId);
      set({
        ...createHostResetPatch(loadPersistedDraftsForHost(nextActiveId)),
        activeHostId: nextActiveId,
        activeRouteUrl: null,
        activeRouteKind: null,
        activeRouteUpgraded: false,
        deviceId: target?.deviceId ?? null,
        deviceLabel: target?.deviceLabel ?? null,
        lastError: null,
      });

      if (hasHostAuth(target) && options?.autoConnect !== false) {
        await get().connectActiveHost();
      }
    },

    setHostPreferDirectLan(hostId: string, enabled: boolean) {
      updateHostRecord(set, hostId, { preferDirectLan: Boolean(enabled) });
      if (get().activeHostId === hostId && hasHostAuth(get().hosts.find((h) => h.id === hostId))) {
        void get().connectActiveHost({ forcePrimary: !enabled });
      }
    },
  };
};
