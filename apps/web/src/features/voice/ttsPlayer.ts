import {
  DEFAULT_NEURAL_TTS_VOICE_ID,
  findPresetNeuralTtsVoice,
  isPresetNeuralTtsVoiceId,
  SYSTEM_DEFAULT_TTS_VOICE_ID,
} from "@agy-desktop/shared";

export interface DesktopTtsSpeakOptions {
  text: string;
  voice?: string;
  rate?: number;
  language?: string;
  onStart?: () => void;
  onEnd?: () => void;
  onFallback?: (reason: string) => void;
}

let playbackSeq = 0;
let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;

function cleanupActiveAudio(): void {
  if (activeAudio) {
    try {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.pause();
      activeAudio.src = "";
    } catch {
      // ignore cleanup errors
    }
    activeAudio = null;
  }
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      // ignore revoke errors
    }
    activeAudioUrl = null;
  }
}

export function stopDesktopTts(): void {
  playbackSeq += 1;
  cleanupActiveAudio();
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore cancel errors
    }
  }
}

export function shouldUseNeuralTtsVoice(voiceId?: string | null): boolean {
  const trimmed = (voiceId ?? "").trim();
  if (!trimmed) return true; // Default empty config upgrades seamlessly to preset neural voice
  if (trimmed === SYSTEM_DEFAULT_TTS_VOICE_ID) return false;
  return isPresetNeuralTtsVoiceId(trimmed);
}

export function getVoiceSampleText(
  voiceId: string | null | undefined,
  fallbackZh: string,
  fallbackEn: string,
): string {
  const preset = findPresetNeuralTtsVoice(voiceId || DEFAULT_NEURAL_TTS_VOICE_ID);
  if (preset) {
    if (preset.locale.startsWith("en")) {
      return fallbackEn;
    }
    if (preset.locale === "zh-HK") {
      return "你好，呢個係 AGY Desktop 廣東話語音引擎嘅試聽測試，任務狀態同回覆都會清晰讀出。";
    }
    if (preset.shortName.includes("liaoning")) {
      return "哈喽啊，我是东北话音色晓北，以后有啥任务进度我都给你念叨得明明白白的！";
    }
    if (preset.shortName.includes("shaanxi")) {
      return "你好呀，我是陕西话音色晓妮，AGY Desktop 语音播报已经准备就绪啦。";
    }
    if (preset.locale === "zh-TW") {
      return "哈囉你好，這是 AGY Desktop 語音引擎的試聽測試，所有回覆都會自然流暢地朗讀出來。";
    }
  }
  return fallbackZh;
}

function speakWithSystemSpeech(seq: number, options: DesktopTtsSpeakOptions): boolean {
  if (seq !== playbackSeq) return false;
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    options.onEnd?.();
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(options.text);
    utter.lang = options.language || "zh-CN";
    utter.rate = options.rate || 1.0;
    const requestedVoice = (options.voice ?? "").trim();
    if (
      requestedVoice &&
      requestedVoice !== SYSTEM_DEFAULT_TTS_VOICE_ID &&
      !isPresetNeuralTtsVoiceId(requestedVoice)
    ) {
      const found = window.speechSynthesis.getVoices().find((v) => v.name === requestedVoice);
      if (found) utter.voice = found;
    }
    utter.onstart = () => {
      if (seq === playbackSeq) options.onStart?.();
    };
    utter.onend = () => {
      if (seq === playbackSeq) options.onEnd?.();
    };
    utter.onerror = () => {
      if (seq === playbackSeq) options.onEnd?.();
    };
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    options.onEnd?.();
    return false;
  }
}

function decodeBase64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "audio/mpeg" });
}

export async function speakDesktopTts(options: DesktopTtsSpeakOptions): Promise<void> {
  const text = options.text.trim();
  if (!text) {
    options.onEnd?.();
    return;
  }

  stopDesktopTts();
  const seq = playbackSeq;

  const useNeural = shouldUseNeuralTtsVoice(options.voice);
  const synthesizeApi =
    typeof window !== "undefined" ? window.agyDesktop?.voice?.synthesizeSpeech : undefined;

  if (useNeural && typeof synthesizeApi === "function") {
    const targetVoice = (options.voice ?? "").trim() || DEFAULT_NEURAL_TTS_VOICE_ID;
    try {
      const res = await synthesizeApi({
        text,
        voice: targetVoice,
        rate: options.rate || 1.0,
      });
      if (seq !== playbackSeq) return;
      if (res.ok && res.audioBase64) {
        const blob = decodeBase64ToBlob(res.audioBase64, res.mimeType || "audio/mpeg");
        const url = URL.createObjectURL(blob);
        if (seq !== playbackSeq) {
          URL.revokeObjectURL(url);
          return;
        }
        const audio = new Audio(url);
        activeAudio = audio;
        activeAudioUrl = url;
        audio.onended = () => {
          if (seq === playbackSeq) {
            cleanupActiveAudio();
            options.onEnd?.();
          }
        };
        audio.onerror = () => {
          if (seq === playbackSeq) {
            cleanupActiveAudio();
            options.onFallback?.("音频解码或播放失败");
            speakWithSystemSpeech(seq, options);
          }
        };
        options.onStart?.();
        await audio.play();
        return;
      }
      options.onFallback?.(res.error || "神经网络语音合成不可用");
    } catch (err) {
      if (seq !== playbackSeq) return;
      options.onFallback?.(err instanceof Error ? err.message : String(err));
    }
  }

  speakWithSystemSpeech(seq, options);
}
