import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  TokenUsageStats,
  UnifiedUsageByHour,
  UnifiedUsageByModel,
  UnifiedUsageBySource,
  UnifiedUsageDay,
  UnifiedUsageReport,
  UnifiedUsageSource,
} from "@agy-desktop/shared";

const MAX_SCAN_FILE_BYTES = 32 * 1024 * 1024;
const MAX_CLI_SCAN_DEPTH = 4;
const MAX_CACHE_ENTRIES = 500;

export interface ParsedUsageRecord {
  timestampMs: number;
  model: string;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens: number;
}

interface CachedFileEntry {
  mtimeMs: number;
  size: number;
  records: ParsedUsageRecord[];
}

const fileCache = new Map<string, CachedFileEntry>();

function toNonNegInt(val: unknown): number {
  if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) return 0;
  return Math.floor(val);
}

function parseTimestampMs(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

/**
 * Fault-tolerantly extracts token usage metrics from a single JSONL transcript line.
 * Returns null if the line is invalid JSON, lacks a valid timestamp, or has zero tokens.
 */
export function parseTranscriptUsageLine(line: string): ParsedUsageRecord | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;

  const usageObj =
    obj.usage && typeof obj.usage === "object"
      ? (obj.usage as Record<string, unknown>)
      : obj;

  const inputTokens = toNonNegInt(
    usageObj.input_tokens ?? usageObj.inputTokens ?? obj.input_tokens ?? obj.inputTokens,
  );
  const outputTokens = toNonNegInt(
    usageObj.output_tokens ?? usageObj.outputTokens ?? obj.output_tokens ?? obj.outputTokens,
  );
  const thinkingTokens = toNonNegInt(
    usageObj.thinking_tokens ?? usageObj.thinkingTokens ?? obj.thinking_tokens ?? obj.thinkingTokens,
  );
  const cachedReadTokens = toNonNegInt(
    usageObj.cache_read_tokens ??
      usageObj.cachedReadTokens ??
      usageObj.cache_read_input_tokens ??
      obj.cache_read_tokens ??
      obj.cachedReadTokens,
  );

  if (inputTokens === 0 && outputTokens === 0 && thinkingTokens === 0 && cachedReadTokens === 0) {
    return null;
  }

  const timestampMs =
    parseTimestampMs(obj.created_at ?? obj.timestamp ?? obj.createdAt ?? obj.ts) ?? null;
  if (timestampMs === null) {
    return null;
  }

  const rawModel = obj.model ?? obj.modelId ?? usageObj.model;
  const model = typeof rawModel === "string" && rawModel.trim() ? rawModel.trim() : "default";

  return {
    timestampMs,
    model,
    inputTokens,
    outputTokens,
    thinkingTokens,
    cachedReadTokens,
  };
}

function readJsonlRecordsIncremental(filePath: string): ParsedUsageRecord[] | null {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_SCAN_FILE_BYTES) {
    return stat.isFile() && stat.size === 0 ? [] : null;
  }

  const cached = fileCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.records;
  }

  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }

  const records: ParsedUsageRecord[] = [];
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    const rec = parseTranscriptUsageLine(line);
    if (rec) records.push(rec);
  }

  if (fileCache.has(filePath)) {
    fileCache.delete(filePath);
  } else {
    while (fileCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = fileCache.keys().next().value;
      if (oldestKey === undefined) break;
      fileCache.delete(oldestKey);
    }
  }
  fileCache.set(filePath, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    records,
  });
  return records;
}

