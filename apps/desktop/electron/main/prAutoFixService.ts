import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { PrAutoFixRunRecord, PrAutoFixState, PrAutoFixWatch, PrCheckItem } from "@agy-desktop/shared";
import type { AgentBridge } from "./agentBridge.ts";
import type { RustHostClient } from "./hostClient.ts";

const execFileAsync = promisify(execFile);

/**
 * Parses JSON output from `gh pr checks --json name,state,bucket,link` fault-tolerantly.
 */
export function parseGhPrChecksJson(raw: string): PrCheckItem[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const items: PrCheckItem[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) continue;
    items.push({
      name,
      state: typeof obj.state === "string" ? obj.state : "UNKNOWN",
      bucket: typeof obj.bucket === "string" ? obj.bucket : "pending",
      link: typeof obj.link === "string" ? obj.link : undefined,
    });
  }
  return items;
}

function normalizeRepoPath(p: string): string {
  return path.resolve(p).replace(/\\/g, "/").toLowerCase();
}

/**
 * Evaluates safety guardrails before dispatching an unattended PR AutoFix turn:
 * 1) Watch must be enabled;
 * 2) Circuit breaker must be closed (consecutiveFailures < maxConsecutiveFailures);
 * 3) At least one failing check must exist;
 * 4) No sibling session may currently be running writes in the same repository (`hasActiveSiblingWrites`).
 */
export function evaluateAutoFixGuard(input: {
  watch: PrAutoFixWatch;
  failedChecks: PrCheckItem[];
  activeRunningPaths: string[];
}): {
  allow: boolean;
  reason: "ok" | "disabled" | "circuit_open" | "no_failures" | "sibling_write_active";
} {
  if (!input.watch.enabled) {
    return { allow: false, reason: "disabled" };
  }
  if (
    input.watch.circuitOpen ||
    input.watch.consecutiveFailures >= Math.max(1, input.watch.maxConsecutiveFailures)
  ) {
    return { allow: false, reason: "circuit_open" };
  }
  if (input.failedChecks.length === 0) {
    return { allow: false, reason: "no_failures" };
  }

  const target = normalizeRepoPath(input.watch.repoPath);
  const hasActiveSiblingWrites = input.activeRunningPaths.some((activePath) => {
    const norm = normalizeRepoPath(activePath);
    return norm === target || norm.startsWith(`${target}/`) || target.startsWith(`${norm}/`);
  });
  if (hasActiveSiblingWrites) {
    return { allow: false, reason: "sibling_write_active" };
  }

  return { allow: true, reason: "ok" };
}

export class PrAutoFixService {
  private readonly statePath: string;
  private readonly host: RustHostClient;
  private readonly agent: AgentBridge;
  private readonly getActiveRunningPaths: () => string[];
  private state: PrAutoFixState = { watches: [], recentRuns: [] };
  private timer: ReturnType<typeof setInterval> | null = null;
  private checkingIds = new Set<string>();

  constructor(deps: {
    activeDataDir: string;
    host: RustHostClient;
    agent: AgentBridge;
    getActiveRunningPaths: () => string[];
  }) {
    this.statePath = path.join(deps.activeDataDir, "pr-autofix-state.json");
    this.host = deps.host;
    this.agent = deps.agent;
    this.getActiveRunningPaths = deps.getActiveRunningPaths;
    this.loadState();
  }

  private loadState(): void {
    try {
      if (!fs.existsSync(this.statePath)) return;
      const raw = fs.readFileSync(this.statePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PrAutoFixState>;
      this.state = {
        watches: Array.isArray(parsed.watches) ? parsed.watches : [],
        recentRuns: Array.isArray(parsed.recentRuns) ? parsed.recentRuns.slice(0, 50) : [],
      };
    } catch {
      this.state = { watches: [], recentRuns: [] };
    }
  }

  private saveState(): void {
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
      fs.writeFileSync(this.statePath, JSON.stringify(this.state, null, 2), "utf8");
    } catch {
      // Ignore transient disk write failures
    }
  }

