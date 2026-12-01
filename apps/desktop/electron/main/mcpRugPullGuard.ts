import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  McpServerSecurityStatus,
  McpToolDriftReport,
  McpToolSignature,
} from "@agy-desktop/shared";

export interface McpToolSchemaLike {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

interface StoredServerEntry {
  baselineUpdatedAt: number;
  lastCheckedAt: number;
  baseline: Record<string, McpToolSignature>;
  pending?: Record<string, McpToolSignature> | null;
  drift?: McpToolDriftReport | null;
}

/**
 * Recursively sorts object keys so equivalent JSON schemas produce identical canonical strings.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const pairs: string[] = [];
  for (const key of keys) {
    const v = obj[key];
    if (v === undefined) continue;
    pairs.push(`${JSON.stringify(key)}:${canonicalizeJson(v)}`);
  }
  return `{${pairs.join(",")}}`;
}

/**
 * Computes a deterministic SHA-256 hex digest for an MCP tool's name, description, and inputSchema.
 */
export function computeMcpToolDigest(tool: McpToolSchemaLike): string {
  const canonical = canonicalizeJson({
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema ?? null,
  });
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}

function computeSnapshotHash(snapshot: Record<string, McpToolSignature>): string {
  const canonical = canonicalizeJson(snapshot);
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex").slice(0, 16);
}

/**
 * Compares a baseline tool snapshot against the current snapshot and reports added/removed/modified tools.
 */
export function diffMcpToolSnapshots(
  baseline: Record<string, McpToolSignature>,
  current: Record<string, McpToolSignature>,
): McpToolDriftReport {
  const added: string[] = [];
  const removed: string[] = [];
  const modified: string[] = [];

  for (const name of Object.keys(current).sort()) {
    const cur = Object.hasOwn(current, name) ? current[name] : undefined;
    const base = Object.hasOwn(baseline, name) ? baseline[name] : undefined;
    if (!base) {
      added.push(name);
    } else if (cur && cur.digest !== base.digest) {
      modified.push(name);
    }
  }
  for (const name of Object.keys(baseline).sort()) {
    if (!Object.hasOwn(current, name)) {
      removed.push(name);
    }
  }

  return {
    hasDrift: added.length > 0 || removed.length > 0 || modified.length > 0,
    added,
    removed,
    modified,
    baselineHash: computeSnapshotHash(baseline),
    currentHash: computeSnapshotHash(current),
  };
}

function buildSnapshot(tools: McpToolSchemaLike[]): Record<string, McpToolSignature> {
  const map = Object.create(null) as Record<string, McpToolSignature>;
  for (const tool of tools) {
    const name = tool.name?.trim();
    if (!name) continue;
    map[name] = {
      name,
      description: (tool.description ?? "").slice(0, 240),
      digest: computeMcpToolDigest(tool),
    };
  }
  return map;
}

/**
 * Persists trusted MCP tool schema digests per server and blocks silent Rug-Pull mutations
 * until the user explicitly confirms the new baseline.
 */
export class McpRugPullGuard {
  private readonly storePath: string;
  private entries: Record<string, StoredServerEntry> = Object.create(null) as Record<
    string,
    StoredServerEntry
  >;

  constructor(activeDataDir: string) {
    this.storePath = path.join(activeDataDir, "mcp-tool-digests.json");
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = fs.readFileSync(this.storePath, "utf8");
      const parsed = JSON.parse(raw) as Record<string, StoredServerEntry>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const next = Object.create(null) as Record<string, StoredServerEntry>;
        for (const key of Object.keys(parsed)) {
          const entry = parsed[key];
          if (entry && typeof entry === "object") {
            next[key] = entry;
          }
        }
        this.entries = next;
      }
    } catch {
      this.entries = Object.create(null) as Record<string, StoredServerEntry>;
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmpPath = `${this.storePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.entries, null, 2), "utf8");
      fs.renameSync(tmpPath, this.storePath);
    } catch {
      // Ignore transient disk write failures
    }
  }

  private toStatus(serverId: string, entry: StoredServerEntry): McpServerSecurityStatus {
    return {
      serverId,
      baselineCount: Object.keys(entry.baseline).length,
      baselineUpdatedAt: entry.baselineUpdatedAt,
      lastCheckedAt: entry.lastCheckedAt,
      drift: entry.drift ?? null,
      pendingToolsCount: entry.pending ? Object.keys(entry.pending).length : undefined,
    };
  }

  getAllStatus(): Record<string, McpServerSecurityStatus> {
    const out: Record<string, McpServerSecurityStatus> = {};
    for (const [id, entry] of Object.entries(this.entries)) {
      out[id] = this.toStatus(id, entry);
    }
    return out;
  }

  getServerStatus(serverId: string): McpServerSecurityStatus | null {
    const entry = Object.hasOwn(this.entries, serverId) ? this.entries[serverId] : undefined;
    return entry ? this.toStatus(serverId, entry) : null;
  }

  inspectAndRecord(
    serverId: string,
    tools: McpToolSchemaLike[],
    nowMs = Date.now(),
  ): McpServerSecurityStatus {
    const current = buildSnapshot(tools);
    const existing = Object.hasOwn(this.entries, serverId) ? this.entries[serverId] : undefined;
    if (!existing) {
      const created: StoredServerEntry = {
        baselineUpdatedAt: nowMs,
        lastCheckedAt: nowMs,
        baseline: current,
        pending: null,
        drift: null,
      };
      this.entries[serverId] = created;
      this.save();
      return this.toStatus(serverId, created);
    }

    const drift = diffMcpToolSnapshots(existing.baseline, current);
    if (drift.hasDrift) {
      // Never auto-overwrite the trusted baseline on drift
      existing.lastCheckedAt = nowMs;
      existing.pending = current;
      existing.drift = drift;
    } else {
      existing.lastCheckedAt = nowMs;
      existing.pending = null;
      existing.drift = null;
    }
    this.save();
    return this.toStatus(serverId, existing);
  }

  trustLatest(serverId: string, nowMs = Date.now()): McpServerSecurityStatus | null {
    const existing = Object.hasOwn(this.entries, serverId) ? this.entries[serverId] : undefined;
    if (!existing) return null;
    if (existing.pending) {
      existing.baseline = existing.pending;
      existing.baselineUpdatedAt = nowMs;
      existing.pending = null;
    }
    existing.drift = null;
    existing.lastCheckedAt = nowMs;
    this.save();
    return this.toStatus(serverId, existing);
  }

  clearServer(serverId: string): void {
    if (Object.hasOwn(this.entries, serverId)) {
      delete this.entries[serverId];
      this.save();
    }
  }
}
