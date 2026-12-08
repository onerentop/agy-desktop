import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type AppConfig,
  DEFAULT_NEURAL_TTS_VOICE_ID,
  findPresetNeuralTtsVoice,
  type VoiceLocalModelState,
  type VoiceModelProgressEvent,
  type VoiceSynthesizeResult,
} from "@agy-desktop/shared";
import { LocalVoiceEngine } from "./localVoiceEngine.ts";
import { proxyFetch } from "./networkProxy.ts";
import type { SecretStore } from "./secrets.ts";

const VOICE_STT_API_KEY_SECRET = "voice-stt-api-key";
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const WINDOWS_STT_TIMEOUT_MS = 25_000;
const EDGE_TTS_MAX_TEXT_CHARS = 3_000;
const EDGE_TTS_CONNECT_TIMEOUT_MS = 8_000;
const EDGE_TTS_SYNTH_TIMEOUT_MS = 15_000;
const EDGE_TTS_CACHE_MAX_ENTRIES = 20;
const EDGE_TTS_CACHE_MAX_TEXT_LEN = 220;
const VALID_EDGE_VOICE_NAME_RE = /^[a-z]{2,3}-[A-Z]{2}(?:-[a-z]+)?-[A-Za-z0-9]+Neural$/;

export function formatEdgeTtsRate(rate?: number): string {
  const numeric = typeof rate === "number" && Number.isFinite(rate) ? rate : 1.0;
  const clamped = Math.min(2.0, Math.max(0.5, numeric));
  const pct = Math.round((clamped - 1.0) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}%`;
}

export function resolveEdgeShortVoiceName(voiceId?: string): string {
  const preset = findPresetNeuralTtsVoice(voiceId);
  if (preset) return preset.shortName;
  const raw = typeof voiceId === "string" ? voiceId.trim().replace(/^edge:/, "") : "";
  if (raw && VALID_EDGE_VOICE_NAME_RE.test(raw)) {
    return raw;
  }
  const fallback = findPresetNeuralTtsVoice(DEFAULT_NEURAL_TTS_VOICE_ID);
  return fallback?.shortName ?? "zh-CN-XiaoxiaoNeural";
}

export type EdgeTtsSynthesizeImpl = (input: {
  text: string;
  shortName: string;
  rateStr: string;
}) => Promise<Buffer>;

async function defaultEdgeTtsSynthesize(input: {
  text: string;
  shortName: string;
  rateStr: string;
}): Promise<Buffer> {
  const { MsEdgeTTS, OUTPUT_FORMAT } = await import("msedge-tts");
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: EDGE_TTS_CONNECT_TIMEOUT_MS,
    synthesisTimeoutMs: EDGE_TTS_SYNTH_TIMEOUT_MS,
  });
  try {
    await tts.setMetadata(input.shortName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(input.text, { rate: input.rateStr });
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const audio = Buffer.concat(chunks);
    if (audio.length === 0) {
      throw new Error("Edge TTS returned empty audio stream");
    }
    return audio;
  } finally {
    try {
      tts.close();
    } catch {
      // ignore close errors
    }
  }
}

export interface SttEndpointValidation {
  ok: boolean;
  normalizedUrl: string;
  error?: string;
}

export function isValidWavBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 44 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WAVE"
  );
}

export function validateSttEndpoint(
  rawUrl: string,
  allowInsecureEndpoints: boolean,
): SttEndpointValidation {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, normalizedUrl: "", error: "STT endpoint URL is required" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, normalizedUrl: "", error: "Invalid STT endpoint URL" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      normalizedUrl: "",
      error: "STT endpoint must use https:// (or http:// when insecure endpoints are allowed)",
    };
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (parsed.protocol === "http:" && !allowInsecureEndpoints && !isLoopback) {
    return {
      ok: false,
      normalizedUrl: "",
      error:
        "Plain HTTP STT endpoints are blocked unless 'Allow Insecure Endpoints' is enabled in Network settings",
    };
  }
  return { ok: true, normalizedUrl: parsed.toString() };
}

const WINDOWS_STT_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -ReferencedAssemblies System.Speech -TypeDefinition @"
using System;
using System.Globalization;
using System.Speech.Recognition;
using System.Text;
using System.Threading;

public static class AgyWinSpeech {
  public static string TranscribeWav(string wavPath, string lang) {
    CultureInfo culture = null;
    try { if (!string.IsNullOrWhiteSpace(lang)) culture = new CultureInfo(lang); } catch {}
    RecognizerInfo match = null;
    var installed = SpeechRecognitionEngine.InstalledRecognizers();
    foreach (var r in installed) {
      if (culture != null && string.Equals(r.Culture.Name, culture.Name, StringComparison.OrdinalIgnoreCase)) {
        match = r;
        break;
      }
      if (culture != null && string.Equals(r.Culture.TwoLetterISOLanguageName, culture.TwoLetterISOLanguageName, StringComparison.OrdinalIgnoreCase) && match == null) {
        match = r;
      }
    }
    if (match == null && installed.Count > 0) {
      match = installed[0];
    }
    if (match == null) {
      throw new InvalidOperationException("No Windows offline speech recognizer is installed on this system.");
    }
    using (var engine = new SpeechRecognitionEngine(match)) {
      engine.LoadGrammar(new DictationGrammar());
      engine.SetInputToWaveFile(wavPath);
      var recognized = new StringBuilder();
      var rejected = new StringBuilder();
      string bestHypo = "";
      using (var done = new ManualResetEventSlim(false)) {
        engine.SpeechRecognized += (s, e) => {
          if (e.Result != null && !string.IsNullOrWhiteSpace(e.Result.Text)) {
            if (recognized.Length > 0) recognized.Append(" ");
            recognized.Append(e.Result.Text.Trim());
          }
        };
        engine.SpeechRecognitionRejected += (s, e) => {
          if (e.Result != null && !string.IsNullOrWhiteSpace(e.Result.Text)) {
            if (rejected.Length > 0) rejected.Append(" ");
            rejected.Append(e.Result.Text.Trim());
          }
        };
        engine.SpeechHypothesized += (s, e) => {
          if (e.Result != null && !string.IsNullOrWhiteSpace(e.Result.Text)) {
            var cand = e.Result.Text.Trim();
            if (cand.Length >= bestHypo.Length) bestHypo = cand;
          }
        };
        engine.RecognizeCompleted += (s, e) => done.Set();
        engine.RecognizeAsync(RecognizeMode.Multiple);
        if (!done.Wait(20000)) {
          try { engine.RecognizeAsyncCancel(); } catch {}
        }
        if (recognized.Length > 0) return recognized.ToString();
        if (rejected.Length > 0) return rejected.ToString();
        return bestHypo;
      }
    }
  }
}
"@
$wavPath = $env:AGY_VOICE_WAV
$lang = $env:AGY_VOICE_LANG
Write-Output ([AgyWinSpeech]::TranscribeWav($wavPath, $lang))
`;

const WINDOWS_STT_ENCODED = Buffer.from(WINDOWS_STT_SCRIPT, "utf16le").toString("base64");

async function transcribeWithWindowsSpeech(
  wavBytes: Buffer,
  language: string,
): Promise<{ text: string; provider: string }> {
  if (!isValidWavBuffer(wavBytes)) {
    throw new Error("Windows offline speech recognition requires PCM WAV audio.");
  }

  const tmpWav = path.join(os.tmpdir(), `agy-voice-${crypto.randomUUID()}.wav`);
  fs.writeFileSync(tmpWav, wavBytes);
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-EncodedCommand", WINDOWS_STT_ENCODED],
        {
          env: {
            ...process.env,
            AGY_VOICE_WAV: tmpWav,
            AGY_VOICE_LANG: language || "zh-CN",
          },
          timeout: WINDOWS_STT_TIMEOUT_MS,
          maxBuffer: 2 * 1024 * 1024,
          windowsHide: true,
        },
        (err, out, stderr) => {
          if (err) {
            const detail = (stderr || err.message || "").trim();
            reject(new Error(`系统离线语音识别失败：${detail.slice(0, 240)}`));
            return;
          }
          resolve(out);
        },
      );
    });
    return { text: stdout.trim(), provider: "windows-native" };
  } finally {
    try {
      fs.rmSync(tmpWav, { force: true });
    } catch {
      // Best-effort cleanup
    }
  }
}

