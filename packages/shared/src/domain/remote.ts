import { z } from "zod";

export type BotChannelKind = "feishu" | "telegram";

export interface TelegramBotConfig {
  enabled: boolean;
  botToken: string;
  allowedChatIds: string[];
  defaultProjectId: string | null;
  defaultBotId?: string | null;
  pollIntervalSec: number;
  /** Last authorized chatId observed on this channel (persisted for proactive Routine push). */
  lastActiveChatId?: string | null;
  /** Per-Bot last authorized chatId mapping (persisted across restarts). */
  lastActiveChatByBot?: Record<string, string>;
}

export interface FeishuBotConfig {
  enabled: boolean;
  appId: string;
  appSecret: string;
  verificationToken: string;
  webhookUrl: string;
  allowedChatIds: string[];
  defaultProjectId: string | null;
  defaultBotId?: string | null;
  /** Last authorized chatId observed on this channel (persisted for proactive Routine push). */
  lastActiveChatId?: string | null;
  /** Per-Bot last authorized chatId mapping (persisted across restarts). */
  lastActiveChatByBot?: Record<string, string>;
}

export interface BotGatewayConfig {
  telegram: TelegramBotConfig;
  feishu: FeishuBotConfig;
}

export interface BotInboundMessage {
  channel: BotChannelKind;
  chatId: string;
  senderId: string;
  senderName?: string;
  text: string;
  messageId: string;
  receivedAt: number;
}

export interface BotChannelRuntimeStatus {
  channel: BotChannelKind;
  enabled: boolean;
  connected: boolean;
  lastPollAt: number | null;
  lastError: string | null;
  messagesHandled: number;
}

export interface BotGatewayStatus {
  telegram: BotChannelRuntimeStatus;
  feishu: BotChannelRuntimeStatus;
}

export interface BotTestResult {
  ok: boolean;
  channel: BotChannelKind;
  message: string;
}

export const S3SyncConfigSchema = z.object({
  endpoint: z.string().default(""),
  region: z.string().default("us-east-1"),
  bucket: z.string().default(""),
  prefix: z.string().default("agy-desktop/"),
  accessKeyId: z.string().default(""),
  forcePathStyle: z.boolean().default(true),
});
export type S3SyncConfig = z.infer<typeof S3SyncConfigSchema>;

export const VoiceSttProviderSchema = z.enum(["local", "browser", "custom"]);
export type VoiceSttProvider = z.infer<typeof VoiceSttProviderSchema>;

export interface VoiceLocalModelInfo {
  id: string;
  name: string;
  description: string;
  languages: string[];
  sizeBytes: number;
  hfRepo: string;
  hfFilename: string;
  recommended: boolean;
}

export type VoiceLocalModelStatus =
  | "not-downloaded"
  | "downloading"
  | "downloaded"
  | "loading"
  | "loaded"
  | "error";

export interface VoiceLocalModelState {
  info: VoiceLocalModelInfo;
  status: VoiceLocalModelStatus;
  downloadProgress?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  localPath?: string;
  error?: string;
}

export interface VoiceModelProgressEvent {
  modelId: string;
  status: VoiceLocalModelStatus;
  progress: number;
  downloadedBytes?: number;
  totalBytes?: number;
  error?: string;
}

export interface PresetNeuralTtsVoice {
  /** Stored in VoiceConfig.ttsVoice, prefixed with `edge:` */
  id: string;
  /** ShortName expected by Microsoft Edge Neural TTS */
  shortName: string;
  /** Display name in Simplified Chinese */
  labelZh: string;
  /** Display name in English */
  labelEn: string;
  /** Short style hint in Chinese */
  descZh: string;
  /** Short style hint in English */
  descEn: string;
  /** Category tag for UI badges */
  tagZh: string;
  tagEn: string;
  locale: string;
  gender: "female" | "male";
  recommended?: boolean;
}

export const DEFAULT_NEURAL_TTS_VOICE_ID = "edge:zh-CN-XiaoxiaoNeural";
export const SYSTEM_DEFAULT_TTS_VOICE_ID = "system:default";

