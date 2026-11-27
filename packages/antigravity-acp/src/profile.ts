import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AuthMethod, NetworkProxyConfig } from "@agy-desktop/shared";

const REMOVED_ENV_KEYS = new Set([
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_CLOUD_LOCATION",
  "GOOGLE_CLOUD_QUOTA_PROJECT",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GCLOUD_PROJECT",
  "CLOUDSDK_CORE_PROJECT",
  "AGY_ACP_CCPA_PROJECT",
  "AGY_ACP_ENABLE_OAUTH",
  "GEMINI_HOME",
  "AGY_ACP_FORCE_FILE_STORAGE",
  "AGY_CLI_DISABLE_AUTO_UPDATE",
  "BROWSER",
  "PYTHONUNBUFFERED",
  "ELECTRON_RUN_AS_NODE",
  "CHROME_CRASHPAD_PIPE_NAME",
]);

const TEMP_DIR_PREFIX = "agy-d-";

export interface AgyProfile {
  geminiHome: string;
  acpDir: string;
  tokenPath: string;
}

export function prepareProfile(baseDataDir: string, profileName = "default"): AgyProfile {
  const geminiHome = path.join(baseDataDir, "profiles", profileName);
  const acpDir = path.join(geminiHome, "antigravity-acp");
  fs.mkdirSync(acpDir, { recursive: true });
  return {
    geminiHome,
    acpDir,
    tokenPath: path.join(acpDir, "antigravity-oauth-token"),
  };
}

