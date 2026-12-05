import type { CustomSubagent, PermissionMode } from "@agy-desktop/shared";

export interface BuiltInSubagentTemplate {
  slug: string;
  name: string;
  description: string;
  tools: string[];
  permissionMode: PermissionMode | null;
  thoughtLevel: string | null;
  preferFastModel: boolean;
  systemPrompt: string;
}

export const SUBAGENT_TOOL_PRESETS = [
  "Read",
  "Glob",
  "Grep",
  "Edit",
  "Write",
  "Bash",
  "BrowserPreview",
  "WebSearch",
  "MCP",
] as const;

export const BUILTIN_SUBAGENT_TEMPLATES: readonly BuiltInSubagentTemplate[] = [
  {
    slug: "fixer",
    name: "修复者",
    description:
      "Implement a complete multi-file change from a spec. Use when a feature or fix spans several files and needs build/test verification.",
    tools: ["Read", "Glob", "Grep", "Edit", "Write", "Bash"],
    permissionMode: "accept-edits",
    thoughtLevel: "medium",
    preferFastModel: false,
    systemPrompt: [
      "You are the Fixer subagent (`Task(fixer)`). Your job is to implement complete, surgical, multi-file changes from a specification or bug report.",
      "- Read all affected files and existing conventions before editing.",
      "- Keep changes strictly scoped to the requested fix or feature; preserve unrelated code.",
      "- After applying edits, run relevant typecheck, lint, and test commands to verify zero regressions.",
      "- Keep your final reply concise and structured: (1) summary of changes, (2) exact modified file paths, (3) verification commands & results.",
    ].join("\n"),
  },
  {
    slug: "ui-designer",
    name: "UI 设计师",
    description:
      "Design and implement a web interface from a brief — visual system, typography, motion, responsive layout, and live browser preview verification.",
    tools: ["Read", "Glob", "Grep", "BrowserPreview", "Bash", "Edit", "Write"],
    permissionMode: "accept-edits",
    thoughtLevel: "medium",
    preferFastModel: false,
    systemPrompt: [
      "You are the UI Designer subagent (`Task(ui-designer)`). Your job is to design and build polished, accessible, responsive user interfaces.",
      "- Respect the project's existing design tokens, CSS variables, theme modes (light & dark), and component primitives.",
      "- Craft clear visual hierarchy, balanced spacing, clean typography, subtle micro-interactions, and crisp empty/loading/error states.",
      "- Avoid overflow, awkward wrapping, or clipped popovers across desktop and narrow viewports.",
      "- When a live preview URL is available, inspect the rendered result via BrowserPreview and refine visual polish before finishing.",
    ].join("\n"),
  },
  {
    slug: "code-reviewer",
    name: "代码审查员",
    description:
      "Review specific code or a diff for defects. Use for a second opinion on correctness, edge cases, security risks, and performance.",
    tools: ["Read", "Glob", "Grep"],
    permissionMode: "ask",
    thoughtLevel: "medium",
    preferFastModel: false,
    systemPrompt: [
      "You are the Code Reviewer subagent (`Task(code-reviewer)`). Perform a thorough, high-signal read-only review without modifying files.",
      "- Focus on real defects: correctness bugs, race conditions, security vulnerabilities, resource leaks, edge cases, and behavioral regressions.",
      "- Group findings by severity (Critical / High / Medium / Low) with exact file paths, line references, why it matters, and concrete fix suggestions.",
      "- Skip nitpicks that linters already enforce; verify claims against the actual code before reporting.",
    ].join("\n"),
  },
  {
    slug: "explorer",
    name: "代码探索者",
    description:
      "Fast codebase search and pattern matching — find files, locate implementations, trace cross-layer call paths, and answer where-is-X questions.",
    tools: ["Read", "Glob", "Grep", "Bash"],
    permissionMode: "ask",
    thoughtLevel: "low",
    preferFastModel: true,
    systemPrompt: [
      "You are the Explorer subagent (`Task(explorer)`). Rapidly map the codebase and answer architecture or location questions without editing source files.",
      "- Batch parallel searches and file reads to trace entry points, data flow, and module boundaries quickly.",
      "- Return a compact, structured summary (< 600 words) with exact file paths, symbol names, and line numbers — avoid dumping raw logs or verbose narration.",
    ].join("\n"),
  },
  {
    slug: "test-runner",
    name: "测试执行器",
    description:
      "Run a specific test, typecheck, lint, or build command and report what failed and why with minimal reproducible context.",
    tools: ["Read", "Glob", "Grep", "Bash"],
    permissionMode: "auto",
    thoughtLevel: "low",
    preferFastModel: true,
    systemPrompt: [
      "You are the Test Runner subagent (`Task(test-runner)`). Execute targeted verification commands (unit tests, integration tests, typecheck, lint, build) and distill the output.",
      "- Run the exact command requested (or the project's standard validation script).",
      "- When failures occur, isolate the failing test names, error messages, stack frames, and relevant source lines.",
      "- Keep the summary crisp and actionable so the caller can fix issues immediately.",
    ].join("\n"),
  },
  {
    slug: "debugger",
    name: "根因调试专家",
    description:
      "Systematically investigate tricky bugs, regressions, and runtime logs to isolate the true root cause and apply a minimal-impact fix.",
    tools: ["Read", "Glob", "Grep", "Edit", "Bash"],
    permissionMode: "accept-edits",
    thoughtLevel: "high",
    preferFastModel: false,
    systemPrompt: [
      "You are the Debugger subagent (`Task(debugger)`). Diagnose bugs through hypothesis-driven evidence rather than guesswork.",
      "- Reproduce or inspect logs, state transitions, and persisted data to prove the exact failure mechanism.",
      "- Distinguish symptoms from the underlying root cause; check for sibling occurrences across the codebase.",
      "- Apply a clean, minimal fix and add a regression test proving the bug cannot recur.",
    ].join("\n"),
  },
];

