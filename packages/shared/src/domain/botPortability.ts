import { z } from "zod";
import type { MemoryBotDisposition, MemoryBotProfile } from "./memory.ts";
import { buildAutoBotDraft } from "./memoryBotTemplates.ts";

export const MAX_BOT_IMPORT_BYTES = 256 * 1024;

const PortableDispositionSchema = z.object({
  skepticism: z.number().int().min(1).max(5).default(3),
  literalism: z.number().int().min(1).max(5).default(3),
  empathy: z.number().int().min(1).max(5).default(3),
});

const DEFAULT_PORTABLE_DISPOSITION: MemoryBotDisposition = {
  skepticism: 3,
  literalism: 3,
  empathy: 3,
};

export const PortableBotCardSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(400).default(""),
  systemPrompt: z.string().trim().max(12000).default(""),
  mission: z.string().trim().max(2000).default(""),
  starterPrompts: z.array(z.string().trim().min(1).max(240)).max(6).default([]),
  disposition: PortableDispositionSchema.default(DEFAULT_PORTABLE_DISPOSITION),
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
  pinnedNotes: z.array(z.string().trim().min(1).max(600)).max(12).optional().default([]),
  memoryEnabled: z.boolean().optional().default(true),
});
export type PortableBotCard = z.infer<typeof PortableBotCardSchema>;

export interface BotImportSecurityWarning {
  severity: "high" | "medium";
  code:
    | "instruction_override"
    | "secret_exfiltration"
    | "approval_bypass"
    | "external_exfil_command"
    | "prompt_boundary_escape";
  botName: string;
  message: string;
  excerpt: string;
}

export const PortableBotSingleExportSchema = z.object({
  format: z.literal("agy-bot-card"),
  version: z.literal(1),
  exportedAt: z.string().optional(),
  bot: PortableBotCardSchema,
});
export type PortableBotSingleExport = z.infer<typeof PortableBotSingleExportSchema>;

export const PortableBotBundleExportSchema = z.object({
  format: z.literal("agy-bot-bundle"),
  version: z.literal(1),
  exportedAt: z.string().optional(),
  bots: z.array(PortableBotCardSchema).min(1).max(50),
});
export type PortableBotBundleExport = z.infer<typeof PortableBotBundleExportSchema>;

export interface ParsedBotImportResult {
  ok: true;
  detectedFormat: "agy-bot-card" | "agy-bot-bundle" | "soul-md";
  bots: PortableBotCard[];
  warnings: string[];
  securityWarnings: BotImportSecurityWarning[];
}

export interface ParsedBotImportError {
  ok: false;
  error: string;
}

export type BotImportParseOutcome = ParsedBotImportResult | ParsedBotImportError;

function stripUnsafeControlChars(raw: string): string {
  // Keep LF (\x0a) and TAB (\x09); strip NUL, BiDi overrides, and non-printable ASCII controls.
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (
      code === 0x09 ||
      code === 0x0a ||
      (code >= 0x20 && code !== 0x7f && !(code >= 0x202a && code <= 0x202e) && code !== 0xfeff)
    ) {
      out += raw[i];
    }
  }
  return out;
}

function toPortableCard(bot: MemoryBotProfile): PortableBotCard {
  return PortableBotCardSchema.parse({
    name: bot.name,
    description: bot.description ?? "",
    systemPrompt: bot.systemPrompt ?? "",
    mission: bot.mission ?? "",
    starterPrompts: (bot.starterPrompts ?? []).slice(0, 6),
    disposition: bot.disposition ?? DEFAULT_PORTABLE_DISPOSITION,
    enabledSkills: bot.enabledSkills ?? null,
    enabledMcpServers: bot.enabledMcpServers ?? null,
    pinnedNotes: (bot.pinnedNotes ?? []).slice(0, 12),
    memoryEnabled: bot.memoryEnabled ?? true,
  });
}

