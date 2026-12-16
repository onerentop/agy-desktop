import { spawn } from "node:child_process";
import fs from "node:fs";
import type { TeamTaskVerificationResult } from "@agy-desktop/shared";
import { killProcessTree } from "../processTree.ts";
import { buildZeroSecretEnv, scrubSecretsFromOutput } from "./sandboxEnvScrubber.ts";

const DEFAULT_VERIFICATION_TIMEOUT_MS = 90_000;
const MAX_EXCERPT_CHARS = 1600;

/**
 * High-risk destructive / network-exfiltration command patterns forbidden inside a verification gate.
 * Verification gates are strictly for deterministic build, lint, typecheck, and unit-test commands.
 */
const FORBIDDEN_VERIFICATION_CMD_RE =
  /(?:\brm\s+-rf\b|\bdel\s+\/[fsq]\b|\bformat\s+[a-z]:|\bgit\s+(?:push|reset\s+--hard|clean\s+-fd)\b|\bcurl\b[^|\n]*\|\s*(?:sh|bash|pwsh|powershell)\b|\bwget\b[^|\n]*\|\s*(?:sh|bash)\b|\bInvoke-Expression\b|\biex\s+|\bshutdown\b|\breboot\b)/i;

const ALLOWED_VERIFICATION_PREFIX_RE =
  /^(?:pnpm|npm|npx|yarn|bun|node|tsc|vitest|jest|biome|eslint|cargo|rustc|pytest|python|python3|uv|go|make|dotnet|gradle|mvn)\b/i;

export function validateVerificationCommandSafety(
  rawCommand: string,
): { ok: true; command: string } | { ok: false; reason: string } {
  const command = rawCommand.trim();
  if (!command) {
    return { ok: false, reason: "Verification command is empty." };
  }
  if (command.length > 512 || /[\r\n]/.test(command)) {
    return {
      ok: false,
      reason: "Verification command must be a single-line command up to 512 characters.",
    };
  }
  if (FORBIDDEN_VERIFICATION_CMD_RE.test(command)) {
    return {
      ok: false,
      reason: "Verification command contains forbidden destructive or remote-pipe operations.",
    };
  }
  // Every chained segment (`&&`) must begin with an approved build/test toolchain executable
  const segments = command.split(/\s*&&\s*/);
  if (segments.some((s) => /[;|`]|\$\(/.test(s))) {
    return {
      ok: false,
      reason:
        "Verification command may only chain deterministic steps with `&&` (no `;`, `|`, backticks, or `$(...)`).",
    };
  }
  for (const seg of segments) {
    const trimmedSeg = seg.trim();
    if (!trimmedSeg || !ALLOWED_VERIFICATION_PREFIX_RE.test(trimmedSeg)) {
      return {
        ok: false,
        reason: `Verification segment "${trimmedSeg.slice(0, 60)}" must start with a standard toolchain runner (pnpm, npm, cargo, pytest, go, vitest, tsc, biome, node, etc.).`,
      };
    }
  }
  return { ok: true, command };
}

export async function runVerificationGate(input: {
  command: string;
  cwd: string;
  timeoutMs?: number;
  extraSecretValues?: ReadonlyArray<string>;
}): Promise<TeamTaskVerificationResult> {
  const verifiedAt = Date.now();
  const safety = validateVerificationCommandSafety(input.command);
  if (!safety.ok) {
    return {
      status: "failed",
      command: input.command.trim(),
      exitCode: null,
      outputExcerpt: safety.reason,
      verifiedAt,
    };
  }

  const cwd = input.cwd.trim();
  if (!cwd || !fs.existsSync(cwd)) {
    return {
      status: "failed",
      command: safety.command,
      exitCode: null,
      outputExcerpt: `Verification working directory does not exist: ${cwd || "(empty)"}`,
      verifiedAt,
    };
  }

  const timeoutMs = Math.min(
    Math.max(input.timeoutMs ?? DEFAULT_VERIFICATION_TIMEOUT_MS, 2_000),
    180_000,
  );
  const env = buildZeroSecretEnv(process.env, input.extraSecretValues);

  return new Promise<TeamTaskVerificationResult>((resolve) => {
    const chunks: string[] = [];
    let totalChars = 0;
    let timedOut = false;
    let settled = false;

    const child = spawn(safety.command, {
      cwd,
      env,
      shell: true,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const appendChunk = (buf: Buffer | string) => {
      const text = typeof buf === "string" ? buf : buf.toString("utf8");
      chunks.push(text);
      totalChars += text.length;
      // Keep bounded tail buffer (~16 KB) so noisy test suites cannot exhaust memory
      while (totalChars > 16_384 && chunks.length > 1) {
        const dropped = chunks.shift();
        totalChars -= dropped?.length ?? 0;
      }
    };

    child.stdout?.on("data", appendChunk);
    child.stderr?.on("data", appendChunk);

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeoutMs);

    const finalize = (exitCode: number | null, errText?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const combined = `${chunks.join("")}${errText ? `\n${errText}` : ""}`.trim();
      const scrubbed = scrubSecretsFromOutput(combined, input.extraSecretValues);
      const excerpt =
        scrubbed.length > MAX_EXCERPT_CHARS ? `…${scrubbed.slice(-MAX_EXCERPT_CHARS)}` : scrubbed;

      if (timedOut) {
        resolve({
          status: "failed",
          command: safety.command,
          exitCode,
          outputExcerpt:
            `Verification timed out after ${Math.round(timeoutMs / 1000)}s.\n${excerpt}`.trim(),
          verifiedAt: Date.now(),
        });
        return;
      }

      resolve({
        status: exitCode === 0 ? "passed" : "failed",
        command: safety.command,
        exitCode,
        outputExcerpt:
          excerpt || (exitCode === 0 ? "Exit 0 (clean)" : `Failed with code ${String(exitCode)}`),
        verifiedAt: Date.now(),
      });
    };

    child.on("error", (err) => finalize(null, err.message));
    child.on("close", (code) => finalize(code));
  });
}
