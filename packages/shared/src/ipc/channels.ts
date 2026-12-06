import type { AttachmentInput, AuthMethod } from "../domain.ts";

export interface AgyBinaryStatus {
  found: boolean;
  path: string | null;
  source: "override" | "path" | "default" | null;
  version: string | null;
  compatible: boolean;
  minSupportedVersion: string;
  recommendedVersion: string;
  versionStatus: "missing" | "outdated" | "compatible" | "recommended";
  warning?: string;
}

export interface AuthStatus {
  method: AuthMethod;
  authenticated: boolean;
  hasApiKey: boolean;
  hasOAuthToken: boolean;
  activeProfileId: string;
  activeProfileName: string;
  activeProfileSlug: string;
  vertexProject: string | null;
  vertexLocation: string | null;
  vertexCredentialsPath: string | null;
  profileDir: string;
  pendingAuthUrl: string | null;
  loginInProgress: boolean;
}

export interface DetectedTerminalPort {
  terminalId: string;
  port: number;
  url: string;
  cwd: string;
  detectedAt: number;
}

export interface SendPromptInput {
  sessionId: string;
  text: string;
  attachments?: AttachmentInput[];
  steer?: boolean;
  targetBotIds?: string[];
}
