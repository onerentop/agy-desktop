export const ANTIGRAVITY_AUTH_STDOUT_PREFIX =
  "Open the following link to authenticate the ACP server: ";
export const MAX_STDOUT_LINE_BYTES = 16 * 1024 * 1024;
const MAX_AUTH_URL_LENGTH = 16_384;

export interface ParsedAuthorizationUrl {
  authorizationUrl: string;
  redirectUri: string;
  state: string;
}

export function parseAuthorizationUrl(raw: string): ParsedAuthorizationUrl | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_AUTH_URL_LENGTH) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:") return null;
    const redirectUriRaw = url.searchParams.get("redirect_uri") ?? "";
    const state = url.searchParams.get("state") ?? "";
    let redirectUri = "";
    if (redirectUriRaw) {
      const rUrl = new URL(redirectUriRaw);
      if (rUrl.protocol !== "https:") return null;
      redirectUri = `${rUrl.origin}${rUrl.pathname}`;
    }
    return {
      authorizationUrl: url.href,
      redirectUri,
      state,
    };
  } catch {
    return null;
  }
}

export function extractAuthUrlFromText(text: string): ParsedAuthorizationUrl | null {
  const prefixIdx = text.indexOf(ANTIGRAVITY_AUTH_STDOUT_PREFIX);
  if (prefixIdx !== -1) {
    const rest =
      text.slice(prefixIdx + ANTIGRAVITY_AUTH_STDOUT_PREFIX.length).split(/\s+/)[0] ?? "";
    const parsed = parseAuthorizationUrl(rest);
    if (parsed) return parsed;
  }
  const match = /https:\/\/accounts\.google\.com\/[^\s"'<>]+/.exec(text);
  if (match) {
    return parseAuthorizationUrl(match[0]);
  }
  return null;
}

/**
 * Validates the OAuth code or callback URL pasted by the user before writing it to `agy acp --login` stdin.
 * Rejects newlines/whitespace and verifies redirectUri + state match when a full callback URL is provided.
 */
export function validateLoginResponse(
  pending: ParsedAuthorizationUrl | null,
  response: string,
): string | null {
  const value = response.trim();
  if (!value || value.length > MAX_AUTH_URL_LENGTH || /\s/.test(value)) {
    return null;
  }
  // Plain code token
  if (/^[\w./~-]{1,2048}$/.test(value)) {
    return value;
  }
  // Full callback URL
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    if (url.username !== "" || url.password !== "") return null;
    const codes = url.searchParams.getAll("code");
    if (codes.length !== 1 || !codes[0]) return null;
    if (pending?.redirectUri && `${url.origin}${url.pathname}` !== pending.redirectUri) {
      return null;
    }
    if (pending?.state) {
      const states = url.searchParams.getAll("state");
      if (states.length !== 1 || states[0] !== pending.state) return null;
    }
    return value;
  } catch {
    return null;
  }
}

/**
 * Line-based Web TransformStream placed in front of `@agentclientprotocol/sdk`'s `ndJsonStream`.
 * Strips non-JSON `Open the following link...` auth prompts printed to stdout by `agy acp` and
 * enforces a 16 MiB single-line memory guard. When `dropNonJsonLines` is enabled (e.g. for
 * third-party ACP CLIs), non-JSON startup banners/noise lines are also dropped before reaching
 * the JSON-RPC parser.
 */
export function createAntigravityStdoutFilter(options: {
  onAuthorizationUrl?: (parsed: ParsedAuthorizationUrl) => void;
  dropNonJsonLines?: boolean;
}): TransformStream<Uint8Array, Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const prefixBytes = encoder.encode(ANTIGRAVITY_AUTH_STDOUT_PREFIX);

  let pendingChunks: Uint8Array[] = [];
  let pendingBytes = 0;

  const flushLine = (controller: TransformStreamDefaultController<Uint8Array>) => {
    const line = Buffer.concat(pendingChunks, pendingBytes);
    pendingChunks = [];
    pendingBytes = 0;

    const startsWithAuthPrefix =
      line.byteLength >= prefixBytes.byteLength &&
      prefixBytes.every((byte, idx) => line[idx] === byte);

    if (startsWithAuthPrefix) {
      const text = decoder.decode(line).replace(/\r?\n$/, "");
      const parsed = parseAuthorizationUrl(text.slice(ANTIGRAVITY_AUTH_STDOUT_PREFIX.length));
      if (parsed && options.onAuthorizationUrl) {
        options.onAuthorizationUrl(parsed);
      }
      return;
    }

    if (options.dropNonJsonLines) {
      const trimmed = decoder
        .decode(line)
        .replace(/^\uFEFF/, "")
        .trim();
      if (!trimmed || !trimmed.startsWith("{")) {
        return;
      }
    }

    controller.enqueue(line);
  };

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      let offset = 0;
      while (offset < chunk.byteLength) {
        const nl = chunk.indexOf(10, offset);
        const end = nl === -1 ? chunk.byteLength : nl + 1;
        const slice = chunk.subarray(offset, end);
        if (pendingBytes + slice.byteLength > MAX_STDOUT_LINE_BYTES) {
          controller.error(new Error("Antigravity ACP stdout line exceeded 16 MiB limit"));
          return;
        }
        pendingChunks.push(slice);
        pendingBytes += slice.byteLength;
        if (nl !== -1) {
          flushLine(controller);
        }
        offset = end;
      }
    },
    flush(controller) {
      if (pendingBytes > 0) {
        flushLine(controller);
      }
    },
  });
}
