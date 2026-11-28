import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AuthProfile, Session, TranscriptBlock, Turn } from "@agy-desktop/shared";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  shell: {
    openExternal: vi.fn(),
  },
}));

import { AgentBridge } from "../electron/main/agentBridge.ts";
import {
  buildCompactionLlmPrompt,
  buildCompactionSummary,
  deduplicateCompactionPaths,
  estimateTokens,
  sanitizeLlmCompactionSummary,
} from "../electron/main/compaction.ts";
import type { ExtensionsService } from "../electron/main/extensionsService.ts";
import type { RustHostClient } from "../electron/main/hostClient.ts";
import { OrchestratorService } from "../electron/main/orchestratorService.ts";
import { buildEffectivePrompt } from "../electron/main/promptContext.ts";
import type { SecretStore } from "../electron/main/secrets.ts";
import { filterWorkerInspectorBlocks } from "../src/features/work-panel/workerInspectorUtils.ts";
import { i18n } from "../src/lib/i18n.ts";

describe("Batch 4 compaction & prompt context continuity", () => {
  it("builds deterministic compaction summary only from blocks after the latest compaction divider", () => {
    const blocks: TranscriptBlock[] = [
      {
        id: "b1",
        sessionId: "s1",
        turnId: "t1",
        role: "user",
        kind: "text",
        payload: { text: "Very old message that was already compacted" },
        seq: 1,
        createdAt: 100,
      },
      {
        id: "b2",
        sessionId: "s1",
        turnId: null,
        role: "system",
        kind: "compaction",
        payload: { summary: "Previous checkpoint summary" },
        seq: 2,
        createdAt: 200,
      },
      {
        id: "b3",
        sessionId: "s1",
        turnId: "t2",
        role: "user",
        kind: "text",
        payload: { text: "Implement multi-profile auth and token usage stats" },
        seq: 3,
        createdAt: 300,
      },
      {
        id: "b4",
        sessionId: "s1",
        turnId: "t2",
        role: "assistant",
        kind: "tool_call",
        payload: {
          title: "Edit crates/host-core/src/db.rs",
          status: "completed",
          changedPaths: ["crates/host-core/src/db.rs"],
        },
        seq: 4,
        createdAt: 400,
      },
      {
        id: "b5",
        sessionId: "s1",
        turnId: "t2",
        role: "assistant",
        kind: "text",
        payload: { text: "Added auth_profiles table and stats.tokenUsage RPC." },
        seq: 5,
        createdAt: 500,
      },
    ];

    const res = buildCompactionSummary(blocks, "Prior work: finished Batch 3");
    expect(res.compactedBlockCount).toBe(3);
    expect(res.summary).toContain("Prior work: finished Batch 3");
    expect(res.summary).toContain("Implement multi-profile auth");
    expect(res.summary).toContain("crates/host-core/src/db.rs");
    expect(res.summary).toContain("Added auth_profiles table");
    expect(res.summary).not.toContain("Very old message that was already compacted");
    expect(res.estimatedTokensBefore).toBeGreaterThan(0);
    expect(res.estimatedTokensAfter).toBeGreaterThan(0);
    expect(estimateTokens("你好世界 hello")).toBeGreaterThan(4);
  });

  it("injects compaction summary cleanly into next turn prompt while preserving /goal prefix", () => {
    const agentPrompt = buildEffectivePrompt({
      userText: "Continue with frontend UI",
      sessionMode: "agent",
      compactionSummary: "Completed Rust SQLite v4 migration.",
    });
    expect(agentPrompt).toContain("[CONVERSATION COMPACTION SUMMARY]");
    expect(agentPrompt).toContain("Completed Rust SQLite v4 migration.");
    expect(agentPrompt).toContain("Continue with frontend UI");

    const goalPrompt = buildEffectivePrompt({
      userText: "Finish Batch 4 completely",
      sessionMode: "goal",
      compactionSummary: "Completed Rust SQLite v4 migration.",
    });
    expect(goalPrompt.startsWith("/goal ")).toBe(true);
    expect(goalPrompt).toContain("[CONVERSATION COMPACTION SUMMARY]");
    expect(goalPrompt).toContain("Finish Batch 4 completely");
  });

  it("deduplicates Windows/POSIX paths and protects Progress & Decisions with per-section budgets", () => {
    expect(
      deduplicateCompactionPaths([
        "D:\\workspace\\projects\\agy-desktop\\apps\\desktop\\src\\WorkPanel.tsx",
        "D:/workspace/projects/agy-desktop/apps/desktop/src/WorkPanel.tsx",
        "/D:/workspace/projects/agy-desktop/apps/desktop/src/WorkPanel.tsx",
        "/d:/workspace/projects/agy-desktop/apps/desktop/src/Other.tsx",
      ]),
    ).toEqual([
      "D:/workspace/projects/agy-desktop/apps/desktop/src/WorkPanel.tsx",
      "d:/workspace/projects/agy-desktop/apps/desktop/src/Other.tsx",
    ]);

    const noisyTools: TranscriptBlock[] = Array.from({ length: 12 }, (_, idx) => ({
      id: `tool-${idx}`,
      sessionId: "s1",
      turnId: "t1",
      role: "assistant",
      kind: "tool_call",
      payload: {
        title: `Edit very long component path #${idx} ${"x".repeat(80)}`,
        status: "completed",
        changedPaths: [
          `D:\\workspace\\very\\long\\project\\path\\file-${idx}.ts`,
          `D:/workspace/very/long/project/path/file-${idx}.ts`,
          `/D:/workspace/very/long/project/path/file-${idx}.ts`,
        ],
      },
      seq: idx + 1,
      createdAt: 100 + idx,
    }));

    const blocks: TranscriptBlock[] = [
      ...noisyTools,
      {
        id: "decision-1",
        sessionId: "s1",
        turnId: "t1",
        role: "assistant",
        kind: "text",
        payload: {
          text: "CRITICAL DECISION: Migrated compaction engine to isolated LLM summarizer with 45s timeout and deterministic fallback.",
        },
        seq: 20,
        createdAt: 200,
      },
    ];

    const res = buildCompactionSummary(blocks, "Prior work summary.");
    expect(res.summary).toContain("### Progress & Decisions");
    expect(res.summary).toContain("CRITICAL DECISION: Migrated compaction engine");
  });

  it("builds structured LLM compaction prompts with focus support and sanitizes LLM output", () => {
    const blocks: TranscriptBlock[] = [
      {
        id: "u1",
        sessionId: "s1",
        turnId: "t1",
        role: "user",
        kind: "text",
        payload: { text: "把一键压缩升级为真正的 LLM 语义压缩" },
        seq: 1,
        createdAt: 100,
      },
      {
        id: "a1",
        sessionId: "s1",
        turnId: "t1",
        role: "assistant",
        kind: "text",
        payload: {
          text: '已完成分析。\n<!-- FOLLOW_UPS: ["next1", "next2"] -->',
        },
        seq: 2,
        createdAt: 200,
      },
    ];

    const zhPrompt = buildCompactionLlmPrompt({
      activeBlocks: blocks,
      priorCheckpointSummary: "先前的检查点内容",
      locale: "zh-CN",
      focusInstruction: "重点保留 ACP 隔离会话方案",
    });
    expect(zhPrompt).toContain("严禁调用任何工具");
    expect(zhPrompt).toContain("重点保留 ACP 隔离会话方案");
    expect(zhPrompt).toContain("<prior_checkpoint>");
    expect(zhPrompt).toContain("先前的检查点内容");
    expect(zhPrompt).not.toContain("FOLLOW_UPS");

    const fencedOutput =
      '```markdown\n### 核心目标与用户约束\n- 升级为真正的 LLM 语义压缩，并在失败时自动降级。\n<!-- FOLLOW_UPS: ["a"] -->\n```';
    const cleaned = sanitizeLlmCompactionSummary(fencedOutput);
    expect(cleaned).toBe(
      "### 核心目标与用户约束\n- 升级为真正的 LLM 语义压缩，并在失败时自动降级。",
    );
    expect(sanitizeLlmCompactionSummary("ok")).toBeNull();
  });

  it("AgentBridge.compactSession uses LLM semantic summary, falls back on failure, and blocks concurrent re-entry", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-compact-llm-"));
    try {
      const sampleBlocks: TranscriptBlock[] = [
        {
          id: "b1",
          sessionId: "s-llm",
          turnId: "t1",
          role: "user",
          kind: "text",
          payload: { text: "Upgrade context compaction to use LLM summarization" },
          seq: 1,
          createdAt: 100,
        },
        {
          id: "b2",
          sessionId: "s-llm",
          turnId: "t1",
          role: "assistant",
          kind: "text",
          payload: { text: "Implemented isolated ACP compaction session with fallback." },
          seq: 2,
          createdAt: 200,
        },
      ];

      const makeHost = () => {
        const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
        const host = {
          call: vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
            calls.push({ method, params });
            if (method === "session.get") {
              return { id: params.id, modelId: "gemini-2.5-pro", acpSessionId: "old-acp-1" };
            }
            if (method === "config.get") {
              return { locale: "zh-CN", defaultModelId: "gemini-2.5-pro" };
            }
            if (method === "transcript.list") return sampleBlocks;
            if (method === "context.listCheckpoints") return [];
            if (method === "context.createCheckpoint") {
              return {
                id: "cp-1",
                sessionId: params.sessionId,
                summary: params.summary,
                compactedBlockCount: params.compactedBlockCount,
                estimatedTokensBefore: params.estimatedTokensBefore,
                estimatedTokensAfter: params.estimatedTokensAfter,
                createdAt: 300,
              };
            }
            if (method === "transcript.appendBlock") {
              return {
                id: "blk-cp-1",
                sessionId: params.sessionId,
                turnId: null,
                role: "system",
                kind: "compaction",
                payload: params.payload,
                seq: 3,
                createdAt: 301,
              };
            }
            if (method === "session.update") return { ok: true };
            return {};
          }),
        } as unknown as RustHostClient;
        return { host, calls };
      };

      const secrets = {
        get: () => null,
        set: () => {},
        delete: () => {},
        has: () => false,
      } as unknown as SecretStore;

      // 1) LLM semantic summary succeeds + concurrent compaction rejected
      let releaseLlm!: () => void;
      const llmGate = new Promise<void>((resolve) => {
        releaseLlm = resolve;
      });
      const { host: llmHost, calls: llmCalls } = makeHost();
      const llmBridge = new AgentBridge({
        userDataDir: tmpDir,
        host: llmHost,
        secrets,
        extensions: {} as ExtensionsService,
        emitEvent: vi.fn(),
        compactionSummarizer: async ({ prompt, modelId }) => {
          expect(prompt).toContain("重点关注回退策略");
          await llmGate;
          return {
            summary:
              "### 核心目标与用户约束\n- 将一键压缩升级为隔离会话的 LLM 语义压缩，超时或异常时自动降级。\n\n### 已完成工作与代码变更\n- 更新了 `compaction.ts` 与 `agentBridge.ts`。",
            modelId,
          };
        },
      });

      const firstPromise = llmBridge.compactSession("s-llm", { focus: "重点关注回退策略" });
      await expect(llmBridge.compactSession("s-llm")).rejects.toThrow("already in progress");
      releaseLlm();

      const llmRes = await firstPromise;
      expect(llmRes.strategy).toBe("llm");
      expect(llmRes.modelId).toBe("gemini-2.5-pro");
      expect(llmRes.fallbackReason).toBeNull();
      expect(llmRes.checkpoint.summary).toContain("将一键压缩升级为隔离会话的 LLM 语义压缩");
      expect((llmRes.block.payload as Record<string, unknown>).strategy).toBe("llm");
      expect(
        llmCalls.some((c) => c.method === "session.update" && c.params.acpSessionId === null),
      ).toBe(true);

      // 2) LLM failure gracefully falls back to deterministic summary
      const { host: fbHost } = makeHost();
      const fbBridge = new AgentBridge({
        userDataDir: tmpDir,
        host: fbHost,
        secrets,
        extensions: {} as ExtensionsService,
        emitEvent: vi.fn(),
        compactionSummarizer: async () => {
          throw new Error("Simulated upstream timeout");
        },
      });

      const fbRes = await fbBridge.compactSession("s-llm");
      expect(fbRes.strategy).toBe("fallback");
      expect(fbRes.fallbackReason).toContain("Simulated upstream timeout");
      expect(fbRes.checkpoint.summary).toContain("### User Requests");
      expect(fbRes.checkpoint.summary).toContain("### Progress & Decisions");
      expect((fbRes.block.payload as Record<string, unknown>).strategy).toBe("fallback");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Batch 4 audit regression tests", () => {
  it("deduplicates running turn assistant blocks in WorkerLiveInspector while preserving user & historical blocks", () => {
    const turns: Turn[] = [
      {
        id: "t1",
        sessionId: "w1",
        seq: 1,
        status: "completed",
        startedAt: 100,
        finishedAt: 200,
        preTreeOid: null,
        postTreeOid: null,
        inputTokens: 10,
        outputTokens: 20,
        thinkingTokens: 0,
      },
      {
        id: "t2",
        sessionId: "w1",
        seq: 2,
        status: "running",
        startedAt: 300,
        finishedAt: null,
        preTreeOid: null,
        postTreeOid: null,
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
      },
    ];

    const blocks: TranscriptBlock[] = [
      {
        id: "b1",
        sessionId: "w1",
        turnId: "t1",
        role: "user",
        kind: "text",
        payload: { text: "Old prompt" },
        seq: 1,
        createdAt: 100,
      },
      {
        id: "b2",
        sessionId: "w1",
        turnId: "t1",
        role: "assistant",
        kind: "tool_call",
        payload: { title: "Read old file", status: "completed" },
        seq: 2,
        createdAt: 150,
      },
      {
        id: "b3",
        sessionId: "w1",
        turnId: "t1",
        role: "assistant",
        kind: "text",
        payload: { text: "Old reply" },
        seq: 3,
        createdAt: 180,
      },
      {
        id: "b4",
        sessionId: "w1",
        turnId: "t2",
        role: "user",
        kind: "text",
        payload: { text: "Current running prompt" },
        seq: 4,
        createdAt: 300,
      },
      {
        id: "b5",
        sessionId: "w1",
        turnId: "t2",
        role: "assistant",
        kind: "tool_call",
        payload: { title: "Running tool", status: "in_progress" },
        seq: 5,
        createdAt: 310,
      },
      {
        id: "b6",
        sessionId: "w1",
        turnId: "t2",
        role: "assistant",
        kind: "text",
        payload: { text: "Partial streamed text" },
        seq: 6,
        createdAt: 320,
      },
    ];

    const filteredWhileRunning = filterWorkerInspectorBlocks(blocks, turns, true);
    expect(filteredWhileRunning.map((b) => b.id)).toEqual(["b1", "b2", "b3", "b4"]);

    const whenStopped = filterWorkerInspectorBlocks(blocks, turns, false);
    expect(whenStopped.map((b) => b.id)).toEqual(["b1", "b2", "b3", "b4", "b5", "b6"]);
  });

  it("rejects OrchestratorService.rerunWorker when worker is already running", async () => {
    const runningWorker: Session = {
      id: "w-running",
      projectId: "p1",
      parentSessionId: "s-parent",
      workerRole: "Reviewer",
      workerStatus: "running",
      workerTask: "Audit auth",
      workerSummary: null,
      title: "Reviewer",
      mode: "agent",
      permissionMode: "ask",
      modelId: null,
      thoughtLevel: null,
      acpSessionId: null,
      pinned: false,
      archived: false,
      isScheduled: false,
      worktreePath: null,
      worktreeBranch: null,
      worktreeBaseBranch: null,
      worktreeStatus: null,
      importSource: null,
      importExternalId: null,
      createdAt: 1,
      updatedAt: 1,
    };

    const host = {
      call: vi.fn(async (method: string) => {
        if (method === "session.get") return runningWorker;
        throw new Error(`Unexpected RPC: ${method}`);
      }),
    } as unknown as RustHostClient;

    const agent = {
      runTurnAndWait: vi.fn(),
    } as unknown as AgentBridge;

    const orch = new OrchestratorService({
      host,
      agent,
      emitEvent: vi.fn(),
    });

    await expect(orch.rerunWorker("w-running")).rejects.toThrow("already running");
    expect(agent.runTurnAndWait).not.toHaveBeenCalled();
  });

  it("AgentBridge.logout clears Vertex AI fields and deleteProfile cleans up safeStorage key & profile dir", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-b4-audit-"));
    try {
      const profiles: AuthProfile[] = [
        {
          id: "prof-active",
          name: "Vertex Prod",
          slug: "vertex-prod",
          authMethod: "agent-platform",
          vertexProject: "my-gcp-proj",
          vertexLocation: "us-central1",
          vertexCredentialsPath: "/tmp/sa.json",
          isActive: true,
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: "prof-idle",
          name: "Staging",
          slug: "staging",
          authMethod: "gemini-api-key",
          vertexProject: null,
          vertexLocation: null,
          vertexCredentialsPath: null,
          isActive: false,
          createdAt: 2,
          updatedAt: 2,
        },
      ];

      const stagingDir = path.join(tmpDir, "profiles", "staging", "antigravity-acp");
      fs.mkdirSync(stagingDir, { recursive: true });
      fs.writeFileSync(path.join(stagingDir, "antigravity-oauth-token"), "stale-token");

      const secretMap = new Map<string, string>([
        ["gemini-api-key:vertex-prod", "k-active"],
        ["gemini-api-key:staging", "k-staging"],
      ]);
      const secrets = {
        get: (k: string) => secretMap.get(k) ?? null,
        set: (k: string, v: string) => secretMap.set(k, v),
        delete: (k: string) => {
          secretMap.delete(k);
        },
        has: (k: string) => secretMap.has(k),
      } as unknown as SecretStore;

      const rpcCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
      const host = {
        call: vi.fn(async (method: string, params: Record<string, unknown>) => {
          rpcCalls.push({ method, params });
          if (method === "profile.getActive") return profiles[0];
          if (method === "profile.list") return [...profiles];
          if (method === "profile.update") {
            const p = profiles.find((x) => x.id === params.id);
            if (!p) throw new Error("not found");
            if ("vertexProject" in params) p.vertexProject = params.vertexProject as string | null;
            if ("vertexLocation" in params) {
              p.vertexLocation = params.vertexLocation as string | null;
            }
            if ("vertexCredentialsPath" in params) {
              p.vertexCredentialsPath = params.vertexCredentialsPath as string | null;
            }
            return p;
          }
          if (method === "profile.delete") {
            const idx = profiles.findIndex((x) => x.id === params.id);
            if (idx === -1) throw new Error("not found");
            if (profiles[idx]?.isActive) throw new Error("cannot delete active profile");
            profiles.splice(idx, 1);
            return { ok: true };
          }
          return {};
        }),
      } as unknown as RustHostClient;

      const bridge = new AgentBridge({
        userDataDir: tmpDir,
        host,
        secrets,
        extensions: {} as ExtensionsService,
        emitEvent: vi.fn(),
      });

      // 1) Logout clears Vertex fields so authenticated becomes false
      await bridge.logout();
      expect(profiles[0]?.vertexProject).toBeNull();
      expect(profiles[0]?.vertexLocation).toBeNull();
      expect(profiles[0]?.vertexCredentialsPath).toBeNull();
      expect(secretMap.has("gemini-api-key:vertex-prod")).toBe(false);
      const statusAfterLogout = await bridge.getAuthStatus();
      expect(statusAfterLogout.authenticated).toBe(false);

      // 2) Deleting active profile rejects and does NOT touch secrets/files
      await expect(bridge.deleteProfile("prof-active")).rejects.toThrow("cannot delete active");

      // 3) Deleting inactive profile removes DB row, safeStorage key, and isolated profile dir
      await bridge.deleteProfile("prof-idle");
      expect(secretMap.has("gemini-api-key:staging")).toBe(false);
      expect(fs.existsSync(path.join(tmpDir, "profiles", "staging"))).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("defines all Batch 4 Auth/Context i18n keys in both zh-CN and en-US with parity", () => {
    const zh = i18n.getResourceBundle("zh-CN", "translation") as Record<string, string>;
    const en = i18n.getResourceBundle("en-US", "translation") as Record<string, string>;

    const requiredKeys = [
      "apiKeyDesc",
      "profileRenamedToast",
      "authSignedIn",
      "authLoginFailed",
      "authKeySaved",
      "oauthCancelLogin",
      "oauthCancelledToast",
      "contextTokensIn",
      "contextTokensOut",
      "contextTokensThink",
      "contextDuration",
    ];
    for (const key of requiredKeys) {
      expect(zh[key], `Missing zh-CN key: ${key}`).toBeTruthy();
      expect(en[key], `Missing en-US key: ${key}`).toBeTruthy();
    }
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
  });
});
