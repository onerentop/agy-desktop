import { stripProtocolMarkers } from "./protocolMarkers.ts";

export type DictationStatus = "idle" | "listening" | "transcribing" | "error";

export type LiveVoicePhase = "idle" | "listening" | "thinking" | "speaking" | "muted" | "ended";

export type LiveVoiceEvent =
  | { type: "start" }
  | { type: "speech_final"; text: string }
  | { type: "assistant_reply"; text: string }
  | { type: "tts_done" }
  | { type: "barge_in" }
  | { type: "toggle_mute" }
  | { type: "hangup" };

export interface LiveVoiceState {
  phase: LiveVoicePhase;
  previousPhaseBeforeMute: "listening" | "thinking" | "speaking";
  lastUserTranscript: string;
  lastAssistantReply: string;
}

export function createInitialLiveVoiceState(): LiveVoiceState {
  return {
    phase: "idle",
    previousPhaseBeforeMute: "listening",
    lastUserTranscript: "",
    lastAssistantReply: "",
  };
}

export function transitionLiveVoice(state: LiveVoiceState, event: LiveVoiceEvent): LiveVoiceState {
  switch (event.type) {
    case "start":
      return {
        ...state,
        phase: "listening",
        previousPhaseBeforeMute: "listening",
      };
    case "speech_final": {
      const text = event.text.trim();
      if (!text) return state;
      return {
        ...state,
        phase: "thinking",
        lastUserTranscript: text,
      };
    }
    case "assistant_reply": {
      const text = event.text.trim();
      return {
        ...state,
        phase: text ? "speaking" : "listening",
        lastAssistantReply: text,
      };
    }
    case "tts_done":
      if (state.phase === "speaking") {
        return { ...state, phase: "listening" };
      }
      return state;
    case "barge_in":
      // Immediately interrupt assistant speaking or thinking and resume listening
      if (state.phase === "speaking" || state.phase === "thinking" || state.phase === "muted") {
        return {
          ...state,
          phase: "listening",
          previousPhaseBeforeMute: "listening",
        };
      }
      return state;
    case "toggle_mute":
      if (state.phase === "muted") {
        return { ...state, phase: state.previousPhaseBeforeMute };
      }
      if (state.phase === "listening" || state.phase === "thinking" || state.phase === "speaking") {
        return {
          ...state,
          phase: "muted",
          previousPhaseBeforeMute: state.phase,
        };
      }
      return state;
    case "hangup":
      return {
        ...state,
        phase: "ended",
      };
  }
}

export function insertTextAtCursor(
  currentText: string,
  insertion: string,
  selectionStart: number,
  selectionEnd: number,
): { nextText: string; nextCursor: number } {
  const cleanInsert = insertion.trim();
  if (!cleanInsert) {
    return { nextText: currentText, nextCursor: selectionEnd };
  }
  const start = Math.max(0, Math.min(currentText.length, selectionStart));
  const end = Math.max(start, Math.min(currentText.length, selectionEnd));
  const before = currentText.slice(0, start);
  const after = currentText.slice(end);

  const needsLeadingSpace =
    before.length > 0 && !/\s$/.test(before) && !/[\u4e00-\u9fff]$/.test(before);
  const needsTrailingSpace =
    after.length > 0 && !/^\s/.test(after) && !/^[\u4e00-\u9fff]/.test(after);

  const prefix = needsLeadingSpace ? " " : "";
  const suffix = needsTrailingSpace ? " " : "";
  const nextText = `${before}${prefix}${cleanInsert}${suffix}${after}`;
  const nextCursor = before.length + prefix.length + cleanInsert.length;
  return { nextText, nextCursor };
}

export function stripMarkdownForSpeech(markdown: string): string {
  return stripProtocolMarkers(markdown)
    .replace(/```[\s\S]*?```/g, " [code block] ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
