import fs from "node:fs";
import type {
  AppConfig,
  AuthMethod,
  CustomMode,
  CustomSubagent,
  McpServer,
  S3SyncConfig,
  VaultEnvelope,
  VaultPreviewSummary,
} from "@agy-desktop/shared";
import { app } from "electron";
import type { AgentBridge } from "./agentBridge.ts";
import type { ExtensionsService } from "./extensionsService.ts";
import type { RustHostClient } from "./hostClient.ts";
import { applyElectronProxy } from "./networkProxy.ts";
import { pullVaultFromS3, pushVaultToS3, testS3Connection } from "./s3SigV4.ts";
import type { SecretStore } from "./secrets.ts";

const S3_SECRET_NAME = "s3-sync-secret-access-key";
const VOICE_STT_API_KEY_SECRET = "voice-stt-api-key";

interface VaultPayload {
  schemaVersion: number;
  exportedAt: number;
  appConfig: Partial<AppConfig>;
  mcpServers: Array<{
    name: string;
    scope: McpServer["scope"];
    transport: McpServer["transport"];
    command: string | null;
    args: string[];
    env: Record<string, string>;
    url: string | null;
    headers: Record<string, string>;
    enabled: boolean;
  }>;
  subagents: Array<{
    slug: string;
    name: string;
    description: string;
    systemPrompt: string;
    model: string | null;
    permissionMode: CustomSubagent["permissionMode"];
    enabled: boolean;
  }>;
  customModes: Array<{
    slug: string;
    name: string;
    description: string;
    systemPrompt: string;
    defaultMaxTurns: number;
    defaultMaxTokens: number;
    permissionMode: CustomMode["permissionMode"];
  }>;
  globalInstructions: string;
  profiles: Array<{
    name: string;
    slug: string;
    authMethod: string;
    vertexProject: string | null;
    vertexLocation: string | null;
  }>;
}

export class VaultSyncService {
  private readonly host: RustHostClient;
  private readonly agent: AgentBridge;
  private readonly extensions: ExtensionsService;
  private readonly secrets: SecretStore;

  constructor(options: {
    host: RustHostClient;
    agent: AgentBridge;
    extensions: ExtensionsService;
    secrets: SecretStore;
  }) {
    this.host = options.host;
    this.agent = options.agent;
    this.extensions = options.extensions;
    this.secrets = options.secrets;
  }

  async getS3State(): Promise<{ config: S3SyncConfig; hasSecretAccessKey: boolean }> {
    const cfg = await this.agent.getConfig();
    return {
      config: cfg.s3Sync,
      hasSecretAccessKey: this.secrets.has(S3_SECRET_NAME),
    };
  }

  async saveS3Config(input: {
    config: S3SyncConfig;
    secretAccessKey?: string;
    clearSecret?: boolean;
  }): Promise<{ config: S3SyncConfig; hasSecretAccessKey: boolean }> {
    if (input.clearSecret) {
      this.secrets.delete(S3_SECRET_NAME);
    } else if (input.secretAccessKey?.trim()) {
      this.secrets.set(S3_SECRET_NAME, input.secretAccessKey.trim());
    }
    const updated = await this.agent.updateConfig({ s3Sync: input.config });
    return {
      config: updated.s3Sync,
      hasSecretAccessKey: this.secrets.has(S3_SECRET_NAME),
    };
  }

