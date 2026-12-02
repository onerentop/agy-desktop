import {
  DEFAULT_NEURAL_TTS_VOICE_ID,
  findPresetNeuralTtsVoice,
  PRESET_NEURAL_TTS_VOICES,
  SYSTEM_DEFAULT_TTS_VOICE_ID,
  type VoiceLocalModelState,
  type VoiceSttProvider,
} from "@agy-desktop/shared";
import {
  Check,
  ChevronDown,
  Cpu,
  Download,
  KeyRound,
  Loader2,
  Mic,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { type AudioInputOption, listAudioInputDevices } from "../../lib/audioWav.ts";
import { useAppStore } from "../../stores/appStore.ts";
import {
  getVoiceSampleText,
  shouldUseNeuralTtsVoice,
  speakDesktopTts,
  stopDesktopTts,
} from "../voice/ttsPlayer.ts";

const VOICE_LANGUAGES = [
  { code: "zh-CN", label: "中文 (zh-CN)" },
  { code: "en-US", label: "English (en-US)" },
  { code: "ja-JP", label: "日本語 (ja-JP)" },
  { code: "ko-KR", label: "한국어 (ko-KR)" },
];

const TTS_RATES = [0.75, 1.0, 1.25, 1.5];

function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  return `${Math.round(bytes / 1_000_000)} MB`;
}

