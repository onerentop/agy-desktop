import { z } from "zod";
import type { PermissionMode, SessionMode } from "./common.ts";

export const PermissionDecisionSchema = z.enum(["allow", "deny", "ask"]);
export type PermissionDecision = z.infer<typeof PermissionDecisionSchema>;

export const PermissionGrantSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  scope: z.enum(["session", "project"]),
  toolKey: z.string(),
  decision: z.enum(["allow", "deny"]),
  createdAt: z.number().int(),
});
export type PermissionGrant = z.infer<typeof PermissionGrantSchema>;

export const PermissionRuleScopeSchema = z.enum(["global", "project"]);
export type PermissionRuleScope = z.infer<typeof PermissionRuleScopeSchema>;

export const PermissionRuleEffectSchema = z.enum(["deny", "ask", "allow"]);
export type PermissionRuleEffect = z.infer<typeof PermissionRuleEffectSchema>;

export const PermissionRuleToolKindSchema = z.enum([
  "*",
  "read",
  "edit",
  "execute",
  "search",
  "other",
]);
export type PermissionRuleToolKind = z.infer<typeof PermissionRuleToolKindSchema>;

export const PermissionRuleSchema = z.object({
  id: z.string(),
  scope: PermissionRuleScopeSchema,
  projectId: z.string().nullable(),
  effect: PermissionRuleEffectSchema,
  toolKind: PermissionRuleToolKindSchema,
  pattern: z.string(),
  description: z.string().nullable(),
  enabled: z.boolean(),
  priority: z.number().int(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type PermissionRule = z.infer<typeof PermissionRuleSchema>;

export interface PermissionRuleUpsertInput {
  id?: string | null;
  scope: PermissionRuleScope;
  projectId?: string | null;
  effect: PermissionRuleEffect;
  toolKind: PermissionRuleToolKind;
  pattern: string;
  description?: string | null;
  enabled?: boolean;
  priority?: number;
}

export interface PermissionEvaluationResult {
  decision: PermissionDecision;
  toolKey: string;
  reason: string;
  matchedRuleId?: string;
  matchedRuleScope?: PermissionRuleScope;
  matchedRuleEffect?: PermissionRuleEffect;
  matchedRulePattern?: string;
}

export interface PermissionDryRunInput {
  sessionId?: string | null;
  projectId?: string | null;
  sessionMode?: SessionMode | null;
  permissionMode?: PermissionMode | null;
  toolKind: string;
  toolTitle?: string;
  rawInput?: Record<string, unknown>;
}

export const LifecycleHookEventSchema = z.enum(["PreToolUse", "PostToolUse", "Stop"]);
export type LifecycleHookEvent = z.infer<typeof LifecycleHookEventSchema>;

export const LifecycleHookRuleSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    event: LifecycleHookEventSchema,
    matcher: z.string().max(256).optional(),
    command: z.string().trim().min(1).max(2000),
    timeoutMs: z.number().int().min(500).max(60000).optional(),
    enabled: z.boolean().optional(),
    failClosed: z.boolean().optional(),
  })
  .strict();
export type LifecycleHookRuleConfig = z.infer<typeof LifecycleHookRuleSchema>;

export const LifecycleHookConfigFileSchema = z
  .object({
    hooks: z.array(LifecycleHookRuleSchema).max(100),
  })
  .strict();
export type LifecycleHookConfigFile = z.infer<typeof LifecycleHookConfigFileSchema>;

export interface LifecycleHookTemplate {
  id: string;
  name: string;
  description: string;
  rule: LifecycleHookRuleConfig;
}

export interface HooksConfigSnapshot {
  globalPath: string;
  globalExists: boolean;
  globalConfig: LifecycleHookConfigFile;
  projectPath: string | null;
  projectHooksPath: string | null;
  projectExists: boolean;
  projectTrusted: boolean;
  projectSha256: string | null;
  projectConfig: LifecycleHookConfigFile;
  templates: LifecycleHookTemplate[];
}

export type AuditSeverity = "info" | "warn" | "error";

export interface AuditLogEntry {
  id: string;
  category: string;
  action: string;
  actor: string;
  sessionId: string | null;
  summary: string;
  detail: Record<string, unknown>;
  severity: AuditSeverity;
  createdAt: number;
}

export interface ComputerUseGrant {
  id: string;
  sessionId: string | null;
  grantedAt: number;
  expiresAt: number;
  maxSteps: number;
  stepsUsed: number;
  revoked: boolean;
}

export interface ComputerUsePolicyState {
  enabled: boolean;
  defaultMaxSteps: number;
  defaultTtlSeconds: number;
  hardBlockedProcesses: string[];
  customBlockedProcesses: string[];
  activeGrant: ComputerUseGrant | null;
  /** Whether external Chrome/Edge CDP fast-path probing & control is enabled (default true). */
  cdpEnabled?: boolean;
  /** Preferred localhost CDP debugging port (1024..65535, default 9222). */
  cdpPort?: number;
}

export interface ComputerCdpTabSummary {
  id: string;
  title: string;
  url: string;
}

export interface ComputerCdpStatus {
  cdpEnabled: boolean;
  configuredPort: number;
  connected: boolean;
  port: number;
  browser?: string;
  protocolVersion?: string;
  tabCount: number;
  tabs: ComputerCdpTabSummary[];
  hint?: string;
  launchCommand: string;
}

export interface ComputerCdpLaunchResult {
  ok: boolean;
  port: number;
  browserName?: string;
  execPath?: string;
  message: string;
  status: ComputerCdpStatus;
}

export interface ComputerUseCheckResult {
  allowed: boolean;
  code: string;
  reason: string;
  remainingSteps: number;
}

export type ComputerCoordinateSpace = "screenshot" | "normalized_1000" | "screen";
export type ComputerMouseButton = "left" | "right" | "middle";

export interface ComputerRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ComputerWindowInfo {
  pid: number;
  processName: string;
  title: string;
  rect: ComputerRect;
}

export const ComputerUseMacPermissionsSchema = z.object({
  screenRecording: z.boolean(),
  accessibility: z.boolean(),
});
export type ComputerUseMacPermissions = z.infer<typeof ComputerUseMacPermissionsSchema>;

export interface ComputerDisplayMetrics {
  virtualScreen: ComputerRect;
  primaryWidth: number;
  primaryHeight: number;
  cursorX: number;
  cursorY: number;
  foregroundWindow: ComputerWindowInfo | null;
  platform: string;
  nativeControlSupported: boolean;
  permissions?: ComputerUseMacPermissions | null;
}

export interface ComputerUseNativeInfo extends ComputerDisplayMetrics {
  permissions?: ComputerUseMacPermissions | null;
}

export interface ComputerSomMark {
  refId: string;
  controlType: string;
  name: string;
  patterns: string[];
  /** Bounding box in the returned screenshot image pixel space */
  box: ComputerRect;
  /** Center point in the returned screenshot image pixel space */
  center: { x: number; y: number };
}

export interface ComputerScreenshotMeta {
  imageWidth: number;
  imageHeight: number;
  sourceKind: "screen" | "window";
  sourceName: string;
  /** Physical virtual-screen rectangle represented by this screenshot image (`null` for unmapped single-window captures) */
  region: ComputerRect | null;
  scaleFactor: number;
  virtualScreen: ComputerRect;
  cursorX: number;
  cursorY: number;
  foregroundWindow: ComputerWindowInfo | null;
  /** Whether Set-of-Marks (SoM) UIA numbered overlays were drawn onto the image */
  annotated?: boolean;
  /** Numbered UIA controls rendered onto the screenshot when `annotated` is true */
  somMarks?: ComputerSomMark[];
  /** Non-fatal reason why SoM overlay was skipped (e.g., foreground window is self/blocked or non-Windows) */
  somSkippedReason?: string;
  /** Encoded image MIME type (`image/jpeg` for fast compressed transport or `image/png` fallback) */
  mimeType?: "image/jpeg" | "image/png";
}

export interface ComputerCaptureSource {
  id: string;
  name: string;
  kind: "screen" | "window";
  thumbnailDataUrl: string;
}

export type ComputerUiInvokeAction =
  | "auto"
  | "invoke"
  | "toggle"
  | "select"
  | "expand"
  | "collapse"
  | "focus";

export interface ComputerUiNode {
  refId: string;
  controlType: string;
  name: string;
  automationId?: string;
  className?: string;
  isEnabled: boolean;
  isOffscreen: boolean;
  hasKeyboardFocus: boolean;
  isPassword: boolean;
  valuePreview?: string;
  rect: ComputerRect;
  patterns: string[];
  depth: number;
}

export interface ComputerUiTreeSnapshot {
  window: ComputerWindowInfo;
  nodes: ComputerUiNode[];
  totalVisited: number;
  truncated: boolean;
  elapsedMs: number;
}

export type ComputerActionKind =
  | "screenshot"
  | "list_sources"
  | "open_url"
  | "focus_hint"
  | "get_active_window"
  | "click"
  | "move"
  | "drag"
  | "scroll"
  | "type_text"
  | "press_key"
  | "wait"
  | "wait_for_settle"
  | "ui_tree"
  | "ui_invoke"
  | "ui_set_value";

export type ComputerScreenshotDetail = "fast" | "standard" | "high";

export interface ComputerScreenSettleInfo {
  settled: boolean;
  elapsedMs: number;
  samples: number;
  changed: boolean;
  titleChanged: boolean;
  finalTitle: string;
  lastDiffScore: number;
  backend: string;
}

export interface ComputerActionInput {
  kind: ComputerActionKind;
  targetProcess?: string;
  windowTitle?: string;
  targetPid?: number | null;
  url?: string;
  sessionId?: string | null;
  x?: number;
  y?: number;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
  coordinateSpace?: ComputerCoordinateSpace;
  button?: ComputerMouseButton;
  clicks?: number;
  modifiers?: string[];
  deltaX?: number;
  deltaY?: number;
  text?: string;
  submit?: boolean;
  key?: string;
  durationMs?: number;
  maxWaitMs?: number;
  settleMs?: number;
  minWaitMs?: number;
  pollIntervalMs?: number;
  expectTitleChange?: boolean;
  region?: { x: number; y: number; width: number; height: number };
  detail?: ComputerScreenshotDetail;
  annotate?: boolean;
  maxMarks?: number;
  refId?: string;
  uiAction?: ComputerUiInvokeAction;
  maxDepth?: number;
  maxNodes?: number;
  query?: string;
  value?: string;
}

export interface ComputerActionResult {
  ok: boolean;
  check: ComputerUseCheckResult;
  message: string;
  sources?: ComputerCaptureSource[];
  capturedDataUrl?: string;
  screenshotMeta?: ComputerScreenshotMeta;
  displayMetrics?: ComputerDisplayMetrics;
  activeWindow?: ComputerWindowInfo | null;
  resolvedPoint?: { x: number; y: number };
  targetWindow?: ComputerWindowInfo | null;
  uiTree?: ComputerUiTreeSnapshot;
  uiNode?: ComputerUiNode;
  executedPattern?: string;
  settle?: ComputerScreenSettleInfo;
}

export interface ComputerGrantNeededEvent {
  sessionId: string | null;
  toolName: string;
  code: string;
  reason: string;
  timestamp: number;
}

export interface ComputerPolicyChangedEvent {
  policy: ComputerUsePolicyState;
  lastActionLabel?: string | null;
  emergencyShortcut?: string | null;
  reason?: string | null;
}

export const OutboundSecretActionSchema = z.enum(["redact", "warn", "block"]);
export type OutboundSecretAction = z.infer<typeof OutboundSecretActionSchema>;

export const CustomSecretMetaSchema = z.object({
  id: z.string(),
  label: z.string().min(1).max(80),
  preview: z.string().max(32),
  length: z.number().int().min(1),
  createdAt: z.number().int(),
});
export type CustomSecretMeta = z.infer<typeof CustomSecretMetaSchema>;

export const SecurityPrivacyConfigSchema = z.object({
  taintGuardEnabled: z.boolean().default(true),
  outboundRedactionEnabled: z.boolean().default(true),
  outboundRedactionAction: OutboundSecretActionSchema.default("redact"),
  outboundUseFormatPreservingFakeKey: z.boolean().default(false),
  outboundSkipLocalModels: z.boolean().default(true),
  outboundCustomSecrets: z.array(CustomSecretMetaSchema).default([]),
  outboundAllowlist: z.array(z.string()).default([]),
});
export type SecurityPrivacyConfig = z.infer<typeof SecurityPrivacyConfigSchema>;

export const DEFAULT_SECURITY_PRIVACY_CONFIG: SecurityPrivacyConfig = {
  taintGuardEnabled: true,
  outboundRedactionEnabled: true,
  outboundRedactionAction: "redact",
  outboundUseFormatPreservingFakeKey: false,
  outboundSkipLocalModels: true,
  outboundCustomSecrets: [],
  outboundAllowlist: [],
};

export interface OutboundRedactionMatch {
  kind: string;
  placeholder: string;
  preview: string;
  length: number;
}

export interface OutboundRedactionTestResult {
  action: OutboundSecretAction;
  redactedText: string;
  rehydratedText: string;
  blocked: boolean;
  matches: OutboundRedactionMatch[];
}

export interface TurnTaintState {
  sessionId: string;
  tainted: boolean;
  sources: string[];
  taintedAt: number | null;
  mutatedAfterTaint: boolean;
  persistUntil: number | null;
}

export interface ModelPricingEntry {
  modelId: string;
  providerId: string;
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
  cacheReadPerMillionUsd?: number;
  cacheWritePerMillionUsd?: number;
}

export interface ModelPricingSyncState {
  source: "synced" | "builtin";
  syncedAt: number | null;
  modelCount: number;
  error: string | null;
}
