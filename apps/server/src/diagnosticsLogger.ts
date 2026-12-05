import fs from "node:fs";
import path from "node:path";
import type { CrashDumpInfo, LogChannel as SharedLogChannel } from "@agy-desktop/shared";

export type LogChannel = SharedLogChannel | "issue-trigger" | "review-queue";

const DEFAULT_MAX_LOG_BYTES = 2 * 1024 * 1024; // 2 MB

const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/-]{8,}=*/gi;
const API_KEY_RE =
  /\b(?:AIza[0-9A-Za-z_-]{16,}|sk-[0-9A-Za-z_-]{16,}|gh[pousr]_[0-9A-Za-z]{20,}|AKIA[0-9A-Z]{16})\b/g;
const URL_CREDS_RE = /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/\s:@]+):([^/\s@]+)@/g;
const KV_SECRET_RE =
  /\b(password|passwd|secret|secret_access_key|secretAccessKey|api_key|apiKey|access_token|refresh_token|auth_token|passphrase|token)(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}\]"]+)/gi;

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    lower.includes("password") ||
    lower.includes("passwd") ||
    lower.includes("secret") ||
    lower.includes("apikey") ||
    lower.includes("api_key") ||
    lower.includes("token") ||
    lower.includes("passphrase") ||
    lower === "authorization" ||
    lower === "cookie"
  );
}

/**
 * Recursively redacts sensitive keys and string leaves without mutating serialized JSON syntax.
 */
export function redactStructuredValue(value: unknown): unknown {
  if (typeof value === "string") {
    return redactLogLine(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactStructuredValue(item));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isSensitiveKey(k) ? "[REDACTED]" : redactStructuredValue(v);
    }
    return out;
  }
  return value;
}

/**
 * Scrubs Bearer tokens, API keys, URL passwords, and key=value secrets from log lines.
 */
export function redactLogLine(raw: string): string {
  return raw
    .replace(BEARER_RE, "$1[REDACTED]")
    .replace(API_KEY_RE, "[REDACTED_KEY]")
    .replace(URL_CREDS_RE, "$1:***@")
    .replace(KV_SECRET_RE, "$1$2[REDACTED]");
}

/**
 * Scans one or more directories for `.dmp` crash dump files.
 */
export function scanCrashDumps(dirs: string[]): CrashDumpInfo[] {
  const seen = new Set<string>();
  const out: CrashDumpInfo[] = [];

  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const queue = [dir];
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) continue;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          // Only recurse 1 level deep (e.g. Crashpad/reports)
          if (current === dir) queue.push(full);
          continue;
        }
        if (!entry.name.toLowerCase().endsWith(".dmp")) continue;
        const resolved = path.resolve(full);
        if (seen.has(resolved)) continue;
        seen.add(resolved);
        try {
          const stat = fs.statSync(resolved);
          out.push({
            name: entry.name,
            path: resolved,
            sizeBytes: stat.size,
            modifiedAt: Math.round(stat.mtimeMs),
          });
        } catch {
          // ignore unreadable dump
        }
      }
    }
  }

  return out.sort((a, b) => b.modifiedAt - a.modifiedAt);
}

export class DiagnosticsLogger {
  readonly logsDir: string;
  private readonly maxBytes: number;

  constructor(dataDir: string, options?: { maxBytes?: number }) {
    this.logsDir = path.join(dataDir, "logs");
    this.maxBytes = Math.max(1024, options?.maxBytes ?? DEFAULT_MAX_LOG_BYTES);
    fs.mkdirSync(this.logsDir, { recursive: true });
  }

  private logFile(channel: LogChannel): string {
    return path.join(this.logsDir, `${channel}.log`);
  }

  private rotatedFile(channel: LogChannel): string {
    return path.join(this.logsDir, `${channel}.1.log`);
  }

  log(channel: LogChannel, level: "info" | "warn" | "error", message: string): void {
    const trimmed = message.trim();
    if (!trimmed) return;
    const file = this.logFile(channel);
    const ts = new Date().toISOString();
    const safe = redactLogLine(trimmed).replace(/\r?\n/g, " | ");
    const line = `[${ts}] [${level.toUpperCase()}] ${safe}\n`;

    try {
      fs.mkdirSync(this.logsDir, { recursive: true });
      if (fs.existsSync(file)) {
        const stat = fs.statSync(file);
        if (stat.size + Buffer.byteLength(line, "utf8") > this.maxBytes) {
          const rotated = this.rotatedFile(channel);
          try {
            fs.rmSync(rotated, { force: true });
          } catch {
            // ignore
          }
          fs.renameSync(file, rotated);
        }
      }
      fs.appendFileSync(file, line, "utf8");
    } catch {
      // Never crash app due to disk log failure
    }
  }

  readChannel(channel: LogChannel, maxLines = 400): string {
    const file = this.logFile(channel);
    if (!fs.existsSync(file)) return "";
    try {
      const content = fs.readFileSync(file, "utf8");
      const lines = content.split(/\r?\n/).filter((l) => l.length > 0);
      return lines.slice(-Math.max(1, Math.min(2000, maxLines))).join("\n");
    } catch {
      return "";
    }
  }

  buildRedactedBundle(meta: Record<string, unknown>, crashDirs: string[]): Record<string, unknown> {
    const channels: LogChannel[] = [
      "main",
      "host",
      "acp",
      "scheduler",
      "issue-trigger",
      "review-queue",
    ];
    const logs: Record<string, string> = {};
    for (const ch of channels) {
      logs[ch] = redactLogLine(this.readChannel(ch, 500));
    }
    return redactStructuredValue({
      exportedAt: new Date().toISOString(),
      meta,
      crashDumps: scanCrashDumps(crashDirs),
      logs,
    }) as Record<string, unknown>;
  }
}
