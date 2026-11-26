import path from "node:path";
import type { ThemeMode } from "@agy-desktop/shared";
import { BrowserWindow, Menu, nativeTheme } from "electron";

export function resolveTitleBarOverlay(theme: ThemeMode): {
  color: string;
  symbolColor: string;
  height: number;
} {
  const isDark = theme === "dark" || (theme === "system" && nativeTheme.shouldUseDarkColors);
  return {
    color: isDark ? "#181818" : "#ffffff",
    symbolColor: isDark ? "#cccccc" : "#333333",
    height: 46,
  };
}

export function applyWindowTheme(win: BrowserWindow | null, theme: ThemeMode): void {
  nativeTheme.themeSource = theme;
  if (!win || process.platform === "darwin") return;
  try {
    win.setTitleBarOverlay(resolveTitleBarOverlay(theme));
  } catch {
    // ignore on platforms without overlay support
  }
}

export function createMainWindow(theme: ThemeMode = "dark"): BrowserWindow {
  const isMac = process.platform === "darwin";
  const isDark = theme === "dark" || (theme === "system" && nativeTheme.shouldUseDarkColors);

  const win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: isDark ? "#181818" : "#ffffff",
    title: "AGY Desktop",
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    ...(isMac ? {} : { titleBarOverlay: resolveTitleBarOverlay(theme) }),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (!isMac) {
    // Follow PI-Desktop ADR 0025: keep native menubar out of Windows/Linux windows.
    Menu.setApplicationMenu(null);
  }

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  return win;
}
