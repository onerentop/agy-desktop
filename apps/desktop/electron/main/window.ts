import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  isQuietLuxuryPalette,
  type PrismPalette,
  type QuietLuxuryPalette,
  type ThemeMode,
  type WindowBounds,
} from "@agy-desktop/shared";
import { BrowserWindow, Menu, nativeTheme, screen, shell } from "electron";
import { APP_DISPLAY_NAME, loadAppIconImage } from "./appBranding.ts";
import { isAppRendererOrigin } from "./security.ts";

function resolveAppIcon(): Electron.NativeImage | undefined {
  return loadAppIconImage();
}

type LegacyPrismPalette = "deep-obsidian" | "warm-charcoal" | "light-crystal" | "warm-alabaster";

const PRISM_OVERLAY_COLORS: Record<
  LegacyPrismPalette,
  { color: string; symbolColor: string; backgroundColor: string }
> = {
  "deep-obsidian": { color: "#0f121c", symbolColor: "#cbd5f5", backgroundColor: "#0d0f16" },
  "warm-charcoal": { color: "#181512", symbolColor: "#dfd2c3", backgroundColor: "#141210" },
  "light-crystal": { color: "#f2f6fc", symbolColor: "#1e293b", backgroundColor: "#eef3fa" },
  "warm-alabaster": { color: "#faf6ef", symbolColor: "#3d3124", backgroundColor: "#f7f3ec" },
};

const QUIET_LUXURY_OVERLAY_COLORS: Record<
  QuietLuxuryPalette,
  {
    light: { color: string; symbolColor: string; backgroundColor: string };
    dark: { color: string; symbolColor: string; backgroundColor: string };
  }
> = {
  "porcelain-air": {
    light: { color: "#f3f4f6", symbolColor: "#18181b", backgroundColor: "#fbfbfd" },
    dark: { color: "#0e0e11", symbolColor: "#f4f4f6", backgroundColor: "#131316" },
  },
  "linen-ecru": {
    light: { color: "#f0ede6", symbolColor: "#221f1b", backgroundColor: "#f8f6f2" },
    dark: { color: "#100f0e", symbolColor: "#efece6", backgroundColor: "#151412" },
  },
  "celadon-sage": {
    light: { color: "#edf1ef", symbolColor: "#16201c", backgroundColor: "#f6f8f7" },
    dark: { color: "#0c100f", symbolColor: "#ecf2ef", backgroundColor: "#111614" },
  },
  "titanium-slate": {
    light: { color: "#eef0f4", symbolColor: "#111318", backgroundColor: "#f7f8fa" },
    dark: { color: "#0c0e12", symbolColor: "#eef0f6", backgroundColor: "#111318" },
  },
};

export function resolveTitleBarOverlay(
  theme: ThemeMode,
  prismPalette: PrismPalette = "default",
): {
  color: string;
  symbolColor: string;
  height: number;
} {
  const isDark = theme === "dark" || (theme === "system" && nativeTheme.shouldUseDarkColors);
  if (isQuietLuxuryPalette(prismPalette)) {
    const preset = QUIET_LUXURY_OVERLAY_COLORS[prismPalette][isDark ? "dark" : "light"];
    return {
      color: preset.color,
      symbolColor: preset.symbolColor,
      height: 46,
    };
  }
  if (prismPalette !== "default") {
    const preset = PRISM_OVERLAY_COLORS[prismPalette as LegacyPrismPalette];
    return {
      color: preset.color,
      symbolColor: preset.symbolColor,
      height: 46,
    };
  }
  return {
    color: isDark ? "#181818" : "#ffffff",
    symbolColor: isDark ? "#cccccc" : "#333333",
    height: 46,
  };
}

let activeThemeMode: ThemeMode = "dark";
let activePrismPalette: PrismPalette = "default";

export function applyWindowTheme(
  win: BrowserWindow | null,
  theme: ThemeMode,
  prismPalette: PrismPalette = activePrismPalette,
): void {
  activeThemeMode = theme;
  activePrismPalette = prismPalette;
  nativeTheme.themeSource = theme;
  if (!win || process.platform === "darwin") return;
  try {
    win.setTitleBarOverlay(resolveTitleBarOverlay(theme, prismPalette));
  } catch {
    // ignore on platforms without overlay support
  }
}

