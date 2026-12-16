import { z } from "zod";
import { type PermissionMode, PermissionModeSchema } from "./common.ts";
import {
  type AutoBotDraft,
  buildAutoBotDraft,
  getPersonaTemplateById,
  MEMORY_BOT_PERSONA_TEMPLATES,
  type MemoryBotPersonaTemplate,
  type MemoryBotPersonaTemplateCopy,
  type MemoryBotPersonaTemplateId,
} from "./memoryBotTemplates.ts";

export {
  type A2aAgentCard,
  type A2aAgentCatalog,
  type A2aAgentSkill,
  buildA2aAgentCard,
  buildA2aAgentCatalog,
  serializeBotToA2aCardJson,
} from "./botA2a.ts";

export {
  type BotImportParseOutcome,
  type BotImportSecurityWarning,
  MAX_BOT_IMPORT_BYTES,
  type ParsedBotImportError,
  type ParsedBotImportResult,
  type PortableBotBundleExport,
  PortableBotBundleExportSchema,
  type PortableBotCard,
  PortableBotCardSchema,
  type PortableBotSingleExport,
  PortableBotSingleExportSchema,
  parseBotImportContent,
  scanBotImportSecurityRisks,
  serializeBotBundleToJson,
  serializeBotToJson,
  serializeBotToSoulMd,
} from "./botPortability.ts";

export {
  type AutoBotDraft,
  buildAutoBotDraft,
  getPersonaTemplateById,
  MEMORY_BOT_PERSONA_TEMPLATES,
  type MemoryBotPersonaTemplate,
  type MemoryBotPersonaTemplateCopy,
  type MemoryBotPersonaTemplateId,
};

export const LongTermMemoryProviderSchema = z.enum(["none", "hindsight"]);
export type LongTermMemoryProvider = z.infer<typeof LongTermMemoryProviderSchema>;

export const LongTermMemoryBudgetSchema = z.enum(["low", "mid", "high"]);
export type LongTermMemoryBudget = z.infer<typeof LongTermMemoryBudgetSchema>;

export const MemoryBotDispositionSchema = z.object({
  skepticism: z.number().int().min(1).max(5).default(3),
  literalism: z.number().int().min(1).max(5).default(3),
  empathy: z.number().int().min(1).max(5).default(3),
});
export type MemoryBotDisposition = z.infer<typeof MemoryBotDispositionSchema>;

export const DEFAULT_MEMORY_BOT_DISPOSITION: MemoryBotDisposition = {
  skepticism: 3,
  literalism: 3,
  empathy: 3,
};

export interface MemoryBotDispositionPreset {
  id: "balanced" | "rigorous" | "warm" | "coach" | "creative";
  disposition: MemoryBotDisposition;
  zh: { label: string; desc: string };
  en: { label: string; desc: string };
}

export const MEMORY_BOT_DISPOSITION_PRESETS: readonly MemoryBotDispositionPreset[] = [
  {
    id: "balanced",
    disposition: { skepticism: 3, literalism: 3, empathy: 3 },
    zh: { label: "均衡助理", desc: "平衡可靠，适合通用长期助理" },
    en: { label: "Balanced", desc: "Well-rounded default for general personal assistants" },
  },
  {
    id: "rigorous",
    disposition: { skepticism: 5, literalism: 5, empathy: 1 },
    zh: { label: "严谨审校", desc: "高质疑 + 严字面，适合技术审查与架构决策" },
    en: {
      label: "Rigorous Reviewer",
      desc: "High skepticism & strict literalism for architecture and reviews",
    },
  },
  {
    id: "warm",
    disposition: { skepticism: 2, literalism: 2, empathy: 5 },
    zh: { label: "温暖陪伴", desc: "高共情、低挑刺，适合日常倾听与个人规划" },
    en: {
      label: "Warm Companion",
      desc: "High empathy for supportive daily check-ins and planning",
    },
  },
  {
    id: "coach",
    disposition: { skepticism: 5, literalism: 3, empathy: 2 },
    zh: { label: "挑刺教练", desc: "高质疑追问，适合复盘与方案压力测试" },
    en: {
      label: "Sharp Coach",
      desc: "High skepticism to challenge assumptions and stress-test plans",
    },
  },
  {
    id: "creative",
    disposition: { skepticism: 2, literalism: 1, empathy: 4 },
    zh: { label: "创意伙伴", desc: "低字面束缚 + 高联想，适合策划与头脑风暴" },
    en: {
      label: "Creative Partner",
      desc: "Low literalism for open-ended brainstorming and ideation",
    },
  },
] as const;

