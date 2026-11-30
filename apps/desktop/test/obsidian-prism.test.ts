import { AppConfigSchema, PrismPaletteSchema } from "@agy-desktop/shared";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  BrowserWindow: class {},
  Menu: { setApplicationMenu: vi.fn() },
  nativeTheme: {
    shouldUseDarkColors: true,
    themeSource: "dark",
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  screen: { getAllDisplays: () => [] },
  shell: { openExternal: vi.fn() },
}));

vi.mock("../electron/main/appBranding.ts", () => ({
  APP_DISPLAY_NAME: "AGY Desktop",
  loadAppIconImage: () => undefined,
}));

import { resolveTitleBarOverlay } from "../electron/main/window.ts";

describe("Obsidian Prism configuration & titlebar overlay", () => {
  it("defaults Prism fields to non-intrusive Codex neutral mode and validates palettes", () => {
    const parsed = AppConfigSchema.parse({});
    expect(parsed.prismPalette).toBe("default");
    expect(parsed.prismEffects).toBe(false);
    expect(parsed.prismContextVial).toBe(false);
    expect(parsed.prismMascot).toBe(false);

    expect(PrismPaletteSchema.parse("deep-obsidian")).toBe("deep-obsidian");
    expect(PrismPaletteSchema.parse("warm-charcoal")).toBe("warm-charcoal");
    expect(PrismPaletteSchema.parse("light-crystal")).toBe("light-crystal");
    expect(PrismPaletteSchema.parse("warm-alabaster")).toBe("warm-alabaster");
    expect(() => PrismPaletteSchema.parse("unknown-palette")).toThrow();
  });

  it("maps Windows titleBarOverlay colors to each Obsidian Prism palette while preserving defaults", () => {
    expect(resolveTitleBarOverlay("dark", "default")).toEqual({
      color: "#181818",
      symbolColor: "#cccccc",
      height: 46,
    });
    expect(resolveTitleBarOverlay("light", "default")).toEqual({
      color: "#ffffff",
      symbolColor: "#333333",
      height: 46,
    });
    expect(resolveTitleBarOverlay("dark", "deep-obsidian")).toEqual({
      color: "#0f121c",
      symbolColor: "#cbd5f5",
      height: 46,
    });
    expect(resolveTitleBarOverlay("dark", "warm-charcoal")).toEqual({
      color: "#181512",
      symbolColor: "#dfd2c3",
      height: 46,
    });
    expect(resolveTitleBarOverlay("light", "light-crystal")).toEqual({
      color: "#f2f6fc",
      symbolColor: "#1e293b",
      height: 46,
    });
    expect(resolveTitleBarOverlay("light", "warm-alabaster")).toEqual({
      color: "#faf6ef",
      symbolColor: "#3d3124",
      height: 46,
    });
  });
});
