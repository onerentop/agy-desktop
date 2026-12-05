import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mergeBackendConfigs } from "@agy-desktop/antigravity-acp";
import type { AgentBridge } from "@agy-desktop/server/agentBridge";
import type { ComputerUseService } from "@agy-desktop/server/computerUseService";
import type { DiagnosticsLogger } from "@agy-desktop/server/diagnosticsLogger";
import type { ExtensionsService } from "@agy-desktop/server/extensionsService";
import type { RustHostClient } from "@agy-desktop/server/hostClient";
import { resolveLocalImageToDataUrl } from "@agy-desktop/server/ipc";
import { LanWebUiServer, type RemotePreviewTarget } from "@agy-desktop/server/lanWebUiServer";
import type { ThoughtTranslatorService } from "@agy-desktop/server/thoughtTranslator";
import type { VisualRenderStore } from "@agy-desktop/server/visualRenderStore";
import type { VoiceService } from "@agy-desktop/server/voiceService";
import { runWorktreeSetup } from "@agy-desktop/server/worktreeSetupService";
import {
  type AcpNormalizedEvent,
  type ModelOption,
  resolveBackendModelCatalog,
} from "@agy-desktop/shared";
import type { PreviewViewManager } from "../previewView.ts";
import type { MainRuntimeState } from "./runtimeState.ts";

const REMOTE_ATTACHMENTS_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const REMOTE_ATTACHMENTS_MAX_TOTAL_BYTES = 200 * 1024 * 1024;
const REMOTE_ATTACHMENTS_PRUNE_INTERVAL_MS = 60 * 60 * 1000;
let lastRemoteAttachmentsPruneAt = 0;
let remoteAttachmentsPruneInFlight: Promise<void> | null = null;

export async function pruneRemoteAttachmentsDir(dir: string): Promise<void> {
  if (remoteAttachmentsPruneInFlight) {
    return remoteAttachmentsPruneInFlight;
  }
  const now = Date.now();
  if (
    lastRemoteAttachmentsPruneAt > 0 &&
    now - lastRemoteAttachmentsPruneAt < REMOTE_ATTACHMENTS_PRUNE_INTERVAL_MS
  ) {
    return;
  }
  lastRemoteAttachmentsPruneAt = now;

  const run = (async () => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const survivors: Array<{ filePath: string; size: number; mtimeMs: number }> = [];
    let totalBytes = 0;

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = path.join(dir, entry.name);
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(filePath);
      } catch {
        continue;
      }
      if (now - stat.mtimeMs > REMOTE_ATTACHMENTS_MAX_AGE_MS) {
        await fs.promises.unlink(filePath).catch(() => {});
      } else {
        survivors.push({ filePath, size: stat.size, mtimeMs: stat.mtimeMs });
        totalBytes += stat.size;
      }
    }

    if (totalBytes > REMOTE_ATTACHMENTS_MAX_TOTAL_BYTES) {
      survivors.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const item of survivors) {
        if (totalBytes <= REMOTE_ATTACHMENTS_MAX_TOTAL_BYTES) break;
        try {
          await fs.promises.unlink(item.filePath);
          totalBytes -= item.size;
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
            totalBytes -= item.size;
          }
        }
      }
    }
  })().finally(() => {
    remoteAttachmentsPruneInFlight = null;
  });

  remoteAttachmentsPruneInFlight = run;
  return run;
}

export interface LanWebUiFactoryDeps {
  state: MainRuntimeState;
  userDataDir: string;
  remoteAttachmentsDir: string;
  activeHost: RustHostClient;
  activeAgent: AgentBridge;
  extensions: ExtensionsService;
  activeThoughtTranslator: ThoughtTranslatorService;
  activePreviewManager: PreviewViewManager;
  voiceService: VoiceService;
  visualRenderStore: VisualRenderStore;
  computerUse: ComputerUseService;
  diagnosticsLogger: DiagnosticsLogger;
  emitEvent: (event: AcpNormalizedEvent) => void;
  onRefreshTray: () => Promise<void>;
}

