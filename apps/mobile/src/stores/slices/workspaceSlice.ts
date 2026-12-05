import type { PlanApproval } from "@agy-desktop/shared";
import { MobileApiError } from "../../services/apiClient.ts";
import { getMobileBridge } from "../../services/nativeBridge.ts";
import type {
  ApprovalsSnapshot,
  MobileComputerStatusResponse,
  MobileComputerUsePolicyState,
  ResolvePlanPayload,
  RespondAskPayload,
  RespondPermissionPayload,
} from "../../types/mobile.ts";
import {
  countApprovals,
  EMPTY_APPROVALS,
  EMPTY_DIFF,
  EMPTY_QUOTA,
  hasHostAuth,
} from "./helpers.ts";
import {
  ensureClientForActiveHost,
  getActiveHost,
  getCachedVisualRender,
  handleUnauthorizedError,
  mobileRuntime,
  setCachedVisualRender,
} from "./runtime.ts";
import type { MobileSliceCreator, WorkspaceSlice } from "./types.ts";

export const createWorkspaceSlice: MobileSliceCreator<WorkspaceSlice> = (set, get) => ({
  diff: { ...EMPTY_DIFF },
  approvals: { ...EMPTY_APPROVALS },
  pendingApprovalCount: 0,
  quota: { ...EMPTY_QUOTA },
  computerPolicy: null,
  computerGrantPrompt: null,
  computerLastAction: null,
  computerBusy: false,
  terminalBuffers: {},
  terminalSeqs: {},

  async loadQuota(options) {
    const force = Boolean(options?.force);
    const silent = Boolean(options?.silent);
    if (!mobileRuntime.activeApiClient && !hasHostAuth(getActiveHost(get))) return;
    const reqSeq = mobileRuntime.hostConnectSeq;
    const targetHostId = get().activeHostId;
    if (!silent) {
      set((state) => ({
        quota: { ...state.quota, loading: true, error: null },
      }));
    }
    try {
      const client = ensureClientForActiveHost(get);
      const data = await client.getQuota(force);
      if (reqSeq !== mobileRuntime.hostConnectSeq || get().activeHostId !== targetHostId) {
        return;
      }
      set({
        quota: {
          data,
          loading: false,
          error: null,
          fetchedAt: Date.now(),
        },
      });
    } catch (err) {
      if (reqSeq !== mobileRuntime.hostConnectSeq || get().activeHostId !== targetHostId) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (!silent) {
        set((state) => ({
          quota: { ...state.quota, loading: false, error: msg },
        }));
      }
    }
  },

  async loadDiff(options?: { sessionId?: string; silent?: boolean }) {
    const targetSid = options?.sessionId ?? get().activeSessionId;
    if (!targetSid || !get().capabilities.diff) return;
    const host = getActiveHost(get);
    if (!hasHostAuth(host)) return;

    const reqId = ++mobileRuntime.diffReqSeq;
    if (!options?.silent) {
      set((state) => ({
        diff: { ...state.diff, loading: true, error: null },
      }));
    }

    const client = ensureClientForActiveHost(get);
    try {
      const res = await client.getDiff(targetSid);
      if (reqId !== mobileRuntime.diffReqSeq || get().activeSessionId !== targetSid) {
        return;
      }
      set({
        diff: {
          status: res.status,
          entries: res.entries,
          projectPath: res.projectPath,
          loading: false,
          error: null,
          fetchedAt: Date.now(),
        },
      });
    } catch (err) {
      if (reqId !== mobileRuntime.diffReqSeq || get().activeSessionId !== targetSid) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      set((state) => ({
        diff: { ...state.diff, loading: false, error: msg },
      }));
    }
  },

  async loadApprovals(): Promise<ApprovalsSnapshot> {
    const host = getActiveHost(get);
    if (!host || !hasHostAuth(host) || !get().capabilities.approvals) {
      return get().approvals;
    }
    const reqSeq = mobileRuntime.hostConnectSeq;
    const targetHostId = host.id;
    const client = ensureClientForActiveHost(get);
    try {
      const snapshot = await client.listApprovals();
      if (reqSeq !== mobileRuntime.hostConnectSeq || get().activeHostId !== targetHostId) {
        return get().approvals;
      }
      set({
        approvals: snapshot,
        pendingApprovalCount: countApprovals(snapshot),
      });
      return snapshot;
    } catch (err) {
      if (reqSeq !== mobileRuntime.hostConnectSeq || get().activeHostId !== targetHostId) {
        return get().approvals;
      }
      if (err instanceof MobileApiError && err.code === "unauthorized") {
        handleUnauthorizedError(set, err.message);
      }
      return get().approvals;
    }
  },

  async respondPermission(requestId: string, payload: RespondPermissionPayload) {
    const client = ensureClientForActiveHost(get);
    const bridge = getMobileBridge();
    try {
      await client.respondPermission(requestId, payload);
      void bridge.haptic({ style: "success" });
    } catch (err) {
      if (err instanceof MobileApiError && err.code === "conflict") {
        await Promise.all([get().loadApprovals(), get().loadTranscript()]);
        return;
      }
      void bridge.haptic({ style: "error" });
      throw err;
    }
    await Promise.all([get().loadApprovals(), get().loadTranscript()]);
  },

  async respondAsk(requestId: string, payload: RespondAskPayload) {
    const client = ensureClientForActiveHost(get);
    const bridge = getMobileBridge();
    try {
      await client.respondAsk(requestId, payload);
      void bridge.haptic({ style: "success" });
    } catch (err) {
      if (err instanceof MobileApiError && err.code === "conflict") {
        await Promise.all([get().loadApprovals(), get().loadTranscript()]);
        return;
      }
      void bridge.haptic({ style: "error" });
      throw err;
    }
    await Promise.all([get().loadApprovals(), get().loadTranscript()]);
  },

  async resolvePlan(approvalId: string, payload: ResolvePlanPayload): Promise<PlanApproval> {
    const client = ensureClientForActiveHost(get);
    const bridge = getMobileBridge();
    try {
      const res = await client.resolvePlan(approvalId, payload);
      void bridge.haptic({ style: "success" });
      await Promise.all([get().loadApprovals(), get().loadTranscript()]);
      return res.plan;
    } catch (err) {
      if (err instanceof MobileApiError && err.code === "conflict") {
        await Promise.all([get().loadApprovals(), get().loadTranscript()]);
      } else {
        void bridge.haptic({ style: "error" });
      }
      throw err;
    }
  },

  async refreshComputerStatus(): Promise<MobileComputerStatusResponse | null> {
    const host = getActiveHost(get);
    if (!host || !hasHostAuth(host) || !get().capabilities.computerUse) {
      return null;
    }
    const reqSeq = mobileRuntime.hostConnectSeq;
    const targetHostId = host.id;
    const client = ensureClientForActiveHost(get);
    try {
      const res = await client.getComputerStatus();
      if (reqSeq !== mobileRuntime.hostConnectSeq || get().activeHostId !== targetHostId) {
        return null;
      }
      set({
        computerPolicy: res.policy ?? null,
        computerGrantPrompt: res.pendingGrantPrompt ?? null,
        computerLastAction: res.lastActionLabel ?? null,
      });
      return res;
    } catch (err) {
      if (reqSeq !== mobileRuntime.hostConnectSeq || get().activeHostId !== targetHostId) {
        return null;
      }
      if (err instanceof MobileApiError && err.code === "unauthorized") {
        handleUnauthorizedError(set, err.message);
      }
      return null;
    }
  },

  async grantComputerLease(input?: {
    sessionId?: string | null;
    maxSteps?: number;
    ttlSeconds?: number;
  }): Promise<MobileComputerUsePolicyState> {
    const host = getActiveHost(get);
    const reqSeq = mobileRuntime.hostConnectSeq;
    const targetHostId = host?.id ?? null;
    const client = ensureClientForActiveHost(get);
    const bridge = getMobileBridge();
    set({ computerBusy: true });
    try {
      const res = await client.grantComputerLease(input);
      if (reqSeq === mobileRuntime.hostConnectSeq && get().activeHostId === targetHostId) {
        set({
          computerPolicy: res.policy,
          computerGrantPrompt: null,
        });
        void bridge.haptic({ style: "success" });
      }
      return res.policy;
    } catch (err) {
      if (reqSeq === mobileRuntime.hostConnectSeq && get().activeHostId === targetHostId) {
        if (err instanceof MobileApiError && err.code === "unauthorized") {
          handleUnauthorizedError(set, err.message);
        } else {
          void bridge.haptic({ style: "error" });
        }
      }
      throw err;
    } finally {
      if (reqSeq === mobileRuntime.hostConnectSeq && get().activeHostId === targetHostId) {
        set({ computerBusy: false });
      }
    }
  },

  async emergencyStopComputer(): Promise<MobileComputerUsePolicyState> {
    const host = getActiveHost(get);
    const reqSeq = mobileRuntime.hostConnectSeq;
    const targetHostId = host?.id ?? null;
    const client = ensureClientForActiveHost(get);
    const bridge = getMobileBridge();
    set({ computerBusy: true });
    try {
      const res = await client.emergencyStopComputer();
      if (reqSeq === mobileRuntime.hostConnectSeq && get().activeHostId === targetHostId) {
        set({
          computerPolicy: res.policy,
          computerGrantPrompt: null,
          computerLastAction: null,
        });
        void bridge.haptic({ style: "warning" });
      }
      return res.policy;
    } catch (err) {
      if (reqSeq === mobileRuntime.hostConnectSeq && get().activeHostId === targetHostId) {
        if (err instanceof MobileApiError && err.code === "unauthorized") {
          handleUnauthorizedError(set, err.message);
        } else {
          void bridge.haptic({ style: "error" });
        }
      }
      throw err;
    } finally {
      if (reqSeq === mobileRuntime.hostConnectSeq && get().activeHostId === targetHostId) {
        set({ computerBusy: false });
      }
    }
  },

  dismissComputerGrantPrompt() {
    set({ computerGrantPrompt: null });
  },

  async searchSessionFiles(query, limit = 20, sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      return { projectPath: null, files: [] };
    }
    const client = ensureClientForActiveHost(get);
    return client.searchSessionFiles(targetSid, query, limit);
  },

  async listSessionFileTree(dir = "", depth = 2, sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      return { projectPath: null, entries: [] };
    }
    const client = ensureClientForActiveHost(get);
    return client.listSessionFileTree(targetSid, dir, depth);
  },

  async readSessionFile(path, sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      throw new Error("请先选择或创建一个会话");
    }
    const client = ensureClientForActiveHost(get);
    return client.readSessionFile(targetSid, path);
  },

  async readSessionImage(path, sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      throw new Error("请先选择或创建一个会话");
    }
    const client = ensureClientForActiveHost(get);
    return client.readSessionImage(targetSid, path);
  },

  async listBgProcesses(all = false, sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      return [];
    }
    const client = ensureClientForActiveHost(get);
    return client.listBgProcesses(targetSid, all);
  },

  async getBgOutput(id) {
    const client = ensureClientForActiveHost(get);
    return client.getBgOutput(id);
  },

  async stopBgProcess(id) {
    const client = ensureClientForActiveHost(get);
    return client.stopBgProcess(id);
  },

  async probeProjectWorktree(projectId) {
    const client = ensureClientForActiveHost(get);
    return client.probeProjectWorktree(projectId);
  },

  async commitSessionGit(message, relPaths, sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      throw new Error("请先选择或创建一个会话");
    }
    const client = ensureClientForActiveHost(get);
    const res = await client.commitSessionGit(targetSid, message, relPaths);
    if (res.ok && get().activeSessionId === targetSid && get().capabilities.diff) {
      void get().loadDiff({ sessionId: targetSid, silent: true });
    }
    return res;
  },

  async listPreviewTargets(sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      return [];
    }
    const client = ensureClientForActiveHost(get);
    return client.listPreviewTargets(targetSid);
  },

  async issuePreviewProxyUrl(port, path = "/") {
    const client = ensureClientForActiveHost(get);
    const { ticket } = await client.issueSseTicket();
    return client.buildPreviewProxyUrl(port, path, ticket);
  },

  async fetchPreviewContent(port, path = "/") {
    const client = ensureClientForActiveHost(get);
    return client.fetchPreviewHtml(port, path);
  },

  async getVisualRender(visualId) {
    const hostId = get().activeHostId;
    const cached = getCachedVisualRender(hostId, visualId);
    if (cached !== undefined) {
      return cached;
    }
    const client = ensureClientForActiveHost(get);
    const res = await client.getVisualRender(visualId);
    if (res.ok && res.html) {
      setCachedVisualRender(hostId, visualId, res);
    }
    return res;
  },

  async listTerminals() {
    const client = ensureClientForActiveHost(get);
    return client.listTerminals();
  },

  async createTerminal(input) {
    const client = ensureClientForActiveHost(get);
    return client.createTerminal(input);
  },

  async getTerminalOutput(id, options) {
    const client = ensureClientForActiveHost(get);
    const knownSeq = get().terminalSeqs[id];
    const hasKnownSeq = typeof knownSeq === "number" && Number.isFinite(knownSeq);
    const res = await client.getTerminalOutput(
      id,
      options?.incremental && hasKnownSeq ? { sinceSeq: knownSeq } : undefined,
    );
    set((state) => {
      const prev = state.terminalBuffers[id] ?? "";
      const nextBuffer =
        res.reset === false && typeof res.delta === "string"
          ? (prev + res.delta).slice(-60_000)
          : (res.output ?? "").slice(-60_000);
      const hasResSeq = typeof res.seq === "number" && Number.isFinite(res.seq);
      return {
        terminalBuffers: { ...state.terminalBuffers, [id]: nextBuffer },
        ...(hasResSeq ? { terminalSeqs: { ...state.terminalSeqs, [id]: res.seq as number } } : {}),
      };
    });
    return res;
  },

  async writeTerminal(id, data) {
    const client = ensureClientForActiveHost(get);
    await client.writeTerminal(id, data);
  },

  async writeTerminalRaw(id, data) {
    const client = ensureClientForActiveHost(get);
    await client.writeTerminal(id, data, { raw: true });
  },

  async interruptTerminal(id) {
    const client = ensureClientForActiveHost(get);
    await client.interruptTerminal(id);
  },

  async clearTerminalBuffer(id) {
    const client = ensureClientForActiveHost(get);
    await client.clearTerminalBuffer(id);
    set((state) => {
      const nextSeqs = { ...state.terminalSeqs };
      delete nextSeqs[id];
      return {
        terminalBuffers: { ...state.terminalBuffers, [id]: "" },
        terminalSeqs: nextSeqs,
      };
    });
  },

  async closeTerminal(id) {
    const client = ensureClientForActiveHost(get);
    await client.closeTerminal(id);
    set((state) => {
      const nextBuffers = { ...state.terminalBuffers };
      const nextSeqs = { ...state.terminalSeqs };
      delete nextBuffers[id];
      delete nextSeqs[id];
      return {
        terminalBuffers: nextBuffers,
        terminalSeqs: nextSeqs,
      };
    });
  },
});
