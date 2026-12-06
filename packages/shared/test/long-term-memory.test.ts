import { describe, expect, it } from "vitest";
import {
  AppConfigSchema,
  DEFAULT_MEMORY_BOT_ID,
  evaluateRemoteRpcAccess,
  LongTermMemoryConfigSchema,
  MEMORY_BOT_DISPOSITION_PRESETS,
  MEMORY_BOT_PERSONA_TEMPLATES,
  MemoryBotDispositionSchema,
  ProjectSchema,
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
      expect(tpl.zh.name.length).toBeGreaterThan(0);
      expect(tpl.en.name.length).toBeGreaterThan(0);
      expect(tpl.zh.systemPrompt.length).toBeGreaterThan(0);
      expect(tpl.en.systemPrompt.length).toBeGreaterThan(0);
    }
    for (const preset of MEMORY_BOT_DISPOSITION_PRESETS) {
      expect(() => MemoryBotDispositionSchema.parse(preset.disposition)).not.toThrow();
    }
  });
});
