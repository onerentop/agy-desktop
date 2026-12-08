import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type AgyProfile,
  readLastNativeStepIndex,
  TurnStreamTimer,
  UsageLedgerNormalizer,
} from "../src/index.ts";

describe("TurnStreamTimer", () => {
  it("excludes tool execution waits and post-tool prefill latency from activeDecodeMs", () => {
    let clock = 1000;
    const timer = new TurnStreamTimer(() => clock);

    timer.startTurn("turn-1");
    // 250ms TTFT
    clock += 250;
    timer.onContentChunk("Let me check ");
    // 400ms active decode in segment 1
    clock += 400;
    timer.onContentChunk("that file.");

    // Tool call starts -> cuts segment 1 at 400ms
    clock += 50;
    timer.onToolCall("tc-1", "in_progress");
    // Tool runs for 3000ms
    clock += 3000;
    timer.onToolCall("tc-1", "completed");
    // Secondary prompt prefill wait after tool finishes: 600ms
    clock += 600;

    // Segment 2 starts when model resumes streaming
    timer.onContentChunk("Here ");
    // 350ms active decode in segment 2
    clock += 350;
    timer.onContentChunk("is the result.");

    const finalTiming = timer.finishTurn();
    expect(finalTiming.ttftMs).toBe(250);
    // 400ms (seg 1) + 350ms (seg 2) = 750ms; 50ms gap + 3000ms tool + 600ms prefill are excluded
    expect(finalTiming.activeDecodeMs).toBe(750);
  });

  it("excludes permission and ask_question wait windows", () => {
    let clock = 5000;
    const timer = new TurnStreamTimer(() => clock);

    timer.startTurn("turn-wait");
    clock += 120;
    timer.onContentChunk("Thinking...");
    clock += 200;
    timer.onContentChunk(" need permission.");

    timer.beginWait("perm:1");
    clock += 8000; // Human took 8s to click Allow
    timer.endWait("perm:1");

    // Post-approval prefill wait: 300ms
    clock += 300;
    timer.onContentChunk("Approved, ");
    clock += 180;
    timer.onContentChunk("done.");

    const result = timer.finishTurn();
    expect(result.ttftMs).toBe(120);
    expect(result.activeDecodeMs).toBe(380);
  });

  it("records 0ms activeDecodeMs for single-packet bursts", () => {
    let clock = 2000;
    const timer = new TurnStreamTimer(() => clock);

    timer.startTurn("turn-burst");
    clock += 140;
    timer.onContentChunk("All text arrived in a single chunk.");
    clock += 500; // Idle before end_turn
    const result = timer.finishTurn();

    expect(result.ttftMs).toBe(140);
    expect(result.activeDecodeMs).toBe(0);
  });

  it("captures TTFT on first non-empty thinking chunk before visible text", () => {
    let clock = 0;
    const timer = new TurnStreamTimer(() => clock);

    timer.startTurn("turn-think");
    clock += 180;
    timer.onContentChunk(""); // Empty chunk ignored
    clock += 40;
    timer.onContentChunk("Reasoning step 1");
    clock += 300;
    timer.onContentChunk("Final answer");

    const result = timer.finishTurn();
    expect(result.ttftMs).toBe(220);
    expect(result.activeDecodeMs).toBe(300);
  });
});

describe("UsageLedgerNormalizer", () => {
  it("computes monotonic per-turn deltas for cumulative session _meta and resets cleanly on compaction", () => {
    const ledger = new UsageLedgerNormalizer();

    // Turn 1
    ledger.startTurn();
    expect(
      ledger.normalizeMetaUsage({
        scope: "session",
        inputTokens: 1000,
        outputTokens: 200,
        thoughtTokens: 50,
        cachedReadTokens: 400,
      }),
    ).toEqual({
      inputTokens: 1000,
      outputTokens: 200,
      thinkingTokens: 50,
      cachedReadTokens: 400,
    });

    // Turn 2: cumulative counters advance
    ledger.startTurn();
    expect(
      ledger.normalizeMetaUsage({
        scope: "session",
        inputTokens: 1600,
        outputTokens: 550,
        thoughtTokens: 120,
        cachedReadTokens: 900,
      }),
    ).toEqual({
      inputTokens: 600,
      outputTokens: 350,
      thinkingTokens: 70,
      cachedReadTokens: 500,
    });

    // Turn 3: compaction shrinks cumulative counter below lastSeen -> resets baseline without negative numbers
    ledger.startTurn();
    expect(
      ledger.normalizeMetaUsage({
        scope: "session",
        inputTokens: 320,
        outputTokens: 90,
        thoughtTokens: 10,
        cachedReadTokens: 100,
      }),
    ).toEqual({
      inputTokens: 320,
      outputTokens: 90,
      thinkingTokens: 10,
      cachedReadTokens: 100,
    });
  });

  it("does not subtract previous turns for standard per-turn _meta counters", () => {
    const ledger = new UsageLedgerNormalizer();

    ledger.startTurn();
    expect(
      ledger.normalizeMetaUsage({
        inputTokens: 1000,
        outputTokens: 300,
        thinkingTokens: 40,
      }),
    ).toEqual({
      inputTokens: 1000,
      outputTokens: 300,
      thinkingTokens: 40,
    });

    ledger.startTurn();
    expect(
      ledger.normalizeMetaUsage({
        inputTokens: 800,
        outputTokens: 250,
        thinkingTokens: -5,
      }),
    ).toEqual({
      inputTokens: 800,
      outputTokens: 250,
      thinkingTokens: 0,
    });
  });
});

describe("turn-outcome SQLite busy timeout hardening", () => {
  it("reads WAL-mode native SQLite DB cleanly even while another writer holds an active write transaction", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-turn-outcome-"));
    try {
      const convDir = path.join(tmpDir, "conversations");
      fs.mkdirSync(convDir, { recursive: true });
      const acpSessionId = "11111111-1111-4111-8111-111111111111";
      const dbPath = path.join(convDir, `${acpSessionId}.db`);

      const sqlite = await import("node:sqlite");
      const writer = new sqlite.DatabaseSync(dbPath);
      writer.exec("PRAGMA journal_mode = WAL;");
      writer.exec(
        "CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB);",
      );
      writer.exec("INSERT INTO steps(idx, step_type, step_payload) VALUES (7, 1, 'ok');");

      // Hold an active uncommitted write transaction on the WAL writer
      writer.exec("BEGIN IMMEDIATE;");
      writer.exec("INSERT INTO steps(idx, step_type, step_payload) VALUES (8, 1, 'uncommitted');");

      const profile: AgyProfile = {
        geminiHome: tmpDir,
        acpDir: tmpDir,
        tokenPath: path.join(tmpDir, "token.json"),
      };
      try {
        const lastIdx = await readLastNativeStepIndex(profile, acpSessionId);
        expect(lastIdx).toBe(7);
      } finally {
        writer.exec("ROLLBACK;");
        writer.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
