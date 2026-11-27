import type { AppConfig } from "@agy-desktop/shared";
import type { SecretStore } from "./secrets.ts";

const VOICE_STT_API_KEY_SECRET = "voice-stt-api-key";
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export interface SttEndpointValidation {
  ok: boolean;
  normalizedUrl: string;
  error?: string;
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

export class VoiceService {
  private readonly secrets: SecretStore;
  private readonly getConfig: () => Promise<AppConfig>;

  constructor(deps: { secrets: SecretStore; getConfig: () => Promise<AppConfig> }) {
    this.secrets = deps.secrets;
    this.getConfig = deps.getConfig;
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
  }): Promise<{ text: string; provider: string }> {
    const cfg = await this.getConfig();
    const voiceCfg = cfg.voice;
    if (voiceCfg.sttProvider !== "custom") {
      throw new Error(
        "Custom STT endpoint is not active. Switch Voice STT provider to 'Custom API' in Settings → Voice.",
      );
    }

    const validation = validateSttEndpoint(voiceCfg.sttEndpoint, cfg.allowInsecureEndpoints);
    if (!validation.ok) {
      throw new Error(validation.error ?? "Invalid STT endpoint");
    }

    const rawBytes = Buffer.from(input.audioBase64, "base64");
    if (rawBytes.length === 0) {
      throw new Error("Audio payload is empty");
    }
    if (rawBytes.length > MAX_AUDIO_BYTES) {
      throw new Error(`Audio payload exceeds ${MAX_AUDIO_BYTES / (1024 * 1024)}MB limit`);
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
      new Blob([rawBytes], { type: input.mimeType || "audio/webm" }),
      `dictation.${ext}`,
    );
    form.append("model", voiceCfg.sttModel.trim() || "whisper-1");
    const lang = (input.language ?? voiceCfg.language ?? "").trim();
    if (lang) {
      // Standard Whisper endpoints expect ISO-639-1 (e.g. "zh" or "en")
      form.append("language", lang.split("-")[0] ?? lang);
    }

    const apiKey = this.secrets.get(VOICE_STT_API_KEY_SECRET);
    const headers: Record<string, string> = {};
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const response = await fetch(validation.normalizedUrl, {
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
      const parsed = JSON.parse(bodyText) as { text?: unknown; transcript?: unknown };
      const text =
        typeof parsed.text === "string"
          ? parsed.text
          : typeof parsed.transcript === "string"
            ? parsed.transcript
            : "";
      return { text: text.trim(), provider: "custom" };
    }
    return { text: bodyText.trim(), provider: "custom" };
  }
}
