import { extractControlPlaneErrorMessage } from "@agy-desktop/client-runtime";
import type {
  AppConfig,
  BackgroundTaskSummary,
  GenerateBotDraftResult,
  LongTermMemoryBudget,
  LongTermMemoryConfig,
  LongTermMemoryListResult,
  LongTermMemoryMentalModel,
  LongTermMemoryRecallItem,
  LongTermMemoryReflectResult,
  LongTermMemoryTestResult,
  MemoryBotDisposition,
  PlanApproval,
  Project,
  QueuedPromptItem,
  QuotaStatus,
  RemotePushConfig,
  ReviewSnapshot,
  RollbackResult,
  Session,
  SessionTodo,
  WorktreeProbeResult,
} from "@agy-desktop/shared";
import type {
  ApprovalsSnapshot,
  BgOutputResponse,
  CreateRemoteTerminalInput,
  CreateSessionPayload,
  DirectBootstrapResponse,
  GitCommitResponse,
  MobileComputerStatusResponse,
  MobileComputerUsePolicyState,
  ModelsResponse,
  PairResponse,
  PreviewContentResponse,
  RemotePreviewTarget,
  RemoteSkillSummary,
  RemoteStatusResponse,
  RemoteTerminalOutputResponse,
  RemoteTerminalSummary,
  ResolvePlanPayload,
  RespondAskPayload,
  RespondPermissionPayload,
  SendPromptResponse,
  SessionDiffResponse,
  SessionFileReadResponse,
  SessionFileSearchResponse,
  SessionFileTreeResponse,
  SessionImageReadResponse,
  SessionTranscriptResponse,
  SseTicketResponse,
  SteerPromptResponse,
  TranslateThoughtResponse,
  UpdateOrchestratorSettingsPayload,
  UpdateOrchestratorSettingsResponse,
  UpdateSessionPayload,
  UploadedAttachmentResult,
  VisualRenderContentResponse,
  VoiceTranscribeResponse,
} from "../types/mobile.ts";
import {
  type ActiveE2eeContext,
  classifyHttpStatus,
  deriveMobileDeviceName,
  extractRelayHostIdFromBaseUrl,
  getOrCreateMobileE2eeKeyPair,
  getStableMobileDeviceId,
  type MobileApiClientOptions,
  MobileApiError,
  MobileApiTransportBase,
  parseJsonSafe,
  shouldAttachDeviceIdentityHeaders,
} from "./apiClientTransport.ts";

export {
  type ActiveE2eeContext,
  extractRelayHostIdFromBaseUrl,
  getOrCreateMobileE2eeKeyPair,
  getStableMobileDeviceId,
  type MobileApiClientOptions,
  MobileApiError,
};

export class MobileApiClient extends MobileApiTransportBase {
  async pair(code: string, label?: string): Promise<PairResponse> {
    const res = await this.request<PairResponse>("POST", "/api/pair", {
      auth: false,
      body: {
        code: code.trim(),
        ...(label?.trim() ? { label: label.trim() } : {}),
      },
    });
    if (res?.token) {
      this.token = res.token;
    }
    return res;
  }

  async logout(revoke = true): Promise<{ ok: true }> {
    return this.request<{ ok: true }>("POST", "/api/logout", {
      body: { revoke },
    });
  }

  async getStatus(): Promise<RemoteStatusResponse> {
    return this.request<RemoteStatusResponse>("GET", "/api/status");
  }

  async bootstrapDirectAccess(label?: string): Promise<DirectBootstrapResponse> {
    return this.request<DirectBootstrapResponse>("POST", "/api/direct-bootstrap", {
      body: label?.trim() ? { label: label.trim() } : {},
      timeoutMs: 6_000,
    });
  }

  async getPushSettings(): Promise<{ ok: boolean; push: RemotePushConfig }> {
    return this.request<{ ok: boolean; push: RemotePushConfig }>("GET", "/api/push-settings");
  }

  async updatePushSettings(
    patch: Partial<RemotePushConfig>,
  ): Promise<{ ok: boolean; push: RemotePushConfig }> {
    return this.request<{ ok: boolean; push: RemotePushConfig }>("PUT", "/api/push-settings", {
      body: patch,
    });
  }

  async testPushSettings(barkUrl?: string): Promise<{ ok: boolean; error?: string }> {
    return this.request<{ ok: boolean; error?: string }>("POST", "/api/push-settings/test", {
      body: barkUrl?.trim() ? { barkUrl: barkUrl.trim() } : {},
    });
  }

  async issueSseTicket(): Promise<SseTicketResponse> {
    return this.request<SseTicketResponse>("POST", "/api/events/ticket", {
      body: {},
      e2ee: false,
    });
  }

  async listProjects(): Promise<Project[]> {
    return this.requestRpcWithRestFallback<Project[], Project[]>(
      "projects:list",
      [false],
      (res) => (Array.isArray(res) ? res : []),
      async () => {
        const res = await this.request<Project[]>("GET", "/api/projects");
        return Array.isArray(res) ? res : [];
      },
    );
  }

