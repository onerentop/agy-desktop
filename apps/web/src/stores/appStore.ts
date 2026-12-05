import { create } from "zustand";
import { createAgentSlice } from "./slices/agentSlice.ts";
import { createBackendSlice } from "./slices/backendSlice.ts";
import { createChatSlice } from "./slices/chatSlice.ts";
import { createConfigSlice } from "./slices/configSlice.ts";
import { createEventSlice } from "./slices/eventSlice.ts";
import { createProjectSlice } from "./slices/projectSlice.ts";
import { createSessionSlice } from "./slices/sessionSlice.ts";
import type { AppState } from "./slices/types.ts";
import { createUiSlice } from "./slices/uiSlice.ts";

export { withThemeTransitionSuppression } from "./slices/helpers.ts";
export type {
  AppState,
  AskDraft,
  ExtensionsTab,
  LiveProcessItem,
  LiveToolCall,
  MainView,
  ReviewQueueTab,
  SessionDraft,
  SessionSortMode,
  SessionWorkPanelState,
  SettingsSectionId,
  SideChatMessage,
  ToastItem,
  WorkPanelTab,
} from "./slices/types.ts";

export const useAppStore = create<AppState>()((...a) => ({
  ...createConfigSlice(...a),
  ...createBackendSlice(...a),
  ...createProjectSlice(...a),
  ...createSessionSlice(...a),
  ...createChatSlice(...a),
  ...createAgentSlice(...a),
  ...createUiSlice(...a),
  ...createEventSlice(...a),
}));