export const BotSandboxPolicySchema = z.enum(["inherit", "read-only", "worktree"]);
export type BotSandboxPolicy = z.infer<typeof BotSandboxPolicySchema>;

export const MemoryBotProfileSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  description: z.string().max(400).default(""),
  avatar: z.string().max(32).default("bot"),
  systemPrompt: z.string().max(12000).default(""),
  mission: z.string().max(2000).default(""),
  starterPrompts: z.array(z.string().trim().min(1).max(240)).max(6).default([]),
  disposition: MemoryBotDispositionSchema.default(DEFAULT_MEMORY_BOT_DISPOSITION),
  memoryEnabled: z.boolean().default(true),
  bankId: z.string().max(128).default(""),
  backendId: z.string().nullable().default(null),
  modelId: z.string().nullable().default(null),
  enabledSkills: z
    .array(z.string().trim().min(1).max(120))
    .max(64)
    .nullable()
    .optional()
    .default(null),
  enabledMcpServers: z
    .array(z.string().trim().min(1).max(120))
    .max(64)
    .nullable()
    .optional()
    .default(null),
  /** Hard upper bound for permission mode when this Bot is active (`null` = inherit session). */
  maxPermissionMode: PermissionModeSchema.nullable().optional().default(null),
  /** Whether built-in `agy-browser` MCP server is exposed to this Bot (`false` isolates pure advisors). */
  allowBuiltinMcp: z.boolean().optional().default(true),
  /** Workspace isolation preference for this Bot (`read-only` clamps permissions to `ask`). */
  sandboxPolicy: BotSandboxPolicySchema.optional().default("inherit"),
  /** Bot-scoped offline L1 pinned notes always injected regardless of remote Hindsight availability. */
  pinnedNotes: z.array(z.string().trim().min(1).max(600)).max(12).optional().default([]),
  /** Local folders or document files (.md/.txt/.pdf/.json/.csv) mounted as this Bot's private knowledge base. */
  knowledgePaths: z.array(z.string().trim().min(1).max(512)).max(16).optional().default([]),
  /** Organizational role title displayed in Org Chart (e.g. "CTO · Arbiter", "QA Gatekeeper"). */
  roleTitle: z.string().trim().max(64).optional().default(""),
  /** Direct reporting manager Bot ID for Org Chart hierarchy & escalation routing (`null` = reports to Board/User). */
  reportsToBotId: z.string().trim().min(1).max(64).nullable().optional().default(null),
  /** Optional monthly spend ceiling in USD (80% soft warning, 100% auto-pause circuit breaker). */
  monthlyBudgetUsd: z.number().finite().positive().max(100000).nullable().optional().default(null),
  /** Paused state (set manually by Board/User or automatically when monthlyBudgetUsd reaches 100%). */
  paused: z.boolean().optional().default(false),
  pinned: z.boolean().default(false),
  isDefault: z.boolean().default(false),
  createdAt: z.number().int().default(0),
  updatedAt: z.number().int().default(0),
});
export type MemoryBotProfile = z.infer<typeof MemoryBotProfileSchema>;

export const GenerateBotDraftInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(400).optional(),
  locale: z.string().trim().max(32).optional(),
});
export type GenerateBotDraftInput = z.infer<typeof GenerateBotDraftInputSchema>;

