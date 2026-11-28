import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AcpSessionRuntime,
  buildAgyArgs,
  clearAgyBinaryCache,
  createReadCompletionRepair,
  enrichNodeStdioMcpServers,
  extractQuotaResetAt,
  inspectNativeTurnOutcome,
  normalizePermissionOptions,
  parseGoDurationMs,
  parseNativeErrorStepPayload,
  prepareProfile,
  probeAgyBinaryStatus,
  readLastNativeStepIndex,
  recordObservedAntigravityVersion,
  removeNativeSessionFiles,
} from "../src/index.ts";

describe("CLI connection speed optimizations (T3 Code patterns)", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    clearAgyBinaryCache();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passes --disable-telemetry in buildAgyArgs", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-args-"));
    tempDirs.push(dir);
    const profile = prepareProfile(dir, "default");
    const args = buildAgyArgs(profile);
    expect(args).toContain("acp");
    expect(args).toContain("--disable-telemetry");
  });

  it("caches observed binary version by (realPath, size, mtimeMs) to avoid spawning agy --version", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bin-cache-"));
    tempDirs.push(dir);
    const fakeBin = path.join(dir, process.platform === "win32" ? "agy.EXE" : "agy");
    fs.writeFileSync(fakeBin, "not-an-executable-placeholder", "utf8");

    recordObservedAntigravityVersion(fakeBin, "agy_acp_server_1.5.12");

    // Must return cached version immediately without spawning the placeholder file
    const status = await probeAgyBinaryStatus(fakeBin);
    expect(status.found).toBe(true);
    expect(status.version).toBe("1.5.12");
    expect(status.compatible).toBe(true);
    expect(status.versionStatus).toBe("recommended");
  });

  it("injects NODE_COMPILE_CACHE only for Node-based stdio MCP servers without overriding user values", () => {
    const cacheDir = path.join(os.tmpdir(), "agy-compile-cache");
    const enriched = enrichNodeStdioMcpServers(
      [
        { name: "npx-srv", transport: "stdio", command: "npx", args: ["-y", "foo"] },
        {
          name: "custom-cache",
          transport: "stdio",
          command: "node",
          args: ["srv.js"],
          env: { NODE_COMPILE_CACHE: "/custom/cache" },
        },
        { name: "py-srv", transport: "stdio", command: "uvx", args: ["bar"] },
        { name: "http-srv", transport: "http", url: "http://127.0.0.1:9999/mcp" },
      ],
      cacheDir,
    );

    expect(enriched[0]?.env?.NODE_COMPILE_CACHE).toBe(cacheDir);
    expect(enriched[1]?.env?.NODE_COMPILE_CACHE).toBe("/custom/cache");
    expect(enriched[2]?.env?.NODE_COMPILE_CACHE).toBeUndefined();
    expect(enriched[3]?.env).toBeUndefined();
  });

  it("negotiates _meta.antigravity.systemPrompt.append and sends it on session/new", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-sysprompt-meta-"));
    tempDirs.push(dir);
    const mockScript = path.join(dir, "mock-acp-sysprompt.mjs");
    fs.writeFileSync(
      mockScript,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let lastNewMeta = null;
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "antigravity-acp", version: "1.5.12" },
        agentCapabilities: {
          _meta: { antigravity: { systemPrompt: { append: true } } },
        },
        authMethods: [],
      },
    });
  } else if (req.method === "session/new") {
    lastNewMeta = req.params?._meta ?? null;
    send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        sessionId: lastNewMeta?.antigravity?.systemPrompt?.append ? "sess-native-sysprompt" : "sess-no-meta",
      },
    });
  }
});
`,
      "utf8",
    );

    const profile = prepareProfile(dir, "default");
    const rt = new AcpSessionRuntime({
      sessionId: "desk-1",
      cwd: dir,
      binaryPath: process.execPath,
      customArgs: [mockScript],
      profile,
      authMethod: "oauth-personal",
      systemPromptAppend: "Always reply concisely in Chinese.",
      callbacks: {
        onEvent: () => {},
        evaluatePermission: async () => ({ decision: "allow", toolKey: "t", reason: "ok" }),
        awaitUserPermission: async () => ({ decision: "allow_once" }),
        awaitUserAsk: async () => ({ optionIds: [] }),
        readWorkspaceTextFile: async () => "",
      },
    });

    try {
      const started = await rt.start();
      expect(started.supportsSystemPromptAppend).toBe(true);
      expect(started.nativeSystemPromptApplied).toBe("Always reply concisely in Chinese.");
      expect(started.acpSessionId).toBe("sess-native-sysprompt");
      expect(rt.supportsSystemPromptAppend).toBe(true);
      expect(rt.nativeSystemPromptApplied).toBe("Always reply concisely in Chinese.");
    } finally {
      await rt.stop();
    }
  });

  it("diagnoses silent upstream failures (403 validation, 429 quota reset, invalid thinking signature) from native SQLite steps", async () => {
    expect(parseGoDurationMs("4m42s")).toBe(282_000);
    const nowMs = Date.parse("2026-11-27T10:00:00.000Z");
    expect(extractQuotaResetAt("... Resets in 4m42s.", nowMs)).toBe("2026-11-27T10:04:42.000Z");

    const val = parseNativeErrorStepPayload(
      '{"error":{"code":403,"status":"PERMISSION_DENIED","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","domain":"cloudcode-pa.googleapis.com","reason":"VALIDATION_REQUIRED","metadata":{"validation_url":"https://accounts.google.com/verify"}}]}}',
      false,
      nowMs,
    );
    expect(val?.kind).toBe("validation_required");
    expect(val?.validationUrl).toBe("https://accounts.google.com/verify");

    const sig = parseNativeErrorStepPayload(
      "messages.12.content.0.thinking.signature: Field required",
      false,
      nowMs,
    );
    expect(sig?.kind).toBe("invalid_thinking_signature");

    const quota = parseNativeErrorStepPayload(
      "Error 429, Message: quota exhausted reason:QUOTA_EXHAUSTED quotaResetDelay:2m30s, Status: RESOURCE_EXHAUSTED",
      false,
      nowMs,
    );
    expect(quota?.kind).toBe("quota_exhausted");
    expect(quota?.resetAt).toBe("2026-11-27T10:02:30.000Z");

    // End-to-end read-only node:sqlite check against a realistic native conversations/<id>.db
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-sqlite-outcome-"));
    tempDirs.push(dir);
    const profile = prepareProfile(dir, "default");
    const convDir = path.join(profile.acpDir, "conversations");
    fs.mkdirSync(convDir, { recursive: true });
    const sessionId = "sess-1234-abcd";
    const dbPath = path.join(convDir, `${sessionId}.db`);

    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath);
    try {
      db.exec("CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB)");
      db.prepare("INSERT INTO steps (idx, step_type, step_payload) VALUES (?, ?, ?)").run(
        1,
        15,
        Buffer.from("ok"),
      );
      db.prepare("INSERT INTO steps (idx, step_type, step_payload) VALUES (?, ?, ?)").run(
        2,
        17,
        Buffer.from("RESOURCE_EXHAUSTED (code 429): Quota exceeded. Resets in 5m."),
      );
    } finally {
      db.close();
    }

    expect(await readLastNativeStepIndex(profile, sessionId)).toBe(2);
    const outcome = await inspectNativeTurnOutcome(profile, sessionId, 1, nowMs);
    expect(outcome?.kind).toBe("quota_exhausted");
    expect(outcome?.resetAt).toBe("2026-11-27T10:05:00.000Z");

    // removeNativeSessionFiles cleans up disposable conversation artifacts safely
    fs.writeFileSync(path.join(convDir, `${sessionId}.db-wal`), "wal");
    const brainDir = path.join(profile.acpDir, "brain", sessionId);
    fs.mkdirSync(brainDir, { recursive: true });
    fs.writeFileSync(path.join(brainDir, "note.md"), "x");
    await removeNativeSessionFiles(profile, sessionId);
    expect(fs.existsSync(dbPath)).toBe(false);
    expect(fs.existsSync(path.join(convDir, `${sessionId}.db-wal`))).toBe(false);
    expect(fs.existsSync(brainDir)).toBe(false);
  });

  it("synthesizes missing completion updates for fs/read_text_file and extracts agy.security.warning", () => {
    const repair = createReadCompletionRepair();
    repair.trackToolCall({
      toolCallId: "tc-read-1",
      title: "Read package.json",
      kind: "read",
      status: "in_progress",
      changedPaths: ["D:\\repo\\package.json"],
    });
    const completed = repair.markReadServed("D:/repo/package.json", true);
    expect(completed).toEqual({
      toolCallId: "tc-read-1",
      title: "Read package.json",
      kind: "read",
      status: "completed",
    });
    // Subsequent lookup for the same already-repaired read returns null
    expect(repair.markReadServed("D:/repo/package.json", true)).toBeNull();

    const opts = normalizePermissionOptions([
      {
        optionId: "allow_always",
        name: "Allow for this session",
        kind: "allow_always",
        _meta: {
          "agy.security.warning": {
            title: "Shell wildcard",
            message: "Allows all shell commands in this thread without prompting.",
          },
        },
      },
    ]);
    expect(opts[0]?.warning).toBe("Allows all shell commands in this thread without prompting.");
  });
});
