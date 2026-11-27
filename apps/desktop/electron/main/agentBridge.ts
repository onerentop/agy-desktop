import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AcpSessionPool,
  type AgyProfile,
  AntigravityAuthManager,
  normalizeRelativeReadPath,
  prepareProfile,
  probeAgyBinaryStatus,
  resolveAgyBinary,
  sweepStaleTempDirs,
} from "@agy-desktop/antigravity-acp";
import {
  type AcpNormalizedEvent,
  type AgyBinaryStatus,
  type AppConfig,
  AppConfigSchema,
  type AuthStatus,
  type ModelOption,
  type PendingAskRequest,
  type PendingPermissionRequest,
  type PermissionMode,
  type PlanApproval,
  type QueuedPromptItem,
  type SendPromptInput,
  type SlashCommand,
} from "@agy-desktop/shared";
import { shell } from "electron";
import type { RustHostClient } from "./hostClient.ts";
import type { SecretStore } from "./secrets.ts";

const API_KEY_SECRET_NAME = "gemini-api-key";

interface PendingPermissionEntry {
  request: PendingPermissionRequest;
  resolve: (res: { decision: "allow_once" | "allow_session" | "deny"; optionId?: string }) => void;
}

interface PendingAskEntry {
  request: PendingAskRequest;
  resolve: (res: { optionIds: string[] }) => void;
}

interface TurnAccumulator {
  turnId: string;
  sessionId: string;
  projectPath: string | null;
  preTreeOid: string | null;
  isPlanTurn: boolean;
  textBlockId: string | null;
  textContent: string;
  thinkingBlockId: string | null;
  thinkingContent: string;
  toolBlockIds: Map<string, string>;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
}

export class AgentBridge {
  private readonly host: RustHostClient;
  private readonly secrets: SecretStore;
  private readonly profile: AgyProfile;
  private readonly pool = new AcpSessionPool();
  private readonly authManager = new AntigravityAuthManager();
  private readonly emitEvent: (event: AcpNormalizedEvent) => void;

  private readonly pendingPermissions = new Map<string, PendingPermissionEntry>();
  private readonly pendingAsks = new Map<string, PendingAskEntry>();
  private readonly activeTurns = new Map<string, TurnAccumulator>();
  private readonly promptQueues = new Map<string, QueuedPromptItem[]>();

  constructor(options: {
    userDataDir: string;
    host: RustHostClient;
    secrets: SecretStore;
    emitEvent: (event: AcpNormalizedEvent) => void;
  }) {
    this.host = options.host;
    this.secrets = options.secrets;
    this.profile = prepareProfile(options.userDataDir, "default");
    this.emitEvent = options.emitEvent;
    sweepStaleTempDirs();
  }

  async getConfig(): Promise<AppConfig> {
    const raw = await this.host.call("config.getAll", {});
    return AppConfigSchema.parse(raw);
  }

