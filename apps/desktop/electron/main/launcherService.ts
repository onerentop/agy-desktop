import path from "node:path";
import { pathToFileURL } from "node:url";
import type { LauncherAction, LauncherStatus } from "@agy-desktop/shared";
import { BrowserWindow, globalShortcut, screen, shell } from "electron";
import { APP_DISPLAY_NAME, loadAppIconImage } from "./appBranding.ts";
import { isAppRendererOrigin } from "./security.ts";

export const DEFAULT_LAUNCHER_ACCELERATOR =
  process.platform === "darwin" ? "Option+Space" : "Alt+Space";

export class LauncherService {
  private win: BrowserWindow | null = null;
  private currentAccelerator = "";
  private status: LauncherStatus = {
    accelerator: DEFAULT_LAUNCHER_ACCELERATOR,
    registered: false,
  };
  private readonly onExecuteAction: (action: LauncherAction) => void;

  constructor(options: { onExecuteAction: (action: LauncherAction) => void }) {
    this.onExecuteAction = options.onExecuteAction;
  }

  getStatus(): LauncherStatus {
    return { ...this.status };
  }

  registerShortcut(rawAccelerator: string | undefined): LauncherStatus {
    const desired =
      rawAccelerator === undefined ? DEFAULT_LAUNCHER_ACCELERATOR : rawAccelerator.trim();

    if (this.currentAccelerator) {
      try {
        globalShortcut.unregister(this.currentAccelerator);
      } catch {
        // ignore unregister errors
      }
      this.currentAccelerator = "";
    }

    if (!desired) {
      this.status = { accelerator: "", registered: false };
      return this.getStatus();
    }

    try {
      const ok = globalShortcut.register(desired, () => {
        this.toggle();
      });
      if (ok) {
        this.currentAccelerator = desired;
        this.status = { accelerator: desired, registered: true };
      } else {
        this.status = {
          accelerator: desired,
          registered: false,
          error: `Global shortcut "${desired}" is already claimed by another application.`,
        };
      }
    } catch (err) {
      this.status = {
        accelerator: desired,
        registered: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    return this.getStatus();
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win;
    const appIcon = loadAppIconImage();
    const win = new BrowserWindow({
      title: APP_DISPLAY_NAME,
      ...(appIcon ? { icon: appIcon } : {}),
      width: 620,
      height: 440,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      backgroundColor: "#181818",
      webPreferences: {
        preload: path.join(__dirname, "../preload/index.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    win.on("blur", () => {
      if (!win.isDestroyed() && win.isVisible()) {
        win.hide();
      }
    });

    win.on("closed", () => {
      this.win = null;
    });

    const devUrl = process.env.ELECTRON_RENDERER_URL;
    const rendererIndexFileUrl = pathToFileURL(
      path.join(__dirname, "../renderer/index.html"),
    ).href;
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^(https?:|mailto:)/i.test(url)) {
        void shell.openExternal(url);
      }
      return { action: "deny" };
    });
    win.webContents.on("will-navigate", (event, url) => {
      if (isAppRendererOrigin(url, devUrl, rendererIndexFileUrl)) return;
      event.preventDefault();
      if (/^(https?:|mailto:)/i.test(url)) {
        void shell.openExternal(url);
      }
    });
    win.webContents.on("will-attach-webview", (event) => {
      event.preventDefault();
    });

    if (devUrl) {
      const sep = devUrl.includes("?") ? "&" : "?";
      void win.loadURL(`${devUrl}${sep}view=launcher`);
    } else {
      void win.loadFile(path.join(__dirname, "../renderer/index.html"), {
        query: { view: "launcher" },
      });
    }

    this.win = win;
    return win;
  }

  toggle(): void {
    const win = this.ensureWindow();
    if (win.isVisible()) {
      win.hide();
    } else {
      this.show();
    }
  }

  show(): void {
    const win = this.ensureWindow();
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const { x, y, width, height } = display.workArea;
    const bounds = win.getBounds();
    const posX = Math.round(x + (width - bounds.width) / 2);
    const posY = Math.round(y + Math.max(48, (height - bounds.height) * 0.24));
    win.setPosition(posX, posY, false);
    win.show();
    win.focus();
  }

  hide(): void {
    if (this.win && !this.win.isDestroyed() && this.win.isVisible()) {
      this.win.hide();
    }
  }

  execute(action: LauncherAction): void {
    this.hide();
    this.onExecuteAction(action);
  }

  destroy(): void {
    if (this.currentAccelerator) {
      try {
        globalShortcut.unregister(this.currentAccelerator);
      } catch {
        // ignore
      }
      this.currentAccelerator = "";
    }
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy();
      this.win = null;
    }
  }
}
