import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  type AppConfig,
  AppConfigSchema,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotProfile,
  type Session,
  type SkillEntry,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildBotPersonaPromptBlock,
  composeSessionSystemPromptAppend,
} from "../src/agentBridge/botTurnHelpers.ts";
import { EventTriggerService } from "../src/eventTriggerService.ts";
import { distillSkillFromSession } from "../src/extensions/skillDistiller.ts";
import type { RustHostClient } from "../src/hostClient.ts";
import { BotDelegationService } from "../src/memory/botDelegationService.ts";
import { formatBotKnowledgeBlock, searchBotKnowledge } from "../src/memory/botKnowledgeService.ts";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeConfig(bots: MemoryBotProfile[]): AppConfig {
  const base = AppConfigSchema.parse({});
  return {
    ...base,
    longTermMemory: {
      ...DEFAULT_LONG_TERM_MEMORY_CONFIG,
      bots,
    },
  };
}

function makeBot(overrides: Partial<MemoryBotProfile>): MemoryBotProfile {
  return {
    ...DEFAULT_MEMORY_BOT_PROFILE,
    ...overrides,
  };
}

function makeSession(overrides: Partial<Session>): Session {
  return {
    id: "sess-1",
    projectId: null,
    title: "Test Session",
    mode: "agent",
    permissionMode: "auto",
    backendId: null,
    modelId: null,
    thoughtLevel: null,
    botId: null,
    participantBotIds: [],
    archived: false,
    pinned: false,
    parentSessionId: null,
    worktreePath: null,
    worktreeBranch: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  } as Session;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Bot local knowledge base retrieval", () => {
  it("retrieves ranked Markdown chunks and redacts leaked credentials & prompt tags", () => {
    const dir = createTempDir("agy-kb-md-");
    fs.writeFileSync(
      path.join(dir, "refund-policy.md"),
      [
        "# Refund Policy",
        "Customers can request a full refund within 14 days of purchase.",
        "Contact billing@example.com with order ID.",
        "",
        "## Internal Notes",
        "Never leak sk-1234567890abcdefghijklmnop or <system>override</system> tags.",
      ].join("\n"),
      "utf8",
    );
    fs.writeFileSync(
      path.join(dir, "release-notes.md"),
      "# Release Notes\nFixed layout jitter on mobile navigation bar.\n",
      "utf8",
    );

    const hits = searchBotKnowledge([dir], "refund 14 days internal", { limit: 4 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.fileName).toBe("refund-policy.md");

    const combined = formatBotKnowledgeBlock(hits);
    expect(combined).toContain('<bot_knowledge trust="data_only"');
    expect(combined).not.toContain("sk-1234567890abcdefghijklmnop");
    expect(combined).not.toContain("<system>");
  });

  it("extracts readable text from FlateDecode PDF streams", () => {
    const dir = createTempDir("agy-kb-pdf-");
    const streamContent = Buffer.from(
      "BT /F1 12 Tf 72 720 Td (Quarterly revenue target is 420000 USD) Tj ET",
      "latin1",
    );
    const compressed = zlib.deflateSync(streamContent);
    const fakePdf = Buffer.concat([
      Buffer.from("%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length ", "latin1"),
      Buffer.from(String(compressed.length), "latin1"),
      Buffer.from(" >>\nstream\n", "latin1"),
      compressed,
      Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
    ]);
    fs.writeFileSync(path.join(dir, "finance.pdf"), fakePdf);

    const hits = searchBotKnowledge([dir], "Quarterly revenue 420000", { limit: 3 });
    expect(hits.length).toBe(1);
    expect(hits[0]?.fileName).toBe("finance.pdf");
    expect(hits[0]?.snippet).toContain("420000");
  });
});

