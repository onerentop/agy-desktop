import { detectBrowserSameOriginUrl } from "@agy-desktop/client-runtime";
import { createApiClient, type MobileApiClient, MobileApiError } from "../../services/apiClient.ts";
import {
  canProbeDirectLan,
  DEFAULT_DIRECT_PROBE_TIMEOUT_MS,
  type DirectRouteMatch,
  probeFastestDirectRoute,
  sanitizeDirectUrls,
} from "../../services/directRouteResolver.ts";
import { hasActiveKeepAliveWorkload } from "../../services/liveActivityController.ts";
import { getMobileBridge } from "../../services/nativeBridge.ts";
import {
  inferConnectionKind,
  normalizeBaseUrl,
  suggestHostName,
} from "../../services/pairLinkParser.ts";
import { computeReconnectDelayMs, SseManager } from "../../services/sseManager.ts";
import {
  DEFAULT_REMOTE_CAPABILITIES,
  type HostConnectionKind,
  type RemoteServerCapabilities,
} from "../../types/mobile.ts";
import { getDefaultDeviceLabel, hasHostAuth } from "./helpers.ts";
import {
  clearOfflineReconnect,
  clearOfflineReconnectTimer,
  clearTranscriptReloadTimer,
  clearVisualRenderCacheForHost,
  createHostResetPatch,
  ensureClientForActiveHost,
  getActiveHost,
  handleUnauthorizedError,
  mobileRuntime,
  stopActiveSse,
  updateHostRecord,
} from "./runtime.ts";
import type { ConnectionSlice, MobileSliceCreator, MobileStoreState } from "./types.ts";

/**
 * Detect the browser same-origin host URL when running as a plain Web Thin Client
 * (non-Capacitor native mode) over http(s). Returns null in native apps or SSR/Node.
 */
export function detectWebSameOriginUrl(): string | null {
  if (typeof window === "undefined") return null;
  const bridge = getMobileBridge();
  if (bridge.mode !== "web") return null;
  return detectBrowserSameOriginUrl();
}

/**
 * Zero-config Web Thin Client bootstrap:
 * When a non-Capacitor browser visits `/app/` or `/` with no saved hosts,
 * register `window.location.origin` as the default same-origin host and
 * silently probe `/api/status` so an existing HttpOnly session cookie connects immediately.
 */
export async function bootstrapSameOriginWebHost(get: () => MobileStoreState): Promise<boolean> {
  const sameOriginUrl = detectWebSameOriginUrl();
  if (!sameOriginUrl) return false;

  const state = get();
  if (state.hosts.length > 0 || state.activeHostId) return false;

  const host = state.addOrUpdateHost({
    baseUrl: sameOriginUrl,
    name: suggestHostName(sameOriginUrl),
    connectionKind: inferConnectionKind(sameOriginUrl),
    token: null,
  });

  try {
    const bridge = getMobileBridge();
    const probeClient = createApiClient({
      baseUrl: sameOriginUrl,
      token: null,
      bridge,
      defaultTimeoutMs: 4_000,
    });
    await probeClient.getStatus();
    if (get().activeHostId === host.id && get().connectionStatus === "disconnected") {
      return await get().connectActiveHost();
    }
    return true;
  } catch {
    // Silent fallback: keep the prefilled same-origin host for one-step pairing
    return false;
  }
}

