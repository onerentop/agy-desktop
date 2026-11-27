/**
 * Direct raw-PCM microphone recorder, linear resampler, automatic gain normalizer,
 * and PCM-16 mono WAV encoder.
 *
 * Captures Float32 PCM directly from Web Audio (bypassing MediaRecorder WebM/Opus
 * container muxing & decodeAudioData), making "Unable to decode audio data" impossible.
 */

export interface NormalizedPcmResult {
  samples: Float32Array;
  peak: number;
  rms: number;
}

export interface EncodedWavPayload {
  base64: string;
  peak: number;
  rms: number;
  durationSec: number;
}

export interface AudioInputOption {
  deviceId: string;
  label: string;
}

/**
 * Downsamples (or resamples) mono Float32 PCM cleanly using linear interpolation.
 */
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

/**
 * Measures peak/RMS amplitude, normalizes quiet microphone audio up to ~0.90 peak,
 * and pads leading/trailing silence so STT engines never clip boundary syllables.
 */
export function normalizeAndPadPcm(
  input: Float32Array,
  sampleRate: number,
  padSeconds = 0.3,
): NormalizedPcmResult {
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

  // Only amplify if audio is above noise floor to avoid boosting dead-mic static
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
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format = 1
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

export async function listAudioInputDevices(): Promise<AudioInputOption[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  const seen = new Set<string>();
  const result: AudioInputOption[] = [];
  for (const d of devices) {
    if (d.kind !== "audioinput" || !d.deviceId || seen.has(d.deviceId)) continue;
    seen.add(d.deviceId);
    result.push({
      deviceId: d.deviceId,
      label: d.label.trim() || `Microphone ${result.length + 1}`,
    });
  }
  return result;
}

export class PcmMicRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private muteGainNode: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private totalSamples = 0;
  private inputSampleRate = 48000;
  private stopped = false;

  activeDeviceLabel = "";

  async start(options?: {
    deviceId?: string;
    onLevel?: (rms: number) => void;
  }): Promise<{ deviceLabel: string; devices: AudioInputOption[] }> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new DOMException("No microphone device", "NotFoundError");
    }

    const baseAudioConstraints: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };

    let stream: MediaStream;
    const requestedId = options?.deviceId?.trim();
    if (requestedId) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { ...baseAudioConstraints, deviceId: { exact: requestedId } },
        });
      } catch {
        // Saved device may have been unplugged; fall back cleanly to system default
        stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudioConstraints });
      }
    } else {
      stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudioConstraints });
    }

    if (this.stopped) {
      for (const track of stream.getTracks()) track.stop();
      return { deviceLabel: "", devices: [] };
    }

    this.stream = stream;
    this.activeDeviceLabel = stream.getAudioTracks()[0]?.label?.trim() || "Default";
    this.chunks = [];
    this.totalSamples = 0;

    const ctx = new AudioContext();
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    this.audioCtx = ctx;
    this.inputSampleRate = ctx.sampleRate || 48000;

    const source = ctx.createMediaStreamSource(stream);
    // 4096 mono frames (~85ms @ 48kHz), routed through zero-gain node so Chromium pumps audio frames silently
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const muteGain = ctx.createGain();
    muteGain.gain.value = 0;

    processor.onaudioprocess = (ev) => {
      if (this.stopped) return;
      const inputData = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(inputData.length);
      copy.set(inputData);
      this.chunks.push(copy);
      this.totalSamples += copy.length;

      if (options?.onLevel) {
        let sumSq = 0;
        for (let i = 0; i < copy.length; i++) {
          const s = copy[i] ?? 0;
          sumSq += s * s;
        }
        options.onLevel(Math.sqrt(sumSq / copy.length));
      }
    };

    source.connect(processor);
    processor.connect(muteGain);
    muteGain.connect(ctx.destination);

    this.sourceNode = source;
    this.processorNode = processor;
    this.muteGainNode = muteGain;

    const devices = await listAudioInputDevices().catch(() => []);
    return { deviceLabel: this.activeDeviceLabel, devices };
  }

  stopAndEncode(targetSampleRate = 16000): EncodedWavPayload {
    const merged = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const chunk of this.chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    const sampleRate = this.inputSampleRate;
    const durationSec = sampleRate > 0 ? merged.length / sampleRate : 0;

    this.dispose();

    const resampled = downsamplePcm(merged, sampleRate, targetSampleRate);
    const { samples, peak, rms } = normalizeAndPadPcm(resampled, targetSampleRate, 0.3);
    const wavBytes = encodePcm16Wav(samples, targetSampleRate);

    return {
      base64: uint8ToBase64(wavBytes),
      peak,
      rms,
      durationSec,
    };
  }

  dispose(): void {
    this.stopped = true;
    try {
      this.processorNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.muteGainNode?.disconnect();
    } catch {
      // ignore
    }
    if (this.processorNode) {
      this.processorNode.onaudioprocess = null;
    }
    this.processorNode = null;
    this.sourceNode = null;
    this.muteGainNode = null;

    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.chunks = [];
    this.totalSamples = 0;
  }
}
