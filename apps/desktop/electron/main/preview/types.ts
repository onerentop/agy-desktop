import type fs from "node:fs";
import type {
  PreviewChoiceSelection,
  PreviewConsoleEntry,
  PreviewPickedElement,
  PreviewViewportPreset,
} from "@agy-desktop/shared";
import type { WebContentsView } from "electron";
import type { PreviewArtifactRegistry } from "../previewArtifactProtocol.ts";

export const TITLEBAR_HEIGHT = 46;
export const HOT_RELOAD_DEBOUNCE_MS = 250;
export const DEFAULT_NAV_TIMEOUT_MS = 15_000;
export const DEFAULT_WAIT_TIMEOUT_MS = 10_000;
export const DEFAULT_SNAPSHOT_MAX_TEXT = 12_000;
export const DEFAULT_SNAPSHOT_MAX_ELEMENTS = 120;
export const EVAL_RESULT_MAX_CHARS = 32_000;
export const MAX_CONSOLE_ENTRIES_PER_TAB = 80;
export const PICKER_CONSOLE_PREFIX = "__AGY_PICKER__:";
export const MOBILE_EMULATION_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

export const VIEWPORT_PRESET_SIZES: Record<
  Exclude<PreviewViewportPreset, "desktop">,
  { width: number; height: number; mobile: boolean }
> = {
  mobile: { width: 390, height: 844, mobile: true },
  "mobile-landscape": { width: 844, height: 390, mobile: true },
  tablet: { width: 768, height: 1024, mobile: true },
  "tablet-landscape": { width: 1024, height: 768, mobile: true },
};

export interface PreviewTabEntry {
  tabId: string;
  view: WebContentsView;
  url: string;
  title: string;
  localFilePath: string | null;
  workspaceRoot: string | null;
  watcher: fs.FSWatcher | null;
  reloadTimer: ReturnType<typeof setTimeout> | null;
  consoleEntries: PreviewConsoleEntry[];
  pickerActive: boolean;
  pickerNonce: string | null;
  choiceNonce: string | null;
  viewportPreset: PreviewViewportPreset;
  emulationApplied: boolean;
  hasCommittedLoad: boolean;
  defaultUserAgent: string;
}

export interface PreviewViewCallbacks {
  artifactRegistry?: PreviewArtifactRegistry;
  onElementPicked?: (element: PreviewPickedElement) => void;
  onChoiceSelected?: (choice: PreviewChoiceSelection) => void;
  onConsoleEntry?: (tabId: string, entry: PreviewConsoleEntry) => void;
}
