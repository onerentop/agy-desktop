import { execFile } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import {
  AcpAuthenticationRequiredError,
  AcpProcessHost,
  type AgyProfile,
  buildTerminalAuthInvocation,
  killProcessTree,
  mergeBackendConfigs,
  resolveAgySpawnSpec,
  resolveBackendLogicalCommand,
  resolveBackendSpawnSpec,
  validateElicitationUrl,
} from "@agy-desktop/antigravity-acp";
import type {
  AcpAuthMethod,
  AcpNormalizedEvent,
  AgentBackendConfig,
  AgentBackendStatus,
  AppConfig,
  BackendAuthFlowState,
  ModelOption,
  OfficialQuotaSnapshot,
  SlashCommand,
} from "@agy-desktop/shared";
import { shell } from "../hostPlatform.ts";
import { BackendAuthProcessHelper } from "./backendAuthProcess.ts";
import type { AuthTerminalLauncher, BackendAuthFlowEntry, BackendAuthMetaEntry } from "./types.ts";

export interface BackendAuthFlowContext {
  readonly userDataDir: string;
  readonly bridgesRootDir: string;
  readonly acpToolsRootDir: string;
  readonly authFlowsByBackend: Map<string, BackendAuthFlowEntry>;
  readonly backendAuthMeta: Map<string, BackendAuthMetaEntry>;
  readonly officialQuotaByBackend: Map<string, OfficialQuotaSnapshot>;
  readonly claudeQuotaCooldownByBackend: Map<string, number>;
  readonly claudeQuotaTierByBackend: Map<string, string>;
  getAuthTerminalLauncher: () => AuthTerminalLauncher | null;
  clearBackendStatusCache: () => void;
  emitEvent: (event: AcpNormalizedEvent) => void;
  getConfig: (forceRefresh?: boolean) => Promise<AppConfig>;
  updateConfig: (patch: Partial<AppConfig>) => Promise<AppConfig>;
  resolveBackendById: (backendId: string, cfg: AppConfig) => AgentBackendConfig;
  resolveNonAgyBackendProfile: (backendId: string) => AgyProfile;
  prepareBackendAuthEnv: (backendId: string) => Promise<{
    cwd: string;
    envOverrides: Record<string, string>;
    commandHint: string;
    label: string;
  }>;
  saveBackend: (config: AgentBackendConfig) => Promise<AgentBackendStatus>;
  invalidateRuntimes: (options?: { backendId?: string }) => Promise<void>;
  verifyBackendAuth: (backendId: string) => Promise<BackendAuthFlowState>;
  refreshBackendModels: (
    backendId: string,
    options?: { force?: boolean; background?: boolean },
  ) => Promise<{
    models: ModelOption[];
    commands: SlashCommand[];
    currentModelId: string | null;
    currentThoughtLevel: string | null;
  }>;
}

export class BackendAuthController {
  private readonly ctx: BackendAuthFlowContext;
  readonly processHelper: BackendAuthProcessHelper;

  constructor(ctx: BackendAuthFlowContext) {
    this.ctx = ctx;
    this.processHelper = new BackendAuthProcessHelper({
      authFlowsByBackend: ctx.authFlowsByBackend,
      emitBackendAuthFlow: (state, attemptId) => this.emitBackendAuthFlow(state, attemptId),
      verifyBackendAuth: (backendId) => this.ctx.verifyBackendAuth(backendId),
    });
  }

  emitBackendAuthFlow(
    state: Omit<BackendAuthFlowState, "commandHint" | "availableMethods" | "acceptsAuthCode"> & {
      commandHint?: string | null;
      availableMethods?: AcpAuthMethod[];
      acceptsAuthCode?: boolean;
    },
    attemptId?: string,
  ): BackendAuthFlowState {
    const normalized: BackendAuthFlowState = {
      ...state,
      commandHint: state.commandHint ?? null,
      acceptsAuthCode: state.acceptsAuthCode ?? false,
      availableMethods:
        state.availableMethods ?? this.ctx.backendAuthMeta.get(state.backendId)?.authMethods ?? [],
    };
    const existing = this.ctx.authFlowsByBackend.get(state.backendId);
    if (existing) {
      if (attemptId) {
        existing.attemptId = attemptId;
      }
      existing.state = normalized;
    } else {
      this.ctx.authFlowsByBackend.set(state.backendId, {
        attemptId: attemptId ?? crypto.randomUUID(),
        state: normalized,
      });
    }
    this.ctx.emitEvent({ type: "backend_auth_updated", state: normalized });
    return normalized;
  }

