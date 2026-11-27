import type {
  AskQuestionOption,
  ModelOption,
  PermissionOptionItem,
  SlashCommand,
  ThoughtLevelOption,
  TodoStep,
} from "@agy-desktop/shared";

const TOOL_TEXT_LIMIT = 8_000;

export function isInteractionQuestion(toolCallId: string | null | undefined): boolean {
  return typeof toolCallId === "string" && toolCallId.startsWith("interaction_");
}

export function isUpdateStepsTool(title: string | null | undefined): boolean {
  const t = title?.trim() ?? "";
  return t === "Run update_steps" || t === "Running update_steps" || t === "update_steps";
}

export function extractTodoSteps(rawInput: unknown): TodoStep[] | null {
  if (!rawInput || typeof rawInput !== "object") return null;
  const record = rawInput as Record<string, unknown>;
  const steps = record.steps;
  if (!Array.isArray(steps)) return null;

  const normalized: TodoStep[] = [];
  for (const item of steps) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const title = typeof obj.title === "string" ? obj.title : "";
    const statusRaw = typeof obj.status === "string" ? obj.status : "pending";
    const status: TodoStep["status"] =
      statusRaw === "in_progress" ||
      statusRaw === "done" ||
      statusRaw === "skipped" ||
      statusRaw === "failed"
        ? statusRaw
        : "pending";
    if (title) {
      normalized.push({ title, status });
    }
  }
  return normalized;
}

/**
 * Normalizes ACP standard `sessionUpdate: "plan"` entries (`PlanEntry[]`) into `TodoStep[]`.
 */
export function extractPlanTodoSteps(entries: unknown): TodoStep[] | null {
  if (!Array.isArray(entries)) return null;
  const normalized: TodoStep[] = [];
  for (const item of entries) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const content =
      typeof obj.content === "string"
        ? obj.content.trim()
        : typeof obj.title === "string"
          ? obj.title.trim()
          : "";
    if (!content) continue;
    const rawStatus = typeof obj.status === "string" ? obj.status.toLowerCase() : "pending";
    const status: TodoStep["status"] =
      rawStatus === "completed" || rawStatus === "done"
        ? "done"
        : rawStatus === "in_progress"
          ? "in_progress"
          : rawStatus === "failed"
            ? "failed"
            : rawStatus === "skipped" || rawStatus === "cancelled" || rawStatus === "canceled"
              ? "skipped"
              : "pending";
    normalized.push({ title: content, status });
  }
  return normalized;
}

export function truncateToolText(text: string): string {
  if (text.length <= TOOL_TEXT_LIMIT) return text;
  return `[Earlier output truncated]\n\n${text.slice(text.length - TOOL_TEXT_LIMIT)}`;
}

export function extractToolOutputText(rawOutput: unknown, content?: unknown): string | undefined {
  if (typeof rawOutput === "string" && rawOutput.trim()) {
    return truncateToolText(rawOutput);
  }
  if (rawOutput && typeof rawOutput === "object") {
    const obj = rawOutput as Record<string, unknown>;
    for (const key of ["combinedOutput", "combined_output", "output", "stdout", "text", "result"]) {
      const v = obj[key];
      if (typeof v === "string" && v.trim()) {
        return truncateToolText(v);
      }
    }
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const item of content) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      if (obj.type === "content" && obj.content && typeof obj.content === "object") {
        const inner = obj.content as Record<string, unknown>;
        if (typeof inner.text === "string") parts.push(inner.text);
      } else if (typeof obj.text === "string") {
        parts.push(obj.text);
      }
    }
    if (parts.length > 0) {
      return truncateToolText(parts.join("\n"));
    }
  }
  return undefined;
}

export function extractChangedPaths(rawInput: unknown, locations?: unknown): string[] {
  const paths = new Set<string>();
  if (Array.isArray(locations)) {
    for (const loc of locations) {
      if (
        loc &&
        typeof loc === "object" &&
        typeof (loc as Record<string, unknown>).path === "string"
      ) {
        paths.add((loc as Record<string, unknown>).path as string);
      }
    }
  }
  if (rawInput && typeof rawInput === "object") {
    const obj = rawInput as Record<string, unknown>;
    for (const key of ["Path", "path", "TargetFile", "file_path", "filePath"]) {
      if (typeof obj[key] === "string" && obj[key]) {
        paths.add(obj[key] as string);
      }
    }
  }
  return [...paths];
}

export interface ParsedConfigOptions {
  models: ModelOption[];
  currentModelId: string | null;
  thoughtLevels: ThoughtLevelOption[];
  currentThoughtLevel: string | null;
}

