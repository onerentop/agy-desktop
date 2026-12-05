import crypto from "node:crypto";
import type http from "node:http";

export const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024;
export const DEFAULT_MAX_MCP_TEXT_CHARS = 12_000;

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type McpToolContentPart =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface McpToolCallResult {
  content: McpToolContentPart[];
  isError?: boolean;
}

/**
 * Compacts oversized MCP text tool outputs using head+tail preservation (70% head + 25% tail)
 * so huge snapshots or command logs do not bloat the LLM context window and degrade TTFT.
 */
export function compactMcpToolText(text: string, maxChars = DEFAULT_MAX_MCP_TEXT_CHARS): string {
  if (maxChars <= 0 || text.length <= maxChars) return text;
  const headLen = Math.max(200, Math.floor(maxChars * 0.7));
  const tailLen = Math.max(120, Math.floor(maxChars * 0.25));
  if (headLen + tailLen >= text.length) return text;
  const omitted = text.length - headLen - tailLen;
  return `${text.slice(0, headLen)}\n\n...[truncated ${omitted} chars to keep context fast]...\n\n${text.slice(-tailLen)}`;
}

export function compactMcpToolResult(result: unknown): unknown {
  if (!result || typeof result !== "object") return result;
  const obj = result as { content?: unknown };
  if (!Array.isArray(obj.content)) return result;
  let changed = false;
  const nextContent = obj.content.map((item) => {
    if (
      item &&
      typeof item === "object" &&
      (item as { type?: unknown }).type === "text" &&
      typeof (item as { text?: unknown }).text === "string"
    ) {
      const original = (item as { text: string }).text;
      const compacted = compactMcpToolText(original);
      if (compacted !== original) {
        changed = true;
        return { ...(item as Record<string, unknown>), text: compacted };
      }
    }
    return item;
  });
  return changed ? { ...(obj as Record<string, unknown>), content: nextContent } : result;
}

export function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  const rawToken = match?.[1]?.trim();
  return rawToken || null;
}

export function safeTokenEquals(providedToken: string, expectedToken: string): boolean {
  const provided = Buffer.from(providedToken, "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

export function readJsonBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_REQUEST_BODY_BYTES) {
        reject(new Error("Request body too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

export function asNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

export function asBoolean(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const MCP_PROTOCOL_VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function validateMcpHttpSecurityHeaders(
  headers: http.IncomingHttpHeaders,
  boundPort: number | null,
): { ok: true; protocolVersion?: string } | { ok: false; status: number; message: string } {
  // MCP Streamable HTTP 2025/2026 spec: MUST validate Origin header and reject untrusted origins
  // with HTTP 403 Forbidden to prevent DNS rebinding and cross-origin browser attacks.
  // Non-browser ACP CLI/Node clients do not send a browser Origin header.
  const originHeader = headers.origin;
  if (typeof originHeader === "string" && originHeader.trim().length > 0) {
    return {
      ok: false,
      status: 403,
      message: "Forbidden: cross-origin browser requests are rejected by local MCP server",
    };
  }

  // Validate Host header against loopback host + bound port (DNS rebinding protection).
  const hostHeader = headers.host;
  if (typeof hostHeader === "string" && hostHeader.trim().length > 0) {
    const rawHost = hostHeader.trim().toLowerCase();
    let hostname = rawHost;
    let portStr = "";
    if (rawHost.startsWith("[")) {
      const endBracket = rawHost.indexOf("]");
      if (endBracket < 0) {
        return { ok: false, status: 403, message: "Forbidden: invalid Host header" };
      }
      hostname = rawHost.slice(0, endBracket + 1);
      const rest = rawHost.slice(endBracket + 1);
      if (rest.length > 0) {
        if (!rest.startsWith(":")) {
          return { ok: false, status: 403, message: "Forbidden: invalid Host header" };
        }
        portStr = rest.slice(1);
        if (!/^\d+$/.test(portStr)) {
          return { ok: false, status: 403, message: "Forbidden: invalid Host port" };
        }
      }
    } else {
      const colonIdx = rawHost.lastIndexOf(":");
      if (colonIdx >= 0) {
        hostname = rawHost.slice(0, colonIdx);
        portStr = rawHost.slice(colonIdx + 1);
        if (!/^\d+$/.test(portStr)) {
          return { ok: false, status: 403, message: "Forbidden: invalid Host port" };
        }
      }
    }
    if (!ALLOWED_LOOPBACK_HOSTS.has(hostname)) {
      return { ok: false, status: 403, message: "Forbidden: invalid Host header" };
    }
    if (portStr) {
      if (!/^\d+$/.test(portStr)) {
        return { ok: false, status: 403, message: "Forbidden: invalid Host port" };
      }
      if (boundPort !== null && Number(portStr) !== boundPort) {
        return { ok: false, status: 403, message: "Forbidden: mismatched Host port" };
      }
    }
  }

  const rawProtocolVersion = headers["mcp-protocol-version"];
  if (typeof rawProtocolVersion === "string" && rawProtocolVersion.trim().length > 0) {
    const trimmed = rawProtocolVersion.trim();
    if (!MCP_PROTOCOL_VERSION_PATTERN.test(trimmed)) {
      return { ok: false, status: 400, message: "Invalid MCP-Protocol-Version header" };
    }
    return { ok: true, protocolVersion: trimmed };
  }

  return { ok: true };
}
