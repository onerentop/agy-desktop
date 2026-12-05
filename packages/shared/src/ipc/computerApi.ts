import type {
  CloseBehavior,
  ComputerActionInput,
  ComputerActionResult,
  ComputerCaptureSource,
  ComputerCdpLaunchResult,
  ComputerCdpStatus,
  ComputerDisplayMetrics,
  ComputerGrantNeededEvent,
  ComputerPolicyChangedEvent,
  ComputerUseGrant,
  ComputerUsePolicyState,
  LauncherAction,
  LauncherStatus,
  LocalAppInfo,
  VoiceLocalModelState,
  VoiceModelProgressEvent,
} from "../domain.ts";

export interface AgyDesktopComputerApi {
  localApps: {
    list: (forceRefresh?: boolean) => Promise<LocalAppInfo[]>;
    openWorkspace: (appId: string, workspacePath: string) => Promise<void>;
    launch: (appId: string) => Promise<void>;
  };
  native: {
    respondCloseRequest: (input: {
      action: "tray" | "daemon" | "quit" | "cancel";
      remember?: boolean;
      behavior?: CloseBehavior;
    }) => Promise<void>;
    getLauncherStatus: () => Promise<LauncherStatus>;
    launcherExecute: (action: LauncherAction) => Promise<void>;
    launcherHide: () => Promise<void>;
    refreshTray: () => Promise<void>;
  };
  voice: {
    getSecretState: () => Promise<{ hasApiKey: boolean }>;
    saveApiKey: (apiKey: string) => Promise<{ hasApiKey: boolean }>;
    clearApiKey: () => Promise<{ hasApiKey: boolean }>;
    listModels: () => Promise<VoiceLocalModelState[]>;
    downloadModel: (modelId: string) => Promise<VoiceLocalModelState>;
    cancelDownload: (modelId: string) => Promise<void>;
    deleteModel: (modelId: string) => Promise<VoiceLocalModelState[]>;
    onModelProgress: (listener: (event: VoiceModelProgressEvent) => void) => () => void;
    transcribe: (input: {
      audioBase64: string;
      mimeType: string;
      language?: string;
    }) => Promise<{ text: string; provider: string }>;
    synthesizeSpeech: (input: { text: string; voice?: string; rate?: number }) => Promise<{
      ok: boolean;
      audioBase64?: string;
      mimeType?: string;
      voiceId?: string;
      error?: string;
    }>;
  };
  computer: {
    getPolicyState: () => Promise<ComputerUsePolicyState>;
    getDisplayMetrics: () => Promise<ComputerDisplayMetrics>;
    updateSettings: (input: {
      enabled?: boolean;
      defaultMaxSteps?: number;
      defaultTtlSeconds?: number;
      customBlockedProcesses?: string[];
      cdpEnabled?: boolean;
      cdpPort?: number;
    }) => Promise<ComputerUsePolicyState>;
    getCdpStatus: (port?: number) => Promise<ComputerCdpStatus>;
    launchCdpBrowser: (port?: number) => Promise<ComputerCdpLaunchResult>;
    requestGrant: (input?: {
      sessionId?: string | null;
      maxSteps?: number;
      ttlSeconds?: number;
    }) => Promise<ComputerUseGrant>;
    emergencyStop: () => Promise<ComputerUsePolicyState>;
    listCaptureSources: () => Promise<ComputerCaptureSource[]>;
    executeAction: (input: ComputerActionInput) => Promise<ComputerActionResult>;
    onPolicyChanged: (listener: (event: ComputerPolicyChangedEvent) => void) => () => void;
    onGrantNeeded: (listener: (event: ComputerGrantNeededEvent) => void) => () => void;
  };
}
