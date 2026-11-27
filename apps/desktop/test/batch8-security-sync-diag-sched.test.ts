import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildAgyEnv } from "@agy-desktop/antigravity-acp";
import type { ScheduledRun, ScheduledTask } from "@agy-desktop/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeStorageInfo,
  DATA_DIR_POINTER_FILE,
  readEffectiveDataDir,
  relocateDataDir,
  resetDataDirToDefault,
  validateRelocationTarget,
} from "../electron/main/dataRelocation.ts";
import {
  DiagnosticsLogger,
  redactLogLine,
  scanCrashDumps,
} from "../electron/main/diagnosticsLogger.ts";
import { checkConcurrencyBudget } from "../electron/main/orchestratorService.ts";
import { buildS3ObjectUrl, buildVaultObjectKey, signS3Request } from "../electron/main/s3SigV4.ts";
import { computeScheduleStats, projectCalendarMonth } from "../src/lib/scheduleCalendar.ts";

const tempDirs: string[] = [];

function mkTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d && fs.existsSync(d)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  }
});

describe("Batch 8 — Network proxy env propagation (B8-NET-1)", () => {
  it("propagates custom proxy env vars and clears proxy env vars in direct mode", () => {
    const prevHttp = process.env.HTTP_PROXY;
    const prevHttps = process.env.HTTPS_PROXY;
    process.env.HTTP_PROXY = "http://host-system:8888";
    process.env.HTTPS_PROXY = "http://host-system:8888";

    try {
      const profile = {
        geminiHome: "/tmp/p",
        acpDir: "/tmp/p/acp",
        tokenPath: "/tmp/p/acp/tok",
      };

      const customEnv = buildAgyEnv({
        profile,
        tempDir: "/tmp/t",
        authMethod: "oauth-personal",
        networkProxy: {
          mode: "custom",
          url: "http://127.0.0.1:7897",
          bypass: "localhost,127.0.0.1",
        },
      });
      expect(customEnv.HTTP_PROXY).toBe("http://127.0.0.1:7897");
      expect(customEnv.HTTPS_PROXY).toBe("http://127.0.0.1:7897");
      expect(customEnv.ALL_PROXY).toBe("http://127.0.0.1:7897");
      expect(customEnv.NO_PROXY).toBe("localhost,127.0.0.1");

      const directEnv = buildAgyEnv({
        profile,
        tempDir: "/tmp/t",
        authMethod: "oauth-personal",
        networkProxy: { mode: "direct", url: "", bypass: "" },
      });
      expect(directEnv.HTTP_PROXY).toBeUndefined();
      expect(directEnv.HTTPS_PROXY).toBeUndefined();
      expect(directEnv.ALL_PROXY).toBeUndefined();
      expect(directEnv.NO_PROXY).toBeUndefined();

      const systemEnv = buildAgyEnv({
        profile,
        tempDir: "/tmp/t",
        authMethod: "oauth-personal",
        networkProxy: { mode: "system", url: "", bypass: "" },
      });
      expect(systemEnv.HTTP_PROXY).toBe("http://host-system:8888");
    } finally {
      if (prevHttp === undefined) delete process.env.HTTP_PROXY;
      else process.env.HTTP_PROXY = prevHttp;
      if (prevHttps === undefined) delete process.env.HTTPS_PROXY;
      else process.env.HTTPS_PROXY = prevHttps;
    }
  });
});

