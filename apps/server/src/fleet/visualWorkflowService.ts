import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  type VisualWorkflow,
  VisualWorkflowSchema,
  type VisualWorkflowUpsertInput,
  type WorkflowEdge,
  type WorkflowEdgeCondition,
  type WorkflowNode,
  type WorkflowNodeRunState,
  type WorkflowRunRecord,
  type WorkflowRunTimelineEvent,
} from "@agy-desktop/shared";

const MAX_WORKFLOWS = 80;
const MAX_RUN_HISTORY = 50;
const MAX_OUTPUT_PREVIEW_CHARS = 1200;

export interface VisualWorkflowRunnerDeps {
  persistPath?: string | null;
  resolveOrCreateSessionForNode: (workflow: VisualWorkflow, node: WorkflowNode) => Promise<string>;
  runSessionPrompt: (input: { sessionId: string; prompt: string }) => Promise<{
    status: "completed" | "cancelled" | "error";
    outputText: string;
    error?: string;
  }>;
  cancelSession?: (sessionId: string) => Promise<void>;
  onWorkflowUpdated?: () => void;
}

interface PersistedWorkflowsFile {
  version: 1;
  workflows: VisualWorkflow[];
}

/**
 * Original AGY Desktop Visual Multi-Session Workflow persistence & DAG execution engine.
 * Supports sequential `handoff`, parallel `broadcast`, fan-in `merge`, bounded `review_loop`,
 * manual goal runs, mid-run cancellation, and persistent `watch` forwarding when upstream turns settle.
 */
export class VisualWorkflowService {
  private readonly deps: VisualWorkflowRunnerDeps;
  private workflows: VisualWorkflow[] = [];
  private runs: WorkflowRunRecord[] = [];
  private readonly cancelledRunIds = new Set<string>();
  private readonly watchForwardingInFlight = new Set<string>();

