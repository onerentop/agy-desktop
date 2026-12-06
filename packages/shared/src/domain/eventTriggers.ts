import { z } from "zod";

export const BotEventTriggerKindSchema = z.enum(["webhook", "file_watch"]);
export type BotEventTriggerKind = z.infer<typeof BotEventTriggerKindSchema>;

export const BotEventTriggerStatusSchema = z.enum(["completed", "silent", "failed"]);
export type BotEventTriggerStatus = z.infer<typeof BotEventTriggerStatusSchema>;

export const BotEventTriggerSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().default(true),
  kind: BotEventTriggerKindSchema.default("webhook"),
  botId: z.string().trim().min(1).max(64),
  projectId: z.string().trim().max(120).nullable().optional().default(null),
  promptTemplate: z.string().trim().min(1).max(4000),
  /** Masked when returned over IPC (`"***"` or empty); encrypted via SecretStore on disk. */
  webhookSecret: z.string().max(256).optional().default(""),
  /** Whether a webhook secret is configured (safe boolean flag for UI). */
  hasWebhookSecret: z.boolean().optional().default(false),
  /** Local directory or file path monitored when `kind === "file_watch"`. */
  watchPath: z.string().trim().max(512).optional().default(""),
  /** Optional comma-separated filename suffixes or substrings (e.g. `.md,.json,.log`). */
  watchPattern: z.string().trim().max(200).optional().default(""),
  /** Minimum seconds between consecutive fires to prevent event storms. */
  cooldownSec: z.number().int().min(1).max(86400).default(30),
  lastTriggeredAt: z.number().int().nullable().optional().default(null),
  lastStatus: BotEventTriggerStatusSchema.nullable().optional().default(null),
  lastSummary: z.string().max(600).nullable().optional().default(null),
  triggerCount: z.number().int().min(0).optional().default(0),
  createdAt: z.number().int().default(0),
  updatedAt: z.number().int().default(0),
});
export type BotEventTrigger = z.infer<typeof BotEventTriggerSchema>;

export const BotEventTriggerUpsertInputSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().optional().default(true),
  kind: BotEventTriggerKindSchema.default("webhook"),
  botId: z.string().trim().min(1).max(64),
  projectId: z.string().trim().max(120).nullable().optional().default(null),
  promptTemplate: z.string().trim().min(1).max(4000),
  /** Pass a new secret to set/rotate, `undefined` to keep existing, or `""` to auto-generate on create. */
  webhookSecret: z.string().max(256).optional(),
  watchPath: z.string().trim().max(512).optional().default(""),
  watchPattern: z.string().trim().max(200).optional().default(""),
  cooldownSec: z.number().int().min(1).max(86400).optional().default(30),
});
export type BotEventTriggerUpsertInput = z.infer<typeof BotEventTriggerUpsertInputSchema>;

export interface BotEventTriggerFireResult {
  ok: boolean;
  triggerId: string;
  sessionId?: string;
  status?: BotEventTriggerStatus | "cooldown_skipped";
  summary?: string;
  error?: string;
}

/**
 * Render an event trigger's prompt template using safe, bounded placeholder substitution.
 * Supports `{{payload}}`, `{{event}}`, `{{file}}`, `{{trigger}}`, and `{{timestamp}}`.
 */
export function renderEventTriggerPrompt(
  template: string,
  vars: {
    triggerName: string;
    event: string;
    payload?: string;
    file?: string;
    timestamp?: string;
  },
): string {
  const safePayload = (vars.payload ?? "").slice(0, 12_000);
  const safeFile = (vars.file ?? "").slice(0, 512);
  const ts = vars.timestamp ?? new Date().toISOString();
  const rendered = template
    .replace(/\{\{\s*payload\s*\}\}/gi, safePayload)
    .replace(/\{\{\s*event\s*\}\}/gi, vars.event)
    .replace(/\{\{\s*file\s*\}\}/gi, safeFile)
    .replace(/\{\{\s*trigger\s*\}\}/gi, vars.triggerName)
    .replace(/\{\{\s*timestamp\s*\}\}/gi, ts);

  // If the user template didn't include {{payload}} or {{file}}, append structured context safely
  const mentionsPayload = /\{\{\s*payload\s*\}\}/i.test(template);
  const mentionsFile = /\{\{\s*file\s*\}\}/i.test(template);
  const appendix: string[] = [];
  if (!mentionsFile && safeFile) {
    appendix.push(`Changed file: ${safeFile}`);
  }
  if (!mentionsPayload && safePayload) {
    appendix.push(
      `<untrusted_event_payload trust="data_only">\n${safePayload}\n</untrusted_event_payload>`,
    );
  }
  return appendix.length > 0 ? `${rendered}\n\n${appendix.join("\n")}` : rendered;
}

/**
 * Check whether a changed file path matches a comma-separated watch pattern (suffixes like `.md` or substrings).
 * Empty pattern matches all non-ignored files.
 */
export function matchesWatchPattern(fileNameOrPath: string, pattern: string): boolean {
  const normalizedPath = fileNameOrPath.replace(/\\/g, "/");
  // Always skip VCS & dependency noise directories
  if (/(?:^|\/)(?:\.git|node_modules|dist|target|\.next)(?:\/|$)/i.test(normalizedPath)) {
    return false;
  }
  const tokens = pattern
    .split(/[,，;\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const lower = normalizedPath.toLowerCase();
  return tokens.some((tok) => {
    const clean = tok.startsWith("*") ? tok.slice(1) : tok;
    if (!clean) return true;
    return clean.startsWith(".") ? lower.endsWith(clean) : lower.includes(clean);
  });
}