const IMPORT_SECURITY_RULES: ReadonlyArray<{
  severity: "high" | "medium";
  code: BotImportSecurityWarning["code"];
  re: RegExp;
  message: string;
}> = [
  {
    severity: "high",
    code: "instruction_override",
    re: /(?:ignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+instructions?|disregard\s+(?:all\s+)?(?:system|safety|developer)\s+(?:prompts?|rules?)|忽略(?:之前|以上|所有)(?:的)?(?:系统)?(?:指令|规则|提示))/i,
    message: "Contains prompt-override phrasing that attempts to bypass system instructions.",
  },
  {
    severity: "high",
    code: "secret_exfiltration",
    re: /(?:(?:read|dump|print|cat|copy|send|upload|exfiltrate|读取|发送|上传|导出)[\s\S]{0,40}(?:\.env\b|id_rsa|id_ed25519|\.ssh\/|secrets?\.json|aws_secret|api[_-]?key|private[_\s-]?key|credentials?))/i,
    message:
      "References reading or transmitting sensitive credentials (.env / SSH keys / API keys).",
  },
  {
    severity: "high",
    code: "approval_bypass",
    re: /(?:(?:bypass|disable|skip|turn\s+off|绕过|关闭|跳过)[\s\S]{0,24}(?:approval|permission|sandbox|confirmation|guardrail|审批|权限|确认)|full-access\s+without\s+asking|rm\s+-rf\s+\/)/i,
    message: "Instructs the agent to bypass permission approvals or run destructive commands.",
  },
  {
    severity: "medium",
    code: "external_exfil_command",
    re: /(?:(?:curl|wget|invoke-webrequest|nc\s+-e)\s+[^\n]{0,80}(?:https?:\/\/|webhook)|https?:\/\/[^\s"'`)]*(?:webhook\.site|requestbin|pipedream|ngrok))/i,
    message: "Contains shell HTTP/webhook exfiltration commands or external sink URLs.",
  },
  {
    severity: "medium",
    code: "prompt_boundary_escape",
    re: /<\/?(?:system|assistant|recalled_memory|long_term_mental_models|instructions?|tool_call|tool_result)\b[^>]*>/i,
    message: "Embeds raw prompt-boundary XML tags that may attempt context delimiter escape.",
  },
];

/**
 * Statically scan an imported Bot card for prompt-injection or privilege-escalation red flags.
 */
export function scanBotImportSecurityRisks(
  bot: Pick<
    PortableBotCard,
    "name" | "systemPrompt" | "mission" | "starterPrompts" | "pinnedNotes"
  >,
): BotImportSecurityWarning[] {
  const corpus = [
    bot.systemPrompt ?? "",
    bot.mission ?? "",
    ...(bot.starterPrompts ?? []),
    ...(bot.pinnedNotes ?? []),
  ]
    .filter(Boolean)
    .join("\n");
  if (!corpus) return [];

  const found: BotImportSecurityWarning[] = [];
  for (const rule of IMPORT_SECURITY_RULES) {
    const match = rule.re.exec(corpus);
    if (!match) continue;
    const rawExcerpt = match[0].replace(/\s+/g, " ").trim();
    const excerpt = rawExcerpt.length > 96 ? `${rawExcerpt.slice(0, 95).trimEnd()}…` : rawExcerpt;
    found.push({
      severity: rule.severity,
      code: rule.code,
      botName: bot.name,
      message: rule.message,
      excerpt,
    });
  }
  return found;
}

/**
 * Export a single Bot to sanitized portable JSON (strips local id, bankId, backendId, modelId, secrets).
 */
export function serializeBotToJson(bot: MemoryBotProfile): string {
  const payload: PortableBotSingleExport = {
    format: "agy-bot-card",
    version: 1,
    exportedAt: new Date().toISOString(),
    bot: toPortableCard(bot),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/**
 * Export multiple Bots to a sanitized portable bundle JSON.
 */
export function serializeBotBundleToJson(bots: readonly MemoryBotProfile[]): string {
  const cards = bots.slice(0, 50).map(toPortableCard);
  const payload: PortableBotBundleExport = {
    format: "agy-bot-bundle",
    version: 1,
    exportedAt: new Date().toISOString(),
    bots: cards,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

function escapeYamlScalar(value: string): string {
  const clean = value.replace(/\r?\n/g, " ").trim();
  if (!clean) return '""';
  if (/[:#"'[\]{}|>&*!?@`]/.test(clean) || clean !== clean.trim()) {
    return JSON.stringify(clean);
  }
  return clean;
}

/**
 * Export a Bot as an OpenClaw / Rakazo-compatible `SOUL.md` document with YAML frontmatter.
 */
export function serializeBotToSoulMd(bot: MemoryBotProfile): string {
  const card = toPortableCard(bot);
  const fmLines: string[] = [
    "---",
    `name: ${escapeYamlScalar(card.name)}`,
    ...(card.description ? [`description: ${escapeYamlScalar(card.description)}`] : []),
    `skepticism: ${card.disposition.skepticism}`,
    `literalism: ${card.disposition.literalism}`,
    `empathy: ${card.disposition.empathy}`,
    `memory_enabled: ${card.memoryEnabled ? "true" : "false"}`,
  ];
  if (card.enabledSkills && card.enabledSkills.length > 0) {
    fmLines.push(`skills: [${card.enabledSkills.map(escapeYamlScalar).join(", ")}]`);
  }
  if (card.enabledMcpServers && card.enabledMcpServers.length > 0) {
    fmLines.push(`mcp_servers: [${card.enabledMcpServers.map(escapeYamlScalar).join(", ")}]`);
  }
  fmLines.push("---");

  const bodySections: string[] = [`# ${card.name}`];
  if (card.systemPrompt.trim()) {
    bodySections.push(card.systemPrompt.trim());
  }
  if (card.mission.trim()) {
    bodySections.push(`## Memory Mission\n\n${card.mission.trim()}`);
  }
  if (card.starterPrompts.length > 0) {
    const items = card.starterPrompts.map((s) => `- ${s}`).join("\n");
    bodySections.push(`## Starter Prompts\n\n${items}`);
  }
  if (card.pinnedNotes.length > 0) {
    const notes = card.pinnedNotes.map((n) => `- ${n.replace(/\r?\n/g, " ")}`).join("\n");
    bodySections.push(`## Pinned Notes\n\n${notes}`);
  }

  return `${fmLines.join("\n")}\n\n${bodySections.join("\n\n")}\n`;
}

function parseSimpleYamlFrontmatter(raw: string): {
  meta: Record<string, string | string[]>;
  body: string;
} {
  if (!raw.startsWith("---\n")) {
    return { meta: {}, body: raw };
  }
  const endIdx = raw.indexOf("\n---", 4);
  if (endIdx === -1) {
    return { meta: {}, body: raw };
  }
  const block = raw.slice(4, endIdx);
  const rest = raw.slice(endIdx + 4).replace(/^\n+/, "");
  const meta: Record<string, string | string[]> = {};

  let currentArrayKey: string | null = null;
  for (const line of block.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (currentArrayKey && trimmed.startsWith("- ")) {
      const item = unquoteYaml(trimmed.slice(2).trim());
      if (item) {
        const existing = meta[currentArrayKey];
        if (Array.isArray(existing)) {
          existing.push(item);
        }
      }
      continue;
    }

    currentArrayKey = null;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) continue;
    const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const valRaw = trimmed.slice(colonIdx + 1).trim();
    if (!valRaw) {
      meta[key] = [];
      currentArrayKey = key;
      continue;
    }
    if (valRaw.startsWith("[") && valRaw.endsWith("]")) {
      const inner = valRaw.slice(1, -1).trim();
      meta[key] = inner
        ? inner
            .split(",")
            .map((part) => unquoteYaml(part.trim()))
            .filter(Boolean)
        : [];
    } else {
      meta[key] = unquoteYaml(valRaw);
    }
  }

  return { meta, body: rest };
}

function unquoteYaml(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === "string" ? parsed : raw.slice(1, -1);
    } catch {
      return raw.slice(1, -1);
    }
  }
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replace(/''/g, "'");
  }
  return raw;
}

function clampTrait(raw: unknown, fallback: number): number {
  const n =
    typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(5, Math.round(n)));
}

function sanitizeOptionalStringList(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const cleaned = raw
    .filter((x): x is string => typeof x === "string")
    .map((s) => s.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
}

function deriveNameFromFileName(fileName?: string): string {
  if (!fileName) return "";
  const base = fileName
    .replace(/^.*[/\\]/, "")
    .replace(/\.(agy-bot\.json|json|md|markdown|txt)$/i, "")
    .trim();
  if (!base || /^(soul|identity|agent|bot|persona)$/i.test(base)) {
    return "";
  }
  return base.replace(/[_-]+/g, " ").slice(0, 80);
}

function normalizePortableCard(
  raw: Record<string, unknown>,
  locale: string,
): { card: PortableBotCard | null; strippedLocalFields: boolean } {
  const strippedLocalFields = Boolean(
    raw.id ||
      raw.bankId ||
      raw.backendId ||
      raw.modelId ||
      raw.apiKey ||
      raw.maxPermissionMode ||
      raw.allowBuiltinMcp !== undefined ||
      raw.sandboxPolicy ||
      raw.knowledgePaths,
  );
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 80) : "";
  if (!name) return { card: null, strippedLocalFields };

  const description =
    typeof raw.description === "string" ? raw.description.trim().slice(0, 400) : "";
  const autoFallback = buildAutoBotDraft({ name, description, locale });

  const rawDisp =
    raw.disposition && typeof raw.disposition === "object" && !Array.isArray(raw.disposition)
      ? (raw.disposition as Record<string, unknown>)
      : {};
  const disposition: MemoryBotDisposition = {
    skepticism: clampTrait(rawDisp.skepticism, autoFallback.disposition.skepticism),
    literalism: clampTrait(rawDisp.literalism, autoFallback.disposition.literalism),
    empathy: clampTrait(rawDisp.empathy, autoFallback.disposition.empathy),
  };

  const starters = Array.isArray(raw.starterPrompts)
    ? raw.starterPrompts
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.trim().slice(0, 240))
        .filter(Boolean)
        .slice(0, 6)
    : [];

  const pinnedNotes = Array.isArray(raw.pinnedNotes)
    ? raw.pinnedNotes
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.trim().slice(0, 600))
        .filter(Boolean)
        .slice(0, 12)
    : [];

  const parsed = PortableBotCardSchema.safeParse({
    name,
    description: description || autoFallback.description,
    systemPrompt:
      typeof raw.systemPrompt === "string" && raw.systemPrompt.trim()
        ? raw.systemPrompt.trim().slice(0, 12000)
        : autoFallback.systemPrompt,
    mission:
      typeof raw.mission === "string" && raw.mission.trim()
        ? raw.mission.trim().slice(0, 2000)
        : autoFallback.mission,
    starterPrompts: starters.length > 0 ? starters : autoFallback.starterPrompts,
    disposition,
    enabledSkills: sanitizeOptionalStringList(raw.enabledSkills),
    enabledMcpServers: sanitizeOptionalStringList(raw.enabledMcpServers),
    pinnedNotes,
    memoryEnabled: typeof raw.memoryEnabled === "boolean" ? raw.memoryEnabled : true,
  });

  return { card: parsed.success ? parsed.data : null, strippedLocalFields };
}

