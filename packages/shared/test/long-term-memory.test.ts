import { describe, expect, it } from "vitest";
import {
  AppConfigSchema,
  buildAutoBotDraft,
  DEFAULT_MEMORY_BOT_ID,
  evaluateRemoteRpcAccess,
  extractMemoryAttributionFromPayload,
  GenerateBotDraftInputSchema,
  generateMemoryBotId,
  getBotStarterPrompts,
  LongTermMemoryConfigSchema,
  MEMORY_BOT_DISPOSITION_PRESETS,
  MEMORY_BOT_PERSONA_TEMPLATES,
  MemoryBotDispositionSchema,
  MemoryBotProfileSchema,
  ProjectSchema,
  parseStarterPromptsDraft,
  previewBotBankId,
  resolveBotBankId,
  resolveProjectBankId,
  SessionSchema,
  sanitizeMemoryBankSegment,
} from "../src/index.ts";

describe("longTermMemory shared contract", () => {
  it("provides sensible defaults on AppConfigSchema", () => {
    const cfg = AppConfigSchema.parse({});
    expect(cfg.longTermMemory.enabled).toBe(false);
    expect(cfg.longTermMemory.provider).toBe("hindsight");
    expect(cfg.longTermMemory.autoRecall).toBe(true);
    expect(cfg.longTermMemory.autoRetain).toBe(true);
    expect(cfg.longTermMemory.mcpToolsEnabled).toBe(true);
    expect(cfg.longTermMemory.defaultBotId).toBe(DEFAULT_MEMORY_BOT_ID);
    expect(cfg.longTermMemory.bots.length).toBeGreaterThanOrEqual(1);
    expect(cfg.longTermMemory.bots[0]?.id).toBe(DEFAULT_MEMORY_BOT_ID);
  });

  it("sanitizes and resolves bot/project bank ids", () => {
    expect(sanitizeMemoryBankSegment(" My Repo / Core #1 ")).toBe("my-repo-core-1");
    expect(sanitizeMemoryBankSegment("   ")).toBe("default");
    expect(resolveBotBankId({ id: "assistant", bankId: "" }, "agy")).toBe("agy-bot-assistant");
    expect(resolveBotBankId({ id: "assistant", bankId: "Custom Bank!" }, "agy")).toBe(
      "custom-bank",
    );
    expect(resolveProjectBankId({ id: "proj-1", longTermMemoryBankId: null }, "agy")).toBe(
      "agy-project-proj-1",
    );
    expect(
      resolveProjectBankId({ id: "proj-1", longTermMemoryBankId: "team-shared-bank" }, "agy"),
    ).toBe("team-shared-bank");
  });

  it("hashes non-ASCII custom bank ids deterministically without colliding onto default", () => {
    const architect = sanitizeMemoryBankSegment("架构师");
    const coach = sanitizeMemoryBankSegment("生活助理");
    expect(architect).toMatch(/^u-[0-9a-f]{8}$/);
    expect(coach).toMatch(/^u-[0-9a-f]{8}$/);
    expect(architect).not.toBe("default");
    expect(architect).not.toBe(coach);
    expect(sanitizeMemoryBankSegment("架构师")).toBe(architect);
    expect(resolveBotBankId({ id: "b1", bankId: "架构师" }, "agy")).toBe(architect);
    expect(resolveBotBankId({ id: "b2", bankId: "生活助理" }, "agy")).toBe(coach);

    const zhBotId = generateMemoryBotId("技术架构师");
    expect(zhBotId).toMatch(/^u-[0-9a-f]{8}-[a-z0-9]{4}$/);
    const zhDefaultBank = resolveBotBankId({ id: zhBotId, bankId: "" }, "agy");
    expect(zhDefaultBank).not.toContain("-bot-bot-");
    expect(zhDefaultBank).toMatch(/^agy-bot-u-[0-9a-f]{8}-[a-z0-9]{4}$/);

    const enBotId = generateMemoryBotId("Code Reviewer");
    expect(enBotId).toMatch(/^code-reviewer-[a-z0-9]{4}$/);
    expect(previewBotBankId("技术架构师", "", "agy")).toMatch(/^agy-bot-u-[0-9a-f]{8}-xxxx$/);
    expect(previewBotBankId("技术架构师", "hermes", "agy")).toBe("hermes");
  });

  it("defaults ProjectSchema and SessionSchema memory fields cleanly", () => {
    const proj = ProjectSchema.parse({
      id: "p1",
      name: "demo",
      rootPath: "/tmp/demo",
      pinned: false,
      archived: false,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    expect(proj.longTermMemoryEnabled ?? false).toBe(false);
    expect(proj.longTermMemoryBankId ?? null).toBeNull();
    expect(proj.shareBotMemory ?? false).toBe(false);

    const session = SessionSchema.parse({
      id: "s1",
      projectId: null,
      title: "Bot Chat",
      acpSessionId: null,
      mode: "agent",
      permissionMode: "ask",
      modelId: null,
      thoughtLevel: null,
      pinned: false,
      archived: false,
      createdAt: 1,
      updatedAt: 1,
    });
    expect(session.botId ?? null).toBeNull();
    expect(session.memoryPaused ?? false).toBe(false);
  });

  it("validates timeout bounds and read-only remote RPC policy", () => {
    const parsed = LongTermMemoryConfigSchema.parse({ recallTimeoutMs: 2500 });
    expect(parsed.recallTimeoutMs).toBe(2500);
    expect(evaluateRemoteRpcAccess("longTermMemory:getSecretState", false).allowed).toBe(true);
    expect(evaluateRemoteRpcAccess("longTermMemory:recall", false).allowed).toBe(true);
    expect(evaluateRemoteRpcAccess("longTermMemory:saveApiKey", false).allowed).toBe(false);
    expect(evaluateRemoteRpcAccess("longTermMemory:saveApiKey", true).allowed).toBe(true);
  });

  it("exports valid shared persona templates and disposition presets", () => {
    expect(MEMORY_BOT_PERSONA_TEMPLATES).toHaveLength(5);
    expect(MEMORY_BOT_DISPOSITION_PRESETS).toHaveLength(5);
    for (const tpl of MEMORY_BOT_PERSONA_TEMPLATES) {
      expect(() => MemoryBotDispositionSchema.parse(tpl.disposition)).not.toThrow();
      for (const copy of [tpl.zh, tpl.en]) {
        expect(copy.name.length).toBeGreaterThan(0);
        expect(copy.systemPrompt.length).toBeGreaterThan(150);
        expect(copy.mission.length).toBeGreaterThan(30);
        expect(copy.starterPrompts).toHaveLength(3);
        expect(() =>
          MemoryBotProfileSchema.parse({
            id: tpl.id,
            name: copy.name,
            description: copy.description,
            systemPrompt: copy.systemPrompt,
            mission: copy.mission,
            starterPrompts: [...copy.starterPrompts],
            disposition: tpl.disposition,
          }),
        ).not.toThrow();
      }
    }
    for (const preset of MEMORY_BOT_DISPOSITION_PRESETS) {
      expect(() => MemoryBotDispositionSchema.parse(preset.disposition)).not.toThrow();
    }
  });

  it("parses MemoryAttribution safely from TranscriptBlock payload", () => {
    expect(extractMemoryAttributionFromPayload({ text: "plain message" })).toBeNull();
    expect(
      extractMemoryAttributionFromPayload({
        text: "empty",
        memoryAttribution: { recalledCount: 0, mentalModelCount: 0, items: [] },
      }),
    ).toBeNull();
    const parsed = extractMemoryAttributionFromPayload({
      text: "hello",
      memoryAttribution: {
        recalledCount: 2,
        mentalModelCount: 1,
        mentalModelNames: ["User Profile"],
        bankIds: ["hermes"],
        items: [
          {
            id: "m1",
            text: "Prefers pnpm",
            type: "fact",
            bankId: "hermes",
            source: "bot",
            score: 0.88,
          },
        ],
      },
    });
    expect(parsed?.recalledCount).toBe(2);
    expect(parsed?.mentalModelNames).toEqual(["User Profile"]);
    expect(parsed?.items[0]?.text).toBe("Prefers pnpm");
  });

  it("generates role-tailored bilingual starter prompts for bots", () => {
    const zhArch = getBotStarterPrompts(
      {
        id: "architect-1",
        name: "技术架构师",
        description: "系统架构评审",
        mission: "工程规范",
        disposition: { skepticism: 5, literalism: 5, empathy: 1 },
      },
      "zh-CN",
    );
    expect(zhArch).toHaveLength(3);
    expect(zhArch[0]).toContain("架构");

    const enCoach = getBotStarterPrompts(
      {
        id: "review-coach",
        name: "Review Coach",
        description: "Retrospectives",
        mission: "Challenge plans",
        disposition: { skepticism: 5, literalism: 3, empathy: 2 },
      },
      "en-US",
    );
    expect(enCoach).toHaveLength(3);
    expect(enCoach[0]?.toLowerCase()).toContain("stress-test");

    // Custom starterPrompts override role fallback and parseStarterPromptsDraft dedupes & caps at 6
    const parsedDraft = parseStarterPromptsDraft(
      "  第一条\n\n第一条\n第二条\n第三条\n第四条\n第五条\n第六条\n第七条会被截断",
    );
    expect(parsedDraft).toEqual(["第一条", "第二条", "第三条", "第四条", "第五条", "第六条"]);
    expect(
      getBotStarterPrompts({
        id: "custom-1",
        name: "技术架构师",
        description: "",
        mission: "",
        disposition: { skepticism: 5, literalism: 5, empathy: 1 },
        starterPrompts: ["自定义开场白 A", "自定义开场白 B"],
      }),
    ).toEqual(["自定义开场白 A", "自定义开场白 B"]);
  });

  it("synthesizes L1 auto Bot drafts for both template-matched and custom roles", () => {
    const matched = buildAutoBotDraft({
      name: "Rust 后端架构师",
      description: "专注高并发与内存安全评审",
      locale: "zh-CN",
    });
    expect(matched.matchedTemplateId).toBe("tech-architect");
    expect(matched.systemPrompt).toContain("Rust 后端架构师");
    expect(matched.systemPrompt).toContain("高并发与内存安全评审");
    expect(matched.starterPrompts).toHaveLength(3);
    expect(matched.disposition).toEqual({ skepticism: 5, literalism: 5, empathy: 1 });

    const customZh = buildAutoBotDraft({
      name: "雅思口语考官",
      description: "按真实考场逐句纠错打分",
      locale: "zh-CN",
    });
    expect(customZh.matchedTemplateId).toBeNull();
    expect(customZh.systemPrompt).toContain("雅思口语考官");
    expect(customZh.systemPrompt).toContain("按真实考场逐句纠错打分");
    expect(customZh.mission).toContain("雅思口语考官");
    expect(customZh.starterPrompts).toHaveLength(3);
    expect(customZh.disposition).toEqual({ skepticism: 4, literalism: 4, empathy: 2 });

    const customEn = buildAutoBotDraft({
      name: "Nutrition Coach",
      locale: "en-US",
    });
    expect(customEn.matchedTemplateId).toBeNull();
    expect(customEn.systemPrompt).toContain("Nutrition Coach");
    expect(customEn.starterPrompts).toHaveLength(3);

    expect(evaluateRemoteRpcAccess("longTermMemory:generateBotDraft", false).allowed).toBe(false);
    expect(evaluateRemoteRpcAccess("longTermMemory:generateBotDraft", true).allowed).toBe(true);
    expect(
      GenerateBotDraftInputSchema.parse({ name: "  雅思口语考官  ", locale: "zh-CN" }).name,
    ).toBe("雅思口语考官");
  });
});