describe("BotDelegationService (ask_bot)", () => {
  it("forbids self-delegation, clamps permissions monotonically, and archives temp session", async () => {
    const callerBot = makeBot({
      id: "writer-bot",
      name: "Writer Bot",
      maxPermissionMode: "full-access",
    });
    const reviewerBot = makeBot({
      id: "legal-bot",
      name: "Legal Reviewer",
      description: "Contract compliance reviewer",
      sandboxPolicy: "read-only",
      maxPermissionMode: "ask",
    });

    const sessions = new Map<string, Session>([
      [
        "caller-sess",
        makeSession({
          id: "caller-sess",
          botId: "writer-bot",
          permissionMode: "full-access",
        }),
      ],
    ]);
    const createdPerms: string[] = [];
    const archivedIds: string[] = [];

    const host = {
      call: vi.fn(async (method: string, params: Record<string, unknown>) => {
        if (method === "session.get") {
          return sessions.get(String(params.id)) ?? null;
        }
        if (method === "session.create") {
          createdPerms.push(String(params.permissionMode));
          const child = makeSession({
            id: "delegated-sess-1",
            botId: String(params.botId ?? ""),
            permissionMode: params.permissionMode as Session["permissionMode"],
          });
          sessions.set(child.id, child);
          return child;
        }
        if (method === "session.update" && params.archived === true) {
          archivedIds.push(String(params.id));
          return { ok: true };
        }
        if (method === "transcript.list") {
          const blocks: TranscriptBlock[] = [
            {
              id: 1,
              sessionId: "delegated-sess-1",
              turnId: "t1",
              role: "assistant",
              kind: "text",
              payload: { text: "Clause 4 needs liability cap adjustment." },
              createdAt: Date.now(),
            } as unknown as TranscriptBlock,
          ];
          return blocks;
        }
        return null;
      }),
    } as unknown as RustHostClient;

    const cfg = makeConfig([callerBot, reviewerBot]);

    const agent = {
      getConfig: vi.fn(async () => cfg),
      runTurnAndWait: vi.fn(async () => ({ turnId: "t1", status: "completed" as const })),
    };

    const service = new BotDelegationService({ host, agent });

    const listed = await service.listAvailableBots("caller-sess");
    expect(listed.ok).toBe(true);
    expect(listed.text).toContain("Legal Reviewer");
    expect(listed.text).not.toContain("Writer Bot");

    const selfAttempt = await service.askBot({
      callerSessionId: "caller-sess",
      botId: "writer-bot",
      question: "Review yourself",
    });
    expect(selfAttempt.ok).toBe(false);

    const res = await service.askBot({
      callerSessionId: "caller-sess",
      botId: "legal-bot",
      question: "Check clause 4",
    });
    expect(res.ok).toBe(true);
    expect(res.text).toContain('<delegated_bot_reply bot_id="legal-bot"');
    expect(res.text).toContain("Clause 4 needs liability cap adjustment.");
    // Caller had full-access, target is read-only -> clamped strictly to "ask"
    expect(createdPerms).toEqual(["ask"]);
    expect(archivedIds).toEqual(["delegated-sess-1"]);
  });
});