describe("Batch 8 — AWS SigV4 S3 signing & URL builder (B8-SYNC-1)", () => {
  it("produces deterministic AWS4-HMAC-SHA256 signatures and builds path/virtual S3 URLs", () => {
    const fixedDate = new Date("2026-01-15T12:00:00.000Z");
    const h1 = signS3Request({
      method: "PUT",
      url: "https://s3.us-east-1.amazonaws.com/my-bucket/agy-desktop/agy-desktop.agyvault",
      region: "us-east-1",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      body: '{"version":1}',
      contentType: "application/json",
      date: fixedDate,
    });
    const h2 = signS3Request({
      method: "PUT",
      url: "https://s3.us-east-1.amazonaws.com/my-bucket/agy-desktop/agy-desktop.agyvault",
      region: "us-east-1",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      body: '{"version":1}',
      contentType: "application/json",
      date: fixedDate,
    });

    expect(h1.Authorization).toBe(h2.Authorization);
    expect(h1.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20260115\/us-east-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(h1["x-amz-date"]).toBe("20260115T120000Z");

    expect(buildVaultObjectKey("/team/sync/")).toBe("team/sync/agy-desktop.agyvault");
    expect(buildVaultObjectKey("")).toBe("agy-desktop.agyvault");

    expect(
      buildS3ObjectUrl(
        {
          endpoint: "https://r2.example.com",
          region: "auto",
          bucket: "vaults",
          prefix: "agy/",
          accessKeyId: "id",
          forcePathStyle: true,
        },
        "agy/agy-desktop.agyvault",
      ),
    ).toBe("https://r2.example.com/vaults/agy/agy-desktop.agyvault");

    expect(() =>
      buildS3ObjectUrl(
        {
          endpoint: "http://127.0.0.1:9000",
          region: "us-east-1",
          bucket: "vaults",
          prefix: "",
          accessKeyId: "id",
          forcePathStyle: true,
        },
        "agy-desktop.agyvault",
        false,
      ),
    ).toThrow(/https/i);

    expect(
      buildS3ObjectUrl(
        {
          endpoint: "http://127.0.0.1:9000",
          region: "us-east-1",
          bucket: "vaults",
          prefix: "",
          accessKeyId: "id",
          forcePathStyle: true,
        },
        "agy-desktop.agyvault",
        true,
      ),
    ).toBe("http://127.0.0.1:9000/vaults/agy-desktop.agyvault");
  });
});

describe("Batch 8 — Data Directory Safe Relocation (B8-DATA-1)", () => {
  it("rejects identical and nested paths, copies data cleanly, and manages pointer file", () => {
    const root = mkTempDir("agy-reloc-");
    const defaultDir = path.join(root, "default-data");
    const targetDir = path.join(root, "new-data");
    const nestedInside = path.join(defaultDir, "sub-dir");
    fs.mkdirSync(path.join(defaultDir, "data"), { recursive: true });
    fs.mkdirSync(path.join(defaultDir, "plugins", "demo"), { recursive: true });
    fs.writeFileSync(
      path.join(defaultDir, "data", "agy-desktop.sqlite"),
      "SQLITE-MOCK-DATA",
      "utf8",
    );
    fs.writeFileSync(path.join(defaultDir, "plugins", "demo", "manifest.json"), "{}", "utf8");

    // Seed stale -wal/-shm sidecars in targetDir to verify relocateDataDir removes them when source has none
    fs.mkdirSync(path.join(targetDir, "data"), { recursive: true });
    fs.writeFileSync(path.join(targetDir, "data", "agy-desktop.sqlite-wal"), "STALE-WAL", "utf8");
    fs.writeFileSync(path.join(targetDir, "data", "agy-desktop.sqlite-shm"), "STALE-SHM", "utf8");

    expect(() => validateRelocationTarget(defaultDir, defaultDir)).toThrow(/identical/i);
    expect(() => validateRelocationTarget(defaultDir, nestedInside)).toThrow(/nested/i);
    expect(() => validateRelocationTarget(defaultDir, root)).toThrow(/nested/i);

    const migrated = relocateDataDir({
      defaultDataDir: defaultDir,
      currentDataDir: defaultDir,
      targetDir,
    });
    expect(migrated.ok).toBe(true);
    expect(migrated.requiresRestart).toBe(true);
    // Stale target WAL/SHM sidecars must be removed
    expect(fs.existsSync(path.join(targetDir, "data", "agy-desktop.sqlite-wal"))).toBe(false);
    expect(fs.existsSync(path.join(targetDir, "data", "agy-desktop.sqlite-shm"))).toBe(false);
    // Source preserved as backup
    expect(fs.existsSync(path.join(defaultDir, "data", "agy-desktop.sqlite"))).toBe(true);
    // Target copied intact
    expect(fs.readFileSync(path.join(targetDir, "data", "agy-desktop.sqlite"), "utf8")).toBe(
      "SQLITE-MOCK-DATA",
    );
    expect(fs.existsSync(path.join(defaultDir, DATA_DIR_POINTER_FILE))).toBe(true);

    const resolved = readEffectiveDataDir(defaultDir);
    expect(resolved.isRelocated).toBe(true);
    expect(path.resolve(resolved.dataDir)).toBe(path.resolve(migrated.newDataDir));

    const storageInfo = computeStorageInfo(defaultDir, resolved.dataDir);
    expect(storageInfo.isRelocated).toBe(true);
    expect(storageInfo.dbSizeBytes).toBeGreaterThan(0);
    expect(storageInfo.pluginsSizeBytes).toBeGreaterThan(0);

    resetDataDirToDefault(defaultDir);
    expect(readEffectiveDataDir(defaultDir).isRelocated).toBe(false);
  });
});

describe("Batch 8 — Concurrency Budget Enforcement (B8-AUDIT-1)", () => {
  it("blocks worker and background task requests exceeding configured concurrency limits", () => {
    expect(
      checkConcurrencyBudget({
        activeCount: 2,
        requestedCount: 2,
        maxAllowed: 4,
        resourceLabel: "Parallel worker",
      }).ok,
    ).toBe(true);

    const blocked = checkConcurrencyBudget({
      activeCount: 3,
      requestedCount: 2,
      maxAllowed: 4,
      resourceLabel: "Parallel worker",
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error).toMatch(/concurrency budget exceeded/i);
    }

    const bgBlocked = checkConcurrencyBudget({
      activeCount: 2,
      requestedCount: 1,
      maxAllowed: 2,
      resourceLabel: "Background task",
    });
    expect(bgBlocked.ok).toBe(false);
  });
});

describe("Batch 8 — Diagnostics Logger Redaction, Rotation & Crash Dumps (B8-DIAG-1)", () => {
  it("redacts sensitive credentials, rotates oversized channel logs, and scans .dmp crash dumps", () => {
    const base = mkTempDir("agy-diag-");
    const logger = new DiagnosticsLogger(base, { maxBytes: 1024 });

    const scrubbed = redactLogLine(
      "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig AIzaSyA1234567890abcdef123456 http://alice:secret99@proxy:7897 password=topsecret",
    );
    expect(scrubbed).not.toContain("eyJhbGci");
    expect(scrubbed).not.toContain("AIzaSyA1234567890abcdef123456");
    expect(scrubbed).not.toContain("secret99");
    expect(scrubbed).not.toContain("topsecret");

    logger.log("main", "info", "Startup with token=supersecretvalue123");
    expect(logger.readChannel("main")).toContain("[REDACTED]");
    expect(logger.readChannel("main")).not.toContain("supersecretvalue123");

    // Force size rotation (> 1024 bytes)
    for (let i = 0; i < 25; i += 1) {
      logger.log("host", "warn", `line-${i}-${"x".repeat(60)}`);
    }
    expect(fs.existsSync(path.join(base, "logs", "host.1.log"))).toBe(true);
    expect(fs.existsSync(path.join(base, "logs", "host.log"))).toBe(true);

    const crashDir = path.join(base, "crash-dumps");
    fs.mkdirSync(crashDir, { recursive: true });
    fs.writeFileSync(path.join(crashDir, "crash-001.dmp"), Buffer.alloc(128, 1));
    fs.writeFileSync(path.join(crashDir, "ignore.txt"), "not a dump");

    const dumps = scanCrashDumps([crashDir]);
    expect(dumps).toHaveLength(1);
    expect(dumps[0]?.name).toBe("crash-001.dmp");
    expect(dumps[0]?.sizeBytes).toBe(128);

    // Regression: buildRedactedBundle must not corrupt JSON when logs/meta end with `password=abc`
    logger.log("acp", "error", "auth failed password=abc");
    const bundle = logger.buildRedactedBundle(
      {
        secretAccessKey: "plain-secret-key",
        note: "trailing password=xyz",
      },
      [crashDir],
    );
    const meta = bundle.meta as Record<string, unknown>;
    const logs = bundle.logs as Record<string, string>;
    expect(meta.secretAccessKey).toBe("[REDACTED]");
    expect(meta.note).toBe("trailing password=[REDACTED]");
    expect(logs.acp).toContain("password=[REDACTED]");
    expect(logs.acp).not.toContain("abc");
  });
});

describe("Batch 8 — Scheduled Calendar Projection, Project Filter & Run Stats (B8-SCHED-1)", () => {
  const makeTask = (overrides: Partial<ScheduledTask>): ScheduledTask => ({
    id: overrides.id ?? "t1",
    name: overrides.name ?? "Task",
    projectId: overrides.projectId !== undefined ? overrides.projectId : "p1",
    prompt: "Check health",
    scheduleKind: overrides.scheduleKind ?? "daily",
    intervalMinutes: overrides.intervalMinutes ?? null,
    timeOfDay: overrides.timeOfDay ?? "09:30",
    weekdays: overrides.weekdays ?? [],
    cronExpr: overrides.cronExpr ?? null,
    sessionMode: "agent",
    permissionMode: "auto",
    modelId: null,
    thoughtLevel: null,
    sessionStrategy: "new",
    boundSessionId: null,
    enabled: overrides.enabled ?? true,
    nextRunAt: null,
    lastRunAt: null,
    lastStatus: null,
    createdAt: 1000,
    updatedAt: 1000,
  });

  it("projects monthly triggers across daily/weekly/cron/interval, filters by project, and computes stats", () => {
    const tasks: ScheduledTask[] = [
      makeTask({
        id: "t-daily",
        name: "Daily Check",
        projectId: "p1",
        scheduleKind: "daily",
        timeOfDay: "08:00",
      }),
      makeTask({
        id: "t-weekly",
        name: "Monday Standup",
        projectId: "p2",
        scheduleKind: "weekly",
        weekdays: [1],
        timeOfDay: "10:00",
      }),
      makeTask({
        id: "t-cron",
        name: "Mid-month Report",
        projectId: null,
        scheduleKind: "cron",
        cronExpr: "15 14 15 * *",
      }),
      makeTask({
        id: "t-interval",
        name: "Heartbeat",
        projectId: "p1",
        scheduleKind: "interval",
        intervalMinutes: 120,
      }),
    ];

    const jan15 = new Date(2026, 0, 15, 14, 15, 0, 0).getTime();
    const runsByTask: Record<string, ScheduledRun[]> = {
      "t-daily": [
        {
          id: "r1",
          taskId: "t-daily",
          sessionId: "s1",
          triggerKind: "schedule",
          status: "completed",
          errorCode: null,
          errorMessage: null,
          startedAt: jan15,
          endedAt: jan15 + 4000,
        },
        {
          id: "r2",
          taskId: "t-daily",
          sessionId: "s2",
          triggerKind: "manual",
          status: "failed",
          errorCode: "ERR",
          errorMessage: "boom",
          startedAt: jan15 + 10000,
          endedAt: jan15 + 12000,
        },
      ],
      "t-cron": [
        {
          id: "r3",
          taskId: "t-cron",
          sessionId: "s3",
          triggerKind: "schedule",
          status: "completed",
          errorCode: null,
          errorMessage: null,
          startedAt: jan15,
          endedAt: jan15 + 6000,
        },
      ],
    };

    const allCells = projectCalendarMonth(2026, 0, tasks, runsByTask, { projectFilter: "__all__" });
    expect(allCells).toHaveLength(42);
    const cell15 = allCells.find((c) => c.dateKey === "2026-01-15");
    expect(cell15).toBeDefined();
    expect(cell15?.planned.some((p) => p.taskId === "t-cron" && p.timeLabel === "14:15")).toBe(
      true,
    );
    expect(cell15?.planned.some((p) => p.taskId === "t-daily")).toBe(true);
    expect(cell15?.planned.some((p) => p.taskId === "t-interval")).toBe(true);
    expect(cell15?.runs).toHaveLength(3);

    // Filter to temp only (__temp__): only t-cron appears
    const tempCells = projectCalendarMonth(2026, 0, tasks, runsByTask, {
      projectFilter: "__temp__",
    });
    const temp15 = tempCells.find((c) => c.dateKey === "2026-01-15");
    expect(temp15?.planned.map((p) => p.taskId)).toEqual(["t-cron"]);
    expect(temp15?.runs).toHaveLength(1);

    // Stats across all tasks: 2 completed, 1 failed => 67% success, avg duration (4000+2000+6000)/3 = 4000ms
    const stats = computeScheduleStats(tasks, runsByTask, { projectFilter: "__all__" });
    expect(stats.totalRuns).toBe(3);
    expect(stats.completedRuns).toBe(2);
    expect(stats.failedRuns).toBe(1);
    expect(stats.successRatePct).toBe(67);
    expect(stats.avgDurationMs).toBe(4000);

    // Stats filtered by p1: 1 completed, 1 failed => 50%, avg 3000ms
    const p1Stats = computeScheduleStats(tasks, runsByTask, { projectFilter: "p1" });
    expect(p1Stats.totalRuns).toBe(2);
    expect(p1Stats.successRatePct).toBe(50);
    expect(p1Stats.avgDurationMs).toBe(3000);
  });
});