export const PRESET_NEURAL_TTS_VOICES: readonly PresetNeuralTtsVoice[] = [
  {
    id: "edge:zh-CN-XiaoxiaoNeural",
    shortName: "zh-CN-XiaoxiaoNeural",
    labelZh: "晓晓 · 温柔女声",
    labelEn: "Xiaoxiao · Warm Female",
    descZh: "温暖自然，适合日常助手对话",
    descEn: "Warm and natural, ideal for assistant replies",
    tagZh: "推荐",
    tagEn: "Recommended",
    locale: "zh-CN",
    gender: "female",
    recommended: true,
  },
  {
    id: "edge:zh-CN-YunxiNeural",
    shortName: "zh-CN-YunxiNeural",
    labelZh: "云希 · 阳光男声",
    labelEn: "Yunxi · Dynamic Male",
    descZh: "年轻有活力，有声书级表现力",
    descEn: "Youthful and lively narration tone",
    tagZh: "普通话",
    tagEn: "Mandarin",
    locale: "zh-CN",
    gender: "male",
  },
  {
    id: "edge:zh-CN-YunyangNeural",
    shortName: "zh-CN-YunyangNeural",
    labelZh: "云扬 · 专业新闻男声",
    labelEn: "Yunyang · News Anchor Male",
    descZh: "沉稳清晰，适合任务总结与播报",
    descEn: "Clear and authoritative broadcast style",
    tagZh: "普通话",
    tagEn: "Mandarin",
    locale: "zh-CN",
    gender: "male",
  },
  {
    id: "edge:zh-CN-XiaoyiNeural",
    shortName: "zh-CN-XiaoyiNeural",
    labelZh: "晓伊 · 甜美活泼女声",
    labelEn: "Xiaoyi · Lively Female",
    descZh: "轻快灵动，交互感强",
    descEn: "Bright and energetic conversational tone",
    tagZh: "普通话",
    tagEn: "Mandarin",
    locale: "zh-CN",
    gender: "female",
  },
  {
    id: "edge:zh-CN-YunjianNeural",
    shortName: "zh-CN-YunjianNeural",
    labelZh: "云健 · 磁性浑厚男声",
    labelEn: "Yunjian · Deep Male",
    descZh: "低沉有力，适合旁白解说",
    descEn: "Deep and resonant storytelling voice",
    tagZh: "普通话",
    tagEn: "Mandarin",
    locale: "zh-CN",
    gender: "male",
  },
  {
    id: "edge:zh-CN-YunxiaNeural",
    shortName: "zh-CN-YunxiaNeural",
    labelZh: "云夏 · 少年温和男声",
    labelEn: "Yunxia · Gentle Male",
    descZh: "柔和亲切，轻松对话",
    descEn: "Soft and friendly conversational tone",
    tagZh: "普通话",
    tagEn: "Mandarin",
    locale: "zh-CN",
    gender: "male",
  },
  {
    id: "edge:zh-CN-liaoning-XiaobeiNeural",
    shortName: "zh-CN-liaoning-XiaobeiNeural",
    labelZh: "晓北 · 东北话女声",
    labelEn: "Xiaobei · Dongbei Dialect",
    descZh: "幽默接地气，地道东北口音",
    descEn: "Lively Northeastern Mandarin accent",
    tagZh: "方言",
    tagEn: "Dialect",
    locale: "zh-CN",
    gender: "female",
  },
  {
    id: "edge:zh-CN-shaanxi-XiaoniNeural",
    shortName: "zh-CN-shaanxi-XiaoniNeural",
    labelZh: "晓妮 · 陕西话女声",
    labelEn: "Xiaoni · Shaanxi Dialect",
    descZh: "鲜明特色陕西方言腔调",
    descEn: "Expressive Shaanxi regional accent",
    tagZh: "方言",
    tagEn: "Dialect",
    locale: "zh-CN",
    gender: "female",
  },
  {
    id: "edge:zh-TW-HsiaoChenNeural",
    shortName: "zh-TW-HsiaoChenNeural",
    labelZh: "曉臻 · 台湾腔女声",
    labelEn: "HsiaoChen · Taiwan Mandarin",
    descZh: "温柔软糯，自然台湾普通话",
    descEn: "Warm Taiwanese Mandarin female voice",
    tagZh: "台湾",
    tagEn: "zh-TW",
    locale: "zh-TW",
    gender: "female",
  },
  {
    id: "edge:zh-HK-HiuMaanNeural",
    shortName: "zh-HK-HiuMaanNeural",
    labelZh: "曉曼 · 粤语女声",
    labelEn: "HiuMaan · Cantonese Female",
    descZh: "自然流畅香港粤语播报",
    descEn: "Expressive Hong Kong Cantonese voice",
    tagZh: "粤语",
    tagEn: "zh-HK",
    locale: "zh-HK",
    gender: "female",
  },
  {
    id: "edge:en-US-AriaNeural",
    shortName: "en-US-AriaNeural",
    labelZh: "Aria · 美式自然女声",
    labelEn: "Aria · Natural US Female",
    descZh: "自然流畅，适合英文内容朗读",
    descEn: "Natural US English assistant voice",
    tagZh: "英文",
    tagEn: "en-US",
    locale: "en-US",
    gender: "female",
  },
  {
    id: "edge:en-US-GuyNeural",
    shortName: "en-US-GuyNeural",
    labelZh: "Guy · 美式沉稳男声",
    labelEn: "Guy · Clear US Male",
    descZh: "清晰沉稳，适合技术文档与代码说明",
    descEn: "Clear US English male voice for tech content",
    tagZh: "英文",
    tagEn: "en-US",
    locale: "en-US",
    gender: "male",
  },
] as const;

