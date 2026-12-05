import { describe, expect, it, vi } from "vitest";
import {
  AGY_RPC_IPC_CHANNEL,
  type AgyTransport,
  ControlPlaneEventEnvelopeSchema,
  ControlPlaneRpcRequestSchema,
  ControlPlaneRpcResponseSchema,
  createAgyClient,
  DESKTOP_ONLY_RPC_METHODS,
  evaluateRemoteRpcAccess,
  isDesktopOnlyRpcMethod,
  isRemoteReadOnlyRpcMethod,
  REMOTE_READ_ONLY_RPC_METHODS,
  validateRpcArgsSafety,
} from "../src/index.ts";

function createMockTransport(options?: {
  platform?: string;
  getPathForFile?: (file: File) => string;
}) {
  const invoke = vi.fn(async (_method: string, _args?: unknown[]) => undefined as unknown);
  const listeners = new Map<string, Set<(payload: unknown) => void>>();

  const subscribe = vi.fn((channel: string, listener: (payload: unknown) => void) => {
    let bucket = listeners.get(channel);
    if (!bucket) {
      bucket = new Set();
      listeners.set(channel, bucket);
    }
    bucket.add(listener);
    return () => {
      bucket?.delete(listener);
    };
  });

  const emit = (channel: string, payload: unknown) => {
    const bucket = listeners.get(channel);
    if (!bucket) return;
    for (const listener of bucket) {
      listener(payload);
    }
  };

  const transport: AgyTransport = {
    mode: "http",
    platform: options?.platform ?? "win32",
    invoke: invoke as AgyTransport["invoke"],
    subscribe,
    ...(options?.getPathForFile ? { getPathForFile: options.getPathForFile } : {}),
  };

  return { transport, invoke, subscribe, emit };
}

describe("Control-Plane RPC schemas", () => {
  it("validates RPC request, response, and event envelopes", () => {
    expect(AGY_RPC_IPC_CHANNEL).toBe("agy:rpc");

    const parsedReq = ControlPlaneRpcRequestSchema.parse({ method: "host:ping" });
    expect(parsedReq).toEqual({ method: "host:ping", args: [] });

    expect(ControlPlaneRpcRequestSchema.safeParse({ method: "" }).success).toBe(false);
    expect(
      ControlPlaneRpcRequestSchema.safeParse({
        method: "sessions:list",
        args: Array.from({ length: 33 }, (_, i) => i),
      }).success,
    ).toBe(false);

    expect(ControlPlaneRpcResponseSchema.parse({ ok: true, result: { pong: true } })).toEqual({
      ok: true,
      result: { pong: true },
    });

    expect(
      ControlPlaneRpcResponseSchema.parse({
        ok: false,
        error: { code: "REMOTE_READ_ONLY", message: "forbidden", statusCode: 403 },
      }),
    ).toEqual({
      ok: false,
      error: { code: "REMOTE_READ_ONLY", message: "forbidden", statusCode: 403 },
    });

    expect(
      ControlPlaneEventEnvelopeSchema.parse({
        channel: "agent:event",
        payload: { type: "turn_started" },
        seq: 42,
        ts: 1730000000000,
      }),
    ).toEqual({
      channel: "agent:event",
      payload: { type: "turn_started" },
      seq: 42,
      ts: 1730000000000,
    });
  });

  it("rejects overly deep nested args, excessive node counts, and dangerous prototype keys", () => {
    // 1. Overly deep nesting (> default maxDepth 16)
    let deep: Record<string, unknown> = { leaf: "ok" };
    for (let i = 0; i < 18; i++) {
      deep = { nested: deep };
    }
    const deepDirect = validateRpcArgsSafety([deep]);
    expect(deepDirect.ok).toBe(false);
    if (!deepDirect.ok) {
      expect(deepDirect.reason).toMatch(/maximum nesting depth/i);
    }
    expect(
      ControlPlaneRpcRequestSchema.safeParse({
        method: "config:update",
        args: [deep],
      }).success,
    ).toBe(false);

    // 2. Excessive node count
    const wide = Array.from({ length: 5000 }, (_, i) => i);
    const wideDirect = validateRpcArgsSafety([wide]);
    expect(wideDirect.ok).toBe(false);
    if (!wideDirect.ok) {
      expect(wideDirect.reason).toMatch(/maximum node count/i);
    }
    expect(
      ControlPlaneRpcRequestSchema.safeParse({
        method: "config:update",
        args: [wide],
      }).success,
    ).toBe(false);

    // 3. Dangerous own prototype keys (__proto__, constructor, prototype)
    const protoPayload = JSON.parse('{"safe":1,"__proto__":{"polluted":true}}') as unknown;
    const constructorPayload = { nested: { constructor: { prototype: { polluted: true } } } };
    const prototypePayload = { prototype: { x: 1 } };

    for (const badArg of [protoPayload, constructorPayload, prototypePayload]) {
      const safety = validateRpcArgsSafety([badArg]);
      expect(safety.ok).toBe(false);
      if (!safety.ok) {
        expect(safety.reason).toMatch(/disallowed prototype key/i);
      }
      expect(
        ControlPlaneRpcRequestSchema.safeParse({
          method: "config:update",
          args: [badArg],
        }).success,
      ).toBe(false);
    }

    // 4. Normal nested payload passes cleanly
    expect(
      ControlPlaneRpcRequestSchema.safeParse({
        method: "agent:sendPrompt",
        args: [{ sessionId: "s1", options: { tags: ["a", "b"], retry: 1 } }],
      }).success,
    ).toBe(true);
  });
});

