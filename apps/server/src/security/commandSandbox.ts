import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CommandSandboxBackend,
  CommandSandboxConfig,
  SandboxCapabilityStatus,
} from "@agy-desktop/shared";

type ConcreteSandboxBackend = Exclude<CommandSandboxBackend, "auto">;

export interface WrapCommandForSandboxInput {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  config: CommandSandboxConfig;
  capabilities?: SandboxCapabilityStatus;
}

export interface WrappedSandboxCommand {
  ok: boolean;
  command: string;
  args: string[];
  env: Record<string, string>;
  backend: string;
  error?: string;
}

const SENSITIVE_ENV_SUFFIX_RE =
  /(_API_KEY|_TOKEN|_SECRET|_PASSWORD|_PRIVATE_KEY|_ACCESS_KEY|_CREDENTIAL|_AUTH)$/i;

const SENSITIVE_ENV_PREFIX_OR_EXACT_RE =
  /^(AWS_|AZURE_CLIENT_|GCP_|GOOGLE_APPLICATION_CREDENTIALS$|GITHUB_TOKEN$|GH_TOKEN$|NPM_TOKEN$|DOCKER_AUTH_CONFIG$|DATABASE_URL$|OPENAI_API_KEY$|ANTHROPIC_API_KEY$|GEMINI_API_KEY$)/i;

function isSensitiveEnvKey(key: string): boolean {
  return SENSITIVE_ENV_SUFFIX_RE.test(key) || SENSITIVE_ENV_PREFIX_OR_EXACT_RE.test(key);
}

/**
 * Strips high-risk credential environment variables before spawning sandboxed commands.
 */
export function sanitizeSandboxEnv(env: Record<string, string>): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (!isSensitiveEnvKey(key)) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

function commandExists(command: string, args: string[], timeoutMs = 1500): boolean {
  try {
    const result = spawnSync(command, args, {
      stdio: "ignore",
      timeout: timeoutMs,
      windowsHide: true,
    });
    return !result.error && result.status === 0;
  } catch {
    return false;
  }
}

/**
 * Probes host OS and container runtime capabilities for command sandboxing.
 */
export function probeSandboxCapabilities(): SandboxCapabilityStatus {
  const platform = process.platform;
  const availableBackends: ConcreteSandboxBackend[] = [];

  const seatbeltAvailable =
    platform === "darwin" &&
    (fs.existsSync("/usr/bin/sandbox-exec") || commandExists("which", ["sandbox-exec"]));
  if (seatbeltAvailable) {
    availableBackends.push("seatbelt");
  }

  const bwrapAvailable = platform === "linux" && commandExists("bwrap", ["--version"]);
  if (bwrapAvailable) {
    availableBackends.push("bwrap");
  }

  const dockerAvailable = commandExists("docker", ["info", "--format", "{{.ServerVersion}}"], 2000);
  if (dockerAvailable) {
    availableBackends.push("docker");
  }

  availableBackends.push("restricted-env");

  const osKernelIsolationAvailable = seatbeltAvailable || bwrapAvailable;

  let recommendedBackend: ConcreteSandboxBackend = "restricted-env";
  if (seatbeltAvailable) {
    recommendedBackend = "seatbelt";
  } else if (bwrapAvailable) {
    recommendedBackend = "bwrap";
  } else if (dockerAvailable) {
    recommendedBackend = "docker";
  }

  const notesParts: string[] = [`Platform: ${platform}.`];
  if (osKernelIsolationAvailable) {
    notesParts.push(
      `OS kernel isolation available via ${seatbeltAvailable ? "seatbelt (sandbox-exec)" : "bubblewrap (bwrap)"}.`,
    );
  } else if (dockerAvailable) {
    notesParts.push("OS kernel sandbox unavailable; Docker container isolation is available.");
  } else {
    notesParts.push(
      "No OS kernel or Docker sandbox detected; only restricted-env credential scrubbing is available (strict mode will fail-closed).",
    );
  }

  return {
    platform,
    availableBackends,
    recommendedBackend,
    osKernelIsolationAvailable,
    dockerAvailable,
    notes: notesParts.join(" "),
  };
}

function escapeSbplString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function collectWritableDirs(cwd: string, extraWritableDirs: string[]): string[] {
  const seen = new Set<string>();
  const normalizedCwd = cwd.trim();
  if (normalizedCwd) {
    seen.add(normalizedCwd);
  }
  const extras: string[] = [];
  for (const raw of extraWritableDirs) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    extras.push(trimmed);
  }
  return extras;
}