  async cleanupBackendAuthFlow(backendId: string): Promise<void> {
    const active = this.ctx.authFlowsByBackend.get(backendId);
    if (!active) return;
    active.unsubTerminalExit?.();
    active.unsubTerminalExit = undefined;
    if (active.pendingUrlPrompt) {
      active.pendingUrlPrompt.resolve({ action: "decline" });
      active.pendingUrlPrompt = undefined;
    }
    if (active.authChild) {
      const child = active.authChild;
      active.authChild = undefined;
      if (child.pid) {
        await killProcessTree(child.pid).catch(() => {});
      }
    }
    if (active.host) {
      await active.host.stop().catch(() => {});
      active.host = undefined;
    }
  }

  async startBackendAuth(input: {
    backendId: string;
    methodId?: string | null;
    discoverOnly?: boolean;
    preferExternalTerminal?: boolean;
  }): Promise<BackendAuthFlowState> {
    const backendId = input.backendId?.trim();
    if (!backendId) {
      throw new Error("Backend id is required.");
    }
    await this.cleanupBackendAuthFlow(backendId);
    const attemptId = crypto.randomUUID();
    const startingState: BackendAuthFlowState = {
      backendId,
      phase: "starting",
      flowId: null,
      methodId: input.methodId ?? null,
      authUrl: null,
      terminalId: null,
      commandHint: null,
      acceptsAuthCode: false,
      requiredEnvVars: [],
      availableMethods: this.ctx.backendAuthMeta.get(backendId)?.authMethods ?? [],
      link: null,
      message: "正在初始化 ACP 鉴权能力探测...",
    };
    this.emitBackendAuthFlow(startingState, attemptId);

    const cfg = await this.ctx.getConfig();
    const target = this.ctx.resolveBackendById(backendId, cfg);
    const spawnOverride = resolveBackendSpawnSpec(target, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.ctx.userDataDir, "backend-profiles"),
      bridgesRootDir: this.ctx.bridgesRootDir,
      acpToolsRootDir: this.ctx.acpToolsRootDir,
    });

    const host = new AcpProcessHost({
      binaryPath: spawnOverride.command,
      profile: this.ctx.resolveNonAgyBackendProfile(target.id),
      authMethod: "oauth-personal",
      backendId: target.id,
      backendKind: target.kind,
      spawnOverride,
      skipInitialAuth: true,
      networkProxy: cfg.networkProxy,
      includeDefaultCustomizations: false,
      onUrlElicitation: async (req) => {
        const flowId = req.elicitationId || crypto.randomUUID();
        return await new Promise<{ action: "accept" | "decline" }>((resolve) => {
          const entry = this.ctx.authFlowsByBackend.get(backendId);
          if (!entry || entry.attemptId !== attemptId || entry.state.phase === "cancelled") {
            resolve({ action: "decline" });
            return;
          }
          entry.pendingUrlPrompt = { flowId, authUrl: req.url, resolve };
          this.emitBackendAuthFlow({
            backendId,
            phase: "waiting",
            flowId,
            methodId: entry.state.methodId,
            authUrl: req.url,
            terminalId: null,
            commandHint: null,
            requiredEnvVars: [],
            availableMethods: this.ctx.backendAuthMeta.get(backendId)?.authMethods ?? [],
            link: null,
            message: req.message || "请在浏览器中打开下方授权链接完成登录",
          });
        });
      },
    });

    const initialFlowEntry = this.ctx.authFlowsByBackend.get(backendId);
    if (initialFlowEntry && initialFlowEntry.attemptId === attemptId) {
      initialFlowEntry.host = host;
    }

    let readyTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const readyPromise = host.ensureReady();
      readyPromise.catch(() => {});
      await Promise.race([
        readyPromise,
        new Promise<never>((_, reject) => {
          readyTimer = setTimeout(
            () =>
              reject(
                new Error(
                  "ACP 鉴权初始化超时 (45s)，请检查 CLI 可执行文件、代理配置或单文件自解压冷启动耗时。",
                ),
              ),
            45_000,
          );
        }),
      ]);
    } catch (err) {
      await host.stop().catch(() => {});
      const cur = this.ctx.authFlowsByBackend.get(backendId);
      if (cur?.host === host) cur.host = undefined;
      if (cur && cur.attemptId === attemptId && cur.state.phase === "cancelled") {
        return cur.state;
      }
      return this.emitBackendAuthFlow({
        backendId,
        phase: "failed",
        flowId: null,
        methodId: null,
        authUrl: null,
        terminalId: null,
        commandHint: null,
        requiredEnvVars: [],
        link: null,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (readyTimer) clearTimeout(readyTimer);
    }

    const curAfterReady = this.ctx.authFlowsByBackend.get(backendId);
    if (
      !curAfterReady ||
      curAfterReady.attemptId !== attemptId ||
      curAfterReady.state.phase === "cancelled"
    ) {
      await host.stop().catch(() => {});
      return (
        curAfterReady?.state ?? {
          backendId,
          phase: "cancelled",
          flowId: null,
          methodId: null,
          authUrl: null,
          terminalId: null,
          commandHint: null,
          acceptsAuthCode: false,
          requiredEnvVars: [],
          availableMethods: [],
          link: null,
          message: "已取消鉴权",
        }
      );
    }

    const methods = this.processHelper.augmentBuiltinEnvAuthMethods(target.kind, host.authMethods);
    this.ctx.backendAuthMeta.set(backendId, {
      authState: this.ctx.backendAuthMeta.get(backendId)?.authState ?? "unverified",
      authMethods: methods,
      canLogout: host.supportsLogout,
      agentVersion: host.agentVersion,
      nativeSessions: {
        canList: host.supportsListSessions,
        canLoad: host.supportsLoadSession,
        canResume: host.supportsResumeSession,
        canDelete: host.supportsDeleteSession,
      },
    });
    this.ctx.emitEvent({ type: "backends_updated" });

    const preferredId = input.methodId?.trim() || target.authMethodId?.trim() || null;
    const chosen =
      (preferredId ? methods.find((m) => m.id === preferredId) : undefined) ??
      methods.find((m) => m.type === "agent") ??
      methods.find((m) => m.type === "terminal") ??
      methods.find((m) => m.type === "env_var") ??
      methods[0];

    let logicalCmd: ReturnType<typeof resolveBackendLogicalCommand> | null = null;
    try {
      logicalCmd = resolveBackendLogicalCommand(target, {
        networkProxy: cfg.networkProxy,
        profilesRootDir: path.join(this.ctx.userDataDir, "backend-profiles"),
        bridgesRootDir: this.ctx.bridgesRootDir,
        acpToolsRootDir: this.ctx.acpToolsRootDir,
      });
    } catch {
      logicalCmd = null;
    }

    const computeTerminalInvocation = (method?: AcpAuthMethod, fallbackHint?: string) => {
      if (!logicalCmd) return null;
      return buildTerminalAuthInvocation(
        logicalCmd,
        method?.args,
        method?.commandHint || fallbackHint || null,
      );
    };

    if (input.discoverOnly) {
      await host.stop().catch(() => {});
      if (chosen?.type === "env_var") {
        const requiredVars =
          chosen.envVarNames && chosen.envVarNames.length > 0 ? chosen.envVarNames : ["API_KEY"];
        return this.emitBackendAuthFlow({
          backendId,
          phase: "waiting",
          flowId: chosen.id,
          methodId: chosen.id,
          authUrl: null,
          terminalId: null,
          commandHint: null,
          requiredEnvVars: requiredVars,
          availableMethods: methods,
          link: chosen.link ?? null,
          message: chosen.description || "请填写并保存以下鉴权环境变量（将加密保存）",
        });
      }
      const authEnv = await this.ctx.prepareBackendAuthEnv(backendId);
      const previewInvocation =
        chosen?.type === "terminal" ? computeTerminalInvocation(chosen, authEnv.commandHint) : null;
      return this.emitBackendAuthFlow({
        backendId,
        phase: "idle",
        flowId: null,
        methodId: chosen?.id ?? null,
        authUrl: null,
        terminalId: null,
        commandHint: previewInvocation?.displayCommand ?? null,
        requiredEnvVars: [],
        availableMethods: methods,
        link: chosen?.link ?? null,
        message:
          chosen?.type === "terminal"
            ? "请选择鉴权方式，或点击下方「打开系统终端执行登录」完成登录。"
            : "请选择下方任一鉴权方式开始登录。",
      });
    }

    if (!chosen || chosen.type === "terminal") {
      await host.stop().catch(() => {});
      const authEnv = await this.ctx.prepareBackendAuthEnv(backendId);
      const invocation = computeTerminalInvocation(chosen, authEnv.commandHint);
      const mergedEnv = {
        ...(logicalCmd?.env ?? {}),
        ...authEnv.envOverrides,
        ...(chosen?.env ?? {}),
      };
      const authLauncher = this.ctx.getAuthTerminalLauncher();
      if (authLauncher) {
        const term = await authLauncher.create({
          cwd: authEnv.cwd,
          title: `Auth: ${authEnv.label}`,
          env: mergedEnv,
        });
        const unsub = authLauncher.onExit((ev) => {
          if (ev.id !== term.id) return;
          unsub();
          const active = this.ctx.authFlowsByBackend.get(backendId);
          if (active) {
            active.unsubTerminalExit = undefined;
          }
          if (
            ev.exitCode === 0 &&
            active &&
            active.attemptId === attemptId &&
            active.state.phase !== "cancelled"
          ) {
            void this.ctx.verifyBackendAuth(backendId).catch(() => {});
          }
        });
        const entry = this.ctx.authFlowsByBackend.get(backendId);
        if (entry && entry.attemptId === attemptId) {
          entry.unsubTerminalExit = unsub;
        } else {
          unsub();
        }
        const cmdHint = invocation?.displayCommand ?? (authEnv.commandHint || null);
        return this.emitBackendAuthFlow({
          backendId,
          phase: "waiting",
          flowId: term.id,
          methodId: chosen?.id ?? "terminal",
          authUrl: null,
          terminalId: term.id,
          commandHint: cmdHint,
          requiredEnvVars: [],
          availableMethods: methods,
          link: chosen?.link ?? null,
          message: cmdHint
            ? `请在终端运行登录命令（${cmdHint}），完成后将自动验证或点击「立即验证」。`
            : "请在打开的终端中完成登录，完成后点击「立即验证」。",
        });
      }

      if (!invocation) {
        return this.emitBackendAuthFlow({
          backendId,
          phase: "failed",
          flowId: null,
          methodId: chosen?.id ?? "terminal",
          authUrl: null,
          terminalId: null,
          commandHint: null,
          requiredEnvVars: [],
          availableMethods: methods,
          link: chosen?.link ?? null,
          message: "未解析到可执行登录命令，请改用 API Key 密钥配置或在设置中指定 CLI 路径。",
        });
      }

      if (
        !input.preferExternalTerminal &&
        this.processHelper.isBackgroundCliBrowserOAuthMethod(chosen)
      ) {
        const bgLaunch = this.processHelper.launchBackgroundCliOAuthProcess({
          backendId,
          attemptId,
          cwd: authEnv.cwd,
          env: mergedEnv,
          command: invocation.command,
          args: invocation.args,
          displayCommand: invocation.displayCommand,
          methodId: chosen?.id ?? "terminal",
          availableMethods: methods,
          link: chosen?.link ?? null,
        });
        if (bgLaunch.started) {
          return this.emitBackendAuthFlow({
            backendId,
            phase: "waiting",
            flowId: chosen?.id ?? "terminal",
            methodId: chosen?.id ?? "terminal",
            authUrl: null,
            terminalId: null,
            commandHint: invocation.displayCommand,
            acceptsAuthCode: true,
            requiredEnvVars: [],
            availableMethods: methods,
            link: chosen?.link ?? null,
            message: "正在唤起系统浏览器进行账号授权...",
          });
        }
      }

      const externalLaunch = this.processHelper.launchExternalAuthCommandWindow({
        backendId,
        attemptId,
        label: authEnv.label,
        cwd: authEnv.cwd,
        env: mergedEnv,
        command: invocation.command,
        args: invocation.args,
        displayCommand: invocation.displayCommand,
      });

      if (!externalLaunch.started) {
        return this.emitBackendAuthFlow({
          backendId,
          phase: "waiting",
          flowId: chosen?.id ?? "terminal",
          methodId: chosen?.id ?? "terminal",
          authUrl: null,
          terminalId: null,
          commandHint: invocation.displayCommand,
          requiredEnvVars: [],
          availableMethods: methods,
          link: chosen?.link ?? null,
          message: `请在系统终端执行：${invocation.displayCommand}，完成后点击「立即验证并同步模型」。`,
        });
      }

      return this.emitBackendAuthFlow({
        backendId,
        phase: "waiting",
        flowId: chosen?.id ?? "terminal",
        methodId: chosen?.id ?? "terminal",
        authUrl: null,
        terminalId: null,
        commandHint: invocation.displayCommand,
        requiredEnvVars: [],
        availableMethods: methods,
        link: chosen?.link ?? null,
        message: "已在系统终端窗口启动交互式登录，完成登录并关闭窗口后将自动验证并同步模型。",
      });
    }

    if (chosen.type === "env_var") {
      await host.stop().catch(() => {});
      const requiredVars =
        chosen.envVarNames && chosen.envVarNames.length > 0
          ? chosen.envVarNames
          : [
              target.kind === "claude-code"
                ? "ANTHROPIC_API_KEY"
                : target.kind === "codex"
                  ? "OPENAI_API_KEY"
                  : target.kind === "gemini-cli"
                    ? "GEMINI_API_KEY"
                    : "API_KEY",
            ];
      return this.emitBackendAuthFlow({
        backendId,
        phase: "waiting",
        flowId: chosen.id,
        methodId: chosen.id,
        authUrl: null,
        terminalId: null,
        commandHint: null,
        requiredEnvVars: requiredVars,
        availableMethods: methods,
        link: chosen.link ?? null,
        message: chosen.description || "请填写并保存以下鉴权环境变量（将加密保存）",
      });
    }

    // type === "agent"
    const flowEntry = this.ctx.authFlowsByBackend.get(backendId);
    if (flowEntry && flowEntry.attemptId === attemptId) {
      flowEntry.host = host;
    }
    this.emitBackendAuthFlow({
      backendId,
      phase: "waiting",
      flowId: chosen.id,
      methodId: chosen.id,
      authUrl: null,
      terminalId: null,
      commandHint: null,
      requiredEnvVars: [],
      availableMethods: methods,
      link: chosen.link ?? null,
      message: `正在执行 ACP 鉴权 (${chosen.name})...`,
    });

    void host
      .authenticate(chosen.id)
      .then(async () => {
        await host.stop().catch(() => {});
        const cur = this.ctx.authFlowsByBackend.get(backendId);
        if (cur?.host === host) cur.host = undefined;
        if (!cur || cur.attemptId !== attemptId || cur.state.phase === "cancelled") {
          return;
        }
        await this.ctx.verifyBackendAuth(backendId);
      })
      .catch(async (err) => {
        await host.stop().catch(() => {});
        const cur = this.ctx.authFlowsByBackend.get(backendId);
        if (cur?.host === host) cur.host = undefined;
        if (!cur || cur.attemptId !== attemptId || cur.state.phase === "cancelled") {
          return;
        }
        this.emitBackendAuthFlow({
          backendId,
          phase: "failed",
          flowId: chosen.id,
          methodId: chosen.id,
          authUrl: null,
          terminalId: null,
          commandHint: null,
          requiredEnvVars: [],
          availableMethods: methods,
          link: chosen.link ?? null,
          message: err instanceof Error ? err.message : String(err),
        });
      });

    return (
      this.ctx.authFlowsByBackend.get(backendId)?.state ?? {
        backendId,
        phase: "waiting",
        flowId: chosen.id,
        methodId: chosen.id,
        authUrl: null,
        terminalId: null,
        commandHint: null,
        acceptsAuthCode: false,
        requiredEnvVars: [],
        availableMethods: methods,
        link: chosen.link ?? null,
        message: `正在执行 ACP 鉴权 (${chosen.name})...`,
      }
    );
  }

  async respondBackendUrlAuth(input: {
    backendId: string;
    flowId: string;
    accept: boolean;
  }): Promise<BackendAuthFlowState> {
    const backendId = input.backendId.trim();
    const active = this.ctx.authFlowsByBackend.get(backendId);
    const pending = active?.pendingUrlPrompt;
    if (!active || !pending || pending.flowId !== input.flowId) {
      if (active?.state.authUrl) {
        if (!input.accept) {
          await this.cancelBackendAuth(backendId);
          return (
            this.ctx.authFlowsByBackend.get(backendId)?.state ?? {
              backendId,
              phase: "cancelled",
              flowId: null,
              methodId: null,
              authUrl: null,
              terminalId: null,
              commandHint: null,
              acceptsAuthCode: false,
              requiredEnvVars: [],
              availableMethods: [],
              link: null,
              message: "已取消浏览器授权",
            }
          );
        }
        const safeUrl = validateElicitationUrl(active.state.authUrl);
        if (safeUrl) {
          await shell.openExternal(safeUrl).catch(() => {});
        }
        return this.emitBackendAuthFlow({
          ...active.state,
          phase: "waiting",
          message: "已在浏览器打开授权页面，完成授权后将自动验证并同步模型。",
        });
      }
      return (
        active?.state ?? {
          backendId,
          phase: "idle",
          flowId: null,
          methodId: null,
          authUrl: null,
          terminalId: null,
          commandHint: null,
          acceptsAuthCode: false,
          requiredEnvVars: [],
          availableMethods: [],
          link: null,
          message: null,
        }
      );
    }
    if (input.accept) {
      const safeUrl = validateElicitationUrl(pending.authUrl);
      if (safeUrl) {
        await shell.openExternal(safeUrl).catch(() => {});
      }
    }
    active.pendingUrlPrompt = undefined;
    pending.resolve({ action: input.accept ? "accept" : "decline" });
    return this.emitBackendAuthFlow({
      ...active.state,
      phase: input.accept ? "verifying" : "cancelled",
      authUrl: null,
      message: input.accept ? "已打开浏览器授权，正在等待 Agent 验证完成..." : "已取消浏览器授权",
    });
  }

  async submitBackendAuthCode(input: {
    backendId: string;
    code: string;
  }): Promise<BackendAuthFlowState> {
    const backendId = input.backendId.trim();
    const cleanCode = input.code.replace(/[\r\n]+/g, "").trim();
    if (!cleanCode) {
      throw new Error("请输入有效的授权码。");
    }
    const active = this.ctx.authFlowsByBackend.get(backendId);
    if (!active?.authChild?.stdin || active.authChild.stdin.destroyed) {
      throw new Error("当前没有正在等待授权码的后台登录进程。");
    }
    await new Promise<void>((resolve, reject) => {
      active.authChild?.stdin?.write(`${cleanCode}\n`, "utf8", (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    return this.emitBackendAuthFlow({
      ...active.state,
      phase: "verifying",
      message: "已提交授权码，正在等待 CLI 完成令牌交换与验证...",
    });
  }

  async saveBackendAuthCredentials(input: {
    backendId: string;
    values: Record<string, string>;
  }): Promise<BackendAuthFlowState> {
    const backendId = input.backendId.trim();
    const cfg = await this.ctx.getConfig();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const target = merged.find((b) => b.id === backendId);
    if (!target) {
      throw new Error(`未找到目标 ACP 后端: ${backendId}`);
    }
    const nextEnv = { ...(target.env ?? {}) };
    for (const [k, v] of Object.entries(input.values ?? {})) {
      const key = k.trim();
      if (!key) continue;
      if (v.trim()) {
        nextEnv[key] = v.trim();
      }
    }
    await this.ctx.saveBackend({
      ...target,
      env: nextEnv,
    });
    return await this.ctx.verifyBackendAuth(backendId);
  }

  async verifyBackendAuth(backendId: string): Promise<BackendAuthFlowState> {
    const trimmed = backendId.trim();
    this.emitBackendAuthFlow({
      backendId: trimmed,
      phase: "verifying",
      flowId: null,
      methodId: null,
      authUrl: null,
      terminalId: null,
      requiredEnvVars: [],
      link: null,
      message: "正在验证会话连接并同步可用模型...",
    });
    try {
      await this.ctx.invalidateRuntimes({ backendId: trimmed });
      const res = await this.ctx.refreshBackendModels(trimmed, { force: true });
      const prevMeta = this.ctx.backendAuthMeta.get(trimmed);
      this.ctx.backendAuthMeta.set(trimmed, {
        authState: "ready",
        authMethods: prevMeta?.authMethods ?? [],
        canLogout: prevMeta?.canLogout ?? false,
        agentVersion: prevMeta?.agentVersion ?? null,
        nativeSessions: prevMeta?.nativeSessions,
      });
      this.ctx.emitEvent({ type: "backends_updated" });
      return this.emitBackendAuthFlow({
        backendId: trimmed,
        phase: "succeeded",
        flowId: null,
        methodId: null,
        authUrl: null,
        terminalId: null,
        requiredEnvVars: [],
        link: null,
        message:
          res.models.length > 0
            ? `鉴权验证成功，已同步 ${res.models.length} 个模型`
            : "鉴权验证成功",
      });
    } catch (err) {
      if (err instanceof AcpAuthenticationRequiredError) {
        const cfg = await this.ctx.getConfig().catch(() => null);
        const targetKind = cfg
          ? (mergeBackendConfigs(cfg.agentBackends).find((b) => b.id === trimmed)?.kind ??
            "custom-acp")
          : "custom-acp";
        const prevMeta = this.ctx.backendAuthMeta.get(trimmed);
        this.ctx.backendAuthMeta.set(trimmed, {
          authState: "auth_required",
          authMethods: this.processHelper.augmentBuiltinEnvAuthMethods(targetKind, err.authMethods),
          canLogout: prevMeta?.canLogout ?? false,
          agentVersion: prevMeta?.agentVersion ?? null,
          nativeSessions: prevMeta?.nativeSessions,
        });
        this.ctx.emitEvent({ type: "backends_updated" });
      }
      return this.emitBackendAuthFlow({
        backendId: trimmed,
        phase: "failed",
        flowId: null,
        methodId: null,
        authUrl: null,
        terminalId: null,
        requiredEnvVars: [],
        link: null,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async cancelBackendAuth(backendId: string): Promise<void> {
    const trimmed = backendId.trim();
    this.emitBackendAuthFlow({
      backendId: trimmed,
      phase: "cancelled",
      flowId: null,
      methodId: null,
      authUrl: null,
      terminalId: null,
      commandHint: null,
      requiredEnvVars: [],
      link: null,
      message: "已取消鉴权",
    });
    await this.cleanupBackendAuthFlow(trimmed);
  }

  async logoutBackend(backendId: string): Promise<{ ok: boolean; error?: string }> {
    const trimmed = backendId.trim();
    const cfg = await this.ctx.getConfig();
    const target = this.ctx.resolveBackendById(trimmed, cfg);
    const spawnOverride = resolveBackendSpawnSpec(target, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.ctx.userDataDir, "backend-profiles"),
      bridgesRootDir: this.ctx.bridgesRootDir,
      acpToolsRootDir: this.ctx.acpToolsRootDir,
    });
    const host = new AcpProcessHost({
      binaryPath: spawnOverride.command,
      profile: this.ctx.resolveNonAgyBackendProfile(target.id),
      authMethod: "oauth-personal",
      backendId: target.id,
      backendKind: target.kind,
      spawnOverride,
      skipInitialAuth: true,
      networkProxy: cfg.networkProxy,
      includeDefaultCustomizations: false,
    });
    try {
      await host.ensureReady();
      let ok = await host.logout();
      if (!ok && target.kind === "claude-code") {
        try {
          const logicalCmd = resolveBackendLogicalCommand(target, {
            networkProxy: cfg.networkProxy,
            profilesRootDir: path.join(this.ctx.userDataDir, "backend-profiles"),
            bridgesRootDir: this.ctx.bridgesRootDir,
            acpToolsRootDir: this.ctx.acpToolsRootDir,
          });
          const logoutSpec = buildTerminalAuthInvocation(
            logicalCmd,
            ["--cli", "auth", "logout"],
            null,
          );
          if (logoutSpec) {
            const logoutSpawnSpec = resolveAgySpawnSpec(logoutSpec.command, logoutSpec.args);
            await new Promise<void>((resolve, reject) => {
              execFile(
                logoutSpawnSpec.command,
                logoutSpawnSpec.args,
                {
                  timeout: 10_000,
                  windowsHide: true,
                  windowsVerbatimArguments: Boolean(logoutSpawnSpec.windowsVerbatimArguments),
                  env: logicalCmd.env,
                },
                (err) => {
                  if (err) reject(err);
                  else resolve();
                },
              );
            });
            ok = true;
          }
        } catch {
          // ignore CLI fallback logout errors
        }
      }
      if (ok) {
        await this.ctx.invalidateRuntimes({ backendId: trimmed });
        this.ctx.clearBackendStatusCache();
        await this.cleanupBackendAuthFlow(trimmed);
        this.ctx.authFlowsByBackend.delete(trimmed);
      }
      const prevMeta = this.ctx.backendAuthMeta.get(trimmed);
      this.ctx.backendAuthMeta.set(trimmed, {
        authState: ok ? "auth_required" : (prevMeta?.authState ?? "unverified"),
        authMethods:
          host.authMethods.length > 0
            ? this.processHelper.augmentBuiltinEnvAuthMethods(target.kind, host.authMethods)
            : (prevMeta?.authMethods ?? []),
        canLogout: host.supportsLogout,
        agentVersion: host.agentVersion,
        nativeSessions: {
          canList: host.supportsListSessions,
          canLoad: host.supportsLoadSession,
          canResume: host.supportsResumeSession,
          canDelete: host.supportsDeleteSession,
        },
      });
      if (ok) {
        this.ctx.officialQuotaByBackend.delete(backendId);
        this.ctx.claudeQuotaCooldownByBackend.delete(backendId);
        this.ctx.claudeQuotaTierByBackend.delete(backendId);
        if (cfg.cachedBackendOfficialQuotas && backendId in cfg.cachedBackendOfficialQuotas) {
          const nextQuotas = { ...cfg.cachedBackendOfficialQuotas };
          delete nextQuotas[backendId];
          void this.ctx.updateConfig({ cachedBackendOfficialQuotas: nextQuotas }).catch(() => {});
        }
      }
      this.ctx.emitEvent({ type: "backends_updated" });
      return ok
        ? { ok: true }
        : { ok: false, error: "当前后端不支持自动退出登录，请在其 CLI 终端内退出。" };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      await host.stop().catch(() => {});
    }
  }
}
