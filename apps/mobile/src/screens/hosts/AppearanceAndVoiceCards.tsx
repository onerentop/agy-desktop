import {
  DEFAULT_NEURAL_TTS_VOICE_ID,
  findPresetNeuralTtsVoice,
  PRESET_NEURAL_TTS_VOICES,
  SYSTEM_DEFAULT_TTS_VOICE_ID,
} from "@agy-desktop/shared";
import {
  Check,
  ChevronDown,
  Cloud,
  Mic,
  Moon,
  Smartphone,
  Sparkles,
  Sun,
  Volume2,
} from "lucide-react";
import { useState } from "react";
import {
  getMobileVoiceSampleText,
  shouldUseDesktopNeuralVoice,
} from "../../services/voiceService.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import type { VoiceLanguageCode } from "../../types/mobile.ts";
import { useThemeStore } from "../../utils/theme.ts";

const PALETTE_PRESETS = [
  {
    id: "porcelain-air",
    name: "01 · 晨雾白瓷",
    sub: "纯净骨瓷",
    swatch: "linear-gradient(135deg, #fbfbfd 50%, #18181b 50%)",
  },
  {
    id: "linen-ecru",
    name: "02 · 亚麻羊皮",
    sub: "温润纸本",
    swatch: "linear-gradient(135deg, #f8f6f2 50%, #b85d3b 50%)",
  },
  {
    id: "celadon-sage",
    name: "03 · 汝窑青瓷",
    sub: "自然松石",
    swatch: "linear-gradient(135deg, #f6f8f7 50%, #2f7a62 50%)",
  },
  {
    id: "titanium-slate",
    name: "04 · 雾银钛灰",
    sub: "冷静金属",
    swatch: "linear-gradient(135deg, #eef0f4 50%, #4f5bd5 50%)",
  },
] as const;

const VOICE_LANGUAGES: ReadonlyArray<{ code: VoiceLanguageCode; label: string }> = [
  { code: "auto", label: "自动" },
  { code: "zh-CN", label: "中文" },
  { code: "en-US", label: "EN" },
  { code: "ja-JP", label: "日本語" },
];