export const GenerateBotDraftPayloadSchema = z.object({
  description: z.string().trim().min(1).max(400),
  systemPrompt: z.string().trim().min(20).max(12000),
  mission: z.string().trim().min(10).max(2000),
  starterPrompts: z.array(z.string().trim().min(1).max(240)).min(1).max(6),
  disposition: MemoryBotDispositionSchema,
});
export type GenerateBotDraftPayload = z.infer<typeof GenerateBotDraftPayloadSchema>;

export interface GenerateBotDraftResult extends GenerateBotDraftPayload {
  source: "ai" | "local_fallback";
  modelId?: string | null;
  fallbackReason?: string;
}

export const DEFAULT_MEMORY_BOT_ID = "default-assistant";

const DEFAULT_ASSISTANT_TEMPLATE_ZH = getPersonaTemplateById("personal-assistant").zh;

export const DEFAULT_MEMORY_BOT_PROFILE: MemoryBotProfile = {
  id: DEFAULT_MEMORY_BOT_ID,
  name: "我的助理",
  description: DEFAULT_ASSISTANT_TEMPLATE_ZH.description,
  avatar: "bot",
  systemPrompt: DEFAULT_ASSISTANT_TEMPLATE_ZH.systemPrompt,
  mission: DEFAULT_ASSISTANT_TEMPLATE_ZH.mission,
  starterPrompts: [],
  disposition: { ...DEFAULT_MEMORY_BOT_DISPOSITION },
  memoryEnabled: true,
  bankId: "",
  backendId: null,
  modelId: null,
  enabledSkills: null,
  enabledMcpServers: null,
  maxPermissionMode: null,
  allowBuiltinMcp: true,
  sandboxPolicy: "inherit",
  pinnedNotes: [],
  knowledgePaths: [],
  roleTitle: "",
  reportsToBotId: null,
  monthlyBudgetUsd: null,
  paused: false,
  pinned: true,
  isDefault: true,
  createdAt: 0,
  updatedAt: 0,
};

export const LongTermMemoryConfigSchema = z.object({
  enabled: z.boolean().default(false),
  provider: LongTermMemoryProviderSchema.default("hindsight"),
  baseUrl: z.string().max(512).default(""),
  bankPrefix: z.string().min(1).max(48).default("agy"),
  autoRecall: z.boolean().default(true),
  autoRetain: z.boolean().default(true),
  /** Provenance gating: scheduled/cron routine turns are excluded from auto-retain by default. */
  retainScheduledTurns: z.boolean().optional().default(false),
  mcpToolsEnabled: z.boolean().default(true),
  injectMentalModels: z.boolean().default(true),
  recallTimeoutMs: z.number().int().min(300).max(30000).default(8000),
  recallMaxTokens: z.number().int().min(256).max(8192).default(1500),
  recallBudget: LongTermMemoryBudgetSchema.default("mid"),
  defaultProjectMemoryEnabled: z.boolean().default(false),
  defaultProjectShareBotMemory: z.boolean().default(false),
  defaultBotId: z.string().default(DEFAULT_MEMORY_BOT_ID),
  bots: z.array(MemoryBotProfileSchema).default([DEFAULT_MEMORY_BOT_PROFILE]),
});
export type LongTermMemoryConfig = z.infer<typeof LongTermMemoryConfigSchema>;

export const DEFAULT_LONG_TERM_MEMORY_CONFIG: LongTermMemoryConfig = {
  enabled: false,
  provider: "hindsight",
  baseUrl: "",
  bankPrefix: "agy",
  autoRecall: true,
  autoRetain: true,
  retainScheduledTurns: false,
  mcpToolsEnabled: true,
  injectMentalModels: true,
  recallTimeoutMs: 8000,
  recallMaxTokens: 1500,
  recallBudget: "mid",
  defaultProjectMemoryEnabled: false,
  defaultProjectShareBotMemory: false,
  defaultBotId: DEFAULT_MEMORY_BOT_ID,
  bots: [DEFAULT_MEMORY_BOT_PROFILE],
};