  async updateConfig(patch: Partial<AppConfig>): Promise<AppConfig> {
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) {
        await this.host.call("config.set", { key, value });
      }
    }
    return await this.getConfig();
  }

  async getBinaryStatus(): Promise<AgyBinaryStatus> {
    const cfg = await this.getConfig();
    return await probeAgyBinaryStatus(cfg.agyBinaryOverride);
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cfg = await this.getConfig();
    const hasApiKey = this.secrets.has(API_KEY_SECRET_NAME);
    const hasOAuth = this.authManager.hasOAuthToken(this.profile);
    return {
      method: cfg.authMethod,
      authenticated: cfg.authMethod === "gemini-api-key" ? hasApiKey : hasOAuth,
      hasApiKey,
      hasOAuthToken: hasOAuth,
      profileDir: this.profile.geminiHome,
      pendingAuthUrl: this.authManager.pendingAuthUrl,
      loginInProgress: this.authManager.isLoginInProgress,
    };
  }

  async startOAuthLogin(): Promise<{ authUrl: string }> {
    const cfg = await this.getConfig();
    const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
    if (!resolved.found || !resolved.path) {
      throw new Error("未找到 agy 可执行文件，请在设置中配置路径或先安装 Antigravity CLI。");
    }
    await this.updateConfig({ authMethod: "oauth-personal" });
    const res = await this.authManager.startOAuthLogin({
      binaryPath: resolved.path,
      profile: this.profile,
    });
    void shell.openExternal(res.authUrl);
    return res;
  }

  async submitOAuthCode(codeOrUrl: string): Promise<{ ok: boolean; error?: string }> {
    return await this.authManager.submitOAuthCode(codeOrUrl);
  }

  async cancelOAuthLogin(): Promise<void> {
    await this.authManager.cancelLogin();
  }

  async saveApiKey(apiKey: string): Promise<{ ok: true }> {
    this.secrets.set(API_KEY_SECRET_NAME, apiKey);
    await this.updateConfig({ authMethod: "gemini-api-key" });
    await this.pool.stopAll();
    return { ok: true };
  }

  async logout(): Promise<{ ok: true }> {
    await this.pool.stopAll();
    await this.authManager.logout(this.profile);
    this.secrets.delete(API_KEY_SECRET_NAME);
    return { ok: true };
  }

  async refreshModels(): Promise<{ models: ModelOption[]; commands: SlashCommand[] }> {
    const cfg = await this.getConfig();
    const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
    if (!resolved.found || !resolved.path) {
      throw new Error("未找到 agy 可执行文件。");
    }
    const probeSessionId = "__model-probe__";
    const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-probe-"));
    try {
      const { started } = await this.pool.ensureStarted({
        sessionId: probeSessionId,
        cwd: tempCwd,
        binaryPath: resolved.path,
        profile: this.profile,
        authMethod: cfg.authMethod,
        apiKey: this.secrets.get(API_KEY_SECRET_NAME),
        callbacks: this.makeCallbacks(),
      });
      const models = started?.models ?? [];
      const commands = started?.commands ?? [];
      if (models.length > 0) {
        await this.updateConfig({
          cachedModels: models,
          ...(cfg.defaultModelId
            ? {}
            : { defaultModelId: started?.currentModelId ?? models[0]?.id ?? null }),
          ...(cfg.defaultThoughtLevel
            ? {}
            : { defaultThoughtLevel: started?.currentThoughtLevel ?? null }),
        });
      }
      return { models, commands };
    } finally {
      await this.pool.closeSession(probeSessionId);
      fs.rmSync(tempCwd, { recursive: true, force: true });
    }
  }

  getPendingPermissionsForSession(sessionId: string): PendingPermissionRequest[] {
    return [...this.pendingPermissions.values()]
      .filter((e) => e.request.sessionId === sessionId)
      .map((e) => e.request);
  }

  getPendingAsksForSession(sessionId: string): PendingAskRequest[] {
    return [...this.pendingAsks.values()]
      .filter((e) => e.request.sessionId === sessionId)
      .map((e) => e.request);
  }

  getQueuedPromptsForSession(sessionId: string): QueuedPromptItem[] {
    return [...(this.promptQueues.get(sessionId) ?? [])];
  }

  removeQueuedPrompt(sessionId: string, queueItemId: string): void {
    const prev = this.promptQueues.get(sessionId);
    if (!prev) return;
    const next = prev.filter((item) => item.id !== queueItemId);
    if (next.length === 0) {
      this.promptQueues.delete(sessionId);
    } else {
      this.promptQueues.set(sessionId, next);
    }
    this.emitEvent({ type: "queue_updated", sessionId, queue: next });
  }

  async respondPermission(input: {
    requestId: string;
    decision: "allow_once" | "allow_session" | "deny";
    optionId?: string;
  }): Promise<void> {
    const entry = this.pendingPermissions.get(input.requestId);
    if (!entry) return;
    this.pendingPermissions.delete(input.requestId);

    if (input.decision === "allow_session") {
      await this.host.call("permission.recordGrant", {
        sessionId: entry.request.sessionId,
        scope: "session",
        toolKey: entry.request.toolKey,
        decision: "allow",
      });
    }

    await this.host.call("transcript.appendBlock", {
      sessionId: entry.request.sessionId,
      turnId: this.activeTurns.get(entry.request.sessionId)?.turnId ?? null,
      role: "system",
      kind: "permission",
      payload: {
        toolTitle: entry.request.toolTitle,
        toolKind: entry.request.toolKind,
        toolKey: entry.request.toolKey,
        decision: input.decision,
      },
    });

    entry.resolve({ decision: input.decision, optionId: input.optionId });
  }

  async respondAsk(input: {
    requestId: string;
    optionIds: string[];
    customAnswer?: string;
  }): Promise<void> {
    const entry = this.pendingAsks.get(input.requestId);
    if (!entry) return;
    this.pendingAsks.delete(input.requestId);

    const trimmedCustom = input.customAnswer?.trim();
    await this.host.call("transcript.appendBlock", {
      sessionId: entry.request.sessionId,
      turnId: this.activeTurns.get(entry.request.sessionId)?.turnId ?? null,
      role: "user",
      kind: "ask",
      payload: {
        title: entry.request.title,
        prompt: entry.request.prompt,
        selectedOptionIds: input.optionIds,
        ...(trimmedCustom ? { customAnswer: trimmedCustom } : {}),
        declined: input.optionIds.length === 0 && !trimmedCustom,
      },
    });

    entry.resolve({ optionIds: input.optionIds });

    // If the user provided a custom free-text answer without picking a predefined option,
    // follow up with a steer/queued prompt so the agent receives the custom text.
    if (trimmedCustom && input.optionIds.length === 0) {
      void this.sendPrompt({
        sessionId: entry.request.sessionId,
        text: trimmedCustom,
        steer: true,
      }).catch(() => {});
    }
  }

  async resolvePlan(input: {
    approvalId: string;
    decision: "approved" | "rejected";
    permissionMode?: PermissionMode;
  }): Promise<PlanApproval> {
    const resolved = await this.host.call("plan.resolve", {
      id: input.approvalId,
      status: input.decision,
      approvedPermissionMode: input.permissionMode ?? null,
    });

    if (input.decision === "approved") {
      // Automatically trigger execution turn now that the session switched to Agent mode.
      void this.sendPrompt({
        sessionId: resolved.sessionId,
        text: `The plan "${resolved.title}" has been approved. Please proceed with implementing it now.`,
      });
    }

    return resolved;
  }

  async sendPrompt(input: SendPromptInput): Promise<{ turnId: string; queued?: boolean }> {
    const session = await this.host.call("session.get", { id: input.sessionId });
    if (!session) {
      throw new Error(`Session not found: ${input.sessionId}`);
    }

    // If a turn is already active on this session, steer when explicitly requested (Alt+Enter),
    // otherwise enqueue into the visible prompt queue.
    const existingRuntime = this.pool.get(input.sessionId);
    if (this.activeTurns.has(input.sessionId)) {
      if (input.steer && existingRuntime?.isRunning && existingRuntime.canSteer) {
        await this.host.call("transcript.appendBlock", {
          sessionId: input.sessionId,
          turnId: this.activeTurns.get(input.sessionId)?.turnId ?? null,
          role: "user",
          kind: "text",
          payload: { text: input.text, steered: true },
        });
        void existingRuntime
          .sendPrompt(
            this.activeTurns.get(input.sessionId)?.turnId ?? "steer",
            input.text,
            input.attachments,
            { isSteer: true },
          )
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            this.emitEvent({
              type: "error",
              sessionId: input.sessionId,
              message: `Steer failed: ${message}`,
              code: "steer_failed",
            });
          });
        return { turnId: this.activeTurns.get(input.sessionId)?.turnId ?? "steer" };
      }

      const queue = this.promptQueues.get(input.sessionId) ?? [];
      const item: QueuedPromptItem = {
        id: crypto.randomUUID(),
        text: input.text,
        attachments: input.attachments ?? [],
        createdAt: Date.now(),
      };
      const nextQueue = [...queue, item];
      this.promptQueues.set(input.sessionId, nextQueue);
      this.emitEvent({ type: "queue_updated", sessionId: input.sessionId, queue: nextQueue });
      return { turnId: item.id, queued: true };
    }

    return await this.executeTurn(input);
  }

  private async executeTurn(input: SendPromptInput): Promise<{ turnId: string }> {
    const cfg = await this.getConfig();
    const session = await this.host.call("session.get", { id: input.sessionId });
    if (!session) throw new Error("Session not found");

    const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
    if (!resolved.found || !resolved.path) {
      throw new Error("未找到 agy 可执行文件，请先在 Settings 中配置 Antigravity CLI 路径。");
    }

    let projectPath: string | null = null;
    if (session.projectId) {
      const projects = await this.host.call("project.list", { includeArchived: true });
      const proj = projects.find((p) => p.id === session.projectId);
      projectPath = proj?.rootPath ?? null;
    }
    const cwd = projectPath ?? os.tmpdir();

    // 1. Capture pre-turn Git tree snapshot (only for Git projects)
    let preTreeOid: string | null = null;
    if (projectPath) {
      try {
        const snap = await this.host.call("review.capturePreTurn", { projectPath });
        preTreeOid = snap.treeOid;
      } catch {
        // non-fatal
      }
    }

    // 2. Start turn & persist user message block in Rust SQLite
    const turn = await this.host.call("turn.start", {
      sessionId: input.sessionId,
      preTreeOid,
    });

    await this.host.call("transcript.appendBlock", {
      sessionId: input.sessionId,
      turnId: turn.id,
      role: "user",
      kind: "text",
      payload: {
        text: input.text,
        attachments: input.attachments ?? [],
      },
    });

    // Auto-title first turn
    if (session.title === "New Session" && input.text.trim()) {
      const autoTitle = input.text.trim().replace(/\s+/g, " ").slice(0, 48);
      await this.host.call("session.update", { id: session.id, title: autoTitle });
    }

    const acc: TurnAccumulator = {
      turnId: turn.id,
      sessionId: input.sessionId,
      projectPath,
      preTreeOid,
      isPlanTurn: session.mode === "plan",
      textBlockId: null,
      textContent: "",
      thinkingBlockId: null,
      thinkingContent: "",
      toolBlockIds: new Map(),
      inputTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
    };
    this.activeTurns.set(input.sessionId, acc);

    // 3. Run ACP prompt asynchronously so IPC returns immediately with turnId
    void (async () => {
      try {
        const { runtime, started } = await this.pool.ensureStarted({
          sessionId: input.sessionId,
          cwd,
          binaryPath: resolved.path ?? "agy",
          profile: this.profile,
          authMethod: cfg.authMethod,
          apiKey: this.secrets.get(API_KEY_SECRET_NAME),
          resumeAcpSessionId: session.acpSessionId,
          callbacks: this.makeCallbacks(),
        });

        if (started) {
          await this.host.call("session.update", {
            id: session.id,
            acpSessionId: started.acpSessionId,
          });
          if (started.models.length > 0) {
            await this.updateConfig({ cachedModels: started.models });
          }
        }

        // Apply model / thought level selection if specified
        const desiredModel = session.modelId ?? cfg.defaultModelId;
        if (desiredModel) {
          await runtime.setModel(desiredModel).catch(() => {});
        }
        const desiredThought = session.thoughtLevel ?? cfg.defaultThoughtLevel;
        if (desiredThought) {
          await runtime.setThoughtLevel(desiredThought).catch(() => {});
        }

        const effectivePrompt =
          session.mode === "plan"
            ? `[PLAN MODE] Inspect the workspace and produce a clear, concrete implementation plan in Markdown. Do NOT edit files or execute destructive commands until the user approves the plan.\n\nUser request:\n${input.text}`
            : session.mode === "goal" && !input.text.startsWith("/goal")
              ? `/goal ${input.text}`
              : input.text;

        const res = await runtime.sendPrompt(turn.id, effectivePrompt, input.attachments);
        await this.finalizeTurn(acc, res.stopReason === "cancelled" ? "cancelled" : "completed");
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.emitEvent({
          type: "error",
          sessionId: input.sessionId,
          message,
        });
        await this.host.call("transcript.appendBlock", {
          sessionId: input.sessionId,
          turnId: turn.id,
          role: "system",
          kind: "text",
          payload: { text: `Error: ${message}`, isError: true },
        });
        await this.finalizeTurn(acc, "error");
      }
    })();

    return { turnId: turn.id };
  }

  private async finalizeTurn(
    acc: TurnAccumulator,
    status: "completed" | "cancelled" | "error",
  ): Promise<void> {
    this.activeTurns.delete(acc.sessionId);

    // Flush final text/thinking blocks
    if (acc.textBlockId && acc.textContent) {
      await this.host
        .call("transcript.updateBlock", {
          id: acc.textBlockId,
          payload: { text: acc.textContent },
        })
        .catch(() => {});
    }
    if (acc.thinkingBlockId && acc.thinkingContent) {
      await this.host
        .call("transcript.updateBlock", {
          id: acc.thinkingBlockId,
          payload: { text: acc.thinkingContent },
        })
        .catch(() => {});
    }

    // Capture post-turn review snapshots
    let postTreeOid: string | null = null;
    if (acc.projectPath && acc.preTreeOid) {
      try {
        const res = await this.host.call("review.capturePostTurn", {
          sessionId: acc.sessionId,
          turnId: acc.turnId,
          projectPath: acc.projectPath,
          preTreeOid: acc.preTreeOid,
        });
        postTreeOid = res.postTreeOid;
      } catch {
        // non-fatal
      }
    }

    await this.host
      .call("turn.finish", {
        turnId: acc.turnId,
        status,
        postTreeOid,
        inputTokens: acc.inputTokens,
        outputTokens: acc.outputTokens,
        thinkingTokens: acc.thinkingTokens,
      })
      .catch(() => {});

    // If this was a Plan mode turn that produced a plan, create a pending PlanApproval
    if (acc.isPlanTurn && status === "completed" && acc.textContent.trim().length > 0) {
      await this.host
        .call("plan.createPending", {
          sessionId: acc.sessionId,
          turnId: acc.turnId,
          title: "Implementation Plan",
          planMarkdown: acc.textContent,
        })
        .catch(() => {});
    }

    // Drain queued prompts for this session
    const queue = this.promptQueues.get(acc.sessionId);
    if (queue && queue.length > 0 && status !== "cancelled") {
      const [next, ...rest] = queue;
      if (rest.length === 0) {
        this.promptQueues.delete(acc.sessionId);
      } else {
        this.promptQueues.set(acc.sessionId, rest);
      }
      this.emitEvent({ type: "queue_updated", sessionId: acc.sessionId, queue: rest });
      if (next) {
        void this.executeTurn({
          sessionId: acc.sessionId,
          text: next.text,
          attachments: next.attachments,
        });
      }
    }
  }

  async cancelTurn(sessionId: string): Promise<void> {
    if (this.promptQueues.has(sessionId)) {
      this.promptQueues.delete(sessionId);
      this.emitEvent({ type: "queue_updated", sessionId, queue: [] });
    }
    // Reject pending permissions/asks for this session so the runtime unblocks cleanly
    for (const [reqId, entry] of this.pendingPermissions) {
      if (entry.request.sessionId === sessionId) {
        this.pendingPermissions.delete(reqId);
        entry.resolve({ decision: "deny" });
      }
    }
    for (const [reqId, entry] of this.pendingAsks) {
      if (entry.request.sessionId === sessionId) {
        this.pendingAsks.delete(reqId);
        entry.resolve({ optionIds: [] });
      }
    }
    const runtime = this.pool.get(sessionId);
    if (runtime) {
      await runtime.cancel();
    }
  }

  async closeSession(sessionId: string): Promise<void> {
    await this.cancelTurn(sessionId);
    await this.pool.closeSession(sessionId);
  }

  async shutdown(): Promise<void> {
    await this.authManager.cancelLogin();
    await this.pool.stopAll();
  }

  private makeCallbacks() {
    return {
      onEvent: (event: AcpNormalizedEvent) => {
        this.emitEvent(event);
        void this.persistStreamEvent(event);
      },
      evaluatePermission: async (input: {
        sessionId: string;
        toolKind: string;
        toolTitle: string;
        rawInput?: Record<string, unknown>;
      }) => {
        return await this.host.call("permission.evaluate", input);
      },
      awaitUserPermission: async (request: PendingPermissionRequest) => {
        return await new Promise<{
          decision: "allow_once" | "allow_session" | "deny";
          optionId?: string;
        }>((resolve) => {
          this.pendingPermissions.set(request.requestId, { request, resolve });
        });
      },
      awaitUserAsk: async (request: PendingAskRequest) => {
        return await new Promise<{ optionIds: string[] }>((resolve) => {
          this.pendingAsks.set(request.requestId, { request, resolve });
        });
      },
      readWorkspaceTextFile: async (input: {
        sessionId: string;
        cwd: string;
        filePath: string;
      }) => {
        const rel = normalizeRelativeReadPath(input.cwd, input.filePath);
        const res = await this.host.call("files.readText", {
          projectPath: input.cwd,
          relPath: rel,
        });
        return res.content;
      },
    };
  }

  private async persistStreamEvent(event: AcpNormalizedEvent): Promise<void> {
    if (event.type === "text_delta") {
      const acc = this.activeTurns.get(event.sessionId);
      if (!acc) return;
      acc.textContent += event.delta;
      if (!acc.textBlockId) {
        const block = await this.host
          .call("transcript.appendBlock", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            role: "assistant",
            kind: "text",
            payload: { text: acc.textContent },
          })
          .catch(() => null);
        if (block) acc.textBlockId = block.id;
      }
    } else if (event.type === "thinking_delta") {
      const acc = this.activeTurns.get(event.sessionId);
      if (!acc) return;
      acc.thinkingContent += event.delta;
      if (!acc.thinkingBlockId) {
        const block = await this.host
          .call("transcript.appendBlock", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            role: "assistant",
            kind: "thinking",
            payload: { text: acc.thinkingContent },
          })
          .catch(() => null);
        if (block) acc.thinkingBlockId = block.id;
      }
    } else if (event.type === "tool_call") {
      const acc = this.activeTurns.get(event.sessionId);
      if (!acc) return;
      const payload = {
        toolCallId: event.toolCallId,
        title: event.title,
        kind: event.kind,
        status: event.status,
        rawInput: event.rawInput,
        output: event.output,
        changedPaths: event.changedPaths,
      };
      const existingId = acc.toolBlockIds.get(event.toolCallId);
      if (existingId) {
        await this.host.call("transcript.updateBlock", { id: existingId, payload }).catch(() => {});
      } else {
        const block = await this.host
          .call("transcript.appendBlock", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            role: "assistant",
            kind: "tool_call",
            payload,
          })
          .catch(() => null);
        if (block) acc.toolBlockIds.set(event.toolCallId, block.id);
      }
    } else if (event.type === "usage_updated") {
      const acc = this.activeTurns.get(event.sessionId);
      if (!acc) return;
      acc.inputTokens = event.inputTokens;
      acc.outputTokens = event.outputTokens;
      acc.thinkingTokens = event.thinkingTokens;
    }
  }
}
