import {
  type AppConfig,
  type ProjectMemory,
  type ProjectMemoryCategory,
  resolveProjectBankId,
  type SleepTimeDreamResult,
} from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";
import type { TeamCoordinationService } from "../teamCoordinationService.ts";
import type { LongTermMemoryService } from "./longTermMemoryService.ts";

const DEFAULT_IDLE_QUIET_MS = 10 * 60_000;
const HEARTBEAT_INTERVAL_MS = 2 * 60_000;
const VERIFIED_DIGEST_TITLE = "已验收工单经验摘要 (Sleep-Time Digest)";

const STANDARD_PROJECT_MENTAL_MODELS: ReadonlyArray<{
  name: string;
  sourceQuery: string;
  tags: string[];
}> = [
  {
    name: "项目架构与工程红线",
    sourceQuery:
      "Summarize this repository's package architecture, module boundaries, strict TypeScript/Rust conventions, and non-negotiable engineering redlines.",
    tags: ["architecture", "conventions"],
  },
  {
    name: "高频踩坑与修复配方",
    sourceQuery:
      "Distill recurring bugs, root causes, edge cases, and verified fix patterns discovered across recent debugging and review turns.",
    tags: ["pitfalls", "debugging"],
  },
  {
    name: "近期演进与待办脉络",
    sourceQuery:
      "Summarize recently completed milestones, active architectural migrations, and unresolved follow-up work.",
    tags: ["status", "roadmap"],
  },
];

interface ProjectIdleActivity {
  lastTurnAt: number;
  pendingTurns: number;
}

export interface SleepTimeDreamerDeps {
  host: RustHostClient;
  teamCoordination?: TeamCoordinationService;
  longTermMemory?: LongTermMemoryService;
  getAppConfig: () => Promise<AppConfig>;
  hasActiveSessions: () => boolean;
  idleQuietMs?: number;
}

function normalizeTitleKey(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}

export function inferMemoryCategory(title: string, content: string): ProjectMemoryCategory {
  const text = `${title}\n${content}`.toLowerCase();
  if (
    /\b(?:bug|fix|pitfall|regression|error|crash|deadlock|报错|踩坑|修复|死锁|回归)\b/.test(text)
  ) {
    return "pitfall";
  }
  if (/\b(?:arch|schema|contract|boundary|rpc|migration|架构|契约|边界|分层|迁移)\b/.test(text)) {
    return "architecture";
  }
  if (/\b(?:todo|milestone|roadmap|digest|status|进展|待办|验收|里程碑)\b/.test(text)) {
    return "status";
  }
  return "convention";
}

/**
 * Letta Sleep-Time Compute + Graphiti Bi-Temporal Consolidation Service:
 * Runs strictly off the user's synchronous critical path (during idle quiet windows or on explicit
 * "Dream Now" demand) to:
 *   1. Deduplicate identical active project memories and supersede evolved same-topic rules with
 *      bi-temporal validity (`invalidatedAt` + `supersededById`), preserving full history.
 *   2. Distill verified completed team tickets into an up-to-date project digest memory.
 *   3. Auto-seed standard delta Mental Models for Hindsight L2 project banks that have none yet.
 */
export class SleepTimeDreamerService {
  private readonly deps: SleepTimeDreamerDeps;
  private readonly activityByProject = new Map<string, ProjectIdleActivity>();
  private readonly dreamingProjects = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(deps: SleepTimeDreamerDeps) {
    this.deps = deps;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tickIdleCheck().catch(() => {});
    }, HEARTBEAT_INTERVAL_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  recordProjectTurnCompleted(projectId: string | null | undefined, now = Date.now()): void {
    const cleanId = projectId?.trim();
    if (!cleanId) return;
    const prev = this.activityByProject.get(cleanId);
    this.activityByProject.set(cleanId, {
      lastTurnAt: now,
      pendingTurns: (prev?.pendingTurns ?? 0) + 1,
    });
  }

  async tickIdleCheck(now = Date.now()): Promise<SleepTimeDreamResult[]> {
    if (this.deps.hasActiveSessions()) {
      return [];
    }
    const quietMs = this.deps.idleQuietMs ?? DEFAULT_IDLE_QUIET_MS;
    const results: SleepTimeDreamResult[] = [];

    for (const [projectId, state] of this.activityByProject.entries()) {
      if (state.pendingTurns < 2) continue;
      if (now - state.lastTurnAt < quietMs) continue;
      this.activityByProject.delete(projectId);
      try {
        const res = await this.dreamProject(projectId);
        results.push(res);
      } catch {
        // Isolate background sleep-time errors
      }
    }
    return results;
  }

