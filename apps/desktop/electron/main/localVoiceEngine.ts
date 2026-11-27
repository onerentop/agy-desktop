import fs from "node:fs";
import { mkdir, rename, rm, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  VoiceLocalModelInfo,
  VoiceLocalModelState,
  VoiceModelProgressEvent,
} from "@agy-desktop/shared";

const MODEL_IDLE_UNLOAD_MS = 10 * 60 * 1000;

/**
 * Curated `transcribe-cpp` GGUF model catalog (live-verified on HuggingFace `handy-computer/*-gguf`,
 * Vulkan GPU + CPU accelerated on Windows/Linux, Metal on macOS).
 */
export const LOCAL_VOICE_MODEL_CATALOG: readonly VoiceLocalModelInfo[] = [
  {
    id: "whisper-small",
    name: "Whisper Small (Q8_0)",
    description: "推荐：体积仅 270 MB，下载快、中英识别与速度非常均衡",
    languages: ["zh", "en", "ja", "ko", "de", "fr", "es", "pt", "ru", "ar"],
    sizeBytes: 269_751_136,
    hfRepo: "handy-computer/whisper-small-gguf",
    hfFilename: "whisper-small-Q8_0.gguf",
    recommended: true,
  },
  {
    id: "qwen3-asr-0.6b",
    name: "Qwen3-ASR 0.6B (Q4_K_M)",
    description: "阿里通义 Qwen3-ASR 离线模型，中文与中英代码混说识别率极高",
    languages: ["zh", "en", "ja", "ko", "yue"],
    sizeBytes: 589_560_480,
    hfRepo: "handy-computer/Qwen3-ASR-0.6B-gguf",
    hfFilename: "Qwen3-ASR-0.6B-Q4_K_M.gguf",
    recommended: false,
  },
  {
    id: "whisper-large-v3-turbo",
    name: "Whisper Large V3 Turbo (Q8_0)",
    description: "旗舰级多语言大模型（PI-Desktop 同款旗舰，最高多语言识别精度）",
    languages: ["zh", "en", "ja", "ko", "de", "fr", "es", "pt", "ru", "ar", "yue"],
    sizeBytes: 886_381_728,
    hfRepo: "handy-computer/whisper-large-v3-turbo-gguf",
    hfFilename: "whisper-large-v3-turbo-Q8_0.gguf",
    recommended: false,
  },
  {
    id: "whisper-base",
    name: "Whisper Base (Q8_0)",
    description: "超轻量模型（仅 85 MB），秒级下载与极低内存占用",
    languages: ["zh", "en", "ja", "ko", "de", "fr", "es"],
    sizeBytes: 84_962_880,
    hfRepo: "handy-computer/whisper-base-gguf",
    hfFilename: "whisper-base-Q8_0.gguf",
    recommended: false,
  },
];

export function findLocalVoiceModel(modelId: string): VoiceLocalModelInfo | undefined {
  return LOCAL_VOICE_MODEL_CATALOG.find((m) => m.id === modelId);
}

/**
 * Extracts normalized mono Float32 PCM samples (`[-1, 1]`) from a standard PCM-16 WAV buffer.
 */
export function parsePcm16WavToFloat32(wavBytes: Buffer): Float32Array {
  if (
    wavBytes.length < 44 ||
    wavBytes.subarray(0, 4).toString("ascii") !== "RIFF" ||
    wavBytes.subarray(8, 12).toString("ascii") !== "WAVE"
  ) {
    throw new Error("Invalid PCM WAV payload");
  }

  let offset = 12;
  let dataOffset = -1;
  let dataSize = 0;
  let bitsPerSample = 16;
  let channels = 1;

  while (offset + 8 <= wavBytes.length) {
    const chunkId = wavBytes.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = wavBytes.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;

    if (chunkId === "fmt " && bodyStart + 16 <= wavBytes.length) {
      channels = wavBytes.readUInt16LE(bodyStart + 2);
      bitsPerSample = wavBytes.readUInt16LE(bodyStart + 14);
    } else if (chunkId === "data") {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, wavBytes.length - bodyStart);
      break;
    }

    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) {
    throw new Error("WAV payload contains no audio data chunk");
  }
  if (bitsPerSample !== 16) {
    throw new Error(`Unsupported WAV bit depth: ${bitsPerSample} (expected 16-bit PCM)`);
  }

  const totalFrames = Math.floor(dataSize / (2 * Math.max(1, channels)));
  const out = new Float32Array(totalFrames);
  for (let i = 0; i < totalFrames; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const sampleOffset = dataOffset + (i * channels + ch) * 2;
      sum += wavBytes.readInt16LE(sampleOffset) / 32768;
    }
    out[i] = sum / Math.max(1, channels);
  }
  return out;
}

