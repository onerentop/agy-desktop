import path from "node:path";
import type {
  AppConfig,
  AttachmentInput,
  PermissionMode,
  PreviewBounds,
  SendPromptInput,
  SessionMode,
  ThemeMode,
} from "@agy-desktop/shared";
import { type BrowserWindow, dialog, ipcMain, shell } from "electron";
import type { AgentBridge } from "./agentBridge.ts";
import type { RustHostClient } from "./hostClient.ts";
import type { PreviewViewManager } from "./previewView.ts";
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
  preview: PreviewViewManager;
}): void {
  const { getWindow, host, agent, preview } = deps;

  // Host
  ipcMain.handle("host:ping", () => host.call("host.ping", {}));

  // Config & Theme
  ipcMain.handle("config:get", () => agent.getConfig());
  ipcMain.handle("config:update", async (_ev, patch: Partial<AppConfig>) => {
    const updated = await agent.updateConfig(patch);
    if (patch.theme) {
      applyWindowTheme(getWindow(), patch.theme);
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
  ipcMain.handle("auth:startOAuthLogin", () => agent.startOAuthLogin());
  ipcMain.handle("auth:submitOAuthCode", (_ev, codeOrUrl: string) =>
    agent.submitOAuthCode(codeOrUrl),
  );
  ipcMain.handle("auth:cancelOAuthLogin", () => agent.cancelOAuthLogin());
  ipcMain.handle("auth:saveApiKey", (_ev, apiKey: string) => agent.saveApiKey(apiKey));
  ipcMain.handle("auth:logout", () => agent.logout());
  ipcMain.handle("auth:refreshModels", () => agent.refreshModels());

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
  ipcMain.handle("projects:openPath", (_ev, rootPath: string) =>
    host.call("project.openOrCreate", { rootPath }),
  );
  ipcMain.handle(
    "projects:update",
    (_ev, input: { id: string; name?: string; pinned?: boolean; archived?: boolean }) =>
      host.call("project.update", input),
  );

  // Sessions
  ipcMain.handle("sessions:list", (_ev, projectId?: string | null) =>
    host.call("session.list", projectId === undefined ? {} : { projectId }),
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
    (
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
    ) => host.call("session.update", input),
  );
  ipcMain.handle("sessions:delete", async (_ev, id: string) => {
    await agent.closeSession(id);
    await host.call("session.delete", { id });
  });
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
    };
  });

  // Agent
  ipcMain.handle("agent:sendPrompt", (_ev, input: SendPromptInput) => agent.sendPrompt(input));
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
  ipcMain.handle("agent:respondAsk", (_ev, input: { requestId: string; optionIds: string[] }) =>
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
}