export interface LongTermMemoryRecallItem {
  id: string;
  text: string;
  type: string;
  bankId: string;
  source?: "bot" | "project";
  score?: number | null;
  documentId?: string | null;
  occurredStart?: string | null;
  context?: string | null;
  tags?: string[];
}

export const MentalModelRefreshModeSchema = z.enum(["delta", "full"]);
export type MentalModelRefreshMode = z.infer<typeof MentalModelRefreshModeSchema>;

export const MentalModelTriggerSchema = z.object({
  mode: MentalModelRefreshModeSchema.optional(),
  refreshAfterConsolidation: z.boolean().optional(),
  refreshCron: z.string().trim().max(64).nullable().optional(),
  excludeMentalModels: z.boolean().optional(),
});
export type MentalModelTrigger = z.infer<typeof MentalModelTriggerSchema>;

export const CreateMentalModelInputSchema = z.object({
  bankId: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(120),
  sourceQuery: z.string().trim().min(1).max(2000),
  tags: z.array(z.string().trim().min(1).max(64)).max(16).optional(),
  maxTokens: z.number().int().min(256).max(8192).optional(),
  trigger: MentalModelTriggerSchema.optional(),
});
export type CreateMentalModelInput = z.infer<typeof CreateMentalModelInputSchema>;

export const DeleteMentalModelInputSchema = z.object({
  bankId: z.string().trim().min(1).max(128),
  mentalModelId: z.string().trim().min(1).max(192),
});
export type DeleteMentalModelInput = z.infer<typeof DeleteMentalModelInputSchema>;

export interface LongTermMemoryMentalModel {
  id: string;
  name: string;
  content: string;
  sourceQuery?: string | null;
  tags?: string[];
  updatedAt?: string | null;
  trigger?: MentalModelTrigger | null;
}

export interface MentalModelTemplatePreset {
  key: string;
  name: string;
  sourceQuery: string;
  trigger: MentalModelTrigger;
}

export function getRecommendedMentalModelTemplates(
  scope: "project" | "bot",
  locale = "zh-CN",
): MentalModelTemplatePreset[] {
  const isZh = locale.toLowerCase().startsWith("zh");
  const defaultTrigger: MentalModelTrigger = {
    mode: "delta",
    refreshAfterConsolidation: true,
    excludeMentalModels: true,
  };
  if (scope === "project") {
    if (isZh) {
      return [
        {
          key: "project-architecture",
          name: "项目架构与工程红线",
          sourceQuery:
            "汇总本项目的模块架构、技术栈、核心契约、强约束与工程开发规范；同一规范有新旧变更时以最新为准并注明。用简体中文回答。",
          trigger: defaultTrigger,
        },
        {
          key: "project-pitfalls",
          name: "核心踩坑与解决方案",
          sourceQuery:
            "整理本项目已证实的 Bug 根因、环境/构建/运行时的常见坑及对应的正确做法，尽量标注涉及的模块、路径或命令；新旧结论冲突时以最新为准。用简体中文回答。",
          trigger: defaultTrigger,
        },
        {
          key: "project-progress",
          name: "近期进展与待办事项",
          sourceQuery:
            "梳理本项目近期已完成的关键功能、未完结缺口、遗留技术债与下一步计划，按模块与优先级归纳。用简体中文回答。",
          trigger: defaultTrigger,
        },
      ];
    }
    return [
      {
        key: "project-architecture",
        name: "Project Architecture & Guardrails",
        sourceQuery:
          "Summarize this project's module architecture, tech stack, core contracts, hard engineering constraints, and coding conventions. When rules conflict, prefer the latest decision.",
        trigger: defaultTrigger,
      },
      {
        key: "project-pitfalls",
        name: "Known Pitfalls & Solutions",
        sourceQuery:
          "Compile verified bug root causes, environment/build/runtime pitfalls, and proven fixes in this project, citing relevant modules or commands. Prefer the latest verified resolution.",
        trigger: defaultTrigger,
      },
      {
        key: "project-progress",
        name: "Recent Progress & Next Steps",
        sourceQuery:
          "Summarize recently completed milestones, remaining gaps, open technical debt, and upcoming priorities for this project.",
        trigger: defaultTrigger,
      },
    ];
  }

  if (isZh) {
    return [
      {
        key: "bot-user-profile",
        name: "用户画像与协作偏好",
        sourceQuery:
          "这位用户是谁？他的称呼、语言习惯、沟通风格、工作方式偏好、明确禁令与反复纠正有哪些？只列有证据的稳定偏好，用简体中文回答。",
        trigger: defaultTrigger,
      },
      {
        key: "bot-goals-context",
        name: "长期目标与常用环境",
        sourceQuery:
          "用户的长期目标、进行中的重点事务、常用设备/工具链以及重要长期约定是什么？同一事实有新旧冲突时以最新为准。用简体中文回答。",
        trigger: defaultTrigger,
      },
    ];
  }
  return [
    {
      key: "bot-user-profile",
      name: "User Profile & Preferences",
      sourceQuery:
        "Who is the user? Summarize their preferred name, language, communication style, workflow preferences, explicit do-nots, and repeated corrections backed by evidence.",
      trigger: defaultTrigger,
    },
    {
      key: "bot-goals-context",
      name: "Long-Term Goals & Environment",
      sourceQuery:
        "What are the user's ongoing goals, active initiatives, regular devices/toolchains, and standing agreements? Prefer the latest facts when conflicts exist.",
      trigger: defaultTrigger,
    },
  ];
}