export function resolveSafeWindowBounds(saved: WindowBounds | null | undefined): {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
} {
  const fallback = { width: 1400, height: 880, maximized: false };
  if (!saved) return fallback;

  const width = Math.max(800, Math.min(4096, Math.round(saved.width)));
  const height = Math.max(560, Math.min(2560, Math.round(saved.height)));

  try {
    const displays = screen.getAllDisplays();
    const isVisibleOnSomeDisplay = displays.some((d) => {
      const wa = d.workArea;
      const overlapX = Math.min(saved.x + width, wa.x + wa.width) - Math.max(saved.x, wa.x);
      const overlapY = Math.min(saved.y + height, wa.y + wa.height) - Math.max(saved.y, wa.y);
      return overlapX >= 120 && overlapY >= 80;
    });
    if (isVisibleOnSomeDisplay) {
      return {
        x: Math.round(saved.x),
        y: Math.round(saved.y),
        width,
        height,
        maximized: Boolean(saved.maximized),
      };
    }
  } catch {
    // Fall back safely if screen API is unavailable
  }

  return { width, height, maximized: Boolean(saved.maximized) };
}

export function createMainWindow(
  theme: ThemeMode = "dark",
  opts?: {
    prismPalette?: PrismPalette;
    savedBounds?: WindowBounds | null;
    onBoundsChange?: (bounds: WindowBounds) => void;
  },
): BrowserWindow {
  const prismPalette = opts?.prismPalette ?? "default";
  activeThemeMode = theme;
  activePrismPalette = prismPalette;
  nativeTheme.themeSource = theme;
  const isMac = process.platform === "darwin";
  const isDark = theme === "dark" || (theme === "system" && nativeTheme.shouldUseDarkColors);
  const safeBounds = resolveSafeWindowBounds(opts?.savedBounds);
  const initialBg = isQuietLuxuryPalette(prismPalette)
    ? QUIET_LUXURY_OVERLAY_COLORS[prismPalette][isDark ? "dark" : "light"].backgroundColor
    : prismPalette !== "default"
      ? PRISM_OVERLAY_COLORS[prismPalette as LegacyPrismPalette].backgroundColor
      : isDark
        ? "#181818"
        : "#ffffff";

  const appIcon = resolveAppIcon();

  const win = new BrowserWindow({
    show: false,
    ...(appIcon ? { icon: appIcon } : {}),
    width: safeBounds.width,
    height: safeBounds.height,
    ...(safeBounds.x !== undefined && safeBounds.y !== undefined
      ? { x: safeBounds.x, y: safeBounds.y }
      : {}),
    minWidth: 800,
    minHeight: 560,
    backgroundColor: initialBg,
    title: APP_DISPLAY_NAME,
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    ...(isMac ? {} : { titleBarOverlay: resolveTitleBarOverlay(theme, prismPalette) }),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  let shown = false;
  const revealWindow = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    if (safeBounds.maximized) {
      win.maximize();
    }
    win.show();
  };
  win.once("ready-to-show", revealWindow);
  const fallbackShowTimer = setTimeout(revealWindow, 2500);
  win.once("closed", () => {
    clearTimeout(fallbackShowTimer);
  });

  if (opts?.onBoundsChange) {
    let saveTimer: NodeJS.Timeout | null = null;
    const scheduleSave = () => {
      if (win.isDestroyed() || win.isMinimized()) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        if (win.isDestroyed() || win.isMinimized()) return;
        const maximized = win.isMaximized();
        const normal = win.getNormalBounds();
        opts.onBoundsChange?.({
          x: Math.round(normal.x),
          y: Math.round(normal.y),
          width: Math.max(800, Math.round(normal.width)),
          height: Math.max(560, Math.round(normal.height)),
          maximized,
        });
      }, 400);
    };
    win.on("resize", scheduleSave);
    win.on("move", scheduleSave);
    win.on("maximize", scheduleSave);
    win.on("unmaximize", scheduleSave);
    win.on("closed", () => {
      if (saveTimer) clearTimeout(saveTimer);
    });
  }

  if (!isMac) {
    // Follow PI-Desktop ADR 0025: keep native menubar out of Windows/Linux windows.
    Menu.setApplicationMenu(null);
    const onNativeThemeUpdated = () => {
      if (win.isDestroyed()) return;
      if (
        activeThemeMode === "system" &&
        (activePrismPalette === "default" || isQuietLuxuryPalette(activePrismPalette))
      ) {
        try {
          win.setTitleBarOverlay(resolveTitleBarOverlay("system", activePrismPalette));
        } catch {
          // ignore
        }
      }
    };
    nativeTheme.on("updated", onNativeThemeUpdated);
    win.on("closed", () => {
      nativeTheme.removeListener("updated", onNativeThemeUpdated);
    });
  }

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  const rendererIndexFileUrl = pathToFileURL(path.join(__dirname, "../renderer/index.html")).href;
  const isAllowedAppUrl = (targetUrl: string): boolean =>
    isAppRendererOrigin(targetUrl, devUrl, rendererIndexFileUrl);

  // Never let clicked links hijack the Electron renderer window or spawn broken child windows.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    if (isAllowedAppUrl(url)) return;
    event.preventDefault();
    if (/^(https?:|mailto:)/i.test(url)) {
      void shell.openExternal(url);
    }
  });

  win.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });

  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  return win;
}