type TranscribeCppModule = {
  artifactDir?: () => string;
  TranscribeModel: {
    load: (modelPath: string) => Promise<{
      transcribe: (
        audio: Float32Array,
        options?: { language?: string },
      ) => Promise<string | { text?: string }>;
      dispose?: () => void;
    }>;
  };
};

let simplifiedConverterPromise: Promise<(text: string) => string> | null = null;

async function toSimplifiedChinese(text: string): Promise<string> {
  if (!simplifiedConverterPromise) {
    simplifiedConverterPromise = import("opencc-js")
      .then((mod) => {
        const OpenCC =
          (
            mod as unknown as {
              default?: { Converter: (o: unknown) => (s: string) => string };
              Converter?: (o: unknown) => (s: string) => string;
            }
          ).default ?? mod;
        return OpenCC.Converter({ from: "t", to: "cn" });
      })
      .catch(() => (s: string) => s);
  }
  const convert = await simplifiedConverterPromise;
  return convert(text);
}

function pinAsarUnpackedTranscribeLibrary(mod: TranscribeCppModule): void {
  if (process.env.TRANSCRIBE_LIBRARY || typeof mod.artifactDir !== "function") return;
  try {
    const dir = mod.artifactDir();
    const parts = dir.split(path.sep);
    const idx = parts.indexOf("app.asar");
    if (idx < 0) return;
    parts[idx] = "app.asar.unpacked";
    const libName =
      process.platform === "darwin"
        ? "libtranscribe.dylib"
        : process.platform === "win32"
          ? "transcribe.dll"
          : "libtranscribe.so";
    const candidate = path.join(parts.join(path.sep), libName);
    if (fs.existsSync(candidate)) {
      process.env.TRANSCRIBE_LIBRARY = candidate;
    }
  } catch {
    // Non-fatal in dev mode
  }
}

