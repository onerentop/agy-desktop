import { Hand, Mic, MicOff, PhoneOff, Radio, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  createInitialLiveVoiceState,
  stripMarkdownForSpeech,
  transitionLiveVoice,
} from "../../lib/voiceState.ts";
import { useAppStore } from "../../stores/appStore.ts";

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult:
    | ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
    | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

function getSpeechCtor(): (new () => BrowserSpeechRecognition) | null {
  const w = window as unknown as Record<string, unknown>;
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as new () => BrowserSpeechRecognition) : null;
}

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
  const [interim, setInterim] = useState("");
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const openRef = useRef(open);
  const phaseRef = useRef(voiceState.phase);
  const prevRunningRef = useRef(false);
  const lastSpokenBlockIdRef = useRef<string | null>(null);

  openRef.current = open;
  phaseRef.current = voiceState.phase;

  const isSessionRunning = activeSessionId ? runningSessions[activeSessionId] === true : false;

  const stopListening = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore
      }
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const startListening = useCallback(() => {
    stopListening();
    const Ctor = getSpeechCtor();
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = voiceCfg.language || "zh-CN";
      rec.continuous = false;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        let finalText = "";
        let interimText = "";
        for (let i = 0; i < ev.results.length; i++) {
          const item = ev.results[i];
          const text = item?.[0]?.transcript ?? "";
          if (item?.isFinal) finalText += text;
          else interimText += text;
        }
        setInterim(interimText.trim());
        if (finalText.trim() && activeSessionId) {
          const promptText = finalText.trim();
          setInterim("");
          setVoiceState((prev) =>
            transitionLiveVoice(prev, { type: "speech_final", text: promptText }),
          );
          void window.agyDesktop.agent
            .sendPrompt({ sessionId: activeSessionId, text: promptText })
            .catch((err) => {
              showToast(err instanceof Error ? err.message : String(err), "error");
              setVoiceState((prev) => transitionLiveVoice(prev, { type: "barge_in" }));
            });
        }
      };
      rec.onerror = () => {
        // Silent recovery on no-speech
      };
      rec.onend = () => {
        // Auto-resume listening after brief speech pauses while pill remains in listening phase
        if (recognitionRef.current === rec && openRef.current && phaseRef.current === "listening") {
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            if (openRef.current && phaseRef.current === "listening") {
              startListening();
            }
          }, 250);
        }
      };
      recognitionRef.current = rec;
      rec.start();
    } catch {
      // Non-fatal
    }
  }, [activeSessionId, showToast, stopListening, voiceCfg.language]);

  // Boot / teardown when pill opens or closes
  useEffect(() => {
    if (!open) {
      stopListening();
      stopSpeaking();
      setVoiceState(createInitialLiveVoiceState());
      setInterim("");
      return;
    }
    if (!activeSessionId) {
      showToast(t("liveVoiceNoSession"), "info");
      setLiveVoiceOpen(false);
      return;
    }
    setVoiceState(transitionLiveVoice(createInitialLiveVoiceState(), { type: "start" }));
    return () => {
      stopListening();
      stopSpeaking();
    };
  }, [open, activeSessionId, setLiveVoiceOpen, showToast, stopListening, stopSpeaking, t]);

  // Manage mic lifecycle according to voice phase
  useEffect(() => {
    if (!open) return;
    if (voiceState.phase === "listening") {
      startListening();
    } else {
      stopListening();
    }
  }, [open, voiceState.phase, startListening, stopListening]);

  // Detect turn completion in active session and speak assistant reply via TTS
  useEffect(() => {
    if (!open || !activeSessionId) return;
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = isSessionRunning;

    if (wasRunning && !isSessionRunning && voiceState.phase === "thinking") {
      let latestAssistant: { id: string; text: string } | null = null;
      for (let i = blocks.length - 1; i >= 0; i--) {
        const b = blocks[i];
        if (
          b &&
          b.role === "assistant" &&
          b.kind === "text" &&
          typeof b.payload.text === "string"
        ) {
          latestAssistant = { id: b.id, text: b.payload.text };
          break;
        }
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
    }
  }, [
    open,
    activeSessionId,
    isSessionRunning,
    blocks,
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

  const phaseLabel =
    voiceState.phase === "thinking"
      ? t("liveVoiceThinking")
      : voiceState.phase === "speaking"
        ? t("liveVoiceSpeaking")
        : voiceState.phase === "muted"
          ? t("liveVoiceMuted")
          : t("liveVoiceListening");

  const statusColor =
    voiceState.phase === "speaking"
      ? "bg-[var(--status-success)]"
      : voiceState.phase === "thinking"
        ? "bg-[var(--status-warning)]"
        : voiceState.phase === "muted"
          ? "bg-[var(--text-muted)]"
          : "bg-[var(--status-running)] animate-pulse";

  return (
    <div
      role="dialog"
      aria-label={t("liveVoiceTitle")}
      className="fixed right-5 bottom-5 z-50 flex w-80 flex-col gap-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-3 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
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

      {/* Live Transcript / Reply Preview */}
      <div className="line-clamp-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] text-[var(--text-secondary)]">
        {interim ? (
          <span className="text-[var(--text-primary)]">{interim}</span>
        ) : voiceState.phase === "speaking" && voiceState.lastAssistantReply ? (
          <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
            <Volume2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
            <span className="line-clamp-2">{voiceState.lastAssistantReply}</span>
          </span>
        ) : voiceState.lastUserTranscript ? (
          <span>{voiceState.lastUserTranscript}</span>
        ) : (
          <span className="text-[var(--text-muted)]">{t("voiceListening")}</span>
        )}
      </div>
    </div>
  );
}
