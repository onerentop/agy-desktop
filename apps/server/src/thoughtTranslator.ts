import fs from "node:fs";
import path from "node:path";
import { proxyFetch } from "./networkProxy.ts";

const MAX_CACHE_ENTRIES = 800;
const TRANSLATE_TIMEOUT_MS = 5_000;
const MAX_CHUNK_CHARS = 2_200;
const MYMEMORY_MAX_CHUNK_CHARS = 450;
const MAX_CONCURRENT_REQUESTS = 2;
const RATE_LIMIT_COOLDOWN_MS = 3 * 60 * 1000;
const CACHE_FLUSH_DEBOUNCE_MS = 1_500;

type TranslatorProviderId = "google-clients5" | "google-gtx" | "mymemory";

const PROVIDER_ORDER: readonly TranslatorProviderId[] = [
  "google-clients5",
  "google-gtx",
  "mymemory",
];

/**
 * Determines whether a thinking block is predominantly non-Chinese English/Latin text
 * that benefits from automatic translation into Simplified Chinese.
 */
export function shouldTranslateThoughtToZh(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 12) return false;
  let latinLetters = 0;
  let cjkChars = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) {
      cjkChars += 1;
    } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      latinLetters += 1;
    }
  }
  if (latinLetters < 12) return false;
  const totalAlpha = latinLetters + cjkChars;
  if (totalAlpha === 0) return false;
  // Already primarily Chinese (e.g. Claude / DeepSeek native Chinese thinking)
  return cjkChars / totalAlpha < 0.18;
}

/**
 * Replaces inline backtick code spans and file-path-like tokens with opaque placeholders
 * so machine translation does not mangle filenames, symbols, or CLI flags.
 */
