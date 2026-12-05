import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AcpNormalizedEvent, Session, TranscriptBlock } from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentBridge, buildBackendHandoffContextBlock } from "../src/agentBridge.ts";
import { LanWebUiServer } from "../src/lanWebUiServer.ts";

function makeSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now();
  return {
    id: "sess-handoff-1",
    projectId: null,
    title: "Handoff Test Session",
    backendId: "antigravity",
    acpSessionId: "acp-old-session-1",
    mode: "agent",
    permissionMode: "auto",
    modelId: "gemini-2.5-pro",
    thoughtLevel: "medium",
    pinned: false,
    archived: false,
    isScheduled: false,
    scheduledTaskId: null,
    worktreePath: null,
    worktreeBranch: null,
    worktreeBaseBranch: null,
    worktreeStatus: null,
    parentSessionId: null,
    workerRole: null,
    workerStatus: null,
    workerTask: null,
    workerSummary: null,
    importSource: null,
    importExternalId: null,
    fastMode: false,
    titleSource: "auto",
    customModeId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeTextBlock(
  id: string,
  sessionId: string,
  role: "user" | "assistant" | "system",
  text: string,
  turnId: string | null = "turn-1",
  extraPayload: Record<string, unknown> = {},
): TranscriptBlock {
  return {
    id,
    sessionId,
    turnId,
    seq: Number(id.replace(/\D/g, "")) || 1,
    role,
    kind: "text",
    payload: { text, ...extraPayload },
    createdAt: Date.now(),
  };
}

const tempDirs: string[] = [];
const activeServers: LanWebUiServer[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) await srv.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Mid-Thread Provider Handoff (Backend Engine + Remote API)", () => {
  it("clears acpSessionId, appends system handoff block, and injects <backend_handoff_context> on next sendPrompt", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-handoff-"));
    tempDirs.push(tmpDir);

    let session = makeSession();
    let seqCounter = 10;
    const blocks: TranscriptBlock[] = [
      makeTextBlock(
        "b-1",
        session.id,
        "user",
        "We are refactoring auth token rotation in src/auth.ts.",
        "turn-1",
      ),
      makeTextBlock(
        "b-2",
        session.id,
        "assistant",
        "Understood. I inspected src/auth.ts and drafted the refresh-token rotation plan.",
        "turn-1",
      ),
    ];

    const emittedEvents: AcpNormalizedEvent[] = [];
    const turnCompletedWaiters: Array<() => void> = [];
    const waitNextTurnCompleted = () =>
      new Promise<void>((resolve) => {
        turnCompletedWaiters.push(resolve);
      });
    const configStore = new Map<string, unknown>([
      ["defaultBackendId", "antigravity"],
      [
        "agentBackends",
        [
          {
            id: "antigravity",
            kind: "antigravity",
            label: "Antigravity",
            enabled: true,
          },
          {
            id: "claude-code",
            kind: "claude-code",
            label: "Claude Code",
            command: process.execPath,
            enabled: true,
          },
        ],
      ],
    ]);

    const host = {
      call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
        if (method === "config.getAll") {
          return Object.fromEntries(configStore.entries());
        }
        if (method === "config.set") {
          configStore.set(String(params?.key ?? ""), params?.value);
          return { ok: true };
        }
        if (method === "session.get") {
          return params?.id === session.id ? { ...session } : null;
        }
        if (method === "session.update") {
          const patch = (params ?? {}) as Partial<Session>;
          session = { ...session, ...patch, updatedAt: Date.now() };
          return { ...session };
        }
        if (method === "transcript.list") {
          return blocks.map((b) => ({ ...b }));
        }
        if (method === "transcript.appendBlock") {
          seqCounter += 1;
          const nextBlock: TranscriptBlock = {
            id: `b-${seqCounter}`,
            sessionId: String(params?.sessionId ?? session.id),
            turnId: (params?.turnId as string | null | undefined) ?? null,
            seq: seqCounter,
            role: params?.role as TranscriptBlock["role"],
            kind: params?.kind as TranscriptBlock["kind"],
            payload: (params?.payload as Record<string, unknown>) ?? {},
            createdAt: Date.now(),
          };
          blocks.push(nextBlock);
          return nextBlock;
        }
        if (method === "turn.startWithUserMessage") {
          seqCounter += 1;
          const turnId = `turn-${seqCounter}`;
          const nextBlock: TranscriptBlock = {
            id: `b-${seqCounter}`,
            sessionId: String(params?.sessionId ?? session.id),
            turnId,
            seq: seqCounter,
            role: "user",
            kind: "text",
            payload: (params?.payload as Record<string, unknown>) ?? {},
            createdAt: Date.now(),
          };
          blocks.push(nextBlock);
          return {
            turn: {
              id: turnId,
              sessionId: session.id,
              status: "running",
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
            block: nextBlock,
          };
        }
        if (method === "turn.start") {
          seqCounter += 1;
          return {
            id: `turn-${seqCounter}`,
            sessionId: session.id,
            status: "running",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
        }
        if (method === "turn.finish") {
          return { ok: true };
        }
        if (method === "context.listCheckpoints") {
          return [];
        }
        if (method === "memory.list") {
          return [];
        }
        if (method === "mcp.list") {
          return [];
        }
        if (method === "customMode.list") {
          return [];
        }
        if (method === "permission.listGrants") {
          return [];
        }
        if (method === "auth.listProfiles") {
          return [];
        }
        return {};
      }),
    };

    const secrets = {
      has: vi.fn(() => false),
      get: vi.fn(() => null),
      set: vi.fn(() => ({ encrypted: true })),
      delete: vi.fn(),
    };
    const extensions = {
      listSkills: vi.fn(async () => []),
      listSubagents: vi.fn(async () => []),
      listPlugins: vi.fn(async () => []),
      getEffectiveMcpServers: vi.fn(async () => []),
      getEnabledPluginMcpServers: vi.fn(async () => []),
      getGlobalInstructionsContent: vi.fn(() => ""),
      getInstructions: vi.fn(async () => ({
        globalContent: "",
        projectContent: "",
        globalPath: null,
        projectPaths: [],
      })),
    };

    const bridge = new AgentBridge({
      userDataDir: tmpDir,
      host: host as never,
      secrets: secrets as never,
      extensions: extensions as never,
      emitEvent: (ev) => {
        emittedEvents.push(ev);
        if (ev.type === "turn_completed" && ev.sessionId === session.id) {
          const waiter = turnCompletedWaiters.shift();
          waiter?.();
        }
      },
    });

    // 1. Switch session backend mid-thread from Antigravity -> Claude Code
    const switched = await bridge.switchSessionBackend({
      sessionId: session.id,
      backendId: "claude-code",
    });

    expect(switched.backendId).toBe("claude-code");
    expect(switched.acpSessionId).toBeNull();
    expect(switched.modelId).toBeNull();
    expect(switched.thoughtLevel).toBeNull();

    const systemHandoffBlock = blocks.find(
      (b) =>
        b.role === "system" &&
        b.kind === "text" &&
        String(b.payload.text ?? "").includes("Switched agent backend:"),
    );
    expect(systemHandoffBlock).toBeDefined();
    expect(String(systemHandoffBlock?.payload.text)).toContain("Antigravity → Claude Code");
    expect(String(systemHandoffBlock?.payload.text)).toContain("context carried over");
    expect(
      emittedEvents.some((e) => e.type === "sessions_updated" && e.sessionId === session.id),
    ).toBe(true);

    // 2. Mock ACP pool runtime to capture the exact prompt delivered to the new backend
    const capturedPrompts: string[] = [];
    const fakeRuntime = {
      acpSessionId: "acp-claude-new-1",
      isRunning: false,
      canSteer: false,
      availableModels: [],
      currentModel: null,
      currentThought: null,
      sendPrompt: vi.fn(async (_turnId: string, promptText: string) => {
        capturedPrompts.push(promptText);
        return { stopReason: "end_turn" };
      }),
      setModel: vi.fn(async () => {}),
      setThoughtLevel: vi.fn(async () => {}),
      setConfigOption: vi.fn(async () => {}),
      cancel: vi.fn(async () => {}),
    };

    const poolAny = (bridge as unknown as { pool: { ensureStarted: ReturnType<typeof vi.fn> } })
      .pool;
    poolAny.ensureStarted = vi.fn(async () => ({
      runtime: fakeRuntime,
      started: {
        acpSessionId: "acp-claude-new-1",
        resumed: false,
        models: [],
      },
    }));

    const turnSettled1 = waitNextTurnCompleted();

    await bridge.sendPrompt({
      sessionId: session.id,
      text: "Now implement the rotation unit tests.",
    });
    await turnSettled1;

    const turnCompletedEvents = emittedEvents.filter((e) => e.type === "turn_completed");
    expect(turnCompletedEvents[0]?.error).toBeUndefined();
    expect(capturedPrompts).toHaveLength(1);
    const firstPrompt = capturedPrompts[0] ?? "";
    expect(firstPrompt).toContain('<backend_handoff_context from="Antigravity" to="Claude Code">');
    expect(firstPrompt).toContain("refactoring auth token rotation in src/auth.ts");
    expect(firstPrompt).toContain("drafted the refresh-token rotation plan");
    expect(firstPrompt).toContain("</backend_handoff_context>");
    expect(firstPrompt).toContain("Now implement the rotation unit tests.");

    // 3. Subsequent turn on the same resumed backend should NOT re-inject handoff context
    poolAny.ensureStarted = vi.fn(async () => ({
      runtime: fakeRuntime,
      started: {
        acpSessionId: "acp-claude-new-1",
        resumed: true,
        models: [],
      },
    }));

    const turnSettled2 = waitNextTurnCompleted();

    await bridge.sendPrompt({
      sessionId: session.id,
      text: "Also check edge cases for expired tokens.",
    });
    await turnSettled2;

    expect(capturedPrompts).toHaveLength(2);
    expect(capturedPrompts[1] ?? "").not.toContain("<backend_handoff_context");
  });

  it("buildBackendHandoffContextBlock respects character budget and omits middle turns when oversized", () => {
    const blocks: TranscriptBlock[] = [
      makeTextBlock("b-1", "s1", "user", "Initial goal: build payment gateway"),
      makeTextBlock("b-2", "s1", "assistant", "A".repeat(1_200)),
      makeTextBlock("b-3", "s1", "user", "B".repeat(1_200)),
      makeTextBlock("b-4", "s1", "assistant", "Latest status: webhook verification passed."),
    ];
    const xml = buildBackendHandoffContextBlock(
      blocks,
      { fromLabel: "Antigravity", toLabel: "Codex" },
      { maxTotalChars: 1_500 },
    );
    expect(xml).toContain('<backend_handoff_context from="Antigravity" to="Codex">');
    expect(xml).toContain("Initial goal: build payment gateway");
    expect(xml).toContain("Latest status: webhook verification passed.");
    expect(xml).toContain("earlier message(s) omitted");
  });

  it("LanWebUiServer POST /api/sessions/:id/backend enforces allowRemoteFullAccess and switches backend when enabled", async () => {
    let allowFullAccess = false;
    let currentSession = makeSession({ id: "sess-lan-1", backendId: "antigravity" });
    const switchCalls: Array<{ sessionId: string; backendId: string }> = [];

    const srv = new LanWebUiServer({
      listSessions: async () => [currentSession],
      getSessionTranscript: async () => ({
        session: currentSession,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t-1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      isRemoteFullAccessAllowed: () => allowFullAccess,
      switchSessionBackend: async (input) => {
        switchCalls.push(input);
        currentSession = {
          ...currentSession,
          backendId: input.backendId,
          acpSessionId: null,
          modelId: null,
        };
        return currentSession;
      },
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    const pairRes = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: st.pairingCode, label: "Pixel 9" }),
    });
    expect(pairRes.status).toBe(200);
    const { token } = (await pairRes.json()) as { token: string };

    // 1. Blocked when allowRemoteFullAccess is false
    const deniedRes = await fetch(`${base}/api/sessions/${currentSession.id}/backend`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ backendId: "claude" }),
    });
    expect(deniedRes.status).toBe(403);
    expect(switchCalls).toHaveLength(0);

    // 2. Allowed when allowRemoteFullAccess is true
    allowFullAccess = true;
    const okRes = await fetch(`${base}/api/sessions/${currentSession.id}/backend`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ backendId: "claude" }),
    });
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as { session: Session };
    expect(body.session.id).toBe(currentSession.id);
    expect(body.session.backendId).toBe("claude");
    expect(body.session.acpSessionId).toBeNull();
    expect(switchCalls).toEqual([{ sessionId: currentSession.id, backendId: "claude" }]);
  });
});