  async listModels(): Promise<ModelsResponse> {
    const res = await this.request<ModelsResponse>("GET", "/api/models");
    return {
      models: Array.isArray(res?.models) ? res.models : [],
      ...(res?.backendModels && typeof res.backendModels === "object"
        ? { backendModels: res.backendModels }
        : {}),
      defaultModelId: res?.defaultModelId ?? null,
      defaultThoughtLevel: res?.defaultThoughtLevel ?? null,
      ...(res?.orchestratorSettings ? { orchestratorSettings: res.orchestratorSettings } : {}),
      ...(res?.sessionOrchestratorOverrides && typeof res.sessionOrchestratorOverrides === "object"
        ? { sessionOrchestratorOverrides: res.sessionOrchestratorOverrides }
        : {}),
      ...(Array.isArray(res?.cliModelLabels) ? { cliModelLabels: res.cliModelLabels } : {}),
      ...(Array.isArray(res?.backends) ? { backends: res.backends } : {}),
    };
  }

  async updateOrchestratorSettings(
    payload: UpdateOrchestratorSettingsPayload,
  ): Promise<UpdateOrchestratorSettingsResponse> {
    return this.request<UpdateOrchestratorSettingsResponse>("PATCH", "/api/models/orchestrator", {
      body: payload,
    });
  }

  async listSessions(includeArchived = false): Promise<Session[]> {
    return this.requestRpcWithRestFallback<Session[], Session[]>(
      "sessions:list",
      [undefined, includeArchived],
      (res) => (Array.isArray(res) ? res : []),
      async () => {
        const query = includeArchived ? "?includeArchived=1" : "";
        const res = await this.request<Session[]>("GET", `/api/sessions${query}`);
        return Array.isArray(res) ? res : [];
      },
    );
  }

