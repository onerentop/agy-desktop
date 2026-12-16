import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloneGitRepository } from "../gitClone.ts";
import { assertAllowedWorkspaceRoot } from "../gitDeliveryService.ts";
import { dialog, shell } from "../hostPlatform.ts";
import { UNC_PATH_RE } from "../securityPolicy.ts";
import type { IpcHandlerContext } from "./context.ts";

function createBadRequestError(message: string): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = 400;
  return err;
}

export function assertExistingLocalDirectory(rawPath: string): string {
  const trimmed = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!trimmed || trimmed.includes("\0")) {
    throw createBadRequestError("Project directory path is required.");
  }
  if (UNC_PATH_RE.test(trimmed)) {
    throw createBadRequestError(
      "UNC network paths are not supported for local project directories.",
    );
  }
  if (!path.isAbsolute(trimmed)) {
    throw createBadRequestError(`Project directory path must be an absolute path: ${trimmed}`);
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(trimmed);
  } catch {
    throw createBadRequestError(`Project directory does not exist: ${trimmed}`);
  }
  if (!stat.isDirectory()) {
    throw createBadRequestError(`Project path is not a directory: ${trimmed}`);
  }
  return path.resolve(trimmed);
}

export function registerProjectHandlers(ctx: IpcHandlerContext): void {
  const {
    getWindow,
    host,
    agent,
    extensions,
    issueTracker,
    sleepTimeDreamer,
    handleTrusted,
    pickFolderDialog,
    collectAllowedHookProjectRoots,
    startIssueWorktreeSession,
    onRefreshTray,
  } = ctx;

  // Projects
  handleTrusted("projects:list", (_ev, includeArchived = false) =>
    host.call("project.list", { includeArchived }),
  );
  handleTrusted("projects:pickAndOpen", async () => {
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
  handleTrusted("projects:pickDirectory", () => pickFolderDialog("Select Folder"));
  handleTrusted("projects:openPath", (_ev, rootPath: string, name?: string) => {
    const validatedPath = assertExistingLocalDirectory(rootPath);
    return host.call("project.openOrCreate", { rootPath: validatedPath, name });
  });
  handleTrusted("projects:revealInFolder", async (_ev, rootPath: string) => {
    if (!rootPath) return;
    let resolved = rootPath.trim();
    if (UNC_PATH_RE.test(resolved)) return;
    if (/^file:\/\//i.test(resolved)) {
      try {
        resolved = fileURLToPath(resolved);
      } catch {
        return;
      }
    }
    if (!resolved || UNC_PATH_RE.test(resolved) || !fs.existsSync(resolved)) return;
    try {
      const stat = fs.statSync(resolved);
      if (stat.isDirectory()) {
        await shell.openPath(resolved);
      } else {
        // Never execute arbitrary files via shell.openPath; reveal in OS file manager instead
        shell.showItemInFolder(resolved);
      }
    } catch {
      // ignore unreadable target
    }
  });
  handleTrusted(
    "projects:update",
    (
      _ev,
      input: {
        id: string;
        name?: string;
        pinned?: boolean;
        archived?: boolean;
        instructionsEnabled?: boolean;
        longTermMemoryEnabled?: boolean;
        longTermMemoryBankId?: string | null;
        shareBotMemory?: boolean;
      },
    ) => host.call("project.update", input),
  );
  handleTrusted("projects:addRoot", async (_ev, projectId: string, rootPath: string) => {
    const validatedPath = assertExistingLocalDirectory(rootPath);
    const updated = await host.call("project.addRoot", { projectId, path: validatedPath });
    await agent.invalidateRuntimes();
    return updated;
  });
  handleTrusted("projects:removeRoot", async (_ev, projectId: string, rootId: string) => {
    const updated = await host.call("project.removeRoot", { projectId, rootId });
    await agent.invalidateRuntimes();
    return updated;
  });
  handleTrusted("projects:setPrimaryRoot", async (_ev, projectId: string, rootId: string) => {
    const updated = await host.call("project.setPrimaryRoot", { projectId, rootId });
    await agent.invalidateRuntimes();
    return updated;
  });
  handleTrusted("projects:delete", async (_ev, id: string) => {
    const activeIds = new Set(agent.listActiveSessionIds());
    if (activeIds.size > 0) {
      const projSessions = await host.call("session.list", {
        projectId: id,
        includeArchived: true,
      });
      if (projSessions.some((s) => activeIds.has(s.id))) {
        throw new Error(
          "Cannot delete project while one or more sessions are actively running. Stop active sessions first.",
        );
      }
    }
    await host.call("project.delete", { id });
    void onRefreshTray();
  });
  handleTrusted("projects:pickCloneParentDir", () =>
    pickFolderDialog("Select Parent Directory for Cloned Repository"),
  );
  handleTrusted(
    "projects:cloneFromUrl",
    async (_ev, input: { url: string; parentDir: string; folderName?: string }) => {
      const { targetDir, folderName } = await cloneGitRepository({
        url: input.url,
        parentDir: input.parentDir,
        folderName: input.folderName,
      });
      return await host.call("project.openOrCreate", {
        rootPath: targetDir,
        name: folderName,
      });
    },
  );
  handleTrusted(
    "projects:getInstructions",
    (_ev, projectId: string | null, preferredFile?: "AGENTS.md" | ".agy/instructions.md") =>
      extensions.getInstructions(projectId, preferredFile),
  );
  handleTrusted(
    "projects:saveInstructions",
    async (
      _ev,
      input: {
        scope: "global" | "project";
        projectId?: string | null;
        projectFile?: "AGENTS.md" | ".agy/instructions.md";
        content: string;
      },
    ) => {
      const res = await extensions.saveInstructions(input);
      agent.invalidateCaches();
      if (input.scope === "global") {
        // Refresh idle prewarmed ACP runtimes so new sessions immediately pick up updated systemPrompt.append
        void agent.invalidateRuntimes().catch(() => {});
      }
      return res;
    },
  );

  // Project Memories (Bi-Temporal Validity & Sleep-Time Consolidation)
  handleTrusted("memories:list", (_ev, projectId: string, includeInvalidated = true) =>
    host.call("memory.list", { projectId, includeInvalidated }),
  );
  handleTrusted(
    "memories:create",
    (
      _ev,
      input: {
        projectId: string;
        title: string;
        content: string;
        enabled?: boolean;
        category?: import("@agy-desktop/shared").ProjectMemoryCategory;
      },
    ) => host.call("memory.create", input),
  );
  handleTrusted(
    "memories:update",
    (
      _ev,
      input: {
        id: string;
        title?: string;
        content?: string;
        enabled?: boolean;
        category?: import("@agy-desktop/shared").ProjectMemoryCategory;
        invalidatedAt?: number | null;
      },
    ) => host.call("memory.update", input),
  );
  handleTrusted(
    "memories:supersede",
    (
      _ev,
      input: {
        oldId: string;
        title: string;
        content: string;
        category?: import("@agy-desktop/shared").ProjectMemoryCategory;
        enabled?: boolean;
      },
    ) => host.call("memory.supersede", input),
  );
  handleTrusted("memories:dreamNow", (_ev, projectId: string) =>
    sleepTimeDreamer.dreamProject(projectId),
  );
  handleTrusted("memories:delete", async (_ev, id: string) => {
    await host.call("memory.delete", { id });
  });

  // --- Issue Tracker Integration (GitHub Issues + Linear) ---
  handleTrusted(
    "issues:list",
    async (
      _ev,
      input: {
        projectPath?: string | null;
        provider?: "github" | "linear";
        state?: "open" | "closed" | "all";
        limit?: number;
        search?: string;
      },
    ) => {
      let verifiedPath: string | null = null;
      if (input.projectPath?.trim()) {
        const allowedRoots = await collectAllowedHookProjectRoots();
        verifiedPath = assertAllowedWorkspaceRoot(input.projectPath, allowedRoots);
      }
      return issueTracker.listIssues({ ...input, projectPath: verifiedPath });
    },
  );
  handleTrusted(
    "issues:get",
    async (
      _ev,
      input: { projectPath?: string | null; provider: "github" | "linear"; key: string },
    ) => {
      let verifiedPath: string | null = null;
      if (input.projectPath?.trim()) {
        const allowedRoots = await collectAllowedHookProjectRoots();
        verifiedPath = assertAllowedWorkspaceRoot(input.projectPath, allowedRoots);
      }
      return issueTracker.getIssue({ ...input, projectPath: verifiedPath });
    },
  );
  handleTrusted("issues:saveLinearApiKey", (_ev, apiKey: string) => {
    return issueTracker.saveLinearApiKey(apiKey);
  });
  handleTrusted("issues:getLinearStatus", (_ev) => {
    return { hasKey: issueTracker.hasLinearApiKey() };
  });

  handleTrusted(
    "issues:startWorktreeSession",
    async (
      _ev,
      input: {
        projectId: string;
        projectPath: string;
        issue: import("@agy-desktop/shared").TrackedIssueItem;
        backendId?: string | null;
        modelId?: string | null;
        promptTemplate?: string | null;
        createWorktree?: boolean;
        autoSendPrompt?: boolean;
      },
    ) => {
      return await startIssueWorktreeSession(input);
    },
  );
}