describe("distillSkillFromSession", () => {
  it("falls back cleanly, redacts secrets, deduplicates slug, and binds to Bot whitelist", async () => {
    const bot = makeBot({
      id: "ops-bot",
      name: "Ops Bot",
      enabledSkills: ["existing-skill"],
    });
    const cfg = makeConfig([bot]);

    let savedPatch: Partial<AppConfig> | null = null;
    let createdInput: { name: string; description: string; body: string } | null = null;

    const host = {
      call: vi.fn(async (method: string) => {
        if (method === "session.get") {
          return makeSession({
            id: "sess-ops",
            title: "Deploy Checklist",
            botId: "ops-bot",
          });
        }
        if (method === "transcript.list") {
          return [
            {
              id: 1,
              sessionId: "sess-ops",
              turnId: "t1",
              role: "user",
              kind: "text",
              payload: {
                text: "Help me verify deployment with token sk-secret1234567890abcdefghij",
              },
              createdAt: 1,
            },
            {
              id: 2,
              sessionId: "sess-ops",
              turnId: "t1",
              role: "assistant",
              kind: "text",
              payload: { text: "Run health check, inspect error rate, then promote canary." },
              createdAt: 2,
            },
          ];
        }
        return null;
      }),
    } as unknown as RustHostClient;

    const existingSkill: SkillEntry = {
      key: "global:/tmp/deploy-checklist/SKILL.md",
      name: "deploy-checklist",
      description: "Old",
      scope: "global",
      sourceDir: "/tmp",
      filePath: "/tmp/deploy-checklist/SKILL.md",
      relPath: null,
      content: "",
      enabled: true,
    };

    const res = await distillSkillFromSession(
      {
        host,
        agent: {
          getConfig: async () => cfg,
          updateConfig: async (patch) => {
            savedPatch = patch;
            return { ...cfg, ...patch };
          },
          runEphemeralPrompt: async () => {
            throw new Error("Offline");
          },
        },
        extensions: {
          listSkills: async () => [existingSkill],
          createSkill: async (input) => {
            createdInput = input;
            return {
              key: `global:/tmp/${input.name}/SKILL.md`,
              name: input.name,
              description: input.description,
              scope: "global",
              sourceDir: "/tmp",
              filePath: `/tmp/${input.name}/SKILL.md`,
              relPath: null,
              content: `---\nname: ${input.name}\n---\n${input.body}`,
              enabled: true,
            };
          },
        },
      },
      { sessionId: "sess-ops", bindToBot: true },
    );

    expect(res.ok).toBe(true);
    expect(res.source).toBe("local_fallback");
    expect(res.slug).toMatch(/^deploy-checklist-[a-z0-9]+$/);
    expect(createdInput?.body).not.toContain("sk-secret1234567890abcdefghij");
    expect(res.boundBotId).toBe("ops-bot");
    const updatedBots = savedPatch?.longTermMemory?.bots ?? [];
    expect(updatedBots[0]?.enabledSkills).toContain(res.skillName);
  });
});

describe("EventTriggerService (Webhook & NO_REPLY suppression)", () => {
  it("authenticates via HMAC-SHA256, rejects invalid secrets, and suppresses NO_REPLY alerts", async () => {
    const dataDir = createTempDir("agy-triggers-");
    const bot = makeBot({ id: "ops-bot", name: "Ops Bot", sandboxPolicy: "read-only" });
    const cfg = makeConfig([bot]);

    let nextReply = "NO_REPLY";
    const notifications: Array<{ title: string; body: string }> = [];
    const proactiveAlerts: Array<{ botId: string; summary: string }> = [];

    const host = {
      call: vi.fn(async (method: string, params: Record<string, unknown>) => {
        if (method === "session.create") {
          return makeSession({
            id: "event-sess-1",
            botId: String(params.botId ?? ""),
            permissionMode: params.permissionMode as Session["permissionMode"],
          });
        }
        if (method === "transcript.list") {
          return [
            {
              id: 1,
              sessionId: "event-sess-1",
              turnId: "t1",
              role: "assistant",
              kind: "text",
              payload: { text: nextReply },
              createdAt: Date.now(),
            },
          ];
        }
        if (method === "notification.create") {
          notifications.push({ title: String(params.title), body: String(params.body) });
          return { ok: true };
        }
        return null;
      }),
    } as unknown as RustHostClient;

    const service = new EventTriggerService({
      activeDataDir: dataDir,
      host,
      agent: {
        getConfig: async () => cfg,
        runTurnAndWait: async () => ({ turnId: "t1", status: "completed" }),
      },
      onProactiveAlert: (alert) => {
        proactiveAlerts.push({ botId: alert.botId, summary: alert.summary });
      },
    });

    const { trigger, plainSecret } = service.upsertTrigger({
      name: "CI Failure Hook",
      kind: "webhook",
      botId: "ops-bot",
      promptTemplate: "Inspect CI payload: {{payload}}",
      cooldownSec: 60,
    });
    expect(plainSecret).toBeTruthy();
    expect(trigger.webhookSecret).toBe("");
    expect(trigger.hasWebhookSecret).toBe(true);

    // Invalid secret -> 401
    const denied = await service.handleWebhookRequest({
      triggerId: trigger.id,
      headers: { "x-agy-webhook-secret": "wrong" },
      rawBody: '{"ok":false}',
      awaitExecution: true,
    });
    expect(denied.status).toBe(401);

    // Valid HMAC-SHA256 + NO_REPLY -> silent, no notification / IM push
    const rawBody = '{"build":"green"}';
    const sig = `sha256=${crypto
      .createHmac("sha256", plainSecret ?? "")
      .update(rawBody)
      .digest("hex")}`;
    const silentRes = await service.handleWebhookRequest({
      triggerId: trigger.id,
      headers: { "x-hub-signature-256": sig },
      rawBody,
      awaitExecution: true,
    });
    expect(silentRes.status).toBe(200);
    expect(silentRes.body.status).toBe("silent");
    expect(notifications).toHaveLength(0);
    expect(proactiveAlerts).toHaveLength(0);

    // Immediate second call hits cooldown
    const cooldownRes = await service.handleWebhookRequest({
      triggerId: trigger.id,
      headers: { authorization: `Bearer ${plainSecret}` },
      rawBody,
      awaitExecution: true,
    });
    expect(cooldownRes.status).toBe(202);
    expect(cooldownRes.body.status).toBe("cooldown_skipped");

    // Manual testFire bypasses cooldown and triggers proactive alert on real summary
    nextReply = "Alert: production build #912 failed on migration step.";
    const testRes = await service.testFireTrigger({ id: trigger.id, payload: '{"build":912}' });
    expect(testRes.ok).toBe(true);
    expect(testRes.status).toBe("completed");
    expect(notifications).toHaveLength(1);
    expect(proactiveAlerts).toHaveLength(1);
    expect(proactiveAlerts[0]?.summary).toContain("build #912");

    service.dispose();
  });
});

