import { describe, expect, it } from "vitest";
import { resolveWorkflowNodePermissionMode } from "../src/fleet/workflowNodePermission.ts";

describe("resolveWorkflowNodePermissionMode", () => {
  it("keeps the accept-edits baseline for nodes without a Bot or without a ceiling", () => {
    expect(resolveWorkflowNodePermissionMode(null, "proj-1")).toBe("accept-edits");
    expect(
      resolveWorkflowNodePermissionMode(
        { maxPermissionMode: null, sandboxPolicy: "inherit" },
        "proj-1",
      ),
    ).toBe("accept-edits");
  });

  it("forces ask for read-only sandbox Bots and ask-ceiling Bots regardless of project", () => {
    expect(
      resolveWorkflowNodePermissionMode(
        { maxPermissionMode: "auto", sandboxPolicy: "read-only" },
        "proj-1",
      ),
    ).toBe("ask");
    expect(
      resolveWorkflowNodePermissionMode(
        { maxPermissionMode: "ask", sandboxPolicy: "inherit" },
        null,
      ),
    ).toBe("ask");
  });

  it("elevates auto-ceiling Bots to auto only when the workflow is bound to a project", () => {
    expect(
      resolveWorkflowNodePermissionMode(
        { maxPermissionMode: "auto", sandboxPolicy: "inherit" },
        "proj-1",
      ),
    ).toBe("auto");
    expect(
      resolveWorkflowNodePermissionMode(
        { maxPermissionMode: "auto", sandboxPolicy: "inherit" },
        null,
      ),
    ).toBe("accept-edits");
    expect(
      resolveWorkflowNodePermissionMode(
        { maxPermissionMode: "full-access", sandboxPolicy: "inherit" },
        undefined,
      ),
    ).toBe("accept-edits");
  });
});
