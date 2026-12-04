import type {
  AcpNormalizedEvent,
  AgyDesktopApi,
  PreviewChoiceSelection,
  PreviewConsoleEntry,
  PreviewPickedElement,
  PreviewTabsState,
  VoiceModelProgressEvent,
} from "@agy-desktop/shared";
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
    getQuotaStatus: (options) => ipcRenderer.invoke("auth:getQuotaStatus", options),
    fetchOfficialQuota: (options) => ipcRenderer.invoke("auth:fetchOfficialQuota", options),
    openCliUsage: () => ipcRenderer.invoke("auth:openCliUsage"),
    startOAuthLogin: (mode) => ipcRenderer.invoke("auth:startOAuthLogin", mode),
    submitOAuthCode: (codeOrUrl) => ipcRenderer.invoke("auth:submitOAuthCode", codeOrUrl),
    cancelOAuthLogin: () => ipcRenderer.invoke("auth:cancelOAuthLogin"),
    saveApiKey: (apiKey) => ipcRenderer.invoke("auth:saveApiKey", apiKey),
    saveVertexConfig: (input) => ipcRenderer.invoke("auth:saveVertexConfig", input),
    pickCredentialsFile: () => ipcRenderer.invoke("auth:pickCredentialsFile"),
    logout: () => ipcRenderer.invoke("auth:logout"),
    refreshModels: () => ipcRenderer.invoke("auth:refreshModels"),
    probeSystemKeychain: () => ipcRenderer.invoke("auth:probeSystemKeychain"),
    importSystemKeychain: (options) => ipcRenderer.invoke("auth:importSystemKeychain", options),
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
    unifiedUsage: (days) => ipcRenderer.invoke("stats:unifiedUsage", days),
  },
  context: {
    listCheckpoints: (sessionId) => ipcRenderer.invoke("context:listCheckpoints", sessionId),
    compact: (sessionId, options) => ipcRenderer.invoke("context:compact", sessionId, options),
  },
  orchestrator: {
    listWorkers: (parentSessionId) =>
      ipcRenderer.invoke("orchestrator:listWorkers", parentSessionId),
    getWorkerMetrics: (parentSessionId) =>
      ipcRenderer.invoke("orchestrator:getWorkerMetrics", parentSessionId),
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
    delete: (id) => ipcRenderer.invoke("projects:delete", id),
    pickCloneParentDir: () => ipcRenderer.invoke("projects:pickCloneParentDir"),
    cloneFromUrl: (input) => ipcRenderer.invoke("projects:cloneFromUrl", input),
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
    getSecurityStatus: () => ipcRenderer.invoke("mcp:getSecurityStatus"),
    trustBaseline: (serverId) => ipcRenderer.invoke("mcp:trustBaseline", serverId),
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
    list: (projectPath) => ipcRenderer.invoke("subagents:list", projectPath),
    create: (input) => ipcRenderer.invoke("subagents:create", input),
    update: (input) => ipcRenderer.invoke("subagents:update", input),
    toggle: (id, enabled, projectPath) =>
      ipcRenderer.invoke("subagents:toggle", id, enabled, projectPath),
    setModel: (id, model, projectPath) =>
      ipcRenderer.invoke("subagents:setModel", id, model, projectPath),
    setThoughtLevel: (id, thoughtLevel, projectPath) =>
      ipcRenderer.invoke("subagents:setThoughtLevel", id, thoughtLevel, projectPath),
    delete: (id) => ipcRenderer.invoke("subagents:delete", id),
  },
  plugins: {
    list: () => ipcRenderer.invoke("plugins:list"),
    toggle: (pluginId, enabled) => ipcRenderer.invoke("plugins:toggle", pluginId, enabled),
    importFolder: () => ipcRenderer.invoke("plugins:importFolder"),
    importArchive: () => ipcRenderer.invoke("plugins:importArchive"),
    createSample: () => ipcRenderer.invoke("plugins:createSample"),
    listCatalog: () => ipcRenderer.invoke("plugins:listCatalog"),
    installCatalog: (templateId) => ipcRenderer.invoke("plugins:installCatalog", templateId),
    listReviews: () => ipcRenderer.invoke("plugins:listReviews"),
    upsertReview: (input) => ipcRenderer.invoke("plugins:upsertReview", input),
    uninstall: (pluginId) => ipcRenderer.invoke("plugins:uninstall", pluginId),
  },
  localApps: {
    list: (forceRefresh) => ipcRenderer.invoke("localApps:list", forceRefresh),
    openWorkspace: (appId, workspacePath) =>
      ipcRenderer.invoke("localApps:openWorkspace", appId, workspacePath),
    launch: (appId) => ipcRenderer.invoke("localApps:launch", appId),
  },
  sessions: {
    list: (projectId, includeArchived) =>
      ipcRenderer.invoke("sessions:list", projectId, includeArchived),
    create: (input) => ipcRenderer.invoke("sessions:create", input),
    update: (input) => ipcRenderer.invoke("sessions:update", input),
    switchBackend: (input) => ipcRenderer.invoke("sessions:switchBackend", input),
    delete: (id) => ipcRenderer.invoke("sessions:delete", id),
    fork: (id, title) => ipcRenderer.invoke("sessions:fork", id, title),
    forkAtTurn: (input) => ipcRenderer.invoke("sessions:forkAtTurn", input),
    branchAndTruncate: (input) => ipcRenderer.invoke("sessions:branchAndTruncate", input),
    exportSession: (sessionId, format) =>
      ipcRenderer.invoke("sessions:exportSession", sessionId, format),
    buildContextPayload: (input) => ipcRenderer.invoke("sessions:buildContextPayload", input),
    dispatchToSession: (input) => ipcRenderer.invoke("sessions:dispatchToSession", input),
    broadcastToSessions: (input) => ipcRenderer.invoke("sessions:broadcastToSessions", input),
    collectRepliesSummary: (input) => ipcRenderer.invoke("sessions:collectRepliesSummary", input),
    scanImportSources: () => ipcRenderer.invoke("sessions:scanImportSources"),
    importSessions: (items) => ipcRenderer.invoke("sessions:importSessions", items),
    importFile: (source) => ipcRenderer.invoke("sessions:importFile", source),
    getTranscript: (sessionId, options) =>
      ipcRenderer.invoke("sessions:getTranscript", sessionId, options),
    loadOlderBlocks: (sessionId, beforeSeq, limit) =>
      ipcRenderer.invoke("sessions:loadOlderBlocks", sessionId, beforeSeq, limit),
    askSideChat: (input) => ipcRenderer.invoke("sessions:askSideChat", input),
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
    preattachSession: (sessionId) => ipcRenderer.invoke("agent:preattachSession", sessionId),
    removeQueuedPrompt: (sessionId, queueItemId) =>
      ipcRenderer.invoke("agent:removeQueuedPrompt", sessionId, queueItemId),
    steerQueuedPrompt: (sessionId, queueItemId) =>
      ipcRenderer.invoke("agent:steerQueuedPrompt", sessionId, queueItemId),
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
    writeText: (projectPath, relPath, content) =>
      ipcRenderer.invoke("files:writeText", projectPath, relPath, content),
    searchContent: (input) => ipcRenderer.invoke("files:searchContent", input),
    readImageDataUrl: (src, workspacePath) =>
      ipcRenderer.invoke("files:readImageDataUrl", src, workspacePath ?? null),
    copyRichMessage: (input) => ipcRenderer.invoke("files:copyRichMessage", input),
    copyImageDataUrl: (dataUrl) => ipcRenderer.invoke("files:copyImageDataUrl", dataUrl),
    saveImageAs: (input) => ipcRenderer.invoke("files:saveImageAs", input),
    previewDocument: (input) => ipcRenderer.invoke("files:previewDocument", input),
    openWithSystemApp: (filePath, workspacePath) =>
      ipcRenderer.invoke("files:openWithSystemApp", filePath, workspacePath ?? null),
    saveDocumentAs: (input) => ipcRenderer.invoke("files:saveDocumentAs", input),
    searchNames: (projectPath, query, limit) =>
      ipcRenderer.invoke("files:searchNames", projectPath, query, limit),
    searchDirs: (projectPath, query, limit) =>
      ipcRenderer.invoke("files:searchDirs", projectPath, query, limit),
    getPathForFile: (file) => webUtils.getPathForFile(file),
  },
  modes: {
    list: () => ipcRenderer.invoke("modes:list"),
    create: (input) => ipcRenderer.invoke("modes:create", input),
    update: (input) => ipcRenderer.invoke("modes:update", input),
    delete: (id) => ipcRenderer.invoke("modes:delete", id),
  },
  modeRun: {
    get: (sessionId) => ipcRenderer.invoke("modeRun:get", sessionId),
    start: (input) => ipcRenderer.invoke("modeRun:start", input),
    pause: (id, waitReason) => ipcRenderer.invoke("modeRun:pause", id, waitReason),
    resume: (id) => ipcRenderer.invoke("modeRun:resume", id),
    stop: (id) => ipcRenderer.invoke("modeRun:stop", id),
    updateBudget: (input) => ipcRenderer.invoke("modeRun:updateBudget", input),
    finish: (id, completionReport) => ipcRenderer.invoke("modeRun:finish", id, completionReport),
  },
  todos: {
    list: (sessionId) => ipcRenderer.invoke("todos:list", sessionId),
    replace: (sessionId, todos) => ipcRenderer.invoke("todos:replace", sessionId, todos),
    toggle: (sessionId, todoId) => ipcRenderer.invoke("todos:toggle", sessionId, todoId),
    clear: (sessionId) => ipcRenderer.invoke("todos:clear", sessionId),
  },
  bg: {
    start: (input) => ipcRenderer.invoke("bg:start", input),
    list: (sessionId) => ipcRenderer.invoke("bg:list", sessionId),
    getOutput: (id) => ipcRenderer.invoke("bg:getOutput", id),
    stop: (id) => ipcRenderer.invoke("bg:stop", id),
    remove: (id) => ipcRenderer.invoke("bg:remove", id),
  },
  artifacts: {
    list: (sessionId, limit) => ipcRenderer.invoke("artifacts:list", sessionId, limit),
    upsert: (input) => ipcRenderer.invoke("artifacts:upsert", input),
  },
  genUi: {
    openExternal: (html, title) => ipcRenderer.invoke("genUi:openExternal", html, title),
  },
  review: {
    status: (projectPath) => ipcRenderer.invoke("review:status", projectPath),
    listTurnSnapshots: (sessionId) => ipcRenderer.invoke("review:listTurnSnapshots", sessionId),
    workingTreeDiff: (projectPath) => ipcRenderer.invoke("review:workingTreeDiff", projectPath),
    rollbackSnapshot: (projectPath, snapshotId) =>
      ipcRenderer.invoke("review:rollbackSnapshot", projectPath, snapshotId),
    rollbackTurn: (projectPath, turnId) =>
      ipcRenderer.invoke("review:rollbackTurn", projectPath, turnId),
    revertHunk: (input) => ipcRenderer.invoke("review:revertHunk", input),
    commit: (projectPath, message, relPaths) =>
      ipcRenderer.invoke("review:commit", projectPath, message, relPaths),
  },
  preview: {
    getState: () => ipcRenderer.invoke("preview:getState"),
    mount: (bounds, initialUrl) => ipcRenderer.invoke("preview:mount", bounds, initialUrl),
    unmount: () => ipcRenderer.invoke("preview:unmount"),
    setBounds: (bounds) => ipcRenderer.invoke("preview:setBounds", bounds),
    createTab: (initialUrl) => ipcRenderer.invoke("preview:createTab", initialUrl),
    activateTab: (tabId) => ipcRenderer.invoke("preview:activateTab", tabId),
    closeTab: (tabId) => ipcRenderer.invoke("preview:closeTab", tabId),
    navigate: (url, tabId) => ipcRenderer.invoke("preview:navigate", url, tabId),
    openLocalHtml: (workspacePath, relPath, tabId) =>
      ipcRenderer.invoke("preview:openLocalHtml", workspacePath, relPath, tabId),
    openPreviewHtml: (input) => ipcRenderer.invoke("preview:openPreviewHtml", input),
    goBack: (tabId) => ipcRenderer.invoke("preview:goBack", tabId),
    goForward: (tabId) => ipcRenderer.invoke("preview:goForward", tabId),
    reload: (tabId) => ipcRenderer.invoke("preview:reload", tabId),
    openExternal: (url) => ipcRenderer.invoke("preview:openExternal", url),
    setElementPicker: (enabled, tabId) =>
      ipcRenderer.invoke("preview:setElementPicker", enabled, tabId),
    setViewportPreset: (preset, tabId) =>
      ipcRenderer.invoke("preview:setViewportPreset", preset, tabId),
    getConsoleEntries: (tabId) => ipcRenderer.invoke("preview:getConsoleEntries", tabId),
    clearConsoleEntries: (tabId) => ipcRenderer.invoke("preview:clearConsoleEntries", tabId),
    onStateChange: (listener) => {
      const handler = (_ev: Electron.IpcRendererEvent, state: PreviewTabsState) => {
        listener(state);
      };
      ipcRenderer.on("preview:state", handler);
      return () => {
        ipcRenderer.removeListener("preview:state", handler);
      };
    },
    onElementPicked: (listener) => {
      const handler = (_ev: Electron.IpcRendererEvent, element: PreviewPickedElement) => {
        listener(element);
      };
      ipcRenderer.on("preview:elementPicked", handler);
      return () => {
        ipcRenderer.removeListener("preview:elementPicked", handler);
      };
    },
    onChoiceSelected: (listener) => {
      const handler = (_ev: Electron.IpcRendererEvent, choice: PreviewChoiceSelection) => {
        listener(choice);
      };
      ipcRenderer.on("preview:choiceSelected", handler);
      return () => {
        ipcRenderer.removeListener("preview:choiceSelected", handler);
      };
    },
    onConsoleEntry: (listener) => {
      const handler = (
        _ev: Electron.IpcRendererEvent,
        tabId: string,
        entry: PreviewConsoleEntry,
      ) => {
        listener(tabId, entry);
      };
      ipcRenderer.on("preview:consoleEntry", handler);
      return () => {
        ipcRenderer.removeListener("preview:consoleEntry", handler);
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
  network: {
    validateProxy: (proxy) => ipcRenderer.invoke("network:validateProxy", proxy),
    testProxy: (proxy) => ipcRenderer.invoke("network:testProxy", proxy),
    applyProxy: (proxy, allowInsecureEndpoints) =>
      ipcRenderer.invoke("network:applyProxy", proxy, allowInsecureEndpoints),
  },
  vaultSync: {
    exportLocal: (passphrase) => ipcRenderer.invoke("vaultSync:exportLocal", passphrase),
    inspectLocal: (passphrase) => ipcRenderer.invoke("vaultSync:inspectLocal", passphrase),
    restoreLocal: (filePath, passphrase) =>
      ipcRenderer.invoke("vaultSync:restoreLocal", filePath, passphrase),
    getS3State: () => ipcRenderer.invoke("vaultSync:getS3State"),
    saveS3Config: (input) => ipcRenderer.invoke("vaultSync:saveS3Config", input),
    testS3: () => ipcRenderer.invoke("vaultSync:testS3"),
    pushS3: (passphrase) => ipcRenderer.invoke("vaultSync:pushS3", passphrase),
    pullS3: (passphrase) => ipcRenderer.invoke("vaultSync:pullS3", passphrase),
  },
  storage: {
    getInfo: (options) => ipcRenderer.invoke("storage:getInfo", options),
    pickTargetDir: () => ipcRenderer.invoke("storage:pickTargetDir"),
    relocate: (targetDir) => ipcRenderer.invoke("storage:relocate", targetDir),
    resetToDefault: () => ipcRenderer.invoke("storage:resetToDefault"),
    cleanupFragments: () => ipcRenderer.invoke("storage:cleanupFragments"),
    openDataDir: () => ipcRenderer.invoke("storage:openDataDir"),
    relaunch: () => ipcRenderer.invoke("storage:relaunch"),
  },
  audit: {
    list: (input) => ipcRenderer.invoke("audit:list", input),
    clear: () => ipcRenderer.invoke("audit:clear"),
    exportJson: () => ipcRenderer.invoke("audit:exportJson"),
  },
  diagnostics: {
    getSnapshot: () => ipcRenderer.invoke("diagnostics:getSnapshot"),
    readLogChannel: (channel, maxLines) =>
      ipcRenderer.invoke("diagnostics:readLogChannel", channel, maxLines),
    exportBundle: () => ipcRenderer.invoke("diagnostics:exportBundle"),
    openLogsDir: () => ipcRenderer.invoke("diagnostics:openLogsDir"),
  },
  lanWebUi: {
    getStatus: () => ipcRenderer.invoke("lanWebUi:getStatus"),
    start: (port) => ipcRenderer.invoke("lanWebUi:start", port),
    stop: () => ipcRenderer.invoke("lanWebUi:stop"),
    refreshPairingCode: () => ipcRenderer.invoke("lanWebUi:refreshPairingCode"),
    revokeDevice: (deviceId) => ipcRenderer.invoke("lanWebUi:revokeDevice", deviceId),
    revokeAll: () => ipcRenderer.invoke("lanWebUi:revokeAll"),
    setQrTarget: (url) => ipcRenderer.invoke("lanWebUi:setQrTarget", url),
    startTunnel: () => ipcRenderer.invoke("lanWebUi:startTunnel"),
    stopTunnel: () => ipcRenderer.invoke("lanWebUi:stopTunnel"),
    updateSettings: (patch) => ipcRenderer.invoke("lanWebUi:updateSettings", patch),
    testPush: (override) => ipcRenderer.invoke("lanWebUi:testPush", override),
  },
  relay: {
    getStatus: () => ipcRenderer.invoke("relay:getStatus"),
    loginAndConnect: (input) => ipcRenderer.invoke("relay:loginAndConnect", input),
    connect: () => ipcRenderer.invoke("relay:connect"),
    disconnect: () => ipcRenderer.invoke("relay:disconnect"),
    logout: () => ipcRenderer.invoke("relay:logout"),
    rotateE2eeKey: () => ipcRenderer.invoke("relay:rotateE2eeKey"),
    setRequireE2ee: (requireE2ee) => ipcRenderer.invoke("relay:setRequireE2ee", requireE2ee),
  },
  voice: {
    getSecretState: () => ipcRenderer.invoke("voice:getSecretState"),
    saveApiKey: (apiKey) => ipcRenderer.invoke("voice:saveApiKey", apiKey),
    clearApiKey: () => ipcRenderer.invoke("voice:clearApiKey"),
    listModels: () => ipcRenderer.invoke("voice:listModels"),
    downloadModel: (modelId) => ipcRenderer.invoke("voice:downloadModel", modelId),
    cancelDownload: (modelId) => ipcRenderer.invoke("voice:cancelDownload", modelId),
    deleteModel: (modelId) => ipcRenderer.invoke("voice:deleteModel", modelId),
    onModelProgress: (listener) => {
      const wrapped = (_ev: Electron.IpcRendererEvent, event: VoiceModelProgressEvent) =>
        listener(event);
      ipcRenderer.on("voice:modelProgress", wrapped);
      return () => {
        ipcRenderer.removeListener("voice:modelProgress", wrapped);
      };
    },
    transcribe: (input) => ipcRenderer.invoke("voice:transcribe", input),
    synthesizeSpeech: (input) => ipcRenderer.invoke("voice:synthesizeSpeech", input),
  },
  remoteHosts: {
    list: () => ipcRenderer.invoke("remoteHosts:list"),
    create: (input) => ipcRenderer.invoke("remoteHosts:create", input),
    update: (input) => ipcRenderer.invoke("remoteHosts:update", input),
    delete: (id) => ipcRenderer.invoke("remoteHosts:delete", id),
    probe: (id) => ipcRenderer.invoke("remoteHosts:probe", id),
    listRemoteDirs: (id, remotePath) =>
      ipcRenderer.invoke("remoteHosts:listRemoteDirs", id, remotePath),
    bindRemoteProject: (input) => ipcRenderer.invoke("remoteHosts:bindRemoteProject", input),
  },
  computer: {
    getPolicyState: () => ipcRenderer.invoke("computer:getPolicyState"),
    getDisplayMetrics: () => ipcRenderer.invoke("computer:getDisplayMetrics"),
    updateSettings: (input) => ipcRenderer.invoke("computer:updateSettings", input),
    getCdpStatus: (port) => ipcRenderer.invoke("computer:cdpStatus", port),
    launchCdpBrowser: (port) => ipcRenderer.invoke("computer:cdpLaunch", port),
    requestGrant: (input) => ipcRenderer.invoke("computer:requestGrant", input),
    emergencyStop: () => ipcRenderer.invoke("computer:emergencyStop"),
    listCaptureSources: () => ipcRenderer.invoke("computer:listCaptureSources"),
    executeAction: (input) => ipcRenderer.invoke("computer:executeAction", input),
    onPolicyChanged: (listener) => {
      const wrapped = (_ev: Electron.IpcRendererEvent, data: Parameters<typeof listener>[0]) =>
        listener(data);
      ipcRenderer.on("computer:policyChanged", wrapped);
      return () => ipcRenderer.removeListener("computer:policyChanged", wrapped);
    },
    onGrantNeeded: (listener) => {
      const wrapped = (_ev: Electron.IpcRendererEvent, data: Parameters<typeof listener>[0]) =>
        listener(data);
      ipcRenderer.on("computer:grantNeeded", wrapped);
      return () => ipcRenderer.removeListener("computer:grantNeeded", wrapped);
    },
  },
  translate: {
    thought: (text, targetLang) => ipcRenderer.invoke("translate:thought", text, targetLang),
  },
  workspaceTrust: {
    list: () => ipcRenderer.invoke("workspaceTrust:list"),
    trust: (input) => ipcRenderer.invoke("workspaceTrust:trust", input),
    revoke: (input) => ipcRenderer.invoke("workspaceTrust:revoke", input),
  },
  terminal: {
    list: () => ipcRenderer.invoke("terminal:list"),
    listDetectedPorts: () => ipcRenderer.invoke("terminal:listDetectedPorts"),
    create: (input) => ipcRenderer.invoke("terminal:create", input ?? null),
    write: (id, input) => ipcRenderer.invoke("terminal:write", id, input),
    writeRaw: (id, data) => ipcRenderer.invoke("terminal:writeRaw", id, data),
    rename: (id, title) => ipcRenderer.invoke("terminal:rename", id, title),
    interrupt: (id) => ipcRenderer.invoke("terminal:interrupt", id),
    getBuffer: (id, options) => ipcRenderer.invoke("terminal:getBuffer", id, options),
    clearBuffer: (id) => ipcRenderer.invoke("terminal:clearBuffer", id),
    close: (id) => ipcRenderer.invoke("terminal:close", id),
    onData: (listener) => {
      const wrapped = (
        _ev: Electron.IpcRendererEvent,
        data: { id: string; chunk: string; seq?: number },
      ) => listener(data);
      ipcRenderer.on("terminal:data", wrapped);
      return () => ipcRenderer.removeListener("terminal:data", wrapped);
    },
    onExit: (listener) => {
      const wrapped = (
        _ev: Electron.IpcRendererEvent,
        data: { id: string; exitCode: number | null },
      ) => listener(data);
      ipcRenderer.on("terminal:exit", wrapped);
      return () => ipcRenderer.removeListener("terminal:exit", wrapped);
    },
    onPortDetected: (listener) => {
      const wrapped = (
        _ev: Electron.IpcRendererEvent,
        data: { terminalId: string; port: number; url: string; cwd: string; detectedAt: number },
      ) => listener(data);
      ipcRenderer.on("terminal:portDetected", wrapped);
      return () => ipcRenderer.removeListener("terminal:portDetected", wrapped);
    },
  },
  team: {
    getSnapshot: (projectId) => ipcRenderer.invoke("team:getSnapshot", projectId ?? null),
    createTask: (input) => ipcRenderer.invoke("team:createTask", input),
    claimTask: (input) => ipcRenderer.invoke("team:claimTask", input),
    updateTask: (input) => ipcRenderer.invoke("team:updateTask", input),
    deleteTask: (taskId) => ipcRenderer.invoke("team:deleteTask", taskId),
    claimFiles: (input) => ipcRenderer.invoke("team:claimFiles", input),
    releaseFiles: (input) => ipcRenderer.invoke("team:releaseFiles", input),
    subscribeIdle: (input) => ipcRenderer.invoke("team:subscribeIdle", input),
    unsubscribeIdle: (subscriptionId) => ipcRenderer.invoke("team:unsubscribeIdle", subscriptionId),
  },
  visuals: {
    read: (visualId) => ipcRenderer.invoke("visuals:read", visualId),
  },
  permissions: {
    listRules: (projectId) => ipcRenderer.invoke("permissions:listRules", projectId ?? null),
    upsertRule: (input) => ipcRenderer.invoke("permissions:upsertRule", input),
    deleteRule: (id) => ipcRenderer.invoke("permissions:deleteRule", id),
    toggleRule: (id, enabled) => ipcRenderer.invoke("permissions:toggleRule", id, enabled),
    dryRun: (input) => ipcRenderer.invoke("permissions:dryRun", input),
  },
  hooks: {
    getSnapshot: (projectPath) => ipcRenderer.invoke("hooks:getSnapshot", projectPath ?? null),
    saveConfig: (input) => ipcRenderer.invoke("hooks:saveConfig", input),
    trustProject: (projectPath) => ipcRenderer.invoke("hooks:trustProject", projectPath),
    revokeProjectTrust: (projectPath) =>
      ipcRenderer.invoke("hooks:revokeProjectTrust", projectPath),
  },
  gitDelivery: {
    listBranches: (projectPath) => ipcRenderer.invoke("gitDelivery:listBranches", projectPath),
    checkoutBranch: (input) => ipcRenderer.invoke("gitDelivery:checkoutBranch", input),
    commitLog: (projectPath, limit) =>
      ipcRenderer.invoke("gitDelivery:commitLog", projectPath, limit),
    commitDiff: (projectPath, hash) =>
      ipcRenderer.invoke("gitDelivery:commitDiff", projectPath, hash),
    pushBranch: (input) => ipcRenderer.invoke("gitDelivery:pushBranch", input),
    detectChecks: (projectPath) => ipcRenderer.invoke("gitDelivery:detectChecks", projectPath),
    runChecks: (projectPath, checkIds) =>
      ipcRenderer.invoke("gitDelivery:runChecks", projectPath, checkIds ?? null),
    cancelChecks: (projectPath) => ipcRenderer.invoke("gitDelivery:cancelChecks", projectPath),
    getPrStatus: (projectPath, baseBranch) =>
      ipcRenderer.invoke("gitDelivery:getPrStatus", projectPath, baseBranch ?? null),
    createPr: (input) => ipcRenderer.invoke("gitDelivery:createPr", input),
    openExternalUrl: (url) => ipcRenderer.invoke("gitDelivery:openExternalUrl", url),
  },
  autofix: {
    getState: () => ipcRenderer.invoke("autofix:getState"),
    upsertWatch: (input) => ipcRenderer.invoke("autofix:upsertWatch", input),
    removeWatch: (id) => ipcRenderer.invoke("autofix:removeWatch", id),
    resetCircuit: (id) => ipcRenderer.invoke("autofix:resetCircuit", id),
    checkNow: (id) => ipcRenderer.invoke("autofix:checkNow", id),
  },
  bots: {
    getConfig: () => ipcRenderer.invoke("bots:getConfig"),
    updateConfig: (patch) => ipcRenderer.invoke("bots:updateConfig", patch),
    getStatus: () => ipcRenderer.invoke("bots:getStatus"),
    testChannel: (kind) => ipcRenderer.invoke("bots:testChannel", kind),
  },
  issues: {
    list: (input) => ipcRenderer.invoke("issues:list", input),
    get: (input) => ipcRenderer.invoke("issues:get", input),
    saveLinearApiKey: (apiKey) => ipcRenderer.invoke("issues:saveLinearApiKey", apiKey),
    getLinearStatus: () => ipcRenderer.invoke("issues:getLinearStatus"),
    startWorktreeSession: (input) => ipcRenderer.invoke("issues:startWorktreeSession", input),
  },
  daemon: {
    getStatus: () => ipcRenderer.invoke("daemon:getStatus"),
    enterDaemonMode: () => ipcRenderer.invoke("daemon:enterDaemonMode"),
    getAutostart: () => ipcRenderer.invoke("daemon:getAutostart"),
    setAutostart: (input) => ipcRenderer.invoke("daemon:setAutostart", input),
  },
  backends: {
    list: () => ipcRenderer.invoke("backends:list"),
    probe: (id) => ipcRenderer.invoke("backends:probe", id),
    save: (config) => ipcRenderer.invoke("backends:save", config),
    remove: (id) => ipcRenderer.invoke("backends:remove", id),
    setDefault: (id) => ipcRenderer.invoke("backends:setDefault", id),
    openAuthTerminal: (backendId) => ipcRenderer.invoke("backends:openAuthTerminal", backendId),
    installBridge: (backendId) => ipcRenderer.invoke("backends:installBridge", backendId),
    refreshModels: (backendId) => ipcRenderer.invoke("backends:refreshModels", backendId),
    searchRegistry: (query) => ipcRenderer.invoke("backends:searchRegistry", query),
    installRegistryAgent: (input) =>
      ipcRenderer.invoke("backends:installRegistryAgent", input),
    uninstallRegistryAgent: (backendId) =>
      ipcRenderer.invoke("backends:uninstallRegistryAgent", backendId),
    startAuth: (input) => ipcRenderer.invoke("backends:startAuth", input),
    respondUrlAuth: (input) => ipcRenderer.invoke("backends:respondUrlAuth", input),
    submitAuthCode: (input) => ipcRenderer.invoke("backends:submitAuthCode", input),
    saveAuthCredentials: (input) => ipcRenderer.invoke("backends:saveAuthCredentials", input),
    verifyAuth: (backendId) => ipcRenderer.invoke("backends:verifyAuth", backendId),
    cancelAuth: (backendId) => ipcRenderer.invoke("backends:cancelAuth", backendId),
    logout: (backendId) => ipcRenderer.invoke("backends:logout", backendId),
    listExternalSessions: (input) => ipcRenderer.invoke("backends:listExternalSessions", input),
    importExternalSession: (input) => ipcRenderer.invoke("backends:importExternalSession", input),
    deleteExternalSession: (input) => ipcRenderer.invoke("backends:deleteExternalSession", input),
  },
  issueTriggers: {
    list: (projectId) => ipcRenderer.invoke("issueTriggers:list", projectId ?? null),
    create: (input) => ipcRenderer.invoke("issueTriggers:create", input),
    update: (input) => ipcRenderer.invoke("issueTriggers:update", input),
    remove: (id) => ipcRenderer.invoke("issueTriggers:remove", id),
    pollNow: (triggerId) => ipcRenderer.invoke("issueTriggers:pollNow", triggerId),
    listRuns: (triggerId, limit) =>
      ipcRenderer.invoke("issueTriggers:listRuns", triggerId ?? null, limit),
    retryRun: (runId) => ipcRenderer.invoke("issueTriggers:retryRun", runId),
  },
  reviewQueue: {
    count: (projectId) => ipcRenderer.invoke("reviewQueue:count", projectId ?? null),
    list: (options) => ipcRenderer.invoke("reviewQueue:list", options),
    runChecks: (itemId) => ipcRenderer.invoke("reviewQueue:runChecks", itemId),
    createPr: (input) => ipcRenderer.invoke("reviewQueue:createPr", input),
    mergeWorktree: (input) => ipcRenderer.invoke("reviewQueue:mergeWorktree", input),
    fixChecksWithAi: (itemId) => ipcRenderer.invoke("reviewQueue:fixChecksWithAi", itemId),
    dismiss: (itemId) => ipcRenderer.invoke("reviewQueue:dismiss", itemId),
  },
};

contextBridge.exposeInMainWorld("agyDesktop", agyDesktop);