function collectBrainTranscripts(
  profilesOrRoot: string,
  hasProfilesSubdir: boolean,
): string[] {
  const out: string[] = [];
  try {
    if (!fs.existsSync(profilesOrRoot)) return out;
    if (hasProfilesSubdir) {
      const profilesDir = path.join(profilesOrRoot, "profiles");
      if (!fs.existsSync(profilesDir)) return out;
      for (const pEntry of fs.readdirSync(profilesDir, { withFileTypes: true })) {
        if (!pEntry.isDirectory()) continue;
        const brainDir = path.join(profilesDir, pEntry.name, "antigravity-acp", "brain");
        if (!fs.existsSync(brainDir)) continue;
        for (const cEntry of fs.readdirSync(brainDir, { withFileTypes: true })) {
          if (!cEntry.isDirectory()) continue;
          const candidate = path.join(
            brainDir,
            cEntry.name,
            ".system_generated",
            "logs",
            "transcript.jsonl",
          );
          if (fs.existsSync(candidate)) {
            out.push(candidate);
          }
        }
      }
    } else {
      for (const cEntry of fs.readdirSync(profilesOrRoot, { withFileTypes: true })) {
        if (!cEntry.isDirectory()) continue;
        const candidate = path.join(
          profilesOrRoot,
          cEntry.name,
          ".system_generated",
          "logs",
          "transcript.jsonl",
        );
        if (fs.existsSync(candidate)) {
          out.push(candidate);
        }
      }
    }
  } catch {
    // Ignore permission or transient filesystem errors
  }
  return out;
}

function collectJsonlRecursive(rootDir: string, depth: number, out: string[]): void {
  if (depth > MAX_CLI_SCAN_DEPTH) return;
  try {
    if (!fs.existsSync(rootDir)) return;
    for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
      const fullPath = path.join(rootDir, entry.name);
      if (entry.isDirectory()) {
        collectJsonlRecursive(fullPath, depth + 1, out);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".jsonl")) {
        out.push(fullPath);
      }
    }
  } catch {
    // Ignore permission or transient filesystem errors
  }
}

function estimateCostUsd(
  inputTokens: number,
  outputTokens: number,
  thinkingTokens: number,
  cachedReadTokens: number,
): number {
  const uncachedInput = Math.max(0, inputTokens);
  const cachedInput = Math.max(0, cachedReadTokens);
  // Conservative blended reference pricing ($/1M tokens) for local estimation
  // Note: Antigravity transcript `input_tokens` already excludes `cache_read_tokens`.
  return (
    (uncachedInput * 1.25 +
      cachedInput * 0.125 +
      (Math.max(0, outputTokens) + Math.max(0, thinkingTokens)) * 5.0) /
    1_000_000
  );
}

const THINKING_TIER_SUFFIX_RE = /-(?:minimal|low|medium|high|max|none)$/i;

/**
 * Maps a transcript-level model id (e.g. `gemini-4-neon-high`) onto the matching
 * Desktop SQLite base model id (e.g. `gemini-4-neon`) when supplementing legacy
 * desktop-db rows that predate `turns.cached_read_tokens`.
 */
export function resolveSupplementaryModelId(
  transcriptModel: string,
  dbModelIds: ReadonlySet<string>,
): string {
  if (dbModelIds.has(transcriptModel)) {
    return transcriptModel;
  }
  const stripped = transcriptModel.replace(THINKING_TIER_SUFFIX_RE, "");
  if (stripped && stripped !== transcriptModel && dbModelIds.has(stripped)) {
    return stripped;
  }
  return transcriptModel;
}

