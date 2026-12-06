import {
  buildAutoBotDraft,
  type GenerateBotDraftInput,
  GenerateBotDraftPayloadSchema,
  type GenerateBotDraftResult,
} from "@agy-desktop/shared";

export type EphemeralLlmRunner = (input: {
  prompt: string;
  timeoutMs?: number;
  sessionPrefix?: string;
}) => Promise<{ text: string; modelId: string | null }>;

const DEFAULT_GENERATION_TIMEOUT_MS = 28_000;

export function buildBotDraftMetaPrompt(input: GenerateBotDraftInput): string {
  const isZh = (input.locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const cleanName = input.name.trim();
  const cleanDesc = (input.description ?? "").trim();

  if (isZh) {
    return [
      "你是资深 AI 提示词工程师。请根据用户的 Bot 名称与定位，生成一套可直接用于长期记忆型 AI 助手（集成 Hindsight 长期记忆引擎）的完整人设配置。",
      "",
      `<user_bot>`,
      `名称: ${cleanName}`,
      `定位描述: ${cleanDesc || "（未提供，请结合名称精准补全一句清晰定位）"}`,
      `</user_bot>`,
      "",
      "<requirements>",
      "1. 全部内容使用自然、干练的简体中文。",
      "2. description: 1 句话概括该 Bot 的核心价值与长期协作定位（不超过 80 字）。",
      "3. systemPrompt: 350~650 字的高质量结构化 Markdown 提示词，包含：",
      "   - 清晰的角色定位与核心目标（紧扣该领域专业度，不要空泛套话）",
      "   - ## 工作方式（2~3 条可执行的推理/输出协议）",
      "   - ## 长期记忆协同（自然使用已召回上下文、不生硬说“根据记忆库”、新旧冲突简短求证）",
      "   - ## 表达与边界（显式反谄媚、去客套；若有高风险/专业边界需注明护栏）",
      "4. mission: 60~160 字的 Hindsight reflect_mission，说明该角色应重点沉淀哪些用户事实/偏好/进展，以及后台反思时的口径。",
      "5. starterPrompts: 恰好 3 条贴合该角色、用户开聊即可直接点击发送的高频开场白（每条 15~45 字）。",
      "6. disposition: 推荐的 Hindsight 性格三维度整数（1~5）：skepticism（质疑度）、literalism（字面严谨）、empathy（共情度），与该角色契合。",
      "</requirements>",
      "",
      "<output_format>",
      "严格仅输出一个合法 JSON 对象，不要包含任何解释、前后缀或 Markdown 围栏外文字：",
      '{"description":"...","systemPrompt":"...","mission":"...","starterPrompts":["...","...","..."],"disposition":{"skepticism":3,"literalism":3,"empathy":3}}',
      "</output_format>",
    ].join("\n");
  }

  return [
    "You are a senior AI prompt engineer. Generate a complete, production-ready persona configuration for a long-term memory AI Bot powered by Hindsight.",
    "",
    "<user_bot>",
    `Name: ${cleanName}`,
    `Description: ${cleanDesc || "(Not provided — infer a crisp one-sentence positioning from the name)"}`,
    "</user_bot>",
    "",
    "<requirements>",
    "1. Write all fields in crisp, natural English.",
    "2. description: 1 concise sentence summarizing the Bot's value and long-term role (<= 160 chars).",
    "3. systemPrompt: 220-420 words of structured Markdown instructions covering:",
    "   - Sharp role identity and domain objective (concrete, zero fluff)",
    "   - ## Operating Style (2-3 actionable workflow/output rules)",
    "   - ## Long-Term Memory Collaboration (weave recalled context naturally, never say 'According to my memory bank', briefly verify stale/conflicting facts)",
    "   - ## Candor & Guardrails (anti-sycophancy, direct peer tone, clear domain safety boundaries)",
    "4. mission: 40-100 words for Hindsight reflect_mission specifying what user facts/preferences/milestones to retain and how to reason when reflecting.",
    "5. starterPrompts: exactly 3 practical, clickable conversation starters tailored to this Bot (each 8-22 words).",
    "6. disposition: integer traits (1-5) matching the role: skepticism, literalism, empathy.",
    "</requirements>",
    "",
    "<output_format>",
    "Return ONLY a single valid JSON object with no surrounding prose:",
    '{"description":"...","systemPrompt":"...","mission":"...","starterPrompts":["...","...","..."],"disposition":{"skepticism":3,"literalism":3,"empathy":3}}',
    "</output_format>",
  ].join("\n");
}

function extractJsonCandidate(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    const inner = fenced[1].trim();
    if (inner.startsWith("{") && inner.endsWith("}")) {
      return inner;
    }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

function clampDispositionInt(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(5, Math.round(value)));
}

export function parseGeneratedBotDraft(
  rawText: string,
  fallbackDraft: ReturnType<typeof buildAutoBotDraft>,
): GenerateBotDraftResult | null {
  const candidate = extractJsonCandidate(rawText);
  if (!candidate) return null;

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(candidate);
  } catch {
    return null;
  }

  if (!parsedRaw || typeof parsedRaw !== "object" || Array.isArray(parsedRaw)) {
    return null;
  }
  const obj = parsedRaw as Record<string, unknown>;
  const rawDisp =
    obj.disposition && typeof obj.disposition === "object" && !Array.isArray(obj.disposition)
      ? (obj.disposition as Record<string, unknown>)
      : {};

  const normalizedStarters = Array.isArray(obj.starterPrompts)
    ? obj.starterPrompts
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.trim().slice(0, 240))
        .filter((s) => s.length > 0)
        .slice(0, 6)
    : [];

  const normalized = {
    description:
      typeof obj.description === "string" && obj.description.trim()
        ? obj.description.trim().slice(0, 400)
        : fallbackDraft.description,
    systemPrompt:
      typeof obj.systemPrompt === "string" ? obj.systemPrompt.trim().slice(0, 12000) : "",
    mission:
      typeof obj.mission === "string" && obj.mission.trim()
        ? obj.mission.trim().slice(0, 2000)
        : fallbackDraft.mission,
    starterPrompts:
      normalizedStarters.length > 0 ? normalizedStarters : fallbackDraft.starterPrompts,
    disposition: {
      skepticism: clampDispositionInt(rawDisp.skepticism, fallbackDraft.disposition.skepticism),
      literalism: clampDispositionInt(rawDisp.literalism, fallbackDraft.disposition.literalism),
      empathy: clampDispositionInt(rawDisp.empathy, fallbackDraft.disposition.empathy),
    },
  };

  const validated = GenerateBotDraftPayloadSchema.safeParse(normalized);
  if (!validated.success) return null;

  return {
    ...validated.data,
    source: "ai",
  };
}

