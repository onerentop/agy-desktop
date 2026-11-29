export const AGY_SESSION_CONTEXT_PREFIX = "agy-context://v1/session/";
export const AGY_CONTEXT_CLIPBOARD_MIME = "application/x-agy-context-ref+json";

export interface ParsedSessionContextRef {
  raw: string;
  sessionId: string;
  blockId?: string;
}

const SESSION_CONTEXT_URI_RE =
  /agy-context:\/\/v1\/session\/([A-Za-z0-9_-]+)(?:\/block\/([A-Za-z0-9_-]+))?/g;
const SESSION_AT_MENTION_RE =
  /(?:^|[\s(（[【])@session:([A-Za-z0-9_-]+)(?=$|[\s),，。！？!?;；\]】])/g;

/**
 * Formats a canonical T3-Code-inspired cross-session context URI:
 *   - Session-level: `agy-context://v1/session/<sessionId>`
 *   - Message-level: `agy-context://v1/session/<sessionId>/block/<blockId>`
 */
export function formatSessionContextUri(sessionId: string, blockId?: string | null): string {
  const cleanSession = sessionId.trim();
  const cleanBlock = blockId?.trim();
  if (!cleanSession) return "";
  return cleanBlock
    ? `${AGY_SESSION_CONTEXT_PREFIX}${cleanSession}/block/${cleanBlock}`
    : `${AGY_SESSION_CONTEXT_PREFIX}${cleanSession}`;
}

/**
 * Extracts all unique cross-session references (`agy-context://v1/session/...` and `@session:<id>`)
 * from arbitrary user text or clipboard content, preserving first-seen order.
 */
export function parseSessionContextRefs(text: string, maxRefs = 5): ParsedSessionContextRef[] {
  if (!text) return [];
  const results: ParsedSessionContextRef[] = [];
  const seen = new Set<string>();

  const pushRef = (raw: string, sessionId: string, blockId?: string) => {
    const sid = sessionId.trim();
    const bid = blockId?.trim() || undefined;
    if (!sid) return;
    const key = bid ? `${sid}#${bid}` : sid;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ raw, sessionId: sid, blockId: bid });
  };

  SESSION_CONTEXT_URI_RE.lastIndex = 0;
  for (
    let m = SESSION_CONTEXT_URI_RE.exec(text);
    m !== null;
    m = SESSION_CONTEXT_URI_RE.exec(text)
  ) {
    const sid = m[1];
    if (sid) pushRef(m[0], sid, m[2]);
    if (results.length >= maxRefs) return results;
  }

  SESSION_AT_MENTION_RE.lastIndex = 0;
  for (let m = SESSION_AT_MENTION_RE.exec(text); m !== null; m = SESSION_AT_MENTION_RE.exec(text)) {
    const sid = m[1];
    if (sid) pushRef(`@session:${sid}`, sid);
    if (results.length >= maxRefs) return results;
  }

  return results;
}

/**
 * Removes standalone cross-session URI / `@session:` reference tokens from display text
 * while leaving user-written prose untouched.
 */
export function stripSessionContextRefTokens(text: string): string {
  if (!text) return "";
  return text
    .replace(/agy-context:\/\/v1\/session\/[A-Za-z0-9_-]+(?:\/block\/[A-Za-z0-9_-]+)?/g, "")
    .replace(/(^|\s)@session:[A-Za-z0-9_-]+(?=\s|$)/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
