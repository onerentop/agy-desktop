/**
 * Standalone headless control-plane server CLI (`agy-server`).
 *
 * Runs the full AGY backend (`RustHostClient`, `SecretStore`, `ExtensionsService`,
 * `AgentBridge`, `InteractiveTerminalService`, `LanWebUiServer`) under plain Node 22
 * without requiring Electron GUI.
 */
import fs from "node:fs";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mergeBackendConfigs } from "@agy-desktop/antigravity-acp";
import {
  type AcpNormalizedEvent,
  DEFAULT_COMMAND_SANDBOX_CONFIG,
  type ModelOption,
  resolveBackendModelCatalog,
} from "@agy-desktop/shared";
import { AgentBridge } from "./agentBridge.ts";
import type { BuiltInBrowserMcpServer } from "./builtInBrowserMcp.ts";
import { ComputerUseService } from "./computerUseService.ts";
import type {
  DesktopLauncherPort,
  DesktopLocalAppsPort,
  DesktopPowerPort,
  DesktopPreviewManagerPort,
} from "./desktopHostPorts.ts";
import { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import { createEnterpriseServices } from "./enterpriseServicesFactory.ts";
import { ExtensionsService } from "./extensionsService.ts";
import { createFleetGovernorService } from "./fleet/createFleetGovernor.ts";
import { createHeadlessBuiltInMcpServer } from "./headlessBuiltInMcp.ts";
import { RustHostClient } from "./hostClient.ts";
import { registerIpcHandlers } from "./ipc.ts";
import {
  LanWebUiServer,
  listLanIpv4Addresses,
  type RemotePreviewTarget,
} from "./lanWebUiServer.ts";
import { configureGlobalHooksDir } from "./lifecycleHooksService.ts";
import { LongTermMemoryService } from "./memory/longTermMemoryService.ts";
import { OrchestratorService } from "./orchestratorService.ts";
import { RemoteSshService } from "./remoteSshService.ts";
import { SchedulerService } from "./schedulerService.ts";
import { SecretStore } from "./secrets.ts";
import { TeamCoordinationService } from "./teamCoordinationService.ts";
import { InteractiveTerminalService } from "./terminalService.ts";
import { VaultSyncService } from "./vaultSyncService.ts";
import { VisualRenderStore } from "./visualRenderStore.ts";
import { VoiceService } from "./voiceService.ts";
import { configureWorkspaceTrustStore } from "./workspaceTrustService.ts";
import { runWorktreeSetup } from "./worktreeSetupService.ts";

export interface HeadlessServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  mobileDistDir?: string;
  desktopWebDistDir?: string;
  hostBin?: string;
  allowRemoteFullAccess?: boolean;
  preferMobileWebDist?: boolean;
  silent?: boolean;
}

export interface HeadlessServerHandle {
  port: number;
  host: string;
  localUrl: string;
  lanUrls: string[];
  webAppUrl: string;
  desktopWebUrl: string;
  pairingCode: string;
  dataDir: string;
  mobileDistDir: string | null;
  desktopWebDistDir: string | null;
  lanWebUiServer: LanWebUiServer;
  stop: () => Promise<void>;
}

export interface ParsedHeadlessCliArgs {
  help: boolean;
  options: HeadlessServerOptions;
}

const DEFAULT_PORT = 39393;
const DEFAULT_HOST = "0.0.0.0";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function isLoopbackRemoteAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  const normalized = addr.startsWith("::ffff:") ? addr.slice(7) : addr;
  return normalized === "127.0.0.1" || normalized === "::1";
}

function hasValidIndexHtml(dirPath: string): boolean {
  try {
    return (
      fs.statSync(dirPath).isDirectory() && fs.statSync(path.join(dirPath, "index.html")).isFile()
    );
  } catch {
    return false;
  }
}

