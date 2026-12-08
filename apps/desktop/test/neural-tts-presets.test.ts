import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_NEURAL_TTS_VOICE_ID,
  findPresetNeuralTtsVoice,
  isPresetNeuralTtsVoiceId,
  PRESET_NEURAL_TTS_VOICES,
  SYSTEM_DEFAULT_TTS_VOICE_ID,
} from "@agy-desktop/shared";
import { describe, expect, it, vi } from "vitest";
import { LanWebUiServer } from "../../server/src/lanWebUiServer.ts";
import {
  formatEdgeTtsRate,
  resolveEdgeShortVoiceName,
  VoiceService,
} from "../../server/src/voiceService.ts";
import {
  getVoiceSampleText,
  shouldUseNeuralTtsVoice,
} from "../../web/src/features/voice/ttsPlayer.ts";

describe("Preset Neural TTS Voices & VoiceService.synthesizeSpeech", () => {
  it("exposes 12 unique preset neural voices including Mandarin, dialects, Cantonese, Taiwan, and English", () => {
    expect(PRESET_NEURAL_TTS_VOICES).toHaveLength(12);
    const ids = new Set(PRESET_NEURAL_TTS_VOICES.map((v) => v.id));
    const shortNames = new Set(PRESET_NEURAL_TTS_VOICES.map((v) => v.shortName));
    expect(ids.size).toBe(12);
    expect(shortNames.size).toBe(12);

    expect(findPresetNeuralTtsVoice(DEFAULT_NEURAL_TTS_VOICE_ID)?.shortName).toBe(
      "zh-CN-XiaoxiaoNeural",
    );
    expect(findPresetNeuralTtsVoice("edge:zh-CN-liaoning-XiaobeiNeural")?.locale).toBe("zh-CN");
    expect(findPresetNeuralTtsVoice("edge:zh-HK-HiuMaanNeural")?.locale).toBe("zh-HK");
    expect(findPresetNeuralTtsVoice("edge:en-US-AriaNeural")?.locale).toBe("en-US");
    expect(isPresetNeuralTtsVoiceId("edge:zh-CN-YunxiNeural")).toBe(true);
    expect(isPresetNeuralTtsVoiceId("Microsoft Huihui - Chinese (Simplified, PRC)")).toBe(false);
  });

  it("formats SSML prosody rate and sanitizes voice names safely", () => {
    expect(formatEdgeTtsRate(0.75)).toBe("-25%");
    expect(formatEdgeTtsRate(1.0)).toBe("+0%");
    expect(formatEdgeTtsRate(1.25)).toBe("+25%");
    expect(formatEdgeTtsRate(1.5)).toBe("+50%");
    expect(formatEdgeTtsRate(5.0)).toBe("+100%");
    expect(formatEdgeTtsRate(0.1)).toBe("-50%");

    expect(resolveEdgeShortVoiceName("edge:zh-CN-YunyangNeural")).toBe("zh-CN-YunyangNeural");
    expect(resolveEdgeShortVoiceName("zh-TW-HsiaoChenNeural")).toBe("zh-TW-HsiaoChenNeural");
    // Malformed / injection-like input falls back safely to default Xiaoxiao
    expect(resolveEdgeShortVoiceName('"><script>alert(1)</script>')).toBe("zh-CN-XiaoxiaoNeural");
    expect(resolveEdgeShortVoiceName("")).toBe("zh-CN-XiaoxiaoNeural");
  });

  it("routes default & edge:* voices to neural engine while keeping system:* & OS voices offline", () => {
    expect(shouldUseNeuralTtsVoice("")).toBe(true);
    expect(shouldUseNeuralTtsVoice("edge:zh-CN-YunxiNeural")).toBe(true);
    expect(shouldUseNeuralTtsVoice(SYSTEM_DEFAULT_TTS_VOICE_ID)).toBe(false);
    expect(shouldUseNeuralTtsVoice("Microsoft Huihui - Chinese (Simplified, PRC)")).toBe(false);

    expect(getVoiceSampleText("edge:en-US-AriaNeural", "中文", "English sample")).toBe(
      "English sample",
    );
    expect(getVoiceSampleText("edge:zh-CN-liaoning-XiaobeiNeural", "中文", "EN")).toContain(
      "东北话",
    );
    expect(getVoiceSampleText("edge:zh-HK-HiuMaanNeural", "中文", "EN")).toContain("廣東話");
  });

  it("synthesizes MP3 audio, serves short preview cache hits, and handles upstream failures gracefully", async () => {
    const synthSpy = vi.fn().mockResolvedValue(Buffer.from([0xff, 0xf3, 0x64, 0xc4, 0x01, 0x02]));
    const svc = new VoiceService({
      secrets: { get: () => null, set: () => {}, delete: () => {} } as never,
      getConfig: async () => ({}) as never,
      edgeSynthesizeImpl: synthSpy,
    });

    const emptyRes = await svc.synthesizeSpeech({ text: "   \n\t  " });
    expect(emptyRes.ok).toBe(false);
    expect(synthSpy).not.toHaveBeenCalled();

    const first = await svc.synthesizeSpeech({
      text: "你好，我是云希",
      voice: "edge:zh-CN-YunxiNeural",
      rate: 1.25,
    });
    expect(first.ok).toBe(true);
    expect(first.mimeType).toBe("audio/mpeg");
    expect(first.voiceId).toBe("edge:zh-CN-YunxiNeural");
    expect(first.audioBase64).toBe(
      Buffer.from([0xff, 0xf3, 0x64, 0xc4, 0x01, 0x02]).toString("base64"),
    );
    expect(synthSpy).toHaveBeenCalledTimes(1);
    expect(synthSpy).toHaveBeenCalledWith({
      text: "你好，我是云希",
      shortName: "zh-CN-YunxiNeural",
      rateStr: "+25%",
    });

    // Identical short text hits LRU cache without hitting network again
    const cached = await svc.synthesizeSpeech({
      text: "你好，我是云希",
      voice: "edge:zh-CN-YunxiNeural",
      rate: 1.25,
    });
    expect(cached.ok).toBe(true);
    expect(cached.audioBase64).toBe(first.audioBase64);
    expect(synthSpy).toHaveBeenCalledTimes(1);

    // Upstream failure returns structured error (never throws uncaught) so UI can fall back offline
    synthSpy.mockRejectedValueOnce(new Error("WebSocket 403 Forbidden"));
    const failed = await svc.synthesizeSpeech({
      text: "离线测试文本",
      voice: "edge:zh-CN-XiaoyiNeural",
      rate: 1.0,
    });
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain("403");
    svc.dispose();
  });

  it("exposes voiceSynthesize capability and POST /api/voice/synthesize on LanWebUiServer", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-lan-tts-"));
    const synthesizeSpeech = vi.fn().mockResolvedValue({
      ok: true,
      audioBase64: Buffer.from("fake-mp3-audio").toString("base64"),
      mimeType: "audio/mpeg",
      voiceId: "edge:zh-CN-YunxiNeural",
    });
    const server = new LanWebUiServer({
      devicesFilePath: path.join(dir, "devices.json"),
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        todos: [],
      }),
      sendPrompt: async () => {},
      stopSession: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      synthesizeSpeech,
    });
    const status = await server.start(0);
    try {
      const pairRes = await fetch(`http://127.0.0.1:${status.port}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: status.pairingCode, label: "Mobile TTS Test" }),
      });
      const { token } = (await pairRes.json()) as { token: string };

      const stRes = await fetch(`http://127.0.0.1:${status.port}/api/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const stJson = (await stRes.json()) as { capabilities: { voiceSynthesize?: boolean } };
      expect(stJson.capabilities.voiceSynthesize).toBe(true);

      const badRes = await fetch(`http://127.0.0.1:${status.port}/api/voice/synthesize`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ text: "   " }),
      });
      expect(badRes.status).toBe(400);

      const okRes = await fetch(`http://127.0.0.1:${status.port}/api/voice/synthesize`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "你好，这是移动端远程神经网络音色测试",
          voice: "edge:zh-CN-YunxiNeural",
          rate: 1.25,
        }),
      });
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as { ok: boolean; mimeType: string; voiceId: string };
      expect(okJson.ok).toBe(true);
      expect(okJson.mimeType).toBe("audio/mpeg");
      expect(okJson.voiceId).toBe("edge:zh-CN-YunxiNeural");
      expect(synthesizeSpeech).toHaveBeenCalledWith({
        text: "你好，这是移动端远程神经网络音色测试",
        voice: "edge:zh-CN-YunxiNeural",
        rate: 1.25,
      });
    } finally {
      await server.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
