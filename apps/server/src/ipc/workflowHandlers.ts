import type { VisualWorkflowUpsertInput } from "@agy-desktop/shared";
import type { VisualWorkflowService } from "../fleet/visualWorkflowService.ts";
import type { IpcHandlerContext } from "./context.ts";

export function registerWorkflowHandlers(
  ctx: Pick<IpcHandlerContext, "handleTrusted" | "recordAudit">,
  workflows: VisualWorkflowService,
): void {
  const { handleTrusted, recordAudit } = ctx;

  handleTrusted("workflows:list", (_ev, projectId?: string | null) => {
    return workflows.list(projectId ?? null);
  });

  handleTrusted("workflows:upsert", (_ev, input: VisualWorkflowUpsertInput) => {
    const saved = workflows.upsert(input);
    recordAudit(
      "fleet",
      "workflows.upsert",
      `Saved visual workflow "${saved.name}" (${saved.nodes.length} nodes, ${saved.edges.length} edges)`,
      { workflowId: saved.id, executionMode: saved.executionMode },
    );
    return saved;
  });

  handleTrusted("workflows:delete", (_ev, id: string) => {
    const res = workflows.delete(id);
    if (res.ok) {
      recordAudit("fleet", "workflows.delete", `Deleted visual workflow ${id}`, { workflowId: id });
    }
    return res;
  });

  handleTrusted("workflows:run", async (_ev, input: { workflowId: string; goal: string }) => {
    const run = await workflows.startRun(input);
    recordAudit(
      "fleet",
      "workflows.run",
      `Started visual workflow "${run.workflowName}" (runId=${run.id})`,
      { workflowId: run.workflowId, runId: run.id },
    );
    return run;
  });

  handleTrusted("workflows:stop", async (_ev, runId: string) => {
    const res = await workflows.stopRun(runId);
    if (res.ok) {
      recordAudit("fleet", "workflows.stop", `Stopped visual workflow run ${runId}`, { runId });
    }
    return res;
  });

  handleTrusted("workflows:listRuns", (_ev, workflowId?: string | null) => {
    return workflows.listRuns(workflowId ?? null);
  });
}