describe("createAgyClient", () => {
  it("dispatches domain methods to transport.invoke with exact channel names and argument order", async () => {
    const { transport, invoke } = createMockTransport({
      platform: "darwin",
      getPathForFile: (file) => `/mock/${file.name}`,
    });
    const client = createAgyClient(transport);

    expect(client.platform).toBe("darwin");

    await client.host.ping();
    expect(invoke).toHaveBeenLastCalledWith("host:ping", []);

    await client.config.update({ theme: "dark" });
    expect(invoke).toHaveBeenLastCalledWith("config:update", [{ theme: "dark" }]);

    await client.sessions.list("proj-1", true);
    expect(invoke).toHaveBeenLastCalledWith("sessions:list", ["proj-1", true]);

    await client.sessions.getTranscript("sess-1", { limit: 50, beforeSeq: 120 });
    expect(invoke).toHaveBeenLastCalledWith("sessions:getTranscript", [
      "sess-1",
      { limit: 50, beforeSeq: 120 },
    ]);

    await client.agent.sendPrompt({ sessionId: "sess-1", text: "hello" });
    expect(invoke).toHaveBeenLastCalledWith("agent:sendPrompt", [
      { sessionId: "sess-1", text: "hello" },
    ]);

    await client.files.readImageDataUrl("img.png");
    expect(invoke).toHaveBeenLastCalledWith("files:readImageDataUrl", ["img.png", null]);

    await client.files.openWithSystemApp("README.md");
    expect(invoke).toHaveBeenLastCalledWith("files:openWithSystemApp", ["README.md", null]);

    await client.computer.getCdpStatus(9222);
    expect(invoke).toHaveBeenLastCalledWith("computer:cdpStatus", [9222]);

    await client.computer.launchCdpBrowser(9222);
    expect(invoke).toHaveBeenLastCalledWith("computer:cdpLaunch", [9222]);

    await client.terminal.create();
    expect(invoke).toHaveBeenLastCalledWith("terminal:create", [null]);

    await client.gitDelivery.runChecks("/repo");
    expect(invoke).toHaveBeenLastCalledWith("gitDelivery:runChecks", ["/repo", null]);

    await client.gitDelivery.getPrStatus("/repo");
    expect(invoke).toHaveBeenLastCalledWith("gitDelivery:getPrStatus", ["/repo", null]);

    await client.issueTriggers.listRuns(undefined, 20);
    expect(invoke).toHaveBeenLastCalledWith("issueTriggers:listRuns", [null, 20]);

    await client.reviewQueue.count();
    expect(invoke).toHaveBeenLastCalledWith("reviewQueue:count", [null]);

    await client.backends.listExternalSessions({ backendId: "codex", cwd: "/repo" });
    expect(invoke).toHaveBeenLastCalledWith("backends:listExternalSessions", [
      { backendId: "codex", cwd: "/repo" },
    ]);

    const fakeFile = { name: "notes.txt" } as File;
    expect(client.files.getPathForFile(fakeFile)).toBe("/mock/notes.txt");

    const fallbackClient = createAgyClient(createMockTransport().transport);
    expect(fallbackClient.files.getPathForFile(fakeFile)).toBe("");
  });

  it("subscribes and unsubscribes event channels cleanly", () => {
    const { transport, subscribe, emit } = createMockTransport();
    const client = createAgyClient(transport);

    const agentListener = vi.fn();
    const offAgent = client.agent.onEvent(agentListener);
    expect(subscribe).toHaveBeenCalledWith("agent:event", expect.any(Function));

    const fakeEvent = { type: "session_updated", sessionId: "s1" };
    emit("agent:event", fakeEvent);
    expect(agentListener).toHaveBeenCalledTimes(1);
    expect(agentListener).toHaveBeenCalledWith(fakeEvent);

    offAgent();
    emit("agent:event", fakeEvent);
    expect(agentListener).toHaveBeenCalledTimes(1);

    const terminalDataListener = vi.fn();
    const offTerm = client.terminal.onData(terminalDataListener);
    emit("terminal:data", { id: "t1", chunk: "ok\n", seq: 1 });
    expect(terminalDataListener).toHaveBeenCalledWith({ id: "t1", chunk: "ok\n", seq: 1 });
    offTerm();

    const consoleListener = vi.fn();
    const offConsole = client.preview.onConsoleEntry(consoleListener);
    const consoleEntry = {
      id: "c1",
      level: "warn" as const,
      message: "deprecated",
      timestamp: 123,
    };
    emit("preview:consoleEntry", ["tab-1", consoleEntry]);
    emit("preview:consoleEntry", { tabId: "tab-2", entry: consoleEntry });
    expect(consoleListener).toHaveBeenNthCalledWith(1, "tab-1", consoleEntry);
    expect(consoleListener).toHaveBeenNthCalledWith(2, "tab-2", consoleEntry);
    offConsole();
  });
});