export function findPresetNeuralTtsVoice(
  voiceId: string | null | undefined,
): PresetNeuralTtsVoice | null {
  if (!voiceId) return null;
  const trimmed = voiceId.trim();
  return PRESET_NEURAL_TTS_VOICES.find((v) => v.id === trimmed || v.shortName === trimmed) ?? null;
}

export function isPresetNeuralTtsVoiceId(voiceId: string | null | undefined): boolean {
  if (!voiceId) return false;
  return voiceId.trim().startsWith("edge:") || Boolean(findPresetNeuralTtsVoice(voiceId));
}

export interface VoiceSynthesizeResult {
  ok: boolean;
  audioBase64?: string;
  mimeType?: string;
  voiceId?: string;
  error?: string;
}

export const VoiceConfigSchema = z.object({
  enabled: z.boolean().default(true),
  language: z.string().default("zh-CN"),
  inputDeviceId: z.string().default(""),
  sttProvider: VoiceSttProviderSchema.default("local"),
  localModelId: z.string().default("whisper-small"),
  sttEndpoint: z.string().default(""),
  sttModel: z.string().default("whisper-1"),
  ttsEnabled: z.boolean().default(true),
  ttsVoice: z.string().default(""),
  ttsRate: z.number().min(0.5).max(2.0).default(1.0),
});
export type VoiceConfig = z.infer<typeof VoiceConfigSchema>;

export const RemotePushWebhookTypeSchema = z.enum(["generic", "dingtalk", "wecom"]);
export type RemotePushWebhookType = z.infer<typeof RemotePushWebhookTypeSchema>;

export const RemotePushConfigSchema = z.object({
  barkEnabled: z.boolean().default(false),
  barkUrl: z.string().max(512).default(""),
  webhookEnabled: z.boolean().optional(),
  webhookUrl: z.string().max(1024).optional(),
  webhookType: RemotePushWebhookTypeSchema.optional(),
  webhookSecret: z.string().max(256).optional(),
  ntfyEnabled: z.boolean().optional(),
  ntfyUrl: z.string().max(1024).optional(),
  ntfyToken: z.string().max(256).optional(),
  privacySilentMode: z.boolean().optional(),
  onApproval: z.boolean().default(true),
  onComplete: z.boolean().default(true),
  onError: z.boolean().default(true),
  onlyWhenOffline: z.boolean().default(false),
});
export type RemotePushConfig = z.infer<typeof RemotePushConfigSchema>;