export interface LongTermMemoryTestResult {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  version?: string | null;
  circuitOpen?: boolean;
  error?: string;
}

export interface LongTermMemoryBankHealth {
  bankId: string;
  ok: boolean;
  failedCount: number;
  pendingCount: number;
  recentError: string | null;
  lastRetainError: string | null;
  lastRetainErrorAt: number | null;
  checkedAt: number;
}

export interface BotKnowledgeHit {
  filePath: string;
  fileName: string;
  heading?: string | null;
  snippet: string;
  score: number;
}

export interface DistillSkillFromSessionInput {
  sessionId: string;
  customName?: string;
  bindToBot?: boolean;
}

export interface DistillSkillFromSessionResult {
  ok: boolean;
  skillName?: string;
  slug?: string;
  filePath?: string;
  description?: string;
  content?: string;
  source?: "ai" | "local_fallback";
  boundBotId?: string | null;
  error?: string;
}

export interface LongTermMemoryListResult {
  bankId: string;
  items: LongTermMemoryRecallItem[];
  total: number;
}

export interface LongTermMemoryReflectResult {
  bankId: string;
  text: string;
  basedOn: Array<{
    id?: string;
    text: string;
    type?: string;
  }>;
}

export interface SessionLongTermMemoryState {
  active: boolean;
  globalEnabled: boolean;
  provider: LongTermMemoryProvider;
  scope: "bot" | "project" | "none";
  primaryBankId: string | null;
  readBankIds: string[];
  botId: string | null;
  botName: string | null;
  projectId: string | null;
  paused: boolean;
  autoRecall: boolean;
  autoRetain: boolean;
  mcpToolsEnabled: boolean;
  shareBotMemory: boolean;
  reason?: string;
}

function fnv1a32Hex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Sanitize an arbitrary identifier into a Hindsight-safe ASCII bank_id segment.
 * Non-empty non-ASCII inputs (e.g. Chinese names) are deterministically hashed
 * instead of all collapsing into `"default"`, preventing silent cross-bank collisions.
 */
export function sanitizeMemoryBankSegment(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "default";
  const cleaned = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (cleaned) return cleaned.slice(0, 64);
  return `u-${fnv1a32Hex(trimmed)}`;
}

