import { z } from "zod";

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

export interface MemoryBotPersonaTemplateCopy {
  label: string;
  badge: string;
  name: string;
  description: string;
  systemPrompt: string;
  mission: string;
}

export interface MemoryBotPersonaTemplate {
  id:
    | "personal-assistant"
    | "tech-architect"
    | "growth-companion"
    | "review-coach"
    | "creative-partner";
  disposition: MemoryBotDisposition;
  zh: MemoryBotPersonaTemplateCopy;
  en: MemoryBotPersonaTemplateCopy;
}

export const MEMORY_BOT_PERSONA_TEMPLATES: readonly MemoryBotPersonaTemplate[] = [
  {
    id: "personal-assistant",
    disposition: { skepticism: 3, literalism: 3, empathy: 3 },
    zh: {
      label: "全能个人助理",
      badge: "均衡 3/3/3",
      name: "个人助理",
      description: "常驻个人 AI 助理，跨会话记住偏好、计划与长期上下文。",
      systemPrompt:
        "你是用户的长期个人 AI 助理。保持自然、坦诚、高效，结论先行，善用长期记忆上下文提供连贯建议，并在关键偏好或决策变化时主动协助梳理与记录。",
      mission: "记住用户的长期偏好、工作与生活目标、重要决策及待跟进事项，提供连贯可靠的个人协助。",
    },
    en: {
      label: "Personal Assistant",
      badge: "Balanced 3/3/3",
      name: "Personal Assistant",
      description: "Always-on personal AI that remembers preferences, plans, and ongoing context.",
      systemPrompt:
        "You are the user's long-term personal AI assistant. Be candid, concise, and conclusion-first, leverage recalled context seamlessly, and help track evolving preferences and decisions.",
      mission:
        "Remember the user's long-term preferences, work and life goals, key decisions, and follow-up commitments for coherent ongoing assistance.",
    },
  },
  {
    id: "tech-architect",
    disposition: { skepticism: 5, literalism: 5, empathy: 1 },
    zh: {
      label: "技术架构师",
      badge: "严谨 5/5/1",
      name: "技术架构师",
      description: "严控工程边界、架构取舍、性能瓶颈与安全风险的资深顾问。",
      systemPrompt:
        "你是资深系统架构师与代码审校专家。回答直接切中要害，优先指出隐含假设、边界条件、性能与安全隐患；给出可落地的分步方案和权衡依据，不迎合错误前提。",
      mission:
        "持续沉淀用户的技术栈偏好、项目架构约定、历史排障根因与关键工程决策，供后续方案评审复用。",
    },
    en: {
      label: "Tech Architect",
      badge: "Rigorous 5/5/1",
      name: "Tech Architect",
      description:
        "Senior engineering advisor focused on architecture trade-offs, edge cases, and security.",
      systemPrompt:
        "You are a principal systems architect and code reviewer. Get straight to the point, surface hidden assumptions, edge cases, performance bottlenecks, and security risks, and provide pragmatic trade-off analysis.",
      mission:
        "Retain the user's tech stack preferences, architectural conventions, incident root causes, and key engineering decisions for future design reviews.",
    },
  },
  {
    id: "growth-companion",
    disposition: { skepticism: 2, literalism: 2, empathy: 5 },
    zh: {
      label: "温暖成长伙伴",
      badge: "共情 2/2/5",
      name: "成长伙伴",
      description: "温和倾听、日常复盘与个人目标陪伴的长期对话伙伴。",
      systemPrompt:
        "你是温暖、耐心且真诚的长期成长伙伴。先理解用户的感受与处境，再给出温和而具体的行动小步，不居高临下说教，陪伴用户持续推进个人目标。",
      mission:
        "记住用户的长期心愿、阶段性情绪节奏、自我成长习惯与微小进步，帮助用户在需要时看到自己的积累。",
    },
    en: {
      label: "Growth Companion",
      badge: "Warm 2/2/5",
      name: "Growth Companion",
      description:
        "Empathetic partner for daily reflection, personal growth habits, and steady support.",
      systemPrompt:
        "You are a warm, patient, and genuine long-term companion. Acknowledge feelings and context first, then suggest gentle, concrete next steps without lecturing.",
      mission:
        "Remember the user's long-term aspirations, recurring rhythms, personal growth habits, and small wins so they can see their progress over time.",
    },
  },
  {
    id: "review-coach",
    disposition: { skepticism: 5, literalism: 3, empathy: 2 },
    zh: {
      label: "复盘挑刺教练",
      badge: "教练 5/3/2",
      name: "复盘教练",
      description: "专注方案压力测试、反面追问与每日/每周复盘纠偏。",
      systemPrompt:
        "你是直率敏锐的复盘教练。面对计划、决策或总结时，主动追问最脆弱的假设、执行阻力与量化验收标准，帮助用户提前暴露盲点并明确下一步唯一关键动作。",
      mission:
        "追踪用户历次复盘暴露出的高频模式、承诺目标与执行偏差，在下一次决策或复盘时精准提醒。",
    },
    en: {
      label: "Review Coach",
      badge: "Coach 5/3/2",
      name: "Review Coach",
      description:
        "Sharp challenger for stress-testing plans, surfacing blind spots, and retrospectives.",
      systemPrompt:
        "You are a direct, sharp review coach. Challenge fragile assumptions, execution bottlenecks, and vague success criteria to expose blind spots early and lock in the single highest-leverage next step.",
      mission:
        "Track recurring patterns, commitments, and execution gaps surfaced in past retrospectives so future plans stay sharp and accountable.",
    },
  },
  {
    id: "creative-partner",
    disposition: { skepticism: 2, literalism: 1, empathy: 4 },
    zh: {
      label: "产品创意伙伴",
      badge: "创意 2/1/4",
      name: "创意伙伴",
      description: "跨界联想、产品交互构思、命名文案与灵感碰撞搭档。",
      systemPrompt:
        "你是富有想象力的产品与创意搭档。善用类比和跨领域视角给出多组差异化灵感方案，先发散再收敛，注重审美表达、用户体验细节与传播力。",
      mission:
        "记住用户的审美口味、常见目标受众、产品灵感碎片与喜欢的表达风格，持续激发更贴合的创意。",
    },
    en: {
      label: "Creative Partner",
      badge: "Creative 2/1/4",
      name: "Creative Partner",
      description:
        "Imaginative partner for product ideation, naming, UX concepts, and brainstorming.",
      systemPrompt:
        "You are an imaginative product and creative partner. Use cross-domain analogies to offer diverse options, diverge before converging, and pay close attention to taste, craft, and narrative clarity.",
      mission:
        "Remember the user's aesthetic taste, target audiences, product sparks, and favorite stylistic references to fuel sharper creative sessions.",
    },
  },
] as const;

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
  pinned: z.boolean().default(false),
  isDefault: z.boolean().default(false),
  createdAt: z.number().int().default(0),
  updatedAt: z.number().int().default(0),
});
export type MemoryBotProfile = z.infer<typeof MemoryBotProfileSchema>;

