import crypto from "node:crypto";
import {
  DEFAULT_SECURITY_PRIVACY_CONFIG,
  type OutboundRedactionMatch,
  type OutboundRedactionTestResult,
  type SecurityPrivacyConfig,
} from "@agy-desktop/shared";

interface BuiltinSecretPattern {
  kind: string;
  prefix: string;
  regex: RegExp;
}

const BUILTIN_SECRET_PATTERNS: readonly BuiltinSecretPattern[] = [
  {
    kind: "pem_private_key",
    prefix: "PEM",
    regex:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]{16,8192}?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  },
  {
    kind: "anthropic_api_key",
    prefix: "sk-ant-",
    regex: /\bsk-ant-[a-zA-Z0-9_-]{16,200}\b/g,
  },
  {
    kind: "openai_api_key",
    prefix: "sk-",
    regex: /\bsk-(?:proj-|svcacct-|live-|test-)?[a-zA-Z0-9_-]{20,200}\b/g,
  },
  {
    kind: "github_token",
    prefix: "ghp_",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[a-zA-Z0-9]{20,200}\b/g,
  },
  {
    kind: "github_pat",
    prefix: "github_pat_",
    regex: /\bgithub_pat_[a-zA-Z0-9_]{24,200}\b/g,
  },
  {
    kind: "slack_token",
    prefix: "xoxb-",
    regex: /\bxox[baprs]-[a-zA-Z0-9-]{16,200}\b/g,
  },
  {
    kind: "aws_access_key",
    prefix: "AKIA",
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    kind: "google_api_key",
    prefix: "AIza",
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    kind: "jwt_token",
    prefix: "eyJ",
    regex: /\beyJ[a-zA-Z0-9_-]{10,}\.eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\b/g,
  },
  {
    kind: "db_connection_password",
    prefix: "db:",
    regex:
      /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s/@]+:([^@\s/]{6,128})@/gi,
  },
];

const LOCAL_MODEL_INDICATORS = ["ollama", "lmstudio", "llama.cpp", "localhost", "127.0.0.1", "::1"];

export function isLocalModelTarget(modelOrEndpoint?: string | null): boolean {
  const normalized = (modelOrEndpoint ?? "").trim().toLowerCase();
  if (!normalized) return false;
  return LOCAL_MODEL_INDICATORS.some((marker) => normalized.includes(marker));
}

export function buildSecretPreview(secret: string): string {
  const clean = secret.trim();
  if (clean.length <= 8) return `${clean.slice(0, 2)}***`;
  return `${clean.slice(0, 4)}…${clean.slice(-2)}`;
}

/**
 * Builds a deterministic format-preserving synthetic token that preserves prefix, total length,
 * and character classes so downstream validators accept it while the real secret never leaves disk.
 */
export function buildFormatPreservingFakeKey(secret: string, prefixHint: string): string {
  const digest = crypto.createHash("sha256").update(secret, "utf8").digest("hex");
  const safePrefix =
    prefixHint && prefixHint !== "PEM" && prefixHint !== "db:" && secret.startsWith(prefixHint)
      ? prefixHint
      : "";
  const body = secret.slice(safePrefix.length);
  const chars: string[] = [];
  let cursor = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body.charAt(i);
    const hexByte =
      Number.parseInt(
        digest.slice((cursor * 2) % digest.length, ((cursor * 2) % digest.length) + 2),
        16,
      ) || 7;
    cursor += 1;
    if (ch >= "A" && ch <= "Z") {
      chars.push(String.fromCharCode(65 + (hexByte % 26)));
    } else if (ch >= "a" && ch <= "z") {
      chars.push(String.fromCharCode(97 + (hexByte % 26)));
    } else if (ch >= "0" && ch <= "9") {
      chars.push(String.fromCharCode(48 + (hexByte % 10)));
    } else {
      chars.push(ch);
    }
  }
  const candidate = `${safePrefix}${chars.join("")}`;
  if (candidate === secret) {
    return `${safePrefix}FAKE${chars.slice(4).join("")}`;
  }
  return candidate;
}

export interface CustomSecretEntry {
  id: string;
  label: string;
  value: string;
}

export interface OutboundRedactionContext {
  sessionId?: string | null;
  modelOrEndpoint?: string | null;
  config?: Partial<SecurityPrivacyConfig> | null;
  customSecrets?: CustomSecretEntry[];
}

/**
 * Transparent outbound secret redaction and local rehydration engine.
 * Keeps a bounded per-session mapping (`placeholder -> originalSecret`) in memory only so
 * secrets are redacted before leaving the machine and can be transparently restored on return.
 */
export class OutboundSecretGuard {
  private readonly sessionPlaceholderMaps = new Map<string, Map<string, string>>();
  private readonly sessionSecretToPlaceholder = new Map<string, Map<string, string>>();

  private getSessionMaps(sessionId: string): {
    placeholderToSecret: Map<string, string>;
    secretToPlaceholder: Map<string, string>;
  } {
    let p2s = this.sessionPlaceholderMaps.get(sessionId);
    let s2p = this.sessionSecretToPlaceholder.get(sessionId);
    if (!p2s || !s2p) {
      p2s = new Map();
      s2p = new Map();
      this.sessionPlaceholderMaps.set(sessionId, p2s);
      this.sessionSecretToPlaceholder.set(sessionId, s2p);
    }
    return { placeholderToSecret: p2s, secretToPlaceholder: s2p };
  }

  clearSession(sessionId: string): void {
    this.sessionPlaceholderMaps.delete(sessionId);
    this.sessionSecretToPlaceholder.delete(sessionId);
  }

