export type TeamTaskStatus = "open" | "in_progress" | "completed" | "blocked";
export type IdleNotifyMode = "all" | "each";

export interface TeamTaskVerificationResult {
  status: "passed" | "failed" | "skipped";
  command: string;
  exitCode: number | null;
  outputExcerpt: string;
  verifiedAt: number;
}

export interface TeamTaskItem {
  id: string;
  projectKey: string;
  title: string;
  description: string;
  status: TeamTaskStatus;
  ownerSessionId: string | null;
  ownerTitle: string | null;
  files: string[];
  blockedBy: string[];
  notes: string;
  createdBySessionId: string | null;
  /** High-level mission / goal ancestry summary inherited by assigned Bots to prevent drift. */
  goalSummary?: string;
  /** Optional parent goal or ticket ID forming a traceable Goal Ancestry chain. */
  parentGoalId?: string | null;
  /** Optional target Bot ID responsible for executing this ticket. */
  assigneeBotId?: string | null;
  /** Automatically wake `assigneeBotId` when assigned or when all `blockedBy` dependencies complete. */
  autoWakeOnAssign?: boolean;
  /** Epoch ms of the most recent autonomous wake attempt for this ticket. */
  lastWakeAt?: number | null;
  /** Last wake failure / skip reason (e.g. paused Bot, budget exceeded, file lock conflict). */
  lastWakeError?: string | null;
  /** Optional deterministic verification gate command required to exit 0 before closing ticket. */
  verificationCommand?: string;
  /** Latest deterministic verification execution record. */
  verificationResult?: TeamTaskVerificationResult | null;
  createdAt: number;
  updatedAt: number;
}

export interface TeamFileClaim {
  id: string;
  projectKey: string;
  filePath: string;
  sessionId: string;
  sessionTitle: string;
  reason: string;
  claimedAt: number;
  expiresAt: number;
}

export interface TeamFileClaimConflict {
  requestedPath: string;
  conflictingPath: string;
  ownerSessionId: string;
  ownerSessionTitle: string;
  reason: string;
  expiresAt: number;
}

export interface IdleNotifySubscription {
  id: string;
  subscriberSessionId: string;
  subscriberTitle: string;
  targetSessionId: string;
  targetTitle: string;
  note: string;
  batchId?: string | null;
  notifyMode?: IdleNotifyMode;
  createdAt: number;
}

export interface TeamBoardSnapshot {
  projectKey: string;
  tasks: TeamTaskItem[];
  fileClaims: TeamFileClaim[];
  idleSubscriptions: IdleNotifySubscription[];
}

export type SwarmMessageKind = "brief" | "handoff" | "review" | "question" | "decision";

export interface SwarmBoardMessage {
  id: string;
  projectKey: string;
  fromSessionId: string;
  fromRole: string;
  toTarget: string;
  kind: SwarmMessageKind;
  content: string;
  round: number;
  maxRounds: number;
  hopDepth: number;
  createdAt: number;
}

export interface PostSwarmMessageInput {
  projectId?: string | null;
  fromSessionId: string;
  fromRole: string;
  toTarget: string;
  kind: SwarmMessageKind;
  content: string;
  maxRounds?: number;
  hopDepth?: number;
}

export interface SwarmBoardSnapshot {
  projectKey: string;
  messages: SwarmBoardMessage[];
  updatedAt: number;
}