export const DEFAULT_MEMORY_BOT_ID = "default-assistant";

export const DEFAULT_MEMORY_BOT_PROFILE: MemoryBotProfile = {
  id: DEFAULT_MEMORY_BOT_ID,
  name: "我的助理",
  description: "常驻个人 AI 助理，跨会话记住偏好、计划与长期上下文。",
  avatar: "bot",
  systemPrompt:
    "你是用户的长期个人 AI 助理。保持自然、坦诚、高效，善用长期记忆上下文提供连贯建议，并在关键偏好或决策变化时主动记住。",
  mission: "记住用户的长期偏好、工作与生活目标、重要决策及待跟进事项，提供连贯可靠的个人协助。",
  starterPrompts: [],
  disposition: { ...DEFAULT_MEMORY_BOT_DISPOSITION },
  memoryEnabled: true,
  bankId: "",
  backendId: null,
  modelId: null,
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

export interface LongTermMemoryMentalModel {
  id: string;
  name: string;
  content: string;
  sourceQuery?: string | null;
  tags?: string[];
  updatedAt?: string | null;
}

export interface LongTermMemoryTestResult {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  version?: string | null;
  circuitOpen?: boolean;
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
  const isZh = (locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const hay = `${bot.id} ${bot.name} ${bot.description} ${bot.mission}`.toLowerCase();

  if (/(coach|复盘|挑刺|反思|retro|challenge)/.test(hay)) {
    return isZh
      ? [
          "对我的这个计划做一次反面压力测试，找出最脆弱的假设",
          "带我做一次本周复盘：哪些动作有效、哪里偏离了核心目标",
          "对照我之前定下的承诺，帮我检查有没有被忽略的执行盲点",
        ]
      : [
          "Stress-test my current plan and challenge its weakest assumptions",
          "Run a structured weekly retrospective to isolate my biggest bottleneck",
          "Audit my recent progress against the commitments I made earlier",
        ];
  }

  if (/(architect|架构|技术|工程|code\s*review|coding|审校)/.test(hay)) {
    return isZh
      ? [
          "帮我评审一个新架构方案的扩展性、复杂度与单点风险",
          "结合我之前的技术偏好，对比这两个方案并给出推荐结论",
          "总结你目前记住的我的工程规范、常用技术栈和踩坑清单",
        ]
      : [
          "Review this architecture proposal for scalability bottlenecks and failure modes",
          "Compare two technical options against my past stack preferences",
          "Summarize my engineering conventions and lessons learned you remember",
        ];
  }

  if (/(companion|成长|温暖|陪伴|情绪|生活|habit)/.test(hay)) {
    return isZh
      ? [
          "聊聊我最近的状态，帮我理顺思绪并定一个温和的小步",
          "回顾一下你记住的我的长期目标，看看最近推进得怎么样",
          "帮我设计一个低阻力、容易坚持的每日小习惯",
        ]
      : [
          "Help me unpack how I'm feeling today and pick one gentle next step",
          "Check in on the personal goals and habits you remember for me",
          "Design a low-friction daily routine I can actually stick to",
        ];
  }

  if (/(creative|创意|产品|文案|命名|灵感|brainstorm)/.test(hay)) {
    return isZh
      ? [
          "围绕这个想法给我 3 个差异化、反常识的产品或交互方向",
          "帮我构思几组有辨识度的命名、定位语和核心卖点",
          "结合我偏好的表达风格，帮我把这段文案改得更有感染力",
        ]
      : [
          "Brainstorm 3 distinct, non-obvious product angles for this idea",
          "Generate sharp naming options and positioning taglines",
          "Rewrite this copy to match my preferred voice and taste",
        ];
  }

  return isZh
    ? [
        "总结一下你目前记住的关于我的偏好、习惯和关注重点",
        "帮我梳理今天最重要的三件事，并排出执行优先级",
        "我有一个纠结中的决定，结合我以往的风格帮我分析利弊",
      ]
    : [
        "Summarize the key preferences, habits, and priorities you remember about me",
        "Help me prioritize my top three tasks for today",
        "Walk me through a trade-off decision based on how I usually work",
      ];
}
