export type TeamTaskStatus = "open" | "in_progress" | "completed" | "blocked";
export type IdleNotifyMode = "all" | "each";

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
