import { create } from "zustand";
import { deriveLiveActivitySnapshot } from "../services/liveActivityController.ts";
import { getMobileBridge } from "../services/nativeBridge.ts";
import { createChatSlice } from "./slices/chatSlice.ts";
import { createConnectionSlice } from "./slices/connectionSlice.ts";
import { createEventSlice } from "./slices/eventSlice.ts";
import {
  createDefaultSnippets,
  DEFAULT_NOTIFICATION_PREFS,
  DEFAULT_VOICE_PREFS,
} from "./slices/helpers.ts";
import { createHostSlice } from "./slices/hostSlice.ts";
import {
  clearOfflineReconnect,
  clearTranscriptReloadTimer,
  createHostResetPatch,
  mobileRuntime,
  stopActiveSse,
} from "./slices/runtime.ts";
import { createSessionSlice } from "./slices/sessionSlice.ts";
import type { MobileStoreState } from "./slices/types.ts";
import { createUiSlice } from "./slices/uiSlice.ts";
import { createWorkspaceSlice } from "./slices/workspaceSlice.ts";

export {
  DEFAULT_BUILTIN_SNIPPETS,
  DEFAULT_NOTIFICATION_PREFS,
  hasHostAuth,
  MOBILE_DRAFTS_STORAGE_KEY,
  MOBILE_HOSTS_STORAGE_KEY,
  MOBILE_NOTIFY_PREFS_STORAGE_KEY,
  MOBILE_RELAY_STORAGE_KEY,
  MOBILE_SNIPPETS_STORAGE_KEY,
  MOBILE_VOICE_STORAGE_KEY,
} from "./slices/helpers.ts";

export type {
  ChatSlice,
  ComposerAttachmentDraft,
  ConnectionSlice,
  EventSlice,
  HostSlice,
  MobileSliceCreator,
  MobileState,
  MobileStoreState,
  SessionSlice,
  UiSlice,
  WorkspaceSlice,
} from "./slices/types.ts";

export const useMobileStore = create<MobileStoreState>((...a) => ({
  ...createHostSlice(...a),
  ...createConnectionSlice(...a),
  ...createSessionSlice(...a),
  ...createChatSlice(...a),
  ...createEventSlice(...a),
  ...createWorkspaceSlice(...a),
  ...createUiSlice(...a),
}));

function syncLiveActivityFromState(state: MobileStoreState): void {
  const bridge = getMobileBridge();
  const liveEnabled = state.notificationPrefs.liveActivity !== false;
  if (!liveEnabled) {
    mobileRuntime.latestLiveTerminalHint = null;
    mobileRuntime.liveActivityDispatcher.dismiss(bridge);
    mobileRuntime.activeSseManager?.notifyBackgroundPolicyChanged();
    return;
  }

  const snapshot = deriveLiveActivitySnapshot({
    enabled: liveEnabled,
    connectionStatus: state.connectionStatus,
    sessions: state.sessions,
    activeSessionId: state.activeSessionId,
    transcript: state.transcript,
    liveStream: state.liveStream,
    approvals: state.approvals,
    pendingApprovalCount: state.pendingApprovalCount,
    computerGrantPrompt: state.computerGrantPrompt,
    terminalHint: mobileRuntime.latestLiveTerminalHint,
  });

  mobileRuntime.liveActivityDispatcher.push(bridge, snapshot);
  mobileRuntime.activeSseManager?.notifyBackgroundPolicyChanged();
}

useMobileStore.subscribe((state, prevState) => {
  const liveChanged =
    state.notificationPrefs.liveActivity !== prevState.notificationPrefs.liveActivity ||
    state.connectionStatus !== prevState.connectionStatus ||
    state.activeSessionId !== prevState.activeSessionId ||
    state.transcript.isRunning !== prevState.transcript.isRunning ||
    state.transcript.session !== prevState.transcript.session ||
    state.liveStream !== prevState.liveStream ||
    state.sessions !== prevState.sessions ||
    state.approvals !== prevState.approvals ||
    state.pendingApprovalCount !== prevState.pendingApprovalCount ||
    state.computerGrantPrompt !== prevState.computerGrantPrompt;
  if (!liveChanged) return;
  if (state.liveStream.active || state.transcript.isRunning) {
    mobileRuntime.latestLiveTerminalHint = null;
  }
  syncLiveActivityFromState(state);
});

/**
 * Resets store and runtime controllers between Vitest test cases.
 */
export function resetMobileStoreForTest(): void {
  mobileRuntime.hostConnectSeq += 1;
  mobileRuntime.transcriptReqSeq += 1;
  mobileRuntime.diffReqSeq += 1;
  clearOfflineReconnect();
  stopActiveSse();
  clearTranscriptReloadTimer();
  mobileRuntime.latestLiveTerminalHint = null;
  mobileRuntime.liveActivityDispatcher.reset();
  mobileRuntime.activeApiClient = null;
  mobileRuntime.notifiedApprovalIds.clear();
  mobileRuntime.notifiedLifecycleKeys.clear();
  mobileRuntime.backgroundDirectProbeInFlight.clear();
  mobileRuntime.thoughtTranslationCache.clear();
  mobileRuntime.thoughtTranslationInFlight.clear();
  mobileRuntime.visualRenderCache.clear();
  useMobileStore.setState({
    ...createHostResetPatch({}),
    hosts: [],
    activeHostId: null,
    relayAccount: null,
    relayHosts: [],
    relayLoading: false,
    relayError: null,
    activeRouteUrl: null,
    activeRouteKind: null,
    activeRouteUpgraded: false,
    voiceEngine: DEFAULT_VOICE_PREFS.voiceEngine,
    voiceLanguage: DEFAULT_VOICE_PREFS.voiceLanguage,
    voiceTtsRate: DEFAULT_VOICE_PREFS.voiceTtsRate,
    voiceTtsVoice: DEFAULT_VOICE_PREFS.voiceTtsVoice,
    speakingBlockId: null,
    autoSpeakApprovals: false,
    handsFreeApproval: false,
    terminalBuffers: {},
    terminalSeqs: {},
    snippets: createDefaultSnippets(),
    notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS },
    syncing: false,
    lastError: null,
  });
}
