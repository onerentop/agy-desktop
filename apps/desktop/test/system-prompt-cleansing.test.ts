import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PI_DEFAULT_SYSTEM_PROMPT } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import {
  buildEffectivePrompt,
  resolveEffectiveSystemPrompt,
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

  it("defaults to PI-Desktop system prompt with --include-default-customizations=false and respects .pi/SYSTEM.md precedence", () => {
    const emptyDirs = {
      project: path.join(os.tmpdir(), `agy-no-pi-proj-${Date.now()}`),
      global: path.join(os.tmpdir(), `agy-no-pi-global-${Date.now()}`),
    };
    const def = resolveEffectiveSystemPrompt(undefined, null, emptyDirs);
    expect(def.agentName).toBe("pi-default");
    expect(def.includeDefaultCustomizations).toBe(false);
    expect(def.source).toBe("pi-default");
    expect(def.systemPromptBody).toContain("running inside pi, a coding agent harness");
    expect(def.systemPromptBody).toContain("<tools>");
    expect(def.systemPromptBody).toContain("<rules>");

    const native = resolveEffectiveSystemPrompt(
      {
        preset: "antigravity-native",
        customPrompt: PI_DEFAULT_SYSTEM_PROMPT,
        stripDefaultCustomizations: false,
        dedupeWorkspaceRules: true,
        injectContextFirstTurnOnly: true,
        respectPiSystemFiles: true,
      },
      null,
      emptyDirs,
    );
    expect(native.agentName).toBeNull();
    expect(native.includeDefaultCustomizations).toBe(true);
    expect(native.systemPromptBody).toBeNull();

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

      const resolved = resolveEffectiveSystemPrompt(undefined, null, {
        project: projPi,
        global: globPi,
      });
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
    expect(firstTurnDeduped).toContain("running inside pi, a coding agent harness");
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
});