export function AppearanceCard() {
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);
  const palette = useThemeStore((s) => s.palette);
  const setPalette = useThemeStore((s) => s.setPalette);

  return (
    <section className="porcelain-card flex flex-col gap-3 rounded-[16px] px-3.5 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-[var(--text-primary)]">外观主题</div>
          <div className="text-[11px] text-[var(--text-muted)]">微差极简表面 · 与桌面端同源</div>
        </div>
        <div className="grid shrink-0 grid-cols-2 gap-1 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
          <button
            type="button"
            onClick={() => setTheme("light")}
            className={`inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] ${
              theme === "light"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-card)]"
                : "text-[var(--text-muted)]"
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
            <span>浅色</span>
          </button>
          <button
            type="button"
            onClick={() => setTheme("dark")}
            className={`inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] ${
              theme === "dark"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-card)]"
                : "text-[var(--text-muted)]"
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
            <span>深色</span>
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {PALETTE_PRESETS.map((item) => {
          const active = palette === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setPalette(item.id)}
              className={`flex items-center gap-2.5 rounded-[11px] border px-2.5 py-2 text-left transition enabled:active:scale-[0.96] ${
                active
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
              }`}
            >
              <span
                className="h-4 w-4 shrink-0 rounded-full border border-[var(--border-strong)]"
                style={{ background: item.swatch }}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11.5px] font-semibold">{item.name}</span>
                <span className="block truncate text-[10px] text-[var(--text-muted)]">
                  {item.sub}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function VoiceSettingsCard() {
  const capabilities = useMobileStore((s) => s.capabilities);
  const voiceEngine = useMobileStore((s) => s.voiceEngine);
  const voiceLanguage = useMobileStore((s) => s.voiceLanguage);
  const voiceTtsRate = useMobileStore((s) => s.voiceTtsRate);
  const voiceTtsVoice = useMobileStore((s) => s.voiceTtsVoice);
  const speakingBlockId = useMobileStore((s) => s.speakingBlockId);
  const setVoiceEngine = useMobileStore((s) => s.setVoiceEngine);
  const setVoiceLanguage = useMobileStore((s) => s.setVoiceLanguage);
  const setVoiceTtsRate = useMobileStore((s) => s.setVoiceTtsRate);
  const setVoiceTtsVoice = useMobileStore((s) => s.setVoiceTtsVoice);
  const speakBlock = useMobileStore((s) => s.speakBlock);

  const [ttsPickerOpen, setTtsPickerOpen] = useState(false);

  return (
    <section className="porcelain-card flex flex-col gap-3 rounded-[16px] px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
            <Mic className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[var(--text-primary)]">
              语音听写与朗读
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              转写结果默认填入草稿不自动误发
            </div>
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            capabilities.voiceTranscribe
              ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
              : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
          }`}
        >
          {capabilities.voiceTranscribe ? "桌面引擎就绪" : "本机模式"}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
        <button
          type="button"
          onClick={() => setVoiceEngine("desktop")}
          className={`inline-flex h-8 items-center justify-center gap-1 rounded-[8px] px-2 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] ${
            voiceEngine === "desktop"
              ? "bg-[var(--bg-surface)] text-[var(--accent-brand)] shadow-[var(--shadow-card)]"
              : "text-[var(--text-muted)]"
          }`}
        >
          <Cloud className="h-3.5 w-3.5" />
          <span>桌面高精度</span>
        </button>
        <button
          type="button"
          onClick={() => setVoiceEngine("device")}
          className={`inline-flex h-8 items-center justify-center gap-1 rounded-[8px] px-2 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] ${
            voiceEngine === "device"
              ? "bg-[var(--bg-surface)] text-[var(--accent-brand)] shadow-[var(--shadow-card)]"
              : "text-[var(--text-muted)]"
          }`}
        >
          <Smartphone className="h-3.5 w-3.5" />
          <span>本机实时</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">听写语言</span>
        <div className="flex items-center gap-1">
          {VOICE_LANGUAGES.map((item) => (
            <button
              key={item.code}
              type="button"
              onClick={() => setVoiceLanguage(item.code)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition enabled:active:scale-[0.96] ${
                voiceLanguage === item.code
                  ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Neural TTS Voice Picker (Desktop 12 Presets + Local Offline Fallback) */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">朗读音色</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
              capabilities.voiceSynthesize && shouldUseDesktopNeuralVoice(voiceTtsVoice)
                ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
            }`}
          >
            {capabilities.voiceSynthesize && shouldUseDesktopNeuralVoice(voiceTtsVoice)
              ? "桌面神经音色"
              : shouldUseDesktopNeuralVoice(voiceTtsVoice)
                ? "待连接桌面（当前回退本机）"
                : "手机本机离线"}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setTtsPickerOpen((v) => !v)}
          className="flex h-9 w-full items-center justify-between gap-2 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[12px] text-[var(--text-primary)] transition enabled:active:scale-[0.96]"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            {shouldUseDesktopNeuralVoice(voiceTtsVoice) ? (
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
            ) : (
              <Smartphone className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            )}
            <span className="truncate font-medium">
              {voiceTtsVoice === SYSTEM_DEFAULT_TTS_VOICE_ID
                ? "手机本机音色（离线）"
                : (findPresetNeuralTtsVoice(voiceTtsVoice || DEFAULT_NEURAL_TTS_VOICE_ID)
                    ?.labelZh ?? "晓晓 · 温柔女声")}
            </span>
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
              ttsPickerOpen ? "rotate-180" : ""
            }`}
          />
        </button>

        {ttsPickerOpen ? (
          <div className="flex max-h-60 flex-col gap-1 overflow-y-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5">
            <div className="px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
              桌面预置神经网络音色（12 个 · 断网自动回退本机）
            </div>
            {PRESET_NEURAL_TTS_VOICES.map((preset) => {
              const selected =
                voiceTtsVoice === preset.id ||
                (!voiceTtsVoice && preset.id === DEFAULT_NEURAL_TTS_VOICE_ID);
              const previewKey = `__voice_preview__:${preset.id}`;
              const playingThis = speakingBlockId === previewKey;
              return (
                <div
                  key={preset.id}
                  className={`flex items-center justify-between gap-2 rounded-[9px] px-2.5 py-1.5 transition ${
                    selected ? "bg-[var(--accent-brand-soft)]" : "hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceTtsVoice(preset.id);
                      setTtsPickerOpen(false);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12px] font-semibold text-[var(--text-primary)]">
                        {preset.labelZh}
                      </span>
                      <span className="shrink-0 rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-muted)]">
                        {preset.tagZh}
                      </span>
                    </div>
                    <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                      {preset.descZh}
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      aria-label={`试听 ${preset.labelZh}`}
                      onClick={() =>
                        void speakBlock(
                          previewKey,
                          getMobileVoiceSampleText(preset.id, voiceLanguage),
                          preset.id,
                        )
                      }
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--accent-brand)] transition enabled:active:scale-[0.96]"
                    >
                      <Volume2 className={`h-3.5 w-3.5 ${playingThis ? "animate-pulse" : ""}`} />
                    </button>
                    {selected ? (
                      <Check className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                    ) : (
                      <span className="h-3.5 w-3.5" />
                    )}
                  </div>
                </div>
              );
            })}
            <div className="mt-1 border-t border-[var(--border-hairline)] pt-1">
              <button
                type="button"
                onClick={() => {
                  setVoiceTtsVoice(SYSTEM_DEFAULT_TTS_VOICE_ID);
                  setTtsPickerOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-[9px] px-2.5 py-2 text-left text-[12px] ${
                  voiceTtsVoice === SYSTEM_DEFAULT_TTS_VOICE_ID
                    ? "bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                    : "text-[var(--text-primary)]"
                }`}
              >
                <span>手机本机音色（强制离线）</span>
                {voiceTtsVoice === SYSTEM_DEFAULT_TTS_VOICE_ID ? (
                  <Check className="h-3.5 w-3.5" />
                ) : null}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">朗读语速</span>
        <div className="flex items-center gap-1">
          {[0.9, 1.05, 1.25, 1.4].map((rate) => (
            <button
              key={rate}
              type="button"
              onClick={() => setVoiceTtsRate(rate)}
              className={`rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-medium transition enabled:active:scale-[0.96] ${
                Math.abs(voiceTtsRate - rate) < 0.05
                  ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
              }`}
            >
              {rate}x
            </button>
          ))}
          <button
            type="button"
            onClick={() =>
              void speakBlock(
                "__voice_preview__",
                getMobileVoiceSampleText(voiceTtsVoice, voiceLanguage),
              )
            }
            className="ml-1 inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--text-primary)] transition enabled:active:scale-[0.96]"
          >
            <Volume2 className="h-3 w-3 text-[var(--accent-brand)]" />
            <span>{speakingBlockId === "__voice_preview__" ? "停止" : "试听"}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
