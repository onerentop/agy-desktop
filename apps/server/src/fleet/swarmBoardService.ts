import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  PostSwarmMessageInput,
  SwarmBoardMessage,
  SwarmBoardSnapshot,
  SwarmMessageKind,
} from "@agy-desktop/shared";

const MAX_CONTENT_LENGTH = 4_000;
const MAX_HOP_DEPTH = 3;
const DEFAULT_MAX_ROUNDS = 4;
const MAX_ALLOWED_ROUNDS = 12;
const MAX_MESSAGES_PER_PROJECT = 200;

const ROUND_LIMITED_KINDS = new Set<SwarmMessageKind>(["review", "question", "handoff"]);
const VALID_KINDS = new Set<SwarmMessageKind>([
  "brief",
  "handoff",
  "review",
  "question",
  "decision",
]);

interface PersistedSwarmBoardState {
  version: 1;
  projects: Record<string, SwarmBoardMessage[]>;
}

export interface SwarmBoardServiceOptions {
  persistPath?: string | null;
  onChanged?: (projectKey: string) => void;
}

function resolveProjectKey(projectId?: string | null): string {
  const clean = projectId?.trim();
  return clean ? clean : "global";
}

function normalizeTarget(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "@all";
  return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

function normalizeParticipant(raw: string): string {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}

function makeBidirectionalPairKey(a: string, b: string): string {
  const left = normalizeParticipant(a);
  const right = normalizeParticipant(b);
  return left <= right ? `${left}<->${right}` : `${right}<->${left}`;
}

function atomicWriteJson(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

/**
 * Project-scoped Swarm Message Board with loop/hop-depth guards and atomic persistence.
 */
export class SwarmBoardService {
  private readonly persistPath: string | null;
  private readonly onChanged?: (projectKey: string) => void;
  private readonly messagesByProject = new Map<string, SwarmBoardMessage[]>();
  private readonly updatedAtByProject = new Map<string, number>();

  constructor(options?: SwarmBoardServiceOptions) {
    this.persistPath = options?.persistPath ?? null;
    this.onChanged = options?.onChanged;
    this.loadFromDisk();
  }

  list(projectId?: string | null): SwarmBoardSnapshot {
    const projectKey = resolveProjectKey(projectId);
    const messages = this.messagesByProject.get(projectKey) ?? [];
    const last = messages[messages.length - 1];
    const updatedAt = this.updatedAtByProject.get(projectKey) ?? last?.createdAt ?? 0;
    return {
      projectKey,
      messages: messages.map((m) => ({ ...m })),
      updatedAt,
    };
  }

  post(input: PostSwarmMessageInput): {
    ok: boolean;
    message?: SwarmBoardMessage;
    error?: string;
  } {
    const rawContent = typeof input.content === "string" ? input.content.trim() : "";
    if (!rawContent) {
      return { ok: false, error: "消息内容不能为空" };
    }
    const content =
      rawContent.length > MAX_CONTENT_LENGTH ? rawContent.slice(0, MAX_CONTENT_LENGTH) : rawContent;

    const kind: SwarmMessageKind = VALID_KINDS.has(input.kind) ? input.kind : "brief";
    const rawHopDepth =
      typeof input.hopDepth === "number" && Number.isFinite(input.hopDepth)
        ? Math.max(0, Math.floor(input.hopDepth))
        : 0;
    if (rawHopDepth > MAX_HOP_DEPTH) {
      return {
        ok: false,
        error: `超过最大跨对话交接跳数（${MAX_HOP_DEPTH} 跳）`,
      };
    }

    const maxRounds =
      typeof input.maxRounds === "number" && Number.isFinite(input.maxRounds)
        ? Math.min(MAX_ALLOWED_ROUNDS, Math.max(1, Math.floor(input.maxRounds)))
        : DEFAULT_MAX_ROUNDS;

    const projectKey = resolveProjectKey(input.projectId);
    const fromSessionId = input.fromSessionId.trim() || "unknown";
    const fromRole = input.fromRole.trim() || "agent";
    const toTarget = normalizeTarget(input.toTarget ?? "");

    const existing = this.messagesByProject.get(projectKey) ?? [];
    let round = 1;
    if (ROUND_LIMITED_KINDS.has(kind)) {
      const pairKey = makeBidirectionalPairKey(fromRole, toTarget);
      let pairCount = 0;
      let maxObservedRound = 0;
      for (const msg of existing) {
        if (!ROUND_LIMITED_KINDS.has(msg.kind)) continue;
        if (makeBidirectionalPairKey(msg.fromRole, msg.toTarget) === pairKey) {
          pairCount += 1;
          if (msg.round > maxObservedRound) {
            maxObservedRound = msg.round;
          }
        }
      }
      round = Math.max(pairCount, maxObservedRound) + 1;
      if (round > maxRounds) {
        return {
          ok: false,
          error: `参与者 ${fromRole} 与 ${toTarget} 的 ${kind} 轮次已达上限（${maxRounds} 轮），请收敛为 decision 或交由人工处理`,
        };
      }
    }

    const now = Date.now();
    const message: SwarmBoardMessage = {
      id: `swm_${crypto.randomUUID().slice(0, 12)}`,
      projectKey,
      fromSessionId,
      fromRole,
      toTarget,
      kind,
      content,
      round,
      maxRounds,
      hopDepth: rawHopDepth,
      createdAt: now,
    };

    const next = [...existing, message];
    const trimmed =
      next.length > MAX_MESSAGES_PER_PROJECT
        ? next.slice(next.length - MAX_MESSAGES_PER_PROJECT)
        : next;
    this.messagesByProject.set(projectKey, trimmed);
    this.updatedAtByProject.set(projectKey, now);
    this.saveToDisk();
    this.onChanged?.(projectKey);

    return { ok: true, message: { ...message } };
  }

  clear(projectId?: string | null): { ok: boolean; removedCount: number } {
    const projectKey = resolveProjectKey(projectId);
    const existing = this.messagesByProject.get(projectKey) ?? [];
    const removedCount = existing.length;
    this.messagesByProject.delete(projectKey);
    this.updatedAtByProject.set(projectKey, Date.now());
    if (removedCount > 0) {
      this.saveToDisk();
      this.onChanged?.(projectKey);
    }
    return { ok: true, removedCount };
  }

  private loadFromDisk(): void {
    if (!this.persistPath || !fs.existsSync(this.persistPath)) return;
    try {
      const raw = fs.readFileSync(this.persistPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedSwarmBoardState>;
      if (!parsed || typeof parsed !== "object" || !parsed.projects) return;
      for (const [key, list] of Object.entries(parsed.projects)) {
        if (!Array.isArray(list)) continue;
        const valid = list
          .filter(
            (item): item is SwarmBoardMessage =>
              Boolean(item) &&
              typeof item === "object" &&
              typeof item.id === "string" &&
              typeof item.content === "string" &&
              typeof item.createdAt === "number",
          )
          .slice(-MAX_MESSAGES_PER_PROJECT);
        if (valid.length > 0) {
          this.messagesByProject.set(key, valid);
          const last = valid[valid.length - 1];
          if (last) {
            this.updatedAtByProject.set(key, last.createdAt);
          }
        }
      }
    } catch {
      // Ignore corrupt persisted board files and start clean
    }
  }

  private saveToDisk(): void {
    if (!this.persistPath) return;
    const projects: Record<string, SwarmBoardMessage[]> = {};
    for (const [key, list] of this.messagesByProject.entries()) {
      if (list.length > 0) {
        projects[key] = list;
      }
    }
    const payload: PersistedSwarmBoardState = {
      version: 1,
      projects,
    };
    try {
      atomicWriteJson(this.persistPath, payload);
    } catch {
      // Best-effort persistence; do not crash callers on transient FS errors
    }
  }
}
