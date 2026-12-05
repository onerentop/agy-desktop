import { SYSTEM_DEFAULT_TTS_VOICE_ID } from "@agy-desktop/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  type MobileBridge,
  type NativeFetchRequest,
  type NativeFetchResponse,
  setMobileBridgeForTest,
} from "../src/services/nativeBridge.ts";
import {
  getMobileVoiceSampleText,
  isHighRiskApprovalRequest,
  parseVoiceApprovalCommand,
  shouldUseDesktopNeuralVoice,
} from "../src/services/voiceService.ts";
import { resetMobileStoreForTest, useMobileStore } from "../src/stores/mobileStore.ts";
import { parseAnsiTerminalLines } from "../src/utils/ansiTerminal.ts";

afterEach(() => {
  setMobileBridgeForTest(null);
  resetMobileStoreForTest();
});

describe("Phase 2b — Mobile voice approval parsing & high-risk guard", () => {
  it("parses Chinese & English approval commands and prevents negation false positives", () => {
    expect(parseVoiceApprovalCommand("允许一次")).toBe("allow_once");
    expect(parseVoiceApprovalCommand("好的，批准吧")).toBe("allow_once");
    expect(parseVoiceApprovalCommand("allow once")).toBe("allow_once");
    expect(parseVoiceApprovalCommand("本会话允许")).toBe("allow_session");
    expect(parseVoiceApprovalCommand("always allow")).toBe("allow_session");
    expect(parseVoiceApprovalCommand("不要允许")).toBe("deny");
    expect(parseVoiceApprovalCommand("拒绝执行")).toBe("deny");
    expect(parseVoiceApprovalCommand("do not approve")).toBe("deny");
    expect(parseVoiceApprovalCommand("今天天气不错")).toBeNull();
  });

  it("blocks destructive/high-risk commands from hands-free voice approval", () => {
    expect(isHighRiskApprovalRequest("run_command", { command: "rm -rf /tmp/project" })).toBe(true);
    expect(
      isHighRiskApprovalRequest("run_command", { command: "git push origin main --force" }),
    ).toBe(true);
    expect(isHighRiskApprovalRequest("sql_exec", { sql: "DROP TABLE users;" })).toBe(true);
    expect(isHighRiskApprovalRequest("run_command", { command: "pnpm test" })).toBe(false);
  });

  it("appends terminal_data and terminal_exit SSE events into live terminal buffers", () => {
    resetMobileStoreForTest();
    const store = useMobileStore.getState();
    store.handleAgyEvent({ type: "terminal_data", id: "term-1", chunk: "hello " });
    store.handleAgyEvent({ type: "terminal_data", id: "term-1", chunk: "world\n" });
    store.handleAgyEvent({ type: "terminal_exit", id: "term-1", exitCode: 0 });

    const buf = useMobileStore.getState().terminalBuffers["term-1"];
    expect(buf).toContain("hello world\n");
    expect(buf).toContain("exitCode=0");
  });

  it("routes desktop neural TTS presets vs offline device mode and persists voiceTtsVoice", () => {
    resetMobileStoreForTest();
    expect(shouldUseDesktopNeuralVoice("")).toBe(true);
    expect(shouldUseDesktopNeuralVoice("edge:zh-CN-XiaoxiaoNeural")).toBe(true);
    expect(shouldUseDesktopNeuralVoice(SYSTEM_DEFAULT_TTS_VOICE_ID)).toBe(false);

    expect(getMobileVoiceSampleText("edge:zh-CN-liaoning-XiaobeiNeural")).toContain("东北话");
    expect(getMobileVoiceSampleText("edge:zh-HK-HiuMaanNeural")).toContain("廣東話");
    expect(getMobileVoiceSampleText("edge:en-US-AriaNeural")).toContain("AGY Remote");

    useMobileStore.getState().setVoiceTtsVoice("edge:zh-CN-YunxiNeural");
    expect(useMobileStore.getState().voiceTtsVoice).toBe("edge:zh-CN-YunxiNeural");
  });

  it("parses ANSI terminal lines: \\r overwrite, \\x1b[2K / \\x1b[K clear line, SGR styles, and unknown CSI/OSC stripping", () => {
    // 1. \r\n line breaks + standalone \r carriage return overwrite
    const progressLines = parseAnsiTerminalLines(
      "Downloading 12%\rDownloading 100%\r\nabcdef\rxy\n",
    );
    expect(progressLines).toHaveLength(2);
    expect(progressLines[0]?.spans.map((s) => s.text).join("")).toBe("Downloading 100%");
    expect(progressLines[1]?.spans.map((s) => s.text).join("")).toBe("xycdef");

    // 2. \x1b[2K full line erase & \x1b[K cursor-to-end erase
    const erasedLines = parseAnsiTerminalLines(
      "Building modules...\x1b[2K✓ Built in 380ms\nlong stale suffix\rshort\x1b[K",
    );
    expect(erasedLines).toHaveLength(2);
    expect(erasedLines[0]?.spans.map((s) => s.text).join("")).toBe("✓ Built in 380ms");
    expect(erasedLines[1]?.spans.map((s) => s.text).join("")).toBe("short");

    // 3. Standard SGR (1 bold, 2 dim, 30-37/90-97 fg, 39 default fg, 0 reset) + OSC/CSI stripping
    const styledRaw =
      "\x1b]0;MINGW64:/workspace\x07\x1b[?25l\x1b[1;32mPASS\x1b[39m bold-default\x1b[0m \x1b[2;96m(dim-cyan)\x1b[0m\x1b[?2004h\x1b[2J";
    const styledLines = parseAnsiTerminalLines(styledRaw);
    expect(styledLines).toHaveLength(1);
    const spans = styledLines[0]?.spans ?? [];
    expect(spans.map((s) => s.text).join("")).toBe("PASS bold-default (dim-cyan)");

    expect(spans[0]).toMatchObject({ text: "PASS", bold: true });
    expect(spans[0]?.color).toBeTruthy();

    expect(spans[1]).toEqual({ text: " bold-default", bold: true });
    expect(spans[2]).toEqual({ text: " " });

    expect(spans[3]).toMatchObject({ text: "(dim-cyan)", dim: true });
    expect(spans[3]?.color).toBeTruthy();
  });

  it("deduplicates terminal_data SSE events idempotently by seq and resets seq cursor on store reset", () => {
    resetMobileStoreForTest();
    const store = useMobileStore.getState();

    store.handleAgyEvent({ type: "terminal_data", id: "term-seq", chunk: "first\n", seq: 1 });
    // Duplicate & out-of-order stale seq values must be ignored
    store.handleAgyEvent({ type: "terminal_data", id: "term-seq", chunk: "first\n", seq: 1 });
    store.handleAgyEvent({ type: "terminal_data", id: "term-seq", chunk: "stale\n", seq: 0 });
    store.handleAgyEvent({ type: "terminal_data", id: "term-seq", chunk: "second\n", seq: 2 });

    expect(useMobileStore.getState().terminalBuffers["term-seq"]).toBe("first\nsecond\n");
    expect(useMobileStore.getState().terminalSeqs["term-seq"]).toBe(2);

    resetMobileStoreForTest();
    expect(useMobileStore.getState().terminalBuffers).toEqual({});
    expect(useMobileStore.getState().terminalSeqs).toEqual({});
  });

  it("supports incremental getTerminalOutput (delta append vs reset overwrite), session-bound createTerminal, and writeTerminalRaw", async () => {
    resetMobileStoreForTest();
    const requests: NativeFetchRequest[] = [];
    let outputStep = 0;

    const mockBridge: MobileBridge = {
      mode: "native",
      async fetch(req: NativeFetchRequest): Promise<NativeFetchResponse> {
        requests.push(req);
        const url = new URL(req.url);

        if (req.method === "POST" && url.pathname === "/api/rpc") {
          const rpc = JSON.parse(req.body ?? "{}") as { method?: string; args?: unknown[] };
          if (rpc.method === "terminal:create") {
            return {
              status: 200,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                ok: true,
                result: {
                  id: "term-inc",
                  cwd: "/repo/.worktrees/sess-1",
                  shell: "zsh",
                  title: "Worktree Shell",
                  sessionId: "sess-1",
                  running: true,
                  startedAt: 1_700_000_000_000,
                  seq: 0,
                  detectedPorts: [],
                },
              }),
            };
          }
          if (rpc.method === "terminal:writeRaw") {
            return {
              status: 200,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ok: true, result: { ok: true } }),
            };
          }
        }

        if (req.method === "POST" && url.pathname === "/api/terminals") {
          return {
            status: 201,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ok: true,
              terminal: {
                id: "term-inc",
                cwd: "/repo/.worktrees/sess-1",
                shell: "zsh",
                title: "Worktree Shell",
                sessionId: "sess-1",
                running: true,
                startedAt: 1_700_000_000_000,
                seq: 0,
                detectedPorts: [],
              },
            }),
          };
        }

        if (req.method === "GET" && url.pathname === "/api/terminals/term-inc/output") {
          outputStep += 1;
          if (outputStep === 1) {
            return {
              status: 200,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                id: "term-inc",
                output: "booting...\n",
                reset: true,
                seq: 10,
                running: true,
                cwd: "/repo/.worktrees/sess-1",
                detectedPorts: [],
              }),
            };
          }
          if (outputStep === 2) {
            return {
              status: 200,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                id: "term-inc",
                output: "",
                delta: "Local: http://127.0.0.1:5173/\n",
                reset: false,
                seq: 15,
                running: true,
                cwd: "/repo/.worktrees/sess-1",
                detectedPorts: [5173],
              }),
            };
          }
          return {
            status: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              id: "term-inc",
              output: "restarted clean\n",
              reset: true,
              seq: 42,
              running: false,
              exitCode: 0,
              cwd: "/repo/.worktrees/sess-1",
              detectedPorts: [],
            }),
          };
        }

        if (req.method === "POST" && url.pathname === "/api/terminals/term-inc/write") {
          return {
            status: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ok: true }),
          };
        }

        return { status: 404, headers: {}, body: JSON.stringify({ error: "not found" }) };
      },
      async openSse() {
        return { close: async () => {} };
      },
      async notifyApproval() {},
      async haptic() {},
      async scanQrCode() {
        return { content: "" };
      },
      onAppResume() {
        return () => {};
      },
    };

    setMobileBridgeForTest(mockBridge);
    const host = useMobileStore.getState().addOrUpdateHost({
      baseUrl: "http://192.168.1.10:39393",
      token: "tok_test",
      name: "Test Desktop",
    });
    useMobileStore.setState({ activeHostId: host.id });

    // 1. createTerminal forwards { sessionId } via unified /api/rpc
    const created = await useMobileStore.getState().createTerminal({ sessionId: "sess-1" });
    expect(created.sessionId).toBe("sess-1");
    expect(JSON.parse(requests[0]?.body ?? "{}")).toEqual({
      method: "terminal:create",
      args: [{ sessionId: "sess-1" }],
    });

    // 2. First incremental fetch has no local seq -> omits sinceSeq & writes full output
    await useMobileStore.getState().getTerminalOutput("term-inc", { incremental: true });
    expect(requests[1]?.url).toBe("http://192.168.1.10:39393/api/terminals/term-inc/output");
    expect(useMobileStore.getState().terminalBuffers["term-inc"]).toBe("booting...\n");
    expect(useMobileStore.getState().terminalSeqs["term-inc"]).toBe(10);

    // 3. Second incremental fetch sends ?sinceSeq=10 and appends delta when reset === false
    const incRes = await useMobileStore
      .getState()
      .getTerminalOutput("term-inc", { incremental: true });
    expect(requests[2]?.url).toBe(
      "http://192.168.1.10:39393/api/terminals/term-inc/output?sinceSeq=10",
    );
    expect(incRes.detectedPorts).toEqual([5173]);
    expect(useMobileStore.getState().terminalBuffers["term-inc"]).toBe(
      "booting...\nLocal: http://127.0.0.1:5173/\n",
    );
    expect(useMobileStore.getState().terminalSeqs["term-inc"]).toBe(15);

    // Replay of already-covered SSE seq=15 is skipped
    useMobileStore.getState().handleAgyEvent({
      type: "terminal_data",
      id: "term-inc",
      chunk: "Local: http://127.0.0.1:5173/\n",
      seq: 15,
    });
    expect(useMobileStore.getState().terminalBuffers["term-inc"]).toBe(
      "booting...\nLocal: http://127.0.0.1:5173/\n",
    );

    // 4. Third incremental fetch sends ?sinceSeq=15 and overwrites buffer when reset === true
    const resetRes = await useMobileStore
      .getState()
      .getTerminalOutput("term-inc", { incremental: true });
    expect(requests[3]?.url).toBe(
      "http://192.168.1.10:39393/api/terminals/term-inc/output?sinceSeq=15",
    );
    expect(resetRes.exitCode).toBe(0);
    expect(useMobileStore.getState().terminalBuffers["term-inc"]).toBe("restarted clean\n");
    expect(useMobileStore.getState().terminalSeqs["term-inc"]).toBe(42);

    // 5. writeTerminalRaw forwards [id, data] via terminal:writeRaw RPC
    await useMobileStore.getState().writeTerminalRaw("term-inc", "\x1b[A");
    expect(JSON.parse(requests[4]?.body ?? "{}")).toEqual({
      method: "terminal:writeRaw",
      args: ["term-inc", "\x1b[A"],
    });
  });
});
