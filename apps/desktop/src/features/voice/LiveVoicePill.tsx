import { Hand, Loader2, Mic, MicOff, PhoneOff, Radio, Send, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PcmMicRecorder } from "../../lib/audioWav.ts";
import {
  createInitialLiveVoiceState,
  stripMarkdownForSpeech,
  transitionLiveVoice,
} from "../../lib/voiceState.ts";
import { useAppStore } from "../../stores/appStore.ts";

const SPEECH_RMS_THRESHOLD = 0.03;
const SILENCE_COMMIT_MS = 1400;

export function LiveVoicePill() {
  const { t } = useTranslation();
  const open = useAppStore((s) => s.liveVoiceOpen);
  const setLiveVoiceOpen = useAppStore((s) => s.setLiveVoiceOpen);
  const voiceCfg = useAppStore((s) => s.config.voice);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const blocks = useAppStore((s) => s.blocks);
  const showToast = useAppStore((s) => s.showToast);

  const [voiceState, setVoiceState] = useState(createInitialLiveVoiceState);
  const [transcribing, setTranscribing] = useState(false);
  const [micLevel, setMicLevel] = useState(0.1);
  const [statusNote, setStatusNote] = useState("");

  const recorderRef = useRef<PcmMicRecorder | null>(null);
  const speechDetectedRef = useRef(false);
  const lastSpeechAtRef = useRef(0);
  const committingRef = useRef(false);

  const openRef = useRef(open);
  const phaseRef = useRef(voiceState.phase);
  const blocksRef = useRef(blocks);
  const prevRunningRef = useRef(false);
  const lastSpokenBlockIdRef = useRef<string | null>(null);
  const pendingTurnIdRef = useRef<string | null>(null);

  openRef.current = open;
  phaseRef.current = voiceState.phase;
  blocksRef.current = blocks;

  const findLatestAssistantBlockId = useCallback((): string | null => {
    const list = blocksRef.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i];
      if (b && b.role === "assistant" && b.kind === "text" && typeof b.payload.text === "string") {
        return b.id;
      }
    }
    return null;
  }, []);

  const isSessionRunning = activeSessionId ? runningSessions[activeSessionId] === true : false;

  const stopListening = useCallback(() => {
    if (recorderRef.current) {
      recorderRef.current.dispose();
      recorderRef.current = null;
    }
    speechDetectedRef.current = false;
    setMicLevel(0.1);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const startListeningRef = useRef<() => void>(() => {});

  const commitCurrentRecording = useCallback(async () => {
    if (committingRef.current) return;
    const rec = recorderRef.current;
    if (!rec) return;

    committingRef.current = true;
    setTranscribing(true);
    setStatusNote(t("voiceTranscribing"));

    const deviceLabel = rec.activeDeviceLabel || "Default";
    const wav = rec.stopAndEncode(16000);
    recorderRef.current = null;
    speechDetectedRef.current = false;
    setMicLevel(0.1);

    try {
      if (wav.durationSec < 0.15 || wav.peak < 0.003) {
        setStatusNote(t("voiceMicSilent", { device: deviceLabel }));
        if (openRef.current && phaseRef.current === "listening") {
          startListeningRef.current();
        }
        return;
      }

      const res = await window.agyDesktop.voice.transcribe({
        audioBase64: wav.base64,
        mimeType: "audio/wav",
        language: voiceCfg.language,
      });
      const promptText = res.text.trim();
      if (!openRef.current) return;

      if (promptText && activeSessionId) {
        // Snapshot the latest existing assistant block before dispatching so we never re-speak a prior turn.
        lastSpokenBlockIdRef.current = findLatestAssistantBlockId();
        pendingTurnIdRef.current = null;
        setStatusNote("");
        setVoiceState((prev) =>
          transitionLiveVoice(prev, { type: "speech_final", text: promptText }),
        );
        void window.agyDesktop.agent
          .sendPrompt({ sessionId: activeSessionId, text: promptText })
          .then((sent) => {
            if (sent?.turnId) {
              pendingTurnIdRef.current = sent.turnId;
            }
            // If session was already running when queued, ensure wasRunning triggers on completion
            if (sent?.queued) {
              prevRunningRef.current = true;
            }
          })
          .catch((err) => {
            pendingTurnIdRef.current = null;
            showToast(err instanceof Error ? err.message : String(err), "error");
            setVoiceState((prev) => transitionLiveVoice(prev, { type: "barge_in" }));
          });
      } else {
        setStatusNote(t("voiceEmptyResult"));
        if (openRef.current && phaseRef.current === "listening") {
          startListeningRef.current();
        }
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const msg = rawMsg.includes("LOCAL_MODEL_NOT_DOWNLOADED")
        ? t("voiceModelNotDownloadedError")
        : rawMsg;
      setStatusNote(msg);
      showToast(msg, "error");
      // Always restart microphone capture after a transcription error so Send Now never wedges dead
      if (openRef.current && phaseRef.current === "listening") {
        startListeningRef.current();
      }
    } finally {
      committingRef.current = false;
      setTranscribing(false);
    }
  }, [activeSessionId, findLatestAssistantBlockId, showToast, t, voiceCfg.language]);

  const startListening = useCallback(() => {
    stopListening();
    const rec = new PcmMicRecorder();
    recorderRef.current = rec;
    speechDetectedRef.current = false;
    lastSpeechAtRef.current = Date.now();
    setStatusNote("");

    void rec
      .start({
        deviceId: voiceCfg.inputDeviceId,
        onLevel: (rms) => {
          if (!openRef.current || phaseRef.current !== "listening") return;
          setMicLevel(Math.min(1, Math.max(0.1, rms * 6)));
          const now = Date.now();
          if (rms >= SPEECH_RMS_THRESHOLD) {
            speechDetectedRef.current = true;
            lastSpeechAtRef.current = now;
          } else if (
            speechDetectedRef.current &&
            now - lastSpeechAtRef.current >= SILENCE_COMMIT_MS
          ) {
            void commitCurrentRecording();
          }
        },
      })
      .then(() => {
        if (!openRef.current || phaseRef.current !== "listening") {
          rec.dispose();
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        setStatusNote(msg);
        showToast(msg, "error");
      });
  }, [commitCurrentRecording, showToast, stopListening, voiceCfg.inputDeviceId]);

  startListeningRef.current = startListening;

  // Boot / teardown when pill opens or closes
  useEffect(() => {
    if (!open) {
      stopListening();
      stopSpeaking();
      pendingTurnIdRef.current = null;
      setVoiceState(createInitialLiveVoiceState());
      setStatusNote("");
      setTranscribing(false);
      return;
    }
    if (!activeSessionId) {
      showToast(t("liveVoiceNoSession"), "info");
      setLiveVoiceOpen(false);
      return;
    }
    // Mark any pre-existing assistant reply as already seen when entering live voice mode.
    lastSpokenBlockIdRef.current = findLatestAssistantBlockId();
    pendingTurnIdRef.current = null;
    prevRunningRef.current = false;
    setVoiceState(transitionLiveVoice(createInitialLiveVoiceState(), { type: "start" }));
    return () => {
      stopListening();
      stopSpeaking();
    };
  }, [
    open,
    activeSessionId,
    findLatestAssistantBlockId,
    setLiveVoiceOpen,
    showToast,
    stopListening,
    stopSpeaking,
    t,
  ]);

  // Close pill if voice is disabled in Settings or user presses Escape
  useEffect(() => {
    if (!open) return;
    if (!voiceCfg.enabled) {
      stopListening();
      stopSpeaking();
      setLiveVoiceOpen(false);
      return;
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        stopListening();
        stopSpeaking();
        setVoiceState((prev) => transitionLiveVoice(prev, { type: "hangup" }));
        setLiveVoiceOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, voiceCfg.enabled, setLiveVoiceOpen, stopListening, stopSpeaking]);

  // Manage mic lifecycle according to voice phase
  useEffect(() => {
    if (!open) return;
    if (voiceState.phase === "listening") {
      startListening();
    } else {
      stopListening();
    }
  }, [open, voiceState.phase, startListening, stopListening]);

  // Detect turn completion in active session and speak the fresh assistant reply via TTS
  useEffect(() => {
    if (!open || !activeSessionId) return;
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = isSessionRunning;

    if (!wasRunning || isSessionRunning || voiceState.phase !== "thinking") return;

    let cancelled = false;
    const targetTurnId = pendingTurnIdRef.current;
    pendingTurnIdRef.current = null;

    void (async () => {
      // Read freshly committed SQLite blocks directly instead of racing store refreshActiveTranscript()
      const freshBlocks = await window.agyDesktop.sessions
        .getTranscript(activeSessionId)
        .then((res) => res.blocks)
        .catch(() => blocksRef.current);

      if (cancelled || !openRef.current || phaseRef.current !== "thinking") return;

      let latestAssistant: { id: string; text: string } | null = null;
      for (let i = freshBlocks.length - 1; i >= 0; i--) {
        const b = freshBlocks[i];
        if (b?.role !== "assistant" || b.kind !== "text" || typeof b.payload.text !== "string") {
          continue;
        }
        if (targetTurnId && b.turnId !== targetTurnId) {
          continue;
        }
        latestAssistant = { id: b.id, text: b.payload.text };
        break;
      }

      if (!latestAssistant || latestAssistant.id === lastSpokenBlockIdRef.current) {
        setVoiceState((prev) => transitionLiveVoice(prev, { type: "assistant_reply", text: "" }));
        return;
      }
      lastSpokenBlockIdRef.current = latestAssistant.id;
      const spokenText = stripMarkdownForSpeech(latestAssistant.text);
      if (!voiceCfg.ttsEnabled || !spokenText || !("speechSynthesis" in window)) {
        setVoiceState((prev) => transitionLiveVoice(prev, { type: "assistant_reply", text: "" }));
        return;
      }
      setVoiceState((prev) =>
        transitionLiveVoice(prev, { type: "assistant_reply", text: spokenText }),
      );
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(spokenText);
      utter.lang = voiceCfg.language || "zh-CN";
      utter.rate = voiceCfg.ttsRate || 1.0;
      if (voiceCfg.ttsVoice) {
        const found = window.speechSynthesis.getVoices().find((v) => v.name === voiceCfg.ttsVoice);
        if (found) utter.voice = found;
      }
      utter.onend = () => {
        setVoiceState((prev) => transitionLiveVoice(prev, { type: "tts_done" }));
      };
      utter.onerror = () => {
        setVoiceState((prev) => transitionLiveVoice(prev, { type: "tts_done" }));
      };
      window.speechSynthesis.speak(utter);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    open,
    activeSessionId,
    isSessionRunning,
    voiceState.phase,
    voiceCfg.ttsEnabled,
    voiceCfg.language,
    voiceCfg.ttsRate,
    voiceCfg.ttsVoice,
  ]);

  if (!open) return null;

  const handleBargeIn = () => {
    stopSpeaking();
    if (activeSessionId && isSessionRunning) {
      void window.agyDesktop.agent.cancelTurn(activeSessionId);
    }
    setVoiceState((prev) => transitionLiveVoice(prev, { type: "barge_in" }));
  };

  const handleToggleMute = () => {
    if (voiceState.phase === "speaking") stopSpeaking();
    setVoiceState((prev) => transitionLiveVoice(prev, { type: "toggle_mute" }));
  };

  const handleHangup = () => {
    stopListening();
    stopSpeaking();
    setVoiceState((prev) => transitionLiveVoice(prev, { type: "hangup" }));
    setLiveVoiceOpen(false);
  };

  const phaseLabel = transcribing
    ? t("voiceTranscribing")
    : voiceState.phase === "thinking"
      ? t("liveVoiceThinking")
      : voiceState.phase === "speaking"
        ? t("liveVoiceSpeaking")
        : voiceState.phase === "muted"
          ? t("liveVoiceMuted")
          : t("liveVoiceListening");

  const statusColor =
    voiceState.phase === "speaking"
      ? "bg-[var(--status-success)]"
      : voiceState.phase === "thinking" || transcribing
        ? "bg-[var(--status-warning)]"
        : voiceState.phase === "muted"
          ? "bg-[var(--text-muted)]"
          : "bg-[var(--status-running)] animate-pulse";

  return (
    <div
      role="dialog"
      aria-label={t("liveVoiceTitle")}
      className="fixed right-5 bottom-5 z-50 flex w-84 flex-col gap-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-3 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
          <span className={`h-2.5 w-2.5 rounded-full ${statusColor}`} />
          <Radio className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          <span>{t("liveVoiceTitle")}</span>
          <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)]">
            {phaseLabel}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {voiceState.phase === "listening" && !transcribing && (
            <button
              type="button"
              onClick={() => void commitCurrentRecording()}
              title={t("voiceSendNow")}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2 text-[10.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
            >
              <Send className="h-3 w-3" />
              <span>{t("voiceSendNow")}</span>
            </button>
          )}
          {(voiceState.phase === "speaking" || voiceState.phase === "thinking") && (
            <button
              type="button"
              onClick={handleBargeIn}
              title={t("liveVoiceBargeIn")}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-warning)]/50 bg-[var(--status-warning)]/15 px-2 py-1 text-[10.5px] font-medium text-[var(--status-warning)] hover:bg-[var(--status-warning)]/25"
            >
              <Hand className="h-3 w-3" />
              <span>{t("liveVoiceBargeIn")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleMute}
            title={voiceState.phase === "muted" ? t("liveVoiceUnmute") : t("liveVoiceMute")}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {voiceState.phase === "muted" ? (
              <MicOff className="h-3.5 w-3.5 text-[var(--status-error)]" />
            ) : (
              <Mic className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={handleHangup}
            title={t("liveVoiceHangup")}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--status-error)] text-white hover:opacity-90"
          >
            <PhoneOff className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Live Transcript / Volume / Reply Preview */}
      <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] text-[var(--text-secondary)]">
        {transcribing ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-warning)]" />
        ) : voiceState.phase === "listening" ? (
          <div className="flex h-3.5 shrink-0 items-end gap-0.5" aria-hidden="true">
            {[
              { id: "lv-1", mult: 0.5 },
              { id: "lv-2", mult: 1 },
              { id: "lv-3", mult: 0.7 },
            ].map((bar) => (
              <span
                key={bar.id}
                style={{ height: `${Math.max(20, Math.round(micLevel * bar.mult * 100))}%` }}
                className="w-0.5 rounded-full bg-[var(--status-running)] transition-all duration-75"
              />
            ))}
          </div>
        ) : null}

        <div className="line-clamp-2 min-w-0 flex-1">
          {statusNote ? (
            <span className="text-[var(--text-primary)]">{statusNote}</span>
          ) : voiceState.phase === "speaking" && voiceState.lastAssistantReply ? (
            <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
              <Volume2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
              <span className="line-clamp-2">{voiceState.lastAssistantReply}</span>
            </span>
          ) : voiceState.lastUserTranscript ? (
            <span>{voiceState.lastUserTranscript}</span>
          ) : (
            <span className="text-[var(--text-muted)]">{t("liveVoiceAutoHint")}</span>
          )}
        </div>
      </div>
    </div>
  );
}
