import type { CustomSubagent, ProjectMemory, SkillEntry } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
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
  });
});
