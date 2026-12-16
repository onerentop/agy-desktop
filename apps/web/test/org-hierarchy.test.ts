import { describe, expect, it } from "vitest";
import {
  buildOrgHierarchy,
  wouldCreateReportingCycle,
} from "../src/features/board/orgHierarchy.ts";

function bot(id: string, reportsToBotId: string | null) {
  return { id, reportsToBotId };
}

function countReachable(
  roots: ReadonlyArray<{ id: string }>,
  children: Map<string, Array<{ id: string }>>,
): number {
  const visited = new Set<string>();
  const stack = roots.map((r) => r.id);
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || visited.has(id)) continue;
    visited.add(id);
    for (const child of children.get(id) ?? []) stack.push(child.id);
  }
  return visited.size;
}

describe("Org Chart hierarchy cycle safety", () => {
  it("builds the normal CTO -> direct reports tree", () => {
    const bots = [bot("cto", null), bot("a", "cto"), bot("b", "cto"), bot("c", "a")];
    const { rootBots, childrenByManagerId } = buildOrgHierarchy(bots);
    expect(rootBots.map((b) => b.id)).toEqual(["cto"]);
    expect(childrenByManagerId.get("cto")?.map((b) => b.id)).toEqual(["a", "b"]);
    expect(childrenByManagerId.get("a")?.map((b) => b.id)).toEqual(["c"]);
  });

  it("keeps every Bot visible and acyclic for an isolated A <-> B reporting loop", () => {
    const bots = [bot("a", "b"), bot("b", "a")];
    const { rootBots, childrenByManagerId } = buildOrgHierarchy(bots);
    expect(rootBots.map((b) => b.id)).toEqual(["b"]);
    expect(childrenByManagerId.get("b")?.map((b) => b.id)).toEqual(["a"]);
    expect(childrenByManagerId.get("a")).toBeUndefined();
    expect(countReachable(rootBots, childrenByManagerId)).toBe(2);
  });

  it("breaks a loop hanging below a healthy root without dropping any Bot", () => {
    const bots = [bot("root", null), bot("a", "root"), bot("b", "c"), bot("c", "b"), bot("d", "c")];
    const { rootBots, childrenByManagerId } = buildOrgHierarchy(bots);
    expect(countReachable(rootBots, childrenByManagerId)).toBe(bots.length);
  });

  it("detects self-report and ancestor-loop edits before saving", () => {
    const bots = [bot("cto", null), bot("lead", "cto"), bot("dev", "lead")];
    expect(wouldCreateReportingCycle(bots, "dev", "dev")).toBe(true);
    expect(wouldCreateReportingCycle(bots, "cto", "dev")).toBe(true);
    expect(wouldCreateReportingCycle(bots, "lead", "dev")).toBe(true);
    expect(wouldCreateReportingCycle(bots, "dev", "cto")).toBe(false);
    expect(wouldCreateReportingCycle(bots, "dev", null)).toBe(false);
  });
});