  /**
   * Builds a non-secret portable configuration snapshot (strictly excluding OAuth tokens,
   * encrypted API keys, S3 secret keys, and machine-local window bounds).
   */
  async buildPortableSnapshot(): Promise<VaultPayload> {
    const [cfg, mcpServers, subagents, customModes, instructions, profiles] = await Promise.all([
      this.agent.getConfig(),
      this.host.call("mcp.list", {}).catch(() => []),
      this.host.call("subagent.list", {}).catch(() => []),
      this.host.call("modes.list", {}).catch(() => []),
      this.extensions.getInstructions(null).catch(() => null),
      this.host.call("profile.list", {}).catch(() => []),
    ]);

    // Explicitly sanitize AppConfig: exclude machine-local bounds/binary/clipboard history
    const safeAppConfig: Partial<AppConfig> = {
      theme: cfg.theme,
      prismPalette: cfg.prismPalette,
      prismEffects: cfg.prismEffects,
      prismContextVial: cfg.prismContextVial,
      prismMascot: cfg.prismMascot,
      locale: cfg.locale,
      defaultPermissionMode: cfg.defaultPermissionMode,
      defaultSessionMode: cfg.defaultSessionMode,
      defaultModelId: cfg.defaultModelId,
      defaultThoughtLevel: cfg.defaultThoughtLevel,
      fontScale: cfg.fontScale,
      showThinking: cfg.showThinking,
      autoCollapseThinking: cfg.autoCollapseThinking,
      autoTranslateThinking: cfg.autoTranslateThinking,
      enterToSend: cfg.enterToSend,
      sidebarRunningIndicators: cfg.sidebarRunningIndicators,
      showScheduledNav: cfg.showScheduledNav,
      closeBehavior: cfg.closeBehavior,
      keybindings: cfg.keybindings,
      keepAwake: cfg.keepAwake,
      preventScreenSleep: cfg.preventScreenSleep,
      chatMaxWidth: cfg.chatMaxWidth,
      enableRadialMenu: cfg.enableRadialMenu,
      showFollowUpSuggestions: cfg.showFollowUpSuggestions,
      networkProxy: cfg.networkProxy,
      allowInsecureEndpoints: cfg.allowInsecureEndpoints,
      maxConcurrentWorkers: cfg.maxConcurrentWorkers,
      maxConcurrentBgTasks: cfg.maxConcurrentBgTasks,
      systemPrompt: cfg.systemPrompt,
      voice: cfg.voice,
    };

    return {
      schemaVersion: 1,
      exportedAt: Date.now(),
      appConfig: safeAppConfig,
      mcpServers: mcpServers
        .filter((m) => m.scope === "global")
        .map((m) => ({
          name: m.name,
          scope: m.scope,
          transport: m.transport,
          command: m.command,
          args: m.args,
          env: m.env,
          url: m.url,
          headers: m.headers,
          enabled: m.enabled,
        })),
      subagents: subagents.map((s) => ({
        slug: s.slug,
        name: s.name,
        description: s.description,
        systemPrompt: s.systemPrompt,
        model: s.model,
        permissionMode: s.permissionMode,
        enabled: s.enabled,
      })),
      customModes: customModes.map((m) => ({
        slug: m.slug,
        name: m.name,
        description: m.description,
        systemPrompt: m.systemPrompt,
        defaultMaxTurns: m.defaultMaxTurns,
        defaultMaxTokens: m.defaultMaxTokens,
        permissionMode: m.permissionMode,
      })),
      globalInstructions: instructions?.globalContent ?? "",
      profiles: profiles.map((p) => ({
        name: p.name,
        slug: p.slug,
        authMethod: p.authMethod,
        vertexProject: p.vertexProject,
        vertexLocation: p.vertexLocation,
      })),
    };
  }

  async createEncryptedVault(passphrase: string): Promise<VaultEnvelope> {
    const payload = await this.buildPortableSnapshot();
    return await this.host.call("vault.encrypt", {
      payload: payload as unknown as Record<string, unknown>,
      passphrase,
      appVersion: app.getVersion(),
    });
  }

  summarizePayload(
    envelope: VaultEnvelope,
    rawPayload: Record<string, unknown>,
  ): VaultPreviewSummary {
    const p = rawPayload as Partial<VaultPayload>;
    return {
      createdAt: envelope.createdAt,
      appVersion: envelope.appVersion,
      mcpCount: Array.isArray(p.mcpServers) ? p.mcpServers.length : 0,
      subagentCount: Array.isArray(p.subagents) ? p.subagents.length : 0,
      customModeCount: Array.isArray(p.customModes) ? p.customModes.length : 0,
      hasGlobalInstructions:
        typeof p.globalInstructions === "string" && p.globalInstructions.trim().length > 0,
      keybindingCount:
        p.appConfig?.keybindings && typeof p.appConfig.keybindings === "object"
          ? Object.keys(p.appConfig.keybindings).length
          : 0,
      profileCount: Array.isArray(p.profiles) ? p.profiles.length : 0,
    };
  }

