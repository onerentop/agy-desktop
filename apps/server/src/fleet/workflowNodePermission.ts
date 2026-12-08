import type { MemoryBotProfile } from "@agy-desktop/shared";

export type WorkflowNodePermissionMode = "ask" | "accept-edits" | "auto";

/**
 * Resolve the PermissionMode of an auto-created Visual Workflow node session.
 *
 * - No Bot / unrestricted Bot -> `accept-edits` (unattended baseline).
 * - Read-only sandbox or `maxPermissionMode: "ask"` -> `ask`.
 * - `maxPermissionMode: "auto" | "full-access"` -> `auto`, but ONLY when the workflow is bound to a
 *   project. Without a project there is no repo boundary to contain unapproved commands, so the
 *   elevation is capped back to the `accept-edits` baseline (mirrors the "unbound => no elevation"
 *   rule of the group-chat creation UIs).
 */
export function resolveWorkflowNodePermissionMode(
  bot: Pick<MemoryBotProfile, "maxPermissionMode" | "sandboxPolicy"> | null | undefined,
  projectId: string | null | undefined,
): WorkflowNodePermissionMode {
  if (bot?.sandboxPolicy === "read-only" || bot?.maxPermissionMode === "ask") {
    return "ask";
  }
  if (bot?.maxPermissionMode === "auto" || bot?.maxPermissionMode === "full-access") {
    return projectId ? "auto" : "accept-edits";
  }
  return "accept-edits";
}
