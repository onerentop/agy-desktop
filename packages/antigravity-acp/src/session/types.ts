import type {
  AcpNormalizedEvent,
  AgentBackendKind,
  AuthMethod,
  ModelOption,
  NetworkProxyConfig,
  PendingAskRequest,
  PendingPermissionRequest,
  SlashCommand,
} from "@agy-desktop/shared";
import type { AcpProcessHost, AcpSpawnOverride, AcpUrlElicitationRequest } from "../processHost.ts";
import type { AgyProfile } from "../profile.ts";

export interface AcpHostCallbacks {
  onEvent: (event: AcpNormalizedEvent) => void;
  evaluatePermission: (input: {
    sessionId: string;
    toolKind: string;
    toolTitle: string;
    rawInput?: Record<string, unknown>;
  }) => Promise<{ decision: "allow" | "deny" | "ask"; toolKey: string; reason: string }>;
  awaitUserPermission: (
    request: PendingPermissionRequest,
  ) => Promise<{ decision: "allow_once" | "allow_session" | "deny"; optionId?: string }>;
  awaitUserAsk: (
    request: PendingAskRequest,
  ) => Promise<{ optionIds: string[]; customAnswer?: string }>;
  readWorkspaceTextFile: (input: {
    sessionId: string;
    cwd: string;
    filePath: string;
  }) => Promise<string>;
  onUrlElicitation?: (req: AcpUrlElicitationRequest) => Promise<{ action: "accept" | "decline" }>;
}

export interface AcpMcpServerInput {
  name: string;
  transport: "stdio" | "http" | "sse";
  command?: string | null;
  args?: string[];
  env?: Record<string, string>;
  url?: string | null;
  headers?: Record<string, string>;
  enabled?: boolean;
}

export interface AcpSessionRuntimeOptions {
  sessionId: string;
  cwd: string;
  additionalDirs?: string[];
  mcpServers?: AcpMcpServerInput[];
  binaryPath: string;
  profile: AgyProfile;
  authMethod: AuthMethod;
  backendId?: string;
  backendKind?: AgentBackendKind;
  spawnOverride?: AcpSpawnOverride;
  apiKey?: string | null;
  vertexProject?: string | null;
  vertexLocation?: string | null;
  vertexCredentialsPath?: string | null;
  networkProxy?: NetworkProxyConfig | null;
  includeDefaultCustomizations?: boolean;
  agentName?: string | null;
  systemPromptAppend?: string | null;
  resumeAcpSessionId?: string | null;
  /** Override spawn args (primarily for mock ACP tests). */
  customArgs?: string[];
  /** Optional shared long-lived `AcpProcessHost` for single-process multi-session multiplexing. */
  sharedHost?: AcpProcessHost | null;
  callbacks: AcpHostCallbacks;
}

export interface AcpAccountTier {
  name: string;
  id: string | null;
  multiple?: "5x" | "20x" | null;
  upgradeUri: string | null;
}

export interface AcpSessionStartResult {
  acpSessionId: string;
  agentVersion: string | null;
  compatibleVersion: boolean;
  steersWithPrompt: boolean;
  supportsSystemPromptAppend: boolean;
  nativeSystemPromptApplied: string | null;
  models: ModelOption[];
  currentModelId: string | null;
  currentThoughtLevel: string | null;
  commands: SlashCommand[];
  accountTier: AcpAccountTier | null;
}

export interface AcpSessionAttachOptions {
  sessionId: string;
  cwd: string;
  additionalDirs?: string[];
  mcpServers?: AcpMcpServerInput[];
  systemPromptAppend?: string | null;
  resumeAcpSessionId?: string | null;
  callbacks: AcpHostCallbacks;
}