  async decryptAndPreview(
    envelope: VaultEnvelope,
    passphrase: string,
  ): Promise<{ payload: VaultPayload; preview: VaultPreviewSummary }> {
    const { payload } = await this.host.call("vault.decrypt", { envelope, passphrase });
    const preview = this.summarizePayload(envelope, payload);
    return { payload: payload as unknown as VaultPayload, preview };
  }

  async restoreFromEnvelope(
    envelope: VaultEnvelope,
    passphrase: string,
  ): Promise<VaultPreviewSummary> {
    const { payload, preview } = await this.decryptAndPreview(envelope, passphrase);

    if (payload.appConfig && typeof payload.appConfig === "object") {
      // Strictly whitelist portable keys on restore so untrusted vaults can NEVER inject
      // machine-local executable overrides (`agyBinaryOverride`), window bounds, S3 credentials,
      // insecure endpoint bypasses (`allowInsecureEndpoints`), or relaxed `defaultPermissionMode`.
      const ALLOWED_RESTORE_KEYS: ReadonlyArray<keyof AppConfig> = [
        "theme",
        "prismPalette",
        "prismEffects",
        "prismContextVial",
        "prismMascot",
        "locale",
        "defaultSessionMode",
        "defaultModelId",
        "defaultThoughtLevel",
        "fontScale",
        "showThinking",
        "autoCollapseThinking",
        "autoTranslateThinking",
        "enterToSend",
        "sidebarRunningIndicators",
        "showScheduledNav",
        "closeBehavior",
        "keybindings",
        "keepAwake",
        "preventScreenSleep",
        "chatMaxWidth",
        "enableRadialMenu",
        "showFollowUpSuggestions",
        "networkProxy",
        "maxConcurrentWorkers",
        "maxConcurrentBgTasks",
        "systemPrompt",
        "voice",
      ];
      const patch: Partial<AppConfig> = {};
      for (const key of ALLOWED_RESTORE_KEYS) {
        if (payload.appConfig[key] !== undefined) {
          (patch as Record<string, unknown>)[key] = payload.appConfig[key];
        }
      }
      if (patch.voice !== undefined) {
        const currentCfg = await this.agent.getConfig().catch(() => null);
        const prevEndpoint = currentCfg?.voice?.sttEndpoint?.trim() ?? "";
        const nextEndpoint =
          typeof patch.voice.sttEndpoint === "string" ? patch.voice.sttEndpoint.trim() : "";
        if (currentCfg === null || nextEndpoint !== prevEndpoint) {
          this.secrets.delete(VOICE_STT_API_KEY_SECRET);
        }
      }
      if (patch.networkProxy) {
        const validated = await this.host
          .call("network.validateProxy", {
            mode: patch.networkProxy.mode,
            url: patch.networkProxy.url,
            bypass: patch.networkProxy.bypass,
          })
          .catch(() => null);
        if (validated?.ok) {
          patch.networkProxy = {
            mode: patch.networkProxy.mode,
            url: validated.normalizedUrl,
            bypass: validated.bypass,
          };
          await applyElectronProxy(patch.networkProxy).catch(() => {});
        } else {
          delete patch.networkProxy;
        }
      }
      if (Object.keys(patch).length > 0) {
        await this.agent.updateConfig(patch);
      }
    }

    if (typeof payload.globalInstructions === "string" && payload.globalInstructions.trim()) {
      await this.extensions.saveInstructions({
        scope: "global",
        content: payload.globalInstructions,
      });
    }

    // Merge global MCP servers by name
    if (Array.isArray(payload.mcpServers)) {
      const existingMcp = await this.host.call("mcp.list", {}).catch(() => []);
      const existingNames = new Set(existingMcp.map((m) => m.name.toLowerCase()));
      for (const srv of payload.mcpServers) {
        if (!srv.name || existingNames.has(srv.name.toLowerCase())) continue;
        await this.host
          .call("mcp.create", {
            name: srv.name,
            scope: "global",
            projectId: null,
            transport: srv.transport,
            command: srv.command,
            args: srv.args,
            env: srv.env,
            url: srv.url,
            headers: srv.headers,
            // Never auto-enable externally imported MCP servers from a vault
            enabled: false,
          })
          .catch(() => {});
      }
    }

    // Merge subagents by slug
    if (Array.isArray(payload.subagents)) {
      const existingSubs = await this.host.call("subagent.list", {}).catch(() => []);
      const existingSlugs = new Set(existingSubs.map((s) => s.slug.toLowerCase()));
      for (const sub of payload.subagents) {
        if (!sub.slug || existingSlugs.has(sub.slug.toLowerCase())) continue;
        await this.host
          .call("subagent.create", {
            slug: sub.slug,
            name: sub.name,
            description: sub.description,
            systemPrompt: sub.systemPrompt,
            model: sub.model,
            permissionMode: sub.permissionMode,
            enabled: sub.enabled,
          })
          .catch(() => {});
      }
    }

    // Merge custom modes by slug
    if (Array.isArray(payload.customModes)) {
      const existingModes = await this.host.call("modes.list", {}).catch(() => []);
      const existingSlugs = new Set(existingModes.map((m) => m.slug.toLowerCase()));
      for (const mode of payload.customModes) {
        if (!mode.slug || existingSlugs.has(mode.slug.toLowerCase())) continue;
        await this.host
          .call("modes.create", {
            slug: mode.slug,
            name: mode.name,
            description: mode.description,
            systemPrompt: mode.systemPrompt,
            defaultMaxTurns: mode.defaultMaxTurns,
            defaultMaxTokens: mode.defaultMaxTokens,
            permissionMode: mode.permissionMode,
          })
          .catch(() => {});
      }
    }

    // Merge missing auth profile metadata (no local OAuth tokens or API keys restored)
    if (Array.isArray(payload.profiles)) {
      const existingProfiles = await this.host.call("profile.list", {}).catch(() => []);
      const existingSlugs = new Set(existingProfiles.map((p) => p.slug.toLowerCase()));
      const existingNames = new Set(existingProfiles.map((p) => p.name.toLowerCase()));
      const validMethods = new Set<AuthMethod>([
        "oauth-personal",
        "oauth-business",
        "gemini-api-key",
        "agent-platform",
      ]);
      for (const prof of payload.profiles) {
        if (!prof.name?.trim()) continue;
        if (
          (prof.slug && existingSlugs.has(prof.slug.toLowerCase())) ||
          existingNames.has(prof.name.toLowerCase())
        ) {
          continue;
        }
        const authMethod: AuthMethod = validMethods.has(prof.authMethod as AuthMethod)
          ? (prof.authMethod as AuthMethod)
          : "oauth-personal";
        await this.host
          .call("profile.create", {
            name: prof.name.trim(),
            authMethod,
            vertexProject: prof.vertexProject ?? null,
            vertexLocation: prof.vertexLocation ?? null,
          })
          .catch(() => {});
      }
    }

    await this.agent.invalidateRuntimes();
    return preview;
  }