describe("evaluateRemoteRpcAccess", () => {
  it("keeps desktop-only and remote-read-only method sets strictly disjoint", () => {
    for (const method of REMOTE_READ_ONLY_RPC_METHODS) {
      expect(isDesktopOnlyRpcMethod(method)).toBe(false);
    }
    for (const method of DESKTOP_ONLY_RPC_METHODS) {
      expect(isRemoteReadOnlyRpcMethod(method)).toBe(false);
    }
  });

  it("blocks desktop-only methods with 403 even when allowRemoteFullAccess is true", () => {
    const desktopOnlyMethods = [
      "native:getLauncherStatus",
      "preview:mount",
      "localApps:launch",
      "daemon:respondClose",
      "projects:pickAndOpen",
      "projects:pickDirectory",
      "projects:pickCloneParentDir",
      "projects:revealInFolder",
      "auth:pickCredentialsFile",
      "auth:openCliUsage",
      "skills:importFolder",
      "storage:pickTargetDir",
      "storage:openDataDir",
      "diagnostics:openLogsDir",
      "genUi:openInBrowser",
      "gitDelivery:openExternalUrl",
    ];

    for (const method of desktopOnlyMethods) {
      expect(isDesktopOnlyRpcMethod(method)).toBe(true);
      const deniedReadOnly = evaluateRemoteRpcAccess(method, false);
      expect(deniedReadOnly).toMatchObject({
        allowed: false,
        statusCode: 403,
        code: "DESKTOP_ONLY_METHOD",
      });

      const deniedFull = evaluateRemoteRpcAccess(method, true);
      expect(deniedFull).toMatchObject({
        allowed: false,
        statusCode: 403,
        code: "DESKTOP_ONLY_METHOD",
      });
    }
  });

  it("allows whitelisted read-only methods when allowRemoteFullAccess is false", () => {
    const readOnlyMethods = [
      "host:ping",
      "config:get",
      "auth:getStatus",
      "sessions:list",
      "sessions:getTranscript",
      "files:readText",
      "gitDelivery:listBranches",
      "reviewQueue:list",
      "backends:list",
      "terminal:getBuffer",
      "team:getSnapshot",
      "visuals:read",
    ];

    for (const method of readOnlyMethods) {
      expect(isRemoteReadOnlyRpcMethod(method)).toBe(true);
      expect(evaluateRemoteRpcAccess(method, false)).toEqual({ allowed: true });
      expect(evaluateRemoteRpcAccess(method, true)).toEqual({ allowed: true });
    }
  });

  it("blocks write methods when allowRemoteFullAccess is false and allows them when true", () => {
    const writeMethods = [
      "sessions:delete",
      "config:update",
      "agent:sendPrompt",
      "sessions:switchBackend",
      "backends:switchSession",
      "computer:requestGrant",
      "computer:grant",
      "gitDelivery:pushBranch",
      "files:writeText",
      "terminal:write",
      "network:validateProxy",
      "auth:fetchOfficialQuota",
      "remoteHosts:listRemoteDirs",
    ];

    for (const method of writeMethods) {
      expect(isRemoteReadOnlyRpcMethod(method)).toBe(false);
      expect(evaluateRemoteRpcAccess(method, false)).toMatchObject({
        allowed: false,
        statusCode: 403,
        code: "REMOTE_READ_ONLY",
      });
      expect(evaluateRemoteRpcAccess(method, true)).toEqual({ allowed: true });
    }
  });

  it("rejects empty or whitespace-padded method names with 400", () => {
    expect(evaluateRemoteRpcAccess("", true)).toMatchObject({
      allowed: false,
      statusCode: 400,
      code: "INVALID_RPC_METHOD",
    });
    expect(evaluateRemoteRpcAccess(" host:ping ", true)).toMatchObject({
      allowed: false,
      statusCode: 400,
      code: "INVALID_RPC_METHOD",
    });
  });
});
