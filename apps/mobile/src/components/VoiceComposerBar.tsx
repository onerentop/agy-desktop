import { Check, Cloud, Loader2, Mic, Smartphone, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AudioCaptureSessionHandle,
  getMobileBridge,
  type SpeechRecognitionSessionHandle,
} from "../services/nativeBridge.ts";
import { MAX_VOICE_CAPTURE_MS } from "../services/voiceService.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import type { VoiceLanguageCode } from "../types/mobile.ts";

const LANGUAGE_CYCLE: VoiceLanguageCode[] = ["auto", "zh-CN", "en-US", "ja-JP"];

export function getVoiceLanguageShortLabel(lang: VoiceLanguageCode): string {
  switch (lang) {
    case "zh-CN":
      return "中文";
    case "en-US":
      return "EN";
    case "ja-JP":
      return "日本語";
    default:
      return "自动";
  }
}

function formatDurationClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export type VoiceDictationPhase = "idle" | "recording" | "transcribing";

export interface UseVoiceDictationOptions {
  disabled?: boolean;
  onTranscriptReady: (text: string) => void;
}

export interface VoiceDictationController {
  phase: VoiceDictationPhase;
  activeEngine: "desktop" | "device";
  language: VoiceLanguageCode;
  level: number;
  waveBars: number[];
  durationMs: number;
  partialText: string;
  error: string | null;
  canSwitchToDevice: boolean;
  start: (overrideEngine?: "desktop" | "device") => Promise<void>;
  finish: () => Promise<void>;
  cancel: () => Promise<void>;
  cycleLanguage: () => void;
  clearError: () => void;
}

const BAR_COUNT = 12;
const INITIAL_BARS = Array.from({ length: BAR_COUNT }, () => 0.14);

