import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type AgyProfile, prepareCliQuotaEnv } from "./profile.ts";

const AGY_KEYRING_SERVICE = "gemini";
const AGY_KEYRING_ACCOUNT = "antigravity";
const KEYCHAIN_READ_TIMEOUT_MS = 10_000;
const MAX_TOKEN_FILE_BYTES = 1024 * 1024;

const WINDOWS_CRED_READ_SCRIPT = `
Add-Type -Namespace KettuAgy -Name Cred -MemberDefinition @'
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CredRead(string target, int type, int flags, out IntPtr cred);
[DllImport("advapi32.dll", EntryPoint = "CredFree")]
public static extern void CredFree(IntPtr cred);
'@
$p = [IntPtr]::Zero
if (-not [KettuAgy.Cred]::CredRead('${AGY_KEYRING_SERVICE}:${AGY_KEYRING_ACCOUNT}', 1, 0, [ref]$p)) {
  $e = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
  if ($e -eq 1168) { 'MISSING' } else { "ERROR $e" }
  exit 0
}
try {
  $ptr = [IntPtr]::Size
  $sizeAt = 8 + 2 * $ptr + 8
  $blobAt = $sizeAt + 4
  if ($blobAt % $ptr) { $blobAt += $ptr - ($blobAt % $ptr) }
  $size = [Runtime.InteropServices.Marshal]::ReadInt32($p, $sizeAt)
  $blob = [Runtime.InteropServices.Marshal]::ReadIntPtr($p, $blobAt)
  $bytes = New-Object byte[] $size
  if ($size -gt 0) { [Runtime.InteropServices.Marshal]::Copy($blob, $bytes, 0, $size) }
  'OK ' + [Convert]::ToBase64String($bytes)
} finally { [KettuAgy.Cred]::CredFree($p) }
`;

export interface DecodedAgyToken {
  email: string | null;
  usable: boolean;
  expired: boolean;
  hasRefreshToken: boolean;
  rawObject: Record<string, unknown>;
}

export interface KeychainProbeResult {
  available: boolean;
  email: string | null;
  expired: boolean;
}

export interface KeychainReadOptions {
  platform?: NodeJS.Platform;
  home?: string;
  exec?: (file: string, args: string[]) => Promise<{ code: number; stdout: string }>;
}

function cleanEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200 || !trimmed.includes("@")) return null;
  const [user, domain] = trimmed.split("@");
  if (!user || !domain || /\s/.test(trimmed)) return null;
  return trimmed;
}

function decodeJwtEmailOffline(jwt: unknown): string | null {
  if (typeof jwt !== "string") return null;
  const parts = jwt.split(".");
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = Buffer.from(padded, "base64").toString("utf8");
    const payload = JSON.parse(json) as Record<string, unknown>;
    return cleanEmail(payload.email ?? payload.preferred_username ?? payload.upn);
  } catch {
    return null;
  }
}

function parseExpiryMs(obj: Record<string, unknown>): number | null {
  const raw = obj.expiry_date ?? obj.expiry ?? obj.expires_at ?? obj.expiresAt;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw === "string" && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum)) return asNum > 1e12 ? asNum : asNum * 1000;
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function findTokenContainer(root: Record<string, unknown>): Record<string, unknown> {
  if (typeof root.access_token === "string" || typeof root.refresh_token === "string") {
    return root;
  }
  if (root.token && typeof root.token === "object" && !Array.isArray(root.token)) {
    return root.token as Record<string, unknown>;
  }
  if (root.oauth && typeof root.oauth === "object" && !Array.isArray(root.oauth)) {
    return root.oauth as Record<string, unknown>;
  }
  return root;
}

/**
 * Parses and validates a raw Antigravity OAuth token JSON string offline
 * without making any outbound network calls.
 */
export function decodeAgyStoredToken(
  rawText: string,
  nowMs = Date.now(),
): DecodedAgyToken | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const rawObject = parsed as Record<string, unknown>;
  const container = findTokenContainer(rawObject);

  const hasAccessToken =
    typeof container.access_token === "string" && container.access_token.trim().length > 0;
  const hasRefreshToken =
    typeof container.refresh_token === "string" && container.refresh_token.trim().length > 0;

  const expiryMs = parseExpiryMs(container) ?? parseExpiryMs(rawObject);
  const expired = expiryMs !== null && expiryMs <= nowMs && !hasRefreshToken;
  const usable = (hasAccessToken || hasRefreshToken) && !expired;

  const email =
    cleanEmail(rawObject.email) ??
    cleanEmail(container.email) ??
    decodeJwtEmailOffline(container.id_token ?? rawObject.id_token) ??
    decodeJwtEmailOffline(container.access_token);

  return {
    email,
    usable,
    expired,
    hasRefreshToken,
    rawObject,
  };
}

