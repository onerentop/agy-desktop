import type { TranscriptBlock } from "@agy-desktop/shared";
import type { PendingBackendHandoffEntry } from "./types.ts";

export const BACKEND_HANDOFF_DEFAULT_MAX_CHARS = 12_000;
const BACKEND_HANDOFF_MAX_CHARS_PER_MSG = 2_400;
const BACKEND_HANDOFF_INTERNAL_COMMENT_RE =
  /[ \t]*<!--\s*(?:FOLLOW_UPS|GOAL_COMPLETE|GOAL_DONE|GOAL_BLOCKED|GOAL_FAILED|STEP_COMPLETE|TASK_COMPLETE)(?:\s*:[\s\S]*?)?\s*-->[ \t]*/gi;

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function buildBackendHandoffContextBlock(
  blocks: readonly TranscriptBlock[],
  handoff: Pick<PendingBackendHandoffEntry, "fromLabel" | "toLabel">,
  options?: { excludeTurnId?: string | null; maxTotalChars?: number },
): string | null {
  const maxTotalChars = Math.max(
    1_000,
    Math.min(24_000, options?.maxTotalChars ?? BACKEND_HANDOFF_DEFAULT_MAX_CHARS),
  );
  const excludeTurnId = options?.excludeTurnId ?? null;

  const entries: Array<{ role: "user" | "assistant"; text: string }> = [];
  for (const b of blocks) {
    if (excludeTurnId && b.turnId === excludeTurnId) continue;
    if ((b.role !== "user" && b.role !== "assistant") || b.kind !== "text") continue;
    if (typeof b.payload?.text !== "string") continue;
    const cleaned = b.payload.text.replace(BACKEND_HANDOFF_INTERNAL_COMMENT_RE, "").trim();
    if (!cleaned) continue;
    const truncated =
      cleaned.length > BACKEND_HANDOFF_MAX_CHARS_PER_MSG
        ? `${cleaned.slice(0, BACKEND_HANDOFF_MAX_CHARS_PER_MSG)}\n... [truncated ${cleaned.length - BACKEND_HANDOFF_MAX_CHARS_PER_MSG} chars]`
        : cleaned;
    entries.push({ role: b.role, text: truncated });
  }

  if (entries.length === 0) return null;

  const selected = new Set<number>();
  let usedChars = 0;

  const tryAdd = (idx: number): boolean => {
    if (idx < 0 || idx >= entries.length || selected.has(idx)) return false;
    const entry = entries[idx];
    if (!entry) return false;
    const cost = entry.text.length + 24;
    if (selected.size > 0 && usedChars + cost > maxTotalChars) {
      return false;
    }
    selected.add(idx);
    usedChars += cost;
    return true;
  };

  // Anchor the initial user request, then fill newest turns backwards within budget
  const firstUserIdx = entries.findIndex((e) => e.role === "user");
  if (firstUserIdx >= 0) {
    tryAdd(firstUserIdx);
  }
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (!tryAdd(i) && selected.size >= 2 && usedChars >= maxTotalChars * 0.9) {
      break;
    }
  }

  const orderedIndices = [...selected].sort((a, b) => a - b);
  const omittedCount = Math.max(0, entries.length - orderedIndices.length);
  const lines: string[] = [
    `You are taking over an active conversation switched from "${handoff.fromLabel}" to "${handoff.toLabel}". Continue seamlessly from the prior turns below without asking the user to repeat themselves.`,
  ];
  if (omittedCount > 0) {
    lines.push(`[... ${omittedCount} earlier message(s) omitted to fit context budget ...]`);
  }
  for (const idx of orderedIndices) {
    const entry = entries[idx];
    if (!entry) continue;
    lines.push(`${entry.role === "user" ? "[User]" : "[Assistant]"}\n${entry.text}`);
  }

  const fromAttr = escapeXmlAttr(handoff.fromLabel);
  const toAttr = escapeXmlAttr(handoff.toLabel);
  return `<backend_handoff_context from="${fromAttr}" to="${toAttr}">\n${lines.join("\n\n")}\n</backend_handoff_context>`;
}

export function extractTrailingBackendHandoff(
  blocks: readonly TranscriptBlock[],
  excludeTurnId?: string | null,
): Pick<
  PendingBackendHandoffEntry,
  "fromBackendId" | "fromLabel" | "toBackendId" | "toLabel"
> | null {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const b = blocks[i];
    if (!b) continue;
    if (excludeTurnId && b.turnId === excludeTurnId) continue;
    if ((b.role === "user" || b.role === "assistant") && b.kind === "text") {
      return null;
    }
    if (
      b.role === "system" &&
      b.kind === "text" &&
      b.payload &&
      typeof b.payload.handoff === "object" &&
      b.payload.handoff
    ) {
      const h = b.payload.handoff as Record<string, unknown>;
      if (
        typeof h.fromBackendId === "string" &&
        typeof h.fromLabel === "string" &&
        typeof h.toBackendId === "string" &&
        typeof h.toLabel === "string"
      ) {
        return {
          fromBackendId: h.fromBackendId,
          fromLabel: h.fromLabel,
          toBackendId: h.toBackendId,
          toLabel: h.toLabel,
        };
      }
    }
  }
  return null;
}