function writeSeatbeltProfile(
  cwd: string,
  extraWritableDirs: string[],
  allowNetwork: boolean,
): string {
  const writablePaths = [
    cwd,
    "/tmp",
    "/private/tmp",
    ...collectWritableDirs(cwd, extraWritableDirs),
  ];
  const uniquePaths = Array.from(new Set(writablePaths.filter(Boolean)));
  const writeClauses = uniquePaths
    .map((dir) => `  (subpath "${escapeSbplString(dir)}")`)
    .join("\n");

  const networkRule = allowNetwork ? "(allow network*)" : "(deny network*)";
  const profile = [
    "(version 1)",
    "(deny default)",
    "(allow process*)",
    "(allow sysctl-read)",
    "(allow mach-lookup)",
    "(allow signal (target self))",
    "(allow file-read*)",
    "(allow file-write*",
    writeClauses,
    ")",
    networkRule,
    "",
  ].join("\n");

  const filename = `agy-seatbelt-${crypto.randomUUID()}.sb`;
  const profilePath = path.join(os.tmpdir(), filename);
  fs.writeFileSync(profilePath, profile, { encoding: "utf8", mode: 0o600 });
  return profilePath;
}

function resolveBackend(
  config: CommandSandboxConfig,
  capabilities: SandboxCapabilityStatus,
): { backend: ConcreteSandboxBackend; preferredUnavailable?: ConcreteSandboxBackend } {
  if (config.backendPreference === "auto") {
    return { backend: capabilities.recommendedBackend };
  }
  if (capabilities.availableBackends.includes(config.backendPreference)) {
    return { backend: config.backendPreference };
  }
  return {
    backend: capabilities.recommendedBackend,
    preferredUnavailable: config.backendPreference,
  };
}

/**
 * Wraps a command invocation according to the configured OS/container sandbox policy.
 */
export function wrapCommandForSandbox(input: WrapCommandForSandboxInput): WrappedSandboxCommand {
  const { command, args, cwd, env, config } = input;

  if (config.mode === "off") {
    return {
      ok: true,
      command,
      args: [...args],
      env: { ...env },
      backend: "off",
    };
  }

  const capabilities = input.capabilities ?? probeSandboxCapabilities();
  const cleanedEnv = sanitizeSandboxEnv(env);
  const { backend, preferredUnavailable } = resolveBackend(config, capabilities);

  if (config.mode === "strict" && preferredUnavailable) {
    return {
      ok: false,
      command,
      args: [...args],
      env: cleanedEnv,
      backend: preferredUnavailable,
      error: `Strict sandbox mode failed: preferred backend "${preferredUnavailable}" is not available on this host.`,
    };
  }

  if (backend === "restricted-env") {
    if (config.mode === "strict") {
      return {
        ok: false,
        command,
        args: [...args],
        env: cleanedEnv,
        backend: "restricted-env",
        error:
          "Strict sandbox mode requires OS kernel (seatbelt/bwrap) or Docker isolation, but only restricted-env is available.",
      };
    }
    return {
      ok: true,
      command,
      args: [...args],
      env: cleanedEnv,
      backend: "restricted-env",
    };
  }

  if (backend === "seatbelt") {
    const profilePath = writeSeatbeltProfile(cwd, config.extraWritableDirs, config.allowNetwork);
    return {
      ok: true,
      command: "sandbox-exec",
      args: ["-f", profilePath, command, ...args],
      env: cleanedEnv,
      backend: "seatbelt",
    };
  }

  if (backend === "bwrap") {
    const bwrapArgs: string[] = [
      "--ro-bind",
      "/",
      "/",
      "--bind",
      cwd,
      cwd,
      "--dev",
      "/dev",
      "--proc",
      "/proc",
      "--tmpfs",
      "/tmp",
      "--die-with-parent",
    ];
    if (!config.allowNetwork) {
      bwrapArgs.push("--unshare-net");
    }
    for (const dir of collectWritableDirs(cwd, config.extraWritableDirs)) {
      bwrapArgs.push("--bind", dir, dir);
    }
    bwrapArgs.push("--", command, ...args);
    return {
      ok: true,
      command: "bwrap",
      args: bwrapArgs,
      env: cleanedEnv,
      backend: "bwrap",
    };
  }

  // Docker backend
  const dockerArgs: string[] = [
    "run",
    "--rm",
    "-i",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--workdir",
    "/workspace",
    "-v",
    `${cwd}:/workspace`,
  ];
  if (!config.allowNetwork) {
    dockerArgs.push("--network", "none");
  }
  for (const dir of collectWritableDirs(cwd, config.extraWritableDirs)) {
    dockerArgs.push("-v", `${dir}:${dir}`);
  }
  const image = config.dockerImage.trim() || "node:22-slim";
  dockerArgs.push(image, command, ...args);

  return {
    ok: true,
    command: "docker",
    args: dockerArgs,
    env: cleanedEnv,
    backend: "docker",
  };
}