export class VoiceService {
  private readonly secrets: SecretStore;
  private readonly getConfig: () => Promise<AppConfig>;
  private readonly localEngine: LocalVoiceEngine;
  private readonly edgeSynthesizeImpl: EdgeTtsSynthesizeImpl;
  private readonly ttsAudioCache = new Map<string, string>();

  constructor(deps: {
    secrets: SecretStore;
    getConfig: () => Promise<AppConfig>;
    userDataDir?: string;
    onModelProgress?: (event: VoiceModelProgressEvent) => void;
    edgeSynthesizeImpl?: EdgeTtsSynthesizeImpl;
  }) {
    this.secrets = deps.secrets;
    this.getConfig = deps.getConfig;
    this.edgeSynthesizeImpl = deps.edgeSynthesizeImpl ?? defaultEdgeTtsSynthesize;
    const cacheDir = deps.userDataDir
      ? path.join(deps.userDataDir, "voice-models")
      : path.join(os.tmpdir(), "agy-voice-models");
    this.localEngine = new LocalVoiceEngine({
      cacheDir,
      onProgress: deps.onModelProgress,
    });
  }

  listModels(): VoiceLocalModelState[] {
    return this.localEngine.listModels();
  }

  async downloadModel(modelId: string): Promise<VoiceLocalModelState> {
    return await this.localEngine.downloadModel(modelId);
  }

