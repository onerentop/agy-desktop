import {
  MEMORY_BOT_DISPOSITION_PRESETS,
  MEMORY_BOT_PERSONA_TEMPLATES,
  type MemoryBotDisposition,
} from "@agy-desktop/shared";

export interface BotPersonaTemplate {
  id: string;
  label: string;
  badge: string;
  name: string;
  description: string;
  systemPrompt: string;
  mission: string;
  disposition: MemoryBotDisposition;
}

export interface DispositionPresetItem {
  id: string;
  label: string;
  desc: string;
  disposition: MemoryBotDisposition;
}

export const MOBILE_DISPOSITION_PRESETS: readonly DispositionPresetItem[] =
  MEMORY_BOT_DISPOSITION_PRESETS.map((preset) => ({
    id: preset.id,
    label: preset.zh.label,
    desc: preset.zh.desc,
    disposition: preset.disposition,
  }));

export const MOBILE_BOT_PERSONA_TEMPLATES: readonly BotPersonaTemplate[] =
  MEMORY_BOT_PERSONA_TEMPLATES.map((tpl) => ({
    id: tpl.id,
    label: tpl.zh.label,
    badge: tpl.zh.badge,
    name: tpl.zh.name,
    description: tpl.zh.description,
    systemPrompt: tpl.zh.systemPrompt,
    mission: tpl.zh.mission,
    disposition: tpl.disposition,
  }));

export function makeMobileBotId(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base || "bot"}-${suffix}`;
}
