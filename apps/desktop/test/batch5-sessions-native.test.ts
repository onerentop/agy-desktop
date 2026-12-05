import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Project, Session, TranscriptBlock, Turn } from "@agy-desktop/shared";
import { describe, expect, it, vi } from "vitest";
import type { RustHostClient } from "../../server/src/hostClient.ts";
import {
  formatSessionAsJson,
  formatSessionAsMarkdown,
  sanitizeExportFilename,
} from "../../server/src/sessionExport.ts";
import {
  importExternalSessionsToHost,
  parseAntigravityCliSession,
  parseClaudeCodeJsonl,
  parseCodexJsonl,
  parseOpenCodeJson,
  parsePiJsonl,
  scanLocalExternalSessions,
} from "../../server/src/sessionImport.ts";
import {
  findKeybindingConflict,
  formatKeybindingDisplay,
  keyboardEventToCombo,
  matchesKeybinding,
  resolveKeybinding,
  shouldMatchCommandPaletteFallbackAlias,
  toElectronAccelerator,
} from "../../web/src/lib/keybindings.ts";

describe("Batch 5 session export (Markdown & JSON)", () => {
  const sampleSession: Session = {
    id: "sess-exp-1",
    projectId: "proj-1",
    title: "Refactor: Auth / OAuth?",
    acpSessionId: null,
    mode: "agent",
    permissionMode: "auto",
    modelId: "gemini-2.5-pro",
    thoughtLevel: "high",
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
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_050_000,
  };

  const sampleProject: Project = {
    id: "proj-1",
    name: "AgyDesktop",
    rootPath: "/workspace/agy-desktop",
    pinned: false,
    archived: false,
    sortOrder: 0,
    instructionsEnabled: true,
    roots: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };

  const sampleTurns: Turn[] = [
    {
      id: "t1",
      sessionId: "sess-exp-1",
      seq: 1,
      status: "completed",
      preTreeOid: null,
      postTreeOid: null,
      inputTokens: 120,
      outputTokens: 240,
      thinkingTokens: 80,
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_000_010_000,
    },
  ];

  const sampleBlocks: TranscriptBlock[] = [
    {
      id: "b1",
      sessionId: "sess-exp-1",
      turnId: "t1",
      role: "user",
      kind: "text",
      payload: { text: "Please audit OAuth logout." },
      seq: 1,
      createdAt: 1_700_000_001_000,
    },
    {
      id: "b2",
      sessionId: "sess-exp-1",
      turnId: "t1",
      role: "assistant",
      kind: "thinking",
      payload: { text: "Checking Vertex AI fields in logout()" },
      seq: 2,
      createdAt: 1_700_000_002_000,
    },
    {
      id: "b3",
      sessionId: "sess-exp-1",
      turnId: "t1",
      role: "assistant",
      kind: "tool_call",
      payload: {
        title: "Read agentBridge.ts",
        kind: "read",
        status: "completed",
        rawInput: { path: "agentBridge.ts" },
        output: "async logout() { ... }",
      },
      seq: 3,
      createdAt: 1_700_000_003_000,
    },
    {
      id: "b4",
      sessionId: "sess-exp-1",
      turnId: null,
      role: "system",
      kind: "compaction",
      payload: {
        compactedBlockCount: 3,
        estimatedTokensBefore: 500,
        estimatedTokensAfter: 120,
        summary: "Cleared Vertex fields on logout.",
      },
      seq: 4,
      createdAt: 1_700_000_004_000,
    },
    {
      id: "b5",
      sessionId: "sess-exp-1",
      turnId: "t1",
      role: "assistant",
      kind: "text",
      payload: { text: "All credentials are now cleared cleanly." },
      seq: 5,
      createdAt: 1_700_000_005_000,
    },
  ];

  it("sanitizes filenames and formats Markdown & JSON exports faithfully", () => {
    expect(sanitizeExportFilename("Refactor: Auth / OAuth?", "md")).toBe("Refactor-Auth-OAuth.md");
    expect(sanitizeExportFilename("   ", "json")).toBe("agy-session.json");

    const md = formatSessionAsMarkdown({
      session: sampleSession,
      project: sampleProject,
      turns: sampleTurns,
      blocks: sampleBlocks,
      planApprovals: [],
      contextCheckpoints: [],
      exportedAt: 1_700_000_100_000,
    });
    expect(md).toContain("# Refactor: Auth / OAuth?");
    expect(md).toContain("AgyDesktop (`/workspace/agy-desktop`)");
    expect(md).toContain("<details>\n<summary>Thinking</summary>");
    expect(md).toContain("### Tool Call: Read agentBridge.ts");
    expect(md).toContain("Context Compaction Checkpoint");
    expect(md).toContain("All credentials are now cleared cleanly.");

    const jsonStr = formatSessionAsJson({
      session: sampleSession,
      project: sampleProject,
      turns: sampleTurns,
      blocks: sampleBlocks,
      planApprovals: [],
      contextCheckpoints: [],
      exportedAt: 1_700_000_100_000,
    });
    const parsed = JSON.parse(jsonStr);
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.session.id).toBe("sess-exp-1");
    expect(parsed.blocks).toHaveLength(5);
    expect(parsed.turns).toHaveLength(1);
  });
});