  getState(): PrAutoFixState {
    return {
      watches: [...this.state.watches],
      recentRuns: [...this.state.recentRuns],
    };
  }

  upsertWatch(input: {
    id?: string;
    projectId: string;
    repoPath: string;
    prNumber?: number | null;
    enabled?: boolean;
    intervalSec?: number;
    maxConsecutiveFailures?: number;
  }): PrAutoFixWatch {
    const existing = input.id ? this.state.watches.find((w) => w.id === input.id) : undefined;
    const watch: PrAutoFixWatch = existing
      ? {
          ...existing,
          projectId: input.projectId,
          repoPath: input.repoPath,
          prNumber: input.prNumber !== undefined ? input.prNumber : existing.prNumber,
          enabled: input.enabled ?? existing.enabled,
          intervalSec: Math.max(30, input.intervalSec ?? existing.intervalSec),
          maxConsecutiveFailures: Math.max(
            1,
            input.maxConsecutiveFailures ?? existing.maxConsecutiveFailures,
          ),
        }
      : {
          id: input.id ?? crypto.randomUUID(),
          projectId: input.projectId,
          repoPath: input.repoPath,
          prNumber: input.prNumber ?? null,
          enabled: input.enabled ?? true,
          intervalSec: Math.max(30, input.intervalSec ?? 120),
          maxConsecutiveFailures: Math.max(1, input.maxConsecutiveFailures ?? 3),
          consecutiveFailures: 0,
          circuitOpen: false,
          lastCheckedAt: null,
          lastStatus: "idle",
          lastSummary: null,
          lastSessionId: null,
        };

    if (existing) {
      this.state.watches = this.state.watches.map((w) => (w.id === watch.id ? watch : w));
    } else {
      this.state.watches = [...this.state.watches, watch];
    }
    this.saveState();
    return watch;
  }

  removeWatch(id: string): void {
    this.state.watches = this.state.watches.filter((w) => w.id !== id);
    this.saveState();
  }

  resetCircuit(id: string): PrAutoFixWatch | null {
    const target = this.state.watches.find((w) => w.id === id);
    if (!target) return null;
    const updated: PrAutoFixWatch = {
      ...target,
      consecutiveFailures: 0,
      circuitOpen: false,
      lastStatus: "idle",
      lastSummary: "Circuit reset by user",
    };
    this.state.watches = this.state.watches.map((w) => (w.id === id ? updated : w));
    this.saveState();
    return updated;
  }

  private pushRun(record: PrAutoFixRunRecord): void {
    this.state.recentRuns = [record, ...this.state.recentRuns].slice(0, 50);
  }