function toUtcDayString(tsMs: number): string {
  const d = new Date(tsMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toLocalDayString(tsMs: number): string {
  const d = new Date(tsMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function buildDayWindow(days: number, nowMs: number): string[] {
  const result: string[] = [];
  const end = new Date(nowMs);
  end.setHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(end.getTime() - i * 86_400_000);
    result.push(toLocalDayString(d.getTime()));
  }
  return result;
}

/**
 * Read-only incremental scanner aggregating Antigravity token usage across
 * Desktop SQLite stats, Desktop transcripts, Antigravity IDE brain logs, and CLI JSONLs.
 */
export async function scanLocalAntigravityUsage(options: {
  days?: number;
  desktopDataDirs?: string[];
  homeDir?: string;
  desktopDbStats?: TokenUsageStats | null;
  nowMs?: number;
}): Promise<UnifiedUsageReport> {
  const days = Math.min(365, Math.max(1, Math.floor(options.days ?? 30)));
  const nowMs = options.nowMs ?? Date.now();
  const homeDir = options.homeDir ?? os.homedir();
  const dayKeys = buildDayWindow(days, nowMs);
  const daySet = new Set(dayKeys);
  const firstDay = dayKeys[0] ?? toLocalDayString(nowMs);
  const [cutY = 1970, cutM = 1, cutD = 1] = firstDay.split("-").map((v) => Number.parseInt(v, 10));
  const cutoffMs = new Date(cutY, cutM - 1, cutD).getTime();

  const sourceFiles: Array<{ source: UnifiedUsageSource; files: string[] }> = [];

  const desktopFiles = new Set<string>();
  for (const dir of options.desktopDataDirs ?? []) {
    for (const f of collectBrainTranscripts(dir, true)) {
      desktopFiles.add(path.resolve(f));
    }
  }
  sourceFiles.push({ source: "desktop-transcript", files: Array.from(desktopFiles) });

  const ideBrainDir = path.join(homeDir, ".gemini", "antigravity", "brain");
  sourceFiles.push({
    source: "ide",
    files: collectBrainTranscripts(ideBrainDir, false).map((f) => path.resolve(f)),
  });

  const cliFiles: string[] = [];
  collectJsonlRecursive(path.join(homeDir, ".gemini", "antigravity-cli"), 0, cliFiles);
  sourceFiles.push({
    source: "cli",
    files: Array.from(new Set(cliFiles.map((f) => path.resolve(f)))),
  });

  const scannedBySource = new Map<
    UnifiedUsageSource,
    { records: ParsedUsageRecord[]; filesScanned: number }
  >();
  const scannedPaths: string[] = [];

  for (const group of sourceFiles) {
    const records: ParsedUsageRecord[] = [];
    let filesScanned = 0;
    for (const filePath of group.files) {
      const parsed = readJsonlRecordsIncremental(filePath);
      if (!parsed) continue;
      filesScanned += 1;
      scannedPaths.push(filePath);
      for (const rec of parsed) {
        if (rec.timestampMs >= cutoffMs && daySet.has(toLocalDayString(rec.timestampMs))) {
          records.push(rec);
        }
      }
    }
    scannedBySource.set(group.source, { records, filesScanned });
  }

  const dayMap = new Map<string, UnifiedUsageDay>();
  for (const d of dayKeys) {
    dayMap.set(d, {
      day: d,
      inputTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      cachedReadTokens: 0,
      turns: 0,
      estimatedCostUsd: 0,
    });
  }

  const modelMap = new Map<string, UnifiedUsageByModel>();
  const hourBuckets: UnifiedUsageByHour[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    totalTokens: 0,
    turns: 0,
  }));
  const bySourceList: UnifiedUsageBySource[] = [];

  const dbStats = options.desktopDbStats;
  const hasDesktopDb = Boolean(dbStats && dbStats.totalTurns > 0);

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalThinkingTokens = 0;
  let totalCachedReadTokens = 0;
  let totalTurns = 0;
  let estimatedCostUsd = 0;

  const dbDaysWithCache = new Set<string>();
  const dbModelIds = new Set<string>();
  let dbHasAllCacheWithoutDayBreakdown = false;

  if (hasDesktopDb && dbStats) {
    const dbCachedReadTokens =
      typeof dbStats.totalCachedReadTokens === "number"
        ? toNonNegInt(dbStats.totalCachedReadTokens)
        : dbStats.byModel.reduce((acc, m) => acc + toNonNegInt(m.cachedReadTokens), 0);

    totalInputTokens += dbStats.totalInputTokens;
    totalOutputTokens += dbStats.totalOutputTokens;
    totalThinkingTokens += dbStats.totalThinkingTokens;
    totalCachedReadTokens += dbCachedReadTokens;
    totalTurns += dbStats.totalTurns;
    estimatedCostUsd += dbStats.estimatedCostUsd;

    bySourceList.push({
      source: "desktop-db",
      inputTokens: dbStats.totalInputTokens,
      outputTokens: dbStats.totalOutputTokens,
      thinkingTokens: dbStats.totalThinkingTokens,
      cachedReadTokens: dbCachedReadTokens,
      turns: dbStats.totalTurns,
      estimatedCostUsd: dbStats.estimatedCostUsd,
      filesScanned: 1,
    });

    for (const d of dbStats.byDay) {
      const dayCached = toNonNegInt(d.cachedReadTokens);
      if (dayCached > 0) {
        dbDaysWithCache.add(d.day);
      }
      const entry = dayMap.get(d.day);
      if (!entry) continue;
      entry.inputTokens += d.inputTokens;
      entry.outputTokens += d.outputTokens;
      entry.thinkingTokens += d.thinkingTokens;
      entry.cachedReadTokens += dayCached;
      entry.turns += d.turns;
      entry.estimatedCostUsd += d.estimatedCostUsd;
    }

    if (dbCachedReadTokens > 0 && dbDaysWithCache.size === 0) {
      dbHasAllCacheWithoutDayBreakdown = true;
    }

    for (const m of dbStats.byModel) {
      dbModelIds.add(m.modelId);
      const existing = modelMap.get(m.modelId) ?? {
        modelId: m.modelId,
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        cachedReadTokens: 0,
        turns: 0,
        estimatedCostUsd: 0,
      };
      existing.inputTokens += m.inputTokens;
      existing.outputTokens += m.outputTokens;
      existing.thinkingTokens += m.thinkingTokens;
      existing.cachedReadTokens += toNonNegInt(m.cachedReadTokens);
      existing.turns += m.turns;
      existing.estimatedCostUsd += m.estimatedCostUsd;
      modelMap.set(m.modelId, existing);
    }
  }

  const addRecordToAggregates = (
    rec: ParsedUsageRecord,
    options: {
      includeMainTotals: boolean;
      includeCachedRead: boolean;
      modelIdOverride?: string;
    },
  ) => {
    const { includeMainTotals, includeCachedRead, modelIdOverride } = options;
    const cost = estimateCostUsd(
      rec.inputTokens,
      rec.outputTokens,
      rec.thinkingTokens,
      rec.cachedReadTokens,
    );
    const dayKey = toLocalDayString(rec.timestampMs);
    const dayEntry = dayMap.get(dayKey);
    if (dayEntry) {
      if (includeCachedRead) {
        dayEntry.cachedReadTokens += rec.cachedReadTokens;
      }
      if (includeMainTotals) {
        dayEntry.inputTokens += rec.inputTokens;
        dayEntry.outputTokens += rec.outputTokens;
        dayEntry.thinkingTokens += rec.thinkingTokens;
        dayEntry.turns += 1;
        dayEntry.estimatedCostUsd += cost;
      }
    }

    const hour = new Date(rec.timestampMs).getHours();
    const hourEntry = hourBuckets[hour];
    if (hourEntry) {
      hourEntry.totalTokens += rec.inputTokens + rec.outputTokens + rec.thinkingTokens;
      hourEntry.turns += 1;
    }

    if (includeMainTotals || (includeCachedRead && rec.cachedReadTokens > 0)) {
      const targetModelId = modelIdOverride ?? rec.model;
      const modelEntry = modelMap.get(targetModelId) ?? {
        modelId: targetModelId,
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        cachedReadTokens: 0,
        turns: 0,
        estimatedCostUsd: 0,
      };
      if (includeCachedRead) {
        modelEntry.cachedReadTokens += rec.cachedReadTokens;
      }
      if (includeMainTotals) {
        modelEntry.inputTokens += rec.inputTokens;
        modelEntry.outputTokens += rec.outputTokens;
        modelEntry.thinkingTokens += rec.thinkingTokens;
        modelEntry.turns += 1;
        modelEntry.estimatedCostUsd += cost;
      }
      modelMap.set(targetModelId, modelEntry);
    }

    if (includeCachedRead) {
      totalCachedReadTokens += rec.cachedReadTokens;
    }
    if (includeMainTotals) {
      totalInputTokens += rec.inputTokens;
      totalOutputTokens += rec.outputTokens;
      totalThinkingTokens += rec.thinkingTokens;
      totalTurns += 1;
      estimatedCostUsd += cost;
    }
  };

  for (const source of ["desktop-transcript", "ide", "cli"] as const) {
    const bucket = scannedBySource.get(source) ?? { records: [], filesScanned: 0 };
    const isSupplementaryDesktopTranscript = source === "desktop-transcript" && hasDesktopDb;

    let srcInput = 0;
    let srcOutput = 0;
    let srcThinking = 0;
    let srcCached = 0;
    let srcCost = 0;

    for (const rec of bucket.records) {
      const skipSupplementaryCache =
        isSupplementaryDesktopTranscript &&
        (dbHasAllCacheWithoutDayBreakdown || dbDaysWithCache.has(toUtcDayString(rec.timestampMs)));
      const includeCachedRead = !skipSupplementaryCache;
      const modelIdOverride = isSupplementaryDesktopTranscript
        ? resolveSupplementaryModelId(rec.model, dbModelIds)
        : undefined;

      addRecordToAggregates(rec, {
        includeMainTotals: !isSupplementaryDesktopTranscript,
        includeCachedRead,
        modelIdOverride,
      });

      srcInput += rec.inputTokens;
      srcOutput += rec.outputTokens;
      srcThinking += rec.thinkingTokens;
      if (includeCachedRead) {
        srcCached += rec.cachedReadTokens;
      }
      srcCost += estimateCostUsd(
        rec.inputTokens,
        rec.outputTokens,
        rec.thinkingTokens,
        rec.cachedReadTokens,
      );
    }

    if (isSupplementaryDesktopTranscript) {
      // Attribute supplemental legacy cachedReadTokens to desktop-db card
      const dbCard = bySourceList.find((s) => s.source === "desktop-db");
      if (dbCard && srcCached > 0) {
        dbCard.cachedReadTokens += srcCached;
      }
    } else if (bucket.records.length > 0 || bucket.filesScanned > 0) {
      bySourceList.push({
        source,
        inputTokens: srcInput,
        outputTokens: srcOutput,
        thinkingTokens: srcThinking,
        cachedReadTokens: srcCached,
        turns: bucket.records.length,
        estimatedCostUsd: srcCost,
        filesScanned: bucket.filesScanned,
      });
    }
  }

  const byModel = Array.from(modelMap.values())
    .sort(
      (a, b) =>
        b.inputTokens +
        b.outputTokens +
        b.thinkingTokens -
        (a.inputTokens + a.outputTokens + a.thinkingTokens),
    )
    .slice(0, 15);

  const cacheDenominator = totalInputTokens + totalCachedReadTokens;
  const cacheHitRatePct =
    cacheDenominator > 0
      ? Math.round((totalCachedReadTokens / cacheDenominator) * 1000) / 10
      : 0;

  return {
    days,
    generatedAt: nowMs,
    totalInputTokens,
    totalOutputTokens,
    totalThinkingTokens,
    totalCachedReadTokens,
    totalTurns,
    estimatedCostUsd,
    cacheHitRatePct,
    byDay: dayKeys.map((k) => dayMap.get(k)!),
    bySource: bySourceList,
    byModel,
    byHour: hourBuckets,
    scannedPaths,
  };
}