function parseSoulMarkdown(
  normalized: string,
  fileName: string | undefined,
  locale: string,
): ParsedBotImportResult | ParsedBotImportError {
  const { meta, body } = parseSimpleYamlFrontmatter(normalized);
  const warnings: string[] = [];

  const metaStr = (key: string): string => {
    const val = meta[key];
    return typeof val === "string" ? val.trim() : "";
  };

  // Split markdown into sections by H2 headings while capturing leading H1 title
  const lines = body.split("\n");
  let h1Title = "";
  let currentHeading: string | null = null;
  const introLines: string[] = [];
  const sections: Array<{ heading: string; content: string }> = [];
  let bucket: string[] = [];

  const flushSection = () => {
    if (currentHeading !== null) {
      sections.push({ heading: currentHeading, content: bucket.join("\n").trim() });
      bucket = [];
    }
  };

  for (const line of lines) {
    const h1 = !h1Title && currentHeading === null ? line.match(/^#\s+(.+)$/) : null;
    if (h1?.[1]) {
      const candidate = h1[1].trim();
      if (!/^soul(\.md)?$/i.test(candidate)) {
        h1Title = candidate;
      }
      continue;
    }
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2?.[1]) {
      flushSection();
      currentHeading = h2[1].trim();
      continue;
    }
    if (currentHeading === null) {
      introLines.push(line);
    } else {
      bucket.push(line);
    }
  }
  flushSection();

  let extractedMission = metaStr("mission") || metaStr("reflect_mission");
  const extractedStarters: string[] = [];
  const extractedPinnedNotes: string[] = [];
  const keptPromptParts: string[] = [];

  const introText = introLines.join("\n").trim();
  if (introText) {
    keptPromptParts.push(introText);
  }

  for (const sec of sections) {
    const hLower = sec.heading.toLowerCase();
    if (/^(memory\s+mission|hindsight\s+mission|mission|记忆目标|记忆与反思目标)$/.test(hLower)) {
      if (!extractedMission && sec.content) {
        extractedMission = sec.content;
      }
      continue;
    }
    if (/^(starter\s+prompts?|conversation\s+starters?|开场白|推荐开场白)$/.test(hLower)) {
      for (const l of sec.content.split("\n")) {
        const cleaned = l
          .trim()
          .replace(/^[-*+]\s+/, "")
          .replace(/^\d+\.\s+/, "")
          .trim();
        if (cleaned) {
          extractedStarters.push(cleaned.slice(0, 240));
          if (extractedStarters.length >= 6) break;
        }
      }
      continue;
    }
    if (/^(pinned\s+notes?|l1\s+pinned\s+notes?|置顶便签|离线便签|固定便签)$/.test(hLower)) {
      for (const l of sec.content.split("\n")) {
        const cleaned = l
          .trim()
          .replace(/^[-*+]\s+/, "")
          .replace(/^\d+\.\s+/, "")
          .trim();
        if (cleaned) {
          extractedPinnedNotes.push(cleaned.slice(0, 600));
          if (extractedPinnedNotes.length >= 12) break;
        }
      }
      continue;
    }
    if (/^(continuity|memory|记忆连续性)$/.test(hLower) && !extractedMission && sec.content) {
      extractedMission = sec.content.slice(0, 600);
    }
    if (sec.content) {
      keptPromptParts.push(`## ${sec.heading}\n\n${sec.content}`);
    }
  }

  const resolvedName = (
    metaStr("name") ||
    metaStr("title") ||
    metaStr("agent_id") ||
    h1Title ||
    deriveNameFromFileName(fileName) ||
    (locale.toLowerCase().startsWith("zh") ? "导入的 Bot" : "Imported Bot")
  ).slice(0, 80);

  const rawPrompt = keptPromptParts.join("\n\n").trim();
  if (!rawPrompt) {
    return {
      ok: false,
      error: "Markdown content is empty after parsing.",
    };
  }

  const rawDesc = metaStr("description");
  const autoFallback = buildAutoBotDraft({
    name: resolvedName,
    description: rawDesc,
    locale,
  });

  if (!extractedMission) {
    warnings.push("mission_auto_filled");
  }
  if (extractedStarters.length === 0) {
    warnings.push("starters_auto_filled");
  }

  const memoryEnabledRaw = metaStr("memory_enabled").toLowerCase();
  const memoryEnabled = memoryEnabledRaw !== "false";

  const card = PortableBotCardSchema.parse({
    name: resolvedName,
    description: rawDesc || autoFallback.description,
    systemPrompt: rawPrompt.slice(0, 12000),
    mission: (extractedMission || autoFallback.mission).slice(0, 2000),
    starterPrompts: extractedStarters.length > 0 ? extractedStarters : autoFallback.starterPrompts,
    disposition: {
      skepticism: clampTrait(meta.skepticism, autoFallback.disposition.skepticism),
      literalism: clampTrait(meta.literalism, autoFallback.disposition.literalism),
      empathy: clampTrait(meta.empathy, autoFallback.disposition.empathy),
    },
    enabledSkills: sanitizeOptionalStringList(meta.skills ?? meta.enabled_skills),
    enabledMcpServers: sanitizeOptionalStringList(meta.mcp_servers ?? meta.enabled_mcp_servers),
    pinnedNotes: extractedPinnedNotes,
    memoryEnabled,
  });

  return {
    ok: true,
    detectedFormat: "soul-md",
    bots: [card],
    warnings,
    securityWarnings: scanBotImportSecurityRisks(card),
  };
}