  async createSession(input: CreateSessionPayload): Promise<Session> {
    if (input.worktree) {
      return this.request<Session>("POST", "/api/sessions", {
        body: input,
      });
    }
    const rpcInput: Record<string, unknown> = {
      projectId: input.projectId ?? null,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.backendId !== undefined ? { backendId: input.backendId } : {}),
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
      ...(input.permissionMode !== undefined ? { permissionMode: input.permissionMode } : {}),
      ...(input.modelId !== undefined ? { modelId: input.modelId } : {}),
      ...(input.thoughtLevel !== undefined ? { thoughtLevel: input.thoughtLevel } : {}),
      ...(input.botId !== undefined ? { botId: input.botId } : {}),
      ...(input.participantBotIds !== undefined
        ? { participantBotIds: input.participantBotIds }
        : {}),
    };
    return this.requestRpcWithRestFallback<Session, Session>(
      "sessions:create",
      [rpcInput],
      (res) => res,
      () =>
        this.request<Session>("POST", "/api/sessions", {
          body: input,
        }),
    );
  }

  async updateSession(sessionId: string, patch: UpdateSessionPayload): Promise<Session> {
    return this.requestRpcWithRestFallback<Session, Session>(
      "sessions:update",
      [{ id: sessionId, ...patch }],
      (res) => res,
      () =>
        this.request<Session>("PATCH", `/api/sessions/${encodeURIComponent(sessionId)}`, {
          body: patch,
        }),
    );
  }

  async deleteSession(sessionId: string): Promise<{ ok: true; id: string }> {
    return this.requestRpcWithRestFallback<unknown, { ok: true; id: string }>(
      "sessions:delete",
      [sessionId],
      () => ({ ok: true, id: sessionId }),
      () =>
        this.request<{ ok: true; id: string }>(
          "DELETE",
          `/api/sessions/${encodeURIComponent(sessionId)}`,
        ),
    );
  }

  async forkSession(sessionId: string, title?: string): Promise<Session> {
    const trimmedTitle = title?.trim();
    return this.requestRpcWithRestFallback<Session, Session>(
      "sessions:fork",
      trimmedTitle ? [sessionId, trimmedTitle] : [sessionId],
      (res) => res,
      () =>
        this.request<Session>("POST", `/api/sessions/${encodeURIComponent(sessionId)}/fork`, {
          body: trimmedTitle ? { title: trimmedTitle } : {},
        }),
    );
  }

  async switchSessionBackend(sessionId: string, backendId: string): Promise<Session> {
    return this.requestRpcWithRestFallback<Session, Session>(
      "sessions:switchBackend",
      [{ sessionId, backendId }],
      (res) => res,
      async () => {
        const res = await this.request<{ session: Session }>(
          "POST",
          `/api/sessions/${encodeURIComponent(sessionId)}/backend`,
          {
            body: { backendId },
          },
        );
        return res.session;
      },
    );
  }

  async getTranscript(sessionId: string): Promise<SessionTranscriptResponse> {
    const res = await this.request<SessionTranscriptResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/transcript`,
    );
    return {
      session: res?.session ?? null,
      blocks: Array.isArray(res?.blocks) ? res.blocks : [],
      pendingPermissions: Array.isArray(res?.pendingPermissions) ? res.pendingPermissions : [],
      pendingAsks: Array.isArray(res?.pendingAsks) ? res.pendingAsks : [],
      pendingPlans: Array.isArray(res?.pendingPlans) ? res.pendingPlans : [],
      plans: Array.isArray(res?.plans)
        ? res.plans
        : Array.isArray(res?.pendingPlans)
          ? res.pendingPlans
          : [],
      queuedPrompts: Array.isArray(res?.queuedPrompts) ? res.queuedPrompts : [],
      todos: Array.isArray(res?.todos) ? res.todos : [],
      isRunning: Boolean(res?.isRunning),
    };
  }

  async getDiff(sessionId: string): Promise<SessionDiffResponse> {
    const res = await this.request<SessionDiffResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/diff`,
      { timeoutMs: 20_000 },
    );
    return {
      status: res?.status ?? { isGitRepo: false, branch: null, dirtyCount: 0 },
      entries: Array.isArray(res?.entries) ? res.entries : [],
      projectPath: res?.projectPath ?? null,
    };
  }

  async sendPrompt(
    sessionId: string,
    text: string,
    attachmentIds?: string[],
  ): Promise<SendPromptResponse> {
    if (attachmentIds && attachmentIds.length > 0) {
      return this.request<SendPromptResponse>(
        "POST",
        `/api/sessions/${encodeURIComponent(sessionId)}/prompt`,
        {
          body: { text, attachmentIds },
        },
      );
    }
    return this.requestRpcWithRestFallback<
      { turnId?: string; queued?: boolean },
      SendPromptResponse
    >(
      "agent:sendPrompt",
      [{ sessionId, text }],
      (res) => ({
        ok: true,
        turnId: typeof res?.turnId === "string" ? res.turnId : "",
        ...(typeof res?.queued === "boolean" ? { queued: res.queued } : {}),
      }),
      () =>
        this.request<SendPromptResponse>(
          "POST",
          `/api/sessions/${encodeURIComponent(sessionId)}/prompt`,
          {
            body: { text },
          },
        ),
    );
  }

  async uploadAttachment(input: {
    name: string;
    mimeType: string;
    dataBase64: string;
    type: "image" | "file";
  }): Promise<UploadedAttachmentResult> {
    return this.request<UploadedAttachmentResult>("POST", "/api/attachments/upload", {
      body: input,
      timeoutMs: 30_000,
    });
  }

  async getQuota(force = false): Promise<QuotaStatus> {
    return this.request<QuotaStatus>("GET", force ? "/api/quota?force=1" : "/api/quota", {
      timeoutMs: 25_000,
    });
  }

  async cancelTurn(sessionId: string): Promise<{ ok: true }> {
    return this.requestRpcWithRestFallback<unknown, { ok: true }>(
      "agent:cancelTurn",
      [sessionId],
      () => ({ ok: true }),
      () =>
        this.request<{ ok: true }>(
          "POST",
          `/api/sessions/${encodeURIComponent(sessionId)}/cancel`,
          { body: {} },
        ),
    );
  }

  async listApprovals(): Promise<ApprovalsSnapshot> {
    const res = await this.request<ApprovalsSnapshot>("GET", "/api/approvals");
    return {
      permissions: Array.isArray(res?.permissions) ? res.permissions : [],
      asks: Array.isArray(res?.asks) ? res.asks : [],
      plans: Array.isArray(res?.plans) ? res.plans : [],
    };
  }

  async respondPermission(
    requestId: string,
    payload: RespondPermissionPayload,
  ): Promise<{ ok: true }> {
    return this.requestRpcWithRestFallback<unknown, { ok: true }>(
      "agent:respondPermission",
      [
        {
          requestId,
          decision: payload.decision,
          ...(payload.optionId ? { optionId: payload.optionId } : {}),
        },
      ],
      () => ({ ok: true }),
      () =>
        this.request<{ ok: true }>("POST", `/api/permissions/${encodeURIComponent(requestId)}`, {
          body: payload,
        }),
    );
  }

  async respondAsk(requestId: string, payload: RespondAskPayload): Promise<{ ok: true }> {
    return this.requestRpcWithRestFallback<unknown, { ok: true }>(
      "agent:respondAsk",
      [
        {
          requestId,
          optionIds: Array.isArray(payload.optionIds) ? payload.optionIds : [],
          ...(payload.customAnswer !== undefined ? { customAnswer: payload.customAnswer } : {}),
        },
      ],
      () => ({ ok: true }),
      () =>
        this.request<{ ok: true }>("POST", `/api/asks/${encodeURIComponent(requestId)}`, {
          body: payload,
        }),
    );
  }

  async resolvePlan(
    approvalId: string,
    payload: ResolvePlanPayload,
  ): Promise<{ ok: true; plan: PlanApproval }> {
    return this.requestRpcWithRestFallback<
      PlanApproval | { ok?: boolean; plan: PlanApproval },
      { ok: true; plan: PlanApproval }
    >(
      "agent:resolvePlan",
      [
        {
          approvalId,
          decision: payload.decision,
          ...(payload.permissionMode ? { permissionMode: payload.permissionMode } : {}),
        },
      ],
      (res) => {
        const plan =
          res && typeof res === "object" && "plan" in res && res.plan
            ? res.plan
            : (res as PlanApproval);
        return { ok: true, plan };
      },
      () =>
        this.request<{ ok: true; plan: PlanApproval }>(
          "POST",
          `/api/plans/${encodeURIComponent(approvalId)}/resolve`,
          { body: payload },
        ),
    );
  }

  async translateThought(text: string, targetLang = "zh-CN"): Promise<TranslateThoughtResponse> {
    const res = await this.request<TranslateThoughtResponse>("POST", "/api/thoughts/translate", {
      body: { text, targetLang },
      timeoutMs: 12_000,
    });
    return {
      text: typeof res?.text === "string" ? res.text : text,
      translated: Boolean(res?.translated),
    };
  }

  async transcribeVoice(input: {
    audioBase64: string;
    mimeType?: string;
    language?: string;
    prompt?: string;
  }): Promise<VoiceTranscribeResponse> {
    const res = await this.request<VoiceTranscribeResponse>("POST", "/api/voice/transcribe", {
      body: {
        audioBase64: input.audioBase64,
        mimeType: input.mimeType ?? "audio/wav",
        ...(input.language ? { language: input.language } : {}),
        ...(input.prompt ? { prompt: input.prompt } : {}),
      },
      timeoutMs: 45_000,
    });
    return {
      text: typeof res?.text === "string" ? res.text : "",
      provider: typeof res?.provider === "string" ? res.provider : undefined,
    };
  }

  async synthesizeVoice(input: { text: string; voice?: string; rate?: number }): Promise<{
    ok: boolean;
    audioBase64?: string;
    mimeType?: string;
    voiceId?: string;
    error?: string;
  }> {
    const res = await this.request<{
      ok?: boolean;
      audioBase64?: string;
      mimeType?: string;
      voiceId?: string;
      error?: string;
    }>("POST", "/api/voice/synthesize", {
      body: {
        text: input.text,
        ...(input.voice ? { voice: input.voice } : {}),
        ...(typeof input.rate === "number" ? { rate: input.rate } : {}),
      },
      timeoutMs: 20_000,
    });
    return {
      ok: Boolean(res?.ok && typeof res?.audioBase64 === "string" && res.audioBase64.length > 0),
      audioBase64: typeof res?.audioBase64 === "string" ? res.audioBase64 : undefined,
      mimeType: typeof res?.mimeType === "string" ? res.mimeType : "audio/mpeg",
      voiceId: typeof res?.voiceId === "string" ? res.voiceId : undefined,
      error: typeof res?.error === "string" ? res.error : undefined,
    };
  }

  async pingLatency(): Promise<number> {
    const startedAt = Date.now();
    await this.request<RemoteStatusResponse>("GET", "/api/status", { timeoutMs: 5_000 });
    return Math.max(1, Date.now() - startedAt);
  }

  // #1 Prompt Queue & Mid-Turn Steer
  async getQueue(sessionId: string): Promise<QueuedPromptItem[]> {
    const res = await this.request<{ queue?: QueuedPromptItem[] }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/queue`,
    );
    return Array.isArray(res?.queue) ? res.queue : [];
  }

  async removeQueuedPrompt(sessionId: string, itemId: string): Promise<{ ok: true }> {
    return this.requestRpcWithRestFallback<unknown, { ok: true }>(
      "agent:removeQueuedPrompt",
      [sessionId, itemId],
      () => ({ ok: true }),
      () =>
        this.request<{ ok: true }>(
          "DELETE",
          `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(itemId)}`,
        ),
    );
  }

  async steerQueuedPrompt(sessionId: string, itemId: string): Promise<SteerPromptResponse> {
    return this.requestRpcWithRestFallback<{ turnId?: string } | null, SteerPromptResponse>(
      "agent:steerQueuedPrompt",
      [sessionId, itemId],
      (res) => ({
        ok: true,
        ...(typeof res?.turnId === "string" ? { turnId: res.turnId } : {}),
      }),
      () =>
        this.request<SteerPromptResponse>(
          "POST",
          `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(itemId)}/steer`,
          { body: {} },
        ),
    );
  }

  // #2 @File Search, Skills & /compact
  async searchSessionFiles(
    sessionId: string,
    query: string,
    limit = 20,
  ): Promise<SessionFileSearchResponse> {
    const qs = new URLSearchParams();
    if (query) qs.set("q", query);
    if (Number.isFinite(limit)) qs.set("limit", String(limit));
    const res = await this.request<SessionFileSearchResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/files/search?${qs.toString()}`,
    );
    return {
      projectPath: res?.projectPath ?? null,
      files: Array.isArray(res?.files) ? res.files : [],
    };
  }

  async listSessionSkills(sessionId: string): Promise<RemoteSkillSummary[]> {
    const res = await this.request<{ skills?: RemoteSkillSummary[] }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/skills`,
    );
    return Array.isArray(res?.skills) ? res.skills : [];
  }

  async compactSession(sessionId: string, focus?: string): Promise<{ ok: true }> {
    const trimmedFocus = focus?.trim();
    return this.requestRpcWithRestFallback<unknown, { ok: true }>(
      "context:compact",
      trimmedFocus ? [sessionId, { focus: trimmedFocus }] : [sessionId],
      () => ({ ok: true }),
      () =>
        this.request<{ ok: true }>(
          "POST",
          `/api/sessions/${encodeURIComponent(sessionId)}/compact`,
          {
            body: trimmedFocus ? { focus: trimmedFocus } : {},
            timeoutMs: 60_000,
          },
        ),
      { timeoutMs: 60_000 },
    );
  }

  // #3 Per-Turn Snapshots & Rollback
  async listTurnSnapshots(sessionId: string): Promise<ReviewSnapshot[]> {
    return this.requestRpcWithRestFallback<ReviewSnapshot[], ReviewSnapshot[]>(
      "review:listTurnSnapshots",
      [sessionId],
      (res) => (Array.isArray(res) ? res : []),
      async () => {
        const res = await this.request<{ snapshots?: ReviewSnapshot[] }>(
          "GET",
          `/api/sessions/${encodeURIComponent(sessionId)}/snapshots`,
        );
        return Array.isArray(res?.snapshots) ? res.snapshots : [];
      },
    );
  }

  async rollbackTurnSnapshot(sessionId: string, turnId: string): Promise<RollbackResult> {
    const res = await this.request<RollbackResult>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/snapshots/${encodeURIComponent(turnId)}/rollback`,
      { body: {}, timeoutMs: 25_000 },
    );
    return {
      ok: Boolean(res?.ok),
      conflict: res?.conflict,
      reason: res?.reason,
      rolledBackPaths: Array.isArray(res?.rolledBackPaths) ? res.rolledBackPaths : [],
    };
  }

  // #4 Session Todos
  async listSessionTodos(sessionId: string): Promise<SessionTodo[]> {
    return this.requestRpcWithRestFallback<SessionTodo[], SessionTodo[]>(
      "todos:list",
      [sessionId],
      (res) => (Array.isArray(res) ? res : []),
      async () => {
        const res = await this.request<{ todos?: SessionTodo[] }>(
          "GET",
          `/api/sessions/${encodeURIComponent(sessionId)}/todos`,
        );
        return Array.isArray(res?.todos) ? res.todos : [];
      },
    );
  }

  // #5 Read-only Workspace File Tree & File Preview
  async listSessionFileTree(
    sessionId: string,
    dir = "",
    depth = 2,
  ): Promise<SessionFileTreeResponse> {
    const qs = new URLSearchParams();
    if (dir) qs.set("dir", dir);
    if (Number.isFinite(depth)) qs.set("depth", String(depth));
    const res = await this.request<SessionFileTreeResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/files/tree?${qs.toString()}`,
    );
    return {
      projectPath: res?.projectPath ?? null,
      entries: Array.isArray(res?.entries) ? res.entries : [],
    };
  }

  async readSessionFile(sessionId: string, path: string): Promise<SessionFileReadResponse> {
    const qs = new URLSearchParams({ path });
    const res = await this.request<SessionFileReadResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/files/read?${qs.toString()}`,
      { timeoutMs: 20_000 },
    );
    return {
      path: typeof res?.path === "string" ? res.path : path,
      content: typeof res?.content === "string" ? res.content : "",
      truncated: Boolean(res?.truncated),
      ...(typeof res?.language === "string" ? { language: res.language } : {}),
    };
  }

  async readSessionImage(sessionId: string, path: string): Promise<SessionImageReadResponse> {
    const qs = new URLSearchParams({ path });
    const res = await this.request<SessionImageReadResponse>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/images/read?${qs.toString()}`,
      { timeoutMs: 20_000 },
    );
    return {
      ok: Boolean(res?.ok),
      dataUrl: typeof res?.dataUrl === "string" ? res.dataUrl : "",
      mimeType: typeof res?.mimeType === "string" ? res.mimeType : "image/png",
      fileName: typeof res?.fileName === "string" ? res.fileName : path,
    };
  }

  // #6 Background Processes
  async listBgProcesses(sessionId: string, all = false): Promise<BackgroundTaskSummary[]> {
    return this.requestRpcWithRestFallback<BackgroundTaskSummary[], BackgroundTaskSummary[]>(
      "bg:list",
      all ? [] : [sessionId],
      (res) => (Array.isArray(res) ? res : []),
      async () => {
        const qs = all ? "?all=1" : "";
        const res = await this.request<{ processes?: BackgroundTaskSummary[] }>(
          "GET",
          `/api/sessions/${encodeURIComponent(sessionId)}/bg${qs}`,
        );
        return Array.isArray(res?.processes) ? res.processes : [];
      },
    );
  }

  async getBgOutput(id: string): Promise<BgOutputResponse> {
    return this.requestRpcWithRestFallback<Partial<BgOutputResponse>, BgOutputResponse>(
      "bg:getOutput",
      [id],
      (res) => ({
        id: typeof res?.id === "string" ? res.id : id,
        output: typeof res?.output === "string" ? res.output : "",
        truncated: Boolean(res?.truncated),
      }),
      async () => {
        const res = await this.request<BgOutputResponse>(
          "GET",
          `/api/bg/${encodeURIComponent(id)}/output`,
        );
        return {
          id: typeof res?.id === "string" ? res.id : id,
          output: typeof res?.output === "string" ? res.output : "",
          truncated: Boolean(res?.truncated),
        };
      },
    );
  }

  async stopBgProcess(id: string): Promise<{ ok: true; id: string }> {
    return this.requestRpcWithRestFallback<unknown, { ok: true; id: string }>(
      "bg:stop",
      [id],
      () => ({ ok: true, id }),
      () =>
        this.request<{ ok: true; id: string }>("POST", `/api/bg/${encodeURIComponent(id)}/stop`, {
          body: {},
        }),
    );
  }

  // #7 Git Worktree Probe & Lightweight Git Commit
  async probeProjectWorktree(projectId: string): Promise<WorktreeProbeResult> {
    return this.request<WorktreeProbeResult>(
      "GET",
      `/api/projects/${encodeURIComponent(projectId)}/worktree/probe`,
    );
  }

  async commitSessionGit(
    sessionId: string,
    message: string,
    relPaths?: string[],
  ): Promise<GitCommitResponse> {
    return this.request<GitCommitResponse>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/git/commit`,
      {
        body: {
          message,
          ...(relPaths && relPaths.length > 0 ? { relPaths } : {}),
        },
        timeoutMs: 25_000,
      },
    );
  }

  // #8 Local Dev Preview Targets & Controlled Proxy
  async listPreviewTargets(sessionId: string): Promise<RemotePreviewTarget[]> {
    const res = await this.request<{ targets?: RemotePreviewTarget[] }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/preview/targets`,
    );
    return Array.isArray(res?.targets) ? res.targets : [];
  }

  // Interactive Remote Terminal (#8)
  async listTerminals(): Promise<{ terminals: RemoteTerminalSummary[]; allowWrite: boolean }> {
    const res = await this.request<{
      terminals?: RemoteTerminalSummary[];
      allowWrite?: boolean;
    }>("GET", "/api/terminals");
    return {
      terminals: Array.isArray(res?.terminals) ? res.terminals : [],
      allowWrite: Boolean(res?.allowWrite),
    };
  }

  async createTerminal(input?: CreateRemoteTerminalInput): Promise<RemoteTerminalSummary> {
    const body: Record<string, string> = {};
    if (typeof input === "string") {
      if (input.trim()) body.cwd = input.trim();
    } else if (input && typeof input === "object") {
      if (typeof input.cwd === "string" && input.cwd.trim()) body.cwd = input.cwd.trim();
      if (typeof input.title === "string" && input.title.trim()) body.title = input.title.trim();
      if (typeof input.projectId === "string" && input.projectId.trim()) {
        body.projectId = input.projectId.trim();
      }
      if (typeof input.sessionId === "string" && input.sessionId.trim()) {
        body.sessionId = input.sessionId.trim();
      }
    }
    return this.requestRpcWithRestFallback<RemoteTerminalSummary, RemoteTerminalSummary>(
      "terminal:create",
      [Object.keys(body).length > 0 ? body : undefined],
      (res) => res,
      async () => {
        const res = await this.request<{ terminal: RemoteTerminalSummary }>(
          "POST",
          "/api/terminals",
          {
            body,
          },
        );
        return res.terminal;
      },
    );
  }

  async getTerminalOutput(
    id: string,
    options?: { sinceSeq?: number | null },
  ): Promise<RemoteTerminalOutputResponse> {
    const qs = new URLSearchParams();
    if (
      typeof options?.sinceSeq === "number" &&
      Number.isFinite(options.sinceSeq) &&
      options.sinceSeq >= 0
    ) {
      qs.set("sinceSeq", String(Math.floor(options.sinceSeq)));
    }
    const query = qs.toString();
    const suffix = query ? `?${query}` : "";
    return this.request<RemoteTerminalOutputResponse>(
      "GET",
      `/api/terminals/${encodeURIComponent(id)}/output${suffix}`,
    );
  }

  async writeTerminal(id: string, data: string, options?: { raw?: boolean }): Promise<void> {
    await this.requestRpcWithRestFallback<unknown, void>(
      options?.raw ? "terminal:writeRaw" : "terminal:write",
      [id, data],
      () => undefined,
      async () => {
        await this.request("POST", `/api/terminals/${encodeURIComponent(id)}/write`, {
          body: options?.raw ? { data, raw: true } : { data },
        });
      },
    );
  }

  async interruptTerminal(id: string): Promise<void> {
    await this.requestRpcWithRestFallback<unknown, void>(
      "terminal:interrupt",
      [id],
      () => undefined,
      async () => {
        await this.request("POST", `/api/terminals/${encodeURIComponent(id)}/write`, {
          body: { interrupt: true },
        });
      },
    );
  }

  async clearTerminalBuffer(id: string): Promise<void> {
    await this.requestRpcWithRestFallback<unknown, void>(
      "terminal:clearBuffer",
      [id],
      () => undefined,
      async () => {
        await this.request("POST", `/api/terminals/${encodeURIComponent(id)}/write`, {
          body: { clear: true },
        });
      },
    );
  }

  async closeTerminal(id: string): Promise<void> {
    await this.requestRpcWithRestFallback<unknown, void>(
      "terminal:close",
      [id],
      () => undefined,
      async () => {
        await this.request("DELETE", `/api/terminals/${encodeURIComponent(id)}`);
      },
    );
  }

  buildPreviewProxyUrl(port: number, subPath = "/", ticket?: string): string {
    const normalizedSub = subPath.startsWith("/") ? subPath : `/${subPath}`;
    const base = `${this.baseUrl}/api/preview/proxy/${encodeURIComponent(String(port))}${normalizedSub}`;
    if (!ticket?.trim()) return base;
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}ticket=${encodeURIComponent(ticket.trim())}`;
  }

  async fetchPreviewHtml(port: number, subPath = "/"): Promise<PreviewContentResponse> {
    const url = this.buildPreviewProxyUrl(port, subPath);
    const headers: Record<string, string> = {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "X-AGY-Remote": "1",
    };
    if (shouldAttachDeviceIdentityHeaders(this.bridge, url)) {
      headers["X-AGY-Device-Id"] = getStableMobileDeviceId();
      headers["X-AGY-Device-Name"] = deriveMobileDeviceName(this.bridge);
    }
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    let res: { status: number; headers: Record<string, string>; body: string };
    try {
      res = await this.bridge.fetch({
        url,
        method: "GET",
        headers,
        timeoutMs: 15_000,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = /timeout|timed out|abort/i.test(msg);
      throw new MobileApiError({
        message: msg || "无法加载本地预览内容",
        status: 0,
        code: isTimeout ? "timeout" : "network",
      });
    }

    if (res.status < 200 || res.status >= 300) {
      const parsed = parseJsonSafe(res.body);
      throw new MobileApiError({
        message: extractControlPlaneErrorMessage(parsed, `预览加载失败 (HTTP ${res.status})`),
        status: res.status,
        code: classifyHttpStatus(res.status),
        details: parsed,
      });
    }

    return {
      status: res.status,
      contentType: res.headers["content-type"] ?? "text/html; charset=utf-8",
      body: res.body,
      url,
    };
  }

  async getVisualRender(visualId: string): Promise<VisualRenderContentResponse> {
    const res = await this.request<VisualRenderContentResponse>(
      "GET",
      `/api/visuals/${encodeURIComponent(visualId)}`,
      { timeoutMs: 15_000 },
    );
    const html = typeof res?.html === "string" ? res.html : "";
    return {
      ok: res?.ok !== false && html.length > 0,
      visualId: res?.visualId ?? visualId,
      html,
      ...(typeof res?.title === "string" ? { title: res.title } : {}),
      ...(typeof res?.height === "number" ? { height: res.height } : {}),
      ...(typeof res?.createdAt === "number" ? { createdAt: res.createdAt } : {}),
    };
  }

  async getComputerPolicyState(): Promise<MobileComputerUsePolicyState> {
    return this.requestRpcWithRestFallback<
      MobileComputerUsePolicyState,
      MobileComputerUsePolicyState
    >(
      "computer:getPolicyState",
      [],
      (res) => res,
      async () => {
        const res = await this.getComputerStatus();
        return res.policy;
      },
    );
  }

  async getComputerStatus(): Promise<MobileComputerStatusResponse> {
    return this.request<MobileComputerStatusResponse>("GET", "/api/computer/status");
  }

  async grantComputerLease(input?: {
    sessionId?: string | null;
    maxSteps?: number;
    ttlSeconds?: number;
  }): Promise<{ ok: boolean; policy: MobileComputerUsePolicyState }> {
    return this.requestRpcWithRestFallback<
      MobileComputerUsePolicyState | { ok?: boolean; policy: MobileComputerUsePolicyState },
      { ok: boolean; policy: MobileComputerUsePolicyState }
    >(
      "computer:requestGrant",
      [input ?? {}],
      (res) => {
        const policy =
          res && typeof res === "object" && "policy" in res && res.policy
            ? res.policy
            : (res as MobileComputerUsePolicyState);
        return { ok: true, policy };
      },
      () =>
        this.request<{ ok: boolean; policy: MobileComputerUsePolicyState }>(
          "POST",
          "/api/computer/grant",
          { body: input ?? {} },
        ),
    );
  }

  async emergencyStopComputer(): Promise<{ ok: boolean; policy: MobileComputerUsePolicyState }> {
    return this.requestRpcWithRestFallback<
      MobileComputerUsePolicyState | { ok?: boolean; policy: MobileComputerUsePolicyState },
      { ok: boolean; policy: MobileComputerUsePolicyState }
    >(
      "computer:emergencyStop",
      [],
      (res) => {
        const policy =
          res && typeof res === "object" && "policy" in res && res.policy
            ? res.policy
            : (res as MobileComputerUsePolicyState);
        return { ok: true, policy };
      },
      () =>
        this.request<{ ok: boolean; policy: MobileComputerUsePolicyState }>(
          "POST",
          "/api/computer/emergency-stop",
          { body: {} },
        ),
    );
  }

  async getLongTermMemoryConfig(): Promise<LongTermMemoryConfig | null> {
    const cfg = await this.callRpc<AppConfig>("config:get", []);
    return cfg?.longTermMemory ?? null;
  }

  async updateLongTermMemoryConfig(next: LongTermMemoryConfig): Promise<LongTermMemoryConfig> {
    const updated = await this.callRpc<AppConfig>("config:update", [{ longTermMemory: next }]);
    return updated?.longTermMemory ?? next;
  }

  async updateProjectMemory(input: {
    id: string;
    longTermMemoryEnabled?: boolean;
    longTermMemoryBankId?: string | null;
    shareBotMemory?: boolean;
  }): Promise<Project> {
    return this.callRpc<Project>("projects:update", [input]);
  }

  async testLongTermMemoryConnection(override?: {
    baseUrl?: string;
    apiKey?: string;
  }): Promise<LongTermMemoryTestResult> {
    return this.callRpc<LongTermMemoryTestResult>(
      "longTermMemory:testConnection",
      override ? [override] : [],
    );
  }

  async getLongTermMemorySecretState(): Promise<{ hasApiKey: boolean }> {
    return this.callRpc<{ hasApiKey: boolean }>("longTermMemory:getSecretState", []);
  }

  async saveLongTermMemoryApiKey(apiKey: string): Promise<{ hasApiKey: boolean }> {
    return this.callRpc<{ hasApiKey: boolean }>("longTermMemory:saveApiKey", [apiKey]);
  }

  async clearLongTermMemoryApiKey(): Promise<{ hasApiKey: boolean }> {
    return this.callRpc<{ hasApiKey: boolean }>("longTermMemory:clearApiKey", []);
  }

  async syncLongTermMemoryBankProfile(input: {
    bankId: string;
    mission?: string;
    disposition?: MemoryBotDisposition;
  }): Promise<{ ok: boolean; error?: string }> {
    return this.callRpc<{ ok: boolean; error?: string }>("longTermMemory:syncBankProfile", [input]);
  }

  async generateLongTermMemoryBotDraft(input: {
    name: string;
    description?: string;
    locale?: string;
  }): Promise<GenerateBotDraftResult> {
    return this.callRpc<GenerateBotDraftResult>("longTermMemory:generateBotDraft", [input], {
      timeoutMs: 35_000,
    });
  }

  async listLongTermMemories(input: {
    bankId: string;
    q?: string;
    type?: string;
    limit?: number;
  }): Promise<LongTermMemoryListResult> {
    return this.callRpc<LongTermMemoryListResult>("longTermMemory:listMemories", [input], {
      timeoutMs: 15_000,
    });
  }

  async recallLongTermMemories(input: {
    bankId: string;
    query: string;
    maxTokens?: number;
    budget?: LongTermMemoryBudget;
    tags?: string[];
  }): Promise<{ items: LongTermMemoryRecallItem[] }> {
    return this.callRpc<{ items: LongTermMemoryRecallItem[] }>("longTermMemory:recall", [input], {
      timeoutMs: 25_000,
    });
  }

  async reflectLongTermMemory(input: {
    bankId: string;
    query: string;
    budget?: LongTermMemoryBudget;
    context?: string;
  }): Promise<LongTermMemoryReflectResult> {
    return this.callRpc<LongTermMemoryReflectResult>("longTermMemory:reflect", [input], {
      timeoutMs: 45_000,
    });
  }

  async retainLongTermMemory(input: {
    bankId: string;
    content: string;
    context?: string;
    documentId?: string;
    tags?: string[];
    async?: boolean;
  }): Promise<{ ok: boolean; async?: boolean; operationId?: string | null; error?: string }> {
    return this.callRpc<{
      ok: boolean;
      async?: boolean;
      operationId?: string | null;
      error?: string;
    }>("longTermMemory:retain", [input], { timeoutMs: 15_000 });
  }

  async invalidateLongTermMemory(input: {
    bankId: string;
    memoryId: string;
  }): Promise<{ ok: boolean; error?: string }> {
    return this.callRpc<{ ok: boolean; error?: string }>("longTermMemory:invalidateMemory", [
      input,
    ]);
  }

  async listLongTermMentalModels(input: {
    bankId: string;
  }): Promise<{ items: LongTermMemoryMentalModel[] }> {
    return this.callRpc<{ items: LongTermMemoryMentalModel[] }>(
      "longTermMemory:listMentalModels",
      [input],
      { timeoutMs: 15_000 },
    );
  }

  async refreshLongTermMentalModel(input: {
    bankId: string;
    mentalModelId: string;
  }): Promise<{ ok: boolean; operationId?: string | null; error?: string }> {
    return this.callRpc<{ ok: boolean; operationId?: string | null; error?: string }>(
      "longTermMemory:refreshMentalModel",
      [input],
    );
  }
}

export function createApiClient(options: MobileApiClientOptions): MobileApiClient {
  return new MobileApiClient(options);
}