export function useVoiceDictation({
  disabled = false,
  onTranscriptReady,
}: UseVoiceDictationOptions): VoiceDictationController {
  const voiceEngine = useMobileStore((s) => s.voiceEngine);
  const voiceLanguage = useMobileStore((s) => s.voiceLanguage);
  const canDesktopTranscribe = useMobileStore((s) => Boolean(s.capabilities.voiceTranscribe));
  const connectionStatus = useMobileStore((s) => s.connectionStatus);
  const setVoiceLanguage = useMobileStore((s) => s.setVoiceLanguage);
  const transcribeVoice = useMobileStore((s) => s.transcribeVoice);

  const [phase, setPhase] = useState<VoiceDictationPhase>("idle");
  const [activeEngine, setActiveEngine] = useState<"desktop" | "device">(voiceEngine);
  const [level, setLevel] = useState(0);
  const [waveBars, setWaveBars] = useState<number[]>(INITIAL_BARS);
  const [durationMs, setDurationMs] = useState(0);
  const [partialText, setPartialText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const captureHandleRef = useRef<AudioCaptureSessionHandle | null>(null);
  const speechHandleRef = useRef<SpeechRecognitionSessionHandle | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const startingRef = useRef(false);
  const finishingRef = useRef(false);
  const mountedRef = useRef(true);
  const onTranscriptReadyRef = useRef(onTranscriptReady);
  onTranscriptReadyRef.current = onTranscriptReady;

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const resetVisuals = useCallback(() => {
    stopTimer();
    startingRef.current = false;
    finishingRef.current = false;
    if (!mountedRef.current) return;
    setPhase("idle");
    setLevel(0);
    setWaveBars(INITIAL_BARS);
    setDurationMs(0);
    setPartialText("");
  }, [stopTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      startingRef.current = false;
      stopTimer();
      void captureHandleRef.current?.stop(true).catch(() => {});
      void speechHandleRef.current?.stop(true).catch(() => {});
      captureHandleRef.current = null;
      speechHandleRef.current = null;
    };
  }, [stopTimer]);

  const finishDesktopCapture = useCallback(async () => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    stopTimer();
    const handle = captureHandleRef.current;
    captureHandleRef.current = null;
    if (!handle) {
      resetVisuals();
      return;
    }

    const bridge = getMobileBridge();
    void bridge.haptic({ style: "light" });
    setPhase("transcribing");

    try {
      const captured = await handle.stop(false);
      if (captured.cancelled || !captured.audioBase64) {
        resetVisuals();
        return;
      }
      if ((captured.durationMs ?? 0) < 350) {
        setError("说话时间太短，请再试一次");
        resetVisuals();
        return;
      }
      const res = await transcribeVoice({
        audioBase64: captured.audioBase64,
        mimeType: captured.mimeType ?? "audio/wav",
        language: voiceLanguage,
      });
      const text = (res.text ?? "").trim();
      if (!text) {
        setError("未识别到有效语音内容，请靠近麦克风重试");
        resetVisuals();
        return;
      }
      void bridge.haptic({ style: "success" });
      onTranscriptReadyRef.current(text);
      setError(null);
      resetVisuals();
    } catch (err) {
      void bridge.haptic({ style: "error" });
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg || "桌面端语音转写失败");
      resetVisuals();
    }
  }, [resetVisuals, stopTimer, transcribeVoice, voiceLanguage]);

  const finish = useCallback(async () => {
    if (phase !== "recording") return;
    if (captureHandleRef.current) {
      await finishDesktopCapture();
      return;
    }
    if (speechHandleRef.current) {
      if (finishingRef.current) return;
      finishingRef.current = true;
      stopTimer();
      const handle = speechHandleRef.current;
      speechHandleRef.current = null;
      const bridge = getMobileBridge();
      try {
        const text = (await handle.stop(false)).trim();
        const finalCandidate = text || partialText.trim();
        if (finalCandidate) {
          void bridge.haptic({ style: "success" });
          onTranscriptReadyRef.current(finalCandidate);
          setError(null);
        }
      } finally {
        resetVisuals();
      }
    }
  }, [finishDesktopCapture, partialText, phase, resetVisuals, stopTimer]);

  const cancel = useCallback(async () => {
    stopTimer();
    const cap = captureHandleRef.current;
    const sp = speechHandleRef.current;
    captureHandleRef.current = null;
    speechHandleRef.current = null;
    try {
      await cap?.stop(true);
      await sp?.stop(true);
    } catch {
      // ignore
    }
    resetVisuals();
  }, [resetVisuals, stopTimer]);

  const start = useCallback(
    async (overrideEngine?: "desktop" | "device") => {
      if (disabled || phase !== "idle" || startingRef.current) return;
      startingRef.current = true;
      setError(null);
      const bridge = getMobileBridge();
      const requestedEngine = overrideEngine ?? voiceEngine;
      const desktopReady = canDesktopTranscribe && connectionStatus === "live";
      const chosenEngine: "desktop" | "device" =
        requestedEngine === "desktop" && desktopReady ? "desktop" : "device";

      setActiveEngine(chosenEngine);
      setPartialText("");
      setDurationMs(0);
      setWaveBars(INITIAL_BARS);
      startedAtRef.current = Date.now();
      finishingRef.current = false;

      if (chosenEngine === "desktop") {
        if (!bridge.startAudioCapture) {
          startingRef.current = false;
          setError("当前运行环境不支持音频录制");
          return;
        }
        try {
          void bridge.haptic({ style: "light" });
          const handle = await bridge.startAudioCapture({
            maxDurationMs: MAX_VOICE_CAPTURE_MS,
            onLevel: (lvl, elapsed) => {
              if (!mountedRef.current) return;
              setLevel(lvl);
              setDurationMs(elapsed);
              setWaveBars((prev) => {
                const clamped = Math.max(0.12, Math.min(1, lvl));
                return [...prev.slice(1), clamped];
              });
            },
            onAutoStop: () => {
              void finishDesktopCapture();
            },
          });
          if (!mountedRef.current) {
            void handle.stop(true).catch(() => {});
            startingRef.current = false;
            return;
          }
          captureHandleRef.current = handle;
          startingRef.current = false;
          setPhase("recording");
          stopTimer();
          timerRef.current = window.setInterval(() => {
            setDurationMs(Date.now() - startedAtRef.current);
          }, 200);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (mountedRef.current) setError(msg || "无法启动麦克风录音");
          resetVisuals();
        }
        return;
      }

      // On-device real-time speech recognition
      if (!bridge.startSpeechRecognition) {
        startingRef.current = false;
        setError("当前环境不支持本机实时语音识别，请连接桌面端后使用高精度引擎");
        return;
      }
      try {
        void bridge.haptic({ style: "light" });
        const handle = await bridge.startSpeechRecognition({
          language: voiceLanguage,
          onPartial: (text) => {
            if (!mountedRef.current) return;
            setPartialText(text);
            setWaveBars((prev) => [...prev.slice(1), 0.35 + Math.random() * 0.55]);
          },
          onResult: (text) => {
            speechHandleRef.current = null;
            const trimmed = text.trim();
            if (trimmed && mountedRef.current) {
              void bridge.haptic({ style: "success" });
              onTranscriptReadyRef.current(trimmed);
            }
            resetVisuals();
          },
          onError: (message) => {
            speechHandleRef.current = null;
            void bridge.haptic({ style: "error" });
            if (mountedRef.current) setError(message || "本机语音识别失败");
            resetVisuals();
          },
        });
        if (!mountedRef.current) {
          void handle.stop(true).catch(() => {});
          startingRef.current = false;
          return;
        }
        speechHandleRef.current = handle;
        startingRef.current = false;
        setPhase("recording");
        stopTimer();
        timerRef.current = window.setInterval(() => {
          setDurationMs(Date.now() - startedAtRef.current);
          setWaveBars((prev) => [...prev.slice(1), 0.16 + Math.random() * 0.24]);
        }, 220);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (mountedRef.current) setError(msg || "无法启动本机语音识别");
        resetVisuals();
      }
    },
    [
      canDesktopTranscribe,
      connectionStatus,
      disabled,
      finishDesktopCapture,
      phase,
      resetVisuals,
      stopTimer,
      voiceEngine,
      voiceLanguage,
    ],
  );

  const cycleLanguage = useCallback(() => {
    const idx = LANGUAGE_CYCLE.indexOf(voiceLanguage);
    const next = LANGUAGE_CYCLE[(idx + 1) % LANGUAGE_CYCLE.length] ?? "auto";
    setVoiceLanguage(next);
  }, [setVoiceLanguage, voiceLanguage]);

  const canSwitchToDevice = voiceEngine === "desktop";

  return {
    phase,
    activeEngine,
    language: voiceLanguage,
    level,
    waveBars,
    durationMs,
    partialText,
    error,
    canSwitchToDevice,
    start,
    finish,
    cancel,
    cycleLanguage,
    clearError: () => {
      setError(null);
      if (canSwitchToDevice) {
        // leave engine unchanged on plain dismiss
      }
    },
  };
}