export const createConnectionSlice: MobileSliceCreator<ConnectionSlice> = (set, get) => {
  if (detectWebSameOriginUrl()) {
    queueMicrotask(() => {
      void bootstrapSameOriginWebHost(get);
    });
  }
  const startSseForHostConnection = (params: {
    seq: number;
    hostId: string;
    targetClient: MobileApiClient;
    upgradedDirect: boolean;
    bridge: ReturnType<typeof getMobileBridge>;
  }): void => {
    const { seq, hostId, targetClient, upgradedDirect, bridge } = params;
    stopActiveSse();
    let fallbackTriggered = false;
    const sse = new SseManager({
      apiClient: targetClient,
      bridge,
      backgroundGraceMs: bridge.mode === "native" ? 15_000 : 0,
      silentReconnectMs: bridge.mode === "native" ? 2_500 : 2_000,
      shouldKeepAliveInBackground: () => {
        const st = get();
        return hasActiveKeepAliveWorkload({
          prefs: st.notificationPrefs,
          connectionStatus: st.connectionStatus,
          sessions: st.sessions,
          transcriptRunning: st.transcript.isRunning,
          liveStreamActive: st.liveStream.active,
          pendingApprovalCount: st.pendingApprovalCount,
          hasComputerGrantPrompt: Boolean(st.computerGrantPrompt),
          bridge,
        });
      },
      callbacks: {
        onStatusChange: (status, detail) => {
          if (seq !== mobileRuntime.hostConnectSeq) return;
          if (
            upgradedDirect &&
            !fallbackTriggered &&
            status === "reconnecting" &&
            sse.getReconnectAttempt() >= 2
          ) {
            fallbackTriggered = true;
            void get().connectActiveHost({ forcePrimary: true });
            return;
          }
          set({
            connectionStatus: status,
            ...(detail !== undefined
              ? { connectionError: detail }
              : status === "live"
                ? { connectionError: null }
                : {}),
          });
        },
        onEvent: (event) => {
          if (seq !== mobileRuntime.hostConnectSeq) return;
          get().handleAgyEvent(event);
        },
        onReconnectSync: () => {
          if (seq !== mobileRuntime.hostConnectSeq) return;
          void get().syncAll();
        },
        onUnauthorized: (msg) => {
          if (seq !== mobileRuntime.hostConnectSeq) return;
          if (upgradedDirect && !fallbackTriggered) {
            fallbackTriggered = true;
            updateHostRecord(set, hostId, { directToken: null, directDeviceId: null });
            void get().connectActiveHost({ forcePrimary: true });
            return;
          }
          handleUnauthorizedError(set, msg);
        },
      },
    });
    mobileRuntime.activeSseManager = sse;
    sse.start();
  };

  const applyDirectRouteUpgrade = (params: {
    seq: number;
    hostId: string;
    directToken: string;
    match: DirectRouteMatch;
    fallbackCandidateUrls: string[];
    bridge: ReturnType<typeof getMobileBridge>;
  }): boolean => {
    const { seq, hostId, directToken, match, fallbackCandidateUrls, bridge } = params;
    if (seq !== mobileRuntime.hostConnectSeq || get().activeHostId !== hostId) return false;
    const latestHost = get().hosts.find((h) => h.id === hostId);
    if (!latestHost || latestHost.preferDirectLan === false) return false;

    const upgradedClient = createApiClient({
      baseUrl: match.url,
      token: directToken,
      bridge,
      e2eeHostPublicKey: null,
      relayHostId: null,
    });
    mobileRuntime.activeApiClient = upgradedClient;
    const refreshedDirectUrls = sanitizeDirectUrls(match.status.directUrls);
    updateHostRecord(set, hostId, {
      directUrls: refreshedDirectUrls.length > 0 ? refreshedDirectUrls : fallbackCandidateUrls,
      directDeviceId: match.status.deviceId,
      latencyMs: match.latencyMs,
    });
    set({
      activeRouteUrl: match.url,
      activeRouteKind: match.kind,
      activeRouteUpgraded: true,
    });
    startSseForHostConnection({
      seq,
      hostId,
      targetClient: upgradedClient,
      upgradedDirect: true,
      bridge,
    });
    return true;
  };

  const scheduleOfflineReconnect = (expectedSeq: number) => {
    clearOfflineReconnectTimer();
    const delayMs = computeReconnectDelayMs(mobileRuntime.offlineRetryAttempt);
    mobileRuntime.offlineRetryAttempt = Math.min(mobileRuntime.offlineRetryAttempt + 1, 5);

    mobileRuntime.offlineRetryTimer = setTimeout(() => {
      mobileRuntime.offlineRetryTimer = null;
      if (expectedSeq !== mobileRuntime.hostConnectSeq) return;
      if (get().connectionStatus !== "offline") return;
      const active = getActiveHost(get);
      if (!hasHostAuth(active)) return;
      void get().connectActiveHost();
    }, delayMs);

    if (!mobileRuntime.offlineResumeUnsubscribe) {
      mobileRuntime.offlineResumeUnsubscribe = getMobileBridge().onAppResume(() => {
        if (get().connectionStatus !== "offline") return;
        const active = getActiveHost(get);
        if (!hasHostAuth(active)) return;
        mobileRuntime.offlineRetryAttempt = 0;
        clearOfflineReconnectTimer();
        void get().connectActiveHost();
      });
    }
  };

  return {
    connectionStatus: "disconnected",
    connectionError: null,
    activeRouteUrl: null,
    activeRouteKind: null,
    activeRouteUpgraded: false,
    capabilities: { ...DEFAULT_REMOTE_CAPABILITIES },
    allowRemoteFullAccess: false,
    deviceId: null,
    deviceLabel: null,

    async probeHostLatency(hostId?: string): Promise<number | null> {
      const targetId = hostId ?? get().activeHostId;
      if (!targetId) return null;
      const host = get().hosts.find((h) => h.id === targetId);
      if (!host) return null;
      const bridge = getMobileBridge();
      const isCurrentActive = targetId === get().activeHostId;
      const currentDirectUrl =
        isCurrentActive && get().activeRouteUpgraded ? get().activeRouteUrl : null;
      const directToken = host.directToken || (!host.relayHostId ? host.token : null);
      try {
        if (currentDirectUrl && directToken) {
          const directClient = createApiClient({
            baseUrl: currentDirectUrl,
            token: directToken,
            bridge,
            defaultTimeoutMs: 2_500,
          });
          try {
            const latencyMs = await directClient.pingLatency();
            updateHostRecord(set, host.id, { latencyMs });
            return latencyMs;
          } catch {
            void get().connectActiveHost({ forcePrimary: true });
          }
        }

        if (
          isCurrentActive &&
          !currentDirectUrl &&
          host.connectionKind === "tunnel" &&
          host.preferDirectLan !== false &&
          host.directUrls?.length &&
          directToken &&
          canProbeDirectLan(bridge) &&
          !mobileRuntime.backgroundDirectProbeInFlight.has(host.id)
        ) {
          const probeSeq = mobileRuntime.hostConnectSeq;
          const candidateUrls = host.directUrls;
          const expectedDeviceId =
            host.directDeviceId ?? (!host.relayHostId ? host.deviceId : null);
          mobileRuntime.backgroundDirectProbeInFlight.add(host.id);
          void probeFastestDirectRoute({
            directUrls: candidateUrls,
            token: directToken,
            expectedDeviceId,
            bridge,
            timeoutMs: DEFAULT_DIRECT_PROBE_TIMEOUT_MS,
          })
            .then((match) => {
              if (!match || get().activeRouteUpgraded) return;
              applyDirectRouteUpgrade({
                seq: probeSeq,
                hostId: host.id,
                directToken,
                match,
                fallbackCandidateUrls: candidateUrls,
                bridge,
              });
            })
            .catch(() => {})
            .finally(() => {
              mobileRuntime.backgroundDirectProbeInFlight.delete(host.id);
            });
        }

        const client = createApiClient({
          baseUrl: host.baseUrl,
          token: host.token,
          bridge,
          e2eeHostPublicKey: host.e2eePublicKey ?? null,
          relayHostId: host.relayHostId ?? null,
        });
        const latencyMs = await client.pingLatency();
        if (!(isCurrentActive && get().activeRouteUpgraded)) {
          updateHostRecord(set, host.id, { latencyMs });
        }
        return latencyMs;
      } catch {
        return null;
      }
    },

    async pairHost(input) {
      const normalizedUrl = normalizeBaseUrl(input.baseUrl);
      const connectionKind = input.connectionKind ?? inferConnectionKind(normalizedUrl);
      const bridge = getMobileBridge();
      const client = createApiClient({
        baseUrl: normalizedUrl,
        bridge,
      });

      set({ connectionStatus: "connecting", connectionError: null, lastError: null });
      try {
        const label = input.deviceLabel?.trim() || getDefaultDeviceLabel();
        const paired = await client.pair(input.code, label);
        const saved = get().addOrUpdateHost({
          name: input.name,
          baseUrl: normalizedUrl,
          connectionKind,
          token: paired.token,
          deviceId: paired.device.id,
          deviceLabel: paired.device.label,
        });
        void bridge.haptic({ style: "success" });
        await get().selectHost(saved.id, { autoConnect: true });
        return get().hosts.find((h) => h.id === saved.id) ?? saved;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set({
          connectionStatus: "disconnected",
          connectionError: msg,
          lastError: msg,
        });
        void bridge.haptic({ style: "error" });
        throw err;
      }
    },

    async connectActiveHost(options?: { forcePrimary?: boolean }): Promise<boolean> {
      const host = getActiveHost(get);
      if (!host || !hasHostAuth(host)) {
        set({
          connectionStatus: "unauthorized",
          connectionError: "该主机尚未配对，请输入配对码完成配对",
        });
        return false;
      }

      const seq = ++mobileRuntime.hostConnectSeq;
      clearOfflineReconnectTimer();
      stopActiveSse();
      clearTranscriptReloadTimer();

      const bridge = getMobileBridge();
      const canPreferDirect =
        !options?.forcePrimary &&
        host.connectionKind === "tunnel" &&
        host.preferDirectLan !== false &&
        canProbeDirectLan(bridge);

      set({
        connectionStatus: "connecting",
        connectionError: null,
        lastError: null,
        activeRouteUrl: host.baseUrl,
        activeRouteKind: host.connectionKind,
        activeRouteUpgraded: false,
      });

      const primaryClient = createApiClient({
        baseUrl: host.baseUrl,
        token: host.token,
        bridge,
        e2eeHostPublicKey: host.e2eePublicKey ?? null,
        relayHostId: host.relayHostId ?? null,
      });

      type StatusResult = Awaited<ReturnType<MobileApiClient["getStatus"]>>;
      type PrimaryAttempt =
        | { ok: true; status: StatusResult; latencyMs: number }
        | { ok: false; err: unknown };

      const primaryStartedAt = Date.now();
      const primaryAttemptPromise: Promise<PrimaryAttempt> = primaryClient
        .getStatus()
        .then(
          (status): PrimaryAttempt => ({
            ok: true,
            status,
            latencyMs: Math.max(1, Date.now() - primaryStartedAt),
          }),
        )
        .catch((err): PrimaryAttempt => ({ ok: false, err }));

      const cachedDirectToken = host.directToken || (!host.relayHostId ? host.token : null);
      const cachedDirectUrls = sanitizeDirectUrls(host.directUrls);
      const initialDirectProbePromise: Promise<DirectRouteMatch | null> | null =
        canPreferDirect && cachedDirectUrls.length > 0 && cachedDirectToken
          ? probeFastestDirectRoute({
              directUrls: cachedDirectUrls,
              token: cachedDirectToken,
              expectedDeviceId: host.directDeviceId ?? (!host.relayHostId ? host.deviceId : null),
              bridge,
              timeoutMs: DEFAULT_DIRECT_PROBE_TIMEOUT_MS,
            }).catch(() => null)
          : null;

      type InitialConnectWinner =
        | { kind: "direct"; match: DirectRouteMatch; token: string }
        | { kind: "primary"; status: StatusResult; latencyMs: number }
        | { kind: "failed"; err: unknown };

      const winner: InitialConnectWinner = await new Promise<InitialConnectWinner>((resolve) => {
        let settled = false;
        let directDone = initialDirectProbePromise === null;
        let primaryFailure: { err: unknown } | null = null;

        const finish = (result: InitialConnectWinner) => {
          if (settled) return;
          settled = true;
          resolve(result);
        };

        if (initialDirectProbePromise && cachedDirectToken) {
          void initialDirectProbePromise.then((match) => {
            directDone = true;
            if (match) {
              finish({ kind: "direct", match, token: cachedDirectToken });
              return;
            }
            if (primaryFailure) {
              finish({ kind: "failed", err: primaryFailure.err });
            }
          });
        }

        void primaryAttemptPromise.then((attempt) => {
          if (attempt.ok) {
            finish({ kind: "primary", status: attempt.status, latencyMs: attempt.latencyMs });
            return;
          }
          primaryFailure = { err: attempt.err };
          if (directDone) {
            finish({ kind: "failed", err: attempt.err });
          }
        });
      });

      if (seq !== mobileRuntime.hostConnectSeq) return false;

      let client: MobileApiClient;
      let statusRes: StatusResult;
      let latencyMs: number;
      let activeRouteUrl = host.baseUrl;
      let activeRouteKind: HostConnectionKind = host.connectionKind;
      let activeRouteUpgraded = false;

      if (winner.kind === "direct") {
        client = createApiClient({
          baseUrl: winner.match.url,
          token: winner.token,
          bridge,
          e2eeHostPublicKey: null,
          relayHostId: null,
        });
        statusRes = winner.match.status;
        latencyMs = winner.match.latencyMs;
        activeRouteUrl = winner.match.url;
        activeRouteKind = winner.match.kind;
        activeRouteUpgraded = true;
      } else if (winner.kind === "primary") {
        client = primaryClient;
        statusRes = winner.status;
        latencyMs = winner.latencyMs;
      } else {
        const msg = winner.err instanceof Error ? winner.err.message : String(winner.err);
        if (winner.err instanceof MobileApiError && winner.err.code === "unauthorized") {
          handleUnauthorizedError(set, msg);
          return false;
        }
        set({
          connectionStatus: "offline",
          connectionError: msg,
          lastError: msg,
        });
        scheduleOfflineReconnect(seq);
        return false;
      }

      if (seq !== mobileRuntime.hostConnectSeq) return false;
      mobileRuntime.activeApiClient = client;
      clearOfflineReconnect();
      const capabilities: RemoteServerCapabilities = {
        ...DEFAULT_REMOTE_CAPABILITIES,
        ...statusRes.capabilities,
      };
      const advertisedDirectUrls = sanitizeDirectUrls(statusRes.directUrls);

      updateHostRecord(set, host.id, {
        deviceId: activeRouteUpgraded ? (host.deviceId ?? statusRes.deviceId) : statusRes.deviceId,
        deviceLabel: statusRes.label,
        ...(advertisedDirectUrls.length > 0 ? { directUrls: advertisedDirectUrls } : {}),
        ...(activeRouteUpgraded ? { directDeviceId: statusRes.deviceId } : {}),
        lastConnectedAt: Date.now(),
        latencyMs,
      });

      set({
        capabilities,
        allowRemoteFullAccess: Boolean(statusRes.allowRemoteFullAccess),
        deviceId: statusRes.deviceId,
        deviceLabel: statusRes.label,
        activeRouteUrl,
        activeRouteKind,
        activeRouteUpgraded,
        connectionError: null,
      });

      const metaTasks: Promise<unknown>[] = [];
      if (capabilities.projects) {
        metaTasks.push(
          client
            .listProjects()
            .then((projects) => {
              if (seq === mobileRuntime.hostConnectSeq) set({ projects });
            })
            .catch(() => {}),
        );
      }
      if (capabilities.models) {
        metaTasks.push(
          client
            .listModels()
            .then((res) => {
              if (seq === mobileRuntime.hostConnectSeq) {
                set({
                  models: res.models,
                  backendModels: res.backendModels ?? {},
                  defaultModelId: res.defaultModelId,
                  defaultThoughtLevel: res.defaultThoughtLevel,
                  orchestratorSettings: res.orchestratorSettings ?? null,
                  sessionOrchestratorOverrides: res.sessionOrchestratorOverrides ?? {},
                  cliModelLabels: res.cliModelLabels ?? [],
                  backends: res.backends ?? [],
                });
              }
            })
            .catch(() => {}),
        );
      }
      await Promise.all(metaTasks);
      if (seq !== mobileRuntime.hostConnectSeq) return false;

      await get().syncAll();
      if (seq !== mobileRuntime.hostConnectSeq) return false;

      startSseForHostConnection({
        seq,
        hostId: host.id,
        targetClient: client,
        upgradedDirect: activeRouteUpgraded,
        bridge,
      });

      if (
        !activeRouteUpgraded &&
        canPreferDirect &&
        (advertisedDirectUrls.length > 0 || initialDirectProbePromise !== null)
      ) {
        void (async () => {
          try {
            let directToken = cachedDirectToken;
            let directDeviceId =
              host.directDeviceId ?? (!host.relayHostId ? statusRes.deviceId : null);
            let candidateUrls =
              advertisedDirectUrls.length > 0 ? advertisedDirectUrls : cachedDirectUrls;

            if (initialDirectProbePromise && directToken) {
              const inFlightMatch = await initialDirectProbePromise;
              if (seq !== mobileRuntime.hostConnectSeq || get().activeRouteUpgraded) return;
              if (inFlightMatch) {
                applyDirectRouteUpgrade({
                  seq,
                  hostId: host.id,
                  directToken,
                  match: inFlightMatch,
                  fallbackCandidateUrls: candidateUrls,
                  bridge,
                });
                return;
              }
              const newlyDiscovered = candidateUrls.filter((u) => !cachedDirectUrls.includes(u));
              if (newlyDiscovered.length === 0) return;
              candidateUrls = newlyDiscovered;
            }

            if (!directToken && capabilities.directBootstrap) {
              const boot = await primaryClient.bootstrapDirectAccess(
                host.deviceLabel ?? getDefaultDeviceLabel(),
              );
              if (seq !== mobileRuntime.hostConnectSeq) return;
              if (boot?.ok) {
                const bootUrls = sanitizeDirectUrls(boot.directUrls);
                if (bootUrls.length > 0) {
                  candidateUrls = bootUrls;
                }
                if (boot.reuseCurrentToken) {
                  directToken = host.token;
                  directDeviceId = boot.deviceId ?? statusRes.deviceId;
                } else if (boot.directToken) {
                  directToken = boot.directToken;
                  directDeviceId = boot.deviceId ?? null;
                }
                updateHostRecord(set, host.id, {
                  directUrls: candidateUrls,
                  ...(boot.directToken ? { directToken: boot.directToken } : {}),
                  ...(directDeviceId ? { directDeviceId } : {}),
                });
              }
            }

            if (!directToken || candidateUrls.length === 0 || seq !== mobileRuntime.hostConnectSeq)
              return;
            const match = await probeFastestDirectRoute({
              directUrls: candidateUrls,
              token: directToken,
              expectedDeviceId: directDeviceId,
              bridge,
              timeoutMs: DEFAULT_DIRECT_PROBE_TIMEOUT_MS,
            });
            if (!match || seq !== mobileRuntime.hostConnectSeq || get().activeRouteUpgraded) return;

            applyDirectRouteUpgrade({
              seq,
              hostId: host.id,
              directToken,
              match,
              fallbackCandidateUrls: candidateUrls,
              bridge,
            });
          } catch {
            // Non-fatal: stay smoothly on the working primary relay/tunnel connection
          }
        })();
      }

      return true;
    },

    disconnectHost() {
      mobileRuntime.hostConnectSeq += 1;
      clearOfflineReconnect();
      stopActiveSse();
      clearTranscriptReloadTimer();
      mobileRuntime.latestLiveTerminalHint = null;
      mobileRuntime.liveActivityDispatcher.dismiss(getMobileBridge());
      set({
        connectionStatus: "disconnected",
        activeRouteUrl: null,
        activeRouteKind: null,
        activeRouteUpgraded: false,
        computerPolicy: null,
        computerGrantPrompt: null,
        computerLastAction: null,
        computerBusy: false,
      });
    },

    async logoutActiveHost(revoke = true) {
      const host = getActiveHost(get);
      if (host && hasHostAuth(host)) {
        try {
          const client = ensureClientForActiveHost(get);
          await client.logout(revoke);
        } catch {
          // Proceed with local cleanup even if server already revoked token
        }
        updateHostRecord(set, host.id, {
          token: null,
          deviceId: null,
          directToken: null,
          directDeviceId: null,
        });
      }
      mobileRuntime.hostConnectSeq += 1;
      clearOfflineReconnect();
      stopActiveSse();
      clearTranscriptReloadTimer();
      mobileRuntime.activeApiClient = null;
      mobileRuntime.notifiedApprovalIds.clear();
      mobileRuntime.notifiedLifecycleKeys.clear();
      if (host?.id) {
        clearVisualRenderCacheForHost(host.id);
      }
      void get().stopSpeaking();
      set({
        ...createHostResetPatch({}),
        activeRouteUrl: null,
        activeRouteKind: null,
        activeRouteUpgraded: false,
      });
    },

    reconnectSse() {
      if (mobileRuntime.activeSseManager) {
        mobileRuntime.activeSseManager.reconnectNow();
      } else {
        mobileRuntime.offlineRetryAttempt = 0;
        clearOfflineReconnectTimer();
        void get().connectActiveHost();
      }
    },
  };
};