  async dreamProject(projectId: string): Promise<SleepTimeDreamResult> {
    const cleanId = projectId.trim();
    if (!cleanId) {
      throw new Error("projectId is required for Sleep-Time dreaming.");
    }
    if (this.dreamingProjects.has(cleanId)) {
      return {
        projectId: cleanId,
        dreamedAt: Date.now(),
        dedupedCount: 0,
        supersededCount: 0,
        createdCount: 0,
        mentalModelsSeeded: 0,
        summary: "Sleep-Time consolidation is already running for this project.",
      };
    }

    this.dreamingProjects.add(cleanId);
    try {
      let dedupedCount = 0;
      let supersededCount = 0;
      let createdCount = 0;
      let mentalModelsSeeded = 0;

      // 1. Load active (non-invalidated) local memories newest-first
      const activeMemories = await this.deps.host.call("memory.list", {
        projectId: cleanId,
        includeInvalidated: false,
      });

      const groups = new Map<string, ProjectMemory[]>();
      for (const mem of activeMemories) {
        if (mem.invalidatedAt) continue;
        const key = normalizeTitleKey(mem.title);
        if (!key) continue;
        const arr = groups.get(key) ?? [];
        arr.push(mem);
        groups.set(key, arr);
      }

      for (const [, items] of groups.entries()) {
        if (items.length <= 1) continue;
        // Sort newest-first by updatedAt
        const sorted = [...items].sort((a, b) => b.updatedAt - a.updatedAt);
        const newest = sorted[0];
        if (!newest) continue;

        for (let i = 1; i < sorted.length; i += 1) {
          const older = sorted[i];
          if (!older) continue;
          if (older.content.trim() === newest.content.trim()) {
            // Exact duplicate -> delete redundant copy cleanly
            await this.deps.host.call("memory.delete", { id: older.id });
            dedupedCount += 1;
          } else {
            // Evolved rule under same title -> mark older invalidated pointing to newest
            await this.deps.host.call("memory.update", {
              id: older.id,
              enabled: false,
              invalidatedAt: newest.validFrom ?? newest.createdAt ?? Date.now(),
            });
            supersededCount += 1;
          }
        }
      }

      // 2. Distill verified completed tickets from TeamCoordinationService into a rolling bi-temporal digest
      if (this.deps.teamCoordination) {
        const board = this.deps.teamCoordination.getSnapshot(cleanId);
        const completedWithNotes = board.tasks
          .filter((t) => t.status === "completed" && (t.notes.trim() || t.verificationResult))
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 6);

        if (completedWithNotes.length > 0) {
          const digestLines = completedWithNotes.map((t) => {
            const gateBadge =
              t.verificationResult?.status === "passed"
                ? ` [✓ verified: ${t.verificationResult.command}]`
                : "";
            const note = (t.notes.trim() || t.description.trim() || "已完成").replace(/\s+/g, " ");
            return `- ${t.title}${gateBadge}: ${note.slice(0, 180)}`;
          });
          const nextDigestContent = digestLines.join("\n");

          const refreshedActive = await this.deps.host.call("memory.list", {
            projectId: cleanId,
            includeInvalidated: false,
          });
          const existingDigest = refreshedActive.find(
            (m) => !m.invalidatedAt && m.title.trim() === VERIFIED_DIGEST_TITLE,
          );

          if (!existingDigest) {
            await this.deps.host.call("memory.create", {
              projectId: cleanId,
              title: VERIFIED_DIGEST_TITLE,
              content: nextDigestContent,
              enabled: true,
              category: "status",
            });
            createdCount += 1;
          } else if (existingDigest.content.trim() !== nextDigestContent.trim()) {
            await this.deps.host.call("memory.supersede", {
              oldId: existingDigest.id,
              title: VERIFIED_DIGEST_TITLE,
              content: nextDigestContent,
              category: "status",
              enabled: true,
            });
            supersededCount += 1;
          }
        }
      }

      // 3. Auto-seed standard delta Mental Models if Hindsight L2 is enabled and empty
      if (this.deps.longTermMemory) {
        const [cfg, rawProjects] = await Promise.all([
          this.deps.getAppConfig().catch(() => null),
          this.deps.host.call("project.list", { includeArchived: true }).catch(() => []),
        ]);
        const projects = Array.isArray(rawProjects) ? rawProjects : [];
        const project = projects.find((p) => p.id === cleanId);
        const ltmCfg = cfg?.longTermMemory;
        const projectLtmEnabled =
          project &&
          Boolean(ltmCfg?.enabled && ltmCfg.baseUrl.trim()) &&
          (project.longTermMemoryEnabled ?? Boolean(ltmCfg?.defaultProjectMemoryEnabled));

        if (project && ltmCfg && projectLtmEnabled) {
          const bankId = resolveProjectBankId(project, ltmCfg.bankPrefix || "agy");
          const existingModels = await this.deps.longTermMemory
            .listMentalModels({ bankId })
            .catch(() => null);
          if (existingModels && existingModels.items.length === 0) {
            for (const tpl of STANDARD_PROJECT_MENTAL_MODELS) {
              const created = await this.deps.longTermMemory
                .createMentalModel({
                  bankId,
                  name: tpl.name,
                  sourceQuery: tpl.sourceQuery,
                  tags: tpl.tags,
                  trigger: { mode: "delta", refreshAfterConsolidation: true },
                })
                .catch(() => ({ ok: false }));
              if (created.ok) {
                mentalModelsSeeded += 1;
              }
            }
          }
        }
      }

      this.activityByProject.delete(cleanId);
      const dreamedAt = Date.now();
      return {
        projectId: cleanId,
        dreamedAt,
        dedupedCount,
        supersededCount,
        createdCount,
        mentalModelsSeeded,
        summary: `睡眠整理完成：去重 ${dedupedCount} 条，双时序演进替代 ${supersededCount} 条，新沉淀 ${createdCount} 条，初始化心智模型 ${mentalModelsSeeded} 个。`,
      };
    } finally {
      this.dreamingProjects.delete(cleanId);
    }
  }
}
