import {
  type AttachmentInput,
  formatAgyEffortLabel,
  type ModelOption,
  type PermissionMode,
  type QueuedPromptItem,
  type resolveEffectiveOrchestratorPair,
  type Session,
  type SessionMode,
  type SkillEntry,
  type CustomSubagent,
} from "@agy-desktop/shared";
import type { SessionDraft } from "../../stores/appStore.ts";

export const BUILTIN_SLASH_COMMANDS: Array<{ name: string; description: string }> = [
  { name: "new", description: "Start a new session" },
  { name: "compact", description: "Compact context into a checkpoint (/compact)" },
  {
    name: "rewind",
    description: "Rewind chat and/or workspace files to a previous turn (/rewind)",
  },
  { name: "image", description: "Generate or edit an image with aspect ratio & style controls" },
  { name: "plan", description: "Switch to Plan mode (/plan [prompt])" },
  { name: "goal", description: "Switch to Goal mode (/goal [prompt])" },
  { name: "agent", description: "Switch to Agent mode (/agent [prompt])" },
  { name: "clear", description: "Start a fresh session context" },
];

export type OpenPopover =
  | null
  | "mode"
  | "perm"
  | "model"
  | "context"
  | "clipboard"
  | "imageGen"
  | "backend";

export interface LargeTextChip {
  id: string;
  text: string;
  expanded: boolean;
}

export interface SessionContextChip {
  key: string;
  sessionId: string;
  blockId?: string;
  title: string;
  uri: string;
}

export interface SlashMatchItem {
  name: string;
  description?: string;
  group: "commands" | "skills";
}

export interface AtMatchItem {
  value: string;
  label: string;
  description?: string;
  group: "subagents" | "sessions" | "folders" | "files";
  sessionId?: string;
}

export const EMPTY_DRAFT: SessionDraft = { text: "", attachments: [] };
export const EMPTY_QUEUED_PROMPTS: QueuedPromptItem[] = [];
export const EMPTY_INPUT_HISTORY: string[] = [];
export const EMPTY_CLIPBOARD_HISTORY: string[] = [];
export const EMPTY_SLASH_MATCHES: SlashMatchItem[] = [];
export const EMPTY_AT_MATCHES: AtMatchItem[] = [];
export const AT_SEARCH_DEBOUNCE_MS = 140;

export const SLASH_MODE_ALIAS_MAP: Record<string, SessionMode> = {
  plan: "plan",
  "plan-mode": "plan",
  goal: "goal",
  "goal-mode": "goal",
  agent: "agent",
  "agent-mode": "agent",
};

export const BUILTIN_MODE_OPTIONS: ReadonlyArray<[SessionMode, string, string]> = [
  ["agent", "modeAgent", "modeAgentDesc"],
  ["plan", "modePlan", "modePlanDesc"],
  ["goal", "modeGoal", "modeGoalDesc"],
];

export const PERMISSION_MODE_OPTIONS: ReadonlyArray<[PermissionMode, string]> = [
  ["ask", "permAsk"],
  ["accept-edits", "permAcceptEdits"],
  ["auto", "permAuto"],
  ["full-access", "permFullAccess"],
];

export function mergeSlashCommands(
  availableCommands: ReadonlyArray<{ name: string; description?: string }>,
): Array<{ name: string; description?: string }> {
  const map = new Map<string, { name: string; description?: string }>();
  for (const c of BUILTIN_SLASH_COMMANDS) map.set(c.name, c);
  for (const c of availableCommands) map.set(c.name, c);
  return [...map.values()];
}

export function computeSlashMatches(params: {
  lockedByPendingPlan: boolean;
  slashDismissed: boolean;
  text: string;
  mergedCommands: ReadonlyArray<{ name: string; description?: string }>;
  skills: ReadonlyArray<SkillEntry>;
}): SlashMatchItem[] {
  const { lockedByPendingPlan, slashDismissed, text, mergedCommands, skills } = params;
  if (lockedByPendingPlan || slashDismissed || !text.startsWith("/") || text.includes(" ")) {
    return EMPTY_SLASH_MATCHES;
  }
  const q = text.slice(1).toLowerCase();
  const cmdHits = mergedCommands
    .filter((c) => c.name.toLowerCase().includes(q))
    .slice(0, 6)
    .map((c) => ({ ...c, group: "commands" as const }));
  const skillHits = skills
    .filter(
      (sk) =>
        sk.enabled &&
        (`skill:${sk.name}`.toLowerCase().includes(q) ||
          sk.name.toLowerCase().includes(q) ||
          sk.description.toLowerCase().includes(q)),
    )
    .slice(0, 8)
    .map((sk) => ({
      name: `skill:${sk.name}`,
      description: sk.description,
      group: "skills" as const,
    }));
  return [...cmdHits, ...skillHits];
}

