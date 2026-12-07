import { z } from "zod";
import { AgentBackendConfigSchema } from "./agent.ts";
import {
  AuthMethodSchema,
  CliModelLabelSchema,
  CloseBehaviorSchema,
  ModelOptionSchema,
  NetworkProxyConfigSchema,
  PermissionModeSchema,
  PI_DEFAULT_SYSTEM_PROMPT,
  PrismPaletteSchema,
  SessionModeSchema,
  SystemPromptPolicySchema,
  ThemeModeSchema,
  ThoughtLevelOptionSchema,
  WindowBoundsSchema,
} from "./common.ts";
import { DEFAULT_FLEET_CONFIG, FleetConfigSchema } from "./fleet.ts";
import { DEFAULT_LONG_TERM_MEMORY_CONFIG, LongTermMemoryConfigSchema } from "./memory.ts";
import {
  DEFAULT_ORCHESTRATOR_SETTINGS,
  OrchestratorSettingsSchema,
  SessionOrchestratorOverrideSchema,
} from "./orchestrator.ts";
import { OfficialQuotaSnapshotSchema } from "./quota.ts";
import { LanWebUiConfigSchema, S3SyncConfigSchema, VoiceConfigSchema } from "./remote.ts";
import { DEFAULT_SECURITY_PRIVACY_CONFIG, SecurityPrivacyConfigSchema } from "./security.ts";
import { GroupDiscussionPolicySchema } from "./workflow.ts";

export const AppConfigSchema = z.object({
  theme: ThemeModeSchema.default("dark"),
  locale: z.enum(["zh-CN", "en-US"]).default("zh-CN"),
  defaultPermissionMode: PermissionModeSchema.default("ask"),
  defaultSessionMode: SessionModeSchema.default("agent"),
  defaultBackendId: z.string().default("antigravity"),
  agentBackends: z.array(AgentBackendConfigSchema).default([]),
  agyBinaryOverride: z.string().default(""),
  authMethod: AuthMethodSchema.default("oauth-personal"),
  cachedModels: z.array(ModelOptionSchema).default([]),
  cachedBackendModels: z.record(z.string(), z.array(ModelOptionSchema)).default({}),
  learnedBackendModelOptions: z
    .record(z.string(), z.record(z.string(), z.array(ThoughtLevelOptionSchema)))
    .default({}),
  cachedAccountTier: z
    .object({
      name: z.string(),
      id: z.string().nullable().default(null),
      multiple: z.string().nullable().optional().default(null),
      upgradeUri: z.string().nullable().default(null),
      profileSlug: z.string().nullable().default(null),
      updatedAt: z.number().int(),
    })
    .nullable()
    .default(null),
  cachedOfficialQuota: OfficialQuotaSnapshotSchema.nullable().default(null),
  cachedBackendOfficialQuotas: z.record(z.string(), OfficialQuotaSnapshotSchema).default({}),
  defaultModelId: z.string().nullable().default(null),
  defaultThoughtLevel: z.string().nullable().default(null),
  orchestratorSettings: OrchestratorSettingsSchema.default(DEFAULT_ORCHESTRATOR_SETTINGS),
  sessionOrchestratorOverrides: z.record(z.string(), SessionOrchestratorOverrideSchema).default({}),
  cachedCliModelLabels: z.array(CliModelLabelSchema).default([]),
  fontScale: z.number().min(0.8).max(1.5).default(1),
  showThinking: z.boolean().default(true),
  autoCollapseThinking: z.boolean().default(true),
  autoTranslateThinking: z.boolean().default(true),
  enterToSend: z.boolean().default(true),
  sidebarRunningIndicators: z.boolean().default(true),
  showScheduledNav: z.boolean().default(true),
  activePluginThemeId: z.string().nullable().default(null),
  prismPalette: PrismPaletteSchema.default("default"),
  prismEffects: z.boolean().default(false),
  prismContextVial: z.boolean().default(false),
  prismMascot: z.boolean().default(false),
  closeBehavior: CloseBehaviorSchema.default("ask"),
  windowBounds: WindowBoundsSchema.nullable().default(null),
  keybindings: z.record(z.string(), z.string()).default({}),
  keepAwake: z.boolean().default(false),
  preventScreenSleep: z.boolean().default(false),
  chatMaxWidth: z.number().int().min(640).max(1600).default(960),
  enableRadialMenu: z.boolean().default(false),
  showFollowUpSuggestions: z.boolean().default(true),
  autoDelegateSubagents: z.boolean().default(true),
  disabledSubagentIds: z.array(z.string()).default([]),
  subagentToolsById: z.record(z.string(), z.array(z.string())).default({}),
  subagentModelsById: z.record(z.string(), z.string().nullable()).default({}),
  subagentThoughtLevelsById: z.record(z.string(), z.string().nullable()).default({}),
  clipboardHistory: z.array(z.string()).default([]),
  onboardingCompleted: z.boolean().default(false),
  networkProxy: NetworkProxyConfigSchema.default({
    mode: "system",
    url: "",
    bypass: "localhost,127.0.0.1,::1",
  }),
  allowInsecureEndpoints: z.boolean().default(false),
  s3Sync: S3SyncConfigSchema.default({
    endpoint: "",
    region: "us-east-1",
    bucket: "",
    prefix: "agy-desktop/",
    accessKeyId: "",
    forcePathStyle: true,
  }),
  maxConcurrentWorkers: z.number().int().min(1).max(16).default(4),
  maxConcurrentBgTasks: z.number().int().min(1).max(16).default(4),
  voice: VoiceConfigSchema.default({
    enabled: true,
    language: "zh-CN",
    inputDeviceId: "",
    sttProvider: "local",
    localModelId: "whisper-small",
    sttEndpoint: "",
    sttModel: "whisper-1",
    ttsEnabled: true,
    ttsVoice: "",
    ttsRate: 1.0,
  }),
  lanWebUi: LanWebUiConfigSchema.default({
    enabled: false,
    port: 39393,
    allowRemoteFullAccess: false,
  }),
  systemPrompt: SystemPromptPolicySchema.default({
    preset: "antigravity-native",
    customPrompt: PI_DEFAULT_SYSTEM_PROMPT,
    stripDefaultCustomizations: false,
    dedupeWorkspaceRules: true,
    injectContextFirstTurnOnly: true,
    respectPiSystemFiles: false,
  }),
  longTermMemory: LongTermMemoryConfigSchema.default(DEFAULT_LONG_TERM_MEMORY_CONFIG),
  fleet: FleetConfigSchema.default(DEFAULT_FLEET_CONFIG),
  securityPrivacy: SecurityPrivacyConfigSchema.default(DEFAULT_SECURITY_PRIVACY_CONFIG),
  groupChatPolicies: z.record(z.string(), GroupDiscussionPolicySchema).default({}),
});
export type AppConfig = z.infer<typeof AppConfigSchema>;