export function resolveBotBankId(
  bot: Pick<MemoryBotProfile, "id" | "bankId">,
  bankPrefix = "agy",
): string {
  const custom = bot.bankId.trim();
  if (custom) return sanitizeMemoryBankSegment(custom);
  return `${sanitizeMemoryBankSegment(bankPrefix)}-bot-${sanitizeMemoryBankSegment(bot.id)}`;
}

function buildBotIdSlug(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "custom";
  const ascii = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  if (ascii && ascii !== "bot") return ascii;
  return `u-${fnv1a32Hex(trimmed)}`;
}

/**
 * Generate a unique Bot ID from its display name without collapsing non-ASCII
 * names (e.g. Chinese) onto `"bot-xxxx"`, which would produce duplicated
 * `"agy-bot-bot-xxxx"` bank IDs.
 */
export function generateMemoryBotId(name: string): string {
  const suffix = Math.random().toString(36).slice(2, 6).padEnd(4, "0");
  return `${buildBotIdSlug(name)}-${suffix}`;
}

/**
 * Preview the effective bank ID while creating a Bot before its random suffix is finalized.
 */
export function previewBotBankId(name: string, customBankId: string, bankPrefix = "agy"): string {
  const custom = customBankId.trim();
  if (custom) return sanitizeMemoryBankSegment(custom);
  return `${sanitizeMemoryBankSegment(bankPrefix)}-bot-${buildBotIdSlug(name)}-xxxx`;
}

export function resolveProjectBankId(
  project: { id: string; longTermMemoryBankId?: string | null },
  bankPrefix = "agy",
): string {
  const custom = project.longTermMemoryBankId?.trim() ?? "";
  if (custom) return sanitizeMemoryBankSegment(custom);
  return `${sanitizeMemoryBankSegment(bankPrefix)}-project-${sanitizeMemoryBankSegment(project.id)}`;
}

/**
 * Compact, sanitized attribution payload persisted on the first assistant `text` block
 * of a turn so both desktop and mobile chat bubbles can render a glass-box
 * "Referenced N long-term memories" disclosure badge.
 */
export const RecalledMemorySnippetSchema = z.object({
  id: z.string(),
  text: z.string(),
  type: z.string().default("fact"),
  bankId: z.string(),
  source: z.enum(["bot", "project"]).optional(),
  score: z.number().nullable().optional(),
  occurredStart: z.string().nullable().optional(),
});
export type RecalledMemorySnippet = z.infer<typeof RecalledMemorySnippetSchema>;

export const MemoryAttributionSchema = z.object({
  recalledCount: z.number().int().min(0),
  mentalModelCount: z.number().int().min(0).default(0),
  mentalModelNames: z.array(z.string()).default([]),
  bankIds: z.array(z.string()).default([]),
  items: z.array(RecalledMemorySnippetSchema).default([]),
});
export type MemoryAttribution = z.infer<typeof MemoryAttributionSchema>;

export function extractMemoryAttributionFromPayload(
  payload: Record<string, unknown> | null | undefined,
): MemoryAttribution | null {
  if (!payload || typeof payload !== "object") return null;
  const raw = payload.memoryAttribution;
  if (!raw || typeof raw !== "object") return null;
  const parsed = MemoryAttributionSchema.safeParse(raw);
  if (!parsed.success) return null;
  const attr = parsed.data;
  if (attr.recalledCount <= 0 && attr.mentalModelCount <= 0 && attr.items.length === 0) {
    return null;
  }
  return attr;
}

/**
 * Parse a multiline textarea draft into up to 6 clean, deduplicated starter prompts.
 */
