export type KeybindingActionId =
  | "commandPalette"
  | "toggleSidebar"
  | "toggleWorkPanel"
  | "newSession"
  | "openProject"
  | "openSettings"
  | "stopRun"
  | "navBack"
  | "navForward"
  | "launcher";

export interface KeybindingActionDef {
  id: KeybindingActionId;
  labelKey: string;
  group: "navigation" | "session" | "global";
  defaultMac: string;
  defaultOther: string;
  isGlobal?: boolean;
}

export const KEYBINDING_ACTIONS: KeybindingActionDef[] = [
  {
    id: "commandPalette",
    labelKey: "palettePlaceholder",
    group: "navigation",
    defaultMac: "Mod+K",
    defaultOther: "Mod+K",
  },
  {
    id: "toggleSidebar",
    labelKey: "cmdToggleSidebar",
    group: "navigation",
    defaultMac: "Mod+B",
    defaultOther: "Mod+B",
  },
  {
    id: "toggleWorkPanel",
    labelKey: "cmdToggleWorkPanel",
    group: "navigation",
    defaultMac: "Mod+J",
    defaultOther: "Mod+J",
  },
  {
    id: "openSettings",
    labelKey: "cmdOpenSettings",
    group: "navigation",
    defaultMac: "Mod+,",
    defaultOther: "Mod+,",
  },
  {
    id: "navBack",
    labelKey: "back",
    group: "navigation",
    defaultMac: "Mod+[",
    defaultOther: "Mod+[",
  },
  {
    id: "navForward",
    labelKey: "forward",
    group: "navigation",
    defaultMac: "Mod+]",
    defaultOther: "Mod+]",
  },
  {
    id: "newSession",
    labelKey: "cmdNewSession",
    group: "session",
    defaultMac: "Mod+N",
    defaultOther: "Mod+N",
  },
  {
    id: "openProject",
    labelKey: "cmdOpenProject",
    group: "session",
    defaultMac: "Mod+O",
    defaultOther: "Mod+O",
  },
  {
    id: "stopRun",
    labelKey: "cmdStopRun",
    group: "session",
    defaultMac: "Mod+.",
    defaultOther: "Mod+.",
  },
  {
    id: "launcher",
    labelKey: "cmdLauncherAction",
    group: "global",
    defaultMac: "Option+Space",
    defaultOther: "Alt+Space",
    isGlobal: true,
  },
];

const MODIFIER_KEYS = new Set(["Control", "Meta", "Alt", "Shift", "OS"]);

export function getDefaultKeybinding(actionId: KeybindingActionId, platform: string): string {
  const def = KEYBINDING_ACTIONS.find((a) => a.id === actionId);
  if (!def) return "";
  return platform === "darwin" ? def.defaultMac : def.defaultOther;
}

export function resolveKeybinding(
  actionId: KeybindingActionId,
  overrides: Record<string, string> | undefined,
  platform: string,
): string {
  if (overrides && Object.hasOwn(overrides, actionId)) {
    return overrides[actionId] ?? "";
  }
  return getDefaultKeybinding(actionId, platform);
}

export function normalizeCombo(combo: string): string {
  if (!combo.trim()) return "";
  const parts = combo
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  let mod = false;
  let alt = false;
  let shift = false;
  let key = "";

  for (const raw of parts) {
    const lower = raw.toLowerCase();
    if (lower === "mod" || lower === "cmd" || lower === "ctrl" || lower === "commandorcontrol") {
      mod = true;
    } else if (lower === "alt" || lower === "option") {
      alt = true;
    } else if (lower === "shift") {
      shift = true;
    } else if (lower === "space" || raw === " ") {
      key = "Space";
    } else if (raw.length === 1) {
      key = raw.toUpperCase();
    } else {
      key = raw;
    }
  }

  if (!key) return "";
  const out: string[] = [];
  if (mod) out.push("Mod");
  if (alt) out.push("Alt");
  if (shift) out.push("Shift");
  out.push(key);
  return out.join("+");
}

