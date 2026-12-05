import { Check, ChevronDown, Loader2, Mic, RotateCcw, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type AudioInputOption, PcmMicRecorder } from "../../lib/audioWav.ts";
import type { DictationStatus } from "../../lib/voiceState.ts";
import { useAppStore } from "../../stores/appStore.ts";

function formatMicError(err: unknown, t: (key: string) => string): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return t("voiceMicDenied");
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return t("voiceMicNotFound");
  }
  return err instanceof Error ? err.message : String(err);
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
  const updateConfig = useAppStore((s) => s.updateConfig);
  const openSettings = useAppStore((s) => s.openSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [status, setStatus] = useState<DictationStatus>("listening");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsModelDownload, setNeedsModelDownload] = useState(false);
  const [level, setLevel] = useState(0.12);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micLabel, setMicLabel] = useState("");
  const [devices, setDevices] = useState<AudioInputOption[]>([]);
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);

  const recorderRef = useRef<PcmMicRecorder | null>(null);
  const clockTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const finishingRef = useRef(false);

  const cleanupMedia = useCallback(() => {
    if (clockTimerRef.current !== null) {
      window.clearInterval(clockTimerRef.current);
      clockTimerRef.current = null;
    }
    if (recorderRef.current) {
      recorderRef.current.dispose();
      recorderRef.current = null;
    }
  }, []);

  const startCapture = useCallback(
    (deviceId?: string) => {
      cleanupMedia();
      finishingRef.current = false;
      setStatus("listening");
      setErrorMsg(null);
      setNeedsModelDownload(false);
      setElapsedSec(0);
      setLevel(0.12);

      const startedAt = Date.now();
      clockTimerRef.current = window.setInterval(() => {
        if (mountedRef.current) {
          setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
        }
      }, 500);

      const recorder = new PcmMicRecorder();
      recorderRef.current = recorder;

      void recorder
        .start({
          deviceId,
          onLevel: (rms) => {
            if (!mountedRef.current) return;
            setLevel(Math.min(1, Math.max(0.12, rms * 6)));
          },
        })
        .then(({ deviceLabel, devices: foundDevices }) => {
          if (!mountedRef.current || recorderRef.current !== recorder) {
            recorder.dispose();
            return;
          }
          setMicLabel(deviceLabel);
          setDevices(foundDevices);
        })
        .catch((err) => {
          if (!mountedRef.current) return;
          setErrorMsg(formatMicError(err, t));
          setStatus("error");
        });
    },
    [cleanupMedia, t],
  );

  useEffect(() => {
    mountedRef.current = true;
    startCapture(voiceCfg.inputDeviceId);
    return () => {
      mountedRef.current = false;
      cleanupMedia();
    };
  }, [voiceCfg.inputDeviceId, startCapture, cleanupMedia]);

  useEffect(() => {
    if (!deviceMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-mic-picker]")) return;
      setDeviceMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [deviceMenuOpen]);

  const handleFinish = useCallback(async () => {
    if (finishingRef.current) return;
    const recorder = recorderRef.current;
    if (!recorder) {
      onClose();
      return;
    }

    finishingRef.current = true;
    setStatus("transcribing");
    setDeviceMenuOpen(false);

    try {
      const wav = recorder.stopAndEncode(16000);
      recorderRef.current = null;

      if (wav.durationSec < 0.15 || wav.peak < 0.003) {
        if (!mountedRef.current) return;
        finishingRef.current = false;
        setErrorMsg(t("voiceMicSilent", { device: micLabel || "Default" }));
        setStatus("error");
        return;
      }

      const res = await window.agyDesktop.voice.transcribe({
        audioBase64: wav.base64,
        mimeType: "audio/wav",
        language: voiceCfg.language,
      });
      if (!mountedRef.current) return;
      if (res.text.trim()) {
        onInsert(res.text.trim());
        showToast(t("voiceInsertDone"), "success");
        onClose();
      } else {
        finishingRef.current = false;
        setErrorMsg(t("voiceEmptyResult"));
        setStatus("error");
      }
    } catch (err) {
      if (!mountedRef.current) return;
      finishingRef.current = false;
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (rawMsg.includes("LOCAL_MODEL_NOT_DOWNLOADED")) {
        setNeedsModelDownload(true);
        setErrorMsg(t("voiceModelNotDownloadedError"));
      } else {
        setNeedsModelDownload(false);
        setErrorMsg(rawMsg);
      }
      setStatus("error");
    }
  }, [micLabel, onClose, onInsert, showToast, t, voiceCfg.language]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        cleanupMedia();
        onClose();
      } else if (ev.key === "Enter" && status === "listening") {
        // Do not hijack Enter when user is interacting inside a modal dialog or another input
        const target = ev.target as HTMLElement | null;
        if (target?.closest('[role="dialog"]')) return;
        const tag = target?.tagName;
        if (tag === "INPUT" || tag === "SELECT") return;
        ev.preventDefault();
        ev.stopPropagation();
        void handleFinish();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [cleanupMedia, handleFinish, onClose, status]);

  const handleSelectDevice = (deviceId: string) => {
    setDeviceMenuOpen(false);
    if (deviceId === voiceCfg.inputDeviceId) {
      startCapture(deviceId);
      return;
    }
    // Updating voiceCfg.inputDeviceId triggers the capture useEffect once without double-restarting
    void updateConfig({
      voice: {
        ...voiceCfg,
        inputDeviceId: deviceId,
      },
    });
  };

  const mm = Math.floor(elapsedSec / 60);
  const ss = String(elapsedSec % 60).padStart(2, "0");

  return (
    <div className="mb-2 flex items-center justify-between gap-2.5 rounded-xl border border-[var(--status-running)]/50 bg-[var(--ds-tile)] px-3 py-2 text-xs">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--status-running)]/15 text-[var(--status-running)]">
          {status === "transcribing" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Mic className="h-3.5 w-3.5" />
          )}
        </span>

        {/* Real-time PCM Microphone Level Bars */}
        {status === "listening" && (
          <div className="flex h-4 shrink-0 items-end gap-0.5" aria-hidden="true">
            {[
              { id: "bar-1", mult: 0.55 },
              { id: "bar-2", mult: 1 },
              { id: "bar-3", mult: 0.75 },
              { id: "bar-4", mult: 0.9 },
              { id: "bar-5", mult: 0.45 },
            ].map((bar) => (
              <span
                key={bar.id}
                style={{ height: `${Math.max(18, Math.round(level * bar.mult * 100))}%` }}
                className="w-0.5 rounded-full bg-[var(--status-running)] transition-all duration-75"
              />
            ))}
          </div>
        )}

        <div className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
          {errorMsg ? (
            <span className="text-[var(--status-error)]" title={errorMsg}>
              {errorMsg}
            </span>
          ) : status === "transcribing" ? (
            <span className="text-[var(--text-secondary)]">{t("voiceTranscribing")}</span>
          ) : (
            <span className="text-[var(--text-secondary)]">
              {t("voiceListening")}{" "}
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {mm}:{ss}
              </span>
            </span>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {/* Inline Microphone Device Switcher */}
        {devices.length > 0 && status !== "transcribing" && (
          <div className="relative" data-mic-picker>
            <button
              type="button"
              onClick={() => setDeviceMenuOpen((v) => !v)}
              title={micLabel || "Microphone"}
              className="inline-flex max-w-[160px] items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <span className="truncate">{micLabel || "Default"}</span>
              <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
            </button>

            {deviceMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 bottom-full z-50 mb-1.5 w-72 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                {devices.map((dev) => {
                  const selected =
                    (voiceCfg.inputDeviceId || devices[0]?.deviceId) === dev.deviceId;
                  return (
                    <button
                      key={dev.deviceId}
                      type="button"
                      role="menuitem"
                      onClick={() => handleSelectDevice(dev.deviceId)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <span className="truncate">{dev.label}</span>
                      {selected && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {status === "error" ? (
          needsModelDownload ? (
            <button
              type="button"
              onClick={() => {
                cleanupMedia();
                onClose();
                openSettings("voice");
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
            >
              <span>{t("voiceOpenModelSettings")}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => startCapture(voiceCfg.inputDeviceId)}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{t("retry")}</span>
            </button>
          )
        ) : (
          <button
            type="button"
            disabled={status === "transcribing"}
            onClick={() => void handleFinish()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            {status === "transcribing" ? (
              <Check className="h-3 w-3" />
            ) : (
              <Square className="h-3 w-3" />
            )}
            <span>{t("voiceMicStop")}</span>
          </button>
        )}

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