  async checkNow(id: string): Promise<PrAutoFixWatch | null> {
    const watch = this.state.watches.find((w) => w.id === id);
    if (!watch) return null;
    if (this.checkingIds.has(id)) return watch;
    this.checkingIds.add(id);

    const now = Date.now();
    try {
      const args = [
        "pr",
        "checks",
        ...(watch.prNumber ? [String(watch.prNumber)] : []),
        "--json",
        "name,state,bucket,link",
      ];
      let stdout = "";
      try {
        const res = await execFileAsync("gh", args, {
          cwd: watch.repoPath,
          timeout: 15_000,
          windowsHide: true,
        });
        stdout = res.stdout ?? "";
      } catch (err) {
        // `gh pr checks` exits non-zero when checks fail while still writing JSON to stdout
        const maybeStdout = (err as { stdout?: string } | null)?.stdout;
        if (typeof maybeStdout === "string" && maybeStdout.trim().startsWith("[")) {
          stdout = maybeStdout;
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          const nextFailures = watch.consecutiveFailures + 1;
          const circuitOpen = nextFailures >= watch.maxConsecutiveFailures;
          const errored: PrAutoFixWatch = {
            ...watch,
            lastCheckedAt: now,
            lastStatus: "error",
            lastSummary: msg.slice(0, 200),
            consecutiveFailures: nextFailures,
            circuitOpen,
          };
          this.state.watches = this.state.watches.map((w) => (w.id === id ? errored : w));
          this.pushRun({
            id: crypto.randomUUID(),
            watchId: id,
            startedAt: now,
            outcome: "error",
            summary: errored.lastSummary ?? "gh pr checks failed",
          });
          this.saveState();
          return errored;
        }
      }

      const checks = parseGhPrChecksJson(stdout);
      const failedChecks = checks.filter(
        (c) => c.bucket === "fail" || c.state.toUpperCase() === "FAILURE",
      );

      if (failedChecks.length === 0) {
        const passing: PrAutoFixWatch = {
          ...watch,
          lastCheckedAt: now,
          lastStatus: "passing",
          lastSummary: `All ${checks.length} checks passing`,
          consecutiveFailures: 0,
          circuitOpen: false,
        };
        this.state.watches = this.state.watches.map((w) => (w.id === id ? passing : w));
        this.pushRun({
          id: crypto.randomUUID(),
          watchId: id,
          startedAt: now,
          outcome: "passing",
          summary: passing.lastSummary ?? "Passing",
        });
        this.saveState();
        return passing;
      }

      const guard = evaluateAutoFixGuard({
        watch,
        failedChecks,
        activeRunningPaths: this.getActiveRunningPaths(),
      });
      if (!guard.allow) {
        const blocked: PrAutoFixWatch = {
          ...watch,
          lastCheckedAt: now,
          lastStatus: "blocked",
          lastSummary: `AutoFix skipped: ${guard.reason}`,
        };
        this.state.watches = this.state.watches.map((w) => (w.id === id ? blocked : w));
        this.pushRun({
          id: crypto.randomUUID(),
          watchId: id,
          startedAt: now,
          outcome: "blocked",
          summary: blocked.lastSummary ?? guard.reason,
        });
        this.saveState();
        return blocked;
      }

      const session = await this.host.call("session.create", {
        projectId: watch.projectId,
        title: `PR AutoFix${watch.prNumber ? ` #${watch.prNumber}` : ""} (${failedChecks[0]?.name ?? "CI"})`,
      });
      const checkLines = failedChecks
        .slice(0, 6)
        .map((c) => `- ${c.name} (${c.state})${c.link ? `: ${c.link}` : ""}`)
        .join("\n");
      const prompt = [
        `[PR AutoFix] The following CI checks failed in ${watch.repoPath}:`,
        checkLines,
        "",
        "Please diagnose the root cause, implement a minimal fix, verify local tests/typecheck pass, and prepare a clean local commit. Do NOT force-push (`git push --force`).",
      ].join("\n");

      await this.agent.sendPrompt({ sessionId: session.id, text: prompt });

      const nextFailures = watch.consecutiveFailures + 1;
      const fixing: PrAutoFixWatch = {
        ...watch,
        lastCheckedAt: now,
        lastStatus: "fixing",
        lastSummary: `Dispatched AutoFix for ${failedChecks.length} failing check(s)`,
        lastSessionId: session.id,
        consecutiveFailures: nextFailures,
        circuitOpen: nextFailures >= watch.maxConsecutiveFailures,
      };
      this.state.watches = this.state.watches.map((w) => (w.id === id ? fixing : w));
      this.pushRun({
        id: crypto.randomUUID(),
        watchId: id,
        startedAt: now,
        outcome: "fixed_dispatched",
        summary: fixing.lastSummary ?? "Dispatched",
        sessionId: session.id,
      });
      this.saveState();
      return fixing;
    } finally {
      this.checkingIds.delete(id);
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const now = Date.now();
      for (const watch of this.state.watches) {
        if (!watch.enabled || watch.circuitOpen) continue;
        const due =
          !watch.lastCheckedAt || now - watch.lastCheckedAt >= watch.intervalSec * 1000;
        if (due) {
          void this.checkNow(watch.id);
        }
      }
    }, 30_000);
    this.timer.unref?.();
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
