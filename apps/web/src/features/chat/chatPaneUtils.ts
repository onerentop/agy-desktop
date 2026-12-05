import type {
  PendingAskRequest,
  PendingPermissionRequest,
  Session,
  TranscriptBlock,
  Turn,
} from "@agy-desktop/shared";
import type { LiveProcessItem, useAppStore } from "../../stores/appStore.ts";
import { parseDelegatedWakeupMessage } from "./SubagentChatCard.tsx";
import {
  buildProcessEntries,
  mergePersistedAndLiveProcessEntries,
  partitionLiveVisualRenders,
} from "./turnProcessModel.ts";

export type AppStoreState = ReturnType<typeof useAppStore.getState>;

export interface TurnFooterData {
  turn: Turn;
  copyText: string;
}

export const EMPTY_LIVE_TIMELINE: LiveProcessItem[] = [];
export const EMPTY_PERMISSIONS: PendingPermissionRequest[] = [];
export const EMPTY_ASKS: PendingAskRequest[] = [];
export const EMPTY_WORKERS: Session[] = [];
export const EMPTY_BOOKMARKS: string[] = [];

export function formatDuration(startedAt: number, endedAt: number | null): string {
  if (!endedAt || endedAt <= startedAt) return "";
  const ms = endedAt - startedAt;
  if (ms < 1000) return `${ms}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

export function filterUserBlocks(blocks: TranscriptBlock[]): TranscriptBlock[] {
  return blocks.filter((b) => {
    if (b.role !== "user" || b.kind !== "text") return false;
    const p = b.payload as Record<string, unknown>;
    return !(typeof p.text === "string" && parseDelegatedWakeupMessage(p.text));
  });
}

export function buildTurnByIdMap(turns: Turn[]): Map<string, Turn> {
  const map = new Map<string, Turn>();
  for (const turn of turns) map.set(turn.id, turn);
  return map;
}

export function buildUserTextByTurnIdMap(blocks: TranscriptBlock[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const b of blocks) {
    if (
      b.turnId &&
      b.role === "user" &&
      b.kind === "text" &&
      !map.has(b.turnId) &&
      typeof b.payload.text === "string"
    ) {
      map.set(b.turnId, b.payload.text);
    }
  }
  return map;
}

export function buildUserBlockByTurnIdMap(blocks: TranscriptBlock[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const b of blocks) {
    if (b.turnId && b.role === "user" && b.kind === "text" && !map.has(b.turnId)) {
      map.set(b.turnId, b.id);
    }
  }
  return map;
}

// Precompute last assistant block ID per completed turn and full assistant text per turn
export function buildTurnFooterByLastBlockId(
  blocks: TranscriptBlock[],
  turnById: Map<string, Turn>,
): Map<string, TurnFooterData> {
  const lastBlockForTurn = new Map<string, string>();
  const textForTurn = new Map<string, string[]>();
  for (const b of blocks) {
    if (!b.turnId || b.role !== "assistant") continue;
    lastBlockForTurn.set(b.turnId, b.id);
    if (b.kind === "text" && typeof b.payload.text === "string") {
      const list = textForTurn.get(b.turnId) ?? [];
      list.push(b.payload.text);
      textForTurn.set(b.turnId, list);
    }
  }
  const result = new Map<string, TurnFooterData>();
  for (const [turnId, blockId] of lastBlockForTurn.entries()) {
    const turn = turnById.get(turnId);
    if (turn && turn.status !== "running") {
      result.set(blockId, {
        turn,
        copyText: (textForTurn.get(turnId) ?? []).join("\n\n"),
      });
    }
  }
  return result;
}

export function findActiveRunningTurnId(
  turns: Turn[],
  showLiveOutput: boolean,
  isSettling: boolean,
): string | null {
  if (!showLiveOutput) return null;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (turns[i]?.status === "running") return turns[i]?.id ?? null;
  }
  return isSettling ? (turns[turns.length - 1]?.id ?? null) : null;
}

export function computeHasPersistedLiveProcess({
  showLiveOutput,
  isRunning,
  blocks,
  activeRunningTurnId,
  showThinking,
  effectiveWorkspacePath,
}: {
  showLiveOutput: boolean;
  isRunning: boolean;
  blocks: TranscriptBlock[];
  activeRunningTurnId: string | null;
  showThinking: boolean;
  effectiveWorkspacePath: string | null;
}): boolean {
  if (!showLiveOutput || !activeRunningTurnId) return false;
  const mergedRaw = mergePersistedAndLiveProcessEntries(
    blocks,
    activeRunningTurnId,
    EMPTY_LIVE_TIMELINE,
  );
  if (mergedRaw.length === 0) return false;
  const { processEntries, visualRenders } = partitionLiveVisualRenders(mergedRaw);
  if (visualRenders.length > 0) return true;
  if (processEntries.length === 0) return false;
  const built = buildProcessEntries(processEntries, {
    projectPath: effectiveWorkspacePath,
    turnSettled: !isRunning,
    showThinking,
  });
  return built.entries.length > 0;
}
