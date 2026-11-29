import { create } from "zustand";

export type MobileThemeMode = "light" | "dark";

const THEME_STORAGE_KEY = "agy.mobile.theme.v1";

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

export function applyDocumentTheme(theme: MobileThemeMode): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.classList.toggle("dark", theme === "dark");
  const bg = theme === "dark" ? "#0f141c" : "#f6f7f9";
  root.style.backgroundColor = bg;
  if (document.body) {
    document.body.style.backgroundColor = bg;
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", bg);
  }
}

interface ThemeStoreState {
  theme: MobileThemeMode;
  setTheme: (theme: MobileThemeMode) => void;
  toggleTheme: () => void;
}

const initialTheme = readInitialTheme();
applyDocumentTheme(initialTheme);

export const useThemeStore = create<ThemeStoreState>((set, get) => ({
  theme: initialTheme,
  setTheme(theme) {
    try {
      if (typeof window !== "undefined") {
        window.localStorage?.setItem(THEME_STORAGE_KEY, theme);
      }
    } catch {
      // ignore storage errors
    }
    applyDocumentTheme(theme);
    set({ theme });
  },
  toggleTheme() {
    get().setTheme(get().theme === "light" ? "dark" : "light");
  },
}));
