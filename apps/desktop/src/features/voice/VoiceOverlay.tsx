import { Check, Loader2, Mic, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DictationStatus } from "../../lib/voiceState.ts";
import { useAppStore } from "../../stores/appStore.ts";

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((ev: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

interface SpeechRecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

function getSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  const w = window as unknown as Record<string, unknown>;
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as new () => BrowserSpeechRecognition) : null;
}

export function VoiceOverlay({
  onInsert,
  onClose,
}: {
  onInsert: (text: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const voiceCfg = useAppStore((s) => s.config.voice);
  const showToast = useAppStore((s) => s.showToast);

  const [status, setStatus] = useState<DictationStatus>("listening");
  const [finalText, setFinalText] = useState("");
  const [interimText, setInterimText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [level, setLevel] = useState(0.2);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const mountedRef = useRef(true);

  const cleanupMedia = useCallback(() => {
    try {
      recognitionRef.current?.abort();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const pulse = window.setInterval(() => {
      setLevel((prev) => (prev > 0.7 ? 0.25 : prev + 0.18));
    }, 180);

    const SpeechCtor = voiceCfg.sttProvider === "browser" ? getSpeechRecognitionCtor() : null;

    if (SpeechCtor) {
      try {
        const rec = new SpeechCtor();
        rec.lang = voiceCfg.language || "zh-CN";
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (ev) => {
          if (!mountedRef.current) return;
          let finals = "";
          let interims = "";
          for (let i = 0; i < ev.results.length; i++) {
            const item = ev.results[i];
            const transcript = item?.[0]?.transcript ?? "";
            if (item?.isFinal) finals += transcript;
            else interims += transcript;
          }
          setFinalText(finals.trim());
          setInterimText(interims.trim());
        };
        rec.onerror = (ev) => {
          if (!mountedRef.current) return;
          if (ev.error === "aborted") return;
          setErrorMsg(ev.error ?? "Speech recognition error");
          setStatus("error");
        };
        rec.onend = () => {
          // Wait for user to confirm/insert or stop
        };
        recognitionRef.current = rec;
        rec.start();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setStatus("error");
      }
    } else {
      // Fallback / Custom Whisper STT via MediaRecorder
      if (voiceCfg.sttProvider === "browser") {
        showToast(t("voiceUnsupported"), "info");
      }
      void navigator.mediaDevices
        ?.getUserMedia({ audio: true })
        .then((stream) => {
          if (!mountedRef.current) {
            for (const track of stream.getTracks()) track.stop();
            return;
          }
          streamRef.current = stream;
          const recorder = new MediaRecorder(stream);
          chunksRef.current = [];
          recorder.ondataavailable = (ev) => {
            if (ev.data.size > 0) chunksRef.current.push(ev.data);
          };
          recorderRef.current = recorder;
          recorder.start();
        })
        .catch((err) => {
          if (!mountedRef.current) return;
          setErrorMsg(err instanceof Error ? err.message : String(err));
          setStatus("error");
        });
    }

    return () => {
      mountedRef.current = false;
      window.clearInterval(pulse);
      cleanupMedia();
    };
  }, [voiceCfg.language, voiceCfg.sttProvider, showToast, t, cleanupMedia]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        cleanupMedia();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [cleanupMedia, onClose]);

  const handleFinish = async () => {
    if (recognitionRef.current) {
      const combined = `${finalText} ${interimText}`.trim();
      cleanupMedia();
      if (combined) {
        onInsert(combined);
        showToast(t("voiceInsertDone"), "success");
      }
      onClose();
      return;
    }

    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      setStatus("transcribing");
      const blob = await new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }));
        };
        recorder.stop();
      });
      cleanupMedia();
      try {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const str = typeof reader.result === "string" ? reader.result : "";
            const idx = str.indexOf(",");
            resolve(idx >= 0 ? str.slice(idx + 1) : "");
          };
          reader.onerror = () => reject(new Error("Failed to read recorded audio"));
          reader.readAsDataURL(blob);
        });
        const res = await window.agyDesktop.voice.transcribe({
          audioBase64: base64,
          mimeType: blob.type || "audio/webm",
          language: voiceCfg.language,
        });
        if (res.text) {
          onInsert(res.text);
          showToast(t("voiceInsertDone"), "success");
        }
        onClose();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setStatus("error");
      }
      return;
    }

    onClose();
  };

  const previewText = `${finalText} ${interimText}`.trim();

  return (
    <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-[var(--status-running)]/50 bg-[var(--ds-tile)] px-3 py-2 text-xs">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--status-running)]/15 text-[var(--status-running)]">
          {status === "transcribing" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Mic className="h-3.5 w-3.5" />
          )}
        </span>

        {/* Animated Sound Level Bars */}
        {status === "listening" && (
          <div className="flex h-4 shrink-0 items-end gap-0.5" aria-hidden="true">
            {[
              { id: "bar-1", mult: 0.5 },
              { id: "bar-2", mult: 1 },
              { id: "bar-3", mult: 0.7 },
              { id: "bar-4", mult: 0.9 },
              { id: "bar-5", mult: 0.4 },
            ].map((bar) => (
              <span
                key={bar.id}
                style={{ height: `${Math.max(25, Math.round(level * bar.mult * 100))}%` }}
                className="w-0.5 rounded-full bg-[var(--status-running)] transition-all duration-150"
              />
            ))}
          </div>
        )}

        <div className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
          {errorMsg ? (
            <span className="text-[var(--status-error)]">{errorMsg}</span>
          ) : status === "transcribing" ? (
            <span className="text-[var(--text-secondary)]">{t("voiceTranscribing")}</span>
          ) : previewText ? (
            <span>{previewText}</span>
          ) : (
            <span className="text-[var(--text-muted)]">{t("voiceListening")}</span>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={status === "transcribing"}
          onClick={() => void handleFinish()}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
        >
          {previewText ? <Check className="h-3 w-3" /> : <Square className="h-3 w-3" />}
          <span>{t("voiceMicStop")}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            cleanupMedia();
            onClose();
          }}
          title={t("cancel")}
          className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
