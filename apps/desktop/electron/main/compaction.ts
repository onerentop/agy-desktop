import type { TranscriptBlock } from "@agy-desktop/shared";

const MAX_SUMMARY_CHARS = 3600;

export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjkCount += 1;
    }
  }
  const nonCjk = text.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 1.4 + nonCjk / 4));
}

export function extractBlockText(block: TranscriptBlock): string {
  const p = block.payload as Record<string, unknown>;
  if (block.kind === "text" || block.kind === "thinking") {
    return typeof p.text === "string" ? p.text : "";
  }
  if (block.kind === "tool_call") {
    const title = typeof p.title === "string" ? p.title : "";
    const out = typeof p.output === "string" ? p.output.slice(0, 400) : "";
    return `${title} ${out}`.trim();
  }
  if (block.kind === "compaction") {
    return typeof p.summary === "string" ? p.summary : "";
  }
  return "";
}

export function buildCompactionSummary(
  blocks: TranscriptBlock[],
  priorCheckpointSummary?: string | null,
): {
  summary: string;
  compactedBlockCount: number;
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
} {
  // Compact only blocks after the most recent compaction divider
  let startIdx = 0;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    if (blocks[i]?.kind === "compaction") {
      startIdx = i + 1;
      break;
    }
  }
  const activeBlocks = blocks.slice(startIdx);
  const rawBeforeChars =
    (priorCheckpointSummary ?? "") + activeBlocks.map((b) => extractBlockText(b)).join("\n");
  const estimatedTokensBefore = estimateTokens(rawBeforeChars);

  const userGoals: string[] = [];
  const assistantNotes: string[] = [];
  const toolActions: string[] = [];

  for (const b of activeBlocks) {
    const p = b.payload as Record<string, unknown>;
    if (b.role === "user" && b.kind === "text") {
      const txt = typeof p.text === "string" ? p.text.trim() : "";
      if (txt) userGoals.push(txt.replace(/\s+/g, " ").slice(0, 220));
    } else if (b.role === "assistant" && b.kind === "text" && !p.isError) {
      const txt = typeof p.text === "string" ? p.text.trim() : "";
      if (txt) assistantNotes.push(txt.replace(/\s+/g, " ").slice(0, 260));
    } else if (b.kind === "tool_call") {
      const title = typeof p.title === "string" ? p.title : "Tool";
      const status = typeof p.status === "string" ? p.status : "done";
      const changed = Array.isArray(p.changedPaths)
        ? (p.changedPaths as string[]).slice(0, 4).join(", ")
        : "";
      toolActions.push(changed ? `${title} (${status}) [${changed}]` : `${title} (${status})`);
    }
  }

  const sections: string[] = [];
  if (priorCheckpointSummary?.trim()) {
    sections.push(`### Prior Summary\n${priorCheckpointSummary.trim().slice(0, 900)}`);
  }
  if (userGoals.length > 0) {
    sections.push(
      `### User Requests\n${userGoals
        .slice(-8)
        .map((g) => `- ${g}`)
        .join("\n")}`,
    );
  }
  if (toolActions.length > 0) {
    sections.push(
      `### Key Tool Actions\n${toolActions
        .slice(-10)
        .map((a) => `- ${a}`)
        .join("\n")}`,
    );
  }
  if (assistantNotes.length > 0) {
    sections.push(
      `### Progress & Decisions\n${assistantNotes
        .slice(-6)
        .map((n) => `- ${n}`)
        .join("\n")}`,
    );
  }

  let summary =
    sections.length > 0 ? sections.join("\n\n") : "Session compacted with no prior text blocks.";
  if (summary.length > MAX_SUMMARY_CHARS) {
    summary = `${summary.slice(0, MAX_SUMMARY_CHARS - 20)}\n... [truncated]`;
  }

  const estimatedTokensAfter = estimateTokens(summary);

  return {
    summary,
    compactedBlockCount: activeBlocks.length,
    estimatedTokensBefore,
    estimatedTokensAfter,
  };
}