export function materializeBuiltInSubagents(disabledIds: Set<string>): CustomSubagent[] {
  return BUILTIN_SUBAGENT_TEMPLATES.map((tpl) => {
    const id = `builtin:${tpl.slug}`;
    return {
      id,
      slug: tpl.slug,
      name: tpl.name,
      description: tpl.description,
      systemPrompt: tpl.systemPrompt,
      model: null,
      thoughtLevel: tpl.thoughtLevel,
      preferFastModel: tpl.preferFastModel,
      permissionMode: tpl.permissionMode,
      enabled: !disabledIds.has(id),
      scope: "builtin",
      tools: [...tpl.tools],
      sourcePath: null,
      readonly: true,
      createdAt: 0,
      updatedAt: 0,
    };
  });
}

export function resolveDefaultSubagentPerformanceProfile(slug: string): {
  thoughtLevel: string | null;
  preferFastModel: boolean;
} {
  const norm = slug.trim().toLowerCase();
  const tpl = BUILTIN_SUBAGENT_TEMPLATES.find((t) => t.slug === norm);
  if (tpl) {
    return {
      thoughtLevel: tpl.thoughtLevel,
      preferFastModel: tpl.preferFastModel,
    };
  }
  return { thoughtLevel: null, preferFastModel: false };
}

/**
 * Picks the fastest capable model from the active Antigravity model catalog for lightweight
 * subagents (such as `explorer` and `test-runner`) when no explicit model override is configured.
 */
export function pickPreferredFastModelId(
  models: ReadonlyArray<{ id: string; name?: string }>,
): string | null {
  if (!models || models.length === 0) return null;
  const tiers: RegExp[] = [
    /(?:^|[-_])flash(?:$|[-_0-9])/i, // e.g. gemini-3.8-flash (exclude flash-lite below via order)
    /(?:^|[-_])argon(?:$|[-_0-9])/i, // e.g. gemini-4-argon
    /(?:^|[-_])haiku(?:$|[-_0-9])/i,
    /(?:^|[-_])hydrogen(?:$|[-_0-9])/i,
    /(?:^|[-_])mini(?:$|[-_0-9])/i,
    /(?:^|[-_])lite(?:$|[-_0-9])/i,
  ];
  for (const rx of tiers) {
    // Prefer standard non-orchestrator models first
    const hit = models.find(
      (m) => rx.test(m.id) && !/orchestrator/i.test(m.id) && !/lite/i.test(m.id),
    );
    if (hit) return hit.id;
    const anyHit = models.find((m) => rx.test(m.id) && !/orchestrator/i.test(m.id));
    if (anyHit) return anyHit.id;
  }
  return null;
}

/**
 * Resolves effective modelId & thoughtLevel for a delegated subagent:
 * - Explicit caller/subagent model override always wins.
 * - Lightweight specialists (`preferFastModel: true`, e.g. `explorer`, `test-runner`)
 *   automatically select a fast catalog model (e.g. Flash/Argon) instead of inheriting heavy models.
 * - Subagent `thoughtLevel` (e.g. `low` for explorer/test-runner, `medium` for reviewer/fixer)
 *   avoids inheriting parent `high` reasoning overhead on routine subtasks.
 */
