import { enableCompileCache } from "node:module";
import path from "node:path";
import { readEffectiveDataDir } from "@agy-desktop/server/dataRelocation";
import { DiagnosticsLogger } from "@agy-desktop/server/diagnosticsLogger";
import { configureGlobalHooksDir } from "@agy-desktop/server/lifecycleHooksService";
import { configureWorkspaceTrustStore } from "@agy-desktop/server/workspaceTrustService";
import { app, crashReporter, protocol, session } from "electron";
import {
  APP_DISPLAY_NAME,
  APP_USER_MODEL_ID,
  registerWindowsAppUserModelIdentity,
} from "./appBranding.ts";
import { parseHeadlessCliFlag } from "./autostartService.ts";
import { runPostReadyStartup, wireDesktopIpcAndRelay } from "./bootstrap/ipcAndDeferredBoot.ts";
import { pruneRemoteAttachmentsDir } from "./bootstrap/lanWebUiFactory.ts";
import { createMainRuntimeState } from "./bootstrap/runtimeState.ts";
import { assembleCoreServices } from "./bootstrap/serviceAssembly.ts";
import {
  createEventEmitter,
  initWindowAndDaemonRuntime,
  registerAppQuitLifecycle,
  showAndFocusMainWindow,
} from "./bootstrap/windowLifecycle.ts";
import { initDesktopHostPlatformRuntime } from "./ipcBridge.ts";
import { PREVIEW_ARTIFACT_SCHEME } from "./previewArtifactProtocol.ts";
import { installSessionSecurityPolicies, PREVIEW_SESSION_PARTITION } from "./security.ts";

// Inject real Electron platform capabilities into the pure-Node server runtime before any service boots
initDesktopHostPlatformRuntime();

// Persist V8 bytecode compilation cache across launches (Node 22+ / Electron 45+)
try {
  enableCompileCache?.();
} catch {
  // Ignore on read-only or unsupported environments
}

// Enable Chromium GPU hardware rasterization & zero-copy compositing for smoother streaming UI
// (skipped when AGY_DISABLE_GPU=1 is set for headless or software-rendered environments).
if (process.env.AGY_DISABLE_GPU !== "1") {
  try {
    app.commandLine.appendSwitch("enable-gpu-rasterization");
    app.commandLine.appendSwitch("enable-zero-copy");
    app.commandLine.appendSwitch("ignore-gpu-blocklist");
  } catch {
    // Non-fatal if commandLine is unavailable in test harnesses
  }
}

// Enable strictly local crash dump capture (never uploaded externally)
try {
  crashReporter.start({
    submitURL: "http://127.0.0.1:0/disabled",
    uploadToServer: false,
  });
} catch {
  // Non-fatal in restricted environments
}

const runtimeState = createMainRuntimeState();

// Enforce single instance so waking an active headless daemon restores/rebuilds the main window
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_ev, argv) => {
    if (!parseHeadlessCliFlag(argv)) {
      if (runtimeState.daemonRuntimeInstance) {
        void runtimeState.daemonRuntimeInstance.wakeMainWindow().catch(() => {});
      } else {
        showAndFocusMainWindow(runtimeState);
      }
    }
  });
}

// Register secure custom protocol for built-in interactive HTML previews (no open TCP port)
protocol.registerSchemesAsPrivileged([
  {
    scheme: PREVIEW_ARTIFACT_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

// Preserve existing userData directory before setting display name / Windows AUMID
const preservedDefaultUserDataDir = app.getPath("userData");
app.setName(APP_DISPLAY_NAME);
app.setPath("userData", preservedDefaultUserDataDir);
if (process.platform === "win32") {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

app
  .whenReady()
  .then(async () => {
    if (!gotSingleInstanceLock) {
      return;
    }
    installSessionSecurityPolicies({
      app,
      defaultSession: session.defaultSession,
      previewSession: session.fromPartition(PREVIEW_SESSION_PARTITION),
      devRendererUrl: process.env.ELECTRON_RENDERER_URL,
    });

    const defaultUserDataDir = app.getPath("userData");
    const { dataDir: userDataDir } = readEffectiveDataDir(defaultUserDataDir);
    const remoteAttachmentsDir = path.join(userDataDir, "remote-attachments");
    void pruneRemoteAttachmentsDir(remoteAttachmentsDir).catch(() => {});
    configureWorkspaceTrustStore(userDataDir);
    configureGlobalHooksDir(userDataDir);
    void registerWindowsAppUserModelIdentity(userDataDir).catch(() => {});
    const dbPath = path.join(userDataDir, "data", "agy-desktop.sqlite");
    const diagnosticsLogger = new DiagnosticsLogger(userDataDir);
    diagnosticsLogger.log("main", "info", `AGY Desktop starting (dataDir=${userDataDir})`);

    process.on("uncaughtException", (err) => {
      diagnosticsLogger.log("main", "error", `Uncaught exception: ${err.stack ?? err.message}`);
    });
    process.on("unhandledRejection", (reason) => {
      const msg = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
      diagnosticsLogger.log("main", "error", `Unhandled rejection: ${msg}`);
    });

    const emitEvent = createEventEmitter(runtimeState);
    const services = await assembleCoreServices({
      state: runtimeState,
      userDataDir,
      remoteAttachmentsDir,
      dbPath,
      diagnosticsLogger,
      emitEvent,
    });

    const startedHeadless = parseHeadlessCliFlag(process.argv);
    const windowController = initWindowAndDaemonRuntime({
      state: runtimeState,
      startedHeadless,
      emitEvent,
    });

    const ipcHandles = wireDesktopIpcAndRelay({
      state: runtimeState,
      services,
      windowController,
      defaultUserDataDir,
      userDataDir,
      diagnosticsLogger,
    });

    await runPostReadyStartup({
      state: runtimeState,
      services,
      windowController,
      ipcHandles,
      startedHeadless,
      diagnosticsLogger,
    });
  })
  .catch((err) => {
    console.error("[main] Fatal startup error:", err);
    app.quit();
  });

registerAppQuitLifecycle(runtimeState, gotSingleInstanceLock);
