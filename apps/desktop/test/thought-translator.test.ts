import { describe, expect, it, vi } from "vitest";
import {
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
});