  hasSessionMappings(sessionId: string): boolean {
    const map = this.sessionPlaceholderMaps.get(sessionId);
    return Boolean(map && map.size > 0);
  }

  processOutboundText(
    text: string,
    ctx: OutboundRedactionContext = {},
  ): OutboundRedactionTestResult {
    const cfg: SecurityPrivacyConfig = {
      ...DEFAULT_SECURITY_PRIVACY_CONFIG,
      ...(ctx.config ?? {}),
    };

    if (!text || !cfg.outboundRedactionEnabled) {
      return {
        action: cfg.outboundRedactionAction,
        redactedText: text,
        rehydratedText: text,
        blocked: false,
        matches: [],
      };
    }

    if (cfg.outboundSkipLocalModels && isLocalModelTarget(ctx.modelOrEndpoint)) {
      return {
        action: cfg.outboundRedactionAction,
        redactedText: text,
        rehydratedText: text,
        blocked: false,
        matches: [],
      };
    }

    const allowlist = new Set(
      (cfg.outboundAllowlist ?? []).map((item) => item.trim()).filter(Boolean),
    );
    const localPlaceholderMap = new Map<string, string>();
    const localSecretMap = new Map<string, string>();
    const sessionMaps = ctx.sessionId ? this.getSessionMaps(ctx.sessionId) : null;

    const matches: OutboundRedactionMatch[] = [];
    const seenSecrets = new Set<string>();
    let output = text;

    const allocatePlaceholder = (secret: string, kind: string, prefixHint: string): string => {
      const existing = sessionMaps?.secretToPlaceholder.get(secret) ?? localSecretMap.get(secret);
      if (existing) {
        localPlaceholderMap.set(existing, secret);
        localSecretMap.set(secret, existing);
        return existing;
      }
      const tokenId = crypto
        .createHash("sha256")
        .update(`${kind}:${secret}`)
        .digest("hex")
        .slice(0, 8);
      const placeholder =
        cfg.outboundUseFormatPreservingFakeKey && kind !== "pem_private_key"
          ? buildFormatPreservingFakeKey(secret, prefixHint)
          : `[AGY_REDACTED_${kind.toUpperCase()}_${tokenId}]`;

      localPlaceholderMap.set(placeholder, secret);
      localSecretMap.set(secret, placeholder);
      if (sessionMaps && sessionMaps.placeholderToSecret.size < 256) {
        sessionMaps.placeholderToSecret.set(placeholder, secret);
        sessionMaps.secretToPlaceholder.set(secret, placeholder);
      }
      return placeholder;
    };

    const recordAndReplace = (secret: string, kind: string, prefixHint: string): string => {
      if (!secret || allowlist.has(secret)) return secret;
      const placeholder = allocatePlaceholder(secret, kind, prefixHint);
      if (!seenSecrets.has(secret)) {
        seenSecrets.add(secret);
        matches.push({
          kind,
          placeholder,
          preview: buildSecretPreview(secret),
          length: secret.length,
        });
      }
      return cfg.outboundRedactionAction === "redact" ? placeholder : secret;
    };

    // 1. User-registered custom secrets (longest-first to avoid partial overlaps)
    const customSorted = [...(ctx.customSecrets ?? [])]
      .filter((entry) => entry.value && entry.value.length >= 8 && !allowlist.has(entry.value))
      .sort((a, b) => b.value.length - a.value.length);

    for (const custom of customSorted) {
      if (!output.includes(custom.value)) continue;
      const replacement = recordAndReplace(custom.value, `custom_${custom.label}`, "");
      if (replacement !== custom.value) {
        output = output.split(custom.value).join(replacement);
      }
    }

    // 2. Built-in high-confidence secret patterns
    for (const pattern of BUILTIN_SECRET_PATTERNS) {
      pattern.regex.lastIndex = 0;
      if (pattern.kind === "db_connection_password") {
        output = output.replace(pattern.regex, (fullMatch, pwd: string) => {
          if (!pwd || allowlist.has(pwd)) return fullMatch;
          const replacedPwd = recordAndReplace(pwd, pattern.kind, pattern.prefix);
          return replacedPwd === pwd
            ? fullMatch
            : fullMatch.replace(`:${pwd}@`, `:${replacedPwd}@`);
        });
      } else {
        output = output.replace(pattern.regex, (matched) =>
          recordAndReplace(matched, pattern.kind, pattern.prefix),
        );
      }
    }

    const blocked = cfg.outboundRedactionAction === "block" && matches.length > 0;
    const rehydratedText = this.rehydrateWithMap(output, localPlaceholderMap);

    return {
      action: cfg.outboundRedactionAction,
      redactedText: blocked ? "" : output,
      rehydratedText: blocked ? text : rehydratedText,
      blocked,
      matches,
    };
  }

  rehydrateForSession(sessionId: string, text: string): string {
    if (!text) return text;
    const map = this.sessionPlaceholderMaps.get(sessionId);
    if (!map || map.size === 0) return text;
    return this.rehydrateWithMap(text, map);
  }

  private rehydrateWithMap(text: string, map: Map<string, string>): string {
    let result = text;
    for (const [placeholder, secret] of map.entries()) {
      if (result.includes(placeholder)) {
        result = result.split(placeholder).join(secret);
      }
    }
    return result;
  }
}

export const sharedOutboundSecretGuard = new OutboundSecretGuard();

export const CUSTOM_SECRET_KEY_PREFIX = "security.customSecret.";