export function createLanWebUiServer(deps: LanWebUiFactoryDeps): LanWebUiServer {
  const {
    state,
    userDataDir,
    remoteAttachmentsDir,
    activeHost,
    activeAgent,
    extensions,
    activeThoughtTranslator,
    activePreviewManager,
    voiceService,
    visualRenderStore,
    computerUse,
    diagnosticsLogger,
    emitEvent,
    onRefreshTray,
  } = deps;

  const resolveProjectRootPath = async (projectId: string): Promise<string | null> => {
    const projects = await activeHost
      .call("project.list", { includeArchived: true })
      .catch(() => []);
    const matched = projects.find((p) => p.id === projectId);
    return matched?.rootPath ?? null;
  };

  const resolveSessionProjectPath = async (sessionId: string): Promise<string | null> => {
    const session = await activeHost.call("session.get", { id: sessionId }).catch(() => null);
    if (!session) return null;
    if (session.worktreePath) return session.worktreePath;
    if (!session.projectId) return null;
    return resolveProjectRootPath(session.projectId);
  };

  return new LanWebUiServer({
    devicesFilePath: path.join(userDataDir, "data", "lan-paired-devices.json"),
    onPushConfigChanged: async (push) => {
      const curCfg = await activeAgent.getConfig();
      await activeAgent.updateConfig({
        lanWebUi: {
          enabled: curCfg.lanWebUi?.enabled ?? Boolean(state.lanWebUiServer?.getStatus().running),
          port: curCfg.lanWebUi?.port ?? state.lanWebUiServer?.getStatus().port ?? 39393,
          allowRemoteFullAccess: curCfg.lanWebUi?.allowRemoteFullAccess ?? false,
          push,
        },
      });
    },
    translateThought: (text, targetLang) =>
      activeThoughtTranslator.translateThought(text, targetLang),
    transcribeVoice: (input) =>
      voiceService.transcribe({
        audioBase64: input.audioBase64,
        mimeType: input.mimeType ?? "audio/wav",
        language: input.language,
        prompt: input.prompt,
      }),
    synthesizeSpeech: (input) => voiceService.synthesizeSpeech(input),
    listSessions: (opts) =>
      activeHost.call("session.list", { includeArchived: Boolean(opts?.includeArchived) }),
    getSessionTranscript: async (sessionId) => {
      const [session, blocks, allPlans, todos, projectPath] = await Promise.all([
        activeHost.call("session.get", { id: sessionId }),
        activeHost.call("transcript.list", { sessionId }),
        activeHost.call("plan.list", { sessionId }).catch(() => []),
        activeHost.call("todo.list", { sessionId }).catch(() => []),
        resolveSessionProjectPath(sessionId),
      ]);
      activeAgent.approveToolImagesFromBlocks(blocks, projectPath);
      const activeIds = new Set(activeAgent.listActiveSessionIds());
      return {
        session,
        blocks,
        pendingPermissions: activeAgent.getPendingPermissionsForSession(sessionId),
        pendingAsks: activeAgent.getPendingAsksForSession(sessionId),
        pendingPlans: allPlans.filter((p) => p.status === "pending"),
        plans: allPlans,
        queuedPrompts: activeAgent.getQueuedPromptsForSession(sessionId),
        todos,
        isRunning: activeIds.has(sessionId),
      };
    },
    sendPrompt: (sessionId, text, attachments) =>
      activeAgent.sendPrompt({
        sessionId,
        text,
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
      }),
    saveRemoteAttachment: async ({ name, mimeType, bytes, type }) => {
      void pruneRemoteAttachmentsDir(remoteAttachmentsDir).catch(() => {});
      const dir = remoteAttachmentsDir;
      await fs.promises.mkdir(dir, { recursive: true });
      const extFromName = path
        .extname(name)
        .replace(/[^a-zA-Z0-9.]/g, "")
        .slice(0, 12);
      const ext =
        extFromName ||
        (mimeType.includes("png")
          ? ".png"
          : mimeType.includes("webp")
            ? ".webp"
            : mimeType.includes("jpeg") || mimeType.includes("jpg")
              ? ".jpg"
              : mimeType.includes("pdf")
                ? ".pdf"
                : ".txt");
      const base =
        path
          .basename(name, path.extname(name))
          .replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, "_")
          .slice(0, 40) || "attachment";
      const filePath = path.join(
        dir,
        `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${base}${ext}`,
      );
      await fs.promises.writeFile(filePath, bytes);
      return {
        name: `${base}${ext}`,
        path: filePath,
        mimeType,
        type,
      };
    },
    deleteRemoteAttachment: async (filePath) => {
      if (!filePath) return;
      const resolvedDir = path.resolve(remoteAttachmentsDir);
      const resolvedFile = path.resolve(filePath);
      const rel = path.relative(resolvedDir, resolvedFile);
      if (!rel || rel === "." || rel.startsWith("..") || path.isAbsolute(rel)) {
        return;
      }
      await fs.promises.unlink(resolvedFile).catch(() => {});
    },
    getQuotaStatus: async (opts) => {
      if (opts?.force) {
        await activeAgent.fetchOfficialQuota({ force: true }).catch(() => {});
      }
      const status = await activeAgent.getQuotaStatus();
      if (!status.officialQuota && !opts?.force) {
        await activeAgent.fetchOfficialQuota({ force: false }).catch(() => {});
        return activeAgent.getQuotaStatus();
      }
      return status;
    },
    cancelTurn: (sessionId) => activeAgent.cancelTurn(sessionId),
    respondPermission: (input) => activeAgent.respondPermission(input),
    respondAsk: (input) => activeAgent.respondAsk(input),
    listProjects: () => activeHost.call("project.list", { includeArchived: false }),
    listModels: async () => {
      const latestCfg = await activeAgent.getConfig();
      const mergedBackends = mergeBackendConfigs(latestCfg.agentBackends);
      const backendModels: Record<string, ModelOption[]> = {};
      for (const b of mergedBackends) {
        backendModels[b.id] = resolveBackendModelCatalog({
          backendId: b.id,
          backendKind: b.kind,
          agyModels: latestCfg.cachedModels ?? [],
          cachedBackendModels: latestCfg.cachedBackendModels ?? {},
          customModels: b.customModels,
          learnedOptions: latestCfg.learnedBackendModelOptions?.[b.id],
        });
      }
      return {
        models: latestCfg.cachedModels ?? [],
        backendModels,
        defaultModelId: latestCfg.defaultModelId ?? null,
        defaultThoughtLevel: latestCfg.defaultThoughtLevel ?? null,
        orchestratorSettings: latestCfg.orchestratorSettings,
        sessionOrchestratorOverrides: latestCfg.sessionOrchestratorOverrides ?? {},
        cliModelLabels: latestCfg.cachedCliModelLabels ?? [],
        backends: mergedBackends.map((b) => ({
          id: b.id,
          kind: b.kind,
          label: b.label,
          enabled: b.enabled !== false,
        })),
      };
    },
    updateOrchestratorSettings: async (input) => {
      const latestCfg = await activeAgent.getConfig();
      const knownBackendIds = new Set(
        mergeBackendConfigs(latestCfg.agentBackends).map((b) => b.id),
      );
      const assertKnownBackendId = (id: string | null | undefined, field: string) => {
        const trimmed = id?.trim();
        if (trimmed && !knownBackendIds.has(trimmed)) {
          throw Object.assign(new Error(`Unknown ${field}: ${trimmed}`), {
            statusCode: 400,
          });
        }
      };
      const nextOrchestrator = input.orchestratorSettings
        ? {
            ...latestCfg.orchestratorSettings,
            ...input.orchestratorSettings,
          }
        : latestCfg.orchestratorSettings;
      assertKnownBackendId(nextOrchestrator.plannerBackendId, "plannerBackendId");
      assertKnownBackendId(nextOrchestrator.executorBackendId, "executorBackendId");
      let nextOverrides = latestCfg.sessionOrchestratorOverrides ?? {};
      if (input.sessionId && input.sessionOverride !== undefined) {
        if (input.sessionOverride === null) {
          const copy = { ...nextOverrides };
          delete copy[input.sessionId];
          nextOverrides = copy;
        } else {
          const prevOv = nextOverrides[input.sessionId];
          const effectivePlannerBackendId =
            input.sessionOverride.plannerBackendId !== undefined
              ? input.sessionOverride.plannerBackendId
              : (prevOv?.plannerBackendId ?? null);
          assertKnownBackendId(effectivePlannerBackendId, "sessionOverride.plannerBackendId");
          const nextPlannerModelId = input.sessionOverride.plannerModelId ?? null;
          const nextPlannerThoughtLevel = input.sessionOverride.plannerThoughtLevel ?? null;
          if (!effectivePlannerBackendId && !nextPlannerModelId && !nextPlannerThoughtLevel) {
            const copy = { ...nextOverrides };
            delete copy[input.sessionId];
            nextOverrides = copy;
          } else {
            const existingSession = await activeHost
              .call("session.get", { id: input.sessionId })
              .catch(() => null);
            if (!existingSession) {
              throw Object.assign(new Error(`Session not found: ${input.sessionId}`), {
                statusCode: 404,
              });
            }
            nextOverrides = {
              ...nextOverrides,
              [input.sessionId]: {
                ...(effectivePlannerBackendId
                  ? { plannerBackendId: effectivePlannerBackendId }
                  : {}),
                plannerModelId: nextPlannerModelId,
                plannerThoughtLevel: nextPlannerThoughtLevel,
              },
            };
          }
        }
      }
      const updated = await activeAgent.updateConfig({
        orchestratorSettings: nextOrchestrator,
        sessionOrchestratorOverrides: nextOverrides,
      });
      return {
        orchestratorSettings: updated.orchestratorSettings,
        sessionOrchestratorOverrides: updated.sessionOrchestratorOverrides ?? {},
      };
    },
    createSession: async (input) => {
      const created = await activeHost.call("session.create", input);
      void activeAgent.prewarm().catch(() => {});
      emitEvent({ type: "sessions_updated", sessionId: created.id });
      void onRefreshTray();
      return created;
    },
    updateSession: async (input) => {
      const normalized =
        input.title !== undefined ? { ...input, titleSource: "user" as const } : input;
      const updated = await activeHost.call("session.update", normalized);
      emitEvent({ type: "sessions_updated", sessionId: updated.id });
      void onRefreshTray();
      return updated;
    },
    deleteSession: async (sessionId) => {
      await activeAgent.closeSession(sessionId);
      await activeHost.call("session.delete", { id: sessionId });
      emitEvent({ type: "sessions_updated", sessionId });
      void onRefreshTray();
    },
    forkSession: async (sessionId, title) => {
      const forked = await activeHost.call(
        "session.fork",
        title ? { id: sessionId, title } : { id: sessionId },
      );
      emitEvent({ type: "sessions_updated", sessionId: forked.id });
      void onRefreshTray();
      return forked;
    },
    switchSessionBackend: (input) => activeAgent.switchSessionBackend(input),
    resolvePlan: (input) => activeAgent.resolvePlan(input),
    getSessionDiff: async (sessionId) => {
      const projectPath = await resolveSessionProjectPath(sessionId);
      if (!projectPath) {
        return {
          status: { isGitRepo: false, branch: null, dirtyCount: 0 },
          entries: [],
          projectPath: null,
        };
      }
      const [status, entries] = await Promise.all([
        activeHost
          .call("review.status", { projectPath })
          .catch(() => ({ isGitRepo: false, branch: null, dirtyCount: 0 })),
        activeHost.call("review.workingTreeDiff", { projectPath }).catch(() => []),
      ]);
      return { status, entries, projectPath };
    },
    getQueuedPrompts: (sessionId) => activeAgent.getQueuedPromptsForSession(sessionId),
    removeQueuedPrompt: (sessionId, itemId) => activeAgent.removeQueuedPrompt(sessionId, itemId),
    steerQueuedPrompt: (sessionId, itemId) => activeAgent.steerQueuedPrompt(sessionId, itemId),
    searchSessionFiles: async (sessionId, query, limit) => {
      const projectPath = await resolveSessionProjectPath(sessionId);
      if (!projectPath) {
        return { projectPath: null, files: [] };
      }
      const files = await activeHost
        .call("files.searchNames", { projectPath, query, limit })
        .catch(() => []);
      return { projectPath, files };
    },
    listSessionSkills: async (sessionId) => {
      const projectPath = await resolveSessionProjectPath(sessionId);
      const allSkills = await extensions.listSkills(projectPath).catch(() => []);
      return allSkills
        .filter((s) => s.enabled)
        .map((s) => ({
          id: s.key,
          name: s.name,
          description: s.description,
          scope: s.scope,
          slug: path.basename(path.dirname(s.filePath)) || s.key,
        }));
    },
    compactSession: (sessionId, options) => activeAgent.compactSession(sessionId, options),
    listSessionSnapshots: (sessionId) =>
      activeHost.call("review.listTurnSnapshots", { sessionId }).catch(() => []),
    rollbackSessionTurn: async (sessionId, turnId) => {
      const snapshots = await activeHost
        .call("review.listTurnSnapshots", { sessionId })
        .catch(() => []);
      if (!snapshots.some((snap) => snap.turnId === turnId)) {
        throw new Error("Snapshot turn does not belong to this session");
      }
      const projectPath = await resolveSessionProjectPath(sessionId);
      if (!projectPath) {
        return {
          ok: false,
          reason: "Session is not bound to a workspace",
          rolledBackPaths: [],
        };
      }
      return activeHost.call("review.rollbackTurn", { projectPath, turnId });
    },
    listSessionTodos: (sessionId) => activeHost.call("todo.list", { sessionId }).catch(() => []),
    listSessionFileTree: async (sessionId, relDir, maxDepth) => {
      const projectPath = await resolveSessionProjectPath(sessionId);
      if (!projectPath) {
        return { projectPath: null, entries: [] };
      }
      const entries = await activeHost.call("files.listTree", {
        projectPath,
        relDir: relDir || undefined,
        maxDepth,
      });
      return { projectPath, entries };
    },
    readSessionFile: async (sessionId, relPath) => {
      const projectPath = await resolveSessionProjectPath(sessionId);
      if (!projectPath) {
        throw new Error("Session is not bound to a workspace");
      }
      return activeHost.call("files.readText", { projectPath, relPath });
    },
    readSessionImage: async (sessionId, rawPath) => {
      const sess = await activeHost.call("session.get", { id: sessionId }).catch(() => null);
      if (!sess) {
        throw Object.assign(new Error(`Session not found: ${sessionId}`), { statusCode: 404 });
      }
      const [projectPath, projects] = await Promise.all([
        resolveSessionProjectPath(sessionId),
        activeHost.call("project.list", { includeArchived: true }).catch(() => []),
      ]);
      const projectRoots = projects.flatMap((p) => [p.rootPath, ...p.roots.map((r) => r.path)]);
      const resolved = resolveLocalImageToDataUrl(rawPath, {
        workspacePath: projectPath ?? null,
        allowedRoots: [
          path.join(userDataDir, "browser-screenshots"),
          path.join(userDataDir, "pasted-images"),
          path.join(userDataDir, "profiles"),
          remoteAttachmentsDir,
          ...projectRoots,
        ],
        approvedFiles: activeAgent.getApprovedToolImagePaths(),
        maxBytes: 10 * 1024 * 1024,
      });
      if (!resolved.ok || !resolved.dataUrl) {
        return { ok: false, error: resolved.error || "Image not found or outside allowed scope" };
      }
      const mimeMatch = /^data:([^;]+);base64,/i.exec(resolved.dataUrl);
      return {
        ok: true,
        dataUrl: resolved.dataUrl,
        mimeType: mimeMatch?.[1] ?? "image/png",
        fileName: path.basename(resolved.resolvedPath || rawPath),
      };
    },
    listBgProcesses: async (sessionId, options) => {
      if (options?.all) {
        return activeHost.call("bg.list", {}).catch(() => []);
      }
      const sessionProcs = await activeHost.call("bg.list", { sessionId }).catch(() => []);
      if (sessionProcs.length > 0) {
        return sessionProcs;
      }
      const allProcs = await activeHost.call("bg.list", {}).catch(() => []);
      return allProcs.filter((p) => p.status === "running");
    },
    getBgProcessOutput: (id) => activeHost.call("bg.getOutput", { id }),
    stopBgProcess: (id) => activeHost.call("bg.stop", { id }),
    probeProjectWorktree: async (projectId) => {
      const projectPath = await resolveProjectRootPath(projectId);
      if (!projectPath) return null;
      return activeHost.call("worktree.probe", { projectPath });
    },
    createWorktreeSession: async (input) => {
      const projectPath = await resolveProjectRootPath(input.projectId);
      if (!projectPath) {
        throw new Error("Project not found");
      }
      const created = await activeHost.call("worktree.create", {
        projectId: input.projectId,
        projectPath,
        sessionTitle: input.title,
        baseBranch: input.baseBranch ?? null,
        mode: input.mode,
        permissionMode: input.permissionMode,
        modelId: input.modelId,
        thoughtLevel: input.thoughtLevel,
      });
      if (created.session.worktreePath) {
        await runWorktreeSetup({
          projectPath,
          worktreePath: created.session.worktreePath,
          branch: created.session.worktreeBranch,
          onLog: (level, msg) => diagnosticsLogger.log("main", level, msg),
        }).catch(() => null);
      }
      void activeAgent.prewarm().catch(() => {});
      emitEvent({ type: "sessions_updated", sessionId: created.session.id });
      void onRefreshTray();
      return created.session;
    },
    commitSessionChanges: async (sessionId, input) => {
      const projectPath = await resolveSessionProjectPath(sessionId);
      if (!projectPath) {
        return { ok: false, error: "Session is not bound to a workspace" };
      }
      return activeHost.call("review.commit", {
        projectPath,
        message: input.message,
        ...(input.relPaths && input.relPaths.length > 0 ? { relPaths: input.relPaths } : {}),
      });
    },
    listPreviewTargets: async (sessionId) => {
      const targets: RemotePreviewTarget[] = [];
      const seen = new Set<string>();
      const lanServerPort = state.lanWebUiServer?.getStatus().port ?? null;

      const addTarget = (target: RemotePreviewTarget) => {
        if (
          !Number.isInteger(target.port) ||
          target.port < 1024 ||
          target.port > 65535 ||
          (lanServerPort !== null && target.port === lanServerPort)
        ) {
          return;
        }
        const normalizedPath = target.path.startsWith("/") ? target.path : `/${target.path}`;
        const key = `${target.port}:${normalizedPath}`;
        if (seen.has(key)) return;
        seen.add(key);
        targets.push({ ...target, path: normalizedPath });
      };

      const previewState = activePreviewManager?.getState();
      for (const tab of previewState?.tabs ?? []) {
        if (!tab.url) continue;
        try {
          const parsed = new URL(tab.url);
          if (parsed.protocol !== "http:") continue;
          const host = parsed.hostname.toLowerCase();
          if (host !== "localhost" && host !== "127.0.0.1" && host !== "::1") continue;
          const port = parsed.port ? Number.parseInt(parsed.port, 10) : 80;
          if (!Number.isInteger(port) || port < 1024 || port > 65535) continue;
          const targetPath = `${parsed.pathname || "/"}${parsed.search || ""}`;
          addTarget({
            id: `tab:${tab.tabId}`,
            title: tab.title?.trim() || `localhost:${port}`,
            url: `http://127.0.0.1:${port}${targetPath}`,
            port,
            path: targetPath,
            source: "preview_tab",
          });
        } catch {
          // Ignore non-URL tabs
        }
      }

      const allProcs = await activeHost.call("bg.list", {}).catch(() => []);
      const runningProcs = allProcs
        .filter((p) => p.status === "running")
        .sort((a, b) => {
          const aMine = a.sessionId === sessionId ? 0 : 1;
          const bMine = b.sessionId === sessionId ? 0 : 1;
          if (aMine !== bMine) return aMine - bMine;
          return b.startedAt - a.startedAt;
        })
        .slice(0, 12);

      const outputs = await Promise.all(
        runningProcs.map(async (proc) => {
          const out = await activeHost
            .call("bg.getOutput", { id: proc.id })
            .catch(() => ({ output: "", truncated: false }));
          return { proc, output: out.output ?? "" };
        }),
      );

      const localUrlRe = /https?:\/\/(localhost|127\.0\.0\.1):(\d{2,5})(\/[^\s"'<>)\]`]*)?/gi;
      for (const { proc, output } of outputs) {
        if (!output) continue;
        const tail = output.length > 32_000 ? output.slice(-32_000) : output;
        let match: RegExpExecArray | null = localUrlRe.exec(tail);
        while (match !== null) {
          const port = Number.parseInt(match[2] ?? "", 10);
          const rawPath = (match[3] ?? "/").replace(/[.,;!?]+$/, "") || "/";
          if (Number.isInteger(port) && port >= 1024 && port <= 65535) {
            addTarget({
              id: `bg:${proc.id}:${port}`,
              title: proc.command.trim().slice(0, 48) || `localhost:${port}`,
              url: `http://127.0.0.1:${port}${rawPath}`,
              port,
              path: rawPath,
              source: "bg_process",
            });
          }
          match = localUrlRe.exec(tail);
        }
        localUrlRe.lastIndex = 0;
      }

      for (const detected of state.terminalServiceInstance?.listDetectedPorts() ?? []) {
        try {
          const parsed = new URL(detected.url);
          const rawPath = `${parsed.pathname || "/"}${parsed.search || ""}`;
          addTarget({
            id: `term:${detected.terminalId}:${detected.port}`,
            title: `Terminal :${detected.port}`,
            url: detected.url,
            port: detected.port,
            path: rawPath,
            source: "bg_process",
          });
        } catch {
          // ignore malformed url
        }
      }

      return targets;
    },
    readVisualRender: (visualId) => visualRenderStore.readVisualRender(visualId),
    getAllPendingApprovals: async () => {
      const sessions = await activeHost.call("session.list", { includeArchived: false });
      const permissions = sessions.flatMap((s) =>
        activeAgent.getPendingPermissionsForSession(s.id),
      );
      const asks = sessions.flatMap((s) => activeAgent.getPendingAsksForSession(s.id));
      const planLists = await Promise.all(
        sessions.map((s) =>
          activeHost
            .call("plan.list", { sessionId: s.id })
            .then((list) => list.filter((p) => p.status === "pending"))
            .catch(() => []),
        ),
      );
      const plans = planLists.flat();
      return { permissions, asks, plans };
    },
    getComputerPolicy: () => computerUse.getPolicyState(),
    grantComputerLease: async (input) => {
      const current = await computerUse.getPolicyState();
      if (!current.enabled) {
        throw new Error(
          "Computer Use is disabled in Desktop Settings. Enable it on the desktop first.",
        );
      }
      await computerUse.requestGrant({
        sessionId: input?.sessionId ?? null,
        maxSteps: input?.maxSteps,
        ttlSeconds: input?.ttlSeconds,
      });
      return await computerUse.getPolicyState();
    },
    emergencyStopComputer: () => computerUse.emergencyStop("remote_emergency_stop"),
    getComputerEmergencyShortcut: () => computerUse.getEmergencyShortcutLabel(),
    listTerminals: () => state.terminalServiceInstance?.list() ?? [],
    createTerminal: (input) => {
      if (!state.terminalServiceInstance) {
        throw new Error("Terminal service not ready");
      }
      return state.terminalServiceInstance.create(input ?? os.homedir());
    },
    getTerminalBuffer: (id, options) =>
      state.terminalServiceInstance?.getBuffer(id, options) ?? {
        ok: false,
        buffer: "",
        delta: "",
        reset: true,
        seq: 0,
        running: false,
        exitCode: null,
      },
    getTerminalOutput: (id, options) =>
      state.terminalServiceInstance?.getBuffer(id, options) ?? {
        ok: false,
        buffer: "",
        delta: "",
        reset: true,
        seq: 0,
        running: false,
        exitCode: null,
      },
    writeTerminal: (id, input, options) =>
      (options?.raw
        ? state.terminalServiceInstance?.writeRaw(id, input)
        : state.terminalServiceInstance?.write(id, input)) ?? {
        ok: false,
        error: "Terminal service not ready",
      },
    writeRawTerminal: (id, rawData) =>
      state.terminalServiceInstance?.writeRaw(id, rawData) ?? {
        ok: false,
        error: "Terminal service not ready",
      },
    renameTerminal: (id, title) =>
      state.terminalServiceInstance?.rename(id, title) ?? { ok: false },
    interruptTerminal: (id) => state.terminalServiceInstance?.interrupt(id) ?? { ok: false },
    clearTerminalBuffer: (id) => {
      state.terminalServiceInstance?.clearBuffer(id);
    },
    closeTerminal: (id) => {
      state.terminalServiceInstance?.close(id);
    },
    onAudit: (action, summary, detail, severity) => {
      void activeHost
        .call("audit.record", {
          category: "lan",
          action,
          summary,
          detail: detail ?? {},
          severity: severity ?? "info",
        })
        .catch(() => {});
    },
  });
}