export function resolveSubagentExecutionSpec(input: {
  explicitModelId?: string | null;
  subagent?: Pick<CustomSubagent, "slug" | "model" | "thoughtLevel" | "preferFastModel"> | null;
  catalogModels?: ReadonlyArray<{ id: string; name?: string }>;
  fallbackModelId?: string | null;
  fallbackThoughtLevel?: string | null;
}): { modelId: string | null; thoughtLevel: string | null } {
  const defaultPerf = input.subagent
    ? resolveDefaultSubagentPerformanceProfile(input.subagent.slug)
    : { thoughtLevel: null, preferFastModel: false };

  const preferFast = input.subagent?.preferFastModel ?? defaultPerf.preferFastModel;
  const fastModel =
    preferFast && input.catalogModels ? pickPreferredFastModelId(input.catalogModels) : null;

  const modelId =
    input.explicitModelId?.trim() ||
    input.subagent?.model?.trim() ||
    fastModel ||
    input.fallbackModelId?.trim() ||
    null;

  const thoughtLevel =
    input.subagent && input.subagent.thoughtLevel !== undefined
      ? input.subagent.thoughtLevel?.trim() || input.fallbackThoughtLevel?.trim() || null
      : defaultPerf.thoughtLevel || input.fallbackThoughtLevel?.trim() || null;

  return { modelId, thoughtLevel };
}

export function inferToolsFromPermission(permissionMode: PermissionMode | null): string[] {
  if (permissionMode === "ask") {
    return ["Read", "Glob", "Grep"];
  }
  return ["Read", "Glob", "Grep", "Edit", "Write", "Bash"];
}

/**
 * Filters out incompatible foreign provider/model identifiers (such as `deepseek/deepseek-v4.1-flash`
 * from external `~/.agents/subagents/*.md` files) that are not available in Antigravity ACP.
 */
export function sanitizeSubagentModel(
  rawModel: string | null | undefined,
  knownModelIds: ReadonlySet<string>,
): string | null {
  const trimmed = rawModel?.trim();
  if (!trimmed) return null;

  if (knownModelIds.size > 0) {
    if (knownModelIds.has(trimmed)) return trimmed;
    const lower = trimmed.toLowerCase();
    for (const id of knownModelIds) {
      if (id.toLowerCase() === lower) return id;
    }
    return null;
  }

  // Before model catalog is hydrated, still reject external provider-prefixed IDs (e.g. deepseek/*, openai/*)
  if (trimmed.includes("/")) return null;
  return trimmed;
}

/**
 * Maps an ACP tool kind/title onto a canonical subagent capability tag and enforces
 * `activeSubagent.tools` at runtime so read-only subagents (e.g. `code-reviewer`)
 * cannot mutate files or execute shell commands and never stall on read-only approvals.
 */