export function VoiceSection() {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.language || "zh-CN").toLowerCase().startsWith("zh");
  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const voice = config.voice;

  const [endpointDraft, setEndpointDraft] = useState(voice.sttEndpoint);
  const [modelDraft, setModelDraft] = useState(voice.sttModel);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [ttsTestState, setTtsTestState] = useState<"idle" | "loading" | "playing">("idle");
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const [localModels, setLocalModels] = useState<VoiceLocalModelState[]>([]);
  const [audioInputs, setAudioInputs] = useState<AudioInputOption[]>([]);
  const [micMenuOpen, setMicMenuOpen] = useState(false);

  useEffect(() => {
    return () => {
      stopDesktopTts();
    };
  }, []);

  useEffect(() => {
    setEndpointDraft(voice.sttEndpoint);
    setModelDraft(voice.sttModel);
  }, [voice.sttEndpoint, voice.sttModel]);

  const refreshLocalModels = useCallback(async () => {
    try {
      const list = await window.agyDesktop.voice.listModels();
      setLocalModels(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void window.agyDesktop.voice
      .getSecretState()
      .then((st) => setHasApiKey(st.hasApiKey))
      .catch(() => {});
    void refreshLocalModels();
    void listAudioInputDevices()
      .then((devs) => setAudioInputs(devs))
      .catch(() => {});

    const unsub = window.agyDesktop.voice.onModelProgress((ev) => {
      setLocalModels((prev) =>
        prev.map((m) =>
          m.info.id === ev.modelId
            ? {
                ...m,
                status: ev.status,
                downloadProgress: ev.progress,
                downloadedBytes: ev.downloadedBytes,
                totalBytes: ev.totalBytes,
                error: ev.error,
              }
            : m,
        ),
      );
      if (ev.status === "downloaded") {
        void refreshLocalModels();
      }
    });
    return () => unsub();
  }, [refreshLocalModels]);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      if (list.length > 0) setVoices(list);
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", loadVoices);
    };
  }, []);

  useEffect(() => {
    if (!voiceMenuOpen && !micMenuOpen) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (voiceMenuOpen && !target?.closest("[data-voice-menu]")) setVoiceMenuOpen(false);
      if (micMenuOpen && !target?.closest("[data-mic-menu]")) setMicMenuOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setVoiceMenuOpen(false);
        setMicMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [voiceMenuOpen, micMenuOpen]);

  const patchVoice = async (patch: Partial<typeof voice>) => {
    await updateConfig({ voice: { ...voice, ...patch } });
  };

  const handleDownloadModel = async (modelId: string) => {
    try {
      const res = await window.agyDesktop.voice.downloadModel(modelId);
      if (res.status === "downloaded" || res.status === "loaded") {
        await patchVoice({ sttProvider: "local", localModelId: modelId });
        showToast(t("voiceModelDownloadedToast", { name: res.info.name }), "success");
      }
      await refreshLocalModels();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
      await refreshLocalModels();
    }
  };

  const handleCancelDownload = async (modelId: string) => {
    await window.agyDesktop.voice.cancelDownload(modelId).catch(() => {});
    await refreshLocalModels();
  };

  const handleDeleteModel = async (modelId: string) => {
    const next = await window.agyDesktop.voice.deleteModel(modelId);
    setLocalModels(next);
    showToast(t("voiceModelDeletedToast"), "info");
  };

  const handleSaveCustomEndpoint = async () => {
    await patchVoice({
      sttEndpoint: endpointDraft.trim(),
      sttModel: modelDraft.trim() || "whisper-1",
    });
    showToast(t("voiceSavedToast"), "success");
  };

  const handleSaveApiKey = async () => {
    if (!apiKeyDraft.trim()) return;
    const st = await window.agyDesktop.voice.saveApiKey(apiKeyDraft.trim());
    setHasApiKey(st.hasApiKey);
    setApiKeyDraft("");
    showToast(t("voiceSavedToast"), "success");
  };

  const handleClearApiKey = async () => {
    const st = await window.agyDesktop.voice.clearApiKey();
    setHasApiKey(st.hasApiKey);
    showToast(t("voiceSavedToast"), "info");
  };

  const playSampleForVoice = (targetVoiceId: string) => {
    setTtsTestState("loading");
    setPreviewingVoiceId(targetVoiceId || DEFAULT_NEURAL_TTS_VOICE_ID);
    const sampleText = getVoiceSampleText(
      targetVoiceId,
      "你好，这是 AGY Desktop 实时语音引擎的试听测试。",
      "Hello! This is a neural voice preview from AGY Desktop.",
    );
    let fallbackNotified = false;
    void speakDesktopTts({
      text: sampleText,
      voice: targetVoiceId,
      rate: voice.ttsRate || 1.0,
      language: voice.language || "zh-CN",
      onStart: () => {
        setTtsTestState("playing");
      },
      onEnd: () => {
        setTtsTestState("idle");
        setPreviewingVoiceId(null);
      },
      onFallback: () => {
        if (!fallbackNotified) {
          fallbackNotified = true;
          showToast(t("voiceTestTtsFallbackToast"), "info");
        }
      },
    });
  };

  const handleTestVoice = () => {
    if (ttsTestState !== "idle") {
      stopDesktopTts();
      setTtsTestState("idle");
      setPreviewingVoiceId(null);
      return;
    }
    playSampleForVoice(voice.ttsVoice);
  };

  const selectedPresetVoice =
    findPresetNeuralTtsVoice(voice.ttsVoice) ??
    (!voice.ttsVoice ? findPresetNeuralTtsVoice(DEFAULT_NEURAL_TTS_VOICE_ID) : null);
  const selectedVoiceIsNeural = shouldUseNeuralTtsVoice(voice.ttsVoice);
  const selectedVoiceDisplay = selectedPresetVoice
    ? isZh
      ? selectedPresetVoice.labelZh
      : selectedPresetVoice.labelEn
    : voice.ttsVoice === SYSTEM_DEFAULT_TTS_VOICE_ID
      ? t("voiceTtsSystemDefault")
      : voice.ttsVoice || t("voiceTtsVoiceDefault");

  const activeMicName =
    audioInputs.find((d) => d.deviceId === voice.inputDeviceId)?.label ||
    t("voiceMicSystemDefault");

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Mic className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("voiceTitle")}</span>
        </div>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">{t("voiceSubtitle")}</p>
      </div>

      {/* Master Toggle */}
      <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {t("voiceEnabledLabel")}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {t("voiceEnabledDesc")}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={voice.enabled}
          onClick={() => void patchVoice({ enabled: !voice.enabled })}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
            voice.enabled ? "bg-[var(--status-success)]" : "bg-[var(--border-strong)]"
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
              voice.enabled ? "translate-x-4" : "translate-x-0"
            }`}
          />
        </button>
      </div>

      {/* Language + Input Microphone Device */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {t("voiceLanguageLabel")}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {VOICE_LANGUAGES.map((lang) => (
              <button
                key={lang.code}
                type="button"
                onClick={() => void patchVoice({ language: lang.code })}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  voice.language === lang.code
                    ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                }`}
              >
                {lang.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {t("voiceInputDeviceLabel")}
          </div>
          <div className="relative mt-2.5" data-mic-menu>
            <button
              type="button"
              onClick={() => setMicMenuOpen((v) => !v)}
              className="flex w-full items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              <span className="truncate">{activeMicName}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </button>
            {micMenuOpen && (
              <div
                role="menu"
                className="absolute top-full left-0 z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMicMenuOpen(false);
                    void patchVoice({ inputDeviceId: "" });
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span>{t("voiceMicSystemDefault")}</span>
                  {!voice.inputDeviceId && (
                    <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                  )}
                </button>
                {audioInputs.map((dev) => (
                  <button
                    key={dev.deviceId}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMicMenuOpen(false);
                      void patchVoice({ inputDeviceId: dev.deviceId });
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span className="truncate">{dev.label}</span>
                    {voice.inputDeviceId === dev.deviceId && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* STT Provider & PI-Desktop Local Offline Models / Custom Whisper API */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
          <Cpu className="h-3.5 w-3.5 text-[var(--status-running)]" />
          <span>{t("voiceProviderLabel")}</span>
        </div>

        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(
            [
              ["local", "voiceProviderLocal"],
              ["custom", "voiceProviderCustom"],
              ["browser", "voiceProviderBrowser"],
            ] as Array<[VoiceSttProvider, string]>
          ).map(([provider, labelKey]) => (
            <button
              key={provider}
              type="button"
              onClick={() => void patchVoice({ sttProvider: provider })}
              className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                voice.sttProvider === provider
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {t(labelKey)}
            </button>
          ))}
        </div>

        {/* PI-Desktop Identical Local GGUF Model Manager (transcribe-cpp) */}
        {voice.sttProvider === "local" && (
          <div className="mt-4 flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-3">
            <div className="text-[11px] text-[var(--text-secondary)]">
              {t("voiceLocalModelHint")}
            </div>

            {localModels.map((item) => {
              const isDownloaded = item.status === "downloaded" || item.status === "loaded";
              const isDownloading = item.status === "downloading";
              const isLoading = item.status === "loading";
              const isSelected = voice.localModelId === item.info.id;
              const pct = Math.round((item.downloadProgress ?? 0) * 100);

              return (
                <div
                  key={item.info.id}
                  className={`flex flex-col gap-2 rounded-lg border px-3 py-2.5 transition-colors ${
                    isSelected && isDownloaded
                      ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      disabled={!isDownloaded}
                      onClick={() => void patchVoice({ localModelId: item.info.id })}
                      className="min-w-0 flex-1 text-left disabled:cursor-default"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-[var(--text-primary)]">
                          {item.info.name}
                        </span>
                        <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                          {formatBytes(item.info.sizeBytes)}
                        </span>
                        {item.info.recommended && (
                          <span className="rounded bg-[var(--status-running)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-running)]">
                            {t("recommended")}
                          </span>
                        )}
                        {item.status === "loaded" && (
                          <span className="rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] text-[var(--status-success)]">
                            {t("voiceModelLoaded")}
                          </span>
                        )}
                        {item.status === "downloaded" && (
                          <span className="rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] text-[var(--status-success)]">
                            {t("voiceModelReady")}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        {item.info.description}
                      </p>
                      {item.error && (
                        <p className="mt-0.5 text-[11px] text-[var(--status-error)]">
                          {item.error}
                        </p>
                      )}
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {isDownloading ? (
                        <button
                          type="button"
                          onClick={() => void handleCancelDownload(item.info.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <X className="h-3 w-3" />
                          <span>{t("cancel")}</span>
                        </button>
                      ) : isLoading ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <span>{t("voiceModelLoading")}</span>
                        </span>
                      ) : isDownloaded ? (
                        <>
                          {!isSelected && (
                            <button
                              type="button"
                              onClick={() => void patchVoice({ localModelId: item.info.id })}
                              className="rounded-md border border-[var(--border-strong)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            >
                              {t("voiceModelUseBtn")}
                            </button>
                          )}
                          {isSelected && (
                            <span className="inline-flex items-center gap-1 px-1.5 text-[11px] font-medium text-[var(--status-success)]">
                              <Check className="h-3.5 w-3.5" />
                              <span>{t("voiceModelActive")}</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteModel(item.info.id)}
                            title={t("delete")}
                            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleDownloadModel(item.info.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
                        >
                          <Download className="h-3 w-3" />
                          <span>{t("voiceModelDownloadBtn")}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {isDownloading && (
                    <div className="flex flex-col gap-1">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--ds-tile)]">
                        <div
                          className="h-full rounded-full bg-[var(--status-running)] transition-all duration-150"
                          style={{ width: `${Math.max(2, pct)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between font-mono text-[10px] text-[var(--text-muted)]">
                        <span>{pct}%</span>
                        <span>
                          {formatBytes(item.downloadedBytes ?? 0)} /{" "}
                          {formatBytes(item.totalBytes ?? item.info.sizeBytes)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {voice.sttProvider === "custom" && (
          <div className="mt-4 flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("voiceEndpointLabel")}</span>
              <input
                type="url"
                value={endpointDraft}
                onChange={(e) => setEndpointDraft(e.target.value)}
                placeholder={t("voiceEndpointPlaceholder")}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
            <div className="flex items-end gap-2">
              <label className="flex flex-1 flex-col gap-1 text-xs">
                <span className="text-[var(--text-secondary)]">{t("voiceModelLabel")}</span>
                <input
                  type="text"
                  value={modelDraft}
                  onChange={(e) => setModelDraft(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
              </label>
              <button
                type="button"
                onClick={() => void handleSaveCustomEndpoint()}
                className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
              >
                {t("save")}
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                  <KeyRound className="h-3.5 w-3.5" />
                  {t("voiceApiKeyLabel")}
                </span>
                {hasApiKey && (
                  <span className="rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10.5px] text-[var(--status-success)]">
                    {t("voiceApiKeySaved")}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  placeholder={t("voiceApiKeyPlaceholder")}
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
                <button
                  type="button"
                  disabled={!apiKeyDraft.trim()}
                  onClick={() => void handleSaveApiKey()}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  {t("voiceSaveKeyBtn")}
                </button>
                {hasApiKey && (
                  <button
                    type="button"
                    onClick={() => void handleClearApiKey()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/40 px-2.5 py-1.5 text-xs text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{t("voiceClearKeyBtn")}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* TTS Settings (Custom Popover Picker — Zero native <select>) */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs font-medium text-[var(--text-primary)]">
              {t("voiceTtsEnabledLabel")}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              {t("voiceTtsEnabledDesc")}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={voice.ttsEnabled}
            onClick={() => void patchVoice({ ttsEnabled: !voice.ttsEnabled })}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
              voice.ttsEnabled ? "bg-[var(--status-success)]" : "bg-[var(--border-strong)]"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                voice.ttsEnabled ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3">
          {/* Custom Voice Picker Popover */}
          <div className="relative" data-voice-menu>
            <div className="mb-1 text-xs text-[var(--text-secondary)]">
              {t("voiceTtsVoiceLabel")}
            </div>
            <button
              type="button"
              onClick={() => setVoiceMenuOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              <span className="flex min-w-0 items-center gap-2 truncate">
                <span className="truncate">{selectedVoiceDisplay}</span>
                <span
                  className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                    selectedVoiceIsNeural
                      ? "bg-[var(--status-success-soft,rgba(16,185,129,0.12))] text-[var(--status-success)]"
                      : "bg-[var(--bg-active)] text-[var(--text-muted)]"
                  }`}
                >
                  {selectedVoiceIsNeural ? t("voiceTtsBadgeNeural") : t("voiceTtsBadgeOffline")}
                </span>
              </span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </button>
            {voiceMenuOpen && (
              <div
                role="menu"
                className="absolute top-full left-0 z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1.5 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                {/* Group 1: Preset Neural Voices */}
                <div className="flex items-center gap-1.5 px-2 py-1 text-[10.5px] font-semibold text-[var(--text-muted)]">
                  <Sparkles className="h-3 w-3 text-[var(--status-success)]" />
                  <span>{t("voiceTtsGroupNeural")}</span>
                </div>
                {PRESET_NEURAL_TTS_VOICES.map((preset) => {
                  const isSelected =
                    voice.ttsVoice === preset.id ||
                    (!voice.ttsVoice && preset.id === DEFAULT_NEURAL_TTS_VOICE_ID);
                  const isPreviewing = previewingVoiceId === preset.id && ttsTestState !== "idle";
                  return (
                    <div
                      key={preset.id}
                      role="menuitem"
                      tabIndex={0}
                      onClick={() => {
                        setVoiceMenuOpen(false);
                        void patchVoice({ ttsVoice: preset.id });
                      }}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter" || ev.key === " ") {
                          ev.preventDefault();
                          setVoiceMenuOpen(false);
                          void patchVoice({ ttsVoice: preset.id });
                        }
                      }}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium">
                            {isZh ? preset.labelZh : preset.labelEn}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] leading-none ${
                              preset.recommended
                                ? "bg-[var(--status-success-soft,rgba(16,185,129,0.14))] text-[var(--status-success)]"
                                : "bg-[var(--bg-active)] text-[var(--text-muted)]"
                            }`}
                          >
                            {isZh ? preset.tagZh : preset.tagEn}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[10.5px] text-[var(--text-muted)]">
                          {isZh ? preset.descZh : preset.descEn}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          title={t("voiceTestTtsBtn")}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            if (isPreviewing) {
                              stopDesktopTts();
                              setTtsTestState("idle");
                              setPreviewingVoiceId(null);
                            } else {
                              playSampleForVoice(preset.id);
                            }
                          }}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        >
                          {isPreviewing && ttsTestState === "loading" ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : isPreviewing ? (
                            <Square className="h-2.5 w-2.5 fill-current" />
                          ) : (
                            <Volume2 className="h-3 w-3" />
                          )}
                        </button>
                        {isSelected ? (
                          <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                        ) : (
                          <span className="h-3.5 w-3.5" />
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Group 2: System Local Voices (Offline) */}
                <div className="mt-1.5 border-t border-[var(--border-subtle)] px-2 pt-2 pb-1 text-[10.5px] font-semibold text-[var(--text-muted)]">
                  {t("voiceTtsGroupSystem")}
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setVoiceMenuOpen(false);
                    void patchVoice({ ttsVoice: SYSTEM_DEFAULT_TTS_VOICE_ID });
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span>{t("voiceTtsSystemDefault")}</span>
                  {voice.ttsVoice === SYSTEM_DEFAULT_TTS_VOICE_ID && (
                    <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                  )}
                </button>
                {voices.map((v) => (
                  <button
                    key={`${v.name}-${v.lang}`}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setVoiceMenuOpen(false);
                      void patchVoice({ ttsVoice: v.name });
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span className="truncate">
                      {v.name}{" "}
                      <span className="text-[10.5px] text-[var(--text-muted)]">({v.lang})</span>
                    </span>
                    {voice.ttsVoice === v.name && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Speech Rate Presets & Test Voice */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="mb-1 text-xs text-[var(--text-secondary)]">
                {t("voiceTtsRateLabel", { rate: voice.ttsRate.toFixed(2) })}
              </div>
              <div className="flex items-center gap-1.5">
                {TTS_RATES.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => void patchVoice({ ttsRate: rate })}
                    className={`rounded-md border px-2.5 py-1 text-xs font-mono ${
                      Math.abs(voice.ttsRate - rate) < 0.01
                        ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleTestVoice}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {ttsTestState === "loading" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : ttsTestState === "playing" ? (
                <Square className="h-3 w-3 fill-current" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
              <span>
                {ttsTestState === "loading"
                  ? t("voiceTestTtsLoading")
                  : ttsTestState === "playing"
                    ? t("voiceTestTtsStop")
                    : t("voiceTestTtsBtn")}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
