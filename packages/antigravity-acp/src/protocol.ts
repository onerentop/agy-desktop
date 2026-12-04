import {
  type AskQuestionOption,
  isCloudOrchestratorModel,
  type ModelOption,
  type PermissionOptionItem,
  type SlashCommand,
  type ThoughtLevelOption,
  type TodoStep,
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

export interface TrackedReadToolCall {
  toolCallId: string;
  title: string;
  kind: string;
  filePath: string;
}

function normalizeReadPathKey(filePath: string): string {
  const normalized = filePath.trim().replace(/\\/g, "/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/**
 * Tracks in-flight `read` tool calls and synthesizes missing terminal updates when
 * Antigravity serves a file via `fs/read_text_file` without emitting a closing
 * `tool_call_update(completed)` (matching T3 Code's `makeAntigravityReadRepair`).
 */
export function createReadCompletionRepair() {
  const pendingById = new Map<string, TrackedReadToolCall>();

  return {
    reset(): void {
      pendingById.clear();
    },
    trackToolCall(call: {
      toolCallId: string;
      title: string;
      kind: string;
      status: "pending" | "in_progress" | "completed" | "failed";
      changedPaths?: string[];
    }): void {
      if (call.status === "completed" || call.status === "failed") {
        pendingById.delete(call.toolCallId);
        return;
      }
      if (call.kind !== "read") return;
      const filePath = call.changedPaths?.[0]?.trim();
      if (!filePath) return;
      pendingById.set(call.toolCallId, {
        toolCallId: call.toolCallId,
        title: call.title,
        kind: call.kind,
        filePath,
      });
    },
    markReadServed(
      servedPath: string,
      succeeded: boolean,
    ): {
      toolCallId: string;
      title: string;
      kind: string;
      status: "completed" | "failed";
    } | null {
      const targetKey = normalizeReadPathKey(servedPath);
      if (!targetKey) return null;
      for (const [id, entry] of pendingById.entries()) {
        const entryKey = normalizeReadPathKey(entry.filePath);
        if (
          entryKey === targetKey ||
          entryKey.endsWith(`/${targetKey}`) ||
          targetKey.endsWith(`/${entryKey}`)
        ) {
          pendingById.delete(id);
          return {
            toolCallId: entry.toolCallId,
            title: entry.title,
            kind: entry.kind,
            status: succeeded ? "completed" : "failed",
          };
        }
      }
      return null;
    },
  };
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
  modelConfigId?: string | null;
  thoughtConfigId?: string | null;
}

export function parseAcpConfigOptions(configOptions: unknown): ParsedConfigOptions {
  if (!Array.isArray(configOptions)) {
    return {
      models: [],
      currentModelId: null,
      thoughtLevels: [],
      currentThoughtLevel: null,
      modelConfigId: null,
      thoughtConfigId: null,
    };
  }

  let currentModelId: string | null = null;
  let currentThoughtLevel: string | null = null;
  let modelConfigId: string | null = null;
  let thoughtConfigId: string | null = null;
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
      modelConfigId = typeof opt.id === "string" && opt.id.trim() ? opt.id.trim() : "model";
      currentModelId = typeof opt.currentValue === "string" ? opt.currentValue : null;
      for (const entry of flatOptions) {
        if (typeof entry.value !== "string") continue;
        rawModels.push({
          id: entry.value,
          name: typeof entry.name === "string" ? entry.name : entry.value,
          description: typeof entry.description === "string" ? entry.description : undefined,
        });
      }
    } else if (
      opt.category === "thought_level" ||
      opt.id === "thought_level" ||
      opt.id === "reasoning_effort"
    ) {
      thoughtConfigId =
        typeof opt.id === "string" && opt.id.trim() ? opt.id.trim() : "thought_level";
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
    // Cloud orchestrator models manage routing & reasoning depth server-side and never expose thought_level.
    thoughtLevels: isCloudOrchestratorModel(m) ? [] : [...thoughtLevels],
  }));

  const activeModel = models.find((m) => m.id === currentModelId) ?? currentModelId;
  const effectiveThoughtLevel = isCloudOrchestratorModel(activeModel) ? null : currentThoughtLevel;

  return {
    models,
    currentModelId,
    thoughtLevels,
    currentThoughtLevel: effectiveThoughtLevel,
    modelConfigId,
    thoughtConfigId,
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
    const rawWarning = meta?.["agy.security.warning"] as Record<string, unknown> | undefined;
    const warningText =
      typeof rawWarning?.message === "string" && rawWarning.message.trim()
        ? rawWarning.message.trim().slice(0, 512)
        : typeof rawWarning?.title === "string" && rawWarning.title.trim()
          ? rawWarning.title.trim().slice(0, 512)
          : undefined;
    const description =
      warningText ?? (typeof obj.description === "string" ? obj.description : undefined);

    out.push({
      optionId,
      name: typeof obj.name === "string" ? obj.name : optionId,
      kind: typeof obj.kind === "string" ? obj.kind : "allow_once",
      description,
      ...(warningText ? { warning: warningText } : {}),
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

export interface ElicitationQuestionSpec {
  fieldKey: string;
  otherFieldKey?: string;
  fieldType: "string" | "array" | "boolean";
  title: string;
  prompt: string;
  multiSelect: boolean;
  askOptions: AskQuestionOption[];
}

function extractEnumOptionsFromSchema(schema: Record<string, unknown>): AskQuestionOption[] {
  const oneOf = Array.isArray(schema.oneOf)
    ? schema.oneOf
    : Array.isArray(schema.anyOf)
      ? schema.anyOf
      : null;
  if (oneOf) {
    const out: AskQuestionOption[] = [];
    for (const item of oneOf) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const rawConst = obj.const ?? obj.value;
      if (rawConst === undefined || rawConst === null) continue;
      const optionId = String(rawConst);
      const label = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : optionId;
      const description =
        typeof obj.description === "string" && obj.description.trim()
          ? obj.description.trim()
          : undefined;
      out.push({ optionId, label, description });
    }
    if (out.length > 0) return out;
  }

  if (Array.isArray(schema.enum)) {
    const enumNames = Array.isArray(schema.enumNames) ? schema.enumNames : [];
    const out: AskQuestionOption[] = [];
    for (let i = 0; i < schema.enum.length; i++) {
      const val = schema.enum[i];
      if (val === undefined || val === null) continue;
      const optionId = String(val);
      const nameRaw = enumNames[i];
      const label = typeof nameRaw === "string" && nameRaw.trim() ? nameRaw.trim() : optionId;
      out.push({ optionId, label });
    }
    return out;
  }

  return [];
}

/**
 * Parses an ACP `elicitation/create` (`mode: "form"`) request payload into structured
 * interactive questions compatible with `AskToolCard`.
 *
 * Pairs Antigravity's `<key>_other` free-text sibling properties with their primary `<key>`
 * choice field so each question renders as a single card with clickable choices + "Other".
 */
export function extractQuestionsFromElicitation(
  params: Record<string, unknown>,
): ElicitationQuestionSpec[] {
  if (params.mode !== "form") return [];
  const requestedSchema = params.requestedSchema as Record<string, unknown> | undefined;
  const props = requestedSchema?.properties as Record<string, unknown> | undefined;
  if (!props || typeof props !== "object") return [];

  const entries = Object.entries(props);
  const propMap = new Map(entries);
  const consumedOtherKeys = new Set<string>();

  // First identify `<baseKey>_other` free-text companion fields for primary choice fields
  for (const [key, rawSchema] of entries) {
    if (!key.endsWith("_other") || !rawSchema || typeof rawSchema !== "object") continue;
    const baseKey = key.slice(0, -"_other".length);
    const otherSchema = rawSchema as Record<string, unknown>;
    if (
      baseKey &&
      propMap.has(baseKey) &&
      otherSchema.type === "string" &&
      extractEnumOptionsFromSchema(otherSchema).length === 0
    ) {
      consumedOtherKeys.add(key);
    }
  }

  const fallbackMessage =
    typeof params.message === "string" && params.message.trim()
      ? params.message.trim()
      : "Question";

  const questions: ElicitationQuestionSpec[] = [];
  for (const [key, rawSchema] of entries) {
    if (consumedOtherKeys.has(key)) continue;
    if (!rawSchema || typeof rawSchema !== "object") continue;
    const schema = rawSchema as Record<string, unknown>;
    const rawType = typeof schema.type === "string" ? schema.type : "string";

    const title =
      typeof schema.title === "string" && schema.title.trim()
        ? schema.title.trim()
        : fallbackMessage;
    const prompt =
      typeof schema.description === "string" && schema.description.trim()
        ? schema.description.trim()
        : title;
    const otherKey = `${key}_other`;
    const otherFieldKey = consumedOtherKeys.has(otherKey) ? otherKey : undefined;

    if (rawType === "array") {
      const itemsSchema =
        schema.items && typeof schema.items === "object"
          ? (schema.items as Record<string, unknown>)
          : {};
      const askOptions = extractEnumOptionsFromSchema(itemsSchema);
      questions.push({
        fieldKey: key,
        otherFieldKey,
        fieldType: "array",
        title,
        prompt,
        multiSelect: true,
        askOptions,
      });
    } else if (rawType === "boolean") {
      questions.push({
        fieldKey: key,
        otherFieldKey,
        fieldType: "boolean",
        title,
        prompt,
        multiSelect: false,
        askOptions: [
          { optionId: "true", label: "Yes" },
          { optionId: "false", label: "No" },
        ],
      });
    } else {
      const askOptions = extractEnumOptionsFromSchema(schema);
      questions.push({
        fieldKey: key,
        otherFieldKey,
        fieldType: "string",
        title,
        prompt,
        multiSelect: false,
        askOptions,
      });
    }
  }

  return questions;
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
