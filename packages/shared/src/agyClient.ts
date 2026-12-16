import type { AgyTransport } from "./controlPlane.ts";
import type { AgyDesktopApi, PreviewConsoleEntry } from "./ipc.ts";

function subscribeChannel<TPayload>(
  transport: AgyTransport,
  channel: string,
  listener: (payload: TPayload) => void,
): () => void {
  return transport.subscribe(channel, (payload) => {
    listener(payload as TPayload);
  });
}

export function createAgyClient(transport: AgyTransport): AgyDesktopApi {
  return {
    platform: transport.platform,
    host: {
      ping: () => transport.invoke("host:ping", []),
    },
    config: {
      get: () => transport.invoke("config:get", []),
      update: (patch) => transport.invoke("config:update", [patch]),
      setTheme: (theme) => transport.invoke("config:setTheme", [theme]),
    },
    auth: {
      getBinaryStatus: () => transport.invoke("auth:getBinaryStatus", []),
      getStatus: () => transport.invoke("auth:getStatus", []),
      getQuotaStatus: (options) => transport.invoke("auth:getQuotaStatus", [options]),
      fetchOfficialQuota: (options) => transport.invoke("auth:fetchOfficialQuota", [options]),
      openCliUsage: () => transport.invoke("auth:openCliUsage", []),
      startOAuthLogin: (mode) => transport.invoke("auth:startOAuthLogin", [mode]),
      submitOAuthCode: (codeOrUrl) => transport.invoke("auth:submitOAuthCode", [codeOrUrl]),
      cancelOAuthLogin: () => transport.invoke("auth:cancelOAuthLogin", []),
      saveApiKey: (apiKey) => transport.invoke("auth:saveApiKey", [apiKey]),
      saveVertexConfig: (input) => transport.invoke("auth:saveVertexConfig", [input]),
      pickCredentialsFile: () => transport.invoke("auth:pickCredentialsFile", []),
      logout: () => transport.invoke("auth:logout", []),
      refreshModels: () => transport.invoke("auth:refreshModels", []),
      probeSystemKeychain: () => transport.invoke("auth:probeSystemKeychain", []),
      importSystemKeychain: (options) => transport.invoke("auth:importSystemKeychain", [options]),
    },
    profiles: {
      list: () => transport.invoke("profiles:list", []),
      create: (input) => transport.invoke("profiles:create", [input]),
      update: (input) => transport.invoke("profiles:update", [input]),
      activate: (id) => transport.invoke("profiles:activate", [id]),
      delete: (id) => transport.invoke("profiles:delete", [id]),
    },
    stats: {
      tokenUsage: (days) => transport.invoke("stats:tokenUsage", [days]),
      unifiedUsage: (days) => transport.invoke("stats:unifiedUsage", [days]),
    },
    context: {
      listCheckpoints: (sessionId) => transport.invoke("context:listCheckpoints", [sessionId]),
      compact: (sessionId, options) => transport.invoke("context:compact", [sessionId, options]),
    },
    orchestrator: {
      listWorkers: (parentSessionId) =>
        transport.invoke("orchestrator:listWorkers", [parentSessionId]),
      getWorkerMetrics: (parentSessionId) =>
        transport.invoke("orchestrator:getWorkerMetrics", [parentSessionId]),
      spawnWorkers: (input) => transport.invoke("orchestrator:spawnWorkers", [input]),
      stopWorker: (workerSessionId) =>
        transport.invoke("orchestrator:stopWorker", [workerSessionId]),
      rerunWorker: (workerSessionId) =>
        transport.invoke("orchestrator:rerunWorker", [workerSessionId]),
      summarizeToParent: (input) => transport.invoke("orchestrator:summarizeToParent", [input]),
    },
    projects: {
      list: (includeArchived) => transport.invoke("projects:list", [includeArchived]),
      pickAndOpen: () => transport.invoke("projects:pickAndOpen", []),
      pickDirectory: () => transport.invoke("projects:pickDirectory", []),
      openPath: (rootPath, name) => transport.invoke("projects:openPath", [rootPath, name]),
      revealInFolder: (rootPath) => transport.invoke("projects:revealInFolder", [rootPath]),
      update: (input) => transport.invoke("projects:update", [input]),
      addRoot: (projectId, rootPath) => transport.invoke("projects:addRoot", [projectId, rootPath]),
      removeRoot: (projectId, rootId) =>
        transport.invoke("projects:removeRoot", [projectId, rootId]),
      setPrimaryRoot: (projectId, rootId) =>
        transport.invoke("projects:setPrimaryRoot", [projectId, rootId]),
      delete: (id) => transport.invoke("projects:delete", [id]),
      pickCloneParentDir: () => transport.invoke("projects:pickCloneParentDir", []),
      cloneFromUrl: (input) => transport.invoke("projects:cloneFromUrl", [input]),
      getInstructions: (projectId, preferredFile) =>
        transport.invoke("projects:getInstructions", [projectId, preferredFile]),
      saveInstructions: (input) => transport.invoke("projects:saveInstructions", [input]),
    },
    memories: {
      list: (projectId, includeInvalidated) =>
        transport.invoke("memories:list", [projectId, includeInvalidated]),
      create: (input) => transport.invoke("memories:create", [input]),
      update: (input) => transport.invoke("memories:update", [input]),
      supersede: (input) => transport.invoke("memories:supersede", [input]),
      dreamNow: (projectId) => transport.invoke("memories:dreamNow", [projectId]),
      delete: (id) => transport.invoke("memories:delete", [id]),
    },
    mcp: {
      list: (projectId) => transport.invoke("mcp:list", [projectId]),
      create: (input) => transport.invoke("mcp:create", [input]),
      update: (input) => transport.invoke("mcp:update", [input]),
      toggle: (id, enabled) => transport.invoke("mcp:toggle", [id, enabled]),
      delete: (id) => transport.invoke("mcp:delete", [id]),
      test: (id) => transport.invoke("mcp:test", [id]),
      getSecurityStatus: () => transport.invoke("mcp:getSecurityStatus", []),
      trustBaseline: (serverId) => transport.invoke("mcp:trustBaseline", [serverId]),
      getOAuthStatus: (serverId) => transport.invoke("mcp:getOAuthStatus", [serverId]),
      startOAuth: (serverId) => transport.invoke("mcp:startOAuth", [serverId]),
      revokeOAuth: (serverId) => transport.invoke("mcp:revokeOAuth", [serverId]),
      respondElicitation: (input) => transport.invoke("mcp:respondElicitation", [input]),
      onElicitation: (listener) => subscribeChannel(transport, "mcp:elicitation", listener),
    },
    skills: {
      list: (projectPath) => transport.invoke("skills:list", [projectPath]),
      toggle: (skillKey, enabled) => transport.invoke("skills:toggle", [skillKey, enabled]),
      save: (input) => transport.invoke("skills:save", [input]),
      create: (input) => transport.invoke("skills:create", [input]),
      importFolder: (scope, projectPath) =>
        transport.invoke("skills:importFolder", [scope, projectPath]),
      distillFromSession: (input) => transport.invoke("skills:distillFromSession", [input]),
    },
    subagents: {
      list: (projectPath) => transport.invoke("subagents:list", [projectPath]),
      create: (input) => transport.invoke("subagents:create", [input]),
      update: (input) => transport.invoke("subagents:update", [input]),
      toggle: (id, enabled, projectPath) =>
        transport.invoke("subagents:toggle", [id, enabled, projectPath]),
      setModel: (id, model, projectPath) =>
        transport.invoke("subagents:setModel", [id, model, projectPath]),
      setThoughtLevel: (id, thoughtLevel, projectPath) =>
        transport.invoke("subagents:setThoughtLevel", [id, thoughtLevel, projectPath]),
      delete: (id) => transport.invoke("subagents:delete", [id]),
    },
    plugins: {
      list: () => transport.invoke("plugins:list", []),
      toggle: (pluginId, enabled) => transport.invoke("plugins:toggle", [pluginId, enabled]),
      importFolder: () => transport.invoke("plugins:importFolder", []),
      importArchive: () => transport.invoke("plugins:importArchive", []),
      createSample: () => transport.invoke("plugins:createSample", []),
      listCatalog: () => transport.invoke("plugins:listCatalog", []),
      installCatalog: (templateId) => transport.invoke("plugins:installCatalog", [templateId]),
      listReviews: () => transport.invoke("plugins:listReviews", []),
      upsertReview: (input) => transport.invoke("plugins:upsertReview", [input]),
      uninstall: (pluginId) => transport.invoke("plugins:uninstall", [pluginId]),
    },
    localApps: {
      list: (forceRefresh) => transport.invoke("localApps:list", [forceRefresh]),
      openWorkspace: (appId, workspacePath) =>
        transport.invoke("localApps:openWorkspace", [appId, workspacePath]),
      launch: (appId) => transport.invoke("localApps:launch", [appId]),
    },
    sessions: {
      list: (projectId, includeArchived) =>
        transport.invoke("sessions:list", [projectId, includeArchived]),
      create: (input) => transport.invoke("sessions:create", [input]),
      update: (input) => transport.invoke("sessions:update", [input]),
      switchBackend: (input) => transport.invoke("sessions:switchBackend", [input]),
      delete: (id) => transport.invoke("sessions:delete", [id]),
      fork: (id, title) => transport.invoke("sessions:fork", [id, title]),
      forkAtTurn: (input) => transport.invoke("sessions:forkAtTurn", [input]),
      branchAndTruncate: (input) => transport.invoke("sessions:branchAndTruncate", [input]),
      exportSession: (sessionId, format) =>
        transport.invoke("sessions:exportSession", [sessionId, format]),
      buildContextPayload: (input) => transport.invoke("sessions:buildContextPayload", [input]),
      dispatchToSession: (input) => transport.invoke("sessions:dispatchToSession", [input]),
      broadcastToSessions: (input) => transport.invoke("sessions:broadcastToSessions", [input]),
      collectRepliesSummary: (input) => transport.invoke("sessions:collectRepliesSummary", [input]),
      scanImportSources: () => transport.invoke("sessions:scanImportSources", []),
      importSessions: (items) => transport.invoke("sessions:importSessions", [items]),
      importFile: (source) => transport.invoke("sessions:importFile", [source]),
      getTranscript: (sessionId, options) =>
        transport.invoke("sessions:getTranscript", [sessionId, options]),
      loadOlderBlocks: (sessionId, beforeSeq, limit) =>
        transport.invoke("sessions:loadOlderBlocks", [sessionId, beforeSeq, limit]),
      askSideChat: (input) => transport.invoke("sessions:askSideChat", [input]),
    },
    search: {
      transcripts: (query, projectId, limit) =>
        transport.invoke("search:transcripts", [query, projectId, limit]),
    },
    notifications: {
      list: (unreadOnly, limit) => transport.invoke("notifications:list", [unreadOnly, limit]),
      markRead: (id) => transport.invoke("notifications:markRead", [id]),
      markAllRead: () => transport.invoke("notifications:markAllRead", []),
      clear: () => transport.invoke("notifications:clear", []),
    },
    native: {
      respondCloseRequest: (input) => transport.invoke("native:respondCloseRequest", [input]),
      getLauncherStatus: () => transport.invoke("native:getLauncherStatus", []),
      launcherExecute: (action) => transport.invoke("native:launcherExecute", [action]),
      launcherHide: () => transport.invoke("native:launcherHide", []),
      refreshTray: () => transport.invoke("native:refreshTray", []),
    },
    agent: {
      sendPrompt: (input) => transport.invoke("agent:sendPrompt", [input]),
      preattachSession: (sessionId) => transport.invoke("agent:preattachSession", [sessionId]),
      removeQueuedPrompt: (sessionId, queueItemId) =>
        transport.invoke("agent:removeQueuedPrompt", [sessionId, queueItemId]),
      steerQueuedPrompt: (sessionId, queueItemId) =>
        transport.invoke("agent:steerQueuedPrompt", [sessionId, queueItemId]),
      cancelTurn: (sessionId) => transport.invoke("agent:cancelTurn", [sessionId]),
      respondPermission: (input) => transport.invoke("agent:respondPermission", [input]),
      respondAsk: (input) => transport.invoke("agent:respondAsk", [input]),
      resolvePlan: (input) => transport.invoke("agent:resolvePlan", [input]),
      pickAttachments: () => transport.invoke("agent:pickAttachments", []),
      savePastedImage: (input) => transport.invoke("agent:savePastedImage", [input]),
      inspectDroppedFiles: (filePaths) =>
        transport.invoke("agent:inspectDroppedFiles", [filePaths]),
      onEvent: (listener) => subscribeChannel(transport, "agent:event", listener),
    },
    files: {
      listTree: (projectPath, relDir, maxDepth) =>
        transport.invoke("files:listTree", [projectPath, relDir, maxDepth]),
      readText: (projectPath, relPath) =>
        transport.invoke("files:readText", [projectPath, relPath]),
      writeText: (projectPath, relPath, content) =>
        transport.invoke("files:writeText", [projectPath, relPath, content]),
      searchContent: (input) => transport.invoke("files:searchContent", [input]),
      readImageDataUrl: (src, workspacePath) =>
        transport.invoke("files:readImageDataUrl", [src, workspacePath ?? null]),
      copyRichMessage: (input) => transport.invoke("files:copyRichMessage", [input]),
      copyImageDataUrl: (dataUrl) => transport.invoke("files:copyImageDataUrl", [dataUrl]),
      saveImageAs: (input) => transport.invoke("files:saveImageAs", [input]),
      previewDocument: (input) => transport.invoke("files:previewDocument", [input]),
      openWithSystemApp: (filePath, workspacePath) =>
        transport.invoke("files:openWithSystemApp", [filePath, workspacePath ?? null]),
      saveDocumentAs: (input) => transport.invoke("files:saveDocumentAs", [input]),
      searchNames: (projectPath, query, limit) =>
        transport.invoke("files:searchNames", [projectPath, query, limit]),
      searchDirs: (projectPath, query, limit) =>
        transport.invoke("files:searchDirs", [projectPath, query, limit]),
      repoMap: (input) => transport.invoke("files:repoMap", [input]),
      getPathForFile: (file) => (transport.getPathForFile ? transport.getPathForFile(file) : ""),
    },
    modes: {
      list: () => transport.invoke("modes:list", []),
      create: (input) => transport.invoke("modes:create", [input]),
      update: (input) => transport.invoke("modes:update", [input]),
      delete: (id) => transport.invoke("modes:delete", [id]),
    },
    modeRun: {
      get: (sessionId) => transport.invoke("modeRun:get", [sessionId]),
      start: (input) => transport.invoke("modeRun:start", [input]),
      pause: (id, waitReason) => transport.invoke("modeRun:pause", [id, waitReason]),
      resume: (id) => transport.invoke("modeRun:resume", [id]),
      stop: (id) => transport.invoke("modeRun:stop", [id]),
      updateBudget: (input) => transport.invoke("modeRun:updateBudget", [input]),
      finish: (id, completionReport) => transport.invoke("modeRun:finish", [id, completionReport]),
    },
    todos: {
      list: (sessionId) => transport.invoke("todos:list", [sessionId]),
      replace: (sessionId, todos) => transport.invoke("todos:replace", [sessionId, todos]),
      toggle: (sessionId, todoId) => transport.invoke("todos:toggle", [sessionId, todoId]),
      clear: (sessionId) => transport.invoke("todos:clear", [sessionId]),
    },
    bg: {
      start: (input) => transport.invoke("bg:start", [input]),
      list: (sessionId) => transport.invoke("bg:list", [sessionId]),
      getOutput: (id) => transport.invoke("bg:getOutput", [id]),
      stop: (id) => transport.invoke("bg:stop", [id]),
      remove: (id) => transport.invoke("bg:remove", [id]),
    },
    artifacts: {
      list: (sessionId, limit) => transport.invoke("artifacts:list", [sessionId, limit]),
      upsert: (input) => transport.invoke("artifacts:upsert", [input]),
    },
    genUi: {
      openExternal: (html, title) => transport.invoke("genUi:openExternal", [html, title]),
    },
    review: {
      status: (projectPath) => transport.invoke("review:status", [projectPath]),
      listTurnSnapshots: (sessionId) => transport.invoke("review:listTurnSnapshots", [sessionId]),
      workingTreeDiff: (projectPath) => transport.invoke("review:workingTreeDiff", [projectPath]),
      rollbackSnapshot: (projectPath, snapshotId) =>
        transport.invoke("review:rollbackSnapshot", [projectPath, snapshotId]),
      rollbackTurn: (projectPath, turnId) =>
        transport.invoke("review:rollbackTurn", [projectPath, turnId]),
      revertHunk: (input) => transport.invoke("review:revertHunk", [input]),
      commit: (projectPath, message, relPaths) =>
        transport.invoke("review:commit", [projectPath, message, relPaths]),
    },
    preview: {
      getState: () => transport.invoke("preview:getState", []),
      mount: (bounds, initialUrl) => transport.invoke("preview:mount", [bounds, initialUrl]),
      unmount: () => transport.invoke("preview:unmount", []),
      setBounds: (bounds) => transport.invoke("preview:setBounds", [bounds]),
      createTab: (initialUrl) => transport.invoke("preview:createTab", [initialUrl]),
      activateTab: (tabId) => transport.invoke("preview:activateTab", [tabId]),
      closeTab: (tabId) => transport.invoke("preview:closeTab", [tabId]),
      navigate: (url, tabId) => transport.invoke("preview:navigate", [url, tabId]),
      openLocalHtml: (workspacePath, relPath, tabId) =>
        transport.invoke("preview:openLocalHtml", [workspacePath, relPath, tabId]),
      openPreviewHtml: (input) => transport.invoke("preview:openPreviewHtml", [input]),
      goBack: (tabId) => transport.invoke("preview:goBack", [tabId]),
      goForward: (tabId) => transport.invoke("preview:goForward", [tabId]),
      reload: (tabId) => transport.invoke("preview:reload", [tabId]),
      openExternal: (url) => transport.invoke("preview:openExternal", [url]),
      setElementPicker: (enabled, tabId) =>
        transport.invoke("preview:setElementPicker", [enabled, tabId]),
      setViewportPreset: (preset, tabId) =>
        transport.invoke("preview:setViewportPreset", [preset, tabId]),
      getConsoleEntries: (tabId) => transport.invoke("preview:getConsoleEntries", [tabId]),
      clearConsoleEntries: (tabId) => transport.invoke("preview:clearConsoleEntries", [tabId]),
      onStateChange: (listener) => subscribeChannel(transport, "preview:state", listener),
      onElementPicked: (listener) => subscribeChannel(transport, "preview:elementPicked", listener),
      onChoiceSelected: (listener) =>
        subscribeChannel(transport, "preview:choiceSelected", listener),
      onConsoleEntry: (listener) =>
        transport.subscribe("preview:consoleEntry", (payload) => {
          if (
            Array.isArray(payload) &&
            typeof payload[0] === "string" &&
            payload[1] !== undefined
          ) {
            listener(payload[0], payload[1] as PreviewConsoleEntry);
            return;
          }
          if (
            typeof payload === "object" &&
            payload !== null &&
            "tabId" in payload &&
            "entry" in payload &&
            typeof (payload as { tabId: unknown }).tabId === "string"
          ) {
            const typed = payload as { tabId: string; entry: PreviewConsoleEntry };
            listener(typed.tabId, typed.entry);
          }
        }),
    },
    scheduled: {
      list: () => transport.invoke("scheduled:list", []),
      create: (input) => transport.invoke("scheduled:create", [input]),
      update: (input) => transport.invoke("scheduled:update", [input]),
      delete: (id) => transport.invoke("scheduled:delete", [id]),
      listRuns: (taskId, limit) => transport.invoke("scheduled:listRuns", [taskId, limit]),
      runNow: (taskId) => transport.invoke("scheduled:runNow", [taskId]),
      previewNextRun: (input) => transport.invoke("scheduled:previewNextRun", [input]),
    },
    worktree: {
      probe: (projectPath) => transport.invoke("worktree:probe", [projectPath]),
      create: (input) => transport.invoke("worktree:create", [input]),
      list: (projectPath) => transport.invoke("worktree:list", [projectPath]),
      status: (projectPath, worktreePath, baseBranch) =>
        transport.invoke("worktree:status", [projectPath, worktreePath, baseBranch]),
      sync: (projectPath, worktreePath, baseBranch) =>
        transport.invoke("worktree:sync", [projectPath, worktreePath, baseBranch]),
      merge: (input) => transport.invoke("worktree:merge", [input]),
      cleanup: (input) => transport.invoke("worktree:cleanup", [input]),
      openFolder: (worktreePath) => transport.invoke("worktree:openFolder", [worktreePath]),
    },
    network: {
      validateProxy: (proxy) => transport.invoke("network:validateProxy", [proxy]),
      testProxy: (proxy) => transport.invoke("network:testProxy", [proxy]),
      applyProxy: (proxy, allowInsecureEndpoints) =>
        transport.invoke("network:applyProxy", [proxy, allowInsecureEndpoints]),
    },
    vaultSync: {
      exportLocal: (passphrase) => transport.invoke("vaultSync:exportLocal", [passphrase]),
      inspectLocal: (passphrase) => transport.invoke("vaultSync:inspectLocal", [passphrase]),
      restoreLocal: (filePath, passphrase) =>
        transport.invoke("vaultSync:restoreLocal", [filePath, passphrase]),
      getS3State: () => transport.invoke("vaultSync:getS3State", []),
      saveS3Config: (input) => transport.invoke("vaultSync:saveS3Config", [input]),
      testS3: () => transport.invoke("vaultSync:testS3", []),
      pushS3: (passphrase) => transport.invoke("vaultSync:pushS3", [passphrase]),
      pullS3: (passphrase) => transport.invoke("vaultSync:pullS3", [passphrase]),
    },
    storage: {
      getInfo: (options) => transport.invoke("storage:getInfo", [options]),
      pickTargetDir: () => transport.invoke("storage:pickTargetDir", []),
      relocate: (targetDir) => transport.invoke("storage:relocate", [targetDir]),
      resetToDefault: () => transport.invoke("storage:resetToDefault", []),
      cleanupFragments: () => transport.invoke("storage:cleanupFragments", []),
      openDataDir: () => transport.invoke("storage:openDataDir", []),
      relaunch: () => transport.invoke("storage:relaunch", []),
    },
    audit: {
      list: (input) => transport.invoke("audit:list", [input]),
      clear: () => transport.invoke("audit:clear", []),
      exportJson: () => transport.invoke("audit:exportJson", []),
    },
    diagnostics: {
      getSnapshot: () => transport.invoke("diagnostics:getSnapshot", []),
      readLogChannel: (channel, maxLines) =>
        transport.invoke("diagnostics:readLogChannel", [channel, maxLines]),
      exportBundle: () => transport.invoke("diagnostics:exportBundle", []),
      openLogsDir: () => transport.invoke("diagnostics:openLogsDir", []),
    },
    lanWebUi: {
      getStatus: () => transport.invoke("lanWebUi:getStatus", []),
      start: (port) => transport.invoke("lanWebUi:start", [port]),
      stop: () => transport.invoke("lanWebUi:stop", []),
      refreshPairingCode: () => transport.invoke("lanWebUi:refreshPairingCode", []),
      revokeDevice: (deviceId) => transport.invoke("lanWebUi:revokeDevice", [deviceId]),
      revokeAll: () => transport.invoke("lanWebUi:revokeAll", []),
      setQrTarget: (url) => transport.invoke("lanWebUi:setQrTarget", [url]),
      startTunnel: () => transport.invoke("lanWebUi:startTunnel", []),
      stopTunnel: () => transport.invoke("lanWebUi:stopTunnel", []),
      updateSettings: (patch) => transport.invoke("lanWebUi:updateSettings", [patch]),
      testPush: (override) => transport.invoke("lanWebUi:testPush", [override]),
    },
    relay: {
      getStatus: () => transport.invoke("relay:getStatus", []),
      loginAndConnect: (input) => transport.invoke("relay:loginAndConnect", [input]),
      connect: () => transport.invoke("relay:connect", []),
      disconnect: () => transport.invoke("relay:disconnect", []),
      logout: () => transport.invoke("relay:logout", []),
      rotateE2eeKey: () => transport.invoke("relay:rotateE2eeKey", []),
      setRequireE2ee: (requireE2ee) => transport.invoke("relay:setRequireE2ee", [requireE2ee]),
    },
    voice: {
      getSecretState: () => transport.invoke("voice:getSecretState", []),
      saveApiKey: (apiKey) => transport.invoke("voice:saveApiKey", [apiKey]),
      clearApiKey: () => transport.invoke("voice:clearApiKey", []),
      listModels: () => transport.invoke("voice:listModels", []),
      downloadModel: (modelId) => transport.invoke("voice:downloadModel", [modelId]),
      cancelDownload: (modelId) => transport.invoke("voice:cancelDownload", [modelId]),
      deleteModel: (modelId) => transport.invoke("voice:deleteModel", [modelId]),
      onModelProgress: (listener) => subscribeChannel(transport, "voice:modelProgress", listener),
      transcribe: (input) => transport.invoke("voice:transcribe", [input]),
      synthesizeSpeech: (input) => transport.invoke("voice:synthesizeSpeech", [input]),
    },
    remoteHosts: {
      list: () => transport.invoke("remoteHosts:list", []),
      create: (input) => transport.invoke("remoteHosts:create", [input]),
      update: (input) => transport.invoke("remoteHosts:update", [input]),
      delete: (id) => transport.invoke("remoteHosts:delete", [id]),
      probe: (id) => transport.invoke("remoteHosts:probe", [id]),
      listRemoteDirs: (id, remotePath) =>
        transport.invoke("remoteHosts:listRemoteDirs", [id, remotePath]),
      bindRemoteProject: (input) => transport.invoke("remoteHosts:bindRemoteProject", [input]),
      writeFile: (input) => transport.invoke("remoteHosts:writeFile", [input]),
      bootstrapServer: (input) => transport.invoke("remoteHosts:bootstrapServer", [input]),
    },
    computer: {
      getPolicyState: () => transport.invoke("computer:getPolicyState", []),
      getDisplayMetrics: () => transport.invoke("computer:getDisplayMetrics", []),
      updateSettings: (input) => transport.invoke("computer:updateSettings", [input]),
      getCdpStatus: (port) => transport.invoke("computer:cdpStatus", [port]),
      launchCdpBrowser: (port) => transport.invoke("computer:cdpLaunch", [port]),
      requestGrant: (input) => transport.invoke("computer:requestGrant", [input]),
      emergencyStop: () => transport.invoke("computer:emergencyStop", []),
      listCaptureSources: () => transport.invoke("computer:listCaptureSources", []),
      executeAction: (input) => transport.invoke("computer:executeAction", [input]),
      onPolicyChanged: (listener) =>
        subscribeChannel(transport, "computer:policyChanged", listener),
      onGrantNeeded: (listener) => subscribeChannel(transport, "computer:grantNeeded", listener),
    },
    translate: {
      thought: (text, targetLang) => transport.invoke("translate:thought", [text, targetLang]),
    },
    workspaceTrust: {
      list: () => transport.invoke("workspaceTrust:list", []),
      trust: (input) => transport.invoke("workspaceTrust:trust", [input]),
      revoke: (input) => transport.invoke("workspaceTrust:revoke", [input]),
    },
    terminal: {
      list: () => transport.invoke("terminal:list", []),
      listDetectedPorts: () => transport.invoke("terminal:listDetectedPorts", []),
      create: (input) => transport.invoke("terminal:create", [input ?? null]),
      write: (id, input) => transport.invoke("terminal:write", [id, input]),
      writeRaw: (id, data) => transport.invoke("terminal:writeRaw", [id, data]),
      resize: (id, cols, rows) => transport.invoke("terminal:resize", [id, cols, rows]),
      rename: (id, title) => transport.invoke("terminal:rename", [id, title]),
      interrupt: (id) => transport.invoke("terminal:interrupt", [id]),
      getBuffer: (id, options) => transport.invoke("terminal:getBuffer", [id, options]),
      clearBuffer: (id) => transport.invoke("terminal:clearBuffer", [id]),
      close: (id) => transport.invoke("terminal:close", [id]),
      onData: (listener) => subscribeChannel(transport, "terminal:data", listener),
      onExit: (listener) => subscribeChannel(transport, "terminal:exit", listener),
      onPortDetected: (listener) => subscribeChannel(transport, "terminal:portDetected", listener),
    },
    team: {
      getSnapshot: (projectId) => transport.invoke("team:getSnapshot", [projectId ?? null]),
      createTask: (input) => transport.invoke("team:createTask", [input]),
      claimTask: (input) => transport.invoke("team:claimTask", [input]),
      updateTask: (input) => transport.invoke("team:updateTask", [input]),
      deleteTask: (taskId) => transport.invoke("team:deleteTask", [taskId]),
      claimFiles: (input) => transport.invoke("team:claimFiles", [input]),
      releaseFiles: (input) => transport.invoke("team:releaseFiles", [input]),
      subscribeIdle: (input) => transport.invoke("team:subscribeIdle", [input]),
      unsubscribeIdle: (subscriptionId) =>
        transport.invoke("team:unsubscribeIdle", [subscriptionId]),
    },
    visuals: {
      read: (visualId) => transport.invoke("visuals:read", [visualId]),
    },
    permissions: {
      listRules: (projectId) => transport.invoke("permissions:listRules", [projectId ?? null]),
      upsertRule: (input) => transport.invoke("permissions:upsertRule", [input]),
      deleteRule: (id) => transport.invoke("permissions:deleteRule", [id]),
      toggleRule: (id, enabled) => transport.invoke("permissions:toggleRule", [id, enabled]),
      dryRun: (input) => transport.invoke("permissions:dryRun", [input]),
    },
    hooks: {
      getSnapshot: (projectPath) => transport.invoke("hooks:getSnapshot", [projectPath ?? null]),
      saveConfig: (input) => transport.invoke("hooks:saveConfig", [input]),
      trustProject: (projectPath) => transport.invoke("hooks:trustProject", [projectPath]),
      revokeProjectTrust: (projectPath) =>
        transport.invoke("hooks:revokeProjectTrust", [projectPath]),
    },
    gitDelivery: {
      listBranches: (projectPath) => transport.invoke("gitDelivery:listBranches", [projectPath]),
      checkoutBranch: (input) => transport.invoke("gitDelivery:checkoutBranch", [input]),
      commitLog: (projectPath, limit) =>
        transport.invoke("gitDelivery:commitLog", [projectPath, limit]),
      commitDiff: (projectPath, hash) =>
        transport.invoke("gitDelivery:commitDiff", [projectPath, hash]),
      pushBranch: (input) => transport.invoke("gitDelivery:pushBranch", [input]),
      detectChecks: (projectPath) => transport.invoke("gitDelivery:detectChecks", [projectPath]),
      runChecks: (projectPath, checkIds) =>
        transport.invoke("gitDelivery:runChecks", [projectPath, checkIds ?? null]),
      cancelChecks: (projectPath) => transport.invoke("gitDelivery:cancelChecks", [projectPath]),
      getPrStatus: (projectPath, baseBranch) =>
        transport.invoke("gitDelivery:getPrStatus", [projectPath, baseBranch ?? null]),
      createPr: (input) => transport.invoke("gitDelivery:createPr", [input]),
      openExternalUrl: (url) => transport.invoke("gitDelivery:openExternalUrl", [url]),
    },
    autofix: {
      getState: () => transport.invoke("autofix:getState", []),
      upsertWatch: (input) => transport.invoke("autofix:upsertWatch", [input]),
      removeWatch: (id) => transport.invoke("autofix:removeWatch", [id]),
      resetCircuit: (id) => transport.invoke("autofix:resetCircuit", [id]),
      checkNow: (id) => transport.invoke("autofix:checkNow", [id]),
    },
    bots: {
      getConfig: () => transport.invoke("bots:getConfig", []),
      updateConfig: (patch) => transport.invoke("bots:updateConfig", [patch]),
      getStatus: () => transport.invoke("bots:getStatus", []),
      testChannel: (kind) => transport.invoke("bots:testChannel", [kind]),
    },
    issues: {
      list: (input) => transport.invoke("issues:list", [input]),
      get: (input) => transport.invoke("issues:get", [input]),
      saveLinearApiKey: (apiKey) => transport.invoke("issues:saveLinearApiKey", [apiKey]),
      getLinearStatus: () => transport.invoke("issues:getLinearStatus", []),
      startWorktreeSession: (input) => transport.invoke("issues:startWorktreeSession", [input]),
    },
    daemon: {
      getStatus: () => transport.invoke("daemon:getStatus", []),
      enterDaemonMode: () => transport.invoke("daemon:enterDaemonMode", []),
      getAutostart: () => transport.invoke("daemon:getAutostart", []),
      setAutostart: (input) => transport.invoke("daemon:setAutostart", [input]),
    },
    backends: {
      list: () => transport.invoke("backends:list", []),
      probe: (id) => transport.invoke("backends:probe", [id]),
      save: (config) => transport.invoke("backends:save", [config]),
      remove: (id) => transport.invoke("backends:remove", [id]),
      setDefault: (id) => transport.invoke("backends:setDefault", [id]),
      openAuthTerminal: (backendId) => transport.invoke("backends:openAuthTerminal", [backendId]),
      installBridge: (backendId) => transport.invoke("backends:installBridge", [backendId]),
      refreshModels: (backendId) => transport.invoke("backends:refreshModels", [backendId]),
      searchRegistry: (query) => transport.invoke("backends:searchRegistry", [query]),
      installRegistryAgent: (input) => transport.invoke("backends:installRegistryAgent", [input]),
      uninstallRegistryAgent: (backendId) =>
        transport.invoke("backends:uninstallRegistryAgent", [backendId]),
      startAuth: (input) => transport.invoke("backends:startAuth", [input]),
      respondUrlAuth: (input) => transport.invoke("backends:respondUrlAuth", [input]),
      submitAuthCode: (input) => transport.invoke("backends:submitAuthCode", [input]),
      saveAuthCredentials: (input) => transport.invoke("backends:saveAuthCredentials", [input]),
      verifyAuth: (backendId) => transport.invoke("backends:verifyAuth", [backendId]),
      cancelAuth: (backendId) => transport.invoke("backends:cancelAuth", [backendId]),
      logout: (backendId) => transport.invoke("backends:logout", [backendId]),
      listExternalSessions: (input) => transport.invoke("backends:listExternalSessions", [input]),
      importExternalSession: (input) => transport.invoke("backends:importExternalSession", [input]),
      deleteExternalSession: (input) => transport.invoke("backends:deleteExternalSession", [input]),
    },
    issueTriggers: {
      list: (projectId) => transport.invoke("issueTriggers:list", [projectId ?? null]),
      create: (input) => transport.invoke("issueTriggers:create", [input]),
      update: (input) => transport.invoke("issueTriggers:update", [input]),
      remove: (id) => transport.invoke("issueTriggers:remove", [id]),
      pollNow: (triggerId) => transport.invoke("issueTriggers:pollNow", [triggerId]),
      listRuns: (triggerId, limit) =>
        transport.invoke("issueTriggers:listRuns", [triggerId ?? null, limit]),
      retryRun: (runId) => transport.invoke("issueTriggers:retryRun", [runId]),
    },
    reviewQueue: {
      count: (projectId) => transport.invoke("reviewQueue:count", [projectId ?? null]),
      list: (options) => transport.invoke("reviewQueue:list", [options]),
      runChecks: (itemId) => transport.invoke("reviewQueue:runChecks", [itemId]),
      createPr: (input) => transport.invoke("reviewQueue:createPr", [input]),
      mergeWorktree: (input) => transport.invoke("reviewQueue:mergeWorktree", [input]),
      fixChecksWithAi: (itemId) => transport.invoke("reviewQueue:fixChecksWithAi", [itemId]),
      dismiss: (itemId) => transport.invoke("reviewQueue:dismiss", [itemId]),
    },
    longTermMemory: {
      getSecretState: () => transport.invoke("longTermMemory:getSecretState", []),
      saveApiKey: (apiKey) => transport.invoke("longTermMemory:saveApiKey", [apiKey]),
      clearApiKey: () => transport.invoke("longTermMemory:clearApiKey", []),
      testConnection: (override) => transport.invoke("longTermMemory:testConnection", [override]),
      getSessionState: (sessionId) =>
        transport.invoke("longTermMemory:getSessionState", [sessionId]),
      getBankHealth: (input) => transport.invoke("longTermMemory:getBankHealth", [input]),
      recall: (input) => transport.invoke("longTermMemory:recall", [input]),
      reflect: (input) => transport.invoke("longTermMemory:reflect", [input]),
      retain: (input) => transport.invoke("longTermMemory:retain", [input]),
      listMemories: (input) => transport.invoke("longTermMemory:listMemories", [input]),
      invalidateMemory: (input) => transport.invoke("longTermMemory:invalidateMemory", [input]),
      listMentalModels: (input) => transport.invoke("longTermMemory:listMentalModels", [input]),
      createMentalModel: (input) => transport.invoke("longTermMemory:createMentalModel", [input]),
      deleteMentalModel: (input) => transport.invoke("longTermMemory:deleteMentalModel", [input]),
      refreshMentalModel: (input) => transport.invoke("longTermMemory:refreshMentalModel", [input]),
      syncBankProfile: (input) => transport.invoke("longTermMemory:syncBankProfile", [input]),
      syncProjectMemories: (projectId) =>
        transport.invoke("longTermMemory:syncProjectMemories", [projectId]),
      generateBotDraft: (input) => transport.invoke("longTermMemory:generateBotDraft", [input]),
    },
    eventTriggers: {
      list: () => transport.invoke("eventTriggers:list", []),
      upsert: (input) => transport.invoke("eventTriggers:upsert", [input]),
      delete: (id) => transport.invoke("eventTriggers:delete", [id]),
      testFire: (input) => transport.invoke("eventTriggers:testFire", [input]),
    },
    securityPrivacy: {
      testOutboundRedaction: (input) => transport.invoke("security:testOutboundRedaction", [input]),
      addCustomSecret: (input) => transport.invoke("security:addCustomSecret", [input]),
      removeCustomSecret: (id) => transport.invoke("security:removeCustomSecret", [id]),
      getTurnTaintState: (sessionId) => transport.invoke("security:getTurnTaintState", [sessionId]),
      clearTurnTaintState: (sessionId) =>
        transport.invoke("security:clearTurnTaintState", [sessionId]),
      getSandboxStatus: () => transport.invoke("security:getSandboxStatus", []),
      getCostGuardrailStatus: () => transport.invoke("security:getCostGuardrailStatus", []),
      testTelemetry: (override) => transport.invoke("security:testTelemetry", [override]),
    },
    updater: {
      getStatus: () => transport.invoke("updater:getStatus", []),
      checkNow: () => transport.invoke("updater:checkNow", []),
      downloadAndInstall: () => transport.invoke("updater:downloadAndInstall", []),
    },
    a2a: {
      discover: (url) => transport.invoke("a2a:discover", [url]),
      invoke: (input) => transport.invoke("a2a:invoke", [input]),
    },
    swarmBoard: {
      list: (projectId) => transport.invoke("swarmBoard:list", [projectId ?? null]),
      post: (input) => transport.invoke("swarmBoard:post", [input]),
      clear: (projectId) => transport.invoke("swarmBoard:clear", [projectId ?? null]),
    },
    pricing: {
      getStatus: () => transport.invoke("pricing:getStatus", []),
      syncNow: () => transport.invoke("pricing:syncNow", []),
      getRates: (query) => transport.invoke("pricing:getRates", [query ?? ""]),
    },
    workflows: {
      list: (projectId) => transport.invoke("workflows:list", [projectId ?? null]),
      upsert: (input) => transport.invoke("workflows:upsert", [input]),
      delete: (id) => transport.invoke("workflows:delete", [id]),
      run: (input) => transport.invoke("workflows:run", [input]),
      stop: (runId) => transport.invoke("workflows:stop", [runId]),
      listRuns: (workflowId) => transport.invoke("workflows:listRuns", [workflowId ?? null]),
    },
    fleet: {
      getSnapshot: (options) => transport.invoke("fleet:getSnapshot", [options]),
      setPolicy: (policyMode) => transport.invoke("fleet:setPolicy", [policyMode]),
      pauseAgent: (sessionId) => transport.invoke("fleet:pauseAgent", [sessionId]),
      resumeAgent: (sessionId) => transport.invoke("fleet:resumeAgent", [sessionId]),
      listReusableWorkers: () => transport.invoke("fleet:listReusableWorkers", []),
      clearReusableWorkers: () => transport.invoke("fleet:clearReusableWorkers", []),
      cleanupExternalProcesses: (targets) =>
        transport.invoke("fleet:cleanupExternalProcesses", [targets]),
    },
  };
}
