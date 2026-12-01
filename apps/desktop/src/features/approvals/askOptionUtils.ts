const RECOMMENDED_PREFIX_RE = /^(?:\(recommended\)|\[recommended\]|（推荐）|\(推荐\))\s*/i;
const RECOMMENDED_SUFFIX_RE = /\s*(?:\(recommended\)|\[recommended\]|（推荐）|\(推荐\))$/i;

export interface ParsedAskOptionLabel {
  text: string;
  recommended: boolean;
}

export function parseAskOptionLabel(rawLabel: string): ParsedAskOptionLabel {
  const trimmed = rawLabel.trim();
  if (!trimmed) {
    return { text: "", recommended: false };
  }

  let text = trimmed;
  let recommended = false;

  if (RECOMMENDED_PREFIX_RE.test(text)) {
    recommended = true;
    text = text.replace(RECOMMENDED_PREFIX_RE, "").trim();
  }
  if (RECOMMENDED_SUFFIX_RE.test(text)) {
    recommended = true;
    text = text.replace(RECOMMENDED_SUFFIX_RE, "").trim();
  }

  return {
    text: text || trimmed,
    recommended,
  };
}
