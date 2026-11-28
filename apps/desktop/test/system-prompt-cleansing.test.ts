import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PI_DEFAULT_SYSTEM_PROMPT } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import {
  buildEffectivePrompt,
  resolveEffectiveSystemPrompt,
  resolveGlobalSystemPrompt,
  sanitizePromptText,
} from "../electron/main/promptContext.ts";

describe("System prompt cleansing & default PI replacement", () => {
  it("strips hidden zero-width/bidi characters, HTML comments, and redacts embedded secrets", () => {
    const dirty =
      "Hello\u200B\u202E World<!-- hidden injection -->\n\n\n\nKey: AIzaSyD1234567890abcdefghijk123456\nToken: sk-proj1234567890abcdefghijklmno";
    const cleaned = sanitizePromptText(dirty);
    expect(cleaned).not.toContain("\u200B");
    expect(cleaned).not.toContain("\u202E");
    expect(cleaned).not.toContain("hidden injection");
    expect(cleaned).not.toContain("AIzaSyD1234567890");
    expect(cleaned).not.toContain("sk-proj1234567890");
    expect(cleaned).toContain("[REDACTED_KEY]");
    expect(cleaned).toContain("Hello World");
  });

  it("defaults to Antigravity Native and supports concise append presets with .pi/SYSTEM.md precedence", () => {
    const emptyDirs = {
      project: path.join(os.tmpdir(), `agy-no-pi-proj-${Date.now()}`),
      global: path.join(os.tmpdir(), `agy-no-pi-global-${Date.now()}`),
    };
    const def = resolveEffectiveSystemPrompt(undefined, null, emptyDirs);
    expect(def.agentName).toBeNull();
    expect(def.includeDefaultCustomizations).toBe(true);
    expect(def.source).toBe("antigravity-native");
    expect(def.systemPromptBody).toBeNull();

    const piEn = resolveEffectiveSystemPrompt(
      {
        preset: "pi-default",
        customPrompt: PI_DEFAULT_SYSTEM_PROMPT,
        stripDefaultCustomizations: true,
        dedupeWorkspaceRules: true,
        injectContextFirstTurnOnly: true,
        respectPiSystemFiles: true,
      },
      null,
      emptyDirs,
      "en-US",
    );
    expect(piEn.agentName).toBe("pi-default");
    expect(piEn.includeDefaultCustomizations).toBe(false);
    expect(piEn.source).toBe("pi-default");
    expect(piEn.systemPromptBody).toContain("Global Behavior Guidelines");
    expect(piEn.systemPromptBody).not.toMatch(/running inside pi,\s*a coding agent harness/i);
    expect(piEn.systemPromptBody).not.toContain("<tools>");

    const piZh = resolveEffectiveSystemPrompt(
      {
        preset: "pi-default",
        customPrompt: PI_DEFAULT_SYSTEM_PROMPT,
        stripDefaultCustomizations: false,
        dedupeWorkspaceRules: true,
        injectContextFirstTurnOnly: true,
        respectPiSystemFiles: false,
      },
      null,
      emptyDirs,
      "zh-CN",
    );
    expect(piZh.systemPromptBody).toContain("全局行为规范");
    expect(piZh.systemPromptBody).not.toContain("<tools>");
    expect(piZh.systemPromptBody).not.toMatch(/running inside pi,\s*a coding agent harness/i);

    // Legacy persisted custom prompts containing the blocked gateway signature are auto-migrated
    const migratedLegacy = resolveEffectiveSystemPrompt(
      {
        preset: "custom",
        customPrompt:
          "You are a coding assistant running inside pi, a coding agent harness. Custom rule.",
        stripDefaultCustomizations: false,
        dedupeWorkspaceRules: true,
        injectContextFirstTurnOnly: true,
        respectPiSystemFiles: false,
      },
      null,
      emptyDirs,
      "en-US",
    );
    expect(migratedLegacy.systemPromptBody).toContain("running inside AGY Desktop");
    expect(migratedLegacy.systemPromptBody).not.toMatch(
      /running inside pi,\s*a coding agent harness/i,
    );

    // Verify project .pi/SYSTEM.md overrides global and APPEND_SYSTEM.md appends cleanly
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-pi-sys-"));
    try {
      const projPi = path.join(tmpRoot, "proj", ".pi");
      const globPi = path.join(tmpRoot, "global");
      fs.mkdirSync(projPi, { recursive: true });
      fs.mkdirSync(globPi, { recursive: true });
      fs.writeFileSync(path.join(globPi, "SYSTEM.md"), "Global Persona", "utf8");
      fs.writeFileSync(path.join(projPi, "SYSTEM.md"), "Project Persona<!-- noise -->", "utf8");
      fs.writeFileSync(path.join(globPi, "APPEND_SYSTEM.md"), "Extra Append Rule", "utf8");

      const resolved = resolveEffectiveSystemPrompt(
        {
          preset: "pi-default",
          customPrompt: PI_DEFAULT_SYSTEM_PROMPT,
          stripDefaultCustomizations: false,
          dedupeWorkspaceRules: true,
          injectContextFirstTurnOnly: true,
          respectPiSystemFiles: true,
        },
        null,
        {
          project: projPi,
          global: globPi,
        },
      );
      expect(resolved.source).toBe("pi-file");
      expect(resolved.systemPromptBody).toBe("Project Persona\n\nExtra Append Rule");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("injects sanitized [SYSTEM INSTRUCTIONS] on Turn 1 and skips duplicate workspace AGENTS.md and subsequent-turn static context", () => {
    const firstTurnDeduped = buildEffectivePrompt({
      userText: "Fix bug",
      sessionMode: "agent",
      systemPrompt: `${PI_DEFAULT_SYSTEM_PROMPT}<!-- strip me -->`,
      globalInstructions: "Always write tests.",
      projectInstructions: "Workspace AGENTS.md rule",
      instructionsEnabled: true,
      skipProjectInstructions: true,
      skipStaticContext: false,
    });
    expect(firstTurnDeduped).toContain("[SYSTEM INSTRUCTIONS]");
    expect(firstTurnDeduped).toContain("Global Behavior Guidelines");
    expect(firstTurnDeduped).not.toContain("strip me");
    expect(firstTurnDeduped).toContain("[GLOBAL INSTRUCTIONS]");
    expect(firstTurnDeduped).not.toContain("[PROJECT INSTRUCTIONS]");

    const secondTurnSkipped = buildEffectivePrompt({
      userText: "Follow up",
      sessionMode: "agent",
      systemPrompt: null,
      globalInstructions: "Always write tests.",
      projectInstructions: "Workspace rule",
      instructionsEnabled: true,
      skipStaticContext: true,
    });
    expect(secondTurnSkipped).toBe("Follow up");
  });

  it("unifies global instructions onto systemPrompt.append and strips 429-triggering gateway tags", () => {
    expect(resolveGlobalSystemPrompt("")).toBeNull();
    expect(resolveGlobalSystemPrompt("   \n  ")).toBeNull();

    const cleaned = resolveGlobalSystemPrompt(
      "You are running inside pi, a coding agent harness.\n<system-conventions>\nKeep diffs small.\n</system-conventions>",
    );
    expect(cleaned).toContain("running inside AGY Desktop");
    expect(cleaned).toContain("Keep diffs small.");
    expect(cleaned).not.toMatch(/running inside pi,\s*a coding agent harness/i);
    expect(cleaned).not.toContain("<system-conventions>");

    // Falls back gracefully to legacy custom prompt when instructions.md is empty
    const legacyFallback = resolveGlobalSystemPrompt("", {
      preset: "custom",
      customPrompt: "Always answer in Chinese.",
      stripDefaultCustomizations: false,
      dedupeWorkspaceRules: true,
      injectContextFirstTurnOnly: true,
      respectPiSystemFiles: false,
    });
    expect(legacyFallback).toBe("Always answer in Chinese.");
  });
});