export function protectCodeTokens(text: string): { masked: string; tokens: string[] } {
  const tokens: string[] = [];
  const stash = (match: string): string => {
    const idx = tokens.length;
    tokens.push(match);
    return `[[CODE_${idx}]]`;
  };

  // 1. Backtick inline code spans
  let masked = text.replace(/`[^`\r\n]{1,160}`/g, stash);
  // 2. Relative/absolute file paths & filenames with common code extensions
  masked = masked.replace(
    /\b(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\b|\b[A-Za-z0-9_-]+\.(?:tsx?|jsx?|mjs|cjs|json|rs|py|md|css|html|sqlite|toml|ya?ml)\b/g,
    stash,
  );
  return { masked, tokens };
}

export function restoreCodeTokens(text: string, tokens: readonly string[]): string {
  if (tokens.length === 0) return text;
  return text.replace(/\[\[\s*CODE\s*_\s*(\d+)\s*\]\]/gi, (full, rawIdx: string) => {
    const idx = Number.parseInt(rawIdx, 10);
    return Number.isInteger(idx) && idx >= 0 && idx < tokens.length ? (tokens[idx] ?? full) : full;
  });
}

export function splitTextForTranslation(text: string, maxChunkChars = MAX_CHUNK_CHARS): string[] {
  if (text.length <= maxChunkChars) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > maxChunkChars) {
    const windowStr = rest.slice(0, maxChunkChars);
    let splitAt = windowStr.lastIndexOf("\n");
    if (splitAt < maxChunkChars * 0.4) {
      splitAt = Math.max(
        windowStr.lastIndexOf(". "),
        windowStr.lastIndexOf("! "),
        windowStr.lastIndexOf("? "),
      );
      if (splitAt > 0) splitAt += 1;
    }
    if (splitAt < maxChunkChars * 0.3) {
      splitAt = windowStr.lastIndexOf(" ");
    }
    if (splitAt <= 0) {
      splitAt = maxChunkChars;
    }
    chunks.push(rest.slice(0, splitAt));
    rest = rest.slice(splitAt);
  }
  if (rest.length > 0) chunks.push(rest);
  return chunks;
}

/**
 * Parses Google Translate responses from both `clients5/translate_a/t` (`[["zh", "en"]]` or `["zh"]`)
 * and `translate_a/single` (`[[["zh", "orig", ...], ...]]`).
 */
export function parseGoogleTranslatePayload(data: unknown): string | null {
  if (!Array.isArray(data) || data.length === 0) return null;
  const first = data[0];
  if (typeof first === "string") {
    return data.filter((item): item is string => typeof item === "string").join("");
  }
  if (Array.isArray(first)) {
    // Format A: `translate_a/single` -> `[[[translated, original, ...], ...], ...]`
    if (Array.isArray(first[0])) {
      let out = "";
      for (const seg of first) {
        if (Array.isArray(seg) && typeof seg[0] === "string") {
          out += seg[0];
        }
      }
      return out || null;
    }
    // Format B: `clients5/translate_a/t` -> `[["translated", "en"], ...]`
    let out = "";
    for (const seg of data) {
      if (Array.isArray(seg) && typeof seg[0] === "string") {
        out += seg[0];
      }
    }
    return out || null;
  }
  return null;
}

export type ThoughtTranslateFetcher = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
  },
) => Promise<{ ok: boolean; status?: number; json: () => Promise<unknown> }>;

async function defaultFetch(
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
  },
): Promise<{ ok: boolean; status?: number; json: () => Promise<unknown> }> {
  return await proxyFetch(url, init);
}

class HttpStatusError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class ThoughtTranslatorService {
  private readonly cache = new Map<string, string>();
  private readonly inFlight = new Map<string, Promise<{ text: string; translated: boolean }>>();
  private readonly fetcher: ThoughtTranslateFetcher;
  private readonly cacheFilePath: string | null;
  private readonly providerCooldownUntil = new Map<TranslatorProviderId, number>();
  private readonly maxConcurrent: number;
  private activeRequests = 0;
  private readonly waitQueue: Array<() => void> = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options?: {
    fetcher?: ThoughtTranslateFetcher;
    cacheFilePath?: string | null;
    maxConcurrent?: number;
  }) {
    this.fetcher = options?.fetcher ?? defaultFetch;
    this.cacheFilePath = options?.cacheFilePath?.trim() || null;
    this.maxConcurrent = Math.max(1, options?.maxConcurrent ?? MAX_CONCURRENT_REQUESTS);
    this.loadPersistentCache();
  }

  private loadPersistentCache(): void {
    if (!this.cacheFilePath) return;
    try {
      if (!fs.existsSync(this.cacheFilePath)) return;
      const raw = fs.readFileSync(this.cacheFilePath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return;
      for (const entry of parsed.slice(-MAX_CACHE_ENTRIES)) {
        if (
          Array.isArray(entry) &&
          typeof entry[0] === "string" &&
          typeof entry[1] === "string" &&
          entry[0].length > 0 &&
          entry[1].length > 0
        ) {
          this.cache.set(entry[0], entry[1]);
        }
      }
    } catch {
      // Ignore corrupt or unreadable cache file
    }
  }

  private schedulePersistCache(): void {
    if (!this.cacheFilePath) return;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushCacheToDisk();
    }, CACHE_FLUSH_DEBOUNCE_MS);
  }

  flushCacheToDisk(): void {
    if (!this.cacheFilePath) return;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      const dir = path.dirname(this.cacheFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${this.cacheFilePath}.tmp`;
      const entries = [...this.cache.entries()].slice(-MAX_CACHE_ENTRIES);
      fs.writeFileSync(tmpPath, JSON.stringify(entries), "utf8");
      fs.renameSync(tmpPath, this.cacheFilePath);
    } catch {
      // Best-effort cache persistence
    }
  }

  private async withConcurrencySlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeRequests >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.waitQueue.push(resolve);
      });
    }
    this.activeRequests += 1;
    try {
      return await task();
    } finally {
      this.activeRequests -= 1;
      const next = this.waitQueue.shift();
      if (next) next();
    }
  }

  private getCached(key: string): string | undefined {
    const hit = this.cache.get(key);
    if (hit !== undefined) {
      // Refresh LRU order
      this.cache.delete(key);
      this.cache.set(key, hit);
    }
    return hit;
  }

  private setCached(key: string, value: string): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, value);
    this.schedulePersistCache();
  }

  async translateThought(
    rawText: string,
    targetLang = "zh-CN",
  ): Promise<{ text: string; translated: boolean }> {
    const text = rawText ?? "";
    if (!text.trim()) {
      return { text, translated: false };
    }
    const normalizedTarget = targetLang.trim() || "zh-CN";
    if (normalizedTarget.toLowerCase().startsWith("zh") && !shouldTranslateThoughtToZh(text)) {
      return { text, translated: false };
    }

    const cacheKey = `${normalizedTarget}::${text}`;
    const cached = this.getCached(cacheKey);
    if (cached !== undefined) {
      return { text: cached, translated: true };
    }

    const existingPromise = this.inFlight.get(cacheKey);
    if (existingPromise) {
      return await existingPromise;
    }

    const promise = this.runTranslate(text, normalizedTarget, cacheKey).finally(() => {
      this.inFlight.delete(cacheKey);
    });
    this.inFlight.set(cacheKey, promise);
    return await promise;
  }

  private async runTranslate(
    text: string,
    targetLang: string,
    cacheKey: string,
  ): Promise<{ text: string; translated: boolean }> {
    try {
      const { masked, tokens } = protectCodeTokens(text);
      const chunks = splitTextForTranslation(masked);
      const translatedChunks: string[] = [];
      for (const chunk of chunks) {
        const translatedChunk = await this.withConcurrencySlot(() =>
          this.translateChunkWithFallback(chunk, targetLang),
        );
        translatedChunks.push(translatedChunk);
      }
      const joined = restoreCodeTokens(translatedChunks.join(""), tokens).trim();
      if (!joined || joined === text.trim()) {
        return { text, translated: false };
      }
      this.setCached(cacheKey, joined);
      return { text: joined, translated: true };
    } catch {
      return { text, translated: false };
    }
  }

  private isProviderCoolingDown(provider: TranslatorProviderId): boolean {
    const until = this.providerCooldownUntil.get(provider);
    if (until === undefined) return false;
    if (Date.now() >= until) {
      this.providerCooldownUntil.delete(provider);
      return false;
    }
    return true;
  }

  private markProviderRateLimited(provider: TranslatorProviderId): void {
    this.providerCooldownUntil.set(provider, Date.now() + RATE_LIMIT_COOLDOWN_MS);
  }

  private async translateChunkWithFallback(chunk: string, targetLang: string): Promise<string> {
    let lastError: unknown = null;
    const candidates = PROVIDER_ORDER.filter((p) => !this.isProviderCoolingDown(p));
    const ordered = candidates.length > 0 ? candidates : [...PROVIDER_ORDER];

    for (const provider of ordered) {
      try {
        return await this.translateChunkViaProvider(provider, chunk, targetLang);
      } catch (err) {
        lastError = err;
        if (err instanceof HttpStatusError && (err.status === 429 || err.status === 403)) {
          this.markProviderRateLimited(provider);
        }
      }
    }
    throw lastError ?? new Error("All translation providers failed");
  }

  private async translateChunkViaProvider(
    provider: TranslatorProviderId,
    chunk: string,
    targetLang: string,
  ): Promise<string> {
    if (provider === "mymemory") {
      return await this.translateViaMyMemory(chunk, targetLang);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);
    try {
      const url =
        provider === "google-clients5"
          ? `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(
              targetLang,
            )}`
          : `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
              targetLang,
            )}&dt=t`;
      const body = new URLSearchParams({ q: chunk }).toString();
      const res = await this.fetcher(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
          "User-Agent": "Mozilla/5.0",
        },
        body,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new HttpStatusError(res.status ?? 500, `Translation HTTP ${res.status ?? "error"}`);
      }
      const data = (await res.json()) as unknown;
      const parsed = parseGoogleTranslatePayload(data);
      if (!parsed) {
        throw new Error("Unexpected Google translation response format");
      }
      return parsed;
    } finally {
      clearTimeout(timer);
    }
  }

  private async translateViaMyMemory(chunk: string, targetLang: string): Promise<string> {
    const subChunks = splitTextForTranslation(chunk, MYMEMORY_MAX_CHUNK_CHARS);
    const outParts: string[] = [];
    for (const sub of subChunks) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);
      try {
        const params = new URLSearchParams({
          q: sub,
          langpair: `en|${targetLang}`,
        });
        const url = `https://api.mymemory.translated.net/get?${params.toString()}`;
        const res = await this.fetcher(url, {
          method: "GET",
          headers: {
            "User-Agent": "Mozilla/5.0",
          },
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new HttpStatusError(res.status ?? 500, `MyMemory HTTP ${res.status ?? "error"}`);
        }
        const data = (await res.json()) as {
          responseStatus?: number;
          responseData?: { translatedText?: string };
        };
        if (data.responseStatus === 429) {
          throw new HttpStatusError(429, "MyMemory quota exceeded");
        }
        const translated = data.responseData?.translatedText?.trim();
        if (!translated) {
          throw new Error("Empty MyMemory translation response");
        }
        outParts.push(translated);
      } finally {
        clearTimeout(timer);
      }
    }
    return outParts.join("");
  }
}