export function parseAcpConfigOptions(configOptions: unknown): ParsedConfigOptions {
  if (!Array.isArray(configOptions)) {
    return { models: [], currentModelId: null, thoughtLevels: [], currentThoughtLevel: null };
  }

  let currentModelId: string | null = null;
  let currentThoughtLevel: string | null = null;
  const thoughtLevels: ThoughtLevelOption[] = [];
  const rawModels: Array<{ id: string; name: string; description?: string }> = [];

  for (const item of configOptions) {
    if (!item || typeof item !== "object") continue;
    const opt = item as Record<string, unknown>;
    if (opt.type !== "select" || !Array.isArray(opt.options)) continue;

    const flatOptions: Array<Record<string, unknown>> = [];
    for (const entry of opt.options) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      if ("value" in e) {
        flatOptions.push(e);
      } else if (Array.isArray(e.options)) {
        for (const sub of e.options) {
          if (sub && typeof sub === "object") flatOptions.push(sub as Record<string, unknown>);
        }
      }
    }

    if (opt.id === "model" || opt.category === "model") {
      currentModelId = typeof opt.currentValue === "string" ? opt.currentValue : null;
      for (const entry of flatOptions) {
        if (typeof entry.value !== "string") continue;
        rawModels.push({
          id: entry.value,
          name: typeof entry.name === "string" ? entry.name : entry.value,
          description: typeof entry.description === "string" ? entry.description : undefined,
        });
      }
    } else if (opt.category === "thought_level" || opt.id === "thought_level") {
      currentThoughtLevel = typeof opt.currentValue === "string" ? opt.currentValue : null;
      for (const entry of flatOptions) {
        if (typeof entry.value !== "string") continue;
        thoughtLevels.push({
          value: entry.value,
          label: typeof entry.name === "string" ? entry.name : entry.value,
          description: typeof entry.description === "string" ? entry.description : undefined,
        });
      }
    }
  }

  const models: ModelOption[] = rawModels.map((m) => ({
    ...m,
    thoughtLevels: m.id === currentModelId ? thoughtLevels : thoughtLevels,
  }));

  return {
    models,
    currentModelId,
    thoughtLevels,
    currentThoughtLevel,
  };
}

export function normalizePermissionOptions(rawOptions: unknown): PermissionOptionItem[] {
  if (!Array.isArray(rawOptions)) return [];
  const out: PermissionOptionItem[] = [];
  for (const item of rawOptions) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const optionId = typeof obj.optionId === "string" ? obj.optionId : "";
    if (!optionId) continue;
    const meta = obj._meta as Record<string, unknown> | undefined;
    const warning = meta?.["agy.security.warning"] as Record<string, unknown> | undefined;
    const description =
      typeof warning?.message === "string"
        ? warning.message.slice(0, 512)
        : typeof obj.description === "string"
          ? obj.description
          : undefined;

    out.push({
      optionId,
      name: typeof obj.name === "string" ? obj.name : optionId,
      kind: typeof obj.kind === "string" ? obj.kind : "allow_once",
      description,
    });
  }
  return out;
}

export function selectPermissionOptionId(
  options: PermissionOptionItem[],
  decision: "allow_once" | "allow_session" | "deny",
): string | null {
  if (decision === "deny") {
    return (
      options.find((o) => o.kind === "reject_once")?.optionId ??
      options.find((o) => o.kind === "reject_always")?.optionId ??
      null
    );
  }
  if (decision === "allow_session") {
    return (
      options.find((o) => o.kind === "allow_once")?.optionId ??
      options.find((o) => o.kind === "allow_always")?.optionId ??
      options[0]?.optionId ??
      null
    );
  }
  return (
    options.find((o) => o.kind === "allow_once")?.optionId ??
    options.find((o) => o.kind === "allow_always")?.optionId ??
    options[0]?.optionId ??
    null
  );
}

export function extractAskQuestionFromPermission(
  toolCall: Record<string, unknown>,
  options: PermissionOptionItem[],
): { title: string; prompt: string; multiSelect: boolean; askOptions: AskQuestionOption[] } {
  const title = typeof toolCall.title === "string" ? toolCall.title : "Question";
  const rawInput = toolCall.rawInput as Record<string, unknown> | undefined;
  const prompt =
    (typeof rawInput?.question === "string" && rawInput.question) ||
    (typeof rawInput?.prompt === "string" && rawInput.prompt) ||
    title;
  const multiSelect = Boolean(rawInput?.multiSelect ?? rawInput?.is_multi_select);
  const askOptions: AskQuestionOption[] = options.map((opt) => ({
    optionId: opt.optionId,
    label: opt.name,
    description: opt.description,
  }));
  return { title, prompt, multiSelect, askOptions };
}

export function normalizeSlashCommands(rawCommands: unknown): SlashCommand[] {
  if (!Array.isArray(rawCommands)) return [];
  const out: SlashCommand[] = [];
  for (const item of rawCommands) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.name !== "string" || !obj.name.trim()) continue;
    out.push({
      name: obj.name.replace(/^\//, ""),
      description: typeof obj.description === "string" ? obj.description : undefined,
    });
  }
  return out;
}