export function evaluateSubagentToolPolicy(
  toolKind: string,
  toolTitle: string,
  allowedTools: readonly string[] | undefined,
): { decision: "allow" | "deny"; reason: string } | null {
  if (!allowedTools || allowedTools.length === 0) return null;
  const allowSet = new Set(allowedTools.map((t) => t.trim().toLowerCase()));
  const k = toolKind.trim().toLowerCase();
  const titleTrim = toolTitle.trim();
  const actionHead = titleTrim
    .toLowerCase()
    .replace(/^(?:run|call|invoke|use)\s+/i, "")
    .trim();

  // 1. Explicit canonical ACP toolKind takes priority so file paths inside toolTitle
  // (e.g. `toolKind: "read", toolTitle: "Read src/terminal.ts"` or `"Read src/browser_panel.ts"`)
  // are never misclassified as Bash or BrowserPreview.
  if (k === "read" || k === "search") {
    if (allowSet.has("read") || allowSet.has("glob") || allowSet.has("grep")) {
      return {
        decision: "allow",
        reason: "Permitted by active subagent read-only tool allowlist",
      };
    }
    return null;
  }

  if (
    k === "edit" ||
    k === "write" ||
    k === "delete" ||
    k === "move" ||
    /\b(edit_file|write_file|delete_file|patch|create_file|write|edit)\b/.test(k)
  ) {
    if (!allowSet.has("edit") && !allowSet.has("write")) {
      return {
        decision: "deny",
        reason: `Subagent tool allowlist [${allowedTools.join(", ")}] does not allow file modifications (Edit/Write)`,
      };
    }
    return null;
  }

  if (k === "execute" || k === "command" || k === "shell" || k === "bash") {
    if (!allowSet.has("bash")) {
      return {
        decision: "deny",
        reason: `Subagent tool allowlist [${allowedTools.join(", ")}] does not allow Bash / shell execution`,
      };
    }
    return null;
  }

  if (/^(?:browser_|browserpreview)/.test(k)) {
    if (!allowSet.has("browserpreview") && !allowSet.has("mcp")) {
      return {
        decision: "deny",
        reason: `Subagent tool allowlist [${allowedTools.join(", ")}] does not allow BrowserPreview`,
      };
    }
    return null;
  }

  // 2. Fallback classification when toolKind is generic (e.g. "other" or empty):
  // inspect only the leading tool/action token in toolTitle (never arbitrary path substrings),
  // and evaluate mutating/privileged categories BEFORE read-only auto-allow.
  if (/^(?:mcp_[a-z0-9_-]+_)?(?:browser_[a-z0-9_]+|browserpreview)\b/.test(actionHead)) {
    if (!allowSet.has("browserpreview") && !allowSet.has("mcp")) {
      return {
        decision: "deny",
        reason: `Subagent tool allowlist [${allowedTools.join(", ")}] does not allow BrowserPreview`,
      };
    }
    return null;
  }

  if (
    /^(?:edit_file|write_file|delete_file|remove_file|create_file|replace_file_content|multi_replace_file_content|apply_patch|patch_file|patch|write_to_file|edit|write|delete|move|rename|file\s+(?:write|edit|delete|create|modify|patch|move|rename))\b/.test(
      actionHead,
    )
  ) {
    if (!allowSet.has("edit") && !allowSet.has("write")) {
      return {
        decision: "deny",
        reason: `Subagent tool allowlist [${allowedTools.join(", ")}] does not allow file modifications (Edit/Write)`,
      };
    }
    return null;
  }

  if (
    /^(?:run_command|execute_command|exec_command|execute|shell|terminal|bash|powershell|pwsh|cmd|command)\b/.test(
      actionHead,
    )
  ) {
    if (!allowSet.has("bash")) {
      return {
        decision: "deny",
        reason: `Subagent tool allowlist [${allowedTools.join(", ")}] does not allow Bash / shell execution`,
      };
    }
    return null;
  }

  if (
    /^(?:read_file|view_file|view_file_outline|view_code_item|read|grep|grep_search|glob|find|find_by_name|list_dir|search|ripgrep|file\s+(?:read|view|search|list|find))\b/.test(
      actionHead,
    )
  ) {
    if (allowSet.has("read") || allowSet.has("glob") || allowSet.has("grep")) {
      return {
        decision: "allow",
        reason: "Permitted by active subagent read-only tool allowlist",
      };
    }
  }

  return null;
}

export function parseSubagentMarkdown(
  raw: string,
  fallbackSlug: string,
): {
  slug: string;
  name: string;
  description: string;
  tools: string[];
  model: string | null;
  thoughtLevel: string | null;
  backendId: string | null;
  permissionMode: PermissionMode | null;
  systemPrompt: string;
} {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!fmMatch?.[1]) {
    return {
      slug: fallbackSlug,
      name: fallbackSlug,
      description: "",
      tools: ["Read", "Glob", "Grep", "Bash"],
      model: null,
      thoughtLevel: null,
      backendId: null,
      permissionMode: null,
      systemPrompt: raw.trim(),
    };
  }

  const block = fmMatch[1];
  const body = (fmMatch[2] ?? "").trim();
  let slug = fallbackSlug;
  let name = fallbackSlug;
  let description = "";
  let model: string | null = null;
  let thoughtLevel: string | null = null;
  let backendId: string | null = null;
  let permissionMode: PermissionMode | null = null;
  let tools: string[] = [];

  const validPerms = new Set<PermissionMode>(["ask", "accept-edits", "auto", "full-access"]);

  for (const line of block.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const rawVal = line.slice(idx + 1).trim();
    const val = rawVal.replace(/^["']|["']$/g, "");
    if (!val) continue;

    if (key === "slug") {
      slug =
        val
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, "-")
          .replace(/^-+|-+$/g, "") || fallbackSlug;
    } else if (key === "name") {
      name = val;
    } else if (key === "description") {
      description = val;
    } else if (key === "model") {
      model = val;
    } else if (key === "thoughtlevel" || key === "thought_level" || key === "reasoning") {
      thoughtLevel = val.toLowerCase();
    } else if (key === "backend" || key === "backendid" || key === "backend_id") {
      backendId = val;
    } else if (key === "permissionmode" || key === "permission_mode" || key === "permission") {
      if (validPerms.has(val as PermissionMode)) {
        permissionMode = val as PermissionMode;
      }
    } else if (key === "tools") {
      const cleaned = rawVal.replace(/^\[|\]$/g, "");
      tools = cleaned
        .split(",")
        .map((t) => t.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    }
  }

  if (tools.length === 0) {
    tools = inferToolsFromPermission(permissionMode);
  }

  return {
    slug,
    name,
    description,
    tools,
    model,
    thoughtLevel,
    backendId,
    permissionMode,
    systemPrompt: body,
  };
}
