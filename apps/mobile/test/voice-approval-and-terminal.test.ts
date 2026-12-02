import { SYSTEM_DEFAULT_TTS_VOICE_ID } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import {
  getMobileVoiceSampleText,
  isHighRiskApprovalRequest,
  parseVoiceApprovalCommand,
  shouldUseDesktopNeuralVoice,
} from "../src/services/voiceService.ts";
import { resetMobileStoreForTest, useMobileStore } from "../src/stores/mobileStore.ts";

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
    expect(
      isHighRiskApprovalRequest("run_command", { command: "rm -rf /tmp/project" }),
    ).toBe(true);
    expect(
      isHighRiskApprovalRequest("run_command", { command: "git push origin main --force" }),
    ).toBe(true);
    expect(
      isHighRiskApprovalRequest("sql_exec", { sql: "DROP TABLE users;" }),
    ).toBe(true);
    expect(
      isHighRiskApprovalRequest("run_command", { command: "pnpm test" }),
    ).toBe(false);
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
});
