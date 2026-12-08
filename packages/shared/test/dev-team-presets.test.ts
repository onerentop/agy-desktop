import { describe, expect, it } from "vitest";
import {
  buildDevAutonomousSquadPreset,
  MemoryBotProfileSchema,
  VisualWorkflowSchema,
} from "../src/domain/index.ts";

describe("buildDevAutonomousSquadPreset", () => {
  it("builds 5 cross-model schema-valid dev bots, 2 project-bound groups, 1 review-fix workflow and 1 paused routine", () => {
    const bundle = buildDevAutonomousSquadPreset({
      projectId: "proj-agy",
      projectName: "agy-desktop",
      bankPrefix: "agy",
      now: 1_770_000_000_000,
      cachedModels: [
        { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
        { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
        { id: "gemini-4-neon", name: "Gemini 4 Neon" },
        { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
      ],
    });

    expect(bundle.bots).toHaveLength(5);
    for (const bot of bundle.bots) {
      const parsed = MemoryBotProfileSchema.safeParse(bot);
      expect(parsed.success).toBe(true);
      expect(bot.isDefault).toBe(false);
    }

    const byId = new Map(bundle.bots.map((b) => [b.id, b]));
    // Cross-model friction: bug hunter / QA use Gemini family while fixer / arbiter use Claude family
    expect(byId.get("dev-arbiter")?.modelId).toBe("claude-opus-5-5");
    expect(byId.get("dev-bug-hunter")?.modelId).toBe("gemini-4-neon");
    expect(byId.get("dev-fullstack-fixer")?.modelId).toBe("claude-sonnet-5-5");
    expect(byId.get("dev-qa-gatekeeper")?.modelId).toBe("gemini-4-hydrogen");
    expect(byId.get("dev-security-architect")?.modelId).toBe("claude-opus-5-5");

    // Least-privilege separation
    expect(byId.get("dev-bug-hunter")?.sandboxPolicy).toBe("read-only");
    expect(byId.get("dev-security-architect")?.sandboxPolicy).toBe("read-only");
    expect(byId.get("dev-fullstack-fixer")?.maxPermissionMode).toBe("auto");
    expect(byId.get("dev-arbiter")?.maxPermissionMode).toBe("auto");

    // Groups: 1 autonomous roundtable bugfix squad + 1 blind security review council
    expect(bundle.groups).toHaveLength(2);
    const bugfixGroup = bundle.groups[0];
    const reviewGroup = bundle.groups[1];
    expect(bugfixGroup?.projectId).toBe("proj-agy");
    expect(bugfixGroup?.permissionMode).toBe("auto");
    expect(bugfixGroup?.policy).toEqual({ mode: "roundtable", maxRounds: 4 });
    expect(bugfixGroup?.participantBotIds).toHaveLength(4);
    expect(reviewGroup?.projectId).toBe("proj-agy");
    expect(reviewGroup?.permissionMode).toBe("ask");
    expect(reviewGroup?.policy).toEqual({ mode: "independent_review", maxRounds: 2 });

    // Workflow DAG validates against VisualWorkflowSchema and includes review_loop + on_failure
    const parsedWf = VisualWorkflowSchema.safeParse({
      id: "wf-test",
      ...bundle.workflow,
      createdAt: 1_770_000_000_000,
      updatedAt: 1_770_000_000_000,
    });
    expect(parsedWf.success).toBe(true);
    expect(bundle.workflow.nodes).toHaveLength(4);
    expect(
      bundle.workflow.edges.some((e) => e.relation === "review_loop" && e.maxRounds === 4),
    ).toBe(true);
    expect(bundle.workflow.edges.some((e) => e.condition === "on_failure")).toBe(true);
    expect(bundle.workflow.edges.some((e) => e.maxRetries === 2)).toBe(true);

    // Routine defaults to paused so it never fires unexpectedly
    expect(bundle.routine.projectId).toBe("proj-agy");
    expect(bundle.routine.botId).toBe("dev-arbiter");
    expect(bundle.routine.permissionMode).toBe("auto");
    expect(bundle.routine.enabled).toBe(false);
  });

  it("gracefully falls back to null modelId when cachedModels is empty", () => {
    const bundle = buildDevAutonomousSquadPreset({
      projectId: null,
      projectName: "Empty",
      cachedModels: [],
    });

    expect(bundle.bots.every((b) => b.modelId === null)).toBe(true);
    expect(bundle.groups.every((g) => g.projectId === null)).toBe(true);
  });
});
