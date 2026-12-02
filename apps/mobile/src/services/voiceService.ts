/**
 * Mobile web-fallback voice helpers:
 * - Direct 16kHz mono PCM-16 WAV microphone recorder (matching desktop VoiceService / transcribe-cpp)
 * - Browser SpeechRecognition adapter (for "device" on-device dictation mode on web/PWA)
 * - Markdown-aware speech synthesis (TTS) cleaner & player
 */

import {
  DEFAULT_NEURAL_TTS_VOICE_ID,
  findPresetNeuralTtsVoice,
  isPresetNeuralTtsVoiceId,
  SYSTEM_DEFAULT_TTS_VOICE_ID,
} from "@agy-desktop/shared";
import type { VoiceLanguageCode } from "../types/mobile.ts";

export const MAX_VOICE_CAPTURE_MS = 35_000;
const TARGET_SAMPLE_RATE = 16_000;

export function downsamplePcm(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (input.length === 0 || fromRate <= 0 || toRate <= 0 || fromRate === toRate) {
    return input;
  }
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

export function normalizeAndPadPcm(
  input: Float32Array,
  sampleRate: number,
  padSeconds = 0.2,
): { samples: Float32Array; peak: number; rms: number } {
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < input.length; i++) {
    const v = input[i] ?? 0;
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
    sumSq += v * v;
  }
  const rms = input.length > 0 ? Math.sqrt(sumSq / input.length) : 0;

  const padFrames = Math.max(0, Math.round(sampleRate * padSeconds));
  const out = new Float32Array(input.length + padFrames * 2);
  const gain = peak >= 0.003 ? Math.min(20, 0.9 / peak) : 1;
  for (let i = 0; i < input.length; i++) {
    const scaled = (input[i] ?? 0) * gain;
    out[padFrames + i] = Math.max(-1, Math.min(1, scaled));
  }
  return { samples: out, peak, rms };
}