function execCapture(
  file: string,
  args: string[],
  timeoutMs = KEYCHAIN_READ_TIMEOUT_MS,
): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        args,
        {
          timeout: timeoutMs,
          windowsHide: true,
          maxBuffer: MAX_TOKEN_FILE_BYTES,
          encoding: "utf8",
        },
        (error, stdout) => {
          const code = error
            ? typeof (error as { code?: unknown }).code === "number"
              ? (error as { code: number }).code
              : -1
            : 0;
          resolve({ code, stdout: String(stdout ?? "") });
        },
      );
    } catch {
      resolve({ code: -1, stdout: "" });
    }
  });
}

/**
 * Reads the raw `agy` OAuth JSON from the OS system keyring (read-only),
 * or returns `null` when unavailable. Never mutates the system keyring.
 */
export async function readSystemKeychainAgyToken(
  options: KeychainReadOptions = {},
): Promise<string | null> {
  const platform = options.platform ?? process.platform;
  const home = options.home ?? os.homedir();
  const run = options.exec ?? execCapture;

  if (platform === "darwin") {
    const res = await run("/usr/bin/security", [
      "find-generic-password",
      "-s",
      AGY_KEYRING_SERVICE,
      "-a",
      AGY_KEYRING_ACCOUNT,
      "-w",
    ]);
    return res.code === 0 && res.stdout.trim() !== "" ? res.stdout : null;
  }

  if (platform === "win32") {
    const res = await run("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      WINDOWS_CRED_READ_SCRIPT,
    ]);
    if (res.code !== 0) return null;
    const last = res.stdout.trim().split(/\r?\n/).at(-1)?.trim() ?? "";
    if (!last.startsWith("OK ")) return null;
    return Buffer.from(last.slice(3), "base64").toString("utf8");
  }

  // Linux: check file-backed token first, then secret-tool.
  const filePath = path.join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token");
  try {
    if (fs.existsSync(filePath)) {
      const stat = fs.statSync(filePath);
      if (stat.isFile() && stat.size > 0 && stat.size <= MAX_TOKEN_FILE_BYTES) {
        return fs.readFileSync(filePath, "utf8");
      }
    }
  } catch {
    // ignore and fall back to secret-tool
  }
  const res = await run("secret-tool", [
    "lookup",
    "service",
    AGY_KEYRING_SERVICE,
    "username",
    AGY_KEYRING_ACCOUNT,
  ]);
  return res.code === 0 && res.stdout.trim() !== "" ? res.stdout : null;
}

/**
 * Probes whether the OS keyring holds an importable `agy` sign-in.
 */
export async function probeSystemKeychainAgyAccount(
  options: KeychainReadOptions = {},
): Promise<KeychainProbeResult> {
  const raw = await readSystemKeychainAgyToken(options);
  if (!raw) return { available: false, email: null, expired: false };
  const decoded = decodeAgyStoredToken(raw);
  if (!decoded) return { available: false, email: null, expired: false };
  return {
    available: decoded.usable,
    email: decoded.email,
    expired: decoded.expired,
  };
}

/**
 * Snapshots the OS keyring `agy` OAuth token into the target isolated AGY profile
 * (`profile.tokenPath` + CLI quota home mirror) without modifying the system keyring.
 */
export async function snapshotKeychainTokenToProfile(
  profile: AgyProfile,
  options: KeychainReadOptions = {},
): Promise<{ ok: boolean; email: string | null; error?: string }> {
  const raw = await readSystemKeychainAgyToken(options);
  if (!raw) {
    return { ok: false, email: null, error: "未在当前系统的钥匙串中探测到 Antigravity 登录凭证。" };
  }
  const decoded = decodeAgyStoredToken(raw);
  if (!decoded || !decoded.usable) {
    return {
      ok: false,
      email: decoded?.email ?? null,
      error: decoded?.expired
        ? "系统钥匙串中的登录凭证已过期，请重新登录。"
        : "系统钥匙串中的登录凭证格式无效或无法读取。",
    };
  }
  const tokenDir = path.dirname(profile.tokenPath);
  fs.mkdirSync(tokenDir, { recursive: true, mode: 0o700 });
  const payload = JSON.stringify(decoded.rawObject);
  const tmpPath = `${profile.tokenPath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {
    // best-effort permission tightening
  }
  try {
    fs.renameSync(tmpPath, profile.tokenPath);
  } catch {
    fs.writeFileSync(profile.tokenPath, payload, { encoding: "utf8", mode: 0o600 });
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
  try {
    fs.chmodSync(profile.tokenPath, 0o600);
  } catch {
    // best-effort permission tightening
  }
  prepareCliQuotaEnv(profile, {});
  return { ok: true, email: decoded.email };
}