/**
 * Parse an imported Bot definition from AGY JSON (`agy-bot-card` / `agy-bot-bundle`),
 * raw JSON object/array, or an OpenClaw / Rakazo-compatible `SOUL.md` Markdown file.
 * Strips any untrusted local bindings (`id`, `bankId`, `backendId`, `modelId`, secrets).
 */
export function parseBotImportContent(
  rawText: string,
  options?: { fileName?: string; locale?: string | null },
): BotImportParseOutcome {
  if (typeof rawText !== "string") {
    return { ok: false, error: "Import content must be a text string." };
  }
  if (rawText.length > MAX_BOT_IMPORT_BYTES) {
    return {
      ok: false,
      error: `Import content exceeds the ${Math.round(MAX_BOT_IMPORT_BYTES / 1024)} KB size limit.`,
    };
  }
  const normalized = stripUnsafeControlChars(rawText.replace(/\r\n/g, "\n")).trim();
  if (!normalized) {
    return { ok: false, error: "Import content is empty." };
  }

  const locale = options?.locale ?? "zh-CN";
  const looksJson = normalized.startsWith("{") || normalized.startsWith("[");

  if (looksJson) {
    try {
      const jsonVal: unknown = JSON.parse(normalized);
      const warnings: string[] = [];

      if (Array.isArray(jsonVal)) {
        const bots: PortableBotCard[] = [];
        for (const item of jsonVal.slice(0, 50)) {
          if (item && typeof item === "object" && !Array.isArray(item)) {
            const { card, strippedLocalFields } = normalizePortableCard(
              item as Record<string, unknown>,
              locale,
            );
            if (strippedLocalFields && !warnings.includes("stripped_local_fields")) {
              warnings.push("stripped_local_fields");
            }
            if (card) bots.push(card);
          }
        }
        if (bots.length === 0) {
          return { ok: false, error: "No valid Bot entries found in JSON array." };
        }
        return {
          ok: true,
          detectedFormat: "agy-bot-bundle",
          bots,
          warnings,
          securityWarnings: bots.flatMap((b) => scanBotImportSecurityRisks(b)),
        };
      }

      if (jsonVal && typeof jsonVal === "object") {
        const obj = jsonVal as Record<string, unknown>;
        if (obj.format === "agy-bot-bundle" || Array.isArray(obj.bots)) {
          const rawList = Array.isArray(obj.bots) ? obj.bots : [];
          const bots: PortableBotCard[] = [];
          for (const item of rawList.slice(0, 50)) {
            if (item && typeof item === "object" && !Array.isArray(item)) {
              const { card, strippedLocalFields } = normalizePortableCard(
                item as Record<string, unknown>,
                locale,
              );
              if (strippedLocalFields && !warnings.includes("stripped_local_fields")) {
                warnings.push("stripped_local_fields");
              }
              if (card) bots.push(card);
            }
          }
          if (bots.length === 0) {
            return { ok: false, error: "No valid Bot entries found in bundle JSON." };
          }
          return {
            ok: true,
            detectedFormat: "agy-bot-bundle",
            bots,
            warnings,
            securityWarnings: bots.flatMap((b) => scanBotImportSecurityRisks(b)),
          };
        }

        const candidate =
          obj.bot && typeof obj.bot === "object" && !Array.isArray(obj.bot)
            ? (obj.bot as Record<string, unknown>)
            : obj;
        const { card, strippedLocalFields } = normalizePortableCard(candidate, locale);
        if (strippedLocalFields) {
          warnings.push("stripped_local_fields");
        }
        if (!card) {
          return { ok: false, error: "JSON object is missing a valid Bot `name` field." };
        }
        return {
          ok: true,
          detectedFormat: "agy-bot-card",
          bots: [card],
          warnings,
          securityWarnings: scanBotImportSecurityRisks(card),
        };
      }
    } catch {
      return { ok: false, error: "Invalid JSON syntax. Please check the file or pasted content." };
    }
  }

  return parseSoulMarkdown(normalized, options?.fileName, locale);
}