export function hasOAuthToken(profile: AgyProfile): boolean {
  try {
    const stat = fs.statSync(profile.tokenPath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/**
 * Prepares a per-profile isolated CLI home (`<profile.geminiHome>/cli-home`) and mirrors
 * the profile's ACP OAuth token into `.gemini/antigravity-cli/antigravity-oauth-token`.
 *
 * This allows `agy -p /usage --output-format json` and interactive `agy` launches to
 * authenticate seamlessly using AGY Desktop's own logged-in profile, regardless of whether
 * the user has ever signed in to the global `agy` CLI (and without touching `~/.gemini`).
 */
export function prepareCliQuotaEnv(
  profile: AgyProfile,
  baseEnv: Record<string, string>,
): { cliHome: string; cliTokenPath: string; env: Record<string, string> } {
  const cliHome = path.join(profile.geminiHome, "cli-home");
  const cliAppDir = path.join(cliHome, ".gemini", "antigravity-cli");
  const cliTokenPath = path.join(cliAppDir, "antigravity-oauth-token");
  fs.mkdirSync(cliAppDir, { recursive: true });

  if (hasOAuthToken(profile)) {
    fs.copyFileSync(profile.tokenPath, cliTokenPath);
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(cliTokenPath, 0o600);
      } catch {
        // best-effort permission tightening
      }
    }
  } else if (fs.existsSync(cliTokenPath)) {
    try {
      fs.rmSync(cliTokenPath, { force: true });
    } catch {
      // ignore
    }
  }

  const env: Record<string, string> = {
    ...baseEnv,
    USERPROFILE: cliHome,
    HOME: cliHome,
  };
  return { cliHome, cliTokenPath, env };
}

export function cleanupCliQuotaHome(profile: AgyProfile): void {
  const cliHome = path.join(profile.geminiHome, "cli-home");
  try {
    if (fs.existsSync(cliHome)) {
      fs.rmSync(cliHome, { recursive: true, force: true });
    }
  } catch {
    // best-effort cleanup
  }
}

export function createProcessTempDir(): string {
  const shortId = crypto.randomBytes(4).toString("hex");
  const dir = path.join(os.tmpdir(), `${TEMP_DIR_PREFIX}${shortId}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function cleanupTempDirWithRetry(dir: string, attempts = 5): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
}

export function sweepStaleTempDirs(maxAgeMs = 6 * 60 * 60 * 1000): void {
  try {
    const base = os.tmpdir();
    const now = Date.now();
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(TEMP_DIR_PREFIX)) continue;
      const full = path.join(base, entry.name);
      try {
        const stat = fs.statSync(full);
        if (now - stat.mtimeMs > maxAgeMs) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch {
        // ignore busy dirs
      }
    }
  } catch {
    // ignore
  }
}

export interface BuildAgyArgsOptions {
  includeDefaultCustomizations?: boolean;
  agentName?: string | null;
  logFilePath?: string | null;
}

/**
 * Removes any previously written managed agent manifests (`pi-default`, `agy-custom`)
 * from the isolated profile directory so `agy acp` never accidentally activates
 * server-side AgentScript mode (which currently returns HTTP 429 on consumer OAuth).
 */
export function cleanupManagedAgentFiles(profile: AgyProfile): void {
  for (const name of ["pi-default", "agy-custom"]) {
    const dir = path.join(profile.geminiHome, "config", "agents", name);
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      // Best-effort cleanup
    }
  }
}

/**
 * Writes an Antigravity-compliant custom main agent definition (`config/agents/<name>/agent.md`)
 * inside the isolated profile's `--gemini-dir` so `agy acp --agent <name>` loads it cleanly
 * without touching the user's global `~/.gemini` directory.
 */
export function syncManagedAgentFile(
  profile: AgyProfile,
  agentName: string,
  systemPromptBody: string,
  description = "Managed primary coding agent persona configured by AGY Desktop.",
): string {
  const safeName = agentName.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "pi-default";
  const agentDir = path.join(profile.geminiHome, "config", "agents", safeName);
  fs.mkdirSync(agentDir, { recursive: true });
  const filePath = path.join(agentDir, "agent.md");
  const safeDesc = description.replace(/[\r\n]+/g, " ").trim();
  const content = [
    "---",
    `name: ${safeName}`,
    `description: ${safeDesc}`,
    "mainAgent: true",
    "subagent: false",
    "---",
    "",
    systemPromptBody.trim(),
    "",
  ].join("\n");
  fs.writeFileSync(filePath, content, "utf8");
  return filePath;
}

export function buildAgyArgs(
  profile: AgyProfile,
  extraArgs: string[] = [],
  additionalDirs: string[] = [],
  options?: BuildAgyArgsOptions,
): string[] {
  const dirArgs: string[] = [];
  const seen = new Set<string>();
  for (const rawDir of additionalDirs) {
    const trimmed = rawDir.trim();
    if (!trimmed) continue;
    const key = process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    dirArgs.push("--add-dir", trimmed);
  }
  const promptArgs: string[] = [];
  if (options?.includeDefaultCustomizations === false) {
    promptArgs.push("--include-default-customizations=false");
  }
  const trimmedAgent = options?.agentName?.trim();
  if (trimmedAgent) {
    promptArgs.push("--agent", trimmedAgent);
  }
  const trimmedLog = options?.logFilePath?.trim();
  if (trimmedLog) {
    promptArgs.push("--log-file", trimmedLog);
  }
  return [
    "acp",
    "--gemini-dir",
    profile.geminiHome,
    "--app-data-dir",
    "antigravity-acp",
    ...promptArgs,
    ...dirArgs,
    ...extraArgs,
  ];
}

const PROXY_ENV_KEYS = new Set([
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
]);

const LOOPBACK_NO_PROXY_HOSTS = ["127.0.0.1", "localhost"] as const;

export function ensureLoopbackNoProxy(existing?: string | null): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const raw of (existing ?? "").split(",")) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(trimmed);
  }
  for (const host of LOOPBACK_NO_PROXY_HOSTS) {
    if (!seen.has(host)) {
      seen.add(host);
      parts.push(host);
    }
  }
  return parts.join(",");
}

export function buildAgyEnv(options: {
  profile: AgyProfile;
  tempDir: string;
  authMethod: AuthMethod;
  apiKey?: string | null;
  vertexProject?: string | null;
  vertexLocation?: string | null;
  vertexCredentialsPath?: string | null;
  networkProxy?: NetworkProxyConfig | null;
  forLogin?: boolean;
}): Record<string, string> {
  const proxyMode = options.networkProxy?.mode ?? "system";
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (REMOVED_ENV_KEYS.has(key) || REMOVED_ENV_KEYS.has(key.toUpperCase())) continue;
    if (proxyMode === "direct" && PROXY_ENV_KEYS.has(key)) continue;
    if (proxyMode === "custom" && PROXY_ENV_KEYS.has(key)) continue;
    if (options.forLogin && (key === "DISPLAY" || key === "WAYLAND_DISPLAY")) continue;
    env[key] = value;
  }

  if (proxyMode === "custom" && options.networkProxy?.url?.trim()) {
    const proxyUrl = options.networkProxy.url.trim();
    env.HTTP_PROXY = proxyUrl;
    env.HTTPS_PROXY = proxyUrl;
    env.ALL_PROXY = proxyUrl;
    env.http_proxy = proxyUrl;
    env.https_proxy = proxyUrl;
    env.all_proxy = proxyUrl;
    if (options.networkProxy.bypass?.trim()) {
      const bypass = options.networkProxy.bypass.trim();
      env.NO_PROXY = bypass;
      env.no_proxy = bypass;
    }
  }

  // When a system or custom proxy may be active, always bypass loopback hosts so `agy acp`
  // connects directly to AGY Desktop's local Streamable HTTP MCP server (http://127.0.0.1:<port>/mcp).
  if (proxyMode !== "direct") {
    const mergedNoProxy = ensureLoopbackNoProxy(env.NO_PROXY ?? env.no_proxy);
    env.NO_PROXY = mergedNoProxy;
    env.no_proxy = mergedNoProxy;
  }

  env.GEMINI_HOME = options.profile.geminiHome;
  // agy's auto_updater.go checks for literal "true" (not "1"); disabling prevents
  // spawning a detached background updater process that flashes a Windows console window.
  env.AGY_CLI_DISABLE_AUTO_UPDATE = "true";
  env.PYTHONUNBUFFERED = "1";
  // Mark non-interactive agent execution and disable PowerShell 7 update/telemetry checks
  // to cut per-command shell startup overhead on Windows.
  env.AGY_ACP_NONINTERACTIVE = "1";
  env.POWERSHELL_TELEMETRY_OPTOUT = "1";
  env.POWERSHELL_UPDATECHECK = "Off";

  if (process.platform === "win32") {
    env.TEMP = options.tempDir;
    env.TMP = options.tempDir;
  } else {
    env.TMPDIR = options.tempDir;
  }

  if (options.authMethod === "oauth-personal") {
    // Force per-profile token storage instead of colliding on the shared OS keyring entry.
    env.AGY_ACP_FORCE_FILE_STORAGE = "1";
    env.SSH_CONNECTION = "127.0.0.1 0 127.0.0.1 0";
  } else if (options.authMethod === "oauth-business") {
    env.AGY_ACP_FORCE_FILE_STORAGE = "1";
    env.AGY_ACP_ENABLE_OAUTH = "1";
    env.SSH_CONNECTION = "127.0.0.1 0 127.0.0.1 0";
  } else if (options.authMethod === "gemini-api-key" && options.apiKey) {
    env.GEMINI_API_KEY = options.apiKey;
  } else if (options.authMethod === "agent-platform") {
    env.GOOGLE_GENAI_USE_VERTEXAI = "1";
    if (options.vertexProject?.trim()) {
      env.GOOGLE_CLOUD_PROJECT = options.vertexProject.trim();
    }
    if (options.vertexLocation?.trim()) {
      env.GOOGLE_CLOUD_LOCATION = options.vertexLocation.trim();
    }
    if (options.vertexCredentialsPath?.trim()) {
      env.GOOGLE_APPLICATION_CREDENTIALS = options.vertexCredentialsPath.trim();
    }
  }

  return env;
}
