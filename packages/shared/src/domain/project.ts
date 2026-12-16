import { z } from "zod";

export const ProjectRootSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  path: z.string(),
  isPrimary: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.number().int(),
});
export type ProjectRoot = z.infer<typeof ProjectRootSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  rootPath: z.string(),
  pinned: z.boolean(),
  archived: z.boolean(),
  sortOrder: z.number().int(),
  instructionsEnabled: z.boolean().default(true),
  longTermMemoryEnabled: z.boolean().optional(),
  longTermMemoryBankId: z.string().nullable().optional(),
  shareBotMemory: z.boolean().optional(),
  remoteHostId: z.string().nullable().default(null),
  remotePath: z.string().nullable().default(null),
  roots: z.array(ProjectRootSchema).default([]),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const ProjectMemoryCategorySchema = z.enum([
  "convention",
  "architecture",
  "pitfall",
  "status",
]);
export type ProjectMemoryCategory = z.infer<typeof ProjectMemoryCategorySchema>;

export const ProjectMemorySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  content: z.string(),
  enabled: z.boolean(),
  category: ProjectMemoryCategorySchema.optional(),
  validFrom: z.number().int().optional(),
  invalidatedAt: z.number().int().nullable().optional(),
  supersededById: z.string().nullable().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type ProjectMemory = z.infer<typeof ProjectMemorySchema>;

export interface RepoMapFileEntry {
  relPath: string;
  score: number;
  symbols: string[];
  importsCount: number;
  importedByCount: number;
}

export interface RepoMapResult {
  rootPath: string;
  scannedFiles: number;
  edgeCount: number;
  tokenBudget: number;
  estimatedTokens: number;
  entries: RepoMapFileEntry[];
  markdown: string;
}

export interface SleepTimeDreamResult {
  projectId: string;
  dreamedAt: number;
  dedupedCount: number;
  supersededCount: number;
  createdCount: number;
  mentalModelsSeeded: number;
  summary: string;
}

export interface InstructionsSnapshot {
  globalPath: string;
  globalContent: string;
  projectId: string | null;
  projectEnabled: boolean;
  projectFile: "AGENTS.md" | ".agy/instructions.md";
  projectPath: string | null;
  projectContent: string;
}

export const WorktreeStatusTagSchema = z.enum(["active", "merged", "cleaned"]);
export type WorktreeStatusTag = z.infer<typeof WorktreeStatusTagSchema>;

export const SessionIssueRefSchema = z.object({
  provider: z.enum(["github", "linear"]),
  id: z.string(),
  number: z.number().int().optional(),
  key: z.string().optional(),
  title: z.string(),
  url: z.string(),
  repo: z.string().optional(),
});
export type SessionIssueRef = z.infer<typeof SessionIssueRefSchema>;

export type IssueTrackerProvider = "github" | "linear";

export interface TrackedIssueItem {
  provider: IssueTrackerProvider;
  id: string;
  number?: number;
  key: string;
  title: string;
  body: string;
  state: string;
  url: string;
  labels: string[];
  assignees?: string[];
  author: string | null;
  updatedAt: string | null;
}

export interface PrCheckItem {
  name: string;
  state: string;
  bucket: "pass" | "fail" | "pending" | "skipping" | "cancel" | string;
  link?: string;
}

export interface PrAutoFixWatch {
  id: string;
  projectId: string;
  repoPath: string;
  prNumber: number | null;
  enabled: boolean;
  intervalSec: number;
  maxConsecutiveFailures: number;
  consecutiveFailures: number;
  circuitOpen: boolean;
  lastCheckedAt: number | null;
  lastStatus: "idle" | "passing" | "fixing" | "blocked" | "error";
  lastSummary: string | null;
  lastSessionId: string | null;
}

export interface PrAutoFixRunRecord {
  id: string;
  watchId: string;
  startedAt: number;
  outcome: "fixed_dispatched" | "passing" | "blocked" | "error";
  summary: string;
  sessionId?: string | null;
}

export interface PrAutoFixState {
  watches: PrAutoFixWatch[];
  recentRuns: PrAutoFixRunRecord[];
}

export interface WorktreeProbeResult {
  isGitRepo: boolean;
  hasCommits: boolean;
  isDetachedHead: boolean;
  isDirty: boolean;
  currentBranch: string | null;
  canCreate: boolean;
  reason: string | null;
}

export interface WorktreeInfo {
  path: string;
  branch: string | null;
  head: string | null;
  isBare: boolean;
  isMain: boolean;
}

export interface WorktreeStatus {
  exists: boolean;
  branch: string | null;
  baseBranch: string;
  ahead: number;
  behind: number;
  dirtyCount: number;
  conflictFiles: string[];
}

export interface WorktreeSyncResult {
  ok: boolean;
  conflicted: boolean;
  conflictFiles: string[];
  message: string;
}

export interface WorktreeMergeCommit {
  hash: string;
  subject: string;
}

export interface WorktreeMergeFile {
  status: string;
  path: string;
}

export interface WorktreeMergeResult {
  ok: boolean;
  previewOnly: boolean;
  conflicted: boolean;
  conflictFiles: string[];
  commits: WorktreeMergeCommit[];
  changedFiles: WorktreeMergeFile[];
  ahead: number;
  behind: number;
  mainDirty: boolean;
  mainBranch: string | null;
  message: string;
}

