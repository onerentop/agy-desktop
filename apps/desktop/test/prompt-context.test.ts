import type { CustomSubagent, ProjectMemory, SkillEntry } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import {
  evaluateSubagentToolPolicy,
  materializeBuiltInSubagents,
  parseSubagentMarkdown,
  pickPreferredFastModelId,
  resolveSubagentExecutionSpec,
  sanitizeSubagentModel,
} from "../electron/main/builtinSubagents.ts";
import {
  buildEffectivePrompt,
  formatMemoriesWithBudget,
  parseInvokedSkill,
  parseInvokedSubagent,
} from "../electron/main/promptContext.ts";

describe("Batch 2 prompt context assembly (instructions, memory, skills, subagents)", () => {
  it("respects instructionsEnabled flag when injecting global and project instructions", () => {
    const enabledPrompt = buildEffectivePrompt({
      userText: "Fix tests",
      sessionMode: "agent",
      globalInstructions: "Always be concise.",
      projectInstructions: "Use pnpm workspace scripts.",
      instructionsEnabled: true,
    });
    expect(enabledPrompt).toContain("[GLOBAL INSTRUCTIONS]");
    expect(enabledPrompt).toContain("Always be concise.");
    expect(enabledPrompt).toContain("[PROJECT INSTRUCTIONS]");
    expect(enabledPrompt).toContain("Use pnpm workspace scripts.");

    const disabledPrompt = buildEffectivePrompt({
      userText: "Fix tests",
      sessionMode: "agent",
      globalInstructions: "Always be concise.",
      projectInstructions: "Use pnpm workspace scripts.",
      instructionsEnabled: false,
    });
    expect(disabledPrompt).toContain("[GLOBAL INSTRUCTIONS]");
    expect(disabledPrompt).not.toContain("[PROJECT INSTRUCTIONS]");
    expect(disabledPrompt).not.toContain("Use pnpm workspace scripts.");
  });

  it("filters disabled memories and enforces character budget truncation", () => {
    const memories: ProjectMemory[] = [
      {
        id: "m1",
        projectId: "p1",
        title: "Enabled Rule",
        content: "Always run cargo clippy before finishing.",
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "m2",
        projectId: "p1",
        title: "Disabled Rule",
        content: "Should NOT appear in prompt.",
        enabled: false,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "m3",
        projectId: "p1",
        title: "Huge Memory",
        content: "x".repeat(500),
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const formatted = formatMemoriesWithBudget(memories, 160);
    expect(formatted).toContain("Enabled Rule");
    expect(formatted).not.toContain("Disabled Rule");
    expect(formatted).toContain("truncated to stay within project memory budget");
  });

  it("parses and injects /skill:<name> and @agent:<slug> contexts", () => {
    const parsedSkill = parseInvokedSkill("/skill:release-check Verify build");
    expect(parsedSkill).toEqual({ skillName: "release-check", restText: "Verify build" });

    const parsedSub = parseInvokedSubagent("Please ask @agent:security-auditor to check auth.ts");
    expect(parsedSub?.slug).toBe("security-auditor");
    expect(parsedSub?.cleanedText).toBe("Please ask  to check auth.ts");

    const skill: SkillEntry = {
      key: "project:/repo/.agents/skills/release-check/SKILL.md",
      name: "release-check",
      description: "Release checklist",
      scope: "project",
      sourceDir: "/repo/.agents/skills",
      filePath: "/repo/.agents/skills/release-check/SKILL.md",
      relPath: ".agents/skills/release-check/SKILL.md",
      content: "1. Run tests\n2. Check changelog",
      enabled: true,
    };

    const subagent: CustomSubagent = {
      id: "sub1",
      slug: "security-auditor",
      name: "Security Auditor",
      description: "Audits auth boundaries",
      systemPrompt: "Inspect every trust boundary strictly.",
      model: null,
      permissionMode: "ask",
      enabled: true,
      createdAt: 1,
      updatedAt: 1,
    };

    const finalPrompt = buildEffectivePrompt({
      userText: "Check auth.ts",
      sessionMode: "plan",
      activeSkill: skill,
      activeSubagent: subagent,
    });

    expect(finalPrompt).toContain("[ACTIVE SKILL: release-check]");
    expect(finalPrompt).toContain("1. Run tests");
    expect(finalPrompt).toContain(
      "[CUSTOM SUBAGENT PERSONA: Security Auditor (@agent:security-auditor)]",
    );
    expect(finalPrompt).toContain("Inspect every trust boundary strictly.");
    expect(finalPrompt).toContain("[PLAN MODE]");
  });

  it("keeps /goal prefix at the start in goal mode even when context blocks are injected", () => {
    const withPlainText = buildEffectivePrompt({
      userText: "Ship v1 release cleanly",
      sessionMode: "goal",
      globalInstructions: "Be thorough.",
      projectInstructions: "Run pnpm test before finishing.",
      instructionsEnabled: true,
    });
    expect(withPlainText.startsWith("/goal ")).toBe(true);
    expect(withPlainText).toContain("[GLOBAL INSTRUCTIONS]");
    expect(withPlainText).toContain("[PROJECT INSTRUCTIONS]");
    expect(withPlainText).toContain("Ship v1 release cleanly");

    const withExistingPrefix = buildEffectivePrompt({
      userText: "/goal Ship v1 release cleanly",
      sessionMode: "goal",
      globalInstructions: "Be thorough.",
    });
    expect(withExistingPrefix.startsWith("/goal ")).toBe(true);
    expect(withExistingPrefix).not.toContain("/goal /goal");
    expect(withExistingPrefix).toContain("[GLOBAL INSTRUCTIONS]");
    expect(withExistingPrefix).toContain("Ship v1 release cleanly");

    const withFollowUps = buildEffectivePrompt({
      userText: "查一下北京今天天气",
      sessionMode: "agent",
      showFollowUpSuggestions: true,
    });
    expect(withFollowUps).toContain("[FOLLOW-UP SUGGESTIONS]");
    expect(withFollowUps).toContain("<!-- FOLLOW_UPS:");

    const withoutFollowUps = buildEffectivePrompt({
      userText: "查一下北京今天天气",
      sessionMode: "agent",
      showFollowUpSuggestions: false,
    });
    expect(withoutFollowUps).not.toContain("[FOLLOW-UP SUGGESTIONS]");

    const zhPrompt = buildEffectivePrompt({
      userText: "检查一下构建脚本",
      sessionMode: "agent",
      systemPrompt:
        "You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.\n\n<tools>\n- read: Read file contents\n- bash: Execute bash commands (ls, grep, find, etc.)\n- edit: Make precise file edits with exact text replacement, including multiple disjoint edits in one call\n- write: Create or overwrite files\n\nAdditional tools may be available.\n</tools>\n\n<rules>\n- Use bash or PowerShell for file operations like listing, searching, and finding files\n- Use read to examine files instead of cat or sed.\n- Use edit for targeted changes. Batch changes to one file in a single call.\n- Each edit's old text must exactly and uniquely match the original file. Keep matches short and non-overlapping; merge nearby changes without including large unchanged regions.\n- Use write only for new files or complete rewrites.\n- Be concise in your responses\n- Show file paths clearly when working with files\n- 优先在单轮并行发起独立的只读、搜索或子智能体调用，并在单条 shell 命令中合并连续检查步骤，减少多轮往返与重复启动 shell 的开销\n- 思考过程（thinking/reasoning）和所有回复都必须使用简体中文（代码、文件路径、命令、符号标识符与专有名词保留原文）\n</rules>",
      skipStaticContext: true,
      preferredLocale: "zh-CN",
      showFollowUpSuggestions: true,
    });
    expect(zhPrompt.startsWith("[LANGUAGE REQUIREMENT — 强制中文思考与回复]")).toBe(true);
    expect(zhPrompt).toContain("思考过程");
    expect(zhPrompt).toContain("简体中文");
    expect(zhPrompt).toContain("你是运行在 AGY Desktop 中的中文编程智能体助手");
    expect(zhPrompt).toContain("[后续建议]");
  });

  it("materializes built-in subagents, parses markdown subagents, and supports Task(<slug>) invocation", () => {
    const builtIns = materializeBuiltInSubagents(new Set(["builtin:ui-designer"]));
    expect(builtIns.map((b) => b.slug)).toEqual([
      "fixer",
      "ui-designer",
      "code-reviewer",
      "explorer",
      "test-runner",
      "debugger",
    ]);
    expect(builtIns.find((b) => b.slug === "fixer")?.enabled).toBe(true);
    expect(builtIns.find((b) => b.slug === "ui-designer")?.enabled).toBe(false);
    expect(builtIns.find((b) => b.slug === "fixer")?.tools).toContain("Edit");

    const parsedTask = parseInvokedSubagent("Task(code-reviewer) Audit the auth middleware");
    expect(parsedTask).toEqual({
      slug: "code-reviewer",
      cleanedText: "Audit the auth middleware",
    });

    const parsedMd = parseSubagentMarkdown(
      `---
name: perf-auditor
description: Profile hot paths and bundle size
tools: [Read, Glob, Grep, Bash]
permissionMode: ask
---
Measure before optimizing and cite exact file/line numbers.`,
      "perf-auditor",
    );
    expect(parsedMd).toMatchObject({
      slug: "perf-auditor",
      name: "perf-auditor",
      description: "Profile hot paths and bundle size",
      tools: ["Read", "Glob", "Grep", "Bash"],
      permissionMode: "ask",
    });
    expect(parsedMd.systemPrompt).toContain("Measure before optimizing");

    const reviewer = builtIns.find((b) => b.slug === "code-reviewer");
    expect(reviewer).toBeDefined();
    const promptWithTools = buildEffectivePrompt({
      userText: "Review diff",
      sessionMode: "agent",
      activeSubagent: reviewer ?? null,
    });
    expect(promptWithTools).toContain("Tools: Read, Glob, Grep");

    const knownModels = new Set(["gemini-4-neon", "claude-sonnet-5-5"]);
    expect(sanitizeSubagentModel("deepseek/deepseek-v4.1-flash", knownModels)).toBeNull();
    expect(sanitizeSubagentModel("deepseek/deepseek-v4.1-flash", new Set())).toBeNull();
    expect(sanitizeSubagentModel("gemini-4-neon", knownModels)).toBe("gemini-4-neon");
    expect(sanitizeSubagentModel("CLAUDE-SONNET-5-5", knownModels)).toBe("claude-sonnet-5-5");

    // Parent turns automatically receive proactive [AVAILABLE SUBAGENTS] roster for enabled subagents
    const rosterPrompt = buildEffectivePrompt({
      userText: "帮我优化设置页并做代码审查",
      sessionMode: "agent",
      availableSubagents: builtIns,
    });
    expect(rosterPrompt).toContain("[AVAILABLE SUBAGENTS — PROACTIVE AUTO-DELEGATION]");
    expect(rosterPrompt).toContain("PROACTIVELY delegate without waiting for the user");
    expect(rosterPrompt).toContain("`fixer` (修复者)");
    expect(rosterPrompt).toContain("`code-reviewer` (代码审查员)");
    expect(rosterPrompt).not.toContain("`ui-designer`");

    // Subsequent turns keep a lightweight auto-delegation reminder so long sessions never forget
    const subsequentAutoPrompt = buildEffectivePrompt({
      userText: "再帮我跑一下单测并检查边界 bug",
      sessionMode: "agent",
      skipStaticContext: true,
      availableSubagents: builtIns,
      autoDelegateSubagents: true,
    });
    expect(subsequentAutoPrompt).toContain("[SUBAGENT AUTO-DELEGATION]");
    expect(subsequentAutoPrompt).toContain("`test-runner`");
    expect(subsequentAutoPrompt).not.toContain("`ui-designer`");

    // Manual mode switches prompt to manual-only and omits subsequent-turn auto reminder
    const manualPrompt = buildEffectivePrompt({
      userText: "检查一下代码",
      sessionMode: "agent",
      availableSubagents: builtIns,
      autoDelegateSubagents: false,
    });
    expect(manualPrompt).toContain("[AVAILABLE SUBAGENTS — MANUAL MODE]");
    expect(manualPrompt).toContain("Auto-delegation is disabled");

    // Child worker sessions never receive parent auto-delegation roster (prevents recursion)
    const workerPrompt = buildEffectivePrompt({
      userText: "Run vitest",
      sessionMode: "agent",
      availableSubagents: builtIns,
      isWorkerSession: true,
    });
    expect(workerPrompt).not.toContain("AVAILABLE SUBAGENTS");
    expect(workerPrompt).not.toContain("SUBAGENT AUTO-DELEGATION");
  });

  it("enforces subagent tool allowlists accurately across canonical kinds, generic fallback titles, and tricky file paths", () => {
    const readOnly = ["Read", "Glob", "Grep"];

    // High-severity fix: generic toolKind="other" with mutating tool titles must be denied,
    // even if title starts with "File " or path contains "search"/"find".
    expect(evaluateSubagentToolPolicy("other", "edit_file src/app.ts", readOnly)?.decision).toBe(
      "deny",
    );
    expect(evaluateSubagentToolPolicy("other", "File write src/app.ts", readOnly)?.decision).toBe(
      "deny",
    );
    expect(
      evaluateSubagentToolPolicy("other", "write_file src/search.ts", readOnly)?.decision,
    ).toBe("deny");
    expect(
      evaluateSubagentToolPolicy("other", "Run write_to_file src/find.ts", readOnly)?.decision,
    ).toBe("deny");

    // Medium-severity fix: canonical read/search tools touching paths with shell/browser words
    // must NOT be misclassified as Bash or BrowserPreview.
    expect(evaluateSubagentToolPolicy("read", "Read src/terminal.ts", readOnly)?.decision).toBe(
      "allow",
    );
    expect(
      evaluateSubagentToolPolicy("read", "Read src/browser_panel.tsx", readOnly)?.decision,
    ).toBe("allow");
    expect(
      evaluateSubagentToolPolicy("search", "Grep execute in src/shell.ts", readOnly)?.decision,
    ).toBe("allow");
    expect(
      evaluateSubagentToolPolicy("other", "read_file src/terminal.ts", readOnly)?.decision,
    ).toBe("allow");

    // Generic fallback Bash / BrowserPreview tools are still denied for read-only subagents
    expect(evaluateSubagentToolPolicy("other", "run_command npm test", readOnly)?.decision).toBe(
      "deny",
    );
    expect(evaluateSubagentToolPolicy("other", "browser_click e12", readOnly)?.decision).toBe(
      "deny",
    );

    // Unknown tool targeting a path containing "search" must defer (null), not auto-allow
    expect(evaluateSubagentToolPolicy("other", "custom_action src/search.ts", readOnly)).toBeNull();
  });

  it("tiers subagent model and thoughtLevel for speed while honoring explicit user overrides", () => {
    const catalog = [
      { id: "gemini-4-neon", name: "Gemini 4 Neon" },
      { id: "gemini-4-argon", name: "Gemini 4 Argon" },
      { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
      { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
    ];
    expect(pickPreferredFastModelId(catalog)).toBe("gemini-3.8-flash");
    expect(pickPreferredFastModelId([{ id: "gemini-4-neon" }, { id: "gemini-4-argon" }])).toBe(
      "gemini-4-argon",
    );

    const builtIns = materializeBuiltInSubagents(new Set());
    const explorer = builtIns.find((b) => b.slug === "explorer");
    const reviewer = builtIns.find((b) => b.slug === "code-reviewer");
    const debuggerSub = builtIns.find((b) => b.slug === "debugger");

    // Explorer defaults to fast model + low thought level instead of inheriting heavy model + high
    expect(
      resolveSubagentExecutionSpec({
        subagent: explorer,
        catalogModels: catalog,
        fallbackModelId: "gemini-4-neon",
        fallbackThoughtLevel: "high",
      }),
    ).toEqual({ modelId: "gemini-3.8-flash", thoughtLevel: "low" });

    // Explicit user-selected model overrides fast-model auto-selection
    expect(
      resolveSubagentExecutionSpec({
        subagent: explorer ? { ...explorer, model: "claude-sonnet-5-5" } : null,
        catalogModels: catalog,
        fallbackModelId: "gemini-4-neon",
        fallbackThoughtLevel: "high",
      }),
    ).toEqual({ modelId: "claude-sonnet-5-5", thoughtLevel: "low" });

    // Code-reviewer keeps parent model quality with balanced medium thoughtLevel
    expect(
      resolveSubagentExecutionSpec({
        subagent: reviewer,
        catalogModels: catalog,
        fallbackModelId: "gemini-4-neon",
        fallbackThoughtLevel: "high",
      }),
    ).toEqual({ modelId: "gemini-4-neon", thoughtLevel: "medium" });

    // Debugger keeps high thoughtLevel for deep root-cause diagnosis
    expect(
      resolveSubagentExecutionSpec({
        subagent: debuggerSub,
        catalogModels: catalog,
        fallbackModelId: "gemini-4-neon",
        fallbackThoughtLevel: "medium",
      }),
    ).toEqual({ modelId: "gemini-4-neon", thoughtLevel: "high" });
  });
});