export function resolveHeadlessHostBinary(explicitPath?: string): string {
  const exeName =
    process.platform === "win32" ? "agy-desktop-host-core.exe" : "agy-desktop-host-core";

  const directCandidates = [explicitPath?.trim(), process.env.AGY_HOST_CORE_BIN?.trim()].filter(
    (v): v is string => Boolean(v),
  );
  for (const candidate of directCandidates) {
    const resolved = path.resolve(candidate);
    if (fs.existsSync(resolved)) {
      return resolved;
    }
    if (explicitPath?.trim() && candidate === explicitPath.trim()) {
      throw new Error(`Specified --host-bin not found: ${resolved}`);
    }
  }

  const baseDirs = new Set<string>([process.cwd()]);
  try {
    const currentFile = fileURLToPath(import.meta.url);
    const currentDir = path.dirname(currentFile);
    baseDirs.add(currentDir);
    // Support running from apps/server/dist/index.mjs or apps/server/src/
    baseDirs.add(path.resolve(currentDir, "..", "..", ".."));
    baseDirs.add(path.resolve(currentDir, "..", "..", "..", ".."));
  } catch {
    // ignore
  }
  baseDirs.add(path.resolve(process.cwd(), "..", ".."));

  // Prefer release over debug, as requested: --host-bin -> target/release -> target/debug
  for (const profile of ["release", "debug"] as const) {
    for (const base of baseDirs) {
      const candidate = path.resolve(base, "target", profile, exeName);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return RustHostClient.resolveBinaryPath();
}

export function resolveHeadlessMobileDistDir(explicitDir?: string): string | null {
  if (explicitDir?.trim()) {
    const abs = path.resolve(explicitDir.trim());
    return hasValidIndexHtml(abs) ? abs : null;
  }

  const candidates: string[] = [
    path.resolve(process.cwd(), "apps", "mobile", "dist"),
    path.resolve(process.cwd(), "..", "mobile", "dist"),
  ];
  try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    // From apps/server/dist or apps/server/src -> apps/mobile/dist
    candidates.push(path.resolve(currentDir, "..", "..", "mobile", "dist"));
    candidates.push(path.resolve(currentDir, "..", "..", "..", "apps", "mobile", "dist"));
    candidates.push(path.resolve(currentDir, "..", "..", "..", "mobile", "dist"));
  } catch {
    // ignore
  }

  for (const candidate of candidates) {
    if (hasValidIndexHtml(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function resolveHeadlessDesktopDistDir(explicitDir?: string): string | null {
  if (explicitDir?.trim()) {
    const abs = path.resolve(explicitDir.trim());
    return hasValidIndexHtml(abs) ? abs : null;
  }

  const candidates: string[] = [
    path.resolve(process.cwd(), "apps", "web", "dist"),
    path.resolve(process.cwd(), "..", "web", "dist"),
    path.resolve(process.cwd(), "apps", "desktop", "out", "renderer"),
    path.resolve(process.cwd(), "out", "renderer"),
  ];
  try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    // From apps/server/dist or apps/server/src -> apps/web/dist or apps/desktop/out/renderer
    candidates.push(path.resolve(currentDir, "..", "..", "web", "dist"));
    candidates.push(path.resolve(currentDir, "..", "..", "..", "apps", "web", "dist"));
    candidates.push(path.resolve(currentDir, "..", "..", "desktop", "out", "renderer"));
    candidates.push(
      path.resolve(currentDir, "..", "..", "..", "apps", "desktop", "out", "renderer"),
    );
  } catch {
    // ignore
  }

  for (const candidate of candidates) {
    if (hasValidIndexHtml(candidate)) {
      return candidate;
    }
  }
  return null;
}

function createHeadlessServiceStub<T extends object>(name: string): T {
  const unavailable = () => {
    throw new Error(`${name} is unavailable in headless server mode`);
  };
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "then") return undefined;
        if (prop === "dispose" || prop === "stop" || prop === "destroy") {
          return () => {};
        }
        return unavailable;
      },
    },
  ) as T;
}

export function parseHeadlessCliArgs(argv: string[]): ParsedHeadlessCliArgs {
  const options: HeadlessServerOptions = {};
  let help = false;

  const readValue = (index: number, flag: string): { value: string; nextIndex: number } => {
    const raw = argv[index] ?? "";
    const eqIdx = raw.indexOf("=");
    if (eqIdx !== -1) {
      return { value: raw.slice(eqIdx + 1), nextIndex: index };
    }
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new Error(`Missing value for ${flag}`);
    }
    return { value: next, nextIndex: index + 1 };
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    const eqIdx = arg.indexOf("=");
    const flag = eqIdx === -1 ? arg : arg.slice(0, eqIdx);

    switch (flag) {
      case "--help":
      case "-h":
        help = true;
        break;
      case "--port": {
        const { value, nextIndex } = readValue(i, "--port");
        i = nextIndex;
        const parsed = Number.parseInt(value, 10);
        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
          throw new Error(`Invalid --port value: ${value}`);
        }
        options.port = parsed;
        break;
      }
      case "--host": {
        const { value, nextIndex } = readValue(i, "--host");
        i = nextIndex;
        if (!value.trim()) {
          throw new Error("Invalid --host value: cannot be empty");
        }
        options.host = value.trim();
        break;
      }
      case "--data-dir": {
        const { value, nextIndex } = readValue(i, "--data-dir");
        i = nextIndex;
        options.dataDir = path.resolve(value);
        break;
      }
      case "--mobile-dist": {
        const { value, nextIndex } = readValue(i, "--mobile-dist");
        i = nextIndex;
        options.mobileDistDir = path.resolve(value);
        break;
      }
      case "--host-bin": {
        const { value, nextIndex } = readValue(i, "--host-bin");
        i = nextIndex;
        options.hostBin = path.resolve(value);
        break;
      }
      case "--allow-remote-full-access":
        options.allowRemoteFullAccess = true;
        break;
      case "--no-prefer-mobile-web":
        options.preferMobileWebDist = false;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { help, options };
}

