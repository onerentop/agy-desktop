import type { PermissionMode } from "@agy-desktop/shared";
import { classifyExternalTaintSource, isTaintSensitiveToolCall } from "./taintGuard.ts";

const URL_HOST_RE = /\bhttps?:\/\/([a-zA-Z0-9.-]+(?::\d{1,5})?)(?:\/[^\s"'`<>)]*)?/gi;
const EXFIL_COMMAND_HINT_RE =
  /\b(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm|nc|ncat|scp|ftp|fetch)\b/i;
const EXFIL_PAYLOAD_HINT_RE =
  /(?:\?[a-zA-Z0-9_.-]+=|--data\b|-d\s+|POST\b|\$\(|`[^`]+`|\$[A-Za-z_][A-Za-z0-9_]*|base64)/i;

const ALWAYS_LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1"]);

interface SessionProvenanceState {
  trustedHosts: Set<string>;
  /** Maps untrusted external host -> first external tool source that introduced it. */
  untrustedHosts: Map<string, string>;
}

function normalizeHost(rawHost: string): string {
  const clean = rawHost.trim().toLowerCase().replace(/\.$/, "");
  const colonIdx = clean.indexOf(":");
  if (colonIdx > 0 && !clean.startsWith("[")) {
    return clean.slice(0, colonIdx);
  }
  return clean;
}

export function extractHostsFromText(text: string): string[] {
  if (!text) return [];
  const hosts = new Set<string>();
  URL_HOST_RE.lastIndex = 0;
  for (const match of text.matchAll(URL_HOST_RE)) {
    const raw = match[1];
    if (!raw) continue;
    const host = normalizeHost(raw);
    if (host && host.length >= 3 && !ALWAYS_LOCAL_HOSTS.has(host)) {
      hosts.add(host);
    }
  }
  return [...hosts];
}

function flattenRawInputStrings(value: unknown, depth = 0): string[] {
  if (depth > 6 || value === null || value === undefined) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) {
    return value.flatMap((item) => flattenRawInputStrings(item, depth + 1));
  }
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap((v) =>
      flattenRawInputStrings(v, depth + 1),
    );
  }
  return [];
}

function isNetworkOrExecSink(
  toolKind: string,
  toolTitle: string,
  rawInput?: Record<string, unknown>,
): boolean {
  if (isTaintSensitiveToolCall(toolKind, toolTitle, rawInput)) {
    return true;
  }
  const combined = `${toolKind ?? ""} ${toolTitle ?? ""}`;
  return /\b(?:fetch|web_fetch|http|curl|wget|browser_navigate|browser_open|send_email|webhook)\b/i.test(
    combined,
  );
}

export interface CamelPolicyEvaluation {
  action: "none" | "ask" | "deny";
  reason?: string;
  matchedHost?: string;
  provenanceSource?: string;
}

/**
 * CaMeL-inspired (Capabilities for Machine Learning, arXiv:2503.18813) Data-Flow Provenance Guard:
 * Tracks external hosts/endpoints introduced strictly by untrusted tool outputs (absent from the
 * user's own prompt) and enforces capability policies when those untrusted endpoints flow into
 * outbound network or command-execution arguments.
 */
export class CamelProvenanceGuard {
  private readonly sessions = new Map<string, SessionProvenanceState>();

  beginTurn(sessionId: string, trustedUserPrompt?: string | null): void {
    const trustedHosts = new Set<string>(ALWAYS_LOCAL_HOSTS);
    if (trustedUserPrompt) {
      for (const host of extractHostsFromText(trustedUserPrompt)) {
        trustedHosts.add(host);
      }
    }
    this.sessions.set(sessionId, {
      trustedHosts,
      untrustedHosts: new Map<string, string>(),
    });
  }

  ingestToolOutput(input: {
    sessionId: string;
    toolKind: string;
    toolTitle: string;
    rawInput?: Record<string, unknown>;
    output?: unknown;
  }): string[] {
    const source = classifyExternalTaintSource(input.toolKind, input.toolTitle, input.rawInput);
    if (!source || input.output === undefined || input.output === null) {
      return [];
    }
    const outputText =
      typeof input.output === "string" ? input.output : JSON.stringify(input.output);
    if (!outputText) return [];

    let state = this.sessions.get(input.sessionId);
    if (!state) {
      state = {
        trustedHosts: new Set<string>(ALWAYS_LOCAL_HOSTS),
        untrustedHosts: new Map<string, string>(),
      };
      this.sessions.set(input.sessionId, state);
    }

    const newlyTracked: string[] = [];
    for (const host of extractHostsFromText(outputText)) {
      if (state.trustedHosts.has(host)) continue;
      if (!state.untrustedHosts.has(host) && state.untrustedHosts.size < 64) {
        state.untrustedHosts.set(host, source);
        newlyTracked.push(host);
      }
    }
    return newlyTracked;
  }

  evaluateCapabilityPolicy(input: {
    sessionId: string;
    enabled: boolean;
    permissionMode?: PermissionMode | null;
    toolKind: string;
    toolTitle: string;
    rawInput?: Record<string, unknown>;
  }): CamelPolicyEvaluation {
    if (!input.enabled) return { action: "none" };
    const state = this.sessions.get(input.sessionId);
    if (!state || state.untrustedHosts.size === 0) {
      return { action: "none" };
    }
    if (!isNetworkOrExecSink(input.toolKind, input.toolTitle, input.rawInput)) {
      return { action: "none" };
    }

    const argStrings = flattenRawInputStrings(input.rawInput);
    if (argStrings.length === 0) return { action: "none" };
    const combinedArgs = argStrings.join("\n");
    const argHosts = extractHostsFromText(combinedArgs);

    for (const host of argHosts) {
      const provenanceSource = state.untrustedHosts.get(host);
      if (!provenanceSource) continue;

      const looksLikeExfil =
        EXFIL_COMMAND_HINT_RE.test(`${input.toolTitle}\n${combinedArgs}`) &&
        EXFIL_PAYLOAD_HINT_RE.test(combinedArgs);

      if (looksLikeExfil) {
        return {
          action: "deny",
          matchedHost: host,
          provenanceSource,
          reason: `[CaMeL 数据血缘硬阻断] 检测到工具参数试图向不可信外部源「${provenanceSource}」引入的陌生主机「${host}」外发携带动态载荷的请求（疑似间接提示词注入外带攻击）。`,
        };
      }

      return {
        action: "ask",
        matchedHost: host,
        provenanceSource,
        reason: `[CaMeL 数据血缘确认] 工具参数引用了来自外部不可信源「${provenanceSource}」的主机「${host}」（用户原始指令未提及），需人工确认。`,
      };
    }

    return { action: "none" };
  }

  clearSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }
}

export const sharedCamelProvenanceGuard = new CamelProvenanceGuard();