  constructor(deps: VisualWorkflowRunnerDeps) {
    this.deps = deps;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    const filePath = this.deps.persistPath;
    if (!filePath || !fs.existsSync(filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<PersistedWorkflowsFile>;
      if (!Array.isArray(raw.workflows)) return;
      const valid: VisualWorkflow[] = [];
      for (const item of raw.workflows) {
        const parsed = VisualWorkflowSchema.safeParse(item);
        if (parsed.success) {
          valid.push(parsed.data);
        }
      }
      this.workflows = valid.slice(0, MAX_WORKFLOWS);
    } catch {
      this.workflows = [];
    }
  }

  private saveToDisk(): void {
    const filePath = this.deps.persistPath;
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const payload: PersistedWorkflowsFile = { version: 1, workflows: this.workflows };
      const content = `${JSON.stringify(payload, null, 2)}\n`;
      const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
      fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
      try {
        fs.renameSync(tmpPath, filePath);
      } catch {
        fs.writeFileSync(filePath, content, { encoding: "utf8", mode: 0o600 });
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
    } catch {
      // Non-fatal persistence error
    }
  }

  list(projectId?: string | null): VisualWorkflow[] {
    const filter = projectId?.trim();
    const list = filter
      ? this.workflows.filter((w) => !w.projectId || w.projectId === filter)
      : this.workflows;
    return list.map((w) => ({ ...w, nodes: [...w.nodes], edges: [...w.edges] }));
  }

  upsert(input: VisualWorkflowUpsertInput): VisualWorkflow {
    const now = Date.now();
    const cleanName = input.name.trim().slice(0, 120);
    if (!cleanName) {
      throw new Error("请填写工作流名称");
    }
    const existingIdx = input.id ? this.workflows.findIndex((w) => w.id === input.id) : -1;
    const existing = existingIdx >= 0 ? this.workflows[existingIdx] : null;
    const nodeIds = new Set(input.nodes.map((n) => n.id));
    const filteredEdges = input.edges.filter(
      (e) => nodeIds.has(e.sourceId) && nodeIds.has(e.targetId) && e.sourceId !== e.targetId,
    );
    const candidate = VisualWorkflowSchema.parse({
      id: existing?.id ?? (input.id?.trim() || `wf_${crypto.randomUUID().slice(0, 10)}`),
      name: cleanName,
      description: (input.description ?? "").trim().slice(0, 500),
      projectId: input.projectId ?? existing?.projectId ?? null,
      executionMode: input.executionMode ?? existing?.executionMode ?? "manual",
      nodes: input.nodes,
      edges: filteredEdges,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    if (existingIdx >= 0) {
      this.workflows[existingIdx] = candidate;
    } else {
      this.workflows.unshift(candidate);
      if (this.workflows.length > MAX_WORKFLOWS) {
        this.workflows.pop();
      }
    }
    this.saveToDisk();
    this.deps.onWorkflowUpdated?.();
    return candidate;
  }

  delete(id: string): { ok: boolean } {
    const idx = this.workflows.findIndex((w) => w.id === id);
    if (idx < 0) return { ok: false };
    this.workflows.splice(idx, 1);
    this.saveToDisk();
    this.deps.onWorkflowUpdated?.();
    return { ok: true };
  }

  private appendTimeline(
    run: WorkflowRunRecord,
    nodeId: string,
    label: string,
    event: WorkflowRunTimelineEvent["event"],
    detail?: string,
  ): void {
    if (!run.timeline) {
      run.timeline = [];
    }
    const entry: WorkflowRunTimelineEvent = {
      at: Date.now(),
      nodeId,
      label,
      event,
      ...(detail ? { detail } : {}),
    };
    run.timeline.push(entry);
  }

  listRuns(workflowId?: string | null): WorkflowRunRecord[] {
    const filter = workflowId?.trim();
    const items = filter ? this.runs.filter((r) => r.workflowId === filter) : this.runs;
    return items.map((r) => ({
      ...r,
      nodeStates: { ...r.nodeStates },
      timeline: [...(r.timeline ?? [])],
    }));
  }

  async stopRun(runId: string): Promise<{ ok: boolean }> {
    const run = this.runs.find((r) => r.id === runId);
    if (run?.status !== "running") {
      return { ok: false };
    }
    this.cancelledRunIds.add(runId);
    run.status = "stopped";
    run.finishedAt = Date.now();
    const wf = this.workflows.find((w) => w.id === run.workflowId);
    const labelByNodeId = new Map<string, string>(wf?.nodes.map((n) => [n.id, n.label]) ?? []);
    const cancelTargets: string[] = [];
    for (const st of Object.values(run.nodeStates)) {
      if (st.status === "running" || st.status === "queued") {
        st.status = "stopped";
        st.finishedAt = Date.now();
        this.appendTimeline(
          run,
          st.nodeId,
          labelByNodeId.get(st.nodeId) ?? st.nodeId,
          "stopped",
          "运行被手动停止",
        );
        if (st.sessionId) cancelTargets.push(st.sessionId);
      }
    }
    if (this.deps.cancelSession) {
      await Promise.allSettled(cancelTargets.map((sid) => this.deps.cancelSession?.(sid)));
    }
    this.deps.onWorkflowUpdated?.();
    return { ok: true };
  }

  /**
   * Executes a visual workflow asynchronously and returns the initial `WorkflowRunRecord` immediately.
   */
  async startRun(input: { workflowId: string; goal: string }): Promise<WorkflowRunRecord> {
    const wf = this.workflows.find((w) => w.id === input.workflowId);
    if (!wf) {
      throw new Error(`工作流不存在：${input.workflowId}`);
    }
    if (wf.nodes.length === 0) {
      throw new Error("工作流中至少需要 1 个节点");
    }
    const goal = input.goal.trim();
    if (!goal) {
      throw new Error("请输入本次运行的总目标");
    }

    const now = Date.now();
    const nodeStates: Record<string, WorkflowNodeRunState> = {};
    const timeline: WorkflowRunTimelineEvent[] = [];
    for (const node of wf.nodes) {
      nodeStates[node.id] = {
        nodeId: node.id,
        sessionId: node.sessionId,
        status: "queued",
        roundsExecuted: 0,
        outputPreview: "",
        startedAt: null,
        finishedAt: null,
      };
      timeline.push({
        at: now,
        nodeId: node.id,
        label: node.label,
        event: "queued",
      });
    }

    const run: WorkflowRunRecord = {
      id: `wfrun_${crypto.randomUUID().slice(0, 10)}`,
      workflowId: wf.id,
      workflowName: wf.name,
      goal,
      status: "running",
      nodeStates,
      timeline,
      startedAt: now,
      finishedAt: null,
    };
    this.runs.unshift(run);
    if (this.runs.length > MAX_RUN_HISTORY) {
      this.runs.pop();
    }
    this.deps.onWorkflowUpdated?.();

    void this.executeGraph(wf, run);
    return { ...run, nodeStates: { ...run.nodeStates }, timeline: [...timeline] };
  }

  /**
   * Persistent `watch` mode listener: when an upstream session finishes a turn, automatically
   * forwards its latest reply along outgoing edges of any `watch`-mode workflow bound to it.
   */
  async handleWatchedSessionTurnCompleted(input: {
    sessionId: string;
    outputText: string;
  }): Promise<void> {
    const cleanOutput = input.outputText.trim();
    if (!cleanOutput) return;

    const watchWorkflows = this.workflows.filter((w) => w.executionMode === "watch");
    for (const wf of watchWorkflows) {
      const sourceNodes = wf.nodes.filter((n) => n.sessionId === input.sessionId);
      for (const src of sourceNodes) {
        const outgoing = wf.edges.filter(
          (e) => e.sourceId === src.id && (e.condition ?? "on_success") !== "on_failure",
        );
        for (const edge of outgoing) {
          const targetNode = wf.nodes.find((n) => n.id === edge.targetId);
          if (!targetNode) continue;
          const guardKey = `${wf.id}:${edge.id}`;
          if (this.watchForwardingInFlight.has(guardKey)) continue;
          this.watchForwardingInFlight.add(guardKey);
          try {
            const targetSessionId = await this.deps.resolveOrCreateSessionForNode(wf, targetNode);
            const prompt = this.buildNodePrompt({
              goal: `[常驻工作流 · ${wf.name}]`,
              upstreamOutputs: [
                {
                  fromLabel: src.label,
                  relation: edge.relation,
                  instruction: edge.instruction,
                  output: cleanOutput,
                },
              ],
            });
            await this.deps.runSessionPrompt({ sessionId: targetSessionId, prompt });
          } catch {
            // Non-fatal watch forwarding failure
          } finally {
            this.watchForwardingInFlight.delete(guardKey);
          }
        }
      }
    }
  }

  private async executeGraph(wf: VisualWorkflow, run: WorkflowRunRecord): Promise<void> {
    const nodeMap = new Map<string, WorkflowNode>(wf.nodes.map((n) => [n.id, n]));
    const forwardEdges = wf.edges.filter((e) => e.relation !== "review_loop");
    const reviewEdges = wf.edges.filter((e) => e.relation === "review_loop");

    const incomingForward = new Map<string, WorkflowEdge[]>();
    for (const node of wf.nodes) {
      incomingForward.set(node.id, []);
    }
    for (const edge of forwardEdges) {
      incomingForward.get(edge.targetId)?.push(edge);
    }

    const outputsByNode = new Map<string, string>();
    const completedNodes = new Set<string>();
    const failedNodes = new Set<string>();
    const skippedNodes = new Set<string>();
    const settledNodes = new Set<string>();

    const isEdgeTriggered = (edge: WorkflowEdge): boolean => {
      const cond: WorkflowEdgeCondition = edge.condition ?? "on_success";
      if (cond === "on_success") return completedNodes.has(edge.sourceId);
      if (cond === "on_failure") return failedNodes.has(edge.sourceId);
      return completedNodes.has(edge.sourceId) || failedNodes.has(edge.sourceId);
    };

    const runSingleNode = async (
      node: WorkflowNode,
      upstream: Array<{
        fromLabel: string;
        relation: WorkflowEdge["relation"];
        instruction: string;
        output: string;
      }>,
      maxRetries = 0,
    ): Promise<boolean> => {
      if (this.cancelledRunIds.has(run.id)) return false;
      const st = run.nodeStates[node.id];
      if (!st) return false;

      const clampedRetries = Math.max(0, Math.min(3, Math.floor(maxRetries)));
      st.status = "running";
      st.startedAt = st.startedAt ?? Date.now();
      this.appendTimeline(run, node.id, node.label, "started");
      this.deps.onWorkflowUpdated?.();

      let lastError = "节点执行失败";
      for (let attempt = 0; attempt <= clampedRetries; attempt += 1) {
        if (this.cancelledRunIds.has(run.id)) {
          st.status = "stopped";
          st.finishedAt = Date.now();
          this.appendTimeline(run, node.id, node.label, "stopped", "运行已取消");
          this.deps.onWorkflowUpdated?.();
          return false;
        }
        if (attempt > 0) {
          this.appendTimeline(
            run,
            node.id,
            node.label,
            "retry",
            `第 ${attempt}/${clampedRetries} 次重试：${lastError}`,
          );
          this.deps.onWorkflowUpdated?.();
        }

        try {
          const sessionId = await this.deps.resolveOrCreateSessionForNode(wf, node);
          st.sessionId = sessionId;
          if (node.sessionId !== sessionId) {
            node.sessionId = sessionId;
            this.saveToDisk();
          }
          const prompt = this.buildNodePrompt({ goal: run.goal, upstreamOutputs: upstream });
          const result = await this.deps.runSessionPrompt({ sessionId, prompt });
          if (this.cancelledRunIds.has(run.id) || result.status === "cancelled") {
            st.status = "stopped";
            st.finishedAt = Date.now();
            this.appendTimeline(run, node.id, node.label, "stopped", "会话已取消");
            this.deps.onWorkflowUpdated?.();
            return false;
          }
          if (result.status === "error") {
            lastError = result.error ?? "节点执行失败";
            if (attempt < clampedRetries) {
              continue;
            }
            st.status = "failed";
            st.error = lastError;
            st.finishedAt = Date.now();
            completedNodes.delete(node.id);
            failedNodes.add(node.id);
            settledNodes.add(node.id);
            this.appendTimeline(run, node.id, node.label, "failed", lastError);
            this.deps.onWorkflowUpdated?.();
            return false;
          }

          st.roundsExecuted += 1;
          st.status = "completed";
          st.error = undefined;
          st.outputPreview = result.outputText.trim().slice(0, MAX_OUTPUT_PREVIEW_CHARS);
          st.finishedAt = Date.now();
          outputsByNode.set(node.id, result.outputText.trim());
          failedNodes.delete(node.id);
          completedNodes.add(node.id);
          settledNodes.add(node.id);
          this.appendTimeline(run, node.id, node.label, "completed");
          this.deps.onWorkflowUpdated?.();
          return true;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          if (attempt < clampedRetries) {
            continue;
          }
          st.status = "failed";
          st.error = lastError;
          st.finishedAt = Date.now();
          completedNodes.delete(node.id);
          failedNodes.add(node.id);
          settledNodes.add(node.id);
          this.appendTimeline(run, node.id, node.label, "failed", lastError);
          this.deps.onWorkflowUpdated?.();
          return false;
        }
      }

      return false;
    };

    try {
      // Topological wave execution (supports conditional edges, retries, parallel broadcast, and fan-in merge)
      const remaining = new Set<string>(wf.nodes.map((n) => n.id));
      let safetyIterations = 0;
      while (remaining.size > 0 && safetyIterations < wf.nodes.length * 2 + 4) {
        safetyIterations += 1;
        if (this.cancelledRunIds.has(run.id)) break;

        const ready: Array<{ node: WorkflowNode; activeEdges: WorkflowEdge[] }> = [];
        let skippedThisWave = false;

        for (const nodeId of [...remaining]) {
          const deps = incomingForward.get(nodeId) ?? [];
          if (deps.length === 0) {
            const node = nodeMap.get(nodeId);
            if (node) ready.push({ node, activeEdges: [] });
            continue;
          }

          const allDepsSettled = deps.every((e) => settledNodes.has(e.sourceId));
          if (!allDepsSettled) continue;

          const activeEdges = deps.filter((e) => isEdgeTriggered(e));
          if (activeEdges.length === 0) {
            const node = nodeMap.get(nodeId);
            const st = run.nodeStates[nodeId];
            if (st) {
              st.status = "idle";
              st.error = "入边条件未满足，已跳过";
              st.finishedAt = Date.now();
            }
            skippedNodes.add(nodeId);
            settledNodes.add(nodeId);
            remaining.delete(nodeId);
            skippedThisWave = true;
            this.appendTimeline(run, nodeId, node?.label ?? nodeId, "skipped", "入边条件未满足");
            continue;
          }

          const node = nodeMap.get(nodeId);
          if (node) ready.push({ node, activeEdges });
        }

        if (ready.length === 0) {
          if (skippedThisWave) {
            this.deps.onWorkflowUpdated?.();
            continue;
          }
          // Cycle or pure review_loop graph: start from leftmost unexecuted node
          const fallback = [...remaining]
            .map((id) => nodeMap.get(id))
            .filter((n): n is WorkflowNode => Boolean(n))
            .sort((a, b) => a.x - b.x)[0];
          if (!fallback) break;
          ready.push({ node: fallback, activeEdges: [] });
        }

        await Promise.all(
          ready.map(async ({ node, activeEdges }) => {
            remaining.delete(node.id);
            const maxRetries = activeEdges.reduce((max, e) => Math.max(max, e.maxRetries ?? 0), 0);
            const upstream = activeEdges.map((edge) => {
              const sourceOutput = outputsByNode.get(edge.sourceId) ?? "";
              const sourceError = run.nodeStates[edge.sourceId]?.error ?? "";
              const effectiveOutput =
                sourceOutput ||
                ((edge.condition ?? "on_success") === "on_failure" && sourceError
                  ? `[上游节点执行失败] ${sourceError}`
                  : "");
              return {
                fromLabel: nodeMap.get(edge.sourceId)?.label ?? edge.sourceId,
                relation: edge.relation,
                instruction: edge.instruction,
                output: effectiveOutput,
              };
            });
            await runSingleNode(node, upstream, maxRetries);
          }),
        );
      }

      // Bounded review_loop edges (source -> reviewer -> optional rework back to source)
      const approvalPattern = /\b(lgtm|approved)\b|审核通过|审查通过|无需修改/i;
      for (const rEdge of reviewEdges) {
        if (this.cancelledRunIds.has(run.id)) break;
        const srcNode = nodeMap.get(rEdge.sourceId);
        const tgtNode = nodeMap.get(rEdge.targetId);
        if (!srcNode || !tgtNode) continue;
        if (failedNodes.has(srcNode.id)) continue;
        const maxRounds = Math.max(1, Math.min(6, rEdge.maxRounds || 2));
        const edgeRetries = rEdge.maxRetries ?? 0;

        // If a forward handoff edge already ran an initial review from srcNode -> tgtNode,
        // avoid re-running the reviewer redundantly: stop immediately on LGTM, or hand the
        // initial rejection directly back to srcNode for rework before the next review round.
        const hadForwardReview =
          completedNodes.has(tgtNode.id) &&
          forwardEdges.some(
            (e) =>
              e.sourceId === srcNode.id &&
              e.targetId === tgtNode.id &&
              (e.condition ?? "on_success") !== "on_failure",
          );
        let startRound = 1;
        if (hadForwardReview) {
          const initialReviewOut = outputsByNode.get(tgtNode.id) ?? "";
          if (approvalPattern.test(initialReviewOut)) {
            continue;
          }
          if (maxRounds <= 1) {
            continue;
          }
          const reworked = await runSingleNode(
            srcNode,
            [
              {
                fromLabel: `${tgtNode.label}（审阅意见 · 第 1 轮）`,
                relation: "review_loop",
                instruction: "请根据审阅意见修正并输出更新后的最终版本。",
                output: initialReviewOut,
              },
            ],
            edgeRetries,
          );
          if (!reworked) continue;
          startRound = 2;
        }

        for (let round = startRound; round <= maxRounds; round += 1) {
          if (this.cancelledRunIds.has(run.id)) break;
          const srcOut = outputsByNode.get(srcNode.id) ?? "";
          if (!srcOut) break;
          const reviewed = await runSingleNode(
            tgtNode,
            [
              {
                fromLabel: `${srcNode.label}（第 ${round}/${maxRounds} 轮）`,
                relation: "review_loop",
                instruction:
                  rEdge.instruction ||
                  "请严格审查上述产出；若已通过请明确回复 LGTM / 审核通过，否则给出具体修改意见。",
                output: srcOut,
              },
            ],
            edgeRetries,
          );
          if (!reviewed) break;
          const reviewOut = outputsByNode.get(tgtNode.id) ?? "";
          if (approvalPattern.test(reviewOut)) {
            break;
          }
          if (round < maxRounds) {
            const reworked = await runSingleNode(
              srcNode,
              [
                {
                  fromLabel: `${tgtNode.label}（审阅意见 · 第 ${round} 轮）`,
                  relation: "review_loop",
                  instruction: "请根据审阅意见修正并输出更新后的最终版本。",
                  output: reviewOut,
                },
              ],
              edgeRetries,
            );
            if (!reworked) break;
          }
        }
      }

      const unhandledFailed = [...failedNodes].filter(
        (failedId) =>
          !forwardEdges.some(
            (e) =>
              e.sourceId === failedId &&
              (e.condition ?? "on_success") === "on_failure" &&
              completedNodes.has(e.targetId),
          ),
      );

      if (this.cancelledRunIds.has(run.id)) {
        run.status = "stopped";
      } else if (unhandledFailed.length > 0) {
        run.status = "failed";
        run.error = `${unhandledFailed.length} 个节点执行失败`;
      } else {
        run.status = "completed";
      }
      run.finishedAt = Date.now();
    } catch (err) {
      run.status = "failed";
      run.error = err instanceof Error ? err.message : String(err);
      run.finishedAt = Date.now();
    } finally {
      this.cancelledRunIds.delete(run.id);
      this.deps.onWorkflowUpdated?.();
    }
  }

  private buildNodePrompt(input: {
    goal: string;
    upstreamOutputs: Array<{
      fromLabel: string;
      relation: WorkflowEdge["relation"];
      instruction: string;
      output: string;
    }>;
  }): string {
    const parts: string[] = [`[可视化工作流任务]\n总目标：${input.goal}`];
    if (input.upstreamOutputs.length > 0) {
      parts.push("\n--- 上游节点输入 ---");
      for (const up of input.upstreamOutputs) {
        parts.push(
          [
            `来源：${up.fromLabel}（关系：${up.relation}）`,
            up.instruction.trim() ? `交接要求：${up.instruction.trim()}` : "",
            up.output.trim() ? `上游输出：\n${up.output.trim().slice(0, 6000)}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        );
      }
    }
    return parts.join("\n\n");
  }
}