export class LocalVoiceEngine {
  private readonly cacheDir: string;
  private readonly sharedPiCacheDir: string;
  private readonly onProgress?: (event: VoiceModelProgressEvent) => void;
  private readonly states = new Map<string, VoiceLocalModelState>();
  private readonly activeDownloads = new Map<string, AbortController>();
  private loadedModelId: string | null = null;
  private loadedModel: Awaited<ReturnType<TranscribeCppModule["TranscribeModel"]["load"]>> | null =
    null;
  private idleUnloadTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: {
    cacheDir: string;
    onProgress?: (event: VoiceModelProgressEvent) => void;
  }) {
    this.cacheDir = options.cacheDir;
    this.sharedPiCacheDir = path.join(os.homedir(), ".cache", "pi-desktop", "voice-models");
    this.onProgress = options.onProgress;
    this.refreshStatesFromDisk();
  }

  private resolveExistingModelPath(info: VoiceLocalModelInfo): string | undefined {
    const primary = path.join(this.cacheDir, info.id, info.hfFilename);
    if (fs.existsSync(primary)) return primary;
    // Reuse existing PI-Desktop cached model automatically if already present on this machine
    const shared = path.join(this.sharedPiCacheDir, info.id, info.hfFilename);
    if (fs.existsSync(shared)) return shared;
    return undefined;
  }

  private refreshStatesFromDisk(): void {
    for (const info of LOCAL_VOICE_MODEL_CATALOG) {
      const existing = this.states.get(info.id);
      if (existing?.status === "downloading" || existing?.status === "loading") continue;
      const found = this.resolveExistingModelPath(info);
      const isLoaded = Boolean(found && this.loadedModelId === info.id && this.loadedModel);
      this.states.set(info.id, {
        info,
        status: isLoaded ? "loaded" : found ? "downloaded" : "not-downloaded",
        localPath: found,
        downloadProgress: found ? 1 : undefined,
      });
    }
  }

  listModels(): VoiceLocalModelState[] {
    this.refreshStatesFromDisk();
    return [...this.states.values()];
  }

  getState(modelId: string): VoiceLocalModelState | undefined {
    this.refreshStatesFromDisk();
    return this.states.get(modelId);
  }

  private emitProgress(
    modelId: string,
    status: VoiceLocalModelState["status"],
    progress: number,
    extra?: { downloadedBytes?: number; totalBytes?: number; error?: string },
  ): void {
    this.onProgress?.({
      modelId,
      status,
      progress,
      downloadedBytes: extra?.downloadedBytes,
      totalBytes: extra?.totalBytes,
      error: extra?.error,
    });
  }

  async downloadModel(modelId: string): Promise<VoiceLocalModelState> {
    const info = findLocalVoiceModel(modelId);
    if (!info) {
      throw new Error(`Unknown local voice model: ${modelId}`);
    }

    const existingPath = this.resolveExistingModelPath(info);
    if (existingPath) {
      const ready: VoiceLocalModelState = {
        info,
        status: this.loadedModelId === modelId ? "loaded" : "downloaded",
        downloadProgress: 1,
        localPath: existingPath,
      };
      this.states.set(modelId, ready);
      this.emitProgress(modelId, ready.status, 1, {
        downloadedBytes: info.sizeBytes,
        totalBytes: info.sizeBytes,
      });
      return ready;
    }

    // Prevent duplicate concurrent downloads of the same model
    if (this.activeDownloads.has(modelId)) {
      return this.states.get(modelId) ?? { info, status: "downloading", downloadProgress: 0 };
    }

    const controller = new AbortController();
    this.activeDownloads.set(modelId, controller);

    const targetDir = path.join(this.cacheDir, info.id);
    const targetPath = path.join(targetDir, info.hfFilename);
    const partPath = `${targetPath}.part`;

    this.states.set(modelId, {
      info,
      status: "downloading",
      downloadProgress: 0,
      downloadedBytes: 0,
      totalBytes: info.sizeBytes,
    });
    this.emitProgress(modelId, "downloading", 0, {
      downloadedBytes: 0,
      totalBytes: info.sizeBytes,
    });

    const urls = [
      `https://huggingface.co/${info.hfRepo}/resolve/main/${info.hfFilename}`,
      `https://hf-mirror.com/${info.hfRepo}/resolve/main/${info.hfFilename}`,
    ];

    try {
      await mkdir(targetDir, { recursive: true });

      let response: Response | null = null;
      let lastErr: unknown = null;
      for (const url of urls) {
        try {
          const res = await fetch(url, {
            redirect: "follow",
            signal: controller.signal,
            headers: { "User-Agent": "AGY-Desktop/0.1.0" },
          });
          if (res.ok && res.body) {
            response = res;
            break;
          }
          lastErr = new Error(`HTTP ${res.status} from ${new URL(url).host}`);
        } catch (err) {
          if (controller.signal.aborted) throw err;
          lastErr = err;
        }
      }

      if (!response?.body) {
        throw lastErr instanceof Error ? lastErr : new Error("Failed to connect to model mirror");
      }

      const totalBytes = Number(response.headers.get("content-length")) || info.sizeBytes;
      const writer = fs.createWriteStream(partPath);
      const writerClosed = new Promise<void>((resolve) => {
        writer.once("close", () => resolve());
      });
      let writeErr: unknown = null;
      writer.on("error", (err) => {
        writeErr = err;
      });

      const reader = response.body.getReader();
      let received = 0;
      let lastEmitAt = 0;

      try {
        while (true) {
          if (controller.signal.aborted) {
            await reader.cancel().catch(() => {});
            throw new DOMException("Download cancelled", "AbortError");
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (writeErr) throw writeErr;
          if (value && value.byteLength > 0) {
            if (!writer.write(Buffer.from(value))) {
              await new Promise<void>((resolve) => writer.once("drain", resolve));
            }
            received += value.byteLength;
            const now = Date.now();
            if (now - lastEmitAt >= 200) {
              lastEmitAt = now;
              const progress = Math.min(0.99, totalBytes > 0 ? received / totalBytes : 0);
              this.states.set(modelId, {
                info,
                status: "downloading",
                downloadProgress: progress,
                downloadedBytes: received,
                totalBytes,
              });
              this.emitProgress(modelId, "downloading", progress, {
                downloadedBytes: received,
                totalBytes,
              });
            }
          }
        }

        await new Promise<void>((resolve, reject) => {
          writer.end(() => resolve());
          writer.once("error", reject);
        });
        await writerClosed;
        if (writeErr) throw writeErr;

        await rename(partPath, targetPath);
      } catch (err) {
        await reader.cancel().catch(() => {});
        writer.destroy();
        await writerClosed;
        await unlink(partPath).catch(() => {});
        throw err;
      }

      const finished: VoiceLocalModelState = {
        info,
        status: "downloaded",
        downloadProgress: 1,
        downloadedBytes: received,
        totalBytes: received,
        localPath: targetPath,
      };
      this.states.set(modelId, finished);
      this.emitProgress(modelId, "downloaded", 1, {
        downloadedBytes: received,
        totalBytes: received,
      });
      return finished;
    } catch (err) {
      const aborted = controller.signal.aborted;
      const msg = aborted ? undefined : err instanceof Error ? err.message : String(err);
      const next: VoiceLocalModelState = {
        info,
        status: aborted ? "not-downloaded" : "error",
        error: msg,
      };
      this.states.set(modelId, next);
      this.emitProgress(modelId, next.status, 0, { error: msg });
      if (aborted) return next;
      throw err;
    } finally {
      this.activeDownloads.delete(modelId);
    }
  }

  cancelDownload(modelId: string): void {
    const controller = this.activeDownloads.get(modelId);
    if (controller) {
      controller.abort();
    }
  }

  async deleteModel(modelId: string): Promise<VoiceLocalModelState[]> {
    this.cancelDownload(modelId);
    if (this.loadedModelId === modelId) {
      this.unload();
    }
    const info = findLocalVoiceModel(modelId);
    if (info) {
      const targetDir = path.join(this.cacheDir, info.id);
      await rm(targetDir, { recursive: true, force: true }).catch(() => {});
    }
    this.refreshStatesFromDisk();
    return this.listModels();
  }

  private scheduleIdleUnload(): void {
    if (this.idleUnloadTimer) {
      clearTimeout(this.idleUnloadTimer);
      this.idleUnloadTimer = null;
    }
    if (this.disposed || !this.loadedModel) return;
    this.idleUnloadTimer = setTimeout(() => {
      this.idleUnloadTimer = null;
      this.unload();
    }, MODEL_IDLE_UNLOAD_MS);
    this.idleUnloadTimer.unref?.();
  }

  unload(): void {
    if (this.idleUnloadTimer) {
      clearTimeout(this.idleUnloadTimer);
      this.idleUnloadTimer = null;
    }
    if (this.loadedModel) {
      try {
        this.loadedModel.dispose?.();
      } catch {
        // best-effort cleanup
      }
    }
    const prevId = this.loadedModelId;
    this.loadedModel = null;
    this.loadedModelId = null;
    if (prevId) {
      const st = this.states.get(prevId);
      if (st?.status === "loaded") {
        this.states.set(prevId, { ...st, status: "downloaded" });
      }
    }
  }

  private async ensureLoaded(modelId: string): Promise<void> {
    if (this.loadedModelId === modelId && this.loadedModel) return;
    this.refreshStatesFromDisk();
    const state = this.states.get(modelId);
    if (!state?.localPath) {
      throw new Error(`LOCAL_MODEL_NOT_DOWNLOADED:${modelId}`);
    }

    this.unload();
    this.states.set(modelId, { ...state, status: "loading" });
    this.emitProgress(modelId, "loading", 1);

    try {
      const mod = (await import("transcribe-cpp")) as unknown as TranscribeCppModule;
      pinAsarUnpackedTranscribeLibrary(mod);
      const model = await mod.TranscribeModel.load(state.localPath);
      this.loadedModel = model;
      this.loadedModelId = modelId;
      this.states.set(modelId, { ...state, status: "loaded" });
      this.emitProgress(modelId, "loaded", 1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.states.set(modelId, { ...state, status: "error", error: msg });
      this.emitProgress(modelId, "error", 0, { error: msg });
      throw err;
    }
  }

  async transcribeWav(
    wavBytes: Buffer,
    language: string,
    preferredModelId: string,
  ): Promise<{ text: string; provider: string }> {
    this.refreshStatesFromDisk();
    // Use requested model if downloaded; otherwise auto-pick any downloaded local model before asking user to download
    let targetId = preferredModelId || "whisper-small";
    if (!this.states.get(targetId)?.localPath) {
      const anyDownloaded = [...this.states.values()].find((s) => Boolean(s.localPath));
      if (anyDownloaded) {
        targetId = anyDownloaded.info.id;
      } else {
        throw new Error(`LOCAL_MODEL_NOT_DOWNLOADED:${targetId}`);
      }
    }

    await this.ensureLoaded(targetId);
    const model = this.loadedModel;
    if (!model) {
      throw new Error(`Failed to load local voice model: ${targetId}`);
    }

    const pcm = parsePcm16WavToFloat32(wavBytes);
    const baseLang = (language || "zh-CN").toLowerCase().split("-")[0] || "zh";
    const result = await model.transcribe(pcm, { language: baseLang });
    this.scheduleIdleUnload();

    let text = (typeof result === "string" ? result : (result?.text ?? "")).trim();
    // Clean SenseVoice / Whisper special token artifacts like <|zh|><|NEUTRAL|><|Speech|>
    text = text.replace(/<\|[^|>]+\|>/g, "").trim();

    if (text && (language.toLowerCase() === "zh-cn" || baseLang === "zh")) {
      text = await toSimplifiedChinese(text);
    }
    return { text, provider: `local:${targetId}` };
  }

  dispose(): void {
    this.disposed = true;
    for (const ctrl of this.activeDownloads.values()) {
      ctrl.abort();
    }
    this.activeDownloads.clear();
    this.unload();
  }
}