export function formatHeadlessUsage(): string {
  return [
    "AGY Headless Control-Plane Server (agy-server)",
    "",
    "Usage:",
    "  node apps/server/dist/index.mjs [options]",
    "",
    "Options:",
    "  --port <n>                  HTTP listen port (default: 39393; 0 for ephemeral port)",
    "  --host <ip>                 Bind host / access scope (default: 0.0.0.0)",
    "  --data-dir <dir>            Data directory (default: $AGY_HEADLESS_DATA_DIR or ~/.agy-desktop-headless)",
    "  --mobile-dist <dir>         Path to built apps/mobile/dist web assets",
    "  --host-bin <path>           Path to agy-desktop-host-core binary",
    "  --allow-remote-full-access  Allow remote clients to use full-access permission mode",
    "  --no-prefer-mobile-web      Serve built-in lightweight SPA at / instead of mobile dist",
    "  -h, --help                  Show this help message",
    "",
  ].join("\n");
}

function createHeadlessRequestMiddleware(meta: {
  host: string;
  getPort: () => number;
  startedAt: number;
  mobileWebHosted: boolean;
}): (req: http.IncomingMessage, res: http.ServerResponse) => boolean {
  const enforceLoopbackOnly = LOOPBACK_HOSTS.has(meta.host.toLowerCase());

  return (req: http.IncomingMessage, res: http.ServerResponse): boolean => {
    if (enforceLoopbackOnly && !isLoopbackRemoteAddress(req.socket?.remoteAddress)) {
      res.writeHead(403, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({ error: "Loopback-only headless server" }));
      return true;
    }

    const method = (req.method ?? "GET").toUpperCase();
    const rawPath = (req.url ?? "/").split(/[?#]/, 1)[0] ?? "/";
    if ((method === "GET" || method === "HEAD") && rawPath === "/api/health") {
      const body = JSON.stringify({
        ok: true,
        mode: "headless",
        version: "0.1.0-headless",
        host: meta.host,
        port: meta.getPort(),
        uptimeMs: Math.max(0, Date.now() - meta.startedAt),
        mobileWebHosted: meta.mobileWebHosted,
      });
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      if (method === "HEAD") {
        res.end();
      } else {
        res.end(body);
      }
      return true;
    }

    return false;
  };
}

export async function startHeadlessServer(
  options: HeadlessServerOptions = {},
): Promise<HeadlessServerHandle> {
  const startedAt = Date.now();
  const port = options.port ?? DEFAULT_PORT;
  const host = options.host?.trim() || DEFAULT_HOST;
  const preferMobileWebDist = options.preferMobileWebDist !== false;
  const allowRemoteFullAccess = Boolean(options.allowRemoteFullAccess);

  // 1. Configure headless data directory & environment
  const dataDir = path.resolve(
    options.dataDir?.trim() ||
      process.env.AGY_HEADLESS_DATA_DIR?.trim() ||
      path.join(os.homedir(), ".agy-desktop-headless"),
  );
  process.env.AGY_HEADLESS_DATA_DIR = dataDir;
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const remoteAttachmentsDir = path.join(dataDir, "remote-attachments");
  const dbPath = path.join(dataDir, "data", "agy-desktop.sqlite");
  configureWorkspaceTrustStore(dataDir);
  configureGlobalHooksDir(dataDir);

  const diagnosticsLogger = new DiagnosticsLogger(dataDir);
  diagnosticsLogger.log("main", "info", `AGY Headless Server starting (dataDir=${dataDir})`);

  // 2. Resolve and launch host-core binary
  const binaryPath = resolveHeadlessHostBinary(options.hostBin);
  const hostClient = new RustHostClient({
    dbPath,
    binaryPath,
    onStderr: (text) => {
      diagnosticsLogger.log("host", "warn", text);
    },
  });
  hostClient.start();

  // 3. Initialize core services
  const secrets = new SecretStore(dataDir);
  await secrets.init();

  const extensions = new ExtensionsService({
    userDataDir: dataDir,
    host: hostClient,
  });

  let lanWebUiServer: LanWebUiServer | null = null;
  let builtInMcpServer: BuiltInBrowserMcpServer | null = null;

  const emitEvent = (event: AcpNormalizedEvent) => {
    lanWebUiServer?.broadcastEvent(event);
    lanWebUiServer?.broadcastControlPlaneEvent("agent:event", event);
  };

  const agentBridge = new AgentBridge({
    userDataDir: dataDir,
    host: hostClient,
    secrets,
    extensions,
    emitEvent,
    getBuiltInMcpServers: (sessionId) => {
      const server = builtInMcpServer?.getAcpMcpServerInput(sessionId);
      return server ? [server] : [];
    },
    onRebindPrewarmSession: (fromSessionId, toSessionId) => {
      builtInMcpServer?.rebindSessionToken(fromSessionId, toSessionId);
    },
    onReleasePrewarmSession: (prewarmSessionId) => {
      builtInMcpServer?.revokeSessionToken(prewarmSessionId);
    },
  });

  const terminalService = new InteractiveTerminalService({
    onData: (payload) => {
      lanWebUiServer?.broadcastTerminalEvent({
        type: "terminal_data",
        id: payload.id,
        chunk: payload.chunk,
        seq: payload.seq,
      });
      lanWebUiServer?.broadcastControlPlaneEvent("terminal:data", payload);
    },
    onExit: (payload) => {
      lanWebUiServer?.broadcastTerminalEvent({
        type: "terminal_exit",
        id: payload.id,
        exitCode: payload.exitCode,
      });
      lanWebUiServer?.broadcastControlPlaneEvent("terminal:exit", payload);
    },
    onPortDetected: (payload) => {
      lanWebUiServer?.broadcastControlPlaneEvent("terminal:portDetected", payload);
    },
    ptyHost: hostClient,
    getSandboxConfig: async () =>
      (await agentBridge.getConfig()).commandSandbox ?? DEFAULT_COMMAND_SANDBOX_CONFIG,
  });

  const resolveProjectRootPath = async (projectId: string): Promise<string | null> => {
    const projects = await hostClient
      .call("project.list", { includeArchived: true })
      .catch(() => []);
    const matched = projects.find((p) => p.id === projectId);
    return matched?.rootPath ?? null;
  };

  const resolveSessionProjectPath = async (sessionId: string): Promise<string | null> => {
    const sess = await hostClient.call("session.get", { id: sessionId }).catch(() => null);
    if (!sess) return null;
    if (sess.worktreePath) return sess.worktreePath;
    if (!sess.projectId) return null;
    return resolveProjectRootPath(sess.projectId);
  };

  const resolvedMobileDist = resolveHeadlessMobileDistDir(options.mobileDistDir);
  const resolvedDesktopDist = resolveHeadlessDesktopDistDir(options.desktopWebDistDir);
  let actualPort = port;

  const headlessRequestMiddleware = createHeadlessRequestMiddleware({
    host,
    getPort: () => actualPort,
    startedAt,
    mobileWebHosted: Boolean(resolvedMobileDist),
  });

  lanWebUiServer = new LanWebUiServer({
    devicesFilePath: path.join(dataDir, "data", "lan-paired-devices.json"),
    allowRemoteFullAccess,
    mobileWebDistDir: resolvedMobileDist ?? undefined,
    desktopWebDistDir: resolvedDesktopDist ?? undefined,
    preferMobileWebDist,
    requestMiddleware: headlessRequestMiddleware,
    onAudit: (action, summary, detail, severity) => {
      void hostClient
        .call("audit.record", {
          category: "lan",
          action,
          sessionId: null,
          summary,
          detail: detail ?? {},
          severity: severity ?? "info",
        })
        .catch(() => {});
    },
    listProjects: () => hostClient.call("project.list", { includeArchived: false }),
    listSessions: (opts) =>
      hostClient.call("session.list", { includeArchived: Boolean(opts?.includeArchived) }),
    getSessionTranscript: async (sessionId) => {
      const [sess, blocks, allPlans, todos, projectPath] = await Promise.all([
        hostClient.call("session.get", { id: sessionId }),
        hostClient.call("transcript.list", { sessionId }),
        hostClient.call("plan.list", { sessionId }).catch(() => []),
        hostClient.call("todo.list", { sessionId }).catch(() => []),
        resolveSessionProjectPath(sessionId),
      ]);
      agentBridge.approveToolImagesFromBlocks(blocks, projectPath);
      const activeIds = new Set(agentBridge.listActiveSessionIds());
      return {
        session: sess,
        blocks,
        pendingPermissions: agentBridge.getPendingPermissionsForSession(sessionId),
        pendingAsks: agentBridge.getPendingAsksForSession(sessionId),
        pendingPlans: allPlans.filter((p) => p.status === "pending"),
        plans: allPlans,
        queuedPrompts: agentBridge.getQueuedPromptsForSession(sessionId),
        todos,
        isRunning: activeIds.has(sessionId),
      };
    },
    sendPrompt: (sessionId, text, attachments) =>
      agentBridge.sendPrompt({
        sessionId,
        text,
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
      }),
    saveRemoteAttachment: async ({ name, mimeType, bytes, type }) => {
      await fs.promises.mkdir(remoteAttachmentsDir, { recursive: true });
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
        remoteAttachmentsDir,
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
        await agentBridge.fetchOfficialQuota({ force: true }).catch(() => {});
      }
      const status = await agentBridge.getQuotaStatus();
      if (!status.officialQuota && !opts?.force) {
        await agentBridge.fetchOfficialQuota({ force: false }).catch(() => {});
        return agentBridge.getQuotaStatus();
      }
      return status;
    },
    cancelTurn: (sessionId) => agentBridge.cancelTurn(sessionId),
    respondPermission: (input) => agentBridge.respondPermission(input),
    respondAsk: (input) => agentBridge.respondAsk(input),
    listModels: async () => {
      const latestCfg = await agentBridge.getConfig();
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
      const latestCfg = await agentBridge.getConfig();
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
            const existingSession = await hostClient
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
      const updated = await agentBridge.updateConfig({
        orchestratorSettings: nextOrchestrator,
        sessionOrchestratorOverrides: nextOverrides,
      });
      return {
        orchestratorSettings: updated.orchestratorSettings,
        sessionOrchestratorOverrides: updated.sessionOrchestratorOverrides ?? {},
      };
    },
    createSession: async (input) => {
      const created = await hostClient.call("session.create", input);
      void agentBridge.prewarm().catch(() => {});
      emitEvent({ type: "sessions_updated", sessionId: created.id });
      return created;
    },
    updateSession: async (input) => {
      const normalized =
        input.title !== undefined ? { ...input, titleSource: "user" as const } : input;
      const updated = await hostClient.call("session.update", normalized);
      emitEvent({ type: "sessions_updated", sessionId: updated.id });
      return updated;
    },
    switchSessionBackend: (input) => agentBridge.switchSessionBackend(input),
    deleteSession: async (sessionId) => {
      await agentBridge.closeSession(sessionId);
      await hostClient.call("session.delete", { id: sessionId });
      emitEvent({ type: "sessions_updated", sessionId });
    },
    forkSession: async (sessionId, title) => {
      const forked = await hostClient.call(
        "session.fork",
        title ? { id: sessionId, title } : { id: sessionId },
      );
      emitEvent({ type: "sessions_updated", sessionId: forked.id });
      return forked;
    },
    resolvePlan: (input) => agentBridge.resolvePlan(input),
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
        hostClient
          .call("review.status", { projectPath })
          .catch(() => ({ isGitRepo: false, branch: null, dirtyCount: 0 })),
        hostClient.call("review.workingTreeDiff", { projectPath }).catch(() => []),
      ]);
      return { status, entries, projectPath };
    },
    getAllPendingApprovals: async () => {
      const sessions = await hostClient.call("session.list", { includeArchived: false });
      const permissions = sessions.flatMap((s) =>
        agentBridge.getPendingPermissionsForSession(s.id),
      );
      const asks = sessions.flatMap((s) => agentBridge.getPendingAsksForSession(s.id));
      const planLists = await Promise.all(
        sessions.map((s) =>
          hostClient
            .call("plan.list", { sessionId: s.id })
            .then((list) => list.filter((p) => p.status === "pending"))
            .catch(() => []),
        ),
      );
      const plans = planLists.flat();
      return { permissions, asks, plans };
    },
    getQueuedPrompts: (sessionId) => agentBridge.getQueuedPromptsForSession(sessionId),
    removeQueuedPrompt: (sessionId, itemId) => agentBridge.removeQueuedPrompt(sessionId, itemId),
    steerQueuedPrompt: (sessionId, itemId) => agentBridge.steerQueuedPrompt(sessionId, itemId),
    searchSessionFiles: async (sessionId, query, limit) => {
      const projectPath = await resolveSessionProjectPath(sessionId);
      if (!projectPath) {
        return { projectPath: null, files: [] };
      }
      const files = await hostClient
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
    compactSession: (sessionId, opts) => agentBridge.compactSession(sessionId, opts),
    listSessionSnapshots: (sessionId) =>
      hostClient.call("review.listTurnSnapshots", { sessionId }).catch(() => []),
    rollbackSessionTurn: async (sessionId, turnId) => {
      const snapshots = await hostClient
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
      return hostClient.call("review.rollbackTurn", { projectPath, turnId });
    },
    listSessionTodos: (sessionId) => hostClient.call("todo.list", { sessionId }).catch(() => []),
    listSessionFileTree: async (sessionId, relDir, maxDepth) => {
      const projectPath = await resolveSessionProjectPath(sessionId);
      if (!projectPath) {
        return { projectPath: null, entries: [] };
      }
      const entries = await hostClient.call("files.listTree", {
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
      return hostClient.call("files.readText", { projectPath, relPath });
    },
    listBgProcesses: async (sessionId, opts) => {
      if (opts?.all) {
        return hostClient.call("bg.list", {}).catch(() => []);
      }
      const sessionProcs = await hostClient.call("bg.list", { sessionId }).catch(() => []);
      if (sessionProcs.length > 0) {
        return sessionProcs;
      }
      const allProcs = await hostClient.call("bg.list", {}).catch(() => []);
      return allProcs.filter((p) => p.status === "running");
    },
    getBgProcessOutput: (id) => hostClient.call("bg.getOutput", { id }),
    stopBgProcess: (id) => hostClient.call("bg.stop", { id }),
    probeProjectWorktree: async (projectId) => {
      const projectPath = await resolveProjectRootPath(projectId);
      if (!projectPath) return null;
      return hostClient.call("worktree.probe", { projectPath });
    },
    createWorktreeSession: async (input) => {
      const projectPath = await resolveProjectRootPath(input.projectId);
      if (!projectPath) {
        throw new Error("Project not found");
      }
      const created = await hostClient.call("worktree.create", {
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
      void agentBridge.prewarm().catch(() => {});
      emitEvent({ type: "sessions_updated", sessionId: created.session.id });
      return created.session;
    },
    commitSessionChanges: async (sessionId, input) => {
      const projectPath = await resolveSessionProjectPath(sessionId);
      if (!projectPath) {
        return { ok: false, error: "Session is not bound to a workspace" };
      }
      return hostClient.call("review.commit", {
        projectPath,
        message: input.message,
        ...(input.relPaths && input.relPaths.length > 0 ? { relPaths: input.relPaths } : {}),
      });
    },
    listPreviewTargets: async () => {
      const targets: RemotePreviewTarget[] = [];
      const lanPort = lanWebUiServer?.getStatus().port ?? null;
      for (const detected of terminalService.listDetectedPorts()) {
        if (lanPort !== null && detected.port === lanPort) continue;
        try {
          const parsed = new URL(detected.url);
          const rawPath = `${parsed.pathname || "/"}${parsed.search || ""}`;
          targets.push({
            id: `term:${detected.terminalId}:${detected.port}`,
            title: `Terminal :${detected.port}`,
            url: detected.url,
            port: detected.port,
            path: rawPath.startsWith("/") ? rawPath : `/${rawPath}`,
            source: "bg_process",
          });
        } catch {
          // ignore malformed url
        }
      }
      return targets;
    },
    listTerminals: () => terminalService.list(),
    createTerminal: (input) => terminalService.create(input ?? os.homedir()),
    getTerminalBuffer: (id, opts) => terminalService.getBuffer(id, opts),
    getTerminalOutput: (id, opts) => terminalService.getBuffer(id, opts),
    writeTerminal: (id, input, opts) =>
      opts?.raw ? terminalService.writeRaw(id, input) : terminalService.write(id, input),
    writeRawTerminal: (id, rawData) => terminalService.writeRaw(id, rawData),
    renameTerminal: (id, title) => terminalService.rename(id, title),
    interruptTerminal: (id) => terminalService.interrupt(id),
    clearTerminalBuffer: (id) => {
      terminalService.clearBuffer(id);
    },
    closeTerminal: (id) => {
      terminalService.close(id);
    },
  });

  // 3.5 Register unified Control-Plane RPC router without binding Electron ipcMain
  const schedulerService = new SchedulerService({
    host: hostClient,
    agent: agentBridge,
    emitEvent,
    logger: diagnosticsLogger,
  });
  const teamCoordinationService = new TeamCoordinationService({
    persistPath: path.join(dataDir, "team-coordination.json"),
    onChanged: () => emitEvent({ type: "sessions_updated", sessionId: "" }),
  });
  const { fleetGovernor, dispose: disposeFleetGovernor } = createFleetGovernorService({
    host: hostClient,
    agent: agentBridge,
    team: teamCoordinationService,
    emitEvent,
  });
  const orchestratorService = new OrchestratorService({
    host: hostClient,
    agent: agentBridge,
    emitEvent,
    listSubagents: (projectPath) => extensions.listSubagents(projectPath),
    fleetGovernor,
  });
  const vaultSyncService = new VaultSyncService({
    host: hostClient,
    agent: agentBridge,
    extensions,
    secrets,
  });
  const voiceService = new VoiceService({
    secrets,
    getConfig: () => agentBridge.getConfig(),
    userDataDir: dataDir,
    onModelProgress: (ev) => {
      lanWebUiServer?.broadcastControlPlaneEvent("voice:modelProgress", ev);
    },
  });
  const remoteSshService = new RemoteSshService({
    host: hostClient,
    secrets,
  });
  const longTermMemoryService = new LongTermMemoryService({
    host: hostClient,
    secrets,
    getAppConfig: () => agentBridge.getConfig(),
    logger: diagnosticsLogger,
  });
  agentBridge.setLongTermMemoryService(longTermMemoryService);
  const computerUseService = new ComputerUseService({
    host: hostClient,
    settingsFilePath: path.join(dataDir, "data", "computer-use-settings.json"),
    enableRuntimeOverlays: false,
  });
  const visualRenderStore = new VisualRenderStore(dataDir);
  const previewStub = createHeadlessServiceStub<DesktopPreviewManagerPort>("PreviewViewManager");
  builtInMcpServer = createHeadlessBuiltInMcpServer({
    previewStub,
    host: hostClient,
    agentBridge,
    remoteSsh: remoteSshService,
    longTermMemory: longTermMemoryService,
    visualRenderStore,
    logger: diagnosticsLogger,
  });
  const enterpriseServices = createEnterpriseServices({
    userDataDir: dataDir,
    secrets,
    agent: agentBridge,
    builtInBrowserMcp: builtInMcpServer,
    onElicitation: (request) => {
      lanWebUiServer?.broadcastControlPlaneEvent("mcp:elicitation", request);
    },
  });

  const ipcHandles = registerIpcHandlers({
    bindElectronIpc: false,
    getWindow: () => null,
    host: hostClient,
    agent: agentBridge,
    extensions,
    scheduler: schedulerService,
    orchestrator: orchestratorService,
    preview: previewStub,
    launcher: createHeadlessServiceStub<DesktopLauncherPort>("LauncherService"),
    localApps: createHeadlessServiceStub<DesktopLocalAppsPort>("LocalAppsService"),
    power: createHeadlessServiceStub<DesktopPowerPort>("PowerService"),
    vaultSync: vaultSyncService,
    secrets,
    lanWebUi: lanWebUiServer,
    voiceService,
    longTermMemory: longTermMemoryService,
    remoteSsh: remoteSshService,
    computerUse: computerUseService,
    teamCoordination: teamCoordinationService,
    fleetGovernor,
    visualRenderStore,
    ...enterpriseServices,
    diagnosticsLogger,
    terminalService,
    defaultDataDir: dataDir,
    activeDataDir: dataDir,
    onRespondCloseRequest: async () => {},
    onRefreshTray: async () => {},
    onSyncTaskbarBadge: async () => {},
  });
  lanWebUiServer.setControlPlaneRouter(ipcHandles.router);

  // 4. Start HTTP server (requestMiddleware + router are already bound before listen())
  const status = await lanWebUiServer.start(port);
  actualPort = status.port;
  const pairingCode = status.pairingCode ?? "";

  const localUrl = `http://127.0.0.1:${actualPort}`;
  const lanUrls =
    host === "0.0.0.0" || host === "::"
      ? listLanIpv4Addresses().map((ip) => `http://${ip}:${actualPort}`)
      : LOOPBACK_HOSTS.has(host.toLowerCase())
        ? [localUrl]
        : [`http://${host}:${actualPort}`];
  const webAppUrl = `${localUrl}/app/`;
  const desktopWebUrl = `${localUrl}/desktop/`;

  if (!options.silent) {
    const lines = [
      "",
      "============================================================",
      "  AGY Headless Control-Plane Server (agy-server) is ready",
      "============================================================",
      `  Local URL:     ${localUrl}`,
      `  LAN URL:       ${lanUrls.length > 0 ? lanUrls.join(", ") : localUrl}`,
      `  Web App URL:   ${webAppUrl}`,
      `  Desktop Web:   ${desktopWebUrl}`,
      `  Pairing Code:  ${pairingCode}`,
      `  Data Dir:      ${dataDir}`,
      `  Mobile Dist:   ${resolvedMobileDist ?? "(built-in lightweight SPA)"}`,
      `  Desktop Dist:  ${resolvedDesktopDist ?? "(not built)"}`,
      "",
      "  Press Ctrl+C to stop.",
      "============================================================",
      "",
    ];
    process.stdout.write(`${lines.join("\n")}\n`);
  }

  let stopPromise: Promise<void> | null = null;
  const stop = async (): Promise<void> => {
    if (stopPromise) return stopPromise;
    stopPromise = (async () => {
      const safeRun = (fn: () => void) => {
        try {
          fn();
        } catch {
          // ignore shutdown errors
        }
      };
      safeRun(() => enterpriseServices.dispose());
      safeRun(() => disposeFleetGovernor());
      safeRun(() => ipcHandles.dispose());
      safeRun(() => schedulerService.stop());
      await lanWebUiServer?.stop().catch(() => {});
      await builtInMcpServer?.stop().catch(() => {});
      await agentBridge.shutdown().catch(() => {});
      safeRun(() => terminalService.disposeAll());
      await hostClient.stop().catch(() => {});
      await secrets.flush().catch(() => {});
    })();
    return stopPromise;
  };

  return {
    port: actualPort,
    host,
    localUrl,
    lanUrls,
    webAppUrl,
    desktopWebUrl,
    pairingCode,
    dataDir,
    mobileDistDir: resolvedMobileDist,
    desktopWebDistDir: resolvedDesktopDist,
    lanWebUiServer,
    stop,
  };
}

function isExecutedAsMainModule(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  const resolveSafe = (p: string) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  const currentFile = resolveSafe(fileURLToPath(import.meta.url));
  const invokedFile = resolveSafe(path.resolve(entryArg));
  return process.platform === "win32"
    ? currentFile.toLowerCase() === invokedFile.toLowerCase()
    : currentFile === invokedFile;
}

async function runCli(): Promise<void> {
  let parsed: ParsedHeadlessCliArgs;
  try {
    parsed = parseHeadlessCliArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n\n`);
    process.stderr.write(formatHeadlessUsage());
    process.exit(1);
    return;
  }

  if (parsed.help) {
    process.stdout.write(formatHeadlessUsage());
    process.exit(0);
    return;
  }

  const handle = await startHeadlessServer(parsed.options);

  let shuttingDown = false;
  const shutdown = (reason: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stdout.write(`\n[agy-server] Shutting down (${reason})...\n`);
    void handle
      .stop()
      .catch((err) => {
        process.stderr.write(
          `[agy-server] Shutdown error: ${err instanceof Error ? err.message : String(err)}\n`,
        );
      })
      .finally(() => {
        process.exit(0);
      });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("message", (msg: unknown) => {
    if (
      msg === "shutdown" ||
      (typeof msg === "object" &&
        msg !== null &&
        "type" in msg &&
        (msg as { type?: unknown }).type === "shutdown")
    ) {
      shutdown("IPC");
    }
  });
}

if (isExecutedAsMainModule()) {
  void runCli().catch((err) => {
    process.stderr.write(
      `[agy-server] Fatal startup error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
    );
    process.exit(1);
  });
}
