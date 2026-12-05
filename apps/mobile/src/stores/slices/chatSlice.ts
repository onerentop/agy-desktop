import { DEFAULT_NEURAL_TTS_VOICE_ID } from "@agy-desktop/shared";
import { MobileApiError } from "../../services/apiClient.ts";
import { getMobileBridge } from "../../services/nativeBridge.ts";
import {
  playSynthesizedAudioBase64,
  sanitizeTextForSpeech,
  shouldUseDesktopNeuralVoice,
  stopSynthesizedAudio,
} from "../../services/voiceService.ts";
import type { SendPromptResponse } from "../../types/mobile.ts";
import {
  EMPTY_LIVE_STREAM,
  EMPTY_TRANSCRIPT,
  hasHostAuth,
  loadPersistedDraftsForHost,
  loadPersistedHosts,
  MAX_PERSISTED_DRAFT_CHARS,
  normalizeDraftMap,
  savePersistedDraftsForHost,
} from "./helpers.ts";
import {
  ensureClientForActiveHost,
  getActiveHost,
  getCachedThoughtTranslation,
  handleUnauthorizedError,
  mobileRuntime,
  setCachedThoughtTranslation,
} from "./runtime.ts";
import type { ChatSlice, MobileSliceCreator } from "./types.ts";

export const createChatSlice: MobileSliceCreator<ChatSlice> = (set, get) => {
  const initialDrafts = loadPersistedDraftsForHost(loadPersistedHosts().activeHostId);

  return {
    transcript: { ...EMPTY_TRANSCRIPT },
    liveStream: { ...EMPTY_LIVE_STREAM },
    draftsBySession: { ...initialDrafts },
    attachmentsBySession: {},
    speakingBlockId: null,

    setSessionDraft(sessionKey, value) {
      set((state) => {
        const prev = state.draftsBySession[sessionKey] ?? "";
        const rawNext = typeof value === "function" ? value(prev) : value;
        const nextVal = rawNext.slice(0, MAX_PERSISTED_DRAFT_CHARS);
        if (nextVal === prev) return state;
        const nextDrafts = { ...state.draftsBySession };
        delete nextDrafts[sessionKey];
        if (nextVal) {
          nextDrafts[sessionKey] = nextVal;
        }
        const normalized = normalizeDraftMap(nextDrafts);
        savePersistedDraftsForHost(state.activeHostId, normalized);
        return {
          draftsBySession: normalized,
        };
      });
    },

    setSessionAttachments(sessionKey, updater) {
      set((state) => {
        const prev = state.attachmentsBySession[sessionKey] ?? [];
        const nextList = typeof updater === "function" ? updater(prev) : updater;
        return {
          attachmentsBySession: {
            ...state.attachmentsBySession,
            [sessionKey]: nextList,
          },
        };
      });
    },

    clearSessionComposer(sessionKey) {
      set((state) => {
        const nextDrafts = { ...state.draftsBySession };
        const nextAttachments = { ...state.attachmentsBySession };
        delete nextDrafts[sessionKey];
        delete nextAttachments[sessionKey];
        savePersistedDraftsForHost(state.activeHostId, nextDrafts);
        return {
          draftsBySession: nextDrafts,
          attachmentsBySession: nextAttachments,
        };
      });
    },

    async loadTranscript(sessionId?: string) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) return;
      const host = getActiveHost(get);
      if (!hasHostAuth(host)) return;

      const reqId = ++mobileRuntime.transcriptReqSeq;
      const client = ensureClientForActiveHost(get);
      try {
        const data = await client.getTranscript(targetSid);
        if (reqId !== mobileRuntime.transcriptReqSeq || get().activeSessionId !== targetSid) {
          return;
        }
        const shouldClearLive = !data.isRunning || get().liveStream.settling;
        set((state) => ({
          transcript: {
            session: data.session,
            blocks: data.blocks,
            pendingPermissions: data.pendingPermissions,
            pendingAsks: data.pendingAsks,
            pendingPlans: data.pendingPlans,
            plans: Array.isArray(data.plans) ? data.plans : data.pendingPlans,
            queuedPrompts: Array.isArray(data.queuedPrompts) ? data.queuedPrompts : [],
            todos: Array.isArray(data.todos) ? data.todos : [],
            isRunning: data.isRunning,
            loading: false,
            error: null,
          },
          ...(shouldClearLive ? { liveStream: { ...EMPTY_LIVE_STREAM } } : {}),
          sessions: data.session
            ? state.sessions.map((s) => (s.id === data.session?.id ? data.session : s))
            : state.sessions,
        }));
      } catch (err) {
        if (reqId !== mobileRuntime.transcriptReqSeq || get().activeSessionId !== targetSid) {
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof MobileApiError && err.code === "unauthorized") {
          handleUnauthorizedError(set, msg);
          return;
        }
        set((state) => ({
          transcript: { ...state.transcript, loading: false, error: msg },
          lastError: msg,
        }));
      }
    },

    async sendPrompt(
      text: string,
      sessionId?: string,
      attachmentIds?: string[],
    ): Promise<SendPromptResponse> {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const trimmed = text.trim();
      const hasAttachments = Array.isArray(attachmentIds) && attachmentIds.length > 0;
      if (!trimmed && !hasAttachments) {
        throw new Error("发送内容或附件不能为空");
      }
      const client = ensureClientForActiveHost(get);
      const result = await client.sendPrompt(targetSid, trimmed, attachmentIds);
      if (get().activeSessionId === targetSid) {
        set((state) => ({
          transcript: { ...state.transcript, isRunning: true },
        }));
        void get().loadTranscript(targetSid);
      }
      return result;
    },

    async uploadAttachment(input) {
      const client = ensureClientForActiveHost(get);
      return client.uploadAttachment(input);
    },

    async cancelTurn(sessionId?: string) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) return;
      const client = ensureClientForActiveHost(get);
      await client.cancelTurn(targetSid);
      void getMobileBridge().haptic({ style: "medium" });
    },

    async removeQueuedPrompt(itemId, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const client = ensureClientForActiveHost(get);
      await client.removeQueuedPrompt(targetSid, itemId);
      if (get().activeSessionId === targetSid) {
        set((state) => ({
          transcript: {
            ...state.transcript,
            queuedPrompts: (state.transcript.queuedPrompts ?? []).filter((q) => q.id !== itemId),
          },
        }));
      }
    },

    async steerQueuedPrompt(itemId, sessionId) {
      const targetSid = sessionId ?? get().activeSessionId;
      if (!targetSid) {
        throw new Error("请先选择或创建一个会话");
      }
      const client = ensureClientForActiveHost(get);
      const res = await client.steerQueuedPrompt(targetSid, itemId);
      if (get().activeSessionId === targetSid) {
        set((state) => ({
          transcript: {
            ...state.transcript,
            queuedPrompts: (state.transcript.queuedPrompts ?? []).filter((q) => q.id !== itemId),
          },
        }));
        void get().loadTranscript(targetSid);
      }
      return res;
    },

    async transcribeVoice(input) {
      if (!mobileRuntime.activeApiClient) {
        throw new Error("未连接到 AGY Desktop 主机");
      }
      return mobileRuntime.activeApiClient.transcribeVoice(input);
    },

    async speakBlock(blockId, text, overrideVoice) {
      const bridge = getMobileBridge();
      if (get().speakingBlockId === blockId) {
        await get().stopSpeaking();
        return;
      }
      await get().stopSpeaking();
      const seq = ++mobileRuntime.mobileSpeakSeq;
      const cleanText = sanitizeTextForSpeech(text);
      if (!cleanText) return;

      set({ speakingBlockId: blockId });

      const targetVoice = overrideVoice !== undefined ? overrideVoice : get().voiceTtsVoice;
      const canUseDesktopNeural = Boolean(
        mobileRuntime.activeApiClient &&
          get().capabilities.voiceSynthesize &&
          shouldUseDesktopNeuralVoice(targetVoice),
      );

      if (canUseDesktopNeural && mobileRuntime.activeApiClient) {
        try {
          const synth = await mobileRuntime.activeApiClient.synthesizeVoice({
            text: cleanText,
            voice: targetVoice || DEFAULT_NEURAL_TTS_VOICE_ID,
            rate: get().voiceTtsRate,
          });
          if (seq !== mobileRuntime.mobileSpeakSeq) return;
          if (synth.ok && synth.audioBase64) {
            await playSynthesizedAudioBase64({
              audioBase64: synth.audioBase64,
              mimeType: synth.mimeType,
              onStateChange: (speaking) => {
                if (
                  seq === mobileRuntime.mobileSpeakSeq &&
                  !speaking &&
                  get().speakingBlockId === blockId
                ) {
                  set({ speakingBlockId: null });
                }
              },
            });
            return;
          }
        } catch {
          if (seq !== mobileRuntime.mobileSpeakSeq) return;
          // Fall through smoothly to on-device TTS when offline or desktop synthesis fails
        }
      }

      if (seq !== mobileRuntime.mobileSpeakSeq) return;
      if (!bridge.speakText) {
        if (get().speakingBlockId === blockId) {
          set({ speakingBlockId: null, lastError: "当前运行环境不支持语音朗读" });
        }
        return;
      }
      try {
        await bridge.speakText({
          text: cleanText,
          language: get().voiceLanguage,
          rate: get().voiceTtsRate,
          onStateChange: (speaking) => {
            if (
              seq === mobileRuntime.mobileSpeakSeq &&
              !speaking &&
              get().speakingBlockId === blockId
            ) {
              set({ speakingBlockId: null });
            }
          },
        });
      } catch (err) {
        if (seq === mobileRuntime.mobileSpeakSeq && get().speakingBlockId === blockId) {
          set({ speakingBlockId: null });
        }
        const msg = err instanceof Error ? err.message : String(err);
        set({ lastError: msg || "语音朗读失败" });
      }
    },

    async stopSpeaking() {
      mobileRuntime.mobileSpeakSeq += 1;
      stopSynthesizedAudio();
      set({ speakingBlockId: null });
      const bridge = getMobileBridge();
      try {
        await bridge.stopSpeak?.();
      } catch {
        // ignore
      }
    },

    async translateThought(text, targetLang = "zh-CN") {
      const trimmed = text.trim();
      if (!trimmed || !mobileRuntime.activeApiClient || !get().capabilities.translateThought) {
        return { text, translated: false };
      }
      const cacheKey = `${targetLang}::${text}`;
      const cached = getCachedThoughtTranslation(cacheKey);
      if (cached !== undefined) {
        return { text: cached, translated: true };
      }
      const existing = mobileRuntime.thoughtTranslationInFlight.get(cacheKey);
      if (existing) {
        return existing;
      }
      const client = mobileRuntime.activeApiClient;
      const promise = client
        .translateThought(text, targetLang)
        .then((res) => {
          if (res.translated && res.text) {
            setCachedThoughtTranslation(cacheKey, res.text);
          }
          return res;
        })
        .catch(() => ({ text, translated: false }))
        .finally(() => {
          mobileRuntime.thoughtTranslationInFlight.delete(cacheKey);
        });
      mobileRuntime.thoughtTranslationInFlight.set(cacheKey, promise);
      return promise;
    },
  };
};
