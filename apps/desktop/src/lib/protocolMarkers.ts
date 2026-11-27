/**
 * Strips internal Antigravity / agent loop HTML comment control markers
 * (such as `<!-- GOAL_COMPLETE -->`) from assistant prose outside fenced
 * code blocks and inline code spans.
 */
const PROTOCOL_MARKER_RE =
  /[ \t]*<!--\s*(?:GOAL_COMPLETE|GOAL_DONE|GOAL_BLOCKED|GOAL_FAILED|STEP_COMPLETE|TASK_COMPLETE)(?:\s*:[\s\S]*?)?\s*-->[ \t]*/gi;

const CODE_SEGMENT_RE = /(```[\s\S]*?```|`[^`\n]+`)/g;

export function stripProtocolMarkers(text: string): string {
  if (!text?.includes("<!--")) return text;
  const parts = text.split(CODE_SEGMENT_RE);
  let changed = false;
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i];
    if (!seg?.includes("<!--")) continue;
    const cleaned = seg.replace(PROTOCOL_MARKER_RE, "");
    if (cleaned !== seg) {
      parts[i] = cleaned;
      changed = true;
    }
  }
  if (!changed) return text;
  return parts
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}