export function extractActiveAtQuery(params: {
  lockedByPendingPlan: boolean;
  fileDismissed: boolean;
  hasSlashMatches: boolean;
  text: string;
}): string | null {
  const { lockedByPendingPlan, fileDismissed, hasSlashMatches, text } = params;
  if (lockedByPendingPlan || fileDismissed || hasSlashMatches) return null;
  const atMatch = /@([^\s@]*)$/.exec(text);
  return atMatch ? (atMatch[1] ?? "").toLowerCase() : null;
}

export function computeSyncAtMatches(params: {
  activeAtQuery: string | null;
  subagents: ReadonlyArray<CustomSubagent>;
  models: ReadonlyArray<ModelOption>;
  sessions: ReadonlyArray<Session>;
  currentSessionId: string;
  currentProjectId: string | null;
}): AtMatchItem[] {
  const { activeAtQuery, subagents, models, sessions, currentSessionId, currentProjectId } = params;
  if (activeAtQuery === null) return EMPTY_AT_MATCHES;

  const scopeRank = (scope?: string) => (scope === "project" ? 3 : scope === "global" ? 2 : 1);
  const dedupedSubs = new Map<string, CustomSubagent>();
  for (const sub of subagents) {
    if (!sub.enabled) continue;
    const key = sub.slug.toLowerCase();
    const prev = dedupedSubs.get(key);
    if (!prev || scopeRank(sub.scope) >= scopeRank(prev.scope)) {
      dedupedSubs.set(key, sub);
    }
  }
  const subHits = [...dedupedSubs.values()]
    .filter(
      (sub) =>
        `agent:${sub.slug}`.toLowerCase().includes(activeAtQuery) ||
        sub.slug.toLowerCase().includes(activeAtQuery) ||
        sub.name.toLowerCase().includes(activeAtQuery),
    )
    .slice(0, 8)
    .map((sub) => {
      const modelName = sub.model
        ? (models.find((m) => m.id === sub.model)?.name ?? sub.model)
        : null;
      return {
        value: `agent:${sub.slug}`,
        label: `@agent:${sub.slug}`,
        description: modelName ? `${sub.name} · ${modelName}` : sub.name,
        group: "subagents" as const,
      };
    });

  const sessionHits = sessions
    .filter((s) => {
      if (s.id === currentSessionId || s.archived) return false;
      if (!activeAtQuery) return true;
      return (
        `session:${s.id}`.toLowerCase().includes(activeAtQuery) ||
        s.title.toLowerCase().includes(activeAtQuery) ||
        s.id.toLowerCase().includes(activeAtQuery) ||
        "session".includes(activeAtQuery)
      );
    })
    .sort((a, b) => {
      const aSame = a.projectId === currentProjectId ? 1 : 0;
      const bSame = b.projectId === currentProjectId ? 1 : 0;
      if (aSame !== bSame) return bSame - aSame;
      return b.updatedAt - a.updatedAt;
    })
    .slice(0, 6)
    .map((s) => ({
      value: `session:${s.id}`,
      label: s.title,
      description: s.worktreeBranch ? `branch: ${s.worktreeBranch}` : s.id.slice(0, 8),
      group: "sessions" as const,
      sessionId: s.id,
    }));

  return [...subHits, ...sessionHits];
}

export function buildCompactPlannerBadge(
  effectiveOrchPair: ReturnType<typeof resolveEffectiveOrchestratorPair>,
  fallbackBadge: string,
): string {
  if (!effectiveOrchPair) return fallbackBadge;
  const { modelName, thoughtLevel } = effectiveOrchPair.planner;
  const shortName =
    modelName
      .replace(/^Gemini\s+\d+(?:\.\d+)?\s+/i, "")
      .replace(/^Claude\s+/i, "")
      .trim() || modelName;
  const effort = thoughtLevel ? formatAgyEffortLabel(thoughtLevel) : "";
  return effort ? `${shortName} · ${effort}` : shortName;
}

export function createLargeTextChip(text: string): LargeTextChip {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    text,
    expanded: false,
  };
}

export function mergeUniqueAttachments(
  prev: AttachmentInput[],
  incoming: AttachmentInput[],
): AttachmentInput[] {
  const seen = new Set(prev.map((a) => a.path));
  return [...prev, ...incoming.filter((a) => !seen.has(a.path))];
}

export function readFileAsBase64(file: File): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : null);
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}
