import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  DistillSkillFromSessionInput,
  IssueTrackerProvider,
  McpElicitationResponse,
  McpScope,
  McpTransport,
  PermissionMode,
  ScheduleKind,
  SessionMode,
  SessionStrategy,
} from "@agy-desktop/shared";
import { distillSkillFromSession } from "../extensions/skillDistiller.ts";
import { dialog } from "../hostPlatform.ts";
import type { IpcHandlerContext } from "./context.ts";

export function registerExtensionsHandlers(ctx: IpcHandlerContext): void {
  const {
    getWindow,
    host,
    agent,
    extensions,
    scheduler,
    mcpRugPullGuard,
    mcpOAuth,
    mcpInteractiveBridge,
    openExternalUrl,
    issueTriggerService,
    handleTrusted,
    recordAudit,
    pickFolderDialog,
  } = ctx;

  // MCP Servers
  handleTrusted("mcp:list", (_ev, projectId?: string) => {
    return host.call("mcp.list", projectId ? { projectId } : {});
  });
  handleTrusted(
    "mcp:create",
    async (
      _ev,
      input: {
        name: string;
        scope: McpScope;
        projectId?: string | null;
        transport: McpTransport;
        command?: string | null;
        args?: string[];
        env?: Record<string, string>;
        url?: string | null;
        headers?: Record<string, string>;
        enabled?: boolean;
      },
    ) => {
      const created = await host.call("mcp.create", input);
      await agent.invalidateRuntimes();
      return created;
    },
  );
  handleTrusted(
    "mcp:update",
    async (
      _ev,
      input: {
        id: string;
        name?: string;
        scope?: McpScope;
        projectId?: string | null;
        transport?: McpTransport;
        command?: string | null;
        args?: string[];
        env?: Record<string, string>;
        url?: string | null;
        headers?: Record<string, string>;
        enabled?: boolean;
      },
    ) => {
      const updated = await host.call("mcp.update", input);
      mcpRugPullGuard.clearServer(input.id);
      mcpRugPullGuard.clearServer(`mcp-config:${input.id}`);
      extensions.clearMcpRecheckCache(input.id);
      await agent.invalidateRuntimes();
      return updated;
    },
  );
  handleTrusted("mcp:toggle", async (_ev, id: string, enabled: boolean) => {
    const updated = await host.call("mcp.toggle", { id, enabled });
    extensions.clearMcpRecheckCache(id);
    await agent.invalidateRuntimes();
    return updated;
  });
  handleTrusted("mcp:delete", async (_ev, id: string) => {
    await host.call("mcp.delete", { id });
    mcpRugPullGuard.clearServer(id);
    mcpRugPullGuard.clearServer(`mcp-config:${id}`);
    extensions.clearMcpRecheckCache(id);
    await agent.invalidateRuntimes();
  });
  handleTrusted("mcp:test", async (_ev, id: string) => {
    const all = await host.call("mcp.list", {});
    const target = all.find((s) => s.id === id);
    if (!target) {
      return { ok: false, latencyMs: 0, message: "MCP server not found" };
    }
    const res = await extensions.testMcpServer(target);
    if (res.ok && res.discoveredTools) {
      const sec = mcpRugPullGuard.inspectAndRecord(target.id, res.discoveredTools);
      if (sec.drift?.hasDrift) {
        await agent.invalidateRuntimes();
      }
      return {
        ok: res.ok,
        latencyMs: res.latencyMs,
        message: res.message,
        toolsCount: res.discoveredTools.length,
        rugPullDrift: sec.drift,
      };
    }
    return { ok: res.ok, latencyMs: res.latencyMs, message: res.message };
  });
  handleTrusted("mcp:getSecurityStatus", (_ev) => {
    return mcpRugPullGuard.getAllStatus();
  });
  handleTrusted("mcp:trustBaseline", async (_ev, serverId: string) => {
    const updated = mcpRugPullGuard.trustLatest(serverId);
    const configGuardId = serverId.startsWith("mcp-config:") ? null : `mcp-config:${serverId}`;
    const updatedConfig = configGuardId ? mcpRugPullGuard.trustLatest(configGuardId) : null;
    extensions.clearMcpRecheckCache(serverId);
    if (updated || updatedConfig) {
      await agent.invalidateRuntimes();
    }
    return updated ?? updatedConfig;
  });
  handleTrusted("mcp:getOAuthStatus", (_ev, serverId: string) => {
    const cleanId = typeof serverId === "string" ? serverId.trim() : "";
    if (!mcpOAuth) {
      return {
        serverId: cleanId,
        authorized: false,
        expiresAt: null,
        scope: null,
        authorizationServer: null,
        tokenEndpoint: null,
        error: "MCP OAuth service is not configured.",
      };
    }
    return mcpOAuth.getStatus(cleanId);
  });
  handleTrusted("mcp:startOAuth", async (_ev, serverId: string) => {
    const cleanId = typeof serverId === "string" ? serverId.trim() : "";
    if (!mcpOAuth) {
      throw new Error("MCP OAuth service is not configured.");
    }
    const all = await host.call("mcp.list", {});
    const target = all.find((s) => s.id === cleanId);
    if (!target) {
      throw new Error(`MCP server not found: ${cleanId}`);
    }
    const cfg = await agent.getConfig().catch(() => null);
    const policy = cfg?.mcpServerPolicies?.[target.id];
    const flow = await mcpOAuth.startAuthorizationFlow(target, policy, openExternalUrl);
    recordAudit(
      "mcp",
      "mcp.oauth_start",
      `Started OAuth 2.1 flow for MCP server "${target.name}" (authorized=${flow.status.authorized})`,
      { serverId: target.id, authorized: flow.status.authorized },
    );
    return flow.status;
  });
  handleTrusted("mcp:revokeOAuth", async (_ev, serverId: string) => {
    const cleanId = typeof serverId === "string" ? serverId.trim() : "";
    if (!mcpOAuth || !cleanId) return { ok: false };
    await mcpOAuth.revoke(cleanId);
    recordAudit("mcp", "mcp.oauth_revoke", `Revoked OAuth token for MCP server ${cleanId}`, {
      serverId: cleanId,
    });
    return { ok: true };
  });
  handleTrusted("mcp:respondElicitation", (_ev, response: McpElicitationResponse) => {
    if (!mcpInteractiveBridge || !response?.requestId) {
      return { ok: false };
    }
    const ok = mcpInteractiveBridge.respondElicitation(response);
    return { ok };
  });

  // Skills
  handleTrusted("skills:list", (_ev, projectPath?: string | null) =>
    extensions.listSkills(projectPath),
  );
  handleTrusted("skills:toggle", (_ev, skillKey: string, enabled: boolean) =>
    extensions.toggleSkill(skillKey, enabled),
  );
  handleTrusted(
    "skills:save",
    (
      _ev,
      input: {
        scope: "global" | "project";
        projectPath?: string | null;
        filePath: string;
        relPath?: string | null;
        content: string;
      },
    ) => extensions.saveSkill(input),
  );
  handleTrusted(
    "skills:create",
    (
      _ev,
      input: {
        scope: "global" | "project";
        projectPath?: string | null;
        name: string;
        description: string;
        body: string;
      },
    ) => extensions.createSkill(input),
  );
  handleTrusted(
    "skills:importFolder",
    async (_ev, scope: "global" | "project", projectPath?: string | null) => {
      const folder = await pickFolderDialog("Select Skill Folder (containing SKILL.md)");
      if (!folder) return null;
      return await extensions.importSkillFromDirectory(folder, scope, projectPath);
    },
  );
  handleTrusted("skills:distillFromSession", async (_ev, input: DistillSkillFromSessionInput) => {
    const result = await distillSkillFromSession({ host, agent, extensions }, input);
    if (result.ok) {
      recordAudit(
        "skill",
        "skill.distill_from_session",
        `Distilled skill "${result.skillName ?? ""}" from session ${input.sessionId}`,
        {
          sessionId: input.sessionId,
          skillName: result.skillName ?? null,
          source: result.source ?? null,
          boundBotId: result.boundBotId ?? null,
        },
      );
    }
    return result;
  });

  // Local Plugins
  handleTrusted("plugins:list", () => extensions.listPlugins());
  handleTrusted("plugins:toggle", async (_ev, pluginId: string, enabled: boolean) => {
    const next = await extensions.togglePlugin(pluginId, enabled);
    await agent.invalidateRuntimes();
    return next;
  });
  handleTrusted("plugins:importFolder", async () => {
    const folder = await pickFolderDialog(
      "Select Plugin Folder (containing manifest.json or plugin.json)",
    );
    if (!folder) return null;
    const loaded = await extensions.importPluginFolder(folder);
    await agent.invalidateRuntimes();
    recordAudit("plugin", "plugin.import_folder", `Imported plugin: ${loaded.manifest.name}`, {
      pluginId: loaded.manifest.id,
    });
    return loaded;
  });
  handleTrusted("plugins:importArchive", async () => {
    const win = getWindow();
    const opts = {
      title: "Import Plugin Archive (.zip / .piplug)",
      properties: ["openFile" as const],
      filters: [{ name: "Plugin Archives", extensions: ["zip", "piplug"] }],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    const archivePath = res.filePaths[0];
    if (!archivePath) return null;
    const loaded = await extensions.importPluginArchive(archivePath);
    await agent.invalidateRuntimes();
    recordAudit(
      "plugin",
      "plugin.import_archive",
      `Imported plugin archive: ${loaded.manifest.name}`,
      {
        pluginId: loaded.manifest.id,
      },
    );
    return loaded;
  });
  handleTrusted("plugins:createSample", async () => {
    const loaded = await extensions.createSamplePlugin();
    await agent.invalidateRuntimes();
    return loaded;
  });
  handleTrusted("plugins:listCatalog", () => extensions.listCatalog());
  handleTrusted("plugins:installCatalog", async (_ev, templateId: string) => {
    const loaded = await extensions.installCatalogPlugin(templateId);
    await agent.invalidateRuntimes();
    recordAudit(
      "plugin",
      "plugin.install_catalog",
      `Installed catalog plugin: ${loaded.manifest.name}`,
      {
        pluginId: loaded.manifest.id,
        templateId,
      },
    );
    return loaded;
  });
  handleTrusted("plugins:listReviews", () => extensions.listPluginReviews());
  handleTrusted(
    "plugins:upsertReview",
    (_ev, input: { pluginId: string; rating: number; notes: string }) =>
      extensions.upsertPluginReview(input.pluginId, input.rating, input.notes),
  );
  handleTrusted("plugins:uninstall", async (_ev, pluginId: string) => {
    const next = await extensions.uninstallPlugin(pluginId);
    await agent.invalidateRuntimes();
    recordAudit(
      "plugin",
      "plugin.uninstall",
      `Uninstalled plugin: ${pluginId}`,
      { pluginId },
      "warn",
    );
    return next;
  });

  // Scheduled Automations
  handleTrusted("scheduled:list", () => scheduler.listTasks());
  handleTrusted(
    "scheduled:create",
    (
      _ev,
      input: {
        name: string;
        projectId?: string | null;
        botId?: string | null;
        prompt: string;
        scheduleKind: ScheduleKind;
        intervalMinutes?: number | null;
        timeOfDay?: string | null;
        weekdays?: number[];
        cronExpr?: string | null;
        sessionMode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
        sessionStrategy?: SessionStrategy;
        enabled?: boolean;
      },
    ) => scheduler.createTask(input),
  );
  handleTrusted(
    "scheduled:update",
    (
      _ev,
      input: {
        id: string;
        name?: string;
        projectId?: string | null;
        botId?: string | null;
        prompt?: string;
        scheduleKind?: ScheduleKind;
        intervalMinutes?: number | null;
        timeOfDay?: string | null;
        weekdays?: number[];
        cronExpr?: string | null;
        sessionMode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
        sessionStrategy?: SessionStrategy;
        enabled?: boolean;
      },
    ) => scheduler.updateTask(input),
  );
  handleTrusted("scheduled:delete", (_ev, id: string) => scheduler.deleteTask(id));
  handleTrusted("scheduled:listRuns", (_ev, taskId: string, limit?: number) =>
    scheduler.listRuns(taskId, limit),
  );
  handleTrusted("scheduled:runNow", (_ev, taskId: string) =>
    scheduler.triggerTask(taskId, "manual"),
  );
  handleTrusted(
    "scheduled:previewNextRun",
    (
      _ev,
      input: {
        scheduleKind: ScheduleKind;
        intervalMinutes?: number | null;
        timeOfDay?: string | null;
        weekdays?: number[];
        cronExpr?: string | null;
        enabled?: boolean;
      },
    ) => scheduler.previewNextRun(input),
  );

  // --- Batch 8: Security Audit Log (B8-AUDIT-1) ---
  handleTrusted(
    "audit:list",
    (_ev, input?: { category?: string; query?: string; limit?: number }) =>
      host.call("audit.list", {
        category: input?.category ?? null,
        query: input?.query ?? null,
        limit: input?.limit ?? 200,
      }),
  );
  handleTrusted("audit:clear", () => host.call("audit.clear", {}));
  handleTrusted("audit:exportJson", async () => {
    const entries = await host.call("audit.list", { limit: 500 });
    const win = getWindow();
    const saveOpts = {
      title: "Export Redacted Audit Log (JSON)",
      defaultPath: path.join(
        os.homedir(),
        `agy-audit-log-${new Date().toISOString().slice(0, 10)}.json`,
      ),
      filters: [{ name: "JSON", extensions: ["json"] }],
    };
    const res = win
      ? await dialog.showSaveDialog(win, saveOpts)
      : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { ok: false, canceled: true };
    }
    fs.writeFileSync(res.filePath, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
    return { ok: true, filePath: res.filePath };
  });

  handleTrusted("issueTriggers:list", (_ev, projectId?: string | null) => {
    return issueTriggerService.listTriggers(projectId);
  });
  handleTrusted(
    "issueTriggers:create",
    (
      _ev,
      input: {
        projectId: string;
        name: string;
        provider: IssueTrackerProvider;
        enabled?: boolean;
        labelFilter?: string[];
        assigneeFilter?: string | null;
        stateFilter?: "open" | "closed" | "all";
        pollIntervalSeconds?: number;
        maxConcurrentRuns?: number;
        backendId?: string | null;
        modelId?: string | null;
        autoRunChecks?: boolean;
        autoCreateDraftPr?: boolean;
        promptTemplate?: string | null;
      },
    ) => {
      if (!input || typeof input.projectId !== "string" || !input.projectId.trim()) {
        throw new Error("projectId is required.");
      }
      if (typeof input.name !== "string" || !input.name.trim()) {
        throw new Error("name is required.");
      }
      if (input.provider !== "github" && input.provider !== "linear") {
        throw new Error(`Unsupported issue provider: ${String(input.provider)}`);
      }
      return issueTriggerService.createTrigger({
        ...input,
        projectId: input.projectId.trim(),
        name: input.name.trim(),
      });
    },
  );
  handleTrusted(
    "issueTriggers:update",
    (
      _ev,
      input: {
        id: string;
        name?: string;
        enabled?: boolean;
        labelFilter?: string[];
        assigneeFilter?: string | null;
        stateFilter?: "open" | "closed" | "all";
        pollIntervalSeconds?: number;
        maxConcurrentRuns?: number;
        backendId?: string | null;
        modelId?: string | null;
        autoRunChecks?: boolean;
        autoCreateDraftPr?: boolean;
        promptTemplate?: string | null;
      },
    ) => {
      if (!input || typeof input.id !== "string" || !input.id.trim()) {
        throw new Error("Trigger id is required.");
      }
      if (input.name !== undefined && (typeof input.name !== "string" || !input.name.trim())) {
        throw new Error("Trigger name cannot be empty.");
      }
      return issueTriggerService.updateTrigger({
        ...input,
        id: input.id.trim(),
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      });
    },
  );
  handleTrusted("issueTriggers:remove", (_ev, id: string) => {
    return issueTriggerService.removeTrigger(id);
  });
  handleTrusted("issueTriggers:pollNow", (_ev, triggerId: string) => {
    return issueTriggerService.pollTriggerNow(triggerId);
  });
  handleTrusted("issueTriggers:listRuns", (_ev, triggerId?: string | null, limit?: number) => {
    return issueTriggerService.listRuns(triggerId, limit);
  });
  handleTrusted("issueTriggers:retryRun", (_ev, runId: string) => {
    return issueTriggerService.retryRun(runId);
  });
}