export function parseStarterPromptsDraft(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const bounded = trimmed.length > 240 ? trimmed.slice(0, 240).trimEnd() : trimmed;
    const key = bounded.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(bounded);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * Derive starter prompts for a Bot's empty chat state:
 * - Uses user-configured `starterPrompts` when non-empty (up to 6).
 * - Otherwise falls back to 3 role-tailored suggestions so users never stare at a blank slate.
 */
export function getBotStarterPrompts(
  bot: Pick<MemoryBotProfile, "id" | "name" | "description" | "mission" | "disposition"> & {
    starterPrompts?: readonly string[];
  },
  locale?: string | null,
): string[] {
  const custom = (bot.starterPrompts ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, 6);
  if (custom.length > 0) {
    return custom;
  }
  const lang = (locale ?? "zh-CN").toLowerCase().startsWith("zh") ? "zh" : "en";
  const hay = `${bot.id} ${bot.name} ${bot.description} ${bot.mission}`.toLowerCase();

  let templateId: MemoryBotPersonaTemplateId = "personal-assistant";
  if (/(coach|复盘|挑刺|反思|retro|challenge)/.test(hay)) {
    templateId = "review-coach";
  } else if (/(architect|架构|技术|工程|code\s*review|coding|审校)/.test(hay)) {
    templateId = "tech-architect";
  } else if (/(companion|成长|温暖|陪伴|情绪|生活|habit)/.test(hay)) {
    templateId = "growth-companion";
  } else if (/(creative|创意|产品|文案|命名|灵感|brainstorm)/.test(hay)) {
    templateId = "creative-partner";
  }

  return [...getPersonaTemplateById(templateId)[lang].starterPrompts];
}

export interface GroupChatSpeakerMeta {
  botId: string;
  botName: string;
}

export function extractSpeakerBotFromPayload(
  payload: Record<string, unknown> | null | undefined,
): GroupChatSpeakerMeta | null {
  if (!payload || typeof payload !== "object") return null;
  const botId = typeof payload.speakerBotId === "string" ? payload.speakerBotId.trim() : "";
  const botName = typeof payload.speakerBotName === "string" ? payload.speakerBotName.trim() : "";
  if (!botId && !botName) return null;
  return {
    botId: botId || botName,
    botName: botName || botId,
  };
}

/**
 * Resolve which participant Bots should reply to a message in a multi-Bot group chat.
 * - Explicit `explicitTargetBotIds` take precedence (filtered to active participants).
 * - `@all`, `@everyone`, or `@全体` addresses all participants in order (capped at 4).
 * - `@<botName>` or `@<botId>` addresses each mentioned participant in order of appearance.
 * - Without any mention, defaults to the primary (first) participant Bot.
 */
export function resolveGroupChatTargetBots<T extends Pick<MemoryBotProfile, "id" | "name">>(
  text: string,
  participants: readonly T[],
  explicitTargetBotIds?: readonly string[] | null,
  maxSpeakers = 4,
): T[] {
  if (participants.length === 0) return [];
  const cap = Math.max(1, Math.min(6, maxSpeakers));

  if (explicitTargetBotIds && explicitTargetBotIds.length > 0) {
    const byId = new Map(participants.map((p) => [p.id, p]));
    const picked: T[] = [];
    const seen = new Set<string>();
    for (const id of explicitTargetBotIds) {
      const bot = byId.get(id);
      if (bot && !seen.has(bot.id)) {
        seen.add(bot.id);
        picked.push(bot);
        if (picked.length >= cap) break;
      }
    }
    if (picked.length > 0) return picked;
  }

  const lower = text.toLowerCase();
  if (/(?:^|\s)@(?:all|everyone|全体|所有人)(?=\s|$|[，。！？,.!?:：])/i.test(text)) {
    return participants.slice(0, cap);
  }

  const matches: Array<{ index: number; bot: T }> = [];
  for (const bot of participants) {
    const candidates = [bot.name.trim(), bot.id.trim()].filter((s) => s.length > 0);
    let earliest = -1;
    for (const cand of candidates) {
      const needle = `@${cand.toLowerCase()}`;
      const idx = lower.indexOf(needle);
      if (idx >= 0 && (earliest === -1 || idx < earliest)) {
        earliest = idx;
      }
    }
    if (earliest >= 0) {
      matches.push({ index: earliest, bot });
    }
  }
  if (matches.length > 0) {
    matches.sort((a, b) => a.index - b.index);
    return matches.slice(0, cap).map((m) => m.bot);
  }

  const first = participants[0];
  return first ? [first] : [];
}

/**
 * Normalize memory text for deduplicating L2 -> L1 pin operations.
 */
export function normalizePinnedMemoryText(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

/**
 * Check whether an L2 Hindsight memory snippet is already pinned in local L1 project memories.
 */
export function isL2TextPinnedInLocalMemories(
  text: string,
  localMemories: readonly { content: string }[],
): boolean {
  const normalized = normalizePinnedMemoryText(text);
  if (!normalized) return false;
  for (const mem of localMemories) {
    if (normalizePinnedMemoryText(mem.content) === normalized) {
      return true;
    }
  }
  return false;
}

/**
 * Derive a concise L1 title and clean content body from an L2 Hindsight memory item or reflect synthesis.
 */
export function buildPinnedMemoryDraftFromL2(input: {
  text: string;
  titleHint?: string | null;
  maxTitleLength?: number;
}): { title: string; content: string } | null {
  const content = input.text.trim();
  if (!content) return null;

  const limit = Math.max(12, Math.min(80, input.maxTitleLength ?? 40));

  const pickRawTitle = (): string => {
    const hint = typeof input.titleHint === "string" ? input.titleHint.trim() : "";
    if (hint) {
      return hint.replace(/\s+/g, " ");
    }
    const firstNonEmptyLine =
      content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0) ?? content;
    const stripped = firstNonEmptyLine
      .replace(/^(?:#{1,6}\s+|[-*•]\s+|\d+\.\s+)/, "")
      .replace(/\s+/g, " ")
      .trim();
    const firstClause = stripped.split(/[。！？!?;；]/)[0]?.trim() ?? "";
    return firstClause || stripped || content;
  };

  const rawTitle = pickRawTitle();
  const chars = Array.from(rawTitle);
  const title =
    chars.length > limit
      ? `${chars
          .slice(0, Math.max(1, limit - 1))
          .join("")
          .trimEnd()}…`
      : rawTitle;

  return {
    title: title || "Pinned Memory",
    content,
  };
}

const PERMISSION_MODE_RANK: Record<PermissionMode, number> = {
  ask: 0,
  "accept-edits": 1,
  auto: 2,
  "full-access": 3,
};

/**
 * Clamp a requested PermissionMode so it never exceeds a Bot's security ceiling.
 */
export function clampPermissionMode(
  requested: PermissionMode,
  ceiling: PermissionMode | null | undefined,
): PermissionMode {
  if (!ceiling) return requested;
  return PERMISSION_MODE_RANK[requested] <= PERMISSION_MODE_RANK[ceiling] ? requested : ceiling;
}

/**
 * Resolve the effective permission ceiling for a Bot considering both `maxPermissionMode`
 * and `sandboxPolicy === "read-only"` (which strictly enforces `"ask"`).
 */
export function resolveBotPermissionCeiling(
  bot: Pick<MemoryBotProfile, "maxPermissionMode" | "sandboxPolicy"> | null | undefined,
): PermissionMode | null {
  if (!bot) return null;
  if (bot.sandboxPolicy === "read-only") return "ask";
  return bot.maxPermissionMode ?? null;
}

const SILENT_HEARTBEAT_RE =
  /^(?:[`"'[\]()\s*]*(?:NO_REPLY|HEARTBEAT_OK|SILENT_OK)[`"'[\]()\s*.!！。]*)$/i;

/**
 * Detect whether a scheduled Routine / Heartbeat turn emitted an explicit silent marker
 * (`NO_REPLY` / `HEARTBEAT_OK`) so proactive notifications and IM pushes are suppressed.
 */
export function isSilentHeartbeatReply(text: string | null | undefined): boolean {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (!trimmed) return true;
  if (trimmed.length > 64) return false;
  return SILENT_HEARTBEAT_RE.test(trimmed);
}