export const LanWebUiConfigSchema = z.object({
  enabled: z.boolean().default(false),
  port: z.number().int().min(1024).max(65535).default(39393),
  allowRemoteFullAccess: z.boolean().default(false),
  push: RemotePushConfigSchema.optional(),
});
export type LanWebUiConfig = z.infer<typeof LanWebUiConfigSchema>;

export interface LanPairedDevice {
  id: string;
  label: string;
  userAgent: string;
  pairedAt: number;
  lastSeenAt: number;
  online?: boolean;
  connectedCount?: number;
  lastIp?: string;
  channel?: "lan" | "relay";
}

export type RemoteAccessEndpointKind = "lan" | "tailscale" | "tunnel";

export interface RemoteAccessEndpoint {
  kind: RemoteAccessEndpointKind;
  label: string;
  url: string;
  secure: boolean;
}

export interface TailscaleStatus {
  installed: boolean;
  connected: boolean;
  ip: string | null;
  magicDnsName: string | null;
}

export interface RemoteTunnelState {
  provider: "cloudflare";
  available: boolean;
  status: "stopped" | "starting" | "running" | "error" | "unavailable";
  publicUrl: string | null;
  error: string | null;
}

export interface LanWebUiStatus {
  running: boolean;
  port: number;
  urls: string[];
  primaryUrl: string | null;
  pairingCode: string | null;
  pairingExpiresAt: number | null;
  qrSvg: string | null;
  pairedDevices: LanPairedDevice[];
  error?: string | null;
  activeConnections?: number;
  endpoints?: RemoteAccessEndpoint[];
  tailscale?: TailscaleStatus;
  tunnel?: RemoteTunnelState;
  selectedQrUrl?: string | null;
  allowRemoteFullAccess?: boolean;
  pushConfig?: RemotePushConfig;
}

export type RelayConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export interface RelayClientState {
  status: RelayConnectionStatus;
  relayUrl: string;
  username: string;
  hostId: string;
  hostName: string;
  loggedIn: boolean;
  autoConnect: boolean;
  connectedAt: number | null;
  lastError: string | null;
  e2eePublicKey?: string | null;
  e2eeFingerprint?: string | null;
  requireE2ee?: boolean;
}

export interface AutostartStatus {
  supported: boolean;
  enabled: boolean;
  headless: boolean;
  platform: string;
  unitPath?: string;
  reason?: string;
}

export interface DaemonStatus {
  daemonModeActive: boolean;
  startedHeadless: boolean;
  windowActive: boolean;
  relayConnected: boolean;
  lanRunning: boolean;
  activeSessions: number;
  uptimeSec: number;
  autostart: AutostartStatus;
}

export interface RelayLoginInput {
  relayUrl: string;
  username: string;
  password: string;
  hostName?: string;
  register?: boolean;
  autoConnect?: boolean;
}

export const RemoteHostAuthKindSchema = z.enum(["key", "password", "agent"]);
export type RemoteHostAuthKind = z.infer<typeof RemoteHostAuthKindSchema>;

export interface RemoteHost {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authKind: RemoteHostAuthKind;
  identityFile: string | null;
  remoteBasePath?: string;
  hasPassword?: boolean;
  lastProbeOk?: boolean | null;
  lastProbeOs?: string | null;
  lastProbeAgyVersion?: string | null;
  lastProbeStatus: string | null;
  lastProbeMessage: string | null;
  lastProbedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface RemoteProbeResult {
  ok: boolean;
  latencyMs: number;
  osInfo: string | null;
  agyVersion: string | null;
  message: string;
  host: RemoteHost;
}

export interface RemoteDirEntry {
  name: string;
  path: string;
  isDir: boolean;
}
