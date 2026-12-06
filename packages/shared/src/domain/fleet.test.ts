import { describe, expect, it } from "vitest";
import { evaluateRemoteRpcAccess } from "../controlPlane.ts";
import {
  DEFAULT_FLEET_CONFIG,
  evaluateMemoryPressure,
  FleetConfigSchema,
  resolveFleetPolicyMaxSlots,
  scoreModelCapability,
  selectModelForDifficulty,
} from "./fleet.ts";

describe("fleet domain contracts", () => {
  it("parses default FleetConfig safely", () => {
    const parsed = FleetConfigSchema.parse({});
    expect(parsed).toEqual(DEFAULT_FLEET_CONFIG);
  });

  it("computes policy slot caps across saver/balanced/max", () => {
    expect(resolveFleetPolicyMaxSlots("saver", 10)).toBe(5);
    expect(resolveFleetPolicyMaxSlots("saver", 3)).toBe(3);
    expect(resolveFleetPolicyMaxSlots("balanced", 4)).toBe(10);
    expect(resolveFleetPolicyMaxSlots("max", 4)).toBe(16);
  });

  it("classifies memory pressure thresholds accurately", () => {
    expect(evaluateMemoryPressure(42)).toBe("normal");
    expect(evaluateMemoryPressure(14)).toBe("warning");
    expect(evaluateMemoryPressure(6.5)).toBe("critical");
    expect(evaluateMemoryPressure(10, { warningFreePercent: 12, criticalFreePercent: 5 })).toBe(
      "warning",
    );
  });

  it("routes models by difficulty tier while skipping orchestrator meta-models", () => {
    const catalog = [
      {
        id: "gemini-pro-orchestrator-neon",
        name: "Orchestrator Neon",
        thoughtLevels: [],
      },
      {
        id: "gemini-flash-lite",
        name: "Gemini Flash Lite",
        thoughtLevels: [
          { value: "low", label: "Low" },
          { value: "medium", label: "Medium" },
        ],
      },
      {
        id: "claude-sonnet-4.6",
        name: "Claude Sonnet 4.6",
        thoughtLevels: [
          { value: "low", label: "Low" },
          { value: "medium", label: "Medium" },
          { value: "high", label: "High" },
        ],
      },
      {
        id: "claude-opus-4.6",
        name: "Claude Opus 4.6",
        thoughtLevels: [
          { value: "medium", label: "Medium" },
          { value: "high", label: "High" },
        ],
      },
    ];

    const flashModel = catalog[1];
    const opusModel = catalog[3];
    expect(flashModel).toBeDefined();
    expect(opusModel).toBeDefined();
    if (flashModel && opusModel) {
      expect(scoreModelCapability(opusModel)).toBeGreaterThan(scoreModelCapability(flashModel));
    }
    expect(selectModelForDifficulty("fast", catalog)).toEqual({
      modelId: "gemini-flash-lite",
      thoughtLevel: "low",
    });
    expect(selectModelForDifficulty("balanced", catalog)).toEqual({
      modelId: "claude-sonnet-4.6",
      thoughtLevel: "medium",
    });
    expect(selectModelForDifficulty("deep", catalog)).toEqual({
      modelId: "claude-opus-4.6",
      thoughtLevel: "high",
    });
  });

  it("allows read-only Fleet RPCs remotely while gating mutating controls and secrets behind full access", () => {
    expect(evaluateRemoteRpcAccess("fleet:getSnapshot", false)).toEqual({ allowed: true });
    expect(evaluateRemoteRpcAccess("fleet:listReusableWorkers", false)).toEqual({ allowed: true });
    expect(evaluateRemoteRpcAccess("fleet:setPolicy", false).allowed).toBe(false);
    expect(evaluateRemoteRpcAccess("fleet:pauseAgent", false).allowed).toBe(false);
    expect(evaluateRemoteRpcAccess("fleet:cleanupExternalProcesses", false).allowed).toBe(false);
    expect(evaluateRemoteRpcAccess("bots:getConfig", false).allowed).toBe(false);
    expect(evaluateRemoteRpcAccess("lanWebUi:getStatus", false).allowed).toBe(false);
    expect(evaluateRemoteRpcAccess("fleet:setPolicy", true)).toEqual({ allowed: true });
  });
});