describe("Batch 5 external session importers (5 formats + deduplication)", () => {
  it("parses Claude Code, Codex, OpenCode, Pi, and Antigravity CLI fixtures accurately", () => {
    // 1. Claude Code JSONL
    const claudeContent = [
      JSON.stringify({
        type: "user",
        sessionId: "claude-s1",
        cwd: "/repo/claude-app",
        timestamp: "2026-05-01T10:00:00Z",
        message: { role: "user", content: "Fix CSS layout bug" },
      }),
      JSON.stringify({
        type: "assistant",
        sessionId: "claude-s1",
        timestamp: "2026-05-01T10:00:05Z",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "Inspecting flexbox rules" },
            { type: "tool_use", id: "tu-1", name: "Read", input: { file_path: "App.tsx" } },
            { type: "text", text: "Updated flex container." },
          ],
        },
      }),
    ].join("\n");
    const claude = parseClaudeCodeJsonl(claudeContent, "/home/.claude/projects/p/claude-s1.jsonl");
    expect(claude).not.toBeNull();
    expect(claude?.source).toBe("claude-code");
    expect(claude?.externalId).toBe("claude-s1");
    expect(claude?.cwd).toBe("/repo/claude-app");
    expect(claude?.blocks.map((b) => b.kind)).toEqual(["text", "thinking", "tool_call", "text"]);

    // 2. Codex JSONL
    const codexContent = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-05-02T09:00:00Z",
        payload: { id: "codex-99", cwd: "/repo/codex-app" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-05-02T09:00:01Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "Add unit tests for parser" }],
        },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-05-02T09:00:02Z",
        payload: {
          type: "reasoning",
          summary: [{ text: "Checking edge cases" }],
        },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-05-02T09:00:03Z",
        payload: {
          type: "function_call",
          call_id: "fc-1",
          name: "shell",
          arguments: JSON.stringify({ cmd: "pnpm test" }),
        },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-05-02T09:00:04Z",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "All tests added and green." }],
        },
      }),
    ].join("\n");
    const codex = parseCodexJsonl(codexContent, "/home/.codex/sessions/codex-99.jsonl");
    expect(codex).not.toBeNull();
    expect(codex?.source).toBe("codex");
    expect(codex?.externalId).toBe("codex-99");
    expect(codex?.cwd).toBe("/repo/codex-app");
    expect(codex?.blocks.map((b) => b.kind)).toEqual(["text", "thinking", "tool_call", "text"]);

    // 3. OpenCode JSON
    const opencodeContent = JSON.stringify({
      id: "oc-42",
      title: "Migrate SQLite to FTS5",
      directory: "/repo/opencode-app",
      time: { created: 1_710_000_000_000 },
      messages: [
        {
          info: { role: "user", time: { created: 1_710_000_001_000 } },
          parts: [{ type: "text", text: "Enable FTS5 full-text search" }],
        },
        {
          info: { role: "assistant", time: { created: 1_710_000_002_000 } },
          parts: [
            { type: "reasoning", text: "Using unicode61" },
            {
              type: "tool",
              callID: "t-1",
              tool: "edit",
              state: { status: "completed", input: { file: "db.rs" }, output: "ok" },
            },
            { type: "text", text: "FTS5 enabled." },
          ],
        },
      ],
    });
    const opencode = parseOpenCodeJson(
      opencodeContent,
      "/home/.local/share/opencode/storage/oc-42.json",
    );
    expect(opencode).not.toBeNull();
    expect(opencode?.source).toBe("opencode");
    expect(opencode?.externalId).toBe("oc-42");
    expect(opencode?.title).toBe("Migrate SQLite to FTS5");
    expect(opencode?.blocks.map((b) => b.kind)).toEqual(["text", "thinking", "tool_call", "text"]);

    // 4. Pi JSONL
    const piContent = [
      JSON.stringify({
        type: "session",
        id: "pi-77",
        cwd: "/repo/pi-desktop",
        timestamp: "2026-05-03T12:00:00Z",
      }),
      JSON.stringify({
        type: "message",
        timestamp: "2026-05-03T12:00:01Z",
        message: { role: "user", content: "Build tray icon service" },
      }),
      JSON.stringify({
        type: "message",
        timestamp: "2026-05-03T12:00:05Z",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "Generating PNG buffer" },
            { type: "toolCall", id: "tc-1", name: "write", arguments: { path: "tray.ts" } },
            { type: "text", text: "Tray service ready." },
          ],
        },
      }),
    ].join("\n");
    const pi = parsePiJsonl(piContent, "/home/.pi/agent/sessions/pi-77.jsonl");
    expect(pi).not.toBeNull();
    expect(pi?.source).toBe("pi");
    expect(pi?.externalId).toBe("pi-77");
    expect(pi?.cwd).toBe("/repo/pi-desktop");
    expect(pi?.blocks.map((b) => b.kind)).toEqual(["text", "thinking", "tool_call", "text"]);

    // 5. Antigravity CLI JSON
    const agyContent = JSON.stringify({
      sessionId: "agy-cli-5",
      title: "CLI Parity Check",
      workspace: "/repo/agy-cli",
      createdAt: 1_720_000_000_000,
      messages: [
        { role: "user", parts: [{ text: "Check ACP protocol version" }] },
        {
          role: "model",
          thinking: "Probing agy --version",
          toolCalls: [
            { id: "g1", name: "run_command", args: { cmd: "agy --version" }, result: "1.5.12" },
          ],
          parts: [{ text: "Detected Antigravity CLI v1.5.12." }],
        },
      ],
    });
    const agy = parseAntigravityCliSession(agyContent, "/home/.gemini/history/agy-cli-5.json");
    expect(agy).not.toBeNull();
    expect(agy?.source).toBe("antigravity-cli");
    expect(agy?.externalId).toBe("agy-cli-5");
    expect(agy?.cwd).toBe("/repo/agy-cli");
    expect(agy?.blocks.map((b) => b.kind)).toEqual(["text", "thinking", "tool_call", "text"]);
  });

  it("scans all 5 home folders and deduplicates repeated imports via host RPC", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-import-scan-"));
    try {
      const claudeDir = path.join(tmpHome, ".claude", "projects", "demo");
      const piDir = path.join(tmpHome, ".pi", "agent", "sessions");
      fs.mkdirSync(claudeDir, { recursive: true });
      fs.mkdirSync(piDir, { recursive: true });

      const claudeFile = path.join(claudeDir, "c1.jsonl");
      fs.writeFileSync(
        claudeFile,
        JSON.stringify({
          type: "user",
          sessionId: "c-dup-1",
          message: { role: "user", content: "Hello Claude" },
        }),
      );
      const piFile = path.join(piDir, "p1.jsonl");
      fs.writeFileSync(
        piFile,
        [
          JSON.stringify({ type: "session", id: "p-new-1" }),
          JSON.stringify({ type: "message", message: { role: "user", content: "Hello Pi" } }),
        ].join("\n"),
      );

      const scanned = scanLocalExternalSessions({
        homeDir: tmpHome,
        alreadyImportedKeys: new Set(["claude-code:c-dup-1"]),
      });
      expect(scanned).toHaveLength(2);
      expect(scanned.find((s) => s.externalId === "c-dup-1")?.alreadyImported).toBe(true);
      expect(scanned.find((s) => s.externalId === "p-new-1")?.alreadyImported).toBe(false);

      const seen = new Set<string>();
      const host = {
        call: vi.fn(async (method: string, params: Record<string, unknown>) => {
          if (method === "session.importCreate") {
            const key = `${params.importSource}:${params.importExternalId}`;
            const skippedDuplicate = seen.has(key);
            seen.add(key);
            return {
              session: { id: `id-${key}`, title: params.title },
              skippedDuplicate,
            };
          }
          return {};
        }),
      } as unknown as RustHostClient;

      const first = await importExternalSessionsToHost(host, [
        { source: "claude-code", filePath: claudeFile },
        { source: "pi", filePath: piFile },
      ]);
      expect(first.importedCount).toBe(2);
      expect(first.skippedCount).toBe(0);

      const second = await importExternalSessionsToHost(host, [
        { source: "claude-code", filePath: claudeFile },
        { source: "pi", filePath: piFile },
      ]);
      expect(second.importedCount).toBe(0);
      expect(second.skippedCount).toBe(2);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});

