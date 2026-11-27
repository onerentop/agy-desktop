import type { AcpNormalizedEvent, AgyDesktopApi, PreviewState } from "@agy-desktop/shared";
import { contextBridge, ipcRenderer, webUtils } from "electron";

const agyDesktop: AgyDesktopApi = {
  platform: process.platform,
  host: {
    ping: () => ipcRenderer.invoke("host:ping"),
  },
  config: {
    get: () => ipcRenderer.invoke("config:get"),
    update: (patch) => ipcRenderer.invoke("config:update", patch),
    setTheme: (theme) => ipcRenderer.invoke("config:setTheme", theme),
  },
  auth: {
    getBinaryStatus: () => ipcRenderer.invoke("auth:getBinaryStatus"),
    getStatus: () => ipcRenderer.invoke("auth:getStatus"),
    getQuotaStatus: () => ipcRenderer.invoke("auth:getQuotaStatus"),
    startOAuthLogin: (mode) => ipcRenderer.invoke("auth:startOAuthLogin", mode),
    submitOAuthCode: (codeOrUrl) => ipcRenderer.invoke("auth:submitOAuthCode", codeOrUrl),
    cancelOAuthLogin: () => ipcRenderer.invoke("auth:cancelOAuthLogin"),
    saveApiKey: (apiKey) => ipcRenderer.invoke("auth:saveApiKey", apiKey),
    saveVertexConfig: (input) => ipcRenderer.invoke("auth:saveVertexConfig", input),
    pickCredentialsFile: () => ipcRenderer.invoke("auth:pickCredentialsFile"),
    logout: () => ipcRenderer.invoke("auth:logout"),
    refreshModels: () => ipcRenderer.invoke("auth:refreshModels"),
  },
  profiles: {
    list: () => ipcRenderer.invoke("profiles:list"),
    create: (input) => ipcRenderer.invoke("profiles:create", input),
    update: (input) => ipcRenderer.invoke("profiles:update", input),
    activate: (id) => ipcRenderer.invoke("profiles:activate", id),
    delete: (id) => ipcRenderer.invoke("profiles:delete", id),
  },
  stats: {
    tokenUsage: (days) => ipcRenderer.invoke("stats:tokenUsage", days),
  },
  context: {
    listCheckpoints: (sessionId) => ipcRenderer.invoke("context:listCheckpoints", sessionId),
    compact: (sessionId) => ipcRenderer.invoke("context:compact", sessionId),
  },
  orchestrator: {
    listWorkers: (parentSessionId) =>
      ipcRenderer.invoke("orchestrator:listWorkers", parentSessionId),
    spawnWorkers: (input) => ipcRenderer.invoke("orchestrator:spawnWorkers", input),
    stopWorker: (workerSessionId) => ipcRenderer.invoke("orchestrator:stopWorker", workerSessionId),
    rerunWorker: (workerSessionId) =>
      ipcRenderer.invoke("orchestrator:rerunWorker", workerSessionId),
    summarizeToParent: (input) => ipcRenderer.invoke("orchestrator:summarizeToParent", input),
  },
  projects: {
    list: (includeArchived) => ipcRenderer.invoke("projects:list", includeArchived),
    pickAndOpen: () => ipcRenderer.invoke("projects:pickAndOpen"),
    pickDirectory: () => ipcRenderer.invoke("projects:pickDirectory"),
    openPath: (rootPath, name) => ipcRenderer.invoke("projects:openPath", rootPath, name),
    revealInFolder: (rootPath) => ipcRenderer.invoke("projects:revealInFolder", rootPath),
    update: (input) => ipcRenderer.invoke("projects:update", input),
    addRoot: (projectId, rootPath) => ipcRenderer.invoke("projects:addRoot", projectId, rootPath),
    removeRoot: (projectId, rootId) => ipcRenderer.invoke("projects:removeRoot", projectId, rootId),
    setPrimaryRoot: (projectId, rootId) =>
      ipcRenderer.invoke("projects:setPrimaryRoot", projectId, rootId),
    getInstructions: (projectId, preferredFile) =>
      ipcRenderer.invoke("projects:getInstructions", projectId, preferredFile),
    saveInstructions: (input) => ipcRenderer.invoke("projects:saveInstructions", input),
  },
  memories: {
    list: (projectId) => ipcRenderer.invoke("memories:list", projectId),
    create: (input) => ipcRenderer.invoke("memories:create", input),
    update: (input) => ipcRenderer.invoke("memories:update", input),
    delete: (id) => ipcRenderer.invoke("memories:delete", id),
  },
  mcp: {
    list: (projectId) => ipcRenderer.invoke("mcp:list", projectId),
    create: (input) => ipcRenderer.invoke("mcp:create", input),
    update: (input) => ipcRenderer.invoke("mcp:update", input),
    toggle: (id, enabled) => ipcRenderer.invoke("mcp:toggle", id, enabled),
    delete: (id) => ipcRenderer.invoke("mcp:delete", id),
    test: (id) => ipcRenderer.invoke("mcp:test", id),
  },
  skills: {
    list: (projectPath) => ipcRenderer.invoke("skills:list", projectPath),
    toggle: (skillKey, enabled) => ipcRenderer.invoke("skills:toggle", skillKey, enabled),
    save: (input) => ipcRenderer.invoke("skills:save", input),
    create: (input) => ipcRenderer.invoke("skills:create", input),
    importFolder: (scope, projectPath) =>
      ipcRenderer.invoke("skills:importFolder", scope, projectPath),
  },
  subagents: {
    list: () => ipcRenderer.invoke("subagents:list"),
    create: (input) => ipcRenderer.invoke("subagents:create", input),
    update: (input) => ipcRenderer.invoke("subagents:update", input),
    toggle: (id, enabled) => ipcRenderer.invoke("subagents:toggle", id, enabled),
    delete: (id) => ipcRenderer.invoke("subagents:delete", id),
  },
  plugins: {
    list: () => ipcRenderer.invoke("plugins:list"),
    toggle: (pluginId, enabled) => ipcRenderer.invoke("plugins:toggle", pluginId, enabled),
    importFolder: () => ipcRenderer.invoke("plugins:importFolder"),
    createSample: () => ipcRenderer.invoke("plugins:createSample"),
    uninstall: (pluginId) => ipcRenderer.invoke("plugins:uninstall", pluginId),
  },
  sessions: {
    list: (projectId, includeArchived) =>
      ipcRenderer.invoke("sessions:list", projectId, includeArchived),
    create: (input) => ipcRenderer.invoke("sessions:create", input),
    update: (input) => ipcRenderer.invoke("sessions:update", input),
    delete: (id) => ipcRenderer.invoke("sessions:delete", id),
    fork: (id, title) => ipcRenderer.invoke("sessions:fork", id, title),
    branchAndTruncate: (input) => ipcRenderer.invoke("sessions:branchAndTruncate", input),
    exportSession: (sessionId, format) =>
      ipcRenderer.invoke("sessions:exportSession", sessionId, format),
    scanImportSources: () => ipcRenderer.invoke("sessions:scanImportSources"),
    importSessions: (items) => ipcRenderer.invoke("sessions:importSessions", items),
    importFile: (source) => ipcRenderer.invoke("sessions:importFile", source),
    getTranscript: (sessionId) => ipcRenderer.invoke("sessions:getTranscript", sessionId),
  },
  search: {
    transcripts: (query, projectId, limit) =>
      ipcRenderer.invoke("search:transcripts", query, projectId, limit),
  },
  notifications: {
    list: (unreadOnly, limit) => ipcRenderer.invoke("notifications:list", unreadOnly, limit),
    markRead: (id) => ipcRenderer.invoke("notifications:markRead", id),
    markAllRead: () => ipcRenderer.invoke("notifications:markAllRead"),
    clear: () => ipcRenderer.invoke("notifications:clear"),
  },
  native: {
    respondCloseRequest: (input) => ipcRenderer.invoke("native:respondCloseRequest", input),
    getLauncherStatus: () => ipcRenderer.invoke("native:getLauncherStatus"),
    launcherExecute: (action) => ipcRenderer.invoke("native:launcherExecute", action),
    launcherHide: () => ipcRenderer.invoke("native:launcherHide"),
    refreshTray: () => ipcRenderer.invoke("native:refreshTray"),
  },
  agent: {
    sendPrompt: (input) => ipcRenderer.invoke("agent:sendPrompt", input),
    removeQueuedPrompt: (sessionId, queueItemId) =>
      ipcRenderer.invoke("agent:removeQueuedPrompt", sessionId, queueItemId),
    cancelTurn: (sessionId) => ipcRenderer.invoke("agent:cancelTurn", sessionId),
    respondPermission: (input) => ipcRenderer.invoke("agent:respondPermission", input),
    respondAsk: (input) => ipcRenderer.invoke("agent:respondAsk", input),
    resolvePlan: (input) => ipcRenderer.invoke("agent:resolvePlan", input),
    pickAttachments: () => ipcRenderer.invoke("agent:pickAttachments"),
    savePastedImage: (input) => ipcRenderer.invoke("agent:savePastedImage", input),
    inspectDroppedFiles: (filePaths) => ipcRenderer.invoke("agent:inspectDroppedFiles", filePaths),
    onEvent: (listener) => {
      const handler = (_ev: Electron.IpcRendererEvent, event: AcpNormalizedEvent) => {
        listener(event);
      };
      ipcRenderer.on("agent:event", handler);
      return () => {
        ipcRenderer.removeListener("agent:event", handler);
      };
    },
  },
  files: {
    listTree: (projectPath, relDir, maxDepth) =>
      ipcRenderer.invoke("files:listTree", projectPath, relDir, maxDepth),
    readText: (projectPath, relPath) => ipcRenderer.invoke("files:readText", projectPath, relPath),
    searchNames: (projectPath, query, limit) =>
      ipcRenderer.invoke("files:searchNames", projectPath, query, limit),
    getPathForFile: (file) => webUtils.getPathForFile(file),
  },
  review: {
    status: (projectPath) => ipcRenderer.invoke("review:status", projectPath),
    listTurnSnapshots: (sessionId) => ipcRenderer.invoke("review:listTurnSnapshots", sessionId),
    workingTreeDiff: (projectPath) => ipcRenderer.invoke("review:workingTreeDiff", projectPath),
    rollbackSnapshot: (projectPath, snapshotId) =>
      ipcRenderer.invoke("review:rollbackSnapshot", projectPath, snapshotId),
    rollbackTurn: (projectPath, turnId) =>
      ipcRenderer.invoke("review:rollbackTurn", projectPath, turnId),
    commit: (projectPath, message, relPaths) =>
      ipcRenderer.invoke("review:commit", projectPath, message, relPaths),
  },
  preview: {
    mount: (bounds, initialUrl) => ipcRenderer.invoke("preview:mount", bounds, initialUrl),
    unmount: () => ipcRenderer.invoke("preview:unmount"),
    setBounds: (bounds) => ipcRenderer.invoke("preview:setBounds", bounds),
    navigate: (url) => ipcRenderer.invoke("preview:navigate", url),
    goBack: () => ipcRenderer.invoke("preview:goBack"),
    goForward: () => ipcRenderer.invoke("preview:goForward"),
    reload: () => ipcRenderer.invoke("preview:reload"),
    openExternal: (url) => ipcRenderer.invoke("preview:openExternal", url),
    onStateChange: (listener) => {
      const handler = (_ev: Electron.IpcRendererEvent, state: PreviewState) => {
        listener(state);
      };
      ipcRenderer.on("preview:state", handler);
      return () => {
        ipcRenderer.removeListener("preview:state", handler);
      };
    },
  },
  scheduled: {
    list: () => ipcRenderer.invoke("scheduled:list"),
    create: (input) => ipcRenderer.invoke("scheduled:create", input),
    update: (input) => ipcRenderer.invoke("scheduled:update", input),
    delete: (id) => ipcRenderer.invoke("scheduled:delete", id),
    listRuns: (taskId, limit) => ipcRenderer.invoke("scheduled:listRuns", taskId, limit),
    runNow: (taskId) => ipcRenderer.invoke("scheduled:runNow", taskId),
    previewNextRun: (input) => ipcRenderer.invoke("scheduled:previewNextRun", input),
  },
  worktree: {
    probe: (projectPath) => ipcRenderer.invoke("worktree:probe", projectPath),
    create: (input) => ipcRenderer.invoke("worktree:create", input),
    list: (projectPath) => ipcRenderer.invoke("worktree:list", projectPath),
    status: (projectPath, worktreePath, baseBranch) =>
      ipcRenderer.invoke("worktree:status", projectPath, worktreePath, baseBranch),
    sync: (projectPath, worktreePath, baseBranch) =>
      ipcRenderer.invoke("worktree:sync", projectPath, worktreePath, baseBranch),
    merge: (input) => ipcRenderer.invoke("worktree:merge", input),
    cleanup: (input) => ipcRenderer.invoke("worktree:cleanup", input),
    openFolder: (worktreePath) => ipcRenderer.invoke("worktree:openFolder", worktreePath),
  },
};

contextBridge.exposeInMainWorld("agyDesktop", agyDesktop);
