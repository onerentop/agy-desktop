import type { AgyDesktopComputerApi } from "./ipc/computerApi.ts";
import type { AgyDesktopPreviewApi } from "./ipc/preview.ts";
import type { AgyDesktopSessionApi } from "./ipc/sessionApi.ts";
import type { AgyDesktopSystemApi } from "./ipc/systemApi.ts";
import type { AgyDesktopWorkspaceApi } from "./ipc/workspaceApi.ts";

export type {
  AgyBinaryStatus,
  AuthStatus,
  DetectedTerminalPort,
  SendPromptInput,
} from "./ipc/channels.ts";
export type { AgyDesktopComputerApi } from "./ipc/computerApi.ts";
export type {
  AgyDesktopPreviewApi,
  OpenPreviewHtmlInput,
  PreviewBounds,
  PreviewChoiceSelection,
  PreviewConsoleEntry,
  PreviewPickedElement,
  PreviewState,
  PreviewTabState,
  PreviewTabsState,
  PreviewViewportPreset,
} from "./ipc/preview.ts";
export type { AgyDesktopSessionApi } from "./ipc/sessionApi.ts";
export type { AgyDesktopSystemApi } from "./ipc/systemApi.ts";
export type { AgyDesktopWorkspaceApi } from "./ipc/workspaceApi.ts";

export interface AgyDesktopApi
  extends AgyDesktopSystemApi,
    AgyDesktopSessionApi,
    AgyDesktopWorkspaceApi,
    AgyDesktopComputerApi,
    AgyDesktopPreviewApi {}