describe("Batch 5 custom keybindings matching & conflict detection", () => {
  it("matches combos, respects unbound empty strings, detects conflicts, and formats accelerators", () => {
    expect(resolveKeybinding("commandPalette", {}, "win32")).toBe("Mod+K");
    expect(resolveKeybinding("commandPalette", { commandPalette: "" }, "win32")).toBe("");
    expect(resolveKeybinding("launcher", {}, "darwin")).toBe("Option+Space");
    expect(resolveKeybinding("launcher", {}, "win32")).toBe("Alt+Space");

    expect(
      matchesKeybinding(
        { key: "k", code: "KeyK", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false },
        "Mod+K",
        "win32",
      ),
    ).toBe(true);
    expect(
      matchesKeybinding(
        { key: "k", code: "KeyK", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false },
        "",
        "win32",
      ),
    ).toBe(false);

    expect(
      keyboardEventToCombo(
        { key: " ", code: "Space", ctrlKey: false, metaKey: false, altKey: true, shiftKey: false },
        "win32",
      ),
    ).toBe("Alt+Space");
    expect(
      keyboardEventToCombo(
        {
          key: "Control",
          code: "ControlLeft",
          ctrlKey: true,
          metaKey: false,
          altKey: false,
          shiftKey: false,
        },
        "win32",
      ),
    ).toBeNull();

    // Conflict detection: binding toggleSidebar to Mod+K collides with commandPalette
    expect(findKeybindingConflict("toggleSidebar", "Mod+K", {}, "win32")).toBe("commandPalette");
    // Unbinding commandPalette clears the conflict
    expect(
      findKeybindingConflict("toggleSidebar", "Mod+K", { commandPalette: "" }, "win32"),
    ).toBeNull();

    expect(formatKeybindingDisplay("Mod+Shift+P", "darwin")).toBe("⌘⇧P");
    expect(formatKeybindingDisplay("Mod+Shift+P", "win32")).toBe("Ctrl+Shift+P");
    expect(toElectronAccelerator("Mod+Space", "win32")).toBe("CommandOrControl+Space");
    expect(toElectronAccelerator("Alt+Space", "darwin")).toBe("Option+Space");

    // Mod+Shift+P fallback alias yields when unbound or claimed by another action
    const modShiftP = {
      key: "P",
      code: "KeyP",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: true,
    };
    expect(shouldMatchCommandPaletteFallbackAlias(modShiftP, {}, "win32")).toBe(true);
    expect(shouldMatchCommandPaletteFallbackAlias(modShiftP, { commandPalette: "" }, "win32")).toBe(
      false,
    );
    expect(
      shouldMatchCommandPaletteFallbackAlias(modShiftP, { toggleSidebar: "Mod+Shift+P" }, "win32"),
    ).toBe(false);
  });
});