export function VoiceDictationTray({
  controller,
  onSwitchToDevice,
}: {
  controller: VoiceDictationController;
  onSwitchToDevice?: () => void;
}) {
  const { phase, activeEngine, language, waveBars, durationMs, partialText, error } = controller;

  if (phase === "idle" && !error) {
    return null;
  }

  return (
    <div className="mx-auto mb-2 w-full max-w-2xl">
      {phase === "recording" ? (
        <div
          role="status"
          aria-live="polite"
          className="porcelain-card animate-fade-in rounded-[18px] border border-[var(--border-accent)] bg-[var(--bg-surface)] px-3 py-2.5 shadow-[var(--shadow-card)]"
        >
          {partialText ? (
            <div
              role="status"
              aria-live="polite"
              className="mb-2 rounded-[10px] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[12.5px] leading-relaxed text-[var(--text-primary)]"
            >
              {partialText}
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-[var(--status-error)]" />
              <div className="flex h-6 items-end gap-[2.5px]" aria-hidden="true">
                {waveBars.map((bar, idx) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length decorative waveform; bars have no identity and are re-rendered by position
                    key={idx}
                    className="w-[3px] rounded-full bg-[var(--accent-brand)] transition-[height] duration-100"
                    style={{ height: `${Math.round(4 + bar * 18)}px` }}
                  />
                ))}
              </div>
              <span className="font-mono text-[11.5px] font-semibold tabular-nums text-[var(--text-primary)]">
                {formatDurationClock(durationMs)}
                {activeEngine === "desktop" ? (
                  <span className="text-[var(--text-muted)]"> / 00:35</span>
                ) : null}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-label="切换听写语言"
                onClick={controller.cycleLanguage}
                title="点击切换听写语言"
                className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-[10.5px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
              >
                {activeEngine === "desktop" ? (
                  <Cloud className="h-3 w-3 text-[var(--accent-brand)]" />
                ) : (
                  <Smartphone className="h-3 w-3 text-[var(--accent-brand)]" />
                )}
                <span>{getVoiceLanguageShortLabel(language)}</span>
              </button>

              <button
                type="button"
                aria-label="取消录音"
                onClick={() => void controller.cancel()}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)] transition enabled:active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                aria-label="完成并填入草稿"
                onClick={() => void controller.finish()}
                className="btn-cobalt inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition enabled:active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
              >
                <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                <span>填入</span>
              </button>
            </div>
          </div>

          <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
            <span>
              {activeEngine === "desktop"
                ? "桌面端高精度引擎 · 完成后填入草稿不自动发送"
                : "手机本机实时识别 · 完成后填入草稿不自动发送"}
            </span>
          </div>
        </div>
      ) : phase === "transcribing" ? (
        <div
          role="status"
          aria-live="polite"
          className="porcelain-card animate-fade-in flex items-center justify-between gap-2 rounded-[16px] border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-3.5 py-2 text-[12px] font-medium text-[var(--accent-brand-text)]"
        >
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>正在通过桌面端高精度引擎转写语音…</span>
          </span>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="animate-fade-in flex items-center justify-between gap-2 rounded-[14px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-[11.5px] text-[var(--status-error-fg)]"
        >
          <span className="min-w-0 flex-1 leading-snug">{error}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            {onSwitchToDevice && controller.canSwitchToDevice ? (
              <button
                type="button"
                onClick={onSwitchToDevice}
                className="rounded-full border border-[var(--status-error-border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-primary)] transition enabled:active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
              >
                切本机识别
              </button>
            ) : null}
            <button
              type="button"
              aria-label="关闭语音提示"
              onClick={controller.clearError}
              className="rounded-full p-0.5 opacity-75 transition hover:opacity-100 enabled:active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function VoiceMicButton({
  controller,
  disabled = false,
}: {
  controller: VoiceDictationController;
  disabled?: boolean;
}) {
  const isRecording = controller.phase === "recording";
  const isTranscribing = controller.phase === "transcribing";

  return (
    <button
      type="button"
      disabled={disabled || isTranscribing}
      aria-label={isRecording ? "完成语音听写" : "语音听写"}
      title={isRecording ? "完成语音听写" : "语音听写（填入草稿不自动发送）"}
      onClick={() => {
        if (isRecording) {
          void controller.finish();
        } else {
          void controller.start();
        }
      }}
      className={`inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full transition enabled:active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)] disabled:opacity-40 ${
        isRecording
          ? "border border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error)]"
          : isTranscribing
            ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent-brand)]"
      }`}
    >
      {isTranscribing ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : isRecording ? (
        <Square className="h-3 w-3 fill-current" />
      ) : (
        <Mic className="h-[17px] w-[17px]" />
      )}
      <span className="sr-only">{isRecording ? "完成语音听写" : "语音听写"}</span>
    </button>
  );
}
