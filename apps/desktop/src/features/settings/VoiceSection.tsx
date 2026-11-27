import type { VoiceSttProvider } from "@agy-desktop/shared";
import { Check, ChevronDown, KeyRound, Mic, Trash2, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

const VOICE_LANGUAGES = [
  { code: "zh-CN", label: "中文 (zh-CN)" },
  { code: "en-US", label: "English (en-US)" },
  { code: "ja-JP", label: "日本語 (ja-JP)" },
  { code: "ko-KR", label: "한국어 (ko-KR)" },
];

const TTS_RATES = [0.75, 1.0, 1.25, 1.5];

export function VoiceSection() {
  const { t } = useTranslation();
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

  useEffect(() => {
    setEndpointDraft(voice.sttEndpoint);
    setModelDraft(voice.sttModel);
  }, [voice.sttEndpoint, voice.sttModel]);

  useEffect(() => {
    void window.agyDesktop.voice
      .getSecretState()
      .then((st) => setHasApiKey(st.hasApiKey))
      .catch(() => {});
  }, []);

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
    if (!voiceMenuOpen) return;
    const onMouseDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-voice-menu]")) return;
      setVoiceMenuOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setVoiceMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [voiceMenuOpen]);

  const patchVoice = async (patch: Partial<typeof voice>) => {
    await updateConfig({ voice: { ...voice, ...patch } });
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

  const handleTestVoice = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(t("voiceTestSampleText"));
    utter.lang = voice.language || "zh-CN";
    utter.rate = voice.ttsRate || 1.0;
    if (voice.ttsVoice) {
      const found = voices.find((v) => v.name === voice.ttsVoice);
      if (found) utter.voice = found;
    }
    window.speechSynthesis.speak(utter);
  };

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

      {/* Recognition Language Pills */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="text-xs font-medium text-[var(--text-primary)]">
          {t("voiceLanguageLabel")}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-2">
          {VOICE_LANGUAGES.map((lang) => (
            <button
              key={lang.code}
              type="button"
              onClick={() => void patchVoice({ language: lang.code })}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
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

      {/* STT Provider & Custom Whisper API */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="text-xs font-medium text-[var(--text-primary)]">
          {t("voiceProviderLabel")}
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          {(
            [
              ["browser", "voiceProviderBrowser"],
              ["custom", "voiceProviderCustom"],
            ] as Array<[VoiceSttProvider, string]>
          ).map(([provider, labelKey]) => (
            <button
              key={provider}
              type="button"
              onClick={() => void patchVoice({ sttProvider: provider })}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                voice.sttProvider === provider
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {t(labelKey)}
            </button>
          ))}
        </div>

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
              className="flex w-full items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              <span className="truncate">{voice.ttsVoice || t("voiceTtsVoiceDefault")}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </button>
            {voiceMenuOpen && (
              <div
                role="menu"
                className="absolute top-full left-0 z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setVoiceMenuOpen(false);
                    void patchVoice({ ttsVoice: "" });
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span>{t("voiceTtsVoiceDefault")}</span>
                  {!voice.ttsVoice && (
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
              <Volume2 className="h-3.5 w-3.5" />
              <span>{t("voiceTestTtsBtn")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
