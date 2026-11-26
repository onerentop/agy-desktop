import path from "node:path";
import { app, BrowserWindow } from "electron";
import { AgentBridge } from "./agentBridge.ts";
import { RustHostClient } from "./hostClient.ts";
import { registerIpcHandlers } from "./ipc.ts";
import { PreviewViewManager } from "./previewView.ts";
import { SecretStore } from "./secrets.ts";
import { createMainWindow } from "./window.ts";

let mainWindow: BrowserWindow | null = null;
let hostClient: RustHostClient | null = null;
let agentBridge: AgentBridge | null = null;
let previewManager: PreviewViewManager | null = null;

app.whenReady().then(async () => {
  const userDataDir = app.getPath("userData");
  const dbPath = path.join(userDataDir, "data", "agy-desktop.sqlite");

  hostClient = new RustHostClient({ dbPath });
  hostClient.start();

  const secrets = new SecretStore(userDataDir);
  agentBridge = new AgentBridge({
    userDataDir,
    host: hostClient,
    secrets,
    emitEvent: (event) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("agent:event", event);
      }
    },
  });

  previewManager = new PreviewViewManager(
    () => mainWindow,
    (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("preview:state", state);
      }
    },
  );

  registerIpcHandlers({
    getWindow: () => mainWindow,
    host: hostClient,
    agent: agentBridge,
    preview: previewManager,
  });

  const cfg = await agentBridge.getConfig().catch(() => ({ theme: "dark" as const }));
  mainWindow = createMainWindow(cfg.theme);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow(cfg.theme);
    }
  });
});

let shuttingDown = false;
app.on("before-quit", (event) => {
  if (shuttingDown) return;
  shuttingDown = true;
  event.preventDefault();
  void (async () => {
    try {
      previewManager?.destroy();
      await agentBridge?.shutdown();
      await hostClient?.stop();
    } finally {
      app.exit(0);
    }
  })();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