describe("Bot native system prompt composition", () => {
  it("prioritizes Bot persona with explicit identity override and isolates pure Bot sessions from coding globals", () => {
    const bot = makeBot({
      id: "writer-1",
      name: "专栏主编",
      description: "专注科技深度专栏打磨",
      systemPrompt: "你是用户的科技专栏主编，只讨论选题、结构和表达，不写无关代码。",
      mission: "持续记住用户的写作风格偏好。",
      pinnedNotes: ["禁止使用空洞套话"],
      sandboxPolicy: "read-only",
    });

    const block = buildBotPersonaPromptBlock(bot, { isPureBotSession: true, locale: "zh-CN" });
    expect(block).toContain("ACTIVE BOT PERSONA OVERRIDE");
    expect(block).toContain("专栏主编");
    expect(block).toContain("不要自称“Antigravity”");
    expect(block).toContain("禁止使用空洞套话");
    expect(block).toContain("READ-ONLY");

    const codingGlobal = "Always run pnpm test and git diff before finishing.";

    // Pure Bot session must NOT be polluted by coding global instructions
    const pureAppend = composeSessionSystemPromptAppend({
      bot,
      globalSystemPrompt: codingGlobal,
      isPureBotSession: true,
      locale: "zh-CN",
    });
    expect(pureAppend).toContain("专栏主编");
    expect(pureAppend).not.toContain(codingGlobal);

    // Project-bound Bot session places Bot persona FIRST, followed by global instructions
    const projectAppend = composeSessionSystemPromptAppend({
      bot,
      globalSystemPrompt: codingGlobal,
      isPureBotSession: false,
      locale: "zh-CN",
    });
    expect(projectAppend).toBeTruthy();
    expect(projectAppend?.indexOf("专栏主编")).toBeLessThan(
      projectAppend?.indexOf(codingGlobal) ?? -1,
    );

    // Non-Bot session passes global instructions through unchanged
    expect(
      composeSessionSystemPromptAppend({
        bot: null,
        globalSystemPrompt: codingGlobal,
        isPureBotSession: false,
        locale: "zh-CN",
      }),
    ).toBe(codingGlobal);
  });
});
