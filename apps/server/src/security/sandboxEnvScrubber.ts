import { sharedOutboundSecretGuard } from "./outboundSecretGuard.ts";

const SENSITIVE_ENV_NAME_RE =
  /(?:_API_KEY|_SECRET|_TOKEN|_PASSWORD|_PASSWD|_CREDENTIAL|_PRIVATE_KEY|_ACCESS_KEY|_AUTH_TOKEN|^AWS_SECRET|^AWS_SESSION|^GITHUB_TOKEN|^GH_TOKEN|^GITLAB_TOKEN|^ANTHROPIC_API_KEY|^OPENAI_API_KEY|^GEMINI_API_KEY|^GOOGLE_API_KEY|^LINEAR_API_KEY|^NPM_TOKEN|^CARGO_REGISTRY_TOKEN|^SLACK_BOT_TOKEN|^TELEGRAM_BOT_TOKEN|^FEISHU_APP_SECRET|^DATABASE_URL|^REDIS_URL)$/i;

const SAFE_PASSTHROUGH_ENV_NAMES = new Set([
  "PATH",
  "PATHEXT",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "TMPDIR",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "OS",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "LANG",
  "LC_ALL",
  "TERM",
  "COLORTERM",
  "FORCE_COLOR",
  "NO_COLOR",
  "CI",
  "NODE_ENV",
  "NODE_OPTIONS",
  "PNPM_HOME",
  "NPM_CONFIG_USERCONFIG",
  "CARGO_HOME",
  "RUSTUP_HOME",
  "RUST_BACKTRACE",
  "GOPATH",
  "GOROOT",
  "VIRTUAL_ENV",
  "PYTHONPATH",
]);

/**
 * E2B / Zero-Secret Sandbox best practice:
 * Builds a sanitized environment dictionary for automated subprocesses (verification gates,
 * background checks, untrusted test runners) where host API keys, tokens, and registered vault
 * secret values are stripped before `spawn`.
 */
export function buildZeroSecretEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  extraSecretValues: ReadonlyArray<string> = [],
): Record<string, string> {
  const clean: Record<string, string> = {};
  const blockedValues = extraSecretValues.map((v) => v.trim()).filter((v) => v.length >= 8);

  for (const [key, rawVal] of Object.entries(baseEnv)) {
    if (typeof rawVal !== "string") continue;
    const upper = key.toUpperCase();
    if (!SAFE_PASSTHROUGH_ENV_NAMES.has(upper) && SENSITIVE_ENV_NAME_RE.test(key)) {
      continue;
    }
    let val = rawVal;
    for (const secret of blockedValues) {
      if (val.includes(secret)) {
        val = val.split(secret).join("[REDACTED_SECRET]");
      }
    }
    // Also scrub built-in token patterns (sk-..., ghp_..., AKIA..., PEM keys) from arbitrary env values
    const scanned = sharedOutboundSecretGuard.processOutboundText(val, {
      config: {
        outboundRedactionEnabled: true,
        outboundUseFormatPreservingFakeKey: false,
        outboundSkipLocalModels: false,
      },
    });
    clean[key] = scanned.redactedText;
  }

  // Force non-interactive deterministic CLI mode
  clean.CI = clean.CI || "1";
  clean.NO_COLOR = "1";
  return clean;
}

/**
 * Scrubs accidental secret leaks from subprocess stdout/stderr before returning excerpts to an LLM
 * or persisting them to board snapshots.
 */
export function scrubSecretsFromOutput(
  output: string,
  extraSecretValues: ReadonlyArray<string> = [],
): string {
  if (!output) return "";
  let text = output;
  for (const secret of extraSecretValues) {
    const trimmed = secret.trim();
    if (trimmed.length >= 8 && text.includes(trimmed)) {
      text = text.split(trimmed).join("[REDACTED_SECRET]");
    }
  }
  return sharedOutboundSecretGuard.processOutboundText(text, {
    config: {
      outboundRedactionEnabled: true,
      outboundUseFormatPreservingFakeKey: false,
      outboundSkipLocalModels: false,
    },
  }).redactedText;
}