export async function generateBotDraftWithFallback(
  input: GenerateBotDraftInput,
  runner?: EphemeralLlmRunner | null,
  options?: { timeoutMs?: number },
): Promise<GenerateBotDraftResult> {
  const localDraft = buildAutoBotDraft({
    name: input.name,
    description: input.description,
    locale: input.locale,
  });

  if (!runner) {
    return {
      description: localDraft.description,
      systemPrompt: localDraft.systemPrompt,
      mission: localDraft.mission,
      starterPrompts: localDraft.starterPrompts,
      disposition: localDraft.disposition,
      source: "local_fallback",
      fallbackReason: "No active AI runner available",
    };
  }

  try {
    const prompt = buildBotDraftMetaPrompt(input);
    const res = await runner({
      prompt,
      timeoutMs: options?.timeoutMs ?? DEFAULT_GENERATION_TIMEOUT_MS,
      sessionPrefix: "__bot_draft__",
    });
    const parsed = parseGeneratedBotDraft(res.text, localDraft);
    if (parsed) {
      return {
        ...parsed,
        modelId: res.modelId ?? null,
      };
    }
    return {
      description: localDraft.description,
      systemPrompt: localDraft.systemPrompt,
      mission: localDraft.mission,
      starterPrompts: localDraft.starterPrompts,
      disposition: localDraft.disposition,
      source: "local_fallback",
      modelId: res.modelId ?? null,
      fallbackReason: "Model returned invalid JSON format",
    };
  } catch (err) {
    return {
      description: localDraft.description,
      systemPrompt: localDraft.systemPrompt,
      mission: localDraft.mission,
      starterPrompts: localDraft.starterPrompts,
      disposition: localDraft.disposition,
      source: "local_fallback",
      fallbackReason: err instanceof Error ? err.message : String(err),
    };
  }
}