  async exportToFile(filePath: string, passphrase: string): Promise<void> {
    const envelope = await this.createEncryptedVault(passphrase);
    fs.writeFileSync(filePath, `${JSON.stringify(envelope, null, 2)}\n`, "utf8");
  }

  parseEnvelopeFile(filePath: string): VaultEnvelope {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw) as VaultEnvelope;
  }

  async testS3(): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    const cfg = await this.agent.getConfig();
    const secret = this.secrets.get(S3_SECRET_NAME) ?? "";
    return await testS3Connection(cfg.s3Sync, secret, cfg.allowInsecureEndpoints);
  }

  async pushToS3(passphrase: string): Promise<{ ok: boolean; objectKey: string; message: string }> {
    const cfg = await this.agent.getConfig();
    const secret = this.secrets.get(S3_SECRET_NAME) ?? "";
    const envelope = await this.createEncryptedVault(passphrase);
    return await pushVaultToS3(
      cfg.s3Sync,
      secret,
      JSON.stringify(envelope, null, 2),
      cfg.allowInsecureEndpoints,
    );
  }

  async pullFromS3(passphrase: string): Promise<VaultPreviewSummary> {
    const cfg = await this.agent.getConfig();
    const secret = this.secrets.get(S3_SECRET_NAME) ?? "";
    const raw = await pullVaultFromS3(cfg.s3Sync, secret, cfg.allowInsecureEndpoints);
    const envelope = JSON.parse(raw) as VaultEnvelope;
    return await this.restoreFromEnvelope(envelope, passphrase);
  }
}
