import { describe, expect, it } from "vitest";
import {
  buildBotDraftMetaPrompt,
  generateBotDraftWithFallback,
} from "../src/memory/botDraftGenerator.ts";

describe("botDraftGenerator", () => {
  it("builds localized meta-prompts for zh and en", () => {
    const zh = buildBotDraftMetaPrompt({
      name: "雅思口语考官",
      description: "模拟 Part 1-3 对话并逐句打分",
      locale: "zh-CN",
    });
    expect(zh).toContain("雅思口语考官");
    expect(zh).toContain("JSON");

    const en = buildBotDraftMetaPrompt({
      name: "IELTS Examiner",
      locale: "en-US",
    });
    expect(en).toContain("IELTS Examiner");
    expect(en).toContain("JSON");
  });

  it("parses fenced JSON from AI runner and clamps disposition bounds", async () => {
    const res = await generateBotDraftWithFallback(
      { name: "雅思口语考官", description: "逐句纠错打分", locale: "zh-CN" },
      async () => ({
        modelId: "gemini-flash",
        text: [
          "Here is the generated persona:",
          "```json",
          JSON.stringify({
            description: "严格但有针对性的雅思口语模拟考官，专注流利度与地道表达纠错。",
            systemPrompt:
              "你是用户的专属雅思口语模拟考官。严格对照官方四项评分标准（流利度、词汇、语法、发音建议），在每轮回答后先给分数区间再逐句点出中式表达并给高分替换。",
            mission: "记录用户的目标分数、常犯语法错误、薄弱话题与已掌握的高分表达。",
            starterPrompts: [
              "开始一场 5 分钟雅思 Part 2 模拟考并按四项标准打分",
              "帮我把这段口语草稿改写得更自然地道",
              "复盘你记住的我的高频口语失分点",
            ],
            disposition: { skepticism: 9, literalism: 4, empathy: 0 },
          }),
          "```",
        ].join("\n"),
      }),
    );

    expect(res.source).toBe("ai");
    expect(res.modelId).toBe("gemini-flash");
    expect(res.systemPrompt).toContain("雅思口语模拟考官");
    expect(res.starterPrompts).toHaveLength(3);
    expect(res.disposition).toEqual({ skepticism: 5, literalism: 4, empathy: 1 });
  });

  it("falls back gracefully to L1 local draft when AI fails or returns invalid JSON", async () => {
    const invalidJsonRes = await generateBotDraftWithFallback(
      { name: "合同审核顾问", locale: "zh-CN" },
      async () => ({ modelId: "test-model", text: "not json at all" }),
    );
    expect(invalidJsonRes.source).toBe("local_fallback");
    expect(invalidJsonRes.systemPrompt).toContain("合同审核顾问");
    expect(invalidJsonRes.starterPrompts).toHaveLength(3);

    const errorRes = await generateBotDraftWithFallback(
      { name: "合同审核顾问", locale: "zh-CN" },
      async () => {
        throw new Error("timeout");
      },
    );
    expect(errorRes.source).toBe("local_fallback");
    expect(errorRes.fallbackReason).toContain("timeout");
    expect(errorRes.systemPrompt).toContain("合同审核顾问");
  });
});