export function encodePcm16Wav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function sanitizeTextForSpeech(raw: string): string {
  if (!raw) return "";
  let text = raw
    // Replace fenced code blocks with a brief spoken cue
    .replace(/```[\s\S]*?```/g, "，代码片段已略过，")
    // Unwrap markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    // Strip inline code backticks while keeping identifier names
    .replace(/`([^`]+)`/g, "$1")
    // Strip markdown headings, blockquotes, emphasis and list markers
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s+|[-*+]\s+)/gm, "")
    .replace(/[*_~]{1,3}/g, "")
    // Collapse whitespace & excessive punctuation
    .replace(/\s+/g, " ")
    .trim();

  if (text.length > 1500) {
    text = `${text.slice(0, 1500)}…`;
  }
  return text;
}

export function mergeDictatedText(existingDraft: string, dictatedText: string): string {
  const cleanDictated = dictatedText.trim();
  if (!cleanDictated) return existingDraft;
  if (!existingDraft.trim()) return cleanDictated;
  const needsSpace =
    !/[\s\n]$/.test(existingDraft) &&
    /[a-zA-Z0-9]$/.test(existingDraft) &&
    /^[a-zA-Z0-9]/.test(cleanDictated);
  return `${existingDraft}${needsSpace ? " " : ""}${cleanDictated}`;
}

export interface WebAudioCaptureResult {
  audioBase64?: string;
  mimeType?: string;
  durationMs: number;
  cancelled?: boolean;
}

export class MobileWebPcmRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private muteGainNode: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private totalSamples = 0;
  private inputSampleRate = 48_000;
  private startedAt = 0;
  private stopped = false;

  async start(options?: {
    maxDurationMs?: number;
    onLevel?: (level: number, durationMs: number) => void;
    onAutoStop?: () => void;
  }): Promise<void> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("当前运行环境不支持网页麦克风采集，请使用原生 App 或 HTTPS 页面");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (this.stopped) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    this.stream = stream;
    this.chunks = [];
    this.totalSamples = 0;
    this.startedAt = Date.now();

    const AudioCtxCtor =
      globalThis.AudioContext ||
      (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) {
      for (const track of stream.getTracks()) track.stop();
      throw new Error("当前环境不支持 Web Audio 录制");
    }

    const ctx = new AudioCtxCtor();
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    if (this.stopped) {
      for (const track of stream.getTracks()) track.stop();
      void ctx.close().catch(() => {});
      return;
    }
    this.audioCtx = ctx;
    this.inputSampleRate = ctx.sampleRate || 48_000;

    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const muteGain = ctx.createGain();
    muteGain.gain.value = 0;

    const maxMs = Math.min(options?.maxDurationMs ?? MAX_VOICE_CAPTURE_MS, MAX_VOICE_CAPTURE_MS);

    processor.onaudioprocess = (ev) => {
      if (this.stopped) return;
      const inputData = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(inputData.length);
      copy.set(inputData);
      this.chunks.push(copy);
      this.totalSamples += copy.length;

      const elapsed = Date.now() - this.startedAt;
      if (options?.onLevel) {
        let sumSq = 0;
        for (let i = 0; i < copy.length; i++) {
          const s = copy[i] ?? 0;
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / copy.length);
        // Scale RMS to visually responsive 0..1 level
        const normalizedLevel = Math.min(1, Math.pow(rms * 5.5, 0.72));
        options.onLevel(normalizedLevel, elapsed);
      }

      if (elapsed >= maxMs) {
        options?.onAutoStop?.();
      }
    };

    source.connect(processor);
    processor.connect(muteGain);
    muteGain.connect(ctx.destination);

    this.sourceNode = source;
    this.processorNode = processor;
    this.muteGainNode = muteGain;
  }

  private teardown(): void {
    try {
      this.processorNode?.disconnect();
      this.sourceNode?.disconnect();
      this.muteGainNode?.disconnect();
    } catch {
      // ignore
    }
    this.processorNode = null;
    this.sourceNode = null;
    this.muteGainNode = null;
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }

  async stop(cancel = false): Promise<WebAudioCaptureResult> {
    if (this.stopped) {
      return { durationMs: 0, cancelled: true };
    }
    this.stopped = true;
    const durationMs = this.startedAt > 0 ? Math.max(0, Date.now() - this.startedAt) : 0;
    this.teardown();

    if (cancel || this.totalSamples === 0) {
      this.chunks = [];
      this.totalSamples = 0;
      return { durationMs, cancelled: true };
    }

    const merged = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const chunk of this.chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    this.chunks = [];
    this.totalSamples = 0;

    const resampled = downsamplePcm(merged, this.inputSampleRate, TARGET_SAMPLE_RATE);
    const { samples } = normalizeAndPadPcm(resampled, TARGET_SAMPLE_RATE);
    const wavBytes = encodePcm16Wav(samples, TARGET_SAMPLE_RATE);
    return {
      audioBase64: uint8ToBase64(wavBytes),
      mimeType: "audio/wav",
      durationMs,
      cancelled: false,
    };
  }
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0?: { transcript?: string };
  }>;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

export function getBrowserSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const win = globalThis as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export class WebSpeechRecognizerController {
  private recognition: BrowserSpeechRecognition | null = null;
  private finalSegments: string[] = [];
  private latestPartial = "";
  private active = false;

  start(options: {
    language?: string;
    onPartial: (text: string) => void;
    onResult: (text: string) => void;
    onError: (message: string) => void;
  }): void {
    const Ctor = getBrowserSpeechRecognitionCtor();
    if (!Ctor) {
      throw new Error("当前浏览器不支持本机实时语音识别，请切换为「桌面端高精度引擎」");
    }
    this.stop();
    const rec = new Ctor();
    const cleanLang = options.language?.trim();
    rec.lang = !cleanLang || cleanLang === "auto" ? navigator.language || "zh-CN" : cleanLang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    this.finalSegments = [];
    this.latestPartial = "";
    this.active = true;

    rec.onresult = (ev) => {
      if (!this.active) return;
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (!res) continue;
        const transcript = res[0]?.transcript?.trim() ?? "";
        if (!transcript) continue;
        if (res.isFinal) {
          this.finalSegments.push(transcript);
        } else {
          interim = interim ? `${interim} ${transcript}` : transcript;
        }
      }
      this.latestPartial = interim;
      const preview = [...this.finalSegments, interim].filter(Boolean).join(" ").trim();
      if (preview) {
        options.onPartial(preview);
      }
    };

    rec.onerror = (ev) => {
      if (!this.active) return;
      const code = ev?.error || "unknown";
      if (code === "no-speech" || code === "aborted") {
        return;
      }
      this.active = false;
      const msg =
        code === "not-allowed" || code === "service-not-allowed"
          ? "未授予麦克风或语音识别权限"
          : `本机语音识别失败 (${code})`;
      options.onError(msg);
    };

    rec.onend = () => {
      const wasActive = this.active;
      this.active = false;
      this.recognition = null;
      if (wasActive) {
        const full = [...this.finalSegments, this.latestPartial].filter(Boolean).join(" ").trim();
        options.onResult(full);
      }
    };

    this.recognition = rec;
    rec.start();
  }

  stop(cancel = false): string {
    const rec = this.recognition;
    const full = [...this.finalSegments, this.latestPartial].filter(Boolean).join(" ").trim();
    // Always mark inactive before calling stop()/abort() so rec.onend never double-delivers
    this.active = false;
    this.finalSegments = [];
    this.latestPartial = "";
    this.recognition = null;
    if (rec) {
      try {
        if (cancel) {
          rec.abort();
        } else {
          rec.stop();
        }
      } catch {
        // ignore
      }
    }
    return cancel ? "" : full;
  }
}

let activeNeuralAudio: HTMLAudioElement | null = null;
let activeNeuralAudioUrl: string | null = null;

export function shouldUseDesktopNeuralVoice(voiceId?: string | null): boolean {
  const trimmed = (voiceId ?? "").trim();
  if (!trimmed) return true;
  if (trimmed === SYSTEM_DEFAULT_TTS_VOICE_ID) return false;
  return isPresetNeuralTtsVoiceId(trimmed);
}

export function getMobileVoiceSampleText(
  voiceId: string | null | undefined,
  language: VoiceLanguageCode = "auto",
): string {
  const preset = findPresetNeuralTtsVoice(voiceId || DEFAULT_NEURAL_TTS_VOICE_ID);
  if (preset) {
    if (preset.locale.startsWith("en")) {
      return "AGY Remote neural voice playback is ready.";
    }
    if (preset.locale === "zh-HK") {
      return "你好，呢個係 AGY Remote 廣東話神經網絡語音試聽。";
    }
    if (preset.shortName.includes("liaoning")) {
      return "哈喽啊，我是东北话音色晓北，手机远程任务进度我都给你念明白！";
    }
    if (preset.shortName.includes("shaanxi")) {
      return "你好呀，我是陕西话音色晓妮，手机远程语音播报准备就绪啦。";
    }
    if (preset.locale === "zh-TW") {
      return "哈囉你好，這是 AGY Remote 台灣腔神經網絡語音試聽測試。";
    }
  }
  return language === "en-US"
    ? "AGY Remote voice playback is ready."
    : "AGY Remote 远程语音播报已就绪。";
}

export function stopSynthesizedAudio(): void {
  if (activeNeuralAudio) {
    try {
      activeNeuralAudio.onended = null;
      activeNeuralAudio.onerror = null;
      activeNeuralAudio.pause();
      activeNeuralAudio.src = "";
    } catch {
      // ignore cleanup errors
    }
    activeNeuralAudio = null;
  }
  if (activeNeuralAudioUrl) {
    try {
      URL.revokeObjectURL(activeNeuralAudioUrl);
    } catch {
      // ignore revoke errors
    }
    activeNeuralAudioUrl = null;
  }
}

export async function playSynthesizedAudioBase64(options: {
  audioBase64: string;
  mimeType?: string;
  onStateChange?: (speaking: boolean) => void;
}): Promise<void> {
  stopSynthesizedAudio();
  const AudioCtor = globalThis.Audio;
  if (typeof AudioCtor !== "function" || typeof URL.createObjectURL !== "function") {
    throw new Error("当前环境不支持音频流播放");
  }
  const binary = atob(options.audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: options.mimeType || "audio/mpeg" });
  const url = URL.createObjectURL(blob);
  const audio = new AudioCtor(url);
  activeNeuralAudio = audio;
  activeNeuralAudioUrl = url;
  audio.onended = () => {
    if (activeNeuralAudio === audio) {
      stopSynthesizedAudio();
      options.onStateChange?.(false);
    }
  };
  audio.onerror = () => {
    if (activeNeuralAudio === audio) {
      stopSynthesizedAudio();
      options.onStateChange?.(false);
    }
  };
  options.onStateChange?.(true);
  try {
    await audio.play();
  } catch (err) {
    stopSynthesizedAudio();
    options.onStateChange?.(false);
    throw err;
  }
}

export function speakWithWebSynthesis(options: {
  text: string;
  language?: string;
  rate?: number;
  onStateChange?: (speaking: boolean) => void;
}): void {
  stopSynthesizedAudio();
  const synth = globalThis.speechSynthesis;
  const UtteranceCtor = globalThis.SpeechSynthesisUtterance;
  if (!synth || typeof UtteranceCtor !== "function") {
    throw new Error("当前环境不支持语音朗读");
  }
  synth.cancel();
  const clean = sanitizeTextForSpeech(options.text);
  if (!clean) {
    options.onStateChange?.(false);
    return;
  }
  const utter = new UtteranceCtor(clean);
  const lang = options.language?.trim();
  if (lang && lang !== "auto") {
    utter.lang = lang;
  } else {
    utter.lang = /[\u4e00-\u9fa5]/.test(clean) ? "zh-CN" : "en-US";
  }
  utter.rate = Math.max(0.7, Math.min(1.6, options.rate ?? 1.05));
  utter.onstart = () => options.onStateChange?.(true);
  utter.onend = () => options.onStateChange?.(false);
  utter.onerror = () => options.onStateChange?.(false);
  synth.speak(utter);
}

export function stopWebSynthesis(): void {
  stopSynthesizedAudio();
  try {
    globalThis.speechSynthesis?.cancel();
  } catch {
    // ignore
  }
}

/**
 * Unlocks iOS WKWebView / Safari Web Speech Synthesis audio queue synchronously inside
 * a direct user click/tap gesture so subsequent async approval announcements can speak.
 */
export function primeWebSpeechSynthesis(): boolean {
  try {
    const synth = globalThis.speechSynthesis;
    const UtteranceCtor = globalThis.SpeechSynthesisUtterance;
    if (!synth || typeof UtteranceCtor !== "function") return false;
    const silent = new UtteranceCtor("");
    silent.volume = 0;
    synth.speak(silent);
    return true;
  } catch {
    return false;
  }
}

export type VoiceApprovalDecision = "allow_once" | "allow_session" | "deny";

const DENY_PATTERNS = [
  /(?:不要|别|不可|不能|不行|不允许|不同意|不批准|不通过|不执行|取消|拒绝|驳回|禁止|停止|算了)(?:允许|同意|批准|执行|通过)?/,
  /\b(?:deny|reject|decline|cancel|stop|no|don'?t|do not)\b/i,
];
const ALLOW_SESSION_PATTERNS = [
  /(?:本会话|这次会话|全部|一直|始终|总是|永远)(?:允许|同意|批准|通过)/,
  /\b(?:allow\s+session|always\s+allow|allow\s+all)\b/i,
];
const ALLOW_ONCE_PATTERNS = [
  /(?:允许|同意|批准|通过|确认|放行|可以|好的|执行)(?:一次|吧|一下)?/,
  /\b(?:allow(?:\s+once)?|approve|yes|confirm|ok(?:ay)?|proceed)\b/i,
];

/**
 * Parses spoken approval intents in Chinese or English.
 * Checks explicit negation/deny FIRST to prevent "不要允许" from being misclassified as allow.
 */
export function parseVoiceApprovalCommand(transcript: string): VoiceApprovalDecision | null {
  const text = transcript.trim();
  if (!text) return null;
  for (const re of DENY_PATTERNS) {
    if (re.test(text)) return "deny";
  }
  for (const re of ALLOW_SESSION_PATTERNS) {
    if (re.test(text)) return "allow_session";
  }
  for (const re of ALLOW_ONCE_PATTERNS) {
    if (re.test(text)) return "allow_once";
  }
  return null;
}

const HIGH_RISK_APPROVAL_RE =
  /(?:rm\s+-rf|rm\s+-fr|rmdir\s+\/s|remove-item\b[^\n]*-recurse[^\n]*-force|git\s+push\b[^\n]*(?:--force|-f\b)|git\s+reset\s+--hard|drop\s+(?:table|database)\b|truncate\s+table\b|mkfs\.|dd\s+if=|format\s+[a-z]:|shutdown\b|reboot\b|del\s+\/f\s+\/s|chmod\s+-r\s+777)/i;

/**
 * Returns true if the permission request represents a destructive or irreversible command
 * that MUST NOT be approved purely via hands-free voice command.
 */
export function isHighRiskApprovalRequest(toolTitle: string, rawInput?: unknown): boolean {
  const parts: string[] = [toolTitle || ""];
  if (typeof rawInput === "string") {
    parts.push(rawInput);
  } else if (rawInput && typeof rawInput === "object") {
    try {
      parts.push(JSON.stringify(rawInput));
    } catch {
      // ignore circular
    }
  }
  return HIGH_RISK_APPROVAL_RE.test(parts.join(" "));
}