/** Converts a normalized combo into an Electron globalShortcut accelerator string. */
export function toElectronAccelerator(combo: string, platform: string): string {
  if (!combo.trim()) return "";
  const norm = normalizeCombo(combo);
  if (!norm) return "";
  return norm
    .split("+")
    .map((part) => {
      if (part === "Mod") return "CommandOrControl";
      if (part === "Alt") return platform === "darwin" ? "Option" : "Alt";
      return part;
    })
    .join("+");
}

export function formatKeybindingDisplay(combo: string, platform: string): string {
  if (!combo.trim()) return "";
  const isMac = platform === "darwin";
  const norm = normalizeCombo(combo);
  if (!norm) return "";
  const parts = norm.split("+").map((p) => {
    if (p === "Mod") return isMac ? "⌘" : "Ctrl";
    if (p === "Alt") return isMac ? "⌥" : "Alt";
    if (p === "Shift") return isMac ? "⇧" : "Shift";
    return p;
  });
  return isMac ? parts.join("") : parts.join("+");
}

export function keyboardEventToCombo(
  ev: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  platform: string,
): string | null {
  if (MODIFIER_KEYS.has(ev.key)) return null;
  if (ev.key === "Escape" && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey) return null;

  const parts: string[] = [];
  if (ev.metaKey || ev.ctrlKey) parts.push("Mod");
  if (ev.altKey) parts.push(platform === "darwin" ? "Option" : "Alt");
  if (ev.shiftKey) parts.push("Shift");

  // Require at least one modifier for safety except F1..F12
  const isFunctionKey = /^F([1-9]|1[0-2])$/i.test(ev.key);
  if (parts.length === 0 && !isFunctionKey) return null;

  let mainKey = ev.key;
  if (ev.key === " " || ev.code === "Space") {
    mainKey = "Space";
  } else if (mainKey.length === 1) {
    mainKey = mainKey.toUpperCase();
  }
  parts.push(mainKey);
  return parts.join("+");
}

export function matchesKeybinding(
  ev: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  combo: string,
  _platform: string,
): boolean {
  const norm = normalizeCombo(combo);
  if (!norm) return false;
  const parts = norm.split("+");
  const expectedKey = parts[parts.length - 1] ?? "";
  const wantMod = parts.includes("Mod");
  const wantAlt = parts.includes("Alt");
  const wantShift = parts.includes("Shift");

  const hasMod = Boolean(ev.metaKey || ev.ctrlKey);
  if (hasMod !== wantMod) return false;
  if (Boolean(ev.altKey) !== wantAlt) return false;
  if (Boolean(ev.shiftKey) !== wantShift) return false;

  if (expectedKey === "Space") {
    return ev.key === " " || ev.code === "Space";
  }
  if (expectedKey.length === 1) {
    return ev.key.toUpperCase() === expectedKey;
  }
  return ev.key.toLowerCase() === expectedKey.toLowerCase();
}

export function findKeybindingConflict(
  targetActionId: KeybindingActionId,
  candidateCombo: string,
  overrides: Record<string, string> | undefined,
  platform: string,
): KeybindingActionId | null {
  const targetNorm = normalizeCombo(candidateCombo);
  if (!targetNorm) return null;
  for (const action of KEYBINDING_ACTIONS) {
    if (action.id === targetActionId) continue;
    const existing = normalizeCombo(resolveKeybinding(action.id, overrides, platform));
    if (existing && existing === targetNorm) {
      return action.id;
    }
  }
  return null;
}

/**
 * Matches the secondary `Mod+Shift+P` Command Palette alias ONLY when:
 * 1) `commandPalette` is not unbound (`""`),
 * 2) no other action has been customized to `Mod+Shift+P`, and
 * 3) the event itself matches `Mod+Shift+P`.
 */
export function shouldMatchCommandPaletteFallbackAlias(
  ev: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  overrides: Record<string, string> | undefined,
  platform: string,
): boolean {
  const paletteBinding = resolveKeybinding("commandPalette", overrides, platform);
  if (!paletteBinding) return false;
  if (!matchesKeybinding(ev, "Mod+Shift+P", platform)) return false;
  return findKeybindingConflict("commandPalette", "Mod+Shift+P", overrides, platform) === null;
}
