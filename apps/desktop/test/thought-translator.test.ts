import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  parseGoogleTranslatePayload,
  protectCodeTokens,
  restoreCodeTokens,
  shouldTranslateThoughtToZh,
  splitTextForTranslation,
  ThoughtTranslatorService,
} from "../electron/main/thoughtTranslator.ts";

describe("ThoughtTranslatorService (auto-translate English thought summaries to Chinese)", () => {
  it("detects predominantly English thoughts and skips already-Chinese thoughts", () => {
    expect(
      shouldTranslateThoughtToZh(
        "Inspecting TurnProcessDisclosure.tsx to verify scroll pinning behavior.",
      ),
    ).toBe(true);
    expect(
      shouldTranslateThoughtToZh("正在检查 TurnProcessDisclosure.tsx 的滚动贴底逻辑并准备修复。"),
    ).toBe(false);
    expect(shouldTranslateThoughtToZh("short")).toBe(false);
  });

  it("protects inline backtick code spans and file paths during translation and restores them cleanly", () => {
    const src =
      "Checking `autoTranslateThinking` inside apps/desktop/src/features/chat/TurnProcessDisclosure.tsx and domain.ts.";
    const { masked, tokens } = protectCodeTokens(src);
    expect(masked).not.toContain("autoTranslateThinking");
    expect(masked).not.toContain("TurnProcessDisclosure.tsx");
    expect(masked).not.toContain("domain.ts");
    expect(tokens).toHaveLength(3);

    const simulatedTranslated = masked
      .replace("Checking", "正在检查")
      .replace("inside", "位于")
      .replace("and", "以及");
    const restored = restoreCodeTokens(simulatedTranslated, tokens);
    expect(restored).toBe(
      "正在检查 `autoTranslateThinking` 位于 apps/desktop/src/features/chat/TurnProcessDisclosure.tsx 以及 domain.ts.",
    );
  });

  it("splits long text cleanly and deduplicates/caches translation requests with safe fallback", async () => {
    const chunks = splitTextForTranslation(
      `${"Sentence one. ".repeat(30)}\n${"Sentence two. ".repeat(30)}`,
      200,
    );
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.join("")).toBe(`${"Sentence one. ".repeat(30)}\n${"Sentence two. ".repeat(30)}`);

    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [[["组件检查显示系统提示词未同步。", "orig", null, null]]],
    });
    const svc = new ThoughtTranslatorService({ fetcher });
    const sample =
      "Component inspection reveals that localized system prompts were bypassed by hardcoded defaults.";

    // Concurrent calls for identical text deduplicate to a single network call
    const [r1, r2] = await Promise.all([
      svc.translateThought(sample, "zh-CN"),
      svc.translateThought(sample, "zh-CN"),
    ]);
    expect(r1).toEqual({ text: "组件检查显示系统提示词未同步。", translated: true });
    expect(r2).toEqual(r1);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Subsequent call hits LRU cache with zero extra fetches
    const r3 = await svc.translateThought(sample, "zh-CN");
    expect(r3.translated).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Already Chinese text skips translation entirely
    const zh = await svc.translateThought("已确认所有单测全部通过，准备提交代码。", "zh-CN");
    expect(zh).toEqual({ text: "已确认所有单测全部通过，准备提交代码。", translated: false });
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Network error falls back silently to original English text
    const failingSvc = new ThoughtTranslatorService({
      fetcher: vi.fn().mockRejectedValue(new Error("offline")),
    });
    const fallback = await failingSvc.translateThought(sample, "zh-CN");
    expect(fallback).toEqual({ text: sample, translated: false });
  });

  it("fails over across providers on HTTP 429, cools down rate-limited provider, and persists disk cache", async () => {
    expect(parseGoogleTranslatePayload([["第一行\n第二行", "en"]])).toBe("第一行\n第二行");
    expect(
      parseGoogleTranslatePayload([
        [
          ["分段A", "A"],
          ["分段B", "B"],
        ],
      ]),
    ).toBe("分段A分段B");

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-thought-cache-"));
    const cacheFilePath = path.join(dir, "thought-translations-cache.json");
    try {
      const calledUrls: string[] = [];
      const fetcher = vi.fn(async (url: string) => {
        calledUrls.push(url);
        if (url.includes("clients5.google.com")) {
          return { ok: false, status: 429, json: async () => ({}) };
        }
        if (url.includes("translate.googleapis.com")) {
          return { ok: false, status: 429, json: async () => ({}) };
        }
        // Fallback #3: MyMemory succeeds
        return {
          ok: true,
          status: 200,
          json: async () => ({
            responseStatus: 200,
            responseData: { translatedText: "主源限流时已自动切换到备用翻译源。" },
          }),
        };
      });

      const svc1 = new ThoughtTranslatorService({ fetcher, cacheFilePath });
      const text1 =
        "Primary translation endpoint hit HTTP 429 so we automatically fall back to MyMemory.";
      const res1 = await svc1.translateThought(text1, "zh-CN");
      expect(res1).toEqual({
        text: "主源限流时已自动切换到备用翻译源。",
        translated: true,
      });
      expect(calledUrls).toHaveLength(3);

      // Subsequent request with new text skips cooled-down Google providers and goes straight to MyMemory
      calledUrls.length = 0;
      const text2 =
        "Second thought block should skip rate-limited Google endpoints immediately without waiting.";
      const res2 = await svc1.translateThought(text2, "zh-CN");
      expect(res2.translated).toBe(true);
      expect(calledUrls).toHaveLength(1);
      expect(calledUrls[0]).toContain("api.mymemory.translated.net");

      // Persist cache and verify a freshly constructed instance hits disk cache with 0 network calls
      svc1.flushCacheToDisk();
      const coldFetcher = vi.fn();
      const svc2 = new ThoughtTranslatorService({ fetcher: coldFetcher, cacheFilePath });
      const resCached = await svc2.translateThought(text1, "zh-CN");
      expect(resCached).toEqual(res1);
      expect(coldFetcher).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
