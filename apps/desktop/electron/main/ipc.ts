import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  AppConfig,
  AttachmentInput,
  AuthMethod,
  CloseBehavior,
  ImportSourceKind,
  LauncherAction,
  McpScope,
  McpTransport,
  PermissionMode,
  PreviewBounds,
  ScheduleKind,
  SendPromptInput,
  SessionMode,
  SessionStrategy,
  ThemeMode,
} from "@agy-desktop/shared";
import { type BrowserWindow, dialog, ipcMain, shell } from "electron";
import type { AgentBridge } from "./agentBridge.ts";
import type { ExtensionsService } from "./extensionsService.ts";
import type { RustHostClient } from "./hostClient.ts";
import type { LauncherService } from "./launcherService.ts";
import type { OrchestratorService } from "./orchestratorService.ts";
import type { PowerService } from "./powerService.ts";
import type { PreviewViewManager } from "./previewView.ts";
import type { SchedulerService } from "./schedulerService.ts";
import {
  formatSessionAsJson,
  formatSessionAsMarkdown,
  sanitizeExportFilename,
} from "./sessionExport.ts";
import { importExternalSessionsToHost, scanLocalExternalSessions } from "./sessionImport.ts";
import { applyWindowTheme } from "./window.ts";

function mimeFromExt(filePath: string): { mimeType: string; type: "image" | "file" } {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".png":
      return { mimeType: "image/png", type: "image" };
    case ".jpg":
    case ".jpeg":
      return { mimeType: "image/jpeg", type: "image" };
    case ".webp":
      return { mimeType: "image/webp", type: "image" };
    case ".pdf":
      return { mimeType: "application/pdf", type: "file" };
    case ".json":
      return { mimeType: "application/json", type: "file" };
    case ".md":
      return { mimeType: "text/markdown", type: "file" };
    default:
      return { mimeType: "text/plain", type: "file" };
  }
}

