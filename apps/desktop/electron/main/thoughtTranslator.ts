const MAX_CACHE_ENTRIES = 500;
const TRANSLATE_TIMEOUT_MS = 5_000;
const MAX_CHUNK_CHARS = 2_200;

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

export type ThoughtTranslateFetcher = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

async function defaultFetch(
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
): Promise<{ ok: boolean; json: () => Promise<unknown> }> {
  return await globalThis.fetch(url, init);
}

export class ThoughtTranslatorService {
  private readonly cache = new Map<string, string>();
  private readonly inFlight = new Map<string, Promise<{ text: string; translated: boolean }>>();
  private readonly fetcher: ThoughtTranslateFetcher;

  constructor(options?: { fetcher?: ThoughtTranslateFetcher }) {
    this.fetcher = options?.fetcher ?? defaultFetch;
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
      const translatedChunks = await Promise.all(
        chunks.map((chunk) => this.translateChunk(chunk, targetLang)),
      );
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

  private async translateChunk(chunk: string, targetLang: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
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
        throw new Error("Translation HTTP request failed");
      }
      const data = (await res.json()) as unknown;
      if (!Array.isArray(data) || !Array.isArray(data[0])) {
        throw new Error("Unexpected translation response format");
      }
      let out = "";
      for (const seg of data[0]) {
        if (Array.isArray(seg) && typeof seg[0] === "string") {
          out += seg[0];
        }
      }
      return out || chunk;
    } finally {
      clearTimeout(timer);
    }
  }
}
