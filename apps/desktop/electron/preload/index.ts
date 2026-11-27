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
    startOAuthLogin: () => ipcRenderer.invoke("auth:startOAuthLogin"),
    submitOAuthCode: (codeOrUrl) => ipcRenderer.invoke("auth:submitOAuthCode", codeOrUrl),
    cancelOAuthLogin: () => ipcRenderer.invoke("auth:cancelOAuthLogin"),
    saveApiKey: (apiKey) => ipcRenderer.invoke("auth:saveApiKey", apiKey),
    logout: () => ipcRenderer.invoke("auth:logout"),
    refreshModels: () => ipcRenderer.invoke("auth:refreshModels"),
  },
  projects: {
    list: (includeArchived) => ipcRenderer.invoke("projects:list", includeArchived),
    pickAndOpen: () => ipcRenderer.invoke("projects:pickAndOpen"),
    openPath: (rootPath) => ipcRenderer.invoke("projects:openPath", rootPath),
    revealInFolder: (rootPath) => ipcRenderer.invoke("projects:revealInFolder", rootPath),
    update: (input) => ipcRenderer.invoke("projects:update", input),
  },
  sessions: {
    list: (projectId, includeArchived) =>
      ipcRenderer.invoke("sessions:list", projectId, includeArchived),
    create: (input) => ipcRenderer.invoke("sessions:create", input),
    update: (input) => ipcRenderer.invoke("sessions:update", input),
    delete: (id) => ipcRenderer.invoke("sessions:delete", id),
    fork: (id, title) => ipcRenderer.invoke("sessions:fork", id, title),
    getTranscript: (sessionId) => ipcRenderer.invoke("sessions:getTranscript", sessionId),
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
};

contextBridge.exposeInMainWorld("agyDesktop", agyDesktop);