export function registerIpcHandlers(deps: {
  getWindow: () => BrowserWindow | null;
  host: RustHostClient;
  agent: AgentBridge;
  extensions: ExtensionsService;
  scheduler: SchedulerService;
  orchestrator: OrchestratorService;
  preview: PreviewViewManager;
  launcher: LauncherService;
  power: PowerService;
  onRespondCloseRequest: (input: {
    action: "tray" | "quit" | "cancel";
    remember?: boolean;
    behavior?: CloseBehavior;
  }) => Promise<void>;
  onRefreshTray: () => Promise<void>;
}): void {
  const {
    getWindow,
    host,
    agent,
    extensions,
    scheduler,
    orchestrator,
    preview,
    launcher,
    power,
    onRespondCloseRequest,
    onRefreshTray,
  } = deps;

  const pickFolderDialog = async (title: string): Promise<string | null> => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ["openDirectory"], title })
      : await dialog.showOpenDialog({ properties: ["openDirectory"], title });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0] ?? null;
  };

  // Host
  ipcMain.handle("host:ping", () => host.call("host.ping", {}));

  // Config & Theme
  ipcMain.handle("config:get", () => agent.getConfig());
  ipcMain.handle("config:update", async (_ev, patch: Partial<AppConfig>) => {
    const updated = await agent.updateConfig(patch);
    if (patch.theme) {
      applyWindowTheme(getWindow(), patch.theme);
    }
    if (patch.keepAwake !== undefined || patch.preventScreenSleep !== undefined) {
      power.apply({
        keepAwake: updated.keepAwake,
        preventScreenSleep: updated.preventScreenSleep,
      });
    }
    if (patch.keybindings !== undefined) {
      launcher.registerShortcut(updated.keybindings.launcher);
    }
    if (patch.locale !== undefined) {
      void onRefreshTray();
    }
    return updated;
  });
  ipcMain.handle("config:setTheme", async (_ev, theme: ThemeMode) => {
    await agent.updateConfig({ theme });
    applyWindowTheme(getWindow(), theme);
  });

  // Auth & Binary
  ipcMain.handle("auth:getBinaryStatus", () => agent.getBinaryStatus());
  ipcMain.handle("auth:getStatus", () => agent.getAuthStatus());
  ipcMain.handle("auth:getQuotaStatus", () => agent.getQuotaStatus());
  ipcMain.handle("auth:startOAuthLogin", (_ev, mode?: "oauth-personal" | "oauth-business") =>
    agent.startOAuthLogin(mode),
  );
  ipcMain.handle("auth:submitOAuthCode", (_ev, codeOrUrl: string) =>
    agent.submitOAuthCode(codeOrUrl),
  );
  ipcMain.handle("auth:cancelOAuthLogin", () => agent.cancelOAuthLogin());
  ipcMain.handle("auth:saveApiKey", (_ev, apiKey: string) => agent.saveApiKey(apiKey));
  ipcMain.handle(
    "auth:saveVertexConfig",
    (
      _ev,
      input: {
        vertexProject: string;
        vertexLocation: string;
        vertexCredentialsPath?: string | null;
      },
    ) => agent.saveVertexConfig(input),
  );
  ipcMain.handle("auth:pickCredentialsFile", async () => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openFile"],
          filters: [{ name: "JSON Credentials", extensions: ["json"] }],
          title: "Select Google Cloud Service Account JSON",
        })
      : await dialog.showOpenDialog({
          properties: ["openFile"],
          filters: [{ name: "JSON Credentials", extensions: ["json"] }],
          title: "Select Google Cloud Service Account JSON",
        });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0] ?? null;
  });
  ipcMain.handle("auth:logout", () => agent.logout());
  ipcMain.handle("auth:refreshModels", () => agent.refreshModels());

  // Multi-Profile Auth Instances
  ipcMain.handle("profiles:list", () => host.call("profile.list", {}));
  ipcMain.handle(
    "profiles:create",
    (
      _ev,
      input: {
        name: string;
        authMethod: AuthMethod;
        vertexProject?: string | null;
        vertexLocation?: string | null;
        vertexCredentialsPath?: string | null;
      },
    ) => host.call("profile.create", input),
  );
  ipcMain.handle(
    "profiles:update",
    async (
      _ev,
      input: {
        id: string;
        name?: string;
        authMethod?: AuthMethod;
        vertexProject?: string | null;
        vertexLocation?: string | null;
        vertexCredentialsPath?: string | null;
      },
    ) => {
      const updated = await host.call("profile.update", input);
      if (updated.isActive) {
        await agent.invalidateRuntimes();
      }
      return updated;
    },
  );
  ipcMain.handle("profiles:activate", async (_ev, id: string) => {
    const activated = await host.call("profile.activate", { id });
    await agent.invalidateRuntimes();
    return activated;
  });
  ipcMain.handle("profiles:delete", async (_ev, id: string) => {
    await agent.deleteProfile(id);
  });

  // Token Usage Stats
  ipcMain.handle("stats:tokenUsage", (_ev, days?: number) =>
    host.call("stats.tokenUsage", { days }),
  );

  // Context Checkpoints & /compact
  ipcMain.handle("context:listCheckpoints", (_ev, sessionId: string) =>
    host.call("context.listCheckpoints", { sessionId }),
  );
  ipcMain.handle("context:compact", (_ev, sessionId: string) => agent.compactSession(sessionId));

  // Session Orchestrator & Parallel Workers
  ipcMain.handle("orchestrator:listWorkers", (_ev, parentSessionId: string) =>
    orchestrator.listWorkers(parentSessionId),
  );
  ipcMain.handle(
    "orchestrator:spawnWorkers",
    (
      _ev,
      input: {
        parentSessionId: string;
        workers: Array<{
          role: string;
          task: string;
          subagentId?: string | null;
          modelId?: string | null;
          permissionMode?: PermissionMode;
        }>;
      },
    ) => orchestrator.spawnWorkers(input),
  );
  ipcMain.handle("orchestrator:stopWorker", (_ev, workerSessionId: string) =>
    orchestrator.stopWorker(workerSessionId),
  );
  ipcMain.handle("orchestrator:rerunWorker", (_ev, workerSessionId: string) =>
    orchestrator.rerunWorker(workerSessionId),
  );
  ipcMain.handle(
    "orchestrator:summarizeToParent",
    (
      _ev,
      input: {
        parentSessionId: string;
        workerSessionIds?: string[];
        sendPromptToParent?: boolean;
      },
    ) => orchestrator.summarizeToParent(input),
  );

  // Projects
  ipcMain.handle("projects:list", (_ev, includeArchived = false) =>
    host.call("project.list", { includeArchived }),
  );
  ipcMain.handle("projects:pickAndOpen", async () => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openDirectory"],
          title: "Select Workspace Folder",
        })
      : await dialog.showOpenDialog({
          properties: ["openDirectory"],
          title: "Select Workspace Folder",
        });
    if (res.canceled || res.filePaths.length === 0) return null;
    const chosen = res.filePaths[0];
    if (!chosen) return null;
    return await host.call("project.openOrCreate", { rootPath: chosen });
  });
  ipcMain.handle("projects:pickDirectory", () => pickFolderDialog("Select Folder"));
  ipcMain.handle("projects:openPath", (_ev, rootPath: string, name?: string) =>
    host.call("project.openOrCreate", { rootPath, name }),
  );
  ipcMain.handle("projects:revealInFolder", async (_ev, rootPath: string) => {
    if (rootPath && fs.existsSync(rootPath)) {
      await shell.openPath(rootPath);
    }
  });
  ipcMain.handle(
    "projects:update",
    (
      _ev,
      input: {
        id: string;
        name?: string;
        pinned?: boolean;
        archived?: boolean;
        instructionsEnabled?: boolean;
      },
    ) => host.call("project.update", input),
  );
  ipcMain.handle("projects:addRoot", async (_ev, projectId: string, rootPath: string) => {
    const updated = await host.call("project.addRoot", { projectId, path: rootPath });
    await agent.invalidateRuntimes();
    return updated;
  });
  ipcMain.handle("projects:removeRoot", async (_ev, projectId: string, rootId: string) => {
    const updated = await host.call("project.removeRoot", { projectId, rootId });
    await agent.invalidateRuntimes();
    return updated;
  });
  ipcMain.handle("projects:setPrimaryRoot", async (_ev, projectId: string, rootId: string) => {
    const updated = await host.call("project.setPrimaryRoot", { projectId, rootId });
    await agent.invalidateRuntimes();
    return updated;
  });
  ipcMain.handle(
    "projects:getInstructions",
    (_ev, projectId: string | null, preferredFile?: "AGENTS.md" | ".agy/instructions.md") =>
      extensions.getInstructions(projectId, preferredFile),
  );
  ipcMain.handle(
    "projects:saveInstructions",
    (
      _ev,
      input: {
        scope: "global" | "project";
        projectId?: string | null;
        projectFile?: "AGENTS.md" | ".agy/instructions.md";
        content: string;
      },
    ) => extensions.saveInstructions(input),
  );

  // Project Memories
  ipcMain.handle("memories:list", (_ev, projectId: string) =>
    host.call("memory.list", { projectId }),
  );
  ipcMain.handle(
    "memories:create",
    (_ev, input: { projectId: string; title: string; content: string; enabled?: boolean }) =>
      host.call("memory.create", input),
  );
  ipcMain.handle(
    "memories:update",
    (_ev, input: { id: string; title?: string; content?: string; enabled?: boolean }) =>
      host.call("memory.update", input),
  );
  ipcMain.handle("memories:delete", async (_ev, id: string) => {
    await host.call("memory.delete", { id });
  });

  // MCP Servers
  ipcMain.handle("mcp:list", (_ev, projectId?: string) =>
    host.call("mcp.list", projectId ? { projectId } : {}),
  );
  ipcMain.handle(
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
  ipcMain.handle(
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
      await agent.invalidateRuntimes();
      return updated;
    },
  );
  ipcMain.handle("mcp:toggle", async (_ev, id: string, enabled: boolean) => {
    const updated = await host.call("mcp.toggle", { id, enabled });
    await agent.invalidateRuntimes();
    return updated;
  });
  ipcMain.handle("mcp:delete", async (_ev, id: string) => {
    await host.call("mcp.delete", { id });
    await agent.invalidateRuntimes();
  });
  ipcMain.handle("mcp:test", async (_ev, id: string) => {
    const all = await host.call("mcp.list", {});
    const target = all.find((s) => s.id === id);
    if (!target) {
      return { ok: false, latencyMs: 0, message: "MCP server not found" };
    }
    return await extensions.testMcpServer(target);
  });

  // Skills
  ipcMain.handle("skills:list", (_ev, projectPath?: string | null) =>
    extensions.listSkills(projectPath),
  );
  ipcMain.handle("skills:toggle", (_ev, skillKey: string, enabled: boolean) =>
    extensions.toggleSkill(skillKey, enabled),
  );
  ipcMain.handle(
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
  ipcMain.handle(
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
  ipcMain.handle(
    "skills:importFolder",
    async (_ev, scope: "global" | "project", projectPath?: string | null) => {
      const folder = await pickFolderDialog("Select Skill Folder (containing SKILL.md)");
      if (!folder) return null;
      return await extensions.importSkillFromDirectory(folder, scope, projectPath);
    },
  );

  // Custom Subagents
  ipcMain.handle("subagents:list", () => host.call("subagent.list", {}));
  ipcMain.handle(
    "subagents:create",
    (
      _ev,
      input: {
        slug: string;
        name: string;
        description?: string;
        systemPrompt?: string;
        model?: string | null;
        permissionMode?: PermissionMode | null;
        enabled?: boolean;
      },
    ) => host.call("subagent.create", input),
  );
  ipcMain.handle(
    "subagents:update",
    (
      _ev,
      input: {
        id: string;
        slug?: string;
        name?: string;
        description?: string;
        systemPrompt?: string;
        model?: string | null;
        permissionMode?: PermissionMode | null;
        enabled?: boolean;
      },
    ) => host.call("subagent.update", input),
  );
  ipcMain.handle("subagents:toggle", (_ev, id: string, enabled: boolean) =>
    host.call("subagent.toggle", { id, enabled }),
  );
  ipcMain.handle("subagents:delete", async (_ev, id: string) => {
    await host.call("subagent.delete", { id });
  });

  // Local Plugins
  ipcMain.handle("plugins:list", () => extensions.listPlugins());
  ipcMain.handle("plugins:toggle", async (_ev, pluginId: string, enabled: boolean) => {
    const next = await extensions.togglePlugin(pluginId, enabled);
    await agent.invalidateRuntimes();
    return next;
  });
  ipcMain.handle("plugins:importFolder", async () => {
    const folder = await pickFolderDialog(
      "Select Plugin Folder (containing manifest.json or plugin.json)",
    );
    if (!folder) return null;
    const loaded = await extensions.importPluginFolder(folder);
    await agent.invalidateRuntimes();
    return loaded;
  });
  ipcMain.handle("plugins:createSample", async () => {
    const loaded = await extensions.createSamplePlugin();
    await agent.invalidateRuntimes();
    return loaded;
  });
  ipcMain.handle("plugins:uninstall", async (_ev, pluginId: string) => {
    const next = await extensions.uninstallPlugin(pluginId);
    await agent.invalidateRuntimes();
    return next;
  });

  // Sessions
  ipcMain.handle("sessions:list", (_ev, projectId?: string | null, includeArchived = false) =>
    host.call(
      "session.list",
      projectId === undefined ? { includeArchived } : { projectId, includeArchived },
    ),
  );
  ipcMain.handle(
    "sessions:create",
    (
      _ev,
      input: {
        projectId: string | null;
        title?: string;
        mode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
      },
    ) => host.call("session.create", input),
  );
  ipcMain.handle(
    "sessions:update",
    async (
      _ev,
      input: {
        id: string;
        title?: string;
        mode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
        pinned?: boolean;
        archived?: boolean;
      },
    ) => {
      const updated = await host.call("session.update", input);
      void onRefreshTray();
      return updated;
    },
  );
  ipcMain.handle("sessions:delete", async (_ev, id: string) => {
    await agent.closeSession(id);
    await host.call("session.delete", { id });
    void onRefreshTray();
  });
  ipcMain.handle("sessions:fork", (_ev, id: string, title?: string) =>
    host.call("session.fork", title ? { id, title } : { id }),
  );
  ipcMain.handle(
    "sessions:branchAndTruncate",
    (
      _ev,
      input: {
        sessionId: string;
        fromBlockId?: string | null;
        fromTurnId?: string | null;
        branchTitle?: string | null;
      },
    ) => agent.branchAndTruncate(input),
  );
  ipcMain.handle(
    "sessions:exportSession",
    async (_ev, sessionId: string, format: "markdown" | "json") => {
      const session = await host.call("session.get", { id: sessionId });
      if (!session) throw new Error(`Session not found: ${sessionId}`);
      const [projects, turns, blocks, planApprovals, contextCheckpoints] = await Promise.all([
        host.call("project.list", { includeArchived: true }),
        host.call("turn.list", { sessionId }),
        host.call("transcript.list", { sessionId }),
        host.call("plan.list", { sessionId }),
        host.call("context.listCheckpoints", { sessionId }),
      ]);
      const project = session.projectId
        ? (projects.find((p) => p.id === session.projectId) ?? null)
        : null;
      const ext = format === "markdown" ? "md" : "json";
      const defaultFile = sanitizeExportFilename(session.title, ext);
      const win = getWindow();
      const saveOpts = {
        title: format === "markdown" ? "Export Session as Markdown" : "Export Session as JSON",
        defaultPath: path.join(os.homedir(), defaultFile),
        filters:
          format === "markdown"
            ? [{ name: "Markdown", extensions: ["md"] }]
            : [{ name: "JSON", extensions: ["json"] }],
      };
      const dialogRes = win
        ? await dialog.showSaveDialog(win, saveOpts)
        : await dialog.showSaveDialog(saveOpts);
      if (dialogRes.canceled || !dialogRes.filePath) {
        return { ok: false, canceled: true };
      }
      const bundle = { session, project, turns, blocks, planApprovals, contextCheckpoints };
      const output =
        format === "markdown" ? formatSessionAsMarkdown(bundle) : formatSessionAsJson(bundle);
      fs.writeFileSync(dialogRes.filePath, output, "utf8");
      return { ok: true, filePath: dialogRes.filePath };
    },
  );
  ipcMain.handle("sessions:scanImportSources", async () => {
    const existing = await host.call("session.list", { includeArchived: true });
    const importedKeys = new Set<string>();
    for (const s of existing) {
      if (s.importSource && s.importExternalId) {
        importedKeys.add(`${s.importSource}:${s.importExternalId}`);
      }
    }
    return scanLocalExternalSessions({ alreadyImportedKeys: importedKeys });
  });
  ipcMain.handle(
    "sessions:importSessions",
    async (
      _ev,
      items: Array<{ source: ImportSourceKind; filePath: string; externalId?: string }>,
    ) => {
      const res = await importExternalSessionsToHost(host, items);
      void onRefreshTray();
      return res;
    },
  );
  ipcMain.handle("sessions:importFile", async (_ev, source: ImportSourceKind | "auto" = "auto") => {
    const win = getWindow();
    const openOpts = {
      title: "Select External Session File (JSON / JSONL)",
      properties: ["openFile", "multiSelections"] as Array<"openFile" | "multiSelections">,
      filters: [{ name: "Session Files", extensions: ["jsonl", "json"] }],
    };
    const picked = win
      ? await dialog.showOpenDialog(win, openOpts)
      : await dialog.showOpenDialog(openOpts);
    if (picked.canceled || picked.filePaths.length === 0) return null;
    const res = await importExternalSessionsToHost(
      host,
      picked.filePaths.map((filePath) => ({ source, filePath })),
    );
    void onRefreshTray();
    return res;
  });
  ipcMain.handle(
    "search:transcripts",
    (_ev, query: string, projectId?: string | null, limit?: number) =>
      host.call("search.transcripts", { query, projectId: projectId ?? null, limit }),
  );
  ipcMain.handle("notifications:list", (_ev, unreadOnly?: boolean, limit?: number) =>
    host.call("notification.list", { unreadOnly, limit }),
  );
  ipcMain.handle("notifications:markRead", (_ev, id: string) =>
    host.call("notification.markRead", { id }),
  );
  ipcMain.handle("notifications:markAllRead", () => host.call("notification.markAllRead", {}));
  ipcMain.handle("notifications:clear", () => host.call("notification.clear", {}));
  ipcMain.handle(
    "native:respondCloseRequest",
    (
      _ev,
      input: { action: "tray" | "quit" | "cancel"; remember?: boolean; behavior?: CloseBehavior },
    ) => onRespondCloseRequest(input),
  );
  ipcMain.handle("native:getLauncherStatus", () => launcher.getStatus());
  ipcMain.handle("native:launcherExecute", (_ev, action: LauncherAction) => {
    launcher.execute(action);
  });
  ipcMain.handle("native:launcherHide", () => {
    launcher.hide();
  });
  ipcMain.handle("native:refreshTray", () => onRefreshTray());
  ipcMain.handle("sessions:getTranscript", async (_ev, sessionId: string) => {
    const [turns, blocks, planApprovals] = await Promise.all([
      host.call("turn.list", { sessionId }),
      host.call("transcript.list", { sessionId }),
      host.call("plan.list", { sessionId }),
    ]);
    return {
      turns,
      blocks,
      planApprovals,
      pendingPermissions: agent.getPendingPermissionsForSession(sessionId),
      pendingAsks: agent.getPendingAsksForSession(sessionId),
      queuedPrompts: agent.getQueuedPromptsForSession(sessionId),
    };
  });

  // Agent
  ipcMain.handle("agent:sendPrompt", (_ev, input: SendPromptInput) => agent.sendPrompt(input));
  ipcMain.handle("agent:removeQueuedPrompt", (_ev, sessionId: string, queueItemId: string) => {
    agent.removeQueuedPrompt(sessionId, queueItemId);
  });
  ipcMain.handle("agent:cancelTurn", (_ev, sessionId: string) => agent.cancelTurn(sessionId));
  ipcMain.handle(
    "agent:respondPermission",
    (
      _ev,
      input: {
        requestId: string;
        decision: "allow_once" | "allow_session" | "deny";
        optionId?: string;
      },
    ) => agent.respondPermission(input),
  );
  ipcMain.handle(
    "agent:respondAsk",
    (_ev, input: { requestId: string; optionIds: string[]; customAnswer?: string }) =>
      agent.respondAsk(input),
  );
  ipcMain.handle(
    "agent:resolvePlan",
    (
      _ev,
      input: {
        approvalId: string;
        decision: "approved" | "rejected";
        permissionMode?: PermissionMode;
      },
    ) => agent.resolvePlan(input),
  );
  ipcMain.handle("agent:pickAttachments", async (): Promise<AttachmentInput[]> => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openFile", "multiSelections"],
          title: "Attach Files or Images",
        })
      : await dialog.showOpenDialog({
          properties: ["openFile", "multiSelections"],
          title: "Attach Files or Images",
        });
    if (res.canceled) return [];
    return res.filePaths.map((filePath) => {
      const { mimeType, type } = mimeFromExt(filePath);
      return {
        name: path.basename(filePath),
        path: filePath,
        mimeType,
        type,
      };
    });
  });
  ipcMain.handle(
    "agent:savePastedImage",
    async (
      _ev,
      input: { dataBase64: string; mimeType: string; name?: string },
    ): Promise<AttachmentInput> => {
      const pasteDir = path.join(os.tmpdir(), "agy-d-paste");
      fs.mkdirSync(pasteDir, { recursive: true });
      const ext =
        input.mimeType === "image/jpeg"
          ? ".jpg"
          : input.mimeType === "image/webp"
            ? ".webp"
            : input.mimeType === "image/gif"
              ? ".gif"
              : ".png";
      const fileName =
        input.name?.replace(/[^a-zA-Z0-9._-]/g, "_") ||
        `paste-${Date.now()}-${crypto.randomBytes(3).toString("hex")}${ext}`;
      const filePath = path.join(pasteDir, fileName);
      const buf = Buffer.from(input.dataBase64, "base64");
      fs.writeFileSync(filePath, buf);
      return {
        name: fileName,
        path: filePath,
        mimeType: input.mimeType || "image/png",
        type: "image",
      };
    },
  );
  ipcMain.handle(
    "agent:inspectDroppedFiles",
    async (_ev, filePaths: string[]): Promise<AttachmentInput[]> => {
      const out: AttachmentInput[] = [];
      for (const filePath of filePaths) {
        if (!filePath || typeof filePath !== "string") continue;
        try {
          const stat = fs.statSync(filePath);
          if (!stat.isFile()) continue;
          const { mimeType, type } = mimeFromExt(filePath);
          out.push({
            name: path.basename(filePath),
            path: filePath,
            mimeType,
            type,
          });
        } catch {
          // ignore unreadable dropped paths
        }
      }
      return out;
    },
  );

  // Workspace Files
  ipcMain.handle("files:listTree", (_ev, projectPath: string, relDir?: string, maxDepth?: number) =>
    host.call("files.listTree", { projectPath, relDir, maxDepth }),
  );
  ipcMain.handle("files:readText", (_ev, projectPath: string, relPath: string) =>
    host.call("files.readText", { projectPath, relPath }),
  );
  ipcMain.handle("files:searchNames", (_ev, projectPath: string, query: string, limit?: number) =>
    host.call("files.searchNames", { projectPath, query, limit }),
  );

  // Review & Git
  ipcMain.handle("review:status", (_ev, projectPath: string) =>
    host.call("review.status", { projectPath }),
  );
  ipcMain.handle("review:listTurnSnapshots", (_ev, sessionId: string) =>
    host.call("review.listTurnSnapshots", { sessionId }),
  );
  ipcMain.handle("review:workingTreeDiff", (_ev, projectPath: string) =>
    host.call("review.workingTreeDiff", { projectPath }),
  );
  ipcMain.handle("review:rollbackSnapshot", (_ev, projectPath: string, snapshotId: string) =>
    host.call("review.rollbackSnapshot", { projectPath, snapshotId }),
  );
  ipcMain.handle("review:rollbackTurn", (_ev, projectPath: string, turnId: string) =>
    host.call("review.rollbackTurn", { projectPath, turnId }),
  );
  ipcMain.handle(
    "review:commit",
    (_ev, projectPath: string, message: string, relPaths?: string[]) =>
      host.call("review.commit", { projectPath, message, relPaths }),
  );

  // Preview WebContentsView
  ipcMain.handle("preview:mount", (_ev, bounds: PreviewBounds, initialUrl?: string) =>
    preview.mount(bounds, initialUrl),
  );
  ipcMain.handle("preview:unmount", () => preview.unmount());
  ipcMain.handle("preview:setBounds", (_ev, bounds: PreviewBounds) => preview.setBounds(bounds));
  ipcMain.handle("preview:navigate", (_ev, url: string) => preview.navigate(url));
  ipcMain.handle("preview:goBack", () => preview.goBack());
  ipcMain.handle("preview:goForward", () => preview.goForward());
  ipcMain.handle("preview:reload", () => preview.reload());
  ipcMain.handle("preview:openExternal", (_ev, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      return shell.openExternal(url);
    }
    return undefined;
  });

  // Scheduled Automations
  ipcMain.handle("scheduled:list", () => scheduler.listTasks());
  ipcMain.handle(
    "scheduled:create",
    (
      _ev,
      input: {
        name: string;
        projectId?: string | null;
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
  ipcMain.handle(
    "scheduled:update",
    (
      _ev,
      input: {
        id: string;
        name?: string;
        projectId?: string | null;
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
  ipcMain.handle("scheduled:delete", (_ev, id: string) => scheduler.deleteTask(id));
  ipcMain.handle("scheduled:listRuns", (_ev, taskId: string, limit?: number) =>
    scheduler.listRuns(taskId, limit),
  );
  ipcMain.handle("scheduled:runNow", (_ev, taskId: string) =>
    scheduler.triggerTask(taskId, "manual"),
  );
  ipcMain.handle(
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

  // Git Worktrees
  ipcMain.handle("worktree:probe", (_ev, projectPath: string) =>
    host.call("worktree.probe", { projectPath }),
  );
  ipcMain.handle(
    "worktree:create",
    (
      _ev,
      input: {
        projectId: string;
        projectPath: string;
        sessionTitle?: string;
        baseBranch?: string | null;
        mode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
      },
    ) => host.call("worktree.create", input),
  );
  ipcMain.handle("worktree:list", (_ev, projectPath: string) =>
    host.call("worktree.list", { projectPath }),
  );
  ipcMain.handle(
    "worktree:status",
    (_ev, projectPath: string, worktreePath: string, baseBranch: string) =>
      host.call("worktree.status", { projectPath, worktreePath, baseBranch }),
  );
  ipcMain.handle(
    "worktree:sync",
    (_ev, projectPath: string, worktreePath: string, baseBranch: string) =>
      host.call("worktree.sync", { projectPath, worktreePath, baseBranch }),
  );
  ipcMain.handle(
    "worktree:merge",
    (
      _ev,
      input: {
        projectPath: string;
        worktreePath: string;
        branch: string;
        baseBranch: string;
        previewOnly?: boolean;
        sessionId?: string | null;
      },
    ) => host.call("worktree.merge", input),
  );
  ipcMain.handle(
    "worktree:cleanup",
    async (
      _ev,
      input: {
        projectPath: string;
        worktreePath: string;
        branch: string;
        sessionId?: string | null;
        force?: boolean;
      },
    ) => {
      if (input.sessionId) {
        await agent.closeSession(input.sessionId);
      }
      return await host.call("worktree.cleanup", input);
    },
  );
  ipcMain.handle("worktree:openFolder", async (_ev, worktreePath: string) => {
    await shell.openPath(worktreePath);
  });
}
