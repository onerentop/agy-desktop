import fs from "node:fs";
import type {
  TeamFileClaim,
  TeamTaskItem,
  TeamTaskStatus,
  TeamTaskVerificationResult,
} from "@agy-desktop/shared";

const VALID_TASK_STATUSES = new Set<TeamTaskStatus>([
  "open",
  "in_progress",
  "completed",
  "blocked",
]);

export interface PersistedTeamState {
  version: 1;
  tasks: TeamTaskItem[];
  fileClaims: TeamFileClaim[];
}

function normalizePersistedVerificationResult(raw: unknown): TeamTaskVerificationResult | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<TeamTaskVerificationResult>;
  if (r.status !== "passed" && r.status !== "failed" && r.status !== "skipped") {
    return null;
  }
  return {
    status: r.status,
    command: typeof r.command === "string" ? r.command : "",
    exitCode: typeof r.exitCode === "number" ? r.exitCode : null,
    outputExcerpt: typeof r.outputExcerpt === "string" ? r.outputExcerpt : "",
    verifiedAt: typeof r.verifiedAt === "number" ? r.verifiedAt : Date.now(),
  };
}

export function loadPersistedTeamStateFromFile(
  persistPath: string | null,
  normalizePath: (raw: string) => string,
): { tasks: TeamTaskItem[]; fileClaims: TeamFileClaim[] } {
  if (!persistPath || !fs.existsSync(persistPath)) {
    return { tasks: [], fileClaims: [] };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(persistPath, "utf8")) as Partial<PersistedTeamState>;
    const tasks: TeamTaskItem[] = Array.isArray(raw.tasks)
      ? raw.tasks
          .filter((t): t is TeamTaskItem =>
            Boolean(
              t &&
                typeof t.id === "string" &&
                typeof t.title === "string" &&
                typeof t.projectKey === "string",
            ),
          )
          .map((t) => ({
            ...t,
            status: VALID_TASK_STATUSES.has(t.status) ? t.status : "open",
            description: typeof t.description === "string" ? t.description : "",
            notes: typeof t.notes === "string" ? t.notes : "",
            files: Array.isArray(t.files)
              ? t.files
                  .filter((f): f is string => typeof f === "string")
                  .map(normalizePath)
                  .filter(Boolean)
              : [],
            blockedBy: Array.isArray(t.blockedBy)
              ? [
                  ...new Set(
                    t.blockedBy
                      .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
                      .map((id) => id.trim()),
                  ),
                ]
              : [],
            ownerSessionId: typeof t.ownerSessionId === "string" ? t.ownerSessionId : null,
            ownerTitle: typeof t.ownerTitle === "string" ? t.ownerTitle : null,
            createdBySessionId:
              typeof t.createdBySessionId === "string" ? t.createdBySessionId : null,
            goalSummary: typeof t.goalSummary === "string" ? t.goalSummary : "",
            parentGoalId: typeof t.parentGoalId === "string" ? t.parentGoalId : null,
            assigneeBotId: typeof t.assigneeBotId === "string" ? t.assigneeBotId : null,
            autoWakeOnAssign: t.autoWakeOnAssign === true,
            lastWakeAt: typeof t.lastWakeAt === "number" ? t.lastWakeAt : null,
            lastWakeError: typeof t.lastWakeError === "string" ? t.lastWakeError : null,
            verificationCommand:
              typeof t.verificationCommand === "string" ? t.verificationCommand : "",
            verificationResult: normalizePersistedVerificationResult(t.verificationResult),
            createdAt: typeof t.createdAt === "number" ? t.createdAt : Date.now(),
            updatedAt: typeof t.updatedAt === "number" ? t.updatedAt : Date.now(),
          }))
      : [];

    const fileClaims: TeamFileClaim[] = Array.isArray(raw.fileClaims)
      ? raw.fileClaims
          .filter((c): c is TeamFileClaim =>
            Boolean(
              c &&
                typeof c.id === "string" &&
                typeof c.filePath === "string" &&
                typeof c.projectKey === "string" &&
                typeof c.sessionId === "string" &&
                typeof c.expiresAt === "number",
            ),
          )
          .map((c) => ({
            ...c,
            filePath: normalizePath(c.filePath),
            sessionTitle: typeof c.sessionTitle === "string" ? c.sessionTitle : c.sessionId,
            reason: typeof c.reason === "string" ? c.reason : "",
            claimedAt: typeof c.claimedAt === "number" ? c.claimedAt : Date.now(),
          }))
          .filter((c) => Boolean(c.filePath))
      : [];

    return { tasks, fileClaims };
  } catch {
    return { tasks: [], fileClaims: [] };
  }
}
