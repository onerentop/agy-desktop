import type { MobileSnippetItem, NotificationPrefs, VoiceEngineMode } from "../../types/mobile.ts";
import {
  loadPersistedDraftsForHost,
  loadPersistedHosts,
  loadPersistedNotificationPrefs,
  loadPersistedRelay,
  loadPersistedSnippets,
  loadPersistedVoicePrefs,
  savePersistedNotificationPrefs,
  savePersistedSnippets,
  savePersistedVoicePrefs,
} from "./helpers.ts";
import type { MobileSliceCreator, UiSlice } from "./types.ts";

export const createUiSlice: MobileSliceCreator<UiSlice> = (set, get) => {
  const initialVoicePrefs = loadPersistedVoicePrefs();
  const initialSnippets = loadPersistedSnippets();
  const initialNotificationPrefs = loadPersistedNotificationPrefs();

  return {
    voiceEngine: initialVoicePrefs.voiceEngine,
    voiceLanguage: initialVoicePrefs.voiceLanguage,
    voiceTtsRate: initialVoicePrefs.voiceTtsRate,
    voiceTtsVoice: initialVoicePrefs.voiceTtsVoice,
    autoSpeakApprovals: false,
    handsFreeApproval: false,
    snippets: initialSnippets,
    notificationPrefs: { ...initialNotificationPrefs },
    lastError: null,

    hydrateFromStorage() {
      const loaded = loadPersistedHosts();
      const voicePrefs = loadPersistedVoicePrefs();
      const drafts = loadPersistedDraftsForHost(loaded.activeHostId);
      const snippets = loadPersistedSnippets();
      const notificationPrefs = loadPersistedNotificationPrefs();
      set({
        hosts: loaded.hosts,
        activeHostId: loaded.activeHostId,
        relayAccount: loadPersistedRelay(),
        draftsBySession: drafts,
        snippets,
        notificationPrefs,
        voiceEngine: voicePrefs.voiceEngine,
        voiceLanguage: voicePrefs.voiceLanguage,
        voiceTtsRate: voicePrefs.voiceTtsRate,
        voiceTtsVoice: voicePrefs.voiceTtsVoice,
      });
    },

    setVoiceEngine(engine) {
      const next: VoiceEngineMode = engine === "device" ? "device" : "desktop";
      const { voiceLanguage, voiceTtsRate, voiceTtsVoice } = get();
      savePersistedVoicePrefs({ voiceEngine: next, voiceLanguage, voiceTtsRate, voiceTtsVoice });
      set({ voiceEngine: next });
    },

    setVoiceLanguage(language) {
      const { voiceEngine, voiceTtsRate, voiceTtsVoice } = get();
      savePersistedVoicePrefs({
        voiceEngine,
        voiceLanguage: language,
        voiceTtsRate,
        voiceTtsVoice,
      });
      set({ voiceLanguage: language });
    },

    setVoiceTtsRate(rate) {
      const clamped = Math.max(0.75, Math.min(1.5, Math.round(rate * 100) / 100));
      const { voiceEngine, voiceLanguage, voiceTtsVoice } = get();
      savePersistedVoicePrefs({ voiceEngine, voiceLanguage, voiceTtsRate: clamped, voiceTtsVoice });
      set({ voiceTtsRate: clamped });
    },

    setVoiceTtsVoice(voice) {
      const cleaned = voice.trim().slice(0, 128);
      const { voiceEngine, voiceLanguage, voiceTtsRate } = get();
      savePersistedVoicePrefs({
        voiceEngine,
        voiceLanguage,
        voiceTtsRate,
        voiceTtsVoice: cleaned,
      });
      set({ voiceTtsVoice: cleaned });
    },

    setAutoSpeakApprovals(enabled) {
      set({ autoSpeakApprovals: Boolean(enabled) });
    },

    setHandsFreeApproval(enabled) {
      const next = Boolean(enabled);
      set({
        handsFreeApproval: next,
        ...(next ? { autoSpeakApprovals: true } : {}),
      });
    },

    addSnippet(input) {
      const title = input.title.trim().slice(0, 60) || "自定义指令";
      const content = input.content.trim().slice(0, 4_000);
      const item: MobileSnippetItem = {
        id: `snip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        content,
      };
      set((state) => {
        const next = [item, ...state.snippets];
        savePersistedSnippets(next);
        return { snippets: next };
      });
      return item;
    },

    updateSnippet(id, patch) {
      set((state) => {
        const next = state.snippets.map((item) => {
          if (item.id !== id) return item;
          return {
            ...item,
            ...(patch.title !== undefined
              ? { title: patch.title.trim().slice(0, 60) || item.title }
              : {}),
            ...(patch.content !== undefined
              ? { content: patch.content.trim().slice(0, 4_000) }
              : {}),
          };
        });
        savePersistedSnippets(next);
        return { snippets: next };
      });
    },

    removeSnippet(id) {
      set((state) => {
        const next = state.snippets.filter((item) => item.id !== id);
        savePersistedSnippets(next);
        return { snippets: next };
      });
    },

    setNotificationPrefs(patch) {
      set((state) => {
        const next: NotificationPrefs = {
          ...state.notificationPrefs,
          ...patch,
        };
        savePersistedNotificationPrefs(next);
        return { notificationPrefs: next };
      });
    },

    clearError() {
      set({ lastError: null, connectionError: null });
    },
  };
};
