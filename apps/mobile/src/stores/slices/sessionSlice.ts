import type { Session } from "@agy-desktop/shared";
import { MobileApiError } from "../../services/apiClient.ts";
import {
  type CreateSessionPayload,
  DEFAULT_REMOTE_CAPABILITIES,
  type UpdateOrchestratorSettingsPayload,
  type UpdateOrchestratorSettingsResponse,
  type UpdateSessionPayload,
} from "../../types/mobile.ts";
import {
  EMPTY_DIFF,
  EMPTY_LIVE_STREAM,
  EMPTY_TRANSCRIPT,
  hasHostAuth,
  savePersistedDraftsForHost,
} from "./helpers.ts";
import {
  clearTranscriptReloadTimer,
  ensureClientForActiveHost,
  getActiveHost,
  handleUnauthorizedError,
  mobileRuntime,
} from "./runtime.ts";
import type { MobileSliceCreator, SessionSlice } from "./types.ts";

export const createSessionSlice: MobileSliceCreator<SessionSlice> = (set, get) => ({
  projects: [],
  models: [],
  backendModels: {},
  defaultModelId: null,
  defaultThoughtLevel: null,
  orchestratorSettings: null,
  sessionOrchestratorOverrides: {},
  cliModelLabels: [],
  backends: [],
  sessions: [],
  activeSessionId: null,
  syncing: false,

  async syncAll() {
    const reqSeq = mobileRuntime.hostConnectSeq;
    const targetHostId = get().activeHostId;
    const isFreshHost = () =>
      reqSeq === mobileRuntime.hostConnectSeq && get().activeHostId === targetHostId;
    set({ syncing: true });
    try {
      const client = mobileRuntime.activeApiClient;
      const statusTask = client
        ? client
            .getStatus()
            .then((statusRes) => {
              if (!isFreshHost()) return;
              set({
                capabilities: {
                  ...DEFAULT_REMOTE_CAPABILITIES,
                  ...statusRes.capabilities,
                },
                allowRemoteFullAccess: Boolean(statusRes.allowRemoteFullAccess),
                deviceId: statusRes.deviceId,
                deviceLabel: statusRes.label,
              });
            })
            .catch(() => {})
        : Promise.resolve();
      await Promise.all([statusTask, get().loadSessions(), get().loadApprovals()]);
      if (!isFreshHost()) return;
      if (get().capabilities.quota) {
        void get().loadQuota({ silent: true });
      }
      if (get().capabilities.computerUse) {
        void get().refreshComputerStatus();
      }
      const sid = get().activeSessionId;
      if (sid) {
        await get().loadTranscript(sid);
        if (!isFreshHost()) return;
        if (get().capabilities.diff) {
          void get().loadDiff({ sessionId: sid, silent: true });
        }
      }
    } finally {
      if (isFreshHost()) {
        set({ syncing: false });
      }
    }
  },

  async loadSessions(): Promise<Session[]> {
    const host = getActiveHost(get);
    if (!host || !hasHostAuth(host)) return [];
    const reqSeq = mobileRuntime.hostConnectSeq;
    const targetHostId = host.id;
    const client = ensureClientForActiveHost(get);
    try {
      const list = await client.listSessions(true);
      if (reqSeq !== mobileRuntime.hostConnectSeq || get().activeHostId !== targetHostId) {
        return get().sessions;
      }
      const prevActiveId = get().activeSessionId;
      const firstActive = list.find((s) => !s.archived && !s.isScheduled) ?? list[0] ?? null;
      let nextActiveId = prevActiveId;
      if (!nextActiveId && firstActive) {
        nextActiveId = firstActive.id;
      } else if (nextActiveId && !list.some((s) => s.id === nextActiveId)) {
        nextActiveId = firstActive?.id ?? null;
      }
      set({ sessions: list, activeSessionId: nextActiveId });
      return list;
    } catch (err) {
      if (reqSeq !== mobileRuntime.hostConnectSeq || get().activeHostId !== targetHostId) {
        return get().sessions;
      }
      if (err instanceof MobileApiError && err.code === "unauthorized") {
        handleUnauthorizedError(set, err.message);
      } else {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
      return get().sessions;
    }
  },

  async selectSession(sessionId: string | null) {
    clearTranscriptReloadTimer();
    mobileRuntime.transcriptReqSeq += 1;
    mobileRuntime.diffReqSeq += 1;

    set({
      activeSessionId: sessionId,
      liveStream: { ...EMPTY_LIVE_STREAM },
      diff: { ...EMPTY_DIFF },
      transcript: sessionId ? { ...EMPTY_TRANSCRIPT, loading: true } : { ...EMPTY_TRANSCRIPT },
    });

    if (!sessionId) return;
    await get().loadTranscript(sessionId);
    if (get().activeSessionId === sessionId && get().capabilities.diff) {
      void get().loadDiff({ sessionId, silent: true });
    }
  },

  async createSession(input: CreateSessionPayload): Promise<Session> {
    const client = ensureClientForActiveHost(get);
    const created = await client.createSession(input);
    set((state) => ({
      sessions: [created, ...state.sessions.filter((s) => s.id !== created.id)],
    }));
    await get().selectSession(created.id);
    return created;
  },

  async updateSession(sessionId: string, patch: UpdateSessionPayload): Promise<Session> {
    const client = ensureClientForActiveHost(get);
    const updated = await client.updateSession(sessionId, patch);
    set((state) => ({
      sessions: state.sessions.map((s) => (s.id === updated.id ? updated : s)),
      transcript:
        state.transcript.session?.id === updated.id
          ? { ...state.transcript, session: updated }
          : state.transcript,
    }));
    return updated;
  },

  async updateOrchestratorSettings(
    payload: UpdateOrchestratorSettingsPayload,
  ): Promise<UpdateOrchestratorSettingsResponse> {
    const client = ensureClientForActiveHost(get);
    const updated = await client.updateOrchestratorSettings(payload);
    set({
      orchestratorSettings: updated.orchestratorSettings,
      sessionOrchestratorOverrides: updated.sessionOrchestratorOverrides,
    });
    return updated;
  },

  async deleteSession(sessionId: string): Promise<void> {
    const client = ensureClientForActiveHost(get);
    await client.deleteSession(sessionId);
    const wasActive = get().activeSessionId === sessionId;
    const remaining = get().sessions.filter((s) => s.id !== sessionId);
    const fallback = remaining.find((s) => !s.archived && !s.isScheduled) ?? remaining[0] ?? null;
    set((state) => {
      const nextDrafts = { ...state.draftsBySession };
      const nextAttachments = { ...state.attachmentsBySession };
      delete nextDrafts[sessionId];
      delete nextAttachments[sessionId];
      savePersistedDraftsForHost(state.activeHostId, nextDrafts);
      return {
        sessions: remaining,
        draftsBySession: nextDrafts,
        attachmentsBySession: nextAttachments,
      };
    });
    if (wasActive) {
      await get().selectSession(fallback?.id ?? null);
    }
    void get().loadApprovals();
  },

  async forkSession(sessionId: string, title?: string): Promise<Session> {
    const client = ensureClientForActiveHost(get);
    const forked = await client.forkSession(sessionId, title);
    set((state) => ({
      sessions: [forked, ...state.sessions.filter((s) => s.id !== forked.id)],
    }));
    await get().selectSession(forked.id);
    return forked;
  },

  async switchSessionBackend(sessionId: string, backendId: string): Promise<Session> {
    const client = ensureClientForActiveHost(get);
    const updated = await client.switchSessionBackend(sessionId, backendId);
    set((state) => ({
      sessions: state.sessions.map((s) => (s.id === updated.id ? updated : s)),
      transcript:
        state.transcript.session?.id === updated.id
          ? { ...state.transcript, session: updated }
          : state.transcript,
    }));
    if (get().activeSessionId === updated.id) {
      void get().loadTranscript(updated.id);
    }
    if (get().capabilities.models) {
      try {
        const res = await client.listModels();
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
      } catch {
        // Non-fatal: keep cached model catalog if refresh fails
      }
    }
    return updated;
  },

  async fetchSessionMarkdown(sessionId: string): Promise<{ title: string; markdown: string }> {
    const client = ensureClientForActiveHost(get);
    const data = await client.getTranscript(sessionId);
    const sess = data.session ?? get().sessions.find((s) => s.id === sessionId) ?? null;
    const title = sess?.title || "Untitled Session";
    const lines: string[] = [`# ${title}`, ""];
    for (const b of data.blocks ?? []) {
      const payload = (b.payload ?? {}) as Record<string, unknown>;
      if (b.kind === "text") {
        const text = String(payload.text ?? "").trim();
        if (!text) continue;
        const speaker =
          b.role === "user" ? "User" : b.role === "assistant" ? "Assistant" : "System";
        lines.push(`## ${speaker}`, "", text, "");
      } else if (b.kind === "tool_call") {
        const toolTitle = String(payload.title ?? payload.toolTitle ?? "Tool");
        lines.push(`> [Tool] ${toolTitle}`, "");
      }
    }
    return { title, markdown: lines.join("\n") };
  },

  async compactSession(focus, sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      throw new Error("请先选择或创建一个会话");
    }
    const client = ensureClientForActiveHost(get);
    await client.compactSession(targetSid, focus);
    if (get().activeSessionId === targetSid) {
      await get().loadTranscript(targetSid);
    }
  },

  async listSessionSkills(sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      return [];
    }
    const client = ensureClientForActiveHost(get);
    return client.listSessionSkills(targetSid);
  },

  async listTurnSnapshots(sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      return [];
    }
    const client = ensureClientForActiveHost(get);
    return client.listTurnSnapshots(targetSid);
  },

  async rollbackTurnSnapshot(turnId, sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      throw new Error("请先选择或创建一个会话");
    }
    const client = ensureClientForActiveHost(get);
    const res = await client.rollbackTurnSnapshot(targetSid, turnId);
    if (res.ok && get().activeSessionId === targetSid) {
      void get().loadTranscript(targetSid);
      if (get().capabilities.diff) {
        void get().loadDiff({ sessionId: targetSid, silent: true });
      }
    }
    return res;
  },

  async listSessionTodos(sessionId) {
    const targetSid = sessionId ?? get().activeSessionId;
    if (!targetSid) {
      return [];
    }
    const client = ensureClientForActiveHost(get);
    const todos = await client.listSessionTodos(targetSid);
    if (get().activeSessionId === targetSid) {
      set((state) => ({
        transcript: {
          ...state.transcript,
          todos,
        },
      }));
    }
    return todos;
  },
});
