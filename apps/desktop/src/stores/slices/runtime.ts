import type { InstalledPlugin } from "@agy-desktop/shared";

export interface PendingStreamDelta {
  text: string;
  thinking: string;
  firstAt: number;
  lastAt: number;
}

export const pendingStreamDeltas = new Map<string, PendingStreamDelta>();
export const workerRefreshSeqByParent = new Map<string, number>();
export const contextCheckpointsRefreshSeqBySession = new Map<string, number>();
export const modeRunRefreshSeqBySession = new Map<string, number>();
export const todosRefreshSeqBySession = new Map<string, number>();
export const bgTasksRefreshSeqBySession = new Map<string, number>();
export const artifactsRefreshSeqBySession = new Map<string, number>();
export const sideChatReqSeqBySession = new Map<string, number>();

export const storeRuntime = {
  transcriptLoadSeq: 0,
  olderBlocksLoadSeq: 0,
  sessionsListSeq: 0,
  reviewStatusLoadSeq: 0,
  skillsLoadSeq: 0,
  highlightTimerId: null as ReturnType<typeof setTimeout> | null,
};

let appliedPluginTokenKeys: string[] = [];
let pendingStreamFlushHandle: number | null = null;
let pendingStreamFlushUsesTimeout = false;

export function scheduleStreamDeltaFlush(flushFn: () => void): void {
  if (pendingStreamFlushHandle !== null) return;
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    pendingStreamFlushUsesTimeout = false;
    pendingStreamFlushHandle = window.requestAnimationFrame(() => {
      pendingStreamFlushHandle = null;
      flushFn();
    });
  } else {
    pendingStreamFlushUsesTimeout = true;
    pendingStreamFlushHandle = setTimeout(() => {
      pendingStreamFlushHandle = null;
      flushFn();
    }, 16) as unknown as number;
  }
}

export function cancelScheduledStreamDeltaFlush(): void {
  if (pendingStreamFlushHandle === null) return;
  if (
    !pendingStreamFlushUsesTimeout &&
    typeof window !== "undefined" &&
    typeof window.cancelAnimationFrame === "function"
  ) {
    window.cancelAnimationFrame(pendingStreamFlushHandle);
  } else {
    clearTimeout(pendingStreamFlushHandle);
  }
  pendingStreamFlushHandle = null;
}

export function applyPluginThemeTokens(
  plugins: InstalledPlugin[],
  activePluginThemeId: string | null,
): "dark" | "light" | null {
  const rootStyle = document.documentElement.style;
  for (const key of appliedPluginTokenKeys) {
    rootStyle.removeProperty(key);
  }
  appliedPluginTokenKeys = [];
  if (!activePluginThemeId) return null;

  for (const plugin of plugins) {
    if (!plugin.enabled) continue;
    for (const theme of plugin.manifest.contributes.themes) {
      const fullId = `${plugin.manifest.id}:${theme.id}`;
      if (fullId === activePluginThemeId) {
        const applied: string[] = [];
        for (const [k, v] of Object.entries(theme.tokens)) {
          if (k.startsWith("--")) {
            rootStyle.setProperty(k, v);
            applied.push(k);
          }
        }
        appliedPluginTokenKeys = applied;
        if (theme.appearance === "dark" || theme.appearance === "light") {
          const isDark = theme.appearance === "dark";
          document.documentElement.classList.toggle("dark", isDark);
          document.documentElement.dataset.theme = theme.appearance;
          return theme.appearance;
        }
        return null;
      }
    }
  }
  return null;
}