  cancelDownload(modelId: string): void {
    this.localEngine.cancelDownload(modelId);
  }

  async deleteModel(modelId: string): Promise<VoiceLocalModelState[]> {
    return await this.localEngine.deleteModel(modelId);
  }

  dispose(): void {
    this.localEngine.dispose();
  }

  getSecretState(): { hasApiKey: boolean } {
    return { hasApiKey: Boolean(this.secrets.get(VOICE_STT_API_KEY_SECRET)) };
  }

  saveApiKey(apiKey: string): { hasApiKey: boolean } {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      this.secrets.delete(VOICE_STT_API_KEY_SECRET);
      return { hasApiKey: false };
    }
    this.secrets.set(VOICE_STT_API_KEY_SECRET, trimmed);
    return { hasApiKey: true };
  }

  clearApiKey(): { hasApiKey: boolean } {
    this.secrets.delete(VOICE_STT_API_KEY_SECRET);
    return { hasApiKey: false };
  }

  async transcribe(input: {
    audioBase64: string;
    mimeType: string;
    language?: string;
    prompt?: string;
  }): Promise<{ text: string; provider: string }> {
    const cfg = await this.getConfig();
    const voiceCfg = cfg.voice;

    // Reject oversized base64 payload before allocating decoded Buffer
    const maxBase64Chars = Math.ceil((MAX_AUDIO_BYTES * 4) / 3) + 16;
    if (input.audioBase64.length > maxBase64Chars) {
      throw new Error(`Audio payload exceeds ${MAX_AUDIO_BYTES / (1024 * 1024)}MB limit`);
    }
    const rawBytes = Buffer.from(input.audioBase64, "base64");
    if (rawBytes.length === 0) {
      throw new Error("Audio payload is empty");
    }
    if (rawBytes.length > MAX_AUDIO_BYTES) {
      throw new Error(`Audio payload exceeds ${MAX_AUDIO_BYTES / (1024 * 1024)}MB limit`);
    }

    const requestedLang = (input.language ?? "").trim();
    const lang =
      !requestedLang || requestedLang.toLowerCase() === "auto"
        ? (voiceCfg.language ?? "zh-CN").trim() || "zh-CN"
        : requestedLang;

    // 1. PI-Desktop identical high-accuracy local offline STT (transcribe-cpp: Whisper / Qwen3-ASR)
    if (voiceCfg.sttProvider === "local") {
      return await this.localEngine.transcribeWav(
        rawBytes,
        lang,
        voiceCfg.localModelId || "whisper-small",
      );
    }

    // 2. Built-in OS offline fallback ("browser" legacy key -> Windows System.Speech)
    if (voiceCfg.sttProvider !== "custom") {
      if (process.platform === "win32") {
        return await transcribeWithWindowsSpeech(rawBytes, lang);
      }
      throw new Error(
        "Built-in OS speech recognition is only available on Windows. Switch to Local Offline Model (Whisper / Qwen3-ASR) or Custom API in Settings → Voice.",
      );
    }

    const validation = validateSttEndpoint(voiceCfg.sttEndpoint, cfg.allowInsecureEndpoints);
    if (!validation.ok) {
      throw new Error(validation.error ?? "Invalid STT endpoint");
    }

    const ext = input.mimeType.includes("wav")
      ? "wav"
      : input.mimeType.includes("ogg")
        ? "ogg"
        : input.mimeType.includes("mp4") || input.mimeType.includes("m4a")
          ? "m4a"
          : "webm";

    const form = new FormData();
    form.append(
      "file",
      new Blob([rawBytes], { type: input.mimeType || "audio/wav" }),
      `dictation.${ext}`,
    );
    form.append("model", voiceCfg.sttModel.trim() || "whisper-1");
    if (lang) {
      // Standard Whisper endpoints expect ISO-639-1 (e.g. "zh" or "en")
      form.append("language", lang.split("-")[0] ?? lang);
    }
    const hintPrompt = (input.prompt ?? "").trim();
    if (hintPrompt) {
      form.append("prompt", hintPrompt.slice(0, 512));
    }

    const apiKey = this.secrets.get(VOICE_STT_API_KEY_SECRET);
    const headers: Record<string, string> = {};
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const response = await proxyFetch(validation.normalizedUrl, {
      method: "POST",
      headers,
      body: form,
      signal: AbortSignal.timeout(30_000),
    });

    const contentType = response.headers.get("content-type") ?? "";
    const bodyText = await response.text();
    if (!response.ok) {
      throw new Error(`STT endpoint returned HTTP ${response.status}: ${bodyText.slice(0, 240)}`);
    }

    if (contentType.includes("application/json")) {
      try {
        const parsed = JSON.parse(bodyText) as { text?: unknown; transcript?: unknown };
        const text =
          typeof parsed.text === "string"
            ? parsed.text
            : typeof parsed.transcript === "string"
              ? parsed.transcript
              : "";
        return { text: text.trim(), provider: "custom" };
      } catch {
        throw new Error(`STT endpoint returned invalid JSON: ${bodyText.slice(0, 160)}`);
      }
    }
    return { text: bodyText.trim(), provider: "custom" };
  }

  async synthesizeSpeech(input: {
    text: string;
    voice?: string;
    rate?: number;
  }): Promise<VoiceSynthesizeResult> {
    const cleaned = (typeof input.text === "string" ? input.text : "")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally strips control characters (keeps \t \n \r) before TTS
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, EDGE_TTS_MAX_TEXT_CHARS);

    if (!cleaned) {
      return { ok: false, error: "朗读文本为空" };
    }

    const shortName = resolveEdgeShortVoiceName(input.voice);
    const voiceId = `edge:${shortName}`;
    const rateStr = formatEdgeTtsRate(input.rate);
    const cacheKey =
      cleaned.length <= EDGE_TTS_CACHE_MAX_TEXT_LEN ? `${shortName}|${rateStr}|${cleaned}` : null;

    if (cacheKey) {
      const hit = this.ttsAudioCache.get(cacheKey);
      if (hit) {
        // Refresh LRU order
        this.ttsAudioCache.delete(cacheKey);
        this.ttsAudioCache.set(cacheKey, hit);
        return { ok: true, audioBase64: hit, mimeType: "audio/mpeg", voiceId };
      }
    }

    try {
      const audioBuf = await this.edgeSynthesizeImpl({
        text: cleaned,
        shortName,
        rateStr,
      });
      const audioBase64 = audioBuf.toString("base64");
      if (cacheKey) {
        while (this.ttsAudioCache.size >= EDGE_TTS_CACHE_MAX_ENTRIES) {
          const oldest = this.ttsAudioCache.keys().next().value;
          if (oldest === undefined) break;
          this.ttsAudioCache.delete(oldest);
        }
        this.ttsAudioCache.set(cacheKey, audioBase64);
      }
      return {
        ok: true,
        audioBase64,
        mimeType: "audio/mpeg",
        voiceId,
      };
    } catch (err) {
      return {
        ok: false,
        voiceId,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