export interface WorktreeCleanupResult {
  ok: boolean;
  removedWorktree: boolean;
  removedBranch: boolean;
}

export const ReviewFileOpSchema = z.enum(["added", "modified", "deleted"]);
export type ReviewFileOp = z.infer<typeof ReviewFileOpSchema>;

export const ReviewSnapshotSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  turnId: z.string(),
  relPath: z.string(),
  op: ReviewFileOpSchema,
  preHash: z.string().nullable(),
  postHash: z.string().nullable(),
  preBlobOid: z.string().nullable(),
  diffHunks: z.array(z.string()),
  rolledBack: z.boolean(),
  createdAt: z.number().int(),
});
export type ReviewSnapshot = z.infer<typeof ReviewSnapshotSchema>;

// --- P0-2: Git Delivery Loop & Merge Readiness Checks ---

export interface GitBranchEntry {
  name: string;
  isCurrent: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export interface GitBranchesResult {
  isGitRepo: boolean;
  current: string | null;
  branches: GitBranchEntry[];
  originUrl: string | null;
}

export interface GitBranchCheckoutResult {
  ok: boolean;
  branch: string;
  created: boolean;
  error?: string;
}

export interface GitCommitEntry {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  timestamp: number;
  filesChanged: number;
}

export interface GitCommitDiffResult {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  timestamp: number;
  diff: string;
  truncated: boolean;
}

export interface GitPushResult {
  ok: boolean;
  remote: string;
  branch: string;
  summary: string;
  error?: string;
}

export type WorkspaceCheckRunner = "pnpm" | "npm" | "yarn" | "cargo";

export interface WorkspaceCheckDescriptor {
  id: string;
  label: string;
  commandPreview: string;
  runner: WorkspaceCheckRunner;
}

export interface WorkspaceCheckRunItem {
  id: string;
  label: string;
  commandPreview: string;
  runner: WorkspaceCheckRunner;
  status: "pass" | "fail" | "timeout";
  exitCode: number | null;
  durationMs: number;
  output: string;
}

export interface WorkspaceChecksRunResult {
  projectPath: string;
  allPassed: boolean;
  results: WorkspaceCheckRunItem[];
}

export interface PrCheckRollupItem {
  name: string;
  status: string;
  conclusion: string | null;
  detailsUrl?: string | null;
}

export interface PrReviewCommentItem {
  author: string;
  body: string;
  state?: string | null;
  createdAt?: string | null;
}

export interface GitPrInfo {
  number: number;
  title: string;
  url: string;
  state: string;
  isDraft: boolean;
  mergeable?: string | null;
  reviewDecision?: string | null;
  checks: PrCheckRollupItem[];
  feedback: PrReviewCommentItem[];
}

export interface GitPrStatusResult {
  ghAvailable: boolean;
  ghAuthenticated: boolean;
  currentBranch: string | null;
  originUrl: string | null;
  compareUrl: string | null;
  pr: GitPrInfo | null;
  error?: string;
}

export interface GitCreatePrInput {
  projectPath: string;
  title: string;
  body: string;
  base?: string | null;
  draft?: boolean;
}

export interface GitCreatePrResult {
  ok: boolean;
  url?: string | null;
  fallbackCompareUrl?: string | null;
  error?: string;
}

export const FileTreeNodeSchema: z.ZodType<FileTreeNode> = z.lazy(() =>
  z.object({
    name: z.string(),
    relPath: z.string(),
    isDir: z.boolean(),
    size: z.number().int().optional(),
    children: z.array(FileTreeNodeSchema).optional(),
  }),
);

export interface FileTreeNode {
  name: string;
  relPath: string;
  isDir: boolean;
  size?: number;
  children?: FileTreeNode[];
}

export const ReviewQueueSourceSchema = z.enum(["issue_trigger", "scheduled", "worktree"]);
export type ReviewQueueSource = z.infer<typeof ReviewQueueSourceSchema>;

export const ReviewQueueStatusSchema = z.enum([
  "running",
  "ready_for_review",
  "pr_created",
  "checks_failed",
  "failed",
  "merged",
  "dismissed",
]);
export type ReviewQueueStatus = z.infer<typeof ReviewQueueStatusSchema>;

export const ReviewQueueItemSchema = z.object({
  id: z.string(),
  source: ReviewQueueSourceSchema,
  sessionId: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  title: z.string(),
  backendId: z.string().nullable().optional(),
  status: ReviewQueueStatusSchema,
  triggerId: z.string().nullable().optional(),
  triggerRunId: z.string().nullable().optional(),
  issueRef: SessionIssueRefSchema.nullable().optional(),
  branchName: z.string().nullable().optional(),
  worktreePath: z.string().nullable().optional(),
  prUrl: z.string().nullable().optional(),
  prNumber: z.number().int().nullable().optional(),
  checksStatus: z.enum(["pending", "running", "passed", "failed", "skipped"]).nullable().optional(),
  changedFilesCount: z.number().int().default(0),
  insertions: z.number().int().default(0),
  deletions: z.number().int().default(0),
  hasPendingApprovals: z.boolean().default(false),
  lastError: z.string().nullable().optional(),
  updatedAt: z.number().int(),
});
export type ReviewQueueItem = z.infer<typeof ReviewQueueItemSchema>;
