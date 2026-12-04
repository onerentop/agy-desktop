import {
  isQuietLuxuryPalette,
  QUIET_LUXURY_PALETTES,
  type QuietLuxuryPalette,
} from "@agy-desktop/shared";
import { create } from "zustand";

export type MobileThemeMode = "light" | "dark";
export { isQuietLuxuryPalette, QUIET_LUXURY_PALETTES, type QuietLuxuryPalette };

const THEME_STORAGE_KEY = "agy.mobile.theme.v1";
const PALETTE_STORAGE_KEY = "agy.mobile.palette.v1";

const MOBILE_CANVAS_HEX: Record<QuietLuxuryPalette, { light: string; dark: string }> = {
  "porcelain-air": { light: "#fbfbfd", dark: "#131316" },
  "linen-ecru": { light: "#f8f6f2", dark: "#151412" },
  "celadon-sage": { light: "#f6f8f7", dark: "#111614" },
  "titanium-slate": { light: "#f7f8fa", dark: "#111318" },
};

function readInitialTheme(): MobileThemeMode {
  try {
    if (typeof window === "undefined") return "light";
    const stored = window.localStorage?.getItem(THEME_STORAGE_KEY);
    if (stored === "dark" || stored === "light") {
      return stored;
    }
  } catch {
    // ignore storage errors in restricted webviews
  }
  return "light";
}

function readInitialPalette(): QuietLuxuryPalette {
  try {
    if (typeof window === "undefined") return "porcelain-air";
    const stored = window.localStorage?.getItem(PALETTE_STORAGE_KEY);
    if (stored && isQuietLuxuryPalette(stored)) {
      return stored;
    }
  } catch {
    // ignore storage errors in restricted webviews
  }
  return "porcelain-air";
}

let activePalette: QuietLuxuryPalette = readInitialPalette();
let hasAppliedInitialTheme = false;

export function applyDocumentTheme(
  theme: MobileThemeMode,
  palette: QuietLuxuryPalette = activePalette,
): void {
  activePalette = palette;
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const prevTheme = root.getAttribute("data-theme");
  const prevPalette = root.getAttribute("data-palette");
  const isRealChange = hasAppliedInitialTheme && (prevTheme !== theme || prevPalette !== palette);
  hasAppliedInitialTheme = true;

  let freezeStyle: HTMLStyleElement | null = null;
  if (isRealChange && document.head && typeof document.createElement === "function") {
    freezeStyle = document.createElement("style");
    freezeStyle.textContent = "*,*::before,*::after{transition:none !important}";
    document.head.appendChild(freezeStyle);
  }

  root.setAttribute("data-theme", theme);
  root.setAttribute("data-palette", palette);
  root.classList.toggle("dark", theme === "dark");
  const bg = MOBILE_CANVAS_HEX[palette][theme];
  root.style.backgroundColor = bg;
  if (document.body) {
    document.body.style.backgroundColor = bg;
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", bg);
  }

  if (freezeStyle) {
    void document.body?.offsetHeight;
    const styleToRemove = freezeStyle;
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          styleToRemove.remove();
        });
      });
    } else {
      styleToRemove.remove();
    }
  }
}

interface ThemeStoreState {
  theme: MobileThemeMode;
  palette: QuietLuxuryPalette;
  setTheme: (theme: MobileThemeMode) => void;
  setPalette: (palette: QuietLuxuryPalette) => void;
  toggleTheme: () => void;
}

const initialTheme = readInitialTheme();
const initialPalette = activePalette;
applyDocumentTheme(initialTheme, initialPalette);

export const useThemeStore = create<ThemeStoreState>((set, get) => ({
  theme: initialTheme,
  palette: initialPalette,
  setTheme(theme) {
    try {
      if (typeof window !== "undefined") {
        window.localStorage?.setItem(THEME_STORAGE_KEY, theme);
      }
    } catch {
      // ignore storage errors
    }
    applyDocumentTheme(theme, get().palette);
    set({ theme });
  },
  setPalette(palette) {
    try {
      if (typeof window !== "undefined") {
        window.localStorage?.setItem(PALETTE_STORAGE_KEY, palette);
      }
    } catch {
      // ignore storage errors
    }
    applyDocumentTheme(get().theme, palette);
    set({ palette });
  },
  toggleTheme() {
    get().setTheme(get().theme === "light" ? "dark" : "light");
  },
}));
